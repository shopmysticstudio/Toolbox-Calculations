import { useEffect, useMemo, useRef, useState } from 'react';
import { formatNumber, fromSI } from '@tbx/core';
import { Shell, ToolButton, type MenuItem } from '../../design/Shell';
import { PanelHead } from '../../design/ui';
import { Icon } from '../../design/icons';
import { useSettings } from '../../state/settings';
import { activeItem, useWorkspace } from '../../state/workspace';
import { safeName, saveBlob, saveText, svgToPng } from '../../export/files';
import { SHEET } from '../../export/sheet';
import { printReport, type ReportTable } from '../../export/report';
import { fluidName, pipeFormat, pipesFigure, pipesUnits, solvePipes, type Solved } from './figure';
import { linkRows, nodeRows, type PipeUnits } from './PipeDrawing';
import { PipesCanvas } from './PipesCanvas';
import { PipesChecksPanel, PipesInspector, PipesTree } from './PipesPanels';
import { analyse, removePart, solverInput, usePipes, usePipesUi, type PipesAnalysis, type PipesDoc, type PipesToolId } from './model';

const TOOLS: { id: PipesToolId; icon: string; label: string; group: number; title: string }[] = [
  { id: 'select', icon: 'select', label: 'Select', group: 0, title: 'Select and drag points. Drag empty space to pan, scroll to zoom.' },
  { id: 'tank', icon: 'tank', label: 'Tank', group: 1, title: 'Click to place a tank: a free surface at a set level' },
  { id: 'boundary', icon: 'boundary', label: 'Pressure pt', group: 1, title: 'Click to place a point held at a set pressure: a mains connection, or an open outlet at zero' },
  { id: 'junction', icon: 'junction', label: 'Junction', group: 1, title: 'Click to place a junction, or click a pipe to cut it in two. A junction can draw flow off.' },
  { id: 'pipe', icon: 'pipe', label: 'Pipe', group: 2, title: 'Click from point to point to draw pipes. Press Esc to stop.' },
  { id: 'pump', icon: 'pump', label: 'Pump', group: 2, title: 'Click a pipe to put a pump in it, or click two points to join them with one' },
  { id: 'valve', icon: 'valve', label: 'Valve', group: 2, title: 'Click a pipe to put a valve in it, or click two points to join them with one' },
];

/** Solve the open network whenever something the solver cares about changes. */
function useSolution(doc: PipesDoc): Solved {
  const [state, setState] = useState<Solved>({ solution: null, ms: 0 });
  // names and, for typed lengths, positions do not change the answer: compare what the solver is given
  const key = useMemo(() => JSON.stringify(solverInput(doc)), [doc]);
  const latest = useRef(doc); latest.current = doc;
  const run = useRef(0);
  useEffect(() => {
    const mine = ++run.current;
    void solvePipes(latest.current).then((s) => { if (mine === run.current) setState(s); });
  }, [key]);
  return state;
}

export default function PipesTool() {
  const { doc, past, future, undo, redo, commit } = usePipes();
  const { selection, tool, pending: pendingId, setTool, select } = usePipesUi();
  const pending = doc.nodes.some((n) => n.id === pendingId);
  const system = useSettings((s) => s.system);
  const notes = useWorkspace((w) => activeItem(w)?.notes ?? '');
  const units = useMemo(() => pipesUnits(system), [system]);
  const solved = useSolution(doc);
  const analysis = useMemo(() => analyse(doc, solved.solution, solved.error, pipeFormat(units)), [doc, solved, units]);
  const snap = system === 'metric' ? 0.25 : 0.1524;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, select, textarea');
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (typing) return;
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selection) { commit((d) => removePart(d, selection)); select(null); }
      else if (e.key === 'Escape') { if (tool !== 'select') setTool('select'); else select(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, tool, undo, redo, commit, select, setTool]);

  const name = safeName(doc.name);
  const figure = () => pipesFigure(doc, units, analysis);
  const exportSvg = () => saveText(figure(), `${name}.svg`, 'image/svg+xml');
  const exportCsv = () => {
    const csv = (rows: string[][]) => rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const u = units;
    saveText('﻿' + csv([['Part', 'Bore', `Length, ${u.length}`, `Flow, ${u.flow}`, `Velocity, ${u.velocity}`, `Head lost or added, ${u.head}`], ...linkRows(doc, analysis, u)])
      + '\r\n\r\n' + csv([['Point', 'Kind', `Elevation, ${u.length}`, `Head, ${u.head}`, `Pressure, ${u.pressure}`], ...nodeRows(doc, analysis, u)]), `${name}-results.csv`, 'text/csv');
  };
  const report = () => printReport(pipesReport(doc, analysis, units, notes, figure()));
  const fileMenu: MenuItem[] = [
    { label: 'Export drawing sheet (SVG)', run: exportSvg, separatorBefore: true },
    { label: 'Export drawing sheet (PNG)', run: async () => saveBlob(await svgToPng(figure(), SHEET.W, SHEET.H, 2), `${name}.png`) },
    { label: 'Export results table (CSV)', run: exportCsv },
    { label: 'Print report or save as PDF…', run: report },
  ];
  const group = (g: number) => TOOLS.filter((t) => t.group === g).map((t) => <ToolButton key={t.id} icon={t.icon} label={t.label} title={t.title} active={tool === t.id} onClick={() => setTool(t.id)} />);
  const hint = tool === 'select' ? 'Drag a point to move it; hold Alt to move off the grid. Click a part to see and change its numbers.'
    : pending ? (tool === 'pipe' ? 'Click the next point. Esc or a second click on the last point ends the run.' : 'Click the point it delivers to.')
    : TOOLS.find((t) => t.id === tool)?.title;
  const q = (si: number, unit: string) => `${formatNumber(fromSI(si, unit), 3)} ${unit}`;
  const power = [...analysis.pumps.values()].reduce((s, d) => s + d.shaftPower, 0);

  return (
    <Shell
      fileMenu={fileMenu}
      ribbon={<>
        <div className="grp">{group(0)}<ToolButton icon="undo" label="Undo" disabled={!past.length} onClick={undo} /><ToolButton icon="redo" label="Redo" disabled={!future.length} onClick={redo} /></div>
        <div className="grp">{group(1)}</div>
        <div className="grp">{group(2)}</div>
        <div className="grp"><ToolButton icon="trash" label="Delete" disabled={!selection} onClick={() => { if (selection) { commit((d) => removePart(d, selection)); select(null); } }} /></div>
        <div className="grp end">
          <button className="btn-plain" onClick={report}><Icon name="report" />Report</button>
          <button className="btn-go" onClick={exportSvg}><Icon name="export" />Export drawing</button>
        </div>
      </>}
      left={<><PanelHead title="Model" note={`${doc.nodes.length + doc.links.length} parts`} /><PipesTree doc={doc} analysis={analysis} units={units} /></>}
      viewLabel="Network"
      hint={hint}
      viewport={<PipesCanvas analysis={analysis} units={units} snap={snap} />}
      right={<><PipesInspector doc={doc} analysis={analysis} units={units} />{!selection && <PipesChecksPanel doc={doc} analysis={analysis} units={units} />}</>}
      status={<>
        <span>Flow supplied <span className="num">{analysis.solved ? q(analysis.supply, units.flow) : '–'}</span></span>
        {analysis.pumps.size > 0 && <span>Pump power <span className="num">{q(power, units.power)}</span></span>}
        <span className="right">
          {analysis.checks.length > 0 && <span className={analysis.overall === 'fail' ? 'badc' : analysis.overall === 'pass' ? 'okc' : ''}>{analysis.overall === 'fail' ? `${analysis.failing} ${analysis.failing === 1 ? 'check fails' : 'checks fail'}` : analysis.overall === 'low' ? 'Passes, with points to look at' : 'All checks pass'}</span>}
          {solved.solution && <span className="okc" title={`Solved by the Rust solver in ${solved.solution.iterations} rounds`}>Solved in {solved.ms < 1 ? '<1' : Math.round(solved.ms)} ms, {solved.engine === 'native' ? 'native' : 'WebAssembly'} solver</span>}
        </span>
      </>}
    />
  );
}

function pipesReport(doc: PipesDoc, an: PipesAnalysis, u: PipeUnits, notes: string, figureSvg: string) {
  const q = (si: number, unit: string, sig = 3) => `${formatNumber(fromSI(si, unit), sig)} ${unit}`;
  const verdict = { pass: 'passes', low: 'look again', fail: 'does not pass' } as const;
  const tables: ReportTable[] = [
    { title: 'Fluid and limits', rows: [
      ['Fluid', fluidName(doc)], ['Density', `${formatNumber(doc.density, 4)} kg/m³`], ['Viscosity', `${formatNumber(doc.viscosity * 1000, 4)} mPa·s`],
      ['Vapour pressure', `${formatNumber(doc.vapourPressure / 1000, 3)} kPa absolute`], ['Highest velocity allowed', q(doc.maxVelocity, u.velocity)], ['Lowest pressure allowed', q(doc.minPressure, u.pressure)],
    ] },
    { title: 'Pipes, valves and pumps', rows: linkRows(doc, an, u).map((r): [string, string] => [r[0], [r[1], r[2] && `${r[2]} ${u.length} long`, /\d/.test(r[3]) ? `${r[3]} ${u.flow}` : r[3], r[4] && `${r[4]} ${u.velocity}`, r[5] && `${r[5]} ${u.head} head`].filter(Boolean).join(', ')]) },
    { title: 'Points', rows: nodeRows(doc, an, u).map((r): [string, string] => [r[0], [r[1], `elevation ${r[2]} ${u.length}`, r[3] && `head ${r[3]} ${u.head}`, /\d/.test(r[4]) ? `${r[4]} ${u.pressure}` : r[4]].filter(Boolean).join(', ')]) },
  ];
  if (an.pumps.size) tables.push({ title: 'Pumps', rows: doc.links.filter((l) => l.type === 'pump').map((l): [string, string] => {
    const d = an.pumps.get(l.id);
    return [l.name, d && l.open && d.flow > 0 ? `${q(d.flow, u.flow)} at ${q(d.head, u.head)}; ${q(d.hydraulicPower, u.power)} into the fluid, ${q(d.shaftPower, u.power)} at the shaft${d.npshAvailable !== null ? `; suction head available ${q(d.npshAvailable, u.head)}` : ''}` : 'not delivering'];
  }) });
  tables.push({ title: 'Checks', rows: an.checks.map((c): [string, string] => [c.name, `${c.value}${c.sub ? `, ${c.sub}` : ''} (${verdict[c.verdict]})`]) });
  return {
    title: doc.name, subtitle: `Pipe network calculation, ${new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}`, notes, figureSvg, tables,
    footnote: 'Steady flow of an incompressible fluid. Friction by Darcy–Weisbach with the Colebrook friction factor (Hagen–Poiseuille below Reynolds 2000); fittings and valves by loss coefficients on the velocity head; pumps by a parabola through shutoff head and the design point. Flows and heads are solved together with the global gradient method. Pressures are gauge. For sizing and checking, not a substitute for a transient or code calculation.',
  };
}
