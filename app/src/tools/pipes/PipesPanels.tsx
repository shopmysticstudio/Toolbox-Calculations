import { Fragment } from 'react';
import { formatNumber, fromSI } from '@tbx/core';
import { Icon } from '../../design/icons';
import { CheckRow, NumField, PanelHead, PlainNumField, ReadOnly, Segmented, SelectField, TextField } from '../../design/ui';
import type { PipeUnits } from './PipeDrawing';
import {
  FITTINGS, FLUIDS, G, PIPE_SIZES, ROUGHNESS, VALVES, fixedHead, linkById, nodeById, patchLink, patchNode, pipeK, pipeLength, removePart, reverseLink, setLayout,
  usePipes, usePipesUi, type FittingId, type NodeType, type PipesAnalysis, type PipesDoc, type PLink, type PNode, type PPipe, type PPump, type PValve, type ValveType,
} from './model';

const f = (si: number, unit: string, sig = 3) => formatNumber(fromSI(si, unit), sig);
const NODE_ICON = { junction: 'junction', tank: 'tank', boundary: 'boundary' } as const;
const LINK_ICON = { pipe: 'pipe', pump: 'pump', valve: 'valve' } as const;
const NODE_TYPES: { value: NodeType; label: string }[] = [{ value: 'junction', label: 'Junction' }, { value: 'tank', label: 'Tank' }, { value: 'boundary', label: 'Pressure held' }];
const sizeOptions = [...PIPE_SIZES.map(([label, d]) => ({ value: String(d), label })), { value: 'other', label: 'Other size' }];
const wallOptions = [...ROUGHNESS.map(([label, e]) => ({ value: String(e), label })), { value: 'other', label: 'Other' }];
const valveOptions = (Object.keys(VALVES) as ValveType[]).map((value) => ({ value, label: VALVES[value].label }));
const fluidOptions = [...FLUIDS.map((x) => ({ value: x.id as string, label: x.name })), { value: 'custom', label: 'Other fluid' }];
const OPEN = [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }];
const RUN = [{ value: 'open', label: 'Running' }, { value: 'closed', label: 'Off' }];

export function PipesTree({ doc, analysis, units }: { doc: PipesDoc; analysis: PipesAnalysis; units: PipeUnits }) {
  const { selection, select } = usePipesUi();
  const mark = (id: string) => { const v = analysis.verdictOf.get(id); return v && v !== 'pass' ? <i className={`dot ${v}`} /> : null; };
  const on = (id: string) => (id === selection ? ' on' : '');
  return (
    <ul className="tree model">
      <li className={`pick head${selection ? '' : ' on'}`} onClick={() => select(null)}><Icon name="pipes" />{doc.name}</li>
      {doc.nodes.length === 0 && <li className="empty">Nothing placed yet</li>}
      {doc.nodes.map((n) => {
        const p = analysis.nodeRes.get(n.id)?.pressure;
        return <li key={n.id} className={`l1 pick${on(n.id)}`} onClick={() => select(n.id)}><Icon name={NODE_ICON[n.type]} />{n.name}{mark(n.id)}<em>{n.type === 'tank' ? `${f(n.level, units.length)} ${units.length}` : p != null ? `${f(p, units.pressure)} ${units.pressure}` : ''}</em></li>;
      })}
      {doc.links.map((l) => {
        const r = analysis.linkRes.get(l.id);
        return <li key={l.id} className={`l1 pick${on(l.id)}`} onClick={() => select(l.id)}><Icon name={LINK_ICON[l.type]} />{l.name}{mark(l.id)}<em>{!l.open ? 'closed' : r ? `${f(Math.abs(r.flow), units.flow)} ${units.flow}` : ''}</em></li>;
      })}
    </ul>
  );
}

/** Head against flow for a pump, with its design point and where it is running. */
function PumpCurve({ pump, analysis, units }: { pump: PPump; analysis: PipesAnalysis; units: PipeUnits }) {
  const W = 280, H = 158, L = 34, R = 14, T = 22, B = 30;
  const duty = analysis.pumps.get(pump.id);
  const n = pump.speed, h0 = n * n * pump.shutoffHead, c = (pump.shutoffHead - pump.designHead) / (pump.designFlow * pump.designFlow);
  const qMax = Math.sqrt(h0 / c);
  const x = (q: number) => L + (q / qMax) * (W - L - R), y = (h: number) => H - B - (h / (h0 * 1.08)) * (H - T - B);
  const pts = Array.from({ length: 41 }, (_, i) => { const q = (qMax * i) / 40; return `${x(q).toFixed(1)} ${y(h0 - c * q * q).toFixed(1)}`; }).join(' L');
  const running = duty && duty.flow > 0 && duty.head > 0;
  // the space under the curve is always free, so the reading goes there
  const left = running && x(duty.flow) > W / 2;
  return (
    <svg className="pump-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Pump curve: head against flow">
      <path className="axis" d={`M${L} ${T}V${H - B}H${W - R}`} />
      <path className="curve" d={`M${pts}`} />
      <circle className="design" cx={x(pump.designFlow * n)} cy={y(pump.designHead * n * n)} r={3.5} />
      {running && <>
        <path className="guide" d={`M${L} ${y(duty.head)}H${x(duty.flow)}V${H - B}`} />
        <circle className="duty" cx={x(duty.flow)} cy={y(duty.head)} r={4.5} />
        <text className="val" x={x(duty.flow) + (left ? -9 : 9)} y={Math.min(H - B - 6, y(duty.head) + 16)} textAnchor={left ? 'end' : 'start'}>{f(duty.flow, units.flow)} {units.flow} at {f(duty.head, units.head)} {units.head}</text>
      </>}
      <text className="name" x={4} y={11}>Head, {units.head}</text>
      <text className="tick" x={L - 5} y={y(h0) + 3} textAnchor="end">{f(h0, units.head, 3)}</text>
      <text className="tick" x={L - 5} y={H - B + 3} textAnchor="end">0</text>
      <text className="tick" x={x(qMax)} y={H - B + 12} textAnchor="middle">{f(qMax, units.flow, 3)}</text>
      <text className="name" x={L + (W - L - R) / 2} y={H - 5} textAnchor="middle">Flow, {units.flow}</text>
    </svg>
  );
}

export function PipesInspector({ doc, analysis, units }: { doc: PipesDoc; analysis: PipesAnalysis; units: PipeUnits }) {
  const { commit } = usePipes.getState();
  const { selection, select } = usePipesUi();
  const u = units;
  const node = nodeById(doc, selection), link = linkById(doc, selection);
  const remove = (id: string) => { commit((d) => removePart(d, id)); select(null); };
  const setNode = (id: string, p: Partial<PNode>) => commit((d) => patchNode(d, id, p));
  const setLink = <T extends PLink>(id: string, p: Partial<T>) => commit((d) => patchLink<T>(d, id, p));
  const rhoG = doc.density * G;

  if (node) {
    const r = analysis.nodeRes.get(node.id);
    return (
      <>
        <PanelHead title={node.name} note={NODE_TYPES.find((t) => t.value === node.type)?.label} />
        <div className="props">
          <label>Name</label><TextField label="Name" value={node.name} onChange={(name) => setNode(node.id, { name })} />
          <label>Kind</label><SelectField label="Kind" value={node.type} options={NODE_TYPES} onChange={(type) => setNode(node.id, { type, level: type === 'tank' && node.level === 0 ? 1 : node.level })} />
          <label title={doc.layout === 'side' ? 'Changing this moves the point up or down on the drawing' : undefined}>Elevation</label>
          <NumField label="Elevation" value={node.elevation} dim="length" unit={u.length} onChange={(elevation) => setNode(node.id, { elevation })} />
          {node.type === 'junction' && <><label title="Flow taken out of the network here. Negative for flow fed in.">Flow drawn off</label><NumField label="Flow drawn off" value={node.demand} dim="flow" unit={u.flow} onChange={(demand) => setNode(node.id, { demand })} /></>}
          {node.type === 'tank' && <><label title="Depth of liquid above this point">Liquid level</label><NumField label="Liquid level" value={node.level} dim="length" unit={u.length} min={0} onChange={(level) => setNode(node.id, { level })} /></>}
          {node.type === 'boundary' && <><label title="Gauge pressure held here. Zero is an open outlet.">Pressure held</label><NumField label="Pressure held" value={node.pressure} dim="stress" unit={u.pressure} onChange={(pressure) => setNode(node.id, { pressure })} /></>}
          <div className="row-actions"><button className="danger" onClick={() => remove(node.id)}>Delete</button></div>
        </div>
        {r && <><PanelHead title="Results" />
          <div className="kv">
            {r.supplied ? <>
              <span>Pressure</span><span>{r.pressure != null ? `${f(r.pressure, u.pressure)} ${u.pressure}` : '–'}</span>
              <span>Total head</span><span>{f(r.head ?? fixedHead(doc, node), u.head, 4)} {u.head}</span>
              {node.type !== 'junction' && <><span>{r.inflow >= 0 ? 'Flow supplied' : 'Flow received'}</span><span>{f(Math.abs(r.inflow), u.flow)} {u.flow}</span></>}
            </> : <><span>Supply</span><span>none reaches here</span></>}
          </div></>}
      </>
    );
  }

  if (link) {
    const r = analysis.linkRes.get(link.id);
    const ends = <><label>From, to</label><ReadOnly value={`${nodeById(doc, link.from)?.name ?? '?'} to ${nodeById(doc, link.to)?.name ?? '?'}`} /></>;
    const actions = (flip: boolean) => <div className="row-actions">{flip && <button onClick={() => commit((d) => reverseLink(d, link.id))} title="Swap which end the flow enters">Reverse direction</button>}<button className="danger" onClick={() => remove(link.id)}>Delete</button></div>;
    const results = r && (
      <><PanelHead title="Results" />
        <div className="kv">
          {!link.open ? <><span>State</span><span>closed</span></> : r.state === 'blocked' ? <><span>State</span><span>{link.type === 'pump' ? 'cannot deliver' : 'held shut by back pressure'}</span></> : <>
            <span>Flow</span><span>{f(Math.abs(r.flow), u.flow)} {u.flow}{r.flow < 0 ? ', against the drawn direction' : ''}</span>
            {link.type !== 'pump' && <><span>Velocity</span><span>{f(Math.abs(r.velocity), u.velocity)} {u.velocity}</span></>}
            {link.type === 'pipe' && <><span>Reynolds number</span><span>{formatNumber(r.reynolds, 3)}, {r.regime}</span><span>Friction factor</span><span>{formatNumber(r.frictionFactor, 3)}</span></>}
            {link.type !== 'pump' && <><span>Head lost</span><span>{f(Math.abs(r.headLoss), u.head)} {u.head}</span><span>Pressure lost</span><span>{f(Math.abs(r.headLoss) * rhoG, u.pressure)} {u.pressure}</span></>}
          </>}
        </div></>
    );

    if (link.type === 'pipe') {
      const p: PPipe = link;
      const size = PIPE_SIZES.find(([, d]) => Math.abs(d - p.diameter) < 1e-7), wall = ROUGHNESS.find(([, e]) => Math.abs(e - p.roughness) < 1e-12);
      return (
        <>
          <PanelHead title={p.name} note="Pipe" />
          <div className="props">
            <label>Name</label><TextField label="Name" value={p.name} onChange={(name) => setLink<PPipe>(p.id, { name })} />
            {ends}
            <label>Size</label><SelectField label="Size" value={size ? String(size[1]) : 'other'} options={sizeOptions} onChange={(v) => { if (v !== 'other') setLink<PPipe>(p.id, { diameter: Number(v) }); }} />
            <label>Inside diameter</label><NumField label="Inside diameter" value={p.diameter} dim="length" unit={u.diameter} above={0} onChange={(diameter) => setLink<PPipe>(p.id, { diameter })} />
            <label>Length</label><Segmented value={p.autoLength ? 'drawn' : 'typed'} options={[{ value: 'drawn', label: 'As drawn' }, { value: 'typed', label: 'Typed' }]} onChange={(v) => setLink<PPipe>(p.id, { autoLength: v === 'drawn', length: pipeLength(doc, p) })} />
            <label />{p.autoLength ? <ReadOnly value={f(pipeLength(doc, p), u.length, 4)} unit={u.length} /> : <NumField label="Length" value={p.length} dim="length" unit={u.length} above={0} onChange={(length) => setLink<PPipe>(p.id, { length })} />}
            <label>Wall</label><SelectField label="Wall" value={wall ? String(wall[1]) : 'other'} options={wallOptions} onChange={(v) => { if (v !== 'other') setLink<PPipe>(p.id, { roughness: Number(v) }); }} />
            <label>Roughness</label><NumField label="Roughness" value={p.roughness} dim="length" unit={u.diameter} min={0} onChange={(roughness) => setLink<PPipe>(p.id, { roughness })} />
            <label>State</label><Segmented value={p.open ? 'open' : 'closed'} options={OPEN} onChange={(v) => setLink<PPipe>(p.id, { open: v === 'open' })} />
            <span className="hintline">Fittings in this pipe</span>
            {(Object.keys(FITTINGS) as FittingId[]).map((id) => (
              <Fragment key={id}><label title={`Loss coefficient ${FITTINGS[id].k} each`}>{FITTINGS[id].label}</label>
                <PlainNumField label={FITTINGS[id].label} value={p.fittings[id] ?? 0} min={0} integer onChange={(n) => setLink<PPipe>(p.id, { fittings: { ...p.fittings, [id]: n } })} /></Fragment>))}
            <label title="Loss coefficient of anything else in the line, on the pipe's velocity head">Other losses, K</label><PlainNumField label="Other losses" value={p.kExtra} min={0} onChange={(kExtra) => setLink<PPipe>(p.id, { kExtra })} />
            <label>Total fitting loss, K</label><ReadOnly value={formatNumber(pipeK(p), 3)} />
            {actions(false)}
          </div>
          {results}
        </>
      );
    }
    if (link.type === 'valve') {
      const v: PValve = link;
      return (
        <>
          <PanelHead title={v.name} note="Valve" />
          <div className="props">
            <label>Name</label><TextField label="Name" value={v.name} onChange={(name) => setLink<PValve>(v.id, { name })} />
            {ends}
            <label>Kind</label><SelectField label="Kind" value={v.valveType} options={valveOptions} onChange={(valveType) => setLink<PValve>(v.id, { valveType, k: VALVES[valveType].k })} />
            <label>Bore</label><NumField label="Bore" value={v.diameter} dim="length" unit={u.diameter} above={0} onChange={(diameter) => setLink<PValve>(v.id, { diameter })} />
            <label title={`Fully open: ${VALVES[v.valveType].k}. Raise it for a partly closed valve.`}>Loss coefficient, K</label><PlainNumField label="Loss coefficient" value={v.k} min={0} onChange={(k) => setLink<PValve>(v.id, { k })} />
            <label>State</label><Segmented value={v.open ? 'open' : 'closed'} options={OPEN} onChange={(s) => setLink<PValve>(v.id, { open: s === 'open' })} />
            {v.valveType === 'check' && <span className="hintline">Lets flow pass from {nodeById(doc, v.from)?.name} to {nodeById(doc, v.to)?.name} only.</span>}
            {actions(v.valveType === 'check')}
          </div>
          {results}
        </>
      );
    }
    const p: PPump = link;
    const duty = analysis.pumps.get(p.id);
    return (
      <>
        <PanelHead title={p.name} note="Pump" />
        <div className="props">
          <label>Name</label><TextField label="Name" value={p.name} onChange={(name) => setLink<PPump>(p.id, { name })} />
          {ends}
          <label title="Head with the outlet shut, at full speed">Shutoff head</label><NumField label="Shutoff head" value={p.shutoffHead} dim="length" unit={u.head} above={0} onChange={(shutoffHead) => setLink<PPump>(p.id, { shutoffHead: Math.max(shutoffHead, p.designHead * 1.01) })} />
          <label>Design flow</label><NumField label="Design flow" value={p.designFlow} dim="flow" unit={u.flow} above={0} onChange={(designFlow) => setLink<PPump>(p.id, { designFlow })} />
          <label>Head at design flow</label><NumField label="Head at design flow" value={p.designHead} dim="length" unit={u.head} min={0} onChange={(designHead) => setLink<PPump>(p.id, { designHead: Math.min(designHead, p.shutoffHead * 0.99) })} />
          <label title="Percent of rated speed. Head follows speed squared.">Speed, %</label><PlainNumField label="Speed" value={Math.round(p.speed * 1000) / 10} min={1} onChange={(s) => setLink<PPump>(p.id, { speed: Math.min(1.5, s / 100) })} />
          <label>Efficiency, %</label><PlainNumField label="Efficiency" value={Math.round(p.efficiency * 1000) / 10} min={1} onChange={(e) => setLink<PPump>(p.id, { efficiency: Math.min(1, e / 100) })} />
          <label title="Net positive suction head the maker asks for">Suction head needed</label><NumField label="Suction head needed" value={p.npshRequired} dim="length" unit={u.head} min={0} onChange={(npshRequired) => setLink<PPump>(p.id, { npshRequired })} />
          <label>State</label><Segmented value={p.open ? 'open' : 'closed'} options={RUN} onChange={(s) => setLink<PPump>(p.id, { open: s === 'open' })} />
          {actions(true)}
        </div>
        <PanelHead title="Pump curve" note={p.speed !== 1 ? `at ${Math.round(p.speed * 100)} % speed` : undefined} />
        <PumpCurve pump={p} analysis={analysis} units={u} />
        {duty && p.open && <div className="kv">
          <span>Flow</span><span>{f(duty.flow, u.flow)} {u.flow}</span>
          <span>Head added</span><span>{f(Math.max(0, duty.head), u.head)} {u.head}</span>
          <span>Power into the fluid</span><span>{f(duty.hydraulicPower, u.power)} {u.power}</span>
          <span>Shaft power</span><span>{f(duty.shaftPower, u.power)} {u.power}</span>
          {duty.npshAvailable !== null && <><span>Suction head available</span><span>{f(duty.npshAvailable, u.head)} {u.head}</span></>}
        </div>}
      </>
    );
  }

  const fluid = FLUIDS.find((x) => x.id === doc.fluidId);
  return (
    <>
      <PanelHead title={doc.name} note="Pipe network" />
      <div className="props">
        <label>Name</label><TextField label="Name" value={doc.name} onChange={(name) => commit((d) => ({ ...d, name }))} />
        <label>Fluid</label><SelectField label="Fluid" value={fluid ? doc.fluidId : 'custom'} options={fluidOptions} onChange={(id) => { const x = FLUIDS.find((q) => q.id === id); commit((d) => (x ? { ...d, fluidId: id, density: x.density, viscosity: x.viscosity, vapourPressure: x.vapourPressure } : { ...d, fluidId: 'custom' })); }} />
        <label>Density</label><NumField label="Density" value={doc.density} dim="density" unit="kg/m³" above={0} onChange={(density) => commit((d) => ({ ...d, density, fluidId: 'custom' }))} />
        <label>Viscosity</label><NumField label="Viscosity" value={doc.viscosity} dim="viscosity" unit="mPa·s" above={0} onChange={(viscosity) => commit((d) => ({ ...d, viscosity, fluidId: 'custom' }))} />
        <label title="Absolute pressure at which the fluid boils, for the pump suction check">Vapour pressure</label><NumField label="Vapour pressure" value={doc.vapourPressure} dim="stress" unit="kPa" min={0} onChange={(vapourPressure) => commit((d) => ({ ...d, vapourPressure, fluidId: 'custom' }))} />
        <label title="Side view: height on the drawing is elevation. Plan: seen from above, with elevations typed in.">Drawing shows</label>
        <Segmented value={doc.layout} options={[{ value: 'side', label: 'Side view' }, { value: 'plan', label: 'Plan' }]} onChange={(layout) => { commit((d) => setLayout(d, layout)); usePipesUi.getState().set({ camera: null }); }} />
        <span className="hintline">Limits to check against</span>
        <label>Highest velocity</label><NumField label="Highest velocity" value={doc.maxVelocity} dim="velocity" unit={u.velocity} above={0} onChange={(maxVelocity) => commit((d) => ({ ...d, maxVelocity }))} />
        <label title="Gauge pressure every junction should stay above">Lowest pressure</label><NumField label="Lowest pressure" value={doc.minPressure} dim="stress" unit={u.pressure} onChange={(minPressure) => commit((d) => ({ ...d, minPressure }))} />
      </div>
    </>
  );
}

export function PipesChecksPanel({ doc, analysis, units }: { doc: PipesDoc; analysis: PipesAnalysis; units: PipeUnits }) {
  const { select } = usePipesUi();
  const u = units;
  const power = [...analysis.pumps.values()].reduce((s, d) => s + d.shaftPower, 0);
  return (
    <>
      <PanelHead title="Checks" note={analysis.checks.length ? (analysis.overall === 'fail' ? 'failing' : analysis.overall === 'low' ? 'look again' : 'all pass') : ''} />
      <div className="checks">
        {analysis.error && <div className="msg bad">{analysis.error}</div>}
        {analysis.checks.map((c) => <button key={c.name} className="chk-pick" disabled={!c.target} onClick={() => select(c.target)} title={c.target ? 'Show this part' : undefined}><CheckRow {...c} /></button>)}
        {!analysis.error && !analysis.checks.length && <div className="msg note">{doc.nodes.length ? 'Join the parts with pipes to see flows and pressures.' : 'Checks appear once there is a network to solve.'}</div>}
      </div>
      {analysis.solved && doc.links.length > 0 && <><PanelHead title="Results" />
        <div className="kv">
          <span>Flow supplied</span><span>{f(analysis.supply, u.flow)} {u.flow}</span>
          <span>Highest velocity</span><span>{f(analysis.maxVelocity, u.velocity)} {u.velocity}</span>
          {analysis.minPressure !== null && <><span>Lowest pressure</span><span>{f(analysis.minPressure, u.pressure)} {u.pressure}</span></>}
          {analysis.pumps.size > 0 && <><span>Pump shaft power</span><span>{f(power, u.power)} {u.power}</span></>}
        </div></>}
    </>
  );
}
