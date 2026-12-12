import type { UnitSystemId } from '@tbx/core';
import { packModels, unpackModels, type PackedModel } from '../state/models';
import { folderSubtree, isProject, type Item, type Project } from '../state/workspace';
import { openTextFile, safeName, saveBlob, saveText } from './files';

export interface ItemFile { format: 'tbx-item'; kind: Item['kind']; name: string; doc: unknown; notes: string; models?: Record<string, PackedModel> }

export const itemFile = (i: Item): ItemFile => ({ format: 'tbx-item', kind: i.kind, name: i.name, doc: i.doc, notes: i.notes });
/** A calculation with the CAD models it refers to inside it, so the file stands on its own. */
const itemFileWithModels = async (i: Item, p: Project): Promise<ItemFile> => ({ ...itemFile(i), models: await packModels([{ ...p, items: [{ ...i, versions: [] }] }]) });

export const saveItemFile = async (i: Item, p: Project) => saveText(JSON.stringify(await itemFileWithModels(i, p), null, 2), `${safeName(i.name)}.tbx`);
export const saveProjectFile = async (p: Project) => saveText(JSON.stringify({ ...p, models: await packModels([p]) }), `${safeName(p.name)}.tbxproj`);

export async function openProjectOrItemFile(): Promise<{ project?: Project; item?: ItemFile } | null> {
  const text = await openTextFile('.tbxproj,.tbx,application/json');
  if (!text) return null;
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error('That file is not a Toolbox Calculations file.'); }
  // models travel inside the file; here they go back into their own store
  const models = (data as { models?: unknown } | null)?.models;
  if (models) { await unpackModels(models); delete (data as { models?: unknown }).models; }
  if (isProject(data)) return { project: data };
  const f = data as ItemFile;
  if (f && f.format === 'tbx-item' && f.doc && f.kind) return { item: f };
  throw new Error('That file is not a Toolbox Calculations file.');
}

/**
 * Zip of a whole project, one folder or one calculation: the folder structure with each
 * calculation's .tbx file, its notes as Markdown and its drawing sheet as SVG.
 */
export async function exportZip(p: Project, scope: { folderId?: string; itemId?: string }, figure: (item: Item, system: UnitSystemId) => string | Promise<string> | null, system: UnitSystemId) {
  const { strToU8, zipSync } = await import('fflate'); // only needed here, so not part of startup
  const files: Record<string, Uint8Array> = {};
  const folderPath = (id: string | null): string => {
    const parts: string[] = [];
    for (let f = p.folders.find((x) => x.id === id); f; f = p.folders.find((x) => x.id === f!.parentId)) parts.unshift(safeName(f.name));
    return parts.join('/');
  };
  let items = p.items, rootName = safeName(p.name), strip = '';
  if (scope.itemId) { items = items.filter((i) => i.id === scope.itemId); rootName = safeName(items[0]?.name ?? 'calculation'); strip = folderPath(items[0]?.folderId ?? null); }
  else if (scope.folderId) {
    const ids = new Set(folderSubtree(p, scope.folderId));
    items = items.filter((i) => i.folderId && ids.has(i.folderId));
    const f = p.folders.find((x) => x.id === scope.folderId)!;
    rootName = safeName(f.name);
    strip = folderPath(scope.folderId);
  }
  const used = new Set<string>();
  for (const item of items) {
    let dir = folderPath(item.folderId);
    if (strip && dir.startsWith(strip)) dir = dir.slice(strip.length).replace(/^\//, '');
    let base = [rootName, dir, safeName(item.name)].filter(Boolean).join('/');
    for (let n = 2; used.has(base); n++) base = `${base.replace(/-\d+$/, '')}-${n}`;
    used.add(base);
    files[`${base}.tbx`] = strToU8(JSON.stringify(await itemFileWithModels(item, p), null, 2));
    if (item.notes.trim()) files[`${base}.notes.md`] = strToU8(`# ${item.name}\n\n${item.notes.trim()}\n`);
    try { const svg = await figure(item, system); if (svg) files[`${base}.svg`] = strToU8(svg); } catch { /* a drawing that cannot be made is left out */ }
  }
  if (!Object.keys(files).length) files[`${rootName}/empty.txt`] = strToU8('Nothing to export here yet.\n');
  saveBlob(new Blob([zipSync(files) as BlobPart], { type: 'application/zip' }), `${rootName}.zip`);
}
