// Straight beam solver: Euler–Bernoulli finite elements (direct stiffness).
//
// Conventions (SI throughout):
//   x runs along the beam from 0 to length.
//   Forces and deflection are positive upward; a gravity load is negative.
//   Applied couples and slope are positive counter-clockwise.
//   Bending moment is positive sagging (tension in the bottom fibre); shear V = dM/dx.

import { solveBanded } from './banded';

export type Support =
  | { x: number; type: 'pin' | 'roller' }
  | { x: number; type: 'fixed' }
  /** Slope held, deflection free */
  | { x: number; type: 'guide' }
  /** Linear spring k (N/m) and optional rotational spring kr (N·m/rad) */
  | { x: number; type: 'spring'; k: number; kr?: number };

export type Load =
  | { type: 'point'; x: number; F: number }
  | { type: 'moment'; x: number; M: number }
  /** Line load from x0 to x1 varying linearly from w0 to w1 (N/m) */
  | { type: 'dist'; x0: number; x1: number; w0: number; w1: number };

export interface StiffnessSegment { x0: number; x1: number; EI: number }

export interface BeamModel {
  length: number;
  /** Flexural rigidity E·I (N·m²): one value, or pieces covering the whole length for stepped beams and shafts */
  EI: number | StiffnessSegment[];
  supports: Support[];
  loads: Load[];
}

export interface Reaction { x: number; F: number; M: number }

export interface Extreme { value: number; x: number }

export interface BeamResult {
  /** Stations along the beam. Positions with a jump in shear or moment appear twice (left and right limit). */
  x: number[];
  V: number[];
  M: number[];
  slope: number[];
  deflection: number[];
  reactions: Reaction[];
  /** Largest magnitudes, signed */
  maxShear: Extreme;
  maxMoment: Extreme;
  maxDeflection: Extreme;
  maxSlope: Extreme;
}

const EPS = 1e-9;

function check(model: BeamModel) {
  const { length: L } = model;
  if (!(L > 0)) throw new Error('Beam length must be greater than zero');
  const inside = (x: number, what: string) => {
    if (!(x >= -EPS * L && x <= L * (1 + EPS))) throw new Error(`${what} is outside the beam`);
  };
  if (model.supports.length === 0) throw new Error('Add at least one support');
  model.supports.forEach((s) => inside(s.x, 'A support'));
  model.loads.forEach((l) => {
    if (l.type === 'dist') {
      inside(l.x0, 'A distributed load'); inside(l.x1, 'A distributed load');
      if (!(l.x1 > l.x0)) throw new Error('A distributed load must end after it starts');
    } else inside(l.x, 'A load');
  });
  if (typeof model.EI === 'number') {
    if (!(model.EI > 0)) throw new Error('Flexural rigidity EI must be greater than zero');
  } else {
    if (model.EI.length === 0) throw new Error('Stiffness segments are empty');
    model.EI.forEach((s) => { if (!(s.EI > 0) || !(s.x1 > s.x0)) throw new Error('Each stiffness segment needs positive EI and length'); });
  }
}

function eiAt(model: BeamModel, x: number): number {
  if (typeof model.EI === 'number') return model.EI;
  const seg = model.EI.find((s) => x >= s.x0 - EPS && x <= s.x1 + EPS);
  if (!seg) throw new Error(`No stiffness defined at x = ${x}`);
  return seg.EI;
}

/** Line-load intensity of one distributed load at x (zero outside its extent). */
function wAt(l: Extract<Load, { type: 'dist' }>, x: number): number {
  if (x < l.x0 || x > l.x1) return 0;
  return l.w0 + ((l.w1 - l.w0) * (x - l.x0)) / (l.x1 - l.x0);
}

export function solveBeam(model: BeamModel, opts: { maxStationFraction?: number } = {}): BeamResult {
  check(model);
  const L = model.length;
  const clamp = (x: number) => Math.min(L, Math.max(0, x));

  // ---- mesh: nodes at every key position, then subdivided -------------------
  const keys = new Set<number>([0, L]);
  const addKey = (x: number) => keys.add(clamp(x));
  model.supports.forEach((s) => addKey(s.x));
  model.loads.forEach((l) => { if (l.type === 'dist') { addKey(l.x0); addKey(l.x1); } else addKey(l.x); });
  if (typeof model.EI !== 'number') model.EI.forEach((s) => { addKey(s.x0); addKey(s.x1); });
  const sortedKeys = [...keys].sort((a, b) => a - b).filter((x, i, arr) => i === 0 || x - arr[i - 1] > EPS * L);

  // Cubic beam elements give exact nodal values, so one element per interval is enough
  // and keeps the system small and well conditioned. Stations between nodes are filled in below.
  const nodes = sortedKeys;
  const nodeAt = (x: number) => {
    const xc = clamp(x);
    let best = 0;
    for (let i = 1; i < nodes.length; i++) if (Math.abs(nodes[i] - xc) < Math.abs(nodes[best] - xc)) best = i;
    return best;
  };

  // ---- assemble --------------------------------------------------------------
  const nd = nodes.length * 2;
  const BW = 3; // half bandwidth of a beam stiffness matrix
  const K: Float64Array[] = Array.from({ length: nd }, () => new Float64Array(2 * BW + 1));
  const f = new Float64Array(nd);
  const addK = (i: number, j: number, v: number) => { K[i][j - i + BW] += v; };

  for (let e = 0; e < nodes.length - 1; e++) {
    const xa = nodes[e], xb = nodes[e + 1], h = xb - xa;
    const EI = eiAt(model, (xa + xb) / 2);
    const c = EI / h ** 3;
    const k = [
      [12 * c, 6 * h * c, -12 * c, 6 * h * c],
      [6 * h * c, 4 * h * h * c, -6 * h * c, 2 * h * h * c],
      [-12 * c, -6 * h * c, 12 * c, -6 * h * c],
      [6 * h * c, 2 * h * h * c, -6 * h * c, 4 * h * h * c],
    ];
    const d = [2 * e, 2 * e + 1, 2 * e + 2, 2 * e + 3];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) addK(d[i], d[j], k[i][j]);

    // consistent nodal loads for linearly varying line loads
    for (const l of model.loads) {
      if (l.type !== 'dist' || l.x1 <= xa + EPS * L || l.x0 >= xb - EPS * L) continue;
      const wa = wAt(l, Math.max(xa, l.x0)), wb = wAt(l, Math.min(xb, l.x1));
      f[d[0]] += (h * (7 * wa + 3 * wb)) / 20;
      f[d[1]] += (h * h * (3 * wa + 2 * wb)) / 60;
      f[d[2]] += (h * (3 * wa + 7 * wb)) / 20;
      f[d[3]] -= (h * h * (2 * wa + 3 * wb)) / 60;
    }
  }
  for (const l of model.loads) {
    if (l.type === 'point') f[2 * nodeAt(l.x)] += l.F;
    else if (l.type === 'moment') f[2 * nodeAt(l.x) + 1] += l.M;
  }

  // ---- supports --------------------------------------------------------------
  const fixed = new Set<number>();
  const springs: { dof: number; k: number }[] = [];
  const heldV = new Set<number>(); // nodes with a vertical restraint
  let heldR = 0; // rotational restraints
  for (const s of model.supports) {
    const n = nodeAt(s.x);
    if (s.type === 'spring') {
      if (!(s.k >= 0)) throw new Error('Spring stiffness cannot be negative');
      if (s.k > 0) { springs.push({ dof: 2 * n, k: s.k }); heldV.add(n); }
      if (s.kr && s.kr > 0) { springs.push({ dof: 2 * n + 1, k: s.kr }); heldR++; }
    } else if (s.type === 'fixed') { fixed.add(2 * n); fixed.add(2 * n + 1); heldV.add(n); heldR++; }
    else if (s.type === 'guide') { fixed.add(2 * n + 1); heldR++; }
    else { fixed.add(2 * n); heldV.add(n); }
  }
  // A straight beam needs its translation and its rotation both restrained.
  if (!(heldV.size >= 2 || (heldV.size >= 1 && heldR >= 1))) {
    throw new Error('The beam is not held in place: it can still move or rotate freely. Add or change supports.');
  }

  const Kc = K.map((row) => Float64Array.from(row));
  const fc = Float64Array.from(f);
  springs.forEach(({ dof, k }) => { Kc[dof][BW] += k; });
  for (const dof of fixed) {
    const keep = K[dof][BW]; // keep the diagonal's magnitude so the matrix stays well scaled
    for (let j = Math.max(0, dof - BW); j <= Math.min(nd - 1, dof + BW); j++) {
      Kc[dof][j - dof + BW] = 0;
      Kc[j][dof - j + BW] = 0;
    }
    Kc[dof][BW] = keep;
    fc[dof] = 0;
  }

  const u = solveBanded(Kc, fc, BW);

  // ---- reactions -------------------------------------------------------------
  const residual = (dof: number) => {
    let r = -f[dof];
    for (let j = Math.max(0, dof - BW); j <= Math.min(nd - 1, dof + BW); j++) r += K[dof][j - dof + BW] * u[j];
    return r;
  };
  const reactionAt = new Map<number, Reaction>();
  const reactionFor = (node: number) => {
    let r = reactionAt.get(node);
    if (!r) { r = { x: nodes[node], F: 0, M: 0 }; reactionAt.set(node, r); }
    return r;
  };
  for (const dof of fixed) {
    const r = reactionFor(dof >> 1);
    if (dof % 2 === 0) r.F += residual(dof); else r.M += residual(dof);
  }
  for (const { dof, k } of springs) {
    const r = reactionFor(dof >> 1);
    if (dof % 2 === 0) r.F += -k * u[dof]; else r.M += -k * u[dof];
  }
  const reactions = [...reactionAt.values()].sort((a, b) => a.x - b.x);

  // ---- internal forces from statics (exact) ---------------------------------
  const pointForces: { x: number; F: number }[] = [];
  const couples: { x: number; M: number }[] = [];
  model.loads.forEach((l) => {
    if (l.type === 'point') pointForces.push({ x: nodes[nodeAt(l.x)], F: l.F });
    else if (l.type === 'moment') couples.push({ x: nodes[nodeAt(l.x)], M: l.M });
  });
  reactions.forEach((r) => {
    if (r.F !== 0) pointForces.push({ x: r.x, F: r.F });
    if (r.M !== 0) couples.push({ x: r.x, M: r.M });
  });
  const dists = model.loads.filter((l): l is Extract<Load, { type: 'dist' }> => l.type === 'dist');

  /** side -1: just left of x, +1: just right of x */
  const internal = (x: number, side: -1 | 1): [number, number] => {
    const tol = EPS * L;
    const before = (xi: number) => (side < 0 ? xi < x - tol : xi <= x + tol);
    let V = 0, M = 0;
    for (const p of pointForces) if (before(p.x)) { V += p.F; M += p.F * (x - p.x); }
    for (const c of couples) if (before(c.x)) M -= c.M;
    for (const l of dists) {
      if (x <= l.x0) continue;
      const b = Math.min(x, l.x1), len = b - l.x0;
      const wa = l.w0, wb = wAt(l, b);
      // trapezoid split into a rectangle (wa) and a triangle (wb - wa)
      const Fr = wa * len, Ft = ((wb - wa) * len) / 2;
      V += Fr + Ft;
      M += Fr * (x - (l.x0 + len / 2)) + Ft * (x - (l.x0 + (2 * len) / 3));
    }
    return [V, M];
  };

  // ---- stations ---------------------------------------------------------------
  // Between nodes, slope and deflection come from integrating M/EI twice, starting from the
  // exact nodal values. M is at most cubic there, so 3-point Gauss integration is exact.
  const G0 = Math.sqrt(0.6);
  const gauss = (fn: (x: number) => number, a: number, b: number) => {
    const c = (a + b) / 2, hw = (b - a) / 2;
    return ((5 / 9) * fn(c - hw * G0) + (8 / 9) * fn(c) + (5 / 9) * fn(c + hw * G0)) * hw;
  };
  // Bending moment just right of x. Same sums as `internal`, without the shear and without
  // allocating: this runs a dozen times per station inside the double integration.
  const momentAt = (x: number) => {
    const lim = x + EPS * L;
    let M = 0;
    for (let i = 0; i < pointForces.length; i++) { const p = pointForces[i]; if (p.x <= lim) M += p.F * (x - p.x); }
    for (let i = 0; i < couples.length; i++) if (couples[i].x <= lim) M -= couples[i].M;
    for (let i = 0; i < dists.length; i++) {
      const l = dists[i];
      if (x <= l.x0) continue;
      const b = Math.min(x, l.x1), len = b - l.x0;
      const wa = l.w0, wb = wAt(l, b);
      M += wa * len * (x - (l.x0 + len / 2)) + (((wb - wa) * len) / 2) * (x - (l.x0 + (2 * len) / 3));
    }
    return M;
  };

  const jumps = new Set<number>();
  pointForces.forEach((p) => jumps.add(nodeAt(p.x)));
  couples.forEach((c) => jumps.add(nodeAt(c.x)));

  const xs: number[] = [], Vs: number[] = [], Ms: number[] = [], th: number[] = [], vs: number[] = [];
  const push = (x: number, side: -1 | 1, slope: number, defl: number) => {
    const [V, M] = internal(x, side);
    xs.push(x); Vs.push(V); Ms.push(M); th.push(slope); vs.push(defl);
  };
  const step = L * (opts.maxStationFraction ?? 1 / 240);
  for (let e = 0; e < nodes.length - 1; e++) {
    const xa = nodes[e], xb = nodes[e + 1];
    const EI = eiAt(model, (xa + xb) / 2);
    const curvature = (x: number) => momentAt(x) / EI;
    const n = Math.max(1, Math.ceil((xb - xa) / step - 1e-9));
    let x0 = xa, slope = u[2 * e + 1], defl = u[2 * e];
    push(xa, 1, slope, defl);
    for (let j = 1; j < n; j++) {
      const x1 = xa + ((xb - xa) * j) / n;
      const slopeAt = (x: number) => slope + gauss(curvature, x0, x);
      defl += gauss(slopeAt, x0, x1);
      slope = slopeAt(x1);
      x0 = x1;
      push(x1, 1, slope, defl);
    }
    // close the interval on the exact nodal values; repeat the node only where V or M jumps
    const last = e === nodes.length - 2;
    if (last || jumps.has(e + 1)) push(xb, -1, u[2 * e + 3], u[2 * e + 2]);
  }

  // Extremes. Deflection peaks where the slope crosses zero and moment where shear does; a cubic
  // through the two neighbouring stations (values and derivatives) locates them between stations.
  const extreme = (arr: number[], deriv?: number[], scale?: (x: number) => number): Extreme => {
    let best: Extreme = { value: arr[0], x: xs[0] };
    const consider = (value: number, x: number) => { if (Math.abs(value) > Math.abs(best.value)) best = { value, x }; };
    for (let i = 0; i < arr.length; i++) {
      consider(arr[i], xs[i]);
      if (!deriv || i === 0) continue;
      const h = xs[i] - xs[i - 1];
      if (h <= 0) continue;
      const k = scale ? scale((xs[i] + xs[i - 1]) / 2) : 1;
      const d0 = deriv[i - 1] * k, d1 = deriv[i] * k;
      if (d0 === 0 || d1 === 0 || d0 > 0 === d1 > 0) continue;
      // Hermite cubic on t in [0,1]; solve f'(t) = 0
      const f0 = arr[i - 1], f1 = arr[i], m0 = d0 * h, m1 = d1 * h;
      const A = 3 * (2 * f0 + m0 - 2 * f1 + m1), B = 2 * (-3 * f0 - 2 * m0 + 3 * f1 - m1), C = m0;
      const roots: number[] = [];
      if (Math.abs(A) < 1e-14 * (Math.abs(B) + Math.abs(C))) { if (B !== 0) roots.push(-C / B); }
      else {
        const disc = B * B - 4 * A * C;
        if (disc >= 0) { const q = Math.sqrt(disc); roots.push((-B + q) / (2 * A), (-B - q) / (2 * A)); }
      }
      for (const t of roots) {
        if (!(t > 0 && t < 1)) continue;
        const t2 = t * t, t3 = t2 * t;
        consider((2 * t3 - 3 * t2 + 1) * f0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * f1 + (t3 - t2) * m1, xs[i - 1] + t * h);
      }
    }
    return best;
  };

  return {
    x: xs, V: Vs, M: Ms, slope: th, deflection: vs, reactions,
    maxShear: extreme(Vs), maxMoment: extreme(Ms, Vs), maxDeflection: extreme(vs, th),
    maxSlope: extreme(th, Ms, (x) => 1 / eiAt(model, x)),
  };
}

/** Linear interpolation of a result array at x (uses the right-hand value at jumps). */
export function sampleAt(result: BeamResult, values: number[], x: number): number {
  const { x: xs } = result;
  if (x <= xs[0]) return values[0];
  for (let i = 1; i < xs.length; i++) {
    if (xs[i] >= x) {
      const span = xs[i] - xs[i - 1];
      if (span <= 0) continue;
      const t = (x - xs[i - 1]) / span;
      return values[i - 1] + t * (values[i] - values[i - 1]);
    }
  }
  return values[values.length - 1];
}

export * from './checks';
