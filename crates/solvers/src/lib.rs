//! Numerical solvers for Toolbox Calculations.
//!
//! One entry point, `solve_json`, takes and returns JSON so the same code serves the desktop
//! app (called natively through a Tauri command) and the browser (compiled to WebAssembly).

pub mod airfoil;
pub mod flow2d;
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
        "airfoil" => {
            let request: airfoil::Request = serde_json::from_value(req.input).map_err(|e| format!("The solver could not read the airfoil: {e}"))?;
            let reply = airfoil::analyse(&request)?;
            serde_json::to_value(reply).map_err(|e| e.to_string())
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

/// The flow simulation keeps its state between calls, so it has its own small interface:
/// start one from a JSON description, march it a few steps at a time, and read the fields
/// straight out of memory to draw them.
#[cfg(target_arch = "wasm32")]
mod flow_wasm {
    use super::flow2d::{Config, Sim};
    use serde_json::json;
    use std::sync::Mutex;

    static SIM: Mutex<Option<Sim>> = Mutex::new(None);
    /// Force on each body: x and y from the last step, then x and y averaged over the last run
    static FORCES: Mutex<Vec<f64>> = Mutex::new(Vec::new());

    fn reply(text: String) -> *mut u8 {
        let bytes = text.into_bytes();
        let mut out = Vec::<u8>::with_capacity(4 + bytes.len());
        out.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
        out.extend_from_slice(&bytes);
        let mut out = out.into_boxed_slice();
        let ptr = out.as_mut_ptr();
        std::mem::forget(out);
        ptr
    }

    /// Start a simulation, replacing any that is running. Replies like `tbx_solve`.
    ///
    /// # Safety
    /// `ptr` must point at `len` bytes of UTF-8 written by the caller.
    #[no_mangle]
    pub unsafe extern "C" fn tbx_flow_start(ptr: *const u8, len: usize) -> *mut u8 {
        let text = std::str::from_utf8(std::slice::from_raw_parts(ptr, len)).unwrap_or("");
        let made = serde_json::from_str::<Config>(text).map_err(|e| format!("The solver could not read the tunnel: {e}")).and_then(|cfg| Sim::new(&cfg));
        let mut slot = SIM.lock().unwrap();
        match made {
            Ok(sim) => {
                let out = json!({ "ok": true, "result": { "nx": sim.nx, "ny": sim.ny, "bodyCells": sim.body_cells, "wallLinks": sim.wall_links() } });
                *FORCES.lock().unwrap() = vec![0.0; 4 * sim.force.len()];
                *slot = Some(sim);
                reply(out.to_string())
            }
            Err(error) => {
                *slot = None;
                reply(json!({ "ok": false, "error": error }).to_string())
            }
        }
    }

    /// March up to `steps` steps. Returns how many were done: fewer if the flow blew up.
    #[no_mangle]
    pub extern "C" fn tbx_flow_run(steps: u32) -> u32 {
        let mut slot = SIM.lock().unwrap();
        let Some(sim) = slot.as_mut() else { return 0 };
        let done = sim.run(steps);
        let mut forces = FORCES.lock().unwrap();
        for (k, (now, mean)) in sim.force.iter().zip(&sim.force_mean).enumerate() {
            forces[4 * k..4 * k + 4].copy_from_slice(&[now[0], now[1], mean[0], mean[1]]);
        }
        done
    }

    /// Where a field lives in memory: 0 x velocity, 1 y velocity, 2 density (all f32, one per
    /// cell, row by row from the bottom), 3 which body fills each cell (u8, 0 for fluid),
    /// 4 the forces (f64, four per body). Null if nothing is running.
    #[no_mangle]
    pub extern "C" fn tbx_flow_field(which: u32) -> *const u8 {
        let slot = SIM.lock().unwrap();
        let Some(sim) = slot.as_ref() else { return std::ptr::null() };
        match which {
            0 => sim.ux.as_ptr() as *const u8,
            1 => sim.uy.as_ptr() as *const u8,
            2 => sim.rho.as_ptr() as *const u8,
            3 => sim.solid.as_ptr(),
            4 => FORCES.lock().unwrap().as_ptr() as *const u8,
            _ => std::ptr::null(),
        }
    }

    /// 0: steps marched so far; 1: whether the flow has blown up
    #[no_mangle]
    pub extern "C" fn tbx_flow_info(which: u32) -> f64 {
        let slot = SIM.lock().unwrap();
        let Some(sim) = slot.as_ref() else { return 0.0 };
        match which {
            0 => sim.steps as f64,
            1 => sim.diverged as u8 as f64,
            _ => 0.0,
        }
    }

    /// Drop the simulation and free its memory.
    #[no_mangle]
    pub extern "C" fn tbx_flow_stop() {
        *SIM.lock().unwrap() = None;
    }
}
