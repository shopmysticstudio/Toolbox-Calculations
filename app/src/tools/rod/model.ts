import {
  axialExtension, buckling, enduranceLimit, goodmanSafety, materialById, sectionProps, torsionStress, twistAngle, vonMises,
  type BucklingResult, type EndCondition, type Material, type SectionProps, type SectionShape, type SurfaceFinish,
} from '@tbx/core';
import { createDocStore } from '../../state/docStore';
import type { Verdict } from '../../design/ui';

export type LoadCycle = 'steady' | 'pulsating' | 'reversed';

/** A straight member under axial force, torque and bending. SI; axial is positive in tension. */
export interface RodDoc {
  kind: 'rod';
  name: string;
  length: number;
  section: SectionShape;
  materialId: string;
  ends: EndCondition;
  axial: number;
  torque: number;
  moment: number;
  cycle: LoadCycle;
  surface: SurfaceFinish;
  requiredSafety: number;
  /** Required safety factor against buckling */
  requiredBuckling: number;
}

export const defaultRod = (): RodDoc => ({
  kind: 'rod', name: 'Actuator push rod', length: 0.6, section: { kind: 'tube', d: 0.025, t: 0.003 }, materialId: 's355',
  ends: 'pinned-pinned', axial: -12000, torque: 0, moment: 0, cycle: 'pulsating', surface: 'machined', requiredSafety: 1.5, requiredBuckling: 3,
});
export const blankRod = (): RodDoc => ({ ...defaultRod(), name: 'New rod', section: { kind: 'round', d: 0.02 }, axial: 0, cycle: 'steady' });

export const useRod = createDocStore<RodDoc>(defaultRod);

export interface RodCheck { name: string; value: string; sub: string; verdict: Verdict; used: number; allowed?: number }
export interface RodAnalysis {
  section?: SectionProps; material: Material; error?: string;
  axialStress: number; bendingStress: number; shearStress: number; equivalent: number;
  extension: number; twist?: number;
  buckling?: BucklingResult; bucklingSafety?: number;
  yieldSafety: number; fatigueSafety?: number; Se?: number;
  checks: RodCheck[]; overall: Verdict;
}

export const END_LABELS: Record<EndCondition, string> = {
  'pinned-pinned': 'Pinned at both ends', 'fixed-free': 'Fixed at one end, free at the other', 'fixed-pinned': 'Fixed at one end, pinned at the other', 'fixed-fixed': 'Fixed at both ends',
};
export const CYCLE_LABELS: Record<LoadCycle, string> = { steady: 'Steady', pulsating: 'Zero to full, repeated', reversed: 'Fully reversed' };

export function analyse(doc: RodDoc): RodAnalysis {
  const material = materialById(doc.materialId);
  const base: RodAnalysis = { material, axialStress: 0, bendingStress: 0, shearStress: 0, equivalent: 0, extension: 0, yieldSafety: Infinity, checks: [], overall: 'pass' };
  let s: SectionProps;
  try { s = sectionProps(doc.section); } catch (e) { return { ...base, error: (e as Error).message, overall: 'fail' }; }
  if (!(doc.length > 0)) return { ...base, section: s, error: 'Length must be greater than zero', overall: 'fail' };
  const out: RodAnalysis = { ...base, section: s };
  const grade = (sf: number, req: number): Verdict => (sf < 1 ? 'fail' : sf < req ? 'low' : 'pass');
  const sf = (v: number) => (v > 99 ? '>99' : v.toFixed(2));
  const mpa = (v: number) => `${(v / 1e6).toFixed(v < 1e7 ? 1 : 0)} MPa`;

  out.axialStress = doc.axial / s.area;
  out.bendingStress = Math.abs(doc.moment) / s.Zx;
  out.extension = axialExtension(doc.axial, doc.length, s, material);
  if (doc.torque) {
    if (s.J === undefined) return { ...out, error: 'This section shape has no torsion constant here. Use a round bar, tube, rectangle or box for torque.', overall: 'fail' };
    out.shearStress = Math.abs(torsionStress(doc.torque, s));
    out.twist = twistAngle(doc.torque, doc.length, s, material);
  }
  const normal = Math.abs(out.axialStress) + out.bendingStress;
  out.equivalent = vonMises(normal, out.shearStress);
  out.yieldSafety = out.equivalent > 0 ? material.Sy / out.equivalent : Infinity;
  const loaded = out.equivalent > 0;

  if (loaded) out.checks.push({ name: 'Yield', value: `SF ${sf(out.yieldSafety)}`, verdict: grade(out.yieldSafety, doc.requiredSafety), used: out.equivalent / material.Sy, allowed: 1 / doc.requiredSafety,
    sub: `${mpa(out.equivalent)} equivalent stress against yield ${mpa(material.Sy)}` });

  if (doc.axial < 0) {
    out.buckling = buckling(doc.length, s, material, doc.ends);
    out.bucklingSafety = out.buckling.criticalLoad / Math.abs(doc.axial);
    out.checks.push({ name: 'Buckling', value: `SF ${sf(out.bucklingSafety)}`, verdict: grade(out.bucklingSafety, doc.requiredBuckling), used: 1 / out.bucklingSafety, allowed: 1 / doc.requiredBuckling,
      sub: `Buckles at ${(out.buckling.criticalLoad / 1000).toFixed(2)} kN (${out.buckling.method}, slenderness ${out.buckling.slenderness.toFixed(0)})` });
  }

  if (doc.cycle !== 'steady' && loaded) {
    const d = Math.sqrt((4 * s.area) / Math.PI);
    const { Se } = enduranceLimit(material, { surface: doc.surface, diameter: d, loading: out.bendingStress > 0 || out.shearStress > 0 ? 'bending' : 'axial', reliability: 99 });
    const alt = doc.cycle === 'reversed' ? out.equivalent : out.equivalent / 2, mean = doc.cycle === 'reversed' ? 0 : out.equivalent / 2;
    // a compressive mean stress does not lower fatigue strength
    const meanTensile = normal > 0 && doc.axial < 0 && !doc.moment && !doc.torque ? 0 : mean;
    out.Se = Se;
    out.fatigueSafety = goodmanSafety(alt, meanTensile, Se, material.Su);
    out.checks.push({ name: 'Fatigue', value: `SF ${sf(out.fatigueSafety)}`, verdict: grade(out.fatigueSafety, doc.requiredSafety), used: 1 / out.fatigueSafety, allowed: 1 / doc.requiredSafety,
      sub: `Goodman, ±${mpa(alt)} about ${mpa(meanTensile)}, endurance limit ${mpa(Se)}` });
  }
  out.overall = out.checks.some((c) => c.verdict === 'fail') ? 'fail' : out.checks.some((c) => c.verdict === 'low') ? 'low' : 'pass';
  return out;
}

/** Buckled shape, 0..1 along the member, peak 1. */
export function modeShape(ends: EndCondition, xi: number): number {
  switch (ends) {
    case 'pinned-pinned': return Math.sin(Math.PI * xi);
    case 'fixed-free': return 1 - Math.cos((Math.PI * xi) / 2);
    case 'fixed-fixed': return (1 - Math.cos(2 * Math.PI * xi)) / 2;
    case 'fixed-pinned': { const kL = 4.4934; return (Math.sin(kL * (1 - xi)) - (1 - xi) * Math.sin(kL)) / 1.4027; }
  }
}
