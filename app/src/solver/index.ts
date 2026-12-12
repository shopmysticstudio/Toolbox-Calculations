// Bridge to the Rust solvers (crates/solvers). In the desktop app the solver runs natively
// through a Tauri command; in a browser the same code runs as WebAssembly.

export type SolverEngine = 'native' | 'wasm';
interface Reply<T> { ok: boolean; result?: T; error?: string }
interface WasmExports {
  memory: WebAssembly.Memory;
  tbx_alloc: (len: number) => number;
  tbx_free: (ptr: number, len: number) => void;
  tbx_solve: (ptr: number, len: number) => number;
}

let wasm: Promise<WasmExports> | null = null;
let nativeBroken = false;
const encoder = new TextEncoder(), decoder = new TextDecoder();

function loadWasm(): Promise<WasmExports> {
  wasm ??= (async () => {
    const res = await fetch(new URL('solvers.wasm', document.baseURI));
    if (!res.ok) throw new Error('The solver could not be loaded.');
    const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {});
    return instance.exports as unknown as WasmExports;
  })();
  wasm.catch(() => { wasm = null; });
  return wasm;
}

async function viaWasm(request: string): Promise<string> {
  const x = await loadWasm();
  const bytes = encoder.encode(request);
  const ptr = x.tbx_alloc(bytes.length);
  new Uint8Array(x.memory.buffer, ptr, bytes.length).set(bytes);
  const out = x.tbx_solve(ptr, bytes.length);
  x.tbx_free(ptr, bytes.length);
  // the reply starts with its own length
  const len = new DataView(x.memory.buffer).getUint32(out, true);
  const text = decoder.decode(new Uint8Array(x.memory.buffer, out + 4, len));
  x.tbx_free(out, len + 4);
  return text;
}

const inDesktopApp = () => '__TAURI_INTERNALS__' in window;

/** Run a solver. Rejects with a message a person can act on. */
export async function solve<T>(tool: string, input: unknown): Promise<{ result: T; engine: SolverEngine }> {
  const request = JSON.stringify({ tool, input });
  let text: string | undefined, engine: SolverEngine = 'wasm';
  if (inDesktopApp() && !nativeBroken) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      text = await invoke<string>('solve', { request });
      engine = 'native';
    } catch { nativeBroken = true; }
  }
  text ??= await viaWasm(request);
  const reply = JSON.parse(text) as Reply<T>;
  if (!reply.ok || reply.result === undefined) throw new Error(reply.error ?? 'The solver gave no answer.');
  return { result: reply.result, engine };
}

/** Fetch the solver ahead of its first use. */
export const warmSolver = () => { if (!inDesktopApp()) void loadWasm().catch(() => undefined); };
