//! The session runtime's app state: one `ClaudeAdapter`, the app-wide
//! bridge, the session and terminal registries and the store.
//!
//! Startup order: the stale-runtime sweep has run in `lib.rs`; here the
//! interactions left open by a previous run are expired and sessions recorded as running are
//! marked exited, and only then is the bridge started and any launch possible. A bridge that
//! fails to start is an app warning; sessions then refuse to start with that reason.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use monolith_adapter_claude::adapter::{AdapterConfig, AdapterError, ClaudeAdapter, error_code};
use monolith_adapter_claude::console::{ConptyPreference, bundled_files_present};
use monolith_adapter_claude::hub::{BridgeHub, bridge_config};
use monolith_adapter_claude::identity;
use monolith_core::{CoreError, Event, EventKind, EventSource, Paths, SessionStatus};
use monolith_store::{InteractionState, SessionFilter, Store, StoreError};
use serde::Serialize;
use tauri::State;

use crate::ops::ProfileOps;
use crate::sessions::SessionRegistry;
use crate::store::StoreHandle;
use crate::terminals::TerminalRegistry;

/// Settings key of the per-installation salt of the identity pins' e-mail hashes.
const SALT_KEY: &str = "identity.salt";
/// Debug builds only: run sessions with this executable (fake-claude) instead of the
/// installed CLI. The version gate still applies.
#[cfg(debug_assertions)]
const DEV_CLI_OVERRIDE: &str = "MONOLITH_DEV_CLAUDE_EXE";
/// Debug builds only: `0` launches structured chats without the plugin's Elicitation hook,
/// as the default would be once the stdio route is verified, so the stdio elicitation route can be tried
/// in the dev app before then.
#[cfg(debug_assertions)]
const DEV_ELICITATION_HOOK: &str = "MONOLITH_DEV_ELICITATION_HOOK";
/// Debug builds only: the prefix of fake-claude's knobs (crates/fake-claude), passed on to
/// sessions only with the fake-claude override (`scripts/clean-env.mjs` sets them).
#[cfg(any(debug_assertions, test))]
const DEV_FAKE_KNOB_PREFIX: &str = "FAKE_CLAUDE_";

/// SSH's prompt for an operation the user started, next to `monolith.exe` (bundle
/// `externalBin`; `pnpm dev` and `cargo build` put the workspace build there). At start it is
/// copied to `<MONOLITH_HOME>\bin\` ([`install_relay`]) and git's SSH is given that copy.
pub const RELAY_FILE: &str = if cfg!(windows) { "monolith-relay.exe" } else { "monolith-relay" };

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum CommandErrorKind {
    InvalidValue,
    NotFound,
    /// Refused by a rule (identity check, version gate, locks, policy); `code` says which.
    Refused,
    /// A needed part is not there (the bridge, the CLI, the database).
    Unavailable,
    /// The CLI failed.
    Cli,
    Storage,
    Platform,
}

/// The error of every runtime command. `code` is stable (e.g. "identityMismatch",
/// "belowGate", "profileBusy", "conversationOpen", "notSignedIn", "bridgeUnavailable");
/// the UI words the message from it and shows `message` as the detail.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type, thiserror::Error)]
#[serde(rename_all = "camelCase")]
#[error("{message}")]
pub struct CommandError {
    pub kind: CommandErrorKind,
    pub code: Option<String>,
    pub message: String,
}

impl CommandError {
    pub fn new(kind: CommandErrorKind, code: Option<&str>, message: impl Into<String>) -> CommandError {
        CommandError { kind, code: code.map(str::to_string), message: message.into() }
    }

    pub fn invalid(message: impl Into<String>) -> CommandError {
        CommandError::new(CommandErrorKind::InvalidValue, None, message)
    }

    pub fn not_found(message: impl Into<String>) -> CommandError {
        CommandError::new(CommandErrorKind::NotFound, None, message)
    }

    pub fn refused(code: &str, message: impl Into<String>) -> CommandError {
        CommandError::new(CommandErrorKind::Refused, Some(code), message)
    }

    pub fn join(e: tauri::Error) -> CommandError {
        tracing::error!(error = %e, "background task failed");
        CommandError::new(CommandErrorKind::Platform, None, "background task failed")
    }

    pub fn from_adapter(e: AdapterError) -> CommandError {
        let code = e.code();
        let kind = match code {
            "invalid" => CommandErrorKind::InvalidValue,
            "bridgeUnavailable" | "noInstallation" => CommandErrorKind::Unavailable,
            "authFailed" | "authStillRunning" | "versionUnreadable" => CommandErrorKind::Cli,
            "io" | "spawnFailed" | "runtimeFiles" | "profileFiles" | "environment" | "bridge" => {
                CommandErrorKind::Platform
            }
            _ => CommandErrorKind::Refused,
        };
        CommandError::new(kind, Some(code), e.to_string())
    }

    /// From a vendor-neutral `CoreError` (`<code>: <message>` when an adapter set a code).
    pub fn from_core(e: CoreError) -> CommandError {
        let code = error_code(&e).map(str::to_string);
        let kind = match &e {
            CoreError::Invalid(_) => CommandErrorKind::InvalidValue,
            CoreError::NotFound(_) => CommandErrorKind::NotFound,
            CoreError::Policy(_) => CommandErrorKind::Refused,
            CoreError::Vendor(_) => CommandErrorKind::Cli,
            CoreError::Io(_) => CommandErrorKind::Platform,
        };
        let text = match &e {
            CoreError::Invalid(t)
            | CoreError::NotFound(t)
            | CoreError::Policy(t)
            | CoreError::Vendor(t)
            | CoreError::Io(t) => t.clone(),
        };
        let message = match &code {
            Some(c) => text.strip_prefix(&format!("{c}: ")).unwrap_or(&text).to_string(),
            None => text,
        };
        let kind = if code.as_deref() == Some("bridgeUnavailable") { CommandErrorKind::Unavailable } else { kind };
        CommandError { kind, code, message }
    }
}

impl From<StoreError> for CommandError {
    fn from(e: StoreError) -> Self {
        tracing::error!(error = %e, "store call failed");
        CommandError::new(CommandErrorKind::Storage, None, e.to_string())
    }
}

impl From<AdapterError> for CommandError {
    fn from(e: AdapterError) -> Self {
        CommandError::from_adapter(e)
    }
}

/// A runtime problem of the app (the strip over the content or Settings › About); the UI words it
/// from `code`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeWarning {
    /// "bridgeUnavailable", "bundledConptyMissing", "relayMissing", "relayNotInstalled",
    /// "providerVariablesIgnored", "parentSessionMarkers", "devCliOverride",
    /// "devCliOverrideRefused", "devFakeKnobs", "devElicitationHookOff", "databaseUnavailable",
    /// "identityUnavailable".
    pub code: String,
    /// Names or paths only, never values.
    pub detail: Option<String>,
}

pub struct Runtime {
    pub store: Arc<StoreHandle>,
    pub adapter: Arc<ClaudeAdapter>,
    pub sessions: SessionRegistry,
    pub terminals: TerminalRegistry,
    pub warnings: Mutex<Vec<RuntimeWarning>>,
    /// Launches, checks, sign-in, logout and removal per profile (ops.rs).
    pub profile_ops: Arc<ProfileOps>,
    /// Debug builds: the main webview accepts CDP (`MONOLITH_DEV_CDP=1`).
    pub cdp: bool,
    /// The app is ending ([`Runtime::set_ending`]).
    ending: AtomicBool,
    /// The policy views the UI watches (policy.rs).
    pub policy: crate::policy::PolicyWatch,
    /// The user's git and what runs with it (git/state.rs).
    pub git: crate::git::GitState,
    /// Who commits and pushes where (git_profiles/).
    pub git_identities: Arc<crate::git_profiles::GitIdentities>,
    /// The worktree operations in flight (worktrees.rs).
    pub worktrees: crate::worktrees::WorktreeState,
    /// When an account's limit resets (limits.rs).
    pub limits: Arc<crate::limits::LimitWatch>,
    /// The permission rules taken out in this run, for their Undo (permission_rules.rs).
    pub rule_undos: crate::permission_rules::RuleUndos,
    /// When each account's plan usage was last asked for (sessions/usage.rs).
    pub usage_reads: crate::sessions::usage::UsageReads,
    /// The account being linked (link.rs).
    pub links: crate::link::Links,
    /// What the UI is told of accounts and their limits (accounts.rs).
    pub account_events: crate::accounts::AccountEvents,
    /// The switches of "Chats may continue in" change one edit at a time: each reads, changes and
    /// writes the whole map (sessions/continue_in.rs).
    pub continue_edits: Mutex<()>,
}

fn warn(list: &mut Vec<RuntimeWarning>, code: &str, detail: Option<String>) {
    tracing::warn!(code, detail = detail.as_deref().unwrap_or(""), "runtime warning");
    list.push(RuntimeWarning { code: code.to_string(), detail });
}

impl Runtime {
    /// Builds the runtime (blocking: starts the bridge on the async runtime).
    pub fn start(paths: &Paths, store: Arc<StoreHandle>, cdp: bool) -> Arc<Runtime> {
        let mut warnings = Vec::new();
        let conpty = ConptyPreference::beside_current_exe();
        if let ConptyPreference::Bundled(dll) = &conpty
            && !bundled_files_present(dll)
        {
            warn(&mut warnings, "bundledConptyMissing", Some(dll.display().to_string()));
        }

        match store.as_ref() {
            StoreHandle::Sqlite(db) => startup_pass(db),
            StoreHandle::Memory { .. } => warn(&mut warnings, "databaseUnavailable", None),
        }
        let salt = identity_salt(&store);
        if let Err(e) = &salt {
            warn(&mut warnings, "identityUnavailable", Some(e.clone()));
        }

        let hub = match tauri::async_runtime::block_on(BridgeHub::start(bridge_config())) {
            Ok(hub) => {
                tracing::info!(port = hub.port(), "bridge listening on 127.0.0.1");
                Ok(hub)
            }
            Err(e) => {
                warn(&mut warnings, "bridgeUnavailable", Some(e.to_string()));
                Err(e.to_string())
            }
        };
        if let Ok(hub) = &hub
            && let Some(mut faults) = hub.take_faults()
        {
            tauri::async_runtime::spawn(async move {
                // Counted and logged by the hub (reason codes only); drained here.
                while faults.recv().await.is_some() {}
            });
        }

        let mut config = AdapterConfig::new(paths.clone(), crate::VERSION, String::new());
        config.identity_salt = salt;
        config.conpty = conpty;
        // The machine's managed-policy sources, read-only (policy.rs).
        config.policy = monolith_adapter_claude::policy::PolicyConfig::system();
        #[cfg(debug_assertions)]
        if let Some(exe) = std::env::var_os(DEV_CLI_OVERRIDE).filter(|v| !v.is_empty()) {
            let exe = PathBuf::from(exe);
            if is_fake_cli(&exe) {
                warn(&mut warnings, "devCliOverride", Some(exe.display().to_string()));
                config.exe_override = Some(exe);
                config.min_exe_bytes = 0;
                // Sessions take the user's default block, not this process's environment, so
                // fake-claude's knobs (passed by scripts/clean-env.mjs next to the override)
                // are added to a snapshot of it; the user's own FAKE_CLAUDE_* names are dropped
                // (env::build keeps the first of two equal names).
                let own = std::env::vars_os().filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)));
                let knobs = fake_cli_knobs(own);
                if !knobs.is_empty() {
                    let names = knobs.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>().join(", ");
                    match monolith_adapter_claude::env::user_default_environment() {
                        Ok(mut base) => {
                            base.retain(|(k, _)| !has_fake_knob_prefix(k));
                            base.extend(knobs);
                            config.base_env = monolith_adapter_claude::adapter::BaseEnv::Fixed(base);
                            warn(&mut warnings, "devFakeKnobs", Some(names));
                        }
                        Err(e) => warn(&mut warnings, "devFakeKnobs", Some(format!("{names} not passed: {e}"))),
                    }
                }
            } else {
                // Only the workspace-built fake-claude (scripts/clean-env.mjs checks the
                // same); never a way to script a real CLI.
                warn(&mut warnings, "devCliOverrideRefused", Some(exe.display().to_string()));
            }
        }
        #[cfg(debug_assertions)]
        if std::env::var(DEV_ELICITATION_HOOK).is_ok_and(|v| v.trim() == "0") {
            warn(&mut warnings, "devElicitationHookOff", None);
            config.elicitation_hook = false;
        }
        let adapter = Arc::new(ClaudeAdapter::new(config, hub));
        crate::settings::hand_to_chats(&store, &adapter);
        adapter.set_project_folders(crate::project_settings::for_launches(&store));

        if let Ok(env) = adapter.neutral_env() {
            let notices = env.notices();
            if !notices.provider.is_empty() {
                warn(&mut warnings, "providerVariablesIgnored", Some(notices.provider.join(", ")));
            }
        }
        let own: Vec<(String, String)> =
            std::env::vars_os().map(|(k, _)| (k.to_string_lossy().into_owned(), String::new())).collect();
        let markers = monolith_adapter_claude::env::own_process_markers(&own);
        if !markers.is_empty() {
            warn(&mut warnings, "parentSessionMarkers", Some(markers.join(", ")));
        }

        let exe_dir = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)).unwrap_or_default();
        let shipped = exe_dir.join(RELAY_FILE);
        let relay = if shipped.is_file() {
            match install_relay(&shipped, &paths.bin()) {
                Ok(installed) => Some(installed),
                Err(e) => {
                    warn(&mut warnings, "relayNotInstalled", Some(e.to_string()));
                    None
                }
            }
        } else {
            warn(&mut warnings, "relayMissing", Some(shipped.display().to_string()));
            None
        };

        let (git, git_identities) = crate::git_profiles::with_git(paths, &store, &adapter);
        // Without it SSH asks nothing: an unknown host key is a failure, a passphrase git's own
        // window's.
        git_identities.set_prompt(relay);
        let rt = Arc::new(Runtime {
            store,
            adapter,
            sessions: SessionRegistry::default(),
            terminals: TerminalRegistry::default(),
            warnings: Mutex::new(warnings),
            profile_ops: Arc::default(),
            cdp,
            ending: AtomicBool::new(false),
            policy: crate::policy::PolicyWatch::default(),
            git,
            git_identities,
            worktrees: crate::worktrees::WorktreeState::default(),
            limits: Arc::default(),
            rule_undos: crate::permission_rules::RuleUndos::default(),
            usage_reads: Default::default(),
            links: Default::default(),
            account_events: Default::default(),
            continue_edits: Mutex::new(()),
        });
        // Moves to another account the last run left half done; then, off the start, the copies
        // their forks no longer need.
        crate::sessions::continue_in::recover(&rt);
        let later = Arc::clone(&rt);
        if let Err(e) = std::thread::Builder::new()
            .name("move-copies".into())
            .spawn(move || crate::sessions::continue_in::release_all(&later))
        {
            tracing::warn!(error = %e, "cannot look at the copies of moved chats");
        }
        rt
    }

    /// A runtime over `paths` and `store` with no bridge and no CLI (unit tests).
    #[cfg(test)]
    pub fn for_tests(paths: &Paths, store: Arc<StoreHandle>) -> Arc<Runtime> {
        let config = AdapterConfig::new(paths.clone(), "0.0.0-test", "ab".repeat(32));
        let adapter = ClaudeAdapter::new(config, Err("no bridge in unit tests".into()));
        Runtime::for_tests_with(paths, store, Arc::new(adapter))
    }

    /// A CLI in `dir` that the adapter's file checks take and that is never started (unit tests
    /// whose command runner plays it): this system's program name, a native image's first bytes,
    /// executable where that matters.
    #[cfg(test)]
    pub fn stand_in_cli(dir: &Path) -> PathBuf {
        use monolith_adapter_claude::detect::EXE_NAME;
        let magic: &[u8] = if cfg!(windows) {
            b"MZ"
        } else if cfg!(target_os = "macos") {
            &[0xcf, 0xfa, 0xed, 0xfe]
        } else {
            b"\x7fELF"
        };
        let exe = dir.join(EXE_NAME);
        crate::git::tests::write_program_bytes(&exe, &[magic, b": a test stands in for it"].concat());
        exe
    }

    /// A runtime over `paths`, `store` and an adapter of the test's own (unit tests).
    #[cfg(test)]
    pub fn for_tests_with(paths: &Paths, store: Arc<StoreHandle>, adapter: Arc<ClaudeAdapter>) -> Arc<Runtime> {
        let (git, git_identities) = crate::git_profiles::with_git(paths, &store, &adapter);
        Arc::new(Runtime {
            store,
            adapter,
            sessions: SessionRegistry::default(),
            terminals: TerminalRegistry::default(),
            warnings: Mutex::new(Vec::new()),
            profile_ops: Arc::default(),
            cdp: false,
            ending: AtomicBool::new(false),
            policy: crate::policy::PolicyWatch::default(),
            git,
            git_identities,
            worktrees: crate::worktrees::WorktreeState::default(),
            limits: Arc::default(),
            rule_undos: crate::permission_rules::RuleUndos::default(),
            usage_reads: Default::default(),
            links: Default::default(),
            account_events: Default::default(),
            continue_edits: Mutex::new(()),
        })
    }

    /// While the privileged webview is open to CDP (debug builds, `MONOLITH_DEV_CDP=1`),
    /// anything a CDP client could drive must not reach a real CLI: sessions and sign-in
    /// terminals run only with the fake-claude override.
    pub fn check_cdp(&self) -> Result<(), CommandError> {
        if self.cdp && !self.adapter.config().exe_override.as_deref().is_some_and(is_fake_cli) {
            return Err(CommandError::refused(
                "devCdpActive",
                "the debug webview accepts CDP; sessions and sign-in terminals run only with the fake-claude override",
            ));
        }
        Ok(())
    }

    /// The app is ending: the user's quit goes on, or the event loop exits (quit.rs). Nothing starts
    /// then, and nothing brings the window back (tray.rs).
    pub fn is_ending(&self) -> bool {
        self.ending.load(Ordering::Acquire)
    }

    /// Starts the end, or takes it back when more has to be asked first.
    pub fn set_ending(&self, ending: bool) {
        self.ending.store(ending, Ordering::Release);
        self.profile_ops.close(ending);
    }

    /// For what reaches a running chat (a launch is refused by `profile_ops`).
    pub fn check_not_ending(&self) -> Result<(), CommandError> {
        if self.is_ending() { Err(crate::ops::quitting()) } else { Ok(()) }
    }

    pub fn db(&self) -> Result<&Store, CommandError> {
        match self.store.as_ref() {
            StoreHandle::Sqlite(db) => Ok(db),
            StoreHandle::Memory { .. } => Err(CommandError::new(
                CommandErrorKind::Unavailable,
                Some("databaseUnavailable"),
                "the database is not available; profiles and sessions cannot be saved",
            )),
        }
    }

    /// On app exit. A quit the user confirmed has already ended the chats (`app_quit`,
    /// quit.rs). Any other exit writes nothing to a chat (no user asked for it, hard
    /// constraint 4): every stdin closes at once (an end of input), then the job objects
    /// end what is left after `EXIT_GRACE` in total (a kill mid-save can empty
    /// `.claude.json`). Sign-in terminals are closed.
    pub fn shutdown_blocking(self: &Arc<Self>) {
        let chats: Vec<_> = self.sessions.all().into_iter().map(|s| Arc::clone(&s.chat)).collect();
        for t in self.terminals.all() {
            t.close();
        }
        if chats.is_empty() {
            return;
        }
        tracing::info!(sessions = chats.len(), "ending the remaining chats on exit");
        tauri::async_runtime::block_on(async move {
            let grace = monolith_adapter_claude::structured::EXIT_GRACE;
            let killed = monolith_adapter_claude::structured::end_all(&chats, None, grace).await;
            if killed > 0 {
                tracing::warn!(killed, "chats the job objects had to end on exit");
            }
        });
    }
}

/// The dev override names fake-claude (`fake-claude.exe`, `fake-claude` off Windows), not a real
/// CLI.
pub fn is_fake_cli(exe: &Path) -> bool {
    const FAKE_CLI: &str = if cfg!(windows) { "fake-claude.exe" } else { "fake-claude" };
    exe.file_name().is_some_and(|n| n.eq_ignore_ascii_case(FAKE_CLI))
}

/// The name starts with `FAKE_CLAUDE_` (any case).
#[cfg(any(debug_assertions, test))]
fn has_fake_knob_prefix(name: &str) -> bool {
    name.get(..DEV_FAKE_KNOB_PREFIX.len()).is_some_and(|p| p.eq_ignore_ascii_case(DEV_FAKE_KNOB_PREFIX))
}

/// fake-claude's knobs among `vars`, in order: names `FAKE_CLAUDE_[A-Z0-9_]+` (any case,
/// as `scripts/clean-env.mjs` accepts them). Other names, empty ones and names with `=`
/// are skipped.
#[cfg(any(debug_assertions, test))]
fn fake_cli_knobs(vars: impl IntoIterator<Item = (String, String)>) -> Vec<(String, String)> {
    vars.into_iter()
        .filter(|(name, _)| {
            has_fake_knob_prefix(name)
                && name.get(DEV_FAKE_KNOB_PREFIX.len()..).is_some_and(|rest| {
                    !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                })
        })
        .collect()
}

/// Startup pass over the store: expire cards left open, mark sessions that were running
/// as exited, and record both in their event logs (`interactionClosed` `sessionEnded`,
/// `processExited` and `statusChanged` `exited` with `appExit`), so a replay of such a chat
/// ends as it really did instead of "Working" with answerable cards.
fn startup_pass(db: &Store) {
    let ts = monolith_adapter_claude::session::now();
    let append = |session: &monolith_core::SessionId, kind: EventKind, payload: serde_json::Value| {
        let mut e = Event::new(session.clone(), ts, kind, EventSource::App, payload);
        if let Err(err) = db.append_event(&mut e) {
            tracing::warn!(error = %err, "cannot record the end of the last run");
        }
    };
    match db.open_interactions(None) {
        Ok(open) => {
            for req in &open {
                if let Err(e) = db.upsert_interaction(req, InteractionState::Expired) {
                    tracing::warn!(error = %e, "cannot expire an interaction");
                }
                append(
                    &req.session_id,
                    EventKind::InteractionClosed,
                    serde_json::json!({ "requestId": req.id, "reason": "sessionEnded" }),
                );
            }
            if !open.is_empty() {
                tracing::info!(count = open.len(), "expired interactions left open by the last run");
            }
        }
        Err(e) => tracing::warn!(error = %e, "cannot read open interactions"),
    }
    match db.list_sessions(&SessionFilter { include_archived: true, ..SessionFilter::default() }) {
        Ok(rows) => {
            for row in rows {
                let running = !matches!(row.session.status, SessionStatus::Exited | SessionStatus::Failed);
                if !running {
                    continue;
                }
                // The exit cut a turn or a wait (the sidebar's "Interrupted"); a chat idle at
                // its prompt only lost its process.
                let interrupted = !matches!(row.session.status, SessionStatus::Idle);
                if let Err(e) = db.set_session_status(&row.session.id, SessionStatus::Exited) {
                    tracing::warn!(error = %e, "cannot mark a stale session exited");
                }
                append(
                    &row.session.id,
                    EventKind::ProcessExited,
                    serde_json::json!({ "exitCode": null, "stopRequested": false, "idleExit": false, "appExit": true }),
                );
                append(
                    &row.session.id,
                    EventKind::StatusChanged,
                    serde_json::json!({
                        "state": "exited",
                        "reason": "appExit",
                        "interrupted": interrupted,
                        "status": SessionStatus::Exited,
                    }),
                );
            }
        }
        Err(e) => tracing::warn!(error = %e, "cannot list sessions"),
    }
}

/// The salt of the e-mail hashes, created once per installation: only when the store
/// says there is none. A read error, an unreadable stored value, a CSPRNG failure or a
/// failed save refuse identity operations instead (a new salt would turn every stored
/// pin into "another account"; there is no unsalted fallback).
fn identity_salt(store: &StoreHandle) -> Result<String, String> {
    identity_salt_with(
        || store.setting_get(SALT_KEY).map_err(|e| e.to_string()),
        |v| store.setting_set(SALT_KEY, v).map_err(|e| e.to_string()),
    )
}

fn identity_salt_with(
    get: impl FnOnce() -> Result<Option<serde_json::Value>, String>,
    set: impl FnOnce(&serde_json::Value) -> Result<(), String>,
) -> Result<String, String> {
    match get() {
        Ok(Some(v)) => match v.as_str() {
            Some(s) if is_salt(s) => Ok(s.to_string()),
            _ => Err("the stored identity salt is unreadable; identity checks stay off (nothing was changed)".into()),
        },
        Ok(None) => {
            let salt = identity::new_salt().map_err(|e| format!("no random salt from the OS: {e}"))?;
            set(&serde_json::Value::String(salt.clone()))
                .map_err(|e| format!("cannot save a new identity salt: {e}"))?;
            Ok(salt)
        }
        Err(e) => Err(format!("cannot read the identity salt: {e}")),
    }
}

fn is_salt(s: &str) -> bool {
    s.len() >= 32 && s.len() <= 256 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn sha256_file(path: &Path) -> std::io::Result<[u8; 32]> {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 << 10];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher.finalize().into())
}

/// Copies the shipped relay to `<bin>\monolith-relay.exe`, the protected folder git's SSH starts
/// it from. An existing copy is kept only when its SHA-256 equals the shipped file's; otherwise it
/// is replaced (written next to it, checked, then renamed over it).
pub fn install_relay(shipped: &Path, bin: &Path) -> std::io::Result<PathBuf> {
    let want = sha256_file(shipped)?;
    std::fs::create_dir_all(bin)?;
    let target = bin.join(RELAY_FILE);
    let is_plain_file = std::fs::symlink_metadata(&target).is_ok_and(|m| m.is_file() && !m.file_type().is_symlink());
    if is_plain_file && sha256_file(&target).ok() == Some(want) {
        return Ok(target);
    }
    let tmp = bin.join(format!("{RELAY_FILE}.{}.tmp", std::process::id()));
    let result = (|| {
        std::fs::copy(shipped, &tmp)?;
        if sha256_file(&tmp)? != want {
            return Err(std::io::Error::other("the copied relay does not match the shipped one"));
        }
        if std::fs::symlink_metadata(&target).is_ok_and(|m| m.file_type().is_symlink()) {
            std::fs::remove_file(&target)?;
        }
        std::fs::rename(&tmp, &target)?;
        if sha256_file(&target)? != want {
            return Err(std::io::Error::other("the installed relay does not match the shipped one"));
        }
        Ok(target.clone())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    } else {
        tracing::info!(relay = %target.display(), "relay installed");
    }
    result
}

// ---------------------------------------------------------------------------------------
// Status commands
// ---------------------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CliInfo {
    /// The executable sessions start (absolute), if one passes the gate.
    pub selected: Option<String>,
    pub version: Option<String>,
    /// The minimum version Monolith accepts.
    pub gate: String,
    pub meets_gate: bool,
    /// Why no install is usable.
    pub problem: Option<String>,
    /// The code of `problem`: `noInstallation`, `belowGate`, another of the adapter's error codes, or
    /// `detectionFailed` when the search itself could not run.
    pub problem_code: Option<String>,
    /// Every install found, in detection order (path, version, source, gate result).
    pub candidates: Vec<monolith_core::InstallCandidate>,
    /// A debug-build executable override is active (fake-claude).
    pub override_active: bool,
    /// Chats can show thinking summaries: the CLI is verified to take `--thinking-display`.
    /// While false, the setting "Thinking summaries" is off and says which version it needs.
    pub thinking_display: bool,
    /// The Claude Code version this build was verified with.
    pub verified_version: String,
}

/// The installed CLI: every candidate, the one launched, its version and the gate.
#[tauri::command]
#[specta::specta]
pub async fn cli_status(rt: State<'_, Arc<Runtime>>) -> Result<CliInfo, CommandError> {
    let s = rt.adapter.cli_status().await;
    Ok(CliInfo {
        selected: s.selected.map(|p| p.display().to_string()),
        version: s.version,
        gate: s.gate,
        meets_gate: s.meets_gate,
        problem: s.problem,
        problem_code: s.problem_code.map(str::to_string),
        candidates: s.installation.candidates,
        override_active: s.override_active,
        thinking_display: monolith_adapter_claude::adapter::THINKING_DISPLAY_FLAG_VERIFIED,
        verified_version: monolith_adapter_claude::reports::VERIFIED_CLI_VERSION.to_string(),
    })
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    /// The loopback bridge's port, when it runs.
    pub bridge_port: Option<u16>,
    /// Requests the bridge refused since start (reason codes are in the log).
    pub bridge_rejected: u64,
    pub bundled_conpty: bool,
    pub running_sessions: u32,
    pub warnings: Vec<RuntimeWarning>,
}

/// Bridge, pseudo console, running sessions and runtime warnings.
#[tauri::command]
#[specta::specta]
pub async fn runtime_status(rt: State<'_, Arc<Runtime>>) -> Result<RuntimeStatus, CommandError> {
    let hub = rt.adapter.hub();
    let bundled = match &rt.adapter.config().conpty {
        ConptyPreference::Bundled(dll) => bundled_files_present(dll),
        ConptyPreference::Inbox => false,
    };
    Ok(RuntimeStatus {
        bridge_port: hub.map(|h| h.port()),
        bridge_rejected: hub.map_or(0, |h| h.rejected_total()),
        bundled_conpty: bundled,
        running_sessions: u32::try_from(rt.sessions.running()).unwrap_or(u32::MAX),
        warnings: rt.warnings.lock().map(|w| w.clone()).unwrap_or_default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The relay runs from `<MONOLITH_HOME>\bin`; a copy that differs from the shipped file is
    /// replaced, an equal one kept.
    #[test]
    fn the_relay_is_installed_into_bin_and_verified_by_hash() {
        let tmp = tempfile::tempdir().unwrap();
        let shipped = tmp.path().join("app dir with spaces").join(RELAY_FILE);
        std::fs::create_dir_all(shipped.parent().unwrap()).unwrap();
        std::fs::write(&shipped, b"MZ relay v1").unwrap();
        let bin = tmp.path().join("home").join("bin");
        let installed = install_relay(&shipped, &bin).unwrap();
        assert_eq!(installed, bin.join(RELAY_FILE));
        assert_eq!(std::fs::read(&installed).unwrap(), b"MZ relay v1");
        let stamp = std::fs::metadata(&installed).unwrap().modified().unwrap();
        // Same bytes: kept as it is.
        assert_eq!(install_relay(&shipped, &bin).unwrap(), installed);
        assert_eq!(std::fs::metadata(&installed).unwrap().modified().unwrap(), stamp);
        // A tampered or older copy is replaced.
        std::fs::write(&installed, b"MZ tampered").unwrap();
        install_relay(&shipped, &bin).unwrap();
        assert_eq!(std::fs::read(&installed).unwrap(), b"MZ relay v1");
        std::fs::write(&shipped, b"MZ relay v2").unwrap();
        install_relay(&shipped, &bin).unwrap();
        assert_eq!(std::fs::read(&installed).unwrap(), b"MZ relay v2");
        assert_eq!(std::fs::read_dir(&bin).unwrap().count(), 1, "no temporary file left");
        assert!(install_relay(&tmp.path().join("missing.exe"), &bin).is_err());
    }

    #[test]
    fn core_errors_keep_their_codes() {
        let e = CommandError::from_core(CoreError::Policy("profileBusy: profile x already runs 4 sessions".into()));
        assert_eq!(e.kind, CommandErrorKind::Refused);
        assert_eq!(e.code.as_deref(), Some("profileBusy"));
        assert_eq!(e.message, "profile x already runs 4 sessions");
        let e = CommandError::from_core(CoreError::Io("plain".into()));
        assert_eq!(e.kind, CommandErrorKind::Platform);
        assert_eq!(e.code, None);
        let e = CommandError::from_adapter(AdapterError::BridgeUnavailable("bind failed".into()));
        assert_eq!(e.kind, CommandErrorKind::Unavailable);
        let json = serde_json::to_value(CommandError::refused("x", "y")).unwrap();
        assert_eq!(json, serde_json::json!({ "kind": "refused", "code": "x", "message": "y" }));
    }

    /// With CDP on, sessions and sign-in terminals need the fake CLI.
    #[test]
    fn cdp_allows_only_the_fake_cli() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let Ok(mut rt) = Arc::try_unwrap(Runtime::for_tests(&paths, Arc::new(StoreHandle::memory(false)))) else {
            panic!("a fresh runtime has one owner")
        };
        assert!(rt.check_cdp().is_ok(), "CDP off");
        rt.cdp = true;
        assert_eq!(rt.check_cdp().unwrap_err().code.as_deref(), Some("devCdpActive"));
        let cases = if cfg!(windows) {
            [(r"C:\w\target\debug\fake-claude.exe", true), (r"C:\Users\u\.local\bin\claude.exe", false)]
        } else {
            [("/w/target/debug/fake-claude", true), ("/Users/u/.local/bin/claude", false)]
        };
        for (exe, ok) in cases {
            let mut config = rt.adapter.config().clone();
            config.exe_override = Some(PathBuf::from(exe));
            rt.adapter = Arc::new(ClaudeAdapter::new(config, Err("no bridge".into())));
            assert_eq!(rt.check_cdp().is_ok(), ok, "{exe}");
            assert_eq!(is_fake_cli(Path::new(exe)), ok);
        }
    }

    /// Only fake-claude's knobs reach the dev override's sessions; names as given.
    #[test]
    fn only_fake_claude_knobs_are_passed_on() {
        let vars = [
            ("FAKE_CLAUDE_MCP", "mixed"),
            ("RUST_LOG", "debug"),
            ("fake_claude_extensions", "rich"),
            ("FAKE_CLAUDE_", "empty rest"),
            ("FAKE_CLAUDEX", "lookalike"),
            ("XFAKE_CLAUDE_MCP", "prefixed"),
            ("FAKE_CLAUDE_A=B", "equals"),
            ("FAKE_CLAUDE_A-B", "dash"),
            ("FAKE_CLAUDE_\u{c9}", "non-ascii"),
            ("", "empty"),
            ("FAKE", "short"),
            ("FAKE_CLAUDE_LOGIN_MS", ""),
        ];
        let knobs = fake_cli_knobs(vars.map(|(k, v)| (k.to_string(), v.to_string())));
        let names: Vec<&str> = knobs.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(names, ["FAKE_CLAUDE_MCP", "fake_claude_extensions", "FAKE_CLAUDE_LOGIN_MS"]);
        assert_eq!(knobs[0].1, "mixed");
        assert!(has_fake_knob_prefix("fake_claude_x") && !has_fake_knob_prefix("FAKE_CLAUD"));
    }

    /// The salt is created only when none is stored; a read error or an
    /// unreadable value refuses identity operations and never overwrites it.
    #[test]
    fn the_identity_salt_is_never_overwritten() {
        let db = Arc::new(StoreHandle::memory(false));
        let first = identity_salt(&db).unwrap();
        assert_eq!(first.len(), 64);
        assert_eq!(identity_salt(&db).unwrap(), first, "kept across starts");
        db.setting_set(SALT_KEY, &serde_json::json!(42)).unwrap();
        assert!(identity_salt(&db).is_err());
        assert_eq!(db.setting_get(SALT_KEY).unwrap(), Some(serde_json::json!(42)), "not overwritten");
        db.setting_set(SALT_KEY, &serde_json::json!("short")).unwrap();
        assert!(identity_salt(&db).is_err());

        // A store that fails to read: refused, nothing written.
        let err = identity_salt_with(|| Err("disk I/O error".into()), |_| panic!("must not write")).unwrap_err();
        assert!(err.contains("cannot read"), "{err}");
        let err = identity_salt_with(|| Ok(None), |_| Err("read-only".into())).unwrap_err();
        assert!(err.contains("cannot save"), "{err}");
    }

    #[test]
    fn the_startup_pass_expires_cards_and_stale_sessions() {
        use monolith_core::*;
        let db = Store::open_in_memory().unwrap();
        let profile = Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "P".into(),
            color: "#fff".into(),
            home_dir: None,
            identity_pin: None,
            created_at: Timestamp(1),
        };
        db.upsert_profile(&profile).unwrap();
        let project = Project { id: ProjectId::new("p"), name: "p".into(), path: PathBuf::from(r"C:\p"), repo: None };
        db.upsert_project(&project).unwrap();
        let session = Session {
            id: SessionId::new("s1"),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id.clone(),
            project_id: project.id.clone(),
            worktree_id: None,
            vendor_sessions: vec![],
            title: String::new(),
            status: SessionStatus::Working,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: None,
            fork: None,
            moves: Vec::new(),
        };
        db.upsert_session(&session).unwrap();
        // A second chat sat idle at its prompt: the exit ends its process, no turn.
        let idle = Session { id: SessionId::new("s2"), status: SessionStatus::Idle, ..session.clone() };
        db.upsert_session(&idle).unwrap();
        let req = InteractionRequest {
            id: RequestId::new("r1"),
            session_id: session.id.clone(),
            item_id: None,
            kind: InteractionKind::Permission,
            title: "Bash".into(),
            payload: serde_json::json!({}),
            options: vec![],
            form: None,
            expires_at: None,
        };
        db.upsert_interaction(&req, InteractionState::Open).unwrap();
        startup_pass(&db);
        assert!(db.open_interactions(None).unwrap().is_empty());
        assert_eq!(db.get_session(&session.id).unwrap().unwrap().status, SessionStatus::Exited);
        // The log says how the last run ended, so a replay does not show it as running.
        let kinds: Vec<EventKind> = db.events_after(&session.id, 0, 100).unwrap().into_iter().map(|e| e.kind).collect();
        assert_eq!(kinds, vec![EventKind::InteractionClosed, EventKind::ProcessExited, EventKind::StatusChanged]);
        startup_pass(&db);
        assert_eq!(db.events_after(&session.id, 0, 100).unwrap().len(), 3, "a second pass adds nothing");
        // The sidebar reads the working chat as interrupted, the idle one as idle.
        let rows = db.list_sessions(&SessionFilter::default()).unwrap();
        let flag = |id: &str| rows.iter().find(|r| r.session.id.as_str() == id).map(|r| r.interrupted);
        assert_eq!((flag("s1"), flag("s2")), (Some(true), Some(false)));
        assert_eq!(db.get_session(&idle.id).unwrap().unwrap().status, SessionStatus::Exited);
    }
}
