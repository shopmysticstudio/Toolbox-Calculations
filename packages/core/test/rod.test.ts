import { describe, expect, it } from 'vitest';
import { materialById } from '../src/materials';
import { axialExtension, buckling, combinedStress, enduranceLimit, goodmanSafety, torsionStress, twistAngle } from '../src/rod';
import { sectionProps } from '../src/sections';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('rods, columns and shafts', () => {
  const steel = materialById('s355');
  it('axial extension FL/EA', () => {
    const s = sectionProps({ kind: 'round', d: 0.02 });
    expect(rel(axialExtension(20e3, 1.5, s, steel), (20e3 * 1.5) / (210e9 * Math.PI * 1e-4))).toBeLessThan(1e-12);
  });
  it('Euler buckling of a slender pinned strut', () => {
    const s = sectionProps({ kind: 'round', d: 0.02 });
    const b = buckling(1.0, s, steel, 'pinned-pinned');
    expect(b.method).toBe('Euler');
    expect(rel(b.criticalLoad, (Math.PI ** 2 * 210e9 * s.Ix) / 1.0 ** 2)).toBeLessThan(1e-12);
    // fixed-free column is four times weaker
    expect(rel(buckling(1.0, s, steel, 'fixed-free').criticalLoad, b.criticalLoad / 4)).toBeLessThan(1e-12);
  });
  it('Johnson parabola for a stocky column, continuous at the transition', () => {
    const s = sectionProps({ kind: 'round', d: 0.04 });
    const b = buckling(0.4, s, steel, 'pinned-pinned');
    expect(b.method).toBe('Johnson');
    expect(b.criticalStress).toBeLessThan(steel.Sy);
    expect(b.criticalStress).toBeGreaterThan(steel.Sy / 2);
    const Lt = (b.transition * s.rx);
    const below = buckling(Lt * 0.9999, s, steel, 1).criticalStress, above = buckling(Lt * 1.0001, s, steel, 1).criticalStress;
    expect(rel(below, above)).toBeLessThan(1e-3);
    expect(rel(above, steel.Sy / 2)).toBeLessThan(1e-3);
  });
  it('buckles about the weak axis', () => {
    const flat = sectionProps({ kind: 'rect', b: 0.05, h: 0.01 });
    const b = buckling(1, flat, steel, 'pinned-pinned');
    expect(rel(b.slenderness, 1 / Math.sqrt(0.01 ** 2 / 12))).toBeLessThan(1e-9);
  });
  it('torsion of a solid shaft: 16T / pi d^3', () => {
    const s = sectionProps({ kind: 'round', d: 0.03 });
    expect(rel(torsionStress(100, s), (16 * 100) / (Math.PI * 0.03 ** 3))).toBeLessThan(1e-12);
    expect(rel(twistAngle(100, 0.5, s, steel), (100 * 0.5) / (81e9 * s.J!))).toBeLessThan(1e-12);
  });
  it('combined bending and torsion', () => {
    const s = sectionProps({ kind: 'round', d: 0.03 });
    const c = combinedStress({ moment: 80, torque: 100 }, s);
    const sig = (32 * 80) / (Math.PI * 0.03 ** 3), tau = (16 * 100) / (Math.PI * 0.03 ** 3);
    expect(rel(c.equivalent, Math.sqrt(sig ** 2 + 3 * tau ** 2))).toBeLessThan(1e-12);
  });
  it('Marin factors and Goodman (Shigley-style numbers)', () => {
    // machined steel, Su = 620 MPa, 32 mm diameter
    const e = enduranceLimit(materialById('c45-n'), { surface: 'machined', diameter: 0.032 });
    expect(e.factors.surface).toBeCloseTo(4.51 * 620 ** -0.265, 6);
    expect(e.factors.size).toBeCloseTo(1.24 * 32 ** -0.107, 6);
    expect(e.Se / 1e6).toBeGreaterThan(190);
    expect(e.Se / 1e6).toBeLessThan(230);
    expect(goodmanSafety(100e6, 50e6, 200e6, 620e6)).toBeCloseTo(1 / (0.5 + 50 / 620), 9);
  });
});
