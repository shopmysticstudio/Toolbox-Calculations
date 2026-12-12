import {
  bearingByDesignation, bearingForShaft, DEG, exampleGearbox, gearGeometry, shaftDiameterAt, shaftLength, solveGearbox,
  type BearingType, type GbBearing, type GbGear, type GbShaft, type GearboxModel, type GearboxResult,
} from '@tbx/core';
import { create } from 'zustand';
import { createDocStore, newId } from '../../state/docStore';
import type { Verdict } from '../../design/ui';

/** A gearbox layout with its duty and the margins it has to meet. SI throughout. */
export interface GearboxDoc extends GearboxModel {
  kind: 'gearbox';
  name: string;
  /** Required bearing life, hours */
  requiredLife: number;
  /** Required safety factors: tooth root bending, pitting, shaft fatigue */
  minSF: number; minSH: number; minShaft: number;
}

export const defaultGearbox = (): GearboxDoc => ({
  kind: 'gearbox', name: 'Two-stage reducer', ...exampleGearbox(),
  requiredLife: 10000, minSF: 1.4, minSH: 1.0, minShaft: 1.5,
});

export const blankGearbox = (): GearboxDoc => ({
  ...defaultGearbox(), name: 'New gearbox', gears: [], bearings: [],
  shafts: [{ id: 'in', name: 'Input shaft', x0: 0, y: 0, materialId: '42crmo4', segs: [{ len: 0.16, d: 0.025 }] }],
  inputShaftId: 'in', outputShaftId: 'in',
});

export const useGearbox = createDocStore<GearboxDoc>(defaultGearbox);

export type GearboxToolId = 'select' | 'shaft' | 'spur' | 'helical' | BearingType;
export type GearboxView = 'section' | 'end' | '3d';

interface GearboxUi {
  selection: string | null;
  tool: GearboxToolId;
  view: GearboxView;
  playing: boolean;
  /** Input shaft turns per second on screen */
  playRate: number;
  /** Pan and zoom of the section view; null fits the whole layout */
  camera: { x: number; y: number; k: number } | null;
  select: (id: string | null) => void;
  setTool: (t: GearboxToolId) => void;
  set: (p: Partial<Pick<GearboxUi, 'view' | 'playing' | 'playRate' | 'camera'>>) => void;
}
export const useGearboxUi = create<GearboxUi>((set) => ({
  selection: null, tool: 'select', view: 'section', playing: true, playRate: 0.25, camera: null,
  select: (selection) => set({ selection }),
  setTool: (tool) => set({ tool }),
  set: (p) => set(p),
}));

// ---- analysis -------------------------------------------------------------------

export interface GbCheck { id: string; target: string; group: 'Gear pairs' | 'Bearings' | 'Shafts'; name: string; value: string; sub: string; verdict: Verdict; used: number; allowed?: number }
export interface GearboxAnalysis { result: GearboxResult; checks: GbCheck[]; overall: Verdict; failing: number; solveMs: number; verdictOf: Map<string, Verdict> }

const grade = (sf: number, required: number): Verdict => (sf < 1 ? 'fail' : sf < required ? 'low' : 'pass');
const sfText = (v: number) => (v > 99 ? '>99' : v.toFixed(2));
const hours = (h: number) => (h > 1e6 ? '>1 000 000 h' : `${Math.round(h).toLocaleString('en').replace(/,/g, ' ')} h`);
const worse = (a: Verdict | undefined, b: Verdict): Verdict => (a === 'fail' || b === 'fail' ? 'fail' : a === 'low' || b === 'low' ? 'low' : 'pass');

export function analyse(doc: GearboxDoc): GearboxAnalysis {
  const t0 = performance.now();
  const result = solveGearbox(doc);
  const checks: GbCheck[] = [];
  const gearName = (id: string) => { const g = doc.gears.find((q) => q.id === id); return g ? `z${g.z}` : '?'; };

  for (const m of result.meshes) {
    if (!m.rating) continue;
    const pair = `${gearName(m.driver)} / ${gearName(m.driven)}`;
    const SF = Math.min(...m.rating.SF), SH = Math.min(...m.rating.SH);
    const weak = m.rating.SF[0] <= m.rating.SF[1] ? m.driver : m.driven;
    checks.push({ id: `${m.id}:F`, target: weak, group: 'Gear pairs', name: `${pair} tooth bending`, value: `SF ${sfText(SF)}`, verdict: grade(SF, doc.minSF), used: 1 / SF / 1.5, allowed: 1 / doc.minSF / 1.5,
      sub: `${(Math.max(...m.rating.sigmaF) / 1e6).toFixed(0)} MPa at the tooth root, needs SF ${doc.minSF}` });
    checks.push({ id: `${m.id}:H`, target: m.rating.SH[0] <= m.rating.SH[1] ? m.driver : m.driven, group: 'Gear pairs', name: `${pair} pitting`, value: `SH ${sfText(SH)}`, verdict: grade(SH, doc.minSH), used: 1 / SH / 1.5, allowed: 1 / doc.minSH / 1.5,
      sub: `${(m.rating.sigmaH / 1e6).toFixed(0)} MPa contact stress, needs SH ${doc.minSH}` });
    if (m.geometry.epsAlpha < 1.2) checks.push({ id: `${m.id}:eps`, target: m.driver, group: 'Gear pairs', name: `${pair} contact ratio`, value: m.geometry.epsAlpha.toFixed(2), verdict: m.geometry.epsAlpha < 1 ? 'fail' : 'low', used: 1, sub: 'Should be at least 1.2 for smooth running' });
  }
  for (const b of result.bearings) {
    const shaft = doc.shafts.find((s) => s.id === doc.bearings.find((q) => q.id === b.id)?.shaftId);
    const turning = Math.abs(result.shafts.find((s) => s.id === shaft?.id)?.speed ?? 0) > 0;
    if (!turning || b.life.P <= 0) continue;
    const lifeOk = b.life.L10h >= doc.requiredLife, staticOk = b.life.s0 >= 1;
    checks.push({ id: `${b.id}:L`, target: b.id, group: 'Bearings', name: `${b.bearing.designation} on ${shaft?.name.toLowerCase() ?? 'shaft'}`, value: hours(b.life.L10h),
      verdict: !lifeOk || !staticOk ? 'fail' : b.slope > b.slopeLimit ? 'low' : 'pass', used: Math.min(1, doc.requiredLife / b.life.L10h) * (2 / 3), allowed: 2 / 3,
      sub: !staticOk ? 'Static load is above the static rating' : b.slope > b.slopeLimit ? `Shaft slope ${(b.slope * 1000).toFixed(2)} mrad is above ${(b.slopeLimit * 1000).toFixed(1)} mrad for this type`
        : `${(b.life.P / 1000).toFixed(2)} kN equivalent load, needs ${hours(doc.requiredLife)}` });
  }
  for (const s of result.shafts) {
    const shaft = doc.shafts.find((q) => q.id === s.id)!;
    if (s.error || !s.stations.length || !isFinite(s.minFatigue.value)) continue;
    checks.push({ id: `${s.id}:fat`, target: s.id, group: 'Shafts', name: `${shaft.name} fatigue`, value: `SF ${sfText(s.minFatigue.value)}`, verdict: grade(s.minFatigue.value, doc.minShaft), used: 1 / s.minFatigue.value / 1.5, allowed: 1 / doc.minShaft / 1.5,
      sub: `Lowest ${(s.minFatigue.x * 1000).toFixed(0)} mm from its left end, yield SF ${sfText(s.minYield.value)}, bends ${(s.maxDeflection * 1e6).toFixed(0)} µm` });
  }
  const verdictOf = new Map<string, Verdict>();
  for (const c of checks) verdictOf.set(c.target, worse(verdictOf.get(c.target), c.verdict));
  for (const i of result.issues) if (i.id) verdictOf.set(i.id, worse(verdictOf.get(i.id), i.severity === 'error' ? 'fail' : 'low'));
  const hasError = result.issues.some((i) => i.severity === 'error');
  const overall: Verdict = hasError || checks.some((c) => c.verdict === 'fail') ? 'fail' : checks.some((c) => c.verdict === 'low') || result.issues.length ? 'low' : 'pass';
  return { result, checks, overall, failing: checks.filter((c) => c.verdict === 'fail').length + result.issues.filter((i) => i.severity === 'error').length, solveMs: performance.now() - t0, verdictOf };
}

// ---- editing --------------------------------------------------------------------

export type GbPart = { type: 'shaft'; item: GbShaft } | { type: 'gear'; item: GbGear } | { type: 'bearing'; item: GbBearing };
export function findPart(doc: GearboxDoc, id: string | null): GbPart | null {
  if (!id) return null;
  const s = doc.shafts.find((q) => q.id === id); if (s) return { type: 'shaft', item: s };
  const g = doc.gears.find((q) => q.id === id); if (g) return { type: 'gear', item: g };
  const b = doc.bearings.find((q) => q.id === id); if (b) return { type: 'bearing', item: b };
  return null;
}

export function removePart(doc: GearboxDoc, id: string): GearboxDoc {
  if (doc.shafts.some((s) => s.id === id)) {
    const shafts = doc.shafts.filter((s) => s.id !== id);
    const keep = (sid: string) => (sid === id ? shafts[0]?.id ?? '' : sid);
    return { ...doc, shafts, gears: doc.gears.filter((g) => g.shaftId !== id), bearings: doc.bearings.filter((b) => b.shaftId !== id), inputShaftId: keep(doc.inputShaftId), outputShaftId: keep(doc.outputShaftId) };
  }
  return { ...doc, gears: doc.gears.filter((g) => g.id !== id), bearings: doc.bearings.filter((b) => b.id !== id) };
}

/** The shaft whose axis is nearest to a point, preferring ones that reach that x. */
export function shaftNear(doc: GearboxDoc, x: number, y: number): GbShaft | undefined {
  const score = (s: GbShaft) => Math.abs(s.y - y) + (x < s.x0 || x > s.x0 + shaftLength(s) ? 1 : 0);
  return [...doc.shafts].sort((a, b) => score(a) - score(b))[0];
}

const clampTo = (s: GbShaft, x: number, half: number) => Math.max(s.x0 + half, Math.min(s.x0 + shaftLength(s) - half, x));
const round = (v: number, step: number) => Math.round(v / step) * step;

/** Add a part with the active tool at a point of the layout. Returns the new document and the new part's id. */
export function addPart(doc: GearboxDoc, tool: GearboxToolId, x: number, y: number): { doc: GearboxDoc; id: string } | null {
  if (tool === 'select') return null;
  if (tool === 'shaft') {
    const like = doc.shafts[doc.shafts.length - 1];
    const len = like ? shaftLength(like) : 0.16;
    const id = newId('s');
    const shaft: GbShaft = { id, name: `Shaft ${doc.shafts.length + 1}`, x0: like ? like.x0 : round(x - len / 2, 1e-3), y: round(y, 1e-3), materialId: like?.materialId ?? '42crmo4', segs: [{ len, d: 0.025 }] };
    return { doc: { ...doc, shafts: [...doc.shafts, shaft], inputShaftId: doc.inputShaftId || id, outputShaftId: doc.shafts.length === 1 && doc.outputShaftId === doc.inputShaftId ? id : doc.outputShaftId || id }, id };
  }
  const s = shaftNear(doc, x, y);
  if (!s) return null;
  if (tool === 'spur' || tool === 'helical') {
    // match a gear on another shaft that this one could reach, so the new gear meshes straight away
    const mates = doc.gears.filter((g) => g.shaftId !== s.id && Math.abs(g.x - x) < g.b).map((g) => ({ g, dist: Math.abs(doc.shafts.find((q) => q.id === g.shaftId)!.y - s.y) }))
      .filter((m) => m.dist > 0).sort((a, b) => a.dist - b.dist);
    const mate = mates[0]?.g;
    let spec = { z: 20, mn: 0.002, b: 0.02, beta: tool === 'helical' ? 15 * DEG : 0 };
    let gx = round(x, 5e-4);
    if (mate) {
      const mt = gearGeometry(mate).mt;
      const z = Math.round((2 * mates[0].dist) / mt - mate.z);
      if (z >= 12) { spec = { z, mn: mate.mn, b: mate.b, beta: -mate.beta }; gx = mate.x; }
    }
    const id = newId('g');
    return { doc: { ...doc, gears: [...doc.gears, { id, shaftId: s.id, x: clampTo(s, gx, spec.b / 2), ...spec, materialId: mate?.materialId ?? '18crnimo7-6' }] }, id };
  }
  const bx = clampTo(s, round(x, 5e-4), 0);
  const cat = bearingForShaft(tool, shaftDiameterAt(s, bx));
  const id = newId('b');
  return { doc: { ...doc, bearings: [...doc.bearings, { id, shaftId: s.id, x: clampTo(s, bx, cat.type === 'thrust' ? 0 : cat.B / 2), designation: cat.designation }] }, id };
}

/** Move a shaft with everything on it. */
export function moveShaft(doc: GearboxDoc, id: string, x0: number, y: number): GearboxDoc {
  const s = doc.shafts.find((q) => q.id === id);
  if (!s) return doc;
  const dx = x0 - s.x0;
  return {
    ...doc,
    shafts: doc.shafts.map((q) => (q.id === id ? { ...q, x0, y } : q)),
    gears: doc.gears.map((g) => (g.shaftId === id ? { ...g, x: g.x + dx } : g)),
    bearings: doc.bearings.map((b) => (b.shaftId === id ? { ...b, x: b.x + dx } : b)),
  };
}

/** Axis positions at which a gear on this shaft would mesh with a gear on another shaft. */
export function meshPositions(doc: GearboxDoc, shaftId: string): number[] {
  const out: number[] = [];
  for (const g of doc.gears.filter((q) => q.shaftId === shaftId)) {
    for (const o of doc.gears.filter((q) => q.shaftId !== shaftId)) {
      if (Math.abs(o.mn - g.mn) > 1e-9 || Math.abs(Math.abs(o.beta) - Math.abs(g.beta)) > 1e-9) continue;
      if (Math.min(g.x + g.b / 2, o.x + o.b / 2) - Math.max(g.x - g.b / 2, o.x - o.b / 2) <= 0) continue;
      const a = (gearGeometry(g).d + gearGeometry(o).d) / 2, oy = doc.shafts.find((q) => q.id === o.shaftId)!.y;
      out.push(oy + a, oy - a);
    }
  }
  return out;
}

const canMesh = (a: GbGear, b: GbGear) => a.shaftId !== b.shaftId && Math.abs(a.mn - b.mn) < 1e-9 && Math.abs(Math.abs(a.beta) - Math.abs(b.beta)) < 1e-9
  && Math.min(a.x + a.b / 2, b.x + b.b / 2) - Math.max(a.x - a.b / 2, b.x - b.b / 2) > 0;

/**
 * Move shaft axes so that gear pairs which nearly mesh do mesh exactly. Works outward from the
 * input shaft; a pair counts when its centre distance is within a quarter of the right one.
 */
export function respaceShafts(doc: GearboxDoc): GearboxDoc {
  const y = new Map(doc.shafts.map((s) => [s.id, s.y]));
  const start = y.has(doc.inputShaftId) ? doc.inputShaftId : doc.shafts[0]?.id;
  if (!start) return doc;
  const done = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const sid = queue.shift()!;
    for (const g of doc.gears.filter((q) => q.shaftId === sid)) for (const o of doc.gears) {
      if (done.has(o.shaftId) || !y.has(o.shaftId) || !canMesh(g, o)) continue;
      let a: number;
      try { a = (gearGeometry(g).d + gearGeometry(o).d) / 2; } catch { continue; }
      const gap = y.get(o.shaftId)! - y.get(sid)!;
      if (Math.abs(Math.abs(gap) - a) > 0.25 * a) continue;
      y.set(o.shaftId, y.get(sid)! + (gap < 0 ? -a : a));
      done.add(o.shaftId); queue.push(o.shaftId);
    }
  }
  return { ...doc, shafts: doc.shafts.map((s) => ({ ...s, y: y.get(s.id)! })) };
}

/** True when re-spacing would move a shaft. */
export const needsRespace = (doc: GearboxDoc) => respaceShafts(doc).shafts.some((s, i) => Math.abs(s.y - doc.shafts[i].y) > 1e-9);

export const partLabel = (p: GbPart): string => p.type === 'shaft' ? p.item.name
  : p.type === 'gear' ? `${p.item.beta ? 'Helical' : 'Spur'} gear z${p.item.z}, m${+(p.item.mn * 1000).toFixed(3)}`
  : `Bearing ${p.item.designation}`;

export const bearingOf = (b: GbBearing) => bearingByDesignation(b.designation);
