//! The user's default environment off Windows (Appendix B.1): what their login shell exports.
//!
//! A process the Dock or Finder starts gets launchd's short environment (PATH
//! `/usr/bin:/bin:/usr/sbin:/sbin`); the PATH the user works with (Homebrew, `~/.local/bin`, nvm)
//! exists only after their login shell has read its startup files. So, as editors do for a
//! window-started app:
//!
//! 1. The account record (`getpwuid_r(getuid())`) names the user, the home folder and the login
//!    shell; `$SHELL` of this process is never asked.
//! 2. That shell starts as an interactive login shell (`-l -i -c`) with only a launchd-like
//!    environment ([`launchd_environment`]), so nothing of Monolith's own environment reaches
//!    it, stdin from the null device and stderr discarded, and prints `env -0` between two
//!    random markers.
//! 3. Within [`CAPTURE_TIMEOUT`]; past it, or on any failure, the launchd-like environment
//!    itself is the base and a warning names the reason (never a value).
//! 4. Once per app run: the result is kept for the process's life.
//!
//! Appendix B.2-B.4 then apply to the result in [`super::build`], like to Windows' block. Nothing
//! here logs a name or a value of the captured environment.

use std::ffi::{CStr, OsStr};
use std::io::Read;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::Duration;

use super::EnvError;

/// launchd's PATH for a process the Dock or Finder starts.
pub const LAUNCHD_PATH: &str = "/usr/bin:/bin:/usr/sbin:/sbin";
/// How long the login shell may take to print its environment.
pub const CAPTURE_TIMEOUT: Duration = Duration::from_secs(10);
/// The most bytes of the shell's output that are read (the rest is dropped).
const MAX_OUTPUT: usize = 4 << 20;
/// Names the capture shell sets about itself, not about the user: the folder it ran in, how deep
/// it was nested and the last command (`env`). A process started later sets its own.
const SHELL_OWN: &[&str] = &["PWD", "OLDPWD", "SHLVL", "_"];
/// The names of Monolith's own environment that the launchd-like environment takes over, as
/// launchd hands it to every process the user starts: the user's SSH agent socket. It says
/// nothing about a client.
const FROM_OWN_PROCESS: &[&str] = &["SSH_AUTH_SOCK"];
/// The locale the login shell starts with, as a terminal sets one (a Dock-started app has none):
/// English, so programs speak as the app does, in UTF-8, so a shell edits and shows any text. The
/// user's own shell files may set another.
pub const SHELL_LANG: &str = "en_US.UTF-8";

/// What the account database says about the current user.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Account {
    pub name: String,
    pub home: PathBuf,
    /// The login shell; `/bin/sh` when the record names none (as login(1) does).
    pub shell: PathBuf,
}

/// The current user's record: `getpwuid_r(getuid())` (also the user name the policy reader's
/// per-user managed preferences are under).
pub(crate) fn account() -> Result<Account, String> {
    // SAFETY: getuid has no preconditions and cannot fail.
    let uid = unsafe { libc::getuid() };
    let mut buf: Vec<libc::c_char> = vec![0; 4096];
    loop {
        // SAFETY: `passwd` is plain data; all-zero is a valid value to be overwritten.
        let mut pwd: libc::passwd = unsafe { std::mem::zeroed() };
        let mut found: *mut libc::passwd = std::ptr::null_mut();
        // SAFETY: `pwd`, `buf` (with its length) and `found` are valid for the call; on success the
        // record's strings point into `buf`.
        let rc = unsafe { libc::getpwuid_r(uid, &mut pwd, buf.as_mut_ptr(), buf.len(), &mut found) };
        if rc == libc::ERANGE && buf.len() < 1 << 20 {
            buf.resize(buf.len() * 2, 0);
            continue;
        }
        if rc != 0 {
            return Err(format!("the account record cannot be read: {}", std::io::Error::from_raw_os_error(rc)));
        }
        if found.is_null() {
            return Err("the current user has no account record".into());
        }
        let text = |p: *const libc::c_char| -> Option<String> {
            if p.is_null() {
                return None;
            }
            // SAFETY: a non-null field of the record is a NUL-terminated string inside `buf`, which
            // outlives this closure.
            let bytes = unsafe { CStr::from_ptr(p) }.to_bytes();
            std::str::from_utf8(bytes).ok().map(str::to_string)
        };
        let name = text(pwd.pw_name).filter(|n| !n.is_empty()).ok_or("the account record has no user name")?;
        let home = text(pwd.pw_dir).filter(|h| h.starts_with('/')).ok_or("the account record has no home folder")?;
        let shell = text(pwd.pw_shell).filter(|s| !s.is_empty()).unwrap_or_else(|| "/bin/sh".into());
        return Ok(Account { name, home: PathBuf::from(home), shell: PathBuf::from(shell) });
    }
}

/// The per-user temporary folder launchd gives a process (`_CS_DARWIN_USER_TEMP_DIR`).
#[cfg(target_os = "macos")]
fn user_temp_dir() -> Option<String> {
    let mut buf: Vec<libc::c_char> = vec![0; 1024];
    // SAFETY: `buf` is writable for its length; confstr writes at most that many bytes, the
    // terminating NUL included, and returns the length it needs.
    let needed = unsafe { libc::confstr(libc::_CS_DARWIN_USER_TEMP_DIR, buf.as_mut_ptr(), buf.len()) };
    if needed == 0 || needed > buf.len() {
        return None;
    }
    // SAFETY: confstr NUL-terminated what it wrote into `buf`.
    let text = unsafe { CStr::from_ptr(buf.as_ptr()) }.to_str().ok()?.to_string();
    text.starts_with('/').then_some(text)
}

/// No per-user temporary folder is handed down here.
#[cfg(not(target_os = "macos"))]
fn user_temp_dir() -> Option<String> {
    None
}

/// A value of [`FROM_OWN_PROCESS`] that may pass: an absolute socket path.
fn plausible(name: &str, value: &str) -> bool {
    match name {
        "SSH_AUTH_SOCK" => value.starts_with('/') && !value.contains('\n'),
        _ => false,
    }
}

/// The environment launchd gives a process the Dock or Finder starts: `HOME`, `USER`, `LOGNAME`
/// and `SHELL` from the account record, the per-user `TMPDIR`, [`LAUNCHD_PATH`], [`SHELL_LANG`]
/// as a terminal sets it, and the [`FROM_OWN_PROCESS`] names `own` holds (checked by
/// [`plausible`]).
pub(super) fn launchd_environment(account: &Account, own: &[(String, String)]) -> Vec<(String, String)> {
    let mut env = vec![
        ("HOME".to_string(), account.home.display().to_string()),
        ("USER".to_string(), account.name.clone()),
        ("LOGNAME".to_string(), account.name.clone()),
        ("SHELL".to_string(), account.shell.display().to_string()),
    ];
    if let Some(tmp) = user_temp_dir() {
        env.push(("TMPDIR".to_string(), tmp));
    }
    env.push(("PATH".to_string(), LAUNCHD_PATH.to_string()));
    env.push(("LANG".to_string(), SHELL_LANG.to_string()));
    for name in FROM_OWN_PROCESS {
        if let Some((_, value)) = own.iter().find(|(k, v)| k == name && plausible(name, v)) {
            env.push(((*name).to_string(), value.clone()));
        }
    }
    env
}

/// Why the login shell's environment could not be taken (no value is ever in it).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum CaptureError {
    /// The account's shell is not an absolute path to an executable file.
    NoShell,
    Spawn(String),
    TimedOut,
    /// It ended without printing both markers (an exit status, or `None` for a signal).
    NoMarkers(Option<i32>),
}

impl std::fmt::Display for CaptureError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CaptureError::NoShell => f.write_str("the login shell is not an executable file"),
            CaptureError::Spawn(e) => write!(f, "the login shell could not start: {e}"),
            CaptureError::TimedOut => {
                write!(f, "the login shell printed nothing within {}s", CAPTURE_TIMEOUT.as_secs())
            }
            CaptureError::NoMarkers(code) => {
                write!(f, "the login shell ended ({code:?}) without printing its environment")
            }
        }
    }
}

fn executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.is_absolute() && std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// A marker no environment holds by chance.
fn marker() -> String {
    let mut raw = [0u8; 16];
    if getrandom::fill(&mut raw).is_err() {
        // A clock-based one still differs from anything a startup file prints.
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        raw[..16].copy_from_slice(&nanos.to_le_bytes());
    }
    let hex: String = raw.iter().map(|b| format!("{b:02x}")).collect();
    format!("__MONOLITH_ENV_{hex}__")
}

/// Runs the account's shell as an interactive login shell with exactly `base` and returns what
/// it prints between the markers, without [`SHELL_OWN`]. The shell leads its own process group:
/// once the second marker is read, the shell has ended or the deadline has passed, the whole group
/// is ended (whatever its startup files left running would hold the pipe open), and only then is
/// the shell reaped, so the group's id cannot have passed to another process.
pub(super) fn capture(
    account: &Account,
    base: &[(String, String)],
    timeout: Duration,
) -> Result<Vec<(String, String)>, CaptureError> {
    if !executable(&account.shell) {
        return Err(CaptureError::NoShell);
    }
    let mark = marker();
    // Absolute programs: no alias or function of the startup files stands in for them. The words
    // parse the same in sh, bash, zsh and fish.
    let script = format!("/usr/bin/printf '%s' '{mark}'; /usr/bin/env -0; /usr/bin/printf '%s' '{mark}'");
    let mut cmd = Command::new(&account.shell);
    cmd.args(["-l", "-i", "-c", &script])
        .env_clear()
        .envs(base.iter().map(|(k, v)| (k.as_str(), v.as_str())))
        .current_dir(&account.home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .process_group(0);
    let mut child = {
        let _guard = monolith_pty::spawn_lock();
        cmd.spawn().map_err(|e| CaptureError::Spawn(e.kind().to_string()))?
    };
    let stdout = child.stdout.take();
    let (sender, received) = std::sync::mpsc::channel();
    let reader_mark = mark.clone();
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        if let Some(mut s) = stdout {
            let mut buf = [0u8; 8192];
            loop {
                match s.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let room = MAX_OUTPUT.saturating_sub(out.len());
                        out.extend_from_slice(&buf[..n.min(room)]);
                        if room <= n || parse(&out, &reader_mark).is_some() {
                            break;
                        }
                    }
                }
            }
        }
        let _ = sender.send(out);
    });
    let out = received.recv_timeout(timeout);
    end_group(child.id());
    let _ = child.kill();
    let status = child.wait().ok();
    match out {
        Ok(out) => {
            // It has sent: it is ending.
            let _ = reader.join();
            parse(&out, &mark).ok_or(CaptureError::NoMarkers(status.and_then(|s| s.code())))
        }
        // Not waited for: something that left the group (a daemon of the startup files) may
        // still hold the pipe; the reader ends when it lets go.
        Err(_) => Err(CaptureError::TimedOut),
    }
}

/// SIGKILL to the process group the capture shell leads (called before the shell is reaped).
fn end_group(pid: u32) {
    if let Ok(pid) = libc::pid_t::try_from(pid)
        && pid > 1
    {
        // SAFETY: a negative pid names the process group `pid` leads (made with
        // `process_group(0)`); the unreaped leader keeps that id from being reused, so nothing
        // else is signalled.
        unsafe {
            libc::kill(-pid, libc::SIGKILL);
        }
    }
}

/// The `NAME=VALUE` entries between the first two markers in `output`, NUL-separated.
pub(super) fn parse(output: &[u8], mark: &str) -> Option<Vec<(String, String)>> {
    let mark = mark.as_bytes();
    let find = |hay: &[u8]| hay.windows(mark.len()).position(|w| w == mark);
    let start = find(output)? + mark.len();
    let end = start + find(&output[start..])?;
    let mut pairs = Vec::new();
    for entry in output[start..end].split(|&b| b == 0) {
        let Some(eq) = entry.iter().skip(1).position(|&b| b == b'=').map(|i| i + 1) else { continue };
        let (Ok(name), Ok(value)) = (std::str::from_utf8(&entry[..eq]), std::str::from_utf8(&entry[eq + 1..])) else {
            continue;
        };
        if SHELL_OWN.contains(&name) || name.contains('\n') {
            continue;
        }
        pairs.push((name.to_string(), value.to_string()));
    }
    Some(pairs)
}

/// The login shell's environment, or the launchd-like one with a warning.
pub(super) fn default_environment(
    account: &Account,
    own: &[(String, String)],
    timeout: Duration,
) -> Vec<(String, String)> {
    let base = launchd_environment(account, own);
    match capture(account, &base, timeout) {
        Ok(env) => {
            tracing::info!(names = env.len(), "the user's default environment comes from their login shell");
            env
        }
        Err(e) => {
            let shell = account.shell.file_name().unwrap_or(OsStr::new("?")).as_bytes().escape_ascii().to_string();
            tracing::warn!(shell, reason = %e, "the login shell's environment is unavailable; using launchd's");
            base
        }
    }
}

/// [`super::user_default_environment`] off Windows: taken once per app run.
pub(super) fn user_default_environment() -> Result<Vec<(String, String)>, EnvError> {
    static TAKEN: OnceLock<Result<Vec<(String, String)>, String>> = OnceLock::new();
    TAKEN
        .get_or_init(|| {
            let account = account()?;
            let own: Vec<(String, String)> =
                FROM_OWN_PROCESS.iter().filter_map(|n| std::env::var(n).ok().map(|v| ((*n).to_string(), v))).collect();
            Ok(default_environment(&account, &own, CAPTURE_TIMEOUT))
        })
        .clone()
        .map_err(EnvError::DefaultEnvironment)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::os::unix::fs::PermissionsExt;
    use std::time::Instant;

    use super::*;

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    /// A stand-in account whose home is a temp folder and whose shell is `shell`.
    fn account_with(home: &Path, shell: &Path) -> Account {
        Account { name: "tester".into(), home: home.to_path_buf(), shell: shell.to_path_buf() }
    }

    fn script(dir: &Path, name: &str, body: &str) -> PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[test]
    fn the_account_record_names_a_home_and_a_shell() {
        let a = account().unwrap();
        assert!(a.home.is_absolute(), "{a:?}");
        assert!(a.shell.is_absolute(), "{a:?}");
        assert!(!a.name.is_empty());
    }

    #[test]
    fn the_launchd_environment_is_short_and_takes_only_its_own_names() {
        let a = Account { name: "u".into(), home: "/Users/u".into(), shell: "/bin/zsh".into() };
        let own = pairs(&[
            ("LANG", "en_US.UTF-8"),
            ("SSH_AUTH_SOCK", "/private/tmp/com.apple.launchd.x/Listeners"),
            ("CLAUDECODE", "1"),
            ("PATH", "/opt/homebrew/bin:/usr/bin"),
        ]);
        let env = launchd_environment(&a, &own);
        let names: Vec<&str> = env.iter().map(|(k, _)| k.as_str()).collect();
        let expected: &[&str] = if cfg!(target_os = "macos") {
            &["HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "PATH", "LANG", "SSH_AUTH_SOCK"]
        } else {
            &["HOME", "USER", "LOGNAME", "SHELL", "PATH", "LANG", "SSH_AUTH_SOCK"]
        };
        assert_eq!(names, expected);
        assert!(env.contains(&("PATH".to_string(), LAUNCHD_PATH.to_string())));
        assert!(env.contains(&("SHELL".to_string(), "/bin/zsh".to_string())));
        // A value that is no locale name or socket path stays out.
        let odd = launchd_environment(&a, &pairs(&[("LANG", "ru_RU.UTF-8"), ("SSH_AUTH_SOCK", "relative")]));
        assert!(!odd.iter().any(|(k, _)| k == "SSH_AUTH_SOCK"));
        // The locale is English in UTF-8 whatever this process has: the app speaks English.
        assert!(odd.contains(&("LANG".to_string(), SHELL_LANG.to_string())));
        assert_eq!(odd.iter().filter(|(k, _)| k == "LANG").count(), 1);
    }

    #[test]
    fn the_environment_between_the_markers_is_parsed() {
        let m = "__MONOLITH_ENV_ab__";
        let out = format!(
            "motd noise\n{m}A=1\0PATH=/x:/y\0MULTI=line1\nline2\0PWD=/h\0SHLVL=2\0_=/usr/bin/env\0=bad\0EMPTY=\0{m}tail"
        );
        let env = parse(out.as_bytes(), m).unwrap();
        assert_eq!(env, pairs(&[("A", "1"), ("PATH", "/x:/y"), ("MULTI", "line1\nline2"), ("EMPTY", "")]));
        assert!(parse(b"no markers", m).is_none());
        assert!(parse(format!("{m}A=1\0").as_bytes(), m).is_none(), "the end marker is missing");
    }

    /// A POSIX `sh` as the login shell: it reads its profile from the account's home, and only the
    /// launchd-like environment reaches it.
    #[test]
    fn a_login_shell_gives_its_profile_and_nothing_of_this_process() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(
            home.join(".profile"),
            "echo 'a startup line on stdout'\nexport FROM_PROFILE=yes\nexport PATH=\"$HOME/.local/bin:$PATH\"\n",
        )
        .unwrap();
        assert!(std::env::var_os("CARGO_PKG_NAME").is_some(), "cargo sets it for this process");
        let a = account_with(&home, Path::new("/bin/sh"));
        let env = default_environment(&a, &pairs(&[("LANG", "en_US.UTF-8")]), CAPTURE_TIMEOUT);
        let get = |n: &str| env.iter().find(|(k, _)| k == n).map(|(_, v)| v.as_str());
        assert_eq!(get("FROM_PROFILE"), Some("yes"), "{:?}", env.iter().map(|(k, _)| k).collect::<Vec<_>>());
        assert_eq!(get("HOME"), Some(home.to_str().unwrap()));
        assert_eq!(get("USER"), Some("tester"));
        assert_eq!(get("LANG"), Some("en_US.UTF-8"));
        assert!(get("PATH").unwrap().starts_with(&format!("{}/.local/bin:", home.display())), "{:?}", get("PATH"));
        assert_eq!(get("CARGO_PKG_NAME"), None, "nothing of this process's environment");
        for own in SHELL_OWN {
            assert_eq!(get(own), None, "{own}");
        }
    }

    #[test]
    fn a_shell_that_hangs_or_fails_leaves_the_launchd_environment() {
        let tmp = tempfile::tempdir().unwrap();
        let a = account_with(tmp.path(), &script(tmp.path(), "hangs", "sleep 30"));
        let started = Instant::now();
        assert_eq!(capture(&a, &[], Duration::from_millis(300)), Err(CaptureError::TimedOut));
        assert!(started.elapsed() < Duration::from_secs(5));
        let env = default_environment(&a, &[], Duration::from_millis(300));
        assert_eq!(env, launchd_environment(&a, &[]));

        let a = account_with(tmp.path(), &script(tmp.path(), "fails", "echo nope; exit 3"));
        assert_eq!(capture(&a, &[], CAPTURE_TIMEOUT), Err(CaptureError::NoMarkers(Some(3))));
        let a = account_with(tmp.path(), &tmp.path().join("missing-shell"));
        assert_eq!(capture(&a, &[], CAPTURE_TIMEOUT), Err(CaptureError::NoShell));
        let a = account_with(tmp.path(), Path::new("relative/sh"));
        assert_eq!(capture(&a, &[], CAPTURE_TIMEOUT), Err(CaptureError::NoShell));
    }

    /// Something a startup file leaves running in the background does not hold the capture up.
    #[test]
    fn a_background_child_of_the_startup_files_does_not_hold_the_capture() {
        let tmp = tempfile::tempdir().unwrap();
        // Called with `-l -i -c <script>`: a background job, then the script.
        let shell = script(tmp.path(), "bg-shell", "/bin/sleep 30 &\nexec /bin/sh -c \"$4\"");
        let a = account_with(tmp.path(), &shell);
        let started = Instant::now();
        let env = capture(&a, &pairs(&[("ONLY", "this")]), Duration::from_secs(8)).unwrap();
        assert!(started.elapsed() < Duration::from_secs(5), "{:?}", started.elapsed());
        assert!(env.contains(&("ONLY".to_string(), "this".to_string())));
    }
}
