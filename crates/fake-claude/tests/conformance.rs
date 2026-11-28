//! The real CLI's frames (the recordings of the newest fixtures/claude/<version>/stream) and
//! fake-claude's equivalents go through Monolith's own mapper
//! (`monolith_adapter_claude::stream::StreamMapper`). Both must give the same event kinds
//! per frame key, except where [`EXPECTED_DIFFERENCES`] says otherwise; a frame only the
//! real CLI sends must be listed in [`REAL_ONLY`]. Every entry names the work package that
//! removes it, and an entry that is no longer true fails the test. fake-claude's version is
//! the newest folder's.
//!
//! Beyond the top-level fields, every frame and every mapped event payload is reduced to its
//! paths, types and words (`scrub_fixtures::shapes`): a path, type or word only the fake sends,
//! or a frame key only the fake sends, must be in [`FAKE_ONLY`] with the capture scenario
//! that will show what the real CLI sends there (`scrub_fixtures::scenarios`). The real paths
//! the fake leaves out are its simplifications and are not listed. The rhythm of the live
//! frames (`thinking_tokens` per thinking block, `task_progress` per task) must stay within
//! the recordings' ([`rhythm_problems`]).
//!
//! A frame key is `type`, `system/<subtype>`, `stream_event/<event type>` or
//! `control_request/<subtype>`; control responses go to the session, not to the mapper's
//! events, so they are left out there. `CONFORMANCE_PRINT=1` prints both tables, `=events`
//! every mapped event too.
//!
//! Kinds and field names miss differences in values. [`shapes`] compares those the
//! product depends on: the fields and suggestions of each tool's card, what `initialize`,
//! `get_settings` and refused modes answer, the capabilities, the origins and errors of
//! results, the sources of scheduled turns, the plan's form and its windows. Both must give
//! the same sets, except where [`SHAPE_DIFFERENCES`] says why.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::{BTreeMap, BTreeSet};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::time::{Duration, Instant};

use monolith_adapter_claude::stream::{ControlIn, StreamMapper};
use monolith_core::{EventKind, SessionId, Timestamp};
use scrub_fixtures::shapes::{Difference, Shapes, compare};
use serde_json::{Value, json};

/// Event kinds, and top-level fields, per frame key.
type Sets = BTreeMap<String, BTreeSet<String>>;

#[derive(Default)]
struct Seen {
    kinds: Sets,
    fields: Sets,
    shapes: Sets,
    /// Every frame's shape, by frame key.
    frames: Shapes,
    /// Every mapped event's payload shape, by kind.
    events: Shapes,
    /// `thinking_tokens` frames per thinking block, and whether an estimate went down.
    thinking: Vec<(usize, bool)>,
    /// `task_progress` frames per task.
    task_progress: BTreeMap<String, usize>,
}

/// The newest version folder (`scrub_fixtures::fixtures::newest`).
fn newest() -> (String, PathBuf) {
    scrub_fixtures::fixtures::newest()
}

fn fixtures() -> PathBuf {
    newest().1.join("stream")
}

/// The name of an event kind as the UI reads it (`kindName`).
fn kind_name(kind: &EventKind) -> String {
    let v = serde_json::to_value(kind).unwrap_or_default();
    let name = if v["type"] == "other" { &v["value"] } else { &v["type"] };
    name.as_str().unwrap_or("?").to_string()
}

/// The live rhythm of `frames`: `thinking_tokens` per thinking block (between its
/// `content_block_start` and `content_block_stop`) and `task_progress` per task.
fn rhythm(frames: &[Value], into: &mut Seen) {
    let mut open: Option<(usize, Option<i64>, bool)> = None;
    for f in frames {
        match frame_key(f).as_str() {
            "stream_event/content_block_start"
                if f.pointer("/event/content_block/type") == Some(&json!("thinking")) =>
            {
                open = Some((0, None, false));
            }
            "stream_event/content_block_stop" => {
                if let Some((n, _, down)) = open.take() {
                    into.thinking.push((n, down));
                }
            }
            "system/thinking_tokens" => {
                if let Some((n, last, down)) = &mut open {
                    let est = f["estimated_tokens"].as_i64();
                    *down |= matches!((*last, est), (Some(a), Some(b)) if b < a);
                    *n += 1;
                    *last = est.or(*last);
                }
            }
            "system/task_progress" => {
                *into.task_progress.entry(f["task_id"].as_str().unwrap_or("?").to_string()).or_default() += 1;
            }
            _ => {}
        }
    }
}

fn frame_key(v: &Value) -> String {
    let text = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or("?").to_string();
    match v.get("type").and_then(Value::as_str) {
        Some("system") => format!("system/{}", text("subtype")),
        Some("stream_event") => {
            format!("stream_event/{}", v.pointer("/event/type").and_then(Value::as_str).unwrap_or("?"))
        }
        Some("control_request") => {
            format!("control_request/{}", v.pointer("/request/subtype").and_then(Value::as_str).unwrap_or("?"))
        }
        Some(t) => t.to_string(),
        None => "(no type)".into(),
    }
}

/// Maps `frames` in order with one mapper and collects the kinds each key produces: event
/// kinds (`warning:<code>` for warnings), `signal:<name>` and `control:<direction>`.
fn map_frames(frames: &[Value], into: &mut Seen) {
    let mut mapper = StreamMapper::new(SessionId::new("conformance"));
    rhythm(frames, into);
    for f in frames {
        let key = frame_key(f);
        if key == "control_response" {
            continue;
        }
        into.frames.entry(key.clone()).or_default().add(f);
        // Fields of the frame, and of the part that carries its content.
        let fields = into.fields.entry(key.clone()).or_default();
        fields.extend(f.as_object().into_iter().flatten().map(|(k, _)| k.clone()));
        for inner in ["request", "rate_limit_info"] {
            fields.extend(
                f.get(inner).and_then(Value::as_object).into_iter().flatten().map(|(k, _)| format!("{inner}.{k}")),
            );
        }
        let mapped = mapper.map(f, Timestamp(0));
        if std::env::var("CONFORMANCE_PRINT").is_ok_and(|v| v == "events") {
            for e in &mapped.events {
                eprintln!("{key} -> {:?} {}", e.kind, e.payload.to_string().chars().take(600).collect::<String>());
            }
            for sig in &mapped.signals {
                eprintln!("{key} -> {sig:?}");
            }
        }
        for e in &mapped.events {
            into.events.entry(kind_name(&e.kind)).or_default().add(&e.payload);
        }
        let set = into.kinds.entry(key).or_default();
        for e in &mapped.events {
            let v = serde_json::to_value(&e.kind).unwrap_or_default();
            let kind = v.get("type").and_then(Value::as_str).unwrap_or("?").to_string();
            let name = match kind.as_str() {
                "warning" => format!("warning:{}", e.payload.get("code").and_then(Value::as_str).unwrap_or("?")),
                "other" => format!("other:{}", v.get("value").and_then(Value::as_str).unwrap_or("?")),
                _ => kind,
            };
            set.insert(name);
        }
        for s in &mapped.signals {
            let text = format!("{s:?}");
            let name: String = text.chars().take_while(char::is_ascii_alphanumeric).collect();
            set.insert(format!("signal:{name}"));
        }
        match &mapped.control {
            Some(ControlIn::Request { .. }) => {
                set.insert("control:request".into());
            }
            Some(ControlIn::Cancel { .. }) => {
                set.insert("control:cancel".into());
            }
            Some(ControlIn::Response { .. }) | None => {}
        }
    }
}

/// The name of a value: its text for the short words the product reads, else its JSON type.
fn word(v: &Value) -> String {
    match v {
        Value::Null => "none".into(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => b.to_string(),
        Value::Number(_) => "number".into(),
        Value::Array(_) => "list".into(),
        Value::Object(_) => "object".into(),
    }
}

fn keys(v: &Value) -> impl Iterator<Item = String> + '_ {
    v.as_object().into_iter().flatten().map(|(k, _)| k.clone())
}

fn words(v: &Value) -> impl Iterator<Item = String> + '_ {
    v.as_array().into_iter().flatten().map(word)
}

/// The values the product depends on, as named sets (module docs). `asked` names the subtype
/// of each control request by its id.
fn shapes(frames: &[Value], asked: &BTreeMap<String, String>, into: &mut Sets) {
    let mut add = |name: String, values: Vec<String>| into.entry(name).or_default().extend(values);
    for f in frames {
        match frame_key(f).as_str() {
            "control_response" => {
                let r = &f["response"];
                let Some(subtype) = r["request_id"].as_str().and_then(|id| asked.get(id)) else { continue };
                if r["subtype"] == "error" {
                    if r.get("error_code").is_some() {
                        add(format!("{subtype} error_code"), vec![word(&r["error_code"])]);
                    }
                    continue;
                }
                let body = &r["response"];
                match subtype.as_str() {
                    "initialize" => {
                        add("initialize fields".into(), keys(body).collect());
                        add("initialize capabilities".into(), words(&body["capabilities"]).collect());
                        // The e-mail and the organization are dropped from the fixtures.
                        let account =
                            keys(&body["account"]).filter(|k| !matches!(k.as_str(), "email" | "organization"));
                        add("initialize account fields".into(), account.collect());
                        let plan = body["account"]["subscriptionType"].as_str().unwrap_or("");
                        let form = if plan.starts_with("Claude ") { "display name" } else { "word" };
                        add("initialize plan form".into(), vec![form.into()]);
                        let flags = body["models"].as_array().into_iter().flatten().map(|m| {
                            let levels = m["supportedEffortLevels"].as_array().map_or(0, Vec::len);
                            format!("auto {} with {levels} levels", m["supportsAutoMode"] == true)
                        });
                        add("initialize model flags".into(), flags.collect());
                    }
                    "get_settings" => {
                        add("get_settings fields".into(), keys(body).collect());
                        add("get_settings applied fields".into(), keys(&body["applied"]).collect());
                    }
                    // An accepted `apply_flag_settings` has no `response`.
                    "apply_flag_settings" | "set_permission_mode" | "set_model" | "interrupt" => {
                        add(format!("{subtype} answer"), vec![word(body)]);
                        add(format!("{subtype} answer fields"), keys(body).collect());
                    }
                    _ => {}
                }
            }
            "control_request/can_use_tool" => {
                let r = &f["request"];
                let tool = word(&r["tool_name"]);
                add(format!("card {tool} fields"), keys(r).collect());
                let name = if r["display_name"] == r["tool_name"] { "the tool's name" } else { "another" };
                add("card display name".into(), vec![name.into()]);
                let suggestions = r["permission_suggestions"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|s| format!("{} to {}", word(&s["type"]), word(&s["destination"])));
                add(format!("card {tool} suggestions"), suggestions.collect());
                add(format!("card {tool} reason type"), vec![word(&r["decision_reason_type"])]);
            }
            "system/init" => add("init capabilities".into(), words(&f["capabilities"]).collect()),
            "result" => {
                let origin = word(&f["origin"]["kind"]);
                let reason = word(&f["terminal_reason"]);
                let what = if f["is_error"] == true { "failed" } else { "ended" };
                add("result origins".into(), vec![origin]);
                add("result reasons".into(), vec![format!("{what}: {reason}")]);
                let errors = words(&f["errors"]).map(|e| match e.split_once(']') {
                    Some((tag, _)) if tag.starts_with('[') => format!("{reason}: {tag}]"),
                    _ => format!("{reason}: text"),
                });
                add("result errors".into(), errors.collect());
            }
            "command_lifecycle" => {
                add("lifecycle".into(), vec![format!("{} {}", word(&f["state"]), word(&f["wakeup_source"]))]);
            }
            "rate_limit_event" => {
                let windows = f["rate_limit_info"]["unifiedWindows"].as_object().into_iter().flatten();
                add("plan window fields".into(), windows.flat_map(|(_, w)| keys(w).collect::<Vec<_>>()).collect());
            }
            _ => {}
        }
    }
}

/// The real frames of every fixture file, one mapper per file.
fn real() -> Seen {
    let mut out = Seen::default();
    let mut files: Vec<PathBuf> = std::fs::read_dir(fixtures())
        .expect("fixtures/claude/<newest>/stream")
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "ndjson"))
        .collect();
    files.sort();
    assert!(files.len() >= 10, "only {} fixture files", files.len());
    for file in files {
        let text = std::fs::read_to_string(&file).unwrap();
        let rows: Vec<Value> = text.lines().map(|l| serde_json::from_str::<Value>(l).unwrap()).collect();
        let lines = |dir: &'static str| {
            rows.iter().filter(move |r| r["dir"] == dir).map(|r| r["line"].clone()).filter(Value::is_object)
        };
        let frames: Vec<Value> = lines("out").collect();
        let asked = lines("in")
            .filter(|v| v["type"] == "control_request")
            .map(|v| (word(&v["request_id"]), word(&v["request"]["subtype"])))
            .collect();
        map_frames(&frames, &mut out);
        shapes(&frames, &asked, &mut out.shapes);
    }
    out
}

// ---------------------------------------------------------------------------------------
// fake-claude runs
// ---------------------------------------------------------------------------------------

const BIN: &str = env!("CARGO_BIN_EXE_fake-claude");
const WAIT: Duration = Duration::from_secs(20);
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
    "--forward-subagent-text",
];

struct Fake {
    child: Child,
    stdin: Option<ChildStdin>,
    rx: Receiver<Value>,
    seen: Vec<Value>,
    /// The subtype of every control request sent, by its id.
    asked: BTreeMap<String, String>,
    session: String,
    tmp: tempfile::TempDir,
}

impl Fake {
    fn start(extra: &[&str], env: &[(&str, &str)]) -> Fake {
        let session = uuid::Uuid::new_v4().to_string();
        Fake::spawn(tempfile::tempdir().unwrap(), session, "--session-id", extra, env)
    }

    /// Ends the process and resumes its conversation; returns the frames so far too.
    fn resume(mut self, env: &[(&str, &str)]) -> (Vec<Value>, Fake) {
        self.stdin = None;
        let seen = self.drain();
        let (tmp, session) = (std::mem::replace(&mut self.tmp, tempfile::tempdir().unwrap()), self.session.clone());
        let mut next = Fake::spawn(tmp, session, "--resume", &[], env);
        next.asked = std::mem::take(&mut self.asked);
        (seen, next)
    }

    /// Ends the process and takes everything it printed into `out`.
    fn into(mut self, out: &mut Seen) {
        let asked = std::mem::take(&mut self.asked);
        let frames = self.finish();
        map_frames(&frames, out);
        shapes(&frames, &asked, &mut out.shapes);
    }

    fn spawn(tmp: tempfile::TempDir, session: String, how: &str, extra: &[&str], env: &[(&str, &str)]) -> Fake {
        let cwd = tmp.path().join("project");
        std::fs::create_dir_all(&cwd).unwrap();
        std::fs::write(cwd.join("README.md"), "one\ntwo\n").unwrap();
        let mut c = Command::new(BIN);
        c.env_clear();
        for k in PASS_ENV {
            if let Some(v) = std::env::var_os(k) {
                c.env(k, v);
            }
        }
        c.env("CLAUDE_CONFIG_DIR", tmp.path().join("config"))
            .env("CLAUDE_CODE_TMPDIR", tmp.path().join("tmp"))
            .env("FAKE_CLAUDE_STREAM_DELAY_MS", "0")
            .env("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS", "1")
            .env("CLAUDE_CODE_STARTUP_FAILURE_RESULTS", "1")
            .envs(env.iter().copied())
            .current_dir(&cwd)
            .args(ARGS)
            .args([how, &session, "--model", "haiku"])
            .args(extra)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut child = c.spawn().unwrap();
        let stdin = child.stdin.take();
        let out = child.stdout.take().unwrap();
        let (tx, rx) = channel();
        std::thread::spawn(move || {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if let Ok(v) = serde_json::from_str::<Value>(&line)
                    && tx.send(v).is_err()
                {
                    break;
                }
            }
        });
        Fake { child, stdin, rx, seen: Vec::new(), asked: BTreeMap::new(), session, tmp }
    }

    fn send(&mut self, v: Value) {
        let stdin = self.stdin.as_mut().unwrap();
        writeln!(stdin, "{v}").unwrap();
        stdin.flush().unwrap();
    }

    fn user(&mut self, text: &str) {
        self.send(json!({
            "type": "user", "uuid": uuid::Uuid::new_v4().to_string(),
            "message": { "role": "user", "content": [{ "type": "text", "text": text }] },
            "parent_tool_use_id": null, "origin": { "kind": "human" }, "priority": "next",
        }));
    }

    fn control(&mut self, request: Value) -> String {
        let id = uuid::Uuid::new_v4().to_string();
        self.asked.insert(id.clone(), word(&request["subtype"]));
        self.send(json!({ "type": "control_request", "request_id": id, "request": request }));
        id
    }

    /// A control request and its reply.
    fn ask(&mut self, request: Value) -> Value {
        let id = self.control(request);
        self.wait("control reply", false, |v| v["type"] == "control_response" && v["response"]["request_id"] == id)
    }

    fn initialize(&mut self) {
        let id = self
            .control(json!({ "subtype": "initialize", "forwardSubagentText": true, "perTaskStopAffordance": true }));
        self.wait("initialize reply", false, |v| v["type"] == "control_response" && v["response"]["request_id"] == id);
    }

    /// Waits for a frame matching `pred`; answers open `can_use_tool` requests meanwhile
    /// with an allow (AskUserQuestion with a free-text answer), unless `leave_open`.
    fn wait(&mut self, what: &str, leave_open: bool, pred: impl Fn(&Value) -> bool) -> Value {
        let deadline = Instant::now() + WAIT;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match self.rx.recv_timeout(left) {
                Ok(v) => {
                    self.seen.push(v.clone());
                    if !leave_open && v["type"] == "control_request" && v["request"]["subtype"] == "can_use_tool" {
                        let input = v["request"]["input"].clone();
                        let mut answer = json!({ "behavior": "allow", "updatedInput": input });
                        if v["request"]["tool_name"] == "AskUserQuestion" {
                            let mut answers = serde_json::Map::new();
                            for q in v["request"]["input"]["questions"].as_array().into_iter().flatten() {
                                answers.insert(q["question"].as_str().unwrap_or("").to_string(), json!("Other"));
                            }
                            answer["updatedInput"] =
                                json!({ "questions": v["request"]["input"]["questions"], "answers": answers });
                        }
                        let id = v["request_id"].clone();
                        self.send(json!({
                            "type": "control_response",
                            "response": { "subtype": "success", "request_id": id, "response": answer }
                        }));
                    }
                    if pred(&v) {
                        return v;
                    }
                }
                Err(RecvTimeoutError::Timeout) => panic!("timed out waiting for {what}"),
                Err(RecvTimeoutError::Disconnected) => panic!("stdout closed before {what}"),
            }
        }
    }

    fn result(&mut self) -> Value {
        self.wait("result", false, |v| v["type"] == "result")
    }

    /// Closes stdin, drains stdout and returns every frame.
    fn finish(mut self) -> Vec<Value> {
        self.stdin = None;
        self.drain()
    }

    fn drain(&mut self) -> Vec<Value> {
        let deadline = Instant::now() + WAIT;
        while self.child.try_wait().unwrap().is_none() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        while let Ok(v) = self.rx.recv_timeout(Duration::from_millis(200)) {
            self.seen.push(v);
        }
        std::mem::take(&mut self.seen)
    }
}

impl Drop for Fake {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

/// fake-claude's equivalents of what the fixtures captured.
fn fake() -> Seen {
    let mut out = Seen::default();

    // Control requests without a turn (a1, a2).
    let mut c = Fake::start(&[], &[]);

    c.initialize();
    c.ask(json!({ "subtype": "get_settings" }));
    c.ask(json!({ "subtype": "apply_flag_settings", "settings": { "ultracode": true } }));
    for mode in ["auto", "bypassPermissions", "default"] {
        c.ask(json!({ "subtype": "set_permission_mode", "mode": mode }));
    }
    c.ask(json!({ "subtype": "set_model", "model": "claude-haiku-4-5-20251001" }));
    c.ask(json!({ "subtype": "set_permission_mode", "mode": "auto" }));
    c.ask(json!({ "subtype": "interrupt" }));
    c.into(&mut out);

    // A refused start (a3).
    let unknown = uuid::Uuid::new_v4().to_string();
    let c = Fake::spawn(tempfile::tempdir().unwrap(), unknown, "--resume", &[], &[]);
    c.into(&mut out);

    // Thinking, a read, AskUserQuestion, a Bash card, /clear and a plan (b1); the flag shows
    // the thinking text (b4).
    let mut c = Fake::start(&["--thinking-display", "summarized"], &[]);
    c.initialize();
    for text in ["think then read README", "ask me a question", "perm please", "touchfile please", "outside notes"] {
        c.user(text);
        c.result();
    }
    c.user("/clear");
    c.wait("conversation_reset", false, |v| v["type"] == "conversation_reset");
    // `/clear` has a result of its own; the plan's is the next one.
    c.result();
    c.user("plan it");
    c.result();
    c.into(&mut out);

    // An interrupt with an open card and a queued message (b1).
    let mut c = Fake::start(&[], &[]);
    c.initialize();
    c.user("perm please");
    c.wait("card", true, |v| v["type"] == "control_request" && v["request"]["subtype"] == "can_use_tool");
    c.user("queued message");
    c.control(json!({ "subtype": "interrupt", "cancel_queued": true }));
    c.result();
    c.into(&mut out);

    // A background shell and a background agent (b3).
    let mut c = Fake::start(&[], &[("FAKE_CLAUDE_BACKGROUND_MS", "200")]);
    c.initialize();
    c.user("bgshell please");
    c.result();
    c.user("background please");
    c.result();
    c.wait("the agent's end", false, |v| v["subtype"] == "task_notification");
    std::thread::sleep(Duration::from_millis(600));
    c.into(&mut out);

    // A conversation resumed after background work (b4): the empty result before its turn.
    let mut c = Fake::start(&[], &[]);
    c.initialize();
    c.user("hello");
    c.result();
    let (seen, mut c) = c.resume(&[("FAKE_CLAUDE_RESUME_EMPTY_RESULT", "1")]);
    map_frames(&seen, &mut out);
    shapes(&seen, &c.asked, &mut out.shapes);
    c.initialize();
    c.user("again");
    c.result();
    c.result();
    c.into(&mut out);

    // The workflow card (o2), a wakeup and a cron (d1).
    let mut c = Fake::start(&[], &[("FAKE_CLAUDE_WAKEUP_S", "1")]);
    c.initialize();
    c.user("workflow please");
    c.result();
    c.user("wakeup soon");
    c.result();
    c.user("cron oneshot please");
    c.result();
    let woken = |source: &'static str| move |v: &Value| v["wakeup_source"] == source && v["state"] == "started";
    if !c.seen.iter().any(woken("loop_wakeup")) {
        c.wait("the wakeup turn", false, woken("loop_wakeup"));
    }
    if !c.seen.iter().any(woken("schedule_wakeup")) {
        c.wait("the cron turn", false, woken("schedule_wakeup"));
    }
    c.result();
    c.into(&mut out);

    // The task tools of the checklist (b2).
    let mut c = Fake::start(&["--settings", r#"{"env":{"CLAUDE_CODE_ENABLE_TODO_TOOLS":"1"}}"#], &[]);
    c.initialize();
    c.user("todo please");
    c.result();
    c.into(&mut out);
    out
}

/// Frame keys whose event kinds differ between the real CLI and the fake, with the reason
/// and the work package that removes the entry.
const EXPECTED_DIFFERENCES: &[(&str, &str)] = &[];

/// Frame keys only the real CLI sends in these fixtures, and what becomes of them.
const REAL_ONLY: &[(&str, &str)] = &[];

/// Named shapes ([`shapes`]) whose sets differ on purpose: the name, what only one side has,
/// and why. An entry that is no longer true fails the test.
const SHAPE_DIFFERENCES: &[(&str, &[&str], &[&str], &str)] = &[
    (
        "initialize model flags",
        &["auto true with 4 levels"],
        &[],
        "Opus 4.6 and Sonnet 4.6 have no xhigh; the fake lists no older models",
    ),
    (
        "card Glob fields",
        &[
            "subtype",
            "tool_name",
            "display_name",
            "input",
            "description",
            "permission_suggestions",
            "decision_reason",
            "decision_reason_type",
            "tool_use_id",
        ],
        &[],
        "a Glob outside the folders: the fake's `outside` is a Read with the same fields",
    ),
    ("card Glob suggestions", &["addRules to session"], &[], "as above"),
    ("card Glob reason type", &["workingDir"], &[], "as above"),
];

/// Top-level fields (and fields of `request` and `rate_limit_info`) the real CLI sends and
/// the fake does not; a new real field, or one the fake gained, fails the test.
const FIELDS_ONLY_REAL: &[(&str, &[&str])] = &[
    // Every result of a turn has it; the fake sends it only with the `loginsoon` scenario (the
    // sign-in expiry tests decide when).
    ("result", &["credential_expires_at"]),
];

/// Real frames the mapper does not know (one warning per type): allowed only here.
const UNKNOWN_TO_MAPPER: &[&str] = &[];

fn print_table(name: &str, kinds: &Sets) {
    for (k, set) in kinds {
        eprintln!("{name} {k}: {}", set.iter().cloned().collect::<Vec<_>>().join(","));
    }
}

/// The real-only fields that [`FIELDS_ONLY_REAL`] does not list, and the listed ones that
/// are not real-only any more.
fn field_problems(real: &Sets, fake: &Sets) -> Vec<String> {
    let mut problems = Vec::new();
    for (key, r) in real {
        let Some(f) = fake.get(key) else { continue };
        let only: BTreeSet<&str> = r.difference(f).map(String::as_str).collect();
        let listed: BTreeSet<&str> =
            FIELDS_ONLY_REAL.iter().filter(|(k, _)| k == key).flat_map(|(_, l)| l.iter().copied()).collect();
        if only != listed {
            problems.push(format!("{key}: fields only the real CLI sends are {only:?}, listed {listed:?}"));
        }
    }
    problems
}

/// The shapes ([`shapes`]) that differ, except as [`SHAPE_DIFFERENCES`] lists them.
fn shape_problems(real: &Sets, fake: &Sets) -> Vec<String> {
    let empty = BTreeSet::new();
    let names: BTreeSet<&String> = real.keys().chain(fake.keys()).collect();
    let mut problems = Vec::new();
    for name in &names {
        let (r, f) = (real.get(*name).unwrap_or(&empty), fake.get(*name).unwrap_or(&empty));
        let only_real: BTreeSet<&str> = r.difference(f).map(String::as_str).collect();
        let only_fake: BTreeSet<&str> = f.difference(r).map(String::as_str).collect();
        let listed = SHAPE_DIFFERENCES.iter().find(|(n, ..)| n == name);
        let (want_real, want_fake) = listed.map_or_else(Default::default, |(_, r, f, _)| {
            (r.iter().copied().collect(), f.iter().copied().collect::<BTreeSet<&str>>())
        });
        if only_real != want_real || only_fake != want_fake {
            problems.push(format!(
                "{name}: only the real CLI has {only_real:?} (listed {want_real:?}), only the fake {only_fake:?} (listed {want_fake:?})"
            ));
        }
    }
    let known = |n: &str| names.iter().any(|x| x.as_str() == n);
    problems.extend(
        SHAPE_DIFFERENCES.iter().filter(|(n, ..)| !known(n)).map(|(n, ..)| format!("{n}: listed, but nobody has it")),
    );
    problems
}

#[test]
fn real_and_fake_frames_give_the_same_event_kinds() {
    let (real, fake) = (real(), fake());
    if std::env::var_os("CONFORMANCE_PRINT").is_some() {
        print_table("real", &real.kinds);
        print_table("fake", &fake.kinds);
        print_table("real shape", &real.shapes);
        print_table("fake shape", &fake.shapes);
    }
    let mut problems = field_problems(&real.fields, &fake.fields);
    problems.extend(shape_problems(&real.shapes, &fake.shapes));
    let (real, fake) = (real.kinds, fake.kinds);
    for (key, kinds) in &real {
        if kinds.contains("warning:unknownMessage") && !UNKNOWN_TO_MAPPER.contains(&key.as_str()) {
            problems.push(format!("{key}: the mapper does not know this frame"));
        }
        let listed = EXPECTED_DIFFERENCES.iter().any(|(k, _)| k == key);
        match fake.get(key) {
            Some(f) if f != kinds && !listed => {
                problems.push(format!("{key}: real {kinds:?}, fake {f:?}"));
            }
            Some(f) if f == kinds && listed => {
                problems.push(format!("{key}: listed as different, but the kinds match now"));
            }
            Some(_) => {}
            None => {
                if !REAL_ONLY.iter().any(|(k, _)| k == key) {
                    problems.push(format!("{key}: only the real CLI sends it (kinds {kinds:?})"));
                }
            }
        }
    }
    for (key, _) in REAL_ONLY {
        if !real.contains_key(*key) || fake.contains_key(*key) {
            problems.push(format!("{key}: in REAL_ONLY, but it is not real-only any more"));
        }
    }
    for key in UNKNOWN_TO_MAPPER {
        if !real.get(*key).is_some_and(|k| k.contains("warning:unknownMessage")) {
            problems.push(format!("{key}: in UNKNOWN_TO_MAPPER, but the mapper knows it now"));
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

/// What only the fake sends, and the capture scenario (`scrub_fixtures::scenarios::SCENARIOS`)
/// whose recording will show what the real CLI sends there. Keys: `frame <key>` (a frame only
/// the fake sends), `frame <key> <path>`, `event <kind> <path>` (a path), with `:<type>` (a type)
/// or `=<word>` (a word of a real enum). A path under one listed is covered by it.
const FAKE_ONLY: &[(&str, &str)] = &[
    // MCP servers of every source.
    ("frame system/init mcp_servers[].source=user", "e2-mcp-servers"),
    ("event vendorSessionStarted mcpServers[].source=user", "e2-mcp-servers"),
    ("event sessionInfo mcpServers[].source=user", "e2-mcp-servers"),
    // / commands with aliases and of every origin.
    ("frame system/commands_changed commands[].aliases", "e4-plugins-and-commands"),
    ("event commandsChanged commands[].aliases", "e4-plugins-and-commands"),
    ("event commandsChanged commands[].origin=custom", "e4-plugins-and-commands"),
    // A workflow, its tasks, and a foreground agent whose messages and calls are forwarded.
    ("frame assistant message.stop_reason:string", "e8-workflow"),
    ("frame user parent_tool_use_id:string", "e8-workflow"),
    ("event toolCallStarted parentToolUseId", "e8-workflow"),
    ("frame system/background_tasks_changed tasks[].task_type=local_workflow", "e8-workflow"),
    ("frame system/background_tasks_changed tasks[].tool_use_id", "e8-workflow"),
    ("event backgroundTasksChanged tasks[].kind=workflow", "e8-workflow"),
    ("event backgroundTasksChanged tasks[].runId:null", "e8-workflow"),
    ("event backgroundTasksChanged tasks[].taskType=local_workflow", "e8-workflow"),
    ("frame system/task_started task_type=local_workflow", "e8-workflow"),
    ("frame system/task_started workflow_name", "e8-workflow"),
    ("event taskStarted kind=workflow", "e8-workflow"),
    ("event taskStarted runId:null", "e8-workflow"),
    ("event taskStarted taskType=local_workflow", "e8-workflow"),
    ("event taskStarted workflowName:string", "e8-workflow"),
    ("event taskEnded kind=workflow", "e8-workflow"),
    // Its agents' progress as 2.1.331 reports it (the fake's workflow), and the phases its end
    // carries: no recording has a workflow yet.
    ("frame system/task_progress", "e8-workflow"),
    ("event taskProgress", "e8-workflow"),
    ("event taskEnded workflow", "e8-workflow"),
    ("frame user tool_use_result.runId", "e8-workflow"),
    ("frame user tool_use_result.scriptPath", "e8-workflow"),
    ("frame user tool_use_result.summary", "e8-workflow"),
    ("frame user tool_use_result.taskType", "e8-workflow"),
    ("frame user tool_use_result.transcriptDir", "e8-workflow"),
    ("frame user tool_use_result.workflowName", "e8-workflow"),
    ("event toolCallFinished structured.kind=workflow", "e8-workflow"),
    ("event toolCallFinished structured.runId", "e8-workflow"),
    ("event toolCallFinished structured.scriptPath", "e8-workflow"),
    ("event toolCallFinished structured.summary", "e8-workflow"),
    ("event toolCallFinished structured.taskType", "e8-workflow"),
    ("event toolCallFinished structured.workflowName", "e8-workflow"),
];

/// A real enum is one seen this often.
const MIN_ENUM: u64 = 3;

/// Last path segments whose words are names (tools, agents, models, commands) or the model's
/// own text, not an enum.
const NAMES: &[&str] = &[
    "name",
    "tool_name",
    "display_name",
    "tool",
    "model",
    "subagent_type",
    "agentType",
    "subagentType",
    "agents",
    "skills",
    "plugins",
    "tools",
    "slash_commands",
    "slashCommands",
    "aliases",
    "terminal_slash_commands",
    "terminalSlashCommands",
    "description",
    "text",
    "title",
    "subject",
];

/// A tool's input is the model's (per tool, its schema's fields): never compared.
fn compared(path: &str) -> bool {
    const INPUTS: &[&str] = &["input", "tool_input", "wire_tool_inputs", "updatedInput"];
    !path.split('.').any(|seg| INPUTS.contains(&seg.trim_end_matches("[]")))
}

/// What the fake sends otherwise than the recordings show, where the real form is known, and
/// why it stays so. Keys as in [`FAKE_ONLY`]; an entry that is no longer true fails.
const FAKE_SIMPLIFIED: &[(&str, &str)] = &[
    (
        "frame result modelUsage.haiku",
        "the fake keeps the --model alias as the model's name; the CLI names the resolved id (claude-haiku-…)",
    ),
    ("frame system/init powershell_path:null", "the fake reports no PowerShell; the CLI names the one it found"),
];

fn names_words(path: &str) -> bool {
    NAMES.contains(&path.replace("[]", "").rsplit('.').next().unwrap_or(""))
}

fn parent(path: &str) -> &str {
    if let Some(p) = path.strip_suffix("[]") {
        return p;
    }
    path.rfind('.').map_or("", |i| &path[..i])
}

/// The keys of everything only the fake sends (see [`FAKE_ONLY`]).
fn fake_only(real: &Seen, fake: &Seen) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    for (side, r, f) in [("frame", &real.frames, &fake.frames), ("event", &real.events, &fake.events)] {
        for name in f.keys().filter(|k| !r.contains_key(*k)) {
            out.insert(format!("{side} {name}"));
        }
        let diffs = compare(r, f, MIN_ENUM);
        let only: BTreeSet<(String, String)> = diffs
            .iter()
            .filter(|(_, _, d)| *d == Difference::OnlyOther)
            .map(|(n, p, _)| (n.clone(), p.clone()))
            .collect();
        for (name, path, d) in diffs {
            if !compared(&path) {
                continue;
            }
            match d {
                Difference::OnlyReal => {}
                Difference::OnlyOther => {
                    if !only.contains(&(name.clone(), parent(&path).to_string())) {
                        out.insert(format!("{side} {name} {path}"));
                    }
                }
                Difference::Types(types) => {
                    out.extend(types.iter().map(|t| format!("{side} {name} {path}:{t}")));
                }
                Difference::Words(words) if !names_words(&path) => {
                    out.extend(words.iter().map(|w| format!("{side} {name} {path}={w}")));
                }
                Difference::Words(_) => {}
            }
        }
    }
    out
}

/// The fake's live rhythm against the recordings': no more `thinking_tokens` per thinking block
/// than a recording has, none that goes down, and `task_progress` per task within the
/// recordings' (when they have any).
fn rhythm_problems(real: &Seen, fake: &Seen) -> Vec<String> {
    let mut problems = Vec::new();
    let most = |v: &[(usize, bool)]| v.iter().map(|x| x.0).max().unwrap_or(0);
    if fake.thinking.iter().any(|x| x.1) {
        problems.push("thinking_tokens: an estimate of the fake goes down".to_string());
    }
    if most(&fake.thinking) > most(&real.thinking) {
        problems.push(format!(
            "thinking_tokens: the fake sends {} in a block, the recordings at most {}",
            most(&fake.thinking),
            most(&real.thinking)
        ));
    }
    let tasks = |s: &Seen| s.task_progress.values().copied().max().unwrap_or(0);
    if !real.task_progress.is_empty() && tasks(fake) > tasks(real) {
        problems.push(format!(
            "task_progress: the fake sends {} for a task, the recordings at most {}",
            tasks(fake),
            tasks(real)
        ));
    }
    problems
}

#[test]
fn only_listed_paths_types_and_words_are_the_fakes_own() {
    let (real, fake) = (real(), fake());
    let only = fake_only(&real, &fake);
    if std::env::var_os("CONFORMANCE_PRINT").is_some() {
        for k in &only {
            eprintln!("fake only: {k}");
        }
    }
    let listed: BTreeSet<String> = FAKE_ONLY.iter().chain(FAKE_SIMPLIFIED).map(|(k, _)| k.to_string()).collect();
    let mut problems: Vec<String> =
        only.difference(&listed).map(|k| format!("{k}: only the fake sends it (FAKE_ONLY)")).collect();
    problems.extend(
        listed
            .difference(&only)
            .map(|k| format!("{k}: in FAKE_ONLY, but the fake does not send it any more or a recording has it")),
    );
    for (key, scenario) in FAKE_ONLY {
        if !scrub_fixtures::scenarios::SCENARIOS.iter().any(|s| s.name == *scenario) {
            problems.push(format!("{key}: no capture scenario {scenario}"));
        }
    }
    problems.extend(rhythm_problems(&real, &fake));
    problems.extend(unknown_to_the_cli(&fake));
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

/// The `system` subtypes and result subtypes the fake sends that the CLI's schema does not
/// name (fixtures/claude/<newest>/cli-strings.json, `scripts/cli-strings.mjs`).
fn unknown_to_the_cli(fake: &Seen) -> Vec<String> {
    let path = newest().1.join("cli-strings.json");
    let cli: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_default()).unwrap_or_default();
    let names = |p: &str| -> BTreeSet<String> {
        cli.pointer(p)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_string)
            .collect()
    };
    let (system, results) = (names("/messageTypes/system"), names("/failureCodes/resultSubtypes"));
    let mut problems = Vec::new();
    for key in fake.frames.keys() {
        if let Some(sub) = key.strip_prefix("system/")
            && !system.contains(sub)
        {
            problems.push(format!("{key}: the fake sends it, the CLI's schema has no such subtype"));
        }
    }
    let sent = fake.frames.get("result").and_then(|s| s.fields.get("subtype")).and_then(|f| f.words.clone());
    for sub in sent.unwrap_or_default().difference(&results) {
        problems.push(format!("result {sub}: the fake sends it, the CLI's schema has no such result"));
    }
    problems
}

/// fake-claude's version is the newest fixtures folder's: the recordings it follows.
#[test]
fn the_fake_is_the_version_of_the_newest_recordings() {
    let out = Command::new(BIN).arg("--version").env_remove("FAKE_CLAUDE_VERSION").output().unwrap();
    let printed = String::from_utf8_lossy(&out.stdout);
    let version = printed.split_whitespace().next().unwrap_or("");
    assert_eq!(version, newest().0, "fake-claude's FAKE_CLAUDE_VERSION default (src/session.rs DEFAULT_VERSION)");
}

/// The turns the API refuses, as the mapper reads them.
#[test]
fn a_refused_turn_says_why_and_its_sentence_is_marked() {
    let mut c = Fake::start(&[], &[]);
    c.initialize();
    let mut mapper = StreamMapper::new(SessionId::new("conformance"));
    let mut read = 0;
    for (words, cause, window, code) in [
        ("limit-hit", "limit", Some("five_hour"), "rate_limit"),
        ("read limit-hit-weekly", "limit", Some("seven_day"), "rate_limit"),
        ("auth-error", "auth", None, "authentication_failed"),
        ("overloaded", "overloaded", None, "server_error"),
    ] {
        c.user(words);
        c.result();
        let events: Vec<_> = c.seen[read..].iter().flat_map(|f| mapper.map(f, Timestamp(0)).events).collect();
        read = c.seen.len();
        let failed = &events.iter().find(|e| e.kind == EventKind::TurnFailed).unwrap().payload;
        assert_eq!(failed["cause"], cause, "{words}");
        assert_eq!(failed["limit"]["window"].as_str(), window, "{words}");
        assert_eq!(failed["limit"]["resetsAt"].is_i64(), window.is_some(), "{words}");
        let sentence = events.iter().find(|e| e.payload.get("apiError").is_some()).unwrap();
        assert_eq!((&sentence.kind, &sentence.payload["apiError"]), (&EventKind::AgentText, &json!(code)));
        assert_eq!(sentence.payload["text"], failed["message"], "{words}");
    }
    c.user("hello");
    assert_eq!(c.result()["is_error"], false, "the next turn runs");
}
