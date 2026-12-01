//! Accounts on top of the CLI: a profile
//! that is being linked, the login terminal's command, the no-console sign-in, "Check sign-in",
//! logout and removal of Monolith-owned folders.
//!
//! Sign-in state comes only from `claude auth status` (hard constraint 2). The CLI runs
//! its own sign-in in a terminal the user drives; Monolith never chooses a login method,
//! never answers a screen and never reads credential or account files.
//!
//! **Linking**: a new profile's folder carries a
//! marker ([`LINK_MARKER`]) from its first moment on, and the marker goes once the account is
//! stored. A folder with a marker and no stored account is a link that did not end: the next start
//! finds it ([`ClaudeAdapter::pending_links`]). A cancel says so in the marker before it does
//! anything else ([`ClaudeAdapter::mark_link_cancelled`]): such a folder is never stored.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use monolith_core::{AuthStatus, CommandSpec, IdentityPin, Profile, ProfileId, ProviderId, Timestamp};
use serde::{Deserialize, Serialize};

use crate::adapter::{AdapterError, ClaudeAdapter};
use crate::auth::{self, IdentityMismatch};
use crate::detect::path_inside;
use crate::facts::AccountFacts;
use crate::identity::{self, PinMismatch};
use crate::profiles::{self, LOGIN_FOLDER};
use crate::runner::RunRequest;

/// What "Check sign-in" found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SignInVerdict {
    /// Signed in with claude.ai in the expected folder; matches the pin if there is one.
    SignedIn,
    NotSignedIn,
    /// Signed in, but not in a way a session may start with (method, folder).
    Mismatch(IdentityMismatch),
    /// Signed in correctly, but to another account or organization than the pin.
    Changed(PinMismatch),
}

impl SignInVerdict {
    pub fn code(&self) -> &'static str {
        match self {
            SignInVerdict::SignedIn => "signedIn",
            SignInVerdict::NotSignedIn => "notSignedIn",
            SignInVerdict::Mismatch(_) => "mismatch",
            SignInVerdict::Changed(_) => "changed",
        }
    }

    /// Signed in with something else than a claude.ai subscription (an API key, a provider).
    pub fn wrong_method(&self) -> bool {
        matches!(self, SignInVerdict::Mismatch(IdentityMismatch::AuthMethod { .. }))
    }

    pub fn message(&self) -> Option<String> {
        match self {
            SignInVerdict::SignedIn | SignInVerdict::NotSignedIn => None,
            SignInVerdict::Mismatch(m) => Some(m.to_string()),
            SignInVerdict::Changed(m) => Some(m.to_string()),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignInCheck {
    pub status: AuthStatus,
    pub verdict: SignInVerdict,
    /// A pin from this check, present when the identity check passed (`SignedIn` or
    /// `Changed`); the caller stores it for `SignedIn`, and for `Changed` only after the
    /// user confirmed the new account.
    pub pin: Option<IdentityPin>,
    /// What the check said of the account, to show; the caller keeps it
    /// ([`ClaudeAdapter::account_facts`]) only where the account is its own.
    pub facts: AccountFacts,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LogoutOutcome {
    pub exit_code: Option<i32>,
    /// `auth status` afterwards reports no login.
    pub signed_out: bool,
}

/// The file that says a profile folder belongs to a link (`profiles\<id>\link-pending.json`).
pub const LINK_MARKER: &str = "link-pending.json";

/// What the marker keeps: enough to finish a link whose sign-in worked when the app ended.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LinkMarker {
    provider: ProviderId,
    label: String,
    color: String,
    created_at: Timestamp,
    /// The user cancelled the link.
    cancelled: bool,
}

/// A link that did not end, as the next start finds it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LeftLink {
    /// Not stored; no label when the marker could not be read (nothing was signed in under it).
    pub profile: Profile,
    /// The user cancelled it: it is never stored, whatever its sign-in says.
    pub cancelled: bool,
}

/// How long `claude auth logout` may run before Monolith stops waiting (never killed).
pub const LOGOUT_TIMEOUT: Duration = Duration::from_secs(60);

fn join<T>(r: Result<T, tokio::task::JoinError>) -> Result<T, AdapterError> {
    r.map_err(|e| AdapterError::Io(format!("background task failed: {e}")))
}

impl ClaudeAdapter {
    /// A new profile that is being linked: an id, its folders under the protected `profiles\`
    /// folder with the marker in them before anything else, and the retention pin.
    /// Not signed in yet.
    pub fn new_profile(&self, label: &str, color: &str, now: Timestamp) -> Result<Profile, AdapterError> {
        let label = check_label(label)?;
        check_color(color)?;
        let paths = &self.config.paths;
        let id = loop {
            let mut raw = [0u8; 5];
            getrandom::fill(&mut raw).map_err(|e| AdapterError::Io(e.to_string()))?;
            let id = ProfileId::from_random(raw);
            if !paths.profile_root(&id).exists() {
                break id;
            }
        };
        let marker = LinkMarker {
            provider: ProviderId::new(crate::PROVIDER_ID),
            label,
            color: color.to_string(),
            created_at: now,
            cancelled: false,
        };
        self.write_link_marker(&id, &marker)?;
        profiles::create_profile(paths, &id, None)?;
        Ok(self.linking_profile(&id, marker))
    }

    /// The profile a marker stands for, not stored yet.
    fn linking_profile(&self, id: &ProfileId, marker: LinkMarker) -> Profile {
        Profile {
            id: id.clone(),
            provider_id: marker.provider,
            label: marker.label,
            color: marker.color,
            home_dir: Some(self.config.paths.profile_config_dir(id)),
            identity_pin: None,
            created_at: marker.created_at,
        }
    }

    fn link_marker(&self, id: &ProfileId) -> PathBuf {
        self.config.paths.profile_root(id).join(LINK_MARKER)
    }

    fn write_link_marker(&self, id: &ProfileId, marker: &LinkMarker) -> Result<(), AdapterError> {
        let io = |e: std::io::Error| AdapterError::Io(e.to_string());
        crate::platform::protect_directory(&self.config.paths.profiles()).map_err(io)?;
        std::fs::create_dir_all(self.config.paths.profile_root(id)).map_err(io)?;
        let text = serde_json::to_vec(marker).map_err(|e| AdapterError::Io(e.to_string()))?;
        let mut file =
            std::fs::OpenOptions::new().write(true).create_new(true).open(self.link_marker(id)).map_err(io)?;
        file.write_all(&text).and_then(|()| file.sync_all()).map_err(io)
    }

    /// The user cancelled the link: from now on its folder is never stored, whatever its sign-in
    /// says, also by the next start when the app ends before the folder is gone. The marker is
    /// replaced as a whole (a new file, synced, renamed over it).
    pub fn mark_link_cancelled(&self, id: &ProfileId) -> Result<(), AdapterError> {
        let io = |e: std::io::Error| AdapterError::Io(e.to_string());
        let path = self.link_marker(id);
        let text = std::fs::read(&path).map_err(io)?;
        let mut marker: LinkMarker =
            serde_json::from_slice(&text).map_err(|e| AdapterError::Io(format!("the link's marker: {e}")))?;
        marker.cancelled = true;
        let text = serde_json::to_vec(&marker).map_err(|e| AdapterError::Io(e.to_string()))?;
        let next = path.with_extension("json.next");
        let mut file = std::fs::File::create(&next).map_err(io)?;
        file.write_all(&text).and_then(|()| file.sync_all()).map_err(io)?;
        drop(file);
        std::fs::rename(&next, &path).map_err(io)
    }

    /// The account is stored: its folder is no link any more. Idempotent.
    pub fn clear_link_marker(&self, id: &ProfileId) -> Result<(), AdapterError> {
        match std::fs::remove_file(self.link_marker(id)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(AdapterError::Io(e.to_string())),
            _ => Ok(()),
        }
    }

    /// The links that did not end (blocking): every profile folder with a marker. A marker that
    /// cannot be read gives no label; nothing was signed in under it (it is written first).
    pub fn pending_links(&self) -> Vec<LeftLink> {
        let Ok(entries) = std::fs::read_dir(self.config.paths.profiles()) else { return Vec::new() };
        entries
            .flatten()
            .filter_map(|entry| entry.file_name().into_string().ok())
            .map(ProfileId::new)
            .filter(|id| id.is_valid() && !id.is_default())
            .filter_map(|id| {
                let text = std::fs::read(self.link_marker(&id)).ok()?;
                let marker = serde_json::from_slice(&text).unwrap_or_else(|_| LinkMarker {
                    provider: ProviderId::new(crate::PROVIDER_ID),
                    label: String::new(),
                    color: String::new(),
                    created_at: Timestamp(0),
                    cancelled: false,
                });
                let cancelled = marker.cancelled;
                Some(LeftLink { profile: self.linking_profile(&id, marker), cancelled })
            })
            .collect()
    }

    /// The login terminal's command (blocking: resolves the CLI). A first sign-in runs
    /// plain `claude` (the CLI shows its theme, trust and login screens); a re-login runs
    /// `claude auth login`. No method flag is passed: the CLI's own chooser
    /// stays (hard constraint 1). The environment is the profile's, without the bridge.
    ///
    /// Plain `claude` ends at the TUI prompt, where the user could start an agent, so it
    /// gets a generated `--settings` file in `runtime\login-<id>\` (no hooks, plugin or
    /// bridge; the provider guard, the retention pin and the deny rules for
    /// other profiles and accounts) and the deny rules on `--disallowedTools`. The caller
    /// removes the folder when the terminal ends ([`Self::remove_login_runtime`]; the
    /// startup sweep catches leftovers). `claude auth login` runs no agent and gets none.
    pub fn login_command(&self, profile: &Profile, relogin: bool) -> Result<CommandSpec, AdapterError> {
        let cli = self.resolve_cli_blocking()?;
        let base = self.base_env()?;
        let mut spec =
            profiles::login_spec(&self.config.paths, profile, &cli.exe, &base, &self.config.monolith_version)?;
        if relogin {
            spec.args = vec!["auth".into(), "login".into()];
            return Ok(spec);
        }
        let others = self.other_profile_ids(&profile.id);
        let (other_account_dirs, other_account_files) = self.other_accounts(profile, &base);
        let user_profile = self.user_profile_dir();
        let account = match (&profile.home_dir, &user_profile) {
            (Some(dir), _) => crate::plugin::OwnAccount::Profile { config_dir: dir },
            (None, Some(home)) => crate::plugin::OwnAccount::Default { user_profile: home },
            (None, None) => return Err(AdapterError::Invalid(format!("{} is not set", crate::env::HOME_VAR))),
        };
        let session = login_runtime_id(&profile.id);
        let plan = crate::plugin::SessionPlan {
            main_checkout: None,
            paths: &self.config.paths,
            session: &session,
            profile: &profile.id,
            account,
            other_profiles: &others,
            other_account_dirs: &other_account_dirs,
            other_account_files: &other_account_files,
            bridge_port: None,
            managed_cleanup: false,
            decision_timeout_s: crate::plugin::DEFAULT_DECISION_TIMEOUT_S,
            ultracode: false,
            checklist: false,
            choices: None,
        };
        let generated = crate::plugin::generate_session(&plan)?;
        let mut args = generated.disallowed_tools_args();
        args.extend(generated.args.iter().cloned());
        spec.args = args;
        Ok(spec)
    }

    /// The login terminal's generated folder (`runtime\login-<id>\`).
    pub fn login_runtime_dir(&self, id: &ProfileId) -> PathBuf {
        self.config.paths.session_runtime(&login_runtime_id(id))
    }

    /// The no-console sign-in: `claude auth
    /// login` on pipes, with the profile's environment in `profiles\<id>\login\`, no
    /// window, no input. No method flag is passed (claude.ai is the CLI's default;
    /// hard constraint 1). The CLI opens the browser itself. Its output is
    /// drained and dropped: never parsed, stored or logged (hard constraint 2); only the
    /// exit code counts, then "Check sign-in" decides. A CLI that needs a console (it asks
    /// for a method, or for a pasted code) fails here; the dialog then offers the console.
    pub fn login_process(&self, profile: &Profile) -> Result<LoginProcess, AdapterError> {
        let cli = self.resolve_cli_blocking()?;
        let base = self.base_env()?;
        let spec = profiles::login_spec(&self.config.paths, profile, &cli.exe, &base, &self.config.monolith_version)?;
        let cwd = spec.cwd.ok_or_else(|| AdapterError::Invalid("the sign-in needs a working folder".into()))?;
        let config = login_pipe_config(spec.program, spec.env, cwd);
        let child = monolith_pty::process::PipeChild::spawn(&config).map_err(|e| AdapterError::Spawn(e.to_string()))?;
        // Nothing is ever typed into the sign-in.
        drop(child.take_stdin());
        for (name, pipe) in [("stdout", child.take_stdout()), ("stderr", child.take_stderr())] {
            if let Some(mut pipe) = pipe {
                let _ = std::thread::Builder::new().name(format!("login-{name}")).spawn(move || {
                    let _ = std::io::copy(&mut pipe, &mut std::io::sink());
                });
            }
        }
        tracing::info!(profile = %profile.id, pid = child.pid(), "no-console sign-in started");
        Ok(LoginProcess { child })
    }

    /// Removes the login terminal's generated folder (after the terminal ended).
    pub fn remove_login_runtime(&self, id: &ProfileId) -> bool {
        crate::session::remove_runtime_dir(&self.login_runtime_dir(id))
    }

    /// The folder the profile's CLI commands run in (`profiles\<id>\login\`).
    fn login_dir(&self, id: &ProfileId) -> Result<PathBuf, AdapterError> {
        let dir = self.config.paths.profile_root(id).join(LOGIN_FOLDER);
        crate::platform::protect_directory(&self.config.paths.profiles())
            .map_err(|e| AdapterError::Io(e.to_string()))?;
        std::fs::create_dir_all(&dir).map_err(|e| AdapterError::Io(e.to_string()))?;
        Ok(dir)
    }

    pub(crate) fn user_profile_dir(&self) -> Option<PathBuf> {
        self.base_env()
            .ok()?
            .into_iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(crate::env::HOME_VAR))
            .map(|(_, v)| PathBuf::from(v))
            .filter(|p| !p.as_os_str().is_empty())
    }

    /// "Check sign-in": `auth status` with the profile's
    /// environment; claude.ai in the profile's folder; compared with the pin if any.
    pub async fn check_sign_in(self: &Arc<Self>, profile: &Profile) -> Result<SignInCheck, AdapterError> {
        let cli = self.resolve_cli().await?;
        let env = self.profile_env(profile)?;
        let cwd = self.login_dir(&profile.id)?;
        let hold = self.cli_lock(&profile.id).await?;
        let (observed, facts) = self.observe_identity(&cli.exe, &env, &cwd, &hold).await?;
        drop(hold);
        let expected = profile
            .home_dir
            .clone()
            .or_else(|| profile.identity_pin.as_ref().map(|p| p.config_directory.clone()))
            .or_else(|| self.user_profile_dir().map(|h| auth::default_config_dir(&h)));
        Ok(SignInCheck { facts, ..verdict(&observed, expected.as_deref(), profile.identity_pin.as_ref()) })
    }

    /// `claude auth logout` with the profile's environment, on the user's click, then
    /// `auth status` to confirm. The CLI also removes the profile's MCP logins and plugin
    /// secrets; the UI says so before.
    ///
    /// Refused unless the environment carries the profile's own Monolith-created
    /// `CLAUDE_CONFIG_DIR` (`profiles\<id>\claude`): without it the CLI would sign out the
    /// user's machine-wide login (the adopted default login is only forgotten, never
    /// logged out).
    pub async fn logout(self: &Arc<Self>, profile: &Profile) -> Result<LogoutOutcome, AdapterError> {
        let env = self.profile_env(profile)?;
        let own = self.config.paths.profile_config_dir(&profile.id);
        let env_dir = env
            .pairs()
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("CLAUDE_CONFIG_DIR"))
            .map(|(_, v)| PathBuf::from(v));
        let own_folder = env_dir.is_some_and(|d| auth::paths_equivalent(&d, &own))
            && profile.home_dir.as_deref().is_some_and(|h| auth::paths_equivalent(h, &own));
        if profile.id.is_default() || !own_folder {
            return Err(AdapterError::LogoutRefused(
                "claude auth logout runs only for a Monolith profile with its own folder; it would sign out the login your terminal and editor use".into(),
            ));
        }
        let cli = self.resolve_cli().await?;
        let cwd = self.login_dir(&profile.id)?;
        let hold = self.cli_lock(&profile.id).await?;
        let runner = Arc::clone(&self.runner);
        let request = RunRequest {
            program: cli.exe.clone(),
            args: vec!["auth".into(), "logout".into()],
            env: env.pairs().to_vec(),
            cwd: cwd.clone(),
            timeout: LOGOUT_TIMEOUT,
            kill_on_timeout: false,
            hold: Some(hold.handle()),
            stdin: None,
        };
        let out = join(tokio::task::spawn_blocking(move || runner.run(&request)).await)?.map_err(|e| match e {
            crate::runner::RunError::Timeout(d) => AdapterError::Auth(auth::AuthError::StillRunning(d)),
            other => AdapterError::Auth(auth::AuthError::Run(other.to_string())),
        })?;
        // Only "signed in or not" is needed here: no e-mail hash, so this works without the
        // identity salt too.
        let runner = Arc::clone(&self.runner);
        let (exe, env2, cwd2, timeout, handle) =
            (cli.exe.clone(), env.clone(), cwd.clone(), self.config.auth_timeout, hold.handle());
        let status = join(
            tokio::task::spawn_blocking(move || {
                auth::auth_status_held(&*runner, &exe, &env2, &cwd2, timeout, Some(handle))
            })
            .await,
        )??;
        drop(hold);
        Ok(LogoutOutcome { exit_code: out.exit_code, signed_out: !status.logged_in })
    }

    /// Deletes the folders Monolith created for a profile (after logout; the
    /// only operation allowed to delete a whole config folder). Returns whether
    /// anything was deleted. The default login's own folder (`~\.claude`, or a persisted
    /// `CLAUDE_CONFIG_DIR`) is never touched: only `profiles\default\` (temp and login
    /// folders) goes.
    pub fn remove_profile_files(&self, profile: &Profile) -> Result<bool, AdapterError> {
        let paths = &self.config.paths;
        if !profile.id.is_valid() {
            return Err(AdapterError::Invalid(format!("profile id {:?}", profile.id.as_str())));
        }
        let root = paths.profile_root(&profile.id);
        if !path_inside(&root, &paths.profiles()) {
            return Err(AdapterError::Refused("the profile folder is outside Monolith's profiles folder".into()));
        }
        if let Some(home) = &profile.home_dir {
            if !profile.id.is_default() && !auth::paths_equivalent(home, &paths.profile_config_dir(&profile.id)) {
                return Err(AdapterError::Refused(
                    "the profile's config folder is not one Monolith created; nothing was deleted".into(),
                ));
            }
            if profile.id.is_default() && path_inside(home, &root) {
                return Err(AdapterError::Refused("the default login's folder is never deleted".into()));
            }
        }
        if !root.exists() {
            return Ok(false);
        }
        std::fs::remove_dir_all(&root)
            .map_err(|e| AdapterError::Io(format!("cannot delete {}: {e}", root.display())))?;
        Ok(true)
    }
}

fn login_runtime_id(id: &ProfileId) -> monolith_core::SessionId {
    monolith_core::SessionId::new(format!("login-{id}"))
}

/// Builds the verdict for an observation.
fn verdict(
    observed: &identity::ObservedIdentity,
    expected_dir: Option<&Path>,
    pin: Option<&IdentityPin>,
) -> SignInCheck {
    let status = observed.status.clone();
    if !status.logged_in {
        return SignInCheck { status, verdict: SignInVerdict::NotSignedIn, pin: None, facts: AccountFacts::default() };
    }
    if let Err(m) = auth::check_identity(&status, expected_dir) {
        let verdict = match m {
            IdentityMismatch::NotLoggedIn => SignInVerdict::NotSignedIn,
            other => SignInVerdict::Mismatch(other),
        };
        return SignInCheck { status, verdict, pin: None, facts: AccountFacts::default() };
    }
    let fresh = observed.pin(crate::session::now());
    let verdict = match pin.map(|p| identity::check_pin(p, observed)) {
        Some(Err(m)) => SignInVerdict::Changed(m),
        _ => SignInVerdict::SignedIn,
    };
    SignInCheck { status, verdict, pin: Some(fresh), facts: AccountFacts::default() }
}

/// How the no-console sign-in runs: `claude auth login` on pipes in a kill-on-close job
/// whose children break away silently, so the browser the CLI starts (when none was
/// running) is not in the job and survives the sign-in's end and its Cancel.
pub fn login_pipe_config(
    program: std::path::PathBuf,
    env: Vec<(String, String)>,
    cwd: std::path::PathBuf,
) -> monolith_pty::process::PipeConfig {
    let mut config = monolith_pty::process::PipeConfig::new(program, vec!["auth".into(), "login".into()], env, cwd);
    config.silent_breakaway = true;
    config
}

/// A running no-console sign-in ([`ClaudeAdapter::login_process`]).
#[derive(Debug)]
pub struct LoginProcess {
    child: monolith_pty::process::PipeChild,
}

impl LoginProcess {
    /// A no-console CLI command that waits on the user's browser (`auth login`, `mcp
    /// login`, [`crate::mcp_login`]).
    pub(crate) fn new(child: monolith_pty::process::PipeChild) -> LoginProcess {
        LoginProcess { child }
    }

    pub fn pid(&self) -> u32 {
        self.child.pid()
    }

    /// Waits up to `timeout` (`None`: until it exits); the exit code if it exited.
    pub fn wait(&self, timeout: Option<Duration>) -> Option<u32> {
        self.child.wait(timeout)
    }

    /// The user cancelled: ends the sign-in and its descendants (the job).
    pub fn terminate(&self) {
        self.child.terminate();
    }
}

/// The longest account name, in characters.
pub const MAX_LABEL_CHARS: usize = 40;

/// An account's name as it is kept: 1 to 40 printable characters, without the spaces around it.
/// The UI's `labelProblem` (lib/accounts/names.ts) is the same rule; both are tested with
/// `fixtures/accounts/labels.json`.
pub fn check_label(label: &str) -> Result<String, AdapterError> {
    let label = label.trim();
    let unprintable = |c: char| c.is_control() || crate::stream::hidden(c);
    if label.is_empty() || label.chars().count() > MAX_LABEL_CHARS || label.chars().any(unprintable) {
        return Err(AdapterError::Invalid(format!("the name must be 1-{MAX_LABEL_CHARS} printable characters")));
    }
    Ok(label.to_string())
}

/// An account's colour: `#rgb` or `#rrggbb`.
pub fn check_color(color: &str) -> Result<(), AdapterError> {
    let hex = color.strip_prefix('#').unwrap_or("");
    if (hex.len() == 3 || hex.len() == 6) && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err(AdapterError::Invalid("the colour must be #rgb or #rrggbb".into()))
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::auth::parse_auth_report;
    use crate::identity::ObservedIdentity;

    fn obs(json: &str) -> ObservedIdentity {
        ObservedIdentity::from_report(parse_auth_report(json, Some(0)).unwrap(), "salt")
    }

    #[test]
    fn the_sign_in_job_lets_the_browser_break_away() {
        let c = login_pipe_config(r"C:\x\claude.exe".into(), vec![], r"C:\x".into());
        assert_eq!(c.args, ["auth", "login"], "no method flag");
        assert!(c.job, "still in a kill-on-close job");
        assert!(c.silent_breakaway, "BT-11: what the CLI starts (the browser) is outside it");
        assert!(!c.breakaway_ok);
    }

    #[test]
    fn verdicts_cover_every_case() {
        let dir = Path::new(r"D:\dh\profiles\ab12cd34\claude");
        let ok = obs(
            r#"{"loggedIn":true,"authMethod":"claude.ai","configDirectory":"D:\\dh\\profiles\\ab12cd34\\claude","orgId":"o1","email":"a@example.com"}"#,
        );
        let c = verdict(&ok, Some(dir), None);
        assert_eq!(c.verdict, SignInVerdict::SignedIn);
        let pin = c.pin.unwrap();
        assert_eq!(pin.organization_id.as_deref(), Some("o1"));
        assert_eq!(verdict(&ok, Some(dir), Some(&pin)).verdict, SignInVerdict::SignedIn);

        let other = obs(
            r#"{"loggedIn":true,"authMethod":"claude.ai","configDirectory":"D:\\dh\\profiles\\ab12cd34\\claude","orgId":"o1","email":"b@example.com"}"#,
        );
        assert_eq!(
            verdict(&other, Some(dir), Some(&pin)).verdict,
            SignInVerdict::Changed(PinMismatch::Account { reported: true })
        );
        let key =
            obs(r#"{"loggedIn":true,"authMethod":"api_key","configDirectory":"D:\\dh\\profiles\\ab12cd34\\claude"}"#);
        assert!(matches!(verdict(&key, Some(dir), None).verdict, SignInVerdict::Mismatch(_)));
        let moved = obs(r#"{"loggedIn":true,"authMethod":"claude.ai","configDirectory":"C:\\elsewhere"}"#);
        assert!(matches!(
            verdict(&moved, Some(dir), None).verdict,
            SignInVerdict::Mismatch(IdentityMismatch::ConfigDirectory { .. })
        ));
        let out = ObservedIdentity::from_report(parse_auth_report(r#"{"loggedIn":false}"#, Some(1)).unwrap(), "s");
        let c = verdict(&out, Some(dir), None);
        assert_eq!(c.verdict, SignInVerdict::NotSignedIn);
        assert!(c.pin.is_none());
    }

    /// One rule here and in the UI (lib/accounts/names.test.ts reads the same file).
    #[test]
    fn labels_are_checked_by_the_shared_rule() {
        let file = include_str!("../../../fixtures/accounts/labels.json");
        let cases: serde_json::Value = serde_json::from_str(file).unwrap();
        for case in cases["kept"].as_array().unwrap() {
            let (from, to) = (case["from"].as_str().unwrap(), case["to"].as_str().unwrap());
            assert_eq!(check_label(from).unwrap(), to, "{from:?}");
        }
        for case in cases["refused"].as_array().unwrap() {
            let text = case.as_str().unwrap();
            assert!(check_label(text).is_err(), "{text:?}");
        }
        assert!(check_label(&"a".repeat(MAX_LABEL_CHARS)).is_ok());
        assert!(check_label(&"a".repeat(MAX_LABEL_CHARS + 1)).is_err());
        assert!(check_label(&"\u{1f600}".repeat(MAX_LABEL_CHARS)).is_ok(), "characters, not bytes");
    }

    #[test]
    fn colours_are_checked() {
        assert!(check_color("#4f9fd5").is_ok());
        assert!(check_color("#abc").is_ok());
        assert!(check_color("red").is_err());
        assert!(check_color("#12345g").is_err());
    }
}
