//! The spawn environment of every `claude` Monolith starts (brief Appendix B, corrected by
//! B2: verification-2026-11-22/env.md and amendments.md "Appendix B"; ported from
//! scripts/lib/MonolithDev.psm1).
//!
//! 1. Base: the user's default environment block ([`user_default_environment`]), never
//!    this process's environment. [`build`] itself never reads the process environment:
//!    the caller passes the base in.
//! 2. Remove the [`REMOVE_PREFIXES`] and [`REMOVE_NAMES`] families (except
//!    [`KEEP_FROM_BASE`]).
//! 3. Add the profile folders, the terminal identity (`TERM_PROGRAM=Monolith`), the bridge
//!    and OTEL variables where enabled, Monolith's own fixed additions, the user's
//!    per-profile allowlist ([`USER_ALLOWLIST`]) and what the folder's Git profile changes
//!    ([`ToolEnvChange`]: the config folders of `gh` and `glab`, and four removals).
//! 4. Never set the [`NEVER_SET`] names; [`ChildEnv::assert_clean`] checks the result.
//!
//! [`ChildEnv`] holds the values for the spawner but its `Debug` prints names only, and
//! nothing here logs a value (brief §9.5).

use std::collections::HashSet;
use std::fmt;
use std::path::{Path, PathBuf};

use monolith_bridge::SecretToken;
use monolith_core::git_profile::{TOOL_ENV_SET, TOOL_ENV_UNSET};
use monolith_core::{Paths, Profile, ToolEnvChange};

/// Per-session bearer token of the hook, relay and mod bridge (brief §9.3).
pub const ENV_BRIDGE_TOKEN: &str = "MONOLITH_BRIDGE_TOKEN";
/// Port of the loopback bridge server (not secret).
pub const ENV_BRIDGE_PORT: &str = "MONOLITH_BRIDGE_PORT";
/// The only OTEL variable that stays out of the `--settings` file: it carries the token.
pub const ENV_OTLP_HEADERS: &str = "OTEL_EXPORTER_OTLP_HEADERS";
/// Monolith identifies itself only as a terminal (hard constraint 3).
pub const TERM_PROGRAM_VALUE: &str = "Monolith";

/// B.2: every name with one of these prefixes is removed from the base (case-insensitive).
pub const REMOVE_PREFIXES: &[&str] = &["CLAUDE_", "ANTHROPIC_", "OTEL_", "VSCODE_", "TERM_PROGRAM", "CCR_"];

/// B.2: removed names without one of the prefixes (B2 OTEL-24, ENV-55, ENV-86).
pub const REMOVE_NAMES: &[&str] = &[
    "CLAUDECODE",
    "AI_AGENT",
    "ENABLE_IDE_INTEGRATION",
    "TERMINAL_EMULATOR",
    "WT_SESSION",
    "WT_PROFILE_ID",
    "ENABLE_BETA_TRACING_DETAILED",
    "BETA_TRACING_ENDPOINT",
    "ENABLE_ENHANCED_TELEMETRY_BETA",
    "TRACEPARENT",
    "TRACESTATE",
    // B.4 never-set name that no prefix strips (brief A.12: never set it).
    "DISABLE_AUTOUPDATER",
];

/// The user's or organization's choice to keep no transcripts is passed on (B2 SET-20).
pub const KEEP_FROM_BASE: &[&str] = &["CLAUDE_CODE_SKIP_PROMPT_HISTORY"];

/// B.4 (with the B2 additions): never present in a child environment.
pub const NEVER_SET: &[&str] = &[
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_AGENT_SDK_VERSION",
    "CLAUDE_AGENT_SDK_CLIENT_APP",
    "ANTHROPIC_CUSTOM_HEADERS",
    "CLAUDE_CODE_ATTRIBUTION_HEADER",
    "CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST",
    "CLAUDE_CODE_FORCE_SESSION_PERSISTENCE",
    "DISABLE_AUTOUPDATER",
    "CLAUDE_CODE_RESUME_INTERRUPTED_TURN",
    "CLAUDE_CODE_RESUME_PROMPT",
    "CLAUDE_CODE_HOST_SCHEDULED_RUN",
    "CLAUDE_CODE_REMOTE",
    "CLAUDE_CODE_ENVIRONMENT_KIND",
    "CLAUDE_CODE_ACCOUNT_UUID",
    "CLAUDE_CODE_USER_EMAIL",
    "CLAUDE_CODE_ORGANIZATION_UUID",
    "CLAUDE_CODE_SESSION_ACCESS_TOKEN",
    "CLAUDE_SESSION_INGRESS_TOKEN_FILE",
    "CLAUDE_CODE_BRIDGE_SESSION_ID",
    "CLAUDE_JOB_DIR",
    "CLAUDE_CODE_TRANSCRIPT_LOCAL_GC",
    "CLAUDE_CODE_USER_DIALOG_TIMEOUT_MS",
    "CLAUDE_CODE_SIMPLE",
    "CLAUDE_CODE_SAFE_MODE",
    "CLAUDE_CODE_EXTRA_BODY",
    "CLAUDE_CODE_GATEWAY_HINT_HEADERS",
    "CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS",
    "CLAUDE_CODE_DISABLE_CFC_PROMPT",
    "CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_REFRESH_TOKEN",
    "CLAUDE_CODE_OAUTH_SCOPES",
];

/// B.4 families: any name with one of these prefixes is never set.
pub const NEVER_SET_PREFIXES: &[&str] = &[
    "CLAUDE_AGENT_SDK_",
    "CLAUDE_CODE_REMOTE_",
    "CLAUDE_RUNNER_",
    "CCR_",
    "ANTHROPIC_",
    "VSCODE_",
    "CLAUDE_CODE_USE_",
    "CLAUDE_CODE_OAUTH_",
];

/// Markers a parent Claude Code session or IDE terminal exports (B.2); asserted absent.
pub const PARENT_MARKERS: &[&str] = &[
    "CLAUDECODE",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_MESSAGING_SOCKET",
    "CLAUDE_CODE_MESSAGING_TOKEN",
    "CLAUDE_CODE_SSE_PORT",
    "CLAUDE_CODE_EXECPATH",
    "CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING",
    "CLAUDE_PID",
    "AI_AGENT",
    "ENABLE_IDE_INTEGRATION",
    "TERMINAL_EMULATOR",
    "WT_SESSION",
    "WT_PROFILE_ID",
];

/// B.3: the non-secret names a user may add per profile (B2 amendments "Appendix B.3").
/// Everything else is refused, including every B.2-removed and B.4 name.
pub const USER_ALLOWLIST: &[&str] = &[
    "CLAUDE_CODE_GIT_BASH_PATH",
    "CLAUDE_CODE_BS_AS_CTRL_BACKSPACE",
    "CLAUDE_CODE_NO_FLICKER",
    "CLAUDE_CODE_DISABLE_TERMINAL_TITLE",
    "CLAUDE_CODE_FULL_SIGN_IN_LINK",
    "CLAUDE_CODE_ENABLE_TODO_TOOLS",
    "CLAUDE_CODE_ENABLE_TASKS",
    "CLAUDE_CODE_DISABLE_FILE_MENTIONS",
    "CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY",
    "CLAUDE_CODE_DISABLE_SHELL_HEAD_START",
    "CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT",
    "CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN",
    "CLAUDE_CODE_DISABLE_MOUSE_CLICKS",
    "CLAUDE_CODE_DISABLE_MOUSE",
    "CLAUDE_CODE_FORCE_SYNC_OUTPUT",
    "CLAUDE_CODE_FORCE_STRIKETHROUGH",
    "CLAUDE_CODE_DISABLE_AGENT_VIEW",
    "CLAUDE_CODE_CLIENT_CERT",
    "CLAUDE_CODE_CLIENT_KEY",
    "FORCE_HYPERLINK",
];

/// Names Monolith itself may add through [`ChildEnvSpec::additions`] besides `MONOLITH_*`
/// (B2 MOD-70, SDK-52, SDK-76, TERM-49).
pub const MONOLITH_ADDITIONS: &[&str] = &[
    "CLAUDE_CODE_PLUGIN_DIR_WATCH",
    "CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS",
    "CLAUDE_CODE_STARTUP_FAILURE_RESULTS",
    "CLAUDE_CODE_ALT_SCREEN_FULL_REPAINT",
    // A worktree chat's first port (W2-11, amendments BG-55: Desktop's `PORT` convention);
    // not a client marker, and only ever a number from the worktree's own range.
    "PORT",
];

/// Monolith's fixed additions for every structured (`claude -p` stream-json) chat launch:
/// a refused start writes a result naming the reason (B2 SDK-76, ENV-53), and the CLI
/// reports its session state as `system/session_state_changed` (decision D7 (1), amendments
/// Appendix B step 3, SDK-52; P15). Both switch CLI features on; neither tells the CLI or a
/// server who the client is (hard constraint 3), and neither is set for PTY sessions or
/// utility invocations.
pub const STRUCTURED_ADDITIONS: &[(&str, &str)] =
    &[("CLAUDE_CODE_STARTUP_FAILURE_RESULTS", "1"), ("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS", "1")];

/// A worktree chat's port variables (W2-11, BG-55): `PORT` (the range's first port) and
/// `MONOLITH_PORT_RANGE=<start>-<end>`; none outside a worktree or without a range.
pub fn worktree_port_env(worktree: Option<&monolith_core::Worktree>) -> Vec<(String, String)> {
    let Some(range) = worktree.and_then(|w| w.ports) else { return Vec::new() };
    vec![
        ("PORT".to_string(), range.start.to_string()),
        ("MONOLITH_PORT_RANGE".to_string(), format!("{}-{}", range.start, range.end())),
    ]
}

/// Inherited names that change behaviour and get a one-time notice (B2 ENV-56).
pub const INHERITED_WARNING_NAMES: &[&str] = &["IS_DEMO", "DISABLE_LOGIN_COMMAND", "CI"];

/// Content-capture flags pinned to "0" wherever OTEL is on (brief A.6; B2 OTEL-18, OTEL-24).
pub const OTEL_CONTENT_FLAGS: &[&str] = &[
    "OTEL_LOG_USER_PROMPTS",
    "OTEL_LOG_ASSISTANT_RESPONSES",
    "OTEL_LOG_TOOL_DETAILS",
    "OTEL_LOG_TOOL_CONTENT",
    "OTEL_LOG_RAW_API_BODIES",
    "ENABLE_BETA_TRACING_DETAILED",
];

/// Names Monolith sets from [`ChildEnvSpec`] itself.
const MONOLITH_SET: &[&str] =
    &["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_TMPDIR", "TERM", "COLORTERM", "TERM_PROGRAM", "TERM_PROGRAM_VERSION"];

fn upper(name: &str) -> String {
    name.to_ascii_uppercase()
}

fn has_prefix(upper_name: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|p| upper_name.starts_with(p))
}

/// B.2: true when `name` is dropped from the base environment.
pub fn is_removed_from_base(name: &str) -> bool {
    let up = upper(name);
    if KEEP_FROM_BASE.contains(&up.as_str()) {
        return false;
    }
    has_prefix(&up, REMOVE_PREFIXES) || REMOVE_NAMES.contains(&up.as_str())
}

/// B.4: true when `name` must never be present in a child environment.
pub fn is_never_set(name: &str) -> bool {
    let up = upper(name);
    NEVER_SET.contains(&up.as_str()) || has_prefix(&up, NEVER_SET_PREFIXES)
}

/// B.3: true when a user may add `name` to a profile.
pub fn is_user_allowlisted(name: &str) -> bool {
    USER_ALLOWLIST.contains(&upper(name).as_str())
}

/// True for names Monolith may add as fixed additions (`MONOLITH_*` and [`MONOLITH_ADDITIONS`]).
pub fn is_monolith_addition(name: &str) -> bool {
    let up = upper(name);
    (up.starts_with("MONOLITH_") && up.len() > "MONOLITH_".len()) || MONOLITH_ADDITIONS.contains(&up.as_str())
}

/// Provider and credential variables whose removal the user is told about once (B.2).
fn is_provider_or_credential(name: &str) -> bool {
    let up = upper(name);
    has_prefix(&up, &["ANTHROPIC_", "CLAUDE_CODE_USE_", "CLAUDE_CODE_OAUTH_", "CLAUDE_AGENT_SDK_CLIENT_APP"])
        || up == "CLAUDE_CODE_SESSION_ACCESS_TOKEN"
        || up == "CLAUDE_SESSION_INGRESS_TOKEN_FILE"
}

/// The non-secret OTEL variables (brief A.6 corrected by B2 OTEL-18, OTEL-24, OTEL-49,
/// OTEL-50). They go into the `--settings` env (settings beat the process env) and into
/// the process env; the OTLP bearer header goes only into the process env.
pub fn otel_vars(port: u16) -> Vec<(String, String)> {
    let base = format!("http://127.0.0.1:{port}");
    let mut v: Vec<(String, String)> = vec![
        ("CLAUDE_CODE_ENABLE_TELEMETRY".into(), "1".into()),
        ("OTEL_METRICS_EXPORTER".into(), "otlp".into()),
        ("OTEL_LOGS_EXPORTER".into(), "otlp".into()),
        ("OTEL_TRACES_EXPORTER".into(), "none".into()),
        ("OTEL_EXPORTER_OTLP_PROTOCOL".into(), "http/protobuf".into()),
        ("OTEL_EXPORTER_OTLP_METRICS_PROTOCOL".into(), "http/protobuf".into()),
        ("OTEL_EXPORTER_OTLP_LOGS_PROTOCOL".into(), "http/protobuf".into()),
        ("OTEL_EXPORTER_OTLP_ENDPOINT".into(), base.clone()),
        ("OTEL_EXPORTER_OTLP_METRICS_ENDPOINT".into(), format!("{base}/v1/metrics")),
        ("OTEL_EXPORTER_OTLP_LOGS_ENDPOINT".into(), format!("{base}/v1/logs")),
        ("OTEL_EXPORTER_OTLP_COMPRESSION".into(), "none".into()),
        ("OTEL_METRIC_EXPORT_INTERVAL".into(), "10000".into()),
        ("OTEL_LOGS_EXPORT_INTERVAL".into(), "2000".into()),
        ("OTEL_METRICS_INCLUDE_ENTRYPOINT".into(), "true".into()),
        ("OTEL_METRICS_INCLUDE_SESSION_ID".into(), "true".into()),
        ("OTEL_METRICS_INCLUDE_ACCOUNT_UUID".into(), "false".into()),
        ("OTEL_METRICS_INCLUDE_RESOURCE_ATTRIBUTES".into(), "false".into()),
        ("OTEL_METRICS_INCLUDE_REPOSITORY".into(), "false".into()),
        ("OTEL_RESOURCE_INCLUDE_HOST".into(), "0".into()),
        ("OTEL_LOG_MANAGED_SETTINGS".into(), "1".into()),
    ];
    for flag in OTEL_CONTENT_FLAGS {
        v.push(((*flag).into(), "0".into()));
    }
    v
}

/// Which config folders the child gets (brief 5.1).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ProfileEnv {
    /// The adopted default login: `CLAUDE_CONFIG_DIR` stays unset (setting it to the
    /// default path is not equivalent, because `.claude.json` would move).
    Default { tmp_dir: Option<PathBuf> },
    /// A Monolith profile with its own `CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_TMPDIR`.
    Profile { config_dir: PathBuf, tmp_dir: PathBuf },
}

impl ProfileEnv {
    /// The folders of `profile` (its `home_dir`, or none for the default login).
    pub fn for_profile(paths: &Paths, profile: &Profile) -> ProfileEnv {
        let tmp_dir = paths.profile_tmp_dir(&profile.id);
        match &profile.home_dir {
            Some(config_dir) => ProfileEnv::Profile { config_dir: config_dir.clone(), tmp_dir },
            None => ProfileEnv::Default { tmp_dir: Some(tmp_dir) },
        }
    }

    pub fn config_dir(&self) -> Option<&Path> {
        match self {
            ProfileEnv::Default { .. } => None,
            ProfileEnv::Profile { config_dir, .. } => Some(config_dir),
        }
    }
}

/// The loopback bridge of one session (brief §9.3). The token value is only copied into
/// the child environment.
#[derive(Debug)]
pub struct BridgeEnv<'a> {
    pub port: u16,
    pub token: &'a SecretToken,
}

/// OTEL export to Monolith's receiver (brief A.6), only where policy allows it.
#[derive(Debug)]
pub struct OtelEnv<'a> {
    pub port: u16,
    pub token: &'a SecretToken,
}

/// Everything [`build`] adds on top of the cleaned base. `Debug` prints names only.
pub struct ChildEnvSpec<'a> {
    pub profile: ProfileEnv,
    /// `TERM_PROGRAM_VERSION` (Monolith's version).
    pub term_program_version: String,
    pub bridge: Option<BridgeEnv<'a>>,
    pub otel: Option<OtelEnv<'a>>,
    /// Monolith's own fixed additions (`MONOLITH_*`, [`MONOLITH_ADDITIONS`]), e.g. the
    /// generated session's `CLAUDE_CODE_PLUGIN_DIR_WATCH=0`.
    pub additions: Vec<(String, String)>,
    /// The profile's user-edited allowlist (B.3), checked against [`USER_ALLOWLIST`].
    pub user_allowlist: Vec<(String, String)>,
    /// What the Git profile of the chat's folder changes (B.3), checked against
    /// [`TOOL_ENV_SET`] and [`TOOL_ENV_UNSET`].
    pub tool_env: ToolEnvChange,
}

impl fmt::Debug for ChildEnvSpec<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let names = |v: &[(String, String)]| v.iter().map(|(k, _)| k.clone()).collect::<Vec<_>>();
        f.debug_struct("ChildEnvSpec")
            .field("profile", &self.profile)
            .field("term_program_version", &self.term_program_version)
            .field("bridge", &self.bridge)
            .field("otel", &self.otel)
            .field("additions", &names(&self.additions))
            .field("user_allowlist", &names(&self.user_allowlist))
            .field("tool_env", &names(&self.tool_env.set))
            .finish()
    }
}

impl<'a> ChildEnvSpec<'a> {
    /// For utility invocations (`--version`, `auth status`, login): no bridge and no OTEL
    /// (B2 OTEL-64).
    pub fn utility(profile: ProfileEnv, term_program_version: impl Into<String>) -> ChildEnvSpec<'a> {
        ChildEnvSpec {
            profile,
            term_program_version: term_program_version.into(),
            bridge: None,
            otel: None,
            additions: Vec::new(),
            user_allowlist: Vec::new(),
            tool_env: ToolEnvChange::default(),
        }
    }

    /// A utility spec for `profile` with its allowlist (the exact launch environment
    /// minus the per-session bridge and OTEL variables).
    pub fn for_profile(paths: &Paths, profile: &Profile, term_program_version: impl Into<String>) -> ChildEnvSpec<'a> {
        let mut spec = ChildEnvSpec::utility(ProfileEnv::for_profile(paths, profile), term_program_version);
        spec.user_allowlist = profile.env_allowlist.clone();
        spec
    }
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum EnvError {
    #[error("{0} is not on the per-profile allowlist (Appendix B.3)")]
    NotAllowlisted(String),
    #[error("{0} is not a Monolith addition")]
    NotAnAddition(String),
    #[error("{0} is no variable of a Git profile (Appendix B.3)")]
    NotAToolVariable(String),
    #[error("{0} must never be set (Appendix B.4)")]
    NeverSet(String),
    #[error("invalid variable name {0:?}")]
    InvalidName(String),
    #[error("the value of {0} contains a NUL character")]
    InvalidValue(String),
    #[error("the child environment is not clean: {0}")]
    NotClean(String),
    #[error("the user's default environment is unavailable: {0}")]
    DefaultEnvironment(String),
}

/// One-time notices about what the user's environment held (names only).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct EnvNotices {
    /// Provider and credential variables Monolith does not pass to sessions (B.2).
    pub provider: Vec<String>,
    /// `DISABLE_AUTOUPDATER` was set and is not passed on (brief A.12).
    pub autoupdater: bool,
    /// Parent-session or IDE markers found in the user's default block.
    pub parent_markers: Vec<String>,
    /// Inherited names that change the CLI's behaviour (`IS_DEMO`, `DISABLE_LOGIN_COMMAND`, `CI`).
    pub inherited: Vec<String>,
    /// `NODE_TLS_REJECT_UNAUTHORIZED=0` is inherited (B2 ENV-59).
    pub tls_verification_off: bool,
}

/// A complete child environment. `Debug` prints names only.
#[derive(Clone, PartialEq, Eq)]
pub struct ChildEnv {
    pairs: Vec<(String, String)>,
    removed: Vec<String>,
    added_by_user: Vec<String>,
    additions: Vec<String>,
    inherited_config_dir: Option<PathBuf>,
    notices: EnvNotices,
}

impl fmt::Debug for ChildEnv {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ChildEnv").field("names", &self.names()).field("removed", &self.removed).finish()
    }
}

impl ChildEnv {
    /// Variable names in insertion order.
    pub fn names(&self) -> Vec<&str> {
        self.pairs.iter().map(|(k, _)| k.as_str()).collect()
    }

    /// The pairs for the spawner (the complete environment; nothing is inherited).
    pub fn pairs(&self) -> &[(String, String)] {
        &self.pairs
    }

    pub fn into_pairs(self) -> Vec<(String, String)> {
        self.pairs
    }

    /// Case-insensitive lookup (Windows semantics).
    pub fn get(&self, name: &str) -> Option<&str> {
        self.pairs.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }

    pub fn contains(&self, name: &str) -> bool {
        self.get(name).is_some()
    }

    /// Names removed from the base environment, sorted.
    pub fn removed(&self) -> &[String] {
        &self.removed
    }

    /// Removed provider and credential variables to tell the user about once (B.2).
    pub fn provider_notice(&self) -> Vec<String> {
        self.notices.provider.clone()
    }

    pub fn notices(&self) -> &EnvNotices {
        &self.notices
    }

    /// A `CLAUDE_CONFIG_DIR` persisted in the user's environment (stripped by B.2). The
    /// default-profile offer uses it as the existing login's folder (B2 ENV-90).
    pub fn inherited_config_dir(&self) -> Option<&Path> {
        self.inherited_config_dir.as_deref()
    }

    /// The `CREATE_UNICODE_ENVIRONMENT` block for spawners that call CreateProcessW.
    pub fn environment_block(&self) -> Result<Vec<u16>, EnvError> {
        crate::platform::environment_block(&self.pairs).map_err(EnvError::NotClean)
    }

    /// Checks every Appendix B rule on the finished environment.
    pub fn assert_clean(&self) -> Result<(), EnvError> {
        let mut seen = HashSet::new();
        for (name, value) in &self.pairs {
            let up = upper(name);
            if !seen.insert(up.clone()) {
                return Err(EnvError::NotClean(format!("{name} appears twice")));
            }
            validate_entry(name, value)?;
            if is_never_set(&up) {
                return Err(EnvError::NotClean(format!("{name} must never be set")));
            }
            if PARENT_MARKERS.contains(&up.as_str()) || REMOVE_NAMES.contains(&up.as_str()) {
                return Err(EnvError::NotClean(format!("{name} is a removed marker")));
            }
            if up.starts_with("OTEL_") && !is_monolith_otel(&up) {
                return Err(EnvError::NotClean(format!("{name} is not a Monolith OTEL variable")));
            }
            if OTEL_CONTENT_FLAGS.contains(&up.as_str()) && value != "0" {
                return Err(EnvError::NotClean(format!("{name} must be \"0\"")));
            }
            if up.starts_with("TERM_PROGRAM") && up != "TERM_PROGRAM" && up != "TERM_PROGRAM_VERSION" {
                return Err(EnvError::NotClean(format!("{name} is another terminal's marker")));
            }
            if up.starts_with("CLAUDE_") && !self.claude_name_allowed(&up) {
                return Err(EnvError::NotClean(format!("{name} was not set by Monolith")));
            }
        }
        if self.get("TERM_PROGRAM") != Some(TERM_PROGRAM_VALUE) {
            return Err(EnvError::NotClean("TERM_PROGRAM must be Monolith (hard constraint 3)".into()));
        }
        Ok(())
    }

    fn claude_name_allowed(&self, up: &str) -> bool {
        MONOLITH_SET.contains(&up)
            || KEEP_FROM_BASE.contains(&up)
            || up == "CLAUDE_CODE_ENABLE_TELEMETRY"
            || self.added_by_user.iter().any(|n| n == up)
            || self.additions.iter().any(|n| n == up)
    }

    fn set(&mut self, name: &str, value: String) {
        if let Some(slot) = self.pairs.iter_mut().find(|(k, _)| k.eq_ignore_ascii_case(name)) {
            slot.0 = name.to_string();
            slot.1 = value;
        } else {
            self.pairs.push((name.to_string(), value));
        }
    }
}

fn is_monolith_otel(up: &str) -> bool {
    up == ENV_OTLP_HEADERS || otel_vars(0).iter().any(|(k, _)| k == up)
}

fn validate_entry(name: &str, value: &str) -> Result<(), EnvError> {
    if name.is_empty() || name.contains('=') || name.contains('\0') || name.trim() != name {
        return Err(EnvError::InvalidName(name.to_string()));
    }
    if value.contains('\0') {
        return Err(EnvError::InvalidValue(name.to_string()));
    }
    Ok(())
}

/// Builds the child environment from `base` (the user's default block) and `spec`,
/// applying every Appendix B rule, then runs [`ChildEnv::assert_clean`]. Never reads this
/// process's environment.
pub fn build(base: &[(String, String)], spec: &ChildEnvSpec<'_>) -> Result<ChildEnv, EnvError> {
    let mut env = ChildEnv {
        pairs: Vec::with_capacity(base.len() + 16),
        removed: Vec::new(),
        added_by_user: Vec::new(),
        additions: Vec::new(),
        inherited_config_dir: None,
        notices: EnvNotices::default(),
    };
    let mut seen = HashSet::new();
    for (name, value) in base {
        // Per-drive cwd entries (`=C:`) and malformed names never reach the child.
        if name.is_empty() || name.starts_with('=') || validate_entry(name, value).is_err() {
            continue;
        }
        let up = upper(name);
        if !seen.insert(up.clone()) {
            continue;
        }
        if up == "CLAUDE_CONFIG_DIR" && !value.is_empty() {
            env.inherited_config_dir = Some(PathBuf::from(value));
        }
        if PARENT_MARKERS.contains(&up.as_str()) {
            env.notices.parent_markers.push(name.clone());
        }
        // Monolith's own variables are set from the spec, never inherited (a stale
        // MONOLITH_BRIDGE_TOKEN from a parent must not reach a session).
        if is_removed_from_base(name) || up.starts_with("MONOLITH_") {
            if is_provider_or_credential(name) {
                env.notices.provider.push(name.clone());
            }
            if up == "DISABLE_AUTOUPDATER" {
                env.notices.autoupdater = true;
            }
            env.removed.push(name.clone());
            continue;
        }
        if INHERITED_WARNING_NAMES.contains(&up.as_str()) {
            env.notices.inherited.push(name.clone());
        }
        if up == "NODE_TLS_REJECT_UNAUTHORIZED" && value.trim() == "0" {
            env.notices.tls_verification_off = true;
        }
        env.pairs.push((name.clone(), value.clone()));
    }
    env.removed.sort();
    env.notices.provider.sort();
    env.notices.parent_markers.sort();

    match &spec.profile {
        ProfileEnv::Default { tmp_dir } => {
            if let Some(tmp) = tmp_dir {
                env.set("CLAUDE_CODE_TMPDIR", path_value(tmp)?);
            }
        }
        ProfileEnv::Profile { config_dir, tmp_dir } => {
            env.set("CLAUDE_CONFIG_DIR", path_value(config_dir)?);
            env.set("CLAUDE_CODE_TMPDIR", path_value(tmp_dir)?);
        }
    }
    env.set("TERM", "xterm-256color".into());
    env.set("COLORTERM", "truecolor".into());
    env.set("TERM_PROGRAM", TERM_PROGRAM_VALUE.into());
    validate_entry("TERM_PROGRAM_VERSION", &spec.term_program_version)?;
    env.set("TERM_PROGRAM_VERSION", spec.term_program_version.clone());

    if let Some(bridge) = &spec.bridge {
        let token = bridge.token.expose();
        validate_entry(ENV_BRIDGE_TOKEN, token)?;
        env.set(ENV_BRIDGE_TOKEN, token.to_string());
        env.set(ENV_BRIDGE_PORT, bridge.port.to_string());
    }
    if let Some(otel) = &spec.otel {
        // ENABLE_BETA_TRACING_DETAILED is pinned to "0" in the settings env only; the
        // process env never carries it (B2 OTEL-24).
        for (k, v) in otel_vars(otel.port).into_iter().filter(|(k, _)| !REMOVE_NAMES.contains(&k.as_str())) {
            env.set(&k, v);
        }
        let token = otel.token.expose();
        validate_entry(ENV_OTLP_HEADERS, token)?;
        env.set(ENV_OTLP_HEADERS, format!("Authorization=Bearer {token}"));
    }
    for (name, value) in &spec.additions {
        validate_entry(name, value)?;
        if is_never_set(name) {
            return Err(EnvError::NeverSet(name.clone()));
        }
        if !is_monolith_addition(name) {
            return Err(EnvError::NotAnAddition(name.clone()));
        }
        env.additions.push(upper(name));
        env.set(&upper(name), value.clone());
    }
    for (name, value) in &spec.user_allowlist {
        validate_entry(name, value)?;
        if is_never_set(name) {
            return Err(EnvError::NeverSet(name.clone()));
        }
        if !is_user_allowlisted(name) {
            return Err(EnvError::NotAllowlisted(name.clone()));
        }
        env.added_by_user.push(upper(name));
        env.set(&upper(name), value.clone());
    }
    for name in &spec.tool_env.unset {
        if !TOOL_ENV_UNSET.contains(&name.as_str()) {
            return Err(EnvError::NotAToolVariable(name.clone()));
        }
        let before = env.pairs.len();
        env.pairs.retain(|(k, _)| !k.eq_ignore_ascii_case(name));
        if env.pairs.len() < before {
            env.removed.push(name.clone());
        }
    }
    for (name, value) in &spec.tool_env.set {
        validate_entry(name, value)?;
        if !TOOL_ENV_SET.contains(&name.as_str()) {
            return Err(EnvError::NotAToolVariable(name.clone()));
        }
        env.set(name, value.clone());
    }
    env.assert_clean()?;
    Ok(env)
}

fn path_value(path: &Path) -> Result<String, EnvError> {
    path.to_str()
        .map(str::to_string)
        .ok_or_else(|| EnvError::InvalidValue(format!("a non-Unicode path {}", path.display())))
}

/// Names in Monolith's own environment that show it was started inside Claude Code or
/// an IDE terminal; the shell logs a warning at startup (B.7). `CLAUDE_CODE_CHILD_SESSION`
/// means started inside Claude Code, `CLAUDECODE` alone may mean an IDE terminal.
pub fn own_process_markers(own_env: &[(String, String)]) -> Vec<String> {
    let mut found: Vec<String> = own_env
        .iter()
        .map(|(k, _)| upper(k))
        .filter(|k| k == "CLAUDECODE" || k == "CLAUDE_CODE_CHILD_SESSION")
        .collect();
    found.sort();
    found.dedup();
    found
}

/// Splits a `CREATE_UNICODE_ENVIRONMENT` block (`NAME=VALUE\0...\0\0`) into pairs. The
/// first `=` after position 0 separates name and value, so `=C:=C:\x` keeps its name.
pub fn parse_environment_block(block: &[u16]) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for entry in block.split(|&c| c == 0) {
        if entry.is_empty() {
            break;
        }
        let text = String::from_utf16_lossy(entry);
        let split = text.char_indices().skip(1).find(|(_, c)| *c == '=').map(|(i, _)| i);
        if let Some(i) = split {
            out.push((text[..i].to_string(), text[i + 1..].to_string()));
        }
    }
    out
}

/// The user's default environment block: `CreateEnvironmentBlock` for the current user
/// token with `bInherit = FALSE`, i.e. what a fresh Explorer-launched process gets (B.1).
#[cfg(windows)]
pub fn user_default_environment() -> Result<Vec<(String, String)>, EnvError> {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::Security::{TOKEN_DUPLICATE, TOKEN_QUERY};
    use windows::Win32::System::Environment::{CreateEnvironmentBlock, DestroyEnvironmentBlock};
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    const MAX_UNITS: usize = 16 << 20;
    let mut token = HANDLE::default();
    // SAFETY: the pseudo handle from GetCurrentProcess needs no closing; `token` receives
    // a new handle that is closed below.
    unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY | TOKEN_DUPLICATE, &mut token) }
        .map_err(|e| EnvError::DefaultEnvironment(e.to_string()))?;
    let mut block: *mut core::ffi::c_void = std::ptr::null_mut();
    // SAFETY: `block` receives a block owned by userenv and freed with DestroyEnvironmentBlock.
    let created = unsafe { CreateEnvironmentBlock(&mut block, Some(token), false) };
    // SAFETY: `token` is a valid handle opened above.
    unsafe {
        let _ = CloseHandle(token);
    }
    created.map_err(|e| EnvError::DefaultEnvironment(e.to_string()))?;
    if block.is_null() {
        return Err(EnvError::DefaultEnvironment("CreateEnvironmentBlock returned no block".into()));
    }
    let units = block as *const u16;
    // SAFETY: the block is a sequence of NUL-terminated UTF-16 strings ending with an empty
    // string; the walk stops at that terminator (or a generous cap).
    let pairs = unsafe {
        let mut len = 0usize;
        loop {
            if len >= MAX_UNITS || *units.add(len) == 0 {
                break;
            }
            while len < MAX_UNITS && *units.add(len) != 0 {
                len += 1;
            }
            len += 1;
        }
        parse_environment_block(std::slice::from_raw_parts(units, len))
    };
    // SAFETY: `block` came from CreateEnvironmentBlock and is not used afterwards.
    unsafe {
        let _ = DestroyEnvironmentBlock(block);
    }
    Ok(pairs)
}

#[cfg(not(windows))]
pub fn user_default_environment() -> Result<Vec<(String, String)>, EnvError> {
    Err(EnvError::DefaultEnvironment("only implemented on Windows".into()))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    fn profile_env() -> ProfileEnv {
        ProfileEnv::Profile {
            config_dir: PathBuf::from(r"D:\dh\profiles\ab12cd34\claude"),
            tmp_dir: PathBuf::from(r"D:\dh\profiles\ab12cd34\tmp"),
        }
    }

    /// Appendix B.7: a poisoned parent environment produces exactly the expected child.
    #[test]
    fn a_git_profile_changes_two_variables_and_takes_four_away() {
        let base = pairs(&[
            ("Path", r"C:\bin"),
            ("git_author_name", "Env"),
            ("GIT_AUTHOR_EMAIL", "env@example.invalid"),
            ("GIT_COMMITTER_EMAIL", "env@example.invalid"),
            ("GIT_EDITOR", "vim"),
            ("GH_CONFIG_DIR", r"C:\Users\u\gh"),
            ("GH_TOKEN", "the users own"),
        ]);
        let mut spec = ChildEnvSpec::utility(ProfileEnv::Default { tmp_dir: None }, "1");
        // Nobody's folder: the user's block as it is.
        let plain = build(&base, &spec).unwrap();
        assert_eq!(plain.get("GIT_AUTHOR_NAME"), Some("Env"));
        assert_eq!(plain.get("GH_CONFIG_DIR"), Some(r"C:\Users\u\gh"));
        assert!(!plain.contains("GLAB_CONFIG_DIR"));
        spec.tool_env = ToolEnvChange {
            set: pairs(&[("GH_CONFIG_DIR", r"D:\mono\git\ab12\gh"), ("GLAB_CONFIG_DIR", r"D:\mono\git\ab12\glab")]),
            unset: TOOL_ENV_UNSET.iter().map(|n| (*n).to_string()).collect(),
        };
        let env = build(&base, &spec).unwrap();
        let expected = pairs(&[
            ("Path", r"C:\bin"),
            ("GIT_EDITOR", "vim"),
            ("GH_CONFIG_DIR", r"D:\mono\git\ab12\gh"),
            ("GH_TOKEN", "the users own"),
            ("TERM", "xterm-256color"),
            ("COLORTERM", "truecolor"),
            ("TERM_PROGRAM", "Monolith"),
            ("TERM_PROGRAM_VERSION", "1"),
            ("GLAB_CONFIG_DIR", r"D:\mono\git\ab12\glab"),
        ]);
        assert_eq!(env.pairs(), expected.as_slice());
        assert!(env.removed().contains(&"GIT_AUTHOR_NAME".to_string()));
        assert!(!format!("{spec:?}").contains("mono"), "names only");
        // Nothing else, whoever asks.
        for name in ["GIT_CONFIG_COUNT", "GH_TOKEN", "GITLAB_TOKEN", "HTTPS_PROXY", "gh_config_dir", "PATH"] {
            let set = ToolEnvChange { set: pairs(&[(name, "x")]), unset: vec![] };
            spec.tool_env = set;
            assert!(matches!(build(&base, &spec), Err(EnvError::NotAToolVariable(_))), "{name}");
            spec.tool_env = ToolEnvChange { set: vec![], unset: vec![name.to_string()] };
            assert!(matches!(build(&base, &spec), Err(EnvError::NotAToolVariable(_))), "{name}");
        }
    }

    #[test]
    fn poisoned_parent_environment_gives_the_exact_child() {
        let base = pairs(&[
            ("Path", r"C:\Windows\system32;C:\Users\u\.local\bin"),
            ("SystemRoot", r"C:\Windows"),
            ("USERPROFILE", r"C:\Users\u"),
            ("APPDATA", r"C:\Users\u\AppData\Roaming"),
            ("LOCALAPPDATA", r"C:\Users\u\AppData\Local"),
            ("TEMP", r"C:\Users\u\AppData\Local\Temp"),
            ("HTTPS_PROXY", "http://proxy.example:8080"),
            ("IS_DEMO", "0"),
            ("=C:", r"C:\work"),
            // The poison (first-party values).
            ("CLAUDECODE", "1"),
            ("CLAUDE_CODE_ENTRYPOINT", "cli"),
            ("CLAUDE_CODE_CHILD_SESSION", "1"),
            ("VSCODE_PID", "4242"),
            ("TERM_PROGRAM", "vscode"),
            ("TERM_PROGRAM_VERSION", "1.99.0"),
            ("ANTHROPIC_API_KEY", "sk-ant-api03-poison"),
            ("ANTHROPIC_BASE_URL", "http://127.0.0.1:9999"),
            ("CLAUDE_CODE_OAUTH_TOKEN", "sk-ant-oat01-poison"),
            ("CCR_SESSION_ACCOUNT_EMAIL", "someone@example.com"),
            ("TRACEPARENT", "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"),
            ("DISABLE_AUTOUPDATER", "1"),
            ("OTEL_LOG_USER_PROMPTS", "1"),
            ("CLAUDE_AGENT_SDK_CLIENT_APP", "other-app/1.0"),
            ("CLAUDE_CODE_SIMPLE", "1"),
            ("CLAUDE_CODE_SAFE_MODE", "1"),
            ("CLAUDE_CODE_SESSION_ACCESS_TOKEN", "sk-ant-cc-poison"),
            ("CLAUDE_CODE_EMIT_STARTUP_TIMING", "1"),
            ("WT_SESSION", "guid"),
            ("BETA_TRACING_ENDPOINT", "https://collector.example"),
            ("CLAUDE_CONFIG_DIR", r"C:\Users\u\.claude-work"),
            ("CLAUDE_CODE_SKIP_PROMPT_HISTORY", "1"),
            ("MONOLITH_BRIDGE_TOKEN", "stale-token-from-a-parent"),
            // A parent's value for a structured chat's own switch never passes through.
            ("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS", "0"),
            // D7 (3): an exported task-tools opt-in is stripped too; only the profile's
            // "Show Claude's checklist" switch sets it, in the `--settings` env (plugin.rs
            // `CHECKLIST_ENV`), never in the process env (amendments HOOK-89).
            ("CLAUDE_CODE_ENABLE_TODO_TOOLS", "1"),
        ]);
        let hook = SecretToken::new("a".repeat(64));
        let otlp = SecretToken::new("b".repeat(64));
        let spec = ChildEnvSpec {
            profile: profile_env(),
            term_program_version: "0.1.0".into(),
            bridge: Some(BridgeEnv { port: 4242, token: &hook }),
            otel: Some(OtelEnv { port: 4242, token: &otlp }),
            // A structured chat's additions (structured::spawn): the generated session's
            // watch switch, then STRUCTURED_ADDITIONS (D7 (1) adds the session-state events).
            additions: [pairs(&[("CLAUDE_CODE_PLUGIN_DIR_WATCH", "0")]), pairs(STRUCTURED_ADDITIONS)].concat(),
            user_allowlist: pairs(&[("CLAUDE_CODE_GIT_BASH_PATH", r"C:\Program Files\Git\bin\bash.exe")]),
            tool_env: ToolEnvChange::default(),
        };
        let env = build(&base, &spec).unwrap();

        let mut expected: Vec<(String, String)> = pairs(&[
            ("Path", r"C:\Windows\system32;C:\Users\u\.local\bin"),
            ("SystemRoot", r"C:\Windows"),
            ("USERPROFILE", r"C:\Users\u"),
            ("APPDATA", r"C:\Users\u\AppData\Roaming"),
            ("LOCALAPPDATA", r"C:\Users\u\AppData\Local"),
            ("TEMP", r"C:\Users\u\AppData\Local\Temp"),
            ("HTTPS_PROXY", "http://proxy.example:8080"),
            ("IS_DEMO", "0"),
            ("CLAUDE_CODE_SKIP_PROMPT_HISTORY", "1"),
            ("CLAUDE_CONFIG_DIR", r"D:\dh\profiles\ab12cd34\claude"),
            ("CLAUDE_CODE_TMPDIR", r"D:\dh\profiles\ab12cd34\tmp"),
            ("TERM", "xterm-256color"),
            ("COLORTERM", "truecolor"),
            ("TERM_PROGRAM", "Monolith"),
            ("TERM_PROGRAM_VERSION", "0.1.0"),
            ("MONOLITH_BRIDGE_TOKEN", &"a".repeat(64)),
            ("MONOLITH_BRIDGE_PORT", "4242"),
        ]);
        expected.extend(otel_vars(4242).into_iter().filter(|(k, _)| k != "ENABLE_BETA_TRACING_DETAILED"));
        expected.push(("OTEL_EXPORTER_OTLP_HEADERS".into(), format!("Authorization=Bearer {}", "b".repeat(64))));
        expected.push(("CLAUDE_CODE_PLUGIN_DIR_WATCH".into(), "0".into()));
        expected.push(("CLAUDE_CODE_STARTUP_FAILURE_RESULTS".into(), "1".into()));
        expected.push(("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS".into(), "1".into()));
        expected.push(("CLAUDE_CODE_GIT_BASH_PATH".into(), r"C:\Program Files\Git\bin\bash.exe".into()));
        assert_eq!(env.pairs(), expected.as_slice());
        assert_eq!(
            STRUCTURED_ADDITIONS,
            [("CLAUDE_CODE_STARTUP_FAILURE_RESULTS", "1"), ("CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS", "1")],
            "each D7 item is added here, one at a time"
        );
        assert!(STRUCTURED_ADDITIONS.iter().all(|(k, _)| is_monolith_addition(k)));
        // D7 (3) is no process-env addition: the checklist switch lives in the settings env.
        assert!(!env.contains("CLAUDE_CODE_ENABLE_TODO_TOOLS"));
        assert!(!is_monolith_addition("CLAUDE_CODE_ENABLE_TODO_TOOLS"));
        assert!(env.removed().contains(&"CLAUDE_CODE_ENABLE_TODO_TOOLS".to_string()));

        // No HOME is ever added; the OS directory variables pass through unchanged.
        assert!(!env.contains("HOME"));
        assert_eq!(env.get("userprofile"), Some(r"C:\Users\u"));
        assert_eq!(env.get("OTEL_LOG_USER_PROMPTS"), Some("0"));
        assert_eq!(
            env.provider_notice(),
            vec![
                "ANTHROPIC_API_KEY".to_string(),
                "ANTHROPIC_BASE_URL".into(),
                "CLAUDE_AGENT_SDK_CLIENT_APP".into(),
                "CLAUDE_CODE_OAUTH_TOKEN".into(),
                "CLAUDE_CODE_SESSION_ACCESS_TOKEN".into(),
            ]
        );
        assert!(env.notices().autoupdater);
        assert_eq!(env.notices().inherited, vec!["IS_DEMO".to_string()]);
        assert_eq!(
            env.notices().parent_markers,
            vec!["CLAUDECODE".to_string(), "CLAUDE_CODE_CHILD_SESSION".into(), "WT_SESSION".into()]
        );
        assert_eq!(env.inherited_config_dir(), Some(Path::new(r"C:\Users\u\.claude-work")));
        assert!(env.removed().contains(&"CCR_SESSION_ACCOUNT_EMAIL".to_string()));
        assert!(env.removed().contains(&"TRACEPARENT".to_string()));
        env.assert_clean().unwrap();
    }

    #[test]
    fn debug_never_prints_values() {
        let token = SecretToken::new("c".repeat(64));
        let mut spec = ChildEnvSpec::utility(profile_env(), "0.1.0");
        spec.bridge = Some(BridgeEnv { port: 1, token: &token });
        let env = build(&pairs(&[("SECRETISH", "hunter2")]), &spec).unwrap();
        let text = format!("{env:?} {spec:?}");
        assert!(text.contains("MONOLITH_BRIDGE_TOKEN"));
        assert!(!text.contains(&"c".repeat(64)));
        assert!(!text.contains("hunter2"));
    }

    #[test]
    fn default_profile_leaves_the_config_dir_unset() {
        let spec = ChildEnvSpec::utility(
            ProfileEnv::Default { tmp_dir: Some(PathBuf::from(r"D:\dh\profiles\default\tmp")) },
            "1",
        );
        let env = build(&pairs(&[("CLAUDE_CONFIG_DIR", r"C:\x")]), &spec).unwrap();
        assert!(!env.contains("CLAUDE_CONFIG_DIR"));
        assert_eq!(env.get("CLAUDE_CODE_TMPDIR"), Some(r"D:\dh\profiles\default\tmp"));
        assert!(!env.contains("MONOLITH_BRIDGE_TOKEN"));
        assert!(!env.names().iter().any(|n| n.starts_with("OTEL_")));
    }

    #[test]
    fn allowlist_and_additions_are_enforced() {
        let mut spec = ChildEnvSpec::utility(profile_env(), "1");
        for bad in [
            "ANTHROPIC_API_KEY",
            "CLAUDE_CODE_SIMPLE",
            "HOME",
            "CLAUDE_AGENT_SDK_CLIENT_APP",
            "USERPROFILE",
            "CLAUDE_CONFIG_DIR",
        ] {
            spec.user_allowlist = pairs(&[(bad, "x")]);
            assert!(build(&[], &spec).is_err(), "{bad} must be refused");
        }
        spec.user_allowlist = pairs(&[("claude_code_no_flicker", "1")]);
        assert_eq!(build(&[], &spec).unwrap().get("CLAUDE_CODE_NO_FLICKER"), Some("1"));
        spec.user_allowlist.clear();
        spec.additions = pairs(&[("CLAUDE_CODE_ENTRYPOINT", "cli")]);
        assert_eq!(build(&[], &spec), Err(EnvError::NeverSet("CLAUDE_CODE_ENTRYPOINT".into())));
        spec.additions = pairs(&[("PATH", "x")]);
        assert_eq!(build(&[], &spec), Err(EnvError::NotAnAddition("PATH".into())));
        spec.additions = pairs(&[("MONOLITH_SESSION", "s1")]);
        assert!(build(&[], &spec).unwrap().contains("MONOLITH_SESSION"));
    }

    #[test]
    fn assert_clean_catches_leaks() {
        let spec = ChildEnvSpec::utility(profile_env(), "1");
        let mut env = build(&[], &spec).unwrap();
        env.assert_clean().unwrap();
        for (name, value) in [
            ("CLAUDECODE", "1"),
            ("ANTHROPIC_CUSTOM_HEADERS", "x"),
            ("OTEL_LOG_TOOL_CONTENT", "1"),
            ("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "http://x"),
            ("CLAUDE_CODE_DEBUG", "1"),
            ("TERM_PROGRAM_BUILD", "x"),
        ] {
            let mut leaked = env.clone();
            leaked.pairs.push((name.into(), value.into()));
            assert!(leaked.assert_clean().is_err(), "{name} must be caught");
        }
        env.set("TERM_PROGRAM", "vscode".into());
        assert!(env.assert_clean().is_err());
    }

    #[test]
    fn environment_blocks_round_trip() {
        let block: Vec<u16> = "=C:=C:\\x\0Path=C:\\a;C:\\b\0EMPTY=\0\0".encode_utf16().collect();
        assert_eq!(parse_environment_block(&block), pairs(&[("=C:", "C:\\x"), ("Path", "C:\\a;C:\\b"), ("EMPTY", "")]));
        let spec = ChildEnvSpec::utility(profile_env(), "1");
        let env = build(&parse_environment_block(&block), &spec).unwrap();
        assert!(!env.names().contains(&"=C:"));
        let raw = env.environment_block().unwrap();
        let back = parse_environment_block(&raw);
        assert_eq!(back.len(), env.pairs().len());
    }

    #[test]
    fn own_markers_are_reported() {
        assert_eq!(
            own_process_markers(&pairs(&[("ClaudeCode", "1"), ("PATH", "x"), ("CLAUDE_CODE_CHILD_SESSION", "1")])),
            vec!["CLAUDECODE".to_string(), "CLAUDE_CODE_CHILD_SESSION".into()]
        );
    }

    #[cfg(windows)]
    #[test]
    fn the_user_default_environment_is_readable() {
        let base = user_default_environment().unwrap();
        assert!(base.iter().any(|(k, _)| k.eq_ignore_ascii_case("SystemRoot")));
        let env = build(&base, &ChildEnvSpec::utility(profile_env(), "1")).unwrap();
        env.assert_clean().unwrap();
    }
}
