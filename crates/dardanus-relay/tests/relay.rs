//! Runs the real `dardanus-relay` binary against a real bridge (and against a closed port,
//! a server that never answers and no server at all). Port of the spike selftest's relay
//! checks plus B2 HOOK-64 (empty stdout and exit 0 for every hook event, including error
//! paths) and BG-81 (environment secrets are never printed or forwarded).

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use dardanus_bridge::{Bridge, BridgeConfig, BridgeMessage, ENV_BRIDGE_PORT, ENV_BRIDGE_TOKEN};
use dardanus_core::SessionId;
use serde_json::{Value, json};
use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};

const RELAY: &str = env!("CARGO_BIN_EXE_dardanus-relay");
const STATUS_TEXT: &str = "dardanus bridge";
const STATUS_OFFLINE: &str = "dardanus bridge (offline)";
/// Generous bound for one relay run, process start-up included, for parallel test runs
/// on a loaded machine (the relay's own budget is 800 ms).
const QUICK: Duration = Duration::from_millis(1800);

/// Every hook event of brief A.2 plus Setup and the events the CLI documents besides.
const EVENTS: &[&str] = &[
    "SessionStart",
    "Setup",
    "SessionEnd",
    "UserPromptSubmit",
    "UserPromptExpansion",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "PostToolBatch",
    "PermissionRequest",
    "PermissionDenied",
    "MessageDisplay",
    "Notification",
    "Stop",
    "StopFailure",
    "SubagentStart",
    "SubagentStop",
    "TaskCreated",
    "TaskCompleted",
    "PreCompact",
    "PostCompact",
    "CwdChanged",
    "Elicitation",
    "ElicitationResult",
    "PostModelSwitch",
];

#[derive(Debug)]
struct Run {
    code: Option<i32>,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    elapsed: Duration,
}

impl Run {
    fn silent_success(&self) -> bool {
        self.code == Some(0) && self.stdout.is_empty() && self.stderr.is_empty()
    }

    fn stdout_text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }
}

enum Input {
    /// Written, then stdin is closed.
    Bytes(Vec<u8>),
    /// Written, then stdin is kept open for `HOLD`.
    HeldOpen(Vec<u8>),
}

const HOLD: Duration = Duration::from_secs(3);

/// Runs the relay with exactly the given bridge-related variables: every inherited
/// `DARDANUS_*` and `CLAUDE_CODE_MESSAGING_*` variable is removed first.
fn run_relay(args: &[&str], env: &[(&str, String)], input: Input) -> Run {
    let mut cmd = Command::new(RELAY);
    cmd.args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (k, _) in std::env::vars_os() {
        let upper = k.to_string_lossy().to_ascii_uppercase();
        if upper.starts_with("DARDANUS_") || upper.starts_with("CLAUDE_CODE_MESSAGING") {
            cmd.env_remove(&k);
        }
    }
    for (k, v) in env {
        cmd.env(k, v);
    }
    let started = Instant::now();
    let mut child = cmd.spawn().expect("the relay starts");
    let mut stdin = child.stdin.take().expect("stdin");
    let (data, hold) = match input {
        Input::Bytes(d) => (d, false),
        Input::HeldOpen(d) => (d, true),
    };
    std::thread::spawn(move || {
        let _ = stdin.write_all(&data);
        let _ = stdin.flush();
        if hold {
            std::thread::sleep(HOLD);
        }
        drop(stdin);
    });
    let mut stdout = child.stdout.take().expect("stdout");
    let mut stderr = child.stderr.take().expect("stderr");
    let out = std::thread::spawn(move || {
        let mut v = Vec::new();
        let _ = stdout.read_to_end(&mut v);
        v
    });
    let err = std::thread::spawn(move || {
        let mut v = Vec::new();
        let _ = stderr.read_to_end(&mut v);
        v
    });
    let deadline = started + Duration::from_secs(15);
    let status = loop {
        if let Some(s) = child.try_wait().expect("try_wait") {
            break Some(s);
        }
        if Instant::now() > deadline {
            let _ = child.kill();
            break None;
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    let elapsed = started.elapsed();
    let _ = child.wait();
    Run {
        code: status.and_then(|s| s.code()),
        stdout: out.join().unwrap_or_default(),
        stderr: err.join().unwrap_or_default(),
        elapsed,
    }
}

async fn relay(args: &[&str], env: &[(&str, String)], input: Input) -> Run {
    let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
    let env: Vec<(String, String)> = env.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    tokio::task::spawn_blocking(move || {
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        let env: Vec<(&str, String)> = env.iter().map(|(k, v)| (k.as_str(), v.clone())).collect();
        run_relay(&args, &env, input)
    })
    .await
    .expect("the relay run finished")
}

struct Server {
    bridge: Bridge,
    rx: UnboundedReceiver<BridgeMessage>,
    session: SessionId,
    env: Vec<(&'static str, String)>,
}

impl Server {
    async fn start() -> Server {
        let (tx, rx) = unbounded_channel();
        let bridge = Bridge::start(BridgeConfig::default(), tx).await.expect("bridge starts");
        let session = SessionId::new("relay-session");
        let creds = bridge.register_session(&session).expect("registers");
        let env = vec![
            (ENV_BRIDGE_PORT, bridge.port().to_string()),
            (ENV_BRIDGE_TOKEN, creds.hook_token.expose().to_string()),
        ];
        Server { bridge, rx, session, env }
    }

    fn token(&self) -> &str {
        &self.env[1].1
    }

    async fn next(&mut self) -> BridgeMessage {
        tokio::time::timeout(Duration::from_secs(10), self.rx.recv()).await.expect("a message in time").expect("open")
    }

    async fn quiet_for(&mut self, d: Duration) {
        if let Ok(Some(m)) = tokio::time::timeout(d, self.rx.recv()).await {
            panic!("unexpected message: {m:?}");
        }
    }
}

fn input(v: &Value) -> Input {
    Input::Bytes(v.to_string().into_bytes())
}

/// A port nothing listens on.
fn closed_port() -> u16 {
    let l = TcpListener::bind("127.0.0.1:0").expect("binds");
    l.local_addr().expect("addr").port()
}

#[tokio::test(flavor = "multi_thread")]
async fn hook_forwards_stdin_and_prints_nothing() {
    let mut s = Server::start().await;
    let body = json!({ "session_id": "vendor-1", "hook_event_name": "SessionStart", "source": "startup", "cwd": "C:/scratch" });
    let r = relay(&["hook", "SessionStart"], &s.env, input(&body)).await;
    assert!(r.silent_success(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
    assert_eq!(s.next().await, BridgeMessage::Relay { session: s.session.clone(), kind: "SessionStart".into(), body });
}

#[tokio::test(flavor = "multi_thread")]
async fn every_hook_event_exits_0_silently() {
    let mut s = Server::start().await;
    for event in EVENTS {
        let body = json!({ "hook_event_name": event });
        let r = relay(&["hook", event], &s.env, input(&body)).await;
        assert!(r.silent_success(), "{event}: {r:?}");
        assert_eq!(s.next().await, BridgeMessage::Relay { session: s.session.clone(), kind: event.to_string(), body });
    }
    // The same with the bridge gone, every event in parallel.
    let down = vec![(ENV_BRIDGE_PORT, closed_port().to_string()), (ENV_BRIDGE_TOKEN, s.token().to_string())];
    let runs: Vec<_> = EVENTS
        .iter()
        .map(|event| {
            let down = down.clone();
            let body = json!({ "hook_event_name": event }).to_string().into_bytes();
            std::thread::spawn(move || (event, run_relay(&["hook", event], &down, Input::Bytes(body))))
        })
        .collect();
    for run in runs {
        let (event, r) = run.join().expect("joined");
        assert!(r.silent_success(), "{event} with the bridge down: {r:?}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn statusline_prints_one_plain_line() {
    let mut s = Server::start().await;
    let body = json!({ "session_id": "vendor-1", "model": { "id": "m", "display_name": "M" }, "cost": { "total_cost_usd": 0.01 } });
    let r = relay(&["statusline"], &s.env, input(&body)).await;
    assert_eq!(r.code, Some(0));
    assert!(r.stderr.is_empty());
    assert_eq!(r.stdout_text(), format!("{STATUS_TEXT}\n"));
    assert!(r.stdout.iter().all(|b| *b == b'\n' || (0x20..0x7f).contains(b)), "plain text only");
    assert_eq!(s.next().await, BridgeMessage::Relay { session: s.session.clone(), kind: "statusline".into(), body });
}

#[tokio::test(flavor = "multi_thread")]
async fn wrong_token_is_rejected_and_stays_silent() {
    let mut s = Server::start().await;
    let wrong = vec![(ENV_BRIDGE_PORT, s.bridge.port().to_string()), (ENV_BRIDGE_TOKEN, "f".repeat(64))];
    let r = relay(&["hook", "SessionStart"], &wrong, input(&json!({}))).await;
    assert!(r.silent_success(), "{r:?}");
    assert_eq!(s.next().await, BridgeMessage::Rejected { reason: "wrong-token".into() });
    let r = relay(&["statusline"], &wrong, input(&json!({}))).await;
    assert_eq!((r.code, r.stdout_text()), (Some(0), format!("{STATUS_OFFLINE}\n")));
    assert_eq!(s.next().await, BridgeMessage::Rejected { reason: "wrong-token".into() });
}

#[tokio::test(flavor = "multi_thread")]
async fn malformed_tokens_and_ports_are_never_used() {
    let mut s = Server::start().await;
    let port = s.bridge.port().to_string();
    let good = s.token().to_string();
    let cases: Vec<Vec<(&str, String)>> = vec![
        vec![],
        vec![(ENV_BRIDGE_PORT, port.clone())],
        vec![(ENV_BRIDGE_TOKEN, good.clone())],
        vec![(ENV_BRIDGE_PORT, port.clone()), (ENV_BRIDGE_TOKEN, String::new())],
        vec![(ENV_BRIDGE_PORT, port.clone()), (ENV_BRIDGE_TOKEN, "$DARDANUS_BRIDGE_TOKEN".into())],
        vec![(ENV_BRIDGE_PORT, port.clone()), (ENV_BRIDGE_TOKEN, good.to_uppercase())],
        vec![(ENV_BRIDGE_PORT, port.clone()), (ENV_BRIDGE_TOKEN, format!("{good} "))],
        vec![(ENV_BRIDGE_PORT, "0".into()), (ENV_BRIDGE_TOKEN, good.clone())],
        vec![(ENV_BRIDGE_PORT, "70000".into()), (ENV_BRIDGE_TOKEN, good.clone())],
        vec![(ENV_BRIDGE_PORT, format!(" {port}")), (ENV_BRIDGE_TOKEN, good.clone())],
        vec![(ENV_BRIDGE_PORT, format!("+{port}")), (ENV_BRIDGE_TOKEN, good.clone())],
    ];
    for env in &cases {
        let r = relay(&["hook", "SessionStart"], env, input(&json!({}))).await;
        assert!(r.silent_success(), "{env:?}: {r:?}");
        let r = relay(&["statusline"], env, input(&json!({}))).await;
        assert_eq!((r.code, r.stdout_text()), (Some(0), format!("{STATUS_OFFLINE}\n")), "{env:?}");
    }
    s.quiet_for(Duration::from_millis(200)).await;
    assert_eq!(s.bridge.rejected_total(), 0, "nothing reached the bridge");
}

#[tokio::test(flavor = "multi_thread")]
async fn server_down_is_quiet_and_quick() {
    let s = Server::start().await;
    let down = vec![(ENV_BRIDGE_PORT, closed_port().to_string()), (ENV_BRIDGE_TOKEN, s.token().to_string())];
    let r = relay(&["hook", "SessionEnd"], &down, input(&json!({ "reason": "other" }))).await;
    assert!(r.silent_success(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
    let r = relay(&["statusline"], &down, input(&json!({}))).await;
    assert_eq!((r.code, r.stdout_text()), (Some(0), format!("{STATUS_OFFLINE}\n")));
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_server_that_never_answers_cannot_hold_the_relay() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("binds");
    let port = listener.local_addr().expect("addr").port();
    std::thread::spawn(move || {
        let mut held = Vec::new();
        for stream in listener.incoming().flatten() {
            held.push(stream);
        }
    });
    let env = vec![(ENV_BRIDGE_PORT, port.to_string()), (ENV_BRIDGE_TOKEN, "a".repeat(64))];
    let r = relay(&["hook", "SessionStart"], &env, input(&json!({}))).await;
    assert!(r.silent_success(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
    let r = relay(&["statusline"], &env, input(&json!({}))).await;
    assert_eq!((r.code, r.stdout_text()), (Some(0), format!("{STATUS_OFFLINE}\n")));
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
}

#[tokio::test(flavor = "multi_thread")]
async fn stdin_held_open_or_oversized_is_dropped() {
    let mut s = Server::start().await;
    let r = relay(&["hook", "SessionStart"], &s.env, Input::HeldOpen(b"{\"partial\":".to_vec())).await;
    assert!(r.silent_success(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
    let r = relay(&["statusline"], &s.env, Input::HeldOpen(b"{}".to_vec())).await;
    assert_eq!((r.code, r.stdout_text()), (Some(0), format!("{STATUS_OFFLINE}\n")));
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
    let r = relay(&["hook", "PostToolBatch"], &s.env, Input::Bytes(vec![b' '; (4 << 20) + 1])).await;
    assert!(r.silent_success(), "{r:?}");
    s.quiet_for(Duration::from_millis(200)).await;
    assert_eq!(s.bridge.rejected_total(), 0);
    // Just under the cap still goes through.
    let mut big = b"{\"pad\":\"".to_vec();
    big.resize((4 << 20) - 2, b'x');
    big.extend_from_slice(b"\"}");
    let r = relay(&["hook", "PostToolBatch"], &s.env, Input::Bytes(big)).await;
    assert!(r.silent_success(), "{r:?}");
    assert!(
        matches!(s.next().await, BridgeMessage::Relay { kind, body, .. } if kind == "PostToolBatch" && body["pad"].as_str().map(str::len) == Some((4 << 20) - 10))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn input_the_bridge_refuses_stays_silent() {
    let mut s = Server::start().await;
    let r = relay(&["hook", "SessionStart"], &s.env, Input::Bytes(b"not json".to_vec())).await;
    assert!(r.silent_success(), "{r:?}");
    assert_eq!(s.next().await, BridgeMessage::Rejected { reason: "bad-json".into() });
    let r = relay(&["statusline"], &s.env, Input::Bytes(Vec::new())).await;
    assert_eq!((r.code, r.stdout_text()), (Some(0), format!("{STATUS_OFFLINE}\n")));
    assert_eq!(s.next().await, BridgeMessage::Rejected { reason: "bad-json".into() });
}

#[tokio::test(flavor = "multi_thread")]
async fn unknown_arguments_do_nothing() {
    let mut s = Server::start().await;
    for args in [
        &[][..],
        &["bogus"][..],
        &["hook"][..],
        &["hook", "../x"][..],
        &["hook", "Session Start"][..],
        &["hook", "SessionStart", "extra"][..],
        &["hook", ""][..],
        &["HOOK", "SessionStart"][..],
        &["statusline", "extra"][..],
        &["--help"][..],
        &["bogus", "../x"][..],
    ] {
        let r = relay(args, &s.env, input(&json!({}))).await;
        assert!(r.silent_success(), "{args:?}: {r:?}");
    }
    s.quiet_for(Duration::from_millis(200)).await;
    assert_eq!(s.bridge.rejected_total(), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn mcp_is_a_stub_that_exits_2() {
    let s = Server::start().await;
    let r = relay(&["mcp"], &s.env, Input::Bytes(Vec::new())).await;
    assert_eq!(r.code, Some(2));
    assert!(r.stdout.is_empty());
    assert!(!r.stderr.is_empty());
    assert!(!String::from_utf8_lossy(&r.stderr).contains(s.token()));
}

#[tokio::test(flavor = "multi_thread")]
async fn environment_secrets_are_never_printed_or_forwarded() {
    let mut s = Server::start().await;
    let mut env = s.env.clone();
    env.push(("CLAUDE_CODE_MESSAGING_TOKEN", "canary-messaging-token-0123456789".into()));
    env.push(("CLAUDE_CODE_MESSAGING_SOCKET", "canary-messaging-socket".into()));
    let token = s.token().to_string();
    let body = json!({ "hook_event_name": "SessionStart", "source": "resume" });
    let mut runs = Vec::new();
    runs.push(relay(&["hook", "SessionStart"], &env, input(&body)).await);
    runs.push(relay(&["statusline"], &env, input(&body)).await);
    runs.push(relay(&["mcp"], &env, input(&body)).await);
    runs.push(relay(&["bogus"], &env, input(&body)).await);
    for r in &runs {
        for out in [&r.stdout, &r.stderr] {
            let text = String::from_utf8_lossy(out);
            assert!(!text.contains("canary") && !text.contains(&token), "{r:?}");
        }
    }
    for kind in ["SessionStart", "statusline"] {
        match s.next().await {
            BridgeMessage::Relay { kind: got, body: got_body, .. } => {
                assert_eq!(got, kind);
                assert_eq!(got_body, body, "the body is stdin, unchanged");
            }
            m => panic!("expected Relay, got {m:?}"),
        }
    }
    s.quiet_for(Duration::from_millis(200)).await;
}
