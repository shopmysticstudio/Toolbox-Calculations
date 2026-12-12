// A CAD model held by the Rust solver, running as WebAssembly. The model stays in the solver's
// memory while it is looked at and cut, so (like the flow simulation) it has an instance of the
// solver module to itself, and its corners and triangles are read straight out of that memory.
import { callWasm, solverModule, type Reply, type WasmExports } from '../../solver';
import type { ModelFormat } from '../../state/models';
import type { PlaneFrame, V3 } from './model';

interface MeshExports extends WasmExports {
  tbx_mesh_load: (ptr: number, len: number, format: number) => number;
  tbx_mesh_data: (which: number) => number;
  tbx_mesh_count: (which: number) => number;
  tbx_mesh_cut: (ptr: number, len: number) => number;
  tbx_mesh_drop: () => void;
}

export interface MeshPart {
  name: string;
  /** Its triangles and its sharp edges, as ranges of the model's lists */
  first: number; count: number; edgeFirst: number; edgeCount: number;
  min: V3; max: V3;
  area: number;
  /** Enclosed volume; negative if the surface faces inwards */
  volume: number;
  /** Volume times the centre of volume, from the model's reference point */
  moment: V3;
  /** Integrals of xx, yy, zz, xy, yz, zx over the volume, about the reference point */
  second: [number, number, number, number, number, number];
  openEdges: number; tangledEdges: number;
}
export interface MeshSummary { triangles: number; corners: number; min: V3; max: V3; reference: V3; parts: MeshPart[] }
export interface MeshCut { loops: [number, number][][]; open: number; crossed: number }

const FORMAT: Record<ModelFormat, number> = { stl: 0, obj: 1, packed: 2 };
const decoder = new TextDecoder();

export class MeshEngine {
  summary: MeshSummary | null = null;
  private constructor(private x: MeshExports) {}

  static async create(): Promise<MeshEngine> {
    const instance = await WebAssembly.instantiate(await solverModule(), {});
    return new MeshEngine(instance.exports as unknown as MeshExports);
  }

  /** Read a model, replacing any held. Throws with a message a person can act on. */
  load(data: Uint8Array, format: ModelFormat): MeshSummary {
    const x = this.x, ptr = x.tbx_alloc(data.length);
    new Uint8Array(x.memory.buffer, ptr, data.length).set(data);
    const out = x.tbx_mesh_load(ptr, data.length, FORMAT[format]);
    x.tbx_free(ptr, data.length);
    const len = new DataView(x.memory.buffer).getUint32(out, true);
    const reply = JSON.parse(decoder.decode(new Uint8Array(x.memory.buffer, out + 4, len))) as Reply<MeshSummary>;
    x.tbx_free(out, len + 4);
    this.summary = reply.ok && reply.result ? reply.result : null;
    if (!this.summary) throw new Error(reply.error ?? 'The model could not be read.');
    return this.summary;
  }

  // Copies, not views: the solver's memory can move when it next allocates.
  /** x, y, z of every corner */
  positions(): Float32Array { return new Float32Array(this.x.memory.buffer, this.x.tbx_mesh_data(0), this.x.tbx_mesh_count(0)).slice(); }
  /** Three corners for every triangle */
  triangles(): Uint32Array { return new Uint32Array(this.x.memory.buffer, this.x.tbx_mesh_data(1), this.x.tbx_mesh_count(1)).slice(); }
  /** Two points for every sharp or open edge */
  edges(): Float32Array { return new Float32Array(this.x.memory.buffer, this.x.tbx_mesh_data(2), this.x.tbx_mesh_count(2)).slice(); }

  /** Outlines where the plane cuts the parts that are not hidden, in the plane's own x and y. */
  cut(frame: PlaneFrame, hidden: boolean[]): MeshCut {
    const reply = JSON.parse(callWasm(this.x, this.x.tbx_mesh_cut, JSON.stringify({ origin: frame.origin, normal: frame.normal, u: frame.u, hidden }))) as Reply<MeshCut>;
    if (!reply.ok || !reply.result) throw new Error(reply.error ?? 'The model could not be cut.');
    return reply.result;
  }

  drop() { this.x.tbx_mesh_drop(); this.summary = null; }
}

/** Parts as corners and triangles, in the form the solver reads (see `read_packed` in the solver). */
export function packParts(parts: { name: string; positions: ArrayLike<number>; triangles: ArrayLike<number> }[]): Uint8Array {
  const names = parts.map((p) => new TextEncoder().encode(p.name));
  const size = 8 + parts.reduce((s, p, i) => s + 12 + names[i].length + 4 * p.positions.length + 4 * p.triangles.length, 0);
  const out = new Uint8Array(size), view = new DataView(out.buffer);
  out.set([0x54, 0x42, 0x58, 0x4d]); // "TBXM"
  view.setUint32(4, parts.length, true);
  let at = 8;
  parts.forEach((p, i) => {
    view.setUint32(at, names[i].length, true); at += 4;
    out.set(names[i], at); at += names[i].length;
    view.setUint32(at, p.positions.length / 3, true); view.setUint32(at + 4, p.triangles.length / 3, true); at += 8;
    for (let k = 0; k < p.positions.length; k++, at += 4) view.setFloat32(at, p.positions[k], true);
    for (let k = 0; k < p.triangles.length; k++, at += 4) view.setUint32(at, p.triangles[k], true);
  });
  return out;
}
