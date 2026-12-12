import { useMemo, type ReactNode } from 'react';
import { formatNumber, fromSI } from '@tbx/core';
import { Icon } from '../../design/icons';
import { notify } from '../../design/Shell';
import { safeName, saveText } from '../../export/files';
import { NumField, PanelHead, Segmented, SelectField, TextField } from '../../design/ui';
import type { FlowUnits } from './FlowDrawing';
import {
  DETAIL, FLOW_FLUIDS, MACH_LIMIT, PROCESSOR_CELLS, duplicateShape, machNumber, isAirfoil, kindLabel, nacaUnit, overlaps, patchShape, removeShape, reynolds, reynoldsText, shapeById, useFlow, useFlowUi,
  type AirfoilShape, type Detail, type EllipseShape, type FlowDoc, type OutlineShape, type RectShape, type Shape, type Walls,
} from './model';
import type { BodyStats, FlowStats } from './runner';
import { flowRunner, useFlowSim } from './sim';
import { runSweep, stopSweep, sweepAngles, sweepKey, useSweep, type Sweep } from './sweep';
import { theoryCautions, useAirfoilTheory, type TheoryResult } from './theory';

const f = (si: number, unit: string, sig = 3) => formatNumber(fromSI(si, unit), sig);
const n = (v: number | null | undefined, sig = 3) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : formatNumber(v, sig));
const big = reynoldsText;
const ICON: Record<Shape['kind'], string> = { ellipse: 'circle', rect: 'rect', airfoil: 'airfoil', outline: 'outline' };
const fluidOptions = [...FLOW_FLUIDS.map((x) => ({ value: x.id as string, label: x.name })), { value: 'custom', label: 'Other fluid' }];
const WALLS: { value: Walls; label: string }[] = [{ value: 'slip', label: 'Open stream' }, { value: 'noSlip', label: 'Solid walls' }];
const DETAILS = (Object.keys(DETAIL) as Detail[]).map((value) => ({ value, label: `${DETAIL[value].label}, ${DETAIL[value].cells} cells` }));
const RAD = Math.PI / 180;
/** Ends of the stream speed slider, m/s. It runs evenly in the logarithm, so each tenth of its travel is the same ratio. */
const SPEED_LO = 0.1, SPEED_HI = 100;
const round3 = (v: number) => Number(v.toPrecision(3));
const tooFast = (doc: FlowDoc) => { const m = machNumber(doc); return m > MACH_LIMIT ? `The stream is at Mach ${n(m, 2)}. Above about Mach ${MACH_LIMIT} the fluid is squeezed as it passes, which neither the simulation nor the airfoil theory allows for: both treat it as incompressible. Expect the real forces to differ, more so the faster it goes, and near Mach 1 shock waves that are not shown here at all.` : null; };

/** A slider under a field. Dragging it changes the study as it goes, and the whole drag undoes as one step. */
function Slide({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  const { checkpoint } = useFlow.getState();
  return <input className="full slide" type="range" aria-label={label} min={min} max={max} step={step} value={Math.max(min, Math.min(max, value))}
    onPointerDown={checkpoint} onKeyDown={checkpoint} onChange={(e) => onChange(Number(e.target.value))} />;
}

/** Stream speed: a field to type in and a slider to drag. */
function SpeedRows({ doc, unit }: { doc: FlowDoc; unit: string }) {
  const { commit, live } = useFlow.getState();
  return (
    <>
      <label>Stream speed</label><NumField label="Stream speed" value={doc.speed} dim="velocity" unit={unit} above={0} onChange={(speed) => commit((d) => ({ ...d, speed }))} />
      <Slide label="Stream speed slider" value={Math.log10(doc.speed)} min={Math.log10(SPEED_LO)} max={Math.log10(SPEED_HI)} step={0.01} onChange={(v) => live((d) => ({ ...d, speed: round3(10 ** v) }))} />
    </>
  );
}

export function FlowTree({ doc, stats }: { doc: FlowDoc; stats: FlowStats }) {
  const { selection, select } = useFlowUi();
  return (
    <ul className="tree model">
      <li className={`pick head${selection ? '' : ' on'}`} onClick={() => select(null)}><Icon name="flow" />{doc.name}</li>
      {doc.shapes.length === 0 && <li className="empty">Nothing in the tunnel yet</li>}
      {doc.shapes.map((s) => {
        const b = stats.bodies.find((x) => x.id === s.id);
        return <li key={s.id} className={`l1 pick${s.id === selection ? ' on' : ''}`} onClick={() => select(s.id)}><Icon name={ICON[s.kind]} />{s.name}<em>{b?.cd != null ? `Cd ${n(b.cd, 3)}` : ''}</em></li>;
      })}
    </ul>
  );
}

// ---- small charts --------------------------------------------------------------

interface Series { points: [number, number][]; cls: string; label?: string; /** Mark each point: for a curve of few, measured points */ dots?: boolean }
const W = 280, H = 150, L = 38, R = 38, T = 16, B = 26;
const span = (values: number[], pad = 0.08): [number, number] => {
  let lo = Math.min(...values), hi = Math.max(...values);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1];
  if (hi - lo < 1e-9) { lo -= 0.5; hi += 0.5; }
  const m = (hi - lo) * pad;
  return [lo - m, hi + m];
};

/** A small line chart: one or two curves, the ends of each axis labelled, an optional marked point. */
function Chart({ series, xName, yName, flipY, mark, label, zero = true }: { series: Series[]; xName: string; yName: string; flipY?: boolean; mark?: { x: number; y: number; text: string }; label: string; zero?: boolean }) {
  const all = series.flatMap((s) => s.points);
  if (all.length < 2) return null;
  const [x0, x1] = span(all.map((p) => p[0]), 0), [y0, y1] = span(all.map((p) => p[1]));
  const sx = (x: number) => L + ((x - x0) / (x1 - x0)) * (W - L - R);
  const sy = (y: number) => (flipY ? T + ((y - y0) / (y1 - y0)) * (H - T - B) : H - B - ((y - y0) / (y1 - y0)) * (H - T - B));
  const top = flipY ? y0 : y1, bottom = flipY ? y1 : y0;
  return (
    <svg className="pump-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <path className="axis" d={`M${L} ${T}V${H - B}H${W - R}`} />
      {zero && y0 < 0 && y1 > 0 && <path className="guide zero" d={`M${L} ${sy(0)}H${W - R}`} />}
      {series.map((s) => <path key={s.cls} className={`curve ${s.cls}`} d={`M${s.points.map((p) => `${sx(p[0]).toFixed(1)} ${sy(p[1]).toFixed(1)}`).join('L')}`} />)}
      {series.map((s) => s.dots && s.points.map((p, i) => <circle key={`${s.cls}${i}`} className={`dot ${s.cls}`} cx={sx(p[0])} cy={sy(p[1])} r={2.2} />))}
      {series.map((s) => s.label && <text key={s.cls} className={`tag ${s.cls}`} x={W - R + 4} y={sy(s.points[s.points.length - 1][1]) + 3}>{s.label}</text>)}
      {mark && <><circle className="duty" cx={sx(mark.x)} cy={sy(mark.y)} r={4} /><text className="val" x={sx(mark.x) > W / 2 ? sx(mark.x) - 8 : sx(mark.x) + 8} y={sy(mark.y) + (sy(mark.y) < T + 14 ? 14 : -7)} textAnchor={sx(mark.x) > W / 2 ? 'end' : 'start'}>{mark.text}</text></>}
      <text x={L - 5} y={T + 4} textAnchor="end">{n(top, 2)}</text>
      <text x={L - 5} y={H - B} textAnchor="end">{n(bottom, 2)}</text>
      <text x={L} y={H - B + 12}>{n(x0, 3)}</text>
      <text x={W - R} y={H - B + 12} textAnchor="end">{n(x1, 3)}</text>
      <text className="name" x={(L + W - R) / 2} y={H - 4} textAnchor="middle">{xName}</text>
      <text className="name" x={L + 6} y={T - 5}>{yName}</text>
    </svg>
  );
}

const thin = (pts: [number, number][], max = 220) => { if (pts.length <= max) return pts; const step = Math.ceil(pts.length / max); return pts.filter((_, i) => i % step === 0 || i === pts.length - 1); };

/** Lift and drag coefficients since the stream started. */
function ForceHistory({ index, stats }: { index: number; stats: FlowStats }) {
  // the runner's history grows between renders; the stats tick is what brings this up to date
  const s = useMemo(() => flowRunner.series(index), [index, stats]); // eslint-disable-line react-hooks/exhaustive-deps
  if (s.t.length < 8) return null;
  // leave out the first moments, where the stream starting up swamps everything after
  const from = s.t.findIndex((t) => t >= (stats.setup?.settleTime ?? 0) * 0.35);
  const cut = <T,>(a: T[]) => a.slice(Math.max(0, from));
  const t = cut(s.t);
  if (t.length < 4) return null;
  return <Chart label="Lift and drag coefficients against time" xName="time, s" yName="coefficient" series={[
    { cls: 'a', label: 'lift', points: thin(t.map((x, i): [number, number] => [x, cut(s.cl)[i]])) },
    { cls: 'b', label: 'drag', points: thin(t.map((x, i): [number, number] => [x, cut(s.cd)[i]])) },
  ]} />;
}

function TheoryBlock({ doc, shape, result, units }: { doc: FlowDoc; shape: Shape; result: TheoryResult; units: FlowUnits }) {
  const { theory, at, error } = result;
  if (error || !theory) return <><PanelHead title="Airfoil theory" /><div className="checks"><div className="msg bad">{error ?? 'No answer from the solver.'}</div></div></>;
  const chord = shape.kind === 'airfoil' ? shape.chord : (shape as OutlineShape).size;
  const q = 0.5 * doc.density * doc.speed ** 2 * chord;
  const cautions = theoryCautions(result);
  const deg = (a: number) => a / RAD;
  const usable = theory.points.filter((p) => p.cd !== null);
  return (
    <>
      <PanelHead title="Airfoil theory" note={`Re ${big(result.reynolds)}`} />
      {at && <div className="kv">
        <span>Lift coefficient</span><span>{n(at.cl, 3)}</span>
        <span>Drag coefficient</span><span>{n(at.cd, 3)}</span>
        <span>Lift to drag</span><span>{at.cd ? n(at.cl / at.cd, 3) : '–'}</span>
        <span title="About the quarter-chord point; nose-up is positive">Moment coefficient</span><span>{n(at.cm, 3)}</span>
        <span>Lift per metre of span</span><span>{f(at.cl * q, units.force)} {units.force}</span>
        <span>Drag per metre of span</span><span>{at.cd !== null ? `${f(at.cd * q, units.force)} ${units.force}` : '–'}</span>
        <span title="Where the boundary layer turns turbulent, as a share of the chord">Turbulent from, top / bottom</span><span>{Math.round(at.upper.transition * 100)} % / {Math.round(at.lower.transition * 100)} %</span>
        <span>Thickness</span><span>{n(theory.thickness * 100, 3)} % of chord</span>
      </div>}
      {cautions.length > 0 && <div className="checks">{cautions.map((c) => <div key={c} className="msg">{c}</div>)}</div>}
      {at && <Chart label="Pressure coefficient along the chord" xName="position along the chord" yName="pressure coefficient (suction up)" flipY series={[
        { cls: 'a', label: 'top', points: at.cpUpper }, { cls: 'b', label: 'under', points: at.cpLower },
      ]} />}
      <Chart label="Lift coefficient against angle of attack" xName="angle of attack, °" yName="lift coefficient" series={[{ cls: 'a', points: theory.points.map((p): [number, number] => [deg(p.alpha), p.cl]) }]}
        mark={at ? { x: deg(at.alpha), y: at.cl, text: `${n(at.cl, 3)} at ${n(deg(at.alpha), 3)}°` } : undefined} />
      {usable.length > 3 && <Chart label="Drag coefficient against lift coefficient" xName="lift coefficient" yName="drag coefficient" zero={false} series={[{ cls: 'a', points: usable.map((p): [number, number] => [p.cl, p.cd!]) }]}
        mark={at && at.cd !== null ? { x: at.cl, y: at.cd, text: n(at.cd, 3) } : undefined} />}
      <div className="checks"><div className="msg note">Panel method with a boundary layer (Thwaites, Michel, Head; drag by Squire and Young), for smooth attached flow in an open stream. It does not predict stall.</div></div>
    </>
  );
}

/** Lift and drag against angle, from running the simulation at one angle after another. */
function SweepBlock({ doc, shape, theory }: { doc: FlowDoc; shape: Shape; theory: TheoryResult | null }) {
  const { sweep, from, to, step, set } = useSweep();
  const mine: Sweep | null = sweep && sweep.shapeId === shape.id ? sweep : null;
  const busy = !!sweep?.running;
  const angles = sweepAngles(from, to, step);
  const pts = mine?.points ?? [];
  const field = (label: string, value: number, key: 'from' | 'to' | 'step') => <><label>{label}</label><NumField label={`Sweep ${label.toLowerCase()}`} value={value * RAD} dim="angle" unit="°" onChange={(a) => set({ [key]: Math.round((a / RAD) * 1e6) / 1e6 })} /></>;
  const lo = pts.length ? pts[0].angle : 0, hi = pts.length ? pts[pts.length - 1].angle : 0;
  // theory over the same angles, to set beside the simulation
  const calc = (theory?.theory?.points ?? []).map((p) => ({ angle: p.alpha / RAD, cl: p.cl, cd: p.cd })).filter((p) => p.angle >= lo - 1e-6 && p.angle <= hi + 1e-6);
  const most = pts.reduce<typeof pts[number] | null>((m, p) => (!m || p.cl > m.cl ? p : m), null);
  const best = pts.reduce<typeof pts[number] | null>((m, p) => (p.cd > 0 && (!m || p.cl / p.cd > m.cl / m.cd) ? p : m), null);
  const exportCsv = () => {
    const at = (a: number) => theory?.theory?.points.find((p) => Math.abs(p.alpha / RAD - a) < 1e-6);
    const rows = [['Angle, °', 'Lift coefficient', 'Drag coefficient', 'Lift to drag', 'Lift coefficient swing', 'Strouhal number', ...(theory?.theory ? ['Theory lift coefficient', 'Theory drag coefficient'] : [])],
      ...pts.map((p) => { const t = at(p.angle); return [formatNumber(p.angle, 4), formatNumber(p.cl, 5), formatNumber(p.cd, 5), p.cd > 0 ? formatNumber(p.cl / p.cd, 4) : '', p.swing !== null ? formatNumber(p.swing, 3) : '', p.strouhal !== null ? formatNumber(p.strouhal, 3) : '', ...(theory?.theory ? [t ? formatNumber(t.cl, 5) : '', t && t.cd !== null ? formatNumber(t.cd, 5) : ''] : [])]; })];
    saveText('\uFEFF' + rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\r\n'), `${safeName(`${doc.name} ${shape.name} angle sweep`)}.csv`, 'text/csv');
  };
  return (
    <>
      <PanelHead title="Angle sweep" note={mine?.running ? `run ${Math.min(pts.length + 1, mine.angles.length)} of ${mine.angles.length}` : pts.length ? `${pts.length} angles` : ''} />
      <div className="props">
        {field('From', from, 'from')}{field('To', to, 'to')}{field('In steps of', step, 'step')}
        <div className="row-actions">
          {busy ? <button onClick={stopSweep}>Stop the sweep</button>
            : <button disabled={typeof angles === 'string' || doc.shapes.length === 0} title="Run the simulation at each angle in turn, flat out, and plot lift and drag against angle. The shape goes back to its angle afterwards." onClick={() => { if (typeof angles !== 'string') void runSweep(shape.id, angles); }}>Run the sweep{typeof angles !== 'string' ? `, ${angles.length} runs` : ''}</button>}
          {pts.length > 1 && !busy && <button onClick={exportCsv}>Export (CSV)</button>}
        </div>
      </div>
      {typeof angles === 'string' && !busy && <div className="checks"><div className="msg">{angles}</div></div>}
      {pts.length > 1 && <>
        <Chart label="Simulated lift coefficient against angle" xName="angle, °" yName="lift coefficient" series={[
          { cls: 'a', label: 'sim', dots: true, points: pts.map((p): [number, number] => [p.angle, p.cl]) },
          ...(calc.length > 1 ? [{ cls: 'b', label: 'theory', points: calc.map((p): [number, number] => [p.angle, p.cl]) }] : []),
        ]} />
        <Chart label="Simulated drag coefficient against angle" xName="angle, °" yName="drag coefficient" series={[
          { cls: 'a', label: 'sim', dots: true, points: pts.map((p): [number, number] => [p.angle, p.cd]) },
          ...(calc.filter((p) => p.cd !== null).length > 1 ? [{ cls: 'b', label: 'theory', points: calc.filter((p) => p.cd !== null).map((p): [number, number] => [p.angle, p.cd!]) }] : []),
        ]} />
        <div className="kv">
          {most && <><span>Most lift</span><span>Cl {n(most.cl, 3)} at {n(most.angle, 3)}°</span></>}
          {best && <><span>Best lift to drag</span><span>{n(best.cl / best.cd, 3)} at {n(best.angle, 3)}°</span></>}
          <span>Simulated at Reynolds</span><span>{mine ? big(mine.simulated) : '–'}</span>
        </div>
      </>}
      {mine && (mine.stopped || (!mine.running && mine.key !== sweepKey(doc, shape.id)) || (pts.length > 1 && mine.simulated < mine.reynolds * 0.98)) && <div className="checks">
        {mine.stopped && <div className="msg">The sweep stopped early. {mine.stopped}</div>}
        {!mine.running && mine.key !== sweepKey(doc, shape.id) && <div className="msg note">The study has changed since this sweep was run.</div>}
        {pts.length > 1 && mine.simulated < mine.reynolds * 0.98 && <div className="msg note">The sweep ran at a Reynolds number of {big(mine.simulated)}, where the real stream is at {big(mine.reynolds)}: at the lower one a wing section stalls sooner and drags more{calc.length > 1 ? ', which is the gap to the theory curve. Theory in turn shows no stall' : ''}. More detail brings the two closer.</div>}
      </div>}
    </>
  );
}

function SimBlock({ doc, shape, body, stats, index, units, touching }: { doc: FlowDoc; shape: Shape; body: BodyStats | undefined; stats: FlowStats; index: number; units: FlowUnits; touching?: string[] }) {
  const wait = stats.state === 'settling' || stats.state === 'starting';
  const notes: ReactNode[] = [];
  const fast = tooFast(doc);
  if (fast) notes.push(fast);
  if (body?.tooSmall) notes.push('This shape covers too few cells of the grid to measure. Make it larger, shorten the tunnel, or raise the detail.');
  else if (body && stats.setup && stats.setup.viscosityFactor > 1.02) notes.push(`This grid resolves the flow up to a Reynolds number of about ${big(body.simulated)}, so the simulation runs there, as if the fluid were ${n(stats.setup.viscosityFactor, 2)} times as viscous. Blunt shapes change little with Reynolds number; streamlined ones carry thicker boundary layers and more drag than in the real stream${isAirfoil(shape) ? ', and lose lift sooner. For the wing section itself, use the theory below' : ''}. More detail or a shorter tunnel brings the simulation closer.`);
  if (touching?.length) notes.unshift(`This shape overlaps ${touching.join(' and ')}. Forces on shapes that overlap mean nothing: move them apart, or draw them as one outline.`);
  if (stats.setup && stats.setup.blockage > 0.15) notes.push(`The shapes fill ${Math.round(stats.setup.blockage * 100)} % of the tunnel height, which squeezes the flow and raises the forces. A taller tunnel reads closer to open air.`);
  return (
    <>
      <PanelHead title="Forces from the simulation" note={stats.state === 'failed' ? 'stopped' : wait ? `settling, ${Math.round(stats.settled * 100)} %` : `mean of the last ${n(stats.window, 2)} s`} />
      <div className="kv">
        <span>{body && body.lift !== null && body.lift < 0 ? 'Downforce' : 'Lift'} per metre of span</span><span>{body?.lift != null ? `${f(Math.abs(body.lift), units.force)} ${units.force}` : '–'}</span>
        <span>Drag per metre of span</span><span>{body?.drag != null ? `${f(body.drag, units.force)} ${units.force}` : '–'}</span>
        <span>Lift coefficient</span><span>{n(body?.cl)}{body?.clSwing ? ` ± ${n(body.clSwing, 2)}` : ''}</span>
        <span>Drag coefficient</span><span>{n(body?.cd)}</span>
        {body?.shedding && <><span title="How often a vortex leaves each side">Vortex shedding</span><span>{n(body.shedding.frequency, 3)} Hz</span>
          <span title="Shedding frequency times the height across the stream, over the speed">Strouhal number</span><span>{n(body.shedding.strouhal, 3)}</span></>}
        <span>Reynolds number</span><span>{body ? big(body.reynolds) : '–'}</span>
        {body && body.simulated < body.reynolds * 0.98 && <><span>Simulated at</span><span>{big(body.simulated)}</span></>}
        <span>Coefficients based on</span><span>{body ? `${body.refIs} ${f(body.ref, units.length)} ${units.length}` : '–'}</span>
      </div>
      <ForceHistory index={index} stats={stats} />
      {notes.length > 0 && <div className="checks">{notes.map((t, i) => <div key={i} className="msg">{t}</div>)}</div>}
    </>
  );
}

export function FlowInspector({ doc, units }: { doc: FlowDoc; units: FlowUnits }) {
  const { selection, select } = useFlowUi();
  const { commit, live } = useFlow.getState();
  const stats = useFlowSim((s) => s.stats);
  const shape = shapeById(doc, selection);
  const theory = useAirfoilTheory(doc, shape);
  const touching = useMemo(() => overlaps(doc), [doc]);
  const u = units;

  if (shape) {
    const set = <T extends Shape>(p: Partial<T>) => commit((d) => patchShape<T>(d, shape.id, p));
    const index = doc.shapes.indexOf(shape);
    const len = (label: string, value: number, change: (v: number) => void) => <><label>{label}</label><NumField label={label} value={value} dim="length" unit={u.length} above={0} onChange={change} /></>;
    return (
      <>
        <PanelHead title={shape.name} note={kindLabel(shape)} />
        <div className="props">
          <label>Name</label><TextField label="Name" value={shape.name} onChange={(name) => set({ name })} />
          {shape.kind === 'ellipse' && <>{len('Width', shape.width, (width) => set<EllipseShape>(shape.width === shape.height ? { width, height: width } : { width }))}{len('Height', shape.height, (height) => set<EllipseShape>({ height }))}</>}
          {shape.kind === 'rect' && <>{len('Width', shape.width, (width) => set<RectShape>({ width }))}{len('Height', shape.height, (height) => set<RectShape>({ height }))}</>}
          {shape.kind === 'airfoil' && <>
            <label title="A NACA four- or five-digit section, such as 0012, 2412, 4415 or 23012">NACA section</label>
            <TextField label="NACA section" value={shape.code} onChange={(raw) => {
              const code = raw.replace(/naca|[\s-]/gi, '');
              if (!nacaUnit(code)) { notify(`"${raw}" is not a NACA four- or five-digit section this covers. Try 0012, 2412, 4415 or 23012.`); return; }
              set<AirfoilShape>({ code, ...(shape.name === `NACA ${shape.code}` ? { name: `NACA ${code}` } : {}) });
            }} />
            {len('Chord', shape.chord, (chord) => set<AirfoilShape>({ chord }))}
          </>}
          {shape.kind === 'outline' && <>
            {len(shape.airfoil ? 'Chord' : 'Longest side', shape.size, (size) => set<OutlineShape>({ size }))}
            <label title="Wing sections have forces referred to their chord and get airfoil theory. The nose must be at the left.">Treat as</label>
            <Segmented value={shape.airfoil ? 'wing' : 'body'} options={[{ value: 'body', label: 'Body' }, { value: 'wing', label: 'Wing section' }]} onChange={(v) => set<OutlineShape>({ airfoil: v === 'wing' })} />
            {!shape.airfoil && <><label title="Run a smooth curve through the corners">Corners</label>
              <Segmented value={shape.smooth ? 'round' : 'sharp'} options={[{ value: 'sharp', label: 'Sharp' }, { value: 'round', label: 'Rounded' }]} onChange={(v) => set<OutlineShape>({ smooth: v === 'round' })} /></>}
          </>}
          <label title="Distance from the inlet to the middle of the shape">From the inlet</label><NumField label="From the inlet" value={shape.x} dim="length" unit={u.length} min={0} onChange={(x) => set({ x: Math.min(doc.length, x) })} />
          <label title="Height of the middle of the shape above the tunnel floor">Above the floor</label><NumField label="Above the floor" value={shape.y} dim="length" unit={u.length} min={0} onChange={(y) => set({ y: Math.min(doc.height, y) })} />
          <label title="Positive lifts the end facing the stream">{isAirfoil(shape) ? 'Angle of attack' : 'Turned by'}</label><NumField label="Angle" value={shape.angle * RAD} dim="angle" unit="°" onChange={(a) => set({ angle: Math.round((a / RAD) * 1e6) / 1e6 })} />
          <Slide label="Angle slider" value={shape.angle} min={isAirfoil(shape) ? -30 : -90} max={isAirfoil(shape) ? 30 : 90} step={0.5} onChange={(angle) => live((d) => patchShape(d, shape.id, { angle }))} />
          <SpeedRows doc={doc} unit={u.speed} />
          <div className="row-actions">
            <button onClick={() => { const made = duplicateShape(doc, shape.id); if (made) { commit(() => made.doc); select(made.id); } }}>Duplicate</button>
            <button className="danger" onClick={() => { commit((d) => removeShape(d, shape.id)); select(null); }}>Delete</button>
          </div>
        </div>
        <SimBlock doc={doc} shape={shape} body={stats.bodies.find((b) => b.id === shape.id)} stats={stats} index={index} units={u} touching={touching.get(shape.id)} />
        <SweepBlock doc={doc} shape={shape} theory={theory} />
        {theory && <TheoryBlock doc={doc} shape={shape} result={theory} units={u} />}
      </>
    );
  }

  const fluid = FLOW_FLUIDS.find((x) => x.id === doc.fluidId);
  const s = stats.setup;
  return (
    <>
      <PanelHead title={doc.name} note="2D flow" />
      <div className="props">
        <label>Name</label><TextField label="Name" value={doc.name} onChange={(name) => commit((d) => ({ ...d, name }))} />
        <label>Fluid</label><SelectField label="Fluid" value={fluid ? doc.fluidId : 'custom'} options={fluidOptions} onChange={(id) => { const x = FLOW_FLUIDS.find((k) => k.id === id); commit((d) => (x ? { ...d, fluidId: id, density: x.density, viscosity: x.viscosity } : { ...d, fluidId: 'custom' })); }} />
        <label>Density</label><NumField label="Density" value={doc.density} dim="density" unit="kg/m³" above={0} onChange={(density) => commit((d) => ({ ...d, density, fluidId: 'custom' }))} />
        <label>Viscosity</label><NumField label="Viscosity" value={doc.viscosity} dim="viscosity" unit="mPa·s" above={0} onChange={(viscosity) => commit((d) => ({ ...d, viscosity, fluidId: 'custom' }))} />
        <SpeedRows doc={doc} unit={u.speed} />
        <span className="hintline">Tunnel</span>
        <label>Length</label><NumField label="Tunnel length" value={doc.length} dim="length" unit={u.length} above={0} onChange={(length) => { commit((d) => ({ ...d, length: Math.min(length, d.height * 12) })); useFlowUi.getState().set({ camera: null }); }} />
        <label>Height</label><NumField label="Tunnel height" value={doc.height} dim="length" unit={u.length} above={0} onChange={(height) => { commit((d) => ({ ...d, height: Math.max(height, d.length / 12) })); useFlowUi.getState().set({ camera: null }); }} />
        <label title="Open stream: the top and bottom let the flow slide, as in open air. Solid walls: the fluid sticks to them, as in a duct.">Top and bottom</label>
        <Segmented value={doc.walls} options={WALLS} onChange={(walls) => commit((d) => ({ ...d, walls }))} />
        <label title="How finely the tunnel is divided. Finer resolves a higher Reynolds number and takes longer to settle. Extra and Max are meant for a graphics card, and Ultra runs on nothing else.">Detail</label>
        <SelectField label="Detail" value={doc.detail} options={DETAILS} onChange={(detail) => commit((d) => ({ ...d, detail }))} />
      </div>
      {tooFast(doc) && <div className="checks"><div className="msg">{tooFast(doc)}</div></div>}
      {stats.engine === 'cpu' && DETAIL[doc.detail].cells > 640 && DETAIL[doc.detail].cells <= PROCESSOR_CELLS && <div className="checks"><div className="msg note">This much detail is meant for a graphics card. On the processor alone it runs, but takes minutes to settle.</div></div>}
      <PanelHead title="Results" note={stats.state === 'averaging' ? `mean of the last ${n(stats.window, 2)} s` : stats.state === 'settling' ? `settling, ${Math.round(stats.settled * 100)} %` : ''} />
      <div className="checks">
        {stats.state === 'failed' && <div className="msg bad">{stats.error}</div>}
        {doc.shapes.length === 0 && <div className="msg note">Lift and drag appear here once there is a shape in the tunnel.</div>}
        {doc.shapes.map((sh) => {
          const b = stats.bodies.find((x) => x.id === sh.id);
          return (
            <button key={sh.id} className="chk-pick flow-row" onClick={() => select(sh.id)} title="Show this shape">
              <span className="who"><Icon name={ICON[sh.kind]} />{sh.name}</span>
              <span className="v">lift {b?.lift != null ? `${f(b.lift, u.force)} ${u.force}` : '–'}</span>
              <span className="sub">Re {big(reynolds(doc, sh))}</span>
              <span className="v">drag {b?.drag != null ? `${f(b.drag, u.force)} ${u.force}` : '–'}</span>
            </button>
          );
        })}
      </div>
      {s && <div className="kv">
        <span>Grid</span><span>{s.nx} × {s.ny} cells of {f(s.dx, u.small)} {u.small}</span>
        <span>Time step</span><span>{n(s.dt * 1e6, 3)} µs</span>
        <span>Simulated so far</span><span>{n(stats.time, 3)} s</span>
        <span>Tunnel height filled</span><span>{Math.round(s.blockage * 100)} %</span>
      </div>}
      <div className="checks"><div className="msg note">A two-dimensional flow: forces are for each metre of span of a long, uniform shape. Lattice Boltzmann method with a sub-grid turbulence model.</div></div>
    </>
  );
}
