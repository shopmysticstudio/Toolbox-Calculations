import { useEffect, useMemo, useRef } from 'react';
import { formatNumber, fromSI } from '@tbx/core';
import { notify, Shell, ToolButton, type MenuItem } from '../../design/Shell';
import { PanelHead } from '../../design/ui';
import { Icon } from '../../design/icons';
import { useSettings } from '../../state/settings';
import { activeItem, useWorkspace } from '../../state/workspace';
import { safeName, saveBlob, saveText, svgToPng } from '../../export/files';
import { SHEET } from '../../export/sheet';
import { printReport, type ReportTable } from '../../export/report';
import { FlowCanvas } from './FlowCanvas';
import type { FlowUnits } from './FlowDrawing';
import { FlowInspector, FlowTree } from './FlowPanels';
import { flowFigure, flowFluidName, flowUnits, forceRows, reynoldsNote, snapshot, theoryFor, theoryRows } from './figure';
import { importShapes, IMPORT_ACCEPT, pickFile } from './importShapes';
import { finishSketch, reynolds, reynoldsText, removeShape, shapeRing, useFlow, useFlowUi, type FlowDoc, type FlowToolId } from './model';
import { drawTunnel, SCREEN } from './render';
import { bodyScale, simKey, type FlowStats } from './runner';
import { extendRun, flowRunner, flowView, publishStats, useFlowSim } from './sim';
import { stopSweep } from './sweep';
import type { TheoryResult } from './theory';

const TOOLS: { id: FlowToolId; icon: string; label: string; group: number; title: string }[] = [
  { id: 'select', icon: 'select', label: 'Select', group: 0, title: 'Drag a shape to move it and its round handle to turn it. Drag empty space to pan, scroll to zoom.' },
  { id: 'ellipse', icon: 'circle', label: 'Circle', group: 1, title: 'Click in the tunnel to place a cylinder. Give it two different sizes for an ellipse.' },
  { id: 'rect', icon: 'rect', label: 'Rectangle', group: 1, title: 'Click in the tunnel to place a block or a flat plate' },
  { id: 'airfoil', icon: 'airfoil', label: 'Airfoil', group: 1, title: 'Click in the tunnel to place a wing section, then type its NACA number' },
  { id: 'draw', icon: 'outline', label: 'Draw', group: 1, title: 'Draw your own outline: click corner by corner, or press and drag for one stroke' },
];

/** Keep the simulation in step with the document: start again shortly after anything the flow depends on changes. */
function useSimulation(doc: FlowDoc) {
  const key = useMemo(() => simKey(doc), [doc]);
  const latest = useRef(doc); latest.current = doc;
  const first = useRef(true);
  useEffect(() => {
    // wait for a pause in the editing: a drag changes the document many times a second
    const timer = setTimeout(() => {
      const doc = latest.current;
      void flowRunner.restart(doc).then(() => { extendRun(); useFlowSim.setState({ runKey: simKey(doc) }); publishStats(); useFlowUi.getState().set({ running: true }); });
    }, first.current ? 0 : 260);
    first.current = false;
    return () => clearTimeout(timer);
  }, [key]);
  useEffect(() => () => { stopSweep(); flowRunner.dispose(); flowView.smoke = null; }, []);
}

/** The view as it is on screen, without the panels: field, smoke and shapes on the dark background. */
function paintView(canvas: HTMLCanvasElement, field: ReturnType<typeof useFlowUi.getState>['field'], smoke: boolean) {
  const r = flowRunner;
  if (!r.ready || !r.doc || !r.setup) return false;
  const ctx = canvas.getContext('2d')!, dx = r.setup.dx;
  ctx.fillStyle = '#1b2026';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawTunnel(ctx, r.engine!, {
    field, palette: SCREEN, x: 0, y: 0, w: canvas.width, h: canvas.height, stream: r.setup.latticeSpeed, scaleCells: bodyScale(r),
    smoke: smoke ? flowView.smoke : null, bodies: r.doc.shapes.map((s) => shapeRing(s).map(([x, y]): [number, number] => [x / dx, y / dx])),
  });
  return true;
}

function viewCanvas(doc: FlowDoc, width: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 2 * Math.round((width * doc.height) / doc.length / 2); // video encoders want even sizes
  return canvas;
}

/** Record the running flow for a few seconds. */
function recordView(doc: FlowDoc, seconds: number): Promise<Blob> {
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
  if (!type) return Promise.reject(new Error('This system cannot record video.'));
  const canvas = viewCanvas(doc, 1280);
  return new Promise((resolve, reject) => {
    const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 8e6 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    rec.onerror = () => reject(new Error('The recording failed.'));
    const end = performance.now() + seconds * 1000;
    const frame = () => {
      const ui = useFlowUi.getState();
      paintView(canvas, ui.field, ui.smoke);
      if (performance.now() < end) requestAnimationFrame(frame); else rec.stop();
    };
    rec.start();
    frame();
  });
}

export default function FlowTool() {
  const { doc, past, future, undo, redo, commit } = useFlow();
  const { selection, tool, sketch, field, smoke, running, setTool, select, set } = useFlowUi();
  const stats = useFlowSim((s) => s.stats);
  const system = useSettings((s) => s.system);
  const gpu = useSettings((s) => s.gpu), setGpu = useSettings((s) => s.setGpu);
  const notes = useWorkspace((w) => activeItem(w)?.notes ?? '');
  const units = useMemo(() => flowUnits(system), [system]);
  useSimulation(doc);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, select, textarea');
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (typing) return;
      else if (tool === 'draw' && e.key === 'Enter' && sketch.length >= 3) { const problem = finishSketch(sketch, false, 0); if (problem) { notify(problem); set({ sketch: [] }); } }
      else if (tool === 'draw' && e.key === 'Backspace' && sketch.length) set({ sketch: sketch.slice(0, -1) });
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selection) { commit((d) => removeShape(d, selection)); select(null); }
      else if (e.key === 'Escape') { if (tool !== 'select') setTool('select'); else select(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, tool, sketch, undo, redo, commit, select, setTool, set]);

  const name = safeName(doc.name);
  const figure = async () => flowFigure(doc, units, await snapshot(flowRunner, field), await theoryFor(doc));
  const exportSvg = async () => saveText(await figure(), `${name}.svg`, 'image/svg+xml');
  const exportPicture = () => {
    const canvas = viewCanvas(doc, 2000);
    if (!paintView(canvas, field, smoke)) { notify('The flow is still starting. Try again in a moment.'); return; }
    canvas.toBlob((b) => { if (b) saveBlob(b, `${name}-flow.png`); }, 'image/png');
  };
  const exportVideo = async () => {
    if (!flowRunner.ready) { notify('The flow is still starting. Try again in a moment.'); return; }
    extendRun();
    set({ running: true });
    notify('Recording eight seconds of the flow…');
    try { saveBlob(await recordView(doc, 8), `${name}-flow.webm`); } catch (e) { notify((e as Error).message); }
  };
  const exportCsv = () => {
    const csv = (rows: string[][]) => rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const series = doc.shapes.map((_, i) => flowRunner.series(i)), t = series[0]?.t ?? [];
    const history = [['Time, s', ...doc.shapes.flatMap((s) => [`${s.name} lift coefficient`, `${s.name} drag coefficient`])],
      ...t.map((time, k) => [formatNumber(time, 6), ...series.flatMap((s) => [formatNumber(s.cl[k], 5), formatNumber(s.cd[k], 5)])])];
    saveText('﻿' + csv([['Shape', 'Reynolds number simulated', `Lift, ${units.force}`, `Drag, ${units.force}`, 'Lift coefficient', 'Drag coefficient'], ...forceRows(doc, flowRunner.stats(), units)]) + '\r\n\r\n' + csv(history), `${name}-forces.csv`, 'text/csv');
  };
  const report = async () => { const theory = await theoryFor(doc), st = flowRunner.stats(); printReport(flowReport(doc, st, theory, units, notes, flowFigure(doc, units, await snapshot(flowRunner, field), theory))); };
  const importFile = async () => {
    const file = await pickFile(IMPORT_ACCEPT);
    if (!file) return;
    try {
      const made = importShapes(doc, file.name, file.text);
      commit(() => made.doc);
      setTool('select');
      select(made.ids[0]);
      notify(made.message);
    } catch (e) { notify((e as Error).message); }
  };

  const fileMenu: MenuItem[] = [
    { label: 'Import a shape (airfoil .dat, points, SVG, DXF)…', run: () => void importFile(), separatorBefore: true },
    { label: 'Export drawing sheet (SVG)', run: () => void exportSvg(), separatorBefore: true },
    { label: 'Export drawing sheet (PNG)', run: async () => saveBlob(await svgToPng(await figure(), SHEET.W, SHEET.H, 2), `${name}.png`) },
    { label: 'Export picture of the flow (PNG)', run: exportPicture },
    { label: 'Export video of the flow (WebM)', run: () => void exportVideo() },
    { label: 'Export forces over time (CSV)', run: exportCsv },
    { label: 'Print report or save as PDF…', run: () => void report() },
  ];
  const group = (g: number) => TOOLS.filter((t) => t.group === g).map((t) => <ToolButton key={t.id} icon={t.icon} label={t.label} title={t.title} active={tool === t.id} onClick={() => setTool(t.id)} />);
  const hint = TOOLS.find((t) => t.id === tool)?.title;
  const largest = doc.shapes.reduce((m, s) => Math.max(m, reynolds(doc, s)), 0), factor = stats.setup?.viscosityFactor ?? 1;
  const reShort = reynoldsText;
  const q = (si: number, unit: string) => `${formatNumber(fromSI(si, unit), 3)} ${unit}`;
  const state = stats.state === 'failed' ? 'Stopped' : !running ? (stats.state === 'averaging' ? 'Paused: the forces have settled' : 'Paused')
    : stats.state === 'settling' || stats.state === 'starting' ? `Stream settling, ${Math.round(stats.settled * 100)} %` : stats.state === 'averaging' ? 'Running: forces averaged as it goes' : 'Running';

  return (
    <Shell
      fileMenu={fileMenu}
      ribbon={<>
        <div className="grp">{group(0)}<ToolButton icon="undo" label="Undo" disabled={!past.length} onClick={undo} /><ToolButton icon="redo" label="Redo" disabled={!future.length} onClick={redo} /></div>
        <div className="grp">{group(1)}<ToolButton icon="import" label="Import" title="Bring in an airfoil file (.dat), a list of points (.csv, .txt) or a drawing (.svg, .dxf)" onClick={() => void importFile()} /></div>
        <div className="grp"><ToolButton icon="trash" label="Delete" disabled={!selection} onClick={() => { if (selection) { commit((d) => removeShape(d, selection)); select(null); } }} /></div>
        <div className="grp end">
          <button className="btn-plain" onClick={() => void report()}><Icon name="report" />Report</button>
          <button className="btn-go" onClick={() => void exportSvg()}><Icon name="export" />Export drawing</button>
        </div>
      </>}
      left={<><PanelHead title="Model" note={`${doc.shapes.length} ${doc.shapes.length === 1 ? 'shape' : 'shapes'}`} /><FlowTree doc={doc} stats={stats} /></>}
      viewLabel="Tunnel"
      hint={hint}
      viewport={<FlowCanvas units={units} />}
      right={<FlowInspector doc={doc} units={units} />}
      status={<>
        <span>Stream <span className="num">{q(doc.speed, units.speed)}</span></span>
        {largest > 0 && <span>Reynolds number <span className="num">{reShort(largest)}</span>{factor > 1.02 && <>, simulated at <span className="num">{reShort(largest / factor)}</span></>}</span>}
        <span className="right">
          <span className={stats.state === 'failed' ? 'badc' : stats.state === 'averaging' ? 'okc' : ''}>{state}</span>
          {stats.setup && stats.state !== 'failed' && <span title={`${stats.setup.nx} by ${stats.setup.ny} cells`}>{formatNumber(stats.time, 3)} s simulated{running && stats.rate > 0 ? `, ${Math.round(stats.rate)} steps a second` : ''}</span>}
          {stats.engine && <button className="status-pick" onClick={() => { setGpu(!gpu); void flowRunner.restart(doc).then(() => { extendRun(); useFlowSim.setState({ runKey: simKey(doc) }); publishStats(); set({ running: true }); }); }}
            title={stats.engine === 'gpu' ? `The flow is being computed on the graphics card (${stats.engineLabel}). Click to use the processor instead.`
              : gpu ? 'The flow is being computed on the processor: no graphics card that can take it was found.' : 'The flow is being computed on the processor. Click to use the graphics card.'}>
            {stats.engine === 'gpu' ? `On the ${stats.engineLabel}` : 'On the processor'}
          </button>}
        </span>
      </>}
    />
  );
}

function flowReport(doc: FlowDoc, stats: FlowStats, theory: Map<string, TheoryResult>, u: FlowUnits, notes: string, figureSvg: string) {
  const q = (si: number, unit: string, sig = 3) => `${formatNumber(fromSI(si, unit), sig)} ${unit}`;
  const tables: ReportTable[] = [
    { title: 'Stream and tunnel', rows: [
      ['Fluid', flowFluidName(doc)], ['Density', `${formatNumber(doc.density, 4)} kg/m³`], ['Viscosity', `${formatNumber(doc.viscosity * 1000, 4)} mPa·s`], ['Stream speed', q(doc.speed, u.speed)],
      ['Tunnel', `${q(doc.length, u.length)} long, ${q(doc.height, u.length)} high, ${doc.walls === 'slip' ? 'open stream above and below' : 'solid walls above and below'}`],
      ...(stats.setup ? [['Grid', `${stats.setup.nx} by ${stats.setup.ny} cells of ${q(stats.setup.dx, u.small)}; ${formatNumber(stats.time, 3)} s simulated; shapes fill ${Math.round(stats.setup.blockage * 100)} % of the height`] as [string, string]] : []),
    ] },
    { title: 'Forces from the simulation, per unit of span', rows: forceRows(doc, stats, u).map((r): [string, string] => [r[0], `Reynolds ${r[1]}; lift ${r[2]} ${u.force}, drag ${r[3]} ${u.force}; lift coefficient ${r[4]}, drag coefficient ${r[5]}`]) },
  ];
  const capped = reynoldsNote(doc, stats);
  if (capped) tables[0].rows.push(['Simulated at', capped]);
  const sheds = stats.bodies.filter((b) => b.shedding);
  if (sheds.length) tables.push({ title: 'Vortex shedding', rows: sheds.map((b): [string, string] => [doc.shapes.find((s) => s.id === b.id)?.name ?? '', `${formatNumber(b.shedding!.frequency, 3)} Hz, Strouhal number ${formatNumber(b.shedding!.strouhal, 3)}`]) });
  const th = theoryRows(doc, theory);
  if (th.length) tables.push({ title: 'Airfoil theory, at the real Reynolds number', rows: th.map((r): [string, string] => [r[0], `at ${r[1]}: lift coefficient ${r[2]}, drag coefficient ${r[3]}, lift to drag ${r[4]}, moment coefficient ${r[5]} about the quarter chord`]) });
  return {
    title: doc.name, subtitle: `Two-dimensional flow study, ${new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}`, notes, figureSvg, tables,
    footnote: 'Simulation: lattice Boltzmann method (D2Q9) with a Smagorinsky sub-grid turbulence model; curved walls placed by interpolated bounce-back; forces from the momentum the fluid gives up at each wall, averaged over time once the stream has settled. The flow is two-dimensional and the forces are for each unit of span. Where the real Reynolds number is beyond what the grid resolves, the simulation runs at the highest one it does resolve, as the tables say: blunt shapes change little, streamlined ones show more drag and stall sooner than in the real stream. Airfoil theory: Hess–Smith panel method with boundary layers by Thwaites, Michel and Head and drag by Squire and Young, for attached flow in an open stream. For comparing shapes and early sizing, not a substitute for testing.',
  };
}
