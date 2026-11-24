//! W3-10 spike S8 (throwaway): the browser pane as own WebView2 controllers in a child HWND
//! of a Tauri window, driven over CDP through `CallDevToolsProtocolMethod` (no port), and
//! the in-band SDK MCP route modelled offline against a fake CLI.
//!
//! The main Tauri webview is the "privileged UI". The pane lives in its own WebView2
//! environment with its own data folder and one WebView2 profile per identity. Test pages
//! come from a loopback server in this process (`server.rs`). `runner.rs` runs every check
//! and writes `out\results-<time>.json` under the scratch folder; nothing here touches
//! another browser's data or the network beyond 127.0.0.1.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cdp;
mod guard;
mod localfs;
mod localstep;
mod mcp;
mod pane;
mod procs;
mod runner;
mod screen;
mod server;
mod udfprobe;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::ipc::Request;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

/// The pane slot as the UI measured it, in CSS px.
#[derive(Debug, Clone, Copy, Deserialize, Default)]
pub struct CssRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    #[serde(default)]
    pub dpr: f64,
}

pub struct Shared {
    pub app: OnceLock<AppHandle>,
    pub scratch: PathBuf,
    pub out: PathBuf,
    pub t0: Instant,
    pub port: AtomicU16,
    pub pane_rect: Mutex<Option<CssRect>>,
    pub ui_reports: Mutex<Vec<(f64, String, Value)>>,
    pub ipc_pings: Mutex<Vec<Value>>,
    /// Pane events (navigation, windows, focus, keys, messages, permissions, dialogs).
    pub events: Mutex<Vec<Value>>,
    /// CDP events from the receivers the runner subscribed.
    pub cdp_events: Mutex<Vec<Value>>,
    /// Every request the loopback server saw.
    pub http_log: Mutex<Vec<Value>>,
    pub started: AtomicBool,
}

impl Shared {
    pub fn ms(&self) -> f64 {
        (self.t0.elapsed().as_secs_f64() * 1000.0 * 10.0).round() / 10.0
    }
    pub fn event(&self, kind: &str, tab: u32, detail: Value) {
        let e = json!({ "t": self.ms(), "kind": kind, "tab": tab, "detail": detail });
        self.events.lock().unwrap().push(e);
    }
    pub fn app(&self) -> &AppHandle {
        self.app.get().expect("app handle set in setup")
    }
}

static SHARED: OnceLock<Arc<Shared>> = OnceLock::new();

pub fn shared() -> &'static Arc<Shared> {
    SHARED.get().expect("shared state")
}

fn scratch_dir() -> PathBuf {
    if let Some(p) = std::env::var_os("S8_SCRATCH") {
        return PathBuf::from(p);
    }
    let local = std::env::var_os("LOCALAPPDATA").expect("LOCALAPPDATA is set");
    PathBuf::from(local).join("Dardanus-dev").join("scratch").join("w3-10")
}

#[tauri::command]
fn ui_ready(rect: CssRect) {
    let s = shared();
    *s.pane_rect.lock().unwrap() = Some(rect);
    if !s.started.swap(true, Ordering::SeqCst) {
        let steps = std::env::var("S8_RUN").unwrap_or_else(|_| "all".into());
        std::thread::spawn(move || runner::run(&steps));
    }
}

#[tauri::command]
fn pane_rect(rect: CssRect) {
    *shared().pane_rect.lock().unwrap() = Some(rect);
}

#[tauri::command]
fn ui_report(kind: String, value: Value) {
    let s = shared();
    s.ui_reports.lock().unwrap().push((s.ms(), kind, value));
}

/// The target of every IPC attempt from a page: records who reached it. The pane must
/// never get here.
#[tauri::command]
fn spike_ping(request: Request<'_>, webview: tauri::Webview) -> String {
    let origin = request.headers().get("origin").and_then(|v| v.to_str().ok()).map(str::to_owned);
    let s = shared();
    s.ipc_pings.lock().unwrap().push(json!({ "t": s.ms(), "webview": webview.label(), "origin": origin }));
    "pong".into()
}

fn main() {
    // `browser-pane.exe --probe-udf <folder>`: a second process that tries to open a WebView2
    // environment on the pane's data folder (exclusive access check).
    let args: Vec<String> = std::env::args().collect();
    if let Some(i) = args.iter().position(|a| a == "--probe-udf") {
        let folder = args.get(i + 1).cloned().unwrap_or_default();
        let pane_args = args.get(i + 2).cloned().unwrap_or_default();
        udfprobe::run(&folder, &pane_args);
        return;
    }

    let scratch = scratch_dir();
    let out = scratch.join("out");
    std::fs::create_dir_all(&out).expect("create the scratch out folder");
    let shared = Arc::new(Shared {
        app: OnceLock::new(),
        scratch: scratch.clone(),
        out,
        t0: Instant::now(),
        port: AtomicU16::new(0),
        pane_rect: Mutex::default(),
        ui_reports: Mutex::default(),
        ipc_pings: Mutex::default(),
        events: Mutex::default(),
        cdp_events: Mutex::default(),
        http_log: Mutex::default(),
        started: AtomicBool::new(false),
    });
    SHARED.set(shared.clone()).ok().expect("shared state set once");
    let port = server::start(shared.clone());
    shared.port.store(port, Ordering::SeqCst);
    println!("[s8] loopback server on 127.0.0.1:{port}");

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![ui_ready, pane_rect, ui_report, spike_ping])
        .setup(move |app| {
            shared.app.set(app.handle().clone()).ok();
            let main = WebviewWindowBuilder::new(app.handle(), "main", WebviewUrl::App("index.html".into()))
                .title("browser-pane spike (S8)")
                .inner_size(1280.0, 860.0)
                // Never take the foreground from the user.
                .focused(false)
                .data_directory(scratch.join("main-wv2"))
                // Pixel sampling (airspace) and rendering checks need the window visible.
                .always_on_top(std::env::var_os("S8_ON_TOP").is_some())
                .build()?;
            let hwnd = main.hwnd()?.0 as isize;
            pane::init_container(hwnd);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("tauri run");
}

pub fn main_window() -> tauri::WebviewWindow {
    shared().app().get_webview_window("main").expect("main window")
}
