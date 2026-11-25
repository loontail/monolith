//! W2-02 spike V1 harness: drives the real `claude -p` stream-json (ADR 0008) from a script
//! file and logs every frame in the wave-1 raw-capture format
//! (`crates/monolith-adapter-claude/src/capture.rs`): one JSON object per line,
//! `{"ts": <ms>, "dir": "in" | "out" | "err" | "meta", "line": ...}`.
//!
//! Started only through `scripts\clean-env.ps1 -ProfileId <dev-id> -Harness --
//! target\debug\stream-probe.exe <script.json>`: that script built the Appendix B
//! environment, checked the version gate and that the profile is signed in with claude.ai,
//! and hands over `MONOLITH_DEV_CLAUDE_EXE`, `MONOLITH_DEV_CLAUDE_SETTINGS` (the inline
//! `--settings` guard) and `MONOLITH_DEV_SCRATCH_ROOT`. Without them nothing is launched.
//!
//! The script (JSON): `{name, purpose, args, env, settings_env, cwd, files, git, steps}`.
//! `{{uuid:<label>}}`, `{{state:<name>}}`, `{{cwd}}` and `{{scratch}}` expand in every
//! string. The harness never edits prompts or answers anything the script does not say:
//! `can_use_tool` requests are answered only by an `await_permission` step or the script's
//! `auto_answer` map; every other control request gets an error reply. An allow goes out
//! only for a tool the script names and an input that contains the text it names (`expect`,
//! `contains`); any other call is denied and the script stops.
//!
//! Output: `fixtures/raw/v1/<name>.ndjson` (git-ignored) and `<name>.summary.json`.
//! The state file `fixtures/raw/v1/state.json` carries uuids and saved values between runs.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, ExitCode, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result, bail};
use serde_json::{Map, Value, json};

const ENV_EXE: &str = "MONOLITH_DEV_CLAUDE_EXE";
const ENV_SETTINGS: &str = "MONOLITH_DEV_CLAUDE_SETTINGS";
const ENV_SCRATCH: &str = "MONOLITH_DEV_SCRATCH_ROOT";

/// The flags every structured launch of the product passes (STREAM_FLAGS, structured/mod.rs).
const STREAM_FLAGS: &[&str] = &[
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--include-hook-events",
    "--permission-prompt-tool",
    "stdio",
];

/// Environment names a script may add to claude's process environment. Everything else of
/// the environment is what clean-env built (Appendix B).
const ENV_ALLOW: &[&str] = &[
    "CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS",
    "CLAUDE_CODE_STARTUP_FAILURE_RESULTS",
    "CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS",
    "BASH_DEFAULT_TIMEOUT_MS",
    "BASH_MAX_TIMEOUT_MS",
];
/// Keys a script may put into the `--settings` guard (the product puts effort and Ultracode
/// there, structured/mod.rs).
const SETTINGS_EXTRA_ALLOW: &[&str] = &["effortLevel", "ultracode", "permissions"];
/// Names a script may put into the `--settings` env block (the product puts
/// CLAUDE_CODE_ENABLE_TODO_TOOLS there, D7 (3)).
const SETTINGS_ENV_ALLOW: &[&str] = &["CLAUDE_CODE_ENABLE_TODO_TOOLS"];

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

struct Log {
    file: Mutex<File>,
}

impl Log {
    fn write(&self, dir: &str, line: &Value) {
        let record = json!({ "ts": now_ms(), "dir": dir, "line": line });
        let mut bytes = serde_json::to_vec(&record).unwrap_or_default();
        bytes.push(b'\n');
        let mut f = self.file.lock().unwrap();
        let _ = f.write_all(&bytes);
        let _ = f.flush();
    }
}

enum Msg {
    Frame(Value),
    Text,
    Closed,
}

struct Script {
    name: String,
    args: Vec<String>,
    env: Vec<(String, String)>,
    settings_env: Vec<(String, String)>,
    settings_extra: Map<String, Value>,
    cwd: String,
    files: Vec<(String, String)>,
    git: bool,
    allow_project_settings: bool,
    steps: Vec<Value>,
}

struct Vars {
    state: Map<String, Value>,
    path: PathBuf,
    cwd: String,
    scratch: String,
}

impl Vars {
    fn load(path: PathBuf) -> Vars {
        let state = fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default();
        Vars { state, path, cwd: String::new(), scratch: String::new() }
    }

    fn save(&self) -> Result<()> {
        fs::write(&self.path, serde_json::to_string_pretty(&Value::Object(self.state.clone()))?)
            .context("writing state")
    }

    fn uuid(&mut self, label: &str) -> String {
        let key = format!("uuid.{label}");
        if let Some(v) = self.state.get(&key).and_then(Value::as_str) {
            return v.to_string();
        }
        let id = uuid::Uuid::new_v4().to_string();
        self.state.insert(key, Value::String(id.clone()));
        let _ = self.save();
        id
    }

    fn expand(&mut self, s: &str) -> String {
        let mut out = String::new();
        let mut rest = s;
        while let Some(start) = rest.find("{{") {
            out.push_str(&rest[..start]);
            let after = &rest[start + 2..];
            let Some(end) = after.find("}}") else {
                out.push_str(&rest[start..]);
                return out;
            };
            let key = after[..end].trim().to_string();
            let value = if let Some(label) = key.strip_prefix("uuid:") {
                self.uuid(label)
            } else if let Some(name) = key.strip_prefix("state:") {
                self.state
                    .get(name)
                    .map(|v| v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string()))
                    .unwrap_or_else(|| format!("<missing {name}>"))
            } else if key == "cwd" {
                self.cwd.clone()
            } else if key == "scratch" {
                self.scratch.clone()
            } else {
                format!("{{{{{key}}}}}")
            };
            out.push_str(&value);
            rest = &after[end + 2..];
        }
        out.push_str(rest);
        out
    }

    fn expand_value(&mut self, v: &Value) -> Value {
        match v {
            Value::String(s) => Value::String(self.expand(s)),
            Value::Array(a) => Value::Array(a.iter().map(|x| self.expand_value(x)).collect()),
            Value::Object(m) => Value::Object(m.iter().map(|(k, v)| (k.clone(), self.expand_value(v))).collect()),
            other => other.clone(),
        }
    }
}

fn load_script(path: &Path) -> Result<Script> {
    let text = fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?;
    let v: Value = serde_json::from_str(&text).context("script is not JSON")?;
    let strs = |key: &str| -> Vec<String> {
        v.get(key)
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
            .unwrap_or_default()
    };
    let pairs = |key: &str, allow: &[&str]| -> Result<Vec<(String, String)>> {
        let mut out = Vec::new();
        if let Some(m) = v.get(key).and_then(Value::as_object) {
            for (k, x) in m {
                if !allow.contains(&k.as_str()) {
                    bail!("script env name {k} is not allowed");
                }
                out.push((k.clone(), x.as_str().map(str::to_string).unwrap_or_else(|| x.to_string())));
            }
        }
        Ok(out)
    };
    let files = v
        .get("files")
        .and_then(Value::as_object)
        .map(|m| m.iter().map(|(k, x)| (k.clone(), x.as_str().unwrap_or("").to_string())).collect())
        .unwrap_or_default();
    Ok(Script {
        name: v.get("name").and_then(Value::as_str).context("script needs name")?.to_string(),
        args: strs("args"),
        env: pairs("env", ENV_ALLOW)?,
        settings_env: pairs("settings_env", SETTINGS_ENV_ALLOW)?,
        settings_extra: {
            let m = v.get("settings_extra").and_then(Value::as_object).cloned().unwrap_or_default();
            if let Some(bad) = m.keys().find(|k| !SETTINGS_EXTRA_ALLOW.contains(&k.as_str())) {
                bail!("settings_extra key {bad} is not allowed");
            }
            m
        },
        cwd: v.get("cwd").and_then(Value::as_str).context("script needs cwd")?.to_string(),
        files,
        git: v.get("git").and_then(Value::as_bool).unwrap_or(false),
        allow_project_settings: v.get("allow_project_settings").and_then(Value::as_bool).unwrap_or(false),
        steps: v.get("steps").and_then(Value::as_array).cloned().unwrap_or_default(),
    })
}

/// True when `want` is a subset of `have`: objects match key by key, arrays and scalars
/// must be equal, the string `"*"` matches anything present.
fn subset(want: &Value, have: &Value) -> bool {
    match (want, have) {
        (Value::String(s), _) if s == "*" => !have.is_null(),
        (Value::String(s), _) if s.starts_with('~') => {
            let needle = &s[1..];
            have.as_str().map(|h| h.contains(needle)).unwrap_or_else(|| have.to_string().contains(needle))
        }
        (Value::Object(w), Value::Object(h)) => w.iter().all(|(k, x)| h.get(k).is_some_and(|y| subset(x, y))),
        (Value::Array(w), Value::Array(h)) => w.len() == h.len() && w.iter().zip(h).all(|(a, b)| subset(a, b)),
        _ => want == have,
    }
}

fn path_get<'a>(v: &'a Value, path: &str) -> Option<&'a Value> {
    let mut cur = v;
    for part in path.split('.') {
        cur = match cur {
            Value::Object(m) => m.get(part)?,
            Value::Array(a) => a.get(part.parse::<usize>().ok()?)?,
            _ => return None,
        };
    }
    Some(cur)
}

struct Run {
    child: Child,
    stdin: Option<ChildStdin>,
    rx: Receiver<Msg>,
    frames: Vec<Value>,
    cursor: usize,
    exit: Option<Option<i32>>,
    closed: bool,
    pending: Vec<(String, Value)>,
    answered: HashSet<String>,
    auto: Map<String, Value>,
    ids: HashMap<String, String>,
    next_id: u64,
    log: Arc<Log>,
    config_dir: Option<PathBuf>,
    failures: Vec<String>,
    results: u64,
    user_messages: u64,
}

impl Run {
    fn send_line(&mut self, v: &Value) -> bool {
        self.log.write("in", v);
        let Some(stdin) = self.stdin.as_mut() else {
            self.log.write("meta", &json!({ "note": "stdin closed, line not written" }));
            return false;
        };
        let mut bytes = serde_json::to_vec(v).unwrap_or_default();
        bytes.push(b'\n');
        if stdin.write_all(&bytes).and_then(|_| stdin.flush()).is_err() {
            self.log.write("meta", &json!({ "note": "stdin write failed" }));
            return false;
        }
        true
    }

    fn control(&mut self, body: Value, label: Option<&str>) -> String {
        self.next_id += 1;
        let id = format!("probe-{}", self.next_id);
        if let Some(l) = label {
            self.ids.insert(l.to_string(), id.clone());
        }
        self.send_line(&json!({ "type": "control_request", "request_id": id, "request": body }));
        id
    }

    fn respond(&mut self, request_id: &str, response: Value) {
        self.answered.insert(request_id.to_string());
        self.send_line(&json!({
            "type": "control_response",
            "response": { "subtype": "success", "request_id": request_id, "response": response }
        }));
    }

    fn answer_permission(&mut self, request: &Value, spec: &Value) {
        let id = request.get("request_id").and_then(Value::as_str).unwrap_or("").to_string();
        let body = request.get("request").cloned().unwrap_or(Value::Null);
        let mut response = spec.as_object().cloned().unwrap_or_default();
        if response.remove("use_input").is_some() {
            let mut input = body.get("input").cloned().unwrap_or(json!({}));
            if let (Some(patch), Some(obj)) = (response.remove("input_patch"), input.as_object_mut())
                && let Some(p) = patch.as_object()
            {
                for (k, v) in p {
                    obj.insert(k.clone(), v.clone());
                }
            }
            response.insert("updatedInput".into(), input);
        }
        // AskUserQuestion: every question answered with the same text (which may be none of
        // the offered labels: the free-text case).
        if let Some(text) = response.remove("answer_questions") {
            let mut answers = Map::new();
            for q in body.pointer("/input/questions").and_then(Value::as_array).into_iter().flatten() {
                if let Some(t) = q.get("question").and_then(Value::as_str) {
                    answers.insert(t.to_string(), text.clone());
                }
            }
            response.insert(
                "updatedInput".into(),
                json!({ "questions": body.pointer("/input/questions"), "answers": answers }),
            );
        }
        // The CLI's first addRules suggestion, re-scoped to the destination the script names
        // (wave 1's scope picker: the user picks a scope the card offered).
        if let Some(dest) = response.remove("use_suggestion") {
            let sugg = body
                .get("permission_suggestions")
                .and_then(Value::as_array)
                .and_then(|a| a.iter().find(|s| s.get("type").and_then(Value::as_str) == Some("addRules")))
                .cloned();
            if let Some(mut s) = sugg {
                s["destination"] = dest;
                response.insert("updatedPermissions".into(), json!([s]));
            } else {
                self.log.write("meta", &json!({ "note": "no addRules suggestion to re-scope" }));
            }
        }
        if response.get("behavior").and_then(Value::as_str) == Some("allow")
            && !response.contains_key("updatedInput")
            && let Some(input) = body.get("input")
        {
            response.insert("updatedInput".into(), input.clone());
        }
        if response.remove("bare").is_none()
            && let Some(tid) = body.get("tool_use_id").and_then(Value::as_str)
        {
            response.insert("toolUseID".into(), Value::String(tid.to_string()));
        }
        self.respond(&id, Value::Object(response));
    }

    fn handle(&mut self, v: Value) {
        if v.get("type").and_then(Value::as_str) == Some("control_request") {
            let id = v.get("request_id").and_then(Value::as_str).unwrap_or("").to_string();
            let subtype = v.pointer("/request/subtype").and_then(Value::as_str).unwrap_or("").to_string();
            if subtype == "can_use_tool" {
                let tool = v.pointer("/request/tool_name").and_then(Value::as_str).unwrap_or("").to_string();
                let policy = self.auto.get(&tool).or_else(|| self.auto.get("*")).cloned();
                if let Some(mut spec) = policy {
                    let req = v.clone();
                    let named = self.auto.contains_key(&tool);
                    let contains = spec.as_object_mut().and_then(|m| m.remove("contains"));
                    let input = v.pointer("/request/input").map(Value::to_string).unwrap_or_default();
                    let expected = named
                        && contains
                            .as_ref()
                            .and_then(Value::as_str)
                            .is_some_and(|t| !t.is_empty() && input.contains(t));
                    let allow = spec.get("behavior").and_then(Value::as_str) == Some("allow");
                    if allow && !expected {
                        // Never allow a call the script did not name (tool and input text).
                        self.log.write("meta", &json!({ "note": "unexpected call denied", "tool": tool }));
                        spec = json!({ "behavior": "deny", "message": "Not part of this test. Stop." });
                    }
                    self.answer_permission(&req, &spec);
                } else {
                    self.pending.push((id, v.clone()));
                }
            } else {
                // Requests the harness does not serve (the product answers with an error).
                self.send_line(&json!({
                    "type": "control_response",
                    "response": { "subtype": "error", "request_id": id, "error": "not served by the probe" }
                }));
                self.answered.insert(id);
            }
        }
        if v.get("type").and_then(Value::as_str) == Some("control_cancel_request")
            && let Some(id) = v.get("request_id").and_then(Value::as_str)
        {
            self.pending.retain(|(p, _)| p != id);
        }
        if v.get("type").and_then(Value::as_str) == Some("result") {
            self.results += 1;
        }
        self.frames.push(v);
    }

    /// Processes one message (waiting at most `wait`); true when something arrived.
    fn pump(&mut self, wait: Duration) -> bool {
        if self.exit.is_none()
            && let Ok(Some(st)) = self.child.try_wait()
        {
            self.exit = Some(st.code());
        }
        match self.rx.recv_timeout(wait) {
            Ok(Msg::Frame(v)) => {
                self.handle(v);
                true
            }
            Ok(Msg::Text) => true,
            Ok(Msg::Closed) => {
                self.closed = true;
                true
            }
            Err(RecvTimeoutError::Timeout) => false,
            Err(RecvTimeoutError::Disconnected) => {
                self.closed = true;
                false
            }
        }
    }

    fn ended(&self) -> bool {
        self.exit.is_some() && self.closed
    }

    /// Waits for a frame from the cursor on matching any of `wants`.
    fn await_frame(&mut self, wants: &[Value], timeout: Duration) -> Option<(usize, Value)> {
        let deadline = Instant::now() + timeout;
        loop {
            for i in self.cursor..self.frames.len() {
                if wants.iter().any(|w| subset(w, &self.frames[i])) {
                    self.cursor = i + 1;
                    return Some((i, self.frames[i].clone()));
                }
            }
            if self.ended() && self.cursor >= self.frames.len() {
                return None;
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return None;
            }
            self.pump(left.min(Duration::from_millis(500)));
        }
    }

    fn await_pending(&mut self, tool: &str, timeout: Duration) -> Option<Value> {
        let deadline = Instant::now() + timeout;
        loop {
            if let Some(i) = self
                .pending
                .iter()
                .position(|(_, r)| tool == "*" || r.pointer("/request/tool_name").and_then(Value::as_str) == Some(tool))
            {
                let (_, r) = self.pending.remove(i);
                return Some(r);
            }
            if self.ended() {
                return None;
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return None;
            }
            self.pump(left.min(Duration::from_millis(500)));
        }
    }
}

/// Replaces `{{task:~text}}` (the task id of the first `task_started` whose JSON contains
/// `text`) and `{{task:!~text}}` (the first that does not) in every string of `v`.
fn expand_tasks(v: &Value, frames: &[Value]) -> Value {
    let pick = |spec: &str| -> String {
        let (neg, text) = match spec.strip_prefix("!~") {
            Some(t) => (true, t),
            None => (false, spec.trim_start_matches('~')),
        };
        frames
            .iter()
            .filter(|f| f.get("subtype").and_then(Value::as_str) == Some("task_started"))
            .find(|f| f.to_string().contains(text) != neg)
            .and_then(|f| f.get("task_id"))
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| format!("<no task {spec}>"))
    };
    match v {
        Value::String(s) => {
            let mut out = s.clone();
            while let Some(i) = out.find("{{task:") {
                let Some(j) = out[i..].find("}}") else { break };
                let spec = out[i + 7..i + j].to_string();
                out.replace_range(i..i + j + 2, &pick(&spec));
            }
            Value::String(out)
        }
        Value::Array(a) => Value::Array(a.iter().map(|x| expand_tasks(x, frames)).collect()),
        Value::Object(m) => Value::Object(m.iter().map(|(k, x)| (k.clone(), expand_tasks(x, frames))).collect()),
        other => other.clone(),
    }
}

fn secs(v: &Value, key: &str, default: f64) -> Duration {
    Duration::from_secs_f64(v.get(key).and_then(Value::as_f64).unwrap_or(default).max(0.0))
}

fn transcript_info(config: &Option<PathBuf>, session: &str) -> Value {
    let Some(dir) = config.as_ref().map(|c| c.join("projects")) else { return Value::Null };
    let mut found = Vec::new();
    for e in fs::read_dir(&dir).into_iter().flatten().flatten() {
        let p = e.path().join(format!("{session}.jsonl"));
        if let Ok(md) = fs::metadata(&p) {
            let bytes = fs::read(&p).unwrap_or_default();
            let lines = bytes.iter().filter(|c| **c == b'\n').count();
            // FNV-1a, only to see whether the file changed between two checks.
            let hash =
                bytes.iter().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3));
            found.push(json!({
                "project": e.file_name().to_string_lossy(),
                "bytes": md.len(),
                "lines": lines,
                "fnv": format!("{hash:016x}"),
            }));
        }
    }
    json!({ "session": session, "found": found })
}

/// Refuses a junction or symbolic link (a scratch folder must not lead anywhere else).
fn assert_no_reparse(path: &Path) -> Result<()> {
    use std::os::windows::fs::MetadataExt;
    if let Ok(md) = fs::symlink_metadata(path)
        && md.file_attributes() & 0x400 != 0
    {
        bail!("refusing to use {}: it is a junction or symbolic link", path.display());
    }
    Ok(())
}

fn run_script(script: &Script, step_args: &[String]) -> Result<ExitCode> {
    let exe = PathBuf::from(std::env::var(ENV_EXE).unwrap_or_default());
    let scratch = PathBuf::from(std::env::var(ENV_SCRATCH).unwrap_or_default());
    let guard: Value = serde_json::from_str(&std::env::var(ENV_SETTINGS).unwrap_or_default())
        .context("MONOLITH_DEV_CLAUDE_SETTINGS is not JSON; start through clean-env.ps1 -Harness")?;
    let local = std::env::var("LOCALAPPDATA").context("LOCALAPPDATA")?;
    let dev = PathBuf::from(&local).join("Monolith-dev");
    if !exe.is_file() || !scratch.is_dir() || scratch != dev.join("scratch") {
        bail!("refusing to run: not started through clean-env.ps1 -Harness (exe or scratch root missing)");
    }
    let config = std::env::var("CLAUDE_CONFIG_DIR").ok().map(PathBuf::from);
    match &config {
        Some(c) if c.starts_with(dev.join("profiles")) => {}
        _ => bail!("refusing to run: CLAUDE_CONFIG_DIR is not a dev profile"),
    }

    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..").canonicalize()?;
    let raw = repo.join("fixtures").join("raw").join("v1");
    fs::create_dir_all(&raw)?;
    let mut vars = Vars::load(raw.join("state.json"));
    vars.scratch = scratch.display().to_string();

    let cwd_name = vars.expand(&script.cwd);
    // A v1-* folder under the scratch root, or a path inside one (worktrees).
    let parts: Vec<&str> = cwd_name.split('/').collect();
    let plain = parts.iter().all(|p| !p.is_empty() && *p != "." && *p != ".." && !p.contains(['\\', ':']));
    if !cwd_name.starts_with("v1-") || !plain {
        bail!("cwd must be a v1-* folder or a path inside one, got {cwd_name:?}");
    }
    let cwd = parts.iter().fold(scratch.clone(), |p, part| p.join(part));
    assert_no_reparse(&scratch)?;
    let mut step = scratch.clone();
    for part in &parts {
        step = step.join(part);
        assert_no_reparse(&step)?;
    }
    fs::create_dir_all(&cwd)?;
    vars.cwd = cwd.display().to_string();
    for (name, content) in &script.files {
        let p = cwd.join(vars.expand(name));
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent)?;
        }
        if !p.exists() {
            fs::write(&p, vars.expand(content))?;
        }
    }
    if script.git && !cwd.join(".git").exists() {
        let st = Command::new("git").args(["init", "-q", "-b", "main"]).current_dir(&cwd).status()?;
        if !st.success() {
            bail!("git init failed");
        }
    }
    let settings_files = [cwd.join(".claude").join("settings.json"), cwd.join(".claude").join("settings.local.json")];
    for p in &settings_files {
        if p.exists() {
            if !script.allow_project_settings {
                bail!("refusing: {} exists (set allow_project_settings after checking it)", p.display());
            }
            let v: Value = serde_json::from_str(&fs::read_to_string(p)?)?;
            if v.as_object().map(|m| m.keys().any(|k| k != "permissions")).unwrap_or(true) {
                bail!("refusing: {} holds more than permissions", p.display());
            }
        }
    }

    // The guard with the script's settings env.
    let mut guard = guard;
    if !script.settings_env.is_empty() {
        let env = guard
            .as_object_mut()
            .and_then(|m| m.get_mut("env"))
            .and_then(Value::as_object_mut)
            .context("guard has no env")?;
        for (k, v) in &script.settings_env {
            env.insert(k.clone(), Value::String(v.clone()));
        }
    }

    for (k, v) in &script.settings_extra {
        guard[k.as_str()] = v.clone();
    }

    let mut args: Vec<String> = STREAM_FLAGS.iter().map(|s| s.to_string()).collect();
    args.push("--settings".into());
    args.push(guard.to_string());
    for a in script.args.iter().chain(step_args) {
        args.push(vars.expand(a));
    }

    let raw_path = raw.join(format!("{}.ndjson", script.name));
    let log = Arc::new(Log { file: Mutex::new(File::create(&raw_path)?) });
    let mut shown_args = args.clone();
    if let Some(i) = shown_args.iter().position(|a| a == "--settings") {
        shown_args[i + 1] = "<guard>".into();
    }
    log.write(
        "meta",
        &json!({ "note": "launch", "script": script.name, "args": shown_args, "cwd": vars.cwd,
        "env_added": script.env.iter().map(|(k, _)| k).collect::<Vec<_>>(),
        "settings_env": script.settings_env }),
    );

    let mut cmd = Command::new(&exe);
    cmd.args(&args)
        .current_dir(&cwd)
        .envs(script.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .env_remove(ENV_EXE)
        .env_remove(ENV_SETTINGS)
        .env_remove(ENV_SCRATCH)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let started = Instant::now();
    let mut child = cmd.spawn().context("spawning claude")?;
    let stdin = child.stdin.take();
    let stdout = child.stdout.take().context("stdout")?;
    let stderr = child.stderr.take().context("stderr")?;
    let pid = child.id();
    let (tx, rx): (Sender<Msg>, Receiver<Msg>) = channel();
    {
        let (tx, log) = (tx.clone(), Arc::clone(&log));
        std::thread::spawn(move || {
            let mut r = BufReader::new(stdout);
            let mut buf = Vec::new();
            loop {
                buf.clear();
                match r.read_until(b'\n', &mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let text = String::from_utf8_lossy(&buf).trim_end().to_string();
                if text.is_empty() {
                    continue;
                }
                match serde_json::from_str::<Value>(&text) {
                    Ok(v) => {
                        log.write("out", &v);
                        let _ = tx.send(Msg::Frame(v));
                    }
                    Err(_) => {
                        log.write("out", &Value::String(text.clone()));
                        let _ = tx.send(Msg::Text);
                    }
                }
            }
            let _ = tx.send(Msg::Closed);
        });
    }
    {
        let log = Arc::clone(&log);
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                log.write("err", &Value::String(line));
            }
        });
    }
    let child_id = pid;
    let mut run = Run {
        child,
        stdin,
        rx,
        frames: Vec::new(),
        cursor: 0,
        exit: None,
        closed: false,
        pending: Vec::new(),
        answered: HashSet::new(),
        auto: Map::new(),
        ids: HashMap::new(),
        next_id: 0,
        log: Arc::clone(&log),
        config_dir: config.clone(),
        failures: Vec::new(),
        results: 0,
        user_messages: 0,
    };
    drop(tx);
    let _ = child_id;
    // The exit code is polled with try_wait between steps and inside the waits.
    let steps = script.steps.clone();
    'steps: for (n, step) in steps.iter().enumerate() {
        let step = expand_tasks(step, &run.frames);
        let step = vars.expand_value(&step);
        let Some((verb, _)) = step.as_object().and_then(|m| m.iter().next()) else { continue };
        let verb = verb.clone();
        let arg = step.get(&verb).cloned().unwrap_or(Value::Null);
        let timeout = secs(&step, "timeout", 90.0);
        let optional = step.get("optional").and_then(Value::as_bool).unwrap_or(false);
        let fail = |run: &mut Run, what: String| {
            run.log.write("meta", &json!({ "note": "step failed", "step": n, "verb": verb, "what": what }));
            run.failures.push(format!("step {n} {verb}: {what}"));
        };
        match verb.as_str() {
            "note" => run.log.write("meta", &json!({ "note": arg })),
            "control" => {
                let label = step.get("id").and_then(Value::as_str).map(str::to_string);
                run.control(arg, label.as_deref());
            }
            "await_response" => {
                let label = arg.as_str().unwrap_or("").to_string();
                let Some(id) = run.ids.get(&label).cloned() else {
                    fail(&mut run, format!("no request labelled {label}"));
                    break 'steps;
                };
                let want = json!({ "type": "control_response", "response": { "request_id": id } });
                // Searched from the start and without moving the cursor: a response can
                // arrive before or after frames other steps wait for.
                let save = run.cursor;
                run.cursor = 0;
                let got = run.await_frame(&[want], timeout);
                run.cursor = save;
                if let Some((_, f)) = got {
                    if let Some(p) = step.get("save_as").and_then(Value::as_str)
                        && let Some(v) = path_get(&f, step.get("path").and_then(Value::as_str).unwrap_or("response"))
                    {
                        vars.state.insert(p.to_string(), v.clone());
                        let _ = vars.save();
                    }
                } else {
                    fail(&mut run, format!("no response to {label}"));
                    if !optional {
                        break 'steps;
                    }
                }
            }
            "user" => {
                run.user_messages += 1;
                let content = match &arg {
                    Value::String(t) => json!([{ "type": "text", "text": t }]),
                    other => other.clone(),
                };
                let uuid = match step.get("uuid").and_then(Value::as_str) {
                    Some(u) => u.to_string(),
                    None => uuid::Uuid::new_v4().to_string(),
                };
                let mut msg = json!({
                    "type": "user",
                    "message": { "role": "user", "content": content },
                    "parent_tool_use_id": null,
                    "uuid": uuid,
                });
                msg["origin"] = step.get("origin").cloned().unwrap_or(json!({ "kind": "human" }));
                msg["priority"] = step.get("priority").cloned().unwrap_or(json!("next"));
                run.send_line(&msg);
            }
            "send" => {
                run.send_line(&arg);
            }
            "await" => {
                let wants: Vec<Value> = match &arg {
                    Value::Array(a) => a.clone(),
                    one => vec![one.clone()],
                };
                if let Some((i, f)) = run.await_frame(&wants, timeout) {
                    if let Some(p) = step.get("save_as").and_then(Value::as_str) {
                        let v = match step.get("path").and_then(Value::as_str) {
                            Some(path) => path_get(&f, path).cloned().unwrap_or(Value::Null),
                            None => f.clone(),
                        };
                        vars.state.insert(p.to_string(), v);
                        let _ = vars.save();
                    }
                    run.log.write("meta", &json!({ "note": "await ok", "step": n, "frame": i }));
                } else {
                    fail(&mut run, format!("no frame matching {arg}"));
                    if !optional {
                        break 'steps;
                    }
                }
            }
            "await_permission" => {
                let tool = arg.as_str().unwrap_or("*").to_string();
                match run.await_pending(&tool, timeout) {
                    Some(req) => {
                        let answer = step.get("answer").cloned().unwrap_or(Value::Null);
                        if let Some(p) = step.get("save_as").and_then(Value::as_str) {
                            vars.state.insert(p.to_string(), req.clone());
                            let _ = vars.save();
                        }
                        let allow = answer.get("behavior").and_then(Value::as_str) == Some("allow");
                        let input = req.pointer("/request/input").map(Value::to_string).unwrap_or_default();
                        let expected = tool != "*"
                            && step
                                .get("expect")
                                .and_then(Value::as_str)
                                .is_some_and(|t| !t.is_empty() && input.contains(t));
                        if allow && !expected {
                            // Never allow a call the script did not name (tool and input text).
                            run.answer_permission(
                                &req,
                                &json!({ "behavior": "deny", "message": "Not part of this test. Stop." }),
                            );
                            fail(
                                &mut run,
                                format!(
                                    "unexpected {tool} call denied: {}",
                                    input.chars().take(200).collect::<String>()
                                ),
                            );
                            break 'steps;
                        }
                        if !answer.is_null() {
                            run.answer_permission(&req, &answer);
                        } else {
                            run.log.write("meta", &json!({ "note": "left open", "tool": tool }));
                        }
                    }
                    None => {
                        fail(&mut run, format!("no can_use_tool for {tool}"));
                        if !optional {
                            break 'steps;
                        }
                    }
                }
            }
            "auto_answer" => {
                run.auto = arg.as_object().cloned().unwrap_or_default();
            }
            "sleep" => {
                let end = Instant::now() + Duration::from_secs_f64(arg.as_f64().unwrap_or(1.0));
                while Instant::now() < end && !run.ended() {
                    run.pump(Duration::from_millis(200));
                    if run.exit.is_some() {
                        break;
                    }
                }
            }
            "close_stdin" => {
                run.stdin = None;
                run.log.write("meta", &json!({ "note": "stdin closed" }));
            }
            "await_exit" => {
                let end = Instant::now() + Duration::from_secs_f64(arg.as_f64().unwrap_or(20.0));
                while run.exit.is_none() && Instant::now() < end {
                    run.pump(Duration::from_millis(200));
                    if let Ok(Some(st)) = run.child.try_wait() {
                        run.exit = Some(st.code());
                    }
                }
                if run.exit.is_none() {
                    fail(&mut run, "process still running".into());
                } else {
                    run.log.write("meta", &json!({ "note": "exit", "code": run.exit.flatten(), "after_s": started.elapsed().as_secs_f64() }));
                }
            }
            "transcript_of" => {
                let sid = arg.as_str().unwrap_or("").to_string();
                let info = transcript_info(&run.config_dir, &sid);
                run.log.write("meta", &json!({ "note": "transcript", "info": info }));
            }
            "show_settings" => {
                let mut out = Map::new();
                for (label, p) in [
                    ("project_local", cwd.join(".claude").join("settings.local.json")),
                    ("project", cwd.join(".claude").join("settings.json")),
                ] {
                    out.insert(label.into(), fs::read_to_string(&p).map(Value::String).unwrap_or(Value::Null));
                }
                if let Some(c) = &config
                    && let Ok(text) = fs::read_to_string(c.join("settings.json"))
                    && let Ok(v) = serde_json::from_str::<Value>(&text)
                {
                    // Only the permissions block of the spike profile's user settings.
                    out.insert("user_permissions".into(), v.get("permissions").cloned().unwrap_or(Value::Null));
                    out.insert(
                        "user_keys".into(),
                        json!(v.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()).unwrap_or_default()),
                    );
                }
                run.log.write("meta", &json!({ "note": "settings files", "files": out }));
            }
            "list_dir" => {
                let sub = cwd.join(arg.as_str().unwrap_or("."));
                let mut names: Vec<String> = fs::read_dir(&sub)
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect();
                names.sort();
                run.log.write("meta", &json!({ "note": "list_dir", "dir": arg, "names": names }));
            }
            other => fail(&mut run, format!("unknown verb {other}")),
        }
        if let Ok(Some(st)) = run.child.try_wait()
            && run.exit.is_none()
        {
            run.exit = Some(st.code());
        }
        if run.exit.is_some() && n + 1 < steps.len() {
            run.log.write("meta", &json!({ "note": "process exited during the script", "step": n }));
        }
    }

    // Shutdown: close stdin, wait briefly, then end the process tree this run started.
    run.stdin = None;
    let end = Instant::now() + Duration::from_secs(20);
    while run.exit.is_none() && Instant::now() < end {
        run.pump(Duration::from_millis(250));
        if let Ok(Some(st)) = run.child.try_wait() {
            run.exit = Some(st.code());
        }
    }
    let killed = if run.exit.is_none() {
        let _ = Command::new("taskkill").args(["/PID", &pid.to_string(), "/T", "/F"]).status();
        let _ = run.child.wait();
        true
    } else {
        false
    };
    std::thread::sleep(Duration::from_millis(300));
    while run.pump(Duration::from_millis(100)) {}

    // The conversation id the CLI reported last (after a /clear it differs from the
    // launch's), for the next script's --resume.
    if let Some(id) = run
        .frames
        .iter()
        .rev()
        .find(|f| f.get("subtype").and_then(Value::as_str) == Some("init"))
        .and_then(|f| f.get("session_id"))
        .cloned()
    {
        vars.state.insert(format!("last_init_session.{}", script.name), id);
        let _ = vars.save();
    }

    // Summary.
    let mut counts: std::collections::BTreeMap<String, u64> = std::collections::BTreeMap::new();
    for f in &run.frames {
        let t = f.get("type").and_then(Value::as_str).unwrap_or("?");
        let key = match t {
            "system" => format!("system/{}", f.get("subtype").and_then(Value::as_str).unwrap_or("?")),
            "stream_event" => {
                format!("stream_event/{}", f.pointer("/event/type").and_then(Value::as_str).unwrap_or("?"))
            }
            "control_response" => {
                format!("control_response/{}", f.pointer("/response/subtype").and_then(Value::as_str).unwrap_or("?"))
            }
            "control_request" => {
                format!("control_request/{}", f.pointer("/request/subtype").and_then(Value::as_str).unwrap_or("?"))
            }
            other => other.to_string(),
        };
        *counts.entry(key).or_default() += 1;
    }
    let results: Vec<Value> = run
        .frames
        .iter()
        .filter(|f| f.get("type").and_then(Value::as_str) == Some("result"))
        .map(|f| {
            json!({
                "subtype": f.get("subtype"), "num_turns": f.get("num_turns"),
                "terminal_reason": f.get("terminal_reason"), "total_cost_usd": f.get("total_cost_usd"),
                "modelUsage": f.get("modelUsage").and_then(Value::as_object).map(|m| m.keys().cloned().collect::<Vec<_>>()),
                "keys": f.as_object().map(|m| m.keys().cloned().collect::<Vec<_>>()),
            })
        })
        .collect();
    let summary = json!({
        "script": script.name,
        "exit": run.exit.flatten(),
        "killed": killed,
        "user_messages": run.user_messages,
        "results": run.results,
        "result_details": results,
        "counts": counts,
        "failures": run.failures,
        "pid": pid,
        "seconds": started.elapsed().as_secs_f64(),
    });
    fs::write(raw.join(format!("{}.summary.json", script.name)), serde_json::to_string_pretty(&summary)?)?;
    log.write("meta", &summary);
    println!("{}", serde_json::to_string_pretty(&summary)?);
    if !run.failures.is_empty() {
        println!("failures: {:?}", run.failures);
    }
    Ok(ExitCode::SUCCESS)
}

fn main() -> ExitCode {
    let mut args = std::env::args().skip(1);
    let Some(script) = args.next() else {
        eprintln!("usage: stream-probe <script.json> [extra claude args...]");
        return ExitCode::from(2);
    };
    let extra: Vec<String> = args.collect();
    match load_script(Path::new(&script)).and_then(|s| run_script(&s, &extra)) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("stream-probe: {e:#}");
            ExitCode::from(2)
        }
    }
}
