import type { GearboxModel } from './index';

/** The two-stage reducer used as the app's example. */
export function exampleGearbox(): GearboxModel {
  const mm = 1e-3;
  const ch = '18crnimo7-6';
  return {
    shafts: [
      { id: 'in', name: 'Input shaft', x0: -0.045, y: 0, materialId: '42crmo4', segs: [{ len: 0.039, d: 0.018 }, { len: 0.022, d: 0.02 }, { len: 0.046, d: 0.025 }, { len: 0.076, d: 0.022 }, { len: 0.018, d: 0.02 }] },
      { id: 'mid', name: 'Intermediate shaft', x0: -0.002, y: 0.072, materialId: '42crmo4', segs: [{ len: 0.019, d: 0.025 }, { len: 0.045, d: 0.03 }, { len: 0.02, d: 0.036 }, { len: 0.055, d: 0.03 }, { len: 0.019, d: 0.025 }] },
      { id: 'out', name: 'Output shaft', x0: -0.002, y: 0.177, materialId: '42crmo4', segs: [{ len: 0.021, d: 0.04 }, { len: 0.061, d: 0.046 }, { len: 0.006, d: 0.054 }, { len: 0.051, d: 0.045 }, { len: 0.02, d: 0.04 }, { len: 0.058, d: 0.035 }] },
    ],
    gears: [
      { id: 'g1', shaftId: 'in', x: 0.044, z: 18, mn: 2 * mm, b: 0.028, beta: 0, materialId: ch },
      { id: 'g2', shaftId: 'mid', x: 0.044, z: 54, mn: 2 * mm, b: 0.026, beta: 0, materialId: ch },
      { id: 'g3', shaftId: 'mid', x: 0.105, z: 20, mn: 2.5 * mm, b: 0.04, beta: 0, materialId: ch },
      { id: 'g4', shaftId: 'out', x: 0.105, z: 64, mn: 2.5 * mm, b: 0.036, beta: 0, materialId: ch },
    ],
    bearings: [
      { id: 'b1', shaftId: 'in', x: 0.007, designation: '6204' }, { id: 'b2', shaftId: 'in', x: 0.147, designation: '6204' },
      { id: 'b3', shaftId: 'mid', x: 0.0075, designation: '6205' }, { id: 'b4', shaftId: 'mid', x: 0.1465, designation: '6205' },
      { id: 'b5', shaftId: 'out', x: 0.009, designation: '6208' }, { id: 'b6', shaftId: 'out', x: 0.147, designation: '6208' },
    ],
    inputShaftId: 'in', outputShaftId: 'out',
    power: 1500, speed: (1450 * 2 * Math.PI) / 60,
    KA: 1.25, KHbeta: 1.2, quality: 7, meshEfficiency: 0.98, Kf: 1.7,
  };
}
