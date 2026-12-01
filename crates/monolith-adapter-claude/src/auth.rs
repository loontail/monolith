//! `claude auth status` and the identity check before every launch (Appendix B.6).
//!
//! The status is read only through the CLI, with the session's exact environment and
//! cwd, never from credential or account files (hard constraint 2). `auth status` takes
//! part in token refresh and may create `.claude.json`, so it is never killed on a short
//! timeout ([`AUTH_STATUS_TIMEOUT`], no kill) and runs at most once per profile at a time
//! (under the profile's CLI lock, [`crate::locks`]). The JSON 2.1.331 prints (read from its
//! own code): `loggedIn`, `authMethod` (`none`, `claude.ai`, `oauth_token`, `api_key`,
//! `api_key_helper`, `third_party`), `apiProvider`, `analyticsDisabled`, `projectsDirectory`,
//! `configDirectory` and `loginExpiresAt` (an ISO string, or null when the CLI knows no end),
//! some optional flags, and for a `claude.ai` login `email`, `orgId` (the organization's uuid),
//! `orgName`, `subscriptionType`, `storedClaudeAiLogin` and `planTier` (each may be null).
//! `subscriptionType` is taken as a plan's plain word and nothing else (`stream::plan_of`);
//! unknown fields are ignored. Its output is hostile text: nothing from it is logged.

use std::fmt;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use monolith_core::{AuthStatus, Timestamp};
use serde_json::Value;

use crate::env::ChildEnv;
use crate::locks::HeldLock;
use crate::runner::{CommandRunner, RunError, RunRequest};

/// How long the status command may run before Monolith stops waiting (it is not killed).
pub const AUTH_STATUS_TIMEOUT: Duration = Duration::from_secs(60);
/// The only `authMethod` a session may start with.
pub const REQUIRED_AUTH_METHOD: &str = "claude.ai";

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum AuthError {
    #[error("claude auth status could not run: {0}")]
    Run(String),
    #[error("claude auth status did not finish within {0:?}; it keeps running and was not stopped")]
    StillRunning(Duration),
    #[error("claude auth status printed no readable JSON (exit {0:?})")]
    Unparseable(Option<i32>),
}

/// Runs `claude auth status --json` with `env` in `cwd` and parses the result.
pub fn auth_status(
    runner: &dyn CommandRunner,
    exe: &Path,
    env: &ChildEnv,
    cwd: &Path,
) -> Result<AuthStatus, AuthError> {
    auth_report(runner, exe, env, cwd).map(|r| r.status)
}

/// [`auth_status`] with the profile's CLI lock: when the command outlives `timeout` the
/// lock stays held until it exits.
pub fn auth_status_held(
    runner: &dyn CommandRunner,
    exe: &Path,
    env: &ChildEnv,
    cwd: &Path,
    timeout: Duration,
    hold: Option<HeldLock>,
) -> Result<AuthStatus, AuthError> {
    auth_report_held(runner, exe, env, cwd, timeout, hold).map(|r| r.status)
}

/// The account e-mail as `auth status` reported it: hashed for the identity pin, and shown on
/// the account's page while the app runs ([`crate::facts`]). It is never stored or logged;
/// `Debug` is redacted and there is no `Display` or `Serialize`.
#[derive(Clone, PartialEq, Eq)]
pub struct AccountEmail(String);

impl AccountEmail {
    /// For the hash ([`crate::identity::email_hash`]) and the account's facts.
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for AccountEmail {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("AccountEmail([redacted])")
    }
}

/// `auth status` with the account e-mail and the organization's name, when the CLI reports
/// them (`email`, `orgName`). Its `Debug` prints neither.
pub struct AuthReport {
    pub status: AuthStatus,
    pub email: Option<AccountEmail>,
    /// As reported, untrimmed: [`crate::facts::AccountFacts::of`] decides whether it is shown.
    pub organization_name: Option<String>,
}

impl fmt::Debug for AuthReport {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AuthReport")
            .field("status", &self.status)
            .field("email", &self.email)
            .field("organization_name", &self.organization_name.as_ref().map(|_| "[redacted]"))
            .finish()
    }
}

/// [`auth_status`] plus the reported e-mail (for the identity pin only).
pub fn auth_report(
    runner: &dyn CommandRunner,
    exe: &Path,
    env: &ChildEnv,
    cwd: &Path,
) -> Result<AuthReport, AuthError> {
    auth_report_held(runner, exe, env, cwd, AUTH_STATUS_TIMEOUT, None)
}

/// [`auth_report`] with a wait limit and the profile's CLI lock (see [`auth_status_held`]).
pub fn auth_report_held(
    runner: &dyn CommandRunner,
    exe: &Path,
    env: &ChildEnv,
    cwd: &Path,
    timeout: Duration,
    hold: Option<HeldLock>,
) -> Result<AuthReport, AuthError> {
    let request = RunRequest {
        program: exe.to_path_buf(),
        args: vec!["auth".into(), "status".into(), "--json".into()],
        env: env.pairs().to_vec(),
        cwd: cwd.to_path_buf(),
        timeout,
        kill_on_timeout: false,
        hold,
        stdin: None,
    };
    let out = runner.run(&request).map_err(|e| match e {
        RunError::Timeout(d) => AuthError::StillRunning(d),
        other => AuthError::Run(other.to_string()),
    })?;
    parse_auth_report(&out.stdout, out.exit_code)
}

/// [`parse_auth_status`] plus the e-mail (`email`; only a value with an `@` counts) and the
/// organization's name (`orgName`), as 2.1.331 prints them for a `claude.ai` login.
pub fn parse_auth_report(stdout: &str, exit_code: Option<i32>) -> Result<AuthReport, AuthError> {
    let status = parse_auth_status(stdout, exit_code)?;
    let value = first_json_object(stdout).ok_or(AuthError::Unparseable(exit_code))?;
    let email = value.get("email").and_then(Value::as_str).and_then(account_email);
    let organization_name = value.get("orgName").and_then(Value::as_str).map(str::to_string);
    Ok(AuthReport { status, email, organization_name })
}

/// An e-mail as the CLI printed it: trimmed, with an `@`, at most 320 bytes.
pub(crate) fn account_email(text: &str) -> Option<AccountEmail> {
    let e = text.trim();
    (e.contains('@') && e.len() <= 320).then(|| AccountEmail(e.to_string()))
}

/// Parses `auth status` JSON output, tolerating leading non-JSON lines and unknown fields.
/// A missing `loggedIn` falls back to the exit code (0 signed in, 1 not).
pub fn parse_auth_status(stdout: &str, exit_code: Option<i32>) -> Result<AuthStatus, AuthError> {
    let value = first_json_object(stdout).ok_or(AuthError::Unparseable(exit_code))?;
    let obj = value.as_object().ok_or(AuthError::Unparseable(exit_code))?;
    let logged_in = obj.get("loggedIn").and_then(Value::as_bool).unwrap_or(exit_code == Some(0));
    let method = obj.get("authMethod").and_then(Value::as_str).map(str::to_string);
    let config_directory =
        obj.get("configDirectory").and_then(Value::as_str).filter(|s| !s.is_empty()).map(PathBuf::from);
    let expires_at = obj.get("loginExpiresAt").and_then(parse_timestamp);
    let organization = obj.get("orgId").and_then(Value::as_str).filter(|o| !o.is_empty()).map(str::to_string);
    let plan = obj.get("subscriptionType").and_then(Value::as_str).and_then(crate::stream::plan_of);
    Ok(AuthStatus { logged_in, method, config_directory, expires_at, organization, plan })
}

/// The JSON object starting at the first line that begins with `{` (other lines may
/// precede it, as in scripts/lib/MonolithDev.psm1 ConvertFrom-JsonOutput).
fn first_json_object(text: &str) -> Option<Value> {
    let mut offset = 0;
    for line in text.split_inclusive('\n') {
        if line.trim_start().starts_with('{') {
            let rest = &text[offset..];
            let mut stream = serde_json::Deserializer::from_str(rest).into_iter::<Value>();
            return stream.next()?.ok().filter(Value::is_object);
        }
        offset += line.len();
    }
    None
}

/// `loginExpiresAt`: null, or the ISO string 2.1.331 prints (`toISOString()`); Unix seconds or
/// milliseconds are read too.
pub fn parse_timestamp(v: &Value) -> Option<Timestamp> {
    match v {
        Value::Number(n) => {
            let f = n.as_f64()?;
            if !f.is_finite() || f <= 0.0 {
                return None;
            }
            // Below 1e11 the value is seconds (until the year 5138), above it milliseconds.
            Some(if f < 1e11 { Timestamp((f * 1000.0) as i64) } else { Timestamp(f as i64) })
        }
        Value::String(s) => parse_rfc3339(s),
        _ => None,
    }
}

/// Parses `YYYY-MM-DDTHH:MM:SS[.fff][Z|±HH:MM]` into milliseconds since the epoch.
pub fn parse_rfc3339(s: &str) -> Option<Timestamp> {
    let s = s.trim();
    let b = s.as_bytes();
    if b.len() < 19
        || b[4] != b'-'
        || b[7] != b'-'
        || !matches!(b[10], b'T' | b't' | b' ')
        || b[13] != b':'
        || b[16] != b':'
    {
        return None;
    }
    let num = |r: std::ops::Range<usize>| -> Option<i64> {
        let t = s.get(r)?;
        if t.bytes().all(|c| c.is_ascii_digit()) { t.parse().ok() } else { None }
    };
    let (year, month, day) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (hour, minute, second) = (num(11..13)?, num(14..16)?, num(17..19)?);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 60 {
        return None;
    }
    let mut rest = &s[19..];
    let mut millis = 0i64;
    if let Some(frac) = rest.strip_prefix('.') {
        let digits: String = frac.chars().take_while(char::is_ascii_digit).collect();
        if digits.is_empty() {
            return None;
        }
        let ms: String = digits.chars().chain("000".chars()).take(3).collect();
        millis = ms.parse().ok()?;
        rest = &frac[digits.len()..];
    }
    let offset_min = match rest {
        "Z" | "z" | "" => 0,
        _ => {
            let sign = match rest.as_bytes().first()? {
                b'+' => 1,
                b'-' => -1,
                _ => return None,
            };
            let tz = &rest[1..];
            if tz.len() != 5 || tz.as_bytes()[2] != b':' {
                return None;
            }
            let h: i64 = tz[0..2].parse().ok()?;
            let m: i64 = tz[3..5].parse().ok()?;
            sign * (h * 60 + m)
        }
    };
    let days = days_from_civil(year, month, day);
    let secs = days * 86_400 + hour * 3600 + minute * 60 + second - offset_min * 60;
    Some(Timestamp(secs * 1000 + millis))
}

/// Days since 1970-01-01 for a proleptic Gregorian date (H. Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Why a session is refused before launch. Shown to the user.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum IdentityMismatch {
    NotLoggedIn,
    /// Any `authMethod` other than exactly `claude.ai`, including a missing one.
    AuthMethod {
        found: Option<String>,
    },
    /// `configDirectory` missing or different: redirected by settings or policy.
    ConfigDirectory {
        expected: PathBuf,
        found: Option<PathBuf>,
    },
    /// The default login's check found no `configDirectory` at all.
    NoConfigDirectory,
}

impl fmt::Display for IdentityMismatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            IdentityMismatch::NotLoggedIn => f.write_str("the profile is not signed in"),
            IdentityMismatch::AuthMethod { found: Some(m) } => {
                write!(f, "the CLI reports sign-in method {m:?}; only a claude.ai subscription login is supported")
            }
            IdentityMismatch::AuthMethod { found: None } => f.write_str("the CLI reports no sign-in method"),
            IdentityMismatch::ConfigDirectory { expected, found: Some(found) } => write!(
                f,
                "configuration directory redirected by settings or policy: expected {}, the CLI uses {}",
                expected.display(),
                found.display()
            ),
            IdentityMismatch::ConfigDirectory { expected, found: None } => {
                write!(f, "the CLI reports no configuration directory (expected {})", expected.display())
            }
            IdentityMismatch::NoConfigDirectory => f.write_str("the CLI reports no configuration directory"),
        }
    }
}

impl std::error::Error for IdentityMismatch {}

/// The identity check: signed in, `authMethod` exactly `claude.ai`, and `configDirectory`
/// equal (case-insensitive, normalized, 8.3 names resolved where the folders exist) to
/// `expected_config_dir`: the profile's folder, or for the default login its pinned
/// folder (see [`default_config_dir`] for the first adoption). `None` only requires a
/// reported folder (first-run detection of the default login).
pub fn check_identity(status: &AuthStatus, expected_config_dir: Option<&Path>) -> Result<(), IdentityMismatch> {
    if !status.logged_in {
        return Err(IdentityMismatch::NotLoggedIn);
    }
    if status.method.as_deref() != Some(REQUIRED_AUTH_METHOD) {
        return Err(IdentityMismatch::AuthMethod { found: status.method.clone() });
    }
    match (expected_config_dir, &status.config_directory) {
        (None, Some(_)) => Ok(()),
        (None, None) => Err(IdentityMismatch::NoConfigDirectory),
        (Some(expected), found) => match found {
            Some(found) if paths_equivalent(expected, found) => Ok(()),
            _ => Err(IdentityMismatch::ConfigDirectory { expected: expected.to_path_buf(), found: found.clone() }),
        },
    }
}

/// The CLI's default config folder for the default login: `~/.claude` (`%USERPROFILE%\.claude`).
pub fn default_config_dir(user_profile: &Path) -> PathBuf {
    user_profile.join(".claude")
}

/// Lexical normalization: `/` to `\`, `\\?\` prefix dropped, `.` and `..` resolved,
/// trailing separators removed, lowercase.
#[cfg(windows)]
pub fn normalize_path(p: &Path) -> String {
    let text = p.to_string_lossy().replace('/', "\\");
    let text = text.strip_prefix(r"\\?\UNC\").map(|r| format!(r"\\{r}")).unwrap_or(text);
    let text = text.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(text);
    let mut parts: Vec<String> = Vec::new();
    let mut prefix = String::new();
    for c in Path::new(&text).components() {
        match c {
            Component::Prefix(pre) => prefix = pre.as_os_str().to_string_lossy().to_string(),
            Component::RootDir => {}
            Component::CurDir => {}
            Component::ParentDir => {
                parts.pop();
            }
            Component::Normal(n) => parts.push(n.to_string_lossy().to_string()),
        }
    }
    format!("{prefix}\\{}", parts.join("\\")).to_lowercase()
}

/// Lexical normalization off Windows: from `/`, repeated and trailing separators dropped, `.`
/// and `..` resolved, lowercase (the default macOS volume compares names without case, and the
/// folder is the one Monolith named itself).
#[cfg(not(windows))]
pub fn normalize_path(p: &Path) -> String {
    let mut parts: Vec<String> = Vec::new();
    for c in p.components() {
        match c {
            Component::Normal(n) => parts.push(n.to_string_lossy().to_string()),
            Component::ParentDir => {
                parts.pop();
            }
            Component::Prefix(_) | Component::RootDir | Component::CurDir => {}
        }
    }
    format!("/{}", parts.join("/")).to_lowercase()
}

/// True when two paths name the same folder (lexically, or after canonicalization).
pub fn paths_equivalent(a: &Path, b: &Path) -> bool {
    if normalize_path(a) == normalize_path(b) {
        return true;
    }
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(ca), Ok(cb)) => normalize_path(&ca) == normalize_path(&cb),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::env::{ChildEnvSpec, ProfileEnv, build};
    use crate::runner::ScriptedRunner;

    #[test]
    fn parses_documented_fields_and_ignores_the_rest() {
        let out = "{\"loggedIn\":true,\"authMethod\":\"claude.ai\",\"configDirectory\":\"C:\\\\Users\\\\u\\\\x\",\"loginExpiresAt\":\"2026-12-01T10:00:00Z\",\"apiProvider\":\"firstParty\",\"subscriptionType\":\"max\"}\n";
        let s = parse_auth_status(out, Some(0)).unwrap();
        assert!(s.logged_in);
        assert_eq!(s.method.as_deref(), Some("claude.ai"));
        assert_eq!(s.config_directory, Some(PathBuf::from(r"C:\Users\u\x")));
        assert_eq!(s.expires_at, Some(Timestamp(1_796_119_200_000)));
        assert_eq!(s.organization, None);
        assert_eq!(s.plan.as_deref(), Some("max"));
        // Only a plan's word: nothing that could be a name or an address.
        for odd in ["Someone's Organization", "a@example.com", "Claude Max <b>", ""] {
            let json = serde_json::json!({ "loggedIn": true, "subscriptionType": odd }).to_string();
            assert_eq!(parse_auth_status(&json, Some(0)).unwrap().plan, None, "{odd}");
        }
        let named = r#"{"loggedIn":true,"subscriptionType":"Claude Team Premium"}"#;
        assert_eq!(parse_auth_status(named, Some(0)).unwrap().plan.as_deref(), Some("team_premium"));
    }

    #[test]
    fn tolerates_noise_nulls_and_exit_codes() {
        let s = parse_auth_status("Note: update available\n{\n \"loggedIn\": false,\n \"authMethod\": \"none\",\n \"loginExpiresAt\": null\n}\n", Some(1)).unwrap();
        assert!(!s.logged_in);
        assert_eq!(s.expires_at, None);
        let s = parse_auth_status("{\"authMethod\":\"claude.ai\",\"orgId\":\"org-1\"}", Some(0)).unwrap();
        assert!(s.logged_in, "falls back to the exit code");
        assert_eq!(s.organization.as_deref(), Some("org-1"));
        // The CLI's nulls of a login without an account record.
        let s = parse_auth_status("{\"loggedIn\":true,\"orgId\":null,\"subscriptionType\":null}", Some(0)).unwrap();
        assert_eq!((s.organization, s.plan), (None, None));
        assert_eq!(parse_auth_status("not json", Some(1)), Err(AuthError::Unparseable(Some(1))));
        assert_eq!(parse_auth_status("[1,2]", Some(0)), Err(AuthError::Unparseable(Some(0))));
    }

    #[test]
    fn the_email_and_the_organization_are_found_but_never_printed() {
        let r = parse_auth_report(
            "{\"loggedIn\":true,\"authMethod\":\"claude.ai\",\"email\":\" a@example.com \",\"orgId\":\"o1\",\"orgName\":\"Example Org\"}",
            Some(0),
        )
        .unwrap();
        assert_eq!(r.email.as_ref().map(AccountEmail::expose), Some("a@example.com"));
        assert_eq!(r.organization_name.as_deref(), Some("Example Org"));
        assert_eq!(r.status.organization.as_deref(), Some("o1"));
        let printed = format!("{r:?}");
        assert!(!printed.contains("example.com") && !printed.contains("Example Org"), "{printed}");
        for odd in [
            "{\"loggedIn\":true,\"email\":\"not-an-address\"}",
            "{\"loggedIn\":true,\"email\":null,\"orgName\":null}",
            // Keys 2.1.331 does not print are not guessed at.
            "{\"loggedIn\":true,\"emailAddress\":\"a@example.com\",\"organizationName\":\"Example\"}",
            "{\"loggedIn\":true,\"account\":{\"email\":\"a@example.com\"}}",
            "{\"loggedIn\":false}",
        ] {
            let r = parse_auth_report(odd, Some(0)).unwrap();
            assert!(r.email.is_none() && r.organization_name.is_none(), "{odd}");
        }
    }

    #[test]
    fn timestamps_in_every_plausible_shape() {
        assert_eq!(parse_timestamp(&serde_json::json!(1_796_119_200)), Some(Timestamp(1_796_119_200_000)));
        assert_eq!(parse_timestamp(&serde_json::json!(1_796_119_200_123i64)), Some(Timestamp(1_796_119_200_123)));
        assert_eq!(parse_rfc3339("1970-01-01T00:00:00Z"), Some(Timestamp(0)));
        assert_eq!(parse_rfc3339("2026-12-01T12:30:00.5+02:30"), Some(Timestamp(1_796_119_200_500)));
        assert_eq!(parse_rfc3339("2000-02-29T00:00:00Z"), Some(Timestamp(951_782_400_000)));
        assert_eq!(parse_rfc3339("2026-13-01T00:00:00Z"), None);
        assert_eq!(parse_rfc3339("yesterday"), None);
        assert_eq!(parse_timestamp(&serde_json::json!(true)), None);
    }

    fn status(method: Option<&str>, dir: Option<&str>) -> AuthStatus {
        AuthStatus {
            logged_in: true,
            method: method.map(str::to_string),
            config_directory: dir.map(PathBuf::from),
            expires_at: None,
            organization: None,
            plan: None,
        }
    }

    #[test]
    fn identity_requires_claude_ai_and_the_profile_folder() {
        // The profile's folder, and two other spellings of it the CLI may report.
        let (dir, spelled, dotted) = if cfg!(windows) {
            (
                r"D:\dh\profiles\ab12cd34\claude",
                r"d:/DH/profiles/ab12cd34/claude/",
                r"\\?\D:\dh\profiles\ab12cd34\x\..\claude",
            )
        } else {
            ("/dh/profiles/ab12cd34/claude", "/dh//profiles/ab12cd34/claude/", "/dh/profiles/ab12cd34/x/../claude")
        };
        let dir = Path::new(dir);
        assert_eq!(check_identity(&status(Some("claude.ai"), Some(spelled)), Some(dir)), Ok(()));
        assert_eq!(check_identity(&status(Some("claude.ai"), Some(dotted)), Some(dir)), Ok(()));
        for m in ["api_key", "api_key_helper", "oauth_token", "third_party", "none", "Claude.ai"] {
            assert_eq!(
                check_identity(&status(Some(m), Some(r"D:\dh\profiles\ab12cd34\claude")), Some(dir)),
                Err(IdentityMismatch::AuthMethod { found: Some(m.into()) })
            );
        }
        assert!(matches!(
            check_identity(&status(Some("claude.ai"), Some(r"C:\Users\u\.claude")), Some(dir)),
            Err(IdentityMismatch::ConfigDirectory { .. })
        ));
        assert!(matches!(
            check_identity(&status(Some("claude.ai"), None), Some(dir)),
            Err(IdentityMismatch::ConfigDirectory { found: None, .. })
        ));
        let mut out = status(Some("claude.ai"), Some(r"C:\x"));
        out.logged_in = false;
        assert_eq!(check_identity(&out, Some(dir)), Err(IdentityMismatch::NotLoggedIn));
        assert_eq!(check_identity(&status(Some("claude.ai"), Some(r"C:\x")), None), Ok(()));
        assert_eq!(check_identity(&status(Some("claude.ai"), None), None), Err(IdentityMismatch::NoConfigDirectory));
        let home = Path::new(if cfg!(windows) { r"C:\Users\u" } else { "/Users/u" });
        assert_eq!(default_config_dir(home), home.join(".claude"));
        let text = IdentityMismatch::ConfigDirectory { expected: dir.into(), found: Some(r"C:\x".into()) }.to_string();
        assert!(text.contains("redirected by settings or policy"));
    }

    #[test]
    fn auth_status_runs_the_cli_with_the_exact_env_and_no_kill() {
        let env = build(
            &[("Path".into(), r"C:\Windows".into())],
            &ChildEnvSpec::utility(ProfileEnv::Default { tmp_dir: None }, "1"),
        )
        .unwrap();
        let runner = ScriptedRunner::new(vec![
            ScriptedRunner::ok(
                "{\"loggedIn\":true,\"authMethod\":\"claude.ai\",\"configDirectory\":\"C:\\\\u\\\\.claude\"}",
                0,
            ),
            Err(RunError::Timeout(AUTH_STATUS_TIMEOUT)),
        ]);
        let exe = Path::new(r"C:\x\claude.exe");
        let s = auth_status(&runner, exe, &env, Path::new(r"C:\work")).unwrap();
        assert!(s.logged_in);
        let seen = runner.requests();
        assert_eq!(seen[0].args, vec!["auth", "status", "--json"]);
        assert_eq!(seen[0].env, env.pairs().to_vec());
        assert_eq!(seen[0].cwd, PathBuf::from(r"C:\work"));
        assert!(!seen[0].kill_on_timeout);
        assert_eq!(seen[0].timeout, Duration::from_secs(60));
        assert_eq!(
            auth_status(&runner, exe, &env, Path::new(r"C:\work")),
            Err(AuthError::StillRunning(AUTH_STATUS_TIMEOUT))
        );
    }
}
