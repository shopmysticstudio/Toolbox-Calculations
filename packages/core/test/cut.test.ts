import { describe, expect, it } from 'vitest';
import { cutSection, nestRings, parseDxf, ringArea, ringsToDxf, sectionProps, turnRings } from '../src';

type Ring = [number, number][];
const rect = (x0: number, y0: number, x1: number, y1: number): Ring => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const iBeam = (b: number, h: number, tw: number, tf: number): Ring => {
  const x0 = (b - tw) / 2, x1 = (b + tw) / 2;
  return [[0, 0], [b, 0], [b, tf], [x1, tf], [x1, h - tf], [b, h - tf], [b, h], [0, h], [0, h - tf], [x0, h - tf], [x0, tf], [0, tf]];
};

describe('sorting outlines into material and holes', () => {
  it('finds holes, islands in holes and separate pieces, whatever the winding', () => {
    const plate = rect(0, 0, 10, 6), hole = rect(1, 1, 5, 5).reverse() as Ring, island = rect(2, 2, 3, 3), hole2 = rect(6, 1, 9, 2);
    const other = rect(20, 0, 22, 1).reverse() as Ring;
    const regions = nestRings([island, other, hole2, plate.slice().reverse() as Ring, hole]);
    expect(regions.length).toBe(3);
    // largest first; outers anticlockwise, holes clockwise
    expect(ringArea(regions[0].outer)).toBeCloseTo(60, 12);
    expect(regions[0].holes.map((h) => ringArea(h)).sort((a, b) => a - b)).toEqual([-16, -3]);
    expect(ringArea(regions[1].outer)).toBeCloseTo(2, 12);
    expect(ringArea(regions[2].outer)).toBeCloseTo(1, 12);
    expect(regions[1].holes.length + regions[2].holes.length).toBe(0);
  });
  it('ignores scraps', () => {
    expect(nestRings([[[0, 0], [1, 1]]])).toEqual([]);
  });
});

describe('properties of a cut section', () => {
  it('rectangle: elastic and plastic moduli, perimeter', () => {
    const s = cutSection([rect(1, 2, 1.04, 2.1)]);
    const b = 0.04, h = 0.1;
    expect(s.props.area).toBeCloseTo(b * h, 12);
    expect([s.props.cx, s.props.cy]).toEqual([expect.closeTo(1.02, 12), expect.closeTo(2.05, 12)]);
    expect(s.props.Ix).toBeCloseTo((b * h ** 3) / 12, 14);
    expect(s.ZxTop).toBeCloseTo((b * h * h) / 6, 12);
    expect(s.ZxBot).toBeCloseTo(s.ZxTop, 14);
    // plastic modulus b h² / 4: shape factor 1.5
    expect(s.Zpx / s.ZxTop).toBeCloseTo(1.5, 9);
    expect(s.Zpy / s.ZyLeft).toBeCloseTo(1.5, 9);
    expect(s.yPlastic).toBeCloseTo(0, 9);
    expect(s.perimeter).toBeCloseTo(2 * (b + h), 12);
    expect([s.width, s.height]).toEqual([expect.closeTo(b, 12), expect.closeTo(h, 12)]);
  });
  it('I-beam: plastic modulus by the usual formula', () => {
    const b = 0.1, h = 0.2, tw = 0.0056, tf = 0.0085;
    const s = cutSection([iBeam(b, h, tw, tf)]);
    const Zp = b * tf * (h - tf) + (tw * (h - 2 * tf) ** 2) / 4;
    expect(s.Zpx).toBeCloseTo(Zp, 12);
    expect(s.Zpy).toBeCloseTo((2 * tf * b * b) / 4 + ((h - 2 * tf) * tw * tw) / 4, 12);
    expect(s.props.Ix).toBeCloseTo(sectionProps({ kind: 'ibeam', b, h, tw, tf }).Ix, 14);
    expect(s.Zpx / s.ZxTop).toBeGreaterThan(1.1);
    expect(s.Zpx / s.ZxTop).toBeLessThan(1.2);
  });
  it('tee: the equal-area axis is not the centroid, and the two extreme fibres differ', () => {
    // flange 100 by 10 on top of a web 10 by 90
    const tee: Ring = [[45, 0], [55, 0], [55, 90], [100, 90], [100, 100], [0, 100], [0, 90], [45, 90]];
    const s = cutSection([tee.map(([x, y]): [number, number] => [x / 1000, y / 1000])]);
    const A = 1900e-6;
    expect(s.props.area).toBeCloseTo(A, 12);
    // half the area is 950 mm²: the flange holds 1000, so the axis is 9.5 mm below the top
    expect(s.props.cy + s.yPlastic).toBeCloseTo(0.0905, 9);
    // Zp: flange part above (100 × 9.5 at 4.75) + flange strip below (100 × 0.5 at 0.25) + web (900 at 45.5)
    expect(s.Zpx).toBeCloseTo((950 * 4.75 + 50 * 0.25 + 900 * 45.5) * 1e-9, 12);
    expect(s.ZxTop).toBeGreaterThan(s.ZxBot);
    expect(s.xPlastic).toBeCloseTo(0, 9);
  });
  it('hollow box: the hole comes off, and the outlines can arrive in any order', () => {
    const s = cutSection([rect(0.005, 0.005, 0.045, 0.045), rect(0, 0, 0.05, 0.05)]);
    const ref = sectionProps({ kind: 'box', b: 0.05, h: 0.05, t: 0.005 });
    expect(s.props.area).toBeCloseTo(ref.area, 14);
    expect(s.props.Ix).toBeCloseTo(ref.Ix, 16);
    expect(s.perimeter).toBeCloseTo(4 * 0.05 + 4 * 0.04, 12);
    expect(s.regions.length).toBe(1);
    expect(() => cutSection([])).toThrow(/no area/);
  });
  it('a custom outline carries its torsion constant into the standard properties', () => {
    const p = sectionProps({ kind: 'polygon', outer: [rect(0, 0, 0.02, 0.01)], J: 4.57e-9, label: 'bracket.step' });
    expect(p.J).toBe(4.57e-9);
    expect(sectionProps({ kind: 'polygon', outer: [rect(0, 0, 0.02, 0.01)] }).J).toBeUndefined();
  });
});

describe('turning and writing outlines', () => {
  it('turns a section a quarter turn and mirrors it', () => {
    const [r] = turnRings([rect(0, 0, 2, 1)], Math.PI / 2);
    expect(r.map(([x, y]) => [Math.round(x), Math.round(y)])).toEqual([[0, 0], [0, 2], [-1, 2], [-1, 0]]);
    const s = cutSection(turnRings([iBeam(0.1, 0.2, 0.006, 0.009)], Math.PI / 2));
    const upright = cutSection([iBeam(0.1, 0.2, 0.006, 0.009)]);
    expect(s.props.Ix).toBeCloseTo(upright.props.Iy, 14);
    expect(s.props.Iy).toBeCloseTo(upright.props.Ix, 14);
    const [m] = turnRings([rect(0, 0, 2, 1)], 0, true);
    expect(m[1]).toEqual([-2, 0]);
  });
  it('writes a DXF that reads back as the same outlines', () => {
    const rings = [rect(0, 0, 0.05, 0.03), rect(0.01, 0.01, 0.02, 0.02)];
    const dxf = ringsToDxf(rings, 1000);
    const back = parseDxf(dxf);
    expect(back.rings.length).toBe(2);
    expect(back.leftover).toBe(0);
    expect(back.rings.map((r) => Math.abs(ringArea(r))).sort((a, b) => a - b)).toEqual([expect.closeTo(100, 9), expect.closeTo(1500, 9)]);
  });
});
