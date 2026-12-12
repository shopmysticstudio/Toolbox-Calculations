// Setting up a two-dimensional wind tunnel for the lattice Boltzmann solver, and reading
// what comes out of it. SI units outside; "lattice" quantities are in cells and time steps.

export interface TunnelInput {
  /** Tunnel length and height, m */
  length: number; height: number;
  /** Cells along the length */
  cells: number;
  /** Speed of the stream, m/s */
  speed: number;
  /** Kinematic viscosity, m²/s */
  kinematicViscosity: number;
  /** Height each body presents to the flow, m */
  frontal: number[];
  /** Length each body's Reynolds number is based on, m */
  reference: number[];
  /** Fraction of the usual lattice speed to use: lowered after a run has blown up */
  caution?: number;
}

export interface TunnelSetup {
  nx: number; ny: number;
  /** Cell size, m, and time step, s */
  dx: number; dt: number;
  /** Stream speed and viscosity in lattice units */
  latticeSpeed: number; latticeViscosity: number;
  /**
   * How many times more viscous the simulated fluid is than the real one. 1 when the grid
   * resolves the flow at its real Reynolds number; more when the Reynolds number has had to
   * be brought down to what the grid can resolve.
   */
  viscosityFactor: number;
  /** Share of the tunnel height the bodies fill, 0 to 1 */
  blockage: number;
  /** Steps over which the stream is brought up to speed */
  rampSteps: number;
  /** Simulated time after which forces are worth averaging: the stream has passed through once and a bit, s */
  settleTime: number;
}

/** The fastest stream, in cells per step, that stays well clear of the lattice's speed of sound. */
export const LATTICE_SPEED = 0.06;

/**
 * The highest Reynolds number at which the layer of slowed fluid on a body `cells` long is
 * still a few cells thick (about 5 L / √Re), so the grid resolves it.
 */
export const resolvedReynolds = (cells: number) => 1.5 * cells * cells;

export function tunnelSetup(t: TunnelInput): TunnelSetup {
  const nx = Math.max(16, Math.round(t.cells));
  const dx = t.length / nx;
  const ny = Math.max(8, Math.round(t.height / dx));
  const blockage = Math.min(0.95, t.frontal.reduce((s, f) => Math.max(s, f), 0) / t.height);
  // flow squeezing past the bodies speeds up: start slower so it stays well below the speed of sound
  const latticeSpeed = LATTICE_SPEED * Math.max(0.35, Math.min(1, (1 - blockage) / 0.85)) * (t.caution ?? 1);
  const dt = (latticeSpeed * dx) / t.speed;
  const rampSteps = Math.round(Math.max(600, 1.5 * nx));
  // the largest body sets what the grid can resolve; the fluid is thickened until it can
  const longest = t.reference.reduce((s, r) => Math.max(s, r), 0);
  const viscosityFactor = longest > 0 ? Math.max(1, (t.speed * longest) / t.kinematicViscosity / resolvedReynolds(longest / dx)) : 1;
  return {
    nx, ny, dx, dt, latticeSpeed, blockage, rampSteps, viscosityFactor,
    latticeViscosity: Math.max(1e-7, (viscosityFactor * t.kinematicViscosity * dt) / (dx * dx)),
    settleTime: rampSteps * dt + (1.3 * t.length) / t.speed,
  };
}

/** Newtons per metre of span for one unit of lattice force. */
export const forceScale = (s: TunnelSetup, density: number, speed: number) => density * s.dx * (speed / s.latticeSpeed) ** 2;

export interface Rhythm {
  /** Cycles per unit of time */
  frequency: number;
  /** Half the swing from trough to crest */
  amplitude: number;
  cycles: number;
}

/**
 * The steady rhythm in a signal, if it has one: how often it rises through its own mean.
 * Returns null for a signal that is flat, has fewer than three full cycles, or whose cycles
 * differ in length by more than a quarter.
 */
export function rhythm(times: ArrayLike<number>, values: ArrayLike<number>): Rhythm | null {
  const n = Math.min(times.length, values.length);
  if (n < 12) return null;
  let mean = 0, lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { mean += values[i]; lo = Math.min(lo, values[i]); hi = Math.max(hi, values[i]); }
  mean /= n;
  const amplitude = (hi - lo) / 2;
  if (!(amplitude > 0)) return null;
  // a crossing counts only after the signal has dipped well below the mean, so ripple near it is ignored
  const gate = 0.25 * amplitude, ups: number[] = [];
  let armed = false;
  for (let i = 1; i < n; i++) {
    const a = values[i - 1] - mean, b = values[i] - mean;
    if (a < -gate) armed = true;
    if (armed && a < 0 && b >= 0) { ups.push(times[i - 1] + ((times[i] - times[i - 1]) * -a) / (b - a)); armed = false; }
  }
  if (ups.length < 4) return null;
  const periods = ups.slice(1).map((t, i) => t - ups[i]);
  const period = (ups[ups.length - 1] - ups[0]) / periods.length;
  if (periods.some((p) => Math.abs(p - period) > 0.25 * period)) return null;
  return { frequency: 1 / period, amplitude, cycles: periods.length };
}
