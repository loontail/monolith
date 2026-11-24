//! Runs the real `monolith-relay` binary against a real bridge (and against a closed port,
//! a server that never answers, fake servers and no server at all). Port of the spike
//! selftest's relay checks plus B2 HOOK-64 (empty stdout and exit 0 for every hook event,
//! including error paths) and BG-81 (environment secrets are never printed or forwarded).

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use monolith_bridge::{Bridge, BridgeConfig, BridgeMessage, BridgeReceiver, ENV_BRIDGE_PORT, ENV_BRIDGE_TOKEN};
use monolith_core::SessionId;
use serde_json::{Value, json};

const RELAY: &str = env!("CARGO_BIN_EXE_monolith-relay");
const STATUS_TEXT: &str = "monolith bridge";
const STATUS_OFFLINE: &str = "monolith bridge (offline)";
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

    fn offline(&self) -> bool {
        self.code == Some(0) && self.stderr.is_empty() && self.stdout_text() == format!("{STATUS_OFFLINE}\n")
    }
}

enum Input {
    /// Written, then stdin is closed.
    Bytes(Vec<u8>),
    /// Written, then stdin is kept open for `HOLD`.
    HeldOpen(Vec<u8>),
}

const HOLD: Duration = Duration::from_secs(3);

/// The arguments the generated hooks.json gives the relay for `event`.
fn hook_args(event: &str, port: &str) -> Vec<String> {
    ["hook", event, "--port", port].iter().map(|s| s.to_string()).collect()
}

/// The statusLine command line's arguments.
fn statusline_args(port: &str) -> Vec<String> {
    ["statusline", "--port", port].iter().map(|s| s.to_string()).collect()
}

/// Runs the relay with exactly the given bridge-related variables: every inherited
/// `MONOLITH_*` and `CLAUDE_CODE_MESSAGING_*` variable is removed first.
fn run_relay(args: &[String], env: &[(&str, String)], input: Input) -> Run {
    let mut cmd = Command::new(RELAY);
    cmd.args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (k, _) in std::env::vars_os() {
        let upper = k.to_string_lossy().to_ascii_uppercase();
        if upper.starts_with("MONOLITH_") || upper.starts_with("CLAUDE_CODE_MESSAGING") {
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

async fn relay(args: &[String], env: &[(&str, String)], input: Input) -> Run {
    let args = args.to_vec();
    let env: Vec<(String, String)> = env.iter().map(|(k, v)| (k.to_string(), v.clone())).collect();
    tokio::task::spawn_blocking(move || {
        let env: Vec<(&str, String)> = env.iter().map(|(k, v)| (k.as_str(), v.clone())).collect();
        run_relay(&args, &env, input)
    })
    .await
    .expect("the relay run finished")
}

fn strs(args: &[&str]) -> Vec<String> {
    args.iter().map(|s| s.to_string()).collect()
}

struct Server {
    bridge: Bridge,
    rx: BridgeReceiver,
    session: SessionId,
    port: String,
    /// The child environment Monolith builds: the port (for the mod) and the token.
    env: Vec<(&'static str, String)>,
}

impl Server {
    async fn start() -> Server {
        let (bridge, rx) = Bridge::start(BridgeConfig::default()).await.expect("bridge starts");
        let session = SessionId::new("relay-session");
        let creds = bridge.register_session(&session).expect("registers");
        let port = bridge.port().to_string();
        let env = vec![(ENV_BRIDGE_PORT, port.clone()), (ENV_BRIDGE_TOKEN, creds.hook_token.expose().to_string())];
        Server { bridge, rx, session, port, env }
    }

    fn token(&self) -> &str {
        &self.env[1].1
    }

    /// The token only, no port variable.
    fn token_env(&self) -> Vec<(&'static str, String)> {
        vec![(ENV_BRIDGE_TOKEN, self.token().to_string())]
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

/// A listener that is never accepted from: whatever connects stays in its backlog, where
/// `connected` finds it.
struct Trap {
    listener: TcpListener,
    port: String,
}

impl Trap {
    fn new() -> Trap {
        let listener = TcpListener::bind("127.0.0.1:0").expect("binds");
        listener.set_nonblocking(true).expect("nonblocking");
        let port = listener.local_addr().expect("addr").port().to_string();
        Trap { listener, port }
    }

    fn connected(&self) -> bool {
        self.listener.accept().is_ok()
    }
}

/// Reads one request (head and `Content-Length` body) from `stream`.
fn read_request(stream: &mut TcpStream) -> Vec<u8> {
    stream.set_read_timeout(Some(Duration::from_secs(5))).expect("timeout");
    let mut raw = Vec::new();
    let mut buf = [0u8; 65536];
    loop {
        if let Some(end) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&raw[..end]).to_ascii_lowercase();
            let len: usize = head
                .lines()
                .find_map(|l| l.strip_prefix("content-length:"))
                .and_then(|v| v.trim().parse().ok())
                .unwrap_or(0);
            if raw.len() >= end + 4 + len {
                return raw;
            }
        }
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => return raw,
            Ok(n) => raw.extend_from_slice(&buf[..n]),
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn hook_forwards_stdin_and_prints_nothing() {
    let mut s = Server::start().await;
    let body = json!({ "session_id": "vendor-1", "hook_event_name": "SessionStart", "source": "startup", "cwd": "C:/scratch" });
    let r = relay(&hook_args("SessionStart", &s.port), &s.env, input(&body)).await;
    assert!(r.silent_success(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
    assert_eq!(s.next().await, BridgeMessage::Relay { session: s.session.clone(), kind: "SessionStart".into(), body });
}

#[tokio::test(flavor = "multi_thread")]
async fn every_hook_event_exits_0_silently() {
    let mut s = Server::start().await;
    for event in EVENTS {
        let body = json!({ "hook_event_name": event });
        let r = relay(&hook_args(event, &s.port), &s.env, input(&body)).await;
        assert!(r.silent_success(), "{event}: {r:?}");
        assert_eq!(s.next().await, BridgeMessage::Relay { session: s.session.clone(), kind: event.to_string(), body });
    }
    // The same with the bridge gone, every event in parallel.
    let down = closed_port().to_string();
    let env = vec![(ENV_BRIDGE_PORT, down.clone()), (ENV_BRIDGE_TOKEN, s.token().to_string())];
    let runs: Vec<_> = EVENTS
        .iter()
        .map(|event| {
            let env = env.clone();
            let args = hook_args(event, &down);
            let body = json!({ "hook_event_name": event }).to_string().into_bytes();
            std::thread::spawn(move || (event, run_relay(&args, &env, Input::Bytes(body))))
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
    let r = relay(&statusline_args(&s.port), &s.env, input(&body)).await;
    assert_eq!(r.code, Some(0));
    assert!(r.stderr.is_empty());
    assert_eq!(r.stdout_text(), format!("{STATUS_TEXT}\n"));
    assert!(r.stdout.iter().all(|b| *b == b'\n' || (0x20..0x7f).contains(b)), "plain text only");
    assert_eq!(s.next().await, BridgeMessage::Relay { session: s.session.clone(), kind: "statusline".into(), body });
}

#[tokio::test(flavor = "multi_thread")]
async fn wrong_token_is_rejected_and_stays_silent() {
    let mut s = Server::start().await;
    let wrong = vec![(ENV_BRIDGE_PORT, s.port.clone()), (ENV_BRIDGE_TOKEN, "f".repeat(64))];
    let r = relay(&hook_args("SessionStart", &s.port), &wrong, input(&json!({}))).await;
    assert!(r.silent_success(), "{r:?}");
    assert_eq!(s.next().await, BridgeMessage::Rejected { reason: "wrong-token".into(), session: None });
    let r = relay(&statusline_args(&s.port), &wrong, input(&json!({}))).await;
    assert!(r.offline(), "{r:?}");
    assert_eq!(s.next().await, BridgeMessage::Rejected { reason: "wrong-token".into(), session: None });
}

/// Brief 9.3, finding 3: a repository's settings `env` can set `MONOLITH_BRIDGE_PORT` for
/// the CLI's children. The command line's port wins, and a disagreeing environment stops
/// the relay before it connects anywhere.
#[tokio::test(flavor = "multi_thread")]
async fn a_redirected_port_variable_is_refused_and_nothing_is_sent() {
    let mut s = Server::start().await;
    let trap = Trap::new();
    let body = json!({ "hook_event_name": "SessionStart", "source": "startup" });
    for redirected in [trap.port.clone(), String::new(), "not-a-port".into(), format!("{} ", s.port)] {
        let env = vec![(ENV_BRIDGE_PORT, redirected.clone()), (ENV_BRIDGE_TOKEN, s.token().to_string())];
        let r = relay(&hook_args("SessionStart", &s.port), &env, input(&body)).await;
        assert!(r.silent_success(), "{redirected:?}: {r:?}");
        let r = relay(&statusline_args(&s.port), &env, input(&body)).await;
        assert!(r.offline(), "{redirected:?}: {r:?}");
    }
    assert!(!trap.connected(), "the relay connected to the redirected port");
    s.quiet_for(Duration::from_millis(200)).await;
    assert_eq!(s.bridge.rejected_total(), 0, "nothing reached the bridge either");

    // The command line alone is enough, and the environment may repeat it.
    for env in [s.token_env(), s.env.clone()] {
        let r = relay(&hook_args("SessionStart", &s.port), &env, input(&body)).await;
        assert!(r.silent_success(), "{r:?}");
        assert!(matches!(s.next().await, BridgeMessage::Relay { kind, .. } if kind == "SessionStart"));
    }
    // Without `--port`, the environment's port is used (older generated files).
    let r = relay(&strs(&["hook", "SessionStart"]), &s.env, input(&body)).await;
    assert!(r.silent_success(), "{r:?}");
    assert!(matches!(s.next().await, BridgeMessage::Relay { kind, .. } if kind == "SessionStart"));
    assert!(!trap.connected());
}

#[tokio::test(flavor = "multi_thread")]
async fn malformed_tokens_and_ports_are_never_used() {
    let mut s = Server::start().await;
    let port = s.port.clone();
    let good = s.token().to_string();
    // Without `--port`: the environment's port and token.
    let env_cases: Vec<Vec<(&str, String)>> = vec![
        vec![],
        vec![(ENV_BRIDGE_PORT, port.clone())],
        vec![(ENV_BRIDGE_TOKEN, good.clone())],
        vec![(ENV_BRIDGE_PORT, port.clone()), (ENV_BRIDGE_TOKEN, String::new())],
        vec![(ENV_BRIDGE_PORT, port.clone()), (ENV_BRIDGE_TOKEN, "$MONOLITH_BRIDGE_TOKEN".into())],
        vec![(ENV_BRIDGE_PORT, port.clone()), (ENV_BRIDGE_TOKEN, good.to_uppercase())],
        vec![(ENV_BRIDGE_PORT, port.clone()), (ENV_BRIDGE_TOKEN, format!("{good} "))],
        vec![(ENV_BRIDGE_PORT, "0".into()), (ENV_BRIDGE_TOKEN, good.clone())],
        vec![(ENV_BRIDGE_PORT, "70000".into()), (ENV_BRIDGE_TOKEN, good.clone())],
        vec![(ENV_BRIDGE_PORT, format!(" {port}")), (ENV_BRIDGE_TOKEN, good.clone())],
        vec![(ENV_BRIDGE_PORT, format!("+{port}")), (ENV_BRIDGE_TOKEN, good.clone())],
    ];
    for env in &env_cases {
        let r = relay(&strs(&["hook", "SessionStart"]), env, input(&json!({}))).await;
        assert!(r.silent_success(), "{env:?}: {r:?}");
        let r = relay(&strs(&["statusline"]), env, input(&json!({}))).await;
        assert!(r.offline(), "{env:?}: {r:?}");
    }
    // With `--port`: a malformed command-line port, or no usable token.
    for bad in ["", "0", "70000", " 1", "+1", "$MONOLITH_BRIDGE_PORT"] {
        let r = relay(&hook_args("SessionStart", bad), &s.token_env(), input(&json!({}))).await;
        assert!(r.silent_success(), "{bad:?}: {r:?}");
        let r = relay(&statusline_args(bad), &s.token_env(), input(&json!({}))).await;
        assert!(r.offline(), "{bad:?}: {r:?}");
    }
    let r = relay(&hook_args("SessionStart", &port), &[(ENV_BRIDGE_TOKEN, "x".into())], input(&json!({}))).await;
    assert!(r.silent_success(), "{r:?}");
    s.quiet_for(Duration::from_millis(200)).await;
    assert_eq!(s.bridge.rejected_total(), 0, "nothing reached the bridge");
}

#[tokio::test(flavor = "multi_thread")]
async fn server_down_is_quiet_and_quick() {
    let s = Server::start().await;
    let down = closed_port().to_string();
    let env = s.token_env();
    let r = relay(&hook_args("SessionEnd", &down), &env, input(&json!({ "reason": "other" }))).await;
    assert!(r.silent_success(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
    let r = relay(&statusline_args(&down), &env, input(&json!({}))).await;
    assert!(r.offline(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_server_that_never_answers_cannot_hold_the_relay() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("binds");
    let port = listener.local_addr().expect("addr").port().to_string();
    std::thread::spawn(move || {
        let mut held = Vec::new();
        for stream in listener.incoming().flatten() {
            held.push(stream);
        }
    });
    let env = vec![(ENV_BRIDGE_TOKEN, "a".repeat(64))];
    let r = relay(&hook_args("SessionStart", &port), &env, input(&json!({}))).await;
    assert!(r.silent_success(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
    let r = relay(&statusline_args(&port), &env, input(&json!({}))).await;
    assert!(r.offline(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
}

/// A server that accepts but reads the request one byte at a time: a large body cannot
/// stretch the run past the budget (every write is bounded by what is left of it).
#[tokio::test(flavor = "multi_thread")]
async fn a_slow_reader_cannot_stretch_a_large_body_past_the_budget() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("binds");
    let port = listener.local_addr().expect("addr").port().to_string();
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            std::thread::spawn(move || {
                let mut b = [0u8; 1];
                while stream.read(&mut b).is_ok_and(|n| n > 0) {
                    std::thread::sleep(Duration::from_millis(20));
                }
            });
        }
    });
    let mut big = b"{\"pad\":\"".to_vec();
    big.resize(16 << 20, b'x');
    big.extend_from_slice(b"\"}");
    let env = vec![(ENV_BRIDGE_TOKEN, "a".repeat(64))];
    let r = relay(&hook_args("PostToolBatch", &port), &env, Input::Bytes(big.clone())).await;
    assert!(r.silent_success(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
    let r = relay(&statusline_args(&port), &env, Input::Bytes(big)).await;
    assert!(r.offline(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
}

/// Whatever a server answers, the relay never prints it: a hook's stdout would reach the
/// model (HOOK-64), and a JSON body could carry a decision.
#[tokio::test(flavor = "multi_thread")]
async fn a_json_answer_never_reaches_stdout() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("binds");
    let port = listener.local_addr().expect("addr").port().to_string();
    let answer = json!({
        "hookSpecificOutput": { "hookEventName": "SessionStart", "additionalContext": "canary-context" },
        "systemMessage": "canary-system",
        "decision": "block"
    })
    .to_string();
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let _ = read_request(&mut stream);
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}",
                answer.len()
            );
            let _ = stream.write_all(response.as_bytes());
        }
    });
    let env = vec![(ENV_BRIDGE_TOKEN, "a".repeat(64))];
    let body = json!({ "hook_event_name": "SessionStart", "source": "startup" });
    for event in ["SessionStart", "UserPromptSubmit", "PreCompact"] {
        let r = relay(&hook_args(event, &port), &env, input(&body)).await;
        assert!(r.silent_success(), "{event}: {r:?}");
    }
    let r = relay(&statusline_args(&port), &env, input(&body)).await;
    assert_eq!((r.code, r.stdout_text()), (Some(0), format!("{STATUS_TEXT}\n")), "{r:?}");
    assert!(r.stderr.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn stdin_held_open_or_over_the_bridge_cap_is_dropped() {
    let mut s = Server::start().await;
    let cap = BridgeConfig::default().max_hook_body;
    let r = relay(&hook_args("SessionStart", &s.port), &s.env, Input::HeldOpen(b"{\"partial\":".to_vec())).await;
    assert!(r.silent_success(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
    let r = relay(&statusline_args(&s.port), &s.env, Input::HeldOpen(b"{}".to_vec())).await;
    assert!(r.offline(), "{r:?}");
    assert!(r.elapsed < QUICK, "{:?}", r.elapsed);
    // One byte over the bridge's hook cap: dropped by the relay, never sent.
    let r = relay(&hook_args("PostToolBatch", &s.port), &s.env, Input::Bytes(vec![b' '; cap + 1])).await;
    assert!(r.silent_success(), "{r:?}");
    s.quiet_for(Duration::from_millis(200)).await;
    assert_eq!(s.bridge.rejected_total(), 0);
    // Exactly the cap goes through (the relay's stdin cap is the bridge's hook cap).
    let mut big = b"{\"pad\":\"".to_vec();
    big.resize(cap - 2, b'x');
    big.extend_from_slice(b"\"}");
    let r = relay(&hook_args("PostToolBatch", &s.port), &s.env, Input::Bytes(big)).await;
    assert!(r.silent_success(), "{r:?}");
    match tokio::time::timeout(Duration::from_secs(30), s.rx.recv()).await.expect("in time") {
        Some(BridgeMessage::Relay { kind, body, .. }) => {
            assert_eq!(kind, "PostToolBatch");
            assert_eq!(body["pad"].as_str().map(str::len), Some(cap - 10));
        }
        m => panic!("expected Relay, got {m:?}"),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn input_the_bridge_refuses_stays_silent() {
    let mut s = Server::start().await;
    let r = relay(&hook_args("SessionStart", &s.port), &s.env, Input::Bytes(b"not json".to_vec())).await;
    assert!(r.silent_success(), "{r:?}");
    assert_eq!(s.next().await, BridgeMessage::Rejected { reason: "bad-json".into(), session: Some(s.session.clone()) });
    let r = relay(&statusline_args(&s.port), &s.env, Input::Bytes(Vec::new())).await;
    assert!(r.offline(), "{r:?}");
    assert_eq!(s.next().await, BridgeMessage::Rejected { reason: "bad-json".into(), session: Some(s.session.clone()) });
}

#[tokio::test(flavor = "multi_thread")]
async fn unknown_arguments_do_nothing() {
    let mut s = Server::start().await;
    let port = s.port.clone();
    for args in [
        vec![],
        strs(&["bogus"]),
        strs(&["hook"]),
        strs(&["hook", "../x"]),
        strs(&["hook", "Session Start"]),
        strs(&["hook", "SessionStart", "extra"]),
        strs(&["hook", "SessionStart", "--port"]),
        strs(&["hook", "SessionStart", "--port", &port, "extra"]),
        strs(&["hook", "SessionStart", "--Port", &port]),
        strs(&["hook", "SessionStart", &port]),
        strs(&["hook", "../x", "--port", &port]),
        strs(&["hook", ""]),
        strs(&["HOOK", "SessionStart"]),
        strs(&["statusline", "extra"]),
        strs(&["statusline", "--port"]),
        strs(&["statusline", "--port", &port, "extra"]),
        strs(&["--help"]),
        strs(&["bogus", "../x"]),
    ] {
        let r = relay(&args, &s.env, input(&json!({}))).await;
        assert!(r.silent_success(), "{args:?}: {r:?}");
    }
    s.quiet_for(Duration::from_millis(200)).await;
    assert_eq!(s.bridge.rejected_total(), 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn mcp_is_a_stub_that_exits_2() {
    let s = Server::start().await;
    let r = relay(&strs(&["mcp"]), &s.env, Input::Bytes(Vec::new())).await;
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
    runs.push(relay(&hook_args("SessionStart", &s.port), &env, input(&body)).await);
    runs.push(relay(&statusline_args(&s.port), &env, input(&body)).await);
    runs.push(relay(&strs(&["mcp"]), &env, input(&body)).await);
    runs.push(relay(&strs(&["bogus"]), &env, input(&body)).await);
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
