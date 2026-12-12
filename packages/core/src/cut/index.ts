// A cross-section as cut from a model or read from a drawing: loose closed outlines sorted into
// material and holes, and the properties a designer wants from them. Lengths in metres.
import { insideRing, ringArea } from '../outline/geometry';
import { polygonProps, type Ring, type SectionProps } from '../sections';

/** One piece of material: its outside edge, anticlockwise, and the holes in it, clockwise. */
export interface Region { outer: Ring; holes: Ring[] }

/**
 * Sort outlines into pieces of material and their holes, whatever order and winding they come
 * in. An outline inside an odd number of others is a hole; inside an even number it is
 * material again (a bolt in a hole, an island in a pocket).
 */
export function nestRings(rings: Ring[]): Region[] {
  const list = rings.filter((r) => r.length >= 3).map((ring) => ({ ring, area: ringArea(ring), depth: 0, parent: -1 }));
  list.forEach((a, i) => {
    // the middle of a side, so that outlines which only touch at a corner are not confused
    const [x, y] = [(a.ring[0][0] + a.ring[1][0]) / 2, (a.ring[0][1] + a.ring[1][1]) / 2];
    list.forEach((b, j) => {
      if (i === j || Math.abs(b.area) <= Math.abs(a.area) || !insideRing(b.ring, x, y)) return;
      a.depth++;
      // the smallest outline round this one is the one it belongs to
      if (a.parent < 0 || Math.abs(b.area) < Math.abs(list[a.parent].area)) a.parent = j;
    });
  });
  const wind = (r: Ring, positive: boolean) => ((ringArea(r) > 0) === positive ? r : r.slice().reverse());
  const regions = new Map<number, Region>();
  list.forEach((a, i) => { if (a.depth % 2 === 0) regions.set(i, { outer: wind(a.ring, true), holes: [] }); });
  list.forEach((a) => { if (a.depth % 2 === 1) regions.get(a.parent)?.holes.push(wind(a.ring, false)); });
  return [...regions.values()].sort((p, q) => ringArea(q.outer) - ringArea(p.outer));
}

/** Area and first moment (about `axis` = 0) of what lies beyond `at` along x (axis 0) or y (axis 1). */
function beyond(rings: Ring[], axis: 0 | 1, at: number): { area: number; moment: number } {
  let area = 0, moment = 0;
  for (const r of rings) {
    // clip to the half plane, then integrate; windings carry the signs, so holes subtract themselves
    const kept: Ring = [];
    for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length];
      const pin = p[axis] >= at, qin = q[axis] >= at;
      if (pin) kept.push(p);
      if (pin !== qin) {
        const t = (at - p[axis]) / (q[axis] - p[axis]);
        kept.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
      }
    }
    for (let i = 0; i < kept.length; i++) {
      const p = kept[i], q = kept[(i + 1) % kept.length];
      const a = p[0] * q[1] - q[0] * p[1];
      area += a / 2;
      moment += ((p[axis] + q[axis]) * a) / 6;
    }
  }
  return { area, moment };
}

/** Plastic modulus about the axis that halves the area, and where that axis is. `axis` 1: a horizontal axis. */
function plastic(rings: Ring[], axis: 0 | 1, lo: number, hi: number): { modulus: number; at: number } {
  const all = beyond(rings, axis, lo - 1);
  let a = lo, b = hi;
  for (let i = 0; i < 70; i++) {
    const mid = (a + b) / 2;
    if (beyond(rings, axis, mid).area > all.area / 2) a = mid; else b = mid;
  }
  const at = (a + b) / 2, up = beyond(rings, axis, at);
  const down = { area: all.area - up.area, moment: all.moment - up.moment };
  return { modulus: up.moment - up.area * at + (down.area * at - down.moment), at };
}

export interface CutSection {
  regions: Region[];
  /** Properties about the centroid; `cx`, `cy` are the centroid in the outlines' own coordinates */
  props: SectionProps;
  /** Length of every edge, holes included */
  perimeter: number;
  /** Width and height of the box round the section */
  width: number; height: number;
  /** Elastic section moduli at each extreme fibre */
  ZxTop: number; ZxBot: number; ZyLeft: number; ZyRight: number;
  /** Plastic section moduli, and the equal-area axes they are taken about, measured from the centroid */
  Zpx: number; Zpy: number; yPlastic: number; xPlastic: number;
}

/** Everything about a section given its loose outlines. Throws if they enclose nothing. */
export function cutSection(rings: Ring[]): CutSection {
  const regions = nestRings(rings);
  if (!regions.length) throw new Error('The outlines enclose no area.');
  const outer = regions.map((r) => r.outer), holes = regions.flatMap((r) => r.holes);
  const props = polygonProps(outer, holes);
  const wound = [...outer, ...holes];
  let perimeter = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const r of wound) for (let i = 0; i < r.length; i++) {
    const p = r[i], q = r[(i + 1) % r.length];
    perimeter += Math.hypot(q[0] - p[0], q[1] - p[1]);
    x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
  }
  const px = plastic(wound, 1, y0, y1), py = plastic(wound, 0, x0, x1);
  return {
    regions, props, perimeter, width: x1 - x0, height: y1 - y0,
    ZxTop: props.Ix / props.yTop, ZxBot: props.Ix / props.yBot, ZyLeft: props.Iy / props.xLeft, ZyRight: props.Iy / props.xRight,
    Zpx: px.modulus, Zpy: py.modulus, yPlastic: px.at - props.cy, xPlastic: py.at - props.cx,
  };
}

/** Turn outlines about the origin by `angle` (radians, anticlockwise) and mirror them left to right if asked. */
export function turnRings(rings: Ring[], angle: number, mirror = false): Ring[] {
  const c = Math.cos(angle), s = Math.sin(angle), m = mirror ? -1 : 1;
  return rings.map((r) => r.map(([x, y]): [number, number] => [m * (x * c - y * s), x * s + y * c]));
}

/**
 * Outlines as a DXF drawing (the plain R12 form every CAD program reads): one closed polyline
 * each. `scale` converts metres to the drawing's unit (1000 for millimetres).
 */
export function ringsToDxf(rings: Ring[], scale = 1000): string {
  const out: (string | number)[] = [0, 'SECTION', 2, 'ENTITIES'];
  const n = (v: number) => Number((v * scale).toPrecision(9));
  for (const r of rings) {
    out.push(0, 'POLYLINE', 8, 'SECTION', 66, 1, 70, 1);
    for (const [x, y] of r) out.push(0, 'VERTEX', 8, 'SECTION', 10, n(x), 20, n(y));
    out.push(0, 'SEQEND');
  }
  out.push(0, 'ENDSEC', 0, 'EOF');
  return out.join('\n') + '\n';
}
