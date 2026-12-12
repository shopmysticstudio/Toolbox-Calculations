// Turning the simulation's fields into a picture: a colour for every cell, and smoke lines
// carried along by the flow.
import type { FieldView } from './model';
import type { Fields } from './engine';
import type { GpuFlowEngine, SmokeState, SmokeTarget } from './gpu';

type Stop = [number, string];
const hex = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** 256 colours along a list of stops, packed for a 32-bit pixel buffer. */
function ramp(stops: Stop[]): Uint32Array {
  const out = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const [t0, c0] = stops[k], [t1, c1] = stops[k + 1];
    const f = Math.max(0, Math.min(1, (t - t0) / (t1 - t0))), a = hex(c0), b = hex(c1);
    const r = Math.round(a[0] + (b[0] - a[0]) * f), g = Math.round(a[1] + (b[1] - a[1]) * f), bl = Math.round(a[2] + (b[2] - a[2]) * f);
    out[i] = 0xff000000 | (bl << 16) | (g << 8) | r;
  }
  return out;
}

export interface Palette { speed: Stop[]; diverging: Stop[]; smoke: string; body: string }
/** On the dark canvas: still fluid is nearly black, the free stream a calm blue-green, fast fluid warm. */
export const SCREEN: Palette = {
  speed: [[0, '#0d1218'], [0.3, '#16304a'], [0.62, '#2a7d8c'], [0.8, '#9fc27a'], [0.92, '#f0c85a'], [1, '#fbefd6']],
  diverging: [[0, '#8fd6f5'], [0.25, '#2c83b8'], [0.5, '#171c22'], [0.75, '#c8662f'], [1, '#ffd08a']],
  smoke: 'rgba(232, 240, 247, 0.62)', body: '#aab6c1',
};
/** On paper: still fluid is white, fast fluid deep blue; low pressure blue, high pressure red. */
export const PAPER: Palette = {
  speed: [[0, '#ffffff'], [0.62, '#b9cfe6'], [0.8, '#6f9bcc'], [1, '#1d4e9e']],
  diverging: [[0, '#1d4e9e'], [0.5, '#f7f8f6'], [1, '#b3261e']],
  smoke: 'rgba(23, 35, 46, 0.7)', body: '#17232e',
};

/** Top of the speed scale, as a multiple of the stream speed */
export const SPEED_TOP = 1.6;
/** Pressure coefficients at the two ends of the pressure scale */
export const CP_RANGE = 1.5;

const lutCache = new Map<Stop[], Uint32Array>();
const lut = (stops: Stop[]) => { let l = lutCache.get(stops); if (!l) lutCache.set(stops, (l = ramp(stops))); return l; };
export const cssRamp = (stops: Stop[]) => `linear-gradient(90deg, ${stops.map(([t, c]) => `${c} ${(t * 100).toFixed(0)}%`).join(', ')})`;

/**
 * What a field's value is multiplied by to land on the 256 colours. Speed runs from still to
 * SPEED_TOP stream speeds; pressure and vorticity are centred on the middle colour, with full
 * colour at a pressure coefficient of CP_RANGE, and at a spin of forty stream speeds per body
 * length, which is about what a shed vortex has.
 */
function fieldScale(view: FieldView, stream: number, scaleCells: number): number {
  if (view === 'speed') return 255 / (SPEED_TOP * stream);
  if (view === 'pressure') return (2 / (3 * stream * stream)) * (127.5 / CP_RANGE);
  return (127.5 * scaleCells) / (20 * stream);
}

/**
 * Colour every cell into `image` (nx by ny, top row first). `stream` is the stream speed in
 * lattice units and `scaleCells` a length typical of the bodies, in cells, for vorticity.
 */
export function paintField(engine: Fields, view: FieldView, image: ImageData, stream: number, scaleCells: number, palette: Palette = SCREEN) {
  const { nx, ny } = engine.grid;
  const px = new Uint32Array(image.data.buffer);
  if (view === 'none') { px.fill(0); return; }
  const ux = engine.ux, uy = engine.uy, solid = engine.solid;
  if (view === 'speed') {
    const table = lut(palette.speed), k = fieldScale('speed', stream, scaleCells);
    for (let j = 0; j < ny; j++) {
      const row = j * nx, out = (ny - 1 - j) * nx;
      for (let i = 0; i < nx; i++) {
        const c = row + i;
        px[out + i] = solid[c] ? 0 : table[Math.min(255, (Math.sqrt(ux[c] * ux[c] + uy[c] * uy[c]) * k) | 0)];
      }
    }
  } else if (view === 'pressure') {
    const rho = engine.density, table = lut(palette.diverging);
    // pressure is measured from the undisturbed stream just inside the inlet
    let ref = 0;
    for (let j = 0; j < ny; j++) ref += rho[j * nx + 2];
    ref /= ny;
    const k = fieldScale('pressure', stream, scaleCells);
    for (let j = 0; j < ny; j++) {
      const row = j * nx, out = (ny - 1 - j) * nx;
      for (let i = 0; i < nx; i++) {
        const c = row + i;
        px[out + i] = solid[c] ? 0 : table[Math.max(0, Math.min(255, (127.5 + (rho[c] - ref) * k) | 0))];
      }
    }
  } else {
    const table = lut(palette.diverging), k = fieldScale('vorticity', stream, scaleCells);
    for (let j = 0; j < ny; j++) {
      const row = j * nx, out = (ny - 1 - j) * nx, up = j < ny - 1 ? nx : 0, down = j > 0 ? nx : 0;
      for (let i = 0; i < nx; i++) {
        const c = row + i;
        if (solid[c]) { px[out + i] = 0; continue; }
        const e = i < nx - 1 ? c + 1 : c, w = i > 0 ? c - 1 : c;
        // spin of the fluid: anticlockwise positive. One-sided next to walls and bodies.
        const dvdx = (solid[e] || solid[w]) ? 0 : (uy[e] - uy[w]) / (e - w || 1);
        const n = c + up, s = c - down;
        const dudy = (solid[n] || solid[s]) ? 0 : (ux[n] - ux[s]) / ((n - s) / nx || 1);
        const v = (dvdx - dudy) * k;
        // squash the ends so strong shear layers do not wash the picture out
        px[out + i] = table[Math.max(0, Math.min(255, (127.5 + v / (1 + Math.abs(v) / 127.5)) | 0))];
      }
    }
  }
}

/** Speed at a point in cell coordinates, blended from the four cells around it. Null inside a body or outside the tunnel. */
export function sample(engine: Fields, x: number, y: number): [number, number] | null {
  const { nx, ny } = engine.grid;
  const fx = x - 0.5, fy = y - 0.5;
  const i = Math.floor(fx), j = Math.floor(fy);
  if (i < 0 || j < 0 || i >= nx - 1 || j >= ny - 1) return null;
  const c = j * nx + i, solid = engine.solid;
  if (solid[c] || solid[c + 1] || solid[c + nx] || solid[c + nx + 1]) return null;
  const ux = engine.ux, uy = engine.uy, a = fx - i, b = fy - j;
  return [
    (1 - b) * ((1 - a) * ux[c] + a * ux[c + 1]) + b * ((1 - a) * ux[c + nx] + a * ux[c + nx + 1]),
    (1 - b) * ((1 - a) * uy[c] + a * uy[c + 1]) + b * ((1 - a) * uy[c + nx] + a * uy[c + nx + 1]),
  ];
}

/**
 * Smoke: a rake of points at the inlet each let go of a marker every so often; the markers
 * drift with the flow, and a line through each point's markers is what a smoke wire shows.
 */
export class Smoke implements SmokeTarget {
  /** Where each marker is, in cells. A marker that has left the tunnel or met a body has no x (or one below zero). */
  x: Float32Array; y: Float32Array;
  /** The marker let go last on each line, how many each line has, and how long since, in 1024ths of a step */
  head = 0; count = 0; since = 0;
  readonly lines: number; readonly length: number;
  /** A new marker each time the stream has moved three cells: that long, in 1024ths of a step */
  readonly every: number;
  private rows: Float32Array;
  constructor(private nx: number, private ny: number, stream: number) {
    this.lines = Math.max(8, Math.min(40, Math.round(ny / 7)));
    this.length = Math.ceil((nx / 3) * 1.5);
    this.every = Math.max(1024, Math.round((3 / stream) * 1024));
    this.x = new Float32Array(this.lines * this.length).fill(NaN);
    this.y = new Float32Array(this.lines * this.length).fill(NaN);
    this.rows = Float32Array.from({ length: this.lines }, (_, k) => ((k + 0.5) / this.lines) * ny);
  }

  /** Move the release schedule on by `steps`, as `advance` does, without touching the markers. */
  roll(state: SmokeState, steps: number) {
    for (let left = steps; left > 0;) {
      const h = Math.min(left, 8);
      left -= h;
      state.since += h * 1024;
      if (state.since >= this.every) { state.since -= this.every; state.head = (state.head + 1) % this.length; state.count = Math.min(this.length, state.count + 1); }
    }
  }

  /** Carry the markers along for `steps` time steps of the simulation. (The graphics-card engine does the same walk itself.) */
  advance(engine: Fields, steps: number) {
    const { nx, ny } = this, ux = engine.ux, uy = engine.uy, solid = engine.solid;
    let left = steps;
    while (left > 0) {
      const h = Math.min(left, 8);
      left -= h;
      for (let p = 0; p < this.x.length; p++) {
        const x = this.x[p];
        if (!(x >= 0)) continue;
        const y = this.y[p], fx = x - 0.5, fy = y - 0.5, i = fx | 0, j = fy | 0;
        if (fx < 0 || fy < 0 || i >= nx - 1 || j >= ny - 1) { this.x[p] = NaN; continue; }
        const c = j * nx + i;
        if (solid[c] || solid[c + 1] || solid[c + nx] || solid[c + nx + 1]) { this.x[p] = NaN; continue; }
        const a = fx - i, b = fy - j;
        this.x[p] = x + h * ((1 - b) * ((1 - a) * ux[c] + a * ux[c + 1]) + b * ((1 - a) * ux[c + nx] + a * ux[c + nx + 1]));
        this.y[p] = y + h * ((1 - b) * ((1 - a) * uy[c] + a * uy[c + 1]) + b * ((1 - a) * uy[c + nx] + a * uy[c + nx + 1]));
      }
      this.since += h * 1024;
      if (this.since >= this.every) {
        this.since -= this.every;
        this.head = (this.head + 1) % this.length;
        this.count = Math.min(this.length, this.count + 1);
        for (let k = 0; k < this.lines; k++) { this.x[k * this.length + this.head] = 1.5; this.y[k * this.length + this.head] = this.rows[k]; }
      }
    }
  }

  /** Draw the lines. `sx` and `sy` turn cell coordinates into canvas coordinates. */
  draw(ctx: CanvasRenderingContext2D, sx: (x: number) => number, sy: (y: number) => number, colour: string, width = 1.1) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let k = 0; k < this.lines; k++) {
      let pen = false, lastX = 0, lastY = 0;
      for (let n = 0; n < this.count; n++) {
        const p = k * this.length + ((this.head - n + this.length) % this.length), x = this.x[p];
        // a gap in the line where a marker was lost, or where neighbours have been pulled far apart
        if (!(x >= 0) || (pen && Math.abs(x - lastX) + Math.abs(this.y[p] - lastY) > 14)) { pen = false; if (!(x >= 0)) continue; }
        if (pen) ctx.lineTo(sx(x), sy(this.y[p])); else ctx.moveTo(sx(x), sy(this.y[p]));
        pen = true; lastX = x; lastY = this.y[p];
      }
    }
    ctx.stroke();
  }
}

/**
 * Streamlines of the flow as it stands, for a still picture: lines started across the inlet
 * and followed downstream. Returned in cell coordinates.
 */
export function streamlines(engine: Fields, count: number): [number, number][][] {
  const { nx, ny } = engine.grid, out: [number, number][][] = [];
  for (let k = 0; k < count; k++) {
    const line: [number, number][] = [];
    let x = 1.5, y = ((k + 0.5) / count) * ny;
    for (let n = 0; n < nx * 6; n++) {
      const u = sample(engine, x, y);
      if (!u) break;
      const speed = Math.hypot(u[0], u[1]);
      if (speed < 1e-6) break;
      if (n % 3 === 0) line.push([x, y]);
      // half a cell at a time, with a midpoint correction
      const h = 0.5 / speed, m = sample(engine, x + 0.5 * h * u[0], y + 0.5 * h * u[1]) ?? u;
      x += h * m[0]; y += h * m[1];
    }
    if (line.length > 4) out.push(line);
  }
  return out;
}

interface Buffers { image: ImageData; canvas: HTMLCanvasElement }
const buffers = new WeakMap<Fields, Buffers>();

export interface TunnelPicture {
  field: FieldView; palette: Palette;
  /** Where the tunnel's top-left corner goes on the canvas, and its size there */
  x: number; y: number; w: number; h: number;
  /** Stream speed in lattice units, and a length typical of the bodies in cells */
  stream: number; scaleCells: number;
  smoke?: Smoke | null;
  /** Fill the bodies in; leave out when something else draws them on top */
  bodies?: [number, number][][];
}

/**
 * Paint the tunnel as it stands onto a canvas: the coloured field, then smoke, then the bodies.
 * The field comes from the numbers in `engine`, or, with the graphics-card engine, is drawn on
 * the card and copied across.
 */
export function drawTunnel(ctx: CanvasRenderingContext2D, engine: Fields | GpuFlowEngine, p: TunnelPicture) {
  const { nx, ny } = engine.grid;
  ctx.imageSmoothingEnabled = true;
  if ('picture' in engine) {
    if (p.field !== 'none') ctx.drawImage(engine.picture(p.field === 'speed' ? 0 : p.field === 'pressure' ? 1 : 2, fieldScale(p.field, p.stream, p.scaleCells), lut(p.field === 'speed' ? p.palette.speed : p.palette.diverging)), p.x, p.y, p.w, p.h);
  } else {
    let b = buffers.get(engine);
    if (!b || b.image.width !== nx || b.image.height !== ny) {
      const canvas = document.createElement('canvas');
      canvas.width = nx; canvas.height = ny;
      buffers.set(engine, (b = { image: new ImageData(nx, ny), canvas }));
    }
    paintField(engine, p.field, b.image, p.stream, p.scaleCells, p.palette);
    b.canvas.getContext('2d')!.putImageData(b.image, 0, 0);
    ctx.drawImage(b.canvas, p.x, p.y, p.w, p.h);
  }
  const sx = (x: number) => p.x + (x / nx) * p.w, sy = (y: number) => p.y + p.h - (y / ny) * p.h;
  if (p.smoke) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(p.x, p.y, p.w, p.h);
    ctx.clip();
    p.smoke.draw(ctx, sx, sy, p.palette.smoke, Math.max(1.1, p.w / 1100));
    ctx.restore();
  }
  if (p.bodies) {
    ctx.fillStyle = p.palette.body;
    for (const ring of p.bodies) {
      ctx.beginPath();
      ring.forEach(([x, y], i) => (i ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y))));
      ctx.closePath();
      ctx.fill();
    }
  }
}
