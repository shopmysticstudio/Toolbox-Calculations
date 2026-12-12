// NACA four- and five-digit airfoil sections.
import type { Pt } from '../sections';

const FIVE: Record<string, { r: number; k1: number; k21?: number }> = {
  '10': { r: 0.058, k1: 361.4 }, '20': { r: 0.126, k1: 51.64 }, '30': { r: 0.2025, k1: 15.957 }, '40': { r: 0.29, k1: 6.643 }, '50': { r: 0.391, k1: 3.23 },
  '21': { r: 0.13, k1: 51.99, k21: 0.000764 }, '31': { r: 0.217, k1: 15.793, k21: 0.00677 }, '41': { r: 0.318, k1: 6.52, k21: 0.0303 }, '51': { r: 0.441, k1: 3.191, k21: 0.1355 },
};

export interface NacaSection {
  /** Thickness as a fraction of chord */
  thickness: number;
  /** Camber line height and slope at x (fractions of chord) */
  camber: (x: number) => [number, number];
}

/** Read a designation such as "2412", "0012" or "23012". Returns null if it is not one this covers. */
export function nacaSection(code: string): NacaSection | null {
  const c = code.replace(/naca|[\s-]/gi, '');
  if (/^\d{4}$/.test(c)) {
    const m = +c[0] / 100, p = +c[1] / 10, thickness = +c.slice(2) / 100;
    if (thickness <= 0 || (m > 0 && p === 0)) return null;
    return {
      thickness,
      camber: (x) => (m === 0 ? [0, 0]
        : x < p ? [(m / (p * p)) * (2 * p * x - x * x), ((2 * m) / (p * p)) * (p - x)]
        : [(m / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * x - x * x), ((2 * m) / ((1 - p) * (1 - p))) * (p - x)]),
    };
  }
  if (/^\d{5}$/.test(c)) {
    const row = FIVE[c.slice(1, 3)], lift = +c[0], thickness = +c.slice(3) / 100;
    if (!row || lift === 0 || thickness <= 0) return null;
    // the tabulated camber lines are for a design lift coefficient of 0.3 (first digit 2)
    const k1 = (row.k1 * lift) / 2, { r, k21 } = row;
    return {
      thickness,
      camber: (x) => {
        if (k21 === undefined) {
          return x < r ? [(k1 / 6) * (x ** 3 - 3 * r * x * x + r * r * (3 - r) * x), (k1 / 6) * (3 * x * x - 6 * r * x + r * r * (3 - r))]
            : [((k1 * r ** 3) / 6) * (1 - x), (-k1 * r ** 3) / 6];
        }
        const tail = k21 * (1 - r) ** 3 + r ** 3;
        return x < r ? [(k1 / 6) * ((x - r) ** 3 - tail * x + r ** 3), (k1 / 6) * (3 * (x - r) ** 2 - tail)]
          : [(k1 / 6) * (k21 * (x - r) ** 3 - tail * x + r ** 3), (k1 / 6) * (3 * k21 * (x - r) ** 2 - tail)];
      },
    };
  }
  return null;
}

/**
 * Outline of a NACA section with unit chord: from the trailing edge along the upper surface
 * to the nose at (0, 0) and back along the lower surface. The trailing edge is closed to a
 * point. `perSide` points on each surface, bunched toward the nose and tail.
 */
export function nacaOutline(code: string, perSide = 60): Pt[] | null {
  const sec = nacaSection(code);
  if (!sec) return null;
  const upper: Pt[] = [], lower: Pt[] = [];
  for (let i = 0; i <= perSide; i++) {
    const x = (1 - Math.cos((Math.PI * i) / perSide)) / 2;
    const yt = 5 * sec.thickness * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
    const [yc, slope] = sec.camber(x);
    const th = Math.atan(slope);
    upper.push([x - yt * Math.sin(th), yc + yt * Math.cos(th)]);
    lower.push([x + yt * Math.sin(th), yc - yt * Math.cos(th)]);
  }
  // both surfaces end at the same closed trailing edge: keep it once
  return [...upper.reverse(), ...lower.slice(1, -1)];
}
