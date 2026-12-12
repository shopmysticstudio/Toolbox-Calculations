// The simulation behind the open flow study, shared by the canvas (which runs and draws it)
// and the panels (which read its results a few times a second).
import { create } from 'zustand';
import type { Smoke } from './render';
import { FlowRunner, type FlowStats } from './runner';

export const flowRunner = new FlowRunner();
/** What the canvas is showing beyond the fields themselves, so exports can show the same */
export const flowView: { smoke: Smoke | null } = { smoke: null };
const NONE: FlowStats = { state: 'starting', setup: null, time: 0, settled: 0, window: 0, bodies: [], rate: 0 };
export const useFlowSim = create<{ stats: FlowStats; /** Simulated time at which the run pauses itself */ until: number }>(() => ({ stats: NONE, until: Infinity }));
export const publishStats = () => useFlowSim.setState({ stats: flowRunner.stats() });

/** Let the run carry on for another eight passes of the stream through the tunnel. */
export function extendRun() {
  const d = flowRunner.doc, s = flowRunner.setup;
  if (d && s) useFlowSim.setState({ until: Math.max(flowRunner.time, s.settleTime) + (8 * d.length) / d.speed });
}
