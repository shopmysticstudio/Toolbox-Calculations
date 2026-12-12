// Parallel-shaft gearbox: finds which gears mesh, carries speed, torque and power through the
// train, loads the shafts, and checks gears, bearings and shafts. SI throughout.
//
// The layout is a developed section: every shaft axis lies in one plane, x along the shafts
// and y across them. z is out of that plane. Tangential tooth forces act along z, radial ones along y.

import { solveBeam, sampleAt, type BeamResult, type Load } from '../beam';
import { bearingByDesignation, bearingLife, type Bearing, type BearingLife } from '../bearing';
import { gearGeometry, meshGeometry, rateMesh, type GearGeometry, type MeshGeometry, type MeshRating } from '../gear';
import { materialById } from '../materials';
import { enduranceLimit } from '../rod';

export interface GbSegment { len: number; d: number }
export interface GbShaft { id: string; name: string; /** Position of the left end and of the axis */ x0: number; y: number; segs: GbSegment[]; materialId: string }
export interface GbGear { id: string; shaftId: string; /** Centre of the face width, absolute x */ x: number; z: number; mn: number; b: number; beta: number; materialId: string }
export interface GbBearing { id: string; shaftId: string; /** Centre, absolute x */ x: number; designation: string }

export interface GearboxModel {
  shafts: GbShaft[];
  gears: GbGear[];
  bearings: GbBearing[];
  inputShaftId: string;
  outputShaftId: string;
  /** Input power (W) and speed (rad/s) */
  power: number;
  speed: number;
  KA: number;
  KHbeta: number;
  quality: number;
  /** Efficiency of each mesh, 0..1 */
  meshEfficiency: number;
  /** Fatigue stress concentration factor used at shoulders and gear seats */
  Kf: number;
}

export interface MeshResult {
  id: string;
  /** Driving and driven gear ids */
  driver: string; driven: string;
  geometry: MeshGeometry;
  /** Power entering the mesh */
  power: number;
  rating?: MeshRating;
  /** True when this mesh carries load on the path from input to output */
  loaded: boolean;
}

export interface ShaftStation { x: number; d: number; M: number; T: number; sigma: number; tau: number; fatigueSafety: number; yieldSafety: number }

export interface ShaftResult {
  id: string;
  /** rad/s, signed */
  speed: number;
  /** Torque carried between its loaded elements, N·m */
  torque: number;
  length: number;
  stations: ShaftStation[];
  minFatigue: { value: number; x: number };
  minYield: { value: number; x: number };
  maxDeflection: number;
  /** Net axial force from helical gears */
  axial: number;
  planes?: { y: BeamResult; z: BeamResult };
  error?: string;
}

export interface BearingResult { id: string; bearing: Bearing; Fr: number; Fa: number; slope: number; slopeLimit: number; life: BearingLife }

export interface GearResult { id: string; geometry: GearGeometry; speed: number; torque: number; deflection: number }

export interface GearboxResult {
  meshes: MeshResult[];
  shafts: ShaftResult[];
  bearings: BearingResult[];
  gears: GearResult[];
  /** Overall speed ratio input / output (positive number), if the output is driven */
  ratio?: number;
  outputSpeed?: number;
  outputTorque?: number;
  efficiency?: number;
  /** Problems with the layout itself */
  issues: { id?: string; text: string; severity: 'error' | 'warning' }[];
}

export const shaftLength = (s: GbShaft) => s.segs.reduce((a, g) => a + g.len, 0);

/** Shaft diameter at absolute x; at a shoulder the smaller neighbour is returned. */
export function shaftDiameterAt(s: GbShaft, x: number): number {
  let pos = s.x0, d = s.segs[0]?.d ?? 0;
  for (let i = 0; i < s.segs.length; i++) {
    const end = pos + s.segs[i].len;
    if (x <= end + 1e-9) {
      d = s.segs[i].d;
      if (Math.abs(x - end) < 1e-9 && s.segs[i + 1]) d = Math.min(d, s.segs[i + 1].d);
      return d;
    }
    pos = end;
  }
  return s.segs[s.segs.length - 1]?.d ?? d;
}

/** Allowed misalignment across a bearing, radians (typical catalogue guidance). */
const SLOPE_LIMIT: Record<Bearing['type'], number> = { ball: 0.002, cylindrical: 0.001, tapered: 0.0006, thrust: 0.001 };

const MESH_TOL = 2e-5; // centre distance tolerance, m

export function solveGearbox(model: GearboxModel): GearboxResult {
  const issues: GearboxResult['issues'] = [];
  const shaftById = new Map(model.shafts.map((s) => [s.id, s]));
  const geo = new Map<string, GearGeometry>();
  for (const g of model.gears) {
    try { geo.set(g.id, gearGeometry(g)); } catch (e) { issues.push({ id: g.id, severity: 'error', text: (e as Error).message }); }
  }
  const gears = model.gears.filter((g) => geo.has(g.id) && shaftById.has(g.shaftId));
  for (const g of gears) if (geo.get(g.id)!.undercut) issues.push({ id: g.id, severity: 'warning', text: `${g.z} teeth is below the undercut limit of 17 for a standard tooth` });

  // ---- which gears mesh --------------------------------------------------------
  interface Pair { a: GbGear; b: GbGear }
  const pairs: Pair[] = [];
  for (let i = 0; i < gears.length; i++) for (let j = i + 1; j < gears.length; j++) {
    const a = gears[i], b = gears[j];
    if (a.shaftId === b.shaftId) continue;
    const overlap = Math.min(a.x + a.b / 2, b.x + b.b / 2) - Math.max(a.x - a.b / 2, b.x - b.b / 2);
    if (overlap <= 0) continue;
    const dist = Math.abs(shaftById.get(a.shaftId)!.y - shaftById.get(b.shaftId)!.y);
    const need = (geo.get(a.id)!.d + geo.get(b.id)!.d) / 2;
    const tipSum = (geo.get(a.id)!.da + geo.get(b.id)!.da) / 2;
    const compatible = Math.abs(a.mn - b.mn) < 1e-9 && Math.abs(Math.abs(a.beta) - Math.abs(b.beta)) < 1e-9;
    if (compatible && Math.abs(dist - need) <= MESH_TOL) pairs.push({ a, b });
    else if (dist < tipSum - 1e-9) {
      issues.push({ id: a.id, severity: 'error', text: compatible
        ? `Gears clash: centre distance is ${(dist * 1000).toFixed(2)} mm, they mesh at ${(need * 1000).toFixed(2)} mm`
        : 'Gears overlap but cannot mesh: module and helix angle must match' });
    }
  }

  // ---- speeds: walk the train from the input shaft ------------------------------
  const speed = new Map<string, number>();
  const parent = new Map<string, { from: string; pair: Pair }>();
  if (shaftById.has(model.inputShaftId)) {
    speed.set(model.inputShaftId, model.speed);
    const queue = [model.inputShaftId];
    while (queue.length) {
      const sid = queue.shift()!;
      for (const p of pairs) {
        const here = p.a.shaftId === sid ? p.a : p.b.shaftId === sid ? p.b : null;
        if (!here) continue;
        const there = here === p.a ? p.b : p.a;
        const w = (-speed.get(sid)! * here.z) / there.z;
        if (!speed.has(there.shaftId)) { speed.set(there.shaftId, w); parent.set(there.shaftId, { from: sid, pair: p }); queue.push(there.shaftId); }
        else if (Math.abs(speed.get(there.shaftId)! - w) > 1e-9 * Math.abs(w) && parent.get(sid)?.pair !== p) {
          issues.push({ id: here.id, severity: 'error', text: 'Two gear paths drive the same shaft at different speeds: the train is locked' });
        }
      }
    }
  } else issues.push({ severity: 'error', text: 'Choose an input shaft' });

  // ---- power path from input to output -----------------------------------------
  const path: { pair: Pair; driver: GbGear; driven: GbGear }[] = [];
  if (model.outputShaftId !== model.inputShaftId && speed.has(model.outputShaftId)) {
    let sid = model.outputShaftId;
    while (parent.has(sid)) {
      const { from, pair } = parent.get(sid)!;
      const driver = pair.a.shaftId === from ? pair.a : pair.b;
      path.unshift({ pair, driver, driven: driver === pair.a ? pair.b : pair.a });
      sid = from;
    }
  } else if (shaftById.has(model.outputShaftId) && model.outputShaftId !== model.inputShaftId) {
    issues.push({ severity: 'warning', text: 'The output shaft is not driven: no gear path reaches it from the input' });
  }

  // forces on each gear: Fy in the layout plane, Fz out of it, Fx along the shaft
  const gearLoad = new Map<string, { Fy: number; Fz: number; Fx: number; torque: number }>();
  const meshes: MeshResult[] = pairs.map((p) => ({ id: `${p.a.id}:${p.b.id}`, driver: p.a.id, driven: p.b.id, geometry: meshGeometry(p.a, p.b), power: 0, loaded: false }));
  let power = model.power;
  for (const step of path) {
    const m = meshes.find((q) => q.id === `${step.pair.a.id}:${step.pair.b.id}`)!;
    m.driver = step.driver.id; m.driven = step.driven.id; m.power = power; m.loaded = true;
    const wDriver = speed.get(step.driver.shaftId)!;
    const tDriver = power / Math.abs(wDriver);
    const gd = geo.get(step.driver.id)!;
    const Ft = (2 * tDriver) / gd.d, Fr = Ft * Math.tan(gd.alphaT), Fa = Ft * Math.tan(Math.abs(step.driver.beta));
    const s = Math.sign(shaftById.get(step.driven.shaftId)!.y - shaftById.get(step.driver.shaftId)!.y) || 1; // towards the mate, seen from the driver
    const v = Math.sign(wDriver * s) || 1; // direction of pitch-point travel along z
    const hand = Math.sign(step.driver.beta) || 1;
    gearLoad.set(step.driver.id, { Fy: -s * Fr, Fz: -v * Ft, Fx: hand * v * Fa, torque: tDriver });
    const pOut = power * model.meshEfficiency;
    gearLoad.set(step.driven.id, { Fy: s * Fr, Fz: v * Ft, Fx: -hand * v * Fa, torque: pOut / Math.abs(speed.get(step.driven.shaftId)!) });
    try {
      const pinionIsDriver = step.driver.z <= step.driven.z;
      const [g1, g2] = pinionIsDriver ? [step.driver, step.driven] : [step.driven, step.driver];
      m.rating = rateMesh(g1, materialById(g1.materialId), g2, materialById(g2.materialId), {
        torque1: pinionIsDriver ? tDriver : gearLoad.get(step.driven.id)!.torque,
        speed1: speed.get(g1.shaftId)!, KA: model.KA, KHbeta: model.KHbeta, quality: model.quality,
      });
      // keep rating arrays in driver, driven order
      if (!pinionIsDriver) { m.rating.sigmaF.reverse(); m.rating.SF.reverse(); m.rating.SH.reverse(); }
    } catch (e) { issues.push({ id: step.driver.id, severity: 'error', text: (e as Error).message }); }
    power = pOut;
  }

  // ---- shafts --------------------------------------------------------------------
  const bearingResults: BearingResult[] = [];
  const gearDeflection = new Map<string, number>();
  const shafts: ShaftResult[] = model.shafts.map((s) => {
    const L = shaftLength(s);
    const w = speed.get(s.id) ?? 0;
    const mat = materialById(s.materialId);
    const onShaft = gears.filter((g) => g.shaftId === s.id);
    const brgs = model.bearings.filter((b) => b.shaftId === s.id).map((b) => ({ ...b, cat: bearingByDesignation(b.designation) }));
    const radial = brgs.filter((b) => b.cat.type !== 'thrust').sort((a, b) => a.x - b.x);
    const axial = onShaft.reduce((a, g) => a + (gearLoad.get(g.id)?.Fx ?? 0), 0);
    const base: ShaftResult = { id: s.id, speed: w, torque: 0, length: L, stations: [], minFatigue: { value: Infinity, x: 0 }, minYield: { value: Infinity, x: 0 }, maxDeflection: 0, axial };
    const local = (x: number) => Math.min(L, Math.max(0, x - s.x0));

    for (const g of onShaft) if (g.x - g.b / 2 < s.x0 - 1e-9 || g.x + g.b / 2 > s.x0 + L + 1e-9) issues.push({ id: g.id, severity: 'error', text: 'Gear hangs off the end of its shaft' });
    for (const b of brgs) {
      const d = shaftDiameterAt(s, b.x);
      if (Math.abs(d - b.cat.d) > 1e-6) issues.push({ id: b.id, severity: 'warning', text: `Bearing ${b.designation} has a ${(b.cat.d * 1000).toFixed(0)} mm bore but the shaft is ${(d * 1000).toFixed(1)} mm there` });
    }
    if (radial.length < 2) {
      issues.push({ id: s.id, severity: 'error', text: `${s.name} needs two radial bearings to be supported` });
      return { ...base, error: 'Needs two radial bearings' };
    }
    if (radial.some((b, i) => i > 0 && b.x - radial[i - 1].x < 1e-6)) return { ...base, error: 'Two bearings sit at the same position' };

    // torque: enters or leaves at the shaft end outside the bearings (longer overhang), else nowhere
    const torques: { x: number; T: number }[] = onShaft.filter((g) => gearLoad.has(g.id)).map((g) => {
      const isDriver = meshes.some((m) => m.loaded && m.driver === g.id);
      return { x: local(g.x), T: (isDriver ? -1 : 1) * gearLoad.get(g.id)!.torque };
    });
    const net = torques.reduce((a, t) => a + t.T, 0);
    if (Math.abs(net) > 1e-9 && (s.id === model.inputShaftId || s.id === model.outputShaftId)) {
      const left = radial[0].x - s.x0, right = s.x0 + L - radial[radial.length - 1].x;
      torques.push({ x: right >= left ? L : 0, T: -net });
    }
    const torqueAt = (x: number) => torques.reduce((a, t) => a + (t.x <= x + 1e-9 ? t.T : 0), 0);

    const EI: { x0: number; x1: number; EI: number }[] = [];
    let pos = 0;
    for (const seg of s.segs) { EI.push({ x0: pos, x1: pos + seg.len, EI: (mat.E * Math.PI * seg.d ** 4) / 64 }); pos += seg.len; }
    const supports = radial.map((b, i) => ({ x: local(b.x), type: i === 0 ? ('pin' as const) : ('roller' as const) }));
    const loadsY: Load[] = [], loadsZ: Load[] = [];
    for (const g of onShaft) {
      const f = gearLoad.get(g.id);
      if (!f) continue;
      const x = local(g.x);
      // the mate sits on the +y or -y side; the axial force acts at the pitch radius there
      const mesh = meshes.find((m) => m.loaded && (m.driver === g.id || m.driven === g.id))!;
      const mate = gears.find((q) => q.id === (mesh.driver === g.id ? mesh.driven : mesh.driver))!;
      const side = Math.sign(shaftById.get(mate.shaftId)!.y - s.y) || 1;
      if (f.Fy) loadsY.push({ type: 'point', x, F: f.Fy });
      if (f.Fx) loadsY.push({ type: 'moment', x, M: -side * (geo.get(g.id)!.d / 2) * f.Fx });
      if (f.Fz) loadsZ.push({ type: 'point', x, F: f.Fz });
    }
    let py: BeamResult, pz: BeamResult;
    try {
      // loads, supports and shoulders are exact key points of the beam solution; between them a coarser
      // station spacing is plenty for a shaft and keeps dragging responsive
      py = solveBeam({ length: L, EI, supports, loads: loadsY }, { maxStationFraction: 1 / 60 });
      pz = solveBeam({ length: L, EI, supports, loads: loadsZ }, { maxStationFraction: 1 / 60 });
    } catch (e) { return { ...base, error: (e as Error).message }; }

    // stations: an even grid plus both sides of every shoulder, gear and bearing
    const xs = new Set<number>();
    for (let i = 0; i <= 60; i++) xs.add((L * i) / 60);
    const shoulders: number[] = [];
    pos = 0;
    s.segs.slice(0, -1).forEach((seg) => { pos += seg.len; shoulders.push(pos); xs.add(pos); });
    onShaft.forEach((g) => xs.add(local(g.x)));
    radial.forEach((b) => xs.add(local(b.x)));
    const Su = mat.Su, Sy = mat.Sy;
    const seByDiameter = new Map<number, number>();
    const stations: ShaftStation[] = [...xs].sort((a, b) => a - b).map((x) => {
      const d = shaftDiameterAt(s, s.x0 + x);
      const M = Math.hypot(sampleAt(py, py.M, x), sampleAt(pz, pz.M, x));
      // torque just left or right of a step change: take the larger
      const T = Math.max(Math.abs(torqueAt(x - 1e-7)), Math.abs(torqueAt(x)));
      const sigma = (32 * M) / (Math.PI * d ** 3), tau = (16 * T) / (Math.PI * d ** 3);
      const notch = shoulders.some((q) => Math.abs(q - x) < 1e-9) || onShaft.some((g) => Math.abs(local(g.x) - x) <= g.b / 2 + 1e-9);
      const Kf = notch ? model.Kf : 1;
      let Se = seByDiameter.get(d);
      if (Se === undefined) { Se = enduranceLimit(mat, { surface: 'machined', diameter: d, reliability: 99 }).Se; seByDiameter.set(d, Se); }
      // rotating shaft: bending fully reversed, torque steady (DE-Goodman)
      const denom = (Kf * sigma) / Se + (Math.sqrt(3) * Kf * tau) / Su;
      const vm = Math.hypot(sigma, Math.sqrt(3) * tau);
      return { x, d, M, T, sigma, tau, fatigueSafety: denom > 0 ? 1 / denom : Infinity, yieldSafety: vm > 0 ? Sy / vm : Infinity };
    });
    const minOf = (key: 'fatigueSafety' | 'yieldSafety') => stations.reduce((best, st) => (st[key] < best.value ? { value: st[key], x: st.x } : best), { value: Infinity, x: 0 });
    let maxDeflection = 0;
    for (const st of stations) maxDeflection = Math.max(maxDeflection, Math.hypot(sampleAt(py, py.deflection, st.x), sampleAt(pz, pz.deflection, st.x)));
    onShaft.forEach((g) => gearDeflection.set(g.id, Math.hypot(sampleAt(py, py.deflection, local(g.x)), sampleAt(pz, pz.deflection, local(g.x)))));

    // bearings: radial reactions from both planes; axial force goes to a thrust bearing, else the first that can take it
    const locating = brgs.find((b) => b.cat.type === 'thrust') ?? radial.find((b) => b.cat.type !== 'cylindrical');
    if (Math.abs(axial) > 1e-9 && !locating) issues.push({ id: s.id, severity: 'error', text: `${s.name} has axial load from helical gears but no bearing that can carry it` });
    for (const b of brgs) {
      const x = local(b.x);
      const ry = py.reactions.find((r) => Math.abs(r.x - x) < 1e-9)?.F ?? 0, rz = pz.reactions.find((r) => Math.abs(r.x - x) < 1e-9)?.F ?? 0;
      const Fr = b.cat.type === 'thrust' ? 0 : Math.hypot(ry, rz);
      const Fa = b === locating ? Math.abs(axial) : 0;
      const slope = Math.hypot(sampleAt(py, py.slope, x), sampleAt(pz, pz.slope, x));
      bearingResults.push({ id: b.id, bearing: b.cat, Fr, Fa, slope, slopeLimit: SLOPE_LIMIT[b.cat.type], life: bearingLife(b.cat, Fr, Fa, w) });
    }
    const torque = Math.max(0, ...torques.map((t) => Math.abs(t.T)));
    return { ...base, torque, stations, minFatigue: minOf('fatigueSafety'), minYield: minOf('yieldSafety'), maxDeflection, planes: { y: py, z: pz } };
  });

  const gearResults: GearResult[] = gears.map((g) => ({
    id: g.id, geometry: geo.get(g.id)!, speed: speed.get(g.shaftId) ?? 0, torque: gearLoad.get(g.id)?.torque ?? 0, deflection: gearDeflection.get(g.id) ?? 0,
  }));

  const wOut = speed.get(model.outputShaftId);
  const driven = path.length > 0 && wOut !== undefined;
  return {
    meshes, shafts, bearings: bearingResults, gears: gearResults, issues,
    ratio: driven ? Math.abs(model.speed / wOut) : undefined,
    outputSpeed: driven ? wOut : undefined,
    outputTorque: driven ? power / Math.abs(wOut) : undefined,
    efficiency: driven ? power / model.power : undefined,
  };
}

export { exampleGearbox } from './example';
