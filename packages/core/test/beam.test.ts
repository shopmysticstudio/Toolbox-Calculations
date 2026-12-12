import { describe, expect, it } from 'vitest';
import { checkBeam, sampleAt, solveBeam, type BeamModel } from '../src/beam';
import { materialById } from '../src/materials';
import { sectionProps } from '../src/sections';

const EI = 210e9 * 8.0e-6; // arbitrary steel beam
const L = 4;
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);
const simple = (loads: BeamModel['loads']): BeamModel => ({
  length: L, EI, supports: [{ x: 0, type: 'pin' }, { x: L, type: 'roller' }], loads,
});

describe('beam solver against closed-form results', () => {
  it('simply supported, central point load', () => {
    const P = 10e3;
    const r = solveBeam(simple([{ type: 'point', x: L / 2, F: -P }]));
    expect(rel(r.reactions[0].F, P / 2)).toBeLessThan(1e-9);
    expect(rel(r.reactions[1].F, P / 2)).toBeLessThan(1e-9);
    expect(rel(r.maxMoment.value, (P * L) / 4)).toBeLessThan(1e-9);
    expect(r.maxMoment.x).toBeCloseTo(L / 2, 9);
    expect(rel(r.maxDeflection.value, -(P * L ** 3) / (48 * EI))).toBeLessThan(1e-8);
    expect(rel(Math.abs(r.slope[0]), (P * L ** 2) / (16 * EI))).toBeLessThan(1e-8);
  });

  it('simply supported, uniform load', () => {
    const w = 5e3;
    const r = solveBeam(simple([{ type: 'dist', x0: 0, x1: L, w0: -w, w1: -w }]));
    expect(rel(r.reactions[0].F, (w * L) / 2)).toBeLessThan(1e-9);
    expect(rel(r.maxMoment.value, (w * L ** 2) / 8)).toBeLessThan(1e-9);
    expect(rel(r.maxDeflection.value, -(5 * w * L ** 4) / (384 * EI))).toBeLessThan(1e-8);
  });

  it('simply supported, triangular load rising to the right', () => {
    const w = 6e3;
    const r = solveBeam(simple([{ type: 'dist', x0: 0, x1: L, w0: 0, w1: -w }]));
    expect(rel(r.reactions[0].F, (w * L) / 6)).toBeLessThan(1e-9);
    expect(rel(r.reactions[1].F, (w * L) / 3)).toBeLessThan(1e-9);
    expect(rel(r.maxMoment.value, (w * L ** 2) / (9 * Math.sqrt(3)))).toBeLessThan(1e-4);
    expect(rel(r.maxDeflection.value, -0.00652 * ((w * L ** 4) / EI))).toBeLessThan(2e-3);
  });

  it('cantilever, tip load', () => {
    const P = 2e3;
    const r = solveBeam({ length: L, EI, supports: [{ x: 0, type: 'fixed' }], loads: [{ type: 'point', x: L, F: -P }] });
    expect(rel(r.reactions[0].F, P)).toBeLessThan(1e-9);
    expect(rel(r.reactions[0].M, P * L)).toBeLessThan(1e-9);
    expect(rel(r.M[0], -P * L)).toBeLessThan(1e-9); // hogging at the wall
    expect(rel(r.maxDeflection.value, -(P * L ** 3) / (3 * EI))).toBeLessThan(1e-8);
    expect(rel(r.maxSlope.value, -(P * L ** 2) / (2 * EI))).toBeLessThan(1e-8);
  });

  it('cantilever, uniform load', () => {
    const w = 1.5e3;
    const r = solveBeam({ length: L, EI, supports: [{ x: 0, type: 'fixed' }], loads: [{ type: 'dist', x0: 0, x1: L, w0: -w, w1: -w }] });
    expect(rel(r.M[0], -(w * L ** 2) / 2)).toBeLessThan(1e-9);
    expect(rel(r.maxDeflection.value, -(w * L ** 4) / (8 * EI))).toBeLessThan(1e-8);
  });

  it('propped cantilever, uniform load (statically indeterminate)', () => {
    const w = 4e3;
    const r = solveBeam({ length: L, EI, supports: [{ x: 0, type: 'fixed' }, { x: L, type: 'roller' }], loads: [{ type: 'dist', x0: 0, x1: L, w0: -w, w1: -w }] });
    expect(rel(r.reactions[1].F, (3 * w * L) / 8)).toBeLessThan(1e-8);
    expect(rel(r.reactions[0].F, (5 * w * L) / 8)).toBeLessThan(1e-8);
    expect(rel(r.M[0], -(w * L ** 2) / 8)).toBeLessThan(1e-8);
    expect(rel(r.maxDeflection.value, -(w * L ** 4) / (185 * EI))).toBeLessThan(2e-3);
  });

  it('fixed-fixed, central point load', () => {
    const P = 8e3;
    const r = solveBeam({ length: L, EI, supports: [{ x: 0, type: 'fixed' }, { x: L, type: 'fixed' }], loads: [{ type: 'point', x: L / 2, F: -P }] });
    expect(rel(r.M[0], -(P * L) / 8)).toBeLessThan(1e-8);
    expect(rel(sampleAt(r, r.M, L / 2), (P * L) / 8)).toBeLessThan(1e-8);
    expect(rel(r.maxDeflection.value, -(P * L ** 3) / (192 * EI))).toBeLessThan(1e-8);
  });

  it('two equal spans, uniform load', () => {
    const w = 3e3, s = 3;
    const r = solveBeam({
      length: 2 * s, EI,
      supports: [{ x: 0, type: 'pin' }, { x: s, type: 'roller' }, { x: 2 * s, type: 'roller' }],
      loads: [{ type: 'dist', x0: 0, x1: 2 * s, w0: -w, w1: -w }],
    });
    expect(rel(r.reactions[1].F, 1.25 * w * s)).toBeLessThan(1e-8);
    expect(rel(r.reactions[0].F, 0.375 * w * s)).toBeLessThan(1e-8);
    expect(rel(r.maxMoment.value, -(w * s * s) / 8)).toBeLessThan(1e-8);
  });

  it('couple at midspan of a simply supported beam', () => {
    const M0 = 6e3;
    const r = solveBeam(simple([{ type: 'moment', x: L / 2, M: M0 }]));
    // counter-clockwise couple: left support pushes up, right pulls down
    expect(rel(r.reactions[0].F, M0 / L)).toBeLessThan(1e-9);
    expect(rel(r.reactions[1].F, -M0 / L)).toBeLessThan(1e-9);
    expect(rel(r.maxMoment.value, M0 / 2)).toBeLessThan(1e-9);
    expect(Math.abs(sampleAt(r, r.deflection, L / 2))).toBeLessThan(1e-12);
  });

  it('overhanging beam with mixed loads (the mock-up case)', () => {
    const r = solveBeam({
      length: 2.4, EI,
      supports: [{ x: 0, type: 'pin' }, { x: 2.0, type: 'roller' }],
      loads: [{ type: 'point', x: 0.8, F: -3000 }, { type: 'dist', x0: 1.2, x1: 2.4, w0: -1500, w1: -1500 }],
    });
    expect(r.reactions[0].F).toBeCloseTo(1980, 6);
    expect(r.reactions[1].F).toBeCloseTo(2820, 6);
    expect(r.maxMoment.value).toBeCloseTo(1584, 6);
    expect(sampleAt(r, r.M, 2.0)).toBeCloseTo(-120, 6);
    expect(r.V[r.V.length - 1]).toBeCloseTo(0, 6);
    expect(r.M[r.M.length - 1]).toBeCloseTo(0, 6);
  });

  it('spring support carries the load a rigid one would, softened', () => {
    const P = 1e3, k = 2e5;
    const r = solveBeam({ length: L, EI, supports: [{ x: 0, type: 'fixed' }, { x: L, type: 'spring', k }], loads: [{ type: 'point', x: L, F: -P }] });
    // tip force splits between beam (3EI/L^3) and spring in proportion to stiffness
    const kb = (3 * EI) / L ** 3;
    expect(rel(r.reactions[1].F, (P * k) / (k + kb))).toBeLessThan(1e-8);
    expect(rel(r.maxDeflection.value, -P / (k + kb))).toBeLessThan(1e-8);
  });

  it('stepped beam matches hand integration', () => {
    // cantilever, half with EI and half with 2EI at the wall, tip load
    const P = 1e3;
    const r = solveBeam({
      length: L, EI: [{ x0: 0, x1: L / 2, EI: 2 * EI }, { x0: L / 2, x1: L, EI }],
      supports: [{ x: 0, type: 'fixed' }], loads: [{ type: 'point', x: L, F: -P }],
    });
    // unit-load method: delta = P/(3EI) [ (L/2)^3 + (L^3 - (L/2)^3)/2 ]
    const expected = (P / (3 * EI)) * ((L / 2) ** 3 + (L ** 3 - (L / 2) ** 3) / 2);
    expect(rel(r.maxDeflection.value, -expected)).toBeLessThan(1e-8);
  });

  it('explains what is wrong with a bad model', () => {
    expect(() => solveBeam({ length: L, EI, supports: [{ x: 1, type: 'pin' }], loads: [{ type: 'point', x: 2, F: -1 }] })).toThrow(/not held in place/);
    expect(() => solveBeam({ length: L, EI, supports: [], loads: [] })).toThrow(/support/);
    expect(() => solveBeam({ length: L, EI, supports: [{ x: 9, type: 'pin' }], loads: [] })).toThrow(/outside/);
  });

  it('strength and deflection checks', () => {
    const section = sectionProps({ kind: 'box', b: 0.05, h: 0.05, t: 0.003 });
    const steel = materialById('s235');
    const r = solveBeam({
      length: 2.4, EI: steel.E * section.Ix,
      supports: [{ x: 0, type: 'pin' }, { x: 2.0, type: 'roller' }],
      loads: [{ type: 'point', x: 0.8, F: -3000 }, { type: 'dist', x0: 1.2, x1: 2.4, w0: -1500, w1: -1500 }],
    });
    const c = checkBeam(r, section, steel, { deflectionRatio: 250, span: 2.0 });
    expect(c.bendingStress / 1e6).toBeCloseTo(189.9, 0);
    expect(c.bendingSafety).toBeCloseTo(1.24, 2);
    expect(c.bendingVerdict).toBe('low');
    expect(c.deflectionLimit).toBeCloseTo(0.008, 12);
    expect(c.deflectionVerdict).toBe('fail');
    expect(c.overall).toBe('fail');
  });
});
