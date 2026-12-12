// Bringing outlines in from files: airfoil coordinates (.dat), lists of points (.csv, .txt),
// vector drawings (.svg) and CAD drawings (.dxf).
import { flattenSvgPath, insideRing, limitRing, parseDxf, parsePointFile, ringBox, cleanRing, type Pt } from '@tbx/core';
import { addOutline, clearOffset, outlineFrom, type FlowDoc, type OutlineShape } from './model';

export const IMPORT_ACCEPT = '.dat,.txt,.csv,.svg,.dxf';
const MAX_SHAPES = 12, MAX_POINTS = 400;

export function pickFile(accept: string): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => { const f = input.files?.[0]; resolve(f ? { name: f.name, text: await f.text() } : null); };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

type Matrix = [number, number, number, number, number, number];
const mul = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

function parseTransform(text: string | null): Matrix {
  let m: Matrix = [1, 0, 0, 1, 0, 0];
  for (const [, name, args] of (text ?? '').matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const v = args.split(/[\s,]+/).filter(Boolean).map(Number);
    const rad = ((v[0] ?? 0) * Math.PI) / 180;
    const t: Matrix | null = name === 'matrix' && v.length === 6 ? (v as Matrix)
      : name === 'translate' ? [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0]
      : name === 'scale' ? [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0]
      : name === 'rotate' ? mul(mul([1, 0, 0, 1, v[1] ?? 0, v[2] ?? 0], [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), 0, 0]), [1, 0, 0, 1, -(v[1] ?? 0), -(v[2] ?? 0)])
      : name === 'skewX' ? [1, 0, Math.tan(rad), 1, 0, 0]
      : name === 'skewY' ? [1, Math.tan(rad), 0, 1, 0, 0] : null;
    if (t) m = mul(m, t);
  }
  return m;
}

/** Closed outlines from the shapes in an SVG drawing, in the drawing's own units with y pointing up. */
export function svgOutlines(text: string): Pt[][] {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (doc.querySelector('parsererror') || !doc.documentElement || doc.documentElement.nodeName.toLowerCase() !== 'svg') throw new Error('This does not read as an SVG drawing.');
  const rings: Pt[][] = [];
  const num = (el: Element, name: string) => Number.parseFloat(el.getAttribute(name) ?? '0') || 0;
  const visit = (el: Element, parent: Matrix) => {
    const tag = el.nodeName.toLowerCase();
    if (['defs', 'clippath', 'mask', 'pattern', 'symbol', 'marker', 'text', 'style', 'metadata'].includes(tag)) return;
    const m = mul(parent, parseTransform(el.getAttribute('transform')));
    const own: Pt[][] = [];
    if (tag === 'path') for (const sub of flattenSvgPath(el.getAttribute('d') ?? '')) own.push(sub.points);
    else if (tag === 'polygon' || tag === 'polyline') {
      const v = (el.getAttribute('points') ?? '').split(/[\s,]+/).filter(Boolean).map(Number);
      own.push(Array.from({ length: v.length >> 1 }, (_, i): Pt => [v[2 * i], v[2 * i + 1]]));
    } else if (tag === 'rect') {
      const x = num(el, 'x'), y = num(el, 'y'), w = num(el, 'width'), h = num(el, 'height');
      own.push([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
    } else if (tag === 'circle' || tag === 'ellipse') {
      const cx = num(el, 'cx'), cy = num(el, 'cy'), rx = tag === 'circle' ? num(el, 'r') : num(el, 'rx'), ry = tag === 'circle' ? rx : num(el, 'ry');
      own.push(Array.from({ length: 96 }, (_, i): Pt => [cx + rx * Math.cos((i / 96) * 2 * Math.PI), cy + ry * Math.sin((i / 96) * 2 * Math.PI)]));
    }
    // into the drawing's frame, and flipped: SVG measures y downward
    for (const ring of own) rings.push(ring.map(([x, y]): Pt => [m[0] * x + m[2] * y + m[4], -(m[1] * x + m[3] * y + m[5])]));
    for (const child of Array.from(el.children)) visit(child, m);
  };
  visit(doc.documentElement, [1, 0, 0, 1, 0, 0]);
  const good = rings.map((r) => cleanRing(r)).filter((r) => r.length >= 3 && ringBox(r).w > 0 && ringBox(r).h > 0);
  if (!good.length) throw new Error('No closed shapes found in the drawing. Text has to be turned into outlines first.');
  return good;
}

export interface Imported { doc: FlowDoc; ids: string[]; message: string }

/** Read a file and add what it holds to the tunnel. Throws with a message that says what is wrong with the file. */
export function importShapes(doc: FlowDoc, fileName: string, text: string): Imported {
  const base = fileName.replace(/\.[^.]+$/, ''), ext = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
  const chord = Number(Math.min(doc.length * 0.25, doc.height * 0.6).toPrecision(2));
  const shapes: OutlineShape[] = [];
  let message: string;

  if (ext === 'svg' || ext === 'dxf') {
    let rings: Pt[][], extra = '';
    if (ext === 'svg') rings = svgOutlines(text);
    else {
      const r = parseDxf(text);
      rings = r.rings;
      if (r.leftover) extra = ` ${r.leftover} open ${r.leftover === 1 ? 'line was' : 'lines were'} left out.`;
    }
    const area = (r: Pt[]) => { const b = ringBox(r); return b.w * b.h; };
    rings.sort((a, b) => area(b) - area(a));
    // an outline inside another is a hole in it; the stream never reaches it
    const outer = rings.filter((r, i) => !rings.slice(0, i).some((big) => insideRing(big, r[0][0], r[0][1])));
    const kept = outer.slice(0, MAX_SHAPES).map((r) => limitRing(r, MAX_POINTS));
    const all = ringBox(kept.flat());
    // one scale for the whole drawing, so its parts keep their places
    const scale = Math.min((doc.length * 0.45) / all.w, (doc.height * 0.6) / all.h);
    const ox = doc.length * 0.4 - ((all.x0 + all.x1) / 2) * scale, oy = doc.height * 0.5 - ((all.y0 + all.y1) / 2) * scale;
    kept.forEach((r, i) => {
      const b = ringBox(r);
      const s = outlineFrom(r, kept.length > 1 ? `${base} ${i + 1}` : base, { x: ox + ((b.x0 + b.x1) / 2) * scale, y: oy + ((b.y0 + b.y1) / 2) * scale, size: Math.max(b.w, b.h) * scale });
      if (s) shapes.push(s);
    });
    message = `${shapes.length === 1 ? 'One outline' : `${shapes.length} outlines`} from ${fileName}, scaled to fit the tunnel.${outer.length > MAX_SHAPES ? ` The ${MAX_SHAPES} largest were kept.` : ''}${extra} Set the true size in the properties.`;
  } else {
    const file = parsePointFile(text, base);
    const ring = limitRing(file.points, MAX_POINTS), b = ringBox(ring), span = Math.max(b.w, b.h);
    // a list of points in metres that fits the tunnel keeps its size; anything else is scaled to fit
    const fits = !file.airfoil && span < Math.min(doc.length * 0.6, doc.height * 0.8) && span > doc.length / 200;
    const s = outlineFrom(ring, file.name, { x: doc.length * 0.35, y: doc.height * 0.5, size: file.airfoil ? chord : fits ? span : chord, airfoil: file.airfoil });
    if (s) shapes.push(s);
    message = file.airfoil ? `${file.name}: a wing section of ${file.points.length} points. Set its chord and angle in the properties.`
      : `${file.name}: an outline of ${file.points.length} points${fits ? '' : ', scaled to fit the tunnel'}.`;
  }
  if (!shapes.length) throw new Error('Nothing usable was found in the file.');
  // set the new shapes down clear of what is already in the tunnel
  const [dx, dy] = clearOffset(doc, shapes);
  let next = doc;
  for (const s of shapes) next = addOutline(next, { ...s, x: s.x + dx, y: s.y + dy });
  return { doc: next, ids: shapes.map((s) => s.id), message };
}
