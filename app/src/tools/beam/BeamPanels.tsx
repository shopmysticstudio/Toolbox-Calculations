import { Fragment } from 'react';
import { MATERIALS, SECTION_LABELS, formatNumber, fromSI, type SectionShape } from '@tbx/core';
import { CheckRow, NumField, PanelHead, PlainNumField, ReadOnly, Segmented, SelectField, TextField } from '../../design/ui';
import { Icon } from '../../design/icons';
import { describeItem, removeItem, useBeam, useBeamUi, type BeamAnalysis, type BeamDoc, type BeamLoad, type BeamSupport, type SupportType } from './model';
import type { BeamUnits } from './BeamDrawing';

const fmt = (si: number, unit: string, sig = 4) => formatNumber(fromSI(si, unit), sig);

const SECTION_DEFAULTS: Record<Exclude<SectionShape['kind'], 'polygon'>, SectionShape> = {
  rect: { kind: 'rect', b: 0.04, h: 0.06 },
  round: { kind: 'round', d: 0.03 },
  tube: { kind: 'tube', d: 0.0483, t: 0.0032 },
  box: { kind: 'box', b: 0.05, h: 0.05, t: 0.003 },
  ibeam: { kind: 'ibeam', h: 0.2, b: 0.1, tw: 0.0056, tf: 0.0085 },
  channel: { kind: 'channel', h: 0.1, b: 0.05, tw: 0.006, tf: 0.0085 },
  angle: { kind: 'angle', a: 0.05, b: 0.05, t: 0.005 },
  tee: { kind: 'tee', b: 0.08, h: 0.08, tw: 0.009, tf: 0.009 },
};
const DIM_LABELS: Record<string, string> = { b: 'Width', h: 'Height', d: 'Outside diameter', t: 'Wall thickness', tw: 'Web thickness', tf: 'Flange thickness', a: 'Vertical leg' };

/** Dimension inputs for a section shape; shared with the rod tool. */
export function SectionFields({ section, onChange, unit }: { section: SectionShape; onChange: (s: SectionShape) => void; unit: string }) {
  const standard = (Object.keys(SECTION_DEFAULTS) as (keyof typeof SECTION_DEFAULTS)[]).map((k) => ({ value: k as string, label: SECTION_LABELS[k] }));
  // a section cut from a CAD model has no sizes to type: it can only be swapped for a standard one
  if (section.kind === 'polygon') return (
    <>
      <label title="Cut from a CAD model. Choose a standard shape to replace it.">Section</label>
      <SelectField label="Section" value="polygon" options={[{ value: 'polygon', label: section.label ? `From CAD: ${section.label}` : 'From CAD' }, ...standard]}
        onChange={(k) => { if (k !== 'polygon') onChange(SECTION_DEFAULTS[k as keyof typeof SECTION_DEFAULTS]); }} />
    </>
  );
  const dims = Object.entries(section).filter(([k]) => k !== 'kind') as [string, number][];
  return (
    <>
      <label>Section</label>
      <SelectField label="Section" value={section.kind} onChange={(k) => onChange(SECTION_DEFAULTS[k as keyof typeof SECTION_DEFAULTS])}
        options={(Object.keys(SECTION_DEFAULTS) as (keyof typeof SECTION_DEFAULTS)[]).map((k) => ({ value: k, label: SECTION_LABELS[k] }))} />
      {dims.map(([k, v]) => (
        <span key={k} style={{ display: 'contents' }}>
          <label>{section.kind === 'angle' && k === 'b' ? 'Horizontal leg' : section.kind === 'angle' && k === 't' ? 'Thickness' : DIM_LABELS[k] ?? k}</label>
          <NumField label={DIM_LABELS[k] ?? k} value={v} dim="length" unit={unit} above={0} onChange={(si) => onChange({ ...section, [k]: si } as SectionShape)} />
        </span>
      ))}
    </>
  );
}

export const materialOptions = MATERIALS.map((m) => ({ value: m.id, label: m.name, group: m.group }));

export function BeamTree({ doc, unit }: { doc: BeamDoc; unit: string }) {
  const { selection, select } = useBeamUi();
  const row = (it: BeamSupport | BeamLoad, icon: string, note: string) => (
    <li key={it.id} className={`l1 pick${it.id === selection ? ' on' : ''}`} onClick={() => select(it.id)}><Icon name={icon} />{describeItem(it)}<em>{note}</em></li>
  );
  const u = unit;
  const pos = (x: number) => `${fmt(x, u)} ${u}`;
  return (
    <ul className="tree model">
      <li className={`head pick${selection === null ? ' on' : ''}`} onClick={() => select(null)}><Icon name="beam" />{doc.name}</li>
      <li className="head"><Icon name="pin" />Supports</li>
      {doc.supports.length === 0 && <li className="empty">None yet</li>}
      {doc.supports.map((s) => row(s, s.type === 'roller' ? 'rollerSupport' : s.type, pos(s.x)))}
      <li className="head"><Icon name="load" />Loads</li>
      {doc.loads.length === 0 && <li className="empty">None yet</li>}
      {doc.loads.map((l) => row(l, l.type === 'point' ? 'load' : l.type === 'dist' ? 'udl' : 'moment', l.type === 'dist' ? `${fmt(Math.min(l.x0, l.x1), u)}–${pos(Math.max(l.x0, l.x1))}` : pos(l.x)))}
    </ul>
  );
}

export function BeamInspector({ doc, analysis, units }: { doc: BeamDoc; analysis: BeamAnalysis; units: BeamUnits }) {
  const { commit } = useBeam.getState();
  const { selection, select } = useBeamUi();
  const item = [...doc.supports, ...doc.loads].find((i) => i.id === selection);
  const L = doc.length;
  const within = (x: number) => Math.min(L, Math.max(0, x));
  const patchSupport = (id: string, p: Partial<BeamSupport>) => commit((d) => ({ ...d, supports: d.supports.map((s) => (s.id === id ? { ...s, ...p } : s)) }));
  const patchLoad = (id: string, p: object) => commit((d) => ({ ...d, loads: d.loads.map((l) => (l.id === id ? ({ ...l, ...p } as BeamLoad) : l)) }));
  const remove = (id: string) => { commit((d) => removeItem(d, id)); select(null); };
  const actions = (id: string) => <div className="row-actions"><button className="danger" onClick={() => remove(id)}>Delete</button></div>;

  if (!item) {
    const s = analysis.section;
    return (
      <>
        <PanelHead title={doc.name} note="Beam" />
        <div className="props">
          <label>Name</label><TextField label="Name" value={doc.name} onChange={(name) => commit((d) => ({ ...d, name }))} />
          <label>Length</label>
          <NumField label="Length" value={L} dim="length" unit={units.length} above={0} onChange={(len) => commit((d) => ({
            ...d, length: len,
            supports: d.supports.map((q) => ({ ...q, x: Math.min(len, q.x) })),
            loads: d.loads.map((q) => (q.type === 'dist' ? { ...q, x0: Math.min(len, q.x0), x1: Math.min(len, q.x1) } : { ...q, x: Math.min(len, q.x) })),
          }))} />
          <label>Material</label>
          <SelectField label="Material" value={doc.materialId} options={materialOptions} onChange={(materialId) => commit((d) => ({ ...d, materialId }))} />
          <SectionFields section={doc.section} unit={units.length} onChange={(section) => commit((d) => ({ ...d, section }))} />
          {s && <>
            <span className="lbl">Area</span><ReadOnly value={fmt(s.area, units.length + '²')} unit={units.length + '²'} />
            <span className="lbl">Second moment</span><ReadOnly value={fmt(s.Ix, units.length + '⁴')} unit={units.length + '⁴'} />
            <span className="lbl">Section modulus</span><ReadOnly value={fmt(s.Zx, units.length + '³')} unit={units.length + '³'} />
            <span className="lbl">Mass</span><ReadOnly value={fmt(s.area * L * analysis.material.rho, units.length === 'in' ? 'lb' : 'kg', 3)} unit={units.length === 'in' ? 'lb' : 'kg'} />
          </>}
          <label>Deflection limit, span /</label><PlainNumField label="Deflection limit ratio" value={doc.deflectionRatio} min={1} onChange={(deflectionRatio) => commit((d) => ({ ...d, deflectionRatio }))} />
          <label>Required safety factor</label><PlainNumField label="Required safety factor" value={doc.requiredSafety} min={1} onChange={(requiredSafety) => commit((d) => ({ ...d, requiredSafety }))} />
        </div>
      </>
    );
  }

  if ('type' in item && (item.type === 'pin' || item.type === 'roller' || item.type === 'fixed' || item.type === 'spring')) {
    return (
      <>
        <PanelHead title={describeItem(item)} note="Support" />
        <div className="props">
          <div className="full"><Segmented<SupportType> value={item.type} onChange={(type) => patchSupport(item.id, { type, k: type === 'spring' ? item.k ?? 1e6 : undefined })}
            options={[{ value: 'pin', label: 'Pin' }, { value: 'roller', label: 'Roller' }, { value: 'fixed', label: 'Fixed' }, { value: 'spring', label: 'Spring' }]} /></div>
          <label>Position</label><NumField label="Position" value={item.x} dim="length" unit={units.length} min={0} onChange={(x) => patchSupport(item.id, { x: within(x) })} />
          {item.type === 'spring' && <><label>Stiffness</label><NumField label="Stiffness" value={item.k ?? 1e6} dim="stiffness" unit={units.length === 'in' ? 'lbf/in' : 'N/mm'} above={0} onChange={(k) => patchSupport(item.id, { k })} /></>}
          {item.type === 'fixed' && <p className="hintline">Holds both deflection and slope.</p>}
          {actions(item.id)}
        </div>
      </>
    );
  }

  const load = item as BeamLoad;
  return (
    <>
      <PanelHead title={describeItem(load)} note="Load" />
      <div className="props">
        {load.type === 'point' && <>
          <label>Position</label><NumField label="Position" value={load.x} dim="length" unit={units.length} min={0} onChange={(x) => patchLoad(load.id, { x: within(x) })} />
          <label>Force, downward</label><NumField label="Force" value={-load.F} dim="force" unit={units.force} onChange={(F) => patchLoad(load.id, { F: -F })} />
          <p className="hintline">A negative value pushes upward.</p>
        </>}
        {load.type === 'moment' && <>
          <label>Position</label><NumField label="Position" value={load.x} dim="length" unit={units.length} min={0} onChange={(x) => patchLoad(load.id, { x: within(x) })} />
          <label>Moment, clockwise</label><NumField label="Moment" value={-load.M} dim="moment" unit={units.moment} onChange={(M) => patchLoad(load.id, { M: -M })} />
          <p className="hintline">A negative value turns counter-clockwise.</p>
        </>}
        {load.type === 'dist' && <>
          <label>Starts at</label><NumField label="Start" value={load.x0} dim="length" unit={units.length} min={0} onChange={(x0) => patchLoad(load.id, { x0: Math.min(within(x0), load.x1) })} />
          <label>Ends at</label><NumField label="End" value={load.x1} dim="length" unit={units.length} min={0} onChange={(x1) => patchLoad(load.id, { x1: Math.max(within(x1), load.x0) })} />
          <label>Load at start, downward</label><NumField label="Load at start" value={-load.w0} dim="lineLoad" unit={units.lineLoad} onChange={(w) => patchLoad(load.id, load.w0 === load.w1 ? { w0: -w, w1: -w } : { w0: -w })} />
          <label>Load at end, downward</label><NumField label="Load at end" value={-load.w1} dim="lineLoad" unit={units.lineLoad} onChange={(w) => patchLoad(load.id, { w1: -w })} />
          <p className="hintline">Changing the start value of a uniform load changes both ends.</p>
        </>}
        {actions(load.id)}
      </div>
    </>
  );
}

export function BeamChecksPanel({ doc, analysis, units }: { doc: BeamDoc; analysis: BeamAnalysis; units: BeamUnits }) {
  const { checks: c, result, material, span } = analysis;
  if (!c || !result) {
    return <><PanelHead title="Checks" /><div className="checks"><div className="msg bad">{analysis.error ?? 'No result yet.'}</div></div></>;
  }
  const stressU = units.length === 'in' ? 'ksi' : 'MPa';
  const sf = (v: number) => (Number.isFinite(v) ? (v >= 100 ? '>100' : formatNumber(v, 3)) : '–');
  const counts = [c.bendingVerdict, c.shearVerdict, c.deflectionVerdict].filter(Boolean);
  const failing = counts.filter((v) => v === 'fail').length, low = counts.filter((v) => v === 'low').length;
  const note = failing ? `${failing} failing` : low ? `${low} low` : 'All pass';
  const req = doc.requiredSafety;

  let advice: { cls: string; text: string };
  if (c.deflectionVerdict === 'fail' && c.bendingVerdict !== 'fail') {
    const need = c.deflection / (c.deflectionLimit ?? 1);
    advice = { cls: 'bad', text: `Bends ${fmt(c.deflection, units.deflection, 3)} ${units.deflection}, limit is ${fmt(c.deflectionLimit ?? 0, units.deflection, 3)} ${units.deflection}. The section needs about ${formatNumber(need, 2)}× the second moment of area, or a shorter span.` };
  } else if (c.bendingVerdict === 'fail') {
    advice = { cls: 'bad', text: `Bending stress is above yield (${fmt(material.Sy, stressU, 3)} ${stressU}). Use a deeper section or a stronger material.` };
  } else if (c.shearVerdict === 'fail') {
    advice = { cls: 'bad', text: 'Shear stress is above the shear yield strength. Use a section with more web area.' };
  } else if (c.overall === 'low') {
    advice = { cls: '', text: `It holds, but with less than the required safety factor of ${formatNumber(req, 3)}.` };
  } else advice = { cls: 'ok', text: 'The beam carries these loads within the stress and deflection limits.' };

  return (
    <>
      <PanelHead title="Checks" note={note} />
      <div className="checks">
        <CheckRow name="Bending stress" value={`SF ${sf(c.bendingSafety)}`} verdict={c.bendingVerdict} used={c.bendingStress / material.Sy} allowed={1 / req}
          sub={`${fmt(c.bendingStress, stressU, 3)} ${stressU} against yield ${fmt(material.Sy, stressU, 3)} ${stressU}`} />
        <CheckRow name="Shear stress" value={`SF ${sf(c.shearSafety)}`} verdict={c.shearVerdict} used={c.shearStress / (0.577 * material.Sy)} allowed={1 / req}
          sub={`${fmt(c.shearStress, stressU, 3)} ${stressU} at the neutral axis`} />
        {c.deflectionLimit !== undefined && c.deflectionVerdict && (
          <CheckRow name="Deflection" value={`${fmt(c.deflection, units.deflection, 3)} ${units.deflection}`} verdict={c.deflectionVerdict} used={c.deflection / c.deflectionLimit / 1.5} allowed={1 / 1.5}
            sub={`Limit ${fmt(c.deflectionLimit, units.deflection, 3)} ${units.deflection} (${fmt(span, units.length)} ${units.length} / ${formatNumber(doc.deflectionRatio, 4)})`} />
        )}
        <div className={`msg ${advice.cls}`}>{advice.text}</div>
      </div>
      <PanelHead title="Results" />
      <div className="kv">
        {result.reactions.map((r, i) => (
          <Fragment key={i}>
            <span>Reaction at {fmt(r.x, units.length)} {units.length}</span>
            <span>{fmt(r.F, units.force, 3)} {units.force}{Math.abs(r.M) > 1e-9 ? `, ${fmt(r.M, units.moment, 3)} ${units.moment}` : ''}</span>
          </Fragment>
        ))}
        <span>Largest moment</span><span>{fmt(result.maxMoment.value, units.moment, 3)} {units.moment} at {fmt(result.maxMoment.x, units.length)}</span>
        <span>Largest shear</span><span>{fmt(result.maxShear.value, units.force, 3)} {units.force}</span>
        <span>Largest deflection</span><span>{fmt(result.maxDeflection.value, units.deflection, 3)} {units.deflection} at {fmt(result.maxDeflection.x, units.length)}</span>
        <span>Largest slope</span><span>{formatNumber(result.maxSlope.value * 1000, 3)} mrad</span>
      </div>
    </>
  );
}
