// Involute spur and helical gears: geometry, mesh quantities, tooth forces and a
// simplified ISO 6336-style rating. Lengths in metres, angles in radians, SI throughout.

import type { Material } from '../materials';

/** ISO 54 preferred modules (series I), millimetres. */
export const STANDARD_MODULES_MM = [0.5, 0.6, 0.8, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 16, 20];

export const DEG = Math.PI / 180;
const ALPHA_N = 20 * DEG;

export interface GearSpec {
  /** Number of teeth */
  z: number;
  /** Normal module */
  mn: number;
  /** Face width */
  b: number;
  /** Helix angle at the pitch circle; 0 for spur */
  beta: number;
}

export interface GearGeometry {
  /** Transverse module */
  mt: number;
  /** Transverse pressure angle */
  alphaT: number;
  /** Pitch, tip, root and base diameters */
  d: number; da: number; df: number; db: number;
  /** Virtual number of teeth of the equivalent spur gear */
  zv: number;
  /** True when a standard cutter would undercut the tooth root */
  undercut: boolean;
}

export const inv = (a: number) => Math.tan(a) - a;

export function gearGeometry(g: GearSpec): GearGeometry {
  if (!(g.z >= 5) || !Number.isInteger(g.z)) throw new Error('A gear needs a whole number of teeth, at least 5');
  if (!(g.mn > 0) || !(g.b > 0)) throw new Error('Module and face width must be greater than zero');
  if (Math.abs(g.beta) > 45 * DEG) throw new Error('Helix angle must be within 45°');
  const cb = Math.cos(g.beta);
  const mt = g.mn / cb;
  const alphaT = Math.atan(Math.tan(ALPHA_N) / cb);
  const d = g.z * mt;
  const zv = g.z / cb ** 3;
  return { mt, alphaT, d, da: d + 2 * g.mn, df: d - 2.5 * g.mn, db: d * Math.cos(alphaT), zv, undercut: zv < 2 / Math.sin(ALPHA_N) ** 2 };
}

export interface MeshGeometry {
  /** Centre distance for standard (unshifted) gears */
  a: number;
  /** Gear ratio z2 / z1, at least 1 */
  u: number;
  /** Transverse contact ratio, overlap ratio and their sum */
  epsAlpha: number; epsBeta: number; epsGamma: number;
  /** Base helix angle */
  betaB: number;
}

/** Mesh of two external gears with the same module and helix angle. */
export function meshGeometry(g1: GearSpec, g2: GearSpec): MeshGeometry {
  const a1 = gearGeometry(g1), a2 = gearGeometry(g2);
  const a = (a1.d + a2.d) / 2;
  const path = Math.sqrt((a1.da / 2) ** 2 - (a1.db / 2) ** 2) + Math.sqrt((a2.da / 2) ** 2 - (a2.db / 2) ** 2) - a * Math.sin(a1.alphaT);
  const epsAlpha = path / (Math.PI * a1.mt * Math.cos(a1.alphaT));
  const b = Math.min(g1.b, g2.b);
  const epsBeta = (b * Math.sin(Math.abs(g1.beta))) / (Math.PI * g1.mn);
  return { a, u: Math.max(g1.z, g2.z) / Math.min(g1.z, g2.z), epsAlpha, epsBeta, epsGamma: epsAlpha + epsBeta, betaB: Math.atan(Math.tan(g1.beta) * Math.cos(a1.alphaT)) };
}

/** Standard centre distance of two gears. */
export const centreDistance = (g1: GearSpec, g2: GearSpec) => (gearGeometry(g1).d + gearGeometry(g2).d) / 2;

/**
 * Outline of the gear in the transverse plane as [x, y] points (metres), tooth 0 centred on
 * angle `phase`. Flanks are true involutes from the base circle; below it the flank is radial.
 */
export function gearOutline(g: GearSpec, phase = 0, pointsPerFlank = 7): [number, number][] {
  const geo = gearGeometry(g);
  const rb = geo.db / 2, ra = geo.da / 2, rf = geo.df / 2, r = geo.d / 2;
  const psi = Math.PI / (2 * g.z) + inv(geo.alphaT); // half tooth angle at the base circle
  const half = (rad: number) => (rad <= rb ? psi : Math.max(0, psi - inv(Math.acos(rb / rad))));
  const start = Math.max(rb, rf);
  const radii: number[] = [];
  for (let i = 0; i < pointsPerFlank; i++) radii.push(start + ((ra - start) * i) / (pointsPerFlank - 1));
  const pitch = (2 * Math.PI) / g.z;
  const pts: [number, number][] = [];
  const add = (rad: number, ang: number) => pts.push([rad * Math.cos(ang), rad * Math.sin(ang)]);
  for (let t = 0; t < g.z; t++) {
    const c = phase + t * pitch;
    const rootHalf = Math.min(half(start), pitch / 2 - 1e-6);
    // root land before the tooth, then the left flank up, the tip, and the right flank down
    add(rf, c - pitch / 2);
    add(rf, c - rootHalf);
    for (const rad of radii) add(rad, c - Math.min(half(rad), rootHalf));
    for (const rad of [...radii].reverse()) add(rad, c + Math.min(half(rad), rootHalf));
    add(rf, c + rootHalf);
  }
  void r;
  return pts;
}

// ---- forces -------------------------------------------------------------------

export interface ToothForces { Ft: number; Fr: number; Fa: number }

/** Forces at the pitch point for a torque on the gear. */
export function toothForces(g: GearSpec, torque: number): ToothForces {
  const geo = gearGeometry(g);
  const Ft = (2 * Math.abs(torque)) / geo.d;
  return { Ft, Fr: Ft * Math.tan(geo.alphaT), Fa: Ft * Math.tan(Math.abs(g.beta)) };
}

// ---- rating -------------------------------------------------------------------

// Tooth form factor YFa and stress correction factor YSa for load at the tip, standard basic
// rack, no profile shift, against (virtual) number of teeth. Last row is a rack.
const Y_TABLE: [number, number, number][] = [
  [17, 2.97, 1.52], [18, 2.91, 1.53], [19, 2.85, 1.54], [20, 2.80, 1.55], [21, 2.76, 1.56], [22, 2.72, 1.57],
  [23, 2.69, 1.575], [24, 2.65, 1.58], [25, 2.62, 1.59], [26, 2.60, 1.595], [27, 2.57, 1.60], [28, 2.55, 1.61],
  [29, 2.53, 1.62], [30, 2.52, 1.625], [35, 2.45, 1.65], [40, 2.40, 1.67], [45, 2.35, 1.68], [50, 2.32, 1.70],
  [60, 2.28, 1.73], [70, 2.24, 1.75], [80, 2.22, 1.77], [90, 2.20, 1.78], [100, 2.18, 1.79], [150, 2.14, 1.83],
  [200, 2.12, 1.865], [1000, 2.06, 1.97],
];

export function toothFactors(zv: number): { YFa: number; YSa: number } {
  const z = Math.max(Y_TABLE[0][0], Math.min(1000, zv));
  for (let i = 1; i < Y_TABLE.length; i++) {
    const [z1, f1, s1] = Y_TABLE[i];
    if (z <= z1) {
      const [z0, f0, s0] = Y_TABLE[i - 1];
      const t = (z - z0) / (z1 - z0);
      return { YFa: f0 + t * (f1 - f0), YSa: s0 + t * (s1 - s0) };
    }
  }
  return { YFa: 2.06, YSa: 1.97 };
}

/** Dynamic factor from pitch-line speed (m/s) and AGMA quality number Qv (5..11). */
export function dynamicFactor(v: number, Qv: number): number {
  const B = 0.25 * (12 - Qv) ** (2 / 3);
  const A = 50 + 56 * (1 - B);
  return ((A + Math.sqrt(200 * Math.abs(v))) / A) ** B;
}

export interface RatingInput {
  /** Torque on gear 1, N·m */
  torque1: number;
  /** Speed of gear 1, rad/s */
  speed1: number;
  /** Application factor KA */
  KA: number;
  /** Face load factor KHβ (uneven load across the face width) */
  KHbeta: number;
  /** AGMA quality number for the dynamic factor */
  quality: number;
}

export interface MeshRating {
  forces: ToothForces;
  /** Pitch-line speed, m/s */
  v: number;
  Kv: number;
  /** Tooth root stress on each gear and safety factor against the bending limit */
  sigmaF: [number, number];
  SF: [number, number];
  /** Contact stress (same for both) and safety factor against each gear's pitting limit */
  sigmaH: number;
  SH: [number, number];
  factors: { ZH: number; ZE: number; Zeps: number; Zbeta: number; Yeps: number; Ybeta: number };
}

const Y_ST = 2.0; // stress correction factor of the reference test gears

/**
 * Tooth bending and pitting check in the form of ISO 6336 (Method B formulas with simplified
 * factors: KHα = KFα = 1, KFβ = KHβ, life and size factors 1). A screening check, not a certified rating.
 */
export function rateMesh(g1: GearSpec, m1: Material, g2: GearSpec, m2: Material, load: RatingInput): MeshRating {
  if (!m1.gear || !m2.gear) throw new Error('Pick a gear material with rating data');
  const geo1 = gearGeometry(g1), geo2 = gearGeometry(g2), mesh = meshGeometry(g1, g2);
  const forces = toothForces(g1, load.torque1);
  const b = Math.min(g1.b, g2.b);
  const v = (Math.abs(load.speed1) * geo1.d) / 2;
  const Kv = dynamicFactor(v, load.quality);
  const K = load.KA * Kv * load.KHbeta;
  const beta = Math.abs(g1.beta);

  // bending
  const Yeps = 0.25 + 0.75 / mesh.epsAlpha;
  const Ybeta = Math.max(0.75, 1 - Math.min(1, mesh.epsBeta) * (beta / DEG) / 120);
  const root = (geo: GearGeometry) => {
    const { YFa, YSa } = toothFactors(geo.zv);
    return (forces.Ft / (b * g1.mn)) * YFa * YSa * Yeps * Ybeta * K;
  };
  const sigmaF: [number, number] = [root(geo1), root(geo2)];
  const SF: [number, number] = [(m1.gear.sigmaFlim * Y_ST) / sigmaF[0], (m2.gear.sigmaFlim * Y_ST) / sigmaF[1]];

  // contact
  const ZH = Math.sqrt((2 * Math.cos(mesh.betaB)) / (Math.cos(geo1.alphaT) * Math.sin(geo1.alphaT)));
  const ZE = Math.sqrt(1 / (Math.PI * ((1 - m1.nu ** 2) / m1.E + (1 - m2.nu ** 2) / m2.E)));
  const eb = Math.min(1, mesh.epsBeta);
  const Zeps = Math.sqrt(((4 - mesh.epsAlpha) / 3) * (1 - eb) + eb / mesh.epsAlpha);
  const Zbeta = Math.sqrt(Math.cos(beta));
  const dPinion = Math.min(geo1.d, geo2.d);
  const sigmaH = ZH * ZE * Zeps * Zbeta * Math.sqrt((forces.Ft / (b * dPinion)) * ((mesh.u + 1) / mesh.u) * K);
  const SH: [number, number] = [m1.gear.sigmaHlim / sigmaH, m2.gear.sigmaHlim / sigmaH];

  return { forces, v, Kv, sigmaF, SF, sigmaH, SH, factors: { ZH, ZE, Zeps, Zbeta, Yeps, Ybeta } };
}
