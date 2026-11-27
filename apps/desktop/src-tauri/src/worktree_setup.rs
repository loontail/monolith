//! What a project gives its new worktrees (docs/design/redesign/git-profiles.md 2.5, 6.16; the
//! card "New worktree" of Settings › Projects):
//!
//! - **Copy files**: the patterns of `.worktreeinclude` at the root of the checkout the project is
//!   in (the CLI's own worktrees read the same file; `monolith_git::includes` copies by it). They are
//!   read and written through the workspace service: its guard, no links, protected names refused,
//!   and a write that checks the version the patterns were edited from. Comment lines stay where
//!   they are and are not shown; an empty list removes the file (to the Recycle Bin).
//! - **Run**: one command line, kept by Monolith only (`project.worktree.<projectId>` `{ run }`) and
//!   never read from the repository. It is for worktrees made from then on: `worktree_create` marks
//!   a new worktree of a project that has one (`worktree.setup.<worktreeId>` = `"due"`). The
//!   worktree's first chat, which starts after the worktree's own trust, gets it back as
//!   `SessionStarted.setup`; the window then asks for `shell_open_setup`, which starts the user's
//!   default shell in the chat's folder with the command as its argument (the shells' own
//!   `open_setup`) and marks the setup started, so it runs once. A worktree made before the command
//!   was set never runs it. The command text never comes from the window, and nothing is typed into
//!   a shell (C4).
//!
//! Every change is the user's click in Settings.

use std::path::PathBuf;
use std::sync::Arc;

use monolith_adapter_claude::session::now;
use monolith_core::workspace::{FileVersion, FsErrorCode, RootKind, SaveEncoding, TextFile};
use monolith_core::{Project, ProjectId, RootId, WorktreeId};
use monolith_git::includes::INCLUDE_FILE;
use monolith_workspace::{RootSpec, Workspace};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::State;
use tauri::ipc::Channel;

use crate::git::GitView;
use crate::runtime::{CommandError, Runtime};
use crate::settings::SettingKey;
use crate::shells::{ShellEvent, ShellHost, ShellInfo, ShellKind, command_problem};
use crate::store::StoreHandle;
use crate::termio::{TerminalBytes, check_size};

/// Patterns a project's `.worktreeinclude` may hold from here.
pub const MAX_PATTERNS: usize = 50;
/// The longest pattern, in characters.
const MAX_PATTERN: usize = 260;

fn run_key(project: &ProjectId) -> String {
    format!("project.worktree.{project}")
}

/// The settings rows of the worktrees' setups: `"due"` from the worktree's making until its setup
/// starts, then the time it started.
const SETUP_KEYS: &str = "worktree.setup.";
/// The mark of a worktree whose setup has not started yet.
const DUE: &str = "due";

fn setup_key(worktree: &WorktreeId) -> String {
    format!("{SETUP_KEYS}{worktree}")
}

/// The command new worktrees of `project` run; none when there is none or what is kept is not one.
pub fn run_of(store: &StoreHandle, project: &ProjectId) -> Option<String> {
    let value = store.setting_get(&run_key(project)).ok().flatten()?;
    let run = value.get("run")?.as_str()?;
    command_problem(run).is_none().then(|| run.to_string())
}

/// What the card "New worktree" shows of a project.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectWorktree {
    /// The project is in a repository, so worktrees can be made of it.
    pub repository: bool,
    /// The patterns of `.worktreeinclude`, without its comments and blank lines.
    pub patterns: Vec<String>,
    /// The file's version; none while there is no file.
    pub version: Option<FileVersion>,
    /// The command a new worktree's first chat runs.
    pub run: Option<String>,
}

/// A change of the card's dialogs; what is left out stays.
#[derive(Clone, Debug, Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectWorktreeChange {
    /// The new patterns, one per line; an empty list removes the file.
    pub patterns: Option<Vec<String>>,
    /// The version of `.worktreeinclude` the patterns were edited from; none: there was no file.
    pub version: Option<FileVersion>,
    /// The new command; an empty one is none.
    pub run: Option<String>,
}

/// Why a pattern cannot go into `.worktreeinclude` from here, by its code.
pub fn pattern_problem(pattern: &str) -> Option<&'static str> {
    let body = pattern.strip_prefix('!').unwrap_or(pattern);
    let body = body.strip_prefix('/').unwrap_or(body);
    if pattern.chars().count() > MAX_PATTERN || pattern.chars().any(char::is_control) {
        return Some("patternInvalid");
    }
    let bytes = body.as_bytes();
    let drive = bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';
    let rooted = body.starts_with(['/', '\\']) || drive;
    if rooted || body.split(['/', '\\']).any(|part| part == "..") || body.is_empty() {
        return Some("notRelative");
    }
    if crate::worktrees::protected_include(body) {
        return Some("protectedName");
    }
    None
}

/// The patterns of a `.worktreeinclude` text: its lines without comments and blank lines.
pub fn patterns_of(text: &str) -> Vec<String> {
    text.lines()
        .map(|l| l.trim_end_matches('\r').trim())
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(str::to_string)
        .collect()
}

/// `text` with its patterns replaced by `patterns` where the first one stood: its comments stay
/// where they are, its blank lines go with its patterns. The file's own line break is kept.
pub fn with_patterns(text: &str, patterns: &[String]) -> String {
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut out: Vec<&str> = Vec::new();
    let mut placed = false;
    for line in text.lines().map(|l| l.trim_end_matches('\r')) {
        let kept = line.trim_start().starts_with('#');
        if kept {
            out.push(line);
        } else if !placed && !line.trim().is_empty() {
            out.extend(patterns.iter().map(String::as_str));
            placed = true;
        }
    }
    if !placed {
        out.extend(patterns.iter().map(String::as_str));
    }
    let mut joined = out.join(eol);
    joined.push_str(eol);
    joined
}

/// The checkout root of the project's repository as a root of the workspace service; none when the
/// project is in no repository.
fn include_root(
    rt: &Runtime,
    view: &GitView,
    ws: &Workspace,
    project: &Project,
) -> Result<Option<RootId>, CommandError> {
    let Some(top) = crate::worktrees::project_top(rt, view, project)? else { return Ok(None) };
    let spec = RootSpec {
        kind: RootKind::Project,
        path: top,
        scope: format!("worktree-include:{}", project.id),
        read_only: false,
    };
    ws.add_root(spec).map(|info| Some(info.id)).map_err(crate::workspace::fs_error)
}

/// The file as it is, or none.
fn read_include(ws: &Workspace, root: &RootId) -> Result<Option<TextFile>, CommandError> {
    match ws.read_text(root, INCLUDE_FILE, None) {
        Ok(file) => Ok(Some(file)),
        Err(FsErrorCode::NotFound) => Ok(None),
        Err(code) => Err(crate::workspace::fs_error(code)),
    }
}

fn project_of(rt: &Runtime, id: &ProjectId) -> Result<Project, CommandError> {
    rt.db()?.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))
}

fn read(rt: &Runtime, view: &GitView, ws: &Workspace, id: &ProjectId) -> Result<ProjectWorktree, CommandError> {
    let project = project_of(rt, id)?;
    let run = run_of(&rt.store, id);
    let Some(root) = include_root(rt, view, ws, &project)? else {
        return Ok(ProjectWorktree { repository: false, patterns: Vec::new(), version: None, run });
    };
    let file = read_include(ws, &root)?;
    Ok(ProjectWorktree {
        repository: true,
        patterns: file.as_ref().map(|f| patterns_of(&f.text)).unwrap_or_default(),
        version: file.map(|f| f.version),
        run,
    })
}

/// Writes the patterns, after checking them and the version they were edited from. `remove` takes
/// the file away (the Recycle Bin of the window).
fn write_patterns(
    ws: &Workspace,
    root: &RootId,
    patterns: &[String],
    version: Option<&FileVersion>,
    remove: impl FnOnce(&RootId) -> Result<(), FsErrorCode>,
) -> Result<(), CommandError> {
    let patterns: Vec<String> = patterns.iter().map(|p| p.trim().to_string()).filter(|p| !p.is_empty()).collect();
    if patterns.len() > MAX_PATTERNS {
        return Err(CommandError::refused("tooManyPatterns", format!("at most {MAX_PATTERNS} patterns")));
    }
    if let Some((pattern, code)) = patterns.iter().find_map(|p| pattern_problem(p).map(|code| (p, code))) {
        // The message is the pattern itself: the dialog says what is wrong with which one.
        return Err(CommandError::refused(code, pattern.clone()));
    }
    let now = read_include(ws, root)?;
    let changed = match (&now, version) {
        (Some(file), Some(v)) => file.version.tag != v.tag,
        (None, None) => false,
        _ => true,
    };
    if changed {
        return Err(crate::workspace::fs_error(FsErrorCode::Conflict));
    }
    match now {
        None if patterns.is_empty() => Ok(()),
        Some(_) if patterns.is_empty() => remove(root).map_err(crate::workspace::fs_error),
        Some(file) => {
            let encoding = SaveEncoding { encoding: file.meta.encoding.clone(), bom: file.meta.bom };
            let text = with_patterns(&file.text, &patterns);
            ws.write_text(root, INCLUDE_FILE, &text, &encoding, Some(&file.version), false)
                .map(drop)
                .map_err(crate::workspace::fs_error)
        }
        None => {
            let encoding = SaveEncoding { encoding: "UTF-8".into(), bom: false };
            ws.write_text(root, INCLUDE_FILE, &with_patterns("", &patterns), &encoding, None, false)
                .map(drop)
                .map_err(crate::workspace::fs_error)
        }
    }
}

fn write_run(store: &StoreHandle, project: &ProjectId, run: &str) -> Result<(), CommandError> {
    let run = run.trim();
    if run.is_empty() {
        store.setting_delete(&run_key(project))?;
        return Ok(());
    }
    if let Some(problem) = command_problem(run) {
        return Err(CommandError::refused("commandInvalid", problem));
    }
    store.setting_set(&run_key(project), &json!({ "run": run }))?;
    Ok(())
}

fn change(
    rt: &Runtime,
    view: &GitView,
    ws: &Workspace,
    id: &ProjectId,
    change: &ProjectWorktreeChange,
    remove: impl FnOnce(&RootId) -> Result<(), FsErrorCode>,
) -> Result<ProjectWorktree, CommandError> {
    let project = project_of(rt, id)?;
    if let Some(patterns) = &change.patterns {
        let root = include_root(rt, view, ws, &project)?.ok_or_else(|| {
            CommandError::refused("notARepository", "the project folder is not inside a git repository")
        })?;
        write_patterns(ws, &root, patterns, change.version.as_ref(), remove)?;
        tracing::info!(project = %id, patterns = patterns.len(), "the files new worktrees copy changed");
    }
    if let Some(run) = &change.run {
        write_run(&rt.store, id, run)?;
        tracing::info!(project = %id, "the command of new worktrees changed");
    }
    read(rt, view, ws, id)
}

/// The mark of a worktree that was just made: its first chat runs the project's command (the plan
/// said "Runs …"). Nothing while the project has none.
pub(crate) fn mark_new(store: &StoreHandle, project: &ProjectId, worktree: &WorktreeId) -> Result<(), CommandError> {
    if run_of(store, project).is_some() {
        store.setting_set(&setup_key(worktree), &json!(DUE))?;
    }
    Ok(())
}

fn is_due(store: &StoreHandle, worktree: &WorktreeId) -> bool {
    store.setting_get(&setup_key(worktree)).ok().flatten().is_some_and(|v| v.as_str() == Some(DUE))
}

/// The worktree whose setup a chat that just started in it opens (session_start, after the
/// worktree's trust): one made while its project had a command, whose setup has not started, while
/// the project still has one. Where the command went meanwhile, this first chat ends the wait: the
/// worktree runs none from then on.
pub(crate) fn setup_due(store: &StoreHandle, project: &ProjectId, worktree: Option<&WorktreeId>) -> Option<WorktreeId> {
    let worktree = worktree?;
    if !is_due(store, worktree) {
        return None;
    }
    if run_of(store, project).is_none() {
        forget_worktree(store, worktree);
        return None;
    }
    Some(worktree.clone())
}

/// A removed worktree's mark goes with it.
pub(crate) fn forget_worktree(store: &StoreHandle, worktree: &WorktreeId) {
    if let Err(e) = store.setting_delete(&setup_key(worktree)) {
        tracing::warn!(error = %e, "the setup mark of a removed worktree stays");
    }
}

/// The marks of worktrees that are not kept any more: a removed project's, whose rows went with it
/// (project_remove, once the project is gone).
pub(crate) fn forget_gone(rt: &Runtime) -> Result<(), CommandError> {
    let db = rt.db()?;
    for key in rt.store.setting_keys(SETUP_KEYS)? {
        let id = WorktreeId::new(&key[SETUP_KEYS.len()..]);
        if db.get_worktree(&id)?.is_none() {
            rt.store.setting_delete(&key)?;
        }
    }
    Ok(())
}

/// What a setup is started with: the worktree's folder, the command, the default shell and the
/// worktree's ports. Marks the worktree, so a second call is `setupStarted`.
struct SetupStart {
    folder: PathBuf,
    command: String,
    preferred: Option<ShellKind>,
    ports: Vec<(String, String)>,
}

fn claim_setup(rt: &Runtime, id: &WorktreeId) -> Result<SetupStart, CommandError> {
    let db = rt.db()?;
    let worktree = db.get_worktree(id)?.ok_or_else(|| CommandError::not_found(format!("no worktree {id}")))?;
    let project = project_of(rt, &worktree.project_id)?;
    let worktree = crate::worktrees::usable(rt, &project, id)?;
    // The worktree's own trust, checked again: the window's word is not enough.
    crate::trust::require_trusted_in(rt, &project, Some(&worktree))?;
    let command = run_of(&rt.store, &project.id)
        .ok_or_else(|| CommandError::refused("noCommand", "the project has no command for new worktrees"))?;
    let key = setup_key(id);
    match rt.store.setting_get(&key)? {
        Some(mark) if mark.as_str() == Some(DUE) => {}
        Some(_) => return Err(CommandError::refused("setupStarted", "this worktree's setup started already")),
        None => return Err(CommandError::refused("noSetup", "this worktree was made without a setup")),
    }
    rt.store.setting_set(&key, &Value::from(now().0))?;
    let preferred = crate::settings::chosen(&rt.store, SettingKey::TerminalDefaultShell)
        .and_then(|kind| serde_json::from_value::<ShellKind>(Value::String(kind)).ok());
    Ok(SetupStart {
        folder: worktree.chat_dir(),
        command,
        preferred,
        ports: monolith_adapter_claude::env::worktree_port_env(Some(&worktree)),
    })
}

// ---- Commands ----

/// The card "New worktree" of a project: the patterns of `.worktreeinclude` with the file's
/// version, and the command (reads only).
#[tauri::command]
#[specta::specta]
pub async fn project_worktree_get(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    ws: State<'_, Arc<Workspace>>,
    project_id: ProjectId,
) -> Result<ProjectWorktree, CommandError> {
    let (rt, view, ws) = (Arc::clone(&rt), Arc::clone(&view), Arc::clone(&ws));
    tauri::async_runtime::spawn_blocking(move || read(&rt, &view, &ws, &project_id))
        .await
        .map_err(CommandError::join)?
}

/// Saves what the user typed in "Copy files" or "Run" (the dialog's Save). Patterns that were
/// edited from another version of the file are `conflict`, and nothing is written.
#[tauri::command]
#[specta::specta]
pub async fn project_worktree_set(
    window: tauri::WebviewWindow,
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    ws: State<'_, Arc<Workspace>>,
    project_id: ProjectId,
    change: ProjectWorktreeChange,
) -> Result<ProjectWorktree, CommandError> {
    #[cfg(windows)]
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner = {
        let _ = &window;
        0
    };
    let (rt, view, ws) = (Arc::clone(&rt), Arc::clone(&view), Arc::clone(&ws));
    tauri::async_runtime::spawn_blocking(move || {
        let trash = |root: &RootId| ws.trash(root, &[INCLUDE_FILE.to_string()], owner);
        self::change(&rt, &view, &ws, &project_id, &change, trash)
    })
    .await
    .map_err(CommandError::join)?
}

/// Starts a new worktree's setup (the window asks once its first chat started, which answered
/// `setup`): the user's default shell in the chat's folder, running the project's command first.
/// Refused while the worktree is not trusted (`trustRequired`), without a command (`noCommand`), for
/// a worktree made without one (`noSetup`) and the second time (`setupStarted`).
#[tauri::command]
#[specta::specta]
pub async fn shell_open_setup(
    rt: State<'_, Arc<Runtime>>,
    host: State<'_, Arc<ShellHost>>,
    worktree_id: WorktreeId,
    cols: u16,
    rows: u16,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<ShellEvent>,
) -> Result<ShellInfo, CommandError> {
    check_size(cols, rows)?;
    let (rt, host) = (Arc::clone(&rt), Arc::clone(&host));
    tauri::async_runtime::spawn_blocking(move || {
        let start = claim_setup(&rt, &worktree_id)?;
        let opened = host.open_setup(
            start.preferred,
            &start.folder,
            &start.command,
            &start.ports,
            (cols, rows),
            on_output,
            on_events,
        );
        match opened {
            Ok(shell) => {
                tracing::info!(worktree = %worktree_id, kind = ?shell.kind, "a worktree's setup started");
                Ok(shell.info())
            }
            Err(e) => {
                // It did not start: the next chat may try again.
                if let Err(kept) = rt.store.setting_set(&setup_key(&worktree_id), &json!(DUE)) {
                    tracing::warn!(error = %kept, "a setup that did not start is not asked for again");
                }
                Err(e)
            }
        }
    })
    .await
    .map_err(CommandError::join)?
}

#[cfg(test)]
mod tests;
