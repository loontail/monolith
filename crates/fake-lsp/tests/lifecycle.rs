//! What happens around a hosted server (W4-10 Accept): its stderr stays in memory and never
//! reaches the logs, and ending the app ends the server (the kill-on-close job).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use common::*;
use serde_json::{Value, json};

/// Everything the tracing subscriber writes (what the desktop's log files would get).
#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl Write for Captured {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[test]
fn a_servers_stderr_never_reaches_the_logs() {
    let logs = Captured::default();
    let writer = logs.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_ansi(false)
        .with_writer(move || writer.clone())
        .finish();
    // Global, not `set_default`: that one is thread-local, and the host reads stderr (and logs
    // the end) on threads of its own, exactly where a leak would be.
    tracing::subscriber::set_global_default(subscriber).unwrap();

    let dir = tempfile::tempdir().unwrap();
    let marker = "stderr marker one, C:\\Users\\someone\\private.txt";
    let mut c = Client::start(dir.path(), &["--stderr", marker]);
    c.initialize(dir.path());
    c.notify("fake/stderr", json!({ "text": "stderr marker two" }));
    c.request("fake/echo", Value::Null);
    // The Output panel's copy has it (in memory).
    let deadline = Instant::now() + WAIT;
    while !c.host.stderr().contains("stderr marker two") {
        assert!(Instant::now() < deadline, "stderr never arrived: {:?}", c.host.stderr());
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(c.host.stderr().contains(marker));
    c.shut_down();

    let text = String::from_utf8_lossy(&logs.0.lock().unwrap()).into_owned();
    assert!(text.contains("language server: started"), "the host logged: {text}");
    assert!(text.contains("language server: ended"), "its reader thread's lines are captured too: {text}");
    assert!(!text.contains("stderr marker one"), "{text}");
    assert!(!text.contains("stderr marker two"), "{text}");
    assert!(!text.contains("private.txt"), "{text}");
}

/// Runs only as the child of `ending_the_app_ends_its_servers`: starts fake-lsp through the
/// host, prints its pid, and waits to be killed.
#[test]
#[ignore = "a helper process for ending_the_app_ends_its_servers"]
fn helper_app_that_hosts_a_server() {
    if std::env::var("FAKE_LSP_HELPER").ok().as_deref() != Some("1") {
        return;
    }
    let dir = std::env::temp_dir();
    // It outlives its input, so only the job can end it.
    let mut c = Client::start(&dir, &["--ignore-eof"]);
    c.initialize(&dir);
    println!("SERVER_PID={}", c.host.pid());
    std::io::stdout().flush().unwrap();
    std::thread::sleep(Duration::from_secs(60));
}

#[cfg(windows)]
fn alive(pid: u32) -> bool {
    use windows::Win32::Foundation::{CloseHandle, WAIT_TIMEOUT};
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject};
    // SAFETY: a plain handle query on a pid; the handle is closed before returning.
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) else { return false };
        let running = WaitForSingleObject(h, 0) == WAIT_TIMEOUT;
        let _ = CloseHandle(h);
        running
    }
}

#[cfg(windows)]
#[test]
fn ending_the_app_ends_its_servers() {
    use std::io::{BufRead, BufReader};
    use std::process::{Command, Stdio};

    let mut app = Command::new(std::env::current_exe().unwrap())
        .args(["helper_app_that_hosts_a_server", "--exact", "--ignored", "--nocapture", "--test-threads=1"])
        .env("FAKE_LSP_HELPER", "1")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut lines = BufReader::new(app.stdout.take().unwrap()).lines();
    let pid = loop {
        let line = lines.next().expect("the helper printed the server's pid").unwrap();
        if let Some((_, pid)) = line.trim().split_once("SERVER_PID=") {
            break pid.parse::<u32>().unwrap();
        }
    };
    assert!(alive(pid), "the server runs while the app does");
    // Killed, not closed: no shutdown runs, only the job's kill-on-close.
    app.kill().unwrap();
    app.wait().unwrap();
    let deadline = Instant::now() + WAIT;
    while alive(pid) {
        assert!(Instant::now() < deadline, "the server outlived the app");
        std::thread::sleep(Duration::from_millis(50));
    }
}
