import { useEffect, useMemo, useState } from 'react';
import { formatNumber, fromSI, materialById } from '@tbx/core';
import { notify, Shell, ToolButton, type MenuItem } from '../../design/Shell';
import { PanelHead } from '../../design/ui';
import { Icon } from '../../design/icons';
import { useSettings } from '../../state/settings';
import { activeItem, useWorkspace } from '../../state/workspace';
import { safeName, saveBlob, saveText, svgToPng } from '../../export/files';
import { SHEET } from '../../export/sheet';
import { printReport, type ReportTable } from '../../export/report';
import { endScene, recordEndView } from './endview';
import { gearboxEndFigure, gearboxFigure, gearboxUnits, partsList } from './figure';
import { canvas3d, GearboxCanvas } from './GearboxCanvas';
import type { GbUnits } from './GearboxDrawing';
import { GearboxChecksPanel, GearboxInspector, GearboxTree } from './GearboxPanels';
import { analyse, removePart, useGearbox, useGearboxUi, type GearboxAnalysis, type GearboxDoc, type GearboxToolId } from './model';

const TOOLS: { id: GearboxToolId; icon: string; label: string; group: number; title: string }[] = [
  { id: 'select', icon: 'select', label: 'Select', group: 0, title: 'Select and drag parts. Drag empty space to pan, scroll to zoom.' },
  { id: 'shaft', icon: 'shaft', label: 'Shaft', group: 1, title: 'Click where the new shaft axis should be' },
  { id: 'spur', icon: 'gear', label: 'Spur gear', group: 1, title: 'Click a shaft to add a spur gear. Next to a gear on another shaft it is sized to mesh.' },
  { id: 'helical', icon: 'helical', label: 'Helical', group: 1, title: 'Click a shaft to add a helical gear' },
  { id: 'ball', icon: 'ball', label: 'Ball brg', group: 2, title: 'Click a shaft to add a deep groove ball bearing sized to it' },
  { id: 'cylindrical', icon: 'roller', label: 'Roller brg', group: 2, title: 'Click a shaft to add a cylindrical roller bearing' },
  { id: 'tapered', icon: 'roller', label: 'Tapered', group: 2, title: 'Click a shaft to add a tapered roller bearing' },
  { id: 'thrust', icon: 'thrust', label: 'Thrust', group: 2, title: 'Click a shaft to add a thrust ball bearing' },
];

export function GearboxTool() {
  const { doc, past, future, undo, redo, commit } = useGearbox();
  const { selection, tool, view, playRate, setTool, select, set } = useGearboxUi();
  const system = useSettings((s) => s.system);
  const notes = useWorkspace((w) => activeItem(w)?.notes ?? '');
  const units: GbUnits = useMemo(() => gearboxUnits(system), [system]);
  const analysis = useMemo(() => analyse(doc), [doc]);
  const [recording, setRecording] = useState(false);
  const snap = system === 'metric' ? 0.0005 : 0.000635;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, select, textarea');
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (typing) return;
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selection) { commit((d) => removePart(d, selection)); select(null); }
      else if (e.key === 'Escape') { if (tool !== 'select') setTool('select'); else select(null); }
      else if (e.key === ' ' && view !== 'section') { e.preventDefault(); set({ playing: !useGearboxUi.getState().playing }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, tool, view, undo, redo, commit, select, setTool, set]);

  const name = safeName(doc.name);
  const snapshot3d = () => canvas3d.current?.toBlob((b) => b && saveBlob(b, `${name}-3d.png`), 'image/png');
  const record3d = () => new Promise<Blob>((resolve, reject) => {
    const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
    if (!canvas3d.current || !type) return reject(new Error('This device cannot record video.'));
    const rec = new MediaRecorder(canvas3d.current.captureStream(30), { mimeType: type, videoBitsPerSecond: 8e6 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    rec.start();
    setTimeout(() => rec.stop(), 6000);
  });
  const figure = () => (view === 'end' ? gearboxEndFigure(doc, units, analysis) : gearboxFigure(doc, units, analysis));
  const exportSvg = () => saveText(figure(), `${name}${view === 'end' ? '-end-view' : ''}.svg`, 'image/svg+xml');
  const exportPng = async () => saveBlob(await svgToPng(figure(), SHEET.W, SHEET.H, 2), `${name}${view === 'end' ? '-end-view' : ''}.png`);
  const exportParts = () => saveText('﻿' + [['Item', 'Description', 'Material or rating', 'Quantity'], ...partsList(doc, units)].map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\r\n'), `${name}-parts.csv`, 'text/csv');
  const exportVideo = async (theme: 'cad' | 'drafting') => {
    if (recording) return;
    setRecording(true);
    notify('Recording 6 seconds of the animation…');
    try {
      if (view === '3d') set({ playing: true });
      saveBlob(view === '3d' ? await record3d() : await recordEndView(endScene(doc, analysis), { seconds: 6, rate: playRate, theme }), `${name}-animation.webm`);
      notify('Animation saved');
    }
    catch (e) { notify((e as Error).message); }
    setRecording(false);
  };
  const report = () => printReport(gearboxReport(doc, analysis, units, notes, gearboxFigure(doc, units, analysis)));
  const fileMenu: MenuItem[] = [
    { label: 'Export drawing sheet (SVG)', run: exportSvg, separatorBefore: true },
    { label: 'Export drawing sheet (PNG)', run: exportPng },
    { label: view === '3d' ? 'Export 3D animation (WebM)' : 'Export animation (WebM)', run: () => void exportVideo('cad') },
    ...(view === '3d' ? [{ label: 'Export 3D image (PNG)', run: snapshot3d }] : [{ label: 'Export animation, drawing style (WebM)', run: () => void exportVideo('drafting') }]),
    { label: 'Export parts list (CSV)', run: exportParts },
    { label: 'Print report or save as PDF…', run: report },
  ];

  const group = (g: number) => TOOLS.filter((t) => t.group === g).map((t) => (
    <ToolButton key={t.id} icon={t.icon} label={t.label} title={t.title} active={tool === t.id} onClick={() => { setTool(t.id); if (t.id !== 'select') set({ view: 'section' }); }} />));
  const r = analysis.result;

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
      left={<><PanelHead title="Model" note={`${doc.shafts.length + doc.gears.length + doc.bearings.length} parts`} /><GearboxTree doc={doc} analysis={analysis} unit={units.length} /></>}
      viewLabel="Layout"
      hint={tool === 'select' ? (view === 'section' ? 'Drag parts along their shaft. Drag a shaft until it snaps into mesh. Hold Alt to move freely.' : view === '3d' ? 'Drag to turn, scroll to zoom, right-drag to pan. Space starts and stops the animation.' : 'Space starts and stops the animation.') : TOOLS.find((t) => t.id === tool)?.title}
      viewport={<GearboxCanvas analysis={analysis} units={units} snap={snap} />}
      right={<><GearboxInspector doc={doc} analysis={analysis} units={units} />{!selection && <GearboxChecksPanel doc={doc} analysis={analysis} units={units} />}</>}
      status={<>
        <span>Ratio <span className="num">{r.ratio !== undefined ? `${formatNumber(r.ratio, 4)} : 1` : '–'}</span></span>
        <span>Output <span className="num">{r.outputTorque !== undefined ? `${formatNumber(fromSI(r.outputTorque, units.torque), 3)} ${units.torque} at ${formatNumber(Math.abs(r.outputSpeed ?? 0) * 60 / (2 * Math.PI), 4)} rpm` : 'not driven'}</span></span>
        <span className="right">
          <span className={analysis.overall === 'fail' ? 'badc' : analysis.overall === 'pass' ? 'okc' : ''}>{analysis.overall === 'fail' ? `${analysis.failing} ${analysis.failing === 1 ? 'check fails' : 'checks fail'}` : analysis.overall === 'low' ? 'Passes with low margin' : 'All checks pass'}</span>
          <span className="okc">Solved in {analysis.solveMs < 1 ? '<1' : Math.round(analysis.solveMs)} ms</span>
        </span>
      </>}
    />
  );
}

function gearboxReport(doc: GearboxDoc, an: GearboxAnalysis, u: GbUnits, notes: string, figureSvg: string) {
  const r = an.result;
  const rpm = (w: number) => `${formatNumber(Math.abs(w) * 60 / (2 * Math.PI), 4)} rpm`;
  const tq = (t: number) => `${formatNumber(fromSI(t, u.torque), 4)} ${u.torque}`;
  const verdict = { pass: 'passes', low: 'low margin', fail: 'does not pass' } as const;
  const tables: ReportTable[] = [
    { title: 'Duty', rows: [
      ['Input power', `${formatNumber(fromSI(doc.power, u.power), 4)} ${u.power}`], ['Input speed', rpm(doc.speed)], ['Input torque', tq(doc.power / doc.speed)],
      ['Ratio', r.ratio !== undefined ? `${formatNumber(r.ratio, 5)} : 1` : 'not driven'], ['Output speed', r.outputSpeed !== undefined ? rpm(r.outputSpeed) : '–'],
      ['Output torque', r.outputTorque !== undefined ? tq(r.outputTorque) : '–'], ['Efficiency', r.efficiency !== undefined ? `${(r.efficiency * 100).toFixed(1)} %` : '–'],
      ['Application factor KA', String(doc.KA)], ['Face load factor KHβ', String(doc.KHbeta)], ['Gear quality (AGMA Qv)', String(doc.quality)],
    ] },
    { title: 'Gears', rows: doc.gears.map((g): [string, string] => {
      const gr = r.gears.find((q) => q.id === g.id);
      return [`z${g.z}, module ${+(g.mn * 1000).toFixed(3)} mm${g.beta ? `, helix ${+(Math.abs(g.beta) * 180 / Math.PI).toFixed(1)}°` : ''}`, `face ${formatNumber(fromSI(g.b, u.length), 4)} ${u.length}, ${materialById(g.materialId).name.split(' ')[0]}${gr ? `, ${rpm(gr.speed)}, ${tq(gr.torque)}` : ''}`];
    }) },
    { title: 'Checks', rows: an.checks.map((c): [string, string] => [c.name, `${c.value} (${verdict[c.verdict]})`]) },
    { title: 'Parts list', rows: partsList(doc, u).map((p): [string, string] => [`${p[3]} × ${p[0]}`, `${p[1]}; ${p[2]}`]) },
  ];
  if (r.issues.length) tables.push({ title: 'Layout problems', rows: r.issues.map((i): [string, string] => [i.severity === 'error' ? 'Error' : 'Warning', i.text]) });
  return {
    title: doc.name, subtitle: `Gearbox calculation, ${new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}`, notes, figureSvg, tables,
    footnote: 'Tooth bending and pitting follow a simplified ISO 6336 method B style rating; bearing life is ISO 281 basic rating life with typical catalogue ratings; shafts use DE-Goodman with fully reversed bending and steady torque. For early sizing, not a certified calculation.',
  };
}
