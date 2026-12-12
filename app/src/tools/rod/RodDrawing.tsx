import type { ReactNode } from 'react';
import { EFFECTIVE_LENGTH, formatNumber, fromSI, SECTION_LABELS } from '@tbx/core';
import { modeShape, type RodAnalysis, type RodDoc } from './model';

export interface RodUnits { length: string; force: string; torque: string; stress: string }

interface Props { doc: RodDoc; analysis: RodAnalysis; W: number; H: number; units: RodUnits; interactive?: boolean }

/** Side view of the member with its end fixings and loads, its cross-section, and the column curve. */
export function RodDrawing({ doc, analysis, W, H, units, interactive }: Props) {
  const f = (si: number, u: string, sig = 3) => `${formatNumber(fromSI(si, u), sig)} ${u}`;
  const s = analysis.section;
  const narrow = W < 560;
  const padL = narrow ? 44 : 96, padR = narrow ? 74 : 150;
  const x0 = padL, x1 = W - padR, cy = Math.max(96, H * 0.22);
  const depth = s ? s.yTop + s.yBot : 0.02;
  const t = Math.max(9, Math.min(46, (depth / doc.length) * (x1 - x0)));
  const fixedL = doc.ends !== 'pinned-pinned', fixedR = doc.ends === 'fixed-fixed', pinR = doc.ends === 'pinned-pinned' || doc.ends === 'fixed-pinned';

  const wall = (x: number, dir: number) => (
    <g key={`w${x}`}>
      <line className="d-ground" x1={x} y1={cy - 38} x2={x} y2={cy + 38} />
      {Array.from({ length: 9 }, (_, i) => <line key={i} className="d-hatch" x1={x} y1={cy - 34 + i * 8.5} x2={x + dir * 9} y2={cy - 34 + i * 8.5 + 8} />)}
    </g>
  );
  const pin = (x: number, roller: boolean) => (
    <g key={`p${x}`}>
      <path className="d-support" d={`M${x} ${cy + t / 2}l-11 19h22z`} />
      {roller && <><circle className="d-support" cx={x - 6} cy={cy + t / 2 + 23.5} r={3.6} /><circle className="d-support" cx={x + 6} cy={cy + t / 2 + 23.5} r={3.6} /></>}
      <line className="d-ground" x1={x - 17} y1={cy + t / 2 + (roller ? 28 : 19)} x2={x + 17} y2={cy + t / 2 + (roller ? 28 : 19)} />
    </g>
  );

  // loads at the right end
  const loads: ReactNode[] = [];
  const ax = x1 + (fixedR ? 12 : 4);
  if (doc.axial) {
    const comp = doc.axial < 0, a = ax + 8, b = ax + 54;
    loads.push(<g key="ax"><line className="d-load" x1={a} y1={cy} x2={b} y2={cy} /><path className="d-load-head" d={comp ? `M${a - 2} ${cy}l9 -4.5v9z` : `M${b + 2} ${cy}l-9 -4.5v9z`} />
      <text className="d-load-lbl" x={a} y={cy - 9}>{f(Math.abs(doc.axial), units.force)}</text><text className="d-title" x={a} y={cy + 19}>{comp ? 'compression' : 'tension'}</text></g>);
  }
  if (doc.torque) {
    const x = x1 - 26;
    loads.push(<g key="tq"><path className="d-load" d={`M${x} ${cy - t / 2 - 9}a8 ${t / 2 + 9} 0 0 1 0 ${t + 18}`} /><path className="d-load-head" d={`M${x - 1} ${cy + t / 2 + 9}l8 -2l-3 8z`} />
      <text className="d-load-lbl" textAnchor="end" x={x - 4} y={cy - t / 2 - 13}>{f(Math.abs(doc.torque), units.torque)} torque</text></g>);
  }
  if (doc.moment) {
    const x = (x0 + x1) / 2;
    loads.push(<g key="mo"><path className="d-load" d={`M${x - 16} ${cy - t / 2 - 8}a17 13 0 0 1 32 0`} /><path className="d-load-head" d={`M${x + 16} ${cy - t / 2 - 5}l-6 -6l8 -2z`} />
      <text className="d-load-lbl" textAnchor="middle" x={x} y={cy - t / 2 - 28}>{f(Math.abs(doc.moment), units.torque)} bending</text></g>);
  }

  // buckled shape, exaggerated
  const b = analysis.buckling;
  const shape = b ? Array.from({ length: 49 }, (_, i) => { const xi = i / 48; return `${i ? 'L' : 'M'}${(x0 + xi * (x1 - x0)).toFixed(1)} ${(cy - 30 * modeShape(doc.ends, xi)).toFixed(1)}`; }).join('') : null;

  // cross-section, to its own scale
  const secSize = narrow ? 70 : 104, sx0 = W - (narrow ? 60 : 104), scy = cy + (narrow ? 150 : 172);
  let sec: ReactNode = null;
  if (s) {
    const w = s.xLeft + s.xRight, h = s.yTop + s.yBot, k = secSize / Math.max(w, h);
    const ring = (r: [number, number][]) => r.map(([x, y], i) => `${i ? 'L' : 'M'}${(sx0 + (x - s.cx) * k).toFixed(1)} ${(scy - (y - s.cy) * k).toFixed(1)}`).join('') + 'Z';
    sec = <g>
      <path className="r-section" fillRule="evenodd" d={[...s.outline.outer, ...s.outline.holes].map(ring).join('')} />
      <line className="g-centre" x1={sx0 - secSize / 2 - 8} x2={sx0 + secSize / 2 + 8} y1={scy} y2={scy} /><line className="g-centre" x1={sx0} x2={sx0} y1={scy - secSize / 2 - 8} y2={scy + secSize / 2 + 8} />
      <text className="d-title" textAnchor="middle" x={sx0} y={scy + secSize / 2 + 24}>{SECTION_LABELS[doc.section.kind]}</text>
      <text className="d-peak" textAnchor="middle" x={sx0} y={scy + secSize / 2 + 39}>{formatNumber(s.area * 1e6, 4)} mm²</text>
    </g>;
  }

  // column curve: critical stress against slenderness
  const gx0 = padL, gx1 = W - (narrow ? 130 : 250), gy0 = cy + (narrow ? 104 : 118), gy1 = H - 46;
  let chart: ReactNode = null;
  if (gy1 - gy0 > 90 && gx1 - gx0 > 140) {
    const mat = analysis.material;
    const trans = Math.sqrt((2 * Math.PI ** 2 * mat.E) / mat.Sy);
    const r = s ? Math.sqrt(Math.min(s.I1, s.I2) / s.area) : 0.005;
    const here = (EFFECTIVE_LENGTH[doc.ends] * doc.length) / r;
    const maxS = Math.max(200, Math.ceil((Math.max(here, trans) * 1.35) / 50) * 50);
    const px = (sl: number) => gx0 + (sl / maxS) * (gx1 - gx0), py = (st: number) => gy1 - (st / (mat.Sy * 1.08)) * (gy1 - gy0);
    const crit = (sl: number) => (sl >= trans ? (Math.PI ** 2 * mat.E) / sl ** 2 : mat.Sy * (1 - (mat.Sy * sl ** 2) / (4 * Math.PI ** 2 * mat.E)));
    const line = (a: number, c: number) => Array.from({ length: 41 }, (_, i) => { const sl = a + ((c - a) * i) / 40; return `${i ? 'L' : 'M'}${px(sl).toFixed(1)} ${py(crit(sl)).toFixed(1)}`; }).join('');
    const stress = Math.abs(analysis.axialStress);
    chart = <g>
      <text className="d-title" x={gx0} y={gy0 - 12}>Buckling stress against slenderness, {units.stress}</text>
      <line className="d-axis" x1={gx0} y1={gy1} x2={gx1} y2={gy1} /><line className="d-axis" x1={gx0} y1={gy0} x2={gx0} y2={gy1} />
      {Array.from({ length: Math.floor(maxS / 50) + 1 }, (_, i) => i * 50).filter((v) => v > 0 && (maxS <= 300 || v % 100 === 0)).map((v) => <g key={v}><line className="d-axis" x1={px(v)} y1={gy1} x2={px(v)} y2={gy1 + 4} /><text className="d-peak" textAnchor="middle" x={px(v)} y={gy1 + 16}>{v}</text></g>)}
      <text className="d-title" textAnchor="end" x={gx1} y={gy1 + 32}>slenderness K·L / r</text>
      <line className="d-sep" x1={gx0} y1={py(mat.Sy)} x2={gx1} y2={py(mat.Sy)} strokeDasharray="4 4" />
      <text className="d-peak" x={gx0 + 6} y={py(mat.Sy) - 5}>yield {formatNumber(fromSI(mat.Sy, units.stress), 3)}</text>
      <path className="r-curve johnson" d={line(0, trans)} /><path className="r-curve" d={line(trans, maxS)} />
      <line className="d-sep" x1={px(trans)} y1={gy1} x2={px(trans)} y2={py(crit(trans))} />
      <text className="d-title" x={px(trans * 0.3)} textAnchor="middle" y={py(crit(trans * 0.3)) + 22}>Johnson</text>
      <text className="d-title" x={px((trans + maxS) / 2)} y={py(crit((trans + maxS) / 2)) - 10}>Euler</text>
      <line className="d-cursor" x1={px(here)} y1={gy1} x2={px(here)} y2={py(crit(here))} />
      <circle className="r-limit" cx={px(here)} cy={py(crit(here))} r={3.5} />
      <text className="d-peak" x={px(here) + 8} y={py(crit(here)) - 6}>buckles at {formatNumber(fromSI(crit(here), units.stress), 3)}</text>
      {doc.axial < 0 && <><circle className="r-point" cx={px(here)} cy={py(stress)} r={4.5} /><text className="d-load-lbl" x={px(here) + 9} y={py(stress) + 4}>working {formatNumber(fromSI(stress, units.stress), 3)}</text></>}
      {doc.axial >= 0 && <text className="d-title" x={gx0 + 8} y={gy1 - 10}>Buckling only matters in compression. This member is {doc.axial > 0 ? 'in tension' : 'not loaded axially'}.</text>}
    </g>;
  }

  const dimY = cy + t / 2 + 52;
  return (
    <>
      <text className="d-title" x={12} y={22}>Setup</text>
      {fixedL ? wall(x0, -1) : pin(x0, false)}
      {fixedR ? wall(x1, 1) : pinR ? pin(x1, true) : null}
      <rect className="d-beam" x={x0} y={cy - t / 2} width={x1 - x0} height={t} />
      <line className="g-centre" x1={x0 - 12} x2={x1 + 12} y1={cy} y2={cy} />
      {shape && <><path className="r-buckle" d={shape} /><text className="d-title" x={x0 + (x1 - x0) * (doc.ends === 'fixed-free' ? 0.72 : 0.5)} y={cy - 40} textAnchor="middle">buckled shape, exaggerated</text></>}
      {loads}
      <g className="d-dim">
        <line x1={x0} y1={dimY - 5} x2={x0} y2={dimY + 5} /><line x1={x1} y1={dimY - 5} x2={x1} y2={dimY + 5} /><line x1={x0} y1={dimY} x2={x1} y2={dimY} />
        <text textAnchor="middle" x={(x0 + x1) / 2} y={dimY - 5}>{f(doc.length, units.length, 5)}</text>
      </g>
      {interactive && <rect className="d-handle" data-handle="length" x={x1 - 5} y={cy - 5} width={10} height={10} rx={2} />}
      {sec}
      {chart}
    </>
  );
}

/** Position of the member's ends in the drawing, for dragging its length. */
export const rodSpan = (W: number) => (W < 560 ? { x0: 44, x1: W - 74 } : { x0: 96, x1: W - 150 });
