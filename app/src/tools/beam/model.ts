import {
  checkBeam, materialById, sectionProps, solveBeam,
  type BeamChecks, type BeamResult, type Material, type SectionProps, type SectionShape,
} from '@tbx/core';
import { createDocStore, newId } from '../../state/docStore';
import { create } from 'zustand';

export type SupportType = 'pin' | 'roller' | 'fixed' | 'spring';
export interface BeamSupport { id: string; x: number; type: SupportType; k?: number }
export type BeamLoad =
  | { id: string; type: 'point'; x: number; F: number }
  | { id: string; type: 'moment'; x: number; M: number }
  | { id: string; type: 'dist'; x0: number; x1: number; w0: number; w1: number };

/** Everything in SI. Forces are positive upward, couples positive counter-clockwise. */
export interface BeamDoc {
  kind: 'beam';
  name: string;
  length: number;
  section: SectionShape;
  materialId: string;
  supports: BeamSupport[];
  loads: BeamLoad[];
  /** Allowed deflection is span / deflectionRatio */
  deflectionRatio: number;
  requiredSafety: number;
}

export const defaultBeam = (): BeamDoc => ({
  kind: 'beam',
  name: 'Handrail beam',
  length: 2.4,
  section: { kind: 'box', b: 0.05, h: 0.05, t: 0.003 },
  materialId: 's235',
  supports: [{ id: 's1', x: 0, type: 'pin' }, { id: 's2', x: 2.0, type: 'roller' }],
  loads: [
    { id: 'l1', type: 'point', x: 0.8, F: -3000 },
    { id: 'l2', type: 'dist', x0: 1.2, x1: 2.4, w0: -1500, w1: -1500 },
  ],
  deflectionRatio: 250,
  requiredSafety: 1.5,
});

export const useBeam = createDocStore<BeamDoc>('tbx.beam', defaultBeam, (raw) => {
  const d = raw as Partial<BeamDoc> | null;
  return d && d.kind === 'beam' && Array.isArray(d.supports) && Array.isArray(d.loads) ? (d as BeamDoc) : undefined;
});

export type BeamToolId = 'select' | SupportType | 'point' | 'dist' | 'moment';

interface BeamUi {
  selection: string | null;
  tool: BeamToolId;
  select: (id: string | null) => void;
  setTool: (t: BeamToolId) => void;
}
export const useBeamUi = create<BeamUi>((set) => ({
  selection: null, tool: 'select',
  select: (selection) => set({ selection }),
  setTool: (tool) => set({ tool }),
}));

export interface BeamAnalysis {
  section?: SectionProps;
  material: Material;
  result?: BeamResult;
  checks?: BeamChecks;
  /** Length the deflection limit refers to */
  span: number;
  error?: string;
  solveMs: number;
}

/** Longest distance between neighbouring supports; a cantilever counts twice its overhang. */
export function governingSpan(doc: BeamDoc): number {
  const xs = [...new Set(doc.supports.map((s) => s.x))].sort((a, b) => a - b);
  if (xs.length === 0) return doc.length;
  let span = 0;
  for (let i = 1; i < xs.length; i++) span = Math.max(span, xs[i] - xs[i - 1]);
  span = Math.max(span, 2 * xs[0], 2 * (doc.length - xs[xs.length - 1]));
  return span || doc.length;
}

export function analyse(doc: BeamDoc): BeamAnalysis {
  const t0 = performance.now();
  const material = materialById(doc.materialId);
  const span = governingSpan(doc);
  try {
    const section = sectionProps(doc.section);
    const result = solveBeam({
      length: doc.length,
      EI: material.E * section.Ix,
      supports: doc.supports.map((s) => (s.type === 'spring' ? { x: s.x, type: 'spring', k: s.k ?? 1e6 } : { x: s.x, type: s.type })),
      loads: doc.loads.map((l) => (l.type === 'dist' ? { ...l, x0: Math.min(l.x0, l.x1), x1: Math.max(l.x0, l.x1) } : l)).filter((l) => l.type !== 'dist' || l.x1 - l.x0 > 1e-9),
    });
    const checks = checkBeam(result, section, material, { deflectionRatio: doc.deflectionRatio, span, requiredSafety: doc.requiredSafety });
    return { section, material, result, checks, span, solveMs: performance.now() - t0 };
  } catch (e) {
    let section: SectionProps | undefined;
    try { section = sectionProps(doc.section); } catch { /* reported below */ }
    return { section, material, span, error: e instanceof Error ? e.message : String(e), solveMs: performance.now() - t0 };
  }
}

export function addItem(doc: BeamDoc, tool: BeamToolId, x: number): { doc: BeamDoc; id: string } | null {
  const L = doc.length;
  if (tool === 'pin' || tool === 'roller' || tool === 'fixed' || tool === 'spring') {
    const id = newId('s');
    const s: BeamSupport = { id, x, type: tool, ...(tool === 'spring' ? { k: 1e6 } : {}) };
    return { doc: { ...doc, supports: [...doc.supports, s] }, id };
  }
  const id = newId('l');
  if (tool === 'point') return { doc: { ...doc, loads: [...doc.loads, { id, type: 'point', x, F: -1000 }] }, id };
  if (tool === 'moment') return { doc: { ...doc, loads: [...doc.loads, { id, type: 'moment', x, M: -500 }] }, id };
  if (tool === 'dist') {
    const x0 = Math.min(x, L - L / 6), x1 = Math.min(L, x0 + L / 4);
    return { doc: { ...doc, loads: [...doc.loads, { id, type: 'dist', x0, x1, w0: -1000, w1: -1000 }] }, id };
  }
  return null;
}

export function removeItem(doc: BeamDoc, id: string): BeamDoc {
  return { ...doc, supports: doc.supports.filter((s) => s.id !== id), loads: doc.loads.filter((l) => l.id !== id) };
}

export function describeItem(item: BeamSupport | BeamLoad): string {
  if ('F' in item) return 'Point load';
  if ('M' in item) return 'Moment';
  if ('w0' in item) return item.w0 === item.w1 ? 'Uniform load' : 'Varying load';
  return { pin: 'Pin support', roller: 'Roller support', fixed: 'Fixed support', spring: 'Spring support' }[item.type];
}
