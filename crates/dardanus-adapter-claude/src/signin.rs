//! Profile lifecycle on top of the CLI (brief §5.1-§5.4; B2 CLN-17, CLI-38, ENV-07,
//! ENV-90): add a profile, the login terminal's command, "Check sign-in", default-login
//! detection and adoption, logout and removal of Dardanus-owned folders.
//!
//! Sign-in state comes only from `claude auth status` (hard constraint 2). The CLI runs
//! its own sign-in in a terminal the user drives; Dardanus never chooses a login method,
//! never answers a screen and never reads credential or account files.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use dardanus_core::{
    AuthStatus, CommandSpec, IdentityPin, LoginFlow, PolicyFlags, Profile, ProfileId, ProviderId, Timestamp,
};

use crate::adapter::{AdapterError, ClaudeAdapter};
use crate::auth::{self, IdentityMismatch};
use crate::detect::path_inside;
use crate::env::{self, ChildEnvSpec, ProfileEnv};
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
}

/// The user's existing login, found with `CLAUDE_CONFIG_DIR` unset (brief §5.1).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DefaultLogin {
    pub check: SignInCheck,
    /// A `CLAUDE_CONFIG_DIR` persisted in the user's environment: the existing login lives
    /// there, and the adopted profile spawns with it (B2 ENV-90).
    pub config_dir: Option<PathBuf>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LogoutOutcome {
    pub exit_code: Option<i32>,
    /// `auth status` afterwards reports no login.
    pub signed_out: bool,
}

/// How long `claude auth logout` may run before Dardanus stops waiting (never killed).
pub const LOGOUT_TIMEOUT: Duration = Duration::from_secs(60);

fn join<T>(r: Result<T, tokio::task::JoinError>) -> Result<T, AdapterError> {
    r.map_err(|e| AdapterError::Io(format!("background task failed: {e}")))
}

impl ClaudeAdapter {
    /// Brief §5.2 steps 1-2: a new profile id, its folders under the protected
    /// `profiles\` folder and the retention pin. Not signed in yet.
    pub fn new_profile(&self, label: &str, color: &str, now: Timestamp) -> Result<Profile, AdapterError> {
        let label = label.trim();
        if label.is_empty() || label.chars().count() > 64 || label.chars().any(char::is_control) {
            return Err(AdapterError::Invalid("the label must be 1-64 printable characters".into()));
        }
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
        let dirs = profiles::create_profile(paths, &id, None)?;
        Ok(Profile {
            id,
            provider_id: ProviderId::new(crate::PROVIDER_ID),
            label: label.to_string(),
            color: color.to_string(),
            home_dir: Some(dirs.config_dir),
            env_allowlist: Vec::new(),
            identity_pin: None,
            policy_flags: PolicyFlags::default(),
            created_at: now,
        })
    }

    /// The login terminal's command (blocking: resolves the CLI). A first sign-in runs
    /// plain `claude` (the CLI shows its theme, trust and login screens); a re-login runs
    /// `claude auth login` (B2 CLN-17). No method flag is passed: the CLI's own chooser
    /// stays (hard constraint 1). The environment is the profile's, without the bridge.
    ///
    /// Plain `claude` ends at the TUI prompt, where the user could start an agent, so it
    /// gets a generated `--settings` file in `runtime\login-<id>\` (no hooks, plugin,
    /// statusline or bridge; the provider guard, the retention pin and the deny rules for
    /// other profiles and accounts) and the deny rules on `--disallowedTools`. The caller
    /// removes the folder when the terminal ends ([`Self::remove_login_runtime`]; the
    /// startup sweep catches leftovers). `claude auth login` runs no agent and gets none.
    pub fn login_command(&self, profile: &Profile, relogin: bool) -> Result<CommandSpec, AdapterError> {
        let cli = self.resolve_cli_blocking()?;
        let base = self.base_env()?;
        let LoginFlow::Terminal(mut spec) =
            profiles::login_flow(&self.config.paths, profile, &cli.exe, &base, &self.config.dardanus_version)?
        else {
            return Err(AdapterError::Invalid("no terminal login".into()));
        };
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
            (None, None) => return Err(AdapterError::Invalid("USERPROFILE is not set".into())),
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
            relay_exe: &self.config.relay_exe,
            bridge_port: None,
            otel_port: None,
            managed_cleanup: false,
            decision_timeout_s: crate::plugin::DEFAULT_DECISION_TIMEOUT_S,
            structured: false,
            ultracode: false,
            checklist: false,
            choices: None,
            installed_plugins: None,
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

    /// The no-console sign-in (ADR 0008; docs/design/chat-structured.md §6): `claude auth
    /// login` on pipes, with the profile's environment in `profiles\<id>\login\`, no
    /// window, no input. No method flag is passed (claude.ai is the CLI's default,
    /// cli-help.md; hard constraint 1). The CLI opens the browser itself. Its output is
    /// drained and dropped: never parsed, stored or logged (hard constraint 2); only the
    /// exit code counts, then "Check sign-in" decides. A CLI that needs a console (it asks
    /// for a method, or for a pasted code) fails here; the dialog then offers the console.
    pub fn login_process(&self, profile: &Profile) -> Result<LoginProcess, AdapterError> {
        let cli = self.resolve_cli_blocking()?;
        let base = self.base_env()?;
        let LoginFlow::Terminal(spec) =
            profiles::login_flow(&self.config.paths, profile, &cli.exe, &base, &self.config.dardanus_version)?
        else {
            return Err(AdapterError::Invalid("no terminal login".into()));
        };
        let cwd = spec.cwd.ok_or_else(|| AdapterError::Invalid("the sign-in needs a working folder".into()))?;
        let config = login_pipe_config(spec.program, spec.env, cwd);
        let child = dardanus_pty::process::PipeChild::spawn(&config).map_err(|e| AdapterError::Spawn(e.to_string()))?;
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
            .find(|(k, _)| k.eq_ignore_ascii_case("USERPROFILE"))
            .map(|(_, v)| PathBuf::from(v))
            .filter(|p| !p.as_os_str().is_empty())
    }

    /// "Check sign-in" (brief §5.2 steps 4-5): `auth status` with the profile's
    /// environment; claude.ai in the profile's folder; compared with the pin if any.
    pub async fn check_sign_in(self: &Arc<Self>, profile: &Profile) -> Result<SignInCheck, AdapterError> {
        let cli = self.resolve_cli().await?;
        let env = self.profile_env(profile)?;
        let cwd = self.login_dir(&profile.id)?;
        let hold = self.cli_lock(&profile.id).await?;
        let observed = self.observe_identity(&cli.exe, &env, &cwd, &hold).await?;
        drop(hold);
        let expected = profile
            .home_dir
            .clone()
            .or_else(|| profile.identity_pin.as_ref().map(|p| p.config_directory.clone()))
            .or_else(|| self.user_profile_dir().map(|h| auth::default_config_dir(&h)));
        Ok(verdict(&observed, expected.as_deref(), profile.identity_pin.as_ref()))
    }

    /// Default-login detection (brief §5.1): `auth status` with `CLAUDE_CONFIG_DIR` unset,
    /// or set to a folder persisted in the user's environment. Only the CLI's output is
    /// read. Note: the CLI may create the user's `.claude.json` on this call (B2 ENV-73).
    pub async fn detect_default_login(self: &Arc<Self>) -> Result<DefaultLogin, AdapterError> {
        let cli = self.resolve_cli().await?;
        let base = self.base_env()?;
        let version = self.config.dardanus_version.clone();
        let neutral =
            env::build(&base, &ChildEnvSpec::utility(ProfileEnv::Default { tmp_dir: None }, version.clone()))?;
        let config_dir = neutral.inherited_config_dir().map(Path::to_path_buf);
        let id = ProfileId::new(ProfileId::DEFAULT);
        let env = match &config_dir {
            Some(dir) => env::build(
                &base,
                &ChildEnvSpec::utility(
                    ProfileEnv::Profile { config_dir: dir.clone(), tmp_dir: self.config.paths.profile_tmp_dir(&id) },
                    version,
                ),
            )?,
            None => neutral,
        };
        let cwd = self.login_dir(&id)?;
        let hold = self.cli_lock(&id).await?;
        let observed = self.observe_identity(&cli.exe, &env, &cwd, &hold).await?;
        drop(hold);
        let expected = config_dir.clone().or_else(|| self.user_profile_dir().map(|h| auth::default_config_dir(&h)));
        Ok(DefaultLogin { check: verdict(&observed, expected.as_deref(), None), config_dir })
    }

    /// The adopted default profile from a fresh detection the user confirmed. It spawns
    /// with `CLAUDE_CONFIG_DIR` removed (or set to the persisted folder).
    pub fn default_profile(
        &self,
        detection: &DefaultLogin,
        label: &str,
        color: &str,
        now: Timestamp,
    ) -> Result<Profile, AdapterError> {
        let pin = match (&detection.check.verdict, &detection.check.pin) {
            (SignInVerdict::SignedIn, Some(pin)) => pin.clone(),
            (SignInVerdict::NotSignedIn, _) => return Err(AdapterError::NotSignedIn),
            (v, _) => return Err(AdapterError::Refused(v.message().unwrap_or_else(|| "cannot adopt".into()))),
        };
        check_color(color)?;
        let id = ProfileId::new(ProfileId::DEFAULT);
        let tmp = self.config.paths.profile_tmp_dir(&id);
        crate::platform::protect_directory(&self.config.paths.profiles())
            .map_err(|e| AdapterError::Io(e.to_string()))?;
        std::fs::create_dir_all(&tmp).map_err(|e| AdapterError::Io(e.to_string()))?;
        Ok(Profile {
            id,
            provider_id: ProviderId::new(crate::PROVIDER_ID),
            label: if label.trim().is_empty() { "Existing login".into() } else { label.trim().to_string() },
            color: color.to_string(),
            home_dir: detection.config_dir.clone(),
            env_allowlist: Vec::new(),
            identity_pin: Some(pin),
            policy_flags: PolicyFlags::default(),
            created_at: now,
        })
    }

    /// `claude auth logout` with the profile's environment, on the user's click, then
    /// `auth status` to confirm. The CLI also removes the profile's MCP logins and plugin
    /// secrets (B2 CLI-38); the UI says so before.
    ///
    /// Refused unless the environment carries the profile's own Dardanus-created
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
                "claude auth logout runs only for a Dardanus profile with its own folder; it would sign out the login your terminal and editor use".into(),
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

    /// Deletes the folders Dardanus created for a profile (brief §5.4: after logout; the
    /// only operation allowed to delete a whole config folder, §3.2). Returns whether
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
            return Err(AdapterError::Refused("the profile folder is outside Dardanus's profiles folder".into()));
        }
        if let Some(home) = &profile.home_dir {
            if !profile.id.is_default() && !auth::paths_equivalent(home, &paths.profile_config_dir(&profile.id)) {
                return Err(AdapterError::Refused(
                    "the profile's config folder is not one Dardanus created; nothing was deleted".into(),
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

fn login_runtime_id(id: &ProfileId) -> dardanus_core::SessionId {
    dardanus_core::SessionId::new(format!("login-{id}"))
}

/// Builds the verdict for an observation.
fn verdict(
    observed: &identity::ObservedIdentity,
    expected_dir: Option<&Path>,
    pin: Option<&IdentityPin>,
) -> SignInCheck {
    let status = observed.status.clone();
    if !status.logged_in {
        return SignInCheck { status, verdict: SignInVerdict::NotSignedIn, pin: None };
    }
    if let Err(m) = auth::check_identity(&status, expected_dir) {
        let verdict = match m {
            IdentityMismatch::NotLoggedIn => SignInVerdict::NotSignedIn,
            other => SignInVerdict::Mismatch(other),
        };
        return SignInCheck { status, verdict, pin: None };
    }
    let fresh = observed.pin(crate::session::now());
    let verdict = match pin.map(|p| identity::check_pin(p, observed)) {
        Some(Err(m)) => SignInVerdict::Changed(m),
        _ => SignInVerdict::SignedIn,
    };
    SignInCheck { status, verdict, pin: Some(fresh) }
}

/// A profile colour: `#rgb` or `#rrggbb`.
/// How the no-console sign-in runs: `claude auth login` on pipes in a kill-on-close job
/// whose children break away silently, so the browser the CLI starts (when none was
/// running) is not in the job and survives the sign-in's end and its Cancel (BT-11).
pub fn login_pipe_config(
    program: std::path::PathBuf,
    env: Vec<(String, String)>,
    cwd: std::path::PathBuf,
) -> dardanus_pty::process::PipeConfig {
    let mut config = dardanus_pty::process::PipeConfig::new(program, vec!["auth".into(), "login".into()], env, cwd);
    config.silent_breakaway = true;
    config
}

/// A running no-console sign-in ([`ClaudeAdapter::login_process`]).
#[derive(Debug)]
pub struct LoginProcess {
    child: dardanus_pty::process::PipeChild,
}

impl LoginProcess {
    /// A no-console CLI command that waits on the user's browser (`auth login`, `mcp
    /// login`, [`crate::mcp_login`]).
    pub(crate) fn new(child: dardanus_pty::process::PipeChild) -> LoginProcess {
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
            r#"{"loggedIn":true,"authMethod":"claude.ai","configDirectory":"D:\\dh\\profiles\\ab12cd34\\claude","organizationId":"o1","email":"a@example.com"}"#,
        );
        let c = verdict(&ok, Some(dir), None);
        assert_eq!(c.verdict, SignInVerdict::SignedIn);
        let pin = c.pin.unwrap();
        assert_eq!(pin.organization_id.as_deref(), Some("o1"));
        assert_eq!(verdict(&ok, Some(dir), Some(&pin)).verdict, SignInVerdict::SignedIn);

        let other = obs(
            r#"{"loggedIn":true,"authMethod":"claude.ai","configDirectory":"D:\\dh\\profiles\\ab12cd34\\claude","organizationId":"o1","email":"b@example.com"}"#,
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

    #[test]
    fn colours_are_checked() {
        assert!(check_color("#4f9fd5").is_ok());
        assert!(check_color("#abc").is_ok());
        assert!(check_color("red").is_err());
        assert!(check_color("#12345g").is_err());
    }
}
