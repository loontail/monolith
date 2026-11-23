//! W2-14 spike S-IDE-1 (throwaway): the `dardanus-fs` file protocol and `dardanus-view`
//! viewer frames on the installed WebView2.
//!
//! The pages in `web/` and `view/` run the checks, driven by `scripts/drive.mjs` over CDP.
//! This shell serves scratch files, logs every protocol request and records every IPC call
//! that reaches `spike_ping`, so the frame checks rest on what arrived in Rust, not on
//! what the page believes.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod fsproto;
mod procmem;
mod rawview;
mod viewproto;

use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io::{Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::Serialize;
use serde_json::{Value, json};
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

/// The main page's origin (Tauri serves `frontendDist` here on Windows).
pub const APP_ORIGIN: &str = "http://tauri.localhost";

pub struct Shared {
    pub files_root: PathBuf,
    pub view_root: PathBuf,
    pub out_dir: PathBuf,
    pub data_dir: PathBuf,
    pub root_token: String,
    pub caps: Mutex<HashMap<String, PathBuf>>,
    pub log: Mutex<Vec<ReqLog>>,
    pub pings: Mutex<Vec<Value>>,
    pub t0: Instant,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ReqLog {
    pub t_ms: f64,
    pub proto: &'static str,
    pub label: String,
    pub method: String,
    pub path: String,
    pub range: Option<String>,
    pub origin: Option<String>,
    pub dest: Option<String>,
    pub status: u16,
    pub bytes: u64,
    pub handler_ms: f64,
}

impl Shared {
    pub fn record(&self, entry: ReqLog) {
        self.log.lock().unwrap().push(entry);
    }
    pub fn now_ms(&self) -> f64 {
        self.t0.elapsed().as_secs_f64() * 1000.0
    }
}

/// A 128-bit random token in hex.
pub fn token() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("random bytes");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn scratch_dir() -> PathBuf {
    if let Some(p) = std::env::var_os("IDEFS_SCRATCH") {
        return PathBuf::from(p);
    }
    let local = std::env::var_os("LOCALAPPDATA").expect("LOCALAPPDATA is set");
    PathBuf::from(local).join("Dardanus-dev").join("scratch").join("w2-14")
}

fn simple_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() < 64
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b'_')
        && !name.starts_with('.')
}

fn list_files(root: &Path) -> Vec<Value> {
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(root) {
        for e in rd.flatten() {
            if let Ok(m) = e.metadata()
                && m.is_file()
            {
                out.push(json!({ "name": e.file_name().to_string_lossy(), "size": m.len() }));
            }
        }
    }
    out
}

#[tauri::command]
fn info(shared: State<'_, Arc<Shared>>) -> Value {
    json!({
        "webview2": tauri::webview_version().ok(),
        "tauri": tauri::VERSION,
        "rootToken": shared.root_token,
        "pid": std::process::id(),
        "cdpPort": std::env::var("IDEFS_CDP_PORT").ok(),
        "files": list_files(&shared.files_root),
    })
}

/// Writes a chunk of a scratch file at an offset (raw body; `x-name`, `x-offset` headers).
#[tauri::command]
fn write_chunk(request: Request<'_>, shared: State<'_, Arc<Shared>>) -> Result<u64, String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("raw body expected".into());
    };
    let h = request.headers();
    let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).map(str::to_owned);
    let name = get("x-name").ok_or("x-name missing")?;
    if !simple_name(&name) {
        return Err("bad name".into());
    }
    let offset: u64 = get("x-offset").and_then(|v| v.parse().ok()).ok_or("x-offset missing")?;
    let path = shared.files_root.join(&name);
    let mut f = OpenOptions::new().create(true).write(true).truncate(false).open(&path).map_err(|e| e.to_string())?;
    if get("x-truncate").as_deref() == Some("1") {
        f.set_len(0).map_err(|e| e.to_string())?;
    }
    f.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
    f.write_all(data).map_err(|e| e.to_string())?;
    Ok(data.len() as u64)
}

/// Creates a sparse-free filler file of `mb` MiB (for the whole-body cap check).
#[tauri::command]
fn make_filler(name: String, mb: u64, shared: State<'_, Arc<Shared>>) -> Result<u64, String> {
    if !simple_name(&name) {
        return Err("bad name".into());
    }
    let path = shared.files_root.join(&name);
    if let Ok(m) = std::fs::metadata(&path)
        && m.len() == mb << 20
    {
        return Ok(m.len());
    }
    let mut f = std::io::BufWriter::new(std::fs::File::create(&path).map_err(|e| e.to_string())?);
    let block: Vec<u8> = (0..1u32 << 20).map(|i| (i % 251) as u8).collect();
    for _ in 0..mb {
        f.write_all(&block).map_err(|e| e.to_string())?;
    }
    f.flush().map_err(|e| e.to_string())?;
    Ok(mb << 20)
}

#[tauri::command]
fn mint_cap(name: String, shared: State<'_, Arc<Shared>>) -> Result<String, String> {
    if !simple_name(&name) {
        return Err("bad name".into());
    }
    let t = token();
    shared.caps.lock().unwrap().insert(t.clone(), PathBuf::from(name));
    Ok(t)
}

#[tauri::command]
fn revoke_cap(cap: String, shared: State<'_, Arc<Shared>>) -> bool {
    shared.caps.lock().unwrap().remove(&cap).is_some()
}

#[tauri::command]
fn req_log(clear: bool, shared: State<'_, Arc<Shared>>) -> Vec<ReqLog> {
    let mut log = shared.log.lock().unwrap();
    let out = log.clone();
    if clear {
        log.clear();
    }
    out
}

/// The target of every frame IPC attempt: records who reached it, then answers.
#[tauri::command]
fn spike_ping(request: Request<'_>, webview: tauri::Webview, shared: State<'_, Arc<Shared>>) -> String {
    let body = match request.body() {
        InvokeBody::Json(v) => v.clone(),
        InvokeBody::Raw(b) => json!({ "raw": b.len() }),
    };
    let origin = request.headers().get("origin").and_then(|v| v.to_str().ok()).map(str::to_owned);
    shared.pings.lock().unwrap().push(json!({
        "tMs": shared.now_ms(),
        "from": body.get("from"),
        "webview": webview.label(),
        "originHeader": origin,
    }));
    "pong".into()
}

#[tauri::command]
fn pings(clear: bool, shared: State<'_, Arc<Shared>>) -> Vec<Value> {
    let mut p = shared.pings.lock().unwrap();
    let out = p.clone();
    if clear {
        p.clear();
    }
    out
}

#[tauri::command]
fn save_result(name: String, value: Value, shared: State<'_, Arc<Shared>>) -> Result<String, String> {
    if !simple_name(&name) {
        return Err("bad name".into());
    }
    std::fs::create_dir_all(&shared.out_dir).map_err(|e| e.to_string())?;
    let path = shared.out_dir.join(format!("{name}.json"));
    std::fs::write(&path, serde_json::to_vec_pretty(&value).unwrap()).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

#[tauri::command]
fn proc_mem() -> Vec<procmem::ProcInfo> {
    procmem::tree(std::process::id())
}

fn window_builder<'a>(
    app: &'a AppHandle,
    shared: &Shared,
    label: &str,
    url: &str,
) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let mut b =
        WebviewWindowBuilder::new(app, label, WebviewUrl::App(url.into())).data_directory(shared.data_dir.clone());
    // wry's defaults, kept because the argument replaces them, plus the CDP port (Chromium
    // binds it to 127.0.0.1). Every webview in the process must use the same arguments.
    if let Ok(port) = std::env::var("IDEFS_CDP_PORT")
        && port.bytes().all(|b| b.is_ascii_digit())
    {
        b = b.additional_browser_args(&format!(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
        ));
    }
    b
}

/// Opens a second webview ("other"), standing in for the browser pane or any non-main view.
#[tauri::command]
async fn open_other(app: AppHandle, shared: State<'_, Arc<Shared>>) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("other") {
        let _ = w.destroy();
    }
    let url = format!("other.html?t={}", shared.root_token);
    window_builder(&app, &shared, "other", &url)
        .title("ide-fs: other webview")
        .inner_size(520.0, 320.0)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn other_report(value: Value, webview: tauri::Webview, shared: State<'_, Arc<Shared>>) {
    shared.pings.lock().unwrap().push(json!({
        "tMs": shared.now_ms(),
        "from": "other-report",
        "webview": webview.label(),
        "value": value,
    }));
}

#[tauri::command]
fn quit(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn close_other(app: AppHandle) {
    if let Some(w) = app.get_webview_window("other") {
        let _ = w.destroy();
    }
}

fn main() {
    let scratch = scratch_dir();
    let files_root = scratch.join("files");
    std::fs::create_dir_all(&files_root).expect("create the scratch files folder");
    let shared = Arc::new(Shared {
        files_root: files_root.canonicalize().expect("canonical files root"),
        view_root: PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../view")),
        out_dir: scratch.join("out"),
        data_dir: scratch.join("webview-data"),
        root_token: token(),
        caps: Mutex::default(),
        log: Mutex::default(),
        pings: Mutex::default(),
        t0: Instant::now(),
    });
    let fs_shared = shared.clone();
    let view_shared = shared.clone();
    let setup_shared = shared.clone();

    tauri::Builder::default()
        .manage(shared)
        .register_asynchronous_uri_scheme_protocol("dardanus-fs", move |ctx, request, responder| {
            let label = ctx.webview_label().to_string();
            let s = fs_shared.clone();
            // File IO off the UI thread.
            std::thread::spawn(move || responder.respond(fsproto::handle(&s, &label, request)));
        })
        .register_asynchronous_uri_scheme_protocol("dardanus-view", move |ctx, request, responder| {
            let label = ctx.webview_label().to_string();
            responder.respond(viewproto::handle_tauri(&view_shared, &label, request));
        })
        .invoke_handler(tauri::generate_handler![
            info,
            write_chunk,
            make_filler,
            mint_cap,
            revoke_cap,
            req_log,
            spike_ping,
            pings,
            save_result,
            proc_mem,
            open_other,
            other_report,
            close_other,
            quit
        ])
        .setup(move |app| {
            let main = window_builder(app.handle(), &setup_shared, "main", "index.html")
                .title("ide-fs spike (S-IDE-1, S-IDE-2)")
                .inner_size(1280.0, 900.0)
                // An occluded window throttles animation frames; the timings need it visible.
                .always_on_top(std::env::var_os("IDEFS_ON_TOP").is_some())
                .build()?;
            let s = setup_shared.clone();
            main.with_webview(move |pw| rawview::install(&pw, s))?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("tauri run");
}
