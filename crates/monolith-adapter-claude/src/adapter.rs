//! [`ClaudeAdapter`]: the Claude Code implementation of [`AgentAdapter`] (brief §4.2, §5,
//! §6.3, §6.5, §9; ADR 0004, ADR 0008). Chats use the structured transport
//! ([`crate::structured`], `ClaudeAdapter::open_chat`); the PTY transport
//! ([`ClaudeAdapter::launch`]) stays for the sign-in console and later opt-in use. Both
//! share the launch steps below ([`ClaudeAdapter::prepare`]).
//!
//! Start and resume follow brief §5.3, §6.5 and §9, corrected by B2:
//!
//! 1. the app-wide bridge must be running;
//! 2. the installation is resolved to an absolute `claude.exe` and re-checked against the
//!    version gate on every launch (A.12); the managed policy is read again
//!    ([`crate::policy`]) and a CLI outside a managed version range is refused;
//! 3. the session takes its launch locks: one process per conversation and the
//!    per-profile cap (§5.7), and the profile's CLI lock, held until the spawn so no
//!    `auth status` of the profile overlaps the launch (B2 CLN-19);
//! 4. the bridge registers the session (fresh tokens), the runtime folder is generated
//!    (plugin, mod, `--settings`, deny rules) and the Appendix B environment is built;
//! 5. `claude auth status` runs with exactly that environment and the session's cwd; the
//!    identity check and the pin comparison must pass, otherwise nothing is spawned;
//! 6. the CLI starts in a pseudo console (bundled ConPTY, inbox fallback with a warning)
//!    inside a kill-on-close job, with the project folder as cwd.
//!
//! A failure at any step undoes the earlier ones (tokens revoked, runtime folder removed,
//! locks released).

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use monolith_core::{
    AgentAdapter, AuthOwner, AuthStatus, BillingSurface, Capabilities, CommandSpec, CoreError, CredentialAccess, Event,
    EventKind, EventSource, ForkSession, InstallCandidate, Installation, LoginFlow, Paths, PolicyEffect, PolicyView,
    Profile, ProfileId, ProjectId, ProviderId, ProviderInfo, ProviderPolicy, ResumeSession, Session, SessionHandle,
    SessionId, SessionSummary, StartSession, ToolEnv, ToolEnvChange, TransportKind, Worktree,
};
use monolith_pty::{EventSink, PtyConfig, PtyEvent, PtySession};
use serde_json::json;
use tokio::sync::mpsc::unbounded_channel;

use crate::auth::{self, AuthError, IdentityMismatch};
use crate::console::{self, ConptyPreference, ConsoleInfo};
use crate::detect::{self, DetectError, Detector, GATE, Version};
use crate::env::{self, BridgeEnv, ChildEnv, ChildEnvSpec, EnvError, ProfileEnv};
use crate::hub::BridgeHub;
use crate::identity::{self, ObservedIdentity, PinMismatch};
use crate::locks::{CliHold, CliLocks, DEFAULT_PROFILE_CAP, LockError, SessionLocks};
use crate::plugin::{self, OwnAccount, PluginError, SessionPlan};
use crate::policy::{self, PolicyConfig, PolicyInputs};
use crate::profiles::ProfileError;
use crate::reports::{CliReport, CliReports};
use crate::runner::{CommandRunner, SystemRunner};
use crate::session::{self, ClaudeSession, Launched, SessionOptions, now};
use crate::vendor;

/// Where the base of every child environment comes from (Appendix B.1).
#[derive(Clone)]
pub enum BaseEnv {
    /// The user's default environment block (`CreateEnvironmentBlock`, `bInherit = FALSE`).
    UserDefault,
    /// A fixed block (tests: a clean, explicit environment with fake-claude's knobs).
    Fixed(Vec<(String, String)>),
}

impl std::fmt::Debug for BaseEnv {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            BaseEnv::UserDefault => f.write_str("UserDefault"),
            BaseEnv::Fixed(pairs) => {
                f.debug_tuple("Fixed").field(&pairs.iter().map(|(k, _)| k).collect::<Vec<_>>()).finish()
            }
        }
    }
}

/// Adapter configuration.
#[derive(Clone, Debug)]
pub struct AdapterConfig {
    pub paths: Paths,
    /// `TERM_PROGRAM_VERSION` (Monolith's version).
    pub monolith_version: String,
    /// The absolute path of the shipped `monolith-relay.exe` (exec-form SessionStart hook
    /// and statusline command).
    pub relay_exe: PathBuf,
    pub conpty: ConptyPreference,
    pub base_env: BaseEnv,
    /// Launch this executable instead of the detected install (tests and dev runs with
    /// fake-claude). The version gate still applies.
    pub exe_override: Option<PathBuf>,
    /// The launcher size floor ([`detect::MIN_EXE_BYTES`]); test configurations lower it.
    pub min_exe_bytes: u64,
    /// Running sessions per profile (brief §5.7).
    pub profile_cap: usize,
    /// The per-installation salt of the identity pins' e-mail hashes, or why it is not
    /// available (then every identity operation is refused: launches, "Check sign-in",
    /// default-login detection; nothing is pinned with another salt).
    pub identity_salt: Result<String, String>,
    pub session: SessionOptions,
    /// How long one `auth status` may run before Monolith stops waiting (never killed).
    pub auth_timeout: Duration,
    /// The managed-policy sources ([`crate::policy`]): none by default (tests); the app
    /// sets [`PolicyConfig::system`].
    pub policy: PolicyConfig,
}

impl AdapterConfig {
    pub fn new(paths: Paths, monolith_version: impl Into<String>, relay_exe: PathBuf, identity_salt: String) -> Self {
        AdapterConfig {
            paths,
            monolith_version: monolith_version.into(),
            relay_exe,
            conpty: ConptyPreference::beside_current_exe(),
            base_env: BaseEnv::UserDefault,
            exe_override: None,
            min_exe_bytes: detect::MIN_EXE_BYTES,
            profile_cap: DEFAULT_PROFILE_CAP,
            identity_salt: Ok(identity_salt),
            session: SessionOptions::default(),
            auth_timeout: auth::AUTH_STATUS_TIMEOUT,
            policy: PolicyConfig::none(),
        }
    }
}

/// Why something was refused or failed. [`AdapterError::code`] is stable for the UI.
#[derive(Debug, thiserror::Error)]
pub enum AdapterError {
    #[error("the bridge is not running ({0}); sessions cannot start")]
    BridgeUnavailable(String),
    #[error("no Claude Code installation at version {gate} or later was found")]
    NoInstallation { gate: String },
    #[error(transparent)]
    Install(#[from] DetectError),
    #[error("{0}")]
    Identity(#[from] IdentityMismatch),
    #[error("{0}")]
    IdentityChanged(#[from] PinMismatch),
    #[error("the profile is not signed in; sign in first")]
    NotSignedIn,
    #[error("identity checks are unavailable: {0}")]
    IdentityUnavailable(String),
    #[error("{0}")]
    LogoutRefused(String),
    #[error(transparent)]
    Auth(#[from] AuthError),
    #[error(transparent)]
    Locked(#[from] LockError),
    #[error("invalid request: {0}")]
    Invalid(String),
    #[error(transparent)]
    Env(#[from] EnvError),
    #[error(transparent)]
    Plugin(#[from] PluginError),
    #[error(transparent)]
    Profile(#[from] ProfileError),
    #[error("the terminal could not start: {0}")]
    Spawn(String),
    #[error("bridge: {0}")]
    Bridge(String),
    #[error("{0}")]
    Refused(String),
    #[error("this folder is not trusted for chats yet, or what it runs changed; review it and trust it first")]
    TrustRequired,
    #[error(
        "the project's settings set {0}, which would replace the subscription login; chats cannot run in this folder"
    )]
    ProjectCredentialHelper(String),
    #[error(
        "the organization's policy ({0}) allows a Claude Code version range the installed CLI is outside of; this account starts no chats until the CLI is in range"
    )]
    PolicyVersionBlocked(String),
    #[error("io: {0}")]
    Io(String),
    #[error(
        "Claude Code has no saved history of the conversation this chat continues in this account's folder (its retention may have deleted it)"
    )]
    NoTranscript,
    /// A library command refused before it ran (W4-06, [`crate::extcli`]; W4-07,
    /// [`crate::extmcp`]): `code` is one of `ownSetupConfirm`, `policyLocked`, `needsProject`,
    /// `commandNotShown`, `planNotShown`, `shareRequired`, `notRemovable`, or a server check's
    /// (`reservedName`, `literalSecret`, `mcpUrl`, …).
    #[error("{message}")]
    Library { code: &'static str, message: String },
}

impl AdapterError {
    pub fn code(&self) -> &'static str {
        match self {
            AdapterError::BridgeUnavailable(_) => "bridgeUnavailable",
            AdapterError::NoInstallation { .. } => "noInstallation",
            AdapterError::Install(DetectError::BelowGate { .. }) => "belowGate",
            AdapterError::Install(DetectError::Rejected { .. }) => "installRejected",
            AdapterError::Install(DetectError::Version { .. }) => "versionUnreadable",
            AdapterError::Identity(IdentityMismatch::NotLoggedIn) | AdapterError::NotSignedIn => "notSignedIn",
            AdapterError::Identity(_) => "identityMismatch",
            AdapterError::IdentityChanged(_) => "identityChanged",
            AdapterError::IdentityUnavailable(_) => "identityUnavailable",
            AdapterError::LogoutRefused(_) => "logoutRefused",
            AdapterError::Auth(AuthError::StillRunning(_)) => "authStillRunning",
            AdapterError::Auth(_) => "authFailed",
            AdapterError::Locked(LockError::ConversationOpen(_)) => "conversationOpen",
            AdapterError::Locked(LockError::ProfileCap { .. }) => "profileBusy",
            AdapterError::Invalid(_) => "invalid",
            AdapterError::Env(_) => "environment",
            AdapterError::Plugin(_) => "runtimeFiles",
            AdapterError::Profile(_) => "profileFiles",
            AdapterError::Spawn(_) => "spawnFailed",
            AdapterError::Bridge(_) => "bridge",
            AdapterError::Refused(_) => "refused",
            AdapterError::TrustRequired => "trustRequired",
            AdapterError::ProjectCredentialHelper(_) => "projectApiKeyHelper",
            AdapterError::PolicyVersionBlocked(_) => "policyVersionBlocked",
            AdapterError::Io(_) => "io",
            AdapterError::NoTranscript => "noTranscript",
            AdapterError::Library { code, .. } => code,
        }
    }

    /// For the vendor-neutral traits: `<code>: <message>` (see [`error_code`]).
    pub fn into_core(self) -> CoreError {
        let text = format!("{}: {self}", self.code());
        match self {
            AdapterError::Invalid(_) => CoreError::Invalid(text),
            AdapterError::Auth(_) | AdapterError::Install(DetectError::Version { .. }) => CoreError::Vendor(text),
            AdapterError::Io(_) | AdapterError::Spawn(_) | AdapterError::Profile(_) | AdapterError::Plugin(_) => {
                CoreError::Io(text)
            }
            _ => CoreError::Policy(text),
        }
    }
}

impl From<AdapterError> for CoreError {
    fn from(e: AdapterError) -> CoreError {
        e.into_core()
    }
}

/// The code of a `CoreError` produced by this adapter (`<code>: <message>`), if any.
pub fn error_code(e: &CoreError) -> Option<&str> {
    let text = match e {
        CoreError::Invalid(t)
        | CoreError::NotFound(t)
        | CoreError::Policy(t)
        | CoreError::Unsupported(t)
        | CoreError::Vendor(t)
        | CoreError::Io(t) => t.as_str(),
    };
    let (code, _) = text.split_once(": ")?;
    (!code.is_empty() && code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b':')).then_some(code)
}

fn join<T>(r: Result<T, tokio::task::JoinError>) -> Result<T, AdapterError> {
    r.map_err(|e| AdapterError::Io(format!("background task failed: {e}")))
}

/// The CLI a launch uses.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResolvedCli {
    pub exe: PathBuf,
    pub version: Version,
}

/// What `cli_status` reports for Settings and the status bar.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CliStatus {
    pub installation: Installation,
    /// The executable sessions start (absolute), if one passes the gate.
    pub selected: Option<PathBuf>,
    pub version: Option<String>,
    pub gate: String,
    pub meets_gate: bool,
    /// Why no install is usable.
    pub problem: Option<String>,
    /// An executable override is active (tests, dev runs with fake-claude).
    pub override_active: bool,
}

/// A launch: a new conversation, or `resume` = the vendor conversation to continue, or
/// `fork` = the parent conversation a branch's first launch forks into the chat's own
/// (W3-12; [`fork_args`]).
#[derive(Clone, Debug)]
pub struct LaunchRequest {
    pub start: StartSession,
    pub resume: Option<String>,
    /// The parent's conversation id (`--resume <fork> --fork-session --session-id <own>`):
    /// the session's own stored fork origin must name it ([`ClaudeAdapter::check_fork_source`]).
    pub fork: Option<String>,
}

/// A terminal process that is not a session (the login terminal).
pub struct TerminalProcess {
    pub pty: PtySession,
    pub console: ConsoleInfo,
}

/// The Claude Code adapter.
pub struct ClaudeAdapter {
    pub(crate) config: AdapterConfig,
    pub(crate) runner: Arc<dyn CommandRunner>,
    pub(crate) detector: Arc<Detector<Arc<dyn CommandRunner>>>,
    hub: Option<Arc<BridgeHub>>,
    hub_error: String,
    locks: Arc<SessionLocks>,
    pub(crate) cli_locks: Arc<CliLocks>,
    /// Each profile's last reported CLI version and capabilities ([`crate::reports`]).
    pub(crate) cli_reports: CliReports,
    /// The "Show thinking summaries" setting (default on; [`thinking_display_args`]).
    thinking_summaries: AtomicBool,
    /// The profiles whose "Show Claude's checklist" switch is on (D7 (3), L17; off by
    /// default): their structured launches carry [`plugin::CHECKLIST_ENV`] in the settings
    /// env. Read at every launch, so a change applies from the next start.
    checklist: std::sync::Mutex<std::collections::HashSet<ProfileId>>,
    /// The marketplace-declared commands the UI was given to show (W4-06).
    pub(crate) ext_shown: crate::extcli::Shown,
    /// The latest MCP plan shown per account (W4-07, [`crate::extmcp`]).
    pub(crate) mcp_shown: crate::extmcp::ShownPlans,
    /// What a folder's Git profile changes in a chat's environment (docs/design/redesign/
    /// git-profiles.md 6.14); asked at every launch.
    tool_env: std::sync::RwLock<Option<Arc<dyn ToolEnv>>>,
}

impl std::fmt::Debug for ClaudeAdapter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ClaudeAdapter").field("config", &self.config).field("hub", &self.hub).finish()
    }
}

impl ClaudeAdapter {
    /// `hub` is the running bridge, or why it could not start (sessions then refuse).
    pub fn new(config: AdapterConfig, hub: Result<Arc<BridgeHub>, String>) -> ClaudeAdapter {
        ClaudeAdapter::with_runner(config, hub, Arc::new(SystemRunner))
    }

    /// With an injected command runner for `--version`, `auth status` and `auth logout`.
    pub fn with_runner(
        config: AdapterConfig,
        hub: Result<Arc<BridgeHub>, String>,
        runner: Arc<dyn CommandRunner>,
    ) -> ClaudeAdapter {
        let detector = Arc::new(Detector::new(Arc::clone(&runner)).with_min_exe_bytes(config.min_exe_bytes));
        let locks = SessionLocks::new(config.profile_cap);
        let (hub, hub_error) = match hub {
            Ok(h) => (Some(h), String::new()),
            Err(e) => (None, e),
        };
        ClaudeAdapter {
            config,
            runner,
            detector,
            hub,
            hub_error,
            locks,
            cli_locks: Arc::new(CliLocks::default()),
            cli_reports: CliReports::default(),
            thinking_summaries: AtomicBool::new(true),
            checklist: std::sync::Mutex::new(std::collections::HashSet::new()),
            ext_shown: crate::extcli::Shown::default(),
            mcp_shown: crate::extmcp::ShownPlans::default(),
            tool_env: std::sync::RwLock::new(None),
        }
    }

    /// Where the changes of a folder's Git profile come from, for every later launch.
    pub fn set_tool_env(&self, source: Arc<dyn ToolEnv>) {
        *self.tool_env.write().unwrap_or_else(std::sync::PoisonError::into_inner) = Some(source);
    }

    /// What the Git profile of a folder changes in the environment of what runs there.
    pub fn tool_env_of(&self, cwd: &Path) -> ToolEnvChange {
        let source = self.tool_env.read().unwrap_or_else(std::sync::PoisonError::into_inner).clone();
        source.map(|s| s.for_folder(cwd)).unwrap_or_default()
    }

    /// The stored record of what `profile`'s CLI reported last (the desktop's settings):
    /// gating before a process's first init and the CLI-version notice use it. A record a
    /// chat of this run reported already is kept.
    pub fn seed_cli_report(&self, profile: &ProfileId, report: CliReport) {
        self.cli_reports.seed(profile, report);
    }

    /// What `profile`'s CLI reported last, in this run or as seeded.
    pub fn cli_report(&self, profile: &ProfileId) -> Option<CliReport> {
        self.cli_reports.get(profile)
    }

    /// The "Show thinking summaries" setting, for every later launch.
    pub fn set_thinking_summaries(&self, on: bool) {
        self.thinking_summaries.store(on, Ordering::Release);
    }

    pub fn thinking_summaries(&self) -> bool {
        self.thinking_summaries.load(Ordering::Acquire)
    }

    /// The profile's "Show Claude's checklist" switch (D7 (3)), for its later chat launches.
    pub fn set_checklist(&self, profile: &ProfileId, on: bool) {
        let mut set = self.checklist.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if on {
            set.insert(profile.clone());
        } else {
            set.remove(profile);
        }
    }

    /// Whether `profile`'s chats start with Claude's task tools (off unless switched on).
    pub fn checklist(&self, profile: &ProfileId) -> bool {
        self.checklist.lock().unwrap_or_else(std::sync::PoisonError::into_inner).contains(profile)
    }

    pub fn config(&self) -> &AdapterConfig {
        &self.config
    }

    pub fn hub(&self) -> Option<&Arc<BridgeHub>> {
        self.hub.as_ref()
    }

    pub fn locks(&self) -> &Arc<SessionLocks> {
        &self.locks
    }

    /// The base environment (Appendix B.1).
    pub fn base_env(&self) -> Result<Vec<(String, String)>, AdapterError> {
        match &self.config.base_env {
            BaseEnv::UserDefault => Ok(env::user_default_environment()?),
            BaseEnv::Fixed(pairs) => Ok(pairs.clone()),
        }
    }

    /// The clean utility environment (no profile folders): detection and `--version`.
    pub fn neutral_env(&self) -> Result<ChildEnv, AdapterError> {
        let spec = ChildEnvSpec::utility(ProfileEnv::Default { tmp_dir: None }, self.config.monolith_version.clone());
        Ok(env::build(&self.base_env()?, &spec)?)
    }

    /// The profile's utility environment (its folders and allowlist; no bridge, no OTEL):
    /// `auth status`, `auth logout`, the login terminal.
    pub fn profile_env(&self, profile: &Profile) -> Result<ChildEnv, AdapterError> {
        let spec = ChildEnvSpec::for_profile(&self.config.paths, profile, self.config.monolith_version.clone());
        Ok(env::build(&self.base_env()?, &spec)?)
    }

    /// Lists every install and selects one (blocking: runs `--version`).
    pub fn installation_blocking(&self) -> Result<Installation, AdapterError> {
        let env = self.neutral_env()?;
        let cwd = self.config.paths.root.clone();
        if let Some(exe) = &self.config.exe_override {
            let (version, meets_gate, source) = match self.detector.version(exe, &env, &cwd) {
                Ok(v) => (Some(v.to_string()), v.meets_gate(), "override".to_string()),
                Err(e) => (None, false, format!("override; {e}")),
            };
            return Ok(Installation {
                candidates: vec![InstallCandidate { path: exe.clone(), version, source, meets_gate }],
                selected: meets_gate.then(|| exe.clone()),
                gate: GATE.to_string(),
            });
        }
        Ok(self.detector.detect(&env, &cwd))
    }

    /// The executable and version a launch uses, re-checked on every call (A.12).
    pub fn resolve_cli_blocking(&self) -> Result<ResolvedCli, AdapterError> {
        let env = self.neutral_env()?;
        let cwd = self.config.paths.root.clone();
        let exe = match &self.config.exe_override {
            Some(exe) => exe.clone(),
            None => {
                let inst = self.detector.detect(&env, &cwd);
                match inst.selected {
                    Some(exe) => exe,
                    None => {
                        // Report the best reason: a below-gate install beats "nothing found".
                        if let Some(c) = inst.candidates.iter().find(|c| c.version.is_some()) {
                            self.detector.check_install(&c.path, &env, &cwd)?;
                        }
                        return Err(AdapterError::NoInstallation { gate: GATE.to_string() });
                    }
                }
            }
        };
        let version = self.detector.check_install(&exe, &env, &cwd)?;
        Ok(ResolvedCli { exe, version })
    }

    pub async fn resolve_cli(self: &Arc<Self>) -> Result<ResolvedCli, AdapterError> {
        let me = Arc::clone(self);
        join(tokio::task::spawn_blocking(move || me.resolve_cli_blocking()).await)?
    }

    /// Installation, selected executable, version and gate result.
    pub async fn cli_status(self: &Arc<Self>) -> CliStatus {
        let me = Arc::clone(self);
        let result = tokio::task::spawn_blocking(move || {
            let installation = me.installation_blocking();
            let resolved = me.resolve_cli_blocking();
            (installation, resolved)
        })
        .await;
        let override_active = self.config.exe_override.is_some();
        let empty = Installation { candidates: Vec::new(), selected: None, gate: GATE.to_string() };
        match result {
            Ok((installation, resolved)) => {
                let installation = installation.unwrap_or(empty);
                match resolved {
                    Ok(r) => CliStatus {
                        installation,
                        selected: Some(r.exe),
                        version: Some(r.version.to_string()),
                        gate: GATE.to_string(),
                        meets_gate: true,
                        problem: None,
                        override_active,
                    },
                    Err(e) => CliStatus {
                        installation,
                        selected: None,
                        version: None,
                        gate: GATE.to_string(),
                        meets_gate: false,
                        problem: Some(e.to_string()),
                        override_active,
                    },
                }
            }
            Err(e) => CliStatus {
                installation: empty,
                selected: None,
                version: None,
                gate: GATE.to_string(),
                meets_gate: false,
                problem: Some(format!("detection failed: {e}")),
                override_active,
            },
        }
    }

    /// The profile's real CLI config folder: its `CLAUDE_CONFIG_DIR`, or `~\.claude` for the
    /// adopted default login (its transcripts live in `<folder>\projects\`).
    pub fn account_config_dir(&self, profile: &Profile) -> Option<PathBuf> {
        profile.home_dir.clone().or_else(|| self.user_profile_dir().map(|h| auth::default_config_dir(&h)))
    }

    /// The managed policy for `profile`, and for a project folder when given (blocking:
    /// reads a few small files and two registry values, [`crate::policy`]). `cli` decides
    /// whether a managed version range blocks the profile.
    pub fn policy_view_blocking(
        &self,
        profile: &Profile,
        project: Option<(&ProjectId, &Path)>,
        cli: Option<Version>,
    ) -> PolicyView {
        let config_dir = self.account_config_dir(profile);
        policy::read_view(
            &self.config.policy,
            &PolicyInputs {
                profile_id: &profile.id,
                project_id: project.map(|(id, _)| id),
                config_dir: config_dir.as_deref(),
                project_dir: project.map(|(_, dir)| dir),
                cli_version: cli,
            },
        )
    }

    /// Whether `id` may be resumed for `session` (review finding: a forged SessionStart):
    /// a UUID that Monolith assigned with `--session-id` (the session's first vendor
    /// conversation) or one whose transcript exists in the profile's own `projects\`
    /// folder (`/clear`, `/resume` and `/branch` inside the TUI).
    pub fn is_resumable(&self, session: &Session, profile: &Profile, id: &str) -> bool {
        let Some(id) = vendor::session_id(id) else { return false };
        let assigned = session
            .vendor_sessions
            .first()
            .and_then(|v| vendor::session_id(&v.vendor_session_id))
            .is_some_and(|first| first == id);
        assigned || self.account_config_dir(profile).is_some_and(|dir| vendor::has_transcript(&dir, &id))
    }

    /// The newest resumable vendor conversation of `session` (see [`Self::is_resumable`]).
    pub fn resume_target(&self, session: &Session, profile: &Profile) -> Option<String> {
        session
            .vendor_sessions
            .iter()
            .rev()
            .find(|v| self.is_resumable(session, profile, &v.vendor_session_id))
            .and_then(|v| vendor::session_id(&v.vendor_session_id))
    }

    /// A `--resume` target: a resumable conversation id ([`Self::is_resumable`]), or the
    /// absolute path of an existing transcript in the profile's own `projects\` folder or
    /// its archive folder (no UNC, device or other paths). Returns the command-line value
    /// and the conversation id the lock keys on.
    pub fn check_resume_target(
        &self,
        target: &str,
        session: &Session,
        profile: &Profile,
    ) -> Result<(String, String), AdapterError> {
        if let Some(id) = vendor::session_id(target) {
            if !self.is_resumable(session, profile, &id) {
                return Err(AdapterError::Refused(
                    "this conversation id was not started by Monolith and has no transcript in the profile's folder"
                        .into(),
                ));
            }
            return Ok((id.clone(), id));
        }
        let archive = self.config.paths.archive().join(profile.id.as_str());
        match vendor::resume_path(target, self.account_config_dir(profile).as_deref(), &archive) {
            Some((path, id)) => Ok((path.display().to_string(), id)),
            None => Err(AdapterError::Invalid(
                "resume needs a conversation id or an existing transcript in the profile's own folder".into(),
            )),
        }
    }

    /// The parent conversation a branch's first launch forks (W3-12): a conversation id
    /// (never a path) that the session's own stored fork origin names, of this same
    /// profile, other than `own` (the chat's own conversation), whose transcript is in the
    /// profile's own `projects\` folder. A same-account branch copies and stages nothing
    /// (C2); continuing in another account is W4-09's stager. Returns the canonical id.
    pub fn check_fork_source(
        &self,
        source: &str,
        session: &Session,
        profile: &Profile,
        own: &str,
    ) -> Result<String, AdapterError> {
        let id = vendor::session_id(source)
            .ok_or_else(|| AdapterError::Invalid("a branch forks a conversation id, never a path".into()))?;
        let origin = session.fork.as_ref().filter(|f| !f.failed);
        let named = origin.and_then(|f| vendor::session_id(&f.parent_vendor_session)).is_some_and(|p| p == id);
        if !named {
            return Err(AdapterError::Refused("this chat does not continue that conversation".into()));
        }
        if origin.is_some_and(|f| f.parent_profile != profile.id) {
            return Err(AdapterError::Refused(
                "a branch continues a conversation of its own account only; another account's needs its copy (W4-09)"
                    .into(),
            ));
        }
        if id == own {
            return Err(AdapterError::Invalid("a chat cannot fork its own conversation".into()));
        }
        if !self.account_config_dir(profile).is_some_and(|dir| vendor::has_transcript(&dir, &id)) {
            return Err(AdapterError::NoTranscript);
        }
        Ok(id)
    }

    /// The adopted default login's account data when `profile` is another profile
    /// (review finding 5): its config folder (`~\.claude`, and a `CLAUDE_CONFIG_DIR`
    /// persisted in the user's environment) and `~\.claude.json`, denied to the session's
    /// file tools. The default login counts as adopted while `profiles\default\` exists.
    pub fn other_accounts(&self, profile: &Profile, base: &[(String, String)]) -> (Vec<PathBuf>, Vec<PathBuf>) {
        let default = ProfileId::new(ProfileId::DEFAULT);
        if profile.id.is_default() || !self.config.paths.profile_root(&default).is_dir() {
            return (Vec::new(), Vec::new());
        }
        let value = |name: &str| {
            base.iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(name))
                .map(|(_, v)| PathBuf::from(v))
                .filter(|p| !p.as_os_str().is_empty())
        };
        let mut dirs = Vec::new();
        let mut files = Vec::new();
        if let Some(home) = value("USERPROFILE") {
            dirs.push(auth::default_config_dir(&home));
            files.push(home.join(".claude.json"));
        }
        if let Some(dir) = value("CLAUDE_CONFIG_DIR")
            && !dirs.iter().any(|d| auth::paths_equivalent(d, &dir))
        {
            dirs.push(dir);
        }
        // Never deny the session's own folder (a profile pointed at the same place).
        if let Some(own) = &profile.home_dir {
            dirs.retain(|d| !auth::paths_equivalent(d, own));
        }
        (dirs, files)
    }

    /// The ids of every other profile folder under `profiles\` (their data is denied to
    /// the session's file tools, brief §9.4).
    pub fn other_profile_ids(&self, own: &ProfileId) -> Vec<ProfileId> {
        let mut out = Vec::new();
        if let Ok(read) = std::fs::read_dir(self.config.paths.profiles()) {
            for entry in read.flatten() {
                if !entry.file_type().is_ok_and(|t| t.is_dir()) {
                    continue;
                }
                let id = ProfileId::new(entry.file_name().to_string_lossy().to_string());
                if id.is_valid() && &id != own {
                    out.push(id);
                }
            }
        }
        out.sort();
        out
    }

    /// Spawns a pseudo console with the preferred ConPTY (the login terminal; sessions use
    /// [`ClaudeAdapter::launch`]). No bridge, no plugin.
    pub fn spawn_terminal(
        &self,
        spec: &CommandSpec,
        cols: u16,
        rows: u16,
        make_sink: &dyn Fn() -> EventSink,
    ) -> Result<TerminalProcess, AdapterError> {
        let cwd =
            spec.cwd.clone().ok_or_else(|| AdapterError::Invalid("the terminal needs a working folder".into()))?;
        let mut config = PtyConfig::new(
            spec.program.clone(),
            spec.args.clone(),
            spec.env.clone(),
            cwd,
            monolith_pty::ConptySource::Inbox,
        );
        config.cols = cols;
        config.rows = rows;
        // The sign-in terminal's output is never parsed (brief §3.2): bytes go to the view.
        config.parse_output = false;
        let (pty, console) =
            console::spawn(config, &self.config.conpty, make_sink).map_err(|e| AdapterError::Spawn(e.to_string()))?;
        Ok(TerminalProcess { pty, console })
    }

    /// Steps 1-5 of a launch (module docs), shared by both transports: request checks,
    /// the CLI with the gate, the launch locks and the CLI lock, the bridge registration,
    /// the runtime folder, the Appendix B environment (with `extra_env`, Monolith's own
    /// additions) and the identity check with that exact environment. Nothing is spawned;
    /// the returned [`Prepared`] undoes all of it when dropped before
    /// [`UndoLaunch::disarm`].
    pub(crate) async fn prepare(
        self: &Arc<Self>,
        req: &LaunchRequest,
        structured: bool,
        extra_env: &[(String, String)],
        ultracode: bool,
        choices: Option<&monolith_core::ExtensionChoices>,
    ) -> Result<Prepared, AdapterError> {
        let hub = self.hub.clone().ok_or_else(|| AdapterError::BridgeUnavailable(self.hub_error.clone()))?;
        let start = &req.start;
        let session_id = start.session.id.clone();
        if !plugin::is_safe_id(session_id.as_str()) {
            return Err(AdapterError::Invalid(format!("session id {session_id:?}")));
        }
        let profile = start.profile.clone();
        if !profile.id.is_valid() || start.session.profile_id != profile.id {
            return Err(AdapterError::Invalid("the session does not belong to this profile".into()));
        }
        if structured {
            check_chat_options(start)?
        } else {
            check_launch_options(start)?
        }
        let pin = profile.identity_pin.clone().ok_or(AdapterError::NotSignedIn)?;
        // A worktree chat runs at the project's place inside the worktree (W2-11).
        let cwd_source = start.worktree.as_ref().map_or_else(|| start.project.path.clone(), Worktree::chat_dir);
        let cwd = normalize_cwd(&cwd_source)?;
        let account_dir = self.account_config_dir(&profile);
        // `target` goes to the command line; `vendor_id` (a canonical UUID) is the
        // conversation lock key and the id the session expects in SessionStart.
        let (target, vendor_id) = match (&req.resume, &req.fork) {
            (Some(_), Some(_)) => {
                return Err(AdapterError::Invalid("a launch resumes or forks a conversation, not both".into()));
            }
            (Some(r), None) => self.check_resume_target(r, &start.session, &profile)?,
            (None, _) => {
                let raw = start
                    .session
                    .current_vendor_session()
                    .map(|v| v.vendor_session_id.clone())
                    .unwrap_or_else(new_vendor_session_id);
                let id = vendor::session_id(&raw)
                    .ok_or_else(|| AdapterError::Invalid("a new conversation needs a UUID session id".into()))?;
                (id.clone(), id)
            }
        };
        // A branch's first launch (W3-12): the parent conversation it forks into `vendor_id`.
        // Only the chat's own id is locked: the parent's process may keep running.
        let fork = match &req.fork {
            Some(source) => Some(self.check_fork_source(source, &start.session, &profile, &vendor_id)?),
            None => None,
        };

        let cli = self.resolve_cli().await?;
        // The managed policy, read again before every spawn (roadmap W2-12).
        let policy = {
            let me = Arc::clone(self);
            let (profile, project, cwd, version) =
                (profile.clone(), start.project.id.clone(), cwd.clone(), cli.version);
            join(
                tokio::task::spawn_blocking(move || {
                    me.policy_view_blocking(&profile, Some((&project, &cwd)), Some(version))
                })
                .await,
            )?
        };
        if policy.has(PolicyEffect::VersionBlocked) {
            let keys: Vec<&str> = policy.keys_with(PolicyEffect::VersionBlocked).map(|k| k.key.as_str()).collect();
            return Err(AdapterError::PolicyVersionBlocked(keys.join(", ")));
        }
        let guard = self.locks.acquire(&profile.id, &[session_id.to_string(), vendor_id.clone()])?;
        let cli_hold = self.cli_lock(&profile.id).await?;

        let (creds, bridge_rx) = hub.subscribe(&session_id).map_err(|e| AdapterError::Bridge(e.to_string()))?;
        let runtime_dir = self.config.paths.session_runtime(&session_id);
        let undo = UndoLaunch {
            hub: Arc::clone(&hub),
            session: session_id.clone(),
            runtime_dir: runtime_dir.clone(),
            armed: true,
        };

        let base = self.base_env()?;
        let user_profile =
            base.iter().find(|(k, _)| k.eq_ignore_ascii_case("USERPROFILE")).map(|(_, v)| PathBuf::from(v));
        let others = self.other_profile_ids(&profile.id);
        let (other_account_dirs, other_account_files) = self.other_accounts(&profile, &base);
        // W3-07 (ADR "Elicitation route"): a structured chat registers the plugin's
        // Elicitation hook only while the option is on and the policy leaves the hook to
        // run (`noHookRoute`); otherwise it loads no plugin and gets no bridge address or
        // token, and MCP elicitations come as control requests on its own stdin.
        let hook_route =
            !structured || (self.config.session.chat_elicitation_hook && !policy.has(PolicyEffect::NoHookRoute));
        let bridge_port = hook_route.then(|| hub.port());
        // D7 (3): only structured chats, only while the profile's switch is on.
        let checklist = structured && self.checklist(&profile.id);
        // W3-02b: a plugin the chat turned on is written `true` only when the CLI lists it as
        // installed now (a `true` would make the CLI fetch it): `plugin list --json` with
        // the profile's environment in the chat's folder, under the CLI lock this launch
        // holds. A failed list leaves every turned-on plugin out; a list that outlives the
        // wait refuses the launch like a slow `auth status`.
        let choices = choices.filter(|c| !c.is_empty());
        let installed = match choices {
            Some(c) if c.plugins.values().any(|on| *on) => {
                let me = Arc::clone(self);
                let (exe, p, dir, handle) = (cli.exe.clone(), profile.clone(), cwd.clone(), cli_hold.handle());
                match join(tokio::task::spawn_blocking(move || me.plugin_list_held(&exe, &p, &dir, handle)).await)? {
                    Ok(list) => Some(crate::choices::ids(&list)),
                    Err(e @ AdapterError::Auth(_)) => return Err(e),
                    Err(e) => {
                        tracing::info!(session = %session_id, error = %e, "the plugin list failed; plugins turned on are left out");
                        None
                    }
                }
            }
            _ => None,
        };
        let generated = {
            let account = match (&profile.home_dir, &user_profile) {
                (Some(dir), _) => OwnAccount::Profile { config_dir: dir },
                (None, Some(home)) => OwnAccount::Default { user_profile: home },
                (None, None) => return Err(AdapterError::Invalid("USERPROFILE is not set".into())),
            };
            let plan = SessionPlan {
                paths: &self.config.paths,
                session: &session_id,
                profile: &profile.id,
                account,
                other_profiles: &others,
                other_account_dirs: &other_account_dirs,
                other_account_files: &other_account_files,
                relay_exe: &self.config.relay_exe,
                bridge_port,
                otel_port: None,
                managed_cleanup: false,
                decision_timeout_s: plugin::DEFAULT_DECISION_TIMEOUT_S,
                structured,
                ultracode,
                checklist,
                main_checkout: start.worktree.as_ref().map(|w| plugin::MainCheckout {
                    root: &w.main_checkout,
                    worktree: &w.path,
                    in_settings: !policy.has(PolicyEffect::NoRememberRules),
                }),
                choices,
                installed_plugins: installed.as_ref(),
            };
            plugin::generate_session(&plan)?
        };
        let mut spec = ChildEnvSpec::for_profile(&self.config.paths, &profile, self.config.monolith_version.clone());
        spec.bridge = bridge_port.map(|port| BridgeEnv { port, token: &creds.hook_token });
        spec.additions = generated.env.clone();
        spec.additions.extend(extra_env.iter().cloned());
        spec.tool_env = self.tool_env_of(&cwd);
        let child_env = env::build(&base, &spec)?;
        std::fs::create_dir_all(self.config.paths.profile_tmp_dir(&profile.id))
            .map_err(|e| AdapterError::Io(e.to_string()))?;

        // The identity check, with the exact spawn environment and cwd (brief §5.3).
        let observed = self.observe_identity(&cli.exe, &child_env, &cwd, &cli_hold).await?;
        let expected = profile.home_dir.clone().unwrap_or_else(|| pin.config_directory.clone());
        auth::check_identity(&observed.status, Some(&expected))?;
        identity::check_pin(&pin, &observed)?;

        Ok(Prepared {
            hub,
            session_id,
            profile,
            cwd,
            target,
            vendor_id,
            // A fork continues a stored conversation too (its model, its cost so far).
            resumed: req.resume.is_some() || fork.is_some(),
            fork,
            cli,
            guard,
            cli_hold,
            bridge_rx,
            runtime_dir,
            generated,
            child_env,
            account_dir,
            undo,
            policy,
            hook_route,
            checklist,
            tool_env: spec.tool_env,
        })
    }

    /// Starts or resumes a session (the sequence in the module docs).
    pub async fn launch(self: &Arc<Self>, req: LaunchRequest) -> Result<ClaudeSession, AdapterError> {
        let prepared = self.prepare(&req, false, &[], false, None).await?;
        let start = &req.start;
        let mut args = prepared.session_args();
        if let Some(mode) = &start.permission_mode {
            args.extend(["--permission-mode".to_string(), mode.clone()]);
        }
        if let Some(model) = &start.model {
            args.extend(["--model".to_string(), model.clone()]);
        }
        if let Some(effort) = &start.effort {
            args.extend(["--effort".to_string(), effort.clone()]);
        }

        let Prepared {
            hub,
            session_id,
            profile,
            cwd,
            vendor_id,
            resumed,
            cli,
            guard,
            cli_hold,
            bridge_rx,
            runtime_dir,
            generated,
            child_env,
            account_dir,
            undo,
            policy,
            ..
        } = prepared;
        let (out_tx, output_rx) = unbounded_channel::<Vec<u8>>();
        let (ev_tx, pty_rx) = unbounded_channel::<PtyEvent>();
        let mut config = PtyConfig::new(
            cli.exe.clone(),
            args,
            child_env.into_pairs(),
            cwd.clone(),
            monolith_pty::ConptySource::Inbox,
        );
        config.cols = start.cols.max(1);
        config.rows = start.rows.max(1);
        let preference = self.config.conpty.clone();
        // Cursor position queries the CLI sent and the emulator has not answered yet
        // (`gate::is_terminal_reply`).
        let cpr_pending = Arc::new(std::sync::atomic::AtomicU32::new(0));
        let sink_cpr = Arc::clone(&cpr_pending);
        let spawned = tokio::task::spawn_blocking(move || {
            let make_sink = move || -> EventSink {
                let out = out_tx.clone();
                let ev = ev_tx.clone();
                let cpr = Arc::clone(&sink_cpr);
                Box::new(move |e| match e {
                    PtyEvent::Output(bytes) => {
                        let n = crate::gate::cpr_queries(&bytes);
                        if n > 0 {
                            let _ = cpr.fetch_update(
                                std::sync::atomic::Ordering::AcqRel,
                                std::sync::atomic::Ordering::Acquire,
                                |p| Some(p.saturating_add(n).min(session::MAX_PENDING_CPR)),
                            );
                        }
                        let _ = out.send(bytes);
                    }
                    other => {
                        let _ = ev.send(other);
                    }
                })
            };
            console::spawn(config, &preference, &make_sink)
        })
        .await;
        let (pty, console) = join(spawned)?.map_err(|e| AdapterError::Spawn(e.to_string()))?;
        drop(cli_hold);
        undo.disarm();

        let started_at = now();
        let mut initial = vec![Event::new(
            session_id.clone(),
            started_at,
            EventKind::ProcessStarted,
            EventSource::App,
            json!({
                "pid": pty.pid(),
                "exe": cli.exe,
                "cliVersion": cli.version.to_string(),
                "consoleHost": console.host,
                "bundledConpty": console.bundled,
                "vendorSessionId": vendor_id,
                "resumed": resumed,
                "cwd": cwd,
            }),
        )];
        initial.extend(runtime_warnings(&session_id, started_at, &generated));
        if let Some(reason) = &console.fallback_reason {
            initial.push(Event::new(
                session_id.clone(),
                started_at,
                EventKind::Warning,
                EventSource::App,
                json!({ "code": "inboxConpty", "message": format!("{reason}; terminal status (OSC 7501) is unavailable") }),
            ));
        }
        tracing::info!(session = %session_id, profile = %profile.id, pid = pty.pid(), bundled = console.bundled, "claude session started");
        let mut options = self.config.session.clone();
        options.managed_rules_only |= policy.has(PolicyEffect::NoRememberRules);
        Ok(ClaudeSession::start(Launched {
            id: session_id,
            profile: profile.id.clone(),
            hub: Arc::clone(&hub),
            pty,
            bridge_rx,
            pty_rx,
            output_rx,
            runtime_dir,
            guard,
            options,
            cli_version: cli.version.to_string(),
            vendor_session: Some(vendor_id),
            account_dir,
            cpr_pending,
            runtime_files: Some(generated),
            initial_events: initial,
            started_at,
        }))
    }

    /// The profile's CLI lock (B2 CLN-19); `authStillRunning` while an earlier command of
    /// the profile still runs, or after waiting as long as one `auth status` may take.
    pub(crate) async fn cli_lock(&self, profile: &ProfileId) -> Result<CliHold, AdapterError> {
        let guard = self
            .cli_locks
            .lock(profile, self.config.auth_timeout)
            .await
            .map_err(|_| AdapterError::Auth(AuthError::StillRunning(self.config.auth_timeout)))?;
        Ok(CliHold::new(guard))
    }

    /// `auth status` with `env` in `cwd` while `hold` is held, the e-mail hashed at once.
    /// A command that outlives `auth_timeout` keeps the lock until it exits.
    pub(crate) async fn observe_identity(
        &self,
        exe: &Path,
        env: &ChildEnv,
        cwd: &Path,
        hold: &CliHold,
    ) -> Result<ObservedIdentity, AdapterError> {
        let runner = Arc::clone(&self.runner);
        let (exe, env, cwd) = (exe.to_path_buf(), env.clone(), cwd.to_path_buf());
        let salt = self.config.identity_salt.clone().map_err(AdapterError::IdentityUnavailable)?;
        let (timeout, handle) = (self.config.auth_timeout, hold.handle());
        let report = join(
            tokio::task::spawn_blocking(move || {
                auth::auth_report_held(&*runner, &exe, &env, &cwd, timeout, Some(handle))
            })
            .await,
        )??;
        Ok(ObservedIdentity::from_report(report, &salt))
    }
}

/// Undoes a half-finished launch (tokens, runtime folder) unless disarmed.
pub(crate) struct UndoLaunch {
    hub: Arc<BridgeHub>,
    session: SessionId,
    runtime_dir: PathBuf,
    armed: bool,
}

impl UndoLaunch {
    /// The process runs: its session task owns the cleanup from now on.
    pub(crate) fn disarm(mut self) {
        self.armed = false;
    }
}

impl Drop for UndoLaunch {
    fn drop(&mut self) {
        if self.armed {
            self.hub.unsubscribe(&self.session);
            session::remove_runtime_dir(&self.runtime_dir);
        }
    }
}

/// A launch up to the spawn ([`ClaudeAdapter::prepare`]): everything checked, locked,
/// registered and generated. Dropping it before [`UndoLaunch::disarm`] revokes the
/// tokens, removes the runtime folder and releases the locks.
pub(crate) struct Prepared {
    pub hub: Arc<BridgeHub>,
    pub session_id: SessionId,
    pub profile: Profile,
    pub cwd: PathBuf,
    /// The `--session-id` / `--resume` value.
    pub target: String,
    /// The canonical conversation id (the lock key).
    pub vendor_id: String,
    pub resumed: bool,
    /// A branch's first launch: the parent conversation forked into `vendor_id` (W3-12).
    pub fork: Option<String>,
    pub cli: ResolvedCli,
    pub guard: crate::locks::LaunchGuard,
    pub cli_hold: CliHold,
    pub bridge_rx: Arc<crate::hub::SessionQueue>,
    pub runtime_dir: PathBuf,
    pub generated: plugin::GeneratedSession,
    pub child_env: ChildEnv,
    pub account_dir: Option<PathBuf>,
    pub undo: UndoLaunch,
    /// The managed policy read for this launch.
    pub policy: PolicyView,
    /// The launch registered the plugin's hooks (always for the pseudo-console transport;
    /// for a structured chat its `Elicitation` hook, W3-07).
    pub hook_route: bool,
    /// The settings env carries [`plugin::CHECKLIST_ENV`] (D7 (3)).
    pub checklist: bool,
    /// What the folder's Git profile changed in the environment.
    pub tool_env: ToolEnvChange,
}

impl Prepared {
    /// `--disallowedTools <rules>` (variadic, so another flag follows), `--plugin-dir`,
    /// `--settings`, then `--session-id <uuid>`, `--resume <target>`, or a branch's
    /// [`fork_args`].
    pub(crate) fn session_args(&self) -> Vec<String> {
        let mut args = self.generated.disallowed_tools_args();
        args.extend(self.generated.args.iter().cloned());
        args.extend(conversation_args(self.fork.as_deref(), self.resumed, &self.target));
        args
    }
}

/// Where a launch's conversation comes from: a branch's [`fork_args`], `--resume <target>`,
/// or `--session-id <target>` for a new conversation.
fn conversation_args(fork: Option<&str>, resumed: bool, target: &str) -> Vec<String> {
    match fork {
        Some(source) => fork_args(source, target),
        None if resumed => vec!["--resume".into(), target.into()],
        None => vec!["--session-id".into(), target.into()],
    }
}

/// A branch's first launch (W3-12): the parent conversation resumed into a new one that
/// keeps the id Monolith assigned. `--resume` and `--fork-session` are documented
/// (cli-reference); `--session-id` with them since 2.0.73 (CHANGELOG, profiles.md F3).
// shape: that the CLI's init then reports `own` (and never `source`) is V2's to confirm; the
// init guard (structured/init.rs) stops a process that kept `source` and adopts any other id.
pub fn fork_args(source: &str, own: &str) -> Vec<String> {
    vec!["--resume".into(), source.into(), "--fork-session".into(), "--session-id".into(), own.into()]
}

/// `Warning` events for the runtime features the generator turned off.
pub(crate) fn runtime_warnings(
    session: &SessionId,
    ts: monolith_core::Timestamp,
    generated: &plugin::GeneratedSession,
) -> Vec<Event> {
    generated
        .warnings
        .iter()
        .map(|code| {
            let message = match code.as_str() {
                "statuslineOff" => "The statusline is off: the relay's path cannot be passed to a shell safely.",
                "pluginChoiceSkipped" => {
                    "A plugin you turned on for this chat is not installed in this account, so it stays off."
                }
                _ => "A runtime feature is off.",
            };
            Event::new(
                session.clone(),
                ts,
                EventKind::Warning,
                EventSource::App,
                json!({ "code": code, "message": message }),
            )
        })
        .collect()
}

/// Whether Claude Code is verified to take `--thinking-display summarized` (hidden in
/// `--help`; the SDKs pass it, protocol.md §1.1 and P2): V1 (spike-v1.md Q2) saw 2.1.331
/// accept it on Haiku 5.5 and Opus 5.5, with thinking text on Haiku. Were it false, the flag
/// would never be passed and the "Show thinking summaries" setting would read "Not available
/// in this Claude Code version". There is no control-request fallback (ADR 0009: D1 part (b)
/// is declined).
pub const THINKING_DISPLAY_FLAG_VERIFIED: bool = true;

/// `--thinking-display summarized` while the "Show thinking summaries" setting is on, once
/// the flag is verified ([`THINKING_DISPLAY_FLAG_VERIFIED`]); nothing otherwise (E1 = P2).
pub fn thinking_display_args(show_summaries: bool) -> Vec<String> {
    thinking_display_args_if(THINKING_DISPLAY_FLAG_VERIFIED, show_summaries)
}

fn thinking_display_args_if(verified: bool, show_summaries: bool) -> Vec<String> {
    if verified && show_summaries { vec!["--thinking-display".into(), "summarized".into()] } else { Vec::new() }
}

/// `--model <model>` for a chosen model. "Default" (`None`) on a resume is `--model
/// default`: a resume restores the transcript's model, so leaving the flag out would keep a
/// model the user moved away from (E4 = P21). A new conversation needs no flag for it.
pub fn model_args(model: Option<&str>, resume: bool) -> Vec<String> {
    match (model, resume) {
        (Some(m), _) => vec!["--model".into(), m.to_string()],
        (None, true) => vec!["--model".into(), "default".into()],
        (None, false) => Vec::new(),
    }
}

/// Permission modes a launch may pass (`--permission-mode`). `auto` is the CLI's own
/// classifier mode (the CLI refuses it for a model without it and starts in Manual).
/// `bypassPermissions` is not in this list: only a structured chat may hold it as its pick,
/// and a launch passes it only for a chat the user opted in, in any folder, where policy allows
/// ([`crate::bypass`], ADR 0011); every other launch refuses it. Never `dontAsk` either: it
/// denies instead of asking, which an attended chat never wants (amendments §A.13).
pub const LAUNCH_PERMISSION_MODES: &[&str] = &["default", "acceptEdits", "plan", "auto"];

/// Checks the optional launch values before they reach the command line: a known
/// permission mode, a model name of 1-100 characters from `A-Z a-z 0-9 . _ : / @ [ ] -`
/// starting with a letter or digit, an effort level of 1-16 lowercase letters. Never
/// `bypassPermissions` (the pseudo-console transport and every non-chat launch).
pub fn check_launch_options(start: &StartSession) -> Result<(), AdapterError> {
    check_options(start, false)
}

/// [`check_launch_options`] for a structured chat, whose last pick may be
/// `bypassPermissions`: the launch then decides with [`crate::bypass::BypassLaunch`]
/// whether it passes it or runs in Manual.
pub fn check_chat_options(start: &StartSession) -> Result<(), AdapterError> {
    check_options(start, true)
}

fn check_options(start: &StartSession, chat: bool) -> Result<(), AdapterError> {
    if let Some(mode) = &start.permission_mode
        && !LAUNCH_PERMISSION_MODES.contains(&mode.as_str())
        && !(chat && mode == crate::bypass::BYPASS_MODE)
    {
        return Err(AdapterError::Invalid(format!("permission mode {mode:?} is not offered")));
    }
    if let Some(model) = &start.model {
        let ok = (1..=100).contains(&model.len())
            && model.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
            && model
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '/' | '@' | '[' | ']' | '-'));
        if !ok {
            return Err(AdapterError::Invalid(
                "the model name has characters or a length the CLI does not take".into(),
            ));
        }
    }
    if let Some(effort) = &start.effort
        && !((1..=16).contains(&effort.len()) && effort.bytes().all(|b| b.is_ascii_lowercase()))
    {
        return Err(AdapterError::Invalid("the effort level must be 1-16 lowercase letters".into()));
    }
    Ok(())
}

/// The canonical spawn cwd (B2 CLN-101, CLI-105): absolute, no `\\?\` prefix, backslashes,
/// an uppercase drive letter, no trailing separator; must be an existing folder.
pub fn normalize_cwd(path: &Path) -> Result<PathBuf, AdapterError> {
    let raw = path.to_string_lossy().replace('/', "\\");
    let raw = raw.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(raw);
    let mut text = raw;
    let bytes = text.as_bytes();
    if bytes.len() < 3 || !bytes[0].is_ascii_alphabetic() || bytes[1] != b':' || bytes[2] != b'\\' {
        return Err(AdapterError::Invalid(format!(
            "the project folder must be a local drive path: {}",
            path.display()
        )));
    }
    let drive = text[..1].to_ascii_uppercase();
    text.replace_range(..1, &drive);
    while text.len() > 3 && text.ends_with('\\') {
        text.pop();
    }
    let out = PathBuf::from(text);
    if !out.is_dir() {
        return Err(AdapterError::Invalid(format!("the project folder does not exist: {}", out.display())));
    }
    Ok(out)
}

/// Most `--add-dir` folders one launch passes.
pub const MAX_ADD_DIRS: usize = 32;

/// `--add-dir <folder>` for each folder of a chat's Folders list (cli-features B10: passed
/// again on every launch, resumes included). A folder goes only when it is an absolute local
/// drive path (`X:\…`, the [`normalize_cwd`] form; no `\\?\` or UNC prefix, no control
/// characters, never starting with `-`) of an existing folder; the same folder (ignoring
/// case) goes once, and at most [`MAX_ADD_DIRS`]. Returns the arguments and the folders left
/// out, which the caller logs; a skipped folder stays in the list.
pub fn add_dir_args(dirs: &[String]) -> (Vec<String>, Vec<String>) {
    let mut args = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    let mut skipped = Vec::new();
    for dir in dirs {
        let ok = !dir.starts_with('-') && !dir.chars().any(char::is_control) && dir.len() <= 4096;
        let folder = if ok { normalize_cwd(Path::new(dir)).ok() } else { None };
        let Some(folder) = folder.map(|f| f.display().to_string()) else {
            skipped.push(dir.clone());
            continue;
        };
        let key = folder.to_lowercase();
        if seen.contains(&key) {
            continue;
        }
        if seen.len() >= MAX_ADD_DIRS {
            skipped.push(dir.clone());
            continue;
        }
        seen.push(key);
        args.extend(["--add-dir".to_string(), folder]);
    }
    (args, skipped)
}

/// The Claude Code provider (hard constraint 6: a plain-text name next to a neutral glyph).
pub fn provider_info() -> ProviderInfo {
    ProviderInfo {
        id: ProviderId::new(crate::PROVIDER_ID),
        name: "Claude Code".into(),
        transports: vec![TransportKind::StreamJson, TransportKind::Pty],
        capabilities: Capabilities {
            profiles: true,
            subagents: true,
            background_work: true,
            interactions: true,
            // W3-12: Branch chat (same account). Another account's copy is W4-09 (`fork_into`).
            fork: true,
            resume: true,
            rate_limits: true,
            structured_chat: true,
        },
        policy: ProviderPolicy {
            auth_owner: AuthOwner::VendorCli,
            credential_access: CredentialAccess::Forbidden,
            // `-p` in any output format is the Agent SDK via the CLI (B2 SDK-01; ADR 0008).
            surfaces: vec![
                (TransportKind::StreamJson, BillingSurface::Programmatic),
                (TransportKind::Pty, BillingSurface::Interactive),
            ],
        },
    }
}

/// `ClaudeAdapter` behind `Arc`, so launches can move work to blocking threads.
#[derive(Clone, Debug)]
pub struct SharedAdapter(pub Arc<ClaudeAdapter>);

#[async_trait::async_trait]
impl AgentAdapter for SharedAdapter {
    fn provider(&self) -> ProviderInfo {
        provider_info()
    }

    async fn detect(&self) -> monolith_core::Result<Installation> {
        let me = Arc::clone(&self.0);
        join(tokio::task::spawn_blocking(move || me.installation_blocking()).await)?.map_err(AdapterError::into_core)
    }

    async fn auth_status(&self, profile: &Profile) -> monolith_core::Result<AuthStatus> {
        Ok(self.0.check_sign_in(profile).await?.status)
    }

    /// The CLI's own sign-in in a terminal: plain `claude` for a first sign-in, `claude
    /// auth login` for a re-login (B2 CLN-17).
    fn login_flow(&self, profile: &Profile) -> monolith_core::Result<LoginFlow> {
        let relogin = profile.identity_pin.is_some();
        Ok(LoginFlow::Terminal(self.0.login_command(profile, relogin)?))
    }

    /// Not implemented yet: listing needs the transcript reader (brief A.11), which comes
    /// with history import (Phase 3c). Monolith lists its own sessions from the store.
    async fn list_sessions(&self, _profile: &Profile) -> monolith_core::Result<Vec<SessionSummary>> {
        Ok(Vec::new())
    }

    async fn start(&self, req: StartSession) -> monolith_core::Result<Box<dyn SessionHandle>> {
        let s = self.0.launch(LaunchRequest { start: req, resume: None, fork: None }).await?;
        Ok(Box::new(s))
    }

    async fn resume(&self, req: ResumeSession) -> monolith_core::Result<Box<dyn SessionHandle>> {
        let s = self.0.launch(LaunchRequest { start: req.start, resume: Some(req.vendor_session), fork: None }).await?;
        Ok(Box::new(s))
    }

    /// Not yet: "Move to another account" waits for spike S4 (brief §5.5).
    async fn fork_into(&self, _req: ForkSession) -> monolith_core::Result<Box<dyn SessionHandle>> {
        Err(CoreError::Unsupported("notImplemented: moving a chat to another profile waits for spike S4".into()))
    }
}

/// A new Monolith session id: 12 characters from the profile-id alphabet (short ids keep
/// runtime and transcript paths short, brief §6.4).
pub fn new_session_id() -> Result<SessionId, AdapterError> {
    let mut raw = [0u8; 8];
    getrandom::fill(&mut raw).map_err(|e| AdapterError::Io(e.to_string()))?;
    const ALPHABET: &[u8; 32] = b"abcdefghijkmnpqrstuvwxyz23456789";
    let mut bits = u64::from_le_bytes(raw);
    let mut out = String::with_capacity(12);
    for _ in 0..12 {
        out.push(char::from(ALPHABET[(bits & 31) as usize]));
        bits >>= 5;
    }
    Ok(SessionId::new(out))
}

/// A new vendor conversation id for `--session-id`.
pub fn new_vendor_session_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn cwds_are_canonical() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("Proj");
        std::fs::create_dir_all(&dir).unwrap();
        let text = dir.display().to_string();
        let lower = format!("{}{}", text[..1].to_ascii_lowercase(), &text[1..]);
        let messy = format!("{}\\", lower.replace('\\', "/"));
        let n = normalize_cwd(Path::new(&messy)).unwrap();
        assert_eq!(n, PathBuf::from(format!("{}{}", text[..1].to_ascii_uppercase(), &text[1..])));
        let verbatim = format!(r"\\?\{text}");
        assert_eq!(normalize_cwd(Path::new(&verbatim)).unwrap(), n);
        assert!(normalize_cwd(Path::new(r"\\server\share\x")).is_err());
        assert!(normalize_cwd(&tmp.path().join("missing")).is_err());
    }

    /// W3-12: a branch's first launch resumes the parent into the chat's own id; other
    /// launches keep their one flag. Nothing here is a forbidden flag.
    #[test]
    fn a_branchs_first_launch_forks_the_parent_into_its_own_id() {
        let (src, own) = ("0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e", "9e8d7c6b-5a49-4382-a716-1504f3e2d1c0");
        assert_eq!(fork_args(src, own), vec!["--resume", src, "--fork-session", "--session-id", own]);
        assert_eq!(conversation_args(Some(src), true, own), fork_args(src, own));
        assert_eq!(conversation_args(None, true, own), vec!["--resume", own]);
        assert_eq!(conversation_args(None, false, own), vec!["--session-id", own]);
        for arg in fork_args(src, own) {
            assert!(!crate::structured::FORBIDDEN_FLAGS.contains(&arg.as_str()), "{arg}");
        }
        assert!(provider_info().capabilities.fork, "same-account branches (W3-12)");
    }

    /// W2-06 (cli-features B10): each folder of a chat's list is one `--add-dir`.
    #[test]
    fn add_dir_args_pass_existing_local_folders_once() {
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("A");
        let b = tmp.path().join("b");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        let a_text = normalize_cwd(&a).unwrap().display().to_string();
        let b_text = normalize_cwd(&b).unwrap().display().to_string();
        let file = tmp.path().join("f.txt");
        std::fs::write(&file, "x").unwrap();
        let dirs = vec![
            format!("{}\\", a_text.replace('\\', "/")),
            a_text.to_lowercase(),
            b_text.clone(),
            "--dangerously-skip-permissions".to_string(),
            r"\\server\share".to_string(),
            "relative\\dir".to_string(),
            format!("{a_text}\u{7}"),
            file.display().to_string(),
            tmp.path().join("missing").display().to_string(),
        ];
        let (args, skipped) = add_dir_args(&dirs);
        assert_eq!(args, vec!["--add-dir".to_string(), a_text, "--add-dir".to_string(), b_text]);
        assert_eq!(skipped, dirs[3..].to_vec(), "only the bad ones are left out; a repeat is just dropped");
        assert_eq!(add_dir_args(&[]), (vec![], vec![]));
        let many: Vec<String> = (0..MAX_ADD_DIRS + 2)
            .map(|i| {
                let d = tmp.path().join(format!("d{i}"));
                std::fs::create_dir_all(&d).unwrap();
                d.display().to_string()
            })
            .collect();
        let (args, skipped) = add_dir_args(&many);
        assert_eq!(args.len(), 2 * MAX_ADD_DIRS);
        assert_eq!(skipped.len(), 2);
    }

    /// Review finding 16: permission mode, model and effort are whitelisted before argv.
    #[test]
    fn launch_options_are_whitelisted() {
        use monolith_core::*;
        let mut start = StartSession {
            session: Session {
                id: SessionId::new("s1"),
                provider_id: ProviderId::new("claude"),
                profile_id: ProfileId::new("ab12cd34"),
                project_id: ProjectId::new("p"),
                worktree_id: None,
                transport: TransportKind::Pty,
                vendor_sessions: vec![],
                title: String::new(),
                status: SessionStatus::Starting,
                parent_session_id: None,
                created_at: Timestamp(1),
                archived: false,
                started_identity: None,
                fork: None,
            },
            profile: Profile {
                id: ProfileId::new("ab12cd34"),
                provider_id: ProviderId::new("claude"),
                label: "P".into(),
                color: "#abc".into(),
                home_dir: None,
                env_allowlist: vec![],
                identity_pin: None,
                policy_flags: PolicyFlags::default(),
                created_at: Timestamp(1),
            },
            project: Project { id: ProjectId::new("p"), name: "p".into(), path: PathBuf::from(r"C:\p"), repo: None },
            worktree: None,
            permission_mode: None,
            model: None,
            effort: None,
            cols: 80,
            rows: 24,
        };
        assert!(check_launch_options(&start).is_ok());
        for mode in ["default", "acceptEdits", "plan", "auto"] {
            start.permission_mode = Some(mode.into());
            assert!(check_launch_options(&start).is_ok(), "{mode}");
        }
        for mode in ["bypassPermissions", "dontAsk", "manual", "", "--dangerously-skip-permissions"] {
            start.permission_mode = Some(mode.into());
            assert!(check_launch_options(&start).is_err(), "{mode}");
        }
        // A structured chat may hold Bypass as its pick (the launch decides, W3-03); nothing
        // else is added.
        start.permission_mode = Some("bypassPermissions".into());
        assert!(check_chat_options(&start).is_ok());
        for mode in ["dontAsk", "manual", "", "--dangerously-skip-permissions", "bypass"] {
            start.permission_mode = Some(mode.into());
            assert!(check_chat_options(&start).is_err(), "{mode}");
        }
        start.permission_mode = None;
        for model in ["opus", "claude-sonnet-4-5[1m]", "us.anthropic.claude-x:0", "a/b@c"] {
            start.model = Some(model.into());
            assert!(check_launch_options(&start).is_ok(), "{model}");
        }
        for model in ["", "-x", "--settings", "a b", "a;b", "x\u{0}", &"m".repeat(101), "é"] {
            start.model = Some(model.into());
            assert!(check_launch_options(&start).is_err(), "{model:?}");
        }
        start.model = None;
        start.effort = Some("high".into());
        assert!(check_launch_options(&start).is_ok());
        for effort in ["", "HIGH", "--x", "a1", &"a".repeat(17)] {
            start.effort = Some(effort.into());
            assert!(check_launch_options(&start).is_err(), "{effort:?}");
        }
    }

    #[test]
    fn thinking_display_is_passed_only_verified_and_with_the_setting_on() {
        assert_eq!(thinking_display_args_if(true, true), vec!["--thinking-display", "summarized"]);
        assert!(thinking_display_args_if(true, false).is_empty(), "the setting is off");
        assert!(thinking_display_args_if(false, true).is_empty(), "not verified for this CLI");
        // V1 (spike-v1.md Q2): launches pass it while the setting is on, and only then.
        assert_eq!(thinking_display_args(true), vec!["--thinking-display", "summarized"]);
        assert!(thinking_display_args(false).is_empty());
    }

    #[test]
    fn the_default_model_is_named_on_a_resume() {
        assert_eq!(model_args(Some("opus"), false), vec!["--model", "opus"]);
        assert_eq!(model_args(Some("opus"), true), vec!["--model", "opus"]);
        assert_eq!(model_args(None, true), vec!["--model", "default"], "a resume would restore the old model");
        assert!(model_args(None, false).is_empty());
    }

    #[test]
    fn error_codes_round_trip_through_core_errors() {
        let e: CoreError = AdapterError::NotSignedIn.into();
        assert_eq!(error_code(&e), Some("notSignedIn"));
        let e: CoreError =
            AdapterError::Locked(LockError::ProfileCap { profile: ProfileId::new("ab12cd34"), cap: 2 }).into();
        assert_eq!(error_code(&e), Some("profileBusy"));
        assert_eq!(error_code(&CoreError::Io("plain text".into())), None);
        let id = new_session_id().unwrap();
        assert_eq!(id.as_str().len(), 12);
        assert!(plugin::is_safe_id(id.as_str()));
        assert!(uuid::Uuid::parse_str(&new_vendor_session_id()).is_ok());
        assert_eq!(provider_info().policy.surface(TransportKind::Pty), BillingSurface::Interactive);
    }
}
