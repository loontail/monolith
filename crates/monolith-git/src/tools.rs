//! The programs that sign in, connect and sign beside git: Git Credential Manager, the GitHub
//! and GitLab command lines, SSH and GPG. Each
//! is found like git itself: in git's own folder, in an absolute `PATH` entry of the user's
//! block, or where its installer puts it (on macOS Homebrew's, MacPorts' and the installers' own
//! folders, which an app started from the Dock does not have on its `PATH`). A repository's
//! folder is never searched.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::invocation::{Invocation, Kind};
use crate::run::{Git, GitError, RunOut, RunSpec, absolute_local};
use crate::{native_path, text};

/// How long a program may take to say its version.
const VERSION_LIMIT: Duration = Duration::from_secs(5);
/// How long a look through the accounts of a program, or at an SSH name, may take.
const LOOK_LIMIT: Duration = Duration::from_secs(15);
/// The least GitHub CLI that takes a config folder per account.
const GH_LEAST: (u32, u32) = (2, 40);

/// The programs that are on this computer.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Tools {
    /// Git's own folder (Git for Windows: the one with `usr` and `mingw64`).
    pub git_root: Option<PathBuf>,
    pub credential_manager: Option<PathBuf>,
    pub gh: Option<PathBuf>,
    pub glab: Option<PathBuf>,
    pub ssh: Option<PathBuf>,
    /// The SSH key tools beside that SSH: they make and read keys, and look up a host's.
    pub ssh_keygen: Option<PathBuf>,
    pub ssh_keyscan: Option<PathBuf>,
    pub ssh_add: Option<PathBuf>,
    /// Git's own shell, which starts the SSH command git would start (Git for Windows' `sh`,
    /// `/bin/sh` elsewhere).
    pub sh: Option<PathBuf>,
    pub gpg: Option<PathBuf>,
    /// Monolith's own prompt for SSH's questions (`monolith-relay`), when it is installed: SSH
    /// asks an operation the user started through it, in Monolith's window.
    pub prompt: Option<PathBuf>,
}

/// A program's file name.
fn exe(name: &str) -> String {
    if cfg!(windows) { format!("{name}.exe") } else { name.to_string() }
}

/// Where installers put programs on macOS that an app started from the Dock has no `PATH` to:
/// Homebrew (Apple silicon, then Intel and the installers that share its folder), MacPorts.
const MACOS_BIN: [&str; 3] = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"];
/// Git Credential Manager's macOS installer keeps it in a folder of its own.
const MACOS_GCM: &str = "/usr/local/share/gcm-core";
/// GPG Suite's own folder (macOS).
const MACOS_GPG: &str = "/usr/local/MacGPG2/bin";
/// The shell git is built to start its helpers with on Unix.
const UNIX_SH: &str = "/bin/sh";

/// A path as git and its shell take it.
pub fn slashed(path: &Path) -> String {
    let text = path.to_string_lossy();
    if cfg!(windows) { text.replace('\\', "/") } else { text.into_owned() }
}

/// A word for the shell that git starts helpers with. `None` for what cannot be quoted.
pub fn quoted(text: &str) -> Option<String> {
    (!text.contains(['\'', '\n', '\r', '\0'])).then(|| format!("'{text}'"))
}

impl Tools {
    /// Looks for them. `front` (debug builds): a folder of stand-ins, which then are the only
    /// ones.
    pub fn find(git: &Git, front: Option<&Path>) -> Tools {
        let root = git.install_root();
        let in_git = |dirs: &[&str], name: &str| {
            let root = root.as_deref()?;
            dirs.iter().map(|d| root.join(native_path(d)).join(exe(name))).find(|p| p.is_file())
        };
        // OpenSSH's own folder, where the block's `PATH` leaves it out (Unix).
        let system = |name: &str| Some(Path::new("/usr/bin").join(name)).filter(|p| cfg!(unix) && p.is_file());
        if let Some(dir) = front {
            let stand_in = |name: &str| Some(dir.join(exe(name))).filter(|p| p.is_file());
            // Keys are made and read by git's own tools: they reach no host.
            return Tools {
                credential_manager: stand_in("fake-gcm"),
                gh: stand_in("fake-gh"),
                glab: stand_in("fake-glab"),
                ssh: stand_in("fake-ssh"),
                ssh_keygen: in_git(&["usr/bin"], "ssh-keygen").or_else(|| system("ssh-keygen")),
                ssh_keyscan: stand_in("fake-ssh-keyscan"),
                ssh_add: None,
                sh: own_shell(root.as_deref()),
                gpg: stand_in("fake-gpg"),
                prompt: None,
                git_root: root,
            };
        }
        let on_path = |name: &str| {
            let path = git.variable("PATH")?;
            let sep = if cfg!(windows) { ';' } else { ':' };
            path.split(sep).filter_map(absolute_local).map(|d| d.join(exe(name))).find(|p| p.is_file())
        };
        // Folders of the user's block (Windows).
        let installed = |places: &[(&str, &str)], name: &str| {
            let folder = |(var, rest): &(&str, &str)| {
                Some(git.variable(var).and_then(absolute_local)?.join(native_path(rest)).join(exe(name)))
            };
            places.iter().filter(|_| cfg!(windows)).filter_map(folder).find(|p| p.is_file())
        };
        // Fixed folders (macOS).
        let macos = |dirs: &[&str], name: &str| {
            dirs.iter()
                .filter(|_| cfg!(target_os = "macos"))
                .map(|d| Path::new(d).join(exe(name)))
                .find(|p| p.is_file())
        };
        let mingw = ["mingw64/bin", "clangarm64/bin", "mingw64/libexec/git-core", "mingw32/bin"];
        let mut gcm_dirs = vec![MACOS_GCM];
        gcm_dirs.extend(MACOS_BIN);
        let mut gpg_dirs = MACOS_BIN.to_vec();
        gpg_dirs.push(MACOS_GPG);
        let ssh_tool = |name: &str| in_git(&["usr/bin"], name).or_else(|| on_path(name)).or_else(|| system(name));
        Tools {
            credential_manager: in_git(&mingw, "git-credential-manager")
                .or_else(|| on_path("git-credential-manager"))
                .or_else(|| {
                    installed(
                        &[
                            ("LOCALAPPDATA", "Programs/Git Credential Manager"),
                            ("ProgramFiles", "Git Credential Manager"),
                            ("ProgramFiles(x86)", "Git Credential Manager"),
                        ],
                        "git-credential-manager",
                    )
                })
                .or_else(|| macos(&gcm_dirs, "git-credential-manager")),
            gh: on_path("gh")
                .or_else(|| {
                    installed(&[("ProgramFiles", "GitHub CLI"), ("LOCALAPPDATA", "Microsoft/WinGet/Links")], "gh")
                })
                .or_else(|| macos(&MACOS_BIN, "gh")),
            glab: on_path("glab")
                .or_else(|| {
                    installed(
                        &[
                            ("ProgramFiles", "glab"),
                            ("ProgramFiles(x86)", "glab"),
                            ("LOCALAPPDATA", "Programs/glab"),
                            ("LOCALAPPDATA", "Microsoft/WinGet/Links"),
                        ],
                        "glab",
                    )
                })
                .or_else(|| macos(&MACOS_BIN, "glab")),
            ssh: ssh_tool("ssh"),
            ssh_keygen: ssh_tool("ssh-keygen"),
            ssh_keyscan: ssh_tool("ssh-keyscan"),
            ssh_add: ssh_tool("ssh-add"),
            sh: own_shell(root.as_deref()),
            gpg: in_git(&["usr/bin"], "gpg").or_else(|| on_path("gpg")).or_else(|| macos(&gpg_dirs, "gpg")),
            prompt: None,
            git_root: root,
        }
    }

    /// The value of a `credential.helper` entry that runs Git Credential Manager. Git for Windows
    /// finds its own by name; any other, and every one elsewhere (an installer's folder is often
    /// not on the `PATH` of an app started from the Dock), is named by its path.
    pub fn credential_manager_helper(&self) -> Option<String> {
        let path = self.credential_manager.as_deref()?;
        let name = path.file_stem()?.to_string_lossy();
        if cfg!(windows) && name.eq_ignore_ascii_case("git-credential-manager") {
            return Some("manager".to_string());
        }
        Some(format!("!{}", quoted(&slashed(path))?))
    }

    /// Git's own window for a question of SSH's.
    pub fn askpass(&self) -> Option<PathBuf> {
        let root = self.git_root.as_deref()?;
        ["mingw64/bin", "clangarm64/bin", "mingw32/bin"]
            .iter()
            .map(|d| root.join(native_path(d)).join(exe("git-askpass")))
            .find(|p| p.is_file())
    }
}

/// The shell git starts helpers and the SSH command with: Git for Windows' own `sh` in its folder,
/// `/bin/sh` on Unix.
fn own_shell(root: Option<&Path>) -> Option<PathBuf> {
    if cfg!(windows) {
        let root = root?;
        return ["usr/bin", "bin"].iter().map(|d| root.join(native_path(d)).join(exe("sh"))).find(|p| p.is_file());
    }
    Some(PathBuf::from(UNIX_SH)).filter(|p| cfg!(unix) && p.is_file())
}

/// A helper value that runs Git Credential Manager.
pub fn is_credential_manager(helper: &str, tools: &Tools) -> bool {
    let helper = helper.trim();
    if matches!(helper, "manager" | "manager-core") || tools.credential_manager_helper().as_deref() == Some(helper) {
        return true;
    }
    // A path to it, with a space escaped or the whole of it quoted, and nothing after it.
    let path = helper.trim_start_matches('!').replace("\\ ", " ");
    let path = path.trim_matches(|c| c == '\'' || c == '"');
    let name = path.rsplit(['/', '\\']).next().unwrap_or_default();
    let name = name.strip_suffix(".exe").unwrap_or(name);
    matches!(name, "git-credential-manager" | "git-credential-manager-core")
}

/// A helper value that keeps what it is given (the GitHub and GitLab command lines do not).
pub fn keeps_tokens(helper: &str) -> bool {
    !helper.is_empty() && !helper.contains("auth git-credential")
}

/// The helpers that keep what they are given in the system's key store, never in a file of
/// their own: Git Credential Manager, macOS's keychain, Windows' Credential Manager, the Secret
/// Service. `store` (a plain file) and `cache` (memory that ends) are not among them.
const KEYCHAIN_HELPERS: [&str; 6] = ["osxkeychain", "wincred", "libsecret", "gnome-keyring", "manager", "manager-core"];

/// A helper value that keeps a token in the system's key store ([`KEYCHAIN_HELPERS`], by its
/// name or its program's path): where Monolith's own browser sign-in hands its access token.
pub fn keeps_in_keychain(helper: &str, tools: &Tools) -> bool {
    let helper = helper.trim();
    if is_credential_manager(helper, tools) {
        return true;
    }
    // `!<program> ...` runs a program; a bare word is git's own `git-credential-<word>`.
    let command = helper.strip_prefix('!').unwrap_or(helper).trim_start();
    let program = match command.chars().next() {
        Some(q @ ('"' | '\'')) => command[1..].split(q).next().unwrap_or_default(),
        _ => command.split(' ').next().unwrap_or_default(),
    };
    let name = program.rsplit(['/', '\\']).next().unwrap_or_default();
    let name = name.strip_suffix(".exe").unwrap_or(name);
    let name = name.strip_prefix("git-credential-").unwrap_or(name);
    // A word after the program is an option of its own (`store --file`), never the program.
    let alone = helper.starts_with('!') || !command.trim().contains(' ');
    alone && KEYCHAIN_HELPERS.contains(&name)
}

/// `2.40` of `gh version 2.40.1 (2023-12-13)`.
fn version_in(text: &str) -> Option<String> {
    let numeric = |w: &&str| w.starts_with(|c: char| c.is_ascii_digit()) && w.contains('.');
    let word = text.split([' ', '\n', '\r', ',', '(']).map(|w| w.trim_start_matches('v')).find(numeric)?;
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+' | '_');
    Some(word.chars().take_while(|c| plain(*c)).take(40).collect())
}

/// GitHub CLI of this version keeps accounts apart by its config folder.
pub fn gh_is_new_enough(version: &str) -> bool {
    let mut parts = version.split('.').map(|p| p.parse::<u32>().unwrap_or(0));
    (parts.next().unwrap_or(0), parts.next().unwrap_or(0)) >= GH_LEAST
}

/// A name an SSH setting may stand for: plain, and nothing an option begins with.
fn is_ssh_alias(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 255
        && !name.starts_with('-')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

impl Git {
    /// Git's own folder: three levels above its programs.
    pub fn install_root(&self) -> Option<PathBuf> {
        let out = self.read(&std::env::temp_dir(), &["--exec-path"]).ok()?;
        let path = native_path(String::from_utf8_lossy(&out).trim());
        path.ancestors().nth(3).filter(|p| !p.as_os_str().is_empty()).map(Path::to_path_buf)
    }

    /// One of the programs in `dir`, with the user's block without `unset` and with `set` on
    /// top. Never an argument that is a secret.
    pub fn tool_invocation(
        &self,
        program: &Path,
        dir: &Path,
        args: &[&str],
        set: &[(&str, &str)],
        unset: &[&str],
    ) -> Invocation {
        let mut block: Vec<(String, String)> = self.tool_env();
        let gone = |k: &str| {
            set.iter().any(|(name, _)| name.eq_ignore_ascii_case(k)) || unset.iter().any(|n| n.eq_ignore_ascii_case(k))
        };
        block.retain(|(k, _)| !gone(k));
        block.extend(set.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())));
        let command = program.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        Invocation {
            exe: program.to_path_buf(),
            args: args.iter().map(OsString::from).collect(),
            env: block,
            cwd: dir.to_path_buf(),
            command,
            refused: None,
        }
    }

    /// Runs one of the programs in `dir` with the user's block (and `env` on top) and reads what
    /// it says. Never an argument that is a secret.
    pub fn run_tool(
        &self,
        program: &Path,
        dir: &Path,
        args: &[&str],
        env: &[(&str, &str)],
        limit: Duration,
    ) -> Result<RunOut, GitError> {
        let invocation = self.tool_invocation(program, dir, args, env, &[]);
        self.execute(RunSpec::new(invocation, Kind::Read).limit(limit))
    }

    /// The version a program says it is.
    pub fn tool_version(&self, program: &Path, dir: &Path) -> Option<String> {
        let out = self.run_tool(program, dir, &["--version"], &[], VERSION_LIMIT).ok()?;
        version_in(&text::clean(&out.text()))
    }

    /// The accounts of a GitHub host that Git Credential Manager knows in a namespace: names
    /// only. `host`: another one than github.com.
    pub fn github_accounts(
        &self,
        manager: &Path,
        dir: &Path,
        namespace: &str,
        host: Option<&str>,
    ) -> Result<Vec<String>, GitError> {
        let url = host.map(|h| format!("https://{h}"));
        let mut args = vec!["github", "list"];
        if let Some(url) = &url {
            args.extend(["--url", url]);
        }
        let env = [("GCM_NAMESPACE", namespace), ("GCM_INTERACTIVE", "never")];
        let out = self.run_tool(manager, dir, &args, &env, LOOK_LIMIT)?.ok()?;
        let plain = |l: &&str| !l.is_empty() && l.len() <= 100 && !l.contains(char::is_whitespace);
        Ok(text::clean(&out.text()).lines().map(str::trim).filter(plain).map(str::to_string).collect())
    }

    /// The host an SSH name without a dot stands for in the user's own SSH settings. No network.
    pub fn ssh_host_of(&self, ssh: &Path, dir: &Path, name: &str) -> Option<String> {
        if !is_ssh_alias(name) {
            return None;
        }
        let out = self.run_tool(ssh, dir, &["-G", "--", name], &[], LOOK_LIMIT).ok()?.ok().ok()?;
        let printed = out.text();
        let host = printed.lines().find_map(|l| l.strip_prefix("hostname "))?.trim().to_ascii_lowercase();
        (host != name.to_ascii_lowercase() && !host.is_empty()).then_some(host)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{git, with_env};

    #[test]
    fn programs_are_found_by_absolute_paths_only() {
        let tmp = crate::testing::tempdir();
        let bin = tmp.path().join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        for name in ["gh", "glab"] {
            std::fs::write(bin.join(exe(name)), "").unwrap();
        }
        let sep = if cfg!(windows) { ';' } else { ':' };
        let path = format!(".{sep}bin{sep}{}", bin.display());
        let git_path = std::env::var("PATH").unwrap_or_default();
        let Some(found) = git() else { return };
        let Some(git) = with_env(&[("PATH", &format!("{path}{sep}{git_path}"))]) else { return };
        let tools = Tools::find(&git, None);
        assert_eq!((tools.gh, tools.glab), (Some(bin.join(exe("gh"))), Some(bin.join(exe("glab")))));
        assert_eq!(found.install_root(), git.install_root());
        // Stand-ins are the only ones.
        let front = tmp.path().join("front");
        std::fs::create_dir_all(&front).unwrap();
        std::fs::write(front.join(exe("fake-gcm")), "").unwrap();
        let tools = Tools::find(&git, Some(&front));
        assert_eq!((tools.gh.clone(), tools.ssh.clone(), tools.gpg.clone()), (None, None, None));
        assert!(tools.sh.is_some(), "git's own shell");
        let helper = tools.credential_manager_helper().unwrap();
        assert!(helper.starts_with("!'") && helper.ends_with("fake-gcm.exe'") == cfg!(windows), "{helper}");
        assert!(is_credential_manager(&helper, &tools));
    }

    #[test]
    fn helpers_are_told_apart() {
        let tools = Tools::default();
        for manager in [
            "manager",
            "manager-core",
            "C:/Program\\ Files/Git/mingw64/bin/git-credential-manager.exe",
            "!'C:/x y/git-credential-manager-core.exe'",
        ] {
            assert!(is_credential_manager(manager, &tools), "{manager}");
        }
        for other in [
            "store",
            "wincred",
            "!gh auth git-credential",
            "!git-credential-manager get; evil",
            "cache --timeout=3600",
            "",
        ] {
            assert!(!is_credential_manager(other, &tools), "{other}");
        }
        assert!(keeps_tokens("wincred") && !keeps_tokens("!'C:/gh.exe' auth git-credential") && !keeps_tokens(""));
        let none = Tools::default();
        for helper in [
            "osxkeychain",
            "wincred",
            "manager",
            "/usr/local/bin/git-credential-osxkeychain",
            "!'/opt/homebrew/bin/git-credential-osxkeychain'",
            "!\"C:/Program Files/Git/mingw64/bin/git-credential-wincred.exe\"",
            "libsecret",
        ] {
            assert!(keeps_in_keychain(helper, &none), "{helper}");
        }
        for helper in
            ["store", "store --file ~/.creds", "cache --timeout 900", "", "!f() { echo; }; f", "osxkeychain-x"]
        {
            assert!(!keeps_in_keychain(helper, &none), "{helper}");
        }
        assert_eq!(quoted("C:/a b").as_deref(), Some("'C:/a b'"));
        assert_eq!(quoted("C:/o'hara"), None);
        let manager = Tools { credential_manager: Some("x/git-credential-manager.exe".into()), ..Tools::default() };
        let named = if cfg!(windows) { "manager" } else { "!'x/git-credential-manager.exe'" };
        assert_eq!(manager.credential_manager_helper().as_deref(), Some(named));
        assert!(is_credential_manager(named, &manager));
    }

    #[test]
    fn versions_and_names_are_read() {
        assert_eq!(version_in("gh version 2.40.1 (2023-12-13)\nhttps://x").as_deref(), Some("2.40.1"));
        assert_eq!(version_in("glab 1.36.0 (2024)").as_deref(), Some("1.36.0"));
        assert_eq!(version_in("2.6.1+786ab03440").as_deref(), Some("2.6.1+786ab03440"));
        assert_eq!(version_in("gpg (GnuPG) 2.4.7").as_deref(), Some("2.4.7"));
        assert_eq!(version_in("nothing"), None);
        assert!(gh_is_new_enough("2.40.1") && gh_is_new_enough("3.0") && !gh_is_new_enough("2.39.9"));
        for (name, plain) in [("work", true), ("gh_2", true), ("-oProxyCommand", false), ("a b", false), ("a.b", false)]
        {
            assert_eq!(is_ssh_alias(name), plain, "{name}");
        }
    }

    #[test]
    fn an_ssh_name_is_resolved_by_the_users_own_settings() {
        let tmp = crate::testing::tempdir();
        std::fs::create_dir(tmp.path().join(".ssh")).unwrap();
        std::fs::write(
            tmp.path().join(".ssh/config"),
            "Host work
  HostName Git.Example.com
",
        )
        .unwrap();
        let home = tmp.path().display().to_string();
        let Some(git) = with_env(&[("HOME", &home)]) else { return };
        let Some(ssh) = Tools::find(&git, None).ssh else { return };
        if cfg!(windows) {
            assert_eq!(git.ssh_host_of(&ssh, tmp.path(), "work").as_deref(), Some("git.example.com"));
        }
        // A name no setting knows stands for itself.
        assert_eq!(git.ssh_host_of(&ssh, tmp.path(), "no-such-name-here"), None);
        assert_eq!(git.ssh_host_of(&ssh, tmp.path(), "-G"), None);
    }
}
