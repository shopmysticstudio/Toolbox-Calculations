// Strength and stiffness checks on a solved beam.

import type { BeamResult } from './index';
import type { SectionProps } from '../sections';
import type { Material } from '../materials';

export interface BeamCheckOptions {
  /** Allowed deflection as span / n (for example 250). */
  deflectionRatio?: number;
  /** Length the ratio applies to; defaults to the beam length. */
  span?: number;
  /** Or an absolute deflection limit in metres (takes priority). */
  deflectionLimit?: number;
  /** Required safety factor against yield; default 1.5. */
  requiredSafety?: number;
}

export type Verdict = 'pass' | 'low' | 'fail';

export interface BeamChecks {
  bendingStress: number;
  bendingSafety: number;
  bendingVerdict: Verdict;
  shearStress: number;
  shearSafety: number;
  shearVerdict: Verdict;
  deflection: number;
  deflectionLimit?: number;
  deflectionVerdict?: Verdict;
  overall: Verdict;
}

const worst = (...v: (Verdict | undefined)[]): Verdict =>
  v.includes('fail') ? 'fail' : v.includes('low') ? 'low' : 'pass';

/**
 * Bending stress M/Z, transverse shear VQ/(Ib) at the neutral axis, and deflection
 * against a limit. Safety factors are against yield (shear yield taken as 0.577 Sy).
 * A factor below 1 fails; between 1 and the required factor is flagged "low".
 */
export function checkBeam(result: BeamResult, section: SectionProps, material: Material, opts: BeamCheckOptions = {}, length?: number): BeamChecks {
  const required = opts.requiredSafety ?? 1.5;
  const grade = (sf: number): Verdict => (sf < 1 ? 'fail' : sf < required ? 'low' : 'pass');

  const bendingStress = Math.abs(result.maxMoment.value) / section.Zx;
  const shearStress = (Math.abs(result.maxShear.value) * section.Qx) / (section.Ix * section.bx);
  const bendingSafety = bendingStress > 0 ? material.Sy / bendingStress : Infinity;
  const shearSafety = shearStress > 0 ? (0.577 * material.Sy) / shearStress : Infinity;

  const deflection = Math.abs(result.maxDeflection.value);
  let deflectionLimit: number | undefined;
  if (opts.deflectionLimit !== undefined) deflectionLimit = opts.deflectionLimit;
  else if (opts.deflectionRatio) {
    const span = opts.span ?? length ?? result.x[result.x.length - 1] - result.x[0];
    deflectionLimit = span / opts.deflectionRatio;
  }
  const deflectionVerdict: Verdict | undefined =
    deflectionLimit === undefined ? undefined : deflection <= deflectionLimit ? 'pass' : 'fail';

  const bendingVerdict = grade(bendingSafety), shearVerdict = grade(shearSafety);
  return {
    bendingStress, bendingSafety, bendingVerdict,
    shearStress, shearSafety, shearVerdict,
    deflection, deflectionLimit, deflectionVerdict,
    overall: worst(bendingVerdict, shearVerdict, deflectionVerdict),
  };
}
