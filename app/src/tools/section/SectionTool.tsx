import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { formatNumber, fromSI, nestRings, ringsToDxf, type CutSection, type Ring } from '@tbx/core';
import { notify, Shell, ToolButton, type MenuItem } from '../../design/Shell';
import { PanelHead, Segmented } from '../../design/ui';
import { Icon } from '../../design/icons';
import { useSettings } from '../../state/settings';
import { activeItem, useWorkspace } from '../../state/workspace';
import { safeName, saveBlob, saveText, svgToPng } from '../../export/files';
import { SHEET } from '../../export/sheet';
import { printReport, type ReportTable } from '../../export/report';
import { useSize } from '../beam/BeamCanvas';
import { modelView, Section3D } from './Section3D';
import { fitSection, SectionDrawing } from './SectionDrawing';
import { middleOf, movePlane, SectionInspector, SectionTree } from './SectionPanels';
import { fig, modelFacts, modelGroup, sectionFigure, sectionGroups, sectionUnits, SEEN, torsionKey, torsionOf, type SectionUnits } from './figure';
import { cutLabel, firstPlane, pageRings, planeFrame, planeRange, sectionOf, UNIT_NAMES, UNIT_SCALE, useSection, useSectionUi, type SectionDoc, type TorsionResult, type ViewMode } from './model';
import { MODEL_KINDS, pickModelFile } from './readers';
import { cutNow, holdModel, releaseModel, takeFile, useSession } from './session';

const LOOKS: { dir: 'iso' | 'front' | 'top' | 'right' | 'cut'; label: string; title: string }[] = [
  { dir: 'iso', label: 'Corner', title: 'Look at the model from a corner' },
  { dir: 'front', label: 'Front', title: 'Look along the y axis' },
  { dir: 'top', label: 'Top', title: 'Look down the z axis' },
  { dir: 'right', label: 'Side', title: 'Look back along the x axis' },
  { dir: 'cut', label: 'Face the cut', title: 'Look square at the cut, as the section is drawn' },
];
const VIEWS: { value: ViewMode; label: string }[] = [{ value: 'both', label: 'Both' }, { value: 'model', label: 'Model' }, { value: 'section', label: 'Section' }];

const sameRings = (a: Ring[], b: Ring[]) => a.length === b.length && a.every((r, i) => r.length === b[i].length && r.every((p, k) => p[0] === b[i][k][0] && p[1] === b[i][k][1]));

/** Keep the solver's model and the outlines in the document in step with the document's model and plane. */
function useModel(doc: SectionDoc) {
  const { revision, id } = useSession();
  const modelId = doc.model?.id ?? null;
  useEffect(() => { void holdModel(useSection.getState().doc.model); }, [modelId]);
  useEffect(() => releaseModel, []);
  useEffect(() => {
    if (!doc.model || id !== doc.model.id) return;
    const ui = useSectionUi.getState();
    try {
      const cut = cutNow(doc);
      if (!cut) return;
      // without an undo step: the outlines only follow what the plane was already changed to
      if (!sameRings(cut.rings, doc.rings)) useSection.getState().live((d) => ({ ...d, rings: cut.rings }));
      if (ui.model.open !== cut.open || ui.model.status !== 'ready') ui.set({ model: { status: 'ready', open: cut.open } });
    } catch (e) {
      ui.set({ model: { status: 'failed', message: (e as Error).message, open: 0 } });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revision, id, doc.plane, doc.model, doc.units]);
}

/** Torsion takes a moment to work out, so it follows a little behind the section. */
function useTorsion(section: CutSection | null): TorsionResult | null {
  const key = useMemo(() => (section ? torsionKey(section) : ''), [section]);
  const [result, setResult] = useState<TorsionResult | null>(null);
  const latest = useRef(section); latest.current = section;
  useEffect(() => {
    if (!key) { setResult(null); return; }
    let live = true;
    const timer = setTimeout(() => { const s = latest.current; if (s) void torsionOf(s).then((r) => { if (live) setResult(r); }); }, 220);
    return () => { live = false; clearTimeout(timer); };
  }, [key]);
  return result && result.key === key ? result : null;
}

function SectionCanvas({ doc, section, torsion, units, empty }: { doc: SectionDoc; section: CutSection | null; torsion: TorsionResult | null; units: SectionUnits; empty: string }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const narrow = size.w < 420;
  return (
    <div className="pane cut" ref={ref}>
      <svg className="drawing t-cad" role="img" aria-label={`Section of ${doc.name}`}>
        {section && <SectionDrawing section={section} lay={fitSection(section, size.w, size.h, narrow ? { l: 62, r: 62, t: 64, b: 64 } : { l: 84, r: 84, t: 74, b: 74 })} unit={units.length} shear={torsion?.shear} theme="cad" />}
      </svg>
      {!section && <div className="canvas-empty">{empty}</div>}
    </div>
  );
}

const dataBlob = (url: string) => fetch(url).then((r) => r.blob());
const csv = (rows: string[][]) => rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\r\n');

export default function SectionTool() {
  const { doc, past, future, undo, redo, commit, live, checkpoint } = useSection();
  const { view, model: state, set } = useSectionUi();
  const { engine, summary, id: heldId, revision } = useSession();
  const system = useSettings((s) => s.system);
  const notes = useWorkspace((w) => activeItem(w)?.notes ?? '');
  const units = useMemo(() => sectionUnits(system), [system]);
  const [busy, setBusy] = useState('');
  useModel(doc);

  const { section, error } = useMemo(() => sectionOf(doc), [doc.rings, doc.turn, doc.mirror]); // eslint-disable-line react-hooks/exhaustive-deps
  const torsion = useTorsion(section);
  const held = !!doc.model && heldId === doc.model.id && !!summary;
  const frame = useMemo(() => (held && summary ? planeFrame(doc.plane, summary.min, summary.max) : null), [held, summary, doc.plane]);
  const hidden = useMemo(() => (summary ? summary.parts.map((_, i) => !!doc.model?.parts[i]?.hidden) : []), [summary, doc.model]);
  // the cut as the model sees it: in the plane's own coordinates and the file's units
  const regions = useMemo(() => { const s = UNIT_SCALE[doc.units]; return held ? nestRings(doc.rings.map((r) => r.map(([x, y]): [number, number] => [x / s, y / s]))) : []; }, [held, doc.rings, doc.units]);

  const importFile = async (given?: File) => {
    const file = given ?? await pickModelFile();
    if (!file) return;
    setBusy(`Reading ${file.name}…`);
    try {
      const taken = await takeFile(file);
      const title = file.name.replace(/\.[^.]+$/, '');
      // the name follows the file for as long as nobody has given the calculation a name of their own
      const was = doc.model?.fileName ?? doc.drawing;
      const fresh = !was || doc.name === was.replace(/\.[^.]+$/, '');
      if (taken.kind === 'model') {
        commit((d) => ({ ...d, name: fresh ? title : d.name, model: taken.model, drawing: null, units: taken.units ?? d.units, plane: firstPlane(taken.model.min, taken.model.max), turn: 0, mirror: false, rings: [] }));
        const n = taken.model.parts.length;
        notify(`${file.name}: ${n} ${n === 1 ? 'part' : 'parts'}. ${taken.units ? `Units are ${UNIT_NAMES[taken.units].toLowerCase()}, from the file.` : `Taken to be in ${UNIT_NAMES[doc.units].toLowerCase()}: change File units if that is wrong.`}${taken.note ? ` ${taken.note}` : ''}`);
      } else {
        const s = UNIT_SCALE[doc.units];
        commit((d) => ({ ...d, name: fresh ? title : d.name, model: null, drawing: file.name, turn: 0, mirror: false, rings: taken.rings.map((r) => r.map(([x, y]): [number, number] => [x * s, y * s])) }));
        notify(`${file.name}: ${taken.rings.length} ${taken.rings.length === 1 ? 'outline' : 'outlines'}, taken to be in ${UNIT_NAMES[doc.units].toLowerCase()}.${taken.note ? ` ${taken.note}` : ''}`);
      }
    } catch (e) {
      notify((e as Error).message);
      // a file that could not be read may have pushed the model out of the solver
      void holdModel(useSection.getState().doc.model);
    } finally { setBusy(''); }
  };

  const nudge = (steps: number) => {
    if (!doc.model) return;
    const { lo, hi } = planeRange(doc.model, doc.plane.axis);
    commit((d) => movePlane(d, d.plane.at + (steps * (hi - lo)) / 200));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, select, textarea');
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (typing) return;
      else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); nudge(e.shiftKey ? 10 : 1); }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); nudge(e.shiftKey ? -10 : -1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const name = safeName(doc.name);
  const picture = (w = 978, h = 540) => modelView.capture?.(w, h) ?? null;
  const figure = () => sectionFigure(doc, units, section, torsion, held ? picture() : null);
  const need = (run: (s: CutSection) => void) => () => { if (section) run(section); else notify('There is no section to export yet.'); };
  const exportDxf = need(() => {
    const metric = system === 'metric';
    saveText(ringsToDxf(pageRings(doc), metric ? 1000 : 1 / 0.0254), `${name}-section.dxf`, 'application/dxf');
    notify(`Outline saved in ${metric ? 'millimetres' : 'inches'}.`);
  });
  const exportOutline = need((s) => {
    const p = s.props, x0 = p.cx - p.xLeft, y1 = p.cy + p.yTop, mm = (v: number) => (v * 1000).toFixed(4);
    const d = pageRings(doc).map((r) => `M${r.map(([x, y]) => `${mm(x - x0)} ${mm(y1 - y)}`).join('L')}Z`).join('');
    saveText(`<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${mm(s.width)}mm" height="${mm(s.height)}mm" viewBox="0 0 ${mm(s.width)} ${mm(s.height)}"><path fill-rule="evenodd" fill="#9aabb9" stroke="#10151a" stroke-width="${mm(s.width / 600)}" d="${d}"/></svg>\n`, `${name}-section.svg`, 'image/svg+xml');
  });
  const tables = (s: CutSection) => [...sectionGroups(doc, s, torsion, units), ...(held && summary ? [modelFacts(doc, summary)].filter((f) => !!f).map((f) => modelGroup(doc, f!, units)) : [])];
  const exportCsv = need((s) => saveText('﻿' + csv([['Group', 'Property', 'Value', 'Unit'], ...tables(s).flatMap((g) => g.rows.map((r) => [g.title, r.name, r.plain ?? r.value, r.unit]))]), `${name}-properties.csv`, 'text/csv'));
  const exportPicture = async () => {
    const url = held ? picture(2400, 1600) : null;
    if (!url) { notify('There is no model to take a picture of.'); return; }
    saveBlob(await dataBlob(url), `${name}-model.png`);
  };
  const report = need((s) => {
    const where = cutLabel(doc, (m) => `${formatNumber(fromSI(m, units.length), 5)} ${units.length}`);
    const source: [string, string][] = doc.model
      ? [['Model', doc.model.fileName], ['File units', UNIT_NAMES[doc.units]], ['Plane', `${where}; seen ${SEEN[doc.plane.axis]}`],
        ...(doc.plane.tiltX || doc.plane.tiltY ? [['Tilt', `${formatNumber(doc.plane.tiltX, 4)}° about the section’s x, ${formatNumber(doc.plane.tiltY, 4)}° about its y`] as [string, string]] : []),
        ...(doc.model.parts.some((p) => p.hidden) ? [['Parts left out', doc.model.parts.filter((p) => p.hidden).map((p) => p.name).join(', ')] as [string, string]] : [])]
      : [['Drawing', doc.drawing ?? '–'], ['Drawing units', UNIT_NAMES[doc.units]]];
    if (doc.turn || doc.mirror) source.push(['On the page', [doc.turn ? `turned ${doc.turn * 90}°` : '', doc.mirror ? 'mirrored' : ''].filter(Boolean).join(', ')]);
    const out: ReportTable[] = [{ title: 'Where the section is taken', rows: source }, ...tables(s).map((g) => ({ title: g.title, rows: g.rows.map((r): [string, string] => [r.name, `${r.value} ${r.unit}`]) }))];
    printReport({
      title: doc.name, subtitle: `Cross-section from CAD, ${new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}`, notes, figureSvg: figure(), tables: out,
      footnote: 'Area, centroid and second moments are exact integrals over the outlines of the cut. Plastic moduli are taken about the axes that halve the area. The torsion constant and shear centre come from Saint-Venant’s warping function, solved by boundary elements on the outline. Curved faces in the model are flat facets, as fine as the file was exported, so properties of round sections sit slightly under the true values. Volume, mass and inertia are for the parts as solids of the chosen material. For early sizing and checking, not a substitute for the CAD system’s own figures on a released drawing.',
    });
  });

  const fileMenu: MenuItem[] = [
    { label: `Open a model or drawing (${MODEL_KINDS})…`, run: () => void importFile(), separatorBefore: true },
    { label: 'Export drawing sheet (SVG)', run: () => saveText(figure(), `${name}.svg`, 'image/svg+xml'), separatorBefore: true },
    { label: 'Export drawing sheet (PNG)', run: async () => saveBlob(await svgToPng(figure(), SHEET.W, SHEET.H, 2), `${name}.png`) },
    { label: 'Export section outline (DXF)', run: exportDxf },
    { label: 'Export section outline (SVG)', run: exportOutline },
    { label: 'Export picture of the model (PNG)', run: () => void exportPicture() },
    { label: 'Export properties (CSV)', run: exportCsv },
    { label: 'Print report or save as PDF…', run: report },
  ];

  const onDrop = (e: DragEvent) => { const f = e.dataTransfer.files?.[0]; if (f) { e.preventDefault(); void importFile(f); } };
  const mode: ViewMode = doc.model ? view : 'section';
  const q = (si: number, unit: string) => `${fig(fromSI(si, unit), 4)} ${unit}`;
  const empty = doc.model ? (state.status === 'loading' ? 'Reading the model…' : 'The plane does not pass through any part here.') : 'Open a model to cut it with a plane, or a drawing of a section.';

  return (
    <Shell
      fileMenu={fileMenu}
      ribbon={<>
        <div className="grp"><ToolButton icon="undo" label="Undo" disabled={!past.length} onClick={undo} /><ToolButton icon="redo" label="Redo" disabled={!future.length} onClick={redo} /></div>
        <div className="grp"><ToolButton icon="import" label="Open file" title={`Bring in a model or a drawing: ${MODEL_KINDS}`} onClick={() => void importFile()} /></div>
        <div className="grp">
          <ToolButton icon="middle" label="Middle" title="Put the plane halfway along the model" disabled={!doc.model} onClick={() => commit((d) => movePlane(d, middleOf(d, d.plane.axis)))} />
          <ToolButton icon="turn" label="Turn" title="Turn the section a quarter turn on the page" disabled={!section} onClick={() => commit((d) => ({ ...d, turn: ((d.turn + 1) % 4) as SectionDoc['turn'] }))} />
          <ToolButton icon="flip" label="Mirror" title="Look at the section from the other side" disabled={!section} active={doc.mirror} onClick={() => commit((d) => ({ ...d, mirror: !d.mirror }))} />
        </div>
        <div className="grp end">
          <button className="btn-plain" onClick={report}><Icon name="report" />Report</button>
          <button className="btn-go" onClick={() => saveText(figure(), `${name}.svg`, 'image/svg+xml')}><Icon name="export" />Export drawing</button>
        </div>
      </>}
      left={<><PanelHead title="Model" note={doc.model ? `${doc.model.parts.length} ${doc.model.parts.length === 1 ? 'part' : 'parts'}` : ''} /><SectionTree doc={doc} summary={held ? summary : null} /></>}
      viewLabel="Section"
      hint={doc.model ? 'Drag the arrow on the plane to move the cut, or use the arrow keys. Drag to turn the model, right-drag to pan, scroll to zoom.' : undefined}
      viewport={
        <div className={`canvas split mode-${mode}`} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
          {doc.model && <div className="pane model">
            <Section3D engine={held ? engine : null} revision={revision} hidden={hidden} frame={frame} axis={doc.plane.axis} regions={regions} onDragStart={checkpoint} onDrag={(at) => live((d) => movePlane(d, at))} />
            <div className="canvas-bar left">{LOOKS.map((l) => <button key={l.dir} title={l.title} onClick={() => set({ look: { dir: l.dir, n: useSectionUi.getState().look.n + 1 } })}>{l.label}</button>)}</div>
            {state.status === 'missing' && <div className="canvas-empty"><b>The model file is not on this computer.</b><br />The section as last cut is kept. Open the file again to move the plane.</div>}
          </div>}
          <SectionCanvas doc={doc} section={section} torsion={torsion} units={units} empty={empty} />
          {doc.model && <div className="canvas-bar right"><Segmented value={view} options={VIEWS} onChange={(v) => set({ view: v })} /></div>}
          {busy && <div className="canvas-msg info">{busy}</div>}
          {error && <div className="canvas-msg">{error}</div>}
        </div>
      }
      right={<SectionInspector doc={doc} section={section} error={error} torsion={torsion} summary={held ? summary : null} units={units} onImport={() => void importFile()} />}
      status={<>
        <span>{doc.model ? cutLabel(doc, (m) => q(m, units.length)) : doc.drawing ?? 'No file open'}</span>
        {section && <span>Area <span className="num">{q(section.props.area, units.area)}</span></span>}
        {section && <span>Second moment, x <span className="num">{q(section.props.Ix, units.second)}</span></span>}
        <span className="right">
          {state.status === 'failed' ? <span className="badc">Could not read the model</span> : state.status === 'loading' ? <span>Reading the model…</span>
            : held && summary ? <span title="Held and cut by the Rust solver, running as WebAssembly">{summary.triangles.toLocaleString('en-US')} faces</span> : null}
        </span>
      </>}
    />
  );
}
