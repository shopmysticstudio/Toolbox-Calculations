// Closed outlines as lists of points: cleaning, measuring, simplifying and smoothing.
import type { Pt } from '../sections';

/** Signed area: positive when the points run anticlockwise (y up). */
export function ringArea(ring: Pt[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a / 2;
}

export interface Box { x0: number; y0: number; x1: number; y1: number; w: number; h: number }
export function ringBox(ring: Pt[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

/** Drop repeated points, including a last point that repeats the first, and points that are not numbers. */
export function cleanRing(ring: Pt[], tolerance = 1e-9): Pt[] {
  const box = ringBox(ring.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])));
  const tol = tolerance * Math.max(box.w, box.h, 1e-300);
  const out: Pt[] = [];
  for (const p of ring) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > tol) out.push([p[0], p[1]]);
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= tol) out.pop();
  return out;
}

function simplifyOpen(points: Pt[], tol: number): Pt[] {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = points[a], [bx, by] = points[b];
    const len = Math.hypot(bx - ax, by - ay);
    let worst = -1, at = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i];
      const d = len > 0 ? Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len : Math.hypot(px - ax, py - ay);
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > tol) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

/** Remove points that sit within `tol` of the line between their neighbours (Ramer–Douglas–Peucker). */
export function simplifyRing(ring: Pt[], tol: number): Pt[] {
  if (ring.length < 5) return ring.slice();
  // cut the ring at two far-apart points so each half has fixed ends
  let far = 0, best = -1;
  for (let i = 1; i < ring.length; i++) { const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]); if (d > best) { best = d; far = i; } }
  const a = simplifyOpen(ring.slice(0, far + 1), tol);
  const b = simplifyOpen([...ring.slice(far), ring[0]], tol);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

/** Simplify until the ring has no more than `max` points. */
export function limitRing(ring: Pt[], max: number): Pt[] {
  if (ring.length <= max) return ring;
  const box = ringBox(ring);
  let tol = 1e-5 * Math.max(box.w, box.h), out = ring;
  for (let i = 0; i < 40 && out.length > max; i++, tol *= 1.6) out = simplifyRing(ring, tol);
  return out;
}

/** A smooth closed curve through the points (Catmull–Rom), `per` points to each side. */
export function smoothRing(ring: Pt[], per = 8): Pt[] {
  const n = ring.length;
  if (n < 3) return ring.slice();
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = ring[(i + n - 1) % n], p1 = ring[i], p2 = ring[(i + 1) % n], p3 = ring[(i + 2) % n];
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      out.push([
        0.5 * (2 * p1[0] + (p2[0] - p0[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (3 * p1[0] - p0[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (p2[1] - p0[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (3 * p1[1] - p0[1] - 3 * p2[1] + p3[1]) * t3),
      ]);
    }
  }
  return out;
}

/** Whether (x, y) lies inside the ring. */
export function insideRing(ring: Pt[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Whether any two sides of the ring cross. */
export function ringCrossesItself(ring: Pt[]): boolean {
  const n = ring.length;
  const side = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // neighbours share a corner
      const c = ring[j], d = ring[(j + 1) % n];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  }
  return false;
}

/** Whether two rings overlap: their sides cross, or one lies inside the other. */
export function ringsOverlap(a: Pt[], b: Pt[]): boolean {
  const ba = ringBox(a), bb = ringBox(b);
  if (ba.x1 < bb.x0 || bb.x1 < ba.x0 || ba.y1 < bb.y0 || bb.y1 < ba.y0) return false;
  const side = (p: Pt, q: Pt, r: Pt) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  for (let i = 0; i < a.length; i++) {
    const p = a[i], q = a[(i + 1) % a.length];
    // sides of `a` that miss the other ring's box cannot cross it
    if (Math.max(p[0], q[0]) < bb.x0 || Math.min(p[0], q[0]) > bb.x1 || Math.max(p[1], q[1]) < bb.y0 || Math.min(p[1], q[1]) > bb.y1) continue;
    for (let j = 0; j < b.length; j++) {
      const c = b[j], d = b[(j + 1) % b.length];
      if (side(p, q, c) * side(p, q, d) < 0 && side(c, d, p) * side(c, d, q) < 0) return true;
    }
  }
  return insideRing(b, a[0][0], a[0][1]) || insideRing(a, b[0][0], b[0][1]);
}

/**
 * Join loose pieces (lines, arcs) end to end into closed rings. Pieces whose ends meet within
 * `tol` are joined; a chain that ends where it began becomes a ring. `leftover` counts the
 * pieces that could not be closed.
 */
export function joinPieces(pieces: Pt[][], tol: number): { rings: Pt[][]; leftover: number } {
  const open = pieces.filter((p) => p.length >= 2).map((p) => p.slice());
  const rings: Pt[][] = [];
  let leftover = 0;
  const near = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
  while (open.length) {
    let chain = open.pop()!;
    for (let grew = true; grew && !near(chain[0], chain[chain.length - 1]);) {
      grew = false;
      for (let i = 0; i < open.length; i++) {
        const p = open[i], end = chain[chain.length - 1], start = chain[0];
        let next: Pt[] | null = null;
        if (near(end, p[0])) next = [...chain, ...p.slice(1)];
        else if (near(end, p[p.length - 1])) next = [...chain, ...p.slice(0, -1).reverse()];
        else if (near(start, p[p.length - 1])) next = [...p, ...chain.slice(1)];
        else if (near(start, p[0])) next = [...p.slice().reverse(), ...chain.slice(1)];
        if (next) { chain = next; open.splice(i, 1); grew = true; break; }
      }
    }
    const ring = cleanRing(chain);
    if (near(chain[0], chain[chain.length - 1]) && ring.length >= 3) rings.push(ring);
    else leftover++;
  }
  return { rings, leftover };
}
