// Outlines from a DXF drawing (the text form). Reads lines, polylines with bulged sides,
// circles, arcs, ellipses and splines from the drawing's entities, and joins loose pieces
// that meet end to end into closed outlines.
import type { Pt } from '../sections';
import { cleanRing, joinPieces, ringBox } from './geometry';

interface Entity { type: string; codes: [number, string][] }

const ARC_STEP = Math.PI / 36;

function arc(cx: number, cy: number, rx: number, ry: number, tilt: number, a0: number, a1: number): Pt[] {
  const steps = Math.max(2, Math.ceil(Math.abs(a1 - a0) / ARC_STEP));
  const c = Math.cos(tilt), s = Math.sin(tilt), out: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps, x = rx * Math.cos(a), y = ry * Math.sin(a);
    out.push([cx + x * c - y * s, cy + x * s + y * c]);
  }
  return out;
}

/** The points of a side from a to b that bulges: bulge is the tangent of a quarter of the arc's angle. */
function bulged(a: Pt, b: Pt, bulge: number): Pt[] {
  if (Math.abs(bulge) < 1e-12) return [b];
  const theta = 4 * Math.atan(bulge), chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (chord === 0) return [b];
  const r = chord / (2 * Math.sin(theta / 2));
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, d = r * Math.cos(theta / 2);
  const cx = mx - (d * (b[1] - a[1])) / chord, cy = my + (d * (b[0] - a[0])) / chord;
  const a0 = Math.atan2(a[1] - cy, a[0] - cx);
  const pts = arc(cx, cy, Math.abs(r), Math.abs(r), 0, a0, a0 + theta).slice(1);
  pts[pts.length - 1] = b;
  return pts;
}

/** A spline from its control points and knots (de Boor's algorithm), weights optional. */
function spline(degree: number, knots: number[], ctrl: Pt[], weights: number[]): Pt[] {
  const n = ctrl.length;
  if (n < 2) return ctrl;
  if (knots.length !== n + degree + 1 || degree < 1) return ctrl;
  const w = weights.length === n ? weights : ctrl.map(() => 1);
  const lo = knots[degree], hi = knots[n], out: Pt[] = [];
  const steps = Math.max(24, n * 8);
  for (let s = 0; s <= steps; s++) {
    const u = Math.min(hi - 1e-12 * Math.max(1, Math.abs(hi)), lo + ((hi - lo) * s) / steps);
    let k = degree;
    while (k < n - 1 && knots[k + 1] <= u) k++;
    const d = [];
    for (let j = 0; j <= degree; j++) { const i = k - degree + j; d.push([ctrl[i][0] * w[i], ctrl[i][1] * w[i], w[i]]); }
    for (let r = 1; r <= degree; r++) {
      for (let j = degree; j >= r; j--) {
        const i = k - degree + j, den = knots[i + degree - r + 1] - knots[i];
        const a = den === 0 ? 0 : (u - knots[i]) / den;
        for (let c = 0; c < 3; c++) d[j][c] = (1 - a) * d[j - 1][c] + a * d[j][c];
      }
    }
    out.push([d[degree][0] / d[degree][2], d[degree][1] / d[degree][2]]);
  }
  out[out.length - 1] = ctrl[n - 1];
  return out;
}

export interface DxfOutlines {
  /** Closed outlines, largest first */
  rings: Pt[][];
  /** Open pieces that did not join into a closed outline */
  leftover: number;
  /** Kinds of entity in the file that this does not read */
  skipped: string[];
}

export function parseDxf(text: string): DxfOutlines {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  if (lines.length < 4 || text.startsWith('AutoCAD Binary DXF')) throw new Error('This is not a text DXF file. Save the drawing as ASCII DXF and import that.');
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i].trim());
    if (!Number.isInteger(code)) throw new Error('This does not read as a DXF file.');
    pairs.push([code, lines[i + 1].trim()]);
  }
  // entities live between "SECTION / ENTITIES" and "ENDSEC"; files with no sections are all entities
  let from = 0, to = pairs.length;
  for (let i = 0; i + 1 < pairs.length; i++) {
    if (pairs[i][0] === 0 && pairs[i][1] === 'SECTION' && pairs[i + 1][0] === 2 && pairs[i + 1][1] === 'ENTITIES') {
      from = i + 2;
      to = pairs.findIndex((p, k) => k > i && p[0] === 0 && p[1] === 'ENDSEC');
      if (to < 0) to = pairs.length;
      break;
    }
  }
  const entities: Entity[] = [];
  for (let i = from; i < to; i++) {
    if (pairs[i][0] === 0) entities.push({ type: pairs[i][1].toUpperCase(), codes: [] });
    else entities[entities.length - 1]?.codes.push(pairs[i]);
  }

  const rings: Pt[][] = [], pieces: Pt[][] = [], skipped = new Set<string>();
  const add = (pts: Pt[], closed: boolean) => { if (closed) { const r = cleanRing(pts); if (r.length >= 3) rings.push(r); } else if (pts.length >= 2) pieces.push(pts); };
  const get = (e: Entity, code: number, fallback = 0) => { const p = e.codes.find((c) => c[0] === code); return p ? Number(p[1]) : fallback; };
  const all = (e: Entity, code: number) => e.codes.filter((c) => c[0] === code).map((c) => Number(c[1]));
  const polyline = (verts: { p: Pt; bulge: number }[], closed: boolean) => {
    if (verts.length < 2) return;
    const pts: Pt[] = [verts[0].p];
    for (let i = 0; i < verts.length - (closed ? 0 : 1); i++) pts.push(...bulged(verts[i].p, verts[(i + 1) % verts.length].p, verts[i].bulge));
    add(pts, closed);
  };

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    switch (e.type) {
      case 'LINE': add([[get(e, 10), get(e, 20)], [get(e, 11), get(e, 21)]], false); break;
      case 'CIRCLE': add(arc(get(e, 10), get(e, 20), get(e, 40), get(e, 40), 0, 0, 2 * Math.PI), true); break;
      case 'ARC': {
        const a0 = (get(e, 50) * Math.PI) / 180;
        let a1 = (get(e, 51) * Math.PI) / 180;
        if (a1 <= a0) a1 += 2 * Math.PI;
        add(arc(get(e, 10), get(e, 20), get(e, 40), get(e, 40), 0, a0, a1), false);
        break;
      }
      case 'ELLIPSE': {
        const mx = get(e, 11), my = get(e, 21), major = Math.hypot(mx, my), a0 = get(e, 41, 0);
        let a1 = get(e, 42, 2 * Math.PI);
        if (a1 <= a0) a1 += 2 * Math.PI;
        const whole = Math.abs(a1 - a0 - 2 * Math.PI) < 1e-6;
        add(arc(get(e, 10), get(e, 20), major, major * get(e, 40, 1), Math.atan2(my, mx), a0, a1), whole);
        break;
      }
      case 'LWPOLYLINE': {
        const verts: { p: Pt; bulge: number }[] = [];
        for (const [code, value] of e.codes) {
          if (code === 10) verts.push({ p: [Number(value), 0], bulge: 0 });
          else if (code === 20 && verts.length) verts[verts.length - 1].p[1] = Number(value);
          else if (code === 42 && verts.length) verts[verts.length - 1].bulge = Number(value);
        }
        polyline(verts, (get(e, 70) & 1) === 1);
        break;
      }
      case 'POLYLINE': {
        const verts: { p: Pt; bulge: number }[] = [];
        while (entities[i + 1]?.type === 'VERTEX') { i++; verts.push({ p: [get(entities[i], 10), get(entities[i], 20)], bulge: get(entities[i], 42) }); }
        if (entities[i + 1]?.type === 'SEQEND') i++;
        polyline(verts, (get(e, 70) & 1) === 1);
        break;
      }
      case 'SPLINE': {
        const xs = all(e, 10), ys = all(e, 20), fx = all(e, 11), fy = all(e, 21);
        const ctrl = xs.map((x, k): Pt => [x, ys[k] ?? 0]);
        const pts = ctrl.length >= 2 ? spline(get(e, 71, 3), all(e, 40), ctrl, all(e, 41)) : fx.map((x, k): Pt => [x, fy[k] ?? 0]);
        const closed = (get(e, 70) & 1) === 1 || (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-9);
        add(pts, closed);
        break;
      }
      case 'VERTEX': case 'SEQEND': break;
      default: skipped.add(e.type);
    }
  }
  const everything = [...rings, ...pieces].flat();
  if (!everything.length) throw new Error('No outlines found in the drawing. This reads lines, polylines, circles, arcs, ellipses and splines; shapes inside blocks need exploding first.');
  const box = ringBox(everything);
  const joined = joinPieces(pieces, 1e-5 * Math.max(box.w, box.h));
  const area = (r: Pt[]) => { const b = ringBox(r); return b.w * b.h; };
  const out = [...rings, ...joined.rings].sort((a, b) => area(b) - area(a));
  if (!out.length) throw new Error('The drawing has no closed outline: its lines and arcs do not join up end to end.');
  return { rings: out, leftover: joined.leftover, skipped: [...skipped] };
}
