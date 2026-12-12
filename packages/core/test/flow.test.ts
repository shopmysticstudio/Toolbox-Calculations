import { describe, expect, it } from 'vitest';
import { forceScale, LATTICE_SPEED, resolvedReynolds, rhythm, tunnelSetup } from '../src/flow';

describe('wind tunnel set-up', () => {
  // a 0.1 m body at Reynolds 2000: 20 cells long, which the grid can resolve up to 600
  const base = { length: 2, height: 1, cells: 400, speed: 0.3, kinematicViscosity: 1.5e-5, frontal: [0.1], reference: [0.1] };
  it('grid, time step and viscosity keep the Reynolds number', () => {
    const s = tunnelSetup(base);
    expect(s.nx).toBe(400);
    expect(s.ny).toBe(200);
    expect(s.dx).toBeCloseTo(0.005, 12);
    expect(s.blockage).toBeCloseTo(0.1, 12);
    expect(s.latticeSpeed).toBe(LATTICE_SPEED);
    // one step moves the stream latticeSpeed cells
    expect((base.speed * s.dt) / s.dx).toBeCloseTo(s.latticeSpeed, 12);
    expect(s.settleTime).toBeGreaterThan(base.length / base.speed);
  });
  it('keeps the real Reynolds number when the grid resolves it, and brings it down when it does not', () => {
    const lattice = (s: ReturnType<typeof tunnelSetup>, ref: number) => (s.latticeSpeed * (ref / s.dx)) / s.latticeViscosity;
    // 0.5 m body, 100 cells: resolves up to 15 000; the real value is 10 000
    const fine = tunnelSetup({ ...base, frontal: [0.06], reference: [0.5] });
    expect(fine.viscosityFactor).toBe(1);
    expect(lattice(fine, 0.5)).toBeCloseTo((base.speed * 0.5) / base.kinematicViscosity, 6);
    // the same body in a 20 m/s stream is at 667 000: simulated at 15 000 instead
    const fast = tunnelSetup({ ...base, speed: 20, frontal: [0.06], reference: [0.5] });
    expect(fast.viscosityFactor).toBeCloseTo(((20 * 0.5) / 1.5e-5) / 15000, 9);
    expect(lattice(fast, 0.5)).toBeCloseTo(resolvedReynolds(100), 6);
    // the largest body sets the limit; nothing in the tunnel leaves the fluid as it is
    expect(tunnelSetup({ ...base, speed: 20, frontal: [0.06, 0.02], reference: [0.5, 0.02] }).viscosityFactor).toBeCloseTo(fast.viscosityFactor, 12);
    expect(tunnelSetup({ ...base, speed: 20, frontal: [], reference: [] }).viscosityFactor).toBe(1);
  });
  it('slows the lattice stream when bodies block the tunnel or a run has blown up', () => {
    const blocked = tunnelSetup({ ...base, frontal: [0.2, 0.5] });
    expect(blocked.blockage).toBeCloseTo(0.5, 12);
    expect(blocked.latticeSpeed).toBeCloseTo((LATTICE_SPEED * 0.5) / 0.85, 12);
    expect(tunnelSetup({ ...base, caution: 0.5 }).latticeSpeed).toBeCloseTo(LATTICE_SPEED / 2, 12);
    expect(tunnelSetup({ ...base, frontal: [5] }).latticeSpeed).toBeGreaterThan(0.02);
  });
  it('force scale turns a lattice drag coefficient back into the same coefficient', () => {
    const s = tunnelSetup(base), rho = 1.2, chordCells = 0.1 / s.dx;
    // a body with Cd 1.3 on the lattice
    const latticeForce = 1.3 * 0.5 * s.latticeSpeed ** 2 * chordCells;
    const newtonsPerMetre = latticeForce * forceScale(s, rho, base.speed);
    expect(newtonsPerMetre / (0.5 * rho * base.speed ** 2 * 0.1)).toBeCloseTo(1.3, 9);
  });
  it('resolved Reynolds number grows with the square of the cells along the body', () => {
    expect(resolvedReynolds(100)).toBe(15000);
    expect(resolvedReynolds(200) / resolvedReynolds(100)).toBe(4);
  });
});

describe('rhythm of a signal', () => {
  const sample = (fn: (t: number) => number, n = 600, dt = 0.01) => ({ t: Array.from({ length: n }, (_, i) => i * dt), v: Array.from({ length: n }, (_, i) => fn(i * dt)) });
  it('finds the frequency of a sine, offset or not', () => {
    const { t, v } = sample((x) => 3 + 0.5 * Math.sin(2 * Math.PI * 2.5 * x + 1));
    const r = rhythm(t, v)!;
    expect(r.frequency).toBeCloseTo(2.5, 2);
    expect(r.amplitude).toBeCloseTo(0.5, 2);
    expect(r.cycles).toBeGreaterThan(10);
  });
  it('ignores ripple on top of the main swing', () => {
    const { t, v } = sample((x) => Math.sin(2 * Math.PI * 1.5 * x) + 0.08 * Math.sin(2 * Math.PI * 23 * x));
    expect(rhythm(t, v)!.frequency).toBeCloseTo(1.5, 1);
  });
  it('says nothing about flat, short or irregular signals', () => {
    expect(rhythm([0, 1, 2], [1, 1, 1])).toBeNull();
    expect(rhythm(sample(() => 2).t, sample(() => 2).v)).toBeNull();
    expect(rhythm(sample((x) => Math.sin(x)).t, sample((x) => Math.sin(x)).v)).toBeNull();
    const chirp = sample((x) => Math.sin(2 * Math.PI * (0.5 + 0.6 * x) * x));
    expect(rhythm(chirp.t, chirp.v)).toBeNull();
  });
});
