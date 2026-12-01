//! Session state shared by the interactive and print modes: ids, transcript, hook
//! payloads and the SessionEnd budget.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{Map, Value, json};

use crate::cli::Parsed;
use crate::hook_frames;
use crate::hooks::{CallEnv, HookEnv, Outcome, Runner};
use crate::log::log;
use crate::paths;
use crate::rng::Rng;
use crate::settings::{self, Plugin};
use crate::transcript::Transcript;
use crate::turn::{self, ToolPlan};

pub const DEFAULT_VERSION: &str = "2.1.331";

pub fn version() -> String {
    std::env::var("FAKE_CLAUDE_VERSION").ok().filter(|v| !v.trim().is_empty()).unwrap_or_else(|| DEFAULT_VERSION.into())
}

/// Signed-in state from `FAKE_CLAUDE_AUTH` (`none`, `claude.ai` (default), `api_key`, or
/// any other documented `authMethod`). No credential file is ever read.
#[derive(Debug, Clone)]
pub struct Auth {
    pub method: String,
}

impl Auth {
    /// `FAKE_CLAUDE_AUTH`; with `folder`, what `auth login` left in this account's folder
    /// ([`crate::paths::sign_in_file`]): the method's name, never a credential.
    pub fn from_env() -> Auth {
        let method = std::env::var("FAKE_CLAUDE_AUTH").ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
        let method = match method.as_deref() {
            Some("folder") => crate::paths::sign_in_file()
                .and_then(|file| std::fs::read_to_string(file).ok())
                .map_or_else(|| "none".into(), |text| text.trim().to_string()),
            Some(method) => method.to_string(),
            None => "claude.ai".into(),
        };
        Auth { method }
    }
    pub fn logged_in(&self) -> bool {
        self.method != "none"
    }
    pub fn subscription(&self) -> bool {
        self.method == "claude.ai"
    }
    /// `apiKeySource` of the stream-json init message.
    pub fn api_key_source(&self) -> &'static str {
        match self.method.as_str() {
            "api_key" => "ANTHROPIC_API_KEY",
            "api_key_helper" => "apiKeyHelper",
            _ => "none",
        }
    }
}

/// Events whose input carries `permission_mode` / `effort` (hooks.md examples).
const MODE_EVENTS: &[&str] = &[
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "PermissionRequest",
    "PermissionDenied",
    "Stop",
    "SubagentStop",
];
const EFFORT_EVENTS: &[&str] =
    &["PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest", "Stop", "SubagentStop"];

pub struct Session {
    pub version: String,
    pub cwd: PathBuf,
    pub config_dir: PathBuf,
    pub writes: bool,
    pub session_id: String,
    pub transcript: Transcript,
    /// SessionStart `source` of the current conversation.
    pub source: &'static str,
    /// Hook-facing mode: `manual` arrives as `default`.
    pub permission_mode: String,
    /// The mode before plan mode: an ExitPlanMode allow without a `setMode` goes back to it, as
    /// the CLI does (its `prePlanMode`).
    pub pre_plan_mode: String,
    /// Bypass may be entered: `--allow-dangerously-skip-permissions`, or a launch that
    /// starts in it (`--dangerously-skip-permissions`, `--permission-mode
    /// bypassPermissions`); `set_permission_mode bypassPermissions` needs it.
    pub bypass_allowed: bool,
    pub model: String,
    pub effort: Option<String>,
    pub name: Option<String>,
    pub prompt_id: Option<String>,
    pub runner: Arc<Runner>,
    pub plugins: Vec<Plugin>,
    pub settings: Map<String, Value>,
    pub settings_error: Option<String>,
    pub warnings: Vec<String>,
    pub rng: Rng,
    pub auth: Auth,
    pub allowed_tools: Vec<String>,
    pub disallowed_tools: Vec<String>,
    session_end_budget: Duration,
    session_end_default: Duration,
}

/// `FAKE_CLAUDE_BYPASS_DISABLED`: bypass is off by a policy the host cannot read.
pub fn bypass_disabled() -> bool {
    std::env::var("FAKE_CLAUDE_BYPASS_DISABLED").is_ok_and(|v| !v.trim().is_empty() && v.trim() != "0")
}

fn knob_on(name: &str) -> bool {
    std::env::var(name).is_ok_and(|v| !v.trim().is_empty() && v.trim() != "0")
}

/// `FAKE_CLAUDE_FORK_KEEPS_ID`: `--fork-session` is ignored and the resumed conversation
/// keeps its id (a CLI that did not fork; Monolith's init guard stops it).
fn fork_keeps_id() -> bool {
    knob_on("FAKE_CLAUDE_FORK_KEEPS_ID")
}

/// `FAKE_CLAUDE_FORK_IGNORES_SESSION_ID`: a fork takes an id of its own instead of
/// `--session-id` (the host adopts it).
fn fork_ignores_session_id() -> bool {
    knob_on("FAKE_CLAUDE_FORK_IGNORES_SESSION_ID")
}

/// `FAKE_CLAUDE_FORK_TRANSCRIPT=first-message`: the fork's transcript is written with its
/// first message, not at start (whether the real CLI writes it at start is unverified).
fn fork_lazy() -> bool {
    std::env::var("FAKE_CLAUDE_FORK_TRANSCRIPT").is_ok_and(|v| v.trim() == "first-message")
}

/// What a start in bypass prints before exiting 1 under `FAKE_CLAUDE_BYPASS_DISABLED`.
// shape: the CLI's own text is undocumented (so is whether the CLI exits on a rejected
// flag); the real one is unrecorded.
pub const BYPASS_DISABLED_START: &str =
    "Error: bypassPermissions mode is disabled by your settings (permissions.disableBypassPermissionsMode)";

/// `set_permission_mode bypassPermissions` refused under `FAKE_CLAUDE_BYPASS_DISABLED`.
// shape: modelled on the documented auto refusal ("Cannot set permission mode to auto: …").
pub const BYPASS_DISABLED_SET: &str = "Cannot set permission mode to bypassPermissions: bypass permissions mode is disabled by your settings (permissions.disableBypassPermissionsMode)";

/// `set_permission_mode bypassPermissions` in a session started without an enabling flag
/// (a1-control:35; with `error_code: "bypass_not_launched"`).
pub const BYPASS_NOT_LAUNCHED: &str = "Cannot set permission mode to bypassPermissions because the session was not launched with --dangerously-skip-permissions";

/// The model without `--model` (or with `--model default`): `FAKE_CLAUDE_MODEL`, else
/// `fake-model`.
pub fn default_model() -> String {
    std::env::var("FAKE_CLAUDE_MODEL").ok().filter(|m| !m.is_empty()).unwrap_or_else(|| "fake-model".into())
}

impl Session {
    /// Builds the session from the parsed flags. `Err` carries the message the real CLI
    /// would print before exiting 1.
    pub fn new(p: &Parsed) -> Result<Session, String> {
        let version = version();
        let cwd = std::env::current_dir().map_err(|e| format!("Error: cannot read the working directory: {e}"))?;
        let (config_dir, explicit) = paths::config_dir();
        let (mut rng, seed) = Rng::from_env();
        let loaded = settings::load(p, &cwd, &config_dir);

        let permission_mode = if p.flag("dangerously-skip-permissions") {
            "bypassPermissions".to_string()
        } else {
            match p.value("permission-mode") {
                Some("manual") | None => "default".to_string(),
                Some(m) => m.to_string(),
            }
        };
        let bypass_allowed = p.flag("allow-dangerously-skip-permissions") || permission_mode == "bypassPermissions";
        // `FAKE_CLAUDE_BYPASS_DISABLED`: a policy the host cannot read turns bypass off.
        if permission_mode == "bypassPermissions" && bypass_disabled() {
            return Err(BYPASS_DISABLED_START.into());
        }
        // `--model default` is the alias of the account's default model (MC:26-60).
        let model = p.value("model").filter(|m| *m != "default").map(str::to_string).unwrap_or_else(default_model);

        let in_config = |path: &PathBuf| explicit && path.starts_with(&config_dir);
        let mut fork_seed: Option<PathBuf> = None;
        // `--resume-session-at <uuid>`: a truncating resume, print mode with `--resume` only.
        let resume_at = p.value("resume-session-at").map(str::to_string);
        if resume_at.is_some() && p.value("resume").is_none() {
            return Err("Error: --resume-session-at requires --resume".into());
        }
        let (session_id, path, source) = match p.value("resume") {
            Some("") => {
                return Err("fake-claude: the --resume session picker is not simulated; pass a session ID or an absolute .jsonl path".into());
            }
            Some(r) => {
                let found = if r.to_ascii_lowercase().ends_with(".jsonl") && PathBuf::from(r).is_absolute() {
                    let path = PathBuf::from(r);
                    let id = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
                    path.is_file().then_some((id, path))
                } else if uuid::Uuid::parse_str(r).is_ok() {
                    let path = paths::transcript_path(&config_dir, &cwd, r);
                    (explicit && path.is_file()).then(|| (r.to_string(), path))
                } else {
                    None
                };
                let Some((old_id, old_path)) = found else {
                    return Err(format!("No conversation found with session ID: {r}"));
                };
                // The entry must be in the resumed conversation; a fork keeps it up to there (a
                // plain resume is not cut: only checked).
                if let Some(at) = &resume_at {
                    if crate::transcript::lines_until(&old_path, Some(at)).is_none() {
                        return Err(format!("No message found with message.uuid of: {at}"));
                    }
                    log("resume_session_at", json!({ "uuid": at, "fork": p.flag("fork-session") }));
                }
                if p.flag("fork-session") && fork_keeps_id() {
                    // `FAKE_CLAUDE_FORK_KEEPS_ID`: a CLI that did not fork (the host's init guard).
                    log("fork_kept_id", json!({ "session_id": old_id }));
                    (old_id, old_path, "resume")
                } else if p.flag("fork-session") {
                    // `FAKE_CLAUDE_FORK_IGNORES_SESSION_ID`: a fork under an id of its own choosing.
                    let id = match p.value("session-id") {
                        Some(given) if !fork_ignores_session_id() => given.to_string(),
                        _ => rng.uuid(),
                    };
                    let path = paths::transcript_path(&config_dir, &cwd, &id);
                    if in_config(&path) && !fork_lazy() {
                        if let Some(dir) = path.parent() {
                            let _ = std::fs::create_dir_all(dir);
                        }
                        let _ = crate::transcript::copy_until(&old_path, &path, resume_at.as_deref());
                    }
                    fork_seed = fork_lazy().then(|| old_path.clone());
                    (id, path, "fork")
                } else {
                    (old_id, old_path, "resume")
                }
            }
            None => {
                let id = p.value("session-id").map(str::to_string).unwrap_or_else(|| rng.uuid());
                let path = paths::transcript_path(&config_dir, &cwd, &id);
                if explicit && path.exists() {
                    return Err(format!("Error: Session ID {id} is already in use."));
                }
                (id, path, "startup")
            }
        };
        let writes = in_config(&path);

        let mut vars: BTreeMap<String, String> = std::env::vars_os()
            .map(|(k, v)| (k.to_string_lossy().into_owned(), v.to_string_lossy().into_owned()))
            .collect();
        if let Some(env) = loaded.settings.get("env").and_then(Value::as_object) {
            for (k, v) in env {
                let v = match v {
                    Value::String(s) => s.clone(),
                    Value::Null => String::new(),
                    other => other.to_string(),
                };
                vars.insert(k.clone(), v);
            }
        }
        let hook_env = HookEnv {
            vars,
            allowed_urls: settings::string_list(&loaded.settings, "allowedHttpHookUrls"),
            allowed_env_vars: settings::string_list(&loaded.settings, "httpHookAllowedEnvVars"),
            cwd: cwd.clone(),
            disable_all: loaded.settings.get("disableAllHooks").and_then(Value::as_bool) == Some(true),
        };

        // SessionEnd: 1.5 s by default; raised by settings-file hook timeouts up to 60 s
        // (plugin timeouts do not count); CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS
        // overrides both the budget and the per-hook default (hooks.md "SessionEnd").
        let env_override = hook_env
            .var("CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS")
            .and_then(|v| v.trim().parse::<u64>().ok())
            .map(Duration::from_millis);
        let settings_max = loaded
            .hooks
            .events
            .get("SessionEnd")
            .map(|hs| {
                hs.iter().filter(|h| h.source == "settings").filter_map(|h| h.timeout()).max().unwrap_or_default()
            })
            .unwrap_or_default();
        let default_end = Duration::from_millis(1500);
        let (session_end_budget, session_end_default) = match env_override {
            Some(d) => (d, d),
            None => (default_end.max(settings_max.min(Duration::from_secs(60))), default_end),
        };

        let transcript = match fork_seed {
            Some(seed) => Transcript::seeded(path, writes, seed, resume_at),
            None => Transcript::new(path, writes),
        };
        let s = Session {
            version,
            cwd,
            config_dir,
            writes,
            session_id,
            transcript,
            source,
            permission_mode,
            pre_plan_mode: "default".into(),
            bypass_allowed,
            model,
            effort: p.value("effort").map(str::to_string),
            name: p.value("name").map(str::to_string),
            prompt_id: None,
            runner: Arc::new(Runner { set: loaded.hooks, env: hook_env }),
            plugins: loaded.plugins,
            settings: loaded.settings,
            settings_error: loaded.settings_error,
            warnings: loaded.warnings,
            rng,
            auth: Auth::from_env(),
            allowed_tools: crate::cli::tool_rules(p.values("allowedTools")),
            disallowed_tools: crate::cli::tool_rules(p.values("disallowedTools")),
            session_end_budget,
            session_end_default,
        };
        log(
            "session",
            json!({
                "session_id": s.session_id,
                "source": s.source,
                "transcript_path": s.transcript.path_string(),
                "transcript_written": s.writes,
                "config_dir": s.config_dir.to_string_lossy(),
                "seed": seed,
                "hooks": s.runner.set.count(),
                "plugins": s.plugins.iter().map(|pl| json!({ "name": pl.name, "root": pl.root.to_string_lossy(), "modules": pl.modules })).collect::<Vec<_>>(),
                "settings_keys": s.settings.keys().collect::<Vec<_>>(),
                "settings_error": s.settings_error,
                "warnings": s.warnings,
                "permission_mode": s.permission_mode,
                "allowed_tools": s.allowed_tools,
                "disallowed_tools": s.disallowed_tools,
            }),
        );
        Ok(s)
    }

    pub fn uuid(&mut self) -> String {
        self.rng.uuid()
    }

    /// The hook input for `event`: universal fields, conditional fields, then `extra`.
    pub fn payload(&self, event: &str, extra: Value) -> Value {
        let mut m = Map::new();
        m.insert("session_id".into(), json!(self.session_id));
        m.insert("transcript_path".into(), json!(self.transcript.path_string()));
        m.insert("cwd".into(), json!(self.cwd.to_string_lossy()));
        m.insert("hook_event_name".into(), json!(event));
        if let Some(id) = &self.prompt_id {
            m.insert("prompt_id".into(), json!(id));
        }
        if MODE_EVENTS.contains(&event) {
            m.insert("permission_mode".into(), json!(self.permission_mode));
        }
        if EFFORT_EVENTS.contains(&event)
            && let Some(level) = &self.effort
        {
            m.insert("effort".into(), json!({ "level": level }));
        }
        if let Value::Object(extra) = extra {
            m.extend(extra);
        }
        Value::Object(m)
    }

    pub fn call_env(&self, event: &str) -> CallEnv {
        let default_timeout = match event {
            "MessageDisplay" => Duration::from_secs(10),
            "UserPromptSubmit" => Duration::from_secs(30),
            "SessionEnd" => self.session_end_default,
            _ => Duration::from_secs(600),
        };
        let mut extra = vec![("CLAUDE_CODE_SESSION_ID".to_string(), self.session_id.clone())];
        if let Some(level) = &self.effort {
            extra.push(("CLAUDE_EFFORT".into(), level.clone()));
        }
        CallEnv { extra, default_timeout }
    }

    /// Runs `event`'s hooks synchronously.
    pub fn fire(&self, event: &str, extra: Value) -> Vec<Outcome> {
        let payload = self.payload(event, extra);
        self.runner.run(event, &payload, &self.call_env(event), None)
    }

    /// [`Session::fire`], each run reported on the stream ([`hook_frames`]): its start before
    /// the hooks run, its response when all have. `emit` writes a frame; `included` is
    /// `--include-hook-events`.
    pub fn fire_reported(&mut self, event: &str, extra: Value, included: bool, emit: &dyn Fn(&Value)) -> Vec<Outcome> {
        if !hook_frames::reported(event, included) {
            return self.fire(event, extra);
        }
        let payload = self.payload(event, extra);
        let name = hook_frames::hook_name(event, &payload);
        let ids: Vec<String> = self.runner.matching(event, &payload).iter().map(|_| self.rng.uuid()).collect();
        for id in &ids {
            let uuid = self.rng.uuid();
            emit(&hook_frames::Run { id, event, name: &name, session: &self.session_id }.started(uuid));
        }
        let outs = self.runner.run(event, &payload, &self.call_env(event), None);
        for (id, o) in ids.iter().zip(&outs) {
            let uuid = self.rng.uuid();
            let run = hook_frames::Run { id, event, name: &name, session: &self.session_id };
            if let Some(frame) = run.outcome(uuid, o) {
                emit(&frame);
            }
        }
        outs
    }

    /// SessionEnd within the shared budget; hooks still running when it expires are left
    /// behind (they die with the process).
    pub fn end(&self, reason: &str) -> Vec<Outcome> {
        let payload = self.payload("SessionEnd", json!({ "reason": reason }));
        let runner = Arc::clone(&self.runner);
        let call = self.call_env("SessionEnd");
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(runner.run("SessionEnd", &payload, &call, None));
        });
        match rx.recv_timeout(self.session_end_budget) {
            Ok(o) => o,
            Err(_) => {
                log("session_end_budget_exceeded", json!({ "budget_ms": self.session_end_budget.as_millis() as u64 }));
                Vec::new()
            }
        }
    }

    /// `/clear` with a given new conversation id (the transcript is created lazily, with
    /// the conversation's first entry).
    pub fn reset_with(&mut self, id: String) {
        self.session_id = id;
        let path = paths::transcript_path(&self.config_dir, &self.cwd, &self.session_id);
        self.writes = paths::config_dir().1 && path.starts_with(&self.config_dir);
        self.transcript = Transcript::new(path, self.writes);
        self.source = "clear";
        self.prompt_id = None;
    }

    fn entry(&self, kind: &str, message: Value) -> Map<String, Value> {
        let mut m = Map::new();
        m.insert("isSidechain".into(), json!(false));
        m.insert("userType".into(), json!("external"));
        m.insert("cwd".into(), json!(self.cwd.to_string_lossy()));
        m.insert("sessionId".into(), json!(self.session_id));
        m.insert("version".into(), json!(self.version));
        m.insert("type".into(), json!(kind));
        m.insert("message".into(), message);
        m.insert("timestamp".into(), json!(crate::time::now_iso()));
        m
    }

    /// A rename (`rename_session`): the custom-title entry the CLI appends, once the
    /// transcript exists (the real CLI's form is internal).
    pub fn record_title(&mut self, title: &str) {
        let written = self.transcript.enabled && self.transcript.path.exists();
        if written {
            let mut e = Map::new();
            e.insert("type".into(), json!("custom-title"));
            e.insert("customTitle".into(), json!(title));
            e.insert("sessionId".into(), json!(self.session_id));
            let id = self.uuid();
            self.transcript.append(e, id);
        }
        log("custom_title", json!({ "written": written }));
    }

    /// A kept generated title (`generate_session_title` with `persist`): the `ai-title`
    /// entry the CLI appends (`{type, aiTitle, sessionId}`), once the transcript exists.
    pub fn record_ai_title(&mut self, title: &str) {
        let written = self.transcript.enabled && self.transcript.path.exists();
        if written {
            let mut e = Map::new();
            e.insert("type".into(), json!("ai-title"));
            e.insert("aiTitle".into(), json!(title));
            e.insert("sessionId".into(), json!(self.session_id));
            let id = self.uuid();
            self.transcript.append(e, id);
        }
        log("ai_title", json!({ "written": written }));
    }

    pub fn record_user(&mut self, prompt: &str) {
        let e = self.entry("user", json!({ "role": "user", "content": prompt }));
        let id = self.uuid();
        self.transcript.append(e, id);
    }

    pub fn assistant_message(&mut self, content: Value, stop_reason: &str, text_len: usize) -> Value {
        json!({
            "id": format!("msg_fake_{}", self.rng.hex(24)),
            "type": "message",
            "role": "assistant",
            "model": self.model,
            "content": content,
            "stop_reason": stop_reason,
            "stop_sequence": null,
            "usage": { "input_tokens": 120, "output_tokens": text_len as u64 / 4 + 1, "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0 }
        })
    }

    pub fn record_assistant(&mut self, message: Value) {
        let id = self.uuid();
        self.record_assistant_as(message, id);
    }

    /// An assistant entry under the uuid of the stream line that carried it.
    pub fn record_assistant_as(&mut self, message: Value, uuid: String) {
        let e = self.entry("assistant", message);
        self.transcript.append(e, uuid);
    }

    pub fn record_tool_result(&mut self, tool: &ToolPlan, content: &str, is_error: bool) {
        let mut e = self.entry(
            "user",
            json!({ "role": "user", "content": [{ "type": "tool_result", "tool_use_id": tool.tool_use_id, "content": content, "is_error": is_error }] }),
        );
        if !is_error {
            e.insert("toolUseResult".into(), tool.response());
        }
        let id = self.uuid();
        self.transcript.append(e, id);
    }

    /// Tool names offered in the init message, minus bare `--disallowedTools` names.
    pub fn tools(&self) -> Vec<String> {
        ["Task", "Bash", "Glob", "Grep", "Read", "Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "TodoWrite"]
            .iter()
            .map(|s| s.to_string())
            .filter(|t| !self.disallowed_tools.contains(t))
            .collect()
    }

    pub fn denied_reply(&self, tool: &ToolPlan, message: &str) -> String {
        turn::denied_text(tool, message)
    }
}
