// Reads STEP, IGES and BREP files off the main thread. The reader is OpenCascade compiled to
// WebAssembly (the occt-import-js package, LGPL): several megabytes, so it is fetched only when
// one of these files is opened.
import occtFactory from 'occt-import-js';
import wasmUrl from 'occt-import-js/dist/occt-import-js.wasm?url';

interface OcctMesh { name: string; attributes: { position: { array: number[] } }; index: { array: number[] } }
interface OcctResult { success: boolean; meshes: OcctMesh[] }
interface Occt {
  ReadStepFile: (data: Uint8Array, params: object | null) => OcctResult;
  ReadIgesFile: (data: Uint8Array, params: object | null) => OcctResult;
  ReadBrepFile: (data: Uint8Array, params: object | null) => OcctResult;
}

export interface StepRequest { kind: 'step' | 'iges' | 'brep'; data: ArrayBuffer }
export type StepReply = { ok: true; parts: { name: string; positions: Float32Array; triangles: Uint32Array }[] } | { ok: false; error: string };

let reader: Promise<Occt> | null = null;

self.onmessage = async (e: MessageEvent<StepRequest>) => {
  const post = (reply: StepReply, transfer: Transferable[] = []) => (self as unknown as { postMessage: (m: unknown, t: Transferable[]) => void }).postMessage(reply, transfer);
  try {
    reader ??= (occtFactory as unknown as (o: object) => Promise<Occt>)({ locateFile: () => wasmUrl });
    const occt = await reader;
    // curved faces become flat facets: fine enough that a circle is cut as some sixty sides
    const params = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0005, angularDeflection: 0.1 };
    const bytes = new Uint8Array(e.data.data);
    const result = e.data.kind === 'step' ? occt.ReadStepFile(bytes, params) : e.data.kind === 'iges' ? occt.ReadIgesFile(bytes, params) : occt.ReadBrepFile(bytes, params);
    if (!result.success || !result.meshes.length) { post({ ok: false, error: 'No solid bodies could be read from the file.' }); return; }
    const parts = result.meshes.map((m, i) => ({ name: m.name || `Body ${i + 1}`, positions: Float32Array.from(m.attributes.position.array), triangles: Uint32Array.from(m.index.array) }));
    post({ ok: true, parts }, parts.flatMap((p) => [p.positions.buffer, p.triangles.buffer]));
  } catch (err) {
    post({ ok: false, error: `The file could not be read: ${(err as Error).message ?? err}` });
  }
};
