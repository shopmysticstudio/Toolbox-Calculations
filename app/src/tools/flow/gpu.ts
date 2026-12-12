// The flow simulation on the graphics card, through WebGPU.
//
// The same scheme as the Rust solver (crates/solvers/src/flow2d.rs), cell for cell: where that
// one walks the grid on one processor core, this one hands every cell to the graphics card at
// once. The tunnel is still laid out by the Rust code, so both engines see the same bodies.
//
// Nothing comes back from the card that is not needed: the forces on the bodies (summed
// there, a few numbers per wall link), the smoke markers, and a flag that says the flow has
// blown up. The picture of the flow is drawn on the card too. Whole fields are fetched only
// when something asks for them, such as streamlines for a drawing.
import { callWasm, solverModule, type Reply, type WasmExports } from '../../solver';
import type { Fields, FlowConfig, FlowGrid } from './engine';

interface LayoutExports extends WasmExports {
  tbx_flow_layout: (ptr: number, len: number) => number;
  tbx_flow_layout_field: (which: number) => number;
  tbx_flow_stop: () => void;
}

/** What the engine needs of the smoke it carries along (see render.ts) */
export interface SmokeState { since: number; head: number; count: number }
export interface SmokeTarget extends SmokeState {
  x: Float32Array; y: Float32Array;
  readonly lines: number; readonly length: number; readonly every: number;
  /** Move the release schedule on by `steps` */
  roll(state: SmokeState, steps: number): void;
}

interface Gpu {
  device: GPUDevice;
  /** What to call the card in the status bar */
  label: string;
  /** A software stand-in for a graphics card: slower than the processor solver */
  software: boolean;
  lost: boolean;
  /** Set when the card reports an error nothing was waiting for */
  broken: string | null;
  layouts: Record<'step' | 'moments' | 'probe' | 'smoke' | 'paint', GPUBindGroupLayout>;
  stepPipes: Map<string, GPUComputePipeline>;
  moments: GPUComputePipeline; probe: GPUComputePipeline; smoke: GPUComputePipeline; paint: GPUComputePipeline;
}

/** Bytes between one step's settings and the next in the settings buffer */
const SLOT = 256;
/** Most steps handed to the card in one go */
export const MAX_BATCH = 512;
/**
 * Lots of steps the card may hold at once. With one, it stands idle from finishing a lot until
 * the results have been fetched and the next sent, which on a fine grid is half its time.
 */
const IN_FLIGHT = 2;
/** Steps between one reading of the forces and the next, so quick swings in lift are not averaged away */
const CHUNK = 32;
const CX = [0, 1, 0, -1, 0, 1, -1, -1, 1], CY = [0, 0, 1, 0, -1, 1, 1, -1, -1];
const WEIGHTS = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36];

const LATTICE = /* wgsl */ `
const CX = array<i32, 9>(0, 1, 0, -1, 0, 1, -1, -1, 1);
const CY = array<i32, 9>(0, 0, 1, 0, -1, 1, 1, -1, -1);
const OPP = array<u32, 9>(0u, 3u, 4u, 1u, 2u, 7u, 8u, 5u, 6u);
const MIRROR = array<u32, 9>(0u, 1u, 4u, 3u, 2u, 8u, 7u, 6u, 5u);
const WT = array<f32, 9>(0.44444445, 0.11111111, 0.11111111, 0.11111111, 0.11111111, 0.027777778, 0.027777778, 0.027777778, 0.027777778);
const CS = 0.5773503;
const PI = 3.14159265;

struct Params {
  nx: u32, ny: u32, n: u32,
  // the column past which the fluid is thickened so vortices leave quietly
  sponge_from: u32,
  tau: f32, cs_term: f32,
  // how hard the outlet is drawn toward ambient pressure
  pull: f32,
  // inlet speed and sideways sway for this step
  inlet: f32, sway: f32,
  pad0: u32, pad1: u32, pad2: u32,
}
`;

/**
 * One time step. Every cell gathers what its neighbours sent toward it, collides, and writes
 * what it sends on. A cell's entry in \`kind\` says what is around it: bits 0 to 7, which of
 * its eight neighbours are inside a body; bit 8, whether it is itself; the rest, where its
 * wall links are kept.
 */
const stepShader = (mode: number, slip: boolean, parabolic: boolean) => /* wgsl */ `
${LATTICE}
const MODE = ${mode}u;
const SLIP = ${slip};
const PARABOLIC = ${parabolic};

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@group(0) @binding(3) var<storage, read> kind: array<u32>;
@group(0) @binding(4) var<storage, read> wall: array<f32>;
@group(0) @binding(5) var<storage, read_write> push: array<f32>;

struct Cell { f: array<f32, 9>, rho: f32, ux: f32, uy: f32 }

fn equilibrium(rho: f32, ux: f32, uy: f32) -> array<f32, 9> {
  let usq = 1.5 * (ux * ux + uy * uy);
  let a = rho / 9.0;
  let b = rho / 36.0;
  let p = ux + uy;
  let m = uy - ux;
  return array<f32, 9>(
    rho * (4.0 / 9.0) * (1.0 - usq),
    a * (1.0 + 3.0 * ux + 4.5 * ux * ux - usq),
    a * (1.0 + 3.0 * uy + 4.5 * uy * uy - usq),
    a * (1.0 - 3.0 * ux + 4.5 * ux * ux - usq),
    a * (1.0 - 3.0 * uy + 4.5 * uy * uy - usq),
    b * (1.0 + 3.0 * p + 4.5 * p * p - usq),
    b * (1.0 + 3.0 * m + 4.5 * m * m - usq),
    b * (1.0 - 3.0 * p + 4.5 * p * p - usq),
    b * (1.0 - 3.0 * m + 4.5 * m * m - usq));
}

// Collide one cell: MODE 0 single rate, 1 regularised, 2 entropic.
fn relax(given: array<f32, 9>, tau0: f32) -> Cell {
  var fi = given;
  let rho = fi[0] + fi[1] + fi[2] + fi[3] + fi[4] + fi[5] + fi[6] + fi[7] + fi[8];
  let inv = 1.0 / rho;
  let ux = (fi[1] + fi[5] + fi[8] - fi[3] - fi[6] - fi[7]) * inv;
  let uy = (fi[2] + fi[5] + fi[6] - fi[4] - fi[7] - fi[8]) * inv;
  var eq = equilibrium(rho, ux, uy);
  var neq: array<f32, 9>;
  for (var q = 0u; q < 9u; q++) { neq[q] = fi[q] - eq[q]; }
  // the stress the cell carries, and the sub-grid viscosity it calls for
  let diag = neq[5] + neq[6] + neq[7] + neq[8];
  let pxx = neq[1] + neq[3] + diag;
  let pyy = neq[2] + neq[4] + diag;
  let pxy = neq[5] - neq[6] + neq[7] - neq[8];
  let stress = sqrt(pxx * pxx + pyy * pyy + 2.0 * pxy * pxy);
  let tau = 0.5 * (tau0 + sqrt(tau0 * tau0 + P.cs_term * stress * inv));
  let omega = 1.0 / tau;
  var c: Cell;
  c.rho = rho; c.ux = ux; c.uy = uy;
  if (MODE == 0u) {
    for (var q = 0u; q < 9u; q++) { c.f[q] = fi[q] - omega * neq[q]; }
  } else if (MODE == 1u) {
    let keep = 1.0 - omega;
    for (var q = 0u; q < 9u; q++) {
      let cx = f32(CX[q]);
      let cy = f32(CY[q]);
      let reg = 4.5 * WT[q] * ((cx * cx - 1.0 / 3.0) * pxx + (cy * cy - 1.0 / 3.0) * pyy + 2.0 * cx * cy * pxy);
      c.f[q] = eq[q] + keep * reg;
    }
  } else {
    // split the departure from equilibrium into the shear part and the rest
    let normal = 0.25 * (pxx - pyy);
    let shear = 0.25 * pxy;
    var ds = array<f32, 9>(0.0, normal, -normal, normal, -normal, shear, -shear, shear, -shear);
    var sh = 0.0;
    var hh = 0.0;
    var dh: array<f32, 9>;
    for (var q = 0u; q < 9u; q++) {
      dh[q] = neq[q] - ds[q];
      let w = dh[q] / eq[q];
      sh += ds[q] * w;
      hh += dh[q] * w;
    }
    let beta = 0.5 * omega;
    var gamma = 2.0;
    if (hh > 1e-24) { gamma = 2.0 * tau - (2.0 - 2.0 * tau) * sh / hh; }
    for (var q = 0u; q < 9u; q++) { c.f[q] = fi[q] - beta * (2.0 * ds[q] + gamma * dh[q]); }
  }
  return c;
}

fn tau_at(i: u32) -> f32 {
  if (i > P.sponge_from) {
    let t = f32(i - P.sponge_from) / f32(P.nx - P.sponge_from);
    return P.tau + 0.5 * t * t;
  }
  return P.tau;
}

// Stream into and collide the fluid cell (i, j), which is not in the first or last column.
// With \`tally\`, the push on each wall link is added to the running totals.
fn cell(i: u32, j: u32, tally: bool) -> Cell {
  let nx = P.nx;
  let n = P.n;
  let idx = j * nx + i;
  let k = kind[idx];
  var fi: array<f32, 9>;
  fi[0] = src[idx];
  if (k == 0u && j > 0u && j + 1u < P.ny) {
    // open fluid: nothing but neighbours
    fi[1] = src[n + idx - 1u];
    fi[2] = src[2u * n + idx - nx];
    fi[3] = src[3u * n + idx + 1u];
    fi[4] = src[4u * n + idx + nx];
    fi[5] = src[5u * n + idx - nx - 1u];
    fi[6] = src[6u * n + idx - nx + 1u];
    fi[7] = src[7u * n + idx + nx + 1u];
    fi[8] = src[8u * n + idx + nx - 1u];
  } else {
    for (var q = 1u; q < 9u; q++) {
      let a = i32(i) - CX[q];
      let b = i32(j) - CY[q];
      let o = OPP[q];
      if (b < 0 || b >= i32(P.ny)) {
        // top or bottom of the tunnel: is the cell the mirrored stream would come from a body?
        var side = 0u;
        if (CX[q] == 1) { side = (k >> 2u) & 1u; } else if (CX[q] == -1) { side = k & 1u; }
        if (SLIP && side == 0u) { fi[q] = src[MIRROR[q] * n + j * nx + u32(a)]; } else { fi[q] = src[o * n + idx]; }
      } else if (((k >> (o - 1u)) & 1u) == 1u) {
        fi[q] = src[o * n + idx]; // bounced back off a body; refined just below
      } else {
        fi[q] = src[q * n + u32(b) * nx + u32(a)];
      }
    }
    // the body's wall, placed where the outline really is; and the push on the body
    if ((k & 255u) != 0u) {
      let rec = (k >> 9u) * 8u;
      for (var d = 1u; d < 9u; d++) {
        if (((k >> (d - 1u)) & 1u) == 0u) { continue; }
        let back = OPP[d];
        let out = src[d * n + idx];
        let q = wall[rec + d - 1u];
        var returned = out;
        if (q < 0.5) {
          let bj = i32(j) - CY[d];
          if (bj >= 0 && bj < i32(P.ny) && ((k >> (back - 1u)) & 1u) == 0u) {
            let behind = u32(bj) * nx + u32(i32(i) - CX[d]);
            returned = 2.0 * q * out + (1.0 - 2.0 * q) * src[d * n + behind];
          }
        } else {
          returned = out / (2.0 * q) + (2.0 * q - 1.0) / (2.0 * q) * src[back * n + idx];
        }
        fi[back] = returned;
        if (tally) { push[rec + d - 1u] += out + returned; }
      }
    }
  }
  return relax(fi, tau_at(i));
}

@compute @workgroup_size(8, 8)
fn step(@builtin(global_invocation_id) g: vec3<u32>) {
  let i = g.x;
  let j = g.y;
  if (i >= P.nx || j >= P.ny) { return; }
  let n = P.n;
  let idx = j * P.nx + i;
  if ((kind[idx] & 256u) != 0u) { return; }
  if (i > 0u && i + 1u < P.nx) {
    var c = cell(i, j, true);
    for (var q = 0u; q < 9u; q++) { dst[q * n + idx] = c.f[q]; }
    return;
  }
  // inlet: the set velocity, at the density of the fluid next to it. Outlet: lets pressure
  // waves leave instead of bouncing them back. Both carry over the neighbour's departure
  // from equilibrium, so each works out what its neighbour does this step.
  var inner = 1u;
  if (i > 0u) { inner = P.nx - 2u; }
  var c = cell(inner, j, false);
  var eq_m = equilibrium(c.rho, c.ux, c.uy);
  var re = c.rho;
  var ue = P.inlet;
  var ve = 0.0;
  if (i == 0u) {
    if (PARABOLIC) {
      let y = f32(j) + 0.5;
      let h = f32(P.ny);
      ue = 6.0 * P.inlet * y * (h - y) / (h * h);
    } else {
      ve = P.sway * sin(PI * (f32(j) + 0.5) / f32(P.ny));
    }
  } else {
    // what this cell was set to on the last step
    var r0 = 0.0;
    var mx = 0.0;
    var my = 0.0;
    for (var q = 0u; q < 9u; q++) {
      let v = src[q * n + idx];
      r0 += v;
      mx += f32(CX[q]) * v;
      my += f32(CY[q]) * v;
    }
    let u0 = mx / r0;
    let v0 = my / r0;
    let out = (u0 + CS) * (CS * CS * (r0 - c.rho) + r0 * CS * (u0 - c.ux));
    let back = P.pull * CS * CS * (r0 - 1.0);
    re = clamp(r0 - (out + back) / (2.0 * CS * CS), 0.5, 2.0);
    ue = clamp(u0 - (out - back) / (2.0 * r0 * CS), -0.4, 0.4);
    // the cross-stream speed is carried out with the flow; if the flow turns back in, it comes in square
    var v1 = 0.9 * v0;
    if (u0 > 0.0) { v1 = v0 - u0 * (v0 - c.uy); }
    ve = clamp(v1, -0.4, 0.4);
  }
  var eq_e = equilibrium(re, ue, ve);
  for (var q = 0u; q < 9u; q++) { dst[q * n + idx] = eq_e[q] + c.f[q] - eq_m[q]; }
}
`;

/** Density and velocity of every cell from what it holds, and a flag raised if any has run away. */
const MOMENTS = /* wgsl */ `
${LATTICE}
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> f: array<f32>;
@group(0) @binding(2) var<storage, read> kind: array<u32>;
@group(0) @binding(3) var<storage, read_write> field: array<f32>;
@group(0) @binding(4) var<storage, read_write> alarm: array<atomic<u32>>;

fn wild(v: f32) -> bool { return (bitcast<u32>(v) & 0x7f800000u) == 0x7f800000u; }

@compute @workgroup_size(8, 8)
fn moments(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= P.nx || g.y >= P.ny) { return; }
  let n = P.n;
  let idx = g.y * P.nx + g.x;
  var rho = 0.0;
  var mx = 0.0;
  var my = 0.0;
  for (var q = 0u; q < 9u; q++) {
    let v = f[q * n + idx];
    rho += v;
    mx += f32(CX[q]) * v;
    my += f32(CY[q]) * v;
  }
  let ux = mx / rho;
  let uy = my / rho;
  field[idx] = rho;
  field[n + idx] = ux;
  field[2u * n + idx] = uy;
  if ((kind[idx] & 256u) != 0u) { return; }
  let sound = rho > 0.2 && rho < 5.0 && abs(ux) < 0.6 && abs(uy) < 0.6;
  if (!sound || wild(rho) || wild(ux) || wild(uy)) { atomicStore(&alarm[0], 1u); }
}
`;

/** The density of the undisturbed stream just inside the inlet, which pressure is measured from. */
const PROBE = /* wgsl */ `
${LATTICE}
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> field: array<f32>;
@group(0) @binding(2) var<storage, read_write> stat: array<f32>;

@compute @workgroup_size(1)
fn probe() {
  var sum = 0.0;
  for (var j = 0u; j < P.ny; j++) { sum += field[j * P.nx + 2u]; }
  stat[0] = sum / f32(P.ny);
}
`;

/** Carry the smoke markers along: the same walk as Smoke.advance in render.ts. A marker with x below zero is spent. */
const SMOKE = /* wgsl */ `
struct Drift { nx: u32, ny: u32, n: u32, steps: u32, since: u32, every: u32, head: u32, length: u32, lines: u32, pad0: u32, pad1: u32, pad2: u32 }
@group(0) @binding(0) var<uniform> S: Drift;
@group(0) @binding(1) var<storage, read> field: array<f32>;
@group(0) @binding(2) var<storage, read> kind: array<u32>;
@group(0) @binding(3) var<storage, read_write> markers: array<vec2<f32>>;

@compute @workgroup_size(64)
fn drift(@builtin(global_invocation_id) g: vec3<u32>) {
  let p = g.x;
  if (p >= S.lines * S.length) { return; }
  let line = p / S.length;
  let slot = p % S.length;
  var x = markers[p].x;
  var y = markers[p].y;
  var left = S.steps;
  var since = S.since;
  var head = S.head;
  while (left > 0u) {
    let h = min(left, 8u);
    left -= h;
    if (x >= 0.0) {
      let fx = x - 0.5;
      let fy = y - 0.5;
      let i = u32(max(fx, 0.0));
      let j = u32(max(fy, 0.0));
      if (fx < 0.0 || fy < 0.0 || i + 1u >= S.nx || j + 1u >= S.ny) {
        x = -1.0;
      } else {
        let c = j * S.nx + i;
        if (((kind[c] | kind[c + 1u] | kind[c + S.nx] | kind[c + S.nx + 1u]) & 256u) != 0u) {
          x = -1.0;
        } else {
          let a = fx - f32(i);
          let b = fy - f32(j);
          let u = S.n + c;
          let v = 2u * S.n + c;
          x += f32(h) * ((1.0 - b) * ((1.0 - a) * field[u] + a * field[u + 1u]) + b * ((1.0 - a) * field[u + S.nx] + a * field[u + S.nx + 1u]));
          y += f32(h) * ((1.0 - b) * ((1.0 - a) * field[v] + a * field[v + 1u]) + b * ((1.0 - a) * field[v + S.nx] + a * field[v + S.nx + 1u]));
        }
      }
    }
    since += h * 1024u;
    if (since >= S.every) {
      since -= S.every;
      head = (head + 1u) % S.length;
      if (slot == head) {
        x = 1.5;
        y = (f32(line) + 0.5) / f32(S.lines) * f32(S.ny);
      }
    }
  }
  markers[p] = vec2<f32>(x, y);
}
`;

/** Colour every cell, top row first: the same pictures as paintField in render.ts. */
const PAINT = /* wgsl */ `
struct View { nx: u32, ny: u32, n: u32, mode: u32, k: f32, pad0: u32, pad1: u32, pad2: u32 }
@group(0) @binding(0) var<uniform> V: View;
@group(0) @binding(1) var<storage, read> field: array<f32>;
@group(0) @binding(2) var<storage, read> kind: array<u32>;
@group(0) @binding(3) var<storage, read> colours: array<u32>;
@group(0) @binding(4) var<storage, read> stat: array<f32>;
@group(0) @binding(5) var<storage, read_write> pixels: array<u32>;

fn body(c: u32) -> bool { return (kind[c] & 256u) != 0u; }

@compute @workgroup_size(8, 8)
fn paint(@builtin(global_invocation_id) g: vec3<u32>) {
  if (g.x >= V.nx || g.y >= V.ny) { return; }
  let i = g.x;
  let j = V.ny - 1u - g.y;
  let c = j * V.nx + i;
  let at = g.y * V.nx + i;
  if (body(c)) { pixels[at] = 0u; return; }
  let ux = field[V.n + c];
  let uy = field[2u * V.n + c];
  var t = 0;
  if (V.mode == 0u) {
    t = i32(sqrt(ux * ux + uy * uy) * V.k);
  } else if (V.mode == 1u) {
    t = i32(127.5 + (field[c] - stat[0]) * V.k);
  } else {
    // spin of the fluid: anticlockwise positive. Nothing next to walls and bodies.
    var e = c;
    if (i + 1u < V.nx) { e = c + 1u; }
    var w = c;
    if (i > 0u) { w = c - 1u; }
    var up = c;
    if (j + 1u < V.ny) { up = c + V.nx; }
    var down = c;
    if (j > 0u) { down = c - V.nx; }
    var dvdx = 0.0;
    if (!body(e) && !body(w)) { dvdx = (field[2u * V.n + e] - field[2u * V.n + w]) / f32(max(e - w, 1u)); }
    var dudy = 0.0;
    if (!body(up) && !body(down)) { dudy = (field[V.n + up] - field[V.n + down]) / f32(max((up - down) / V.nx, 1u)); }
    let v = (dvdx - dudy) * V.k;
    // squash the ends so strong shear layers do not wash the picture out
    t = i32(127.5 + v / (1.0 + abs(v) / 127.5));
  }
  pixels[at] = colours[u32(clamp(t, 0, 255))];
}
`;

const VENDORS: Record<string, string> = { nvidia: 'NVIDIA', intel: 'Intel', amd: 'AMD', apple: 'Apple', qualcomm: 'Qualcomm', arm: 'Arm', microsoft: 'Microsoft' };

let shared: Promise<Gpu | null> | null = null;
let losses = 0;

const storage = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } });

async function openGpu(): Promise<Gpu | null> {
  if (typeof navigator === 'undefined' || !navigator.gpu || losses > 1) return null;
  // On a laptop with two graphics cards, ask for the fast one
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) return null;
  const info = adapter.info ?? ({} as Partial<GPUAdapterInfo>);
  const software = !!((info as { isFallbackAdapter?: boolean }).isFallbackAdapter ?? (adapter as { isFallbackAdapter?: boolean }).isFallbackAdapter) || /swiftshader|llvmpipe|basic render/i.test(`${info.architecture} ${info.description} ${info.device}`);
  const vendor = (info.vendor ?? '').toLowerCase();
  const label = software ? 'software graphics' : info.description || (VENDORS[vendor] ? `${VENDORS[vendor]} graphics card` : 'graphics card');
  const device = await adapter.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize } });
  const uniform = (dynamic: boolean, size = 48): GPUBindGroupLayoutEntry => ({ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: dynamic, minBindingSize: size } });
  const layouts: Gpu['layouts'] = {
    step: device.createBindGroupLayout({ entries: [uniform(true), storage(1, 'read-only-storage'), storage(2, 'storage'), storage(3, 'read-only-storage'), storage(4, 'read-only-storage'), storage(5, 'storage')] }),
    moments: device.createBindGroupLayout({ entries: [uniform(true), storage(1, 'read-only-storage'), storage(2, 'read-only-storage'), storage(3, 'storage'), storage(4, 'storage')] }),
    probe: device.createBindGroupLayout({ entries: [uniform(true), storage(1, 'read-only-storage'), storage(2, 'storage')] }),
    smoke: device.createBindGroupLayout({ entries: [uniform(false), storage(1, 'read-only-storage'), storage(2, 'read-only-storage'), storage(3, 'storage')] }),
    paint: device.createBindGroupLayout({ entries: [uniform(false, 32), storage(1, 'read-only-storage'), storage(2, 'read-only-storage'), storage(3, 'read-only-storage'), storage(4, 'read-only-storage'), storage(5, 'storage')] }),
  };
  const compute = (layout: GPUBindGroupLayout, code: string, entryPoint: string) => device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module: device.createShaderModule({ code }), entryPoint } });
  const gpu: Gpu = {
    device, label, software, lost: false, broken: null, layouts, stepPipes: new Map(),
    moments: compute(layouts.moments, MOMENTS, 'moments'), probe: compute(layouts.probe, PROBE, 'probe'), smoke: compute(layouts.smoke, SMOKE, 'drift'), paint: compute(layouts.paint, PAINT, 'paint'),
  };
  void device.lost.then((info) => { gpu.lost = true; gpu.broken ??= `The graphics card stopped answering${info.message ? `: ${info.message}` : '.'}`; losses++; shared = null; });
  device.addEventListener('uncapturederror', (e) => { gpu.broken ??= (e as GPUUncapturedErrorEvent).error.message; });
  return gpu;
}

/** The graphics card, opened once. Null where there is none that WebGPU can use. */
function gpuDevice(): Promise<Gpu | null> {
  shared ??= openGpu().catch(() => null);
  return shared;
}

/** Mean force on each body (x then y) over a run of steps */
export interface ForceSample { steps: number; forces: Float64Array }
/** How a picture of the field is coloured: 0 speed, 1 pressure, 2 vorticity; the scale onto the colours; and the 256 colours */
interface Look { mode: number; k: number; colours: Uint32Array }
const sameLook = (a: Look | null, b: Look | null) => !!a && !!b && a.mode === b.mode && a.k === b.k && a.colours === b.colours;
interface Batch { done: number; /** Time the card spent on this lot alone */ ms: number; bad: boolean; samples: ForceSample[]; pixels: Uint8ClampedArray<ArrayBuffer> | null; smoke: { target: SmokeTarget; after: SmokeState; data: Float32Array } | null }

export class GpuFlowEngine implements Pick<Fields, 'grid' | 'solid'> {
  readonly kind = 'gpu' as const;
  grid: FlowGrid = { nx: 0, ny: 0, bodyCells: [], wallLinks: [] };
  /** 0 where there is fluid, otherwise the number of the body, counting from 1 */
  solid = new Uint8Array(0);
  /** Steps whose results are in */
  steps = 0;
  diverged = false;
  /** Four numbers per body, as the processor engine gives them: force in x and y over the last few steps, then averaged over the last lot sent */
  forces = new Float64Array(0);

  /** Called when the results of a lot of steps come in, so the next can be sent without waiting for a frame */
  arrived: (() => void) | null = null;

  private epoch = 0;
  private sent = 0;
  /** Lots sent whose results are not in yet; results in, oldest first, and those that came in out of turn */
  private flying = 0;
  private results: Batch[] = [];
  private early = new Map<number, Batch>();
  private launched = 0; private landed = 0; private lastLanding = 0;
  private trouble: string | null = null;
  private cur = 0;
  private config: FlowConfig | null = null;
  private fixed = { spongeFrom: 0, tau: 0, csTerm: 0, pull: 0 };
  private buffers: GPUBuffer[] = [];
  private f: GPUBuffer[] = [];
  private field!: GPUBuffer; private kinds!: GPUBuffer; private push!: GPUBuffer; private alarm!: GPUBuffer; private stat!: GPUBuffer; private params!: GPUBuffer; private view!: GPUBuffer;
  private stepPipe!: GPUComputePipeline;
  private stepGroups: GPUBindGroup[] = []; private momentGroups: GPUBindGroup[] = []; private probeGroup!: GPUBindGroup;
  /** Buffers the results are read back through: those not in use, and all of them */
  private spare: GPUBuffer[] = []; private staging = new Set<GPUBuffer>();
  /** Wall links by where their push is kept, with the body and direction of each */
  private linkAt = new Uint32Array(0); private linkBody = new Uint8Array(0); private linkDir = new Uint8Array(0);
  private records = 0;
  private smoke: { target: SmokeTarget; state: SmokeState; markers: GPUBuffer; settings: GPUBuffer; group: GPUBindGroup } | null = null;
  /** Counts pictures as they arrive, so a view can tell when there is a new one to show */
  pictureVersion = 0;
  private pixels!: GPUBuffer;
  private shown: HTMLCanvasElement | null = null;
  private palettes = new WeakMap<Uint32Array, GPUBindGroup>();
  /** The look asked for, the look of the last picture sent for, and whether one is on its way outside a lot of steps */
  private want: Look | null = null; private made: Look | null = null; private painting = false;

  private constructor(private gpu: Gpu, private x: LayoutExports) {}

  /** Null where there is no graphics card to use. A software stand-in counts only if `software` says so. */
  static async create(software = false): Promise<GpuFlowEngine | null> {
    const gpu = await gpuDevice();
    if (!gpu || (gpu.software && !software)) return null;
    const instance = await WebAssembly.instantiate(await solverModule(), {});
    return new GpuFlowEngine(gpu, instance.exports as unknown as LayoutExports);
  }

  get label() { return this.gpu.label; }
  /** Why the card can no longer be used, if it cannot */
  get failed(): string | null { return this.gpu.broken ?? this.trouble; }
  /** Holding as many lots of steps as it may: `launch` would send nothing */
  get busy() { return this.flying >= IN_FLIGHT; }

  private buffer(size: number, usage: number, fill?: (bytes: ArrayBuffer) => void): GPUBuffer {
    const b = this.gpu.device.createBuffer({ size: Math.max(16, Math.ceil(size / 4) * 4), usage, mappedAtCreation: !!fill });
    if (fill) { fill(b.getMappedRange()); b.unmap(); }
    this.buffers.push(b);
    return b;
  }

  /** Begin a new run, dropping any before it. Throws with a message a person can act on. */
  start(config: FlowConfig): FlowGrid {
    const { device, layouts } = this.gpu, x = this.x;
    const reply = JSON.parse(callWasm(x, x.tbx_flow_layout, JSON.stringify(config))) as Reply<FlowGrid & { links: number }>;
    if (!reply.ok || !reply.result) throw new Error(reply.error ?? 'The flow solver gave no answer.');
    const { nx, ny, bodyCells, wallLinks, links } = reply.result, n = nx * ny;
    if (36 * n > Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize)) { x.tbx_flow_stop(); throw new Error('The grid is too large for this graphics card.'); }
    this.release();
    this.solid = new Uint8Array(x.memory.buffer, x.tbx_flow_layout_field(0), n).slice();
    const packed = new Uint32Array(x.memory.buffer, x.tbx_flow_layout_field(1), 3 * links), bits = new Float32Array(packed.buffer, packed.byteOffset, packed.length);

    // what surrounds each cell, and the walls its links meet
    const kind = new Uint32Array(n);
    for (let c = 0; c < n; c++) if (this.solid[c]) kind[c] = 256;
    let records = 0;
    for (let l = 0, last = -1; l < links; l++) { if (packed[3 * l] !== last) { last = packed[3 * l]; records++; } }
    const wall = new Float32Array(Math.max(1, records) * 8).fill(1);
    this.linkAt = new Uint32Array(links); this.linkBody = new Uint8Array(links); this.linkDir = new Uint8Array(links);
    for (let l = 0, last = -1, rec = -1; l < links; l++) {
      const c = packed[3 * l], dir = packed[3 * l + 1] & 255;
      if (c !== last) { last = c; rec++; kind[c] |= rec << 9; }
      kind[c] |= 1 << (dir - 1);
      wall[rec * 8 + dir - 1] = bits[3 * l + 2];
      this.linkAt[l] = rec * 8 + dir - 1; this.linkBody[l] = (packed[3 * l + 1] >> 8) & 255; this.linkDir[l] = dir;
    }
    this.records = Math.max(1, records);
    x.tbx_flow_stop();

    const S = GPUBufferUsage.STORAGE, SRC = GPUBufferUsage.COPY_SRC, DST = GPUBufferUsage.COPY_DST;
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    const rest = (bytes: ArrayBuffer) => { const a = new Float32Array(bytes); for (let q = 0; q < 9; q++) a.fill(WEIGHTS[q], q * n, (q + 1) * n); };
    this.f = [this.buffer(36 * n, S, rest), this.buffer(36 * n, S, rest)];
    this.field = this.buffer(12 * n, S | SRC, (bytes) => new Float32Array(bytes).fill(1, 0, n));
    this.kinds = this.buffer(4 * n, S, (bytes) => new Uint32Array(bytes).set(kind));
    const walls = this.buffer(wall.byteLength, S, (bytes) => new Float32Array(bytes).set(wall));
    this.push = this.buffer(wall.byteLength, S | SRC | DST);
    this.alarm = this.buffer(16, S | SRC | DST);
    this.stat = this.buffer(16, S | SRC, (bytes) => new Float32Array(bytes).fill(1));
    this.params = this.buffer(MAX_BATCH * SLOT, GPUBufferUsage.UNIFORM | DST);
    this.view = this.buffer(32, GPUBufferUsage.UNIFORM | DST);
    this.pixels = this.buffer(4 * n, S | SRC);

    const mode = config.collision === 'entropic' ? 2 : config.collision === 'regularized' ? 1 : 0, slip = config.walls !== 'noSlip', parabolic = config.profile === 'parabolic';
    const key = `${mode}${slip}${parabolic}`;
    let pipe = this.gpu.stepPipes.get(key);
    if (!pipe) this.gpu.stepPipes.set(key, (pipe = device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [layouts.step] }), compute: { module: device.createShaderModule({ code: stepShader(mode, slip, parabolic) }), entryPoint: 'step' } })));
    this.stepPipe = pipe;
    const slot = { buffer: this.params, size: 48 };
    const group = (layout: GPUBindGroupLayout, ...list: (GPUBuffer | GPUBufferBinding)[]) => device.createBindGroup({ layout, entries: list.map((b, binding) => ({ binding, resource: 'buffer' in b ? b : { buffer: b } })) });
    this.stepGroups = [0, 1].map((k) => group(layouts.step, slot, this.f[k], this.f[1 - k], this.kinds, walls, this.push));
    this.momentGroups = [0, 1].map((k) => group(layouts.moments, slot, this.f[k], this.kinds, this.field, this.alarm));
    this.probeGroup = group(layouts.probe, slot, this.field, this.stat);
    const epoch = this.epoch;
    const report = (e: GPUError | null) => { if (e && epoch === this.epoch) this.trouble ??= e instanceof GPUOutOfMemoryError ? 'The graphics card ran out of memory.' : e.message; };
    void device.popErrorScope().then(report);
    void device.popErrorScope().then(report);

    const smagorinsky = config.smagorinsky ?? 0.14;
    this.config = config;
    this.fixed = {
      spongeFrom: config.sponge === false ? nx : Math.trunc(Math.fround(nx * Math.fround(0.9))),
      tau: 3 * config.viscosity + 0.5, csTerm: 18 * Math.SQRT2 * smagorinsky * smagorinsky, pull: (0.6 * 0.5773503) / nx,
    };
    this.forces = new Float64Array(4 * bodyCells.length);
    return (this.grid = { nx, ny, bodyCells, wallLinks });
  }

  /** Hand the card up to `steps` more steps. Returns how many were sent: none while the last lot is still out. */
  launch(steps: number): number {
    const config = this.config;
    steps = Math.min(MAX_BATCH, Math.floor(steps));
    if (!config || this.busy || this.failed || this.diverged || !(steps >= 1)) return 0;
    const { device } = this.gpu, { nx, ny } = this.grid, n = nx * ny, fx = this.fixed;
    const data = new ArrayBuffer(steps * SLOT), u = new Uint32Array(data), f = new Float32Array(data);
    for (let s = 0; s < steps; s++) {
      const o = (s * SLOT) / 4, at = this.sent + s, ramping = at < config.rampSteps, t = ramping ? at / config.rampSteps : 1;
      u[o] = nx; u[o + 1] = ny; u[o + 2] = n; u[o + 3] = fx.spongeFrom;
      f[o + 4] = fx.tau; f[o + 5] = fx.csTerm; f[o + 6] = fx.pull;
      f[o + 7] = config.speed * (ramping ? 0.5 * (1 - Math.cos(Math.PI * t)) : 1);
      // a brief sideways sway while the stream is brought up to speed, to set vortex shedding off at once
      f[o + 8] = ramping && config.profile !== 'parabolic' ? 0.05 * config.speed * Math.sin(2 * Math.PI * t) * Math.sin(Math.PI * t) : 0;
    }
    device.queue.writeBuffer(this.params, 0, data);

    // The steps go in short runs, each with its own tally of the push on the walls. What comes
    // back: the alarm, the smoke, then one tally per run.
    const smoke = this.smoke, markers = smoke ? smoke.target.lines * smoke.target.length : 0;
    const look = this.want, shot = look ? 4 * n : 0;
    const pushBytes = this.records * 32, head = 16 + markers * 8 + shot, runs = Math.ceil(steps / CHUNK);
    const room = head + Math.ceil(MAX_BATCH / CHUNK) * pushBytes;
    let staging = this.spare.pop();
    if (staging && staging.size !== room) { this.staging.delete(staging); staging.destroy(); staging = undefined; }
    if (!staging) this.staging.add((staging = device.createBuffer({ size: room, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })));
    const back = staging, wx = Math.ceil(nx / 8), wy = Math.ceil(ny / 8);
    const enc = device.createCommandEncoder();
    let after: SmokeState | null = null;
    for (let r = 0, s = 0; r < runs; r++) {
      enc.clearBuffer(this.push);
      const pass = enc.beginComputePass();
      pass.setPipeline(this.stepPipe);
      for (const end = Math.min(steps, s + CHUNK); s < end; s++) {
        pass.setBindGroup(0, this.stepGroups[this.cur], [s * SLOT]);
        pass.dispatchWorkgroups(wx, wy);
        this.cur ^= 1;
      }
      if (r === runs - 1) {
        pass.setPipeline(this.gpu.moments);
        pass.setBindGroup(0, this.momentGroups[this.cur], [0]);
        pass.dispatchWorkgroups(wx, wy);
        pass.setPipeline(this.gpu.probe);
        pass.setBindGroup(0, this.probeGroup, [0]);
        pass.dispatchWorkgroups(1);
        if (smoke) {
          const t = smoke.target;
          device.queue.writeBuffer(smoke.settings, 0, new Uint32Array([nx, ny, n, steps, smoke.state.since, t.every, smoke.state.head, t.length, t.lines, 0, 0, 0]));
          pass.setPipeline(this.gpu.smoke);
          pass.setBindGroup(0, smoke.group);
          pass.dispatchWorkgroups(Math.ceil(markers / 64));
          t.roll(smoke.state, steps);
          after = { ...smoke.state };
        }
        if (look) this.paint(pass, look);
      }
      pass.end();
      enc.copyBufferToBuffer(this.push, 0, back, head + r * pushBytes, pushBytes);
    }
    enc.copyBufferToBuffer(this.alarm, 0, back, 0, 16);
    if (smoke) enc.copyBufferToBuffer(smoke.markers, 0, back, 16, markers * 8);
    if (look) enc.copyBufferToBuffer(this.pixels, 0, back, 16 + markers * 8, shot);
    device.queue.submit([enc.finish()]);

    const epoch = this.epoch, t0 = performance.now(), used = head + runs * pushBytes, turn = this.launched++;
    this.sent += steps;
    this.flying++;
    back.mapAsync(GPUMapMode.READ, 0, used).then(() => {
      if (epoch !== this.epoch) return; // a run since dropped, and its buffers with it
      const bytes = back.getMappedRange(0, used), bodies = this.grid.bodyCells.length, samples: ForceSample[] = [];
      for (let r = 0; r < runs; r++) {
        const pushed = new Float32Array(bytes, head + r * pushBytes, this.records * 8), count = Math.min(CHUNK, steps - r * CHUNK), forces = new Float64Array(2 * bodies);
        for (let l = 0; l < this.linkAt.length; l++) {
          const v = pushed[this.linkAt[l]], b = 2 * this.linkBody[l], d = this.linkDir[l];
          forces[b] += CX[d] * v; forces[b + 1] += CY[d] * v;
        }
        for (let k = 0; k < forces.length; k++) forces[k] /= count;
        samples.push({ steps: count, forces });
      }
      const bad = new Uint32Array(bytes, 0, 1)[0] !== 0;
      const pixels = look ? new Uint8ClampedArray(bytes.slice(16 + markers * 8, head)) : null;
      // the card works through the lots in turn: this one had it to itself from when the one before came in
      const now = performance.now(), ms = now - Math.max(t0, this.lastLanding);
      losses = 0; // the card is answering: an earlier loss is not held against it
      this.lastLanding = now;
      this.early.set(turn, { done: steps, ms, bad, samples, pixels, smoke: smoke && after && this.smoke === smoke ? { target: smoke.target, after, data: new Float32Array(bytes.slice(16, 16 + markers * 8)) } : null });
      back.unmap();
      this.spare.push(back);
      this.flying--;
      for (let r: Batch | undefined; (r = this.early.get(this.landed)); this.landed++) { this.early.delete(this.landed); this.results.push(r); }
      this.arrived?.();
    }, (e: Error) => { if (epoch === this.epoch) { this.flying--; this.trouble ??= this.gpu.broken ?? `The graphics card gave nothing back: ${e.message}`; } });
    return steps;
  }

  /**
   * The results of the oldest lot of steps not yet taken in, once they are there: how many steps,
   * how long the card spent on them, and the forces along the way. Ask again for any lots after it.
   */
  poll(): { done: number; ms: number; samples: ForceSample[] } | null {
    const r = this.results.shift();
    if (!r) return null;
    this.steps += r.done;
    if (r.bad) this.diverged = true;
    const last = r.samples[r.samples.length - 1].forces;
    for (let k = 0; k < last.length / 2; k++) {
      let fx = 0, fy = 0;
      for (const s of r.samples) { fx += s.forces[2 * k] * s.steps; fy += s.forces[2 * k + 1] * s.steps; }
      this.forces.set([last[2 * k], last[2 * k + 1], fx / r.done, fy / r.done], 4 * k);
    }
    if (r.smoke) {
      const { target, after, data } = r.smoke;
      for (let p = 0, count = target.x.length; p < count; p++) { target.x[p] = data[2 * p]; target.y[p] = data[2 * p + 1]; }
      target.since = after.since; target.head = after.head; target.count = after.count;
    }
    if (r.pixels) this.show(r.pixels);
    return { done: r.done, ms: r.ms, samples: r.samples };
  }

  /** Carry these smoke markers along with the flow from now on. */
  attachSmoke(target: SmokeTarget) {
    const { device, layouts } = this.gpu;
    if (this.smoke) { this.smoke.markers.destroy(); this.smoke.settings.destroy(); }
    const markers = device.createBuffer({ size: target.x.length * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC, mappedAtCreation: true });
    const at = new Float32Array(markers.getMappedRange());
    for (let p = 0; p < target.x.length; p++) { const x = target.x[p]; at[2 * p] = x >= 0 ? x : -1; at[2 * p + 1] = x >= 0 ? target.y[p] : 0; }
    markers.unmap();
    const settings = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const group = device.createBindGroup({ layout: layouts.smoke, entries: [settings, this.field, this.kinds, markers].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    this.smoke = { target, state: { since: target.since, head: target.head, count: target.count }, markers, settings, group };
  }

  /** Add the colouring of the field to a pass. */
  private paint(pass: GPUComputePassEncoder, look: Look) {
    const { device, layouts } = this.gpu, { nx, ny } = this.grid;
    let group = this.palettes.get(look.colours);
    if (!group) {
      const table = this.buffer(1024, GPUBufferUsage.STORAGE, (bytes) => new Uint32Array(bytes).set(look.colours));
      group = device.createBindGroup({ layout: layouts.paint, entries: [this.view, this.field, this.kinds, table, this.stat, this.pixels].map((buffer, binding) => ({ binding, resource: { buffer } })) });
      this.palettes.set(look.colours, group);
    }
    const settings = new ArrayBuffer(32);
    new Uint32Array(settings).set([nx, ny, nx * ny, look.mode]);
    new Float32Array(settings)[4] = look.k;
    device.queue.writeBuffer(this.view, 0, settings);
    pass.setPipeline(this.gpu.paint);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(Math.ceil(nx / 8), Math.ceil(ny / 8));
    this.made = look;
  }

  private show(pixels: Uint8ClampedArray<ArrayBuffer>) {
    const { nx, ny } = this.grid;
    if (!this.shown || pixels.length !== 4 * nx * ny) return;
    this.shown.getContext('2d')!.putImageData(new ImageData(pixels, nx, ny), 0, 0);
    this.pictureVersion++;
  }

  /** Colour the field as it stands, outside a lot of steps: for when the look changes while the flow is held. */
  private repaint(look: Look) {
    const { device } = this.gpu, n = this.grid.nx * this.grid.ny, epoch = this.epoch;
    const out = device.createBuffer({ size: 4 * n, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
    this.paint(pass, look);
    pass.end();
    enc.copyBufferToBuffer(this.pixels, 0, out, 0, 4 * n);
    device.queue.submit([enc.finish()]);
    this.painting = true;
    out.mapAsync(GPUMapMode.READ).then(() => {
      if (epoch === this.epoch) this.show(new Uint8ClampedArray(out.getMappedRange().slice(0)));
    }, () => undefined).finally(() => { out.destroy(); if (epoch === this.epoch) this.painting = false; });
  }

  /**
   * The picture of the field, one pixel per cell, top row first: `mode` is 0 speed, 1 pressure,
   * 2 vorticity, and `k` scales the quantity onto the 256 `colours`. The card colours the
   * cells after each lot of steps, so what comes back is the latest picture to have arrived;
   * `pictureVersion` moves on when there is a newer one.
   */
  picture(mode: number, k: number, colours: Uint32Array): HTMLCanvasElement {
    const { nx, ny } = this.grid;
    if (!this.shown) this.shown = document.createElement('canvas');
    if (this.shown.width !== nx || this.shown.height !== ny) { this.shown.width = nx; this.shown.height = ny; }
    this.want = { mode, k, colours };
    if (!sameLook(this.want, this.made) && !this.flying && !this.painting && this.config && !this.failed) this.repaint(this.want);
    return this.shown;
  }

  /** Fetch the whole of the fields from the card, as they stand after the steps sent so far. */
  async fields(): Promise<Fields> {
    const { device } = this.gpu, { nx, ny } = this.grid, n = nx * ny, epoch = this.epoch;
    const out = device.createBuffer({ size: 12 * n, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
      const enc = device.createCommandEncoder();
      enc.copyBufferToBuffer(this.field, 0, out, 0, 12 * n);
      device.queue.submit([enc.finish()]);
      await out.mapAsync(GPUMapMode.READ);
      if (epoch !== this.epoch) throw new Error('The flow was started again.');
      const all = new Float32Array(out.getMappedRange().slice(0));
      return { grid: this.grid, density: all.subarray(0, n), ux: all.subarray(n, 2 * n), uy: all.subarray(2 * n), solid: this.solid };
    } finally {
      out.destroy();
    }
  }

  private release() {
    this.epoch++;
    for (const b of this.buffers) b.destroy();
    this.buffers = [];
    for (const b of this.staging) b.destroy();
    this.staging.clear(); this.spare = [];
    if (this.smoke) { this.smoke.markers.destroy(); this.smoke.settings.destroy(); this.smoke = null; }
    this.palettes = new WeakMap();
    this.made = null; this.painting = false;
    if (this.shown) this.shown.width = this.shown.width; // wipe the last run's picture
    this.flying = 0; this.results = []; this.early.clear(); this.launched = 0; this.landed = 0; this.lastLanding = 0; this.trouble = null;
    this.steps = 0; this.sent = 0; this.cur = 0; this.diverged = false; this.config = null;
  }

  stop() { this.release(); this.x.tbx_flow_stop(); }
}
