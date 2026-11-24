//! Process-boundary tests: run the built `fake-claude` binary with a minimal, hermetic
//! environment, a temp `CLAUDE_CONFIG_DIR` and cwd, piped stdio and a tiny loopback HTTP
//! server standing in for Dardanus's hook endpoint.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Output, Stdio};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

const BIN: &str = env!("CARGO_BIN_EXE_fake-claude");
const TOKEN: &str = "dummy-bridge-value";
const WAIT: Duration = Duration::from_secs(10);

/// Variables the child needs to start at all; everything else is cleared.
const PASS_ENV: &[&str] =
    &["SystemRoot", "windir", "PATH", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "HOME", "SystemDrive", "ComSpec"];

struct Fixture {
    _dir: tempfile::TempDir,
    cwd: PathBuf,
    config: PathBuf,
    root: PathBuf,
}

impl Fixture {
    fn new() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        let cwd = root.join("project");
        let config = root.join("config");
        std::fs::create_dir_all(&cwd).unwrap();
        std::fs::create_dir_all(&config).unwrap();
        Fixture { _dir: dir, cwd, config, root }
    }

    fn cmd(&self) -> Command {
        let mut c = Command::new(BIN);
        c.env_clear();
        for k in PASS_ENV {
            if let Some(v) = std::env::var_os(k) {
                c.env(k, v);
            }
        }
        c.env("CLAUDE_CONFIG_DIR", &self.config)
            .env("FAKE_CLAUDE_STEP_MS", "0")
            .env("FAKE_CLAUDE_PROBE_MS", "0")
            .current_dir(&self.cwd);
        c
    }

    fn run(&self, args: &[&str], env: &[(&str, &str)], stdin: &str) -> Output {
        let mut c = self.cmd();
        c.args(args).envs(env.iter().copied()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = c.spawn().unwrap();
        let mut input = child.stdin.take().unwrap();
        input.write_all(stdin.as_bytes()).unwrap();
        drop(input);
        child.wait_with_output().unwrap()
    }

    /// Writes a `--plugin-dir` plugin with HTTP hooks for `events` (plus an HTTP
    /// SessionStart that must be skipped) and an exec-form SessionStart hook that runs
    /// `fake-claude --fake-hook-sink`.
    fn plugin(&self, port: u16, events: &[&str]) -> PathBuf {
        let plugin = self.root.join("plugin");
        std::fs::create_dir_all(plugin.join(".claude-plugin")).unwrap();
        std::fs::create_dir_all(plugin.join("hooks")).unwrap();
        std::fs::write(plugin.join(".claude-plugin").join("plugin.json"), r#"{"name":"fake-bridge-test"}"#).unwrap();
        std::fs::write(plugin.join("hooks").join("register.js"), "export function register(on) {}\n").unwrap();
        let mut hooks = serde_json::Map::new();
        for e in events.iter().chain(["SessionStart"].iter()) {
            hooks.insert(
                (*e).to_string(),
                json!([{ "hooks": [{
                    "type": "http",
                    "url": format!("http://127.0.0.1:{port}/hooks/{e}"),
                    "headers": { "Authorization": "Bearer $DARDANUS_BRIDGE_TOKEN", "X-Other": "${SECRET_NOT_ALLOWED}" },
                    "allowedEnvVars": ["DARDANUS_BRIDGE_TOKEN"],
                    "timeout": 5
                }]}]),
            );
        }
        hooks["SessionStart"].as_array_mut().unwrap().push(json!({ "hooks": [{
            "type": "command",
            "command": BIN,
            "args": ["--fake-hook-sink", self.sink().to_string_lossy(), "hook", "SessionStart"],
            "timeout": 5
        }]}));
        let doc = json!({ "hooks": hooks, "modules": ["./register.js"] });
        std::fs::write(plugin.join("hooks").join("hooks.json"), serde_json::to_string_pretty(&doc).unwrap()).unwrap();
        plugin
    }

    fn sink(&self) -> PathBuf {
        self.root.join("sink.log")
    }

    fn sink_records(&self) -> Vec<Value> {
        std::fs::read_to_string(self.sink())
            .unwrap_or_default()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect()
    }
}

#[derive(Clone, Debug)]
struct Req {
    path: String,
    headers: HashMap<String, String>,
    body: Value,
}

impl Req {
    fn event(&self) -> &str {
        self.path.trim_start_matches("/hooks/")
    }
}

type Responder = dyn Fn(&Req) -> (u16, String) + Send + Sync;

struct Server {
    port: u16,
    reqs: Arc<(Mutex<Vec<Req>>, Condvar)>,
}

impl Server {
    fn start(respond: impl Fn(&Req) -> (u16, String) + Send + Sync + 'static) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let reqs = Arc::new((Mutex::new(Vec::new()), Condvar::new()));
        let shared = Arc::clone(&reqs);
        let respond: Arc<Responder> = Arc::new(respond);
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let shared = Arc::clone(&shared);
                let respond = Arc::clone(&respond);
                std::thread::spawn(move || handle(stream, &shared, &*respond));
            }
        });
        Server { port, reqs }
    }

    fn wait_for(&self, what: &str, pred: impl Fn(&[Req]) -> bool) -> Vec<Req> {
        let (m, cv) = &*self.reqs;
        let deadline = Instant::now() + WAIT;
        let mut g = m.lock().unwrap();
        while !pred(&g) {
            let now = Instant::now();
            assert!(
                now < deadline,
                "timed out waiting for {what}; got {:?}",
                g.iter().map(Req::event).collect::<Vec<_>>()
            );
            g = cv.wait_timeout(g, deadline - now).unwrap().0;
        }
        g.clone()
    }

    fn wait_event(&self, event: &str) -> Vec<Req> {
        self.wait_for(event, |r| r.iter().any(|x| x.event() == event))
    }

    fn all(&self) -> Vec<Req> {
        self.reqs.0.lock().unwrap().clone()
    }
}

fn handle(mut s: TcpStream, reqs: &(Mutex<Vec<Req>>, Condvar), respond: &Responder) {
    let mut raw = Vec::new();
    let mut buf = [0u8; 8192];
    let head_end = loop {
        let n = s.read(&mut buf).unwrap_or(0);
        if n == 0 {
            return;
        }
        raw.extend_from_slice(&buf[..n]);
        if let Some(i) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
    };
    let head = String::from_utf8_lossy(&raw[..head_end]).into_owned();
    let mut lines = head.split("\r\n");
    let path = lines.next().unwrap_or("").split(' ').nth(1).unwrap_or("").to_string();
    let headers: HashMap<String, String> = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
        .collect();
    let len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    let mut body = raw[head_end + 4..].to_vec();
    while body.len() < len {
        let n = s.read(&mut buf).unwrap_or(0);
        if n == 0 {
            break;
        }
        body.extend_from_slice(&buf[..n]);
    }
    let req = Req { path, headers, body: serde_json::from_slice(&body).unwrap_or(Value::Null) };
    {
        let (m, cv) = reqs;
        m.lock().unwrap().push(req.clone());
        cv.notify_all();
    }
    let (status, text) = respond(&req);
    let resp = format!("HTTP/1.1 {status} OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len());
    let _ = s.write_all(resp.as_bytes());
}

/// A running interactive fake-claude with piped stdio.
struct Tui {
    child: Child,
    stdin: Option<ChildStdin>,
    out: Arc<Mutex<Vec<u8>>>,
}

impl Tui {
    fn spawn(mut c: Command) -> Tui {
        c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        let mut child = c.spawn().unwrap();
        let stdin = child.stdin.take();
        let mut stdout = child.stdout.take().unwrap();
        let out = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&out);
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            while let Ok(n) = stdout.read(&mut buf) {
                if n == 0 {
                    break;
                }
                sink.lock().unwrap().extend_from_slice(&buf[..n]);
            }
        });
        Tui { child, stdin, out }
    }

    fn send(&mut self, s: &str) {
        let stdin = self.stdin.as_mut().unwrap();
        stdin.write_all(s.as_bytes()).unwrap();
        stdin.flush().unwrap();
    }

    fn close_stdin(&mut self) {
        self.stdin = None;
    }

    fn wait(&mut self) -> i32 {
        let deadline = Instant::now() + WAIT;
        loop {
            if let Some(st) = self.child.try_wait().unwrap() {
                return st.code().unwrap_or(-1);
            }
            if Instant::now() > deadline {
                let _ = self.child.kill();
                panic!("fake-claude did not exit; output:\n{}", self.output());
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    fn output(&self) -> String {
        String::from_utf8_lossy(&self.out.lock().unwrap()).into_owned()
    }
}

impl Drop for Tui {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

const PROBE_REPLY: &str = "\x1b]7501;?\x1b\\";

fn events(reqs: &[Req]) -> Vec<String> {
    reqs.iter().map(|r| r.event().to_string()).collect()
}

fn position(reqs: &[Req], event: &str) -> usize {
    reqs.iter().position(|r| r.event() == event).unwrap_or_else(|| panic!("no {event} in {:?}", events(reqs)))
}

fn current_year() -> i64 {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() as i64;
    1970 + secs / 31_556_952
}

#[test]
fn version_prints_the_cli_version() {
    let f = Fixture::new();
    for flag in ["--version", "-v"] {
        let o = f.run(&[flag], &[], "");
        assert!(o.status.success());
        assert_eq!(String::from_utf8_lossy(&o.stdout), "2.1.331 (Claude Code)\n");
    }
    let o = f.run(&["--version"], &[("FAKE_CLAUDE_VERSION", "2.1.999")], "");
    assert_eq!(String::from_utf8_lossy(&o.stdout).trim(), "2.1.999 (Claude Code)");
}

#[test]
fn auth_status_variants_and_exit_codes() {
    let f = Fixture::new();
    let o = f.run(&["auth", "status"], &[], "");
    assert_eq!(o.status.code(), Some(0));
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    assert_eq!(v["loggedIn"], true);
    assert_eq!(v["authMethod"], "claude.ai");
    assert_eq!(v["configDirectory"], f.config.to_string_lossy().as_ref());
    let expires = v["loginExpiresAt"].as_str().unwrap();
    assert!(expires.ends_with('Z') && expires.len() == 24, "{expires}");
    assert!(expires[..4].parse::<i64>().unwrap() >= current_year(), "{expires}");

    let o = f.run(&["auth", "status", "--json"], &[("FAKE_CLAUDE_AUTH", "none")], "");
    assert_eq!(o.status.code(), Some(1));
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    assert_eq!((v["loggedIn"].clone(), v["authMethod"].clone()), (json!(false), json!("none")));

    let o = f.run(&["auth", "status"], &[("FAKE_CLAUDE_AUTH", "api_key")], "");
    assert_eq!(o.status.code(), Some(0));
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    assert_eq!(v["authMethod"], "api_key");
    assert!(v["loginExpiresAt"].is_null());

    let o = f.run(&["auth", "status", "--text"], &[], "");
    assert_eq!(o.status.code(), Some(0));
    assert!(String::from_utf8_lossy(&o.stdout).contains("Logged in using claude.ai"));
    let o = f.run(&["auth", "status", "--text"], &[("FAKE_CLAUDE_AUTH", "none")], "");
    assert_eq!(o.status.code(), Some(1));
}

#[test]
fn agents_json_echoes_the_configured_file() {
    let f = Fixture::new();
    let o = f.run(&["agents", "--json"], &[], "");
    assert!(o.status.success());
    assert_eq!(String::from_utf8_lossy(&o.stdout).trim(), "[]");

    let file = f.root.join("agents.json");
    let listing = r#"[{"cwd":"C:\\x","kind":"interactive","startedAt":1,"sessionId":"s","pid":5,"status":"busy"}]"#;
    std::fs::write(&file, listing).unwrap();
    let o =
        f.run(&["agents", "--json", "--all", "--cwd", "C:\\x"], &[("FAKE_CLAUDE_AGENTS", file.to_str().unwrap())], "");
    assert!(o.status.success());
    assert_eq!(String::from_utf8_lossy(&o.stdout).trim(), listing);

    // Nothing may come before `agents` (cli-help.md CLI-H6).
    let o = f.run(&["--settings", "{}", "agents", "--json"], &[], "");
    assert_eq!(o.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&o.stderr).contains("unknown option '--settings'"));
}

#[test]
fn unknown_and_unsimulated_flags_exit_1() {
    let f = Fixture::new();
    let o = f.run(&["--definitely-not-a-flag"], &[], "");
    assert_eq!(o.status.code(), Some(1));
    assert_eq!(String::from_utf8_lossy(&o.stderr).trim(), "error: unknown option '--definitely-not-a-flag'");
    for args in [&["--bare"][..], &["--output-format", "xml", "-p", "x"], &["--session-id", "not-a-uuid"], &["install"]]
    {
        let o = f.run(args, &[], "");
        assert_eq!(o.status.code(), Some(1), "{args:?}");
        assert!(!o.stderr.is_empty(), "{args:?}");
    }
}

fn json_lines(o: &Output) -> Vec<Value> {
    String::from_utf8_lossy(&o.stdout)
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::from_str(l).unwrap_or_else(|e| panic!("bad line {l}: {e}")))
        .collect()
}

#[test]
fn print_stream_json_lines_parse() {
    let f = Fixture::new();
    let id = "0b6f1a52-3c3c-4f1e-9c8e-2f5a0d7b1e01";
    let o = f.run(
        &["-p", "say hi with a tool", "--output-format", "stream-json", "--verbose", "--session-id", id],
        &[],
        "",
    );
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let lines = json_lines(&o);
    let init = &lines[0];
    assert_eq!((init["type"].as_str(), init["subtype"].as_str()), (Some("system"), Some("init")));
    assert_eq!(init["session_id"], id);
    assert_eq!(init["claude_code_version"], "2.1.331");
    assert_eq!(init["apiKeySource"], "none");
    assert!(init["tools"].as_array().unwrap().iter().any(|t| t == "Bash"));
    assert!(lines.iter().filter(|l| l["type"] == "assistant").count() >= 2);
    assert!(lines.iter().any(|l| l["type"] == "user" && l["message"]["content"][0]["type"] == "tool_result"));
    let result = lines.last().unwrap();
    assert_eq!((result["type"].as_str(), result["subtype"].as_str()), (Some("result"), Some("success")));
    assert_eq!(result["session_id"], id);
    assert_eq!(result["is_error"], false);
    assert!(result["total_cost_usd"].as_f64().unwrap() > 0.0);
    assert!(result["usage"]["output_tokens"].as_u64().unwrap() > 0);
    assert!(result["result"].as_str().unwrap().starts_with("Fake reply to"));

    // stream-json output needs --verbose, like the real CLI.
    let o = f.run(&["-p", "x", "--output-format", "stream-json"], &[], "");
    assert_eq!(o.status.code(), Some(1));

    // --max-turns 1 cannot finish a tool turn.
    let o = f.run(&["-p", "use a tool", "--output-format", "json", "--max-turns", "1"], &[], "");
    assert_eq!(o.status.code(), Some(1));
    let r: Value = serde_json::from_slice(&o.stdout).unwrap();
    assert_eq!(r["subtype"], "error_max_turns");
    assert_eq!(r["num_turns"], 1);

    // Seeded runs are deterministic (each in its own config dir: the same seed gives the
    // same session id, which a second run in the same dir would refuse as in use).
    let run = || Fixture::new().run(&["-p", "hello", "--output-format", "json"], &[("FAKE_CLAUDE_SEED", "42")], "");
    let (a, b): (Value, Value) =
        (serde_json::from_slice(&run().stdout).unwrap(), serde_json::from_slice(&run().stdout).unwrap());
    assert_eq!(a["session_id"], b["session_id"]);
    assert_eq!(a["result"], b["result"]);
}

#[test]
fn print_reads_stream_json_input_and_replays() {
    let f = Fixture::new();
    let input = concat!(
        r#"{"type":"user","message":{"role":"user","content":"first"},"parent_tool_use_id":null}"#,
        "\n",
        r#"{"type":"user","uuid":"5d3c0e0e-1111-4222-8333-444455556666","message":{"role":"user","content":[{"type":"text","text":"second"}]},"parent_tool_use_id":null}"#,
        "\n"
    );
    let args = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--replay-user-messages",
        "--include-partial-messages",
    ];
    let o = f.run(&args, &[], input);
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let lines = json_lines(&o);
    let results: Vec<&Value> = lines.iter().filter(|l| l["type"] == "result").collect();
    assert_eq!(results.len(), 2);
    assert!(results[1]["result"].as_str().unwrap().contains("second"));
    let replays: Vec<&Value> = lines.iter().filter(|l| l["isReplay"] == true).collect();
    assert_eq!(replays.len(), 2);
    assert_eq!(replays[1]["uuid"], "5d3c0e0e-1111-4222-8333-444455556666");
    assert!(lines.iter().any(|l| l["type"] == "stream_event" && l["event"]["type"] == "content_block_delta"));
}

#[test]
fn chat_capabilities_knob_and_an_unknown_control_subtype() {
    let f = Fixture::new();
    let args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"];
    let init_capabilities = |o: &Output| {
        assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
        let lines = json_lines(o);
        let init = lines.iter().find(|l| l["type"] == "system" && l["subtype"] == "init").unwrap();
        init["capabilities"].clone()
    };
    // Init comes with a user message (2.1.330), and lists the 23 capabilities of 2.1.331 (V1).
    let hello =
        concat!(r#"{"type":"user","message":{"role":"user","content":"hello"},"parent_tool_use_id":null}"#, "\n");
    let default = init_capabilities(&f.run(&args, &[], hello));
    assert_eq!(default.as_array().unwrap().len(), 23, "{default}");
    for cap in ["interrupt_receipt_v1", "interrupt_cancel_queued_v1", "msg_lifecycle_v1"] {
        assert!(default.as_array().unwrap().iter().any(|c| c == cap), "{cap}");
    }
    assert_eq!(init_capabilities(&f.run(&args, &[("FAKE_CLAUDE_CAPABILITIES", "")], hello)), json!([]));

    // A subtype the fake does not implement gets an error response; the chat goes on.
    let log = f.root.join("fake.log");
    let input = concat!(
        r#"{"type":"control_request","request_id":"req-1","request":{"subtype":"mcp_read_resource","server_name":"fake-mcp","uri":"file:///x"}}"#,
        "\n",
        r#"{"type":"user","message":{"role":"user","content":"hello"},"parent_tool_use_id":null}"#,
        "\n"
    );
    let env = [
        ("FAKE_CLAUDE_CAPABILITIES", " interrupt_receipt_v1 , mcp_resources_v1 ,"),
        ("FAKE_CLAUDE_LOG", log.to_str().unwrap()),
    ];
    let o = f.run(&args, &env, input);
    assert_eq!(init_capabilities(&o), json!(["interrupt_receipt_v1", "mcp_resources_v1"]));
    let lines = json_lines(&o);
    let reply = lines.iter().find(|l| l["type"] == "control_response").unwrap();
    assert_eq!(
        reply["response"],
        json!({ "subtype": "error", "request_id": "req-1", "error": "fake-claude: unsupported control request Some(\"mcp_read_resource\")" })
    );
    let result = lines.iter().find(|l| l["type"] == "result").unwrap();
    assert_eq!(result["subtype"], "success");
    let stdin: Vec<Value> = std::fs::read_to_string(&log)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str::<Value>(l).unwrap())
        .filter(|e| e["event"] == "stdin")
        .collect();
    assert_eq!(stdin[0]["type"], "control_request");
    assert_eq!(stdin[0]["subtype"], "mcp_read_resource");
    assert_eq!(stdin[1]["type"], "user");
}

#[test]
fn http_hook_round_trip_in_the_tui() {
    let f = Fixture::new();
    let server = Server::start(|_| (200, String::new()));
    let events_wanted = ["UserPromptSubmit", "PreToolUse", "PostToolUse", "MessageDisplay", "Stop", "SessionEnd"];
    let plugin = f.plugin(server.port, &events_wanted);
    let id = "9a1f7c44-55aa-4bcd-8e0f-123456789abc";
    let mut c = f.cmd();
    c.args(["--plugin-dir", plugin.to_str().unwrap(), "--session-id", id, "--model", "haiku", "--effort", "high"])
        .env("DARDANUS_BRIDGE_TOKEN", TOKEN)
        .env("SECRET_NOT_ALLOWED", "must-not-leak");
    let mut tui = Tui::spawn(c);
    tui.send("hello tool\r");
    server.wait_event("Stop");
    tui.send("/exit\r");
    assert_eq!(tui.wait(), 0, "{}", tui.output());
    let reqs = server.all();

    // SessionStart: exec form ran, the HTTP SessionStart handler was skipped.
    assert!(!reqs.iter().any(|r| r.event() == "SessionStart"));
    let sink = f.sink_records();
    assert_eq!(sink.len(), 1, "{sink:?}");
    let start = &sink[0];
    assert_eq!(start["args"], json!(["hook", "SessionStart"]));
    assert_eq!(start["stdin"]["hook_event_name"], "SessionStart");
    assert_eq!(start["stdin"]["session_id"], id);
    assert_eq!(start["stdin"]["source"], "startup");
    assert_eq!(start["stdin"]["model"], "haiku");
    assert_eq!(start["env"]["CLAUDE_PLUGIN_ROOT"], plugin.to_string_lossy().as_ref());
    assert_eq!(start["env"]["CLAUDE_CODE_SESSION_ID"], id);
    assert_eq!(start["dardanus_env_names"], json!(["DARDANUS_BRIDGE_TOKEN"]));
    let cwd = start["stdin"]["cwd"].as_str().unwrap().to_string();
    let transcript = PathBuf::from(start["stdin"]["transcript_path"].as_str().unwrap());
    let sanitized: String = cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    assert_eq!(transcript, f.config.join("projects").join(sanitized).join(format!("{id}.jsonl")));

    // Order and payloads.
    for r in &reqs {
        assert_eq!(r.headers.get("authorization").map(String::as_str), Some(&*format!("Bearer {TOKEN}")));
        assert_eq!(r.headers.get("x-other").map(String::as_str), Some(""));
        assert_eq!(r.headers.get("content-type").map(String::as_str), Some("application/json"));
        assert_eq!(r.body["session_id"], id);
        assert_eq!(r.body["hook_event_name"], r.event());
        assert_eq!(r.body["transcript_path"], transcript.to_string_lossy().as_ref());
        assert_eq!(r.body["cwd"], cwd.as_str());
    }
    let ups = position(&reqs, "UserPromptSubmit");
    let pre = position(&reqs, "PreToolUse");
    let post = position(&reqs, "PostToolUse");
    let stop = position(&reqs, "Stop");
    let end = position(&reqs, "SessionEnd");
    assert!(ups < pre && pre < post && post < stop && stop < end, "{:?}", events(&reqs));
    assert_eq!(reqs[ups].body["prompt"], "hello tool");
    assert_eq!(reqs[ups].body["permission_mode"], "default");
    assert!(reqs[ups].body["prompt_id"].is_string());
    assert_eq!(reqs[pre].body["tool_name"], "Bash");
    assert_eq!(reqs[pre].body["effort"]["level"], "high");
    assert_eq!(reqs[pre].body["tool_use_id"], reqs[post].body["tool_use_id"]);
    assert_eq!(reqs[post].body["tool_response"]["stdout"], "fake-claude\n");
    let displays: Vec<&Req> = reqs.iter().filter(|r| r.event() == "MessageDisplay").collect();
    assert!(displays.len() >= 3);
    for d in &displays {
        for k in ["turn_id", "message_id", "index", "final", "delta"] {
            assert!(!d.body[k].is_null(), "MessageDisplay without {k}");
        }
    }
    assert_eq!(displays.iter().filter(|d| d.body["final"] == true).count(), 2, "one final batch per message");
    let stop = &reqs[stop].body;
    assert!(stop["last_assistant_message"].as_str().unwrap().starts_with("Fake reply to: \"hello tool\""));
    assert_eq!(stop["background_tasks"], json!([]));
    assert_eq!(stop["session_crons"], json!([]));
    assert_eq!(stop["stop_hook_active"], false);
    assert_eq!(reqs[end].body["reason"], "prompt_input_exit");

    // Transcript: user, assistant (tool_use), tool_result, assistant.
    let text = std::fs::read_to_string(&transcript).unwrap();
    let kinds: Vec<String> =
        text.lines().map(|l| serde_json::from_str::<Value>(l).unwrap()["type"].as_str().unwrap().to_string()).collect();
    assert_eq!(kinds, ["user", "assistant", "user", "assistant"]);

    // No OSC 7501 reports without a probe reply.
    let out = tui.output();
    assert!(out.contains("\x1b]7501;?\x1b\\"));
    assert!(!out.contains("state="));
}

fn permission_run(decision: Option<Value>) -> (Fixture, Server, Tui) {
    let f = Fixture::new();
    let body = decision
        .map(|d| json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": d } }).to_string());
    let server = Server::start(move |r| {
        (200, if r.event() == "PermissionRequest" { body.clone().unwrap_or_default() } else { String::new() })
    });
    let plugin = f.plugin(server.port, &["PermissionRequest", "PostToolUse", "Notification", "Stop"]);
    let mut c = f.cmd();
    c.args(["--plugin-dir", plugin.to_str().unwrap()])
        .env("DARDANUS_BRIDGE_TOKEN", TOKEN)
        .env("FAKE_CLAUDE_PROBE_MS", "3000")
        .env("FAKE_CLAUDE_NOTIFY_DELAY_MS", "150");
    let mut tui = Tui::spawn(c);
    tui.send(PROBE_REPLY);
    tui.send("this needs perm\r");
    (f, server, tui)
}

#[test]
fn permission_request_allowed_by_hook() {
    let (_f, server, mut tui) = permission_run(Some(json!({ "behavior": "allow" })));
    let reqs = server.wait_event("Stop");
    tui.send("/exit\r");
    assert_eq!(tui.wait(), 0);
    let pr = &reqs[position(&reqs, "PermissionRequest")].body;
    assert_eq!(pr["tool_name"], "Bash");
    assert_eq!(pr["tool_input"]["command"], "echo fake-claude");
    assert!(pr["permission_suggestions"].is_array());
    assert!(pr.get("tool_use_id").is_none());
    assert!(position(&reqs, "PermissionRequest") < position(&reqs, "PostToolUse"));
    let out = tui.output();
    for report in ["state=idle", "state=working", "state=blocked:kind=permission", "state=done"] {
        assert!(out.contains(&format!("\x1b]7501;{report}\x1b\\")), "missing {report}");
    }
    let blocked = out.find("state=blocked:kind=permission").unwrap();
    let done = out.find("state=done").unwrap();
    assert!(blocked < done);
}

#[test]
fn permission_request_denied_by_hook() {
    let (_f, server, mut tui) = permission_run(Some(json!({ "behavior": "deny", "message": "not today" })));
    let reqs = server.wait_event("Stop");
    tui.send("/exit\r");
    assert_eq!(tui.wait(), 0);
    assert!(!reqs.iter().any(|r| r.event() == "PostToolUse"), "{:?}", events(&reqs));
    let stop = &reqs[position(&reqs, "Stop")].body;
    assert!(stop["last_assistant_message"].as_str().unwrap().contains("denied: not today"));
}

#[test]
fn permission_answered_in_the_terminal_after_the_notification() {
    // An empty 2xx body is no decision: the terminal answers.
    let (_f, server, mut tui) = permission_run(None);
    let reqs = server.wait_for("permission_prompt", |r| {
        r.iter().any(|x| x.event() == "Notification" && x.body["notification_type"] == "permission_prompt")
    });
    assert!(!reqs.iter().any(|r| r.event() == "PostToolUse"));
    tui.send("1");
    server.wait_event("Stop");
    tui.send("/exit\r");
    assert_eq!(tui.wait(), 0);
    let reqs = server.all();
    assert!(position(&reqs, "Notification") < position(&reqs, "PostToolUse"));
}

#[test]
fn resume_fork_and_settings_hooks() {
    let f = Fixture::new();
    let server = Server::start(|_| (200, String::new()));
    let settings = json!({
        "httpHookAllowedEnvVars": ["SOMETHING_ELSE"],
        "allowedHttpHookUrls": [format!("http://127.0.0.1:{}/hooks/Stop", server.port)],
        "hooks": {
            "SessionStart": [{ "hooks": [{ "type": "command", "command": BIN, "args": ["--fake-hook-sink", f.sink().to_string_lossy()] }] }],
            "Stop": [{ "hooks": [{
                "type": "http",
                "url": format!("http://127.0.0.1:{}/hooks/Stop", server.port),
                "headers": { "Authorization": "Bearer ${DARDANUS_BRIDGE_TOKEN}" },
                "allowedEnvVars": ["DARDANUS_BRIDGE_TOKEN"]
            }] }],
            "UserPromptSubmit": [{ "hooks": [{ "type": "http", "url": format!("http://127.0.0.1:{}/hooks/UserPromptSubmit", server.port) }] }]
        }
    })
    .to_string();
    let id = "3e0c1d2b-aaaa-4bbb-8ccc-0123456789ab";
    let env = [("DARDANUS_BRIDGE_TOKEN", TOKEN)];

    let o = f.run(&["--resume", id, "-p", "hi"], &env, "");
    assert_eq!(o.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&o.stderr).contains("No conversation found"));

    let o = f.run(&["-p", "hi", "--session-id", id, "--settings", &settings], &env, "");
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let o = f.run(&["-p", "hi", "--session-id", id], &env, "");
    assert_eq!(o.status.code(), Some(1), "a used session id is refused");
    let o = f.run(&["-p", "again", "--resume", id, "--settings", &settings], &env, "");
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let o = f.run(&["-p", "fork", "--resume", id, "--fork-session", "--settings", &settings], &env, "");
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));

    let sink = f.sink_records();
    let sources: Vec<&str> = sink.iter().map(|r| r["stdin"]["source"].as_str().unwrap()).collect();
    assert_eq!(sources, ["startup", "resume", "fork"]);
    assert_eq!(sink[1]["stdin"]["session_id"], id);
    assert_ne!(sink[2]["stdin"]["session_id"], id);

    // The settings lists apply: the token is not interpolated, UserPromptSubmit's URL is
    // not allowed.
    let reqs = server.all();
    assert_eq!(events(&reqs), ["Stop", "Stop", "Stop"]);
    assert_eq!(reqs[0].headers.get("authorization").map(String::as_str), Some("Bearer"));
}

#[test]
fn not_signed_in_shows_no_session_start() {
    let f = Fixture::new();
    let settings = json!({ "hooks": { "SessionStart": [{ "hooks": [{ "type": "command", "command": BIN, "args": ["--fake-hook-sink", f.sink().to_string_lossy()] }] }] } }).to_string();
    let mut c = f.cmd();
    c.args(["--settings", &settings]).env("FAKE_CLAUDE_AUTH", "none").env("FAKE_CLAUDE_PROBE_MS", "3000");
    let mut tui = Tui::spawn(c);
    tui.send(PROBE_REPLY);
    tui.send("\x03\x03");
    assert_eq!(tui.wait(), 1);
    assert!(f.sink_records().is_empty());
    assert!(tui.output().contains("\x1b]7501;state=blocked:kind=auth\x1b\\"));
}

#[test]
fn eof_ends_the_session_with_reason_other() {
    let f = Fixture::new();
    let server = Server::start(|_| (200, String::new()));
    let plugin = f.plugin(server.port, &["Stop", "SessionEnd"]);
    let mut c = f.cmd();
    c.args(["--plugin-dir", plugin.to_str().unwrap()]);
    let mut tui = Tui::spawn(c);
    tui.send("first\rsecond\r");
    tui.close_stdin();
    assert_eq!(tui.wait(), 0);
    let reqs = server.all();
    assert_eq!(events(&reqs), ["Stop", "Stop", "SessionEnd"], "the queued prompt runs before the exit");
    assert_eq!(reqs[2].body["reason"], "other");
}

#[test]
fn keys_newline_paste_interrupt_and_double_ctrl_c() {
    let f = Fixture::new();
    let server = Server::start(|_| (200, String::new()));
    let plugin = f.plugin(server.port, &["UserPromptSubmit", "MessageDisplay", "Stop", "SessionEnd"]);
    let mut c = f.cmd();
    c.args(["--plugin-dir", plugin.to_str().unwrap()]).env("FAKE_CLAUDE_STEP_MS", "150");
    let mut tui = Tui::spawn(c);
    // Ctrl+J inserts a newline; a bracketed paste is inserted as text; Enter submits.
    tui.send("line1\nline2 \x1b[200~p1\r\np2\x1b[201~\r");
    let reqs = server.wait_event("UserPromptSubmit");
    assert_eq!(reqs[position(&reqs, "UserPromptSubmit")].body["prompt"], "line1\nline2 p1\np2");
    // Esc interrupts the running turn: no Stop.
    server.wait_event("MessageDisplay");
    tui.send("\x1b");
    std::thread::sleep(Duration::from_millis(400));
    // Ctrl+C twice on an empty prompt exits.
    tui.send("\x03\x03");
    assert_eq!(tui.wait(), 0);
    let reqs = server.all();
    assert!(!reqs.iter().any(|r| r.event() == "Stop"), "{:?}", events(&reqs));
    assert_eq!(reqs.last().unwrap().event(), "SessionEnd");
    assert_eq!(reqs.last().unwrap().body["reason"], "prompt_input_exit");
    assert!(tui.output().contains("Interrupted by user"));
}

#[test]
fn flood_writes_at_roughly_the_requested_rate() {
    let f = Fixture::new();
    let started = Instant::now();
    let o = f.run(&["--flood", "4"], &[("FAKE_CLAUDE_FLOOD_SECONDS", "0.5")], "");
    let elapsed = started.elapsed();
    assert!(o.status.success());
    let n = o.stdout.len();
    assert!((1_000_000..3_500_000).contains(&n), "{n} bytes");
    assert!(elapsed < Duration::from_secs(5));
    assert!(String::from_utf8_lossy(&o.stdout[..200]).contains("\x1b["));
}
