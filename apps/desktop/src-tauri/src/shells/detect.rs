//! Which shells the user has (W3-15). Every program is found by absolute path in the
//! user's default environment block; nothing is searched for in the current folder, and a
//! relative or UNC `PATH` entry is skipped (a repository cannot plant a `pwsh.exe`).
//!
//! - PowerShell 7: the first `pwsh.exe` in the absolute `PATH` entries, then
//!   `%ProgramFiles%\PowerShell\7` (and `7-preview`), `%ProgramW6432%\PowerShell\7` and the
//!   Store alias in `%LOCALAPPDATA%\Microsoft\WindowsApps`.
//! - Windows PowerShell and Command Prompt: `%SystemRoot%\System32`.
//! - Git Bash: `bin\bash.exe` of the Git for Windows folder that holds the `git.exe`
//!   `monolith-git` locates (never a `bash.exe` from `PATH`: `System32\bash.exe` is WSL's).
//! - WSL: `%SystemRoot%\System32\wsl.exe`, offered only when WSL itself is installed
//!   (`%ProgramFiles%\WSL\wsl.exe`, the package every current WSL installs). The inbox
//!   `wsl.exe` alone is a stub that offers to install WSL on a key press.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// A shell Monolith can start in the panel.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ShellKind {
    /// PowerShell 7 (`pwsh.exe`).
    Pwsh,
    /// Windows PowerShell 5.1 (`powershell.exe`).
    WindowsPowerShell,
    /// Command Prompt (`cmd.exe`).
    Cmd,
    /// Git Bash (`bash.exe` of Git for Windows).
    GitBash,
    /// The default WSL distribution (`wsl.exe`).
    Wsl,
    /// A chat's own CLI on its conversation ("Open in terminal", chat_terminal.rs): never
    /// detected, never a default, never the user's pick in Settings.
    Chat,
}

impl ShellKind {
    /// Every kind, in the order the panel lists them.
    pub const ALL: [ShellKind; 5] =
        [ShellKind::Pwsh, ShellKind::WindowsPowerShell, ShellKind::Cmd, ShellKind::GitBash, ShellKind::Wsl];

    /// The order the default is picked in when the user chose none.
    pub const DEFAULT_ORDER: [ShellKind; 3] = [ShellKind::Pwsh, ShellKind::WindowsPowerShell, ShellKind::Cmd];

    /// The arguments every start passes (no banner; Git Bash as a login shell, as its own
    /// shortcut starts it).
    pub fn args(self) -> Vec<String> {
        match self {
            ShellKind::Pwsh | ShellKind::WindowsPowerShell => vec!["-NoLogo".into()],
            ShellKind::GitBash => vec!["--login".into(), "-i".into()],
            ShellKind::Cmd | ShellKind::Wsl | ShellKind::Chat => Vec::new(),
        }
    }

    /// One of the user's shells (Settings, the panel's New terminal), not a chat's CLI.
    pub fn is_shell(self) -> bool {
        self != ShellKind::Chat
    }
}

/// A detected shell: what to start, with which arguments.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ShellProgram {
    pub kind: ShellKind,
    /// Absolute; started through `lpApplicationName` (no search).
    pub program: PathBuf,
    pub args: Vec<String>,
}

fn value<'a>(env: &'a [(String, String)], name: &str) -> Option<&'a str> {
    env.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str()).filter(|v| !v.trim().is_empty())
}

/// An absolute local folder (`X:\...`), not a relative, UNC or device path.
pub(crate) fn absolute_local(dir: &str) -> Option<PathBuf> {
    let d = dir.trim().trim_matches('"');
    let b = d.as_bytes();
    let ok = b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/');
    ok.then(|| PathBuf::from(d))
}

fn system32(env: &[(String, String)]) -> PathBuf {
    ["SystemRoot", "windir"]
        .iter()
        .find_map(|name| value(env, name).and_then(absolute_local))
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
        .join("System32")
}

fn on_path(env: &[(String, String)], exe: &str, is_file: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    value(env, "PATH")?.split(';').filter_map(absolute_local).map(|dir| dir.join(exe)).find(|p| is_file(p))
}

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
fn git_bash(git: &Path, is_file: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    git.parent()?.ancestors().take(3).find_map(|root| {
        let bash = root.join("bin").join("bash.exe");
        (is_file(&bash) && is_file(&root.join("usr").join("bin").join("bash.exe"))).then_some(bash)
    })
}

fn wsl(env: &[(String, String)], is_file: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    let launcher = system32(env).join("wsl.exe");
    let installed = ["ProgramFiles", "ProgramW6432"]
        .iter()
        .filter_map(|var| value(env, var).and_then(absolute_local))
        .any(|d| is_file(&d.join("WSL").join("wsl.exe")));
    (installed && is_file(&launcher)).then_some(launcher)
}

/// The shells in `env` (the user's default environment block), in [`ShellKind::ALL`]
/// order. `is_file` is the file check (tests pass a fake one).
pub fn detect_in(env: &[(String, String)], is_file: &dyn Fn(&Path) -> bool) -> Vec<ShellProgram> {
    let sys = system32(env);
    ShellKind::ALL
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
                ShellKind::Chat => None,
            }?;
            Some(ShellProgram { kind, program, args: kind.args() })
        })
        .collect()
}

/// [`detect_in`] with the file system.
pub fn detect(env: &[(String, String)]) -> Vec<ShellProgram> {
    detect_in(env, &|p| p.is_file())
}

/// The shell a new terminal starts when the user named none: `preferred` when it was
/// found, else PowerShell 7, Windows PowerShell, then Command Prompt.
pub fn default_kind(found: &[ShellProgram], preferred: Option<ShellKind>) -> Option<ShellKind> {
    let has = |k: ShellKind| found.iter().any(|s| s.kind == k);
    preferred.filter(|k| has(*k)).or_else(|| ShellKind::DEFAULT_ORDER.into_iter().find(|k| has(*k)))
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
        move |p: &Path| set.contains(&p.to_string_lossy().replace('/', "\\").to_ascii_lowercase())
    }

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
        let got: Vec<(ShellKind, String)> =
            found.iter().map(|s| (s.kind, s.program.to_string_lossy().replace('/', "\\"))).collect();
        assert_eq!(
            got,
            vec![
                (ShellKind::Pwsh, r"C:\Program Files\PowerShell\7\pwsh.exe".to_string()),
                (ShellKind::WindowsPowerShell, r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe".into()),
                (ShellKind::Cmd, r"C:\Windows\System32\cmd.exe".into()),
                (ShellKind::GitBash, r"C:\Program Files\Git\bin\bash.exe".into()),
                (ShellKind::Wsl, r"C:\Windows\System32\wsl.exe".into()),
            ]
        );
        assert!(found.iter().all(|s| s.program.is_absolute() || cfg!(not(windows))));
        assert_eq!(found[0].args, ["-NoLogo"]);
        assert_eq!(found[3].args, ["--login", "-i"]);
        assert_eq!(default_kind(&found, None), Some(ShellKind::Pwsh));
        assert_eq!(default_kind(&found, Some(ShellKind::GitBash)), Some(ShellKind::GitBash));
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
        assert_eq!(found[0].program, PathBuf::from(r"C:\Tools\ps7\pwsh.exe"));
        // The Store alias is the last place.
        let found = detect_in(&e, &fs(&[r"C:\Users\u\AppData\Local\Microsoft\WindowsApps\pwsh.exe"]));
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].program, PathBuf::from(r"C:\Users\u\AppData\Local\Microsoft\WindowsApps\pwsh.exe"));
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
        assert_eq!(found.iter().map(|s| s.kind).collect::<Vec<_>>(), [ShellKind::GitBash]);
        assert_eq!(found[0].program, PathBuf::from(r"C:\Git\bin\bash.exe"));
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
}
