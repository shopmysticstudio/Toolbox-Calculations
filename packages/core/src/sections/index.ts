// Cross-section properties. All lengths in metres.
// Axes: x horizontal, y vertical, origin at the section's reference corner; results are about the centroid.

export type Pt = [number, number];
export type Ring = Pt[];

export type SectionShape =
  | { kind: 'rect'; b: number; h: number }
  | { kind: 'round'; d: number }
  | { kind: 'tube'; d: number; t: number }
  | { kind: 'box'; b: number; h: number; t: number }
  | { kind: 'ibeam'; h: number; b: number; tw: number; tf: number }
  | { kind: 'channel'; h: number; b: number; tw: number; tf: number }
  | { kind: 'angle'; a: number; b: number; t: number }
  | { kind: 'tee'; b: number; h: number; tw: number; tf: number }
  /** Any outline, such as one cut from a CAD model. `J` is its torsion constant if known, `label` where it came from. */
  | { kind: 'polygon'; outer: Ring[]; holes?: Ring[]; J?: number; label?: string };

export interface SectionProps {
  area: number;
  /** Centroid in the shape's own coordinates */
  cx: number; cy: number;
  /** Second moments about centroidal x (bending in the vertical plane) and y axes */
  Ix: number; Iy: number; Ixy: number;
  /** Principal second moments and the angle of the major axis from x, radians */
  I1: number; I2: number; theta: number;
  /** Distances from the centroid to the extreme fibres */
  yTop: number; yBot: number; xRight: number; xLeft: number;
  /** Elastic section moduli (smaller of the two sides) */
  Zx: number; Zy: number;
  /** Radii of gyration */
  rx: number; ry: number;
  /** First moment of the area above the centroidal x axis, and the width there (for VQ/Ib) */
  Qx: number; bx: number;
  /** Torsion constant; undefined where no closed form is used */
  J?: number;
  /** Largest distance from centroid, used as torsion radius for round bars */
  rMax: number;
  /** Outline for drawing: outer rings then holes, centred on the centroid */
  outline: { outer: Ring[]; holes: Ring[] };
}

// ---- polygon integrals ------------------------------------------------------

interface Integrals { A: number; Sx: number; Sy: number; Ixx: number; Iyy: number; Ixy: number }

function ringIntegrals(r: Ring): Integrals {
  let A = 0, Sx = 0, Sy = 0, Ixx = 0, Iyy = 0, Ixy = 0;
  for (let i = 0; i < r.length; i++) {
    const [x0, y0] = r[i], [x1, y1] = r[(i + 1) % r.length];
    const a = x0 * y1 - x1 * y0;
    A += a;
    Sx += (y0 + y1) * a;
    Sy += (x0 + x1) * a;
    Ixx += (y0 * y0 + y0 * y1 + y1 * y1) * a;
    Iyy += (x0 * x0 + x0 * x1 + x1 * x1) * a;
    Ixy += (x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * a;
  }
  return { A: A / 2, Sx: Sx / 6, Sy: Sy / 6, Ixx: Ixx / 12, Iyy: Iyy / 12, Ixy: Ixy / 24 };
}

function sumIntegrals(outer: Ring[], holes: Ring[]): Integrals {
  const t: Integrals = { A: 0, Sx: 0, Sy: 0, Ixx: 0, Iyy: 0, Ixy: 0 };
  const add = (r: Ring, sign: number) => {
    const g = ringIntegrals(r);
    const s = sign * Math.sign(g.A || 1); // make outers positive and holes negative whatever the winding
    (Object.keys(t) as (keyof Integrals)[]).forEach((k) => { t[k] += s * g[k]; });
  };
  outer.forEach((r) => add(r, 1));
  holes.forEach((r) => add(r, -1));
  return t;
}

/** Keep the part of a ring with y >= y0. */
function clipAbove(r: Ring, y0: number): Ring {
  const out: Ring = [];
  for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    const pin = p[1] >= y0, qin = q[1] >= y0;
    if (pin) out.push(p);
    if (pin !== qin) {
      const t = (y0 - p[1]) / (q[1] - p[1]);
      out.push([p[0] + t * (q[0] - p[0]), y0]);
    }
  }
  return out;
}

function widthAt(rings: Ring[], y0: number): number {
  const xs: number[] = [];
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length];
      if ((p[1] <= y0) !== (q[1] <= y0)) xs.push(p[0] + ((y0 - p[1]) / (q[1] - p[1])) * (q[0] - p[0]));
    }
  }
  xs.sort((a, b) => a - b);
  let w = 0;
  for (let i = 0; i + 1 < xs.length; i += 2) w += xs[i + 1] - xs[i];
  return w;
}

/** Properties of an arbitrary polygonal section with holes. */
export function polygonProps(outer: Ring[], holes: Ring[] = [], J?: number): SectionProps {
  const g = sumIntegrals(outer, holes);
  if (!(g.A > 0)) throw new Error('Section has no area');
  const cx = g.Sy / g.A, cy = g.Sx / g.A;
  const Ix = g.Ixx - g.A * cy * cy;
  const Iy = g.Iyy - g.A * cx * cx;
  const Ixy = g.Ixy - g.A * cx * cy;
  const avg = (Ix + Iy) / 2, rad = Math.hypot((Ix - Iy) / 2, Ixy);
  const theta = Math.abs(Ixy) < 1e-14 * Math.max(Ix, Iy) && Ix >= Iy ? 0 : 0.5 * Math.atan2(-2 * Ixy, Ix - Iy);

  let yTop = -Infinity, yBot = -Infinity, xRight = -Infinity, xLeft = -Infinity, rMax = 0;
  for (const r of outer) for (const [x, y] of r) {
    yTop = Math.max(yTop, y - cy); yBot = Math.max(yBot, cy - y);
    xRight = Math.max(xRight, x - cx); xLeft = Math.max(xLeft, cx - x);
    rMax = Math.max(rMax, Math.hypot(x - cx, y - cy));
  }

  // first moment of the area above the centroidal axis
  const above = (rs: Ring[]) => rs.map((r) => clipAbove(r, cy)).filter((r) => r.length >= 3);
  const q = sumIntegrals(above(outer), above(holes));
  const Qx = q.Sx - q.A * cy;
  const bx = widthAt([...outer, ...holes], cy + 1e-9 * (yTop + yBot));

  const shift = (r: Ring): Ring => r.map(([x, y]) => [x - cx, y - cy]);
  return {
    area: g.A, cx, cy, Ix, Iy, Ixy, I1: avg + rad, I2: avg - rad, theta,
    yTop, yBot, xRight, xLeft,
    Zx: Ix / Math.max(yTop, yBot), Zy: Iy / Math.max(xRight, xLeft),
    rx: Math.sqrt(Ix / g.A), ry: Math.sqrt(Iy / g.A),
    Qx, bx, J, rMax,
    outline: { outer: outer.map(shift), holes: holes.map(shift) },
  };
}

// ---- standard shapes ---------------------------------------------------------

function circle(d: number, n = 96, reverse = false): Ring {
  const r: Ring = [];
  for (let i = 0; i < n; i++) {
    const a = ((reverse ? -i : i) / n) * 2 * Math.PI;
    r.push([(d / 2) * Math.cos(a), (d / 2) * Math.sin(a)]);
  }
  return r;
}
const rectRing = (x0: number, y0: number, x1: number, y1: number): Ring => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function positive(shape: object) {
  for (const [k, v] of Object.entries(shape)) {
    if (typeof v === 'number' && !(v > 0)) throw new Error(`Section dimension "${k}" must be greater than zero`);
  }
}

/** Torsion constant of a solid rectangle, long side a, short side b (Roark). */
function rectJ(w: number, h: number): number {
  const a = Math.max(w, h), b = Math.min(w, h);
  return a * b ** 3 * (1 / 3 - 0.21 * (b / a) * (1 - b ** 4 / (12 * a ** 4)));
}

export function sectionProps(shape: SectionShape): SectionProps {
  if (shape.kind !== 'polygon') positive(shape);
  switch (shape.kind) {
    case 'rect': {
      const { b, h } = shape;
      return polygonProps([rectRing(0, 0, b, h)], [], rectJ(b, h));
    }
    case 'round': {
      const { d } = shape;
      const A = (Math.PI * d * d) / 4, I = (Math.PI * d ** 4) / 64;
      return exactRound(A, I, 2 * I, d, d ** 3 / 12, d, [circle(d)], []);
    }
    case 'tube': {
      const { d, t } = shape;
      if (2 * t >= d) throw new Error('Tube wall is thicker than its radius');
      const di = d - 2 * t;
      const A = (Math.PI * (d * d - di * di)) / 4, I = (Math.PI * (d ** 4 - di ** 4)) / 64;
      return exactRound(A, I, 2 * I, d, (d ** 3 - di ** 3) / 12, d - di, [circle(d)], [circle(di, 96, true)]);
    }
    case 'box': {
      const { b, h, t } = shape;
      if (2 * t >= Math.min(b, h)) throw new Error('Box wall is thicker than half its smaller side');
      const bm = b - t, hm = h - t;
      const J = (2 * t * bm * bm * hm * hm) / (bm + hm); // Bredt, uniform wall
      return polygonProps([rectRing(0, 0, b, h)], [rectRing(t, t, b - t, h - t)], J);
    }
    case 'ibeam': {
      const { h, b, tw, tf } = shape;
      if (2 * tf >= h || tw >= b) throw new Error('I-section flange or web thickness does not fit the overall size');
      const x0 = (b - tw) / 2, x1 = (b + tw) / 2;
      const ring: Ring = [[0, 0], [b, 0], [b, tf], [x1, tf], [x1, h - tf], [b, h - tf], [b, h], [0, h], [0, h - tf], [x0, h - tf], [x0, tf], [0, tf]];
      return polygonProps([ring], [], (2 * b * tf ** 3 + (h - tf) * tw ** 3) / 3);
    }
    case 'channel': {
      const { h, b, tw, tf } = shape;
      if (2 * tf >= h || tw >= b) throw new Error('Channel flange or web thickness does not fit the overall size');
      const ring: Ring = [[0, 0], [b, 0], [b, tf], [tw, tf], [tw, h - tf], [b, h - tf], [b, h], [0, h]];
      return polygonProps([ring], [], (2 * (b - tw / 2) * tf ** 3 + (h - tf) * tw ** 3) / 3);
    }
    case 'angle': {
      const { a, b, t } = shape;
      if (t >= Math.min(a, b)) throw new Error('Angle thickness does not fit the leg length');
      const ring: Ring = [[0, 0], [b, 0], [b, t], [t, t], [t, a], [0, a]];
      return polygonProps([ring], [], ((a - t / 2) * t ** 3 + (b - t / 2) * t ** 3) / 3);
    }
    case 'tee': {
      const { b, h, tw, tf } = shape;
      if (tf >= h || tw >= b) throw new Error('Tee flange or web thickness does not fit the overall size');
      const x0 = (b - tw) / 2, x1 = (b + tw) / 2;
      const ring: Ring = [[x0, 0], [x1, 0], [x1, h - tf], [b, h - tf], [b, h], [0, h], [0, h - tf], [x0, h - tf]];
      return polygonProps([ring], [], (b * tf ** 3 + (h - tf / 2) * tw ** 3) / 3);
    }
    case 'polygon':
      return polygonProps(shape.outer, shape.holes ?? [], shape.J);
  }
}

function exactRound(A: number, I: number, J: number, d: number, Q: number, bx: number, outer: Ring[], holes: Ring[]): SectionProps {
  const r = d / 2;
  return {
    area: A, cx: 0, cy: 0, Ix: I, Iy: I, Ixy: 0, I1: I, I2: I, theta: 0,
    yTop: r, yBot: r, xRight: r, xLeft: r, Zx: I / r, Zy: I / r,
    rx: Math.sqrt(I / A), ry: Math.sqrt(I / A), Qx: Q, bx, J, rMax: r,
    outline: { outer, holes },
  };
}

export const SECTION_LABELS: Record<SectionShape['kind'], string> = {
  rect: 'Rectangle', round: 'Round bar', tube: 'Round tube', box: 'Box section',
  ibeam: 'I-beam', channel: 'Channel', angle: 'Angle', tee: 'Tee', polygon: 'Custom outline',
};
