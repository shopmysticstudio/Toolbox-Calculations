import { create } from 'zustand';
import { cleanRing, nacaOutline, ringBox, ringCrossesItself, ringsOverlap, simplifyRing, smoothRing, type Pt } from '@tbx/core';
import { createDocStore, newId } from '../../state/docStore';

// ---- document ------------------------------------------------------------------
// SI throughout: m, m/s, kg/m³, Pa·s. The tunnel runs from x = 0 (inlet) to x = length;
// y is up from the tunnel floor. Angles are in degrees.

interface ShapeBase {
  id: string; name: string;
  /** Centre of the shape in the tunnel */
  x: number; y: number;
  /** Nose-up turn against the stream: an airfoil's angle of attack */
  angle: number;
}
export interface EllipseShape extends ShapeBase { kind: 'ellipse'; width: number; height: number }
export interface RectShape extends ShapeBase { kind: 'rect'; width: number; height: number }
export interface AirfoilShape extends ShapeBase { kind: 'airfoil'; /** NACA four- or five-digit designation */ code: string; chord: number }
export interface OutlineShape extends ShapeBase {
  kind: 'outline';
  /** The outline about its own centre, scaled so its longer side is 1 */
  points: Pt[];
  /** Length of that longer side (the chord, for an airfoil) */
  size: number;
  /** Round the corners off with a curve through the points */
  smooth: boolean;
  /** Came from an airfoil file: nose at the left, chord along the stream at zero angle */
  airfoil: boolean;
}
export type Shape = EllipseShape | RectShape | AirfoilShape | OutlineShape;
export type ShapeKind = Shape['kind'];

export type Walls = 'slip' | 'noSlip';
export type Detail = 'draft' | 'normal' | 'fine' | 'extra' | 'max' | 'ultra';
/** Cells along the tunnel at each level of detail. Those past Fine are meant for a graphics card, and Ultra runs on nothing else. */
export const DETAIL: Record<Detail, { label: string; cells: number }> = {
  draft: { label: 'Draft', cells: 256 },
  normal: { label: 'Normal', cells: 400 },
  fine: { label: 'Fine', cells: 640 },
  extra: { label: 'Extra', cells: 1280 },
  max: { label: 'Max', cells: 2048 },
  ultra: { label: 'Ultra', cells: 4096 },
};
/** The finest grid the processor is asked to carry: past this a run would take hours and more memory than the solver has */
export const PROCESSOR_CELLS = 2048;

export interface FlowDoc {
  name: string;
  fluidId: string;
  density: number;
  /** Dynamic viscosity */
  viscosity: number;
  speed: number;
  length: number; height: number;
  walls: Walls;
  detail: Detail;
  shapes: Shape[];
}

export const FLOW_FLUIDS = [
  { id: 'air15', name: 'Air, 15 °C at sea level', density: 1.225, viscosity: 1.789e-5, sound: 340 },
  { id: 'air20', name: 'Air, 20 °C', density: 1.204, viscosity: 1.825e-5, sound: 343 },
  { id: 'water20', name: 'Water, 20 °C', density: 998.2, viscosity: 1.002e-3, sound: 1480 },
  { id: 'sea', name: 'Seawater, 15 °C', density: 1026, viscosity: 1.22e-3, sound: 1500 },
  { id: 'oil', name: 'Light oil', density: 870, viscosity: 0.03, sound: 1400 },
] as const;

/**
 * The stream's Mach number: its speed over the speed of sound in the fluid. For a fluid typed in
 * by hand the speed of sound is taken as that of air or of water, whichever its density is nearer.
 */
export function machNumber(doc: FlowDoc): number {
  const sound = FLOW_FLUIDS.find((x) => x.id === doc.fluidId)?.sound ?? (doc.density < 50 ? 340 : 1450);
  return doc.speed / sound;
}
/** Above this the fluid is squeezed enough to matter, which neither the simulation nor the theory allows for */
export const MACH_LIMIT = 0.3;

export const defaultFlow = (): FlowDoc => ({
  name: 'Wing section in a wind tunnel',
  fluidId: 'air15', density: 1.225, viscosity: 1.789e-5,
  speed: 20, length: 2, height: 1, walls: 'slip', detail: 'normal',
  shapes: [{ id: 'wing', kind: 'airfoil', name: 'NACA 2412', code: '2412', chord: 0.5, x: 0.6, y: 0.5, angle: 6 }],
});
export const blankFlow = (): FlowDoc => ({ ...defaultFlow(), name: 'New flow study', shapes: [] });

export const useFlow = createDocStore<FlowDoc>(defaultFlow);

// ---- what is on screen ---------------------------------------------------------

export type FlowToolId = 'select' | 'ellipse' | 'rect' | 'airfoil' | 'draw';
export type FieldView = 'speed' | 'pressure' | 'vorticity' | 'none';
interface FlowUi {
  selection: string | null;
  tool: FlowToolId;
  /** Corners of the outline being drawn, in tunnel coordinates */
  sketch: Pt[];
  camera: { x: number; y: number; k: number } | null;
  field: FieldView;
  smoke: boolean;
  running: boolean;
  /** Run as fast as the machine goes, instead of at a pace that is easy to watch */
  fast: boolean;
  select: (id: string | null) => void;
  setTool: (t: FlowToolId) => void;
  set: (p: Partial<Pick<FlowUi, 'camera' | 'field' | 'smoke' | 'running' | 'fast' | 'sketch'>>) => void;
}
export const useFlowUi = create<FlowUi>((set) => ({
  selection: null, tool: 'select', sketch: [], camera: null, field: 'speed', smoke: true, running: true, fast: false,
  select: (selection) => set({ selection }),
  setTool: (tool) => set({ tool, sketch: [] }),
  set: (p) => set(p),
}));

// ---- geometry ------------------------------------------------------------------

const nacaCache = new Map<string, Pt[] | null>();
/** Unit-chord outline of a NACA section, centred on mid-chord. Null if the designation is not one we cover. */
export function nacaUnit(code: string): Pt[] | null {
  if (!nacaCache.has(code)) nacaCache.set(code, nacaOutline(code, 70)?.map(([x, y]): Pt => [x - 0.5, y]) ?? null);
  return nacaCache.get(code)!;
}

const ELLIPSE: Pt[] = Array.from({ length: 96 }, (_, i) => { const a = (i / 96) * 2 * Math.PI; return [0.5 * Math.cos(a), 0.5 * Math.sin(a)]; });

/** The shape in its own frame, before it is turned and placed: metres about its centre. */
export function localRing(s: Shape): Pt[] {
  switch (s.kind) {
    case 'ellipse': return ELLIPSE.map(([x, y]) => [x * s.width, y * s.height]);
    case 'rect': return [[-s.width / 2, -s.height / 2], [s.width / 2, -s.height / 2], [s.width / 2, s.height / 2], [-s.width / 2, s.height / 2]];
    case 'airfoil': return (nacaUnit(s.code) ?? nacaUnit('0012')!).map(([x, y]) => [x * s.chord, y * s.chord]);
    case 'outline': return (s.smooth && s.points.length >= 3 ? smoothRing(s.points, 8) : s.points).map(([x, y]) => [x * s.size, y * s.size]);
  }
}

/** Turn a point in the shape's frame into tunnel coordinates. A positive angle lifts the nose (the left end). */
export function place(s: Pick<Shape, 'x' | 'y' | 'angle'>, [x, y]: Pt): Pt {
  const a = (-s.angle * Math.PI) / 180, c = Math.cos(a), n = Math.sin(a);
  return [s.x + x * c - y * n, s.y + x * n + y * c];
}

/** Outline of the shape where it sits in the tunnel. */
export const shapeRing = (s: Shape): Pt[] => localRing(s).map((p) => place(s, p));

/** Treated as a wing section: forces are referred to the chord and airfoil theory applies. */
export const isAirfoil = (s: Shape) => s.kind === 'airfoil' || (s.kind === 'outline' && s.airfoil);

/** The length the force coefficients are based on: the chord of an airfoil, otherwise the height the shape presents to the stream. */
export function refLength(s: Shape): number {
  if (s.kind === 'airfoil') return s.chord;
  if (s.kind === 'outline' && s.airfoil) return s.size;
  return ringBox(shapeRing(s)).h;
}
export const frontalHeight = (s: Shape) => ringBox(shapeRing(s)).h;

export const kindLabel = (s: Shape) => (s.kind === 'ellipse' ? (s.width === s.height ? 'Circle' : 'Ellipse') : s.kind === 'rect' ? 'Rectangle' : isAirfoil(s) ? 'Airfoil' : 'Outline');

// ---- edits ---------------------------------------------------------------------

const nextName = (doc: FlowDoc, base: string) => {
  const used = new Set(doc.shapes.map((s) => s.name));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base} ${i}`)) return `${base} ${i}`;
};

export function addShape(doc: FlowDoc, kind: 'ellipse' | 'rect' | 'airfoil', x: number, y: number): { doc: FlowDoc; id: string } {
  const id = newId('s'), d = Math.min(doc.height, doc.length) * 0.16;
  const round = (v: number) => Number(v.toPrecision(2));
  const shape: Shape = kind === 'ellipse' ? { id, kind, name: nextName(doc, 'Cylinder'), x, y, angle: 0, width: round(d), height: round(d) }
    : kind === 'rect' ? { id, kind, name: nextName(doc, 'Block'), x, y, angle: 0, width: round(d), height: round(d) }
    : { id, kind, name: nextName(doc, 'NACA 0012'), x, y, angle: 4, code: '0012', chord: round(Math.min(doc.length * 0.25, doc.height * 0.6)) };
  return { doc: { ...doc, shapes: [...doc.shapes, shape] }, id };
}

/** Make an outline shape from points in any units: centred, scaled to `size` along its longer side. */
export function outlineFrom(points: Pt[], name: string, opts: { x: number; y: number; size?: number; airfoil?: boolean; smooth?: boolean }): OutlineShape | null {
  const ring = cleanRing(points);
  if (ring.length < 3) return null;
  const b = ringBox(ring), span = Math.max(b.w, b.h);
  if (!(span > 0) || !(b.w > 0) || !(b.h > 0)) return null;
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  return {
    id: newId('s'), kind: 'outline', name, x: opts.x, y: opts.y, angle: 0, size: opts.size ?? span, smooth: opts.smooth ?? false, airfoil: opts.airfoil ?? false,
    points: ring.map(([x, y]): Pt => [(x - cx) / span, (y - cy) / span]),
  };
}

/** A Reynolds number as it is written out: three figures, thousands set apart. */
export const reynoldsText = (v: number) => Math.round(Number(v.toPrecision(3))).toLocaleString('en-US').replace(/,/g, '\u00a0');

/** For each shape that overlaps others, the names of those others. Forces on such shapes mean nothing. */
export function overlaps(doc: FlowDoc): Map<string, string[]> {
  const rings = doc.shapes.map(shapeRing), out = new Map<string, string[]>();
  for (let i = 0; i < rings.length; i++) for (let j = i + 1; j < rings.length; j++) {
    if (!ringsOverlap(rings[i], rings[j])) continue;
    const a = doc.shapes[i], b = doc.shapes[j];
    out.set(a.id, [...(out.get(a.id) ?? []), b.name]);
    out.set(b.id, [...(out.get(b.id) ?? []), a.name]);
  }
  return out;
}

/**
 * How far to shift new shapes so that they land clear of the ones already in the tunnel:
 * where they are if that is free, otherwise the nearest of a few places that is.
 */
export function clearOffset(doc: FlowDoc, incoming: Shape[]): [number, number] {
  const taken = doc.shapes.map((s) => ringBox(shapeRing(s))), fresh = incoming.map((s) => ringBox(shapeRing(s)));
  const gap = 0.02 * doc.height;
  const free = (dx: number, dy: number) => fresh.every((f) => f.x0 + dx >= 0 && f.x1 + dx <= doc.length && f.y0 + dy >= 0 && f.y1 + dy <= doc.height
    && taken.every((t) => f.x1 + dx + gap < t.x0 || t.x1 + gap < f.x0 + dx || f.y1 + dy + gap < t.y0 || t.y1 + gap < f.y0 + dy));
  const steps: [number, number][] = [[0, 0]];
  for (const fx of [0, 0.25, -0.2, 0.45]) for (const fy of [0, 0.27, -0.27, 0.14, -0.14, 0.38, -0.38]) if (fx || fy) steps.push([fx * doc.length, fy * doc.height]);
  return steps.find(([dx, dy]) => free(dx, dy)) ?? [0, 0];
}

export function addOutline(doc: FlowDoc, shape: OutlineShape): FlowDoc {
  return { ...doc, shapes: [...doc.shapes, { ...shape, name: nextName(doc, shape.name) }] };
}

/**
 * Turn the corners being drawn into a shape. Freehand strokes are thinned and smoothed.
 * Returns why not, if the outline cannot be used.
 */
export function finishSketch(points: Pt[], freehand: boolean, tolerance: number): string | null {
  const ui = useFlowUi.getState(), { doc, commit } = useFlow.getState();
  let ring = cleanRing(points);
  if (freehand) ring = simplifyRing(ring, tolerance);
  if (ring.length < 3) return 'An outline needs at least three corners.';
  if (ringCrossesItself(ring)) return 'The outline crosses itself. Draw it again without the lines crossing.';
  const b = ringBox(ring);
  const shape = outlineFrom(ring, 'Outline', { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, smooth: freehand });
  if (!shape) return 'The outline is too thin to use.';
  commit(() => addOutline(doc, shape));
  // addOutline may have renamed it; the id is what matters
  ui.setTool('select');
  ui.select(shape.id);
  return null;
}

export const shapeById = (doc: FlowDoc, id: string | null | undefined) => (id ? doc.shapes.find((s) => s.id === id) : undefined);
export const patchShape = <T extends Shape>(doc: FlowDoc, id: string, p: Partial<T>): FlowDoc => ({ ...doc, shapes: doc.shapes.map((s) => (s.id === id ? ({ ...s, ...p } as Shape) : s)) });
export const removeShape = (doc: FlowDoc, id: string): FlowDoc => ({ ...doc, shapes: doc.shapes.filter((s) => s.id !== id) });
export function duplicateShape(doc: FlowDoc, id: string): { doc: FlowDoc; id: string } | null {
  const s = shapeById(doc, id);
  if (!s) return null;
  const copy = { ...s, id: newId('s'), name: nextName(doc, s.name), y: Math.min(doc.height, s.y + frontalHeight(s) * 1.5) };
  return { doc: { ...doc, shapes: [...doc.shapes, copy] }, id: copy.id };
}

/** Move one corner of a drawn outline, given in tunnel coordinates, keeping the others where they are. */
export function moveCorner(doc: FlowDoc, id: string, index: number, to: Pt): FlowDoc {
  const s = shapeById(doc, id);
  if (!s || s.kind !== 'outline') return doc;
  const world = s.points.map((p) => place(s, [p[0] * s.size, p[1] * s.size]));
  world[index] = to;
  // back into the shape's frame: undo the turn about the new centre
  const a = (s.angle * Math.PI) / 180, c = Math.cos(a), n = Math.sin(a);
  const unturned = world.map(([x, y]): Pt => [x * c - y * n, x * n + y * c]);
  const b = ringBox(unturned), span = Math.max(b.w, b.h);
  if (!(b.w > 0) || !(b.h > 0)) return doc;
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  // the centre, turned back into tunnel coordinates
  const centre: Pt = [cx * c + cy * n, -cx * n + cy * c];
  return patchShape<OutlineShape>(doc, id, { x: centre[0], y: centre[1], size: span, points: unturned.map(([x, y]): Pt => [(x - cx) / span, (y - cy) / span]) });
}

// ---- what the solver is given --------------------------------------------------

export const kinematicViscosity = (doc: FlowDoc) => doc.viscosity / doc.density;
export const reynolds = (doc: FlowDoc, s: Shape) => (doc.speed * refLength(s)) / kinematicViscosity(doc);
