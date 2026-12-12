// Airfoil theory for a wing section: a panel method for lift and pressure, with a
// boundary-layer calculation for drag, run by the Rust solver at the real Reynolds number.
import { useEffect, useMemo, useRef, useState } from 'react';
import { solve } from '../../solver';
import { isAirfoil, localRing, reynolds, type FlowDoc, type Shape } from './model';

interface Surface { transition: number; separation: number | null }
export interface TheoryPoint {
  /** Angle of attack, radians */
  alpha: number;
  cl: number; cm: number; cd: number | null;
  upper: Surface; lower: Surface;
  /** [x/c, Cp] from nose to tail */
  cpUpper: [number, number][]; cpLower: [number, number][];
}
export interface Theory { chord: number; thickness: number; points: TheoryPoint[] }
export interface TheoryResult { theory: Theory | null; at: TheoryPoint | null; error?: string; reynolds: number }

const SWEEP = Array.from({ length: 25 }, (_, i) => i - 8);

export function theoryRequest(doc: FlowDoc, shape: Shape) {
  const angles = [...new Set([...SWEEP, shape.angle])].sort((a, b) => a - b);
  // the shape as drawn at zero angle: chord along the stream, nose to the left
  return { points: localRing({ ...shape, angle: 0 } as Shape), alphas: angles.map((a) => (a * Math.PI) / 180), reynolds: reynolds(doc, shape), panels: 160 };
}

/** The calculated point at an angle in degrees, if the sweep holds it. */
const pointAt = (theory: Theory, angle: number) => theory.points.find((p) => Math.abs(p.alpha - (angle * Math.PI) / 180) < 1e-9) ?? null;

export async function airfoilTheory(doc: FlowDoc, shape: Shape): Promise<TheoryResult> {
  const request = theoryRequest(doc, shape);
  try {
    const { result } = await solve<Theory>('airfoil', request);
    return { theory: result, at: pointAt(result, shape.angle), reynolds: request.reynolds };
  } catch (e) {
    return { theory: null, at: null, error: (e as Error).message, reynolds: request.reynolds };
  }
}

/** Theory for the shape, kept up to date as it or the stream changes. Null for shapes that are not wing sections. */
export function useAirfoilTheory(doc: FlowDoc, shape: Shape | undefined): TheoryResult | null {
  const [state, setState] = useState<{ key: string; result: TheoryResult } | null>(null);
  const applies = !!shape && isAirfoil(shape);
  const key = useMemo(() => (applies && shape ? JSON.stringify(theoryRequest(doc, shape)) : ''), [applies, doc, shape]);
  const latest = useRef({ doc, shape }); latest.current = { doc, shape };
  useEffect(() => {
    if (!key) return;
    let stale = false;
    const { doc: d, shape: s } = latest.current;
    if (s) void airfoilTheory(d, s).then((result) => { if (!stale) setState({ key, result }); });
    return () => { stale = true; };
  }, [key]);
  // one sweep serves every whole angle in it, so the point for this angle is picked out here
  const angle = shape?.angle ?? 0, result = key ? (state?.result ?? null) : null;
  return useMemo(() => (result?.theory ? { ...result, at: pointAt(result.theory, angle) } : result), [result, angle]);
}

/** What a reader should know before trusting the numbers at this angle. */
export function theoryCautions(r: TheoryResult): string[] {
  const out: string[] = [], p = r.at;
  if (!p) return out;
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const sep = [p.upper.separation !== null ? `at ${pct(p.upper.separation)} of the chord on the upper surface` : '', p.lower.separation !== null ? `at ${pct(p.lower.separation)} on the lower surface` : ''].filter(Boolean);
  if (sep.length) out.push(`The flow leaves the surface ${sep.join(' and ')}. Past that the theory no longer holds: expect less lift and more drag than shown.`);
  else if (Math.abs(p.alpha) > (12 * Math.PI) / 180) out.push('At this angle most sections are close to stalling. Theory shows no stall; treat the lift as an upper bound.');
  if (p.cd === null) out.push('The boundary layer could not be followed at this angle, so there is no drag figure.');
  if (r.reynolds < 5e4) out.push('Below a Reynolds number of about 50 000 wing sections behave differently from this theory.');
  return out;
}
