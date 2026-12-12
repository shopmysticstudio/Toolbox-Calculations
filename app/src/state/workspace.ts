// Projects: folders of calculations, each with notes and a version history.
// Stored in the browser's IndexedDB; project files (.tbxproj) carry everything for backup or sharing.

import { create } from 'zustand';
import { newId } from './docStore';

export type ItemKind = 'beam' | 'rod' | 'gearbox' | 'pipes' | 'flow';

export interface Version { id: string; time: number; label: string; auto: boolean; doc: unknown; notes: string }
export interface Item { id: string; kind: ItemKind; name: string; folderId: string | null; doc: unknown; notes: string; versions: Version[]; modified: number }
export interface Folder { id: string; name: string; parentId: string | null }
export interface Project { format: 'tbx-project'; formatVersion: 1; id: string; name: string; folders: Folder[]; items: Item[]; created: number; modified: number }

export interface ProjectSummary { id: string; name: string; modified: number }

// ---- storage -------------------------------------------------------------------

const DB = 'toolbox-calculations', STORE = 'projects';
function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise<T>((resolve, reject) => {
    const req = run(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const storage = {
  all: () => tx<Project[]>('readonly', (s) => s.getAll()),
  put: (p: Project) => tx('readwrite', (s) => s.put(p)),
  remove: (id: string) => tx('readwrite', (s) => s.delete(id)),
};

// ---- store ---------------------------------------------------------------------

export interface WorkspaceState {
  ready: boolean;
  project: Project;
  projects: ProjectSummary[];
  activeId: string | null;
  /** Bumped when the active document is replaced from outside the tool (rewind, open) */
  rev: number;
  storageError?: string;

  init: (seed: () => Project) => Promise<void>;
  newProject: (name: string, first: Item) => void;
  switchProject: (id: string) => Promise<void>;
  importProject: (p: Project) => void;
  deleteProject: (id: string) => Promise<void>;
  renameProject: (name: string) => void;

  addFolder: (parentId: string | null) => string;
  renameFolder: (id: string, name: string) => void;
  deleteFolder: (id: string) => void;
  addItem: (item: Item) => void;
  renameItem: (id: string, name: string) => void;
  deleteItem: (id: string) => void;
  moveItem: (id: string, folderId: string | null) => void;
  setActive: (id: string) => void;

  /** Called by the tool binding whenever the active document changes */
  syncActiveDoc: (doc: unknown) => void;
  setNotes: (notes: string) => void;
  saveVersion: (label: string, auto?: boolean) => void;
  rewind: (versionId: string) => void;
  deleteVersion: (versionId: string) => void;
}

export const makeItem = (kind: ItemKind, name: string, doc: unknown, folderId: string | null = null): Item =>
  ({ id: newId('i'), kind, name, folderId, doc: { ...(doc as object), name }, notes: '', versions: [], modified: Date.now() });

export const makeProject = (name: string, items: Item[] = [], folders: Folder[] = []): Project =>
  ({ format: 'tbx-project', formatVersion: 1, id: newId('p'), name, folders, items, created: Date.now(), modified: Date.now() });

export function isProject(x: unknown): x is Project {
  const p = x as Project | null;
  return !!p && p.format === 'tbx-project' && Array.isArray(p.items) && Array.isArray(p.folders);
}

/** Folder ids inside a folder, itself included. */
export function folderSubtree(p: Project, id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) p.folders.filter((f) => f.parentId === out[i]).forEach((f) => out.push(f.id));
  return out;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;

export const useWorkspace = create<WorkspaceState>((set, get) => {
  const persist = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const p = get().project;
      storage.put(p).catch((e) => set({ storageError: String(e) }));
      try { localStorage.setItem('tbx.project', p.id); localStorage.setItem('tbx.active', get().activeId ?? ''); } catch { /* ignore */ }
    }, 300);
  };
  const summaries = (p: Project) => {
    const rest = get().projects.filter((s) => s.id !== p.id);
    return [{ id: p.id, name: p.name, modified: p.modified }, ...rest];
  };
  /** Apply a change to the project and schedule a save. */
  const change = (fn: (p: Project) => Project, extra: Partial<WorkspaceState> = {}) => {
    const project = { ...fn(get().project), modified: Date.now() };
    set({ project, projects: summaries(project), ...extra });
    persist();
  };
  const patchItem = (id: string, fn: (i: Item) => Item) => (p: Project): Project => ({ ...p, items: p.items.map((i) => (i.id === id ? { ...fn(i), modified: Date.now() } : i)) });
  const open = (project: Project, activeId?: string | null) => {
    const active = project.items.find((i) => i.id === activeId) ?? project.items[0];
    set({ project, projects: summaries(project), activeId: active?.id ?? null, rev: get().rev + 1 });
    persist();
  };

  return {
    ready: false, project: makeProject('Untitled project'), projects: [], activeId: null, rev: 0,

    init: async (seed) => {
      let all: Project[] = [];
      try { all = (await storage.all()).filter(isProject); } catch (e) { set({ storageError: String(e) }); }
      set({ projects: all.map((p) => ({ id: p.id, name: p.name, modified: p.modified })).sort((a, b) => b.modified - a.modified) });
      let wanted: string | null = null, active: string | null = null;
      try { wanted = localStorage.getItem('tbx.project'); active = localStorage.getItem('tbx.active'); } catch { /* ignore */ }
      const project = all.find((p) => p.id === wanted) ?? all.sort((a, b) => b.modified - a.modified)[0] ?? seed();
      open(project, active);
      set({ ready: true });
    },
    newProject: (name, first) => open(makeProject(name, [first])),
    switchProject: async (id) => {
      const p = (await storage.all()).find((q) => q.id === id);
      if (p) open(p);
    },
    importProject: (p) => {
      // a re-imported project gets a new identity so it never overwrites the stored one silently
      const clash = get().projects.some((s) => s.id === p.id);
      open(clash ? { ...p, id: newId('p'), name: `${p.name} (imported)` } : p);
    },
    deleteProject: async (id) => {
      await storage.remove(id).catch(() => undefined);
      set({ projects: get().projects.filter((s) => s.id !== id) });
    },
    renameProject: (name) => change((p) => ({ ...p, name: name.trim() || p.name })),

    addFolder: (parentId) => {
      const id = newId('f');
      change((p) => ({ ...p, folders: [...p.folders, { id, name: 'New folder', parentId }] }));
      return id;
    },
    renameFolder: (id, name) => change((p) => ({ ...p, folders: p.folders.map((f) => (f.id === id ? { ...f, name: name.trim() || f.name } : f)) })),
    deleteFolder: (id) => {
      const { project, activeId } = get();
      const gone = new Set(folderSubtree(project, id));
      const items = project.items.filter((i) => !(i.folderId && gone.has(i.folderId)));
      const stillActive = items.some((i) => i.id === activeId);
      change((p) => ({ ...p, folders: p.folders.filter((f) => !gone.has(f.id)), items }),
        stillActive ? {} : { activeId: items[0]?.id ?? null, rev: get().rev + 1 });
    },
    addItem: (item) => change((p) => ({ ...p, items: [...p.items, item] }), { activeId: item.id, rev: get().rev + 1 }),
    renameItem: (id, name) => {
      const clean = name.trim();
      if (!clean) return;
      change(patchItem(id, (i) => ({ ...i, name: clean, doc: { ...(i.doc as object), name: clean } })), id === get().activeId ? { rev: get().rev + 1 } : {});
    },
    deleteItem: (id) => {
      const items = get().project.items.filter((i) => i.id !== id);
      change((p) => ({ ...p, items }), id === get().activeId ? { activeId: items[0]?.id ?? null, rev: get().rev + 1 } : {});
    },
    moveItem: (id, folderId) => change(patchItem(id, (i) => ({ ...i, folderId }))),
    setActive: (id) => { if (id !== get().activeId) { set({ activeId: id, rev: get().rev + 1 }); persist(); } },

    syncActiveDoc: (doc) => {
      const id = get().activeId;
      if (!id) return;
      const name = (doc as { name?: string }).name;
      change(patchItem(id, (i) => (i.doc === doc ? i : { ...i, doc, name: name?.trim() || i.name })));
    },
    setNotes: (notes) => { const id = get().activeId; if (id) change(patchItem(id, (i) => ({ ...i, notes }))); },
    saveVersion: (label, auto = false) => {
      const id = get().activeId;
      if (!id) return;
      change(patchItem(id, (i) => ({ ...i, versions: [{ id: newId('v'), time: Date.now(), label: label.trim(), auto, doc: i.doc, notes: i.notes }, ...i.versions] })));
    },
    rewind: (versionId) => {
      const { activeId, project } = get();
      const item = project.items.find((i) => i.id === activeId);
      const v = item?.versions.find((q) => q.id === versionId);
      if (!item || !v) return;
      // keep where we were, so a rewind can itself be undone
      const backup: Version = { id: newId('v'), time: Date.now(), label: 'Before rewind', auto: true, doc: item.doc, notes: item.notes };
      const same = item.versions[0] && item.versions[0].doc === item.doc && item.versions[0].notes === item.notes;
      change(patchItem(item.id, (i) => ({ ...i, doc: v.doc, notes: v.notes, versions: same ? i.versions : [backup, ...i.versions] })), { rev: get().rev + 1 });
    },
    deleteVersion: (versionId) => { const id = get().activeId; if (id) change(patchItem(id, (i) => ({ ...i, versions: i.versions.filter((v) => v.id !== versionId) }))); },
  };
});

export const activeItem = (s: WorkspaceState): Item | undefined => s.project.items.find((i) => i.id === s.activeId);
