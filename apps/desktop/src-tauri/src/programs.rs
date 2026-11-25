//! The programs Monolith works with, for Settings, About (docs/design/redesign/accounts-settings.md
//! 2.9, 6.10): where each one is and which version it is. Monolith installs and updates none of
//! them; the page of the vendor opens behind the link dialog, on the user's click.
//!
//! - Claude Code as the launches find it (`cli_status`), Git as the Git view does
//!   ([`monolith_git::locate`]). GitHub's and GitLab's programs by their name in the user's default
//!   `PATH` (absolute local folders only), then in their installers' folders. A file that is a
//!   link, or no regular file, is passed over.
//! - The version is the first line of `--version`: no shell, the user's default environment, a
//!   deadline of [`DEADLINE`], and an empty settings folder of its own, so that the question
//!   neither reads nor writes a sign-in and asks nobody for an update (hard constraint 12).

use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::Arc;
use std::time::Duration;

use monolith_adapter_claude::runner::{CommandRunner, RunRequest, SystemRunner};
use monolith_git::{GitVersion, MIN_VERSION};
use monolith_lsp_manager::launch::server_env;
use serde::Serialize;
use tauri::State;

use crate::ipc::AppState;
use crate::platform;
use crate::runtime::{CliInfo, CommandError, Runtime};

/// How long a program may take to say its version.
const DEADLINE: Duration = Duration::from_secs(5);
/// Longer than any version; what a program prints is not trusted.
const MAX_VERSION: usize = 40;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
pub enum ProgramId {
    #[serde(rename = "claude")]
    Claude,
    #[serde(rename = "git")]
    Git,
    #[serde(rename = "gh")]
    GitHubCli,
    #[serde(rename = "glab")]
    GitLabCli,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ProgramState {
    Ok,
    /// Not found.
    Missing,
    /// Found, but older than `required`.
    Old,
    /// Found, but it does not say its version.
    Silent,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProgramRow {
    pub id: ProgramId,
    pub state: ProgramState,
    pub version: Option<String>,
    /// The oldest version Monolith works with, where there is one.
    pub required: Option<String>,
    pub path: Option<String>,
    /// The vendor's page about installing and updating it.
    pub page: String,
}

impl ProgramRow {
    fn new(id: ProgramId) -> ProgramRow {
        ProgramRow {
            id,
            state: ProgramState::Missing,
            version: None,
            required: None,
            path: None,
            page: page(id).to_string(),
        }
    }
}

const fn page(id: ProgramId) -> &'static str {
    match id {
        ProgramId::Claude => "https://code.claude.com/docs/en/setup",
        ProgramId::Git => "https://git-scm.com/downloads",
        ProgramId::GitHubCli => "https://cli.github.com/",
        ProgramId::GitLabCli => "https://gitlab.com/gitlab-org/cli#installation",
    }
}

type Env = [(String, String)];

/// What each tool is called, and the folders its installers use: a variable and a path in it.
fn tool(id: ProgramId) -> (&'static str, &'static [(&'static str, &'static str)]) {
    match id {
        ProgramId::GitLabCli => (
            "glab",
            &[
                ("ProgramFiles", "glab"),
                ("ProgramW6432", "glab"),
                ("ProgramFiles(x86)", "glab"),
                ("LOCALAPPDATA", "Programs/glab"),
            ],
        ),
        // Claude Code and Git are found by their own rules.
        _ => (
            "gh",
            &[("ProgramFiles", "GitHub CLI"), ("ProgramW6432", "GitHub CLI"), ("LOCALAPPDATA", "Programs/GitHub CLI")],
        ),
    }
}

fn value<'a>(env: &'a Env, name: &str) -> Option<&'a str> {
    env.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str()).filter(|v| !v.is_empty())
}

/// An absolute folder of this computer: not a share, not a device.
fn local(dir: &Path) -> bool {
    let disk = |prefix: Prefix<'_>| matches!(prefix, Prefix::Disk(_));
    dir.is_absolute() && !matches!(dir.components().next(), Some(Component::Prefix(p)) if !disk(p.kind()))
}

/// Where a tool is: the first plain file of its name in `PATH`, then in its installers' folders.
fn find(env: &Env, id: ProgramId, plain: &dyn Fn(&Path) -> bool) -> Option<PathBuf> {
    let (name, installs) = tool(id);
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    let path = value(env, "PATH").unwrap_or_default();
    let listed = std::env::split_paths(path).collect::<Vec<_>>();
    let installs = installs.iter().filter_map(|(var, rel)| Some(Path::new(value(env, var)?).join(rel)));
    listed.into_iter().chain(installs).filter(|dir| local(dir)).map(|dir| dir.join(&file)).find(|p| plain(p))
}

/// The version in what a program printed: the first number with a dot in its first line.
fn version_in(text: &str) -> Option<String> {
    let line = text.lines().find(|l| !l.trim().is_empty())?;
    line.split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .map(|part| part.trim_matches('.'))
        .find(|part| part.contains('.') && !part.contains(".."))
        .filter(|part| part.len() <= MAX_VERSION)
        .map(str::to_string)
}

/// The environment of the question: the user's own, without Monolith's and the agents' names, and
/// with settings of the tool's own that are empty.
fn question_env(base: &Env, settings: &Path) -> Vec<(String, String)> {
    let settings = settings.to_string_lossy().into_owned();
    let own = [
        ("GH_CONFIG_DIR", settings.as_str()),
        ("GH_NO_UPDATE_NOTIFIER", "1"),
        ("GLAB_CONFIG_DIR", settings.as_str()),
        ("GLAB_CHECK_UPDATE", "false"),
        ("GLAB_SEND_TELEMETRY", "false"),
        ("DO_NOT_TRACK", "1"),
    ];
    let mut env: Vec<(String, String)> =
        base.iter().filter(|(k, _)| !own.iter().any(|(name, _)| k.eq_ignore_ascii_case(name))).cloned().collect();
    env.extend(own.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())));
    env
}

/// What `program --version` prints, when it does (blocking).
fn ask(runner: &dyn CommandRunner, program: &Path, env: &Env, cwd: &Path) -> Option<String> {
    let request = RunRequest {
        program: program.to_path_buf(),
        args: vec!["--version".into()],
        env: env.to_vec(),
        cwd: cwd.to_path_buf(),
        timeout: DEADLINE,
        kill_on_timeout: true,
        hold: None,
        stdin: None,
    };
    match runner.run(&request) {
        Ok(out) if out.exit_code == Some(0) => Some(out.stdout),
        Ok(out) => {
            tracing::info!(code = ?out.exit_code, "a program did not say its version");
            None
        }
        Err(e) => {
            tracing::info!(error = %e, "a program did not say its version");
            None
        }
    }
}

/// A tool of a Git host (blocking).
fn tool_row(id: ProgramId, env: &Env, cwd: &Path, runner: &dyn CommandRunner) -> ProgramRow {
    let mut row = ProgramRow::new(id);
    let Some(program) = find(env, id, &platform::is_plain_file) else { return row };
    row.version = ask(runner, &program, env, cwd).as_deref().and_then(version_in);
    row.state = if row.version.is_some() { ProgramState::Ok } else { ProgramState::Silent };
    row.path = Some(program.display().to_string());
    row
}

/// Git, found as the Git view finds it (blocking).
fn git_row(env: &Env, cwd: &Path, runner: &dyn CommandRunner) -> ProgramRow {
    let mut row = ProgramRow { required: Some(MIN_VERSION.to_string()), ..ProgramRow::new(ProgramId::Git) };
    let Ok(program) = monolith_git::locate(env) else { return row };
    let version = ask(runner, &program, env, cwd).as_deref().and_then(GitVersion::parse);
    row.state = match version {
        Some(v) if v < MIN_VERSION => ProgramState::Old,
        Some(_) => ProgramState::Ok,
        None => ProgramState::Silent,
    };
    row.version = version.map(|v| v.to_string());
    row.path = Some(program.display().to_string());
    row
}

/// Claude Code as the launches find it: the install they start, else the first one found.
fn claude_row(cli: CliInfo) -> ProgramRow {
    let mut row = ProgramRow { required: Some(cli.gate), ..ProgramRow::new(ProgramId::Claude) };
    if let (Some(path), true) = (&cli.selected, cli.meets_gate) {
        row.state = if cli.version.is_some() { ProgramState::Ok } else { ProgramState::Silent };
        row.version = cli.version;
        row.path = Some(path.clone());
        return row;
    }
    let found = cli.candidates.iter().find(|c| c.version.is_some()).or(cli.candidates.first());
    if let Some(found) = found {
        row.state = if found.version.is_some() { ProgramState::Old } else { ProgramState::Silent };
        row.version = found.version.clone();
        row.path = Some(found.path.display().to_string());
    }
    row
}

/// The programs of Settings, About, in their order. Asked again each time the page opens; it starts
/// nothing but `--version`.
#[tauri::command]
#[specta::specta]
pub async fn programs_status(
    rt: State<'_, Arc<Runtime>>,
    state: State<'_, AppState>,
) -> Result<Vec<ProgramRow>, CommandError> {
    let settings = state.paths.runtime().join("programs");
    let base = tauri::async_runtime::spawn_blocking(move || {
        std::fs::create_dir_all(&settings).map_err(|e| {
            tracing::warn!(error = %e, "cannot make the folder for the programs' versions");
            CommandError::new(crate::runtime::CommandErrorKind::Platform, Some("io"), e.to_string())
        })?;
        let env = monolith_adapter_claude::env::user_default_environment().map_err(|e| {
            CommandError::new(crate::runtime::CommandErrorKind::Platform, Some("environment"), e.to_string())
        })?;
        Ok::<_, CommandError>((question_env(&server_env(&env, &[]), &settings), settings))
    })
    .await
    .map_err(CommandError::join)??;
    let asked = |id: ProgramId| {
        let (env, cwd) = base.clone();
        tauri::async_runtime::spawn_blocking(move || match id {
            ProgramId::Git => git_row(&env, &cwd, &SystemRunner),
            id => tool_row(id, &env, &cwd, &SystemRunner),
        })
    };
    let (git, gh, glab) = (asked(ProgramId::Git), asked(ProgramId::GitHubCli), asked(ProgramId::GitLabCli));
    let claude = claude_row(crate::runtime::cli_info(&rt).await);
    let join = CommandError::join;
    Ok(vec![claude, git.await.map_err(join)?, gh.await.map_err(join)?, glab.await.map_err(join)?])
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::sync::Mutex;

    use monolith_adapter_claude::runner::{RunError, RunOutput};
    use monolith_core::InstallCandidate;

    use super::*;

    /// Answers every question the same, and keeps what it was asked.
    struct Says(Result<RunOutput, RunError>, Mutex<Vec<RunRequest>>);

    impl Says {
        fn new(code: i32, stdout: &str) -> Says {
            let out = RunOutput { exit_code: Some(code), stdout: stdout.into(), stderr: String::new() };
            Says(Ok(out), Mutex::default())
        }
    }

    impl CommandRunner for Says {
        fn run(&self, request: &RunRequest) -> Result<RunOutput, RunError> {
            self.1.lock().unwrap().push(request.clone());
            self.0.clone()
        }
    }

    fn env(list: &[(&str, &Path)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| ((*k).to_string(), v.to_string_lossy().into_owned())).collect()
    }

    fn exe(dir: &Path, name: &str) -> PathBuf {
        std::fs::create_dir_all(dir).unwrap();
        let path = dir.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));
        std::fs::write(&path, b"MZ").unwrap();
        path
    }

    #[test]
    fn versions_are_read_from_the_first_line() {
        for (text, version) in [
            ("gh version 2.80.0 (2025-09-23)\nhttps://github.com/cli/cli/releases/tag/v2.80.0\n", Some("2.80.0")),
            ("glab 1.67.0 (c5a6ba10)\n", Some("1.67.0")),
            ("Current glab version: v1.22.0\n", Some("1.22.0")),
            ("git version 2.51.0.windows.1\n", Some("2.51.0")),
            ("\n  tool 3.4\n", Some("3.4")),
            ("no number at all", None),
            ("version 7", None),
            ("...", None),
            ("", None),
            ("\u{202e}gh 1.2.3", Some("1.2.3")),
        ] {
            assert_eq!(version_in(text).as_deref(), version, "{text:?}");
        }
        // Nothing longer than a version comes through.
        assert_eq!(version_in(&format!("gh 1.{}", "2".repeat(200))), None);
    }

    #[test]
    fn a_tool_is_found_in_path_then_in_its_installers_folder() {
        let t = tempfile::tempdir().unwrap();
        let (bin, files) = (t.path().join("bin"), t.path().join("files"));
        let installed = exe(&files.join("GitHub CLI"), "gh");
        let here = env(&[("Path", &bin), ("ProgramFiles", &files)]);
        assert_eq!(find(&here, ProgramId::GitHubCli, &platform::is_plain_file), Some(installed));
        assert_eq!(find(&here, ProgramId::GitLabCli, &platform::is_plain_file), None);
        let first = exe(&bin, "gh");
        assert_eq!(find(&here, ProgramId::GitHubCli, &platform::is_plain_file), Some(first));
        // A folder of that name is no program.
        let folder = t.path().join("folder");
        std::fs::create_dir_all(folder.join(format!("glab{}", std::env::consts::EXE_SUFFIX))).unwrap();
        assert_eq!(find(&env(&[("PATH", &folder)]), ProgramId::GitLabCli, &platform::is_plain_file), None);
    }

    /// A relative entry, a share and a device are never looked into.
    #[cfg(windows)]
    #[test]
    fn only_folders_of_this_computer_are_looked_into() {
        let any = |_: &Path| true;
        for path in [r"tools", r".\bin", r"\\server\share\bin", r"\\?\C:\bin", r"\\.\pipe", r"\bin"] {
            let env = vec![("PATH".to_string(), path.to_string())];
            assert_eq!(find(&env, ProgramId::GitHubCli, &any), None, "{path}");
        }
        let env = vec![("PATH".to_string(), r"tools;C:\a b;D:\x".to_string())];
        assert_eq!(find(&env, ProgramId::GitHubCli, &any), Some(PathBuf::from(r"C:\a b\gh.exe")));
    }

    #[test]
    fn a_tool_is_asked_once_without_its_settings_and_without_an_update_check() {
        let t = tempfile::tempdir().unwrap();
        let path = exe(t.path(), "gh");
        let mut base = env(&[("PATH", t.path())]);
        base.push(("gh_config_dir".into(), "C:/users-own".into()));
        base.push(("GLAB_CHECK_UPDATE".into(), "true".into()));
        let settings = t.path().join("own");
        let asked = question_env(&base, &settings);
        let says = Says::new(0, "gh version 2.80.0 (2025-09-23)\n");
        let row = tool_row(ProgramId::GitHubCli, &asked, t.path(), &says);
        assert_eq!(row.state, ProgramState::Ok);
        assert_eq!(row.version.as_deref(), Some("2.80.0"));
        assert_eq!(row.path, Some(path.display().to_string()));
        assert_eq!(row.required, None);
        let requests = says.1.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].program, path);
        assert_eq!(requests[0].args, ["--version"]);
        assert_eq!(requests[0].timeout, DEADLINE);
        assert!(requests[0].kill_on_timeout && requests[0].stdin.is_none());
        let get = |name: &str| {
            let all: Vec<&str> =
                requests[0].env.iter().filter(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str()).collect();
            assert_eq!(all.len(), 1, "{name}");
            all[0]
        };
        assert_eq!(get("GH_CONFIG_DIR"), settings.to_string_lossy());
        assert_eq!(get("GLAB_CONFIG_DIR"), settings.to_string_lossy());
        assert_eq!(get("GLAB_CHECK_UPDATE"), "false");
        assert_eq!(get("GH_NO_UPDATE_NOTIFIER"), "1");
    }

    #[test]
    fn missing_and_silent_tools_say_so() {
        let t = tempfile::tempdir().unwrap();
        let here = env(&[("PATH", t.path())]);
        let says = Says::new(0, "glab 1.67.0\n");
        let row = tool_row(ProgramId::GitLabCli, &here, t.path(), &says);
        assert_eq!((row.state, row.version, row.path), (ProgramState::Missing, None, None));
        assert!(says.1.lock().unwrap().is_empty(), "nothing runs when nothing is there");
        exe(t.path(), "glab");
        for silent in [
            Says::new(0, "help\n"),
            Says::new(1, "glab 1.67.0\n"),
            Says(Err(RunError::Timeout(DEADLINE)), Mutex::default()),
        ] {
            let row = tool_row(ProgramId::GitLabCli, &here, t.path(), &silent);
            assert_eq!((row.state, row.version), (ProgramState::Silent, None));
            assert!(row.path.is_some());
        }
    }

    #[test]
    fn git_is_old_below_what_the_git_view_needs() {
        let t = tempfile::tempdir().unwrap();
        exe(t.path(), "git");
        let here = env(&[("PATH", t.path())]);
        for (text, state, version) in [
            ("git version 2.51.0.windows.1\n", ProgramState::Ok, Some("2.51.0")),
            ("git version 2.30.1.windows.1\n", ProgramState::Old, Some("2.30.1")),
            ("not git", ProgramState::Silent, None),
        ] {
            let row = git_row(&here, t.path(), &Says::new(0, text));
            assert_eq!((row.state, row.version.as_deref()), (state, version), "{text}");
            assert_eq!(row.required, Some(MIN_VERSION.to_string()));
        }
        let none = git_row(&env(&[("PATH", &t.path().join("none"))]), t.path(), &Says::new(0, ""));
        assert_eq!(none.state, ProgramState::Missing);
    }

    #[test]
    fn claude_code_is_the_install_the_launches_take() {
        let candidate = |path: &str, version: Option<&str>| InstallCandidate {
            path: PathBuf::from(path),
            version: version.map(str::to_string),
            source: "PATH".into(),
            meets_gate: false,
        };
        let cli = |selected: Option<&str>, candidates: Vec<InstallCandidate>| CliInfo {
            selected: selected.map(str::to_string),
            version: selected.map(|_| "2.1.331".to_string()),
            gate: "2.1.330".into(),
            meets_gate: selected.is_some(),
            problem: None,
            candidates,
            override_active: false,
            thinking_display: true,
            verified_version: "2.1.331".into(),
        };
        let row = claude_row(cli(Some("C:/a/claude.exe"), vec![candidate("C:/b/claude.exe", Some("2.0.0"))]));
        assert_eq!((row.state, row.version.as_deref()), (ProgramState::Ok, Some("2.1.331")));
        assert_eq!(row.path.as_deref(), Some("C:/a/claude.exe"));
        let row =
            claude_row(cli(None, vec![candidate("C:/s/claude.cmd", None), candidate("C:/b/c.exe", Some("2.0.0"))]));
        assert_eq!((row.state, row.version.as_deref()), (ProgramState::Old, Some("2.0.0")));
        assert_eq!((row.path.as_deref(), row.required.as_deref()), (Some("C:/b/c.exe"), Some("2.1.330")));
        let row = claude_row(cli(None, vec![candidate("C:/s/claude.cmd", None)]));
        assert_eq!((row.state, row.version), (ProgramState::Silent, None));
        assert_eq!(claude_row(cli(None, Vec::new())).state, ProgramState::Missing);
    }

    #[test]
    fn the_pages_are_web_pages() {
        for id in [ProgramId::Claude, ProgramId::Git, ProgramId::GitHubCli, ProgramId::GitLabCli] {
            let url = crate::links::validate_external_url(page(id)).unwrap();
            assert_eq!(url.scheme(), "https");
        }
    }
}
