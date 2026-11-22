//! Dardanus desktop shell: commands, channels, windows (brief 6.1). All state and IO live
//! in the workspace crates; this crate wires them to Tauri.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Err(e) = tauri::Builder::default().run(tauri::generate_context!()) {
        eprintln!("dardanus: {e}");
        std::process::exit(1);
    }
}
