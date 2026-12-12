import { useEffect, useMemo } from 'react';
import { formatNumber, fromSI, materialById, SECTION_LABELS } from '@tbx/core';
import { Shell, ToolButton, type MenuItem } from '../../design/Shell';
import { PanelHead } from '../../design/ui';
import { Icon } from '../../design/icons';
import { useSettings } from '../../state/settings';
import { activeItem, useWorkspace } from '../../state/workspace';
import { safeName, saveBlob, saveText, svgToPng } from '../../export/files';
import { SHEET } from '../../export/sheet';
import { printReport, type ReportTable } from '../../export/report';
import { BeamCanvas } from './BeamCanvas';
import type { BeamUnits } from './BeamDrawing';
import { BeamChecksPanel, BeamInspector, BeamTree } from './BeamPanels';
import { beamFigure, beamUnits } from './figure';
import { analyse, describeItem, removeItem, useBeam, useBeamUi, type BeamAnalysis, type BeamDoc, type BeamToolId } from './model';

const TOOLS: { id: BeamToolId; icon: string; label: string; group: number; title: string }[] = [
  { id: 'select', icon: 'select', label: 'Select', group: 0, title: 'Select and drag supports and loads' },
  { id: 'pin', icon: 'pin', label: 'Pin', group: 1, title: 'Click the beam to add a pin support' },
  { id: 'roller', icon: 'rollerSupport', label: 'Roller', group: 1, title: 'Click the beam to add a roller support' },
  { id: 'fixed', icon: 'fixed', label: 'Fixed', group: 1, title: 'Click the beam to add a fixed support' },
  { id: 'spring', icon: 'spring', label: 'Spring', group: 1, title: 'Click the beam to add a spring support' },
  { id: 'point', icon: 'load', label: 'Point load', group: 2, title: 'Click the beam to add a point load' },
  { id: 'dist', icon: 'udl', label: 'Spread load', group: 2, title: 'Click the beam to add a distributed load' },
  { id: 'moment', icon: 'moment', label: 'Moment', group: 2, title: 'Click the beam to add a moment' },
];

export function BeamTool() {
  const { doc, past, future, undo, redo, commit } = useBeam();
  const notes = useWorkspace((w) => activeItem(w)?.notes ?? '');
  const { selection, tool, setTool, select } = useBeamUi();
  const system = useSettings((s) => s.system);
  const units: BeamUnits = useMemo(() => beamUnits(system), [system]);
  const analysis = useMemo(() => analyse(doc), [doc]);
  const snap = system === 'metric' ? (doc.length > 0.5 ? 0.01 : 0.001) : 0.0127;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, select, textarea');
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (typing) return;
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selection) { commit((d) => removeItem(d, selection)); select(null); }
      else if (e.key === 'Escape') { if (tool !== 'select') setTool('select'); else select(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, tool, undo, redo, commit, select, setTool]);

  const figure = () => beamFigure(doc, units, analysis);
  const exportSvg = () => saveText(figure(), `${safeName(doc.name)}.svg`, 'image/svg+xml');
  const exportPng = async () => saveBlob(await svgToPng(figure(), SHEET.W, SHEET.H, 2), `${safeName(doc.name)}.png`);
  const report = () => printReport(beamReport(doc, analysis, units, notes, figure()));
  const fileMenu: MenuItem[] = [
    { label: 'Export drawing sheet (SVG)', run: exportSvg, separatorBefore: true },
    { label: 'Export drawing sheet (PNG)', run: exportPng },
    { label: 'Print report or save as PDF…', run: report },
  ];

  const group = (g: number) => TOOLS.filter((t) => t.group === g).map((t) => (
    <ToolButton key={t.id} icon={t.icon} label={t.label} title={t.title} active={tool === t.id} onClick={() => setTool(t.id)} />));
  const c = analysis.checks;

  return (
    <Shell
      fileMenu={fileMenu}
      ribbon={<>
        <div className="grp">{group(0)}<ToolButton icon="undo" label="Undo" disabled={!past.length} onClick={undo} /><ToolButton icon="redo" label="Redo" disabled={!future.length} onClick={redo} /></div>
        <div className="grp">{group(1)}</div>
        <div className="grp">{group(2)}</div>
        <div className="grp"><ToolButton icon="trash" label="Delete" disabled={!selection} onClick={() => { if (selection) { commit((d) => removeItem(d, selection)); select(null); } }} /></div>
        <div className="grp end">
          <button className="btn-plain" onClick={report}><Icon name="report" />Report</button>
          <button className="btn-go" onClick={exportSvg}><Icon name="export" />Export drawing</button>
        </div>
      </>}
      left={<><PanelHead title="Model" note={`${doc.supports.length + doc.loads.length} items`} /><BeamTree doc={doc} unit={units.length} /></>}
      viewLabel="Setup and diagrams"
      hint={tool === 'select' ? 'Drag supports and loads along the beam. Hold Alt to move without snapping.' : TOOLS.find((t) => t.id === tool)?.title}
      viewport={<BeamCanvas analysis={analysis} units={units} snap={snap} />}
      right={<><BeamInspector doc={doc} analysis={analysis} units={units} /><BeamChecksPanel doc={doc} analysis={analysis} units={units} /></>}
      status={<>
        <span>Length <span className="num">{formatNumber(fromSI(doc.length, units.length), 5)} {units.length}</span></span>
        <span>Snap <span className="num">{formatNumber(fromSI(snap, units.length), 3)} {units.length}</span></span>
        <span className="right">
          {c && <span className={c.overall === 'fail' ? 'badc' : c.overall === 'pass' ? 'okc' : ''}>{c.overall === 'fail' ? 'Does not pass' : c.overall === 'low' ? 'Passes with low margin' : 'Passes'}</span>}
          <span className={analysis.error ? 'badc' : 'okc'}>{analysis.error ? 'Not solved' : `Solved in ${analysis.solveMs < 1 ? '<1' : Math.round(analysis.solveMs)} ms`}</span>
        </span>
      </>}
    />
  );
}

function beamReport(doc: BeamDoc, an: BeamAnalysis, u: BeamUnits, notes: string, figureSvg: string) {
  const f = (si: number, unit: string, sig = 4) => `${formatNumber(fromSI(si, unit), sig)} ${unit}`;
  const mat = materialById(doc.materialId);
  const r = an.result, c = an.checks;
  const tables: ReportTable[] = [
    { title: 'Beam', rows: [
      ['Length', f(doc.length, u.length, 5)], ['Section', SECTION_LABELS[doc.section.kind]],
      ...(an.section ? [['Area', `${formatNumber(an.section.area * 1e6, 4)} mm²`], ['Second moment of area', `${formatNumber(an.section.Ix * 1e12, 4)} mm⁴`]] as [string, string][] : []),
      ['Material', mat.name], ['Elastic modulus', `${formatNumber(mat.E / 1e9, 4)} GPa`], ['Yield strength', `${formatNumber(mat.Sy / 1e6, 4)} MPa`],
    ] },
    { title: 'Supports and loads', rows: [...doc.supports, ...doc.loads].map((it): [string, string] => [describeItem(it),
      'F' in it ? `${f(it.F, u.force)} at ${f(it.x, u.length)}`
        : 'M' in it ? `${f(it.M, u.moment)} at ${f(it.x, u.length)}`
        : 'w0' in it ? `${f(it.w0, u.lineLoad)}${it.w1 !== it.w0 ? ` to ${f(it.w1, u.lineLoad)}` : ''} from ${f(it.x0, u.length)} to ${f(it.x1, u.length)}`
        : `at ${f(it.x, u.length)}`]) },
  ];
  if (r) {
    tables.push({ title: 'Results', rows: [
      ...r.reactions.map((q, i): [string, string] => [`Reaction ${i + 1} at ${f(q.x, u.length)}`, `${f(q.F, u.force)}${Math.abs(q.M) > 1e-9 ? `, ${f(q.M, u.moment)}` : ''}`]),
      ['Largest shear', `${f(r.maxShear.value, u.force)} at ${f(r.maxShear.x, u.length)}`],
      ['Largest moment', `${f(r.maxMoment.value, u.moment)} at ${f(r.maxMoment.x, u.length)}`],
      ['Largest deflection', `${f(r.maxDeflection.value, u.deflection)} at ${f(r.maxDeflection.x, u.length)}`],
    ] });
  }
  if (c) {
    const verdict = { pass: 'passes', low: 'low margin', fail: 'does not pass' } as const;
    tables.push({ title: 'Checks', rows: [
      ['Bending stress', `${formatNumber(c.bendingStress / 1e6, 4)} MPa, safety factor ${formatNumber(c.bendingSafety, 3)} (${verdict[c.bendingVerdict]})`],
      ['Shear stress', `${formatNumber(c.shearStress / 1e6, 4)} MPa, safety factor ${formatNumber(c.shearSafety, 3)} (${verdict[c.shearVerdict]})`],
      ['Deflection', c.deflectionLimit !== undefined && c.deflectionVerdict
        ? `${f(c.deflection, u.deflection)} against limit ${f(c.deflectionLimit, u.deflection)} (${verdict[c.deflectionVerdict]})` : f(c.deflection, u.deflection)],
      ['Required safety factor', formatNumber(doc.requiredSafety, 3)],
    ] });
  }
  return {
    title: doc.name, subtitle: `Beam calculation, ${new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}`,
    notes, figureSvg, tables,
    footnote: 'Euler–Bernoulli beam theory, linear elastic, small deflections. Self-weight is not included unless entered as a load. An engineering check, not a certified code calculation.',
  };
}
