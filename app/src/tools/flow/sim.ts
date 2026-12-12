// The simulation behind the open flow study, shared by the canvas (which runs and draws it)
// and the panels (which read its results a few times a second).
import { create } from 'zustand';
import type { Smoke } from './render';
import { FlowRunner, type FlowStats } from './runner';

/** The open study runs on the graphics card where there is one */
export const flowRunner = new FlowRunner(undefined, true);
/** What the canvas is showing beyond the fields themselves, so exports can show the same */
export const flowView: { smoke: Smoke | null } = { smoke: null };
// the dev server's test scripts look at the running simulation through this
if (import.meta.env.DEV) (window as unknown as { tbxFlow?: unknown }).tbxFlow = { flowRunner, flowView };
const NONE: FlowStats = { state: 'starting', setup: null, time: 0, settled: 0, window: 0, bodies: [], rate: 0, engine: null, engineLabel: '' };
export const useFlowSim = create<{ stats: FlowStats; /** Simulated time at which the run pauses itself */ until: number; /** What the run under way was set up from: `simKey` of its document */ runKey: string }>(() => ({ stats: NONE, until: Infinity, runKey: '' }));
export const publishStats = () => useFlowSim.setState({ stats: flowRunner.stats() });

/** Let the run carry on for another eight passes of the stream through the tunnel. */
export function extendRun() {
  const d = flowRunner.doc, s = flowRunner.setup;
  if (d && s) useFlowSim.setState({ until: Math.max(flowRunner.time, s.settleTime) + (8 * d.length) / d.speed });
}
