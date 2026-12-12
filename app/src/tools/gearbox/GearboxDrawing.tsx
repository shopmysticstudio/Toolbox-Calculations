import type { ReactNode } from 'react';
import { DEG, formatNumber, fromSI, gearGeometry, shaftLength, type GbBearing, type GbGear, type GbShaft } from '@tbx/core';
import { bearingOf, type GearboxAnalysis, type GearboxDoc } from './model';

export interface GbLayout { k: number; sx: (x: number) => number; sy: (y: number) => number; xAt: (px: number) => number; yAt: (py: number) => number }
export interface GbUnits { length: string; torque: string; power: string }

/** Extent of everything in the layout, metres. */
export function gearboxBounds(doc: GearboxDoc) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const grow = (xa: number, xb: number, ya: number, yb: number) => { x0 = Math.min(x0, xa); x1 = Math.max(x1, xb); y0 = Math.min(y0, ya); y1 = Math.max(y1, yb); };
  for (const s of doc.shafts) { const r = Math.max(...s.segs.map((g) => g.d)) / 2; grow(s.x0, s.x0 + shaftLength(s), s.y - r, s.y + r); }
  for (const g of doc.gears) { const s = doc.shafts.find((q) => q.id === g.shaftId); if (!s) continue; const r = safeGeo(g).da / 2; grow(g.x - g.b / 2, g.x + g.b / 2, s.y - r, s.y + r); }
  for (const b of doc.bearings) { const s = doc.shafts.find((q) => q.id === b.shaftId); if (!s) continue; const c = bearingOf(b); grow(b.x - c.B / 2, b.x + c.B / 2, s.y - c.D / 2, s.y + c.D / 2); }
  if (!isFinite(x0)) return { x0: 0, x1: 0.2, y0: -0.05, y1: 0.05 };
  return { x0, x1, y0, y1 };
}

/** Fit the layout into a box of the drawing, leaving room for labels. */
export function fitLayout(doc: GearboxDoc, W: number, H: number, pad = { l: 168, r: 190, t: 30, b: 34 }, maxK = Infinity): GbLayout {
  const b = gearboxBounds(doc);
  const k = Math.max(1, Math.min(maxK, (W - pad.l - pad.r) / Math.max(1e-6, b.x1 - b.x0), (H - pad.t - pad.b) / Math.max(1e-6, b.y1 - b.y0)));
  const ox = pad.l + (W - pad.l - pad.r - (b.x1 - b.x0) * k) / 2 - b.x0 * k, oy = pad.t + (H - pad.t - pad.b - (b.y1 - b.y0) * k) / 2 - b.y0 * k;
  return cameraLayout({ x: ox, y: oy, k });
}
export const cameraLayout = (c: { x: number; y: number; k: number }): GbLayout => ({
  k: c.k, sx: (x) => c.x + x * c.k, sy: (y) => c.y + y * c.k, xAt: (px) => (px - c.x) / c.k, yAt: (py) => (py - c.y) / c.k,
});

function safeGeo(g: GbGear) {
  try { return gearGeometry(g); } catch { const d = Math.max(5, g.z) * g.mn; return { d, da: d + 2 * g.mn, df: d - 2.5 * g.mn, db: d * 0.94, mt: g.mn, alphaT: 20 * DEG, zv: g.z, undercut: false }; }
}

/** The shaft end where torque enters or leaves: the longer overhang outside the bearings. */
export function driveEnd(doc: GearboxDoc, s: GbShaft): 'left' | 'right' {
  const xs = doc.bearings.filter((b) => b.shaftId === s.id && bearingOf(b).type !== 'thrust').map((b) => b.x);
  if (!xs.length) return 'right';
  return s.x0 + shaftLength(s) - Math.max(...xs) >= Math.min(...xs) - s.x0 ? 'right' : 'left';
}

interface Props {
  doc: GearboxDoc; analysis: GearboxAnalysis; lay: GbLayout; units: GbUnits;
  selection?: string | null; interactive?: boolean;
}

/** Section view of the gearbox: every shaft axis in the plane of the drawing, to scale. */
export function GearboxDrawing({ doc, analysis, lay, units, selection, interactive }: Props) {
  const { sx, sy, k } = lay;
  const res = analysis.result;
  const len = (si: number, sig = 4) => formatNumber(fromSI(si, units.length), sig);
  const shaftOf = (id: string) => doc.shafts.find((s) => s.id === id);
  const sel = (id: string) => (selection === id ? ' d-selected' : '');
  const flag = (id: string, x: number, y: number) => {
    const v = analysis.verdictOf.get(id);
    return v && v !== 'pass' ? <path className={`g-flag ${v}`} d={`M${x - 5} ${y + 4}L${x} ${y - 5}L${x + 5} ${y + 4}Z`} /> : null;
  };

  const labels: ReactNode[] = [], overlays: ReactNode[] = [];
  const gear = (g: GbGear) => {
    const s = shaftOf(g.shaftId);
    if (!s) return null;
    const geo = safeGeo(g);
    const xa = sx(g.x - g.b / 2), w = g.b * k, cy = sy(s.y);
    const ra = (geo.da / 2) * k, rf = (geo.df / 2) * k, rp = (geo.d / 2) * k;
    const bore = Math.min(rf, (shaftDiaAt(s, g.x) / 2) * k);
    const meshed = res.meshes.some((m) => m.driver === g.id || m.driven === g.id);
    const label = `z${g.z}  m${+(g.mn * 1000).toFixed(3)}${g.beta ? `  β${+(Math.abs(g.beta) / DEG).toFixed(1)}°` : ''}`;
    const inside = rf - bore > 30 && w > 16;
    // outside labels go on the side away from the mating gear
    const mateId = res.meshes.map((m) => (m.driver === g.id ? m.driven : m.driven === g.id ? m.driver : null)).find(Boolean);
    const mate = mateId ? shaftOf(doc.gears.find((q) => q.id === mateId)?.shaftId ?? '') : undefined;
    const below = mate ? mate.y < s.y : false;
    labels.push(inside
      ? <g key={g.id} className={sel(g.id)} transform={`translate(${xa + w / 2} ${cy - (rf + bore) / 2}) rotate(-90)`}><rect className="g-lbl-bg" x={-label.length * 3.1 - 4} y={-8} width={label.length * 6.2 + 8} height={16} rx={2} /><text className="g-lbl" textAnchor="middle" y={3.5}>{label}</text></g>
      : <g key={g.id} className={sel(g.id)} transform={`translate(${xa + w / 2} ${below ? cy + ra + 14 : cy - ra - 7})`}><rect className="g-lbl-bg" x={-label.length * 3.1 - 4} y={-11} width={label.length * 6.2 + 8} height={15} rx={2} /><text className="g-lbl" textAnchor="middle">{label}</text></g>);
    return (
      <g key={g.id} className={`g-part${sel(g.id)}${meshed ? '' : ' g-idle'}`}>
        <rect className="g-gear-teeth" x={xa} y={cy - ra} width={w} height={2 * ra} />
        <rect className="g-gear-body" x={xa} y={cy - rf} width={w} height={rf - bore} />
        <rect className="g-gear-body" x={xa} y={cy + bore} width={w} height={rf - bore} />
        {[-1, 1].map((q) => <line key={q} className="g-pitch" x1={xa - 5} x2={xa + w + 5} y1={cy + q * rp} y2={cy + q * rp} />)}
        {flag(g.id, xa + w + 9, cy - ra + 6)}
        {interactive && <rect className="d-hit" data-id={g.id} x={xa - 2} y={cy - ra} width={w + 4} height={2 * ra} />}
      </g>
    );
  };

  const shaft = (s: GbShaft) => {
    const cy = sy(s.y), L = shaftLength(s);
    let pos = s.x0;
    const top: string[] = [], bot: string[] = [];
    for (const seg of s.segs) {
      const r = (seg.d / 2) * k, xa = sx(pos), xb = sx(pos + seg.len);
      top.push(`${xa} ${cy - r}L${xb} ${cy - r}`); bot.unshift(`${xb} ${cy + r}L${xa} ${cy + r}`);
      pos += seg.len;
    }
    const rMax = (Math.max(...s.segs.map((g) => g.d)) / 2) * k;
    const role = s.id === doc.inputShaftId ? 'in' : s.id === doc.outputShaftId ? 'out' : null;
    const sr = res.shafts.find((q) => q.id === s.id);
    const end = driveEnd(doc, s);
    const ex = end === 'right' ? sx(s.x0 + L) : sx(s.x0), dir = end === 'right' ? 1 : -1;
    const rpm = sr ? Math.abs(sr.speed) * 60 / (2 * Math.PI) : 0;
    const flow = role === 'in' ? `${formatNumber(fromSI(doc.power, units.power), 3)} ${units.power} in at ${formatNumber(rpm, 4)} rpm`
      : role === 'out' && res.outputTorque !== undefined ? `${formatNumber(fromSI(res.outputTorque, units.torque), 3)} ${units.torque} out at ${formatNumber(rpm, 3)} rpm` : null;
    // dimension chain of the steps, shown while the shaft is selected
    const chain: ReactNode[] = [];
    if (selection === s.id && interactive) {
      const reach = Math.max(rMax, ...doc.bearings.filter((b) => b.shaftId === s.id).map((b) => (bearingOf(b).D / 2) * k));
      const y = cy + reach + 38;
      let p = s.x0;
      s.segs.forEach((seg, i) => {
        const xa = sx(p), xb = sx(p + seg.len);
        chain.push(<g key={i}><line x1={xa} y1={y - 4} x2={xa} y2={y + 4} /><line x1={xa} y1={y} x2={xb} y2={y} />
          {xb - xa > 26 && <><rect className="g-lbl-bg" x={(xa + xb) / 2 - 15} y={y - 16} width={30} height={33} rx={2} />
            <text textAnchor="middle" x={(xa + xb) / 2} y={y + 13}>{len(seg.len, 3)}</text>
            <text textAnchor="middle" x={(xa + xb) / 2} y={y - 5}>⌀{len(seg.d, 3)}</text></>}</g>);
        p += seg.len;
      });
      chain.push(<line key="e" x1={sx(p)} y1={y - 4} x2={sx(p)} y2={y + 4} />);
      overlays.push(<g key={s.id} className="d-dim">{chain}</g>);
    }
    return (
      <g key={s.id} className={`g-part${sel(s.id)}`}>
        <path className="g-shaft" d={`M${top.join('L')}L${bot.join('L')}Z`} />
        <line className="g-centre" x1={sx(s.x0) - 14} x2={sx(s.x0 + L) + 14} y1={cy} y2={cy} />
        {flow && end === 'left'
          ? <text className="g-name" textAnchor="start" x={sx(s.x0 + L) + 22} y={cy + 4}>{s.name}</text>
          : <text className="g-name" textAnchor="end" x={sx(s.x0) - 22} y={cy + 4}>{s.name}</text>}
        {flow && <g className="g-flow">
          <path d={`M${ex + dir * 10} ${cy - 13}a7 13 0 0 ${dir > 0 ? 1 : 0} 0 26`} />
          <path className="head" d={`M${ex + dir * 10 - dir * 1} ${cy + 13}l${dir * 7} ${-1}l${-dir * 1} ${-7}z`} />
          <text className="g-flow-lbl" textAnchor={dir > 0 ? 'start' : 'end'} x={ex + dir * 24} y={cy + 4}>{flow}</text>
        </g>}
        {flag(s.id, sx(s.x0) - 12, cy - rMax - 4)}
        {interactive && <rect className="d-hit" data-id={s.id} x={sx(s.x0)} y={cy - Math.max(rMax, 7)} width={L * k} height={2 * Math.max(rMax, 7)} />}
      </g>
    );
  };

  const bearing = (b: GbBearing) => {
    const s = shaftOf(b.shaftId);
    if (!s) return null;
    const c = bearingOf(b);
    const cy = sy(s.y), cx = sx(b.x), w = c.B * k, ri = (c.d / 2) * k, ro = (c.D / 2) * k, h = ro - ri;
    const half = (q: number) => {
      // q = -1 above the axis, +1 below; y grows away from the axis with r
      const yr = (r: number) => cy + q * r;
      const box = (r0: number, r1: number, xa: number, ww: number, cls: string, key: string) => <rect key={key + q} className={cls} x={xa} y={Math.min(yr(r0), yr(r1))} width={ww} height={Math.abs(r1 - r0)} />;
      const mid = ri + h / 2;
      if (c.type === 'thrust') return [box(ri, ro, cx - w / 2, w * 0.3, 'g-brg-ring', 'a'), box(ri, ro, cx + w * 0.2, w * 0.3, 'g-brg-ring', 'b'), <circle key={'c' + q} className="g-brg-ball" cx={cx} cy={yr(mid)} r={Math.min(w * 0.2, h * 0.3)} />];
      const t = h * 0.27;
      const el = c.type === 'ball' ? <circle key={'c' + q} className="g-brg-ball" cx={cx} cy={yr(mid)} r={Math.min(h * 0.27, w * 0.36)} />
        : c.type === 'cylindrical' ? <rect key={'c' + q} className="g-brg-ball" x={cx - w * 0.3} y={yr(mid) - h * 0.23} width={w * 0.6} height={h * 0.46} />
        : <rect key={'c' + q} className="g-brg-ball" x={cx - w * 0.32} y={yr(mid) - h * 0.21} width={w * 0.64} height={h * 0.42} transform={`rotate(${-q * 14} ${cx} ${yr(mid)})`} />;
      return [box(ri, ri + t, cx - w / 2, w, 'g-brg-ring', 'i'), box(ro - t, ro, cx - w / 2, w, 'g-brg-ring', 'o'), el];
    };
    return (
      <g key={b.id} className={`g-part${sel(b.id)}`}>
        {half(-1)}{half(1)}
        <text className="g-lbl" textAnchor="middle" x={cx} y={cy + ro + 13}>{b.designation}</text>
        {flag(b.id, cx + w / 2 + 8, cy - ro + 4)}
        {interactive && <rect className="d-hit" data-id={b.id} x={cx - Math.max(w / 2, 5)} y={cy - ro} width={Math.max(w, 10)} height={2 * ro} />}
      </g>
    );
  };

  // centre distances between meshing shafts, to the left of the shaft names
  const left = sx(Math.min(...doc.shafts.map((q) => q.x0), ...doc.gears.map((g) => g.x - g.b / 2))) - 132;
  const pairs = new Map<string, { ya: number; yb: number; a: number }>();
  for (const m of res.meshes) {
    const a = doc.gears.find((g) => g.id === m.driver), b = doc.gears.find((g) => g.id === m.driven);
    const sa = a && shaftOf(a.shaftId), sb = b && shaftOf(b.shaftId);
    if (sa && sb) pairs.set([sa.id, sb.id].sort().join(), { ya: Math.min(sa.y, sb.y), yb: Math.max(sa.y, sb.y), a: m.geometry.a });
  }
  const dims = [...pairs.values()].map((p, i) => {
    const ya = sy(p.ya), yb = sy(p.yb);
    return (
      <g key={i}>
        <line x1={left - 5} y1={ya} x2={left + 5} y2={ya} /><line x1={left - 5} y1={yb} x2={left + 5} y2={yb} /><line x1={left} y1={ya} x2={left} y2={yb} />
        <text textAnchor="middle" transform={`translate(${left - 7} ${(ya + yb) / 2}) rotate(-90)`}>a = {len(p.a, 5)} {units.length}</text>
      </g>
    );
  });

  return (
    <>
      {doc.gears.map(gear)}
      {doc.shafts.map(shaft)}
      {doc.bearings.map(bearing)}
      {labels}
      <g className="d-dim">{dims}</g>
      {overlays}
    </>
  );
}

function shaftDiaAt(s: GbShaft, x: number): number {
  let pos = s.x0;
  for (const seg of s.segs) { if (x <= pos + seg.len + 1e-9) return seg.d; pos += seg.len; }
  return s.segs[s.segs.length - 1]?.d ?? 0.02;
}
