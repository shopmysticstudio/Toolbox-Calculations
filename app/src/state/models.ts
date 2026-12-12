// CAD models that calculations refer to. A model can be tens of megabytes, so it is kept apart
// from the project (which is saved on every edit) under a name made from its contents, and
// travels inside project and calculation files when those are saved.
import { dbRequest } from './db';
import type { Project } from './workspace';

/** How the bytes are to be read: an STL or OBJ file as it came, or parts already as triangles. */
export type ModelFormat = 'stl' | 'obj' | 'packed';
export interface StoredModel { id: string; fileName: string; format: ModelFormat; data: Uint8Array; added: number }
/** A model as it travels in a file: deflated, then base64. */
export interface PackedModel { fileName: string; format: ModelFormat; data: string }

// models met in this session, so a tool can open one without waiting on the database twice
const held = new Map<string, StoredModel>();

/** A short name for some bytes that the same bytes always get. */
export async function modelId(data: Uint8Array): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));
    return 'm' + [...hash.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h1 = 0x811c9dc5, h2 = 0x1b873593;
  for (let i = 0; i < data.length; i++) { h1 = Math.imul(h1 ^ data[i], 0x01000193); h2 = Math.imul(h2 + data[i], 0x85ebca6b) ^ (h2 >>> 13); }
  return `m${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}${data.length.toString(16)}`;
}

export async function putModel(fileName: string, format: ModelFormat, data: Uint8Array): Promise<StoredModel> {
  const model: StoredModel = { id: await modelId(data), fileName, format, data, added: Date.now() };
  held.set(model.id, model);
  await dbRequest('models', 'readwrite', (s) => s.put(model)).catch(() => undefined); // still usable this session if storage is full
  return model;
}

export async function getModel(id: string): Promise<StoredModel | null> {
  const have = held.get(id);
  if (have) return have;
  const model = await dbRequest<StoredModel | undefined>('models', 'readonly', (s) => s.get(id)).catch(() => undefined);
  if (model) held.set(id, model);
  return model ?? null;
}

/** Ids of the models a project's calculations use, old versions included. */
export function modelsUsed(projects: Project[]): Set<string> {
  const ids = new Set<string>();
  const note = (doc: unknown) => { const id = (doc as { model?: { id?: string } } | null)?.model?.id; if (typeof id === 'string') ids.add(id); };
  for (const p of projects) for (const i of p.items) { note(i.doc); i.versions.forEach((v) => note(v.doc)); }
  return ids;
}

/** Remove stored models that no project refers to any more. */
export async function pruneModels(projects: Project[]) {
  const used = modelsUsed(projects);
  const keys = await dbRequest<IDBValidKey[]>('models', 'readonly', (s) => s.getAllKeys()).catch(() => []);
  for (const k of keys) if (typeof k === 'string' && !used.has(k) && !held.has(k)) await dbRequest('models', 'readwrite', (s) => s.delete(k)).catch(() => undefined);
}

function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}
function fromBase64(text: string): Uint8Array {
  const bin = atob(text), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The models the given documents use, ready to go into a file. */
export async function packModels(projects: Project[]): Promise<Record<string, PackedModel> | undefined> {
  const ids = [...modelsUsed(projects)];
  if (!ids.length) return undefined;
  const { deflateSync } = await import('fflate');
  const out: Record<string, PackedModel> = {};
  for (const id of ids) {
    const m = await getModel(id);
    if (m) out[id] = { fileName: m.fileName, format: m.format, data: toBase64(deflateSync(m.data, { level: 6 })) };
  }
  return Object.keys(out).length ? out : undefined;
}

/** Store the models that came in a file. */
export async function unpackModels(models: unknown) {
  if (!models || typeof models !== 'object') return;
  const { inflateSync } = await import('fflate');
  for (const [id, m] of Object.entries(models as Record<string, PackedModel>)) {
    try {
      const model: StoredModel = { id, fileName: String(m.fileName), format: m.format, data: inflateSync(fromBase64(m.data)), added: Date.now() };
      held.set(id, model);
      await dbRequest('models', 'readwrite', (s) => s.put(model)).catch(() => undefined);
    } catch { /* a damaged model is left out; the calculation still opens with its last section */ }
  }
}
