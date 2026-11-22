//! Hook configuration and execution (brief A.1-A.3; hooks.md of the docs cache and
//! verification-2026-11-22/hooks.md).
//!
//! - Settings-style hook objects (`event -> [{matcher, hooks: [handler, ...]}]`) from every
//!   `--plugin-dir`'s `hooks/hooks.json` and from `--settings` `"hooks"`.
//! - Matchers: `*`, empty or missing match all; letters, digits, `_`, `-`, spaces, `,` and
//!   `|` are an exact list; anything else is an unanchored regular expression.
//! - HTTP handlers: POST of the JSON input, `headers` with `$VAR` / `${VAR}` interpolation
//!   only for names in `allowedEnvVars` (and in `httpHookAllowedEnvVars` when a settings
//!   file defines it); `allowedHttpHookUrls` filters URLs. Not run for SessionStart and
//!   Setup, which accept only command and mcp_tool handlers.
//! - Command handlers: exec form (`command` + `args`, no shell) and shell form (Git Bash
//!   on Windows, else PowerShell; `sh -c` elsewhere), JSON on stdin, exit code and stdout
//!   interpreted as documented, `${CLAUDE_PLUGIN_ROOT}`-style placeholders.
//! - All handlers matching one event run in parallel; the caller merges decisions.

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use regex::Regex;
use serde_json::{Map, Value, json};

use crate::http;
use crate::log::log;

/// One hook handler with where it came from.
#[derive(Debug, Clone)]
pub struct Handler {
    /// `settings` or `plugin:<name>`.
    pub source: String,
    pub plugin_root: Option<PathBuf>,
    pub plugin_data: Option<PathBuf>,
    pub matcher: Option<String>,
    /// The handler object as configured.
    pub raw: Value,
}

impl Handler {
    pub fn kind(&self) -> &str {
        self.raw.get("type").and_then(Value::as_str).unwrap_or("")
    }

    pub fn timeout(&self) -> Option<Duration> {
        self.raw
            .get("timeout")
            .and_then(Value::as_f64)
            .filter(|t| t.is_finite() && *t > 0.0)
            .map(|t| Duration::from_secs_f64(t.min(86_400.0)))
    }

    pub fn describe(&self) -> String {
        let s = |k: &str| self.raw.get(k).and_then(Value::as_str).unwrap_or("?").to_string();
        match self.kind() {
            "http" => format!("http {}", s("url")),
            "command" if self.raw.get("args").is_some() => format!("exec {}", s("command")),
            "command" => format!("shell {}", s("command")),
            k => k.to_string(),
        }
    }
}

#[derive(Debug, Default, Clone)]
pub struct HookSet {
    pub events: BTreeMap<String, Vec<Handler>>,
}

impl HookSet {
    /// Adds a settings-style hooks object.
    pub fn add(
        &mut self,
        hooks: &Value,
        source: &str,
        plugin_root: Option<&Path>,
        plugin_data: Option<&Path>,
        warnings: &mut Vec<String>,
    ) {
        let Some(events) = hooks.as_object() else {
            warnings.push(format!("{source}: \"hooks\" is not an object"));
            return;
        };
        for (event, groups) in events {
            let Some(groups) = groups.as_array() else {
                warnings.push(format!("{source}: hooks.{event} is not an array"));
                continue;
            };
            for group in groups {
                let matcher = group.get("matcher").and_then(Value::as_str).map(str::to_string);
                let Some(handlers) = group.get("hooks").and_then(Value::as_array) else {
                    warnings.push(format!("{source}: a hooks.{event} entry has no \"hooks\" array"));
                    continue;
                };
                for h in handlers.iter().filter(|h| h.is_object()) {
                    self.events.entry(event.clone()).or_default().push(Handler {
                        source: source.to_string(),
                        plugin_root: plugin_root.map(Path::to_path_buf),
                        plugin_data: plugin_data.map(Path::to_path_buf),
                        matcher: matcher.clone(),
                        raw: h.clone(),
                    });
                }
            }
        }
    }

    pub fn count(&self) -> usize {
        self.events.values().map(Vec::len).sum()
    }
}

/// The environment hooks run in.
#[derive(Debug, Clone, Default)]
pub struct HookEnv {
    /// Effective environment: the process environment plus the `--settings` `env` block.
    pub vars: BTreeMap<String, String>,
    /// Merged `allowedHttpHookUrls`, when defined.
    pub allowed_urls: Option<Vec<String>>,
    /// Merged `httpHookAllowedEnvVars`, when defined.
    pub allowed_env_vars: Option<Vec<String>>,
    pub cwd: PathBuf,
    pub disable_all: bool,
}

impl HookEnv {
    pub fn var(&self, name: &str) -> Option<&str> {
        self.vars.get(name).map(String::as_str).or_else(|| {
            // Windows names are case-insensitive.
            if cfg!(windows) {
                self.vars.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
            } else {
                None
            }
        })
    }
}

/// Per-call extras.
#[derive(Debug, Clone)]
pub struct CallEnv {
    /// Variables the CLI sets on hook processes (`CLAUDE_CODE_SESSION_ID`, ...).
    pub extra: Vec<(String, String)>,
    pub default_timeout: Duration,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    /// Exit 0, or a 2xx with an empty or JSON-object body.
    Success,
    /// Exit 2.
    Blocking,
    /// Any non-blocking error (other exit codes, non-2xx, connection failure, bad body).
    Error,
    Timeout,
    Cancelled,
    /// Not run (unsupported type, URL not allowed, async).
    Skipped,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Status::Success => "success",
            Status::Blocking => "blocking",
            Status::Error => "error",
            Status::Timeout => "timeout",
            Status::Cancelled => "cancelled",
            Status::Skipped => "skipped",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Outcome {
    pub handler: String,
    pub source: String,
    pub status: Status,
    /// Parsed JSON-object output, if any.
    pub json: Option<Value>,
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
    pub http_status: Option<u16>,
    pub detail: String,
}

impl Outcome {
    fn new(h: &Handler, status: Status, detail: impl Into<String>) -> Outcome {
        Outcome {
            handler: h.describe(),
            source: h.source.clone(),
            status,
            json: None,
            stdout: String::new(),
            stderr: String::new(),
            exit_code: None,
            http_status: None,
            detail: detail.into(),
        }
    }
}

/// The input field a matcher is tested against, or `None` for events without matcher
/// support (matchers are then ignored).
pub fn matcher_value<'a>(event: &str, payload: &'a Value) -> Option<&'a str> {
    let field = match event {
        "PreToolUse" | "PostToolUse" | "PostToolUseFailure" | "PermissionRequest" | "PermissionDenied" => "tool_name",
        "SessionStart" => "source",
        "SessionEnd" => "reason",
        "Notification" => "notification_type",
        "SubagentStart" | "SubagentStop" => "agent_type",
        "PreCompact" | "PostCompact" | "Setup" => "trigger",
        "StopFailure" => "error",
        _ => return None,
    };
    Some(payload.get(field).and_then(Value::as_str).unwrap_or(""))
}

pub fn matches(matcher: Option<&str>, value: &str) -> bool {
    let Some(m) = matcher.map(str::trim) else { return true };
    if m.is_empty() || m == "*" {
        return true;
    }
    if m.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | ' ' | ',' | '|')) {
        return m.split(['|', ',']).map(str::trim).any(|alt| alt == value);
    }
    Regex::new(m).map(|r| r.is_match(value)).unwrap_or(false)
}

/// `*` wildcard match for `allowedHttpHookUrls` patterns.
pub fn wildcard(pattern: &str, text: &str) -> bool {
    let parts: Vec<&str> = pattern.split('*').collect();
    if parts.len() == 1 {
        return pattern == text;
    }
    let mut rest = text;
    for (i, part) in parts.iter().enumerate() {
        if i == 0 {
            let Some(r) = rest.strip_prefix(part) else { return false };
            rest = r;
        } else if i == parts.len() - 1 {
            return rest.ends_with(part);
        } else if let Some(pos) = rest.find(part) {
            rest = &rest[pos + part.len()..];
        } else {
            return false;
        }
    }
    true
}

/// `$NAME` / `${NAME}` interpolation; names that `allowed` rejects become empty.
pub fn interpolate(s: &str, lookup: impl Fn(&str) -> Option<String>) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    let is_start = |c: char| c.is_ascii_alphabetic() || c == '_';
    let is_name = |c: char| c.is_ascii_alphanumeric() || c == '_';
    while i < chars.len() {
        let c = chars[i];
        if c != '$' {
            out.push(c);
            i += 1;
            continue;
        }
        if chars.get(i + 1) == Some(&'{')
            && let Some(len) = chars[i + 2..].iter().position(|c| *c == '}')
        {
            let name: String = chars[i + 2..i + 2 + len].iter().collect();
            if !name.is_empty() && name.chars().next().is_some_and(is_start) && name.chars().all(is_name) {
                out.push_str(&lookup(&name).unwrap_or_default());
                i += len + 3;
                continue;
            }
        }
        if chars.get(i + 1).copied().is_some_and(is_start) {
            let mut j = i + 1;
            while j < chars.len() && is_name(chars[j]) {
                j += 1;
            }
            let name: String = chars[i + 1..j].iter().collect();
            out.push_str(&lookup(&name).unwrap_or_default());
            i = j;
            continue;
        }
        out.push('$');
        i += 1;
    }
    out
}

pub struct Runner {
    pub set: HookSet,
    pub env: HookEnv,
}

impl Runner {
    pub fn matching(&self, event: &str, payload: &Value) -> Vec<Handler> {
        if self.env.disable_all {
            return Vec::new();
        }
        let value = matcher_value(event, payload);
        self.set
            .events
            .get(event)
            .map(|hs| hs.iter().filter(|h| value.is_none_or(|v| matches(h.matcher.as_deref(), v))).cloned().collect())
            .unwrap_or_default()
    }

    /// Runs every matching handler in parallel and returns their outcomes in
    /// configuration order.
    pub fn run(&self, event: &str, payload: &Value, call: &CallEnv, cancel: Option<&AtomicBool>) -> Vec<Outcome> {
        let handlers = self.matching(event, payload);
        if handlers.is_empty() {
            return Vec::new();
        }
        let body = payload.to_string();
        std::thread::scope(|s| {
            let joins: Vec<_> = handlers
                .iter()
                .map(|h| {
                    let body = &body;
                    s.spawn(move || self.run_one(event, h, body, call, cancel))
                })
                .collect();
            joins
                .into_iter()
                .zip(handlers.iter())
                .map(|(j, h)| j.join().unwrap_or_else(|_| Outcome::new(h, Status::Error, "hook thread panicked")))
                .collect()
        })
    }

    fn run_one(&self, event: &str, h: &Handler, body: &str, call: &CallEnv, cancel: Option<&AtomicBool>) -> Outcome {
        let timeout = h.timeout().unwrap_or(call.default_timeout);
        let started = Instant::now();
        let (outcome, header_names) = match h.kind() {
            "http" => self.run_http(event, h, body, timeout, cancel),
            "command" => {
                let is_async = [h.raw.get("async"), h.raw.get("asyncRewake")]
                    .iter()
                    .any(|v| v.and_then(Value::as_bool) == Some(true));
                if is_async {
                    let (env, h2, body2, call2) = (self.env.clone(), h.clone(), body.to_string(), call.clone());
                    std::thread::spawn(move || {
                        let o = run_command(&env, &h2, &body2, &call2.extra, timeout, None);
                        log("hook_async_done", json!({ "handler": o.handler, "status": o.status.as_str() }));
                    });
                    (Outcome::new(h, Status::Skipped, "async: running in the background"), Vec::new())
                } else {
                    (run_command(&self.env, h, body, &call.extra, timeout, cancel), Vec::new())
                }
            }
            other => (Outcome::new(h, Status::Skipped, format!("{other} hooks are not simulated")), Vec::new()),
        };
        log(
            "hook",
            json!({
                "hook_event": event,
                "handler": outcome.handler,
                "source": outcome.source,
                "status": outcome.status.as_str(),
                "http_status": outcome.http_status,
                "exit_code": outcome.exit_code,
                "detail": outcome.detail,
                "header_names": header_names,
                "ms": started.elapsed().as_millis() as u64,
            }),
        );
        outcome
    }

    fn run_http(
        &self,
        event: &str,
        h: &Handler,
        body: &str,
        timeout: Duration,
        cancel: Option<&AtomicBool>,
    ) -> (Outcome, Vec<String>) {
        if matches!(event, "SessionStart" | "Setup") {
            let msg = format!("{event} accepts only command and mcp_tool hooks; the HTTP hook was skipped");
            return (Outcome::new(h, Status::Skipped, msg), Vec::new());
        }
        let Some(url_text) = h.raw.get("url").and_then(Value::as_str) else {
            return (Outcome::new(h, Status::Error, "HTTP hook without a url"), Vec::new());
        };
        if let Some(list) = &self.env.allowed_urls
            && !list.iter().any(|p| wildcard(p, url_text))
        {
            return (Outcome::new(h, Status::Skipped, "URL not in allowedHttpHookUrls"), Vec::new());
        }
        let url = match http::parse_url(url_text) {
            Ok(u) => u,
            Err(e) => return (Outcome::new(h, Status::Error, e), Vec::new()),
        };
        let allowed: Vec<&str> = h
            .raw
            .get("allowedEnvVars")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        let mut headers = Vec::new();
        if let Some(map) = h.raw.get("headers").and_then(Value::as_object) {
            for (k, v) in map {
                let Some(v) = v.as_str() else { continue };
                let value = interpolate(v, |name| {
                    let globally = self.env.allowed_env_vars.as_ref().is_none_or(|l| l.iter().any(|x| x == name));
                    (allowed.contains(&name) && globally).then(|| self.env.var(name).unwrap_or("").to_string())
                });
                headers.push((k.clone(), value));
            }
        }
        let names = headers.iter().map(|(k, _)| k.clone()).collect();
        let mut o = Outcome::new(h, Status::Error, "");
        match http::post_json(&url, &headers, body.as_bytes(), timeout, cancel) {
            Ok(resp) => {
                o.http_status = Some(resp.status);
                o.stdout = String::from_utf8_lossy(&resp.body).into_owned();
                if (200..300).contains(&resp.status) {
                    let text = o.stdout.trim();
                    if text.is_empty() {
                        o.status = Status::Success;
                    } else {
                        match serde_json::from_str::<Value>(text) {
                            Ok(v @ Value::Object(_)) => {
                                o.status = Status::Success;
                                o.json = Some(v);
                            }
                            _ => o.detail = "2xx with a body that is not a JSON object".into(),
                        }
                    }
                } else {
                    o.detail = format!("HTTP {}", resp.status);
                }
            }
            Err(http::HttpError::Timeout) => {
                o.status = Status::Timeout;
                o.detail = "timed out".into();
            }
            Err(http::HttpError::Cancelled) => {
                o.status = Status::Cancelled;
                o.detail = "cancelled".into();
            }
            Err(e) => o.detail = e.to_string(),
        }
        (o, names)
    }
}

fn substitute(s: &str, h: &Handler, cwd: &Path) -> String {
    let mut out = s.replace("${CLAUDE_PROJECT_DIR}", &cwd.to_string_lossy());
    if let Some(root) = &h.plugin_root {
        out = out.replace("${CLAUDE_PLUGIN_ROOT}", &root.to_string_lossy());
    }
    if let Some(data) = &h.plugin_data {
        out = out.replace("${CLAUDE_PLUGIN_DATA}", &data.to_string_lossy());
    }
    out
}

/// Git Bash on Windows: `CLAUDE_CODE_GIT_BASH_PATH`, else next to `git.exe` on PATH, else
/// the default install location.
#[cfg(windows)]
fn find_git_bash(env: &HookEnv) -> Option<PathBuf> {
    if let Some(p) = env.var("CLAUDE_CODE_GIT_BASH_PATH").map(PathBuf::from)
        && p.is_file()
    {
        return Some(p);
    }
    for dir in std::env::split_paths(env.var("PATH").unwrap_or("")) {
        if dir.join("git.exe").is_file()
            && let Some(root) = dir.parent()
        {
            let bash = root.join("bin").join("bash.exe");
            if bash.is_file() {
                return Some(bash);
            }
        }
    }
    let pf = env.var("ProgramFiles").unwrap_or(r"C:\Program Files");
    let bash = Path::new(pf).join("Git").join("bin").join("bash.exe");
    bash.is_file().then_some(bash)
}

/// A shell-form command: Git Bash, or PowerShell when Git Bash is missing or `shell` is
/// `powershell` (hooks.md "Exec form and shell form"; TERM-17 for the PowerShell flags).
pub fn shell_command(cmd: &str, shell: Option<&str>, env: &HookEnv) -> Command {
    #[cfg(windows)]
    {
        if shell != Some("powershell")
            && let Some(bash) = find_git_bash(env)
        {
            let mut c = Command::new(bash);
            c.arg("-c").arg(cmd);
            return c;
        }
        let mut c = Command::new("powershell.exe");
        c.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", cmd]);
        c
    }
    #[cfg(not(windows))]
    {
        let _ = env;
        if shell == Some("powershell") {
            let mut c = Command::new("pwsh");
            c.args(["-NoProfile", "-NonInteractive", "-Command", cmd]);
            return c;
        }
        let mut c = Command::new("sh");
        c.arg("-c").arg(cmd);
        c
    }
}

/// Result of a finished child process.
pub struct Finished {
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    pub status: Status,
}

/// Spawns `cmd` with `input` on stdin and waits up to `timeout`, polling `cancel`.
pub fn spawn_and_wait(
    mut cmd: Command,
    input: &[u8],
    timeout: Duration,
    cancel: Option<&AtomicBool>,
) -> Result<Finished, String> {
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("failed to start: {e}"))?;
    let stdin = child.stdin.take();
    let input = input.to_vec();
    let writer = std::thread::spawn(move || {
        if let Some(mut s) = stdin {
            let _ = s.write_all(&input);
        }
    });
    let read_all = |r: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(r) = r {
                let _ = r.take(8 * 1024 * 1024).read_to_end(&mut buf);
            }
            buf
        })
    };
    let out = read_all(child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>));
    let err = read_all(child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>));
    let deadline = Instant::now() + timeout;
    let (code, status) = loop {
        match child.try_wait() {
            Ok(Some(st)) => break (st.code(), Status::Success),
            Ok(None) => {
                if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
                    let _ = child.kill();
                    let _ = child.wait();
                    break (None, Status::Cancelled);
                }
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break (None, Status::Timeout);
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            Err(e) => return Err(format!("wait failed: {e}")),
        }
    };
    let _ = writer.join();
    let stdout = out.join().unwrap_or_default();
    let stderr = err.join().unwrap_or_default();
    Ok(Finished { code, stdout, stderr, status })
}

/// The environment of a hook process: the effective environment minus the `OTEL_*`
/// exporter variables, plus the variables the CLI sets (hooks.md "Common input fields";
/// verification HOOK-65).
fn hook_process_env(env: &HookEnv, h: &Handler, extra: &[(String, String)]) -> Vec<(String, String)> {
    let mut vars: Vec<(String, String)> = env
        .vars
        .iter()
        .filter(|(k, _)| !k.to_ascii_uppercase().starts_with("OTEL_"))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    vars.push(("CLAUDE_PROJECT_DIR".into(), env.cwd.to_string_lossy().into_owned()));
    if let Some(root) = &h.plugin_root {
        vars.push(("CLAUDE_PLUGIN_ROOT".into(), root.to_string_lossy().into_owned()));
    }
    if let Some(data) = &h.plugin_data {
        vars.push(("CLAUDE_PLUGIN_DATA".into(), data.to_string_lossy().into_owned()));
    }
    vars.push(("CLAUDECODE".into(), "1".into()));
    vars.push(("CLAUDE_CODE_CHILD_SESSION".into(), "1".into()));
    vars.extend(extra.iter().cloned());
    vars
}

fn run_command(
    env: &HookEnv,
    h: &Handler,
    body: &str,
    extra: &[(String, String)],
    timeout: Duration,
    cancel: Option<&AtomicBool>,
) -> Outcome {
    let Some(command) = h.raw.get("command").and_then(Value::as_str) else {
        return Outcome::new(h, Status::Error, "command hook without a command");
    };
    let mut cmd = match h.raw.get("args") {
        Some(Value::Array(args)) => {
            let mut c = Command::new(substitute(command, h, &env.cwd));
            for a in args {
                match a {
                    Value::String(s) => c.arg(substitute(s, h, &env.cwd)),
                    other => c.arg(other.to_string()),
                };
            }
            c
        }
        _ => shell_command(&substitute(command, h, &env.cwd), h.raw.get("shell").and_then(Value::as_str), env),
    };
    cmd.env_clear().envs(hook_process_env(env, h, extra)).current_dir(&env.cwd);
    let finished = match spawn_and_wait(cmd, body.as_bytes(), timeout, cancel) {
        Ok(f) => f,
        Err(e) => return Outcome::new(h, Status::Error, e),
    };
    let mut o = Outcome::new(h, Status::Error, "");
    o.exit_code = finished.code;
    o.stdout = String::from_utf8_lossy(&finished.stdout).into_owned();
    o.stderr = String::from_utf8_lossy(&finished.stderr).into_owned();
    if finished.status != Status::Success {
        o.status = finished.status;
        o.detail = finished.status.as_str().into();
        return o;
    }
    let text = o.stdout.trim().to_string();
    let parsed =
        if text.starts_with('{') { serde_json::from_str::<Value>(&text).ok().filter(Value::is_object) } else { None };
    match finished.code {
        Some(0) => {
            if text.starts_with('{') && parsed.is_none() {
                o.detail = "stdout is not valid JSON".into();
            } else {
                o.status = Status::Success;
                o.json = parsed;
                if !text.is_empty() && o.json.is_none() {
                    o.detail = "plain-text stdout (the real CLI adds it to Claude's context)".into();
                }
            }
        }
        Some(2) => {
            o.status = Status::Blocking;
            o.json = parsed;
            o.detail = "exit 2".into();
        }
        code => {
            if parsed.is_some() {
                o.status = Status::Success;
                o.json = parsed;
            } else {
                o.detail = format!("exit {}", code.map_or("?".to_string(), |c| c.to_string()));
            }
        }
    }
    o
}

/// `hookSpecificOutput` when its `hookEventName` names `event` (the field is required).
fn specific<'a>(o: &'a Outcome, event: &str) -> Option<&'a Map<String, Value>> {
    let hso = o.json.as_ref()?.get("hookSpecificOutput")?.as_object()?;
    if hso.get("hookEventName").and_then(Value::as_str) == Some(event) {
        Some(hso)
    } else {
        log(
            "hook_output_invalid",
            json!({ "hook_event": event, "handler": o.handler, "detail": "hookSpecificOutput.hookEventName missing or wrong" }),
        );
        None
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum PermDecision {
    Allow { updated_input: Option<Value> },
    Deny { message: String, interrupt: bool },
}

/// Merged PermissionRequest decision: any deny wins, then the first allow. Exit 2 and
/// failures give no decision (hooks.md "PermissionRequest decision control").
pub fn permission_decision(outs: &[Outcome]) -> Option<PermDecision> {
    let mut allow = None;
    for o in outs.iter().filter(|o| o.status == Status::Success) {
        let Some(d) = specific(o, "PermissionRequest").and_then(|h| h.get("decision")) else { continue };
        match d.get("behavior").and_then(Value::as_str) {
            Some("deny") => {
                return Some(PermDecision::Deny {
                    message: d.get("message").and_then(Value::as_str).unwrap_or("").to_string(),
                    interrupt: d.get("interrupt").and_then(Value::as_bool).unwrap_or(false),
                });
            }
            Some("allow") if allow.is_none() => {
                allow = Some(PermDecision::Allow { updated_input: d.get("updatedInput").cloned() });
            }
            _ => {}
        }
    }
    allow
}

#[derive(Debug, Clone, PartialEq)]
pub enum PreDecision {
    None,
    Allow,
    Ask,
    Defer,
    Deny(String),
}

/// Merged PreToolUse decision, precedence deny > defer > ask > allow; exit 2 denies with
/// stderr as the reason; the deprecated top-level `approve` / `block` still map.
pub fn pretool_decision(outs: &[Outcome]) -> PreDecision {
    let rank = |d: &PreDecision| match d {
        PreDecision::None => 0,
        PreDecision::Allow => 1,
        PreDecision::Ask => 2,
        PreDecision::Defer => 3,
        PreDecision::Deny(_) => 4,
    };
    let mut best = PreDecision::None;
    for o in outs {
        let d = match o.status {
            Status::Blocking => PreDecision::Deny(o.stderr.trim().to_string()),
            Status::Success => {
                let hso = specific(o, "PreToolUse");
                let reason = hso
                    .and_then(|h| h.get("permissionDecisionReason"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let top = o.json.as_ref().and_then(|j| j.get("decision")).and_then(Value::as_str);
                match hso.and_then(|h| h.get("permissionDecision")).and_then(Value::as_str).or(match top {
                    Some("approve") => Some("allow"),
                    Some("block") => Some("deny"),
                    _ => None,
                }) {
                    Some("allow") => PreDecision::Allow,
                    Some("ask") => PreDecision::Ask,
                    Some("defer") => PreDecision::Defer,
                    Some("deny") => PreDecision::Deny(reason),
                    _ => PreDecision::None,
                }
            }
            _ => PreDecision::None,
        };
        if rank(&d) > rank(&best) {
            best = d;
        }
    }
    best
}

/// A UserPromptSubmit block: `decision: "block"` (with `reason`) or exit 2 (stderr).
pub fn prompt_block(outs: &[Outcome]) -> Option<String> {
    outs.iter().find_map(|o| match o.status {
        Status::Blocking => Some(o.stderr.trim().to_string()),
        Status::Success if o.json.as_ref().and_then(|j| j.get("decision")).and_then(Value::as_str) == Some("block") => {
            Some(o.json.as_ref().and_then(|j| j.get("reason")).and_then(Value::as_str).unwrap_or("").to_string())
        }
        _ => None,
    })
}

/// MessageDisplay `displayContent`, if a hook returned one.
pub fn display_content(outs: &[Outcome]) -> Option<String> {
    outs.iter()
        .filter(|o| o.status == Status::Success)
        .find_map(|o| specific(o, "MessageDisplay")?.get("displayContent")?.as_str().map(str::to_string))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn matchers_follow_the_docs() {
        assert!(matches(None, "Bash"));
        assert!(matches(Some("*"), "Bash"));
        assert!(matches(Some("Edit|Write"), "Write"));
        assert!(matches(Some("Edit, Write"), "Edit"));
        assert!(!matches(Some("Edit"), "NotebookEdit"));
        assert!(matches(Some("Edit.*"), "NotebookEdit"));
        assert!(matches(Some("mcp__memory__.*"), "mcp__memory__read"));
        assert!(!matches(Some("mcp__memory"), "mcp__memory__read"));
    }

    #[test]
    fn interpolates_only_allowed_names() {
        let lookup = |n: &str| (n == "TOKEN").then(|| "abc".to_string());
        assert_eq!(interpolate("Bearer $TOKEN", lookup), "Bearer abc");
        assert_eq!(interpolate("Bearer ${TOKEN}!", lookup), "Bearer abc!");
        assert_eq!(interpolate("x $OTHER y", lookup), "x  y");
        assert_eq!(interpolate("cost $5", lookup), "cost $5");
    }

    #[test]
    fn wildcards() {
        assert!(wildcard("http://127.0.0.1:*/hooks/*", "http://127.0.0.1:5/hooks/Stop"));
        assert!(!wildcard("http://127.0.0.1:*/hooks/*", "http://10.0.0.1:5/hooks/Stop"));
        assert!(wildcard("exact", "exact"));
    }

    fn ok(json: Value) -> Outcome {
        Outcome {
            handler: "t".into(),
            source: "settings".into(),
            status: Status::Success,
            json: Some(json),
            stdout: String::new(),
            stderr: String::new(),
            exit_code: Some(0),
            http_status: None,
            detail: String::new(),
        }
    }

    #[test]
    fn merges_decisions() {
        let allow = ok(
            json!({"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": {"behavior": "allow"}}}),
        );
        let deny = ok(
            json!({"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": {"behavior": "deny", "message": "no"}}}),
        );
        let nameless = ok(json!({"hookSpecificOutput": {"decision": {"behavior": "allow"}}}));
        assert_eq!(
            permission_decision(std::slice::from_ref(&allow)),
            Some(PermDecision::Allow { updated_input: None })
        );
        assert_eq!(
            permission_decision(&[allow, deny]),
            Some(PermDecision::Deny { message: "no".into(), interrupt: false })
        );
        assert_eq!(permission_decision(&[nameless]), None);
        let pre = ok(
            json!({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "r"}}),
        );
        assert_eq!(pretool_decision(&[pre]), PreDecision::Deny("r".into()));
        assert_eq!(prompt_block(&[ok(json!({"decision": "block", "reason": "x"}))]), Some("x".into()));
    }
}
