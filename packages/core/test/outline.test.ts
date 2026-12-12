import { describe, expect, it } from 'vitest';
import { cleanRing, flattenSvgPath, insideRing, joinPieces, limitRing, nacaOutline, nacaSection, parseDxf, parsePointFile, ringArea, ringBox, ringCrossesItself, ringsOverlap, simplifyRing, smoothRing } from '../src/outline';
import type { Pt } from '../src/sections';

describe('NACA sections', () => {
  it('four-digit: thickness and camber where the designation puts them', () => {
    const pts = nacaOutline('2412', 100)!;
    const box = ringBox(pts);
    expect(box.x0).toBeCloseTo(0, 3);
    expect(box.x1).toBeCloseTo(1, 6);
    // starts at the tail, runs over the top to the nose and back underneath
    expect(pts[0]).toEqual([1, expect.closeTo(0, 9)]);
    expect(pts[1][1]).toBeGreaterThan(0);
    expect(ringArea(pts)).toBeGreaterThan(0);
    const sec = nacaSection('2412')!;
    expect(sec.thickness).toBe(0.12);
    expect(sec.camber(0.4)[0]).toBeCloseTo(0.02, 12);
    expect(sec.camber(0.4)[1]).toBeCloseTo(0, 12);
    // a symmetric section is the same above and below, 12% thick at 30% chord
    const sym = nacaOutline('0012', 200)!;
    const top = Math.max(...sym.map((p) => p[1])), bottom = Math.min(...sym.map((p) => p[1]));
    expect(top).toBeCloseTo(0.06, 3);
    expect(bottom).toBeCloseTo(-0.06, 3);
    // area of a four-digit section is 0.685 t c² (closed tail slightly less)
    expect(ringArea(sym)).toBeGreaterThan(0.0805);
    expect(ringArea(sym)).toBeLessThan(0.0825);
  });
  it('five-digit: 23012 has 1.84% camber near 15% chord', () => {
    const sec = nacaSection('23012')!;
    let best = 0, at = 0;
    for (let x = 0; x <= 1; x += 0.001) { const y = sec.camber(x)[0]; if (y > best) { best = y; at = x; } }
    expect(best).toBeCloseTo(0.0184, 3);
    expect(at).toBeCloseTo(0.15, 2);
    // the camber line is continuous where its two parts meet, in height and slope
    for (const code of ['23012', '23112', '44015']) {
      const s = nacaSection(code)!, r = code[2] === '1' ? 0.217 : code[1] === '4' ? 0.29 : 0.2025;
      expect(s.camber(r - 1e-9)[0]).toBeCloseTo(s.camber(r + 1e-9)[0], 7);
      expect(s.camber(r - 1e-9)[1]).toBeCloseTo(s.camber(r + 1e-9)[1], 6);
      expect(Math.abs(s.camber(1)[0])).toBeLessThan(1e-4);
    }
  });
  it('turns down designations it does not cover', () => {
    for (const bad of ['12', '2400', '63-215', 'abcd', '26012', '2012']) expect(nacaOutline(bad)).toBeNull();
    expect(nacaOutline('NACA 0015')).not.toBeNull();
  });
});

describe('point files', () => {
  const selig = `NACA 0010 test\n 1.000 0.000\n 0.500 0.044\n 0.100 0.039\n 0.000 0.000\n 0.100 -0.039\n 0.500 -0.044\n 1.000 0.000\n`;
  it('reads an airfoil in Selig order', () => {
    const f = parsePointFile(selig);
    expect(f.name).toBe('NACA 0010 test');
    expect(f.airfoil).toBe(true);
    expect(f.points).toHaveLength(6); // the repeated tail point is dropped
    expect(f.points[0]).toEqual([1, 0]);
  });
  it('reads Lednicer order into the same outline', () => {
    const led = `NACA 0010 test\n 4. 4.\n\n 0.000 0.000\n 0.100 0.039\n 0.500 0.044\n 1.000 0.000\n\n 0.000 0.000\n 0.100 -0.039\n 0.500 -0.044\n 1.000 0.000\n`;
    expect(parsePointFile(led).points).toEqual(parsePointFile(selig).points);
    expect(parsePointFile(led).airfoil).toBe(true);
  });
  it('reads comma and semicolon lists, and says when a list is not an airfoil', () => {
    const f = parsePointFile('x,y\n0,0\n2,0\n2;1\n0\t1\n', 'box');
    expect(f.points).toEqual([[0, 0], [2, 0], [2, 1], [0, 1]]);
    expect(f.airfoil).toBe(false);
    // a line of column headings is not a name
    expect(f.name).toBe('box');
    expect(parsePointFile('X (mm); Y (mm)\n0;0\n2;0\n2;1\n', 'box').name).toBe('box');
    expect(parsePointFile('Yak 55 root\n0 0\n2 0\n2 1\n', 'box').name).toBe('Yak 55 root');
  });
  it('explains what is wrong with a file it cannot use', () => {
    expect(() => parsePointFile('hello\nworld')).toThrow(/at least three/);
    expect(() => parsePointFile('0 0\n1 1\n2 2\n3 3')).toThrow(/one line/);
  });
});

describe('SVG paths', () => {
  it('lines, relative moves and closing', () => {
    const [a, b] = flattenSvgPath('M0 0 L10 0 l0 10 H0 Z m20 0 h5 v5 h-5 z');
    expect(a.closed).toBe(true);
    expect(a.points).toEqual([[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(b.points).toEqual([[20, 0], [25, 0], [25, 5], [20, 5]]);
  });
  it('arcs: two half circles make a circle of the right area', () => {
    const [c] = flattenSvgPath('M-5,0a5,5 0 1,0 10,0a5 5 0 1 0-10 0z');
    expect(Math.abs(ringArea(cleanRing(c.points)))).toBeCloseTo(Math.PI * 25, 0);
    for (const [x, y] of c.points) expect(Math.hypot(x, y)).toBeCloseTo(5, 9);
  });
  it('curves end where they should and pass through the right middle', () => {
    const [c] = flattenSvgPath('M0 0 C0 10 10 10 10 0 S20 -10 20 0 Q25 10 30 0 T40 0');
    const at = (x: number) => c.points.find((p) => Math.abs(p[0] - x) < 1e-9)!;
    expect(at(5)[1]).toBeCloseTo(7.5, 9);
    expect(at(15)[1]).toBeCloseTo(-7.5, 9);
    expect(at(25)[1]).toBeCloseTo(5, 9);
    expect(at(35)[1]).toBeCloseTo(-5, 9);
    expect(c.points[c.points.length - 1]).toEqual([40, 0]);
  });
  it('compact arc flags and numbers run together', () => {
    const [c] = flattenSvgPath('M0 0a1 1 0 011 1l.5.5-1-1');
    expect(c.points[c.points.length - 2]).toEqual([1.5, 1.5]);
    expect(c.points[c.points.length - 1]).toEqual([0.5, 0.5]);
  });
});

describe('DXF', () => {
  const dxf = (...rows: (string | number)[]) => ['0', 'SECTION', '2', 'ENTITIES', ...rows.map(String), '0', 'ENDSEC', '0', 'EOF'].join('\n');
  it('closed polyline with a bulged side', () => {
    // a 2 by 1 slot end: the right-hand side is a half circle (bulge 1)
    const r = parseDxf(dxf(0, 'LWPOLYLINE', 90, 4, 70, 1, 10, 0, 20, 0, 10, 2, 20, 0, 42, 1, 10, 2, 20, 1, 10, 0, 20, 1));
    expect(r.rings).toHaveLength(1);
    expect(Math.abs(ringArea(r.rings[0]))).toBeCloseTo(2 + (Math.PI * 0.25) / 2, 2);
    expect(ringBox(r.rings[0]).x1).toBeCloseTo(2.5, 6);
  });
  it('loose lines and an arc join into one outline; a circle stands alone', () => {
    const r = parseDxf(dxf(
      0, 'LINE', 10, 0, 20, 0, 11, 4, 21, 0,
      0, 'LINE', 10, 0, 20, 2, 11, 0, 21, 0,
      0, 'ARC', 10, 4, 20, 1, 40, 1, 50, 270, 51, 90,
      0, 'LINE', 10, 4, 20, 2, 11, 0, 21, 2,
      0, 'CIRCLE', 10, 10, 20, 10, 40, 0.5,
      0, 'TEXT', 1, 'ignored',
    ));
    expect(r.rings).toHaveLength(2);
    expect(Math.abs(ringArea(r.rings[0]))).toBeCloseTo(8 + Math.PI / 2, 2);
    expect(Math.abs(ringArea(r.rings[1]))).toBeCloseTo(Math.PI * 0.25, 2);
    expect(r.leftover).toBe(0);
    expect(r.skipped).toEqual(['TEXT']);
  });
  it('old-style polyline, ellipse and spline', () => {
    const r = parseDxf(dxf(
      0, 'POLYLINE', 70, 1, 0, 'VERTEX', 10, 0, 20, 0, 0, 'VERTEX', 10, 3, 20, 0, 0, 'VERTEX', 10, 0, 20, 4, 0, 'SEQEND',
      0, 'ELLIPSE', 10, 20, 20, 0, 11, 2, 21, 0, 40, 0.5, 41, 0, 42, 6.283185307179586,
      // a closed quadratic spline: a rounded triangle
      0, 'SPLINE', 70, 0, 71, 2, 40, 0, 40, 0, 40, 0, 40, 1, 40, 2, 40, 3, 40, 3, 40, 3, 10, 40, 20, 0, 10, 42, 20, 0, 10, 42, 20, 2, 10, 40, 20, 2, 10, 40, 20, 0,
    ));
    expect(r.rings).toHaveLength(3);
    const areas = r.rings.map((x) => Math.abs(ringArea(x))).sort((a, b) => a - b);
    expect(areas[1]).toBeCloseTo(6, 9);
    expect(areas[2]).toBeCloseTo(Math.PI * 2 * 1, 1);
    expect(areas[0]).toBeGreaterThan(2);
    expect(areas[0]).toBeLessThan(4);
  });
  it('says so when there is nothing to use', () => {
    expect(() => parseDxf(dxf(0, 'LINE', 10, 0, 20, 0, 11, 1, 21, 0))).toThrow(/no closed outline/);
    expect(() => parseDxf(dxf(0, 'TEXT', 1, 'x'))).toThrow(/No outlines/);
    expect(() => parseDxf('hello\nworld\nfoo\nbar')).toThrow(/DXF/);
  });
});

describe('outline geometry', () => {
  const square: Pt[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
  it('area, inside, cleaning', () => {
    expect(ringArea(square)).toBe(1);
    expect(ringArea(square.slice().reverse())).toBe(-1);
    expect(insideRing(square, 0.5, 0.5)).toBe(true);
    expect(insideRing(square, 1.5, 0.5)).toBe(false);
    expect(cleanRing([[0, 0], [0, 0], [1, 0], [1, 1], [NaN, 2], [0, 1], [0, 0]])).toEqual(square);
  });
  it('simplifying keeps the corners and drops points on the sides', () => {
    const dense: Pt[] = [];
    for (let i = 0; i < 20; i++) dense.push([i / 20, 0]);
    for (let i = 0; i < 20; i++) dense.push([1, i / 20]);
    for (let i = 0; i < 20; i++) dense.push([1 - i / 20, 1]);
    for (let i = 0; i < 20; i++) dense.push([0, 1 - i / 20]);
    const s = simplifyRing(dense, 1e-6);
    expect(s).toHaveLength(4);
    expect(Math.abs(ringArea(s))).toBeCloseTo(1, 12);
    const circle: Pt[] = Array.from({ length: 2000 }, (_, i) => [Math.cos(i / 2000 * 2 * Math.PI), Math.sin(i / 2000 * 2 * Math.PI)]);
    const limited = limitRing(circle, 200);
    expect(limited.length).toBeLessThanOrEqual(200);
    expect(ringArea(limited)).toBeGreaterThan(Math.PI * 0.995);
  });
  it('smoothing passes through the points given', () => {
    const s = smoothRing(square, 8);
    expect(s).toHaveLength(32);
    for (const p of square) expect(s.some((q) => q[0] === p[0] && q[1] === p[1])).toBe(true);
  });
  it('spots an outline that crosses itself', () => {
    expect(ringCrossesItself(square)).toBe(false);
    expect(ringCrossesItself([[0, 0], [1, 1], [1, 0], [0, 1]])).toBe(true);
  });
  it('joins pieces given in any order and direction', () => {
    const r = joinPieces([[[0, 0], [1, 0]], [[0, 1], [1, 1]], [[1, 1], [1, 0]], [[0, 1], [0, 0]], [[5, 5], [6, 6]]], 1e-9);
    expect(r.rings).toHaveLength(1);
    expect(Math.abs(ringArea(r.rings[0]))).toBe(1);
    expect(r.leftover).toBe(1);
  });
});

describe('shapes that overlap', () => {
  const box = (x: number, y: number, w: number, h: number): [number, number][] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  it('tells apart shapes that cross, nest, touch nothing', () => {
    expect(ringsOverlap(box(0, 0, 2, 2), box(1, 1, 2, 2))).toBe(true);
    // a thin plate through a block: no corner of either lies inside the other
    expect(ringsOverlap(box(0, 0, 2, 2), box(-1, 0.9, 4, 0.2))).toBe(true);
    expect(ringsOverlap(box(0, 0, 4, 4), box(1, 1, 1, 1))).toBe(true);
    expect(ringsOverlap(box(1, 1, 1, 1), box(0, 0, 4, 4))).toBe(true);
    expect(ringsOverlap(box(0, 0, 1, 1), box(1.01, 0, 1, 1))).toBe(false);
    // boxes around them overlap, the shapes do not
    expect(ringsOverlap([[0, 0], [2, 0], [0, 2]], [[2, 2], [2, 1.2], [1.2, 2]])).toBe(false);
  });
});
