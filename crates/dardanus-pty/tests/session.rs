//! Integration tests: real pseudo consoles with the test child (`tests/bin/pty_test_child.rs`).
//!
//! Every behaviour runs with the inbox ConPTY and, when the pinned package is available
//! (`tests/common/fetch-conpty.ps1`), with the bundled one; the bundled variant prints a SKIP
//! line and passes when it is offline.

#![cfg(windows)]
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::Arc;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use common::*;
use dardanus_pty::{ConptySource, EventSink, OSC7501_PROBE_REPLY, PtyError, PtyEvent, PtySession, StatusReport};

/// Defines `mod $name { inbox, bundled }` running `fn $name(source)`.
macro_rules! both_sources {
    ($($name:ident),* $(,)?) => {$(
        mod $name {
            #[test]
            fn inbox() {
                super::$name(&dardanus_pty::ConptySource::Inbox);
            }

            #[test]
            fn bundled() {
                if let Some(dll) = super::common::bundled_conpty() {
                    super::$name(&dardanus_pty::ConptySource::Bundled(dll));
                }
            }
        }
    )*};
}

both_sources!(
    echo_round_trip,
    resize_reaches_the_child,
    osc7501_probe_titles_bell_and_reports,
    environment_is_isolated,
    exit_is_reported_once_after_all_output,
    close_is_idempotent_and_ends_the_session,
    drop_kills_the_job_tree,
    output_is_coalesced_and_complete,
    large_writes_arrive_complete,
);

fn is_bundled(source: &ConptySource) -> bool {
    matches!(source, ConptySource::Bundled(_))
}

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

fn osc7501_probe_titles_bell_and_reports(source: &ConptySource) {
    let dir = tempfile::tempdir().unwrap();
    let (_session, mut rec) = spawn_child(source, dir.path(), &["osc"]);
    assert!(rec.wait_for_output("DONE"), "{:?}", rec.text());
    assert!(rec.wait_disconnected(TIMEOUT));
    assert_eq!(rec.exit_code(), Some(Some(0)));

    // The probe (split over two child writes) is reported and never forwarded.
    assert!(rec.events.contains(&PtyEvent::StatusProbe), "{:?}", rec.events);
    assert!(find(&rec.output, b"\x1b]7501;?\x1b\\").is_none());
    assert!(find(&rec.output, b"\x1b]7501;?\x07").is_none());

    let replies = rec.text().lines().find_map(|l| l.split_once("REPLIES:").map(|(_, r)| r.to_string()));
    let replies = replies.expect("no REPLIES line");
    let expected = String::from_utf8_lossy(OSC7501_PROBE_REPLY).replace('\\', "\\\\").replace('\x1b', "\\e");
    if is_bundled(source) {
        // The round trip: the fixed reply reaches the child unchanged.
        assert_eq!(replies.trim_end(), expected, "reply did not reach the child");
    } else {
        // Inbox ConPTY drops the reply (S1); nothing to assert beyond the stripping.
        eprintln!("inbox ConPTY delivered to the child: {replies:?}");
    }

    // Reports: parsed in order, the invalid one ignored, the bytes forwarded.
    let pairs = |r: &StatusReport| r.pairs.clone();
    let statuses: Vec<_> = rec.statuses().into_iter().map(pairs).collect();
    assert_eq!(
        statuses,
        vec![
            vec![("state".to_string(), "working".to_string())],
            vec![("state".to_string(), "blocked".to_string()), ("kind".to_string(), "permission".to_string())],
        ]
    );
    assert!(find(&rec.output, b"\x1b]7501;state=working").is_some());
    assert!(find(&rec.output, b"\x1b]7501;STATE=idle").is_some());

    // Titles (inbox rewrites OSC 2 as OSC 0) and the bell.
    let titles = rec.titles();
    assert_eq!(titles.last(), Some(&"dardanus-title-2"), "{titles:?}");
    assert!(
        titles
            .iter()
            .all(|t| *t == "dardanus-title-0" || *t == "dardanus-title-2" || t.ends_with("pty-test-child.exe")),
        "{titles:?}"
    );
    assert!(rec.events.contains(&PtyEvent::Bell), "{:?}", rec.events);
}

fn environment_is_isolated(source: &ConptySource) {
    let dir = tempfile::tempdir().unwrap();
    // Variables of this test process that are not in the child's explicit block.
    let mut names: Vec<&str> = ["PATH", "USERPROFILE", "TEMP", "USERNAME", "CARGO_MANIFEST_DIR", "RUST_TEST_THREADS"]
        .into_iter()
        .filter(|n| std::env::var_os(n).is_some())
        .collect();
    assert!(names.contains(&"PATH"), "the test process has no PATH");
    let mut args = vec!["env", "DARDANUS_PTY_TEST", "SystemRoot"];
    args.append(&mut names.clone());
    let (_session, mut rec) = spawn_child(source, dir.path(), &args);
    assert!(rec.wait_disconnected(TIMEOUT), "{:?}", rec.text());
    let text = rec.text();
    assert!(text.contains("ENV DARDANUS_PTY_TEST=visible"), "{text:?}");
    assert!(text.contains(&format!("ENV SystemRoot={}", system_root().display())), "{text:?}");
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

#[test]
fn probe_is_stripped_but_not_answered_when_disabled() {
    let Some(dll) = bundled_conpty() else { return };
    let dir = tempfile::tempdir().unwrap();
    let mut config = child_config(&ConptySource::Bundled(dll), dir.path(), &["osc"]);
    config.answer_osc7501 = false;
    let (_session, mut rec) = spawn_with(config);
    assert!(rec.wait_disconnected(TIMEOUT), "{:?}", rec.text());
    assert!(rec.events.contains(&PtyEvent::StatusProbe));
    assert!(find(&rec.output, b"\x1b]7501;?\x1b\\").is_none());
    assert!(!rec.text().contains("states="), "replied although disabled: {:?}", rec.text());
}

/// The reader answers the probe at parse time, without waiting for the sink: the child gets
/// its reply (and exits 0) while every sink call is blocked.
#[test]
fn probe_is_answered_while_the_sink_is_stalled() {
    let Some(dll) = bundled_conpty() else { return };
    let dir = tempfile::tempdir().unwrap();
    let (gate_tx, gate_rx) = mpsc::channel::<()>();
    let (tx, rx) = mpsc::channel::<PtyEvent>();
    let sink: EventSink = Box::new(move |e| {
        // Blocks until the test drops `gate_tx`.
        let _ = gate_rx.recv();
        let _ = tx.send(e);
    });
    let session =
        PtySession::spawn(child_config(&ConptySource::Bundled(dll), dir.path(), &["probe-wait"]), sink).unwrap();
    let code = session.wait(TIMEOUT);
    drop(gate_tx);
    assert_eq!(code, Some(0), "the child did not get the reply while the sink was stalled");
    let events: Vec<PtyEvent> = rx.iter().collect();
    assert!(events.contains(&PtyEvent::StatusProbe));
    assert_eq!(events.last(), Some(&PtyEvent::Exited(Some(0))));
}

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

#[test]
fn breakaway_is_possible_only_when_allowed() {
    let dir = tempfile::tempdir().unwrap();
    let breakaway_line = |r: &Recorder| {
        let plain = String::from_utf8_lossy(&strip_escapes(&r.output)).into_owned();
        plain.lines().find_map(|l| l.trim().strip_prefix("BREAKAWAY ").map(str::to_string))
    };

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

#[test]
fn bundled_session_reports_its_host() {
    let Some(dll) = bundled_conpty() else { return };
    let dir = tempfile::tempdir().unwrap();
    let (session, mut rec) = spawn_child(&ConptySource::Bundled(dll), dir.path(), &["exit", "0"]);
    assert!(session.console_host().contains("OpenConsole.exe"), "{}", session.console_host());
    assert!(rec.wait_disconnected(TIMEOUT));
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
        Some(PtyError::Conpty(m)) => assert!(m.contains("OpenConsole.exe"), "{m}"),
        other => panic!("expected a ConPTY error, got {other:?}"),
    }
    let c =
        child_config(&ConptySource::Bundled(dir.path().join("missing").join("conpty.dll")), dir.path(), &["exit", "0"]);
    assert!(matches!(spawn(c), Some(PtyError::Conpty(_))));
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
