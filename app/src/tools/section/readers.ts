// Turning a file someone picks into a model the solver can hold, or into flat outlines.
import { parseDxf, type Ring } from '@tbx/core';
import type { ModelFormat } from '../../state/models';
import { svgOutlines } from '../flow/importShapes';
import { packParts } from './engine';
import type { LengthUnit } from './model';
import type { StepReply, StepRequest } from './stepWorker';

export type Imported =
  | { kind: 'model'; format: ModelFormat; data: Uint8Array; units?: LengthUnit; note?: string }
  | { kind: 'drawing'; rings: Ring[]; note?: string };

export const MODEL_ACCEPT = '.stl,.obj,.3mf,.step,.stp,.iges,.igs,.brep,.dxf,.svg';
export const MODEL_KINDS = 'STEP, IGES, STL, OBJ, 3MF, DXF or SVG';

export function pickModelFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = MODEL_ACCEPT;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

type Part = { name: string; positions: ArrayLike<number>; triangles: ArrayLike<number> };

/** STEP and its relatives, read by OpenCascade in a worker so the window stays usable. */
function readWithOpenCascade(kind: StepRequest['kind'], data: ArrayBuffer): Promise<Part[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./stepWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<StepReply>) => { worker.terminate(); if (e.data.ok) resolve(e.data.parts); else reject(new Error(e.data.error)); };
    worker.onerror = (e) => { worker.terminate(); reject(new Error(`The STEP reader could not be started${e.message ? `: ${e.message}` : '.'}`)); };
    worker.postMessage({ kind, data } satisfies StepRequest, [data]);
  });
}

type Matrix = number[]; // 3MF's 4 by 3 transform, row by row
const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const parseMatrix = (text: string | null): Matrix => { const m = (text ?? '').trim().split(/\s+/).map(Number); return m.length === 12 && m.every(Number.isFinite) ? m : IDENTITY; };
/** `a` then `b`, as 3MF applies them (row vectors). */
const chain = (a: Matrix, b: Matrix): Matrix => {
  const out = new Array<number>(12);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) out[3 * r + c] = a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c] + (r === 3 ? b[9 + c] : 0);
  return out;
};

const THREEMF_UNITS: Record<string, { unit: LengthUnit; scale: number }> = {
  micron: { unit: 'mm', scale: 1e-3 }, millimeter: { unit: 'mm', scale: 1 }, centimeter: { unit: 'cm', scale: 1 },
  inch: { unit: 'in', scale: 1 }, foot: { unit: 'ft', scale: 1 }, meter: { unit: 'm', scale: 1 },
};

/** 3MF: a zip holding an XML model of meshes, which may be placed several times over. */
async function read3mf(data: ArrayBuffer): Promise<{ parts: Part[]; units: LengthUnit }> {
  const { unzipSync, strFromU8 } = await import('fflate');
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(new Uint8Array(data)); } catch { throw new Error('This does not look like a 3MF file.'); }
  const name = Object.keys(files).find((k) => /(^|\/)3dmodel\.model$/i.test(k)) ?? Object.keys(files).find((k) => /\.model$/i.test(k));
  if (!name) throw new Error('The 3MF file holds no model.');
  const xml = new DOMParser().parseFromString(strFromU8(files[name]), 'application/xml');
  const model = xml.documentElement;
  const by = (el: Element, tag: string) => [...el.children].filter((c) => c.localName === tag);
  const units = THREEMF_UNITS[model.getAttribute('unit') ?? 'millimeter'] ?? THREEMF_UNITS.millimeter;
  const objects = new Map<string, Element>();
  for (const res of by(model, 'resources')) for (const o of by(res, 'object')) objects.set(o.getAttribute('id') ?? '', o);
  const parts: Part[] = [];
  const place = (id: string, m: Matrix, depth: number) => {
    const o = objects.get(id);
    if (!o || depth > 8) return;
    for (const mesh of by(o, 'mesh')) {
      const vs = by(mesh, 'vertices').flatMap((v) => by(v, 'vertex')), ts = by(mesh, 'triangles').flatMap((t) => by(t, 'triangle'));
      const positions = new Float32Array(3 * vs.length), triangles = new Uint32Array(3 * ts.length);
      vs.forEach((v, i) => {
        const x = Number(v.getAttribute('x')), y = Number(v.getAttribute('y')), z = Number(v.getAttribute('z'));
        for (let c = 0; c < 3; c++) positions[3 * i + c] = (x * m[c] + y * m[3 + c] + z * m[6 + c] + m[9 + c]) * units.scale;
      });
      ts.forEach((t, i) => { triangles[3 * i] = Number(t.getAttribute('v1')); triangles[3 * i + 1] = Number(t.getAttribute('v2')); triangles[3 * i + 2] = Number(t.getAttribute('v3')); });
      if (ts.length) parts.push({ name: o.getAttribute('name') || `Body ${parts.length + 1}`, positions, triangles });
    }
    for (const group of by(o, 'components')) for (const c of by(group, 'component')) place(c.getAttribute('objectid') ?? '', chain(parseMatrix(c.getAttribute('transform')), m), depth + 1);
  };
  const items = by(model, 'build').flatMap((b) => by(b, 'item'));
  if (items.length) for (const item of items) place(item.getAttribute('objectid') ?? '', parseMatrix(item.getAttribute('transform')), 0);
  else for (const id of objects.keys()) place(id, IDENTITY, 0);
  if (!parts.length) throw new Error('The 3MF file holds no triangles.');
  return { parts, units: units.unit };
}

/** Read a file by its extension. Throws with a message a person can act on. */
export async function readCadFile(file: File): Promise<Imported> {
  const ext = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase();
  if (file.size > 400e6) throw new Error('That file is over 400 MB, which is more than this tool can hold. Export it more coarsely, or only the part you need.');
  if (ext === 'dxf' || ext === 'svg') {
    const text = await file.text();
    if (ext === 'svg') return { kind: 'drawing', rings: svgOutlines(text) as Ring[] };
    const r = parseDxf(text);
    return { kind: 'drawing', rings: r.rings as Ring[], note: r.leftover ? `${r.leftover} open ${r.leftover === 1 ? 'line was' : 'lines were'} left out.` : undefined };
  }
  const data = await file.arrayBuffer();
  if (ext === 'stl' || ext === 'obj') return { kind: 'model', format: ext, data: new Uint8Array(data) };
  if (ext === '3mf') { const m = await read3mf(data); return { kind: 'model', format: 'packed', data: packParts(m.parts), units: m.units }; }
  const kind = ext === 'step' || ext === 'stp' ? 'step' : ext === 'iges' || ext === 'igs' ? 'iges' : ext === 'brep' ? 'brep' : null;
  if (!kind) throw new Error(`Files ending in .${ext} cannot be read here. Use ${MODEL_KINDS}.`);
  // STEP and IGES say what unit they are in and are brought to millimetres on the way; a BREP file does not say
  return { kind: 'model', format: 'packed', data: packParts(await readWithOpenCascade(kind, data)), units: kind === 'brep' ? undefined : 'mm' };
}
