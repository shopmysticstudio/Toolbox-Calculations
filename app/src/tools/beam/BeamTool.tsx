import { useEffect, useMemo } from 'react';
import { formatNumber, fromSI, SECTION_LABELS } from '@tbx/core';
import { Shell, ToolButton, type MenuItem } from '../../design/Shell';
import { PanelHead } from '../../design/ui';
import { Icon } from '../../design/icons';
import { useSettings, unitFor } from '../../state/settings';
import { openTextFile, safeName, saveBlob, saveText, svgToPng } from '../../export/files';
import { draftingSheet, SHEET, sheetArea } from '../../export/sheet';
import { BeamCanvas } from './BeamCanvas';
import { BeamDrawing, beamLayout, type BeamUnits } from './BeamDrawing';
import { BeamChecksPanel, BeamInspector, BeamTree } from './BeamPanels';
import { analyse, defaultBeam, removeItem, useBeam, useBeamUi, type BeamAnalysis, type BeamDoc, type BeamToolId } from './model';

export function beamFigure(doc: BeamDoc, analysis: BeamAnalysis, units: BeamUnits): string {
  const a = sheetArea();
  const lay = beamLayout(a.w, a.h, doc.length);
  const r = analysis.result;
  const f = (si: number, u: string) => `${formatNumber(fromSI(si, u), 3)} ${u}`;
  return draftingSheet(<BeamDrawing doc={doc} analysis={analysis} lay={lay} units={units} />, [
    { k: 'Project', v: doc.name, flex: 2 },
    { k: 'Section', v: SECTION_LABELS[doc.section.kind], flex: 1.1 },
    { k: 'Material', v: analysis.material.name.split(' ')[0], flex: 1 },
    { k: 'Largest moment', v: r ? f(r.maxMoment.value, units.moment) : '–', flex: 1.2 },
    { k: 'Largest deflection', v: r ? f(r.maxDeflection.value, units.deflection) : '–', flex: 1.2 },
    { k: 'Date', v: new Date().toISOString().slice(0, 10), flex: 0.9 },
  ]);
}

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
  const { doc, past, future, undo, redo, commit, replace } = useBeam();
  const { selection, tool, setTool, select } = useBeamUi();
  const system = useSettings((s) => s.system);
  const units: BeamUnits = useMemo(() => ({
    length: unitFor(system, 'length'), force: unitFor(system, 'force', 'structural'),
    lineLoad: unitFor(system, 'lineLoad', 'structural'), moment: unitFor(system, 'moment', 'structural'), deflection: unitFor(system, 'length'),
  }), [system]);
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

  const exportSvg = () => saveText(beamFigure(doc, analysis, units), `${safeName(doc.name)}.svg`, 'image/svg+xml');
  const exportPng = async () => saveBlob(await svgToPng(beamFigure(doc, analysis, units), SHEET.W, SHEET.H, 2), `${safeName(doc.name)}.png`);
  const fileMenu: MenuItem[] = [
    { label: 'New beam', run: () => { replace({ ...defaultBeam(), name: 'New beam', supports: [], loads: [] }); select(null); } },
    { label: 'Open…', run: async () => {
      const text = await openTextFile('.tbx,application/json');
      if (!text) return;
      try { const d = JSON.parse(text); if (d.kind !== 'beam') throw new Error(); replace(d); select(null); } catch { alert('That file is not a Toolbox Calculations beam.'); }
    } },
    { label: 'Save as…', run: () => saveText(JSON.stringify(doc, null, 2), `${safeName(doc.name)}.tbx`) },
    { label: 'Load the example', run: () => { replace(defaultBeam()); select(null); }, separatorBefore: true },
    { label: 'Export drawing sheet (SVG)', run: exportSvg, separatorBefore: true },
    { label: 'Export drawing sheet (PNG)', run: exportPng },
    { label: 'Print report…', run: () => window.print() },
  ];

  const group = (g: number) => TOOLS.filter((t) => t.group === g).map((t) => (
    <ToolButton key={t.id} icon={t.icon} label={t.label} title={t.title} active={tool === t.id} onClick={() => setTool(t.id)} />));
  const c = analysis.checks;

  return (
    <Shell
      docName={`${doc.name}.tbx`}
      fileMenu={fileMenu}
      ribbon={<>
        <div className="grp">{group(0)}<ToolButton icon="undo" label="Undo" disabled={!past.length} onClick={undo} /><ToolButton icon="redo" label="Redo" disabled={!future.length} onClick={redo} /></div>
        <div className="grp">{group(1)}</div>
        <div className="grp">{group(2)}</div>
        <div className="grp"><ToolButton icon="trash" label="Delete" disabled={!selection} onClick={() => { if (selection) { commit((d) => removeItem(d, selection)); select(null); } }} /></div>
        <div className="grp end">
          <button className="btn-plain" onClick={() => window.print()}><Icon name="report" />Report</button>
          <button className="btn-go" onClick={exportSvg}><Icon name="export" />Export drawing</button>
        </div>
      </>}
      left={<><PanelHead title="Model" note={`${doc.supports.length + doc.loads.length} items`} /><BeamTree doc={doc} unit={units.length} /></>}
      viewport={<>
        <div className="vtabs"><button aria-pressed="true">Setup and diagrams</button>
          <span className="hint">{tool === 'select' ? 'Drag supports and loads along the beam. Hold Alt to move without snapping.' : TOOLS.find((t) => t.id === tool)?.title}</span></div>
        <BeamCanvas analysis={analysis} units={units} snap={snap} />
      </>}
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
