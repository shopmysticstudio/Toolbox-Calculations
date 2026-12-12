// An angle sweep: the simulation run at one angle after another for a shape, to give its lift
// and drag against angle. It turns the shape in the open study itself, so each run is there to
// watch, and puts the shape back as it was at the end.
import { create } from 'zustand';
import { patchShape, shapeById, useFlow, useFlowUi, type FlowDoc } from './model';
import { simKey } from './runner';
import { flowRunner, useFlowSim } from './sim';

export interface SweepPoint {
  /** Degrees */
  angle: number;
  cl: number; cd: number;
  /** Swing of the lift coefficient about its mean, where vortices are shed */
  swing: number | null;
  strouhal: number | null;
}

export interface Sweep {
  shapeId: string;
  /** What the sweep was run on: `sweepKey` of the study then */
  key: string;
  angles: number[];
  points: SweepPoint[];
  /** Reynolds number the simulation ran at, and the real one */
  simulated: number; reynolds: number;
  running: boolean;
  /** Why it ended early, if it did */
  stopped?: string;
}

interface SweepState {
  sweep: Sweep | null;
  /** The range asked for, degrees */
  from: number; to: number; step: number;
  set: (p: Partial<Pick<SweepState, 'from' | 'to' | 'step'>>) => void;
}
export const useSweep = create<SweepState>((set) => ({ sweep: null, from: -4, to: 16, step: 2, set: (p) => set(p) }));

/** Everything the flow depends on but the angle of this shape: a sweep holds while this stays the same. */
export const sweepKey = (doc: FlowDoc, shapeId: string) => simKey(patchShape(doc, shapeId, { angle: 0 }));

export const MAX_SWEEP = 61;
/** The angles of a sweep, in degrees, or what is wrong with the range. */
export function sweepAngles(from: number, to: number, step: number): number[] | string {
  if (!(step > 0)) return 'The step must be more than zero.';
  if (!(to > from)) return 'The sweep must end at a larger angle than it starts.';
  const count = Math.floor((to - from) / step + 1e-9) + 1;
  if (count > MAX_SWEEP) return `That is ${count} runs. Use a larger step, to keep it to ${MAX_SWEEP} or fewer.`;
  return Array.from({ length: count }, (_, i) => Math.round((from + i * step) * 1e6) / 1e6);
}

let turn = 0;
/** End the sweep under way, if there is one. The shape goes back to the angle it had. */
export function stopSweep() { turn++; }

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Run the open study at each angle in turn and collect the forces on the shape. */
export async function runSweep(shapeId: string, angles: number[]): Promise<void> {
  const mine = ++turn;
  const first = shapeById(useFlow.getState().doc, shapeId);
  if (!first || !angles.length) return;
  const home = first.angle, wasFast = useFlowUi.getState().fast;
  const key = sweepKey(useFlow.getState().doc, shapeId);
  const put = (p: Partial<Sweep>) => { const s = useSweep.getState().sweep; if (s && s.key === key && s.shapeId === shapeId) useSweep.setState({ sweep: { ...s, ...p } }); };
  useSweep.setState({ sweep: { shapeId, key, angles, points: [], simulated: 0, reynolds: 0, running: true } });
  /** The study is still the one the sweep began on, with the shape at this angle */
  const holds = (angle: number) => { const d = useFlow.getState().doc, s = shapeById(d, shapeId); return !!s && s.angle === angle && sweepKey(d, shapeId) === key; };

  let stopped: string | undefined, at = home;
  for (const angle of angles) {
    if (mine !== turn) break;
    useFlow.getState().live((d) => patchShape(d, shapeId, { angle }));
    at = angle;
    useFlowUi.getState().set({ fast: true, running: true });
    // wait for the run at this angle to start, settle and reach the point where it pauses itself
    let point: SweepPoint | null = null;
    while (mine === turn && !stopped && !point) {
      await pause(50);
      if (!holds(angle)) { stopped = 'The study was changed part-way.'; break; }
      const sim = useFlowSim.getState();
      if (sim.runKey !== simKey(useFlow.getState().doc)) continue;
      if (flowRunner.error) { stopped = flowRunner.error; break; }
      if (!flowRunner.ready || flowRunner.time < sim.until) continue;
      const stats = flowRunner.stats(), body = stats.bodies.find((b) => b.id === shapeId);
      if (!body || body.tooSmall) { stopped = 'The shape covers too few cells of the grid to measure.'; break; }
      if (body.cl === null || body.cd === null) continue;
      point = { angle, cl: body.cl, cd: body.cd, swing: body.clSwing, strouhal: body.shedding?.strouhal ?? null };
      const s = useSweep.getState().sweep;
      put({ points: [...(s?.points ?? []), point], simulated: body.simulated, reynolds: body.reynolds });
    }
    if (stopped) break;
  }
  // leave the study as it was found, unless it has moved on by itself
  if (holds(at)) useFlow.getState().live((d) => patchShape(d, shapeId, { angle: home }));
  useFlowUi.getState().set({ fast: wasFast });
  put({ running: false, stopped });
}
