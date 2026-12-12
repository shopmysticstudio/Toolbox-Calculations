// Drives one flow simulation: sets it up from the document, marches it a little each frame,
// and keeps the force history that the results are read from.
import { forceScale, rhythm, tunnelSetup, type TunnelSetup } from '@tbx/core';
import { FlowEngine, type FlowConfig } from './engine';
import { frontalHeight, isAirfoil, kinematicViscosity, refLength, reynolds, shapeRing, type FlowDoc, type Shape } from './model';

export interface BodyStats {
  id: string;
  /** Length the coefficients are based on, and what it is */
  ref: number; refIs: 'chord' | 'height';
  /** Reynolds number in the real stream, and the one the simulation runs at */
  reynolds: number; simulated: number;
  /** Cells along the reference length */
  cells: number;
  /** Mean force per metre of span, N/m; null until the flow has settled */
  drag: number | null; lift: number | null;
  cd: number | null; cl: number | null;
  /** Swing of the lift coefficient about its mean */
  clSwing: number | null;
  /** Vortex shedding: frequency in Hz and Strouhal number on the height across the stream */
  shedding: { frequency: number; strouhal: number } | null;
  /** Too small on the grid to say anything about */
  tooSmall: boolean;
}

export interface FlowStats {
  state: 'empty' | 'starting' | 'settling' | 'averaging' | 'failed';
  error?: string;
  setup: TunnelSetup | null;
  /** Simulated time, s */
  time: number;
  /** 0 to 1 while the stream is still settling */
  settled: number;
  /** Seconds of flow the averages cover */
  window: number;
  bodies: BodyStats[];
  /** Steps a second the machine is managing */
  rate: number;
}

interface Sample { t: number; f: Float64Array }

/** What sets the simulation: anything else in the document (names, say) leaves a run alone. */
export const simKey = (doc: FlowDoc) => JSON.stringify([doc.density, doc.viscosity, doc.speed, doc.length, doc.height, doc.walls, doc.detail, doc.shapes.map((s) => ({ ...s, name: '' }))]);

const DETAIL_CELLS = { draft: 256, normal: 400, fine: 640 } as const;
const HISTORY = 6000;

export function flowConfig(doc: FlowDoc, cells: number, caution = 1): { setup: TunnelSetup; config: FlowConfig } {
  const setup = tunnelSetup({ length: doc.length, height: doc.height, cells, speed: doc.speed, kinematicViscosity: kinematicViscosity(doc), frontal: doc.shapes.map(frontalHeight), reference: doc.shapes.map(refLength), caution });
  return {
    setup,
    config: {
      nx: setup.nx, ny: setup.ny, speed: setup.latticeSpeed, viscosity: setup.latticeViscosity, walls: doc.walls, rampSteps: setup.rampSteps, collision: 'entropic',
      bodies: doc.shapes.map((s) => ({ points: shapeRing(s).map(([x, y]): [number, number] => [x / setup.dx, y / setup.dx]) })),
    },
  };
}

/** A length typical of the bodies, in cells: sets the scale of the vorticity colours. */
export function bodyScale(r: FlowRunner): number {
  const dx = r.setup?.dx ?? 1;
  return Math.max(0, ...(r.doc?.shapes ?? []).map((s) => refLength(s) / dx)) || (r.engine?.grid.ny ?? 100) / 5;
}

export class FlowRunner {
  engine: FlowEngine | null = null;
  setup: TunnelSetup | null = null;
  doc: FlowDoc | null = null;
  error: string | undefined;
  /** Counts runs, so a view can tell when the fields belong to a new one */
  generation = 0;
  private shapes: Shape[] = [];
  private history: Sample[] = [];
  private caution = 1;
  private stepsPerMs = 0.5;
  private rate = 0;
  private cellsOverride: number | null = null;

  /** `cells` fixes the grid regardless of the document's detail setting (used for exports). */
  constructor(cells?: number) { this.cellsOverride = cells ?? null; }

  /** Start again from rest with this document. */
  async restart(doc: FlowDoc, keepCaution = false): Promise<void> {
    if (!keepCaution) this.caution = 1;
    this.doc = doc;
    this.shapes = doc.shapes;
    this.history = [];
    this.error = undefined;
    this.generation++;
    try {
      this.engine ??= await FlowEngine.create();
      const { setup, config } = flowConfig(doc, this.cellsOverride ?? DETAIL_CELLS[doc.detail], this.caution);
      this.setup = setup;
      this.engine.start(config);
    } catch (e) {
      this.error = (e as Error).message;
      this.setup = null;
    }
  }

  get ready() { return !!this.engine && !!this.setup && !this.error; }
  get time() { return this.ready ? this.engine!.steps * this.setup!.dt : 0; }

  /** March for about `budgetMs` of computing. Returns the number of steps done. */
  tick(budgetMs: number): number {
    if (!this.ready) return 0;
    const engine = this.engine!, setup = this.setup!;
    const want = Math.max(1, Math.min(400, Math.round(this.stepsPerMs * budgetMs)));
    const t0 = performance.now();
    const done = engine.run(want);
    const ms = Math.max(0.05, performance.now() - t0);
    if (done > 0) {
      this.stepsPerMs = 0.8 * this.stepsPerMs + 0.2 * (done / ms);
      this.rate = this.stepsPerMs * 1000;
      const forces = engine.forces, f = new Float64Array(2 * this.shapes.length);
      for (let k = 0; k < this.shapes.length; k++) { f[2 * k] = forces[4 * k + 2]; f[2 * k + 1] = forces[4 * k + 3]; }
      this.history.push({ t: engine.steps * setup.dt, f });
      if (this.history.length > HISTORY) this.history.splice(0, HISTORY / 4);
    }
    if (engine.diverged) this.recover();
    return done;
  }

  /** The flow ran away: start again with a slower lattice stream, which costs time but holds better. */
  private recover() {
    const doc = this.doc;
    if (!doc) return;
    if (this.caution < 0.3) { this.error = 'The flow could not be simulated: the shapes leave too little room for it to pass. Make the tunnel taller or the shapes smaller.'; return; }
    this.caution *= 0.6;
    void this.restart(doc, true);
  }

  /** Force coefficients of one body over time, for plotting: [time, Cd, Cl] */
  series(index: number): { t: number[]; cd: number[]; cl: number[] } {
    const out = { t: [] as number[], cd: [] as number[], cl: [] as number[] };
    const doc = this.doc, setup = this.setup, shape = this.shapes[index];
    if (!doc || !setup || !shape) return out;
    const scale = forceScale(setup, doc.density, doc.speed) / (0.5 * doc.density * doc.speed ** 2 * refLength(shape));
    for (const s of this.history) { out.t.push(s.t); out.cd.push(s.f[2 * index] * scale); out.cl.push(s.f[2 * index + 1] * scale); }
    return out;
  }

  stats(): FlowStats {
    const doc = this.doc, setup = this.setup;
    if (this.error) return { state: 'failed', error: this.error, setup, time: 0, settled: 0, window: 0, bodies: [], rate: 0 };
    if (!doc || !setup || !this.engine) return { state: 'starting', setup: null, time: 0, settled: 0, window: 0, bodies: [], rate: 0 };
    const time = this.time, settled = Math.min(1, time / setup.settleTime);
    // average over the latest stretch: everything since settling, but no more than the last three passes through the tunnel
    const from = Math.max(setup.settleTime, time - (3 * doc.length) / doc.speed);
    const recent = this.history.filter((s) => s.t >= from);
    const window = recent.length > 1 ? time - recent[0].t : 0;
    const have = settled >= 1 && recent.length >= 8;
    const scale = forceScale(setup, doc.density, doc.speed), q = 0.5 * doc.density * doc.speed ** 2;
    const grid = this.engine.grid;
    const bodies = this.shapes.map((shape, k): BodyStats => {
      const ref = refLength(shape), cells = ref / setup.dx, re = reynolds(doc, shape);
      const base = { id: shape.id, ref, refIs: isAirfoil(shape) ? 'chord' as const : 'height' as const, reynolds: re, simulated: re / setup.viscosityFactor, cells, tooSmall: (grid.wallLinks[k] ?? 0) < 24 };
      if (!have) return { ...base, drag: null, lift: null, cd: null, cl: null, clSwing: null, shedding: null };
      // samples cover unequal numbers of steps: weight each by the time it spans
      let fx = 0, fy = 0, span = 0;
      for (let i = 1; i < recent.length; i++) { const dt = recent[i].t - recent[i - 1].t; fx += recent[i].f[2 * k] * dt; fy += recent[i].f[2 * k + 1] * dt; span += dt; }
      fx /= span; fy /= span;
      const cl = recent.map((s) => (s.f[2 * k + 1] * scale) / (q * ref));
      const beat = rhythm(recent.map((s) => s.t), cl);
      const across = frontalHeight(shape);
      return {
        ...base, drag: fx * scale, lift: fy * scale, cd: (fx * scale) / (q * ref), cl: (fy * scale) / (q * ref),
        clSwing: beat && beat.amplitude > 0.004 ? beat.amplitude : null,
        shedding: beat && beat.amplitude > 0.004 ? { frequency: beat.frequency, strouhal: (beat.frequency * across) / doc.speed } : null,
      };
    });
    return { state: doc.shapes.length === 0 ? 'empty' : have ? 'averaging' : 'settling', setup, time, settled, window, bodies, rate: this.rate };
  }

  dispose() { this.engine?.stop(); this.engine = null; }
}
