/// Runs a numerical solver from the `tbx-solvers` crate off the window's thread.
/// Request and reply are JSON; see `tbx_solvers::solve_json`.
#[tauri::command(async)]
fn solve(request: String) -> String {
  tbx_solvers::solve_json(&request)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    // native save dialogs for exported drawings, reports and project files
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .invoke_handler(tauri::generate_handler![solve])
    .run(tauri::generate_context!())
    .expect("error while running Toolbox Calculations");
}
