// Rolling bearings: a starter catalogue in ISO dimension series and basic rating life (ISO 281).
// Load ratings are representative of current catalogue values and differ between makers;
// the app lets them be edited. Dimensions in metres, loads in newtons.

export type BearingType = 'ball' | 'cylindrical' | 'tapered' | 'thrust';

export interface Bearing {
  designation: string;
  type: BearingType;
  /** Bore, outside diameter, width (height for thrust bearings) */
  d: number; D: number; B: number;
  /** Basic dynamic and static load ratings */
  C: number; C0: number;
  /** Tapered bearings: limiting ratio e and axial factor Y */
  e?: number; Y?: number;
}

const row = (type: BearingType, designation: string, d: number, D: number, B: number, C: number, C0: number, extra: Partial<Bearing> = {}): Bearing =>
  ({ designation, type, d: d / 1000, D: D / 1000, B: B / 1000, C: C * 1000, C0: C0 * 1000, ...extra });

export const BEARINGS: Bearing[] = [
  // deep groove ball, series 60
  row('ball', '6000', 10, 26, 8, 4.75, 1.96), row('ball', '6001', 12, 28, 8, 5.4, 2.36), row('ball', '6002', 15, 32, 9, 5.85, 2.85),
  row('ball', '6003', 17, 35, 10, 6.37, 3.25), row('ball', '6004', 20, 42, 12, 9.95, 5.0), row('ball', '6005', 25, 47, 12, 11.9, 6.55),
  row('ball', '6006', 30, 55, 13, 13.8, 8.3), row('ball', '6007', 35, 62, 14, 16.8, 10.2), row('ball', '6008', 40, 68, 15, 17.8, 11.6),
  row('ball', '6009', 45, 75, 16, 22.1, 14.6), row('ball', '6010', 50, 80, 16, 22.9, 16.0),
  // deep groove ball, series 62
  row('ball', '6200', 10, 30, 9, 5.4, 2.36), row('ball', '6201', 12, 32, 10, 7.28, 3.1), row('ball', '6202', 15, 35, 11, 8.06, 3.75),
  row('ball', '6203', 17, 40, 12, 9.95, 4.75), row('ball', '6204', 20, 47, 14, 13.5, 6.55), row('ball', '6205', 25, 52, 15, 14.8, 7.8),
  row('ball', '6206', 30, 62, 16, 20.3, 11.2), row('ball', '6207', 35, 72, 17, 27.0, 15.3), row('ball', '6208', 40, 80, 18, 32.5, 19.0),
  row('ball', '6209', 45, 85, 19, 35.1, 21.6), row('ball', '6210', 50, 90, 20, 37.1, 23.2), row('ball', '6211', 55, 100, 21, 46.2, 29.0),
  row('ball', '6212', 60, 110, 22, 55.3, 36.0),
  // deep groove ball, series 63
  row('ball', '6300', 10, 35, 11, 8.52, 3.4), row('ball', '6301', 12, 37, 12, 10.1, 4.15), row('ball', '6302', 15, 42, 13, 11.9, 5.4),
  row('ball', '6303', 17, 47, 14, 14.3, 6.55), row('ball', '6304', 20, 52, 15, 16.8, 7.8), row('ball', '6305', 25, 62, 17, 23.4, 11.6),
  row('ball', '6306', 30, 72, 19, 29.6, 16.0), row('ball', '6307', 35, 80, 21, 35.1, 19.0), row('ball', '6308', 40, 90, 23, 42.3, 24.0),
  row('ball', '6309', 45, 100, 25, 55.3, 31.5), row('ball', '6310', 50, 110, 27, 65.0, 38.0),
  // cylindrical roller, series NU 2
  row('cylindrical', 'NU 204', 20, 47, 14, 25.1, 22.0), row('cylindrical', 'NU 205', 25, 52, 15, 28.6, 27.0), row('cylindrical', 'NU 206', 30, 62, 16, 44.0, 36.5),
  row('cylindrical', 'NU 207', 35, 72, 17, 56.0, 48.0), row('cylindrical', 'NU 208', 40, 80, 18, 62.0, 53.0), row('cylindrical', 'NU 209', 45, 85, 19, 69.5, 64.0),
  row('cylindrical', 'NU 210', 50, 90, 20, 73.5, 69.5),
  // tapered roller, series 302
  row('tapered', '30204', 20, 47, 15.25, 27.5, 28.0, { e: 0.35, Y: 1.7 }), row('tapered', '30205', 25, 52, 16.25, 30.8, 33.5, { e: 0.37, Y: 1.6 }),
  row('tapered', '30206', 30, 62, 17.25, 40.2, 44.0, { e: 0.37, Y: 1.6 }), row('tapered', '30207', 35, 72, 18.25, 51.2, 56.0, { e: 0.37, Y: 1.6 }),
  row('tapered', '30208', 40, 80, 19.75, 61.6, 68.0, { e: 0.37, Y: 1.6 }), row('tapered', '30209', 45, 85, 20.75, 66.0, 76.5, { e: 0.4, Y: 1.5 }),
  row('tapered', '30210', 50, 90, 21.75, 76.5, 91.5, { e: 0.43, Y: 1.4 }),
  // thrust ball, series 511
  row('thrust', '51104', 20, 35, 10, 15.1, 26.5), row('thrust', '51105', 25, 42, 11, 18.2, 35.5), row('thrust', '51106', 30, 47, 11, 19.0, 40.0),
  row('thrust', '51107', 35, 52, 12, 19.9, 51.0), row('thrust', '51108', 40, 60, 13, 26.0, 62.0), row('thrust', '51110', 50, 70, 14, 27.0, 75.0),
];

export const BEARING_TYPE_LABELS: Record<BearingType, string> = {
  ball: 'Deep groove ball', cylindrical: 'Cylindrical roller', tapered: 'Tapered roller', thrust: 'Thrust ball',
};

export function bearingByDesignation(designation: string): Bearing {
  const b = BEARINGS.find((x) => x.designation === designation);
  if (!b) throw new Error(`No bearing "${designation}" in the catalogue`);
  return b;
}

/** Catalogue bearing of a type whose bore is closest to a shaft diameter (ties go to the lighter series). */
export function bearingForShaft(type: BearingType, shaftDiameter: number): Bearing {
  const ofType = BEARINGS.filter((b) => b.type === type);
  return ofType.reduce((best, b) => (Math.abs(b.d - shaftDiameter) < Math.abs(best.d - shaftDiameter) - 1e-9 ? b : best));
}

// Deep groove ball bearings, normal clearance: Fa/C0 against e and Y (X = 0.56 when Fa/Fr > e).
const BALL_TABLE: [number, number, number][] = [
  [0.014, 0.19, 2.30], [0.028, 0.22, 1.99], [0.056, 0.26, 1.71], [0.084, 0.28, 1.55], [0.11, 0.30, 1.45],
  [0.17, 0.34, 1.31], [0.28, 0.38, 1.15], [0.42, 0.42, 1.04], [0.56, 0.44, 1.00],
];

export interface BearingLife {
  /** Equivalent dynamic load */
  P: number;
  /** Basic rating life in millions of revolutions and in hours */
  L10: number; L10h: number;
  /** Static safety factor C0 / P0 */
  s0: number;
  /** Set when the bearing type cannot carry a load it has been given */
  warning?: string;
}

export function bearingLife(b: Bearing, Fr: number, Fa: number, speed: number): BearingLife {
  Fr = Math.abs(Fr); Fa = Math.abs(Fa);
  let P = Fr, P0 = Fr, warning: string | undefined;
  if (b.type === 'ball') {
    if (Fa > 0) {
      const ratio = Math.max(BALL_TABLE[0][0], Math.min(0.56, Fa / b.C0));
      let e = BALL_TABLE[0][1], Y = BALL_TABLE[0][2];
      for (let i = 1; i < BALL_TABLE.length; i++) {
        if (ratio <= BALL_TABLE[i][0]) {
          const [r0, e0, y0] = BALL_TABLE[i - 1], [r1, e1, y1] = BALL_TABLE[i];
          const t = (ratio - r0) / (r1 - r0);
          e = e0 + t * (e1 - e0); Y = y0 + t * (y1 - y0);
          break;
        }
      }
      if (Fr === 0 || Fa / Fr > e) P = 0.56 * Fr + Y * Fa;
      if (Fa > 0.5 * b.C0) warning = 'Axial load is more than half the static rating';
    }
    P0 = Math.max(Fr, 0.6 * Fr + 0.5 * Fa);
  } else if (b.type === 'cylindrical') {
    if (Fa > 0) warning = 'An NU cylindrical roller bearing cannot carry axial load';
  } else if (b.type === 'tapered') {
    const e = b.e ?? 0.37, Y = b.Y ?? 1.6;
    if (Fr === 0 || Fa / Fr > e) P = 0.4 * Fr + Y * Fa;
    P0 = Math.max(Fr, 0.5 * Fr + 0.55 * Y * Fa);
  } else {
    P = Fa; P0 = Fa;
    if (Fr > 0) warning = 'A thrust ball bearing cannot carry radial load';
  }
  const p = b.type === 'ball' || b.type === 'thrust' ? 3 : 10 / 3;
  const L10 = P > 0 ? (b.C / P) ** p : Infinity;
  const rpm = (Math.abs(speed) * 60) / (2 * Math.PI);
  return { P, L10, L10h: rpm > 0 ? (L10 * 1e6) / (60 * rpm) : Infinity, s0: P0 > 0 ? b.C0 / P0 : Infinity, warning };
}
