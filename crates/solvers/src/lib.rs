//! Numerical solvers for Toolbox Calculations.
//!
//! One entry point, `solve_json`, takes and returns JSON so the same code serves the desktop
//! app (called natively through a Tauri command) and the browser (compiled to WebAssembly).

pub mod linalg;
pub mod pipes;

use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
struct Request {
    tool: String,
    input: Value,
}

fn run(request: &str) -> Result<Value, String> {
    let req: Request = serde_json::from_str(request).map_err(|e| format!("The solver could not read the request: {e}"))?;
    match req.tool.as_str() {
        "pipes" => {
            let net: pipes::Network = serde_json::from_value(req.input).map_err(|e| format!("The solver could not read the network: {e}"))?;
            let solution = pipes::solve(&net)?;
            serde_json::to_value(solution).map_err(|e| e.to_string())
        }
        other => Err(format!("There is no solver called \"{other}\".")),
    }
}

/// `{"tool": "...", "input": {...}}` in; `{"ok": true, "result": {...}}` or `{"ok": false, "error": "..."}` out.
pub fn solve_json(request: &str) -> String {
    match run(request) {
        Ok(result) => json!({ "ok": true, "result": result }).to_string(),
        Err(error) => json!({ "ok": false, "error": error }).to_string(),
    }
}

/// Plain C interface for WebAssembly: the page writes the request into memory from `tbx_alloc`,
/// calls `tbx_solve`, and reads back a buffer that starts with its own length (u32, little endian).
#[cfg(target_arch = "wasm32")]
mod wasm {
    #[no_mangle]
    pub extern "C" fn tbx_alloc(len: usize) -> *mut u8 {
        let mut buf = Vec::<u8>::with_capacity(len.max(1));
        let ptr = buf.as_mut_ptr();
        std::mem::forget(buf);
        ptr
    }

    /// # Safety
    /// `ptr` and `len` must come from `tbx_alloc(len)` or describe a whole buffer returned by `tbx_solve`.
    #[no_mangle]
    pub unsafe extern "C" fn tbx_free(ptr: *mut u8, len: usize) {
        drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
    }

    /// # Safety
    /// `ptr` must point at `len` bytes of UTF-8 written by the caller.
    #[no_mangle]
    pub unsafe extern "C" fn tbx_solve(ptr: *const u8, len: usize) -> *mut u8 {
        let request = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)).unwrap_or("");
        let reply = super::solve_json(request).into_bytes();
        let mut out = Vec::<u8>::with_capacity(4 + reply.len());
        out.extend_from_slice(&(reply.len() as u32).to_le_bytes());
        out.extend_from_slice(&reply);
        let mut out = out.into_boxed_slice();
        let ptr = out.as_mut_ptr();
        std::mem::forget(out);
        ptr
    }
}
