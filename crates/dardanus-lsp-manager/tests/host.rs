//! The stdio host with the test server (lsp-test-server): framing, order, caps, stderr, the
//! environment, and the Installed and Custom sources found on a fixture PATH.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use common::*;
use dardanus_lsp_manager::grant::UserClick;
use dardanus_lsp_manager::host::{Host, HostEvent, HostKey, HostSink};
use dardanus_lsp_manager::launch::{LaunchSource, ServerLaunch, server_env};
use dardanus_lsp_manager::state::Choice;

struct Sink {
    messages: Mutex<mpsc::Sender<Vec<u8>>>,
    events: Mutex<mpsc::Sender<HostEvent>>,
}

fn sink() -> (Arc<Sink>, Receiver<Vec<u8>>, Receiver<HostEvent>) {
    let (mt, mr) = mpsc::channel();
    let (et, er) = mpsc::channel();
    (Arc::new(Sink { messages: Mutex::new(mt), events: Mutex::new(et) }), mr, er)
}

impl HostSink for Sink {
    fn message(&self, body: Vec<u8>) {
        let _ = self.messages.lock().unwrap().send(body);
    }
    fn event(&self, event: HostEvent) {
        let _ = self.events.lock().unwrap().send(event);
    }
}

fn launch(program: std::path::PathBuf) -> ServerLaunch {
    ServerLaunch {
        server: "test".into(),
        name: "test".into(),
        program,
        args: vec![],
        env_additions: vec![],
        version: None,
        source: LaunchSource::Custom,
    }
}

fn start(base: &[(String, String)]) -> (Arc<Host>, Receiver<Vec<u8>>, Receiver<HostEvent>) {
    let (s, mr, er) = sink();
    let dir = std::env::temp_dir();
    let host = Host::start(
        HostKey { server: "test".into(), root: dir.clone() },
        launch(test_server()),
        server_env(base, &[]),
        dir,
        s,
    )
    .unwrap();
    (host, mr, er)
}

const WAIT: Duration = Duration::from_secs(20);

#[test]
fn messages_round_trip_in_order_and_large_ones_pass() {
    let (host, rx, _ev) = start(&process_env());
    for i in 0..200 {
        host.send(format!(r#"{{"method":"echo","n":{i}}}"#).into_bytes()).unwrap();
    }
    for i in 0..200 {
        let body = rx.recv_timeout(WAIT).unwrap();
        assert_eq!(body, format!(r#"{{"method":"echo","n":{i}}}"#).into_bytes());
    }
    // A 10 MB message keeps its place between two small ones.
    let big = format!(r#"{{"method":"echo","text":"{}"}}"#, "a".repeat(10 << 20));
    host.send(br#"{"method":"echo","n":"before"}"#.to_vec()).unwrap();
    host.send(big.clone().into_bytes()).unwrap();
    host.send(br#"{"method":"echo","n":"after"}"#.to_vec()).unwrap();
    assert_eq!(rx.recv_timeout(WAIT).unwrap(), br#"{"method":"echo","n":"before"}"#);
    assert_eq!(rx.recv_timeout(WAIT).unwrap().len(), big.len());
    assert_eq!(rx.recv_timeout(WAIT).unwrap(), br#"{"method":"echo","n":"after"}"#);
    // The server's flood arrives in order.
    host.send(br#"{"method":"flood","count":500}"#.to_vec()).unwrap();
    for i in 0..500 {
        assert_eq!(rx.recv_timeout(WAIT).unwrap(), format!(r#"{{"n":{i}}}"#).into_bytes());
    }
    host.stop(Duration::from_secs(2));
}

#[test]
fn the_server_sees_no_claude_or_dardanus_variables() {
    let mut base = process_env();
    base.extend(
        [
            ("CLAUDECODE", "1"),
            ("CLAUDE_CODE_ENTRYPOINT", "cli"),
            ("ANTHROPIC_API_KEY", "sk-ant-poison"),
            ("DARDANUS_BRIDGE_TOKEN", "secret"),
            ("OTEL_EXPORTER_OTLP_HEADERS", "x"),
            ("TERM_PROGRAM", "vscode"),
            ("VSCODE_PID", "1"),
        ]
        .map(|(k, v)| (k.to_string(), v.to_string())),
    );
    let (host, rx, _ev) = start(&base);
    host.send(br#"{"method":"env"}"#.to_vec()).unwrap();
    let reply: serde_json::Value = serde_json::from_slice(&rx.recv_timeout(WAIT).unwrap()).unwrap();
    let names: Vec<String> =
        reply["names"].as_array().unwrap().iter().map(|n| n.as_str().unwrap().to_ascii_uppercase()).collect();
    for bad in ["CLAUDE", "ANTHROPIC", "DARDANUS_", "OTEL_", "TERM_PROGRAM", "VSCODE_"] {
        assert!(!names.iter().any(|n| n.starts_with(bad)), "{bad} reached the server: {names:?}");
    }
    assert!(names.iter().any(|n| n == "PATH"), "the user's PATH stays");
    host.stop(Duration::from_secs(2));
}

#[test]
fn stderr_is_kept_in_memory_with_a_cap() {
    let (host, rx, _ev) = start(&process_env());
    host.send(br#"{"method":"stderr","text":"warming up\n"}"#.to_vec()).unwrap();
    rx.recv_timeout(WAIT).unwrap();
    let deadline = std::time::Instant::now() + WAIT;
    while !host.stderr().contains("warming up") && std::time::Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(host.stderr().contains("warming up"));
    let chunk = "e".repeat(64 << 10);
    for _ in 0..8 {
        host.send(format!(r#"{{"method":"stderr","text":"{chunk}"}}"#).into_bytes()).unwrap();
        rx.recv_timeout(WAIT).unwrap();
    }
    std::thread::sleep(Duration::from_millis(200));
    assert!(host.stderr().len() <= dardanus_lsp_manager::host::STDERR_CAP);
    host.stop(Duration::from_secs(2));
}

#[test]
fn oversize_and_malformed_frames_end_the_server() {
    let (host, _rx, ev) = start(&process_env());
    host.send(format!(r#"{{"method":"big","size":{}}}"#, dardanus_lsp_manager::host::MAX_MESSAGE + 1).into_bytes())
        .unwrap();
    match ev.recv_timeout(WAIT).unwrap() {
        HostEvent::Failed { code, .. } => assert_eq!(code, "messageTooLarge"),
        other => panic!("{other:?}"),
    }
    assert!(host.ended().is_some());
    assert_eq!(host.send(b"{}".to_vec()).unwrap_err().code(), "notRunning");

    let (host, _rx, ev) = start(&process_env());
    host.send(br#"{"method":"badHeader"}"#.to_vec()).unwrap();
    match ev.recv_timeout(WAIT).unwrap() {
        HostEvent::Failed { code, .. } => assert_eq!(code, "badHeader"),
        other => panic!("{other:?}"),
    }

    let (host, _rx, _ev) = start(&process_env());
    let too_big = vec![b'x'; dardanus_lsp_manager::host::MAX_MESSAGE + 1];
    assert_eq!(host.send(too_big).unwrap_err().code(), "messageTooLarge");
    host.stop(Duration::from_secs(2));
}

#[test]
fn an_exit_is_reported() {
    let (host, _rx, ev) = start(&process_env());
    host.send(br#"{"method":"exit","code":3}"#.to_vec()).unwrap();
    assert_eq!(ev.recv_timeout(WAIT).unwrap(), HostEvent::Exited { code: Some(3) });
    assert_eq!(host.ended(), Some(HostEvent::Exited { code: Some(3) }));
}

/// W4-12 acceptance: the Installed and Custom sources start a fake server found on a fixture
/// PATH.
#[test]
fn installed_and_custom_sources_start_a_fake_server_from_a_fixture_path() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let bin = dir.path().join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::copy(test_server(), bin.join("mark.exe")).unwrap();
    let mut e = Entry::zip("mark", &[("mark.exe", b"MZ")], "mark.exe");
    e.detect = vec!["mark.exe".into()];
    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));
    let mut env: Vec<(String, String)> =
        process_env().into_iter().filter(|(k, _)| !k.eq_ignore_ascii_case("PATH")).collect();
    env.push(("PATH".into(), format!(r"relative\bin;{}", bin.display())));

    // Detection found it; it is used only once the user picks it.
    let overview = m.overview(&env);
    let found = &overview.servers[0].found;
    assert_eq!(found.len(), 1, "{found:?}");
    assert_eq!(m.resolve("mark-lang", dir.path(), &env).unwrap_err().code(), "notConfigured");
    let path = found[0].path.to_string_lossy().into_owned();
    m.set_choice(
        &UserClick::clicked("test"),
        "mark-lang",
        Some(Choice::Installed { server: "mark".into(), path }),
        &env,
    )
    .unwrap();
    let installed = m.resolve("mark-lang", dir.path(), &env).unwrap();
    assert_eq!(installed.source, LaunchSource::Installed);
    assert_eq!(installed.args, ["--stdio"]);
    echo_once(installed, &env);

    // A path detection does not find is refused as "installed".
    let other = dir.path().join("other.exe");
    std::fs::copy(test_server(), &other).unwrap();
    let refused = m.set_choice(
        &UserClick::clicked("test"),
        "mark-lang",
        Some(Choice::Installed { server: "mark".into(), path: other.to_string_lossy().into_owned() }),
        &env,
    );
    assert_eq!(refused.unwrap_err().code(), "invalidChoice");

    // Custom: the user's program and arguments. A .cmd shim is refused.
    let cmd = dir.path().join("server.cmd");
    std::fs::write(&cmd, "@echo off").unwrap();
    let shim = Choice::Custom { program: cmd.to_string_lossy().into_owned(), args: vec![] };
    assert_eq!(
        m.set_choice(&UserClick::clicked("test"), "mark-lang", Some(shim), &env).unwrap_err().code(),
        "invalidChoice"
    );
    let custom = Choice::Custom { program: other.to_string_lossy().into_owned(), args: vec!["--stdio".into()] };
    m.set_choice(&UserClick::clicked("test"), "mark-lang", Some(custom), &env).unwrap();
    let launch = m.resolve("mark-lang", dir.path(), &env).unwrap();
    assert_eq!(launch.source, LaunchSource::Custom);
    echo_once(launch, &env);
    assert_eq!(fx.requests(), 0);
}

fn echo_once(launch: ServerLaunch, env: &[(String, String)]) {
    let (s, rx, _er) = sink();
    let cwd = std::env::temp_dir();
    let host =
        Host::start(HostKey { server: launch.server.clone(), root: cwd.clone() }, launch, server_env(env, &[]), cwd, s)
            .unwrap();
    host.send(br#"{"jsonrpc":"2.0","id":1,"method":"initialize"}"#.to_vec()).unwrap();
    assert_eq!(rx.recv_timeout(WAIT).unwrap(), br#"{"jsonrpc":"2.0","id":1,"method":"initialize"}"#);
    host.stop(Duration::from_secs(2));
}
