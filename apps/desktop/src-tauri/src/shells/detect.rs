//! Which shells the user has. Every program is found by absolute path in the
//! user's default environment block; nothing is searched for in the current folder, and a
//! relative `PATH` entry is skipped (a repository cannot plant a `pwsh.exe` or a `zsh`).
//!
//! On Windows:
//! - PowerShell 7: the first `pwsh.exe` in the absolute `PATH` entries, then
//!   `%ProgramFiles%\PowerShell\7` (and `7-preview`), `%ProgramW6432%\PowerShell\7` and the
//!   Store alias in `%LOCALAPPDATA%\Microsoft\WindowsApps`. A UNC entry is skipped too.
//! - Windows PowerShell and Command Prompt: `%SystemRoot%\System32`.
//! - Git Bash: `bin\bash.exe` of the Git for Windows folder that holds the `git.exe`
//!   `monolith-git` locates (never a `bash.exe` from `PATH`: `System32\bash.exe` is WSL's).
//! - WSL: `%SystemRoot%\System32\wsl.exe`, offered only when WSL itself is installed
//!   (`%ProgramFiles%\WSL\wsl.exe`, the package every current WSL installs). The inbox
//!   `wsl.exe` alone is a stub that offers to install WSL on a key press.
//!
//! On macOS (and Linux): zsh, bash, fish and PowerShell 7, each by its file name (`zsh`, `bash`,
//! `fish`, `pwsh`):
//! - the user's login shell (the user database's, not `$SHELL`) when it is that shell;
//! - else the first one the user installed: in the absolute `PATH` entries outside the system's
//!   folders, in Homebrew's and MacPorts' folders (`/opt/homebrew/bin`, `/usr/local/bin`,
//!   `/opt/local/bin`; PowerShell's own installer puts it in `/usr/local/microsoft/powershell/7`),
//!   in the list of `/etc/shells`; so a newer bash the user installed comes before the system's 3.2;
//! - last the system's own (`/bin`, `/usr/bin`).
//!
//! Windows' shells are never offered on macOS and the Unix ones never on Windows. A choice saved
//! for a shell of the other system is still a valid setting; that shell is simply not found, as
//! one that was uninstalled.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// A shell Monolith can start in the panel.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ShellKind {
    /// PowerShell 7 (`pwsh.exe`; `pwsh` on macOS).
    Pwsh,
    /// Windows PowerShell 5.1 (`powershell.exe`).
    WindowsPowerShell,
    /// Command Prompt (`cmd.exe`).
    Cmd,
    /// Git Bash (`bash.exe` of Git for Windows).
    GitBash,
    /// The default WSL distribution (`wsl.exe`).
    Wsl,
    /// zsh (macOS, Linux).
    Zsh,
    /// bash (macOS, Linux).
    Bash,
    /// fish (macOS, Linux).
    Fish,
}

impl ShellKind {
    /// Windows' shells, in the order the panel lists them.
    #[cfg(any(test, windows))]
    pub const WINDOWS: [ShellKind; 5] =
        [ShellKind::Pwsh, ShellKind::WindowsPowerShell, ShellKind::Cmd, ShellKind::GitBash, ShellKind::Wsl];

    /// The shells of macOS and Linux, in the order the panel lists them.
    #[cfg(any(test, unix))]
    pub const UNIX: [ShellKind; 4] = [ShellKind::Zsh, ShellKind::Bash, ShellKind::Fish, ShellKind::Pwsh];

    /// The order the default is picked in when the user chose none and no login shell says it: on
    /// Windows PowerShell 7, Windows PowerShell, then Command Prompt (the Unix shells are never
    /// found there); on macOS zsh, bash, fish, then PowerShell 7.
    pub const DEFAULT_ORDER: [ShellKind; 6] = [
        ShellKind::Zsh,
        ShellKind::Bash,
        ShellKind::Fish,
        ShellKind::Pwsh,
        ShellKind::WindowsPowerShell,
        ShellKind::Cmd,
    ];

    /// The arguments every start on Windows passes (no banner; Git Bash as a login shell, as its own
    /// shortcut starts it).
    #[cfg(any(test, windows))]
    pub fn windows_args(self) -> Vec<String> {
        match self {
            ShellKind::Pwsh | ShellKind::WindowsPowerShell => vec!["-NoLogo".into()],
            ShellKind::GitBash => vec!["--login".into(), "-i".into()],
            _ => Vec::new(),
        }
    }

    /// The arguments every start on macOS and Linux passes: a login shell, as macOS Terminal
    /// starts it, so the user's profile sets `PATH` (PowerShell takes `-Login` only as its first
    /// argument).
    #[cfg(any(test, unix))]
    pub fn unix_args(self) -> Vec<String> {
        match self {
            ShellKind::Pwsh => vec!["-Login".into(), "-NoLogo".into()],
            _ => vec!["-l".into()],
        }
    }

    /// The program's file name on macOS and Linux; `None` for Windows' own shells.
    #[cfg(any(test, unix))]
    pub fn unix_name(self) -> Option<&'static str> {
        match self {
            ShellKind::Zsh => Some("zsh"),
            ShellKind::Bash => Some("bash"),
            ShellKind::Fish => Some("fish"),
            ShellKind::Pwsh => Some("pwsh"),
            ShellKind::WindowsPowerShell | ShellKind::Cmd | ShellKind::GitBash | ShellKind::Wsl => None,
        }
    }

    /// A shell of the `sh` family, which runs a POSIX line as written (a setup's, on macOS).
    #[cfg(any(test, unix))]
    pub fn is_posix(self) -> bool {
        matches!(self, ShellKind::Zsh | ShellKind::Bash)
    }
}

/// A detected shell: what to start, with which arguments.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ShellProgram {
    pub kind: ShellKind,
    /// Absolute; started without a search (`lpApplicationName` on Windows).
    pub program: PathBuf,
    pub args: Vec<String>,
    /// What follows the arguments on the command line as it is (a setup's command for cmd;
    /// Windows only).
    pub raw_tail: Option<String>,
    /// The user's login shell (macOS and Linux): the default when the user picked none.
    pub login: bool,
}

fn value<'a>(env: &'a [(String, String)], name: &str) -> Option<&'a str> {
    env.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str()).filter(|v| !v.trim().is_empty())
}

/// The shell a new terminal starts when the user named none: `preferred` when it was
/// found, else the login shell, else the first found of [`ShellKind::DEFAULT_ORDER`].
pub fn default_kind(found: &[ShellProgram], preferred: Option<ShellKind>) -> Option<ShellKind> {
    let has = |k: ShellKind| found.iter().any(|s| s.kind == k);
    preferred
        .filter(|k| has(*k))
        .or_else(|| found.iter().find(|s| s.login).map(|s| s.kind))
        .or_else(|| ShellKind::DEFAULT_ORDER.into_iter().find(|k| has(*k)))
}

/// The shells in `env` (the user's default environment block), in the panel's order.
#[cfg(windows)]
pub fn detect(env: &[(String, String)]) -> Vec<ShellProgram> {
    detect_in(env, &|p| p.is_file())
}

/// The shells in `env` (the user's default environment block), the login shell and the list of
/// `/etc/shells`, in the panel's order.
#[cfg(unix)]
pub fn detect(env: &[(String, String)]) -> Vec<ShellProgram> {
    let login = crate::platform::login_shell()
        .inspect_err(|e| tracing::debug!(error = %e, "the login shell is not known"))
        .ok();
    let listed = crate::platform::etc_shells()
        .inspect_err(|e| tracing::debug!(error = %e, "the list of shells cannot be read"))
        .map(|text| listed_shells(&text))
        .unwrap_or_default();
    unix_in(env, login.as_deref(), &listed, &|p| p.is_file())
}

// ---------------------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------------------

/// An absolute local folder (`X:\...`), not a relative, UNC or device path.
#[cfg(any(test, windows))]
pub(crate) fn absolute_local(dir: &str) -> Option<PathBuf> {
    let d = dir.trim().trim_matches('"');
    let b = d.as_bytes();
    let ok = b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/');
    ok.then(|| PathBuf::from(d))
}

#[cfg(any(test, windows))]
fn system32(env: &[(String, String)]) -> PathBuf {
    ["SystemRoot", "windir"]
        .iter()
        .find_map(|name| value(env, name).and_then(absolute_local))
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
        .join("System32")
}

#[cfg(any(test, windows))]
fn on_path(env: &[(String, String)], exe: &str, is_file: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    value(env, "PATH")?.split(';').filter_map(absolute_local).map(|dir| dir.join(exe)).find(|p| is_file(p))
}

#[cfg(any(test, windows))]
fn pwsh(env: &[(String, String)], is_file: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    if let Some(p) = on_path(env, "pwsh.exe", is_file) {
        return Some(p);
    }
    let installs = [
        ("ProgramFiles", r"PowerShell\7"),
        ("ProgramW6432", r"PowerShell\7"),
        ("ProgramFiles", r"PowerShell\7-preview"),
    ];
    installs
        .into_iter()
        .filter_map(|(var, sub)| value(env, var).and_then(absolute_local).map(|d| d.join(sub).join("pwsh.exe")))
        .chain(value(env, "LOCALAPPDATA").and_then(absolute_local).map(|d| d.join(r"Microsoft\WindowsApps\pwsh.exe")))
        .find(|p| is_file(p))
}

/// `bin\bash.exe` of the Git for Windows folder holding `git` (`cmd\git.exe`,
/// `bin\git.exe` or `mingw64\bin\git.exe`), recognised by its `usr\bin\bash.exe`.
#[cfg(any(test, windows))]
fn git_bash(git: &Path, is_file: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    git.parent()?.ancestors().take(3).find_map(|root| {
        let bash = root.join("bin").join("bash.exe");
        (is_file(&bash) && is_file(&root.join("usr").join("bin").join("bash.exe"))).then_some(bash)
    })
}

#[cfg(any(test, windows))]
fn wsl(env: &[(String, String)], is_file: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    let launcher = system32(env).join("wsl.exe");
    let installed = ["ProgramFiles", "ProgramW6432"]
        .iter()
        .filter_map(|var| value(env, var).and_then(absolute_local))
        .any(|d| is_file(&d.join("WSL").join("wsl.exe")));
    (installed && is_file(&launcher)).then_some(launcher)
}

/// Windows' shells in `env` (the user's default environment block), in [`ShellKind::WINDOWS`]
/// order. `is_file` is the file check (tests pass a fake one).
#[cfg(any(test, windows))]
pub fn detect_in(env: &[(String, String)], is_file: &dyn Fn(&Path) -> bool) -> Vec<ShellProgram> {
    let sys = system32(env);
    ShellKind::WINDOWS
        .into_iter()
        .filter_map(|kind| {
            let program = match kind {
                ShellKind::Pwsh => pwsh(env, is_file),
                ShellKind::WindowsPowerShell => {
                    Some(sys.join(r"WindowsPowerShell\v1.0\powershell.exe")).filter(|p| is_file(p))
                }
                ShellKind::Cmd => Some(sys.join("cmd.exe")).filter(|p| is_file(p)),
                ShellKind::GitBash => monolith_git::locate_in(env, is_file).and_then(|git| git_bash(&git, is_file)),
                ShellKind::Wsl => wsl(env, is_file),
                ShellKind::Zsh | ShellKind::Bash | ShellKind::Fish => None,
            }?;
            Some(ShellProgram { kind, program, args: kind.windows_args(), raw_tail: None, login: false })
        })
        .collect()
}

// ---------------------------------------------------------------------------------------
// macOS and Linux
// ---------------------------------------------------------------------------------------

/// The system's own folders: what is there comes after what the user installed.
#[cfg(any(test, unix))]
const SYSTEM_DIRS: [&str; 2] = ["/bin", "/usr/bin"];

/// Where Homebrew (Apple silicon, then Intel) and MacPorts install programs.
#[cfg(any(test, unix))]
const INSTALL_DIRS: [&str; 3] = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"];

/// Where PowerShell's own installer puts it.
#[cfg(any(test, unix))]
const PWSH_DIR: &str = "/usr/local/microsoft/powershell/7";

/// An absolute path (`/...`); a relative one, `~/bin` among them (nothing expands it here), is not.
#[cfg(any(test, unix))]
pub(crate) fn absolute_unix(path: &str) -> Option<PathBuf> {
    path.starts_with('/').then(|| PathBuf::from(path))
}

/// `path` split into its folder and its file name, when it is absolute (`/` only, as on macOS).
#[cfg(any(test, unix))]
fn split_unix(path: &str) -> Option<(&str, &str)> {
    path.starts_with('/').then(|| path.rsplit_once('/')).flatten()
}

#[cfg(any(test, unix))]
fn is_system_dir(dir: &str) -> bool {
    SYSTEM_DIRS.contains(&dir.trim_end_matches('/'))
}

/// `dir/name`, joined with `/` whatever system runs the tests.
#[cfg(any(test, unix))]
fn in_dir(dir: &str, name: &str) -> PathBuf {
    PathBuf::from(format!("{}/{name}", dir.trim_end_matches('/')))
}

/// The shells `/etc/shells` lists: one absolute path a line, `#` starts a comment.
#[cfg(any(test, unix))]
pub fn listed_shells(text: &str) -> Vec<PathBuf> {
    text.lines().map(|line| line.split('#').next().unwrap_or_default().trim()).filter_map(absolute_unix).collect()
}

/// Where `name` is looked for, in order (module docs).
#[cfg(any(test, unix))]
fn unix_candidates(kind: ShellKind, name: &str, path_dirs: &[&str], listed: &[PathBuf]) -> Vec<PathBuf> {
    let user_dirs = path_dirs.iter().filter(|d| !is_system_dir(d)).map(|d| in_dir(d, name));
    let install_dirs =
        INSTALL_DIRS.iter().chain((kind == ShellKind::Pwsh).then_some(&PWSH_DIR)).map(|d| in_dir(d, name));
    let user_listed = listed
        .iter()
        .filter_map(|p| p.to_str())
        .filter(|p| split_unix(p).is_some_and(|(dir, file)| file == name && !is_system_dir(dir)))
        .map(PathBuf::from);
    let system = SYSTEM_DIRS.iter().map(|d| in_dir(d, name));
    user_dirs.chain(install_dirs).chain(user_listed).chain(system).collect()
}

/// The shells of macOS and Linux in `env` (the user's default environment block), in
/// [`ShellKind::UNIX`] order. `login` is the user's login shell, `listed` what `/etc/shells` lists
/// and `is_file` the file check (tests pass fake ones).
#[cfg(any(test, unix))]
pub fn unix_in(
    env: &[(String, String)],
    login: Option<&Path>,
    listed: &[PathBuf],
    is_file: &dyn Fn(&Path) -> bool,
) -> Vec<ShellProgram> {
    let path_dirs: Vec<&str> =
        value(env, "PATH").map(|p| p.split(':').filter(|d| d.starts_with('/')).collect()).unwrap_or_default();
    let login = login.filter(|p| is_file(p)).and_then(|p| p.to_str()).and_then(split_unix);
    ShellKind::UNIX
        .into_iter()
        .filter_map(|kind| {
            let name = kind.unix_name()?;
            let login = login.filter(|(_, file)| *file == name).map(|(dir, file)| in_dir(dir, file));
            let is_login = login.is_some();
            let program = match login {
                Some(p) => p,
                None => unix_candidates(kind, name, &path_dirs, listed).into_iter().find(|p| is_file(p))?,
            };
            Some(ShellProgram { kind, program, args: kind.unix_args(), raw_tail: None, login: is_login })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    fn env(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    fn fs(files: &[&str]) -> impl Fn(&Path) -> bool {
        let set: HashSet<String> = files.iter().map(|f| f.to_ascii_lowercase()).collect();
        move |p: &Path| set.contains(&win(p).to_ascii_lowercase())
    }

    /// A Windows path as Windows writes it, whatever system joined it.
    fn win(p: &Path) -> String {
        p.to_string_lossy().replace('/', "\\")
    }

    /// Git Bash is found through the git that `monolith-git` locates, which is `git.exe` on Windows
    /// only: elsewhere these tests find no Git Bash.
    const GIT_FOR_WINDOWS: bool = cfg!(windows);

    fn base() -> Vec<(String, String)> {
        env(&[
            ("SystemRoot", r"C:\Windows"),
            ("ProgramFiles", r"C:\Program Files"),
            ("ProgramW6432", r"C:\Program Files"),
            ("LOCALAPPDATA", r"C:\Users\u\AppData\Local"),
            ("Path", r"C:\Windows\system32;C:\Program Files\Git\cmd;C:\Users\u\AppData\Local\Microsoft\WindowsApps"),
        ])
    }

    const MACHINE: &[&str] = &[
        r"C:\Windows\System32\cmd.exe",
        r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe",
        r"C:\Windows\System32\wsl.exe",
        r"C:\Program Files\WSL\wsl.exe",
        r"C:\Program Files\PowerShell\7\pwsh.exe",
        r"C:\Program Files\Git\cmd\git.exe",
        r"C:\Program Files\Git\bin\bash.exe",
        r"C:\Program Files\Git\usr\bin\bash.exe",
    ];

    #[test]
    fn every_shell_is_found_by_absolute_path() {
        let found = detect_in(&base(), &fs(MACHINE));
        let got: Vec<(ShellKind, String)> = found.iter().map(|s| (s.kind, win(&s.program))).collect();
        let mut expected = vec![
            (ShellKind::Pwsh, r"C:\Program Files\PowerShell\7\pwsh.exe".to_string()),
            (ShellKind::WindowsPowerShell, r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe".into()),
            (ShellKind::Cmd, r"C:\Windows\System32\cmd.exe".into()),
            (ShellKind::GitBash, r"C:\Program Files\Git\bin\bash.exe".into()),
            (ShellKind::Wsl, r"C:\Windows\System32\wsl.exe".into()),
        ];
        expected.retain(|(kind, _)| GIT_FOR_WINDOWS || *kind != ShellKind::GitBash);
        assert_eq!(got, expected);
        assert!(found.iter().all(|s| s.program.is_absolute() || cfg!(not(windows))));
        assert!(found.iter().all(|s| !s.login && s.raw_tail.is_none()));
        let args = |kind| found.iter().find(|s| s.kind == kind).map(|s| s.args.clone());
        assert_eq!(args(ShellKind::Pwsh).unwrap(), ["-NoLogo"]);
        if GIT_FOR_WINDOWS {
            assert_eq!(args(ShellKind::GitBash).unwrap(), ["--login", "-i"]);
            assert_eq!(default_kind(&found, Some(ShellKind::GitBash)), Some(ShellKind::GitBash));
        }
        assert_eq!(default_kind(&found, None), Some(ShellKind::Pwsh));
        // A choice saved on a Mac is not found here.
        assert_eq!(default_kind(&found, Some(ShellKind::Zsh)), Some(ShellKind::Pwsh));
    }

    #[test]
    fn path_comes_first_and_relative_entries_are_skipped() {
        let mut e = base();
        e.retain(|(k, _)| k != "Path");
        e.push(("PATH".into(), r".\tools;tools;\\server\share;C:\Tools\ps7".into()));
        let files =
            [MACHINE, &[r".\tools\pwsh.exe", r"tools\pwsh.exe", r"\\server\share\pwsh.exe", r"C:\Tools\ps7\pwsh.exe"]]
                .concat();
        let found = detect_in(&e, &fs(&files));
        assert_eq!(win(&found[0].program), r"C:\Tools\ps7\pwsh.exe");
        // The Store alias is the last place.
        let found = detect_in(&e, &fs(&[r"C:\Users\u\AppData\Local\Microsoft\WindowsApps\pwsh.exe"]));
        assert_eq!(found.len(), 1);
        assert_eq!(win(&found[0].program), r"C:\Users\u\AppData\Local\Microsoft\WindowsApps\pwsh.exe");
    }

    #[test]
    fn a_plain_windows_falls_back_to_windows_powershell_then_cmd() {
        let found = detect_in(&base(), &fs(&MACHINE[..2]));
        let kinds: Vec<ShellKind> = found.iter().map(|s| s.kind).collect();
        assert_eq!(kinds, [ShellKind::WindowsPowerShell, ShellKind::Cmd]);
        assert_eq!(default_kind(&found, None), Some(ShellKind::WindowsPowerShell));
        // A preference that is not installed falls back.
        assert_eq!(default_kind(&found, Some(ShellKind::Pwsh)), Some(ShellKind::WindowsPowerShell));
        let only_cmd = detect_in(&base(), &fs(&MACHINE[..1]));
        assert_eq!(default_kind(&only_cmd, None), Some(ShellKind::Cmd));
        assert_eq!(default_kind(&[], None), None);
        // No SystemRoot in the block: the usual folder.
        assert_eq!(detect_in(&[], &fs(&MACHINE[..1])).len(), 1);
    }

    #[test]
    fn git_bash_needs_a_git_for_windows_folder_and_wsl_needs_wsl() {
        // Git found in mingw64\bin: the same root.
        let files = [r"C:\Git\mingw64\bin\git.exe", r"C:\Git\bin\bash.exe", r"C:\Git\usr\bin\bash.exe"];
        let mut e = base();
        e.push(("PATH".into(), r"C:\Git\mingw64\bin".into()));
        e.retain(|(k, _)| k != "Path");
        let found = detect_in(&e, &fs(&files));
        if GIT_FOR_WINDOWS {
            assert_eq!(found.iter().map(|s| s.kind).collect::<Vec<_>>(), [ShellKind::GitBash]);
            assert_eq!(win(&found[0].program), r"C:\Git\bin\bash.exe");
        } else {
            assert!(found.is_empty());
        }
        // A lone bin\bash.exe beside some git.exe is not Git Bash; WSL's System32\bash.exe
        // is never taken.
        let files = [r"C:\Tools\git.exe", r"C:\bin\bash.exe", r"C:\Windows\System32\bash.exe"];
        let mut e = base();
        e.retain(|(k, _)| k != "Path");
        e.push(("PATH".into(), r"C:\Tools;C:\Windows\System32".into()));
        assert!(detect_in(&e, &fs(&files)).iter().all(|s| s.kind != ShellKind::GitBash));
        // The inbox wsl.exe alone is the installer stub.
        let found = detect_in(&base(), &fs(&[r"C:\Windows\System32\wsl.exe"]));
        assert!(found.is_empty());
    }

    #[test]
    fn windows_offers_no_shell_of_the_mac_and_the_mac_none_of_windows() {
        // A Windows with a zsh.exe and a fish.exe on PATH (MSYS2, Cygwin): not offered.
        let mut e = base();
        e.push(("PATH".into(), r"C:\msys64\usr\bin".into()));
        let found = detect_in(&e, &fs(&[MACHINE, &[r"C:\msys64\usr\bin\zsh.exe", r"C:\msys64\usr\bin\fish"]].concat()));
        assert!(found.iter().all(|s| ShellKind::WINDOWS.contains(&s.kind)));
        // A Mac with every file Windows looks for: only its own shells.
        let windows_files: Vec<&str> = MACHINE.iter().map(|f| f.trim_start_matches("C:")).collect();
        let found = unix_in(&mac_env(), Some(Path::new("/bin/zsh")), &[], &mac_fs(&[&windows_files, MAC].concat()));
        assert!(found.iter().all(|s| ShellKind::UNIX.contains(&s.kind)), "{found:?}");
        assert!(found.iter().all(|s| s.kind != ShellKind::Wsl && s.kind != ShellKind::Cmd));
    }

    // ---- macOS ----

    fn mac_fs(files: &[&str]) -> impl Fn(&Path) -> bool {
        let set: HashSet<String> = files.iter().map(|f| (*f).to_string()).collect();
        move |p: &Path| set.contains(p.to_string_lossy().as_ref())
    }

    /// What a Mac's app gets from launchd: the system's folders only.
    fn mac_env() -> Vec<(String, String)> {
        env(&[("HOME", "/Users/u"), ("PATH", "/usr/bin:/bin:/usr/sbin:/sbin"), ("SHELL", "/bin/bash")])
    }

    /// A stock Mac: zsh and the system's bash 3.2.
    const MAC: &[&str] = &["/bin/zsh", "/bin/bash", "/bin/sh", "/bin/tcsh"];

    const ETC_SHELLS: &str = "# List of acceptable shells for chpass(1).\n\
        # Ftpd will not allow users to connect who are not using\n\
        # one of these shells.\n\n\
        /bin/bash\n/bin/csh\n/bin/dash\n/bin/ksh\n/bin/sh\n/bin/tcsh\n/bin/zsh\n\
        /opt/homebrew/bin/fish  # added by the user\n  relative/fish\n";

    fn kinds(found: &[ShellProgram]) -> Vec<(ShellKind, &str)> {
        found.iter().map(|s| (s.kind, s.program.to_str().unwrap())).collect()
    }

    #[test]
    fn a_stock_mac_offers_zsh_and_bash_and_the_login_shell_is_the_default() {
        let login = Path::new("/bin/zsh");
        let found = unix_in(&mac_env(), Some(login), &listed_shells(ETC_SHELLS), &mac_fs(MAC));
        assert_eq!(kinds(&found), [(ShellKind::Zsh, "/bin/zsh"), (ShellKind::Bash, "/bin/bash")]);
        assert!(found[0].login && !found[1].login);
        // Login shells, as macOS Terminal starts them.
        assert!(found.iter().all(|s| s.args == ["-l"] && s.raw_tail.is_none()));
        assert_eq!(default_kind(&found, None), Some(ShellKind::Zsh));
        assert_eq!(default_kind(&found, Some(ShellKind::Bash)), Some(ShellKind::Bash));
        // The login shell, not $SHELL (bash in this block), is the default.
        let found = unix_in(&mac_env(), Some(Path::new("/bin/zsh")), &[], &mac_fs(MAC));
        assert_eq!(default_kind(&found, None), Some(ShellKind::Zsh));
        // A bash user's.
        let found = unix_in(&mac_env(), Some(Path::new("/bin/bash")), &[], &mac_fs(MAC));
        assert_eq!(default_kind(&found, None), Some(ShellKind::Bash));
        // A choice saved on Windows is not found here: the login shell starts.
        assert_eq!(default_kind(&found, Some(ShellKind::Cmd)), Some(ShellKind::Bash));
        assert_eq!(default_kind(&found, Some(ShellKind::Wsl)), Some(ShellKind::Bash));
    }

    #[test]
    fn what_the_user_installed_comes_before_the_systems_own() {
        let files = [
            MAC,
            &[
                "/opt/homebrew/bin/bash",
                "/usr/local/bin/bash",
                "/opt/homebrew/bin/fish",
                "/usr/local/microsoft/powershell/7/pwsh",
            ],
        ]
        .concat();
        let found = unix_in(&mac_env(), Some(Path::new("/bin/zsh")), &[], &mac_fs(&files));
        assert_eq!(
            kinds(&found),
            [
                (ShellKind::Zsh, "/bin/zsh"),
                // Homebrew's bash 5, not the system's 3.2; Apple silicon's folder first.
                (ShellKind::Bash, "/opt/homebrew/bin/bash"),
                (ShellKind::Fish, "/opt/homebrew/bin/fish"),
                // PowerShell's own installer.
                (ShellKind::Pwsh, "/usr/local/microsoft/powershell/7/pwsh"),
            ]
        );
        assert_eq!(found[3].args, ["-Login", "-NoLogo"]);
        // An Intel Mac's Homebrew.
        let found = unix_in(&mac_env(), None, &[], &mac_fs(&[MAC, &["/usr/local/bin/bash"]].concat()));
        assert_eq!(kinds(&found)[1], (ShellKind::Bash, "/usr/local/bin/bash"));
        // The login shell is the user's pick: it stays, also the system's bash.
        let found = unix_in(&mac_env(), Some(Path::new("/bin/bash")), &[], &mac_fs(&files));
        assert_eq!(kinds(&found)[1], (ShellKind::Bash, "/bin/bash"));
        assert!(found[1].login);
        // A login shell Homebrew installed.
        let found = unix_in(&mac_env(), Some(Path::new("/opt/homebrew/bin/fish")), &[], &mac_fs(&files));
        assert_eq!(default_kind(&found, None), Some(ShellKind::Fish));
        // A user who chose none and has no known login shell gets zsh.
        let found = unix_in(&mac_env(), None, &[], &mac_fs(&files));
        assert!(found.iter().all(|s| !s.login));
        assert_eq!(default_kind(&found, None), Some(ShellKind::Zsh));
    }

    #[test]
    fn path_and_etc_shells_are_read_and_relative_entries_are_skipped() {
        let mut e = mac_env();
        e.retain(|(k, _)| k != "PATH");
        e.push(("PATH".into(), "bin:./tools:~/bin::/Users/u/.nix-profile/bin:/opt/homebrew/bin:/usr/bin:/bin".into()));
        let files = [
            MAC,
            &[
                "bin/fish",
                "./tools/zsh",
                "~/bin/pwsh",
                "/Users/u/.nix-profile/bin/bash",
                "/opt/homebrew/bin/bash",
                "/Users/u/.local/fish/bin/fish",
            ],
        ]
        .concat();
        let listed = listed_shells("/bin/zsh\n/Users/u/.local/fish/bin/fish\nfish\n");
        assert_eq!(listed, [PathBuf::from("/bin/zsh"), PathBuf::from("/Users/u/.local/fish/bin/fish")]);
        let found = unix_in(&e, Some(Path::new("/bin/zsh")), &listed, &mac_fs(&files));
        assert_eq!(
            kinds(&found),
            [
                (ShellKind::Zsh, "/bin/zsh"),
                // A PATH entry of the user's own comes before Homebrew's folder.
                (ShellKind::Bash, "/Users/u/.nix-profile/bin/bash"),
                // Only /etc/shells knows this fish.
                (ShellKind::Fish, "/Users/u/.local/fish/bin/fish"),
            ]
        );
        assert!(found.iter().all(|s| s.program.to_str().unwrap().starts_with('/')));
        // A relative login shell, or one that is gone, is no login shell.
        for login in ["zsh", "/opt/homebrew/bin/zsh"] {
            let found = unix_in(&mac_env(), Some(Path::new(login)), &[], &mac_fs(MAC));
            assert!(found.iter().all(|s| !s.login), "{login}");
            assert_eq!(kinds(&found)[0], (ShellKind::Zsh, "/bin/zsh"));
        }
        // A login shell Monolith does not start (tcsh): zsh is the default.
        let found = unix_in(&mac_env(), Some(Path::new("/bin/tcsh")), &listed_shells(ETC_SHELLS), &mac_fs(MAC));
        assert_eq!(default_kind(&found, None), Some(ShellKind::Zsh));
        assert!(unix_in(&[], None, &[], &mac_fs(&[])).is_empty());
    }

    #[test]
    fn etc_shells_lists_absolute_paths_without_comments() {
        let listed = listed_shells(ETC_SHELLS);
        assert_eq!(listed.len(), 8);
        assert_eq!(listed[7], PathBuf::from("/opt/homebrew/bin/fish"));
        assert!(listed.iter().all(|p| p.to_str().unwrap().starts_with('/') && !p.to_str().unwrap().contains(' ')));
    }
}
