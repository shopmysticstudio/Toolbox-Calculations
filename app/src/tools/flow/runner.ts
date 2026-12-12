// Drives one flow simulation: sets it up from the document, marches it a little each frame,
// and keeps the force history that the results are read from.
import { forceScale, rhythm, tunnelSetup, type TunnelSetup } from '@tbx/core';
import { FlowEngine, type Fields, type FlowConfig } from './engine';
import { GpuFlowEngine, MAX_BATCH } from './gpu';
import { DETAIL, PROCESSOR_CELLS, frontalHeight, isAirfoil, kinematicViscosity, refLength, reynolds, shapeRing, type FlowDoc, type Shape } from './model';
import { useSettings } from '../../state/settings';

export type Engine = FlowEngine | GpuFlowEngine;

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
  /** What is doing the sums: the graphics card or the processor, and what to call it */
  engine: 'gpu' | 'cpu' | null;
  engineLabel: string;
}

interface Sample { t: number; f: Float64Array }

/** What sets the simulation: anything else in the document (names, say) leaves a run alone. */
export const simKey = (doc: FlowDoc) => JSON.stringify([doc.density, doc.viscosity, doc.speed, doc.length, doc.height, doc.walls, doc.detail, doc.shapes.map((s) => ({ ...s, name: '' }))]);

const HISTORY = 6000;
/** How long the stream takes to cross the tunnel on screen when the flow is paced for watching, seconds */
const WATCH_SECONDS = 5;
/** The pace, in steps a second, at which the flow is easy to follow by eye */
export const watchPace = (setup: TunnelSetup) => setup.nx / setup.latticeSpeed / WATCH_SECONDS;
/** A software stand-in for a graphics card is slower than the processor solver; tests can ask for it all the same */
const softwareCard = () => { try { return localStorage.getItem('tbx.gpu') === 'software'; } catch { return false; } };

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
  engine: Engine | null = null;
  setup: TunnelSetup | null = null;
  doc: FlowDoc | null = null;
  error: string | undefined;
  /** Counts runs, so a view can tell when the fields belong to a new one */
  generation = 0;
  /** Steps a second to hold the flow to, so it can be followed by eye. Infinity: as fast as the machine goes. */
  pace = Infinity;
  private shapes: Shape[] = [];
  private history: Sample[] = [];
  private caution = 1;
  private stepsPerMs = 0.5;
  private rate = 0;
  private cellsOverride: number | null = null;
  private cpu: FlowEngine | null = null;
  /** Undefined until tried; null where there is no card to use */
  private gpu: GpuFlowEngine | null | undefined;
  /** Times the card has let a run down with no good run on it in between: after two it is left alone */
  private strikes = 0;
  private cardOff = false;
  /** Why the card was given up on, if it was */
  cardTrouble: string | null = null;
  private credit = 0; private lastTick = 0;
  /** For the graphics card: steps in the next lot, how long a lot should keep it busy (ms), and whether the flow is running */
  private batch = 1; private budget = 12; private going = false;
  /** The least time the card has taken over a lot of steps in this run, ms */
  private floor = Infinity;
  private tally = { since: 0, steps: 0 };

  /**
   * `cells` fixes the grid regardless of the document's detail setting (used for exports).
   * With `card`, the flow runs on the graphics card where there is one and the setting allows.
   */
  constructor(cells?: number, private card = false) { this.cellsOverride = cells ?? null; }

  private async pick(): Promise<Engine> {
    if (this.card && !this.cardOff && this.strikes < 2 && useSettings.getState().gpu && this.gpu !== null) {
      this.gpu ??= await GpuFlowEngine.create(softwareCard()).catch(() => null);
      if (this.gpu) {
        const gpu = this.gpu;
        gpu.arrived = () => { if (this.engine === gpu && this.ready) this.feed(gpu, false); };
        this.cpu?.stop();
        return gpu;
      }
    }
    this.gpu?.stop();
    return (this.cpu ??= await FlowEngine.create());
  }

  /** Start again from rest with this document. */
  async restart(doc: FlowDoc, keepCaution = false): Promise<void> {
    if (!keepCaution) { this.caution = 1; this.cardOff = false; }
    this.doc = doc;
    this.shapes = doc.shapes;
    this.history = [];
    this.error = undefined;
    this.generation++;
    this.credit = 0; this.batch = 1; this.floor = Infinity;
    try {
      const cells = this.cellsOverride ?? DETAIL[doc.detail].cells;
      const { setup, config } = flowConfig(doc, cells, this.caution);
      // the finest grids are for a graphics card alone: the processor would be hours over one run
      const start = (engine: Engine) => {
        if (engine.kind === 'cpu' && cells > PROCESSOR_CELLS) {
          this.engine = engine; // so the status bar says where the flow stands, and offers the card
          throw new Error(this.cardOff && this.cardTrouble ? `This much detail needs a graphics card, and this one would not take it. ${this.cardTrouble} Choose less detail.` : 'This much detail needs a graphics card. Choose less detail, or switch the graphics card on in the status bar.');
        }
        engine.start(config);
      };
      let engine = await this.pick();
      try {
        start(engine);
      } catch (e) {
        if (engine.kind !== 'gpu') throw e;
        // the card would not take it (too large a grid, say): the processor will, or will say what is wrong with the tunnel
        this.cardOff = true;
        this.cardTrouble = (e as Error).message;
        engine = await this.pick();
        start(engine);
      }
      this.engine = engine;
      this.setup = setup;
    } catch (e) {
      this.error = (e as Error).message;
      this.setup = null;
    }
  }

  get ready() { return !!this.engine && !!this.setup && !this.error; }
  get time() { return this.ready ? this.engine!.steps * this.setup!.dt : 0; }

  /** The flow as it stands, a number for every cell. From the graphics card this takes a moment to fetch. */
  async fields(): Promise<Fields | null> {
    const engine = this.engine;
    if (!this.ready || !engine) return null;
    return engine.kind === 'gpu' ? engine.fields().catch(() => null) : engine;
  }

  private record(steps: number, forces: ArrayLike<number>, stride: number, from: number) {
    const f = new Float64Array(2 * this.shapes.length);
    for (let k = 0; k < this.shapes.length; k++) { f[2 * k] = forces[stride * k + from]; f[2 * k + 1] = forces[stride * k + from + 1]; }
    this.history.push({ t: steps * this.setup!.dt, f });
    if (this.history.length > HISTORY) this.history.splice(0, HISTORY / 4);
  }

  /**
   * March for about `budgetMs` of computing, or with `go` false only take in what has already
   * been computed. Returns the number of steps whose results arrived.
   */
  tick(budgetMs: number, go = true): number {
    if (!this.ready) return 0;
    const engine = this.engine!, now = performance.now();
    // hold to the pace: so many steps a second, and no catching up after a stall
    let allow = Infinity;
    if (!go) this.credit = 0;
    else if (Number.isFinite(this.pace)) {
      this.credit = Math.min(this.credit + (this.pace * Math.min(100, now - this.lastTick)) / 1000, Math.max(1, this.pace / 10));
      allow = Math.floor(this.credit);
    }
    this.lastTick = now;
    let done = 0;
    if (engine.kind === 'cpu') {
      const want = Math.min(allow, Math.max(1, Math.min(400, Math.round(this.stepsPerMs * budgetMs))));
      if (go && want >= 1) {
        const t0 = performance.now();
        done = engine.run(want);
        if (done > 0) {
          this.stepsPerMs = 0.8 * this.stepsPerMs + 0.2 * (done / Math.max(0.05, performance.now() - t0));
          this.record(engine.steps, engine.forces, 4, 2);
        }
      }
    } else {
      this.going = go; this.budget = budgetMs;
      done = this.feed(engine, true);
      if (engine.failed) { this.withoutCard(); return done; }
    }
    // flat out, nothing is owed: the pace starts from here when it is next held
    if (allow === Infinity) this.credit = 0;
    else if (engine.kind === 'cpu') this.credit -= done;
    if (engine.kind === 'cpu') this.count(done, now);
    if (engine.diverged) this.recover();
    return done;
  }

  private count(done: number, now: number) {
    if (done > 0) {
      this.tally.steps += done;
      if (now - this.tally.since > 500) { this.rate = (1000 * this.tally.steps) / (now - this.tally.since); this.tally = { since: now, steps: 0 }; }
    } else if (now - this.tally.since > 2000) { this.tally = { since: now, steps: 0 }; }
  }

  /**
   * Take in what the graphics card has finished and hand it more. Runs every frame, and also
   * the moment results come in: waiting for the next frame would leave the card standing idle,
   * and on a fine grid it has no time to spare.
   */
  private feed(engine: GpuFlowEngine, frame: boolean): number {
    const now = performance.now();
    let done = 0;
    for (let r; (r = engine.poll()); ) {
      done += r.done;
      let at = engine.steps - r.done;
      for (const s of r.samples) this.record((at += s.steps), s.forces, 2, 0);
      // What a lot costs is something for the lot itself (the picture, the smoke, fetching the
      // answer) plus so much a step. Size the next so that its steps fill the budget, without
      // more than doubling. Counting the cost of the lot against its steps would, on a slow card
      // and a fine grid, pin the lots at one step each, which is the dearest way to run.
      this.floor = Math.min(this.floor, r.ms);
      const each = Math.max(1e-3, (r.ms - this.floor) / r.done);
      this.batch = Math.max(1, Math.min(2 * r.done + 1, MAX_BATCH, Math.round(this.budget / each)));
    }
    this.count(done, now);
    // a card that is carrying a run along has earned its place back: one lost to the machine sleeping, say
    if (done && engine.steps >= 2000) this.strikes = 0;
    // between frames only while frames are still coming: a window out of sight draws none, and its flow waits
    if (!this.going || engine.diverged || (!frame && now - this.lastTick > 250)) return done;
    const paced = Number.isFinite(this.pace);
    while (!engine.busy) {
      const want = paced ? Math.min(Math.floor(this.credit), this.batch) : this.batch;
      // held to a pace, a frame sends what the pace has allowed since the last; in between go
      // only whole lots, which is what keeps a card that cannot hold the pace at work
      if (want < 1 || (!frame && want < this.batch)) break;
      const sent = engine.launch(want);
      if (!sent) break;
      if (paced) this.credit -= sent;
      frame = false;
    }
    return done;
  }

  /** The graphics card gave up part-way: carry on from rest on the processor. */
  private withoutCard() {
    this.cardTrouble = this.gpu?.failed ?? 'It stopped answering.';
    console.warn(`Flow: the graphics card was dropped. ${this.cardTrouble}`);
    this.strikes++;
    this.cardOff = true;
    if (this.gpu?.failed) { this.gpu.stop(); this.gpu = undefined; }
    if (this.doc) void this.restart(this.doc, true);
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
    const engine = this.engine?.kind ?? null, engineLabel = this.engine?.label ?? '';
    if (this.error) return { state: 'failed', error: this.error, setup, time: 0, settled: 0, window: 0, bodies: [], rate: 0, engine, engineLabel };
    if (!doc || !setup || !this.engine) return { state: 'starting', setup: null, time: 0, settled: 0, window: 0, bodies: [], rate: 0, engine, engineLabel };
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
    return { state: doc.shapes.length === 0 ? 'empty' : have ? 'averaging' : 'settling', setup, time, settled, window, bodies, rate: this.rate, engine, engineLabel };
  }

  dispose() { this.cpu?.stop(); this.gpu?.stop(); this.engine = null; this.setup = null; }
}
