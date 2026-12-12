// The model the open calculation is cutting: fetched from the model store (or made, for the
// worked example), handed to the solver, and kept there while the tool is on screen.
import { create } from 'zustand';
import type { Ring } from '@tbx/core';
import { getModel, putModel } from '../../state/models';
import { MeshEngine, type MeshSummary } from './engine';
import { exampleModel } from './example';
import { EXAMPLE_ID, planeFrame, UNIT_SCALE, useSectionUi, type LengthUnit, type ModelRef, type SectionDoc } from './model';
import { readCadFile } from './readers';

interface Session {
  engine: MeshEngine | null;
  summary: MeshSummary | null;
  /** Id of the model the solver holds */
  id: string | null;
  /** Goes up each time a different model has been read in */
  revision: number;
}
export const useSession = create<Session>(() => ({ engine: null, summary: null, id: null, revision: 0 }));

let starting: Promise<MeshEngine> | null = null;
const engine = () => (starting ??= MeshEngine.create());
let wanted: string | null = null;
const status = (model: ReturnType<typeof useSectionUi.getState>['model']) => useSectionUi.getState().set({ model });
const forget = () => useSession.setState((s) => ({ summary: null, id: null, revision: s.revision + 1 }));

/** Make the document's model the one the solver holds. Does nothing if it already is. */
export async function holdModel(ref: ModelRef | null): Promise<void> {
  const id = ref?.id ?? null;
  wanted = id;
  if (!id) { if (useSession.getState().id) forget(); status({ status: 'none', open: 0 }); return; }
  if (useSession.getState().id === id) { status({ status: 'ready', open: useSectionUi.getState().model.open }); return; }
  status({ status: 'loading', open: 0 });
  try {
    const e = await engine();
    const stored = id === EXAMPLE_ID ? { data: exampleModel(), format: 'packed' as const } : await getModel(id);
    if (wanted !== id) return;
    if (!stored) { forget(); status({ status: 'missing', open: 0 }); return; }
    const summary = e.load(stored.data, stored.format);
    useSession.setState((s) => ({ engine: e, summary, id, revision: s.revision + 1 }));
    status({ status: 'ready', open: 0 });
  } catch (err) {
    if (wanted !== id) return;
    forget();
    status({ status: 'failed', message: (err as Error).message, open: 0 });
  }
}

export type Taken =
  | { kind: 'model'; model: ModelRef; units?: LengthUnit; note?: string }
  | { kind: 'drawing'; rings: Ring[]; note?: string };

/**
 * Read a file someone picked. A model is checked by the solver, kept in the model store and
 * left held; a drawing comes back as its outlines, in the drawing's own units.
 */
export async function takeFile(file: File): Promise<Taken> {
  const read = await readCadFile(file);
  if (read.kind === 'drawing') {
    const rings = read.rings.filter((r) => r.length >= 3);
    if (!rings.length) throw new Error('No closed outlines were found in that drawing.');
    return { kind: 'drawing', rings, note: read.note };
  }
  const e = await engine();
  let summary: MeshSummary;
  try { summary = e.load(read.data, read.format); } catch (err) { forget(); throw err; }
  const stored = await putModel(file.name, read.format, read.data);
  wanted = stored.id;
  useSession.setState((s) => ({ engine: e, summary, id: stored.id, revision: s.revision + 1 }));
  status({ status: 'ready', open: 0 });
  return { kind: 'model', units: read.units, note: read.note, model: { id: stored.id, fileName: file.name, format: read.format, parts: summary.parts.map((p) => ({ name: p.name })), min: summary.min, max: summary.max } };
}

/** Cut the held model where the document's plane is. Outlines come back in metres. Null if the model is not the one held. */
export function cutNow(doc: SectionDoc): { rings: Ring[]; open: number } | null {
  const { engine: e, summary, id } = useSession.getState();
  if (!e || !summary || !doc.model || id !== doc.model.id) return null;
  const parts = doc.model.parts;
  const cut = e.cut(planeFrame(doc.plane, summary.min, summary.max), summary.parts.map((_, i) => !!parts[i]?.hidden));
  const s = UNIT_SCALE[doc.units];
  return { rings: cut.loops.map((l) => l.map(([x, y]): [number, number] => [x * s, y * s])), open: cut.open };
}

/** Let go of the model and the solver's memory with it. */
export function releaseModel() {
  wanted = null;
  useSession.getState().engine?.drop();
  starting = null;
  useSession.setState((s) => ({ engine: null, summary: null, id: null, revision: s.revision + 1 }));
}
