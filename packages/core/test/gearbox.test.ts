import { describe, expect, it } from 'vitest';
import { bearingByDesignation, bearingForShaft, bearingLife } from '../src/bearing';
import { exampleGearbox, solveGearbox, type GearboxModel } from '../src/drivetrain';
import { DEG, dynamicFactor, gearGeometry, gearOutline, meshGeometry, rateMesh, toothFactors, toothForces } from '../src/gear';
import { materialById } from '../src/materials';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);
const mm = 1e-3;

describe('gear geometry', () => {
  it('spur gear diameters', () => {
    const g = gearGeometry({ z: 20, mn: 2.5 * mm, b: 0.04, beta: 0 });
    expect(g.d).toBeCloseTo(0.05, 12);
    expect(g.da).toBeCloseTo(0.055, 12);
    expect(g.df).toBeCloseTo(0.04375, 12);
    expect(rel(g.db, 0.05 * Math.cos(20 * DEG))).toBeLessThan(1e-12);
    expect(g.undercut).toBe(false);
    expect(gearGeometry({ z: 14, mn: 2 * mm, b: 0.02, beta: 0 }).undercut).toBe(true);
  });
  it('helical gear: transverse module and pressure angle', () => {
    const g = gearGeometry({ z: 30, mn: 2 * mm, b: 0.03, beta: 15 * DEG });
    expect(rel(g.d, (30 * 2 * mm) / Math.cos(15 * DEG))).toBeLessThan(1e-12);
    expect(rel(g.alphaT, Math.atan(Math.tan(20 * DEG) / Math.cos(15 * DEG)))).toBeLessThan(1e-12);
  });
  it('contact ratio of 18/54 teeth, module 2 (hand calculation: 1.649)', () => {
    const m = meshGeometry({ z: 18, mn: 2 * mm, b: 0.028, beta: 0 }, { z: 54, mn: 2 * mm, b: 0.026, beta: 0 });
    expect(m.a).toBeCloseTo(0.072, 12);
    expect(m.u).toBe(3);
    expect(m.epsAlpha).toBeCloseTo(1.649, 3);
    expect(m.epsBeta).toBe(0);
  });
  it('outline has the right tooth thickness at the pitch circle', () => {
    const spec = { z: 24, mn: 3 * mm, b: 0.03, beta: 0 };
    const pts = gearOutline(spec, 0, 41);
    const r = gearGeometry(spec).d / 2;
    // first tooth is centred on angle 0: find where its flanks cross the pitch radius
    const firstTooth = pts.slice(0, 2 + 82 + 1);
    let best = { err: Infinity, ang: 0 };
    for (const [x, y] of firstTooth) { const err = Math.abs(Math.hypot(x, y) - r); if (y > 0 && err < best.err) best = { err, ang: Math.atan2(y, x) }; }
    expect(best.err).toBeLessThan(0.05 * mm);
    expect(rel(2 * best.ang * r, (Math.PI * 3 * mm) / 2)).toBeLessThan(0.01); // thickness = pi m / 2
    for (const [x, y] of pts) { const rad = Math.hypot(x, y); expect(rad).toBeGreaterThan(gearGeometry(spec).df / 2 - 1e-9); expect(rad).toBeLessThan(gearGeometry(spec).da / 2 + 1e-9); }
  });
});

describe('gear forces and rating', () => {
  const steel = materialById('18crnimo7-6');
  const g1 = { z: 20, mn: 2.5 * mm, b: 0.04, beta: 0 }, g2 = { z: 64, mn: 2.5 * mm, b: 0.036, beta: 0 };
  it('tooth forces', () => {
    const f = toothForces(g1, 29);
    expect(f.Ft).toBeCloseTo((2 * 29) / 0.05, 9);
    expect(rel(f.Fr, f.Ft * Math.tan(20 * DEG))).toBeLessThan(1e-12);
    expect(f.Fa).toBe(0);
    const h = toothForces({ ...g1, beta: 20 * DEG }, 29);
    expect(rel(h.Fa, h.Ft * Math.tan(20 * DEG))).toBeLessThan(1e-12);
  });
  it('factors match standard values', () => {
    expect(toothFactors(20)).toEqual({ YFa: 2.8, YSa: 1.55 });
    expect(toothFactors(32.5).YFa).toBeCloseTo(2.485, 9);
    expect(dynamicFactor(0, 7)).toBe(1);
    expect(dynamicFactor(5, 7)).toBeGreaterThan(1.2);
    expect(dynamicFactor(5, 7)).toBeLessThan(1.4);
    expect(dynamicFactor(5, 10)).toBeLessThan(dynamicFactor(5, 7));
  });
  it('rating: zone and elasticity factors, and stresses by hand', () => {
    const load = { torque1: 29, speed1: 50, KA: 1.25, KHbeta: 1.2, quality: 7 };
    const r = rateMesh(g1, steel, g2, steel, load);
    expect(r.factors.ZH).toBeCloseTo(2.4946, 3);
    expect(r.factors.ZE / 1e3).toBeCloseTo(189.8, 0); // sqrt(MPa) for steel on steel
    const mesh = meshGeometry(g1, g2);
    const K = 1.25 * 1.2 * r.Kv, Ft = 1160, b = 0.036;
    const sF1 = (Ft / (b * 2.5 * mm)) * 2.8 * 1.55 * (0.25 + 0.75 / mesh.epsAlpha) * K;
    expect(rel(r.sigmaF[0], sF1)).toBeLessThan(1e-9);
    const sH = r.factors.ZH * r.factors.ZE * Math.sqrt((4 - mesh.epsAlpha) / 3) * Math.sqrt((Ft / (b * 0.05)) * (4.2 / 3.2) * K);
    expect(rel(r.sigmaH, sH)).toBeLessThan(1e-9);
    expect(r.SF[0]).toBeCloseTo((500e6 * 2) / sF1, 6);
    expect(r.SF[1]).toBeGreaterThan(r.SF[0]); // the wheel has the stronger tooth form
    // doubling the torque: bending stress doubles, contact stress grows by sqrt(2)
    const r2 = rateMesh(g1, steel, g2, steel, { ...load, torque1: 58 });
    expect(rel(r2.sigmaF[0], 2 * r.sigmaF[0])).toBeLessThan(1e-9);
    expect(rel(r2.sigmaH, Math.SQRT2 * r.sigmaH)).toBeLessThan(1e-9);
    expect(() => rateMesh(g1, materialById('s235'), g2, steel, load)).toThrow(/gear material/);
  });
});

describe('bearings', () => {
  it('basic rating life of a 6204 under pure radial load', () => {
    const life = bearingLife(bearingByDesignation('6204'), 1000, 0, (1450 * 2 * Math.PI) / 60);
    expect(life.P).toBe(1000);
    expect(rel(life.L10, 13.5 ** 3)).toBeLessThan(1e-12);
    expect(rel(life.L10h, (13.5 ** 3 * 1e6) / (60 * 1450))).toBeLessThan(1e-9);
  });
  it('axial load on a ball bearing raises the equivalent load', () => {
    const b = bearingByDesignation('6205');
    const light = bearingLife(b, 2000, 100, 100), heavy = bearingLife(b, 2000, 1500, 100);
    expect(light.P).toBe(2000); // Fa/Fr below e
    expect(heavy.P).toBeGreaterThan(2000);
    // Fa/C0 = 0.192 -> e ~ 0.348, Y ~ 1.28: P = 0.56*2000 + Y*1500
    expect(heavy.P).toBeGreaterThan(0.56 * 2000 + 1.2 * 1500);
    expect(heavy.P).toBeLessThan(0.56 * 2000 + 1.35 * 1500);
  });
  it('roller exponent and type limits', () => {
    const nu = bearingByDesignation('NU 205');
    expect(rel(bearingLife(nu, 2860, 0, 100).L10, 10 ** (10 / 3))).toBeLessThan(1e-9);
    expect(bearingLife(nu, 1000, 200, 100).warning).toMatch(/axial/);
    expect(bearingLife(bearingByDesignation('51105'), 500, 1000, 100).warning).toMatch(/radial/);
    expect(bearingForShaft('ball', 0.025).designation).toBe('6005');
    expect(bearingForShaft('tapered', 0.041).designation).toBe('30208');
  });
});

describe('gearbox', () => {
  const model = exampleGearbox();
  const r = solveGearbox(model);
  const win = model.speed;

  it('finds both meshes and the overall ratio', () => {
    expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(r.meshes.map((m) => m.loaded)).toEqual([true, true]);
    expect(r.ratio).toBeCloseTo(3 * 3.2, 9);
    expect(r.outputSpeed).toBeCloseTo(win / 9.6, 9); // two meshes: same direction as the input
    expect(r.shafts[1].speed).toBeCloseTo(-win / 3, 9);
  });
  it('conserves power through the train', () => {
    expect(r.efficiency).toBeCloseTo(0.98 ** 2, 12);
    expect(r.outputTorque! * Math.abs(r.outputSpeed!)).toBeCloseTo(1500 * 0.98 ** 2, 6);
    expect(r.shafts[0].torque).toBeCloseTo(1500 / win, 9);
    expect(r.gears.find((g) => g.id === 'g2')!.torque).toBeCloseTo((1500 * 0.98) / (win / 3), 9);
  });
  it('bearing reactions balance the tooth force on the input shaft', () => {
    const Ft = (2 * (1500 / win)) / 0.036;
    const Fn = Ft / Math.cos(20 * DEG);
    const [a, b] = r.bearings.filter((q) => q.id === 'b1' || q.id === 'b2');
    expect(rel(a.Fr + b.Fr, Fn)).toBeLessThan(1e-9);
    // simple lever rule: gear at x = 44, bearings at 7 and 147
    expect(rel(a.Fr, (Fn * (147 - 44)) / 140)).toBeLessThan(1e-9);
    expect(a.life.L10h).toBeLessThan(b.life.L10h); // the bearing nearer the pinion carries more load, so it wears out first
  });
  it('shaft results are sane', () => {
    for (const s of r.shafts) {
      expect(s.error).toBeUndefined();
      expect(s.minFatigue.value).toBeGreaterThan(1);
      expect(s.maxDeflection).toBeLessThan(0.1 * mm);
    }
    // largest bending moment on the input shaft is under the pinion: Fn * a * b / L
    const Fn = ((2 * (1500 / win)) / 0.036) / Math.cos(20 * DEG);
    const under = r.shafts[0].stations.reduce((m, s) => Math.max(m, s.M), 0);
    expect(rel(under, (Fn * 0.037 * 0.103) / 0.14)).toBeLessThan(1e-6);
  });
  it('helical gears load the locating bearing axially', () => {
    const h: GearboxModel = { ...model, gears: model.gears.map((g) => (g.id === 'g1' || g.id === 'g2' ? { ...g, beta: (g.id === 'g1' ? 1 : -1) * 15 * DEG } : g)) };
    // helical stage 1 has a larger transverse module: move the intermediate shaft to the new centre distance
    const a = (18 + 54) * (2 * mm / Math.cos(15 * DEG)) / 2;
    h.shafts = h.shafts.map((s) => (s.id === 'mid' ? { ...s, y: a } : s.id === 'out' ? { ...s, y: a + 0.105 } : s));
    const rh = solveGearbox(h);
    expect(rh.issues.filter((i) => i.severity === 'error')).toEqual([]);
    const Ft = (2 * (1500 / win)) / ((18 * 2 * mm) / Math.cos(15 * DEG));
    expect(rel(Math.abs(rh.shafts[0].axial), Ft * Math.tan(15 * DEG))).toBeLessThan(1e-9);
    expect(rh.bearings.find((b) => b.id === 'b1')!.Fa).toBeCloseTo(Math.abs(rh.shafts[0].axial), 9);
    expect(rh.bearings.find((b) => b.id === 'b2')!.Fa).toBe(0);
    expect(rh.meshes[0].geometry.epsBeta).toBeGreaterThan(0.5);
  });
  it('reports layout problems in plain words', () => {
    const clash = solveGearbox({ ...model, shafts: model.shafts.map((s) => (s.id === 'mid' ? { ...s, y: 0.07 } : s)) });
    expect(clash.issues.some((i) => /clash/.test(i.text))).toBe(true);
    const loose = solveGearbox({ ...model, bearings: model.bearings.filter((b) => b.id !== 'b2') });
    expect(loose.issues.some((i) => /two radial bearings/.test(i.text))).toBe(true);
    const apart = solveGearbox({ ...model, shafts: model.shafts.map((s) => (s.id === 'out' ? { ...s, y: 0.3 } : s)) });
    expect(apart.ratio).toBeUndefined();
    expect(apart.issues.some((i) => /not driven/.test(i.text))).toBe(true);
  });
});
