// Cross-sections from CAD: a model (or a flat drawing) and the plane that cuts it.
import { create } from 'zustand';
import { cutSection, turnRings, type CutSection, type Ring } from '@tbx/core';
import { createDocStore } from '../../state/docStore';
import type { ModelFormat } from '../../state/models';

export type V3 = [number, number, number];
export type LengthUnit = 'mm' | 'cm' | 'm' | 'in' | 'ft';
/** Metres in one unit of the file */
export const UNIT_SCALE: Record<LengthUnit, number> = { mm: 1e-3, cm: 1e-2, m: 1, in: 0.0254, ft: 0.3048 };
export const UNIT_NAMES: Record<LengthUnit, string> = { mm: 'Millimetres', cm: 'Centimetres', m: 'Metres', in: 'Inches', ft: 'Feet' };
export type Axis = 'x' | 'y' | 'z';
export const AXES: Axis[] = ['x', 'y', 'z'];

export interface PartRef { name: string; hidden?: boolean }
/** The model a calculation cuts. Its triangles are kept in the model store under `id`. */
export interface ModelRef {
  id: string;
  fileName: string;
  format: ModelFormat;
  parts: PartRef[];
  /** Corners of the box round the model, in the file's own units */
  min: V3; max: V3;
}

export interface PlaneDef {
  /** The axis the plane is square to */
  axis: Axis;
  /** Where along that axis, in the file's own units */
  at: number;
  /** Degrees the plane is tipped about the section's own x and y axes */
  tiltX: number; tiltY: number;
}

export interface SectionDoc {
  kind: 'section';
  name: string;
  /** What one unit in the file stands for */
  units: LengthUnit;
  model: ModelRef | null;
  /** Name of the drawing the outlines came from, when there is no model */
  drawing: string | null;
  plane: PlaneDef;
  /** How the cut is laid on the page: quarter turns anticlockwise, and mirrored or not */
  turn: 0 | 1 | 2 | 3;
  mirror: boolean;
  materialId: string;
  /**
   * The outlines as last cut (or as drawn), in metres, before turning. Kept so the results,
   * the drawing sheet and a beam made from the section do not need the model to be at hand.
   */
  rings: Ring[];
}

// ---- the worked example: a tapered two-cell arm -------------------------------------------

export const EXAMPLE_ID = 'example:tapered-arm';
const ARM = { length: 1200, width: 120, tall: 220, low: 110, wall: 6, round: 12 };

function roundedBox(y0: number, z0: number, y1: number, z1: number, r: number, steps: number): Ring {
  const out: Ring = [];
  const corners: [number, number, number][] = [[y1 - r, z0 + r, -90], [y1 - r, z1 - r, 0], [y0 + r, z1 - r, 90], [y0 + r, z0 + r, 180]];
  for (const [cy, cz, from] of corners) for (let k = 0; k <= steps; k++) {
    const a = ((from + (90 * k) / steps) * Math.PI) / 180;
    out.push([cy + r * Math.cos(a), cz + r * Math.sin(a)]);
  }
  return out;
}

/** Outlines of the example arm at a distance along it, in millimetres: the outside, then its two cells. */
export function exampleOutlines(x: number): Ring[] {
  const h = ARM.tall + ((ARM.low - ARM.tall) * x) / ARM.length, w = ARM.width, t = ARM.wall;
  return [
    roundedBox(-w / 2, -h / 2, w / 2, h / 2, ARM.round, 6),
    roundedBox(-w / 2 + t, t / 2, w / 2 - t, h / 2 - t, ARM.round - t, 4),
    roundedBox(-w / 2 + t, -h / 2 + t, w / 2 - t, -t / 2, ARM.round - t, 4),
  ];
}
export const EXAMPLE_LENGTH = ARM.length;

export const defaultSection = (): SectionDoc => ({
  kind: 'section',
  name: 'Tapered arm, section at 400',
  units: 'mm',
  model: { id: EXAMPLE_ID, fileName: 'Tapered arm (example)', format: 'packed', parts: [{ name: 'Arm' }], min: [0, -ARM.width / 2, -ARM.tall / 2], max: [ARM.length, ARM.width / 2, ARM.tall / 2] },
  drawing: null,
  plane: { axis: 'x', at: 400, tiltX: 0, tiltY: 0 },
  turn: 0, mirror: false,
  materialId: '6061-t6',
  rings: exampleOutlines(400).map((r) => r.map(([y, z]): [number, number] => [y / 1000, z / 1000])),
});

export const blankSection = (): SectionDoc => ({ ...defaultSection(), name: 'New section', model: null, rings: [], plane: { axis: 'x', at: 0, tiltX: 0, tiltY: 0 } });

export const useSection = createDocStore<SectionDoc>(defaultSection);

// ---- the plane ------------------------------------------------------------------------------

const AXIS_INDEX: Record<Axis, number> = { x: 0, y: 1, z: 2 };
export const axisIndex = (a: Axis) => AXIS_INDEX[a];

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Turn `p` about the unit vector `k` by `angle` radians. */
function about(p: V3, k: V3, angle: number): V3 {
  const c = Math.cos(angle), s = Math.sin(angle), d = (k[0] * p[0] + k[1] * p[1] + k[2] * p[2]) * (1 - c), x = cross(k, p);
  return [p[0] * c + x[0] * s + k[0] * d, p[1] * c + x[1] * s + k[1] * d, p[2] * c + x[2] * s + k[2] * d];
}

export interface PlaneFrame { origin: V3; normal: V3; u: V3; v: V3 }

/**
 * The plane in the model's coordinates. The section is drawn as seen from the side the normal
 * points to, with `u` to the right and `v` up: looking back along x, from the front for y
 * (z up), and from above for z.
 */
export function planeFrame(plane: PlaneDef, min: V3, max: V3): PlaneFrame {
  const base: Record<Axis, { n: V3; u: V3 }> = { x: { n: [1, 0, 0], u: [0, 1, 0] }, y: { n: [0, -1, 0], u: [1, 0, 0] }, z: { n: [0, 0, 1], u: [1, 0, 0] } };
  let { n, u } = base[plane.axis];
  let v = cross(n, u);
  const tx = (plane.tiltX * Math.PI) / 180, ty = (plane.tiltY * Math.PI) / 180;
  if (tx) { n = about(n, u, tx); v = about(v, u, tx); }
  if (ty) { n = about(n, v, ty); u = about(u, v, ty); }
  const origin: V3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  origin[axisIndex(plane.axis)] = plane.at;
  return { origin, normal: n, u, v };
}

/** The range the plane can usefully sit in: just inside the two ends of the model. */
export function planeRange(model: ModelRef, axis: Axis): { lo: number; hi: number } {
  const i = axisIndex(axis), span = model.max[i] - model.min[i];
  return { lo: model.min[i] + span * 1e-4, hi: model.max[i] - span * 1e-4 };
}

/** A sensible first plane for a model just brought in: across its longest side, halfway along. */
export function firstPlane(min: V3, max: V3): PlaneDef {
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  const i = size.indexOf(Math.max(...size));
  return { axis: AXES[i], at: (min[i] + max[i]) / 2, tiltX: 0, tiltY: 0 };
}

// ---- the section ----------------------------------------------------------------------------

/** The outlines as they are laid on the page. */
export const pageRings = (doc: SectionDoc): Ring[] => turnRings(doc.rings, (doc.turn * Math.PI) / 2, doc.mirror);

export function sectionOf(doc: SectionDoc): { section: CutSection | null; error?: string } {
  if (!doc.rings.length) return { section: null };
  try { return { section: cutSection(pageRings(doc)) }; } catch (e) { return { section: null, error: (e as Error).message }; }
}

/** A short description of where the section was taken, for titles and tables. */
export function cutLabel(doc: SectionDoc, fmt: (metres: number) => string): string {
  if (!doc.model) return doc.drawing ? `Outline from ${doc.drawing}` : 'No section yet';
  const tilted = doc.plane.tiltX || doc.plane.tiltY ? ', tilted' : '';
  return `${doc.plane.axis.toUpperCase()} = ${fmt(doc.plane.at * UNIT_SCALE[doc.units])}${tilted}`;
}

// ---- what is on screen ----------------------------------------------------------------------

export type ViewMode = 'both' | 'model' | 'section';
export interface TorsionResult { key: string; J: number; shear: [number, number] | null; pieces: number; error?: string }
/** What cutting the model last gave: gaps in the outline, and how the model itself measures up. */
export interface ModelState {
  status: 'none' | 'loading' | 'ready' | 'missing' | 'failed';
  message?: string;
  /** Outlines that did not close at the current plane */
  open: number;
}
interface SectionUi {
  view: ViewMode;
  /** Bumped to ask the 3D view to look from a named direction */
  look: { dir: 'fit' | 'iso' | 'front' | 'top' | 'right' | 'cut'; n: number };
  model: ModelState;
  set: (p: Partial<Omit<SectionUi, 'set'>>) => void;
}
export const useSectionUi = create<SectionUi>((set) => ({
  view: 'both', look: { dir: 'fit', n: 0 }, model: { status: 'none', open: 0 },
  set: (p) => set(p),
}));
