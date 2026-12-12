import { describe, expect, it } from 'vitest';
import { polygonProps, sectionProps } from '../src/sections';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('sections', () => {
  it('rectangle', () => {
    const s = sectionProps({ kind: 'rect', b: 0.04, h: 0.06 });
    expect(s.area).toBeCloseTo(0.0024, 12);
    expect(rel(s.Ix, (0.04 * 0.06 ** 3) / 12)).toBeLessThan(1e-12);
    expect(rel(s.Iy, (0.06 * 0.04 ** 3) / 12)).toBeLessThan(1e-12);
    expect(rel(s.Zx, (0.04 * 0.06 ** 2) / 6)).toBeLessThan(1e-12);
    // VQ/Ib for a rectangle is 1.5 V/A
    expect(rel(s.Qx / (s.Ix * s.bx), 1.5 / s.area)).toBeLessThan(1e-9);
    // Roark: square bar J = 0.1406 a^4
    const sq = sectionProps({ kind: 'rect', b: 0.05, h: 0.05 });
    expect(rel(sq.J!, 0.1406 * 0.05 ** 4)).toBeLessThan(2e-3);
  });
  it('round bar and tube', () => {
    const r = sectionProps({ kind: 'round', d: 0.03 });
    expect(rel(r.Ix, (Math.PI * 0.03 ** 4) / 64)).toBeLessThan(1e-12);
    expect(rel(r.J!, (Math.PI * 0.03 ** 4) / 32)).toBeLessThan(1e-12);
    expect(rel(r.Qx / (r.Ix * r.bx), 4 / (3 * r.area))).toBeLessThan(1e-12);
    const t = sectionProps({ kind: 'tube', d: 0.06, t: 0.004 });
    expect(rel(t.area, (Math.PI * (0.06 ** 2 - 0.052 ** 2)) / 4)).toBeLessThan(1e-12);
    expect(() => sectionProps({ kind: 'tube', d: 0.02, t: 0.01 })).toThrow();
  });
  it('box section 50 x 50 x 3', () => {
    const s = sectionProps({ kind: 'box', b: 0.05, h: 0.05, t: 0.003 });
    expect(rel(s.Ix, (0.05 ** 4 - 0.044 ** 4) / 12)).toBeLessThan(1e-10);
    expect(s.cx).toBeCloseTo(0.025, 12);
  });
  it('I-beam close to IPE 200 without root radii', () => {
    const s = sectionProps({ kind: 'ibeam', h: 0.2, b: 0.1, tw: 0.0056, tf: 0.0085 });
    const exact = (0.1 * 0.2 ** 3 - (0.1 - 0.0056) * (0.2 - 0.017) ** 3) / 12;
    expect(rel(s.Ix, exact)).toBeLessThan(1e-10);
    // catalogue Ix for IPE 200 is 1943 cm4 including radii
    expect(s.Ix * 1e8).toBeGreaterThan(1800);
    expect(s.Ix * 1e8).toBeLessThan(1943);
  });
  it('channel and tee centroids', () => {
    const c = sectionProps({ kind: 'channel', h: 0.1, b: 0.05, tw: 0.006, tf: 0.0085 });
    const A = 0.1 * 0.006 + 2 * 0.044 * 0.0085;
    const xbar = (0.1 * 0.006 * 0.003 + 2 * 0.044 * 0.0085 * (0.006 + 0.022)) / A;
    expect(rel(c.area, A)).toBeLessThan(1e-12);
    expect(rel(c.cx, xbar)).toBeLessThan(1e-12);
    const t = sectionProps({ kind: 'tee', b: 0.08, h: 0.08, tw: 0.009, tf: 0.009 });
    expect(t.cy).toBeGreaterThan(0.04); // flange on top pulls the centroid up
    expect(t.yTop).toBeLessThan(t.yBot);
  });
  it('equal angle has principal axes at 45 degrees', () => {
    const a = sectionProps({ kind: 'angle', a: 0.05, b: 0.05, t: 0.005 });
    expect(Math.abs(Math.abs(a.theta) - Math.PI / 4)).toBeLessThan(1e-9);
    expect(a.I1).toBeGreaterThan(a.Ix);
    expect(a.I2).toBeLessThan(a.Ix);
  });
  it('polygon with a hole, any winding', () => {
    const outer: [number, number][] = [[0, 0], [0, 0.1], [0.1, 0.1], [0.1, 0]]; // clockwise on purpose
    const hole: [number, number][] = [[0.03, 0.03], [0.07, 0.03], [0.07, 0.07], [0.03, 0.07]];
    const s = polygonProps([outer], [hole]);
    expect(rel(s.area, 0.01 - 0.0016)).toBeLessThan(1e-12);
    expect(rel(s.Ix, (0.1 ** 4 - 0.04 ** 4) / 12)).toBeLessThan(1e-12);
    expect(s.bx).toBeCloseTo(0.06, 9);
  });
});
