//! Integration tests: real pseudo consoles with the test child (`tests/bin/pty_test_child.rs`).
//!
//! Every behaviour runs with the inbox ConPTY and, when the pinned package is available
//! (`scripts/fetch-conpty.mjs`), with the bundled one; the bundled variant prints a SKIP
//! line and passes when it is offline. On macOS `inbox` is the system's pseudo terminal, and
//! there is no bundled variant.

#![cfg(any(windows, target_os = "macos"))]
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::Arc;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use common::*;
use monolith_pty::{ConptySource, EventSink, PtyError, PtyEvent, PtySession};

/// Defines `mod $name { inbox, bundled }` running `fn $name(source)`.
macro_rules! both_sources {
    ($($name:ident),* $(,)?) => {$(
        mod $name {
            #[test]
            fn inbox() {
                super::$name(&monolith_pty::ConptySource::Inbox);
            }

            #[cfg(windows)]
            #[test]
            fn bundled() {
                if let Some(dll) = super::common::bundled_conpty() {
                    super::$name(&monolith_pty::ConptySource::Bundled(dll));
                }
            }
        }
    )*};
}

both_sources!(
    echo_round_trip,
    resize_reaches_the_child,
    output_passes_through_unparsed,
    environment_is_isolated,
    exit_is_reported_once_after_all_output,
    close_is_idempotent_and_ends_the_session,
    drop_kills_the_job_tree,
    output_is_coalesced_and_complete,
    large_writes_arrive_complete,
);

fn echo_round_trip(source: &ConptySource) {
    let dir = tempfile::tempdir().unwrap();
    let (session, mut rec) = spawn_child(source, dir.path(), &["echo"]);
    assert!(session.pid() != 0);
    assert!(rec.wait_for_output("READY"), "no READY: {:?}", rec.text());
    session.write(b"hello\r").unwrap();
    assert!(rec.wait_for_output("got:hello"), "no echo: {:?}", rec.text());
    assert!(rec.wait_disconnected(TIMEOUT), "no end: {:?}", rec.events);
    assert_eq!(rec.exit_code(), Some(Some(7)));
    assert_eq!(session.wait(Duration::from_secs(1)), Some(7));
}

fn resize_reaches_the_child(source: &ConptySource) {
    let dir = tempfile::tempdir().unwrap();
    let mut config = child_config(source, dir.path(), &["size"]);
    config.cols = 100;
    config.rows = 30;
    let (session, mut rec) = spawn_with(config);
    assert!(rec.wait_for_output("READY"), "{:?}", rec.text());
    session.write(b"size\r").unwrap();
    assert!(rec.wait_for_output("SIZE 100x30"), "{:?}", rec.text());
    session.resize(132, 43).unwrap();
    // The resize travels on ConPTY's signal pipe, the input on the input pipe: ask until the
    // child sees the new size.
    let deadline = Instant::now() + TIMEOUT;
    let mut seen = false;
    while !seen && Instant::now() < deadline {
        session.write(b"size\r").unwrap();
        seen = rec.wait_until(Duration::from_millis(500), |r| r.text().contains("SIZE 132x43"));
    }
    assert!(seen, "{:?}", rec.text());
    assert!(matches!(session.resize(0, 10), Err(PtyError::Config(_))));
    session.write(b"quit\r").unwrap();
    assert!(rec.wait_disconnected(TIMEOUT));
    assert_eq!(rec.exit_code(), Some(Some(0)));
    assert!(matches!(session.resize(80, 24), Err(PtyError::Closed)));
}

/// Titles, bells and status sequences of a program are the emulator's: nothing is parsed,
/// removed, reported or answered here.
fn output_passes_through_unparsed(source: &ConptySource) {
    let dir = tempfile::tempdir().unwrap();
    let (_session, mut rec) = spawn_child(source, dir.path(), &["osc"]);
    assert!(rec.wait_for_output("DONE"), "{:?}", rec.text());
    assert!(rec.wait_disconnected(TIMEOUT));
    assert_eq!(rec.events, vec![PtyEvent::Exited(Some(0))], "only output and the exit are reported");
    assert!(rec.text().contains("REPLIES:\r\n"), "nothing answered the program's query: {:?}", rec.text());
    assert!(find(&rec.output, b"monolith-title-2").is_some(), "{:?}", rec.text());
    assert!(find(&rec.output, b"\x07").is_some(), "{:?}", rec.text());
    if cfg!(unix) || matches!(source, ConptySource::Bundled(_)) {
        // The bundled console host and a Unix terminal pass sequences they do not know.
        assert!(find(&rec.output, b"\x1b]7501;?\x1b\\").is_some(), "{:?}", rec.text());
        assert!(find(&rec.output, b"\x1b]7501;state=working\x1b\\").is_some(), "{:?}", rec.text());
    }
}

fn environment_is_isolated(source: &ConptySource) {
    let dir = tempfile::tempdir().unwrap();
    // Variables of this test process that are not in the child's explicit block.
    let mut names: Vec<&str> = [
        "PATH",
        "USERPROFILE",
        "TEMP",
        "USERNAME",
        "HOME",
        "USER",
        "TMPDIR",
        "CARGO_MANIFEST_DIR",
        "RUST_TEST_THREADS",
    ]
    .into_iter()
    .filter(|n| std::env::var_os(n).is_some())
    .collect();
    assert!(names.contains(&"PATH"), "the test process has no PATH");
    let (system, value) = system_variable();
    let mut args = vec!["env", "MONOLITH_PTY_TEST", system];
    args.append(&mut names.clone());
    let (_session, mut rec) = spawn_child(source, dir.path(), &args);
    assert!(rec.wait_disconnected(TIMEOUT), "{:?}", rec.text());
    let text = rec.text();
    assert!(text.contains("ENV MONOLITH_PTY_TEST=visible"), "{text:?}");
    assert!(text.contains(&format!("ENV {system}={value}")), "{text:?}");
    for name in names.drain(..) {
        assert!(text.contains(&format!("ENV {name} unset")), "{name} leaked into the child: {text:?}");
    }
}

fn exit_is_reported_once_after_all_output(source: &ConptySource) {
    let dir = tempfile::tempdir().unwrap();
    let (session, mut rec) = spawn_child(source, dir.path(), &["exit", "42"]);
    assert!(rec.wait_disconnected(TIMEOUT), "{:?}", rec.events);
    assert!(rec.text().contains("bye"), "{:?}", rec.text());
    assert_eq!(rec.exits(), 1, "{:?}", rec.events);
    assert_eq!(rec.events.last(), Some(&PtyEvent::Exited(Some(42))));
    assert_eq!(rec.after_exit, 0);
    assert!(session.output_closed(), "the reader did not finish");
    assert_eq!(session.wait(Duration::ZERO), Some(42));
    // The watcher closed the console.
    assert!(matches!(session.write(b"x"), Err(PtyError::Closed)));
    assert!(matches!(session.resize(80, 24), Err(PtyError::Closed)));
}

fn close_is_idempotent_and_ends_the_session(source: &ConptySource) {
    let dir = tempfile::tempdir().unwrap();
    let (session, mut rec) = spawn_child(source, dir.path(), &["size"]);
    assert!(rec.wait_for_output("READY"), "{:?}", rec.text());
    session.close();
    session.close();
    assert!(matches!(session.write(b"size\r"), Err(PtyError::Closed)));
    assert!(matches!(session.resize(80, 24), Err(PtyError::Closed)));
    assert!(rec.wait_disconnected(TIMEOUT), "{:?}", rec.events);
    assert_eq!(rec.exits(), 1);
    assert!(session.output_closed());
    assert!(session.wait(Duration::from_secs(5)).is_some());
    session.close();
}

fn drop_kills_the_job_tree(source: &ConptySource) {
    let dir = tempfile::tempdir().unwrap();
    let (session, mut rec) = spawn_child(source, dir.path(), &["grandchild"]);
    let pid_line = |r: &Recorder| {
        let plain = String::from_utf8_lossy(&strip_escapes(&r.output)).into_owned();
        plain.lines().find_map(|l| l.trim().strip_prefix("GRANDCHILD ").and_then(|p| p.trim().parse::<u32>().ok()))
    };
    assert!(rec.wait_until(TIMEOUT, |r| pid_line(r).is_some()), "{:?}", rec.text());
    let grandchild = pid_line(&rec).unwrap();
    let pids = session.process_ids().unwrap();
    assert!(pids.contains(&session.pid()) && pids.contains(&grandchild), "{pids:?}");
    let child = ProcessProbe::open(session.pid());
    let grand = ProcessProbe::open(grandchild);
    assert!(!child.ended_within(Duration::ZERO));
    assert!(!grand.ended_within(Duration::ZERO), "the grandchild is not running");
    let started = Instant::now();
    drop(session);
    let dropped_in = started.elapsed();
    assert!(grand.ended_within(Duration::from_secs(10)), "the detached grandchild survived the job");
    assert!(child.ended_within(Duration::from_secs(10)), "the child survived");
    assert!(rec.wait_disconnected(TIMEOUT));
    assert_eq!(rec.exits(), 1);
    eprintln!("drop took {dropped_in:?}");
}

fn output_is_coalesced_and_complete(source: &ConptySource) {
    const LINES: u32 = 52_429; // 100 bytes each: 5 MiB
    let dir = tempfile::tempdir().unwrap();
    let lines = LINES.to_string();
    let started = Instant::now();
    let (_session, mut rec) = spawn_child(source, dir.path(), &["flood", &lines]);
    assert!(rec.wait_disconnected(Duration::from_secs(120)), "flood did not finish");
    let elapsed = started.elapsed();
    assert_eq!(rec.exit_code(), Some(Some(0)));
    let plain = strip_escapes(&rec.output);
    let text = String::from_utf8_lossy(&plain);
    let tail = "x".repeat(89);
    let numbers: Vec<u32> = text
        .split('\n')
        .map(|l| l.trim_end_matches('\r'))
        .filter_map(|l| l.strip_suffix(tail.as_str()).and_then(|n| n.strip_suffix(' ')).and_then(|n| n.parse().ok()))
        .collect();
    let first_gap = numbers.iter().enumerate().find(|(i, n)| u32::try_from(*i).ok() != Some(**n));
    assert_eq!(first_gap, None, "lines out of order or missing ({} of {LINES} seen)", numbers.len());
    assert_eq!(numbers.len(), LINES as usize);
    assert!(text.contains("FLOOD-END"));
    eprintln!(
        "flood: {} bytes in {elapsed:?}, {} child writes -> {} Output events",
        rec.output.len(),
        LINES + 1,
        rec.output_events
    );
    // Far fewer events than writes, and about one per 16 ms frame (plus frames after idle gaps).
    assert!(rec.output_events * 10 < LINES as usize, "{} Output events for {LINES} writes", rec.output_events);
    let frames_possible = elapsed.as_millis() / 16 + 20;
    assert!((rec.output_events as u128) <= frames_possible, "{} Output events in {elapsed:?}", rec.output_events);
}

fn large_writes_arrive_complete(source: &ConptySource) {
    const BYTES: usize = 64 * 1024;
    let dir = tempfile::tempdir().unwrap();
    let count = BYTES.to_string();
    let (session, mut rec) = spawn_child(source, dir.path(), &["count", &count]);
    assert!(rec.wait_for_output("READY"), "{:?}", rec.text());
    let data: Vec<u8> = (0..BYTES).map(|i| b'a' + (i % 26) as u8).collect();
    session.write(&data).unwrap();
    let sum = data.iter().fold(0u64, |s, &b| s.wrapping_mul(31).wrapping_add(u64::from(b)));
    assert!(rec.wait_for_output(&format!("COUNT {BYTES} {sum}")), "{:?}", rec.text());
    assert!(rec.wait_disconnected(TIMEOUT));
}

// --- single-source tests --------------------------------------------------------------------

/// The sink runs on the frames thread; it may write to the session and even drop it.
#[test]
fn the_sink_may_write_to_and_drop_the_session() {
    let dir = tempfile::tempdir().unwrap();
    let (session_tx, session_rx) = mpsc::channel::<Arc<PtySession>>();
    let (tx, rx) = mpsc::channel::<PtyEvent>();
    let mut held: Option<Arc<PtySession>> = None;
    let mut seen = Vec::new();
    let mut wrote = false;
    let sink: EventSink = Box::new(move |e| {
        if held.is_none() && !wrote {
            held = session_rx.recv().ok();
        }
        if let PtyEvent::Output(bytes) = &e {
            seen.extend_from_slice(bytes);
        }
        if let Some(session) = &held {
            if !wrote && find(&seen, b"READY").is_some() {
                session.write(b"hello\r").unwrap();
                wrote = true;
            }
            if find(&seen, b"got:hello").is_some() {
                // The last reference: PtySession::drop runs here, on the frames thread.
                held = None;
            }
        }
        let _ = tx.send(e);
    });
    let session = Arc::new(PtySession::spawn(child_config(&ConptySource::Inbox, dir.path(), &["echo"]), sink).unwrap());
    session_tx.send(Arc::clone(&session)).unwrap();
    drop(session);
    let deadline = Instant::now() + TIMEOUT;
    let mut events = Vec::new();
    while let Ok(e) = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        events.push(e);
    }
    let output: Vec<u8> = events
        .iter()
        .filter_map(|e| if let PtyEvent::Output(b) = e { Some(b.clone()) } else { None })
        .flatten()
        .collect();
    assert!(find(&output, b"got:hello").is_some(), "{:?}", String::from_utf8_lossy(&output));
    assert!(matches!(events.last(), Some(PtyEvent::Exited(_))), "{events:?}");
}

/// The value after `<prefix> ` on a line of the session's output.
fn line_after(r: &Recorder, prefix: &str) -> Option<String> {
    let plain = String::from_utf8_lossy(&strip_escapes(&r.output)).into_owned();
    plain.lines().find_map(|l| l.trim().strip_prefix(prefix).map(|v| v.trim().to_string()))
}

#[cfg(windows)]
#[test]
fn breakaway_is_possible_only_when_allowed() {
    let dir = tempfile::tempdir().unwrap();
    let breakaway_line = |r: &Recorder| line_after(r, "BREAKAWAY ");

    // Not allowed: CreateProcess with CREATE_BREAKAWAY_FROM_JOB fails (access denied).
    let (session, mut rec) = spawn_child(&ConptySource::Inbox, dir.path(), &["breakaway", "60"]);
    assert!(rec.wait_until(TIMEOUT, |r| breakaway_line(r).is_some()), "{:?}", rec.text());
    let line = breakaway_line(&rec).unwrap();
    assert!(line.starts_with("failed"), "broke away from a job without BREAKAWAY_OK: {line}");
    drop(session);

    // Allowed: the grandchild leaves the job and survives the session.
    let mut config = child_config(&ConptySource::Inbox, dir.path(), &["breakaway", "60"]);
    config.breakaway_ok = true;
    let (session, mut rec) = spawn_with(config);
    assert!(rec.wait_until(TIMEOUT, |r| breakaway_line(r).is_some()), "{:?}", rec.text());
    let line = breakaway_line(&rec).unwrap();
    let Ok(pid) = line.parse::<u32>() else {
        // A job around this test process (cargo, CI) may forbid breakaway itself.
        eprintln!("SKIP breakaway survival check: {line} (an outer job may forbid breakaway)");
        return;
    };
    let grand = ProcessProbe::open(pid);
    drop(session);
    let survived = !grand.ended_within(Duration::from_millis(500));
    grand.kill();
    assert!(survived, "a CREATE_BREAKAWAY_FROM_JOB grandchild died with the session although breakaway_ok was set");
}

/// Unix cannot forbid a new session (`setsid`): without `breakaway_ok` such a grandchild is
/// still ended with the session while its parent runs; with it, it is outside the job.
#[cfg(unix)]
#[test]
fn a_grandchild_in_a_session_of_its_own_leaves_only_when_allowed() {
    let dir = tempfile::tempdir().unwrap();
    let start = |breakaway_ok: bool| {
        let mut config = child_config(&ConptySource::Inbox, dir.path(), &["breakaway", "60"]);
        config.breakaway_ok = breakaway_ok;
        let (session, mut rec) = spawn_with(config);
        assert!(rec.wait_until(TIMEOUT, |r| line_after(r, "BREAKAWAY ").is_some()), "{:?}", rec.text());
        let line = line_after(&rec, "BREAKAWAY ").unwrap();
        let pid: u32 = line.parse().unwrap_or_else(|_| panic!("no new session: {line}"));
        (session, pid)
    };

    let (session, pid) = start(false);
    assert!(session.process_ids().unwrap().contains(&pid));
    let grand = ProcessProbe::open(pid);
    drop(session);
    assert!(grand.ended_within(Duration::from_secs(10)), "a grandchild that left the session survived it");

    let (session, pid) = start(true);
    assert!(!session.process_ids().unwrap().contains(&pid));
    let grand = ProcessProbe::open(pid);
    drop(session);
    let survived = !grand.ended_within(Duration::from_secs(1));
    grand.kill();
    assert!(survived, "a grandchild in a session of its own died with the session although breakaway_ok was set");
}

#[cfg(windows)]
#[test]
fn bundled_session_reports_its_host() {
    let Some(dll) = bundled_conpty() else { return };
    let dir = tempfile::tempdir().unwrap();
    let (session, mut rec) = spawn_child(&ConptySource::Bundled(dll), dir.path(), &["exit", "0"]);
    assert!(session.console_host().contains("OpenConsole.exe"), "{}", session.console_host());
    assert!(rec.wait_disconnected(TIMEOUT));
}

#[cfg(unix)]
#[test]
fn a_session_names_its_terminal() {
    let dir = tempfile::tempdir().unwrap();
    let (session, mut rec) = spawn_child(&ConptySource::Inbox, dir.path(), &["exit", "0"]);
    assert!(session.console_host().starts_with("unix pty /dev/"), "{}", session.console_host());
    assert!(rec.wait_disconnected(TIMEOUT));
}

/// The terminal is the child's controlling terminal, the child leads its session and its
/// group is the foreground one: job control, Ctrl+C and SIGWINCH work as in any terminal.
#[cfg(unix)]
#[test]
fn the_terminal_controls_the_childs_session() {
    let dir = tempfile::tempdir().unwrap();
    let (_session, mut rec) = spawn_child(&ConptySource::Inbox, dir.path(), &["tty"]);
    assert!(rec.wait_disconnected(TIMEOUT), "{:?}", rec.text());
    assert_eq!(line_after(&rec, "TTY ").as_deref(), Some("ctty=true leader=true fg=true"), "{:?}", rec.text());
}

/// Ctrl+C typed in the terminal reaches the child as SIGINT (the session has a foreground
/// group), and the exit code says so.
#[cfg(unix)]
#[test]
fn ctrl_c_interrupts_the_foreground_program() {
    let dir = tempfile::tempdir().unwrap();
    let (session, mut rec) = spawn_child(&ConptySource::Inbox, dir.path(), &["echo"]);
    assert!(rec.wait_for_output("READY"), "{:?}", rec.text());
    session.write(b"\x03").unwrap();
    assert!(rec.wait_disconnected(TIMEOUT), "{:?}", rec.text());
    assert_eq!(rec.exit_code(), Some(Some(128 + 2)));
}

/// No descriptor of this process reaches the child, not even one without close-on-exec.
#[cfg(unix)]
#[test]
fn only_the_terminal_is_inherited() {
    use std::os::fd::AsRawFd;

    let dir = tempfile::tempdir().unwrap();
    let leak = std::fs::File::open(child_exe()).unwrap();
    // SAFETY: clears the close-on-exec flag of a descriptor this test owns.
    assert_ne!(unsafe { libc::fcntl(leak.as_raw_fd(), libc::F_SETFD, 0) }, -1);
    let (_session, mut rec) = spawn_child(&ConptySource::Inbox, dir.path(), &["fds"]);
    assert!(rec.wait_disconnected(TIMEOUT), "{:?}", rec.text());
    assert_eq!(line_after(&rec, "FDS ").as_deref(), Some("none"), "{:?}", rec.text());
    drop(leak);
}

#[test]
fn spawn_rejects_bad_configs_before_starting_anything() {
    let dir = tempfile::tempdir().unwrap();
    let spawn = |c| PtySession::spawn(c, Box::new(|_| {})).err();
    let mut c = child_config(&ConptySource::Inbox, dir.path(), &["exit", "0"]);
    c.program = "pty-test-child.exe".into();
    assert!(matches!(spawn(c), Some(PtyError::Config(_))));
    let mut c = child_config(&ConptySource::Inbox, dir.path(), &["exit", "0"]);
    c.env.push(("A=B".into(), "x".into()));
    assert!(matches!(spawn(c), Some(PtyError::Config(_))));
    let mut c = child_config(&ConptySource::Inbox, dir.path(), &["exit", "0"]);
    c.rows = 0;
    assert!(matches!(spawn(c), Some(PtyError::Config(_))));
    // A bundled conpty.dll without OpenConsole.exe is refused (no silent conhost fallback).
    let fake = dir.path().join("fake");
    std::fs::create_dir(&fake).unwrap();
    std::fs::write(fake.join("conpty.dll"), b"").unwrap();
    let c = child_config(&ConptySource::Bundled(fake.join("conpty.dll")), dir.path(), &["exit", "0"]);
    match spawn(c) {
        Some(PtyError::Conpty(m)) => assert!(cfg!(unix) || m.contains("OpenConsole.exe"), "{m}"),
        other => panic!("expected a ConPTY error, got {other:?}"),
    }
    let c =
        child_config(&ConptySource::Bundled(dir.path().join("missing").join("conpty.dll")), dir.path(), &["exit", "0"]);
    assert!(matches!(spawn(c), Some(PtyError::Conpty(_))));
    // A command-line tail is a Windows command line's.
    let mut c = child_config(&ConptySource::Inbox, dir.path(), &["exit", "0"]);
    c.raw_tail = Some("/s /k \"echo\"".into());
    if cfg!(unix) {
        assert!(matches!(spawn(c), Some(PtyError::Config(_))));
    }
}

#[test]
fn sessions_run_side_by_side() {
    let dir = tempfile::tempdir().unwrap();
    let mut sessions: Vec<_> =
        (0..4).map(|i| spawn_child(&ConptySource::Inbox, dir.path(), &["exit", &i.to_string()])).collect();
    for (i, (session, rec)) in sessions.iter_mut().enumerate() {
        assert!(rec.wait_disconnected(TIMEOUT));
        assert_eq!(rec.exit_code(), Some(Some(u32::try_from(i).unwrap())));
        assert_eq!(session.wait(Duration::ZERO), Some(u32::try_from(i).unwrap()));
    }
}
