// Rods, columns and shafts under axial load, buckling, torsion, and combined loading. SI throughout.

import type { SectionProps } from '../sections';
import { baseEnduranceLimit, type Material } from '../materials';

// ---- axial ------------------------------------------------------------------

export function axialStress(F: number, section: SectionProps): number {
  return F / section.area;
}
export function axialExtension(F: number, length: number, section: SectionProps, mat: Material): number {
  return (F * length) / (mat.E * section.area);
}

// ---- column buckling --------------------------------------------------------

export type EndCondition = 'pinned-pinned' | 'fixed-free' | 'fixed-pinned' | 'fixed-fixed';

/** Theoretical effective-length factors K. */
export const EFFECTIVE_LENGTH: Record<EndCondition, number> = {
  'pinned-pinned': 1, 'fixed-free': 2, 'fixed-pinned': 0.699, 'fixed-fixed': 0.5,
};

export interface BucklingResult {
  /** K·L / r about the weak axis */
  slenderness: number;
  /** Slenderness where Euler and Johnson curves meet */
  transition: number;
  method: 'Euler' | 'Johnson';
  criticalLoad: number;
  criticalStress: number;
}

/**
 * Critical compressive load of a straight, centrally loaded column.
 * Long columns: Euler. Short and intermediate columns: J. B. Johnson parabola.
 */
export function buckling(length: number, section: SectionProps, mat: Material, ends: EndCondition | number): BucklingResult {
  const K = typeof ends === 'number' ? ends : EFFECTIVE_LENGTH[ends];
  const r = Math.sqrt(Math.min(section.I1, section.I2) / section.area);
  const slenderness = (K * length) / r;
  const transition = Math.sqrt((2 * Math.PI ** 2 * mat.E) / mat.Sy);
  const euler = slenderness >= transition;
  const criticalStress = euler
    ? (Math.PI ** 2 * mat.E) / slenderness ** 2
    : mat.Sy * (1 - (mat.Sy * slenderness ** 2) / (4 * Math.PI ** 2 * mat.E));
  return { slenderness, transition, method: euler ? 'Euler' : 'Johnson', criticalStress, criticalLoad: criticalStress * section.area };
}

// ---- torsion ----------------------------------------------------------------

/** Shear stress at the surface of a round bar or tube. Not valid for other shapes. */
export function torsionStress(T: number, section: SectionProps): number {
  if (section.J === undefined) throw new Error('This section has no torsion constant');
  return (T * section.rMax) / section.J;
}
export function twistAngle(T: number, length: number, section: SectionProps, mat: Material): number {
  if (section.J === undefined) throw new Error('This section has no torsion constant');
  return (T * length) / (mat.G * section.J);
}

// ---- combined ---------------------------------------------------------------

/** von Mises equivalent stress for a normal stress and a shear stress acting together. */
export function vonMises(normal: number, shear: number): number {
  return Math.sqrt(normal * normal + 3 * shear * shear);
}

export interface CombinedInput { axial?: number; moment?: number; torque?: number }

/** Surface stress state of a round bar or tube under axial force, bending moment and torque. */
export function combinedStress(load: CombinedInput, section: SectionProps): { normal: number; shear: number; equivalent: number } {
  const normal = Math.abs(load.axial ?? 0) / section.area + Math.abs(load.moment ?? 0) / section.Zx;
  const shear = load.torque ? Math.abs(torsionStress(load.torque, section)) : 0;
  return { normal, shear, equivalent: vonMises(normal, shear) };
}

// ---- fatigue ----------------------------------------------------------------

export type SurfaceFinish = 'ground' | 'machined' | 'hot-rolled' | 'forged';
export type FatigueLoading = 'bending' | 'axial' | 'torsion';

const SURFACE: Record<SurfaceFinish, [number, number]> = {
  ground: [1.58, -0.085], machined: [4.51, -0.265], 'hot-rolled': [57.7, -0.718], forged: [272, -0.995],
};
const RELIABILITY: Record<number, number> = { 50: 1, 90: 0.897, 95: 0.868, 99: 0.814, 99.9: 0.753, 99.99: 0.702 };

export interface EnduranceOptions {
  surface?: SurfaceFinish;
  /** Diameter in metres, for the size factor */
  diameter?: number;
  loading?: FatigueLoading;
  /** Percent: 50, 90, 95, 99, 99.9 or 99.99 */
  reliability?: number;
  /** Fatigue stress-concentration factor Kf (applied by dividing the limit) */
  Kf?: number;
}

/** Endurance limit with Marin modifying factors (Shigley). */
export function enduranceLimit(mat: Material, o: EnduranceOptions = {}): { Se: number; factors: Record<string, number> } {
  const SuMPa = mat.Su / 1e6;
  const [a, b] = SURFACE[o.surface ?? 'machined'];
  const ka = Math.min(1, a * SuMPa ** b);
  const loading = o.loading ?? 'bending';
  let kb = 1;
  if (loading !== 'axial' && o.diameter) {
    const d = o.diameter * 1000;
    kb = d <= 51 ? 1.24 * Math.max(d, 2.79) ** -0.107 : 1.51 * Math.min(d, 254) ** -0.157;
  }
  const kc = loading === 'axial' ? 0.85 : loading === 'torsion' ? 0.59 : 1;
  const ke = RELIABILITY[o.reliability ?? 50] ?? 1;
  const kf = 1 / (o.Kf ?? 1);
  return { Se: ka * kb * kc * ke * kf * baseEnduranceLimit(mat), factors: { surface: ka, size: kb, loading: kc, reliability: ke, notch: kf } };
}

/** Modified Goodman safety factor for alternating and mean stress amplitudes. */
export function goodmanSafety(alternating: number, mean: number, Se: number, Su: number): number {
  const d = Math.abs(alternating) / Se + Math.max(0, mean) / Su;
  return d > 0 ? 1 / d : Infinity;
}
