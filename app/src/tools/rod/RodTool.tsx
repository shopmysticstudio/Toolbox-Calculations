import { useEffect, useMemo, useRef, type PointerEvent as RPointerEvent } from 'react';
import { EFFECTIVE_LENGTH, formatNumber, fromSI, SECTION_LABELS, type EndCondition, type SurfaceFinish } from '@tbx/core';
import { Shell, ToolButton, type MenuItem } from '../../design/Shell';
import { CheckRow, NumField, PanelHead, PlainNumField, ReadOnly, SelectField, TextField } from '../../design/ui';
import { Icon } from '../../design/icons';
import { DRAWING_DEFS } from '../../drawing/theme';
import { useSettings } from '../../state/settings';
import { activeItem, useWorkspace } from '../../state/workspace';
import { safeName, saveBlob, saveText, svgToPng } from '../../export/files';
import { SHEET } from '../../export/sheet';
import { printReport, type ReportTable } from '../../export/report';
import { useSize } from '../beam/BeamCanvas';
import { materialOptions, SectionFields } from '../beam/BeamPanels';
import { rodFigure, rodUnits } from './figure';
import { RodDrawing, rodSpan, type RodUnits } from './RodDrawing';
import { analyse, CYCLE_LABELS, END_LABELS, useRod, type LoadCycle, type RodAnalysis, type RodDoc } from './model';

const ENDS: { id: EndCondition; icon: string; label: string }[] = [
  { id: 'pinned-pinned', icon: 'pin', label: 'Pin, pin' }, { id: 'fixed-free', icon: 'fixed', label: 'Fixed, free' },
  { id: 'fixed-pinned', icon: 'fixed', label: 'Fixed, pin' }, { id: 'fixed-fixed', icon: 'fixed', label: 'Fixed, fixed' },
];
const cycleOptions = (Object.keys(CYCLE_LABELS) as LoadCycle[]).map((value) => ({ value, label: CYCLE_LABELS[value] }));
const surfaceOptions: { value: SurfaceFinish; label: string }[] = [{ value: 'ground', label: 'Ground' }, { value: 'machined', label: 'Machined or cold drawn' }, { value: 'hot-rolled', label: 'Hot rolled' }, { value: 'forged', label: 'As forged' }];

function RodCanvas({ doc, analysis, units, snap }: { doc: RodDoc; analysis: RodAnalysis; units: RodUnits; snap: number }) {
  const [ref, size] = useSize<HTMLDivElement>();
  const { live, checkpoint } = useRod.getState();
  const drag = useRef<{ px: number; length: number; moved: boolean } | null>(null);
  const onDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (!(e.target as Element).closest('[data-handle]')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { px: e.clientX, length: doc.length, moved: false };
  };
  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved) { if (Math.abs(e.clientX - d.px) < 3) return; d.moved = true; checkpoint(); }
    // the drawing always fills the width, so dragging scales the length in proportion
    const span = rodSpan(size.w), ratio = Math.max(0.05, 1 + (e.clientX - d.px) / (span.x1 - span.x0));
    const raw = d.length * ratio;
    live((cur) => ({ ...cur, length: e.altKey ? raw : Math.max(snap, Math.round(raw / snap) * snap) }));
  };
  return (
    <div className="canvas" ref={ref}>
      <svg className="drawing t-cad" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        <defs dangerouslySetInnerHTML={{ __html: DRAWING_DEFS }} />
        <RodDrawing doc={doc} analysis={analysis} W={size.w} H={size.h} units={units} interactive />
      </svg>
      {analysis.error && <div className="canvas-msg" role="alert">{analysis.error}</div>}
    </div>
  );
}

export function RodTool() {
  const { doc, past, future, undo, redo, commit } = useRod();
  const system = useSettings((s) => s.system);
  const notes = useWorkspace((w) => activeItem(w)?.notes ?? '');
  const units = useMemo(() => rodUnits(system), [system]);
  const analysis = useMemo(() => analyse(doc), [doc]);
  const set = (p: Partial<RodDoc>) => commit((d) => ({ ...d, ...p }));
  const u = units;
  const f = (si: number, unit: string, sig = 4) => formatNumber(fromSI(si, unit), sig);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  const figure = () => rodFigure(doc, units, analysis);
  const exportSvg = () => saveText(figure(), `${safeName(doc.name)}.svg`, 'image/svg+xml');
  const report = () => printReport(rodReport(doc, analysis, units, notes, figure()));
  const fileMenu: MenuItem[] = [
    { label: 'Export drawing sheet (SVG)', run: exportSvg, separatorBefore: true },
    { label: 'Export drawing sheet (PNG)', run: async () => saveBlob(await svgToPng(figure(), SHEET.W, SHEET.H, 2), `${safeName(doc.name)}.png`) },
    { label: 'Print report or save as PDF…', run: report },
  ];
  const a = analysis, s = a.section;
  const tension = doc.axial >= 0;

  return (
    <Shell
      fileMenu={fileMenu}
      ribbon={<>
        <div className="grp"><ToolButton icon="undo" label="Undo" disabled={!past.length} onClick={undo} /><ToolButton icon="redo" label="Redo" disabled={!future.length} onClick={redo} /></div>
        <div className="grp">{ENDS.map((e) => <ToolButton key={e.id} icon={e.icon} label={e.label} title={END_LABELS[e.id]} active={doc.ends === e.id} onClick={() => set({ ends: e.id })} />)}</div>
        <div className="grp end">
          <button className="btn-plain" onClick={report}><Icon name="report" />Report</button>
          <button className="btn-go" onClick={exportSvg}><Icon name="export" />Export drawing</button>
        </div>
      </>}
      left={<><PanelHead title="Model" /><ul className="tree model">
        <li className="head on"><Icon name="rod" />{doc.name}</li>
        <li className="l1"><Icon name="section" />{SECTION_LABELS[doc.section.kind]}<em>{f(doc.length, u.length)} {u.length}</em></li>
        <li className="l1"><Icon name="fixed" />{END_LABELS[doc.ends]}</li>
        {doc.axial !== 0 && <li className="l1"><Icon name="load" />{tension ? 'Tension' : 'Compression'}<em>{f(Math.abs(doc.axial), u.force)} {u.force}</em></li>}
        {doc.torque !== 0 && <li className="l1"><Icon name="torque" />Torque<em>{f(Math.abs(doc.torque), u.torque)} {u.torque}</em></li>}
        {doc.moment !== 0 && <li className="l1"><Icon name="moment" />Bending<em>{f(Math.abs(doc.moment), u.torque)} {u.torque}</em></li>}
      </ul></>}
      viewLabel="Setup and buckling"
      hint="Drag the square handle at the right end to change the length. Pick the end fixings in the toolbar."
      viewport={<RodCanvas doc={doc} analysis={analysis} units={units} snap={system === 'metric' ? (doc.length > 0.3 ? 0.005 : 0.001) : 0.00635} />}
      right={<>
        <PanelHead title={doc.name} note="Rod, column or shaft" />
        <div className="props">
          <label>Name</label><TextField label="Name" value={doc.name} onChange={(name) => set({ name })} />
          <label>Length</label><NumField label="Length" value={doc.length} dim="length" unit={u.length} above={0} onChange={(length) => set({ length })} />
          <label>Material</label><SelectField label="Material" value={doc.materialId} options={materialOptions} onChange={(materialId) => set({ materialId })} />
          <SectionFields section={doc.section} unit={u.length} onChange={(section) => set({ section })} />
          <label>End fixings</label><SelectField label="End fixings" value={doc.ends} options={(Object.keys(END_LABELS) as EndCondition[]).map((value) => ({ value, label: END_LABELS[value] }))} onChange={(ends) => set({ ends })} />
          <span className="hintline">Loads</span>
          <label>Axial force, tension +</label><NumField label="Axial force" value={doc.axial} dim="force" unit={u.force} onChange={(axial) => set({ axial })} />
          <label>Torque</label><NumField label="Torque" value={doc.torque} dim="moment" unit={u.torque} onChange={(torque) => set({ torque })} />
          <label>Bending moment</label><NumField label="Bending moment" value={doc.moment} dim="moment" unit={u.torque} onChange={(moment) => set({ moment })} />
          <label>Load cycle</label><SelectField label="Load cycle" value={doc.cycle} options={cycleOptions} onChange={(cycle) => set({ cycle })} />
          {doc.cycle !== 'steady' && <><label>Surface</label><SelectField label="Surface" value={doc.surface} options={surfaceOptions} onChange={(surface) => set({ surface })} /></>}
          <span className="hintline">Required margins</span>
          <label>Safety factor</label><PlainNumField label="Required safety factor" value={doc.requiredSafety} min={1} onChange={(requiredSafety) => set({ requiredSafety })} />
          <label>Buckling safety factor</label><PlainNumField label="Required buckling safety factor" value={doc.requiredBuckling} min={1} onChange={(requiredBuckling) => set({ requiredBuckling })} />
        </div>
        <PanelHead title="Checks" note={a.checks.length ? (a.overall === 'fail' ? 'failing' : a.overall === 'low' ? 'low margin' : 'all pass') : ''} />
        <div className="checks">
          {a.error && <div className="msg bad">{a.error}</div>}
          {a.checks.map((c) => <CheckRow key={c.name} {...c} />)}
          {!a.error && !a.checks.length && <div className="msg">Enter a force, torque or bending moment to check the member.</div>}
          {a.bucklingSafety !== undefined && a.bucklingSafety < doc.requiredBuckling && <div className="msg bad">Buckling margin is short. A larger or hollow section, a shorter length or stiffer end fixings raise it most.</div>}
        </div>
        {s && <><PanelHead title="Results" />
          <div className="kv">
            <span>Axial stress</span><span>{f(a.axialStress, u.stress)} {u.stress}</span>
            {doc.moment !== 0 && <><span>Bending stress</span><span>{f(a.bendingStress, u.stress)} {u.stress}</span></>}
            {doc.torque !== 0 && <><span>Shear stress</span><span>{f(a.shearStress, u.stress)} {u.stress}</span></>}
            <span>Equivalent stress</span><span>{f(a.equivalent, u.stress)} {u.stress}</span>
            <span>{tension ? 'Stretch' : 'Shortening'}</span><span>{f(Math.abs(a.extension), u.length, 3)} {u.length}</span>
            {a.twist !== undefined && <><span>Twist</span><span>{formatNumber(Math.abs(a.twist) * 180 / Math.PI, 3)}°</span></>}
            {a.buckling && <><span>Buckling load</span><span>{f(a.buckling.criticalLoad, u.force)} {u.force}</span><span>Slenderness</span><span>{a.buckling.slenderness.toFixed(1)} ({a.buckling.method})</span></>}
            <span>Area</span><span>{formatNumber(s.area * 1e6, 4)} mm²</span>
          </div>
          <div className="props"><span className="lbl">Mass</span><ReadOnly value={formatNumber(s.area * doc.length * a.material.rho, 3)} unit="kg" /></div></>}
      </>}
      status={<>
        <span>Length <span className="num">{f(doc.length, u.length, 5)} {u.length}</span></span>
        <span>K <span className="num">{EFFECTIVE_LENGTH[doc.ends]}</span></span>
        <span className="right">{a.checks.length > 0 && <span className={a.overall === 'fail' ? 'badc' : a.overall === 'pass' ? 'okc' : ''}>{a.overall === 'fail' ? 'Does not pass' : a.overall === 'low' ? 'Passes with low margin' : 'Passes'}</span>}</span>
      </>}
    />
  );
}

function rodReport(doc: RodDoc, a: RodAnalysis, u: RodUnits, notes: string, figureSvg: string) {
  const f = (si: number, unit: string, sig = 4) => `${formatNumber(fromSI(si, unit), sig)} ${unit}`;
  const tables: ReportTable[] = [
    { title: 'Member', rows: [
      ['Length', f(doc.length, u.length, 5)], ['Section', SECTION_LABELS[doc.section.kind]], ...(a.section ? [['Area', `${formatNumber(a.section.area * 1e6, 4)} mm²`] as [string, string]] : []),
      ['Material', a.material.name], ['Yield strength', f(a.material.Sy, u.stress)], ['End fixings', `${END_LABELS[doc.ends]} (K = ${EFFECTIVE_LENGTH[doc.ends]})`],
    ] },
    { title: 'Loads', rows: [['Axial force, tension positive', f(doc.axial, u.force)], ['Torque', f(doc.torque, u.torque)], ['Bending moment', f(doc.moment, u.torque)], ['Load cycle', CYCLE_LABELS[doc.cycle]]] },
    { title: 'Results', rows: [
      ['Axial stress', f(a.axialStress, u.stress)], ['Equivalent (von Mises) stress', f(a.equivalent, u.stress)], ['Change in length', f(a.extension, u.length, 3)],
      ...(a.buckling ? [['Buckling load', `${f(a.buckling.criticalLoad, u.force)} (${a.buckling.method}, slenderness ${a.buckling.slenderness.toFixed(1)})`] as [string, string]] : []),
    ] },
    { title: 'Checks', rows: a.checks.map((c): [string, string] => [c.name, `${c.value}; ${c.sub}`]) },
  ];
  return { title: doc.name, subtitle: `Rod, column and shaft calculation, ${new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}`, notes, figureSvg, tables,
    footnote: 'Straight, centrally loaded member. Buckling by Euler for slender columns and the J. B. Johnson parabola for shorter ones, with theoretical effective lengths. Fatigue by modified Goodman with Marin factors at 99 % reliability. An engineering check, not a certified code calculation.' };
}
