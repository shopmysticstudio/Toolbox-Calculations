import { formatNumber, fromSI, type UnitSystemId } from '@tbx/core';
import { draftingSheet, sheetArea } from '../../export/sheet';
import { fitFlow, FlowDrawing, flowLayout, type FlowUnits } from './FlowDrawing';
import { FLOW_FLUIDS, isAirfoil, reynoldsText, type FieldView, type FlowDoc } from './model';
import { CP_RANGE, drawTunnel, PAPER, SPEED_TOP, streamlines } from './render';
import { bodyScale, FlowRunner, type FlowStats } from './runner';
import { airfoilTheory, type TheoryResult } from './theory';

export const flowUnits = (system: UnitSystemId): FlowUnits => (system === 'metric'
  ? { length: 'm', small: 'mm', speed: 'm/s', force: 'N/m', pressure: 'Pa' }
  : { length: 'ft', small: 'in', speed: 'ft/s', force: 'lbf/ft', pressure: 'psi' });

export const flowFluidName = (doc: FlowDoc) => FLOW_FLUIDS.find((x) => x.id === doc.fluidId)?.name ?? `Fluid, ${formatNumber(doc.density, 4)} kg/m³`;

/** The flow as it stands, ready to put on paper. */
export interface FlowSnapshot {
  field: Exclude<FieldView, 'none'>;
  /** The coloured field as a PNG data URL */
  image: string;
  /** Streamlines in tunnel coordinates */
  lines: [number, number][][];
  stats: FlowStats;
}

export async function snapshot(runner: FlowRunner, view: FieldView): Promise<FlowSnapshot | null> {
  const engine = await runner.fields();
  if (!engine || !runner.setup) return null;
  const { nx, ny } = engine.grid, dx = runner.setup.dx;
  const field = view === 'none' ? 'speed' : view, stats = runner.stats();
  const canvas = document.createElement('canvas');
  // twice the grid, so the picture stays smooth when the sheet is enlarged
  canvas.width = 2 * nx; canvas.height = 2 * ny;
  drawTunnel(canvas.getContext('2d')!, engine, { field, palette: PAPER, x: 0, y: 0, w: 2 * nx, h: 2 * ny, stream: runner.setup.latticeSpeed, scaleCells: bodyScale(runner) });
  return { field, image: canvas.toDataURL('image/png'), lines: streamlines(engine, Math.max(10, Math.min(30, Math.round(ny / 9)))).map((l) => l.map(([x, y]): [number, number] => [x * dx, y * dx])), stats };
}

const TABLE_W = 330, ROW = 15;
const num = (v: number | null | undefined, sig = 3) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : formatNumber(v, sig));
const big = reynoldsText;

/** One row for each shape: what the results table, the report and the CSV all show. */
export function forceRows(doc: FlowDoc, stats: FlowStats, u: FlowUnits): string[][] {
  return doc.shapes.map((s) => {
    const b = stats.bodies.find((x) => x.id === s.id);
    return [s.name, b ? big(b.simulated) : '–', b?.lift != null ? num(fromSI(b.lift, u.force)) : '–', b?.drag != null ? num(fromSI(b.drag, u.force)) : '–', num(b?.cl), num(b?.cd)];
  });
}
/** Says so when the simulation runs at a lower Reynolds number than the real stream. */
export function reynoldsNote(doc: FlowDoc, stats: FlowStats | null): string | null {
  if (!stats?.setup || stats.setup.viscosityFactor <= 1.02 || !stats.bodies.length) return null;
  const top = stats.bodies.reduce((m, b) => (b.reynolds > m.reynolds ? b : m));
  return `Reynolds ${big(top.simulated)}, the most this grid resolves (real stream: ${big(top.reynolds)})`;
}
export function theoryRows(doc: FlowDoc, theory: Map<string, TheoryResult>): string[][] {
  return doc.shapes.filter((s) => theory.get(s.id)?.at).map((s) => { const p = theory.get(s.id)!.at!; return [s.name, `${num(s.angle, 3)}°`, num(p.cl), num(p.cd), p.cd ? num(p.cl / p.cd) : '–', num(p.cm)]; });
}

function Table({ x, y, title, head, cols, rows }: { x: number; y: number; title: string; head: string[]; cols: { at: number; end?: boolean }[]; rows: string[][] }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <text className="p-tt" x={0} y={0}>{title}</text>
      {head.map((h, i) => <text key={i} className="p-th" x={cols[i].at} y={16} textAnchor={cols[i].end ? 'end' : 'start'}>{h}</text>)}
      <line className="p-rule" x1={0} y1={21} x2={TABLE_W} y2={21} />
      {rows.map((r, j) => r.map((c, i) => <text key={`${j}-${i}`} className="p-td" x={cols[i].at} y={34 + j * ROW} textAnchor={cols[i].end ? 'end' : 'start'}>{c}</text>))}
    </g>
  );
}

/** Drafting-sheet SVG: the tunnel with the flow field and streamlines, and tables of the forces. */
export function flowFigure(doc: FlowDoc, units: FlowUnits, snap: FlowSnapshot | null, theory: Map<string, TheoryResult>): string {
  const a = sheetArea(), u = units;
  const drawW = a.w - TABLE_W - 30;
  const lay = flowLayout(fitFlow(doc, drawW, a.h, { l: 74, r: 30, t: 44, b: 76 }));
  const stats = snap?.stats ?? null;
  const x0 = lay.sx(0), y0 = lay.sy(doc.height), w = doc.length * lay.k, h = doc.height * lay.k;
  const q = (si: number, unit: string, sig = 3) => `${formatNumber(fromSI(si, unit), sig)} ${unit}`;
  const forces = stats ? forceRows(doc, stats, u).slice(0, 12) : [], theories = theoryRows(doc, theory).slice(0, 8);
  const tx = a.w - TABLE_W - 14, pressure = 0.5 * doc.density * doc.speed ** 2;
  const stream: [string, string][] = [
    ['Fluid', flowFluidName(doc)], ['Stream speed', q(doc.speed, u.speed)], ['Density', `${formatNumber(doc.density, 4)} kg/m³`], ['Viscosity', `${formatNumber(doc.viscosity * 1000, 4)} mPa·s`],
    ['Tunnel', `${q(doc.length, u.length)} long, ${q(doc.height, u.length)} high, ${doc.walls === 'slip' ? 'open stream' : 'solid walls'}`],
    ...(stats?.setup ? [['Grid', `${stats.setup.nx} × ${stats.setup.ny} cells; ${num(stats.time, 3)} s simulated`] as [string, string]] : []),
  ];
  const capped = reynoldsNote(doc, stats);
  const legendY = y0 + h + 30, stops = snap?.field === 'speed' ? PAPER.speed : PAPER.diverging;
  let ty = 24;
  const at = (rows: number) => { const y = ty; ty += 56 + rows * ROW; return y; };
  return draftingSheet(
    <>
      {snap && <image href={snap.image} x={x0} y={y0} width={w} height={h} preserveAspectRatio="none" />}
      {snap && <g className="f-stream">{snap.lines.map((l, i) => <path key={i} d={`M${l.map(([x, y]) => `${lay.sx(x).toFixed(1)} ${lay.sy(y).toFixed(1)}`).join('L')}`} />)}</g>}
      <FlowDrawing doc={doc} lay={lay} units={u} stats={stats} />
      {snap && <g transform={`translate(${x0} ${legendY})`}>
        <defs><linearGradient id="f-ramp">{stops.map(([t, c]) => <stop key={t} offset={t} stopColor={c} />)}</linearGradient></defs>
        <text className="p-th" x={0} y={-5}>{snap.field === 'speed' ? 'Speed' : snap.field === 'pressure' ? 'Pressure against the stream' : 'Vorticity'}</text>
        <rect x={0} y={0} width={180} height={8} fill="url(#f-ramp)" className="f-ramp" />
        <text className="p-td" x={0} y={21}>{snap.field === 'speed' ? '0' : snap.field === 'pressure' ? `−${q(pressure * CP_RANGE, u.pressure)}` : 'clockwise'}</text>
        <text className="p-td" x={180} y={21} textAnchor="end">{snap.field === 'speed' ? q(doc.speed * SPEED_TOP, u.speed) : snap.field === 'pressure' ? `+${q(pressure * CP_RANGE, u.pressure)}` : 'anticlockwise'}</text>
        <text className="p-th" x={200} y={8}>Lines follow the flow at the moment shown.</text>
      </g>}
      {!snap && <text className="p-th" x={x0} y={y0 + h + 22}>The flow has not been simulated for this sheet.</text>}
      <line className="p-rule" x1={tx - 16} y1={0} x2={tx - 16} y2={a.h} />
      <Table x={tx} y={at(stream.length)} title="Stream and tunnel" head={['', '']} cols={[{ at: 0 }, { at: 92 }]} rows={stream} />
      <Table x={tx} y={at(forces.length)} title="Forces from the simulation, per unit of span" head={['', 'Reynolds', `Lift, ${u.force}`, `Drag, ${u.force}`, 'Cl', 'Cd']}
        cols={[{ at: 0 }, { at: 150, end: true }, { at: 204, end: true }, { at: 256, end: true }, { at: 294, end: true }, { at: TABLE_W, end: true }]} rows={forces} />
      {theories.length > 0 && <Table x={tx} y={at(theories.length)} title="Airfoil theory, at the real Reynolds number" head={['', 'Angle', 'Cl', 'Cd', 'Lift/drag', 'Cm']}
        cols={[{ at: 0 }, { at: 150, end: true }, { at: 196, end: true }, { at: 246, end: true }, { at: 294, end: true }, { at: TABLE_W, end: true }]} rows={theories} />}
      <text className="p-th" x={tx} y={ty - 14}>Two-dimensional flow; coefficients on chord (wing sections)</text>
      <text className="p-th" x={tx} y={ty - 2}>or on height across the stream (other shapes).</text>
      {capped && <text className="p-th" x={tx} y={ty + 14}>Simulated at {capped}.</text>}
    </>,
    [
      { k: 'Project', v: doc.name, flex: 2 },
      { k: 'Fluid', v: flowFluidName(doc), flex: 1.5 },
      { k: 'Stream speed', v: q(doc.speed, u.speed), flex: 1 },
      { k: 'Shapes', v: String(doc.shapes.length), flex: 0.6 },
      { k: 'Date', v: new Date().toISOString().slice(0, 10), flex: 0.9 },
    ],
  );
}

/** Theory for every wing section in the study. */
export async function theoryFor(doc: FlowDoc): Promise<Map<string, TheoryResult>> {
  const out = new Map<string, TheoryResult>();
  await Promise.all(doc.shapes.filter(isAirfoil).map(async (s) => { out.set(s.id, await airfoilTheory(doc, s)); }));
  return out;
}

/**
 * Simulate away from the open tool, on a coarse grid, until the forces have had time to
 * settle or `seconds` of computing have gone by; then draw the sheet.
 */
export async function flowFigureOf(doc: FlowDoc, system: UnitSystemId, seconds = 8): Promise<string> {
  const units = flowUnits(system), theory = await theoryFor(doc);
  if (!doc.shapes.length) return flowFigure(doc, units, null, theory);
  const runner = new FlowRunner(256);
  try {
    await runner.restart(doc);
    const stop = performance.now() + seconds * 1000;
    const enough = () => !runner.ready || runner.time >= (runner.setup?.settleTime ?? 0) + (2.5 * doc.length) / doc.speed;
    while (!enough() && performance.now() < stop) {
      runner.tick(40);
      await new Promise((r) => setTimeout(r, 0)); // let the window breathe
    }
    return flowFigure(doc, units, await snapshot(runner, 'speed'), theory);
  } finally {
    runner.dispose();
  }
}
