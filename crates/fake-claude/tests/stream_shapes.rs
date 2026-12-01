//! The structured mode's default frames follow Claude Code 2.1.330: one test per shape on
//! the frames the built binary writes, each also
//! checking the knob that keeps the fake's earlier shape. The chat runs on piped stdio
//! with a hermetic environment and a temporary `CLAUDE_CONFIG_DIR`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

const BIN: &str = env!("CARGO_BIN_EXE_fake-claude");
const WAIT: Duration = Duration::from_secs(15);
const PASS_ENV: &[&str] =
    &["SystemRoot", "windir", "PATH", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "HOME", "SystemDrive", "ComSpec"];
const ARGS: &[&str] = &[
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--permission-prompt-tool",
    "stdio",
];
const UUID_A: &str = "0b5e6c1e-1111-4aaa-8aaa-000000000001";
const UUID_B: &str = "0b5e6c1e-2222-4bbb-8bbb-000000000002";
const SESSION: &str = "7d0c7a52-3c1e-4d55-9a0e-5b8f3c2a1d00";

struct Dirs {
    _tmp: tempfile::TempDir,
    cwd: PathBuf,
    config: PathBuf,
}

impl Dirs {
    fn new() -> Dirs {
        let tmp = tempfile::tempdir().unwrap();
        // The fake reports its working folder as the system gives it: on macOS the temporary
        // folder's real path (/private/var/…, not the /var/… link).
        #[cfg(unix)]
        let root = tmp.path().canonicalize().unwrap();
        #[cfg(not(unix))]
        let root = tmp.path().to_path_buf();
        let cwd = root.join("project");
        let config = root.join("config");
        std::fs::create_dir_all(&cwd).unwrap();
        std::fs::create_dir_all(&config).unwrap();
        Dirs { _tmp: tmp, cwd, config }
    }

    fn transcripts(&self) -> Vec<PathBuf> {
        fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
            for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(&p, out);
                } else if p.extension().is_some_and(|x| x == "jsonl") {
                    out.push(p);
                }
            }
        }
        let mut out = Vec::new();
        walk(&self.config.join("projects"), &mut out);
        out
    }
}

/// A running structured chat: lines in, parsed frames out.
struct Chat {
    child: Child,
    stdin: Option<ChildStdin>,
    rx: Receiver<Value>,
    seen: Vec<Value>,
}

impl Chat {
    fn start(dirs: &Dirs, extra: &[&str], env: &[(&str, &str)]) -> Chat {
        let mut c = Command::new(BIN);
        c.env_clear();
        for k in PASS_ENV {
            if let Some(v) = std::env::var_os(k) {
                c.env(k, v);
            }
        }
        c.env("CLAUDE_CONFIG_DIR", &dirs.config).current_dir(&dirs.cwd);
        c.args(ARGS).args(extra).envs(env.iter().copied());
        c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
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
        Chat { child, stdin, rx, seen: Vec::new() }
    }

    fn send(&mut self, v: Value) {
        let stdin = self.stdin.as_mut().unwrap();
        writeln!(stdin, "{v}").unwrap();
        stdin.flush().unwrap();
    }

    /// A user message as Monolith sends it (`origin` human), with an optional `uuid`.
    fn user(&mut self, text: &str, uuid: Option<&str>) {
        let mut v = json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "text", "text": text }] }, "parent_tool_use_id": null, "origin": { "kind": "human" } });
        if let Some(u) = uuid {
            v["uuid"] = json!(u);
        }
        self.send(v);
    }

    fn control(&mut self, id: &str, request: Value) {
        self.send(json!({ "type": "control_request", "request_id": id, "request": request }));
    }

    /// Waits for the next frame matching `pred` (every frame read is kept in `seen`).
    fn wait(&mut self, what: &str, pred: impl Fn(&Value) -> bool) -> Value {
        let deadline = Instant::now() + WAIT;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match self.rx.recv_timeout(left) {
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

    fn result(&mut self) -> Value {
        self.wait("result", |v| v["type"] == "result")
    }

    fn reply(&mut self, id: &str) -> Value {
        let id = id.to_string();
        self.wait("control_response", move |v| v["type"] == "control_response" && v["response"]["request_id"] == id)
    }

    /// Closes stdin, waits for the exit and returns every frame.
    fn finish(mut self) -> Vec<Value> {
        self.stdin = None;
        let deadline = Instant::now() + WAIT;
        while self.child.try_wait().unwrap().is_none() {
            assert!(Instant::now() < deadline, "fake-claude did not exit");
            std::thread::sleep(Duration::from_millis(10));
        }
        while let Ok(v) = self.rx.recv_timeout(Duration::from_millis(500)) {
            self.seen.push(v);
        }
        std::mem::take(&mut self.seen)
    }
}

impl Drop for Chat {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

fn is(v: &Value, kind: &str, subtype: Option<&str>) -> bool {
    v["type"] == kind && subtype.is_none_or(|s| v["subtype"] == s)
}

fn stream_event<'a>(v: &'a Value, kind: &str) -> Option<&'a Value> {
    (v["type"] == "stream_event" && v["event"]["type"] == kind).then_some(&v["event"])
}

fn count(frames: &[Value], pred: impl Fn(&Value) -> bool) -> usize {
    frames.iter().filter(|v| pred(v)).count()
}

fn position(frames: &[Value], what: &str, pred: impl Fn(&Value) -> bool) -> usize {
    frames.iter().position(pred).unwrap_or_else(|| panic!("no {what} in {frames:#?}"))
}

/// The `hookrun`, `hookflood`, `hookfails` and `hookidle` scenarios, with and without the flag.
#[test]
fn hook_scenarios_follow_the_flag() {
    let dirs = Dirs::new();
    let hooks = |v: &Value| v["subtype"].as_str().is_some_and(|s| s.starts_with("hook_"));
    let mut chat = Chat::start(&dirs, &["--include-hook-events"], &[]);
    chat.user("hookrun please", Some(UUID_A));
    chat.result();
    let runs: Vec<Value> = chat.seen.iter().filter(|v| is(v, "system", Some("hook_response"))).cloned().collect();
    let ends: Vec<(&str, &str, Option<i64>)> = runs
        .iter()
        .map(|v| {
            (
                v["hook_name"].as_str().unwrap(),
                v["outcome"].as_str().unwrap(),
                v.get("exit_code").and_then(Value::as_i64),
            )
        })
        .collect();
    assert_eq!(
        ends,
        [
            ("PreToolUse:Write", "success", Some(0)),
            ("PreToolUse:Bash", "error", Some(2)),
            ("PostToolUse:Write", "error", Some(1)),
            ("UserPromptSubmit", "cancelled", None),
            ("PostToolUse:Edit", "success", Some(0)),
            ("PostToolUse:Edit", "success", Some(0)),
        ]
    );
    assert_eq!(chat.seen.iter().filter(|v| is(v, "system", Some("hook_started"))).count(), runs.len());
    assert!(runs.iter().all(|v| v["output"].as_str().unwrap().contains("fake-hook-output")));
    // The pair ends in the other order than it started.
    assert_eq!((&runs[4]["hook_id"], &runs[5]["hook_id"]), (&json!("hook-b"), &json!("hook-a")));
    chat.user("hookflood then hookfails", Some(UUID_B));
    chat.result();
    let fails = chat.seen.iter().filter(|v| v["hook_id"].as_str().is_some_and(|i| i.starts_with("fail-"))).count();
    assert_eq!(fails, 2 * 1200);

    // Runs of an idle chat, after its turn.
    chat.user("hookidle please", None);
    chat.result();
    for _ in 0..2 {
        let frame = chat.wait("an idle hook", |v| v["hook_event"] == "FileChanged");
        assert_eq!(frame["subtype"], "hook_started");
        let id = frame["hook_id"].clone();
        for next in ["hook_progress", "hook_response"] {
            let frame = chat.wait(next, |v| v["hook_event"] == "FileChanged");
            assert_eq!((&frame["subtype"], &frame["hook_id"]), (&json!(next), &id));
            assert!(frame["output"].as_str().unwrap().contains("fake-hook-output"));
        }
    }
    chat.finish();

    let mut off = Chat::start(&dirs, &[], &[]);
    off.user("hookrun hookflood hookidle", None);
    off.result();
    assert_eq!(count(&off.finish(), hooks), 0);
}

#[test]
fn f1_init_follows_every_user_message() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.control("init-1", json!({ "subtype": "initialize" }));
    chat.reply("init-1");
    chat.user("hello", Some(UUID_A));
    chat.result();
    chat.user("again", Some(UUID_B));
    chat.result();
    let frames = chat.finish();
    let reply = position(&frames, "initialize reply", |v| v["type"] == "control_response");
    let inits: Vec<usize> = (0..frames.len()).filter(|&i| is(&frames[i], "system", Some("init"))).collect();
    assert_eq!(inits.len(), 2, "one init per user message");
    assert!(reply < inits[0], "nothing before the first message but the initialize reply");
    let first_result = position(&frames, "result", |v| v["type"] == "result");
    assert!(inits[0] < first_result && first_result < inits[1]);
    assert_eq!(frames[inits[0]]["capabilities"].as_array().unwrap().len(), 23);
    assert!(frames[inits[0]].get("effort").is_none(), "no effort in -p init (S2)");

    // FAKE_CLAUDE_STREAM_INIT=start: the earlier fake, one init at start.
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_STREAM_INIT", "start")]);
    chat.wait("init at start", |v| is(v, "system", Some("init")));
    chat.user("hello", None);
    chat.result();
    let frames = chat.finish();
    assert_eq!(count(&frames, |v| is(v, "system", Some("init"))), 1);
}

#[test]
fn f2_thinking_is_omitted_and_progress_comes_as_thinking_tokens() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.user("think", Some(UUID_A));
    chat.result();
    let frames = chat.finish();
    let thinking = frames
        .iter()
        .find(|v| v["type"] == "assistant" && v["message"]["content"][0]["type"] == "thinking")
        .expect("a thinking block");
    let block = &thinking["message"]["content"][0];
    assert_eq!(block["thinking"], "", "omitted display");
    assert!(block.get("steps").is_none(), "no fake-only keys in the block");
    assert_eq!(
        count(&frames, |v| stream_event(v, "content_block_delta")
            .is_some_and(|e| e["delta"]["type"] == "thinking_delta")),
        0
    );
    let tokens: Vec<&Value> = frames.iter().filter(|v| is(v, "system", Some("thinking_tokens"))).collect();
    assert!(tokens.len() >= 3, "{}", tokens.len());
    assert!(tokens.iter().all(|t| t["user_message_uuid"] == UUID_A), "each frame names the message");
    let estimates: Vec<u64> = tokens.iter().map(|t| t["estimated_tokens"].as_u64().unwrap()).collect();
    assert!(estimates.windows(2).all(|w| w[0] < w[1]), "a running estimate: {estimates:?}");
    let sum: u64 = tokens.iter().map(|t| t["estimated_tokens_delta"].as_u64().unwrap()).sum();
    assert_eq!(sum, *estimates.last().unwrap());

    // FAKE_CLAUDE_THINKING_DISPLAY=summarized: the text streams as thinking deltas.
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_THINKING_DISPLAY", "summarized")]);
    chat.user("think", None);
    chat.result();
    let frames = chat.finish();
    assert!(
        count(&frames, |v| stream_event(v, "content_block_delta")
            .is_some_and(|e| e["delta"]["type"] == "thinking_delta"))
            > 0
    );
    assert!(count(&frames, |v| is(v, "system", Some("thinking_tokens"))) > 0, "progress in both displays");
}

#[test]
fn f3_command_lifecycle_per_uuid_stamped_message() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.user("hello", Some(UUID_A));
    chat.result();
    chat.user("no uuid", None);
    chat.result();
    let frames = chat.finish();
    let lifecycle: Vec<&Value> = frames.iter().filter(|v| v["type"] == "command_lifecycle").collect();
    let states: Vec<&Value> = lifecycle.iter().map(|v| &v["state"]).collect();
    assert_eq!(states, ["queued", "started", "completed"], "only the uuid-stamped message: {lifecycle:?}");
    assert!(lifecycle.iter().all(|v| v["command_uuid"] == UUID_A && v["user_message_uuid"].is_null()));
    let at = position(&frames, "lifecycle", |v| v["type"] == "command_lifecycle");
    assert!(at < position(&frames, "init", |v| is(v, "system", Some("init"))), "before init, as in REAL");

    // Without `msg_lifecycle_v1` (the fake's earlier capabilities) there is none.
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_CAPABILITIES", "interrupt_receipt_v1")]);
    chat.user("hello", Some(UUID_A));
    chat.result();
    assert_eq!(count(&chat.finish(), |v| v["type"] == "command_lifecycle"), 0);
}

#[test]
fn f5_initialize_reports_the_catalog_agents_styles_account_and_pending_requests() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_PLAN", "pro")]);
    chat.control("init-1", json!({ "subtype": "initialize" }));
    let reply = chat.reply("init-1");
    let wrapper = &reply["response"];
    assert_eq!(wrapper["subtype"], "success");
    assert_eq!(wrapper["pending_permission_requests"], json!([]));
    assert_eq!(wrapper["pending_user_dialog_requests"], json!([]));
    let r = &wrapper["response"];
    let models = r["models"].as_array().unwrap();
    // 2.1.331 (a1-control:2): every model has effort levels and Auto but Haiku 4.5, which has neither.
    let full = |m: &&Value| m["supportedEffortLevels"].is_array() && m["supportsAutoMode"] == true;
    assert_eq!(models.iter().filter(full).count(), models.len() - 1);
    assert!(models.iter().any(|m| m["displayName"] == "Haiku 4.5" && m.get("supportsEffort").is_none()));
    assert!(models.iter().any(|m| m["value"] == "fable"));
    let agents = r["agents"].as_array().unwrap();
    assert!(agents.iter().any(|a| a["name"] == "Explore" && a["description"].is_string()), "{agents:?}");
    assert!(r["available_output_styles"].as_array().unwrap().len() > 1);
    assert_eq!(r["output_style"], "default");
    assert_eq!(r["fast_mode_state"], "off");
    // 2.1.331: the plan's display name.
    assert_eq!(r["account"]["subscriptionType"], "Claude Pro");
    // 2.1.331 (a1-control:2): no `apiKeySource` here, and 8 capabilities.
    assert!(r["account"].get("apiKeySource").is_none());
    assert_eq!(r["account"]["apiProvider"], "firstParty");
    assert_eq!(r["capabilities"].as_array().unwrap().len(), 8);
    assert_eq!(r["claude_code_version"], "2.1.331");

    // A repeated initialize while a card is open lists it again.
    chat.user("perm", Some(UUID_A));
    let ask = chat.wait("can_use_tool", |v| v["type"] == "control_request");
    chat.control("init-2", json!({ "subtype": "initialize" }));
    let again = chat.reply("init-2");
    assert_eq!(again["response"]["pending_permission_requests"], json!([ask.clone()]));
    let id = ask["request_id"].as_str().unwrap();
    chat.send(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": { "behavior": "deny", "message": "no" } } }));
    chat.result();
    chat.finish();

    // FAKE_CLAUDE_LEGACY=initialize: no wrapper arrays and no agents.
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_LEGACY", "initialize")]);
    chat.control("init-1", json!({ "subtype": "initialize" }));
    let old = chat.reply("init-1");
    assert!(old["response"].get("pending_permission_requests").is_none());
    assert_eq!(old["response"]["response"]["agents"], json!([]));
    assert_eq!(old["response"]["response"]["account"]["subscriptionType"], "max");
    chat.finish();
}

#[test]
fn f6_can_use_tool_carries_display_copy_reason_ask_rule_and_agent() {
    let dirs = Dirs::new();
    // An ask rule for Read: the subagent's Read asks, from inside the subagent.
    let settings = r#"{"permissions":{"ask":["Read"]}}"#;
    let mut chat = Chat::start(&dirs, &["--settings", settings], &[]);
    let deny = |chat: &mut Chat, ask: &Value| {
        let id = ask["request_id"].as_str().unwrap().to_string();
        chat.send(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": { "behavior": "deny", "message": "no" } } }));
    };

    chat.user("perm", None);
    let ask = chat.wait("Bash ask", |v| v["type"] == "control_request");
    let r = &ask["request"];
    assert_eq!(r["tool_name"], "Bash");
    // 2.1.331: never a `title`; `display_name` is the tool's name.
    assert!(r.get("title").is_none());
    assert_eq!(r["display_name"], "Bash");
    assert_eq!(r["description"], "Print a test line");
    assert_eq!(r["permission_suggestions"].as_array().unwrap().len(), 1, "its rule, saved for the project");
    assert_eq!(r["decision_reason"], "This command requires approval");
    assert_eq!(r["decision_reason_type"], "other");
    assert!(r["tool_use_id"].as_str().unwrap().starts_with("toolu_"));
    assert!(r.get("agent_id").is_none() && r.get("matched_ask_rule").is_none() && r.get("blocked_path").is_none());
    deny(&mut chat, &ask);
    chat.result();

    chat.user("agent", None);
    let ask = chat.wait("Read ask", |v| v["type"] == "control_request");
    let r = &ask["request"];
    assert_eq!(r["tool_name"], "Read");
    assert_eq!(r["decision_reason_type"], "rule");
    assert_eq!(r["matched_ask_rule"], json!({ "source": "flagSettings", "tool_name": "Read" }));
    assert_eq!(r["display_name"], "Read");
    assert!(r["description"].as_str().unwrap().ends_with("README.md"), "the path");
    assert!(r["agent_id"].as_str().unwrap().starts_with('a'), "the subagent's id");
    deny(&mut chat, &ask);
    chat.result();

    chat.user("ask", None);
    let ask = chat.wait("question", |v| v["type"] == "control_request");
    assert_eq!(ask["request"]["tool_name"], "AskUserQuestion");
    assert_eq!(ask["request"]["requires_user_interaction"], true);
    assert!(ask["request"].get("permission_suggestions").is_none() && ask["request"].get("decision_reason").is_none());
    deny(&mut chat, &ask);
    chat.result();

    // 2.1.331 (b1-main:96): a command that changes a file: the exact rule, the folder, accept
    // edits, the path, and no reason.
    chat.user("touchfile", None);
    let ask = chat.wait("touch", |v| v["type"] == "control_request");
    let r = &ask["request"];
    let kinds: Vec<&str> =
        r["permission_suggestions"].as_array().unwrap().iter().map(|s| s["type"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["addRules", "addDirectories", "setMode"]);
    assert!(r["blocked_path"].as_str().unwrap().ends_with("local.txt"));
    assert!(r.get("decision_reason").is_none());
    deny(&mut chat, &ask);
    chat.result();
    // 2.1.331 (b2-resume:21): a Read outside the folders: one session rule, no folder.
    chat.user("outside", None);
    let ask = chat.wait("outside", |v| v["type"] == "control_request");
    let r = &ask["request"];
    assert_eq!(r["permission_suggestions"].as_array().unwrap().len(), 1);
    assert_eq!(r["permission_suggestions"][0]["type"], "addRules");
    assert_eq!((&r["decision_reason_type"], r.get("blocked_path")), (&json!("workingDir"), None));
    deny(&mut chat, &ask);
    chat.result();
    chat.finish();

    // FAKE_CLAUDE_LEGACY=permission: `decision_reason` only.
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_LEGACY", "permission")]);
    chat.user("perm", None);
    let ask = chat.wait("Bash ask", |v| v["type"] == "control_request");
    assert!(ask["request"].get("title").is_none() && ask["request"].get("decision_reason_type").is_none());
    deny(&mut chat, &ask);
    chat.result();
    chat.finish();
}

#[test]
fn f7_interrupt_cancels_queued_messages_and_sends_the_cut_block_as_aborted() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.user("slow story", Some(UUID_A));
    chat.wait("a text delta", |v| {
        stream_event(v, "content_block_delta").is_some_and(|e| e["delta"]["type"] == "text_delta")
    });
    chat.user("and then", Some(UUID_B));
    chat.control("int-1", json!({ "subtype": "interrupt", "cancel_queued": true }));
    let receipt = chat.reply("int-1");
    assert_eq!(receipt["response"]["response"], json!({ "still_queued": [], "cancelled": [UUID_B] }));
    let result = chat.result();
    assert_eq!(result["subtype"], "error_during_execution");
    assert_eq!(result["terminal_reason"], "aborted_streaming");
    let frames = chat.finish();
    assert_eq!(count(&frames, |v| v["type"] == "result"), 1, "the cancelled message never runs");
    assert!(
        frames
            .iter()
            .any(|v| v["type"] == "command_lifecycle" && v["state"] == "cancelled" && v["command_uuid"] == UUID_B)
    );
    let streamed: String = frames
        .iter()
        .filter_map(|v| stream_event(v, "content_block_delta"))
        .filter(|e| e["delta"]["type"] == "text_delta")
        .map(|e| e["delta"]["text"].as_str().unwrap().to_string())
        .collect();
    let at = position(&frames, "aborted", |v| v["aborted"] == true);
    let aborted = &frames[at];
    assert_eq!(aborted["type"], "assistant");
    assert!(aborted["message"]["stop_reason"].is_null());
    assert_eq!(aborted["message"]["content"][0]["text"], streamed.as_str(), "the text streamed so far");
    assert!(stream_event(&frames[at + 1], "content_block_stop").is_some());
    assert!(stream_event(&frames[at + 2], "message_delta").is_some());
    assert!(stream_event(&frames[at + 3], "message_stop").is_some());
    let receipt_at = position(&frames, "receipt", |v| v["type"] == "control_response");
    assert!(receipt_at < position(&frames, "result", |v| v["type"] == "result"), "the receipt precedes the result");

    // A plain interrupt keeps the queued message: listed as still queued, and it runs.
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.user("slow story", Some(UUID_A));
    chat.wait("a text delta", |v| stream_event(v, "content_block_delta").is_some());
    chat.user("and then", Some(UUID_B));
    chat.control("int-1", json!({ "subtype": "interrupt" }));
    assert_eq!(chat.reply("int-1")["response"]["response"], json!({ "still_queued": [UUID_B] }));
    chat.result();
    let second = chat.result();
    assert_eq!(second["subtype"], "success");
    assert_eq!(second["user_message_uuid"], UUID_B);
    chat.finish();

    // FAKE_CLAUDE_LEGACY=interrupt: an empty list, no aborted partial, the message runs.
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_LEGACY", "interrupt")]);
    chat.user("slow story", Some(UUID_A));
    chat.wait("a text delta", |v| stream_event(v, "content_block_delta").is_some());
    chat.user("and then", Some(UUID_B));
    chat.control("int-1", json!({ "subtype": "interrupt", "cancel_queued": true }));
    assert_eq!(chat.reply("int-1")["response"]["response"], json!({ "still_queued": [] }));
    chat.result();
    chat.result();
    assert_eq!(count(&chat.finish(), |v| v["aborted"] == true), 0);
}

#[test]
fn f8_result_reports_terminal_reason_queue_uuids_and_process_usage() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.user("slow think", Some(UUID_A));
    chat.wait("a text delta", |v| {
        stream_event(v, "content_block_delta").is_some_and(|e| e["delta"]["type"] == "text_delta")
    });
    chat.user("next", Some(UUID_B));
    let first = chat.result();
    let second = chat.result();
    chat.finish();
    assert_eq!(first["terminal_reason"], "completed");
    assert_eq!(first["queued_turn_count"], 1, "the typed message still waiting");
    assert_eq!(first["user_message_uuid"], UUID_A);
    assert_eq!(first["user_message_uuids"], json!([UUID_A]));
    assert!(first["usage"]["output_tokens_details"]["thinking_tokens"].as_u64().unwrap() > 0);
    assert_eq!(second["queued_turn_count"], 0);
    assert_eq!(second["user_message_uuid"], UUID_B);
    let row = |r: &Value| r["modelUsage"]["fake-model"].clone();
    let (a, b) = (row(&first), row(&second));
    for key in [
        "inputTokens",
        "outputTokens",
        "thinkingTokens",
        "cacheReadInputTokens",
        "cacheCreationInputTokens",
        "webSearchRequests",
        "costUSD",
        "contextWindow",
        "maxOutputTokens",
    ] {
        assert!(a[key].is_number(), "{key} in {a}");
    }
    assert!(b["inputTokens"].as_u64() > a["inputTokens"].as_u64(), "cumulative over the process");
    assert_eq!(b["thinkingTokens"], a["thinkingTokens"], "the second turn did not think");
    assert_eq!(a["outputTokens"].as_u64().unwrap(), first["usage"]["output_tokens"].as_u64().unwrap());

    // FAKE_CLAUDE_LEGACY=result: none of these fields.
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_LEGACY", "result")]);
    chat.user("hello", Some(UUID_A));
    let old = chat.result();
    chat.finish();
    for key in ["terminal_reason", "queued_turn_count", "user_message_uuid", "user_message_uuids"] {
        assert!(old.get(key).is_none(), "{key}");
    }
    assert!(old["modelUsage"]["fake-model"].get("contextWindow").is_none());
}

#[test]
fn f9_rate_limit_requesting_heartbeats_and_session_state() {
    let dirs = Dirs::new();
    let env = [
        ("FAKE_CLAUDE_HEARTBEAT_MS", "5"),
        ("FAKE_CLAUDE_STREAM_DELAY_MS", "60"),
        ("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS", "1"),
    ];
    let mut chat = Chat::start(&dirs, &[], &env);
    chat.user("perm", Some(UUID_A));
    let ask = chat.wait("can_use_tool", |v| v["type"] == "control_request");
    let id = ask["request_id"].as_str().unwrap();
    chat.send(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": { "behavior": "allow", "updatedInput": ask["request"]["input"] } } }));
    let first = chat.result();
    chat.user("hello", None);
    chat.result();
    let frames = chat.finish();

    let limits: Vec<&Value> = frames.iter().filter(|v| v["type"] == "rate_limit_event").collect();
    assert_eq!(limits.len(), 1, "once per process here");
    assert_eq!(limits[0]["rate_limit_info"]["status"], "allowed");
    assert!(limits[0]["rate_limit_info"]["resetsAt"].as_i64().unwrap() < 10_000_000_000, "seconds");
    let calls = first["num_turns"].as_u64().unwrap() as usize + 1;
    assert_eq!(count(&frames, |v| is(v, "system", Some("status")) && v["status"] == "requesting"), calls);
    let beats: Vec<&Value> = frames.iter().filter(|v| v["type"] == "tool_progress").collect();
    assert!(!beats.is_empty(), "heartbeats while Bash ran");
    assert!(
        beats.iter().all(|b| b["tool_name"] == "Bash" && b["heartbeat"] == true && b["parent_tool_use_id"].is_null())
    );
    assert!(beats.iter().all(|b| b["tool_use_id"] == ask["request"]["tool_use_id"]));
    let states: Vec<&str> = frames
        .iter()
        .filter(|v| is(v, "system", Some("session_state_changed")))
        .map(|v| v["state"].as_str().unwrap())
        .collect();
    assert_eq!(states, ["running", "requires_action", "running", "idle", "running", "idle"]);

    // Defaults: no session state without the variable; FAKE_CLAUDE_LEGACY drops the others.
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_LEGACY", "rate-limit,requesting")]);
    chat.user("tool", None);
    chat.result();
    let frames = chat.finish();
    assert_eq!(count(&frames, |v| v["type"] == "rate_limit_event"), 0);
    assert_eq!(count(&frames, |v| v["status"] == "requesting"), 0);
    assert_eq!(count(&frames, |v| is(v, "system", Some("session_state_changed"))), 0);
    assert_eq!(count(&frames, |v| v["type"] == "tool_progress"), 0, "30 s heartbeats: none in a short call");
}

#[test]
fn f10_the_transcript_appears_with_the_first_user_message() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &["--session-id", SESSION], &[]);
    chat.control("init-1", json!({ "subtype": "initialize" }));
    chat.reply("init-1");
    chat.finish();
    assert!(dirs.transcripts().is_empty(), "no transcript without a message (BT-07)");

    let mut chat = Chat::start(&dirs, &["--session-id", SESSION], &[]);
    chat.user("hello", None);
    chat.result();
    chat.finish();
    let files = dirs.transcripts();
    assert_eq!(files.len(), 1);
    assert!(files[0].ends_with(format!("{SESSION}.jsonl")));

    // FAKE_CLAUDE_LEGACY=transcript: created at start.
    let dirs = Dirs::new();
    let chat = Chat::start(&dirs, &["--session-id", SESSION], &[("FAKE_CLAUDE_LEGACY", "transcript")]);
    chat.finish();
    assert_eq!(dirs.transcripts().len(), 1);
}

#[test]
fn f11_tools_have_no_todo_write_and_the_subagent_is_task_then_agent() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.user("agent todo", None);
    chat.result();
    let frames = chat.finish();
    let init = frames.iter().find(|v| is(v, "system", Some("init"))).unwrap();
    let tools: Vec<&str> = init["tools"].as_array().unwrap().iter().map(|t| t.as_str().unwrap()).collect();
    assert!(tools.contains(&"Task") && !tools.contains(&"Agent") && !tools.contains(&"TodoWrite"), "{tools:?}");
    assert!(tools.contains(&"AskUserQuestion"), "with the stdio host");
    let uses: Vec<&str> = frames
        .iter()
        .filter(|v| v["type"] == "assistant")
        .flat_map(|v| v["message"]["content"].as_array().unwrap())
        .filter(|b| b["type"] == "tool_use")
        .map(|b| b["name"].as_str().unwrap())
        .collect();
    assert!(uses.contains(&"Agent") && !uses.contains(&"TodoWrite"), "{uses:?}");

    // FAKE_CLAUDE_LEGACY=tools: the earlier list with TodoWrite, and the todo call.
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_LEGACY", "tools")]);
    chat.user("todo", None);
    chat.result();
    let frames = chat.finish();
    let init = frames.iter().find(|v| is(v, "system", Some("init"))).unwrap();
    assert!(init["tools"].as_array().unwrap().iter().any(|t| t == "TodoWrite"));
    assert!(frames.iter().any(|v| v["type"] == "assistant" && v["message"]["content"][0]["name"] == "TodoWrite"));
}

#[test]
fn message_delta_has_the_output_count_and_assistant_messages_the_placeholder() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.user("tool", Some(UUID_A));
    let result = chat.result();
    let frames = chat.finish();
    let deltas: Vec<&Value> = frames.iter().filter_map(|v| stream_event(v, "message_delta")).collect();
    assert_eq!(deltas.len(), 2, "one per model call");
    let total: u64 = deltas.iter().map(|d| d["usage"]["output_tokens"].as_u64().unwrap()).sum();
    assert_eq!(total, result["usage"]["output_tokens"].as_u64().unwrap(), "the real counts");
    assert!(deltas.iter().all(|d| d["usage"]["input_tokens"].is_number()));
    let assistants: Vec<&Value> = frames.iter().filter(|v| v["type"] == "assistant").collect();
    assert!(assistants.iter().all(|a| a["message"]["stop_reason"].is_null()));
    assert!(assistants.iter().all(|a| a["message"]["usage"]["output_tokens"].as_u64().unwrap() <= 8), "placeholders");
    // Only the first reply frames echo the message; the assistant precedes its block's stop.
    assert_eq!(count(&frames, |v| v["type"] == "assistant" && v["user_message_uuid"] == UUID_A), 1);
    assert_eq!(count(&frames, |v| v["type"] == "stream_event" && v["user_message_uuid"] == UUID_A), 1);
    let first = position(&frames, "assistant", |v| v["type"] == "assistant");
    assert!(stream_event(&frames[first + 1], "content_block_stop").is_some());

    // FAKE_CLAUDE_LEGACY=assistant: the final count on the messages, after the stop.
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_LEGACY", "assistant")]);
    chat.user("tool", None);
    chat.result();
    let frames = chat.finish();
    let first = position(&frames, "assistant", |v| v["type"] == "assistant");
    assert!(stream_event(&frames[first - 1], "content_block_stop").is_some());
    assert!(!frames[first]["message"]["stop_reason"].is_null());
}

/// Scenarios: `notify`, `refusal`, `declined`, `diskfull`; the settings notice
/// knob; "Default" in `set_model`; `--thinking-display`.
#[test]
fn w2_04_notices_refusals_lost_writes_and_the_settings_notice() {
    let dirs = Dirs::new();
    let settings = dirs.cwd.join("monolith-settings.json");
    std::fs::write(&settings, "{}").unwrap();
    let path = settings.display().to_string();
    let mut chat = Chat::start(&dirs, &["--settings", &path], &[("FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT", "flag")]);
    chat.user("notify refusal declined diskfull", Some(UUID_A));
    chat.result();
    chat.user("again", Some(UUID_B));
    chat.result();
    chat.control("m-1", json!({ "subtype": "set_model", "model": "opus" }));
    chat.reply("m-1");
    chat.control("m-2", json!({ "subtype": "set_model" }));
    chat.reply("m-2");
    chat.user("which model", None);
    chat.result();
    let frames = chat.finish();
    let notice = |v: &Value| v["tag"] == "settings_not_in_effect";
    assert_eq!(count(&frames, notice), 1, "once per process");
    let n = frames.iter().find(|v| notice(v)).unwrap();
    assert!(n["content"].as_str().unwrap().contains(&path), "{n}");
    let first_init = position(&frames, "init", |v| is(v, "system", Some("init")));
    assert!(position(&frames, "notice", notice) > first_init);
    let note = frames.iter().find(|v| is(v, "system", Some("notification"))).unwrap();
    assert_eq!((note["key"].as_str(), note["priority"].as_str()), (Some("fake-notice"), Some("medium")));
    let fallback = frames.iter().find(|v| is(v, "system", Some("model_refusal_fallback"))).unwrap();
    let retracted = fallback["retracted_message_uuids"][0].as_str().unwrap();
    assert!(frames.iter().any(|v| v["type"] == "assistant" && v["uuid"] == retracted), "it retracts a sent message");
    assert_eq!(fallback["refused_user_message_uuid"], UUID_A);
    assert_eq!(count(&frames, |v| is(v, "system", Some("model_refusal_no_fallback"))), 1);
    let lost = frames.iter().find(|v| is(v, "system", Some("session_writes_lost"))).unwrap();
    assert_eq!(lost["error_code"], "ENOSPC");
    // "Default": the request without a model resets it.
    let inits: Vec<&Value> = frames.iter().filter(|v| is(v, "system", Some("init"))).collect();
    assert_eq!(inits.last().unwrap()["model"], "fake-model");

    // `--thinking-display summarized` streams the thinking text; the user settings notice
    // names the config folder's file.
    let mut chat = Chat::start(
        &dirs,
        &["--thinking-display", "summarized", "--model", "default"],
        &[("FAKE_CLAUDE_SETTINGS_NOT_IN_EFFECT", "user")],
    );
    chat.user("think", None);
    chat.result();
    let frames = chat.finish();
    assert!(
        frames
            .iter()
            .any(|v| stream_event(v, "content_block_delta").is_some_and(|e| e["delta"]["type"] == "thinking_delta"))
    );
    let n = frames.iter().find(|v| v["tag"] == "settings_not_in_effect").unwrap();
    assert!(
        n["content"].as_str().unwrap().contains("settings.json") && !n["content"].as_str().unwrap().contains(&path)
    );
    assert_eq!(frames.iter().find(|v| is(v, "system", Some("init"))).unwrap()["model"], "fake-model");
}

/// Scenarios: `autodeny` and `ruledeny` (`system/permission_denied` between the call
/// and its failed result, and the call in `permission_denials`), `classifier` (auto mode's
/// classifier-charges warning), `skill` (a Skill call with `args`).
#[test]
fn w2_05_denials_without_a_card_the_classifier_notice_and_a_skill() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.user("autodeny ruledeny classifier skill", None);
    let result = chat.result();
    let frames = chat.finish();
    let denials: Vec<&Value> = frames.iter().filter(|v| is(v, "system", Some("permission_denied"))).collect();
    assert_eq!(denials.len(), 2);
    assert_eq!(
        (denials[0]["tool_name"].as_str(), denials[0]["decision_reason_type"].as_str()),
        (Some("Bash"), Some("classifier"))
    );
    assert_eq!(
        (denials[1]["tool_name"].as_str(), denials[1]["decision_reason_type"].as_str()),
        (Some("Read"), Some("rule"))
    );
    for d in &denials {
        let id = d["tool_use_id"].as_str().unwrap();
        assert!(d["message"].as_str().is_some_and(|m| !m.is_empty()) && d["decision_reason"].is_string());
        let call =
            position(&frames, "tool_use", |v| v["type"] == "assistant" && v["message"]["content"][0]["id"] == id);
        let denied =
            position(&frames, "denial", |v| v["tool_use_id"] == id && is(v, "system", Some("permission_denied")));
        let failed = position(&frames, "result", |v| {
            v["type"] == "user"
                && v["message"]["content"][0]["tool_use_id"] == id
                && v["message"]["content"][0]["is_error"] == true
        });
        assert!(call < denied && denied < failed, "the call, its denial, its failed result");
        assert!(result["permission_denials"].as_array().unwrap().iter().any(|p| p["tool_use_id"] == id));
    }
    let notice = frames.iter().find(|v| is(v, "system", Some("informational"))).unwrap();
    assert_eq!(notice["level"], "warning");
    assert!(notice["content"].as_str().unwrap().contains("classifier requests"));
    let skill =
        frames.iter().find(|v| v["type"] == "assistant" && v["message"]["content"][0]["name"] == "Skill").unwrap();
    assert_eq!(skill["message"]["content"][0]["input"], json!({ "skill": "review", "args": "the bridge responses" }));
}

/// The `tool_use` blocks of the assistant messages, in order.
fn tool_uses(frames: &[Value]) -> Vec<&Value> {
    frames
        .iter()
        .filter(|v| v["type"] == "assistant")
        .flat_map(|v| v["message"]["content"].as_array().unwrap())
        .filter(|b| b["type"] == "tool_use")
        .collect()
}

/// The `user` message with the result of call `id`.
fn result_of<'a>(frames: &'a [Value], id: &str) -> &'a Value {
    frames
        .iter()
        .find(|v| v["type"] == "user" && v["message"]["content"][0]["tool_use_id"] == id)
        .unwrap_or_else(|| panic!("no result for {id}"))
}

/// The task tools come with `CLAUDE_CODE_ENABLE_TODO_TOOLS` (the `--settings` env
/// wins over the process env), and `todo` fills Claude's checklist through them.
#[test]
fn w3_01c_task_tools_follow_the_settings_env_and_todo_uses_them() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &["--settings", r#"{"env":{"CLAUDE_CODE_ENABLE_TODO_TOOLS":"1"}}"#], &[]);
    chat.user("todo", None);
    chat.result();
    let frames = chat.finish();
    let init = frames.iter().find(|v| is(v, "system", Some("init"))).unwrap();
    let tools: Vec<&str> = init["tools"].as_array().unwrap().iter().map(|t| t.as_str().unwrap()).collect();
    for t in ["TaskCreate", "TaskGet", "TaskList", "TaskUpdate"] {
        assert!(tools.contains(&t), "{t}: {tools:?}");
    }
    assert!(!tools.contains(&"TodoWrite"));
    let uses = tool_uses(&frames);
    let creates: Vec<&&Value> = uses.iter().filter(|b| b["name"] == "TaskCreate").collect();
    assert_eq!(creates.len(), 3);
    assert_eq!(
        creates[0]["input"],
        json!({ "subject": "Read the code", "description": "Read the module around the failing test", "activeForm": "Reading the code" })
    );
    let ids: Vec<&str> = creates
        .iter()
        .map(|b| result_of(&frames, b["id"].as_str().unwrap())["tool_use_result"]["task"]["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["1", "2", "3"]);
    let second = result_of(&frames, creates[1]["id"].as_str().unwrap());
    assert_eq!(second["message"]["content"][0]["content"], "Task #2 created successfully: Fix the bug");
    let updates: Vec<&&Value> = uses.iter().filter(|b| b["name"] == "TaskUpdate").collect();
    assert_eq!(updates.len(), 2);
    assert_eq!(updates[0]["input"], json!({ "taskId": "1", "status": "completed" }));
    assert_eq!(updates[1]["input"], json!({ "taskId": "2", "status": "in_progress" }));
    let update = result_of(&frames, updates[1]["id"].as_str().unwrap());
    assert_eq!(update["message"]["content"][0]["content"], "Updated task #2 status");
    assert_eq!(
        update["tool_use_result"],
        json!({ "success": true, "taskId": "2", "updatedFields": ["status"], "statusChange": { "from": "pending", "to": "in_progress" } })
    );

    // The settings env wins over the process env, also to turn them off.
    let mut chat = Chat::start(
        &dirs,
        &["--settings", r#"{"env":{"CLAUDE_CODE_ENABLE_TODO_TOOLS":"0"}}"#],
        &[("CLAUDE_CODE_ENABLE_TODO_TOOLS", "1")],
    );
    chat.user("todo", None);
    chat.result();
    let frames = chat.finish();
    let init = frames.iter().find(|v| is(v, "system", Some("init"))).unwrap();
    assert!(!init["tools"].as_array().unwrap().iter().any(|t| t == "TaskCreate"));
    assert!(tool_uses(&frames).is_empty(), "no todo tool: only a note");

    // The process env alone turns them on.
    let mut chat = Chat::start(&dirs, &[], &[("CLAUDE_CODE_ENABLE_TODO_TOOLS", "true")]);
    chat.user("todo", None);
    chat.result();
    let frames = chat.finish();
    assert_eq!(tool_uses(&frames).iter().filter(|b| b["name"] == "TaskCreate").count(), 3);
}

/// A Workflow call always asks; allowed, its `WorkflowOutput` comes at once, its
/// task (`local_workflow`) runs in the background, reports its rows, and ends with its
/// notification and a task-notification turn; denied, the call fails and no task starts.
#[test]
fn w3_01c_a_workflow_asks_then_runs_in_the_background_and_ends_with_its_task() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_BACKGROUND_MS", "300")]);
    chat.user("workflow", None);
    let ask = chat.wait("can_use_tool", |v| v["type"] == "control_request");
    let req = ask["request"].clone();
    assert_eq!((req["subtype"].as_str(), req["tool_name"].as_str()), (Some("can_use_tool"), Some("Workflow")));
    assert!(req["input"]["script"].as_str().unwrap().starts_with("export const meta = {\n  name: 'audit-routes',"));
    // 2.1.331 (o2-ultracode:43): its description, and neither a title nor suggestions.
    assert!(req.get("title").is_none() && req.get("permission_suggestions").is_none());
    assert!(req["description"].as_str().is_some_and(|d| !d.is_empty()));
    let call = req["tool_use_id"].as_str().unwrap().to_string();
    let id = ask["request_id"].as_str().unwrap().to_string();
    chat.send(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": { "behavior": "allow", "updatedInput": req["input"] } } }));
    chat.result();
    let ended = chat.wait("the notification", |v| is(v, "system", Some("task_notification")));
    chat.wait("the notification turn", |v| v["type"] == "result" && v["origin"]["kind"] == "task-notification");
    let frames = chat.finish();
    let out = &result_of(&frames, &call)["tool_use_result"];
    assert_eq!(
        (out["status"].as_str(), out["taskType"].as_str(), out["workflowName"].as_str()),
        (Some("async_launched"), Some("local_workflow"), Some("audit-routes"))
    );
    let task = out["taskId"].as_str().unwrap();
    let run = out["runId"].as_str().unwrap();
    assert!(run.starts_with("wf_"), "{run}");
    for key in ["summary", "transcriptDir", "scriptPath"] {
        assert!(out[key].as_str().is_some_and(|s| !s.is_empty()), "{key}: {out}");
    }
    let started = frames.iter().find(|v| is(v, "system", Some("task_started"))).unwrap();
    assert_eq!((started["task_id"].as_str(), started["run_id"].as_str()), (Some(task), Some(run)));
    assert_eq!(
        (started["task_type"].as_str(), started["workflow_name"].as_str()),
        (Some("local_workflow"), Some("audit-routes"))
    );
    assert_eq!(
        (started["is_backgrounded"].as_bool(), started["tool_use_id"].as_str()),
        (Some(true), Some(call.as_str()))
    );
    assert_eq!(started["description"], "Audit every route handler for missing auth checks");
    assert_eq!(started["prompt"], req["input"]["script"], "a run's task has its script as its prompt");
    let launched =
        position(&frames, "the result", |v| v["type"] == "user" && v["message"]["content"][0]["tool_use_id"] == call);
    let task_at = position(&frames, "task_started", |v| is(v, "system", Some("task_started")));
    assert!(launched < task_at, "the result, then the task");
    let set = frames.iter().find(|v| is(v, "system", Some("background_tasks_changed"))).unwrap();
    assert_eq!(
        (set["tasks"][0]["task_id"].as_str(), set["tasks"][0]["task_type"].as_str()),
        (Some(task), Some("local_workflow"))
    );
    assert_eq!((ended["task_id"].as_str(), ended["status"].as_str()), (Some(task), Some("completed")));
    assert!(ended["summary"].as_str().unwrap().contains("audit-routes"));
    assert!(
        !frames.iter().any(|v| v["parent_tool_use_id"] == call.as_str()),
        "a workflow has no subagent messages of its own"
    );
    // Its progress (2.1.331's code): one frame per batch of its agents' messages, all before its
    // end; the run's whole row list, the phases of its meta first, except on a batch of only
    // progress soon after the last list; `last_tool_name` and `description` name the agent the
    // batch changed last, `summary` is the script's description.
    let progress: Vec<&Value> =
        frames.iter().filter(|v| is(v, "system", Some("task_progress")) && v["task_id"] == task).collect();
    assert_eq!(progress.len(), 11, "one per batch of its agents' messages");
    let end_at = position(&frames, "its end", |v| is(v, "system", Some("task_notification")));
    assert!(frames[..end_at].iter().filter(|v| is(v, "system", Some("task_progress"))).count() == 11);
    let mut last_rows: Option<&Vec<Value>> = None;
    let mut bare = 0;
    for p in &progress {
        if let Some(rows) = p["workflow_progress"].as_array() {
            let phases: Vec<&str> =
                rows.iter().filter(|r| r["type"] == "workflow_phase").map(|r| r["title"].as_str().unwrap()).collect();
            assert_eq!(phases, ["Discover", "Audit", "Verify"]);
            last_rows = Some(rows);
        } else {
            bare += 1;
        }
        let rows = last_rows.expect("the first frame carries the list");
        let label = p["last_tool_name"].as_str().unwrap();
        let agent = rows.iter().find(|r| r["type"] == "workflow_agent" && r["label"] == label).unwrap();
        assert_eq!(p["description"], format!("{}: {label}", agent["phaseTitle"].as_str().unwrap()));
        assert_eq!(p["summary"], "Audit every route handler for missing auth checks");
        assert!(p.get("subagent_type").is_none(), "{p}");
    }
    assert_eq!(bare, 3, "the batches of only agents' progress carry no list");
    let rows = last_rows.unwrap();
    assert!(rows.iter().filter(|r| r["type"] == "workflow_agent").all(|r| r["state"] == "done"), "{rows:?}");
    assert!(ended.get("workflow_progress").is_none(), "its end carries no list");

    // Denied: the call fails, no task starts.
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.user("workflow", None);
    let ask = chat.wait("can_use_tool", |v| v["type"] == "control_request");
    let call = ask["request"]["tool_use_id"].as_str().unwrap().to_string();
    let id = ask["request_id"].as_str().unwrap().to_string();
    chat.send(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": { "behavior": "deny", "message": "not now" } } }));
    let result = chat.result();
    let frames = chat.finish();
    assert!(!frames.iter().any(|v| is(v, "system", Some("task_started"))));
    let failed = result_of(&frames, &call);
    assert_eq!(failed["message"]["content"][0]["is_error"], true);
    assert_eq!(failed["message"]["content"][0]["content"], "not now");
    assert_eq!(result["permission_denials"][0]["tool_name"], "Workflow");
}

/// The fields of a `workflow_agent` row in 2.1.331's own schema (its code, read from the binary).
const AGENT_ROW_SCHEMA: &[&str] = &[
    "type",
    "index",
    "label",
    "state",
    "phaseIndex",
    "phaseTitle",
    "agentId",
    "agentType",
    "isolation",
    "remoteSessionId",
    "model",
    "fallbackModel",
    "tokens",
    "toolCalls",
    "durationMs",
    "error",
    "startedAt",
    "lastProgressAt",
    "queuedAt",
    "attempt",
    "lastAttemptReason",
    "skipped",
    "blocked",
    "endedWithRun",
    "cached",
    "lastToolName",
    "lastToolSummary",
    "resultPreview",
    "promptPreview",
    "promptFramed",
];
/// The fields of a `workflow_phase` row there.
const PHASE_ROW_SCHEMA: &[&str] = &["type", "index", "title", "kind"];
/// The fields of a `system/task_progress` the CLI's code writes.
const PROGRESS_SCHEMA: &[&str] = &[
    "type",
    "subtype",
    "task_id",
    "run_id",
    "tool_use_id",
    "description",
    "subagent_type",
    "usage",
    "last_tool_name",
    "summary",
    "workflow_progress",
    "usage_limit_wait",
    "resent",
    "uuid",
    "session_id",
];

/// What Monolith's adapter reads of a run (stream/workflow.rs, stream/tasks.rs), with why each
/// is not confirmed by a recording: no real run was recorded (o2-ultracode's only Workflow call
/// was denied), so each is known only from the CLI's code and from the fake. A recording that
/// shows one takes it out of this list.
const UNCONFIRMED: &[(&str, &str)] = &[
    (
        "workflow_phase.index",
        "in the schema; a phase per meta.phases entry from the start, then one per new phase() title (the CLI's code)",
    ),
    ("workflow_phase.title", "in the schema; `phase <n>` for a run that hides its script (the CLI's code)"),
    ("workflow_phase.kind", "in the schema (`child`, a child workflow's phase); no child workflow seen anywhere"),
    ("workflow_agent.index", "in the schema; one row per agent() call, replaced by its later rows (the CLI's code)"),
    ("workflow_agent.label", "in the schema; opts.label, else the prompt's start (the fake's guess of the default)"),
    ("workflow_agent.state", "in the schema: start, progress, done, error"),
    ("workflow_agent.phaseIndex", "in the schema; absent for an agent outside any phase"),
    ("workflow_agent.phaseTitle", "in the schema; `phase <n>` for a run that hides its script"),
    ("workflow_agent.tokens", "in the schema; summed into the frame's usage (the CLI's code)"),
    (
        "workflow_agent.startedAt",
        "in the schema; with queuedAt and tokens it tells a queued agent (the CLI's own reading)",
    ),
    ("workflow_agent.queuedAt", "in the schema; `start` without startedAt waits for a slot"),
    ("workflow_agent.durationMs", "in the schema; whether a done row always has it is unknown"),
    ("workflow_agent.lastProgressAt", "in the schema; set on every row the CLI writes"),
    ("workflow_agent.error", "in the schema; the closing rows' sentence for a cut-off agent, else the failure's text"),
    ("workflow_agent.skipped", "in the schema; a skip comes from the CLI's own UI, which Monolith does not drive"),
    ("workflow_agent.endedWithRun", "in the schema: completed, failed, stopped (the run's end cut the agent off)"),
    (
        "task_progress.workflow_progress",
        "the CLI's code: absent on a batch of only agents' progress within 10 s of the last list",
    ),
    ("task_progress.summary", "the CLI's code: the script's meta.description, or the usage-limit wait's sentence"),
    ("task_progress.usage", "the CLI's code: the rows' tokens and tool calls, the run's time"),
    (
        "task_notification.workflow_progress",
        "the CLI's code adds the closing rows only behind a flag of its own (tengu_rippling_orbit); the fake sends none",
    ),
    ("task_notification.workflow_progress_omitted", "as above: the rows left out of the closing list over 40 KB"),
];

/// A run's frames keep to the CLI's schema, and every field Monolith reads of them is listed in
/// [`UNCONFIRMED`] with why (none was recorded).
#[test]
fn a_workflows_frames_keep_to_the_clis_schema() {
    let read: &[&str] = &[
        "workflow_phase.index",
        "workflow_phase.title",
        "workflow_phase.kind",
        "workflow_agent.index",
        "workflow_agent.label",
        "workflow_agent.state",
        "workflow_agent.phaseIndex",
        "workflow_agent.phaseTitle",
        "workflow_agent.tokens",
        "workflow_agent.startedAt",
        "workflow_agent.queuedAt",
        "workflow_agent.durationMs",
        "workflow_agent.lastProgressAt",
        "workflow_agent.error",
        "workflow_agent.skipped",
        "workflow_agent.endedWithRun",
        "task_progress.workflow_progress",
        "task_progress.summary",
        "task_progress.usage",
        "task_notification.workflow_progress",
        "task_notification.workflow_progress_omitted",
    ];
    let listed: Vec<&str> = UNCONFIRMED.iter().map(|(f, _)| *f).collect();
    assert_eq!(listed, read, "every field read is listed with its reason, and only those");
    for field in read {
        let (kind, name) = field.split_once('.').unwrap();
        let schema: &[&str] = match kind {
            "workflow_phase" => PHASE_ROW_SCHEMA,
            "workflow_agent" => AGENT_ROW_SCHEMA,
            "task_progress" => PROGRESS_SCHEMA,
            _ => &["workflow_progress", "workflow_progress_omitted"],
        };
        assert!(schema.contains(&name), "{field} is not in the CLI's schema");
    }

    // A run stopped while its agents work: its closing frame cuts them off.
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_BACKGROUND_MS", "6000")]);
    chat.user("workflow", None);
    let ask = chat.wait("can_use_tool", |v| v["type"] == "control_request");
    let id = ask["request_id"].as_str().unwrap().to_string();
    chat.send(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": { "behavior": "allow", "updatedInput": ask["request"]["input"] } } }));
    chat.result();
    // Its batches come 500 ms apart: the first is Discover's agent starting.
    let first = chat.wait("the first batch", |v| is(v, "system", Some("task_progress")));
    let task = first["task_id"].as_str().unwrap().to_string();
    chat.control("stop-1", json!({ "subtype": "stop_task", "task_id": task }));
    chat.reply("stop-1");
    assert!(chat.seen.iter().any(|v| is(v, "system", Some("task_notification")) && v["status"] == "stopped"));
    let frames = chat.finish();
    let progress: Vec<&Value> =
        frames.iter().filter(|v| is(v, "system", Some("task_progress")) && v["task_id"] == task.as_str()).collect();
    let closing = progress.last().unwrap();
    let rows = closing["workflow_progress"].as_array().unwrap();
    let cut = rows.iter().find(|r| r["type"] == "workflow_agent").unwrap();
    assert_eq!(
        (cut["state"].as_str(), cut["endedWithRun"].as_str(), cut["error"].as_str()),
        (Some("error"), Some("stopped"), Some("Stopped because the workflow was stopped"))
    );
    for f in frames.iter().filter(|v| is(v, "system", Some("task_progress"))) {
        for key in f.as_object().unwrap().keys() {
            assert!(PROGRESS_SCHEMA.contains(&key.as_str()), "task_progress.{key} is not the CLI's");
        }
        for row in f["workflow_progress"].as_array().into_iter().flatten() {
            let schema = if row["type"] == "workflow_phase" { PHASE_ROW_SCHEMA } else { AGENT_ROW_SCHEMA };
            for key in row.as_object().unwrap().keys() {
                assert!(schema.contains(&key.as_str()), "{}.{key} is not the CLI's", row["type"]);
            }
        }
    }
}

/// `agents` starts two agents by one response; the first starts two of its own. Each
/// makes five responses with a tool call and then answers, with the frames' fields of 2.1.331
/// (b3-background:39), and ends after its children with its answer as the summary.
#[test]
fn ai_1_agents_work_step_by_step_and_end_with_their_answers() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &["--forward-subagent-text"], &[("FAKE_CLAUDE_AGENT_STEP_MS", "40")]);
    chat.user("agents please", None);
    let first = chat.result();
    let turn = |v: &Value| v["type"] == "result" && v["origin"]["kind"] == "task-notification";
    chat.wait("the first agent's turn", turn);
    let last = chat.wait("the second agent's turn", turn);
    let frames = chat.finish();

    // The launch: two Agent calls of one response, each with its set, start and result.
    let calls: Vec<&Value> = frames
        .iter()
        .filter(|v| v["type"] == "assistant" && v["parent_tool_use_id"].is_null())
        .flat_map(|v| v["message"]["content"].as_array().unwrap())
        .filter(|b| b["name"] == "Agent")
        .collect();
    let described = |b: &Value| b["input"]["description"].as_str().unwrap().to_string();
    assert_eq!(
        calls.iter().map(|b| described(b)).collect::<Vec<_>>(),
        ["Trace how a session starts", "Check resize callers"]
    );
    assert!(calls.iter().all(|b| b["input"]["run_in_background"] == true));
    let started: Vec<&Value> = frames.iter().filter(|v| is(v, "system", Some("task_started"))).collect();
    assert_eq!(started.len(), 4, "two agents and two children");
    let (top, children) = started.split_at(2);
    for s in &started {
        assert!(s["prompt"].as_str().is_some_and(|p| !p.is_empty()));
        let out = &result_of(&frames, s["tool_use_id"].as_str().unwrap())["tool_use_result"];
        assert_eq!((out["status"].as_str(), &out["agentId"]), (Some("async_launched"), &s["task_id"]));
    }
    let model = |s: &Value| {
        result_of(&frames, s["tool_use_id"].as_str().unwrap())["tool_use_result"]["resolvedModel"]
            .as_str()
            .unwrap()
            .to_string()
    };
    assert_eq!(top.iter().map(|s| model(s)).collect::<Vec<_>>(), ["claude-sonnet-5-5", "fake-model"]);
    assert_eq!(children.iter().map(|s| model(s)).collect::<Vec<_>>(), ["claude-haiku-5-5", "claude-haiku-5-5"]);
    assert!(children.iter().all(|c| c["parent_task_id"] == top[0]["task_id"] && c["spawn_depth"] == 2));

    for s in &started {
        let (task, call) = (s["task_id"].clone(), s["tool_use_id"].clone());
        let own: Vec<&Value> =
            frames.iter().filter(|v| v["type"] == "assistant" && v["parent_tool_use_id"] == call).collect();
        // Every frame says whose it is, its model and the start placeholder of its usage.
        for v in &own {
            assert_eq!((&v["agent_id"], &v["subagent_type"]), (&task, &s["subagent_type"]));
            assert_eq!((&v["task_description"], &v["message"]["model"]), (&s["description"], &json!(model(s))));
            let usage = &v["message"]["usage"];
            assert_eq!((&usage["input_tokens"], &usage["output_tokens"]), (&json!(2), &json!(8)));
        }
        let mut ids: Vec<&str> = own.iter().map(|v| v["message"]["id"].as_str().unwrap()).collect();
        ids.dedup();
        assert_eq!(ids.len(), 6, "five steps and the answer: {}", s["description"]);
        let tools = own
            .iter()
            .filter(|v| {
                v["message"]["content"][0]["type"] == "tool_use" && v["message"]["content"][0]["name"] != "Agent"
            })
            .count();
        assert_eq!(tools, 5);
        // The progress after each step counts every response once, as the CLI does.
        let progress: Vec<u64> = frames
            .iter()
            .filter(|v| is(v, "system", Some("task_progress")) && v["task_id"] == task)
            .map(|v| v["usage"]["total_tokens"].as_u64().unwrap())
            .collect();
        assert_eq!(progress.len(), 5);
        assert!(progress.windows(2).all(|w| w[1] > w[0]), "{progress:?}");
        let end = frames.iter().find(|v| is(v, "system", Some("task_notification")) && v["task_id"] == task).unwrap();
        assert_eq!((end["status"].as_str(), end["summary_is_report"].as_bool()), (Some("completed"), Some(true)));
        assert_eq!(end["usage"]["tool_uses"], 5);
        assert!(end["usage"]["total_tokens"].as_u64().unwrap() > progress[4]);
        let answer = own.last().unwrap();
        assert_eq!(answer["message"]["content"][0]["text"], end["summary"], "the answer is the summary");
    }
    // The second response of the first agent is one message: a Glob and its two agents.
    let spawning = frames
        .iter()
        .find(|v| v["parent_tool_use_id"] == top[0]["tool_use_id"] && v["message"]["content"][0]["name"] == "Agent")
        .unwrap();
    let blocks = frames.iter().filter(|v| v["message"]["id"] == spawning["message"]["id"]).count();
    assert_eq!(blocks, 3);
    // Children end before their parent.
    let end_at = |s: &Value| {
        position(&frames, "its end", |v| is(v, "system", Some("task_notification")) && v["task_id"] == s["task_id"])
    };
    assert!(children.iter().all(|c| end_at(c) < end_at(top[0])));
    // The process totals have every model; each agent's responses are in them once.
    let totals = |v: &Value, model: &str| {
        let row = &v["modelUsage"][model];
        let n = |k: &str| row[k].as_u64().unwrap_or(0);
        n("inputTokens") + n("cacheCreationInputTokens") + n("outputTokens")
    };
    assert_eq!((totals(&first, "claude-sonnet-5-5"), totals(&first, "claude-haiku-5-5")), (0, 0), "not yet");
    let task_total = |s: &Value| {
        frames.iter().find(|v| is(v, "system", Some("task_notification")) && v["task_id"] == s["task_id"]).unwrap()["usage"]["total_tokens"].as_u64().unwrap()
    };
    assert_eq!(totals(&last, "claude-sonnet-5-5"), task_total(top[0]));
    assert_eq!(totals(&last, "claude-haiku-5-5"), task_total(children[0]) + task_total(children[1]));

    // Stopping the parent ends its children first; nothing of them comes after.
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_AGENT_STEP_MS", "60"), ("FAKE_CLAUDE_EOF_LINGER_MS", "0")]);
    chat.user("agents bgshell cron", None);
    chat.result();
    chat.wait("the first child", |v| is(v, "system", Some("task_started")) && v["parent_task_id"].is_string());
    let parent = chat.wait("the second child", |v| is(v, "system", Some("task_started")) && v["parent_task_id"].is_string())["parent_task_id"].clone();
    chat.control("stop-1", json!({ "subtype": "stop_task", "task_id": parent }));
    chat.reply("stop-1");
    let stopped: Vec<Value> =
        chat.seen.iter().filter(|v| is(v, "system", Some("task_notification"))).cloned().collect();
    assert_eq!(stopped.len(), 3, "two children, then the parent");
    assert!(stopped.iter().all(|v| v["status"] == "stopped") && stopped[2]["task_id"] == parent);
    let set = chat.seen.iter().rfind(|v| is(v, "system", Some("background_tasks_changed"))).unwrap();
    let kinds: Vec<&str> = set["tasks"].as_array().unwrap().iter().filter_map(|t| t["task_type"].as_str()).collect();
    assert_eq!(kinds, ["local_agent", "local_bash"], "the other agent and the dev server run on");
    chat.finish();
}

/// Each token once: input, cache write and output of an API usage.
fn once(usage: &Value) -> u64 {
    ["input_tokens", "cache_creation_input_tokens", "output_tokens"].iter().map(|k| usage[k].as_u64().unwrap()).sum()
}

/// The same of a `result`'s totals, all models.
fn totals_once(result: &Value) -> u64 {
    let rows = result["modelUsage"].as_object().unwrap();
    let n = |row: &Value, key: &str| row[key].as_u64().unwrap();
    rows.values().map(|r| n(r, "inputTokens") + n(r, "cacheCreationInputTokens") + n(r, "outputTokens")).sum()
}

/// The process totals count the calls of every subagent, not only of `agents`: the main
/// conversation's own usage and what the agents' results and ends say. The frames carry the
/// placeholder of the output, so what they add up to never exceeds the totals.
#[test]
fn ai_1_the_totals_have_the_calls_of_every_subagent() {
    let dirs = Dirs::new();
    for (forward, word, tasks) in
        [(false, "agent", 0), (true, "agent", 0), (true, "background", 1), (true, "background nested", 2)]
    {
        let args: &[&str] = if forward { &["--forward-subagent-text"] } else { &[] };
        let mut chat = Chat::start(&dirs, args, &[]);
        chat.user("hello", None);
        let first = chat.result();
        assert_eq!(totals_once(&first), once(&first["usage"]), "the main conversation alone");
        chat.user(word, None);
        let mut results = vec![first, chat.result()];
        if tasks > 0 {
            let turn = |v: &Value| v["type"] == "result" && v["origin"]["kind"] == "task-notification";
            results.push(chat.wait("its notification turn", turn));
        }
        chat.user("hello again", None);
        results.push(chat.result());
        let frames = chat.finish();

        // One response each: a message id; the output count is a placeholder.
        let own: Vec<&Value> =
            frames.iter().filter(|v| v["type"] == "assistant" && v["parent_tool_use_id"].is_string()).collect();
        assert_eq!(own.len(), if forward && tasks != 1 { 2 } else { 1 }, "{word}");
        assert!(own.iter().all(|v| v["message"]["usage"]["output_tokens"] == 8), "{word}");
        let framed: u64 = own.iter().map(|v| once(&v["message"]["usage"])).sum();
        let ends: Vec<u64> = frames
            .iter()
            .filter(|v| is(v, "system", Some("task_notification")))
            .map(|v| v["usage"]["total_tokens"].as_u64().unwrap())
            .collect();
        assert_eq!(ends.len(), tasks, "{word}");
        let said = match tasks {
            0 => {
                let call = frames.iter().find(|v| v["tool_use_result"]["status"] == "completed").unwrap();
                call["tool_use_result"]["totalTokens"].as_u64().unwrap()
            }
            _ => ends.iter().sum(),
        };
        let main: u64 = results.iter().map(|r| once(&r["usage"])).sum();
        assert_eq!(totals_once(results.last().unwrap()), main + said, "{word}");
        assert!(framed < said && framed > 0, "{word}: {framed} of {said}");
        let grows: Vec<u64> = results.iter().map(totals_once).collect();
        assert!(grows.windows(2).all(|w| w[1] > w[0]), "{word}: {grows:?}");
    }
}

/// The CLI's own texts make no call: the answer to `/usage` has no usage.
#[test]
fn ai_1_a_text_of_the_clis_own_has_no_usage() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.user("hello", None);
    let first = chat.result();
    chat.user("/usage", None);
    let second = chat.result();
    let frames = chat.finish();
    let own = frames.iter().find(|v| v["message"]["model"] == "<synthetic>").unwrap();
    assert_eq!(once(&own["message"]["usage"]), 0);
    assert_eq!(totals_once(&second), totals_once(&first));
}

/// 2.1.331 (b1-main:170): `/clear`'s result has no totals, and they start over after it.
#[test]
fn ai_1_the_totals_start_over_with_a_cleared_conversation() {
    let dirs = Dirs::new();
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.user("hello", None);
    let first = chat.result();
    assert!(first["modelUsage"]["fake-model"]["outputTokens"].as_u64().unwrap() > 0);
    chat.user("/clear", None);
    let cleared = chat.result();
    assert_eq!((&cleared["modelUsage"], &cleared["total_cost_usd"]), (&json!({}), &json!(0.0)));
    chat.user("hello", None);
    let next = chat.result();
    assert_eq!(next["modelUsage"]["fake-model"]["inputTokens"], first["modelUsage"]["fake-model"]["inputTokens"]);
    chat.finish();
}

#[test]
fn w3_14_editfile_changes_the_file_only_after_its_edit_is_in_flight() {
    let dirs = Dirs::new();
    std::fs::create_dir_all(dirs.cwd.join("src")).unwrap();
    std::fs::write(dirs.cwd.join("src").join("main.rs"), "fn main() {}\r\nfn x() {}\r\n").unwrap();
    let mut chat = Chat::start(&dirs, &[], &[("FAKE_CLAUDE_EDIT_MS", "400")]);
    chat.user("editfile src/main.rs", None);
    let call = chat.wait("the Edit call", |v| {
        v["type"] == "assistant"
            && v["message"]["content"].as_array().is_some_and(|c| c.iter().any(|b| b["name"] == "Edit"))
    });
    let edit = call["message"]["content"].as_array().unwrap().iter().find(|b| b["name"] == "Edit").unwrap().clone();
    let path = dirs.cwd.join("src").join("main.rs");
    assert_eq!(edit["input"]["file_path"], path.to_string_lossy().as_ref());
    assert_eq!(edit["input"]["old_string"], "fn main() {}");
    assert_eq!(edit["input"]["new_string"], "fn main() {}\r\n// fake-claude edit 1");
    // In flight: the file is still the old one.
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "fn main() {}\r\nfn x() {}\r\n");
    let done = chat.wait("the Edit result", |v| v["type"] == "user" && v.get("tool_use_result").is_some());
    let r = &done["tool_use_result"];
    assert_eq!(r["filePath"], path.to_string_lossy().as_ref());
    assert_eq!(r["originalFile"], "fn main() {}\r\nfn x() {}\r\n");
    assert_eq!(r["structuredPatch"][0]["lines"], json!([" fn main() {}", "+// fake-claude edit 1"]));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "fn main() {}\r\n// fake-claude edit 1\r\nfn x() {}\r\n");
    chat.result();

    // `editcard` asks first; a denial leaves the file (created with one line) alone.
    chat.user("editcard", None);
    let ask = chat.wait("the Edit card", |v| v["type"] == "control_request");
    assert_eq!(ask["request"]["tool_name"], "Edit");
    assert!(ask["request"].get("title").is_none());
    assert_eq!(ask["request"]["display_name"], "Edit");
    let id = ask["request_id"].as_str().unwrap().to_string();
    chat.send(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": { "behavior": "deny", "message": "no" } } }));
    chat.result();
    assert_eq!(std::fs::read_to_string(dirs.cwd.join("README.md")).unwrap(), "<!-- fake-claude file -->\n");
    chat.finish();
}

#[test]
fn w4_03_editpair_edits_two_files_twice_each_with_one_hunk_per_edit() {
    let dirs = Dirs::new();
    std::fs::create_dir_all(dirs.cwd.join("src")).unwrap();
    std::fs::write(dirs.cwd.join("src").join("b.rs"), (1..=8).map(|n| format!("b{n}\r\n")).collect::<String>())
        .unwrap();
    let mut chat = Chat::start(&dirs, &[], &[]);
    chat.user("editpair src/a.txt src/b.rs", None);
    let result = chat.result();
    assert_eq!(result["subtype"], "success");
    let frames = chat.finish();
    let patches: Vec<&Value> = frames
        .iter()
        .filter(|v| v["type"] == "user")
        .filter_map(|v| v.get("tool_use_result"))
        .filter(|r| r.get("structuredPatch").is_some())
        .collect();
    assert_eq!(patches.len(), 4);
    // The missing file was created with twelve lines; its two hunks do not overlap.
    let a = std::fs::read_to_string(dirs.cwd.join("src").join("a.txt")).unwrap();
    assert!(a.starts_with("a line 1\na line 2\na line 3 (changed by fake-claude)\na line 4\n"));
    assert!(a.ends_with("a line 11\nadded by fake-claude\na line 12\n"));
    assert_eq!(patches[0]["structuredPatch"][0]["lines"][2], "-a line 3");
    assert_eq!(patches[0]["structuredPatch"][0]["lines"][3], "+a line 3 (changed by fake-claude)");
    assert_eq!(patches[1]["structuredPatch"][0]["newStart"], 9);
    assert_eq!(
        patches[1]["structuredPatch"][0]["lines"],
        json!([" a line 9", " a line 10", " a line 11", "+added by fake-claude", " a line 12"])
    );
    // The CRLF file keeps its own breaks.
    let b = std::fs::read_to_string(dirs.cwd.join("src").join("b.rs")).unwrap();
    assert_eq!(b, "b1\r\nb2\r\nb3 (changed by fake-claude)\r\nb4\r\nb5\r\nb6\r\nb7\r\nadded by fake-claude\r\nb8\r\n");
    assert_eq!(patches[3]["originalFile"], "b1\r\nb2\r\nb3 (changed by fake-claude)\r\nb4\r\nb5\r\nb6\r\nb7\r\nb8\r\n");
}
