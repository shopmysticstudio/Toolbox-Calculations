import { Fragment, useMemo } from 'react';
import {
  BEARINGS, BEARING_TYPE_LABELS, DEG, formatNumber, fromSI, GEAR_MATERIALS, shaftDiameterAt, shaftLength, STANDARD_MODULES_MM,
  type GbBearing, type GbGear, type GbShaft,
} from '@tbx/core';
import { Icon } from '../../design/icons';
import { CheckRow, NumField, PanelHead, PlainNumField, ReadOnly, SelectField, TextField } from '../../design/ui';
import { materialOptions } from '../beam/BeamPanels';
import type { GbUnits } from './GearboxDrawing';
import { bearingOf, findPart, needsRespace, removePart, respaceShafts, useGearbox, useGearboxUi, type GearboxAnalysis, type GearboxDoc } from './model';

const fmt = (si: number, unit: string, sig = 4) => formatNumber(fromSI(si, unit), sig);
const rpm = (w: number) => (Math.abs(w) * 60) / (2 * Math.PI);
const gearMaterialOptions = GEAR_MATERIALS.map((m) => ({ value: m.id, label: m.name }));
const moduleOptions = STANDARD_MODULES_MM.map((m) => ({ value: String(m), label: `${m} mm` }));
const BEARING_ICON = { ball: 'ball', cylindrical: 'roller', tapered: 'roller', thrust: 'thrust' } as const;

export function GearboxTree({ doc, analysis, unit }: { doc: GearboxDoc; analysis: GearboxAnalysis; unit: string }) {
  const { selection, select } = useGearboxUi();
  const mark = (id: string) => { const v = analysis.verdictOf.get(id); return v && v !== 'pass' ? <i className={`dot ${v}`} /> : null; };
  const on = (id: string) => (id === selection ? ' on' : '');
  return (
    <ul className="tree model">
      <li className={`pick head${selection ? '' : ' on'}`} onClick={() => select(null)}><Icon name="gear" />{doc.name}</li>
      {doc.shafts.map((s) => (
        <Fragment key={s.id}>
          <li className={`pick head${on(s.id)}`} onClick={() => select(s.id)}><Icon name="shaft" />{s.name}{mark(s.id)}
            <em>{s.id === doc.inputShaftId ? 'in' : s.id === doc.outputShaftId ? 'out' : ''}</em></li>
          {doc.gears.filter((g) => g.shaftId === s.id).map((g) => (
            <li key={g.id} className={`l1 pick${on(g.id)}`} onClick={() => select(g.id)}><Icon name={g.beta ? 'helical' : 'gear'} />{g.beta ? 'Helical' : 'Spur'} gear z{g.z}{mark(g.id)}<em>m{+(g.mn * 1000).toFixed(3)}</em></li>))}
          {doc.bearings.filter((b) => b.shaftId === s.id).map((b) => (
            <li key={b.id} className={`l1 pick${on(b.id)}`} onClick={() => select(b.id)}><Icon name={BEARING_ICON[bearingOf(b).type]} />Bearing {b.designation}{mark(b.id)}<em>{fmt(b.x - s.x0, unit)} {unit}</em></li>))}
        </Fragment>
      ))}
    </ul>
  );
}

export function GearboxInspector({ doc, analysis, units }: { doc: GearboxDoc; analysis: GearboxAnalysis; units: GbUnits }) {
  const { commit } = useGearbox.getState();
  const { selection, select } = useGearboxUi();
  const part = findPart(doc, selection);
  const res = analysis.result;
  const u = units.length;
  const remove = (id: string) => { commit((d) => removePart(d, id)); select(null); };
  const actions = (id: string, label = 'Delete') => <div className="row-actions"><button className="danger" onClick={() => remove(id)}>{label}</button></div>;
  const patchShaft = (id: string, p: Partial<GbShaft>) => commit((d) => ({ ...d, shafts: d.shafts.map((s) => (s.id === id ? { ...s, ...p } : s)) }));
  const patchGear = (id: string, p: Partial<GbGear>) => commit((d) => ({ ...d, gears: d.gears.map((g) => (g.id === id ? { ...g, ...p } : g)) }));
  const patchBearing = (id: string, p: Partial<GbBearing>) => commit((d) => ({ ...d, bearings: d.bearings.map((b) => (b.id === id ? { ...b, ...p } : b)) }));
  const issues = (id?: string) => res.issues.filter((i) => (id ? i.id === id : !i.id)).map((i) => <div key={i.text} className={`msg${i.severity === 'error' ? ' bad' : ''}`}>{i.text}</div>);
  const shaftOptions = doc.shafts.map((s) => ({ value: s.id, label: s.name }));
  const offer = useMemo(() => needsRespace(doc), [doc.shafts, doc.gears, doc.inputShaftId]); // eslint-disable-line react-hooks/exhaustive-deps
  const respace = offer && <div className="row-actions"><button onClick={() => commit(respaceShafts)} title="Moves shaft axes so that gear pairs which nearly mesh sit at their exact centre distance">Re-space shafts to mesh</button></div>;

  if (!part) {
    return (
      <>
        <PanelHead title={doc.name} note="Gearbox" />
        <div className="props">
          <label>Name</label><TextField label="Name" value={doc.name} onChange={(name) => commit((d) => ({ ...d, name }))} />
          <label>Input shaft</label><SelectField label="Input shaft" value={doc.inputShaftId} options={shaftOptions} onChange={(inputShaftId) => commit((d) => ({ ...d, inputShaftId }))} />
          <label>Output shaft</label><SelectField label="Output shaft" value={doc.outputShaftId} options={shaftOptions} onChange={(outputShaftId) => commit((d) => ({ ...d, outputShaftId }))} />
          <label>Input power</label><NumField label="Input power" value={doc.power} dim="power" unit={units.power} above={0} onChange={(power) => commit((d) => ({ ...d, power }))} />
          <label>Input speed</label><NumField label="Input speed" value={doc.speed} dim="speed" unit="rpm" above={0} onChange={(speed) => commit((d) => ({ ...d, speed }))} />
          <label title="Shock from the driving and driven machines">Application factor</label><PlainNumField label="Application factor" value={doc.KA} min={1} onChange={(KA) => commit((d) => ({ ...d, KA }))} />
          <label title="Uneven load across the face width">Face load factor</label><PlainNumField label="Face load factor" value={doc.KHbeta} min={1} onChange={(KHbeta) => commit((d) => ({ ...d, KHbeta }))} />
          <label title="AGMA quality number, 5 (rough) to 11 (precise)">Gear quality</label><PlainNumField label="Gear quality" value={doc.quality} min={5} integer onChange={(q) => commit((d) => ({ ...d, quality: Math.min(11, q) }))} />
          <label>Efficiency per mesh</label><PlainNumField label="Efficiency per mesh" value={doc.meshEfficiency} min={0.5} onChange={(e) => commit((d) => ({ ...d, meshEfficiency: Math.min(1, e) }))} />
          <label title="Fatigue stress concentration at shoulders and gear seats">Shaft notch factor</label><PlainNumField label="Shaft notch factor" value={doc.Kf} min={1} onChange={(Kf) => commit((d) => ({ ...d, Kf }))} />
          <span className="hintline">Required margins</span>
          <label>Bearing life, hours</label><PlainNumField label="Bearing life in hours" value={doc.requiredLife} min={1} onChange={(requiredLife) => commit((d) => ({ ...d, requiredLife }))} />
          <label>Tooth bending SF</label><PlainNumField label="Tooth bending safety factor" value={doc.minSF} min={1} onChange={(minSF) => commit((d) => ({ ...d, minSF }))} />
          <label>Pitting SH</label><PlainNumField label="Pitting safety factor" value={doc.minSH} min={1} onChange={(minSH) => commit((d) => ({ ...d, minSH }))} />
          <label>Shaft fatigue SF</label><PlainNumField label="Shaft fatigue safety factor" value={doc.minShaft} min={1} onChange={(minShaft) => commit((d) => ({ ...d, minShaft }))} />
          {respace}
          {issues().length > 0 && <div className="full">{issues()}</div>}
        </div>
      </>
    );
  }

  if (part.type === 'shaft') {
    const s = part.item, r = res.shafts.find((q) => q.id === s.id);
    const setSeg = (i: number, p: { len?: number; d?: number }) => patchShaft(s.id, { segs: s.segs.map((q, j) => (j === i ? { ...q, ...p } : q)) });
    return (
      <>
        <PanelHead title={s.name} note="Shaft" />
        <div className="props">
          <label>Name</label><TextField label="Name" value={s.name} onChange={(name) => patchShaft(s.id, { name })} />
          <label>Material</label><SelectField label="Material" value={s.materialId} options={materialOptions} onChange={(materialId) => patchShaft(s.id, { materialId })} />
          <label>Axis position</label><NumField label="Axis position" value={s.y} dim="length" unit={u} onChange={(y) => patchShaft(s.id, { y })} />
          <span className="lbl">Length</span><ReadOnly value={fmt(shaftLength(s), u)} unit={u} />
          <span className="hintline">Steps from the left end: length and diameter</span>
          <div className="full steps">
            {s.segs.map((seg, i) => (
              <div key={i} className="step">
                <span className="n">{i + 1}</span>
                <NumField label={`Step ${i + 1} length`} value={seg.len} dim="length" unit={u} above={0} onChange={(len) => setSeg(i, { len })} />
                <NumField label={`Step ${i + 1} diameter`} value={seg.d} dim="length" unit={u} above={0} onChange={(d) => setSeg(i, { d })} />
                <button aria-label={`Split step ${i + 1}`} title="Split this step in two" onClick={() => patchShaft(s.id, { segs: s.segs.flatMap((q, j) => (j === i ? [{ ...q, len: q.len / 2 }, { ...q, len: q.len / 2 }] : [q])) })}>+</button>
                <button aria-label={`Remove step ${i + 1}`} title="Remove this step" disabled={s.segs.length < 2} onClick={() => patchShaft(s.id, { segs: s.segs.filter((_, j) => j !== i) })}>−</button>
              </div>
            ))}
          </div>
          {actions(s.id, 'Delete shaft and its parts')}
        </div>
        {r && <><PanelHead title="Shaft results" />
          <div className="kv">
            <span>Speed</span><span>{formatNumber(rpm(r.speed), 4)} rpm</span>
            <span>Torque carried</span><span>{fmt(r.torque, units.torque)} {units.torque}</span>
            {r.error ? <><span>Status</span><span>{r.error}</span></> : <>
              <span>Fatigue safety factor</span><span>{isFinite(r.minFatigue.value) ? r.minFatigue.value.toFixed(2) : 'no load'}</span>
              <span>Yield safety factor</span><span>{isFinite(r.minYield.value) ? r.minYield.value.toFixed(2) : 'no load'}</span>
              <span>Largest deflection</span><span>{(r.maxDeflection * 1e6).toFixed(1)} µm</span>
              <span>Axial force</span><span>{fmt(Math.abs(r.axial), 'N', 3)} N</span></>}
          </div></>}
        <div className="checks">{issues(s.id)}</div>
      </>
    );
  }

  if (part.type === 'gear') {
    const g = part.item, s = doc.shafts.find((q) => q.id === g.shaftId)!, r = res.gears.find((q) => q.id === g.id);
    const mesh = res.meshes.find((m) => m.driver === g.id || m.driven === g.id);
    const side = mesh ? (mesh.driver === g.id ? 0 : 1) : 0;
    return (
      <>
        <PanelHead title={`${g.beta ? 'Helical' : 'Spur'} gear`} note={s.name} />
        <div className="props">
          <label>Teeth</label><PlainNumField label="Teeth" value={g.z} min={5} integer onChange={(z) => patchGear(g.id, { z })} />
          <label>Module</label><SelectField label="Module" value={String(+(g.mn * 1000).toFixed(4))} options={moduleOptions.some((o) => o.value === String(+(g.mn * 1000).toFixed(4))) ? moduleOptions : [...moduleOptions, { value: String(+(g.mn * 1000).toFixed(4)), label: `${+(g.mn * 1000).toFixed(4)} mm (not standard)` }]} onChange={(m) => patchGear(g.id, { mn: Number(m) / 1000 })} />
          <label>Face width</label><NumField label="Face width" value={g.b} dim="length" unit={u} above={0} onChange={(b) => patchGear(g.id, { b })} />
          <label title="0 for a spur gear. Mating helical gears have opposite hands.">Helix angle</label><NumField label="Helix angle" value={g.beta} dim="angle" unit="°" onChange={(beta) => patchGear(g.id, { beta: Math.max(-45 * DEG, Math.min(45 * DEG, beta)) })} />
          <label>Material</label><SelectField label="Material" value={g.materialId} options={gearMaterialOptions} onChange={(materialId) => patchGear(g.id, { materialId })} />
          <label>Position on shaft</label><NumField label="Position on shaft" value={g.x - s.x0} dim="length" unit={u} min={0} onChange={(x) => patchGear(g.id, { x: s.x0 + Math.min(shaftLength(s), x) })} />
          {r && <>
            <span className="lbl">Pitch diameter</span><ReadOnly value={fmt(r.geometry.d, u, 5)} unit={u} />
            <span className="lbl">Tip diameter</span><ReadOnly value={fmt(r.geometry.da, u, 5)} unit={u} />
            <span className="lbl">Root diameter</span><ReadOnly value={fmt(r.geometry.df, u, 5)} unit={u} /></>}
          {actions(g.id)}
        </div>
        {r && <><PanelHead title="Gear results" />
          <div className="kv">
            <span>Speed</span><span>{formatNumber(rpm(r.speed), 4)} rpm</span>
            <span>Torque</span><span>{fmt(r.torque, units.torque)} {units.torque}</span>
            {mesh ? <>
              <span>Meshes with</span><span>z{doc.gears.find((q) => q.id === (side ? mesh.driver : mesh.driven))?.z}</span>
              <span>Centre distance</span><span>{fmt(mesh.geometry.a, u, 5)} {u}</span>
              <span>Contact ratio</span><span>{mesh.geometry.epsAlpha.toFixed(2)}{mesh.geometry.epsBeta > 0 ? ` + ${mesh.geometry.epsBeta.toFixed(2)}` : ''}</span>
              {mesh.rating && <>
                <span>Tangential force</span><span>{fmt(mesh.rating.forces.Ft, 'N', 4)} N</span>
                <span>Pitch-line speed</span><span>{mesh.rating.v.toFixed(2)} m/s</span>
                <span>Root stress</span><span>{(mesh.rating.sigmaF[side] / 1e6).toFixed(0)} MPa, SF {mesh.rating.SF[side].toFixed(2)}</span>
                <span>Contact stress</span><span>{(mesh.rating.sigmaH / 1e6).toFixed(0)} MPa, SH {mesh.rating.SH[side].toFixed(2)}</span></>}
            </> : <><span>Mesh</span><span>none</span></>}
          </div></>}
        <div className="checks">
          {!mesh && <div className="msg">Not in mesh. Drag its shaft until the axis snaps to the centre distance of a matching gear{respace ? ', or let the shafts be re-spaced' : ''}.</div>}
          {respace}
          {issues(g.id)}
        </div>
      </>
    );
  }

  const b = part.item, s = doc.shafts.find((q) => q.id === b.shaftId)!, cat = bearingOf(b), r = res.bearings.find((q) => q.id === b.id);
  const here = shaftDiameterAt(s, b.x);
  const options = BEARINGS.filter((q) => q.type === cat.type).map((q) => ({ value: q.designation, label: `${q.designation}   ${q.d * 1000} × ${q.D * 1000} × ${q.B * 1000}`, group: Math.abs(q.d - here) < 1e-6 ? 'Fits this shaft step' : 'Other bores' }))
    .sort((a, c) => Number(c.group === 'Fits this shaft step') - Number(a.group === 'Fits this shaft step'));
  return (
    <>
      <PanelHead title={`${BEARING_TYPE_LABELS[cat.type]} bearing`} note={s.name} />
      <div className="props">
        <label>Size</label><SelectField label="Bearing size" value={b.designation} options={options} onChange={(designation) => patchBearing(b.id, { designation })} />
        <label>Position on shaft</label><NumField label="Position on shaft" value={b.x - s.x0} dim="length" unit={u} min={0} onChange={(x) => patchBearing(b.id, { x: s.x0 + Math.min(shaftLength(s), x) })} />
        <span className="lbl">Bore × outside × width</span><ReadOnly value={`${fmt(cat.d, u)} × ${fmt(cat.D, u)} × ${fmt(cat.B, u)}`} />
        <span className="lbl">Dynamic rating C</span><ReadOnly value={(cat.C / 1000).toFixed(1)} unit="kN" />
        <span className="lbl">Static rating C0</span><ReadOnly value={(cat.C0 / 1000).toFixed(1)} unit="kN" />
        {actions(b.id)}
      </div>
      {r && <><PanelHead title="Bearing results" />
        <div className="kv">
          <span>Radial load</span><span>{fmt(r.Fr, 'N', 4)} N</span>
          <span>Axial load</span><span>{fmt(r.Fa, 'N', 4)} N</span>
          <span>Equivalent load P</span><span>{fmt(r.life.P, 'N', 4)} N</span>
          <span>Rating life L10</span><span>{r.life.P > 0 && isFinite(r.life.L10h) ? `${Math.round(r.life.L10h).toLocaleString('en').replace(/,/g, ' ')} h` : 'no load'}</span>
          <span>Static safety</span><span>{isFinite(r.life.s0) ? r.life.s0.toFixed(1) : 'no load'}</span>
          <span>Shaft slope here</span><span>{(r.slope * 1000).toFixed(2)} mrad</span>
        </div></>}
      <div className="checks">
        {r?.life.warning && <div className="msg">{r.life.warning}</div>}
        {issues(b.id)}
        <div className="msg note">Load ratings are typical catalogue values. Check the maker's data sheet before ordering.</div>
      </div>
    </>
  );
}

export function GearboxChecksPanel({ doc, analysis, units }: { doc: GearboxDoc; analysis: GearboxAnalysis; units: GbUnits }) {
  const { select } = useGearboxUi();
  const res = analysis.result;
  const groups = ['Gear pairs', 'Bearings', 'Shafts'] as const;
  const errors = res.issues.filter((i) => i.severity === 'error').length;
  return (
    <>
      <PanelHead title="Drive" />
      <div className="kv">
        <span>Ratio</span><span>{res.ratio !== undefined ? `${formatNumber(res.ratio, 4)} : 1` : 'not driven'}</span>
        <span>Output speed</span><span>{res.outputSpeed !== undefined ? `${formatNumber(rpm(res.outputSpeed), 4)} rpm` : '–'}</span>
        <span>Output torque</span><span>{res.outputTorque !== undefined ? `${fmt(res.outputTorque, units.torque)} ${units.torque}` : '–'}</span>
        <span>Input torque</span><span>{fmt(doc.power / doc.speed, units.torque)} {units.torque}</span>
        <span>Efficiency</span><span>{res.efficiency !== undefined ? `${(res.efficiency * 100).toFixed(1)} %` : '–'}</span>
      </div>
      <PanelHead title="Checks" note={analysis.failing ? `${analysis.failing} failing` : analysis.overall === 'low' ? 'low margin' : analysis.checks.length ? 'all pass' : ''} />
      <div className="checks">
        {res.issues.map((i) => <button key={i.text} className={`msg as-button${i.severity === 'error' ? ' bad' : ''}`} onClick={() => i.id && select(i.id)}>{i.text}</button>)}
        {groups.map((gname) => {
          const rows = analysis.checks.filter((c) => c.group === gname);
          return rows.length ? (
            <Fragment key={gname}>
              <div className="chk-group">{gname}</div>
              {rows.map((c) => <button key={c.id} className="chk-pick" onClick={() => select(c.target)} title="Select this part"><CheckRow name={c.name} value={c.value} sub={c.sub} verdict={c.verdict} used={c.used} allowed={c.allowed} /></button>)}
            </Fragment>
          ) : null;
        })}
        {!analysis.checks.length && !errors && <div className="msg">Nothing is loaded yet. Connect the input shaft to the output shaft with meshing gears.</div>}
        <div className="msg note">Simplified ratings in the style of ISO 6336 and ISO 281 for early sizing. Not a certified calculation.</div>
      </div>
    </>
  );
}
