//! Extensions at the process boundary (W3-02a): the MCP server presets and their control
//! requests (`mcp_status`, `mcp_toggle`, `mcp_reconnect`), `claude mcp login` and its
//! marker, the launch folder's `.mcp.json` and skills, `FAKE_CLAUDE_EXTENSIONS=rich`, and
//! the `mcpcall` scenario; W3-02b: `claude plugin list --json`, the `--settings`
//! extension keys, the flag layer and the reload requests. Each test runs the built binary with a hermetic environment and
//! a temporary `CLAUDE_CONFIG_DIR` and cwd.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Output, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

const BIN: &str = env!("CARGO_BIN_EXE_fake-claude");
const WAIT: Duration = Duration::from_secs(15);
const PASS_ENV: &[&str] =
    &["SystemRoot", "windir", "PATH", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "HOME", "SystemDrive", "ComSpec"];
const ARGS: &[&str] = &["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"];
/// Every secret value the `mixed` set's configs and errors carry.
const SECRETS: &[&str] = &[
    "fake-arg-secret-value",
    "fake-env-secret-value",
    "fake-url-secret-value",
    "fake-header-secret-value",
    "fake-broken-secret-value",
    "fake-proxy-secret",
    "fake-mcp-oauth-code-value",
];

struct Dirs {
    _tmp: tempfile::TempDir,
    cwd: PathBuf,
    config: PathBuf,
    log: PathBuf,
}

impl Dirs {
    fn new() -> Dirs {
        let tmp = tempfile::tempdir().unwrap();
        let cwd = tmp.path().join("project");
        let config = tmp.path().join("config");
        std::fs::create_dir_all(&cwd).unwrap();
        std::fs::create_dir_all(&config).unwrap();
        let log = tmp.path().join("fake.log");
        Dirs { _tmp: tmp, cwd, config, log }
    }

    fn cmd(&self, env: &[(&str, &str)]) -> Command {
        let mut c = Command::new(BIN);
        c.env_clear();
        for k in PASS_ENV {
            if let Some(v) = std::env::var_os(k) {
                c.env(k, v);
            }
        }
        c.env("CLAUDE_CONFIG_DIR", &self.config).env("FAKE_CLAUDE_LOG", &self.log).current_dir(&self.cwd);
        c.envs(env.iter().copied());
        c
    }

    /// `fake-claude mcp login <args>` on piped stdio (no console).
    fn mcp_login(&self, args: &[&str], env: &[(&str, &str)]) -> Output {
        let mut c = self.cmd(env);
        c.args(["mcp", "login"]).args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        c.output().unwrap()
    }

    /// `fake-claude <args>` on piped stdio.
    fn run(&self, args: &[&str], env: &[(&str, &str)]) -> Output {
        let mut c = self.cmd(env);
        c.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        c.output().unwrap()
    }

    /// Writes `settings` as a `--settings` file and returns its path.
    fn settings(&self, settings: &Value) -> String {
        let path = self.cwd.parent().unwrap().join("chat-settings.json");
        std::fs::write(&path, serde_json::to_string_pretty(settings).unwrap()).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn marker(&self, name: &str) -> PathBuf {
        self.config.join("fake-mcp-auth").join(name)
    }

    fn log_text(&self) -> String {
        std::fs::read_to_string(&self.log).unwrap_or_default()
    }

    fn log_events(&self, event: &str) -> Vec<Value> {
        self.log_text()
            .lines()
            .map(|l| serde_json::from_str::<Value>(l).unwrap())
            .filter(|v| v["event"] == event)
            .collect()
    }
}

/// A running structured chat: lines in, parsed frames out.
struct Chat {
    child: Child,
    stdin: Option<ChildStdin>,
    rx: Receiver<Value>,
    seen: Vec<Value>,
    next_id: u32,
}

impl Chat {
    fn start(dirs: &Dirs, env: &[(&str, &str)]) -> Chat {
        Chat::start_args(dirs, env, &[])
    }

    /// `start` with more command-line arguments after the structured-mode ones.
    fn start_args(dirs: &Dirs, env: &[(&str, &str)], extra: &[&str]) -> Chat {
        let mut c = dirs.cmd(env);
        c.args(ARGS).args(extra).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        let mut child = c.spawn().unwrap();
        let stdin = child.stdin.take();
        let stdout = child.stdout.take().unwrap();
        let (tx, rx) = channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                let v: Value = serde_json::from_str(&line).unwrap_or_else(|e| panic!("not JSON ({e}): {line}"));
                if tx.send(v).is_err() {
                    break;
                }
            }
        });
        Chat { child, stdin, rx, seen: Vec::new(), next_id: 0 }
    }

    fn send(&mut self, v: Value) {
        let stdin = self.stdin.as_mut().unwrap();
        writeln!(stdin, "{v}").unwrap();
        stdin.flush().unwrap();
    }

    fn user(&mut self, text: &str) {
        self.send(json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "text", "text": text }] }, "parent_tool_use_id": null, "origin": { "kind": "human" } }));
    }

    fn wait(&mut self, what: &str, pred: impl Fn(&Value) -> bool) -> Value {
        let deadline = Instant::now() + WAIT;
        loop {
            match self.rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                Ok(v) => {
                    self.seen.push(v.clone());
                    if pred(&v) {
                        return v;
                    }
                }
                Err(RecvTimeoutError::Timeout) => panic!("timed out waiting for {what}; seen: {:#?}", self.seen),
                Err(RecvTimeoutError::Disconnected) => panic!("stdout closed before {what}; seen: {:#?}", self.seen),
            }
        }
    }

    /// Sends a control request and returns the `response` wrapper of its answer.
    fn control(&mut self, request: Value) -> Value {
        self.next_id += 1;
        let id = format!("req-{}", self.next_id);
        self.send(json!({ "type": "control_request", "request_id": id, "request": request }));
        let r = self.wait("control_response", |v| v["type"] == "control_response" && v["response"]["request_id"] == id);
        r["response"].clone()
    }

    /// The `mcpServers` of a successful `mcp_status`.
    fn status(&mut self) -> Vec<Value> {
        let r = self.control(json!({ "subtype": "mcp_status" }));
        assert_eq!(r["subtype"], "success", "{r}");
        r["response"]["mcpServers"].as_array().unwrap().clone()
    }

    /// Sends a user message and returns its turn's frames, through the `result`.
    fn turn(&mut self, text: &str) -> Vec<Value> {
        let from = self.seen.len();
        self.user(text);
        self.wait("result", |v| v["type"] == "result");
        self.seen[from..].to_vec()
    }

    fn finish(mut self) {
        self.stdin = None;
        let deadline = Instant::now() + WAIT;
        while self.child.try_wait().unwrap().is_none() {
            assert!(Instant::now() < deadline, "fake-claude did not exit");
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}

impl Drop for Chat {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

fn server<'a>(servers: &'a [Value], name: &str) -> &'a Value {
    servers.iter().find(|s| s["name"] == name).unwrap_or_else(|| panic!("no {name} in {servers:#?}"))
}

fn status_of(servers: &[Value], name: &str) -> String {
    server(servers, name)["status"].as_str().unwrap().to_string()
}

fn init(frames: &[Value]) -> &Value {
    frames.iter().find(|v| v["type"] == "system" && v["subtype"] == "init").unwrap()
}

fn names(v: &Value) -> Vec<&str> {
    v.as_array().unwrap().iter().map(|x| x.as_str().unwrap_or_else(|| x["name"].as_str().unwrap())).collect()
}

#[test]
fn mcp_status_toggle_and_reconnect_on_the_mixed_set() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[("FAKE_CLAUDE_MCP", "mixed")]);
    let servers = chat.status();
    let got: Vec<(String, String)> = servers
        .iter()
        .map(|s| (s["name"].as_str().unwrap().to_string(), s["status"].as_str().unwrap().to_string()))
        .collect();
    let want = [
        ("issues", "connected"),
        ("plugin:issue-kit:tracker", "connected"),
        ("docs", "needs-auth"),
        ("broken", "failed"),
        ("claude.ai Calendar", "needs-auth"),
    ];
    assert_eq!(got, want.map(|(a, b)| (a.to_string(), b.to_string())));
    let issues = server(&servers, "issues");
    assert_eq!((issues["source"].as_str(), issues["scope"].as_str()), (Some("project"), Some("project")));
    assert_eq!(issues["serverInfo"], json!({ "name": "issues-server", "version": "1.4.0" }));
    assert_eq!(issues["config"]["args"], json!(["server.js", "--token", "fake-arg-secret-value"]));
    assert_eq!(names(&issues["tools"]), ["search_issues", "create_issue", "comment"]);
    assert_eq!(issues["tools"][0]["annotations"], json!({ "readOnly": true }));
    let tracker = server(&servers, "plugin:issue-kit:tracker");
    assert_eq!(tracker["source"], "plugin");
    assert_eq!(tracker["tools"][1]["_meta"]["ui"]["resourceUri"], "ui://tracker/link");
    let docs = server(&servers, "docs");
    assert_eq!((docs["config"]["type"].as_str(), docs["tools"].clone()), (Some("http"), json!([])));
    assert_eq!(docs["config"]["headers"]["X-Api-Key"], "fake-header-secret-value");
    let broken = server(&servers, "broken");
    assert!(broken["error"].as_str().unwrap().starts_with("Connection failed: spawn C:\\missing\\server.exe ENOENT"));
    assert_eq!(server(&servers, "claude.ai Calendar")["config"]["type"], "claudeai-proxy");

    // Turn off, check, the errors, turn on.
    let off = chat.control(json!({ "subtype": "mcp_toggle", "serverName": "issues", "enabled": false }));
    assert_eq!((off["subtype"].as_str(), off["response"].clone()), (Some("success"), json!({})));
    let servers = chat.status();
    assert_eq!(
        (status_of(&servers, "issues"), server(&servers, "issues")["tools"].clone()),
        ("disabled".into(), json!([]))
    );
    let unknown = chat.control(json!({ "subtype": "mcp_toggle", "serverName": "nope", "enabled": false }));
    assert_eq!(
        (unknown["subtype"].as_str(), unknown["error"].as_str()),
        (Some("error"), Some("Server not found: nope"))
    );
    let disabled = chat.control(json!({ "subtype": "mcp_reconnect", "serverName": "issues" }));
    assert_eq!(disabled["error"], "Server is disabled: issues");
    let on = chat.control(json!({ "subtype": "mcp_toggle", "serverName": "issues", "enabled": true }));
    assert_eq!(on["subtype"], "success");
    assert_eq!(status_of(&chat.status(), "issues"), "connected");
    let again = chat.control(json!({ "subtype": "mcp_reconnect", "serverName": "broken" }));
    assert_eq!(again["subtype"], "success");
    assert_eq!(status_of(&chat.status(), "broken"), "failed", "a failed server stays failed");

    // init lists every server with its source.
    let frames = chat.turn("hello");
    let init_servers = init(&frames)["mcp_servers"].as_array().unwrap().clone();
    assert_eq!(init_servers.len(), 5);
    assert_eq!(server(&init_servers, "docs"), &json!({ "name": "docs", "status": "needs-auth", "source": "user" }));
    chat.finish();

    // The log has the requests by name and count, never a value.
    let status = dirs.log_events("mcp_status");
    assert_eq!(status.len(), 4);
    assert_eq!((status[0]["servers"].as_u64(), status[0]["pending"].as_u64()), (Some(5), Some(0)));
    let toggles = dirs.log_events("mcp_toggle");
    assert_eq!((toggles[0]["server"].as_str(), toggles[0]["enabled"].as_bool()), (Some("issues"), Some(false)));
    let reconnects = dirs.log_events("mcp_reconnect");
    assert_eq!((reconnects[1]["server"].as_str(), reconnects[1]["status"].as_str()), (Some("broken"), Some("failed")));
    let log = dirs.log_text();
    for secret in SECRETS {
        assert!(!log.contains(secret), "{secret} in the log");
    }

    // FAKE_CLAUDE_MCP_STATUS=refuse: an error answer, and the chat goes on.
    let mut chat = Chat::start(&dirs, &[("FAKE_CLAUDE_MCP", "mixed"), ("FAKE_CLAUDE_MCP_STATUS", "refuse")]);
    let refused = chat.control(json!({ "subtype": "mcp_status" }));
    assert_eq!(refused["subtype"], "error");
    assert!(refused["error"].as_str().is_some_and(|e| !e.is_empty()));
    chat.turn("hello");
    chat.finish();
}

#[test]
fn mcp_login_records_the_sign_in_and_a_reconnect_connects() {
    let dirs = Dirs::new();
    let env = [("FAKE_CLAUDE_MCP", "mixed"), ("FAKE_CLAUDE_LOGIN_MS", "0")];
    let mut chat = Chat::start(&dirs, &env);
    assert_eq!(status_of(&chat.status(), "docs"), "needs-auth");

    let out = dirs.mcp_login(&["docs"], &env);
    assert_eq!(out.status.code(), Some(0), "{}", String::from_utf8_lossy(&out.stderr));
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(stdout.contains("Opening your browser to authorize docs..."), "{stdout}");
    assert!(stdout.contains("Authorization code: fake-mcp-oauth-code-value"), "{stdout}");
    assert!(stdout.contains("Authentication successful."), "{stdout}");
    assert_eq!(std::fs::read_to_string(dirs.marker("docs")).unwrap(), "signed-in");

    // The running chat learns of it only on a reconnect.
    assert_eq!(status_of(&chat.status(), "docs"), "needs-auth");
    let r = chat.control(json!({ "subtype": "mcp_reconnect", "serverName": "docs" }));
    assert_eq!((r["subtype"].as_str(), r["response"].clone()), (Some("success"), json!({})));
    let servers = chat.status();
    assert_eq!(status_of(&servers, "docs"), "connected");
    assert_eq!(names(&server(&servers, "docs")["tools"]), ["lookup"]);
    chat.finish();
    let login = dirs.log_events("mcp_login");
    assert_eq!(login[0]["name"], "docs");
    assert_eq!((login[0]["console"].as_bool(), login[0]["no_browser"].as_bool()), (Some(false), Some(false)));
    assert!(login[0]["cwd"].as_str().unwrap().ends_with("project"));
    let reconnect = dirs.log_events("mcp_reconnect");
    assert_eq!((reconnect[0]["server"].as_str(), reconnect[0]["status"].as_str()), (Some("docs"), Some("connected")));

    // A name with characters outside [A-Za-z0-9_-]; a later start reads the marker.
    let out = dirs.mcp_login(&["--no-browser", "claude.ai Calendar"], &env);
    assert_eq!(out.status.code(), Some(0));
    assert!(dirs.marker("claude_ai_Calendar").is_file());
    let mut chat = Chat::start(&dirs, &env);
    let servers = chat.status();
    assert_eq!(
        (status_of(&servers, "docs"), status_of(&servers, "claude.ai Calendar")),
        ("connected".into(), "connected".into())
    );
    chat.finish();
    assert!(!dirs.log_text().contains("fake-mcp-oauth-code-value"));
}

#[test]
fn mcp_login_refuses_without_a_console_an_unknown_name_or_a_stdio_server() {
    let dirs = Dirs::new();
    let env = [("FAKE_CLAUDE_MCP", "mixed"), ("FAKE_CLAUDE_LOGIN_MS", "0")];
    let tty = dirs.mcp_login(&["docs"], &[("FAKE_CLAUDE_MCP", "mixed"), ("FAKE_CLAUDE_LOGIN", "tty")]);
    assert_eq!(tty.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&tty.stderr).contains("an interactive terminal is required to authenticate"));
    let unknown = dirs.mcp_login(&["nope"], &env);
    assert_eq!(unknown.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&unknown.stderr).contains("No MCP server found with name: nope"));
    let stdio = dirs.mcp_login(&["issues"], &env);
    assert_eq!(stdio.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&stdio.stderr).contains("does not use OAuth"));
    // The default set has no OAuth server.
    let one = dirs.mcp_login(&["docs"], &[("FAKE_CLAUDE_LOGIN_MS", "0")]);
    assert_eq!(one.status.code(), Some(1));
    // A failed sign-in exits with its code and records nothing.
    let failed = dirs.mcp_login(
        &["docs"],
        &[("FAKE_CLAUDE_MCP", "mixed"), ("FAKE_CLAUDE_LOGIN_MS", "0"), ("FAKE_CLAUDE_MCP_LOGIN_EXIT", "3")],
    );
    assert_eq!(failed.status.code(), Some(3));
    assert!(!dirs.config.join("fake-mcp-auth").exists(), "no marker after a refusal or a failure");
    let help = dirs.mcp_login(&["--help"], &[]);
    assert_eq!(help.status.code(), Some(0));
    assert!(String::from_utf8_lossy(&help.stdout).starts_with("Usage: claude mcp login"));
    // `mcp list` is (W4-06); every other `mcp` command is not simulated.
    let list = dirs.cmd(&[]).args(["mcp", "list"]).stdin(Stdio::null()).output().unwrap();
    assert_eq!(list.status.code(), Some(0));
    assert!(String::from_utf8_lossy(&list.stdout).starts_with("Checking MCP server health..."));
    let get = dirs.cmd(&[]).args(["mcp", "get", "docs"]).stdin(Stdio::null()).output().unwrap();
    assert_eq!(get.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&get.stderr).contains("'mcp get' is not simulated"));
}

#[test]
fn pending_servers_the_project_file_and_project_skills() {
    let dirs = Dirs::new();
    std::fs::write(
        dirs.cwd.join(".mcp.json"),
        r#"{ "mcpServers": {
            "local-db": { "command": "db-server", "args": ["--port", "5432"], "env": { "DB_PASSWORD": "fake-project-secret" } },
            "remote": { "type": "http", "url": "https://remote.example.invalid/mcp" },
            "issues": { "command": "shadowed" }
        } }"#,
    )
    .unwrap();
    for skill in ["deploy", "audit"] {
        let dir = dirs.cwd.join(".claude").join("skills").join(skill);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("SKILL.md"), "---\nname: x\n---\n").unwrap();
    }
    std::fs::create_dir_all(dirs.cwd.join(".claude").join("skills").join("empty")).unwrap();

    // Never settles: three preset servers and both project servers stay pending.
    let mut chat = Chat::start(&dirs, &[("FAKE_CLAUDE_MCP", "pending"), ("FAKE_CLAUDE_MCP_CONNECT_MS", "never")]);
    let frames = chat.turn("hello");
    let i = init(&frames);
    let listed: Vec<(&str, &str, &str)> = i["mcp_servers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| (s["name"].as_str().unwrap(), s["status"].as_str().unwrap(), s["source"].as_str().unwrap()))
        .collect();
    assert_eq!(
        listed,
        [
            ("issues", "pending", "project"),
            ("plugin:issue-kit:tracker", "pending", "plugin"),
            ("docs", "pending", "user"),
            ("broken", "failed", "local"),
            ("claude.ai Calendar", "needs-auth", "claudeai"),
            ("local-db", "pending", "project"),
            ("remote", "pending", "project"),
        ]
    );
    assert_eq!(names(&i["skills"]), ["audit", "deploy"]);
    let servers = chat.status();
    let db = server(&servers, "local-db");
    assert_eq!(db["config"]["env"]["DB_PASSWORD"], "fake-project-secret", "config echoes the file");
    assert_eq!((db["scope"].as_str(), db["tools"].clone()), (Some("project"), json!([])));
    assert!(server(&servers, "issues").get("error").is_none());
    // A reconnect ends the pending phase.
    chat.control(json!({ "subtype": "mcp_reconnect", "serverName": "local-db" }));
    assert_eq!(names(&server(&chat.status(), "local-db")["tools"]), ["ping"]);
    chat.finish();
    assert_eq!(dirs.log_events("mcp_status")[0]["pending"], 5);

    // Settled at once, to failed: the stdio servers that were pending fail.
    let mut chat = Chat::start(
        &dirs,
        &[("FAKE_CLAUDE_MCP", "pending"), ("FAKE_CLAUDE_MCP_CONNECT_MS", "0"), ("FAKE_CLAUDE_MCP_SETTLE", "failed")],
    );
    let servers = chat.status();
    let issues = server(&servers, "issues");
    assert_eq!((issues["status"].as_str(), issues["error"].as_str()), (Some("failed"), Some("Connection closed")));
    assert_eq!(status_of(&servers, "plugin:issue-kit:tracker"), "failed");
    assert_eq!(status_of(&servers, "local-db"), "failed");
    assert_eq!(status_of(&servers, "docs"), "needs-auth");
    assert_eq!(status_of(&servers, "remote"), "needs-auth");
    chat.finish();

    // Signed in to the project's HTTP server: connected once settled.
    let out = dirs.mcp_login(&["remote"], &[("FAKE_CLAUDE_LOGIN_MS", "0")]);
    assert_eq!(out.status.code(), Some(0), "{}", String::from_utf8_lossy(&out.stderr));
    let mut chat = Chat::start(&dirs, &[("FAKE_CLAUDE_MCP_CONNECT_MS", "0")]);
    let servers = chat.status();
    assert_eq!(
        (status_of(&servers, "fake-mcp"), status_of(&servers, "remote")),
        ("connected".into(), "connected".into())
    );
    chat.finish();
}

#[test]
fn rich_extensions_in_init_and_initialize() {
    let dirs = Dirs::new();
    // Plain: the default lists.
    let mut chat = Chat::start(&dirs, &[]);
    let r = chat.control(json!({ "subtype": "initialize" }));
    let commands = r["response"]["commands"].as_array().unwrap().len();
    let frames = chat.turn("hello");
    let i = init(&frames);
    assert_eq!(i["mcp_servers"], json!([{ "name": "fake-mcp", "status": "connected", "source": "user" }]));
    assert_eq!(i["skills"], json!([]));
    assert_eq!(i["plugins"], json!([]));
    assert!(i.get("plugin_errors").is_none());
    assert_eq!(names(&i["terminal_slash_commands"]), ["config", "login", "theme", "vim"]);
    assert_eq!(names(&i["agents"]), ["general-purpose", "Explore", "Plan"]);
    chat.finish();

    let mut chat = Chat::start(&dirs, &[("FAKE_CLAUDE_EXTENSIONS", "rich")]);
    let r = chat.control(json!({ "subtype": "initialize" }));
    let resp = &r["response"];
    let rich: Vec<&Value> = resp["commands"].as_array().unwrap()[commands..].iter().collect();
    assert_eq!(
        rich.iter().map(|c| c["name"].as_str().unwrap()).collect::<Vec<_>>(),
        ["release-notes", "issue-kit:triage", "mcp__issues__summarize", "anthropic-skills:pdf"]
    );
    assert_eq!(rich[0]["argumentHint"], "[version]");
    assert!(rich[3].get("argumentHint").is_none());
    let agents = resp["agents"].as_array().unwrap();
    assert!(agents.iter().any(|a| a["name"] == "issue-kit:triager" && a["model"] == "sonnet"));
    assert!(agents.iter().any(|a| a["name"] == "reviewer" && a.get("model").is_none()));
    assert!(names(&resp["available_output_styles"]).contains(&"issue-kit:Terse"));

    let frames = chat.turn("hello");
    let i = init(&frames);
    assert_eq!(names(&i["skills"]), ["release-notes", "triage", "issue-kit:triage-plus", "pr-summary"]);
    let market = dirs.config.join("plugins").join("cache").join("market");
    assert_eq!(
        i["plugins"],
        json!([
            { "name": "issue-kit", "source": "issue-kit@market", "path": market.join("issue-kit").join("1.2.0").to_string_lossy() },
            { "name": "ship", "source": "ship@market", "path": market.join("ship").join("0.9.0").to_string_lossy() }
        ])
    );
    let errors = i["plugin_errors"].as_array().unwrap();
    assert_eq!(errors.len(), 1);
    assert_eq!((errors[0]["plugin"].as_str(), errors[0]["type"].as_str()), (Some("broken-kit"), Some("hooks-invalid")));
    assert!(errors[0]["message"].as_str().unwrap().contains("Unexpected token"));
    let path = market.join("broken-kit").join("0.3.0").join("hooks").join("hooks.json");
    assert_eq!(errors[0]["path"], json!(path.to_string_lossy()));
    assert_eq!(names(&i["agents"]), ["general-purpose", "Explore", "Plan", "issue-kit:triager", "reviewer"]);
    let slash = names(&i["slash_commands"]);
    assert!(slash.ends_with(&["release-notes", "issue-kit:triage", "mcp__issues__summarize", "anthropic-skills:pdf"]));
    chat.finish();
}

#[test]
fn mcpcall_uses_the_tracker_only_when_it_is_connected() {
    fn call(frames: &[Value]) -> (Value, Value) {
        let tool_use = frames
            .iter()
            .find(|v| v["type"] == "assistant" && v["message"]["content"][0]["type"] == "tool_use")
            .unwrap()["message"]["content"][0]
            .clone();
        let id = tool_use["id"].clone();
        let result = frames
            .iter()
            .find(|v| v["type"] == "user" && v["message"]["content"][0]["tool_use_id"] == id)
            .unwrap()
            .clone();
        (tool_use, result)
    }
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[("FAKE_CLAUDE_MCP", "mixed")]);
    let frames = chat.turn("mcpcall");
    let (tool_use, result) = call(&frames);
    assert_eq!(tool_use["name"], "mcp__plugin_issue-kit_tracker__search");
    assert_eq!(tool_use["input"], json!({ "query": "bridge" }));
    let block = &result["message"]["content"][0];
    assert_eq!((block["is_error"].as_bool(), block["content"][0]["text"].as_str()), (Some(false), Some("2 results")));
    assert_eq!(result["tool_use_result"]["content"][0]["text"], "2 results");
    assert!(frames.last().unwrap()["result"].as_str().unwrap().contains("2 results"));

    // Turned off: the tool is gone.
    chat.control(json!({ "subtype": "mcp_toggle", "serverName": "plugin:issue-kit:tracker", "enabled": false }));
    let (_, result) = call(&chat.turn("mcpcall"));
    let block = &result["message"]["content"][0];
    assert_eq!(block["is_error"], true);
    assert_eq!(block["content"], "No such tool available: mcp__plugin_issue-kit_tracker__search");
    assert!(result.get("tool_use_result").is_none());
    chat.finish();

    // The default set has no tracker.
    let mut chat = Chat::start(&dirs, &[]);
    let (_, result) = call(&chat.turn("mcpcall"));
    assert_eq!(result["message"]["content"][0]["is_error"], true);
    chat.finish();
}

/// The fake secret of `issue-kit`'s MCP server in `plugin list --json`.
const PLUGIN_SECRET: &str = "fake-plugin-secret-7f3a";

/// The `tool_use` block of the turn's first call of `tool`.
fn tool_use<'a>(frames: &'a [Value], tool: &str) -> &'a Value {
    frames
        .iter()
        .filter(|v| v["type"] == "assistant")
        .map(|v| &v["message"]["content"][0])
        .find(|b| b["type"] == "tool_use" && b["name"] == tool)
        .unwrap_or_else(|| panic!("no {tool} call in {frames:#?}"))
}

fn sorted(v: &Value) -> Vec<String> {
    let mut out: Vec<String> = names(v).into_iter().map(str::to_string).collect();
    out.sort();
    out
}

#[test]
fn plugin_list_prints_the_installs_and_never_logs_the_secret() {
    let dirs = Dirs::new();
    let rich = [("FAKE_CLAUDE_EXTENSIONS", "rich")];
    let out = dirs.run(&["plugin", "list", "--json"], &rich);
    assert_eq!(out.status.code(), Some(0));
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(text.lines().count() > 4, "pretty-printed: {text}");
    let list: Value = serde_json::from_str(&text).unwrap();
    let rows = list.as_array().unwrap();
    let ids: Vec<&str> = rows.iter().map(|r| r["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["issue-kit@market", "ship@market", "lint-kit@market", "broken-kit@market"]);
    let market = dirs.config.join("plugins").join("cache").join("market");
    assert_eq!(rows[0]["installPath"], json!(market.join("issue-kit").join("1.2.0").to_string_lossy()));
    assert_eq!(rows[0]["mcpServers"]["tracker"]["env"]["ISSUE_KIT_TOKEN"], PLUGIN_SECRET);
    assert_eq!((rows[1]["version"].as_str(), rows[1]["enabled"].as_bool()), (Some("0.9.0"), Some(true)));
    assert_eq!((rows[2]["scope"].as_str(), rows[2]["enabled"].as_bool()), (Some("user"), Some(false)));
    assert_eq!(rows[3]["scope"], "project");
    assert!(rows[3]["projectPath"].as_str().unwrap().ends_with("project"));
    assert_eq!(rows[3]["errors"], json!(["hooks/hooks.json: Unexpected token } in JSON at position 41"]));

    let plain = dirs.run(&["plugins", "list", "--json"], &[]);
    assert_eq!((plain.status.code(), serde_json::from_slice::<Value>(&plain.stdout).unwrap()), (Some(0), json!([])));
    let human = dirs.run(&["plugin", "list"], &rich);
    let text = String::from_utf8(human.stdout).unwrap();
    assert_eq!(text.lines().collect::<Vec<_>>(), ids);

    let refused = dirs.run(&["plugin", "list", "--json"], &[rich[0], ("FAKE_CLAUDE_PLUGIN_LIST", "refuse")]);
    assert_eq!(refused.status.code(), Some(1));
    assert!(refused.stdout.is_empty() && !refused.stderr.is_empty());
    let garbage = dirs.run(&["plugin", "list", "--json"], &[rich[0], ("FAKE_CLAUDE_PLUGIN_LIST", "garbage")]);
    assert_eq!(garbage.status.code(), Some(0));
    assert!(serde_json::from_slice::<Value>(&garbage.stdout).is_err());

    let lists = dirs.log_events("plugin_list");
    assert_eq!(lists.len(), 5);
    assert_eq!((lists[0]["count"].as_u64(), lists[0]["json"].as_bool()), (Some(4), Some(true)));
    assert_eq!((lists[1]["count"].as_u64(), lists[2]["json"].as_bool()), (Some(0), Some(false)));
    assert!(!dirs.log_text().contains(PLUGIN_SECRET), "the secret never reaches the log");
}

#[test]
fn settings_choices_shape_init_initialize_and_the_mcp_set() {
    let dirs = Dirs::new();
    let settings = dirs.settings(&json!({
        "enabledPlugins": {
            "issue-kit@market": false, "lint-kit@market": true, "monolith-bridge@inline": true, "elsewhere@other": true
        },
        "skillOverrides": { "triage": "off", "release-notes": "off", "pr-summary": "name-only", "lint-kit:lint": "sometimes" },
        "outputStyle": "Explanatory",
        "deniedMcpServers": [{ "serverName": "docs" }],
        "disabledMcpjsonServers": ["issues"],
        "disableClaudeAiConnectors": true,
        "permissions": { "deny": ["Agent(reviewer)"] }
    }));
    let env = [("FAKE_CLAUDE_EXTENSIONS", "rich"), ("FAKE_CLAUDE_MCP", "mixed")];
    let mut chat = Chat::start_args(&dirs, &env, &["--settings", &settings]);
    let r = chat.control(json!({ "subtype": "initialize" }));
    let resp = &r["response"];
    // issue-kit:triage goes with its plugin, release-notes with its skill.
    assert_eq!(
        names(&resp["commands"]),
        ["clear", "compact", "review", "mcp__issues__summarize", "anthropic-skills:pdf"]
    );
    assert_eq!(names(&resp["agents"]), ["general-purpose", "Explore", "Plan"]);
    assert_eq!(resp["output_style"], "Explanatory");
    assert_eq!(names(&resp["available_output_styles"]), ["default", "Explanatory", "Learning"]);
    // issues (a project server), the plugin's tracker, docs (denied) and the connector are out.
    assert_eq!(names(&json!(chat.status())), ["broken"]);
    let off = chat.control(json!({ "subtype": "mcp_toggle", "serverName": "docs", "enabled": true }));
    assert_eq!(off["error"], "Server not found: docs");

    let frames = chat.turn("hello");
    let i = init(&frames);
    assert_eq!(names(&i["skills"]), ["pr-summary", "lint-kit:lint"]);
    let market = dirs.config.join("plugins").join("cache").join("market");
    assert_eq!(
        i["plugins"],
        json!([
            { "name": "ship", "source": "ship@market", "path": market.join("ship").join("0.9.0").to_string_lossy() },
            { "name": "lint-kit", "source": "lint-kit@market", "path": market.join("lint-kit").join("2.0.1").to_string_lossy() }
        ])
    );
    assert_eq!(names(&i["agents"]), ["general-purpose", "Explore", "Plan"]);
    assert_eq!(
        names(&i["slash_commands"]),
        ["clear", "compact", "context", "cost", "mcp__issues__summarize", "anthropic-skills:pdf"]
    );
    assert_eq!(i["output_style"], "Explanatory");
    assert_eq!(names(&i["mcp_servers"]), ["broken"]);
    assert_eq!(i["plugin_errors"][0]["plugin"], "broken-kit", "still enabled, still failing");
    // The plugin's agent and skill are gone: the scenarios use the built-in ones.
    let frames = chat.turn("agent skill");
    assert_eq!(tool_use(&frames, "Agent")["input"]["subagent_type"], "Explore");
    assert_eq!(tool_use(&frames, "Skill")["input"]["skill"], "review");
    chat.finish();

    let ext = dirs.log_events("extension_settings");
    assert_eq!(ext.len(), 1);
    assert_eq!(ext[0]["plugins_off"], json!(["issue-kit@market"]));
    assert_eq!(sorted(&ext[0]["plugins_on"]), ["elsewhere@other", "lint-kit@market", "monolith-bridge@inline"]);
    let counts = ["skills_off", "denied_servers", "disabled_mcpjson", "agents_denied"].map(|k| ext[0][k].as_u64());
    assert_eq!(counts, [Some(2), Some(1), Some(1), Some(1)]);
    assert_eq!((ext[0]["output_style"].as_bool(), ext[0]["connectors_off"].as_bool()), (Some(true), Some(true)));
    let fetch = dirs.log_events("plugin_fetch");
    assert_eq!(fetch.len(), 1, "only the id that is not installed and not inline");
    assert_eq!(fetch[0]["id"], "elsewhere@other");
    assert_eq!(dirs.log_events("skill_override_ignored")[0]["name"], "lint-kit:lint");
    assert_eq!(dirs.log_events("mcp_servers")[0]["names"], json!(["broken"]));

    // Without settings: lint-kit stays off, and no plugin is fetched.
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &env);
    let i = chat.turn("hello");
    let i = init(&i);
    assert_eq!(names(&i["plugins"]), ["issue-kit", "ship"]);
    assert!(!names(&i["skills"]).contains(&"lint-kit:lint"));
    assert!(names(&i["mcp_servers"]).contains(&"plugin:issue-kit:tracker"));
    chat.finish();
    assert!(dirs.log_events("plugin_fetch").is_empty());
    assert_eq!(dirs.log_events("extension_settings")[0]["plugins_on"], json!([]));
}

#[test]
fn reload_plugins_holds_a_changed_set_after_a_turn_and_applies_it_otherwise() {
    let dirs = Dirs::new();
    let env = [("FAKE_CLAUDE_EXTENSIONS", "rich"), ("FAKE_CLAUDE_MCP", "mixed")];
    let mut chat = Chat::start(&dirs, &env);
    let flags = |chat: &mut Chat, settings: Value| {
        let r = chat.control(json!({ "subtype": "apply_flag_settings", "settings": settings }));
        assert_eq!(r["subtype"], "success");
        assert!(r.get("response").is_none(), "V1: a success without a response");
    };
    let reload = |chat: &mut Chat, request: Value| {
        let r = chat.control(request);
        assert_eq!(r["subtype"], "success", "{r}");
        r["response"].clone()
    };
    // The flag layer alone changes nothing until a reload.
    flags(&mut chat, json!({ "enabledPlugins": { "issue-kit@market": false } }));
    assert!(names(&json!(chat.status())).contains(&"plugin:issue-kit:tracker"));
    // Before the first turn the hold does not hold (auto): applied.
    let resp =
        reload(&mut chat, json!({ "subtype": "reload_plugins", "hold_on_cache_impact": true, "refuse_if_busy": true }));
    assert_eq!(resp["held"], false);
    assert!(resp.get("cache_impact").is_none());
    let market = dirs.config.join("plugins").join("cache").join("market");
    assert_eq!(
        resp["plugins"],
        json!([{ "name": "ship", "source": "ship@market", "path": market.join("ship").join("0.9.0").to_string_lossy(), "version": "0.9.0" }])
    );
    assert_eq!(resp["error_count"], 1);
    assert!(!names(&resp["commands"]).contains(&"issue-kit:triage"));
    assert!(!names(&resp["agents"]).contains(&"issue-kit:triager"));
    assert!(!names(&resp["mcpServers"]).contains(&"plugin:issue-kit:tracker"));
    let frames = chat.turn("hello");
    let i = init(&frames);
    assert_eq!(names(&i["plugins"]), ["ship"]);
    assert!(!names(&i["skills"]).contains(&"issue-kit:triage-plus"));
    assert!(!names(&i["mcp_servers"]).contains(&"plugin:issue-kit:tracker"));

    // After a turn a changed set is held: nothing changes, the answer names the impact.
    flags(&mut chat, json!({ "enabledPlugins": { "issue-kit@market": true, "lint-kit@market": true } }));
    let resp = reload(&mut chat, json!({ "subtype": "reload_plugins", "hold_on_cache_impact": true }));
    assert_eq!(resp["held"], true);
    assert_eq!(
        resp["cache_impact"],
        json!({ "mcp_servers_added": ["plugin:issue-kit:tracker"], "mcp_servers_removed": [], "lsp_tool_change": null })
    );
    assert_eq!(names(&resp["plugins"]), ["ship"], "the loaded set");
    assert_eq!(names(&init(&chat.turn("hello"))["plugins"]), ["ship"]);
    // Without the hold it applies (no `held`).
    let resp = reload(&mut chat, json!({ "subtype": "reload_plugins" }));
    assert!(resp.get("held").is_none() && resp.get("cache_impact").is_none(), "{resp}");
    assert_eq!(names(&resp["plugins"]), ["issue-kit", "ship", "lint-kit"]);
    assert!(names(&resp["mcpServers"]).contains(&"plugin:issue-kit:tracker"));
    let frames = chat.turn("hello");
    let i = init(&frames);
    assert_eq!(names(&i["plugins"]), ["issue-kit", "ship", "lint-kit"]);
    assert!(names(&i["skills"]).contains(&"lint-kit:lint") && names(&i["skills"]).contains(&"issue-kit:triage-plus"));
    assert!(names(&i["mcp_servers"]).contains(&"plugin:issue-kit:tracker"));
    // The same set with the hold: nothing to hold.
    let resp = reload(&mut chat, json!({ "subtype": "reload_plugins", "hold_on_cache_impact": true }));
    assert_eq!(resp["held"], false);

    // skillOverrides apply from the next turn; the skill and style reloads answer.
    flags(
        &mut chat,
        json!({ "skillOverrides": { "release-notes": "off", "triage": "user-invocable-only" }, "outputStyle": "Learning" }),
    );
    let resp = reload(&mut chat, json!({ "subtype": "reload_skills" }));
    let commands = names(&resp["commands"]);
    assert!(!commands.contains(&"release-notes") && commands.contains(&"issue-kit:triage"), "{commands:?}");
    let resp = reload(&mut chat, json!({ "subtype": "reload_output_styles" }));
    assert_eq!(resp["output_style"], "Learning");
    assert_eq!(names(&resp["available_output_styles"]), ["default", "Explanatory", "Learning", "issue-kit:Terse"]);
    let frames = chat.turn("hello");
    let i = init(&frames);
    assert!(!names(&i["skills"]).contains(&"release-notes") && names(&i["skills"]).contains(&"triage"));
    assert!(!names(&i["slash_commands"]).contains(&"release-notes"));
    assert_eq!(i["output_style"], "Learning");
    chat.finish();

    let reloads = dirs.log_events("reload_plugins");
    assert_eq!(reloads.len(), 4);
    let row = |r: &Value| (r["hold"].as_bool(), r["held"].as_bool(), r["plugins"].as_u64());
    assert_eq!(row(&reloads[0]), (Some(true), Some(false), Some(1)));
    assert_eq!(row(&reloads[1]), (Some(true), Some(true), Some(1)));
    assert_eq!(row(&reloads[2]), (Some(false), Some(false), Some(3)));
    assert!(dirs.log_events("plugin_fetch").is_empty());
    assert_eq!(dirs.log_events("reload_skills").len(), 1);
    assert_eq!(dirs.log_events("reload_output_styles").len(), 1);

    // FAKE_CLAUDE_RELOAD_HOLD=always holds before the first turn too.
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[env[0], ("FAKE_CLAUDE_RELOAD_HOLD", "always")]);
    flags(&mut chat, json!({ "enabledPlugins": { "ship@market": false } }));
    let resp = reload(&mut chat, json!({ "subtype": "reload_plugins", "hold_on_cache_impact": true }));
    assert_eq!(resp["held"], true);
    assert_eq!(resp["cache_impact"]["mcp_servers_removed"], json!([]), "ship has no MCP server");
    chat.finish();

    // never: always applied; `refuse_if_busy` during a turn is refused.
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[env[0], ("FAKE_CLAUDE_RELOAD_HOLD", "never")]);
    chat.turn("hello");
    flags(&mut chat, json!({ "enabledPlugins": { "ship@market": false } }));
    let resp = reload(&mut chat, json!({ "subtype": "reload_plugins", "hold_on_cache_impact": true }));
    assert_eq!((resp["held"].as_bool(), names(&resp["plugins"])), (Some(false), vec!["issue-kit"]));
    chat.user("slow");
    chat.wait("requesting", |v| v["type"] == "system" && v["subtype"] == "status" && v["status"] == "requesting");
    let busy = chat.control(json!({ "subtype": "reload_plugins", "refuse_if_busy": true }));
    assert_eq!(busy["subtype"], "error");
    chat.wait("result", |v| v["type"] == "result");
    chat.finish();
    assert_eq!(dirs.log_events("reload_plugins")[1]["refused"], true);
}

#[test]
fn settings_not_in_effect_names_the_file_only_for_a_present_key() {
    let notice = |frames: &[Value]| {
        frames.iter().find(|v| v["subtype"] == "informational" && v["tag"] == "settings_not_in_effect").cloned()
    };
    let dirs = Dirs::new();
    let settings = dirs.settings(&json!({ "skillOverrides": { "triage": "off" } }));
    let env = [("FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT", "key:skillOverrides")];
    let mut chat = Chat::start_args(&dirs, &env, &["--settings", &settings]);
    let n = notice(&chat.turn("hello")).expect("the notice");
    assert!(n["content"].as_str().unwrap().contains(&settings), "{n}");
    assert!(notice(&chat.turn("hello")).is_none(), "once per process");
    chat.finish();
    let env = [("FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT", "key:enabledPlugins")];
    let mut chat = Chat::start_args(&dirs, &env, &["--settings", &settings]);
    assert!(notice(&chat.turn("hello")).is_none(), "the key is absent");
    chat.finish();
}
