import { formatNumber, fromSI, type UnitSystemId } from '@tbx/core';
import { draftingSheet, sheetArea } from '../../export/sheet';
import { solve, type SolverEngine } from '../../solver';
import { fitLayout, linkRows, nodeRows, PipeDrawing, type PipeUnits } from './PipeDrawing';
import { analyse, FLUIDS, solverInput, type PipeFormat, type PipesAnalysis, type PipesDoc, type PipeSolution } from './model';

export const pipesUnits = (system: UnitSystemId): PipeUnits => (system === 'metric'
  ? { length: 'm', diameter: 'mm', flow: 'L/s', pressure: 'bar', velocity: 'm/s', head: 'm', power: 'kW' }
  : { length: 'ft', diameter: 'in', flow: 'gpm', pressure: 'psi', velocity: 'ft/s', head: 'ft', power: 'hp' });

export const pipeFormat = (u: PipeUnits): PipeFormat => {
  const f = (unit: string) => (si: number) => `${formatNumber(fromSI(si, unit), 3)} ${unit}`;
  return { flow: f(u.flow), pressure: f(u.pressure), velocity: f(u.velocity), head: f(u.head) };
};

export interface Solved { solution: PipeSolution | null; error?: string; engine?: SolverEngine; ms: number }

/** Run the network through the Rust solver. An empty network is simply not solved. */
export async function solvePipes(doc: PipesDoc): Promise<Solved> {
  if (!doc.nodes.length) return { solution: null, ms: 0 };
  const t0 = performance.now();
  try {
    const { result, engine } = await solve<PipeSolution>('pipes', solverInput(doc));
    return { solution: result, engine, ms: performance.now() - t0 };
  } catch (e) {
    return { solution: null, error: (e as Error).message, ms: performance.now() - t0 };
  }
}

export const fluidName = (doc: PipesDoc) => FLUIDS.find((x) => x.id === doc.fluidId)?.name ?? `Fluid, ${formatNumber(doc.density, 4)} kg/m³`;

const TABLE_W = 336, ROW = 15;

function Table({ x, y, title, head, cols, rows, more }: { x: number; y: number; title: string; head: string[]; cols: { at: number; end?: boolean }[]; rows: string[][]; more: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <text className="p-tt" x={0} y={0}>{title}</text>
      {head.map((h, i) => <text key={h} className="p-th" x={cols[i].at} y={16} textAnchor={cols[i].end ? 'end' : 'start'}>{h}</text>)}
      <line className="p-rule" x1={0} y1={21} x2={TABLE_W} y2={21} />
      {rows.map((r, j) => r.map((c, i) => <text key={`${j}-${i}`} className="p-td" x={cols[i].at} y={34 + j * ROW} textAnchor={cols[i].end ? 'end' : 'start'}>{c}</text>))}
      {more > 0 && <text className="p-th" x={0} y={34 + rows.length * ROW}>and {more} more, listed in the results file</text>}
    </g>
  );
}

/** Drafting-sheet SVG: the schematic with solved flows and pressures, and tables of both. */
export function pipesFigure(doc: PipesDoc, units: PipeUnits, analysis: PipesAnalysis): string {
  const a = sheetArea(), u = units;
  const lay = fitLayout(doc, a.w - TABLE_W - 30, a.h, { l: 84, r: 120, t: 60, b: 56 }, 60);
  const links = linkRows(doc, analysis, u), nodes = nodeRows(doc, analysis, u);
  // share the height between the two tables
  const space = Math.floor((a.h - 110) / ROW), nLinks = Math.min(links.length, Math.max(6, space - Math.min(nodes.length, Math.floor(space / 2)))), nNodes = Math.min(nodes.length, space - nLinks);
  const tx = a.w - TABLE_W - 14;
  const q = (si: number | null, unit: string) => (si === null ? '–' : `${formatNumber(fromSI(si, unit), 3)} ${unit}`);
  return draftingSheet(
    <>
      <PipeDrawing doc={doc} analysis={analysis} lay={lay} units={u} bounds={{ x: 0, y: 0, w: a.w - TABLE_W - 30, h: a.h }} charWidth={5.1} />
      <line className="p-rule" x1={tx - 16} y1={0} x2={tx - 16} y2={a.h} />
      <Table x={tx} y={24} title="Pipes, valves and pumps" head={['', 'Bore', `Length, ${u.length}`, `Flow, ${u.flow}`, `Vel., ${u.velocity}`, `Head lost, ${u.head}`]}
        cols={[{ at: 0 }, { at: 50 }, { at: 168, end: true }, { at: 224, end: true }, { at: 280, end: true }, { at: TABLE_W, end: true }]} rows={links.slice(0, nLinks)} more={links.length - nLinks} />
      <Table x={tx} y={24 + 56 + nLinks * ROW + (links.length > nLinks ? ROW : 0)} title="Points" head={['', '', `Elev., ${u.length}`, `Head, ${u.head}`, `Press., ${u.pressure}`]}
        cols={[{ at: 0 }, { at: 96 }, { at: 224, end: true }, { at: 280, end: true }, { at: TABLE_W, end: true }]} rows={nodes.slice(0, nNodes)} more={nodes.length - nNodes} />
    </>,
    [
      { k: 'Project', v: doc.name, flex: 2 },
      { k: 'Fluid', v: fluidName(doc), flex: 1.5 },
      { k: 'Flow supplied', v: analysis.solved ? q(analysis.supply, u.flow) : '–', flex: 1 },
      { k: 'Highest velocity', v: analysis.solved ? q(analysis.maxVelocity, u.velocity) : '–', flex: 1 },
      { k: 'Lowest pressure', v: q(analysis.minPressure, u.pressure), flex: 1 },
      { k: 'Date', v: new Date().toISOString().slice(0, 10), flex: 0.9 },
    ],
  );
}

/** Solve, then draw: for exports made away from the open tool. */
export async function pipesFigureOf(doc: PipesDoc, system: UnitSystemId): Promise<string> {
  const units = pipesUnits(system), s = await solvePipes(doc);
  return pipesFigure(doc, units, analyse(doc, s.solution, s.error, pipeFormat(units)));
}
