// The flow simulation, running as WebAssembly. Unlike the other solvers it keeps its state
// between calls, so each simulation has an instance of the solver module to itself and its
// fields are read straight out of that instance's memory.
import { callWasm, solverModule, type Reply, type WasmExports } from '../../solver';

interface FlowExports extends WasmExports {
  tbx_flow_start: (ptr: number, len: number) => number;
  tbx_flow_run: (steps: number) => number;
  tbx_flow_field: (which: number) => number;
  tbx_flow_info: (which: number) => number;
  tbx_flow_stop: () => void;
}

export interface FlowConfig {
  nx: number; ny: number;
  /** Stream speed, cells per step */
  speed: number;
  /** Kinematic viscosity, cells² per step */
  viscosity: number;
  walls: 'slip' | 'noSlip';
  rampSteps: number;
  /** How the fluid relaxes at each step; the entropic scheme keeps a thin fluid free of grid noise */
  collision?: 'bgk' | 'regularized' | 'entropic';
  /** Sub-grid viscosity constant; 0.14 if left out */
  smagorinsky?: number;
  /** Speed across the inlet: the same everywhere, or the profile of a long duct with `speed` its mean */
  profile?: 'uniform' | 'parabolic';
  /** Thicken the fluid near the outlet so vortices leave quietly; on if left out */
  sponge?: boolean;
  /** Body outlines in cells; y up from the bottom row */
  bodies: { points: [number, number][] }[];
}
export interface FlowGrid { nx: number; ny: number; bodyCells: number[]; wallLinks: number[] }

/** The flow at one moment, a number per cell, row by row from the bottom */
export interface Fields {
  grid: Pick<FlowGrid, 'nx' | 'ny'>;
  ux: Float32Array; uy: Float32Array; density: Float32Array;
  /** 0 where there is fluid, otherwise the number of the body, counting from 1 */
  solid: Uint8Array;
}

export class FlowEngine implements Fields {
  readonly kind = 'cpu' as const;
  readonly label = 'processor';
  grid: FlowGrid = { nx: 0, ny: 0, bodyCells: [], wallLinks: [] };
  private constructor(private x: FlowExports) {}

  static async create(): Promise<FlowEngine> {
    const instance = await WebAssembly.instantiate(await solverModule(), {});
    return new FlowEngine(instance.exports as unknown as FlowExports);
  }

  /** Begin a new run, dropping any before it. Throws with a message a person can act on. */
  start(config: FlowConfig): FlowGrid {
    const reply = JSON.parse(callWasm(this.x, this.x.tbx_flow_start, JSON.stringify(config))) as Reply<FlowGrid>;
    if (!reply.ok || !reply.result) throw new Error(reply.error ?? 'The flow solver gave no answer.');
    return (this.grid = reply.result);
  }

  /** March up to `steps` steps; returns how many were done. */
  run(steps: number): number { return this.x.tbx_flow_run(steps); }
  get steps(): number { return this.x.tbx_flow_info(0); }
  get diverged(): boolean { return this.x.tbx_flow_info(1) !== 0; }

  // Views into the solver's memory. They go stale if that memory grows, which only a new run does:
  // ask for them again each frame rather than keeping them.
  private f32(which: number) { return new Float32Array(this.x.memory.buffer, this.x.tbx_flow_field(which), this.grid.nx * this.grid.ny); }
  get ux() { return this.f32(0); }
  get uy() { return this.f32(1); }
  get density() { return this.f32(2); }
  /** 0 where there is fluid, otherwise the number of the body, counting from 1 */
  get solid() { return new Uint8Array(this.x.memory.buffer, this.x.tbx_flow_field(3), this.grid.nx * this.grid.ny); }
  /** Four numbers per body: force in x and y over the last step, then averaged over the last `run` */
  get forces() { return new Float64Array(this.x.memory.buffer, this.x.tbx_flow_field(4), 4 * this.grid.bodyCells.length); }

  stop() { this.x.tbx_flow_stop(); }
}
