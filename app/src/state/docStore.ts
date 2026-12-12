import { create, type StoreApi, type UseBoundStore } from 'zustand';

/** A document with undo/redo and local persistence. */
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
  replace: (doc: T) => void;
}

const LIMIT = 100;

export function createDocStore<T>(key: string, initial: () => T, revive?: (raw: unknown) => T | undefined): UseBoundStore<StoreApi<DocState<T>>> {
  let start = initial();
  try {
    const raw = localStorage.getItem(key);
    if (raw) start = (revive ? revive(JSON.parse(raw)) : (JSON.parse(raw) as T)) ?? start;
  } catch { /* corrupt or unavailable storage: start fresh */ }

  const save = (doc: T) => { try { localStorage.setItem(key, JSON.stringify(doc)); } catch { /* ignore */ } };

  return create<DocState<T>>((set, get) => ({
    doc: start, past: [], future: [],
    commit: (fn) => {
      const { doc, past } = get();
      const next = fn(doc);
      if (next === doc) return;
      set({ doc: next, past: [...past.slice(-LIMIT + 1), doc], future: [] });
      save(next);
    },
    live: (fn) => { const next = fn(get().doc); set({ doc: next }); save(next); },
    checkpoint: () => { const { doc, past } = get(); set({ past: [...past.slice(-LIMIT + 1), doc], future: [] }); },
    undo: () => {
      const { doc, past, future } = get();
      if (!past.length) return;
      const prev = past[past.length - 1];
      set({ doc: prev, past: past.slice(0, -1), future: [doc, ...future] });
      save(prev);
    },
    redo: () => {
      const { doc, past, future } = get();
      if (!future.length) return;
      set({ doc: future[0], past: [...past, doc], future: future.slice(1) });
      save(future[0]);
    },
    replace: (doc) => { set({ doc, past: [...get().past, get().doc], future: [] }); save(doc); },
  }));
}

let counter = 0;
export const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;
