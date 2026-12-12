import { formatNumber, fromSI, sampleAt, type BeamResult } from '@tbx/core';
import type { BeamAnalysis, BeamDoc, BeamLoad, BeamSupport } from './model';

export interface BeamUnits { length: string; force: string; lineLoad: string; moment: string; deflection: string }

export interface BeamLayout {
  W: number; H: number; ml: number; mr: number;
  /** Height of the setup zone and of each plot zone */
  S: number; P: number; yb: number;
  sx: (x: number) => number;
  xAt: (px: number) => number;
}

export function beamLayout(W: number, H: number, L: number, plots = true): BeamLayout {
  const ml = W < 520 ? 22 : 64, mr = W < 520 ? 22 : 40;
  const S = plots ? Math.max(160, Math.min(240, H * 0.36)) : H;
  const P = plots ? Math.max(60, (H - S) / 3) : 0;
  const span = Math.max(1, W - ml - mr);
  return { W, H, ml, mr, S, P, yb: S * 0.5, sx: (x) => ml + (x / L) * span, xAt: (px) => ((px - ml) / span) * L };
}

const n = (v: number) => (Math.round(v * 100) / 100).toString();
const fmt = (si: number, unit: string, sig = 3) => `${formatNumber(fromSI(si, unit), sig)} ${unit}`;

function SupportGlyph({ s, lay, L }: { s: BeamSupport; lay: BeamLayout; L: number }) {
  const x = lay.sx(s.x), y = lay.yb + 6;
  if (s.type === 'fixed') {
    const right = s.x > L / 2;
    const wx = right ? x : x - 9;
    const hatch = [];
    for (let i = 0; i < 6; i++) hatch.push(<line key={i} className="d-hatch" x1={wx + (right ? 9 : 0)} y1={lay.yb - 22 + i * 9} x2={wx + (right ? 16 : -7)} y2={lay.yb - 15 + i * 9} />);
    return <g><rect className="d-support" x={wx} y={lay.yb - 24} width={9} height={48} />{hatch}</g>;
  }
  if (s.type === 'spring') {
    const d = `M${n(x)} ${y} v4 l-6 3 12 5 -12 5 12 5 -6 3 v3`;
    return <g><path className="d-ground" d={d} /><path className="d-ground" d={`M${n(x - 13)} ${y + 28} h26`} /></g>;
  }
  const tri = `M${n(x)} ${y} l-10 15 h20z`;
  if (s.type === 'pin') return <g><path className="d-support" d={tri} /><path className="d-ground" d={`M${n(x - 15)} ${y + 15.5} h30`} />{[-12, -6, 0, 6, 12].map((o) => <line key={o} className="d-hatch" x1={x + o} y1={y + 16} x2={x + o - 5} y2={y + 22} />)}</g>;
  return <g><path className="d-support" d={tri} /><circle className="d-support" cx={x - 6} cy={y + 18.5} r={3} /><circle className="d-support" cx={x + 6} cy={y + 18.5} r={3} /><path className="d-ground" d={`M${n(x - 15)} ${y + 22.5} h30`} /></g>;
}

function LoadGlyph({ l, lay, scale, units }: { l: BeamLoad; lay: BeamLayout; scale: { F: number; w: number }; units: BeamUnits }) {
  const top = lay.yb - 6, bot = lay.yb + 6;
  if (l.type === 'point') {
    const x = lay.sx(l.x), len = 30 + 26 * Math.min(1, Math.abs(l.F) / (scale.F || 1));
    const down = l.F <= 0;
    const tip = down ? top - 1 : bot + 1, tail = down ? tip - len : tip + len;
    const head = down ? `M${n(x)} ${tip} l-4.5 -10 h9z` : `M${n(x)} ${tip} l-4.5 10 h9z`;
    return <g><path className="d-load" d={`M${n(x)} ${tail} V${down ? tip - 8 : tip + 8}`} /><path className="d-load-head" d={head} />
      <text className="d-load-lbl" x={x + 7} y={down ? tail + 9 : tail - 2}>{fmt(Math.abs(l.F), units.force)}</text></g>;
  }
  if (l.type === 'moment') {
    const x = lay.sx(l.x), r = 17, ccw = l.M >= 0;
    // arc over the beam; arrow head at the end showing the sense
    const a0 = ccw ? -20 : 200, a1 = ccw ? 200 : -20;
    const pt = (a: number) => [x + r * Math.cos((a * Math.PI) / 180), lay.yb - r * Math.sin((a * Math.PI) / 180)];
    const [x0, y0] = pt(a0), [x1, y1] = pt(a1);
    const sweep = ccw ? 0 : 1;
    const ta = ((a1 + (ccw ? 90 : -90)) * Math.PI) / 180;
    const hx = Math.cos(ta), hy = -Math.sin(ta);
    const head = `M${n(x1 + hx * 5)} ${n(y1 + hy * 5)} L${n(x1 - hx * 5 - hy * 4.5)} ${n(y1 - hy * 5 + hx * 4.5)} L${n(x1 - hx * 5 + hy * 4.5)} ${n(y1 - hy * 5 - hx * 4.5)}z`;
    return <g><path className="d-load" d={`M${n(x0)} ${n(y0)} A${r} ${r} 0 1 ${sweep} ${n(x1)} ${n(y1)}`} /><path className="d-load-head" d={head} /><circle className="d-load-head" cx={x} cy={lay.yb} r={2} />
      <text className="d-load-lbl" x={x + r + 6} y={lay.yb - r - 2}>{fmt(Math.abs(l.M), units.moment)}</text></g>;
  }
  const xa = lay.sx(Math.min(l.x0, l.x1)), xb = lay.sx(Math.max(l.x0, l.x1));
  const [wa, wb] = l.x0 <= l.x1 ? [l.w0, l.w1] : [l.w1, l.w0];
  const hOf = (w: number) => (w === 0 ? 0 : 12 + 24 * Math.min(1, Math.abs(w) / (scale.w || 1)));
  const down = wa + wb <= 0;
  const base = down ? top - 1 : bot + 1, dir = down ? -1 : 1;
  const ha = hOf(wa), hb = hOf(wb);
  const count = Math.max(2, Math.round((xb - xa) / 22));
  const arrows = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count, x = xa + (xb - xa) * t, h = ha + (hb - ha) * t;
    if (h < 7) continue;
    arrows.push(<g key={i}><path className="d-load thin" d={`M${n(x)} ${n(base + dir * h)} V${n(base + dir * 5)}`} /><path className="d-load-head" d={`M${n(x)} ${base} l-2.8 ${dir * 6.5} h5.6z`} /></g>);
  }
  const label = wa === wb ? fmt(Math.abs(wa), units.lineLoad) : `${formatNumber(fromSI(Math.abs(wa), units.lineLoad), 3)} to ${fmt(Math.abs(wb), units.lineLoad)}`;
  return <g><path className="d-load thin" d={`M${n(xa)} ${n(base + dir * ha)} L${n(xb)} ${n(base + dir * hb)}`} />{arrows}
    <text className="d-load-lbl" x={(xa + xb) / 2} y={down ? base - Math.max(ha, hb) - 5 : base + Math.max(ha, hb) + 13} textAnchor="middle">{label}</text></g>;
}

function hitBox(item: BeamSupport | BeamLoad, lay: BeamLayout): { x: number; y: number; w: number; h: number } {
  if ('w0' in item) { const xa = lay.sx(Math.min(item.x0, item.x1)), xb = lay.sx(Math.max(item.x0, item.x1)); return { x: xa - 3, y: lay.yb - 50, w: xb - xa + 6, h: 44 }; }
  const x = lay.sx(item.x);
  if ('F' in item) return item.F <= 0 ? { x: x - 11, y: lay.yb - 66, w: 22, h: 62 } : { x: x - 11, y: lay.yb + 6, w: 22, h: 62 };
  if ('M' in item) return { x: x - 22, y: lay.yb - 22, w: 44, h: 44 };
  return item.type === 'fixed' ? { x: x - 18, y: lay.yb - 26, w: 36, h: 52 } : { x: x - 16, y: lay.yb + 4, w: 32, h: 34 };
}

interface PlotSpec { key: 'shear' | 'moment' | 'defl'; title: string; values: number[]; unit: string; flip: boolean }

function Plot({ spec, result, lay, top, cursorX }: { spec: PlotSpec; result: BeamResult; lay: BeamLayout; top: number; cursorX?: number | null }) {
  const { values, unit, key } = spec;
  const sign = spec.flip ? -1 : 1;
  const a0 = top + 34, a1 = top + lay.P - 18;
  let lo = 0, hi = 0, iMax = 0, iMin = 0;
  values.forEach((v, i) => { const s = v * sign; if (s > hi) { hi = s; iMax = i; } if (s < lo) { lo = s; iMin = i; } });
  const range = hi - lo || 1;
  const y = (v: number) => a0 + ((hi - v * sign) / range) * (a1 - a0);
  const y0 = y(0);
  let d = `M${n(lay.sx(result.x[0]))} ${n(y0)}`;
  values.forEach((v, i) => { d += ` L${n(lay.sx(result.x[i]))} ${n(y(v))}`; });
  d += ` L${n(lay.sx(result.x[result.x.length - 1]))} ${n(y0)} Z`;
  const peaks = [...new Set([iMax, iMin])].filter((i) => Math.abs(values[i]) > 1e-12 * (Math.abs(hi) + Math.abs(lo) + 1e-30) && values[i] !== 0);
  const tiny = Math.max(Math.abs(hi), Math.abs(lo)) * 0.04;
  return (
    <g>
      <line className="d-sep" x1={0} y1={top} x2={lay.W} y2={top} />
      <text className="d-title" x={lay.ml < 40 ? 8 : 12} y={top + 15}>{spec.title}, {unit}</text>
      <path className={`d-plot ${key}`} d={d} />
      <line className="d-axis" x1={lay.sx(result.x[0])} y1={y0} x2={lay.sx(result.x[result.x.length - 1])} y2={y0} />
      {peaks.filter((i) => Math.abs(values[i]) > tiny).map((i) => {
        const px = lay.sx(result.x[i]), py = y(values[i]);
        const below = py > y0;
        const anchor = px > lay.W - 90 ? 'end' : px < 90 ? 'start' : 'middle';
        return <g key={i}><circle className={`d-peak-dot ${key}`} cx={px} cy={py} r={3} />
          <text className={`d-peak ${key}`} x={px + (anchor === 'end' ? -6 : anchor === 'start' ? 6 : 0)} y={below ? py + 13 : py - 6} textAnchor={anchor}>{formatNumber(fromSI(values[i], unit), 3)}</text></g>;
      })}
      {cursorX != null && (() => {
        const v = sampleAt(result, values, cursorX), px = lay.sx(cursorX);
        const label = `${formatNumber(fromSI(v, unit), 3)} ${unit}`;
        const w = label.length * 6.4 + 10, left = px + w + 8 > lay.W;
        return <g><circle className={`d-peak-dot ${key}`} cx={px} cy={y(v)} r={3} />
          <rect className="d-readout-bg" x={left ? px - w - 6 : px + 6} y={top + 5} width={w} height={16} rx={2} />
          <text className="d-readout" x={left ? px - w - 1 : px + 11} y={top + 16.5}>{label}</text></g>;
      })()}
    </g>
  );
}

export interface BeamDrawingProps {
  doc: BeamDoc; analysis: BeamAnalysis; lay: BeamLayout; units: BeamUnits;
  selection?: string | null; cursorX?: number | null; interactive?: boolean;
}

/** The beam setup and its result diagrams as SVG content (no <svg> wrapper). */
export function BeamDrawing({ doc, analysis, lay, units, selection, cursorX, interactive }: BeamDrawingProps) {
  const L = doc.length, { result } = analysis;
  const scale = {
    F: Math.max(0, ...doc.loads.map((l) => (l.type === 'point' ? Math.abs(l.F) : 0))),
    w: Math.max(0, ...doc.loads.map((l) => (l.type === 'dist' ? Math.max(Math.abs(l.w0), Math.abs(l.w1)) : 0))),
  };
  const marks = [...new Set([0, ...doc.supports.map((s) => s.x), L])].sort((a, b) => a - b);
  const dimY = lay.S - 18;
  const items: (BeamSupport | BeamLoad)[] = [...doc.supports, ...doc.loads];
  const selected = items.find((i) => i.id === selection);
  const plots: PlotSpec[] = result ? [
    { key: 'shear', title: 'Shear', values: result.V, unit: units.force, flip: false },
    { key: 'moment', title: 'Bending moment', values: result.M, unit: units.moment, flip: true },
    { key: 'defl', title: 'Deflection', values: result.deflection, unit: units.deflection, flip: false },
  ] : [];

  return (
    <>
      <text className="d-title" x={lay.ml < 40 ? 8 : 12} y={17}>Setup</text>
      <rect className="d-beam" x={lay.sx(0)} y={lay.yb - 6} width={lay.sx(L) - lay.sx(0)} height={12} />
      {doc.supports.map((s) => <g key={s.id} className={s.id === selection ? 'd-selected' : undefined}><SupportGlyph s={s} lay={lay} L={L} /></g>)}
      {doc.loads.map((l) => <g key={l.id} className={l.id === selection ? 'd-selected' : undefined}><LoadGlyph l={l} lay={lay} scale={scale} units={units} /></g>)}

      {result?.reactions.filter((r) => Math.abs(r.F) > 1e-9).map((r, i) => {
        const x = lay.sx(r.x);
        const anchor = x < 60 ? 'start' : x > lay.W - 60 ? 'end' : 'middle';
        return <text key={i} className="d-react-lbl" x={x} y={lay.yb + 52} textAnchor={anchor}>{r.F > 0 ? '↑' : '↓'} {fmt(Math.abs(r.F), units.force)}</text>;
      })}

      <g className="d-dim">
        <line x1={lay.sx(0)} y1={dimY} x2={lay.sx(L)} y2={dimY} />
        {marks.map((m) => <line key={m} x1={lay.sx(m)} y1={dimY - 5} x2={lay.sx(m)} y2={dimY + 5} />)}
        {marks.slice(1).map((m, i) => (lay.sx(m) - lay.sx(marks[i]) > 34
          ? <text key={m} x={(lay.sx(m) + lay.sx(marks[i])) / 2} y={dimY - 4} textAnchor="middle">{formatNumber(fromSI(m - marks[i], units.length), 4)}</text> : null))}
      </g>

      {interactive && items.map((it) => { const b = hitBox(it, lay); return <rect key={it.id} className="d-hit" data-id={it.id} x={b.x} y={b.y} width={b.w} height={b.h} />; })}
      {selected && (() => { const b = hitBox(selected, lay); return <rect className="d-sel-ring" x={b.x - 2} y={b.y - 2} width={b.w + 4} height={b.h + 4} rx={3} />; })()}
      {interactive && selected && 'w0' in selected && (['x0', 'x1'] as const).map((k) => (
        <circle key={k} className="d-handle" data-id={selected.id} data-handle={k} cx={lay.sx(selected[k])} cy={lay.yb - 28} r={5.5} />))}

      {result && plots.map((p, i) => <Plot key={p.key} spec={p} result={result} lay={lay} top={lay.S + i * lay.P} cursorX={cursorX} />)}
      {result && cursorX != null && <line className="d-cursor" x1={lay.sx(cursorX)} y1={lay.yb + 8} x2={lay.sx(cursorX)} y2={lay.S + 3 * lay.P - 6} />}
    </>
  );
}
