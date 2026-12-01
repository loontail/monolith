//! The interactive mode on a real pseudo terminal (ConPTY on Windows, the system's pseudo
//! terminal on macOS): keys arrive raw, and Ctrl+C is a key, never a signal that ends it.

#![cfg(any(windows, target_os = "macos"))]
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

use monolith_pty::{ConptySource, PtyConfig, PtyEvent, PtySession};

const TIMEOUT: Duration = Duration::from_secs(30);

fn env(home: &Path) -> Vec<(String, String)> {
    let mut env = vec![("FAKE_CLAUDE_AUTH".to_string(), "none".to_string())];
    if cfg!(windows) {
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        env.push(("SystemRoot".into(), root));
        env.push(("USERPROFILE".into(), home.display().to_string()));
    } else {
        env.push(("HOME".into(), home.display().to_string()));
    }
    env
}

/// Collects output until `done` holds; the exit code once it exited.
fn collect(rx: &Receiver<PtyEvent>, out: &mut Vec<u8>, done: impl Fn(&[u8]) -> bool) -> Option<Option<u32>> {
    let deadline = Instant::now() + TIMEOUT;
    while !done(out) {
        match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(PtyEvent::Output(bytes)) => out.extend_from_slice(&bytes),
            Ok(PtyEvent::Exited(code)) => return Some(code),
            Err(_) => panic!("timed out: {:?}", String::from_utf8_lossy(out)),
        }
    }
    None
}

#[test]
fn ctrl_c_twice_leaves_the_sign_in_screen() {
    let dir = tempfile::tempdir().unwrap();
    let config = PtyConfig::new(
        PathBuf::from(env!("CARGO_BIN_EXE_fake-claude")),
        vec![],
        env(dir.path()),
        dir.path().to_path_buf(),
        ConptySource::Inbox,
    );
    let (tx, rx) = mpsc::channel();
    let session = PtySession::spawn(
        config,
        Box::new(move |e| {
            let _ = tx.send(e);
        }),
    )
    .unwrap();
    let mut out = Vec::new();
    let early = collect(&rx, &mut out, |o| String::from_utf8_lossy(o).contains("Select login method"));
    assert_eq!(early, None, "exited before the sign-in screen: {:?}", String::from_utf8_lossy(&out));
    session.write(b"\x03").unwrap();
    std::thread::sleep(Duration::from_millis(150));
    session.write(b"\x03").unwrap();
    let code = collect(&rx, &mut out, |_| false);
    assert_eq!(code, Some(Some(1)), "{:?}", String::from_utf8_lossy(&out));
}
