//! `claude auth status` and the identity check before every launch (brief §5.2-§5.3,
//! Appendix B.6, corrected by B2 CLI-H5, CLI-33, CLI-103, ENV-69, ENV-73, ENV-74, CLN-19).
//!
//! The status is read only through the CLI, with the session's exact environment and
//! cwd, never from credential or account files (hard constraint 2). `auth status` takes
//! part in token refresh and may create `.claude.json`, so it is never killed on a short
//! timeout ([`AUTH_STATUS_TIMEOUT`], no kill) and runs at most once per profile at a time
//! ([`ProfileLocks`]). The documented JSON fields are `loggedIn`, `authMethod`
//! (`none`, `claude.ai`, `oauth_token`, `api_key`, `api_key_helper`, `third_party`),
//! `configDirectory` (2.1.268+) and `loginExpiresAt` (2.1.318+, or null); `subscriptionType` is
//! taken as a plan's plain word and nothing else (`stream::plan_of`); unknown fields are ignored.
//! Its output is hostile text: nothing from it is logged.

use std::collections::HashMap;
use std::fmt;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use monolith_core::{AuthStatus, ProfileId, Timestamp};
use serde_json::Value;

use crate::env::ChildEnv;
use crate::locks::HeldLock;
use crate::runner::{CommandRunner, RunError, RunRequest};

/// How long the status command may run before Monolith stops waiting (it is not killed).
pub const AUTH_STATUS_TIMEOUT: Duration = Duration::from_secs(60);
/// The only `authMethod` a session may start with (brief §5.3).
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

/// The account e-mail as `auth status` reported it. It is kept only long enough to hash
/// it for the identity pin (brief §5.3) and is never stored, logged or shown; `Debug` is
/// redacted and there is no `Display` or `Serialize`.
pub struct AccountEmail(String);

impl AccountEmail {
    /// For hashing only ([`crate::identity::email_hash`]).
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for AccountEmail {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("AccountEmail([redacted])")
    }
}

/// `auth status` with the account e-mail, when the CLI reports one (the field name is
/// pending a CLI check, B2 CLI-33, ENV-68: verify in spike S3).
#[derive(Debug)]
pub struct AuthReport {
    pub status: AuthStatus,
    pub email: Option<AccountEmail>,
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

/// [`parse_auth_status`] plus the e-mail: `email`, `emailAddress`, `accountEmail` or
/// `userEmail` at the top level or inside an `account` or `user` object. Only a value
/// with an `@` counts.
pub fn parse_auth_report(stdout: &str, exit_code: Option<i32>) -> Result<AuthReport, AuthError> {
    let status = parse_auth_status(stdout, exit_code)?;
    let value = first_json_object(stdout).ok_or(AuthError::Unparseable(exit_code))?;
    const KEYS: &[&str] = &["email", "emailAddress", "accountEmail", "userEmail"];
    fn pick(v: &Value) -> Option<&str> {
        KEYS.iter().find_map(|k| v.get(*k).and_then(Value::as_str)).map(str::trim)
    }
    let email = pick(&value)
        .or_else(|| ["account", "user"].iter().find_map(|k| value.get(*k).filter(|v| v.is_object()).and_then(pick)))
        .filter(|e| e.contains('@') && e.len() <= 320)
        .map(|e| AccountEmail(e.to_string()));
    Ok(AuthReport { status, email })
}

/// Serializes short CLI commands per profile (`auth status` is a writer, B2 CLN-19).
#[derive(Debug, Default)]
pub struct ProfileLocks {
    locks: Mutex<HashMap<ProfileId, Arc<Mutex<()>>>>,
}

impl ProfileLocks {
    /// Runs `f` while holding the profile's lock.
    pub fn with_lock<T>(&self, profile: &ProfileId, f: impl FnOnce() -> T) -> T {
        let lock = match self.locks.lock() {
            Ok(mut map) => map.entry(profile.clone()).or_default().clone(),
            Err(poisoned) => poisoned.into_inner().entry(profile.clone()).or_default().clone(),
        };
        let _guard = lock.lock().unwrap_or_else(|p| p.into_inner());
        f()
    }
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
    let organization = ["organizationId", "orgId", "organization_id"]
        .iter()
        .find_map(|k| obj.get(*k).and_then(Value::as_str))
        .or_else(|| match obj.get("organization") {
            Some(Value::String(s)) => Some(s.as_str()),
            Some(Value::Object(o)) => o.get("id").and_then(Value::as_str),
            _ => None,
        })
        .map(str::to_string);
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

/// `loginExpiresAt`: null, Unix seconds or milliseconds, or an RFC 3339 string (the exact
/// format is pending a CLI check, B2 CLI-33).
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

/// Why a session is refused before launch (brief §5.3). Shown to the user.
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

/// The CLI's default config folder for the default login: `%USERPROFILE%\.claude`.
pub fn default_config_dir(user_profile: &Path) -> PathBuf {
    user_profile.join(".claude")
}

/// Lexical normalization: `/` to `\`, `\\?\` prefix dropped, `.` and `..` resolved,
/// trailing separators removed, lowercase.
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
        let s =
            parse_auth_status("{\"authMethod\":\"claude.ai\",\"organization\":{\"id\":\"org-1\"}}", Some(0)).unwrap();
        assert!(s.logged_in, "falls back to the exit code");
        assert_eq!(s.organization.as_deref(), Some("org-1"));
        assert_eq!(parse_auth_status("not json", Some(1)), Err(AuthError::Unparseable(Some(1))));
        assert_eq!(parse_auth_status("[1,2]", Some(0)), Err(AuthError::Unparseable(Some(0))));
    }

    #[test]
    fn the_email_is_found_but_never_printed() {
        let r = parse_auth_report(
            "{\"loggedIn\":true,\"authMethod\":\"claude.ai\",\"account\":{\"emailAddress\":\"a@example.com\"}}",
            Some(0),
        )
        .unwrap();
        assert_eq!(r.email.as_ref().map(AccountEmail::expose), Some("a@example.com"));
        assert!(!format!("{r:?}").contains("example.com"));
        let r = parse_auth_report("{\"loggedIn\":true,\"email\":\"not-an-address\"}", Some(0)).unwrap();
        assert!(r.email.is_none());
        let r = parse_auth_report("{\"loggedIn\":false}", Some(1)).unwrap();
        assert!(r.email.is_none());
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
        let dir = Path::new(r"D:\dh\profiles\ab12cd34\claude");
        assert_eq!(
            check_identity(&status(Some("claude.ai"), Some(r"d:/DH/profiles/ab12cd34/claude/")), Some(dir)),
            Ok(())
        );
        assert_eq!(
            check_identity(&status(Some("claude.ai"), Some(r"\\?\D:\dh\profiles\ab12cd34\x\..\claude")), Some(dir)),
            Ok(())
        );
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
        assert_eq!(default_config_dir(Path::new(r"C:\Users\u")), PathBuf::from(r"C:\Users\u\.claude"));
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

    #[test]
    fn profile_locks_serialize_per_profile() {
        let locks = Arc::new(ProfileLocks::default());
        let counter = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let max = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let mut threads = Vec::new();
        for _ in 0..4 {
            let (locks, counter, max) = (locks.clone(), counter.clone(), max.clone());
            threads.push(std::thread::spawn(move || {
                locks.with_lock(&ProfileId::new("ab12cd34"), || {
                    let now = counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                    max.fetch_max(now, std::sync::atomic::Ordering::SeqCst);
                    std::thread::sleep(Duration::from_millis(10));
                    counter.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
                })
            }));
        }
        for t in threads {
            t.join().unwrap();
        }
        assert_eq!(max.load(std::sync::atomic::Ordering::SeqCst), 1);
    }
}
