import type { ReactNode } from 'react';
import { formatNumber, fromSI } from '@tbx/core';
import { fixedHead, pipeLength, type ColourBy, type PipesAnalysis, type PipesDoc, type PLink, type PNode } from './model';

export interface PLayout { k: number; sx: (x: number) => number; sy: (y: number) => number; xAt: (px: number) => number; yAt: (py: number) => number }
export interface PipeUnits { length: string; diameter: string; flow: string; pressure: string; velocity: string; head: string; power: string }

export const cameraLayout = (c: { x: number; y: number; k: number }): PLayout => ({
  k: c.k, sx: (x) => c.x + x * c.k, sy: (y) => c.y + y * c.k, xAt: (px) => (px - c.x) / c.k, yAt: (py) => (py - c.y) / c.k,
});

/** Extent of the network on the drawing, m. */
export function pipesBounds(doc: PipesDoc) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const n of doc.nodes) {
    x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x);
    y0 = Math.min(y0, n.type === 'tank' && doc.layout === 'side' ? n.y - n.level : n.y); y1 = Math.max(y1, n.y);
  }
  if (!isFinite(x0)) return { x0: -6, x1: 6, y0: -4, y1: 4 };
  return { x0, x1, y0, y1 };
}

/** Fit the network into a box, leaving room for labels. Small networks are not blown up past `maxK` px per metre. */
export function fitLayout(doc: PipesDoc, W: number, H: number, pad = { l: 110, r: 170, t: 84, b: 76 }, maxK = 70): PLayout {
  const b = pipesBounds(doc);
  const k = Math.max(1, Math.min(maxK, (W - pad.l - pad.r) / Math.max(1e-6, b.x1 - b.x0), (H - pad.t - pad.b) / Math.max(1e-6, b.y1 - b.y0)));
  return cameraLayout({
    x: pad.l + (W - pad.l - pad.r - (b.x1 - b.x0) * k) / 2 - b.x0 * k,
    y: pad.t + (H - pad.t - pad.b - (b.y1 - b.y0) * k) / 2 - b.y0 * k, k,
  });
}

const mix = (a: number[], b: number[], t: number) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(' ')})`;
const V_STOPS: [number, number[]][] = [[0, [91, 143, 196]], [0.5, [88, 193, 180]], [0.85, [240, 192, 74]], [1, [240, 112, 95]]];
/** Colour for a velocity as a fraction of the limit: calm blue, through green, to red at the limit. */
export function velocityColour(ratio: number): string {
  const r = Math.max(0, Math.min(1, ratio));
  for (let i = 1; i < V_STOPS.length; i++) if (r <= V_STOPS[i][0]) return mix(V_STOPS[i - 1][1], V_STOPS[i][1], (r - V_STOPS[i - 1][0]) / (V_STOPS[i][0] - V_STOPS[i - 1][0]));
  return mix(V_STOPS[3][1], V_STOPS[3][1], 0);
}
/** Colour for a pressure placed between the lowest (0) and highest (1) in the network. */
export const pressureColour = (t: number) => mix([62, 84, 140], [143, 227, 245], Math.max(0, Math.min(1, t)));
export const BELOW_LIMIT = '#f0705f';

/** Line width for a bore: thin tube to large main, 2.5 to 8 px. */
export const pipeWidth = (d: number) => Math.max(2.5, Math.min(8, 2.5 + (d - 0.015) * 42));

const TANK_W = 46;

interface Box { x: number; y: number; w: number; h: number }
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** Does the segment pass through the box? (Liang–Barsky clipping) */
function crosses(x1: number, y1: number, x2: number, y2: number, b: Box): boolean {
  let t0 = 0, t1 = 1;
  const dx = x2 - x1, dy = y2 - y1;
  const p = [-dx, dx, -dy, dy], q = [x1 - b.x, b.x + b.w - x1, y1 - b.y, b.y + b.h - y1];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; continue; }
    const r = q[i] / p[i];
    if (p[i] < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return true;
}
/** Height of the liquid drawn in a tank symbol, px. A side view draws it to scale. */
export const tankLiquid = (doc: PipesDoc, n: PNode, k: number) => (doc.layout === 'side' ? Math.max(8, Math.min(600, n.level * k)) : 22);

interface Props {
  doc: PipesDoc; analysis: PipesAnalysis; lay: PLayout; units: PipeUnits;
  selection?: string | null; interactive?: boolean; colourBy?: ColourBy; playing?: boolean;
  /** Average character width of the label typeface, px */
  charWidth?: number;
  /** Area labels should stay inside */
  bounds?: { x: number; y: number; w: number; h: number };
}

/** The network as a schematic: pipes, pumps, valves, tanks, with the solved flows and pressures. */
export function PipeDrawing({ doc, analysis, lay, units, selection, interactive, colourBy = 'none', playing, bounds, charWidth = 6.3 }: Props) {
  const { sx, sy, k } = lay;
  const q = (si: number, unit: string, sig = 3) => `${formatNumber(fromSI(si, unit), sig)} ${unit}`;
  const sel = (id: string) => (selection === id ? ' d-selected' : '');
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]));
  const { minPressure: pLow, maxPressure: pHigh } = analysis;
  const pressureT = (p: number) => (pHigh !== null && pLow !== null && pHigh > Math.min(pLow, 0) ? (p - Math.min(pLow, 0)) / (pHigh - Math.min(pLow, 0)) : 1);

  const lines: ReactNode[] = [], symbols: ReactNode[] = [], labels: ReactNode[] = [], hits: ReactNode[] = [];

  // Labels are placed after everything else is known, each in the first spot that is clear of
  // the lines, the symbols and the labels already down.
  interface Spot { x: number; y: number; anchor: 'start' | 'middle' | 'end' }
  const wanted: { key: string; id: string; tag: string; value: string; spots: Spot[]; optional: boolean; rank: number }[] = [];
  const blocks: Box[] = [], segments: [number, number, number, number, number][] = [];
  const label = (key: string, id: string, tag: string, value: string, spots: Spot[], rank: number, optional = false) => wanted.push({ key, id, tag, value, spots, optional: optional && selection !== id, rank });

  // directions already taken at each node, so labels can go where there is room
  const taken = new Map<string, number[]>();
  const take = (id: string, angle: number) => { const a = taken.get(id); if (a) a.push(angle); else taken.set(id, [angle]); };

  for (const l of doc.links) {
    const a = nodes.get(l.from), b = nodes.get(l.to);
    if (!a || !b) continue;
    const ax = sx(a.x), ay = sy(a.y), bx = sx(b.x), by = sy(b.y);
    const len = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / len, uy = (by - ay) / len;
    take(a.id, Math.atan2(uy, ux)); take(b.id, Math.atan2(-uy, -ux));
    const res = analysis.linkRes.get(l.id);
    const flow = res?.flow ?? 0, moving = Math.abs(flow) > 1e-9;
    const width = l.type === 'pump' ? 4 : pipeWidth(l.diameter);
    const closed = !l.open || res?.state === 'blocked';
    let colour: string | undefined;
    if (res && colourBy === 'velocity' && l.type !== 'pump' && l.open) colour = velocityColour(Math.abs(res.velocity) / doc.maxVelocity);
    if (colourBy === 'pressure' && l.open) {
      const pa = analysis.nodeRes.get(a.id)?.pressure, pb = analysis.nodeRes.get(b.id)?.pressure;
      if (pa != null && pb != null) colour = Math.min(pa, pb) < doc.minPressure ? BELOW_LIMIT : pressureColour(pressureT((pa + pb) / 2));
    }
    const mx = (ax + bx) / 2, my = (ay + by) / 2, deg = (Math.atan2(uy, ux) * 180) / Math.PI;
    // flow runs from a to b when positive
    const [fx0, fy0, fx1, fy1] = flow >= 0 ? [ax, ay, bx, by] : [bx, by, ax, ay];

    lines.push(
      <g key={l.id} className={`p-link${closed ? ' closed' : ''}${sel(l.id)}`}>
        <line className="p-pipe-case" x1={ax} y1={ay} x2={bx} y2={by} strokeWidth={width + 2.4} />
        <line className="p-pipe" x1={ax} y1={ay} x2={bx} y2={by} strokeWidth={width} style={colour ? { stroke: colour } : undefined} />
        {interactive && playing && moving && res && (
          <line className="p-flow" x1={fx0} y1={fy0} x2={fx1} y2={fy1} strokeWidth={Math.max(1.2, width * 0.34)}
            style={{ animationDuration: `${Math.max(0.12, Math.min(6, 16 / (26 * Math.max(0.05, Math.abs(l.type === 'pump' ? 1.5 : res.velocity)))))}s` }} />
        )}
        {moving && l.type === 'pipe' && len > 46 && (
          <path className="p-arrow" transform={`translate(${mx} ${my}) rotate(${flow >= 0 ? deg : deg + 180})`} d={`M${width / 2 + 5} 0l-9 -${width / 2 + 3.5}v${width + 7}z`} />
        )}
      </g>,
    );
    if (l.type === 'pump') {
      symbols.push(
        <g key={l.id} className={`p-pump${l.open ? '' : ' closed'}${sel(l.id)}`} transform={`translate(${mx} ${my}) rotate(${deg})`}>
          <circle r={12} />
          <path d="M-6 -8.2L9.5 0L-6 8.2Z" />
        </g>,
      );
    } else if (l.type === 'valve') {
      symbols.push(
        <g key={l.id} className={`p-valve${l.open ? '' : ' closed'}${l.valveType === 'check' ? ' check' : ''}${sel(l.id)}`} transform={`translate(${mx} ${my}) rotate(${deg})`}>
          <path className="a" d="M-10 -7L0 0L-10 7Z" /><path className="b" d="M10 -7L0 0L10 7Z" />
          {l.valveType === 'check' ? <path className="stem" d="M10 -7V7" /> : <path className="stem" d="M0 0V-10M-5 -10H5" />}
        </g>,
      );
    }
    segments.push([ax, ay, bx, by, width / 2 + 1.5]);
    if (l.type !== 'pipe') blocks.push({ x: mx - 13, y: my - 13, w: 26, h: 26 });
    // label on the upper side of the line, or to the right of a vertical one; then the other side, then along the line
    let nx = -uy, ny = ux;
    if (ny > 0.2 || (Math.abs(ny) <= 0.2 && nx < 0)) { nx = -nx; ny = -ny; }
    const off = l.type === 'pipe' ? width / 2 + 8 : 18;
    const spots: Spot[] = [];
    for (const t of l.type === 'pipe' ? [0.5, 0.3, 0.7] : [0.5]) for (const side of [1, -1]) {
      const sx1 = nx * side, sy1 = ny * side, cx = ax + (bx - ax) * t, cy = ay + (by - ay) * t;
      const anchor = Math.abs(sx1) > 0.6 ? (sx1 > 0 ? 'start' : 'end') : 'middle';
      spots.push({ x: cx + sx1 * off + (anchor === 'start' ? 3 : anchor === 'end' ? -3 : 0), y: cy + sy1 * off + (sy1 < -0.6 ? -1 : sy1 > 0.6 ? 9 : 4), anchor });
    }
    const value = !res ? '' : !l.open ? 'closed' : res.state === 'blocked' ? (l.type === 'pump' ? 'no flow' : 'held shut') : l.type === 'pump' && res.headLoss < 0 ? `${q(Math.abs(flow), units.flow)} at ${q(-res.headLoss, units.head)}` : q(Math.abs(flow), units.flow);
    label(`l${l.id}`, l.id, l.name, value, spots, l.type === 'pipe' ? 2 : 0, l.type === 'pipe' && len < 64);
    if (interactive) hits.push(<line key={`h${l.id}`} className="p-hit" data-id={l.id} x1={ax} y1={ay} x2={bx} y2={by} />);
  }

  for (const n of doc.nodes) {
    const x = sx(n.x), y = sy(n.y);
    const res = analysis.nodeRes.get(n.id);
    const p = res?.pressure ?? null;
    let fill: string | undefined;
    if (colourBy === 'pressure' && p !== null && n.type === 'junction') fill = p < doc.minPressure ? BELOW_LIMIT : pressureColour(pressureT(p));
    if (n.type === 'tank') {
      const liquid = tankLiquid(doc, n, k), wall = liquid + 12;
      take(n.id, -Math.PI / 2);
      blocks.push({ x: x - TANK_W / 2 - 2, y: y - wall - 2, w: TANK_W + 4, h: wall + 4 });
      symbols.push(
        <g key={n.id} className={`p-tank${sel(n.id)}`}>
          <rect className="liquid" x={x - TANK_W / 2} y={y - liquid} width={TANK_W} height={liquid} />
          <path className="wall" d={`M${x - TANK_W / 2} ${y - wall}V${y}H${x + TANK_W / 2}V${y - wall}`} />
          <path className="surface" d={`M${x - TANK_W / 2} ${y - liquid}H${x + TANK_W / 2}`} />
          <path className="mark" d={`M${x + TANK_W / 2 - 13} ${y - liquid - 7}h8l-4 6z`} />
        </g>,
      );
    } else if (n.type === 'boundary') {
      blocks.push({ x: x - 10, y: y - 10, w: 20, h: 20 });
      symbols.push(<path key={n.id} className={`p-boundary${sel(n.id)}`} d={`M${x} ${y - 9}L${x + 9} ${y}L${x} ${y + 9}L${x - 9} ${y}Z`} />);
    } else {
      blocks.push({ x: x - 5, y: y - 5, w: 10, h: 10 });
      symbols.push(<circle key={n.id} className={`p-node${res && !res.supplied ? ' dry' : ''}${sel(n.id)}`} cx={x} cy={y} r={n.demand !== 0 ? 4.6 : 3.6} style={fill ? { fill } : undefined} />);
      if (n.demand !== 0) {
        // flow drawn off: an arrow leaving the node down and to the right (into it for an inflow)
        take(n.id, Math.PI / 4);
        const out = n.demand > 0;
        blocks.push({ x: x + 3, y: y + 3, w: 22, h: 22 }, { x: x + 25, y: y + 20, w: (q(Math.abs(n.demand), units.flow).length + 4) * charWidth, h: 14 });
        symbols.push(
          <g key={`d${n.id}`} className="p-demand" transform={`translate(${x} ${y})`}>
            <path d="M5 5L22 22" /><path className="head" d={out ? 'M24 24l-8.5 -2.6l5.9 -5.9z' : 'M4 4l8.5 2.6l-5.9 5.9z'} />
            <text className="d-num" x={27} y={31}>{q(Math.abs(n.demand), units.flow)} {out ? 'out' : 'in'}</text>
          </g>,
        );
      }
    }
    // try the widest gap between the lines meeting here first, then the other sides and the corners
    const used = taken.get(n.id) ?? [];
    const far = n.type === 'junction' ? 0 : n.type === 'tank' ? TANK_W / 2 - 3 : 4;
    const around: (Spot & { a: number })[] = [
      { a: Math.PI / 2, x: x, y: y + (n.type === 'junction' ? 21 : 25), anchor: 'middle' },
      { a: -Math.PI / 2, x: x, y: y - (n.type === 'junction' ? 11 : 15), anchor: 'middle' },
      { a: 0, x: x + 11 + far, y: y + 4, anchor: 'start' },
      { a: Math.PI, x: x - 11 - far, y: y + 4, anchor: 'end' },
      { a: -Math.PI / 4, x: x + 9 + far, y: y - 9, anchor: 'start' }, { a: Math.PI / 4, x: x + 9 + far, y: y + 18, anchor: 'start' },
      { a: (-3 * Math.PI) / 4, x: x - 9 - far, y: y - 9, anchor: 'end' }, { a: (3 * Math.PI) / 4, x: x - 9 - far, y: y + 18, anchor: 'end' },
    ];
    const gap = (a: number) => Math.min(Math.PI, ...used.map((v) => Math.abs(Math.atan2(Math.sin(a - v), Math.cos(a - v)))));
    const spots = around.map((s, i) => ({ s, g: gap(s.a) - (i > 3 ? 0.4 : 0) - i * 1e-3 })).sort((a, b) => b.g - a.g).map((o) => o.s);
    const value = n.type === 'tank' ? `level ${q(n.level, units.length)}` : n.type === 'boundary' ? q(n.pressure, units.pressure) : res && !res.supplied ? 'no supply' : p !== null ? q(p, units.pressure) : '';
    const plain = n.type === 'junction' && n.demand === 0 && (analysis.verdictOf.get(n.id) ?? 'pass') === 'pass';
    label(`n${n.id}`, n.id, n.name, value, spots, n.type === 'junction' ? (plain ? 3 : 1) : 0, plain);
    if (interactive) hits.push(n.type === 'tank'
      ? <rect key={`h${n.id}`} className="d-hit" data-id={n.id} x={x - TANK_W / 2 - 3} y={y - tankLiquid(doc, n, k) - 14} width={TANK_W + 6} height={tankLiquid(doc, n, k) + 22} />
      : <circle key={`h${n.id}`} className="d-hit" data-id={n.id} cx={x} cy={y} r={12} />);
  }

  const placed: Box[] = [];
  for (const w of wanted.sort((a, b) => a.rank - b.rank)) {
    const width = (w.tag.length + w.value.length) * charWidth + (w.tag && w.value ? 7 : 0) + 8;
    const boxAt = (s: Spot): Box => ({ x: s.anchor === 'start' ? s.x - 4 : s.anchor === 'end' ? s.x - width + 4 : s.x - width / 2, y: s.y - 11, w: width, h: 15 });
    const outside = (b: Box) => (bounds && (b.x < bounds.x + 2 || b.y < bounds.y + 2 || b.x + b.w > bounds.x + bounds.w - 2 || b.y + b.h > bounds.y + bounds.h - 2) ? 4 : 0);
    const clashes = (b: Box) => outside(b) + placed.filter((o) => overlaps(o, b)).length * 3 + blocks.filter((o) => overlaps(o, b)).length * 2
      + segments.filter(([x1, y1, x2, y2, half]) => crosses(x1, y1, x2, y2, { x: b.x - half, y: b.y - half, w: b.w + 2 * half, h: b.h + 2 * half })).length;
    let best: { s: Spot; b: Box; n: number } | undefined;
    for (const s of w.spots) {
      const b = boxAt(s), n = clashes(b);
      if (!best || n < best.n) best = { s, b, n };
      if (n === 0) break;
    }
    // a label with nowhere clear to go is left out when the drawing reads without it
    if (!best || (best.n > 0 && w.optional)) continue;
    placed.push(best.b);
    const { s, b } = best, v = analysis.verdictOf.get(w.id);
    labels.push(
      <g key={w.key} className={`p-lbl${sel(w.id)}`}>
        <rect className="g-lbl-bg" x={b.x} y={b.y} width={b.w} height={b.h} rx={2} />
        <text x={s.x} y={s.y} textAnchor={s.anchor}><tspan className="p-tag">{w.tag}</tspan>{w.value && <tspan className="p-val" dx={w.tag ? 7 : 0}>{w.value}</tspan>}</text>
        {v && v !== 'pass' && <path className={`g-flag ${v}`} d={`M${b.x + b.w + 3} ${s.y - 1}l5 -9l5 9z`} />}
      </g>,
    );
  }

  return <>{lines}{symbols}{labels}{hits}</>;
}

/** Rows for the results tables on the sheet, the report and the CSV. */
export function linkRows(doc: PipesDoc, an: PipesAnalysis, u: PipeUnits): string[][] {
  const f = (si: number, unit: string, sig = 3) => formatNumber(fromSI(si, unit), sig);
  return doc.links.map((l: PLink) => {
    const r = an.linkRes.get(l.id);
    const size = l.type === 'pump' ? 'pump' : `${f(l.diameter, u.diameter, 4)} ${u.diameter}`;
    const length = l.type === 'pipe' ? f(pipeLength(doc, l), u.length, 4) : '';
    if (!r) return [l.name, size, length, '', '', ''];
    const state = !l.open ? 'closed' : r.state === 'blocked' ? 'no flow' : '';
    return [l.name, size, length, state || f(Math.abs(r.flow), u.flow), l.type === 'pump' || state ? '' : f(Math.abs(r.velocity), u.velocity), state ? '' : l.type === 'pump' ? `+${f(-r.headLoss, u.head)}` : f(Math.abs(r.headLoss), u.head)];
  });
}
export function nodeRows(doc: PipesDoc, an: PipesAnalysis, u: PipeUnits): string[][] {
  const f = (si: number, unit: string, sig = 3) => formatNumber(fromSI(si, unit), sig);
  return doc.nodes.map((n) => {
    const r = an.nodeRes.get(n.id);
    const what = n.type === 'tank' ? 'tank' : n.type === 'boundary' ? 'pressure held' : n.demand ? `${f(n.demand, u.flow)} ${u.flow} out` : 'junction';
    return [n.name, what, f(n.elevation, u.length, 4), r?.head != null ? f(r.head, u.head, 4) : n.type === 'junction' ? '' : f(fixedHead(doc, n), u.head, 4), r?.pressure != null ? f(r.pressure, u.pressure) : r && !r.supplied ? 'no supply' : ''];
  });
}
