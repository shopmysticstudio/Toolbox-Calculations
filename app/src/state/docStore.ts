import { create, type StoreApi, type UseBoundStore } from 'zustand';

/** The document being edited by a tool, with undo/redo. The workspace owns storage. */
export interface DocState<T> {
  doc: T;
  past: T[];
  future: T[];
  /** Change the document and record an undo step. */
  commit: (fn: (doc: T) => T) => void;
  /** Change the document without an undo step (use during a drag, after `checkpoint`). */
  live: (fn: (doc: T) => T) => void;
  /** Record the current document as an undo step. */
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;
  /** Swap in another document and forget the undo history (opening a different calculation). */
  load: (doc: T) => void;
}

const LIMIT = 100;
export type DocStore<T> = UseBoundStore<StoreApi<DocState<T>>>;

export function createDocStore<T>(initial: () => T): DocStore<T> {
  return create<DocState<T>>((set, get) => ({
    doc: initial(), past: [], future: [],
    commit: (fn) => {
      const { doc, past } = get();
      const next = fn(doc);
      if (next !== doc) set({ doc: next, past: [...past.slice(-LIMIT + 1), doc], future: [] });
    },
    live: (fn) => set({ doc: fn(get().doc) }),
    checkpoint: () => { const { doc, past } = get(); set({ past: [...past.slice(-LIMIT + 1), doc], future: [] }); },
    undo: () => {
      const { doc, past, future } = get();
      if (past.length) set({ doc: past[past.length - 1], past: past.slice(0, -1), future: [doc, ...future] });
    },
    redo: () => {
      const { doc, past, future } = get();
      if (future.length) set({ doc: future[0], past: [...past, doc], future: future.slice(1) });
    },
    load: (doc) => set({ doc, past: [], future: [] }),
  }));
}

let counter = 0;
export const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;
