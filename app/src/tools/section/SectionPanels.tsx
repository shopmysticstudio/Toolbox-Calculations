import { useMemo } from 'react';
import { formatNumber, fromSI, limitRing, type CutSection, type SectionShape } from '@tbx/core';
import { Icon } from '../../design/icons';
import { NumField, PanelHead, Segmented, SelectField, TextField } from '../../design/ui';
import { activeItem, makeItem, useWorkspace } from '../../state/workspace';
import { materialOptions } from '../beam/BeamPanels';
import { defaultBeam } from '../beam/model';
import { blankRod } from '../rod/model';
import type { MeshSummary } from './engine';
import { fig, modelFacts, modelGroup, sectionGroups, SEEN, type PropGroup, type SectionUnits } from './figure';
import { AXES, cutLabel, planeRange, UNIT_NAMES, UNIT_SCALE, useSection, useSectionUi, type Axis, type LengthUnit, type SectionDoc, type TorsionResult } from './model';

const unitOptions = (Object.keys(UNIT_NAMES) as LengthUnit[]).map((value) => ({ value, label: UNIT_NAMES[value] }));
const RAD = Math.PI / 180;

/** Put the plane somewhere along its axis, kept inside the model. */
export function movePlane(doc: SectionDoc, at: number): SectionDoc {
  if (!doc.model) return doc;
  const { lo, hi } = planeRange(doc.model, doc.plane.axis);
  const next = Math.min(hi, Math.max(lo, at));
  return next === doc.plane.at ? doc : { ...doc, plane: { ...doc.plane, at: next } };
}
export const middleOf = (doc: SectionDoc, axis: Axis) => (doc.model ? (doc.model.min[AXES.indexOf(axis)] + doc.model.max[AXES.indexOf(axis)]) / 2 : 0);

/** Start a beam or a rod that has this section, next to the open calculation, and open it. */
export function sectionInto(kind: 'beam' | 'rod', doc: SectionDoc, section: CutSection, torsion: TorsionResult | null) {
  // a few hundred corners carry the properties to more figures than anyone reads
  const slim = (r: [number, number][]) => limitRing(r, 360);
  const shape: SectionShape = {
    kind: 'polygon', outer: section.regions.map((r) => slim(r.outer)), holes: section.regions.flatMap((r) => r.holes.map(slim)),
    J: torsion && !torsion.error ? torsion.J : undefined, label: doc.name,
  };
  const ws = useWorkspace.getState();
  const made = kind === 'beam'
    ? { ...defaultBeam(), name: `${doc.name}, as a beam`, section: shape, materialId: doc.materialId, length: 2, supports: [{ id: 's1', x: 0, type: 'pin' as const }, { id: 's2', x: 2, type: 'roller' as const }], loads: [] }
    : { ...blankRod(), name: `${doc.name}, as a rod`, section: shape, materialId: doc.materialId };
  ws.addItem(makeItem(kind, made.name, made, activeItem(ws)?.folderId ?? null));
}

export function SectionTree({ doc, summary }: { doc: SectionDoc; summary: MeshSummary | null }) {
  const { commit } = useSection.getState();
  const parts = doc.model?.parts ?? [];
  const hiddenCount = parts.filter((p) => p.hidden).length;
  const setHidden = (pick: (i: number) => boolean) => commit((d) => (d.model ? { ...d, model: { ...d.model, parts: d.model.parts.map((p, i) => ({ name: p.name, ...(pick(i) ? { hidden: true } : {}) })) } } : d));
  return (
    <ul className="tree model">
      <li className="head"><Icon name="section" />{doc.name}</li>
      {!doc.model && !doc.drawing && <li className="empty">Nothing brought in yet</li>}
      {doc.drawing && <><li className="head"><Icon name="outline" />{doc.drawing}</li><li className="l1"><Icon name="outline" />{doc.rings.length} {doc.rings.length === 1 ? 'outline' : 'outlines'}</li></>}
      {doc.model && <li className="head" title={doc.model.fileName}><Icon name="cube" /><span className="clip">{doc.model.fileName}</span></li>}
      {parts.map((p, i) => (
        <li key={i} className={`l1 pick${p.hidden ? ' off' : ''}`} title={p.hidden ? 'Show this part' : 'Hide this part: it is left out of the section'} onClick={() => setHidden((k) => (k === i ? !p.hidden : !!parts[k].hidden))}>
          <Icon name={p.hidden ? 'eyeOff' : 'eye'} /><span className="clip">{p.name || `Part ${i + 1}`}</span>
          <em>{summary?.parts[i] ? `${summary.parts[i].count.toLocaleString('en-US')} faces` : ''}</em>
        </li>
      ))}
      {parts.length > 1 && hiddenCount > 0 && <li className="l1 pick" onClick={() => setHidden(() => false)}><Icon name="eye" />Show all {parts.length} parts</li>}
    </ul>
  );
}

function Groups({ groups }: { groups: PropGroup[] }) {
  return <>{groups.map((g) => (
    <div key={g.title} className="kv-group">
      <div className="kv-title">{g.title}</div>
      <div className="kv">{g.rows.map((r) => [<span key={r.name} title={r.title}>{r.name}</span>, <span key={`${r.name}v`}>{r.value} {r.unit}</span>])}</div>
    </div>
  ))}</>;
}

interface Props {
  doc: SectionDoc; section: CutSection | null; error?: string; torsion: TorsionResult | null; summary: MeshSummary | null; units: SectionUnits;
  onImport: () => void;
}

export function SectionInspector({ doc, section, error, torsion, summary, units, onImport }: Props) {
  const { commit, live, checkpoint } = useSection.getState();
  const state = useSectionUi((s) => s.model);
  const u = units, scale = UNIT_SCALE[doc.units];
  const facts = useMemo(() => (summary && doc.model ? modelFacts(doc, summary) : null), [doc, summary]);
  const range = doc.model ? planeRange(doc.model, doc.plane.axis) : null;
  const held = state.status === 'ready';
  const setPlane = (p: Partial<SectionDoc['plane']>) => commit((d) => ({ ...d, plane: { ...d.plane, ...p } }));
  const tilt = (label: string, key: 'tiltX' | 'tiltY', title: string) => (
    <><label title={title}>{label}</label><NumField label={label} value={doc.plane[key] * RAD} dim="angle" unit="°" onChange={(rad) => setPlane({ [key]: Math.max(-80, Math.min(80, Math.round((rad / RAD) * 1e6) / 1e6)) })} /></>
  );
  const size = doc.model ? doc.model.max.map((v, i) => fig(fromSI((v - doc.model!.min[i]) * scale, u.length), 4)).join(' × ') : '';
  const where = cutLabel(doc, (m) => `${formatNumber(fromSI(m, u.length), 5)} ${u.length}`);
  const hasSource = !!doc.model || !!doc.drawing;

  return (
    <>
      <PanelHead title={doc.name} note="CAD section" />
      <div className="props">
        <label>Name</label><TextField label="Name" value={doc.name} onChange={(name) => commit((d) => ({ ...d, name }))} />
        {hasSource && <>
          <label title="What one unit in the file stands for. STL and OBJ files do not say; STEP and 3MF files do.">File units</label>
          <SelectField label="File units" value={doc.units} options={unitOptions} onChange={(units) => commit((d) => {
            // a drawing's outlines are already in metres, so they change size with the unit
            const k = UNIT_SCALE[units] / UNIT_SCALE[d.units];
            return { ...d, units, rings: d.model ? d.rings : d.rings.map((r) => r.map(([x, y]): [number, number] => [x * k, y * k])) };
          })} />
          {doc.model && <span className="hintline" title="Along x, y and z. If this is not the size of the part, the file units are wrong.">The model measures {size} {u.length}.</span>}
        </>}
        <label>Material</label><SelectField label="Material" value={doc.materialId} options={materialOptions} onChange={(materialId) => commit((d) => ({ ...d, materialId }))} />
        <div className="row-actions"><button onClick={onImport}>{hasSource ? 'Open another file…' : 'Open a model or drawing…'}</button></div>

        {doc.model && range && <>
          <span className="hintline">Cutting plane</span>
          <label title="The axis of the model the plane is square to">Square to</label>
          <Segmented value={doc.plane.axis} options={AXES.map((a) => ({ value: a, label: a.toUpperCase() }))} onChange={(axis) => commit((d) => ({ ...d, plane: { ...d.plane, axis, at: middleOf(d, axis) } }))} />
          <label title="Where the plane sits along that axis, in the file’s own coordinates">Position</label>
          <NumField label="Position" value={doc.plane.at * scale} dim="length" unit={u.length} sig={6} onChange={(si) => commit((d) => movePlane(d, si / scale))} />
          <input className="full slide" type="range" aria-label="Plane position" min={range.lo} max={range.hi} step={(range.hi - range.lo) / 400} value={doc.plane.at} disabled={!held}
            onPointerDown={checkpoint} onKeyDown={checkpoint} onChange={(e) => live((d) => movePlane(d, Number(e.target.value)))} />
          {tilt('Tilt about x', 'tiltX', 'Tips the plane about the section’s own x axis')}
          {tilt('Tilt about y', 'tiltY', 'Swings the plane about the section’s own y axis')}
          <div className="row-actions">
            <button onClick={() => commit((d) => movePlane(d, middleOf(d, d.plane.axis)))}>Middle</button>
            {(doc.plane.tiltX !== 0 || doc.plane.tiltY !== 0) && <button onClick={() => setPlane({ tiltX: 0, tiltY: 0 })}>Square up</button>}
          </div>
        </>}
        {hasSource && <>
          <span className="hintline">On the page{doc.model ? `: seen ${SEEN[doc.plane.axis]}` : ''}</span>
          <div className="row-actions">
            <button title="Turn the section a quarter turn. Bending properties follow the page: x is across, y is up." onClick={() => commit((d) => ({ ...d, turn: ((d.turn + 1) % 4) as SectionDoc['turn'] }))}>Turn 90°</button>
            <button aria-pressed={doc.mirror} title="Look at the section from the other side" onClick={() => commit((d) => ({ ...d, mirror: !d.mirror }))}>Mirror</button>
          </div>
        </>}
      </div>

      <PanelHead title="Section properties" note={hasSource ? where : ''} />
      <div className="checks">
        {state.status === 'missing' && <div className="msg">The model file is not stored on this computer, so the plane cannot be moved. The section as it was last cut is kept. Open the file again to carry on.</div>}
        {state.status === 'failed' && <div className="msg bad">{state.message}</div>}
        {!hasSource && <div className="msg note">Open a model (STEP, IGES, STL, OBJ, 3MF) to cut it with a plane, or a drawing (DXF, SVG) of a section.</div>}
        {hasSource && !section && <div className="msg">{error ?? (doc.model ? (state.status === 'loading' ? 'Reading the model…' : 'The plane does not pass through any part here.') : 'The drawing has no closed outlines.')}</div>}
        {state.open > 0 && <div className="msg">{state.open} {state.open === 1 ? 'outline does' : 'outlines do'} not close at this plane and {state.open === 1 ? 'is' : 'are'} left out. The model has gaps in its surface there, or the plane lies along a face; move the plane a little.</div>}
        {torsion?.error && <div className="msg">{torsion.error}</div>}
        {section && torsion && !torsion.error && torsion.pieces > 1 && <div className="msg note">The plane cuts {torsion.pieces} separate pieces. Bending properties treat them as one section that stays plane; the torsion constant is the sum of each piece twisting on its own.</div>}
      </div>
      {section && <>
        <Groups groups={sectionGroups(doc, section, torsion, u)} />
        <div className="props">
          <div className="row-actions">
            <button title="Start a beam with this section and material" onClick={() => sectionInto('beam', doc, section, torsion)}>Use in a new beam</button>
            <button title="Start a rod or column with this section and material" onClick={() => sectionInto('rod', doc, section, torsion)}>Use in a new rod</button>
          </div>
        </div>
      </>}

      {facts && <>
        <PanelHead title="Whole model" note={`${facts.triangles.toLocaleString('en-US')} faces`} />
        <Groups groups={[{ ...modelGroup(doc, facts, u), title: doc.model && doc.model.parts.some((p) => p.hidden) ? 'Parts showing' : 'All parts' }]} />
        <div className="checks">
          {facts.open > 0 && <div className="msg">{facts.open.toLocaleString('en-US')} {facts.open === 1 ? 'edge has' : 'edges have'} a face on one side only, so the surface is not closed. Volume, mass and sections through the gaps cannot be relied on. Export the model as a solid, or repair it.</div>}
          {facts.tangled > 0 && <div className="msg note">{facts.tangled.toLocaleString('en-US')} {facts.tangled === 1 ? 'edge is' : 'edges are'} shared by more than two faces: parts touch or overlap there.</div>}
          <div className="msg note">Curved faces are made of flat facets, as fine as the file was exported. Mass is for the parts as solid {materialOptions.find((m) => m.value === doc.materialId)?.label}.</div>
        </div>
      </>}
    </>
  );
}
