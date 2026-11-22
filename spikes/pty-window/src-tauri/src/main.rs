//! S1 part 2: a Tauri window that streams a ConPTY session into xterm.js.
//! Output is coalesced into frames of at least 16 ms and sent as raw bytes over a
//! `tauri::ipc::Channel<InvokeResponseBody>` (brief 6.2). The page measures frame
//! gaps; `report` adds the working sets of this process and its WebView2 children
//! and writes everything to `<exe dir>\out\`.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[allow(dead_code)] // shared copy of spikes/pty-probe/src/conpty.rs
mod conpty;

use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::time::{Duration, Instant};

use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
struct AppState {
    pty: Mutex<Option<conpty::Pty>>,
}

fn exe_dir() -> PathBuf {
    std::env::current_exe().unwrap().parent().unwrap().to_path_buf()
}

fn flood_file(mb: u64) -> std::io::Result<PathBuf> {
    let dir = exe_dir().join("flood");
    std::fs::create_dir_all(&dir)?;
    let file = dir.join(format!("flood-{mb}mb.txt"));
    if !file.exists() {
        let mut f = std::io::BufWriter::new(std::fs::File::create(&file)?);
        let tail = format!("{}\r\n", "x".repeat(87));
        let lines = mb * 1024 * 1024 / (tail.len() as u64 + 9);
        for i in 0..lines {
            write!(f, "{i:08} {tail}")?;
        }
        f.flush()?;
    }
    Ok(file)
}

#[tauri::command]
fn start(
    app: AppHandle,
    state: State<'_, AppState>,
    data: Channel<InvokeResponseBody>,
    status: Channel<serde_json::Value>,
    mb: u64,
    cols: u16,
    rows: u16,
) -> Result<String, String> {
    let file = flood_file(mb).map_err(|e| e.to_string())?;
    let source = match std::env::var("SPIKE_CONPTY").as_deref() {
        Ok("inbox") => conpty::Source::Inbox,
        _ => conpty::Source::Bundled(exe_dir().join("bundled").join("conpty.dll")),
    };
    // The spike runs under scripts\clean-env.ps1; pass its environment explicitly, without
    // the hidden per-drive "=X:" entries.
    let env: Vec<(String, String)> = std::env::vars().filter(|(k, _)| !k.is_empty() && !k.starts_with('=')).collect();
    let system_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let program = PathBuf::from(system_root).join("System32").join("cmd.exe");
    let args = vec!["/c".to_string(), "type".to_string(), file.display().to_string()];
    let mut pty = conpty::Pty::spawn(&conpty::Spawn {
        source,
        flags: 0,
        cols,
        rows,
        program: &program,
        args: &args,
        env: &env,
        cwd: None,
        job: true,
        breakaway_ok: false,
    })
    .map_err(|e| format!("{e:#}"))?;
    let label = pty.label.clone();
    let reader = pty.take_reader().ok_or("no reader")?;
    *state.pty.lock().unwrap() = Some(pty);

    // ConPTY keeps the output pipe open until the pseudo console is closed, even after
    // the child exits; close it once the child is gone so the reader sees EOF.
    let watcher = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(100));
        let st = watcher.state::<AppState>();
        let mut guard = st.pty.lock().unwrap();
        match guard.as_mut() {
            Some(p) => {
                if p.wait(0).is_some() {
                    p.close_console();
                    break;
                }
            }
            None => break,
        }
    });

    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    std::thread::spawn(move || conpty::pump(reader, tx));
    std::thread::spawn(move || {
        let started = Instant::now();
        let mut buf: Vec<u8> = Vec::with_capacity(256 * 1024);
        let mut last_flush = Instant::now();
        let (mut chunks, mut frames, mut total) = (0u64, 0u64, 0u64);
        let frame = Duration::from_millis(16);
        loop {
            let wait = frame.saturating_sub(last_flush.elapsed());
            match rx.recv_timeout(wait.max(Duration::from_millis(1))) {
                Ok(chunk) => {
                    chunks += 1;
                    total += chunk.len() as u64;
                    buf.extend_from_slice(&chunk);
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => {
                    if !buf.is_empty() {
                        frames += 1;
                        let _ = data.send(InvokeResponseBody::Raw(std::mem::take(&mut buf)));
                    }
                    break;
                }
            }
            if !buf.is_empty() && (last_flush.elapsed() >= frame || buf.len() >= 1024 * 1024) {
                frames += 1;
                let _ = data.send(InvokeResponseBody::Raw(std::mem::take(&mut buf)));
                last_flush = Instant::now();
            }
        }
        let _ = status.send(serde_json::json!({
            "done": true,
            "ptyBytes": total,
            "ptyChunks": chunks,
            "framesSent": frames,
            "elapsedMs": started.elapsed().as_millis() as u64,
        }));
    });
    Ok(label)
}

#[tauri::command]
fn log(line: String) {
    let dir = exe_dir().join("out");
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("log.txt")) {
        let _ = writeln!(f, "{line}");
    }
}

#[tauri::command]
fn config() -> serde_json::Value {
    let mb: u64 = std::env::var("SPIKE_MB").ok().and_then(|v| v.parse().ok()).unwrap_or(100);
    serde_json::json!({ "mb": mb })
}

#[tauri::command]
fn write_input(state: State<'_, AppState>, data: String) -> Result<(), String> {
    if let Some(p) = state.pty.lock().unwrap().as_mut() {
        p.write(data.as_bytes()).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn tree_working_sets(root: u32) -> serde_json::Value {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ};
    let mut procs: Vec<(u32, u32, String)> = Vec::new();
    unsafe {
        if let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) {
            let mut e = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            if Process32FirstW(snap, &mut e).is_ok() {
                loop {
                    let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                    procs.push((e.th32ProcessID, e.th32ParentProcessID, String::from_utf16_lossy(&e.szExeFile[..len])));
                    if Process32NextW(snap, &mut e).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }
    }
    let mut members = vec![root];
    let mut i = 0;
    while i < members.len() {
        let pid = members[i];
        for (p, parent, _) in &procs {
            if *parent == pid && !members.contains(p) {
                members.push(*p);
            }
        }
        i += 1;
    }
    let mut list = Vec::new();
    let mut total = 0f64;
    for pid in members {
        let name = procs.iter().find(|(p, _, _)| *p == pid).map(|x| x.2.clone()).unwrap_or_default();
        let ws = unsafe {
            match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, false, pid) {
                Ok(h) => {
                    let mut c = PROCESS_MEMORY_COUNTERS { cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32, ..Default::default() };
                    let ok = GetProcessMemoryInfo(h, &mut c, c.cb).is_ok();
                    let _ = CloseHandle(h);
                    if ok { c.WorkingSetSize as f64 / 1048576.0 } else { -1.0 }
                }
                Err(_) => -1.0,
            }
        };
        if ws > 0.0 {
            total += ws;
        }
        list.push(serde_json::json!({ "pid": pid, "name": name, "workingSetMB": (ws * 10.0).round() / 10.0 }));
    }
    serde_json::json!({ "totalMB": (total * 10.0).round() / 10.0, "processes": list })
}

#[tauri::command]
fn report(app: AppHandle, state: State<'_, AppState>, mut report: serde_json::Value) -> Result<(), String> {
    report["processTree"] = tree_working_sets(std::process::id());
    report["conpty"] = serde_json::json!(std::env::var("SPIKE_CONPTY").unwrap_or_else(|_| "bundled".into()));
    let dir = exe_dir().join("out");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = std::env::var("SPIKE_REPORT").unwrap_or_else(|_| "report".into());
    std::fs::write(dir.join(format!("{name}.json")), serde_json::to_string_pretty(&report).unwrap()).map_err(|e| e.to_string())?;
    if let Some(mut p) = state.pty.lock().unwrap().take() {
        p.close_console();
    }
    if std::env::var("SPIKE_KEEP_OPEN").is_err() {
        app.exit(0);
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![start, write_input, report, log, config])
        .run(tauri::generate_context!())
        .expect("error while running the spike");
}
