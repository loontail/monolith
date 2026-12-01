//! The language-server manager's IPC: the languages of Settings ›
//! Editor and terminal, and the stdio host the editor's client uses.
//!
//! What may reach the network: `lsp_install`, the user's Install, Update or repair (a `UserClick`
//! made here and nowhere else; the source scan in the tests below checks it, since a new server on
//! this computer is the user's choice), and [`update_by_themselves`]: once the window is up, and
//! when the user turns the setting on again, the servers Monolith installed are brought to the
//! catalog's versions (`lsp.autoUpdate`, on unless the user turned it off). Every other command is
//! local. The downloads run in Rust; the webview never fetches and never supplies a hash or a path.
//!
//! Hosting (`lsp_start`) needs the folder's Monolith trust (the chats' gate). The language's
//! switch or its Install in Settings is the consent to run its server:
//! a server starts in a trusted folder without a further question. Only a launch whose
//! program (or a path argument) lies inside the folder itself is repository code (hard constraint 10): it needs
//! the user's confirmation of exactly that command line in that folder, recorded by the
//! click-only `lsp_confirm_start` (the editor's Review). Messages reach the webview on a raw
//! channel (one LSP body per `ArrayBuffer`), lifecycle events on a second one.
//!
//! The start gates live in [`start_host`], which counts every spawn (`LspState::spawns`) so the
//! tests can show that nothing starts in an untrusted folder, nor from inside the folder before
//! its confirmation.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use monolith_core::{Paths, Project, ProjectId, Timestamp, Worktree, WorktreeId};
use monolith_lsp_manager::catalog::Catalog;
use monolith_lsp_manager::grant::UserClick;
use monolith_lsp_manager::host::{Host, HostEvent, HostKey, HostRegistry, HostSink};
use monolith_lsp_manager::install::Progress;
use monolith_lsp_manager::launch::{ServerLaunch, server_env};
use monolith_lsp_manager::{Fetcher, Manager, ManagerError, Overview};
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::{Channel, InvokeResponseBody, IpcResponse};

use crate::runtime::{CommandError, CommandErrorKind, Runtime};
use crate::settings::{SettingKey, flag};

/// How long a stopped server may take to exit before its job ends it.
const STOP_GRACE: Duration = Duration::from_secs(2);

/// The manager and the running servers (app state).
pub struct LspState {
    pub manager: Arc<Manager>,
    pub hosts: HostRegistry,
    /// The environment servers and detection see.
    env: fn() -> Vec<(String, String)>,
    /// Servers started in this run (the gates' tests count them).
    pub spawns: AtomicU64,
    /// Held while a start checks for a running server and spawns one, so two starts at once
    /// never spawn two (one server per launch and folder).
    starting: std::sync::Mutex<()>,
}

impl LspState {
    /// Opens the store under `<MONOLITH_HOME>\lsp` (paths.rs creates and protects it). Local
    /// only: nothing is fetched. A broken embedded catalog (a build error the tests catch)
    /// leaves an empty catalog.
    pub fn open(paths: &Paths) -> LspState {
        let catalog = Catalog::embedded().unwrap_or_else(|e| {
            tracing::error!(error = %e, "language servers: the embedded catalog is invalid");
            Catalog { schema: monolith_lsp_manager::catalog::SCHEMA, reviewed: String::new(), servers: Vec::new() }
        });
        let fetcher = Fetcher::new(env!("CARGO_PKG_VERSION"));
        let manager = Manager::new(crate::paths::lsp_dir(paths), catalog, fetcher);
        LspState {
            manager: Arc::new(manager),
            hosts: HostRegistry::default(),
            env: base_env,
            spawns: AtomicU64::new(0),
            starting: std::sync::Mutex::new(()),
        }
    }

    /// Ends the servers that run in `folders` (a project's and its worktrees'): the user took their
    /// trust back, or the project left.
    pub fn stop_in(&self, folders: &[PathBuf]) {
        for host in self.hosts.all() {
            if folders.iter().any(|f| crate::projects::is_within(&host.key.root, f)) {
                host.stop(STOP_GRACE);
                self.hosts.remove(&host.id);
            }
        }
    }

    /// On app exit: every server ends (their jobs would end them anyway).
    pub fn shutdown(&self) {
        self.hosts.stop_all(Duration::from_millis(500));
    }

    /// Brings the installed servers to the catalog's versions when the setting is on (blocking).
    /// Returns the languages whose server was tried; none while the setting is off.
    pub fn update_installed(&self, store: &crate::store::StoreHandle) -> Vec<String> {
        if !flag(store, SettingKey::LspAutoUpdate) {
            return Vec::new();
        }
        self.manager.update_installed(&(self.env)()).into_iter().map(|(language, _)| language).collect()
    }
}

/// Updates the installed servers on a thread of its own, while `lsp.autoUpdate` is on: at the app's
/// start, and when the user turns the setting on. A failure is logged and waits for the next start
/// or the user's Update; the languages' rows follow the install while it runs.
pub fn update_by_themselves(lsp: &Arc<LspState>, store: &Arc<crate::store::StoreHandle>) {
    let (lsp, store) = (Arc::clone(lsp), Arc::clone(store));
    if let Err(e) = std::thread::Builder::new().name("lsp-update".into()).spawn(move || {
        let tried = lsp.update_installed(&store);
        if !tried.is_empty() {
            tracing::info!(languages = ?tried, "language servers: the installed ones were brought to the catalog");
        }
    }) {
        tracing::warn!(error = %e, "language servers: the update cannot start");
    }
}

fn error(e: ManagerError) -> CommandError {
    let kind = match &e {
        ManagerError::UnknownLanguage(_) => CommandErrorKind::NotFound,
        ManagerError::Io(_) => CommandErrorKind::Platform,
        _ => CommandErrorKind::Refused,
    };
    CommandError::new(kind, Some(e.code()), e.to_string())
}

fn host_error(e: monolith_lsp_manager::host::HostError) -> CommandError {
    let kind = match e {
        monolith_lsp_manager::host::HostError::Unknown => CommandErrorKind::NotFound,
        monolith_lsp_manager::host::HostError::Spawn(_) => CommandErrorKind::Platform,
        _ => CommandErrorKind::Refused,
    };
    CommandError::new(kind, Some(e.code()), e.to_string())
}

/// The user's default environment block (what servers and detection see), never Monolith's
/// own environment. Without one, the process environment filtered the same way.
fn base_env() -> Vec<(String, String)> {
    match monolith_adapter_claude::env::user_default_environment() {
        Ok(env) => env,
        Err(e) => {
            tracing::warn!(error = %e, "language servers: no default environment block; using the filtered process environment");
            let own: Vec<(String, String)> = std::env::vars_os()
                .map(|(k, v)| (k.to_string_lossy().into_owned(), v.to_string_lossy().into_owned()))
                .collect();
            server_env(&own, &[])
        }
    }
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(CommandError::join)?
}

// ---- Settings › Editor and terminal ----

/// The languages: each one's server, where it is and whether it runs. Local only: opening
/// Settings makes no request.
#[tauri::command]
#[specta::specta]
pub async fn lsp_overview(lsp: State<'_, Arc<LspState>>) -> Result<Overview, CommandError> {
    let state = Arc::clone(&lsp);
    blocking(move || Ok(state.manager.overview(&(state.env)()))).await
}

/// A language's switch (a click). For a server found on this PC the click is the consent to run
/// exactly the program found now.
#[tauri::command]
#[specta::specta]
pub async fn lsp_language_set(
    lsp: State<'_, Arc<LspState>>,
    language: String,
    on: bool,
) -> Result<Overview, CommandError> {
    let click = UserClick::clicked("lsp_language_set");
    let state = Arc::clone(&lsp);
    blocking(move || {
        let env = (state.env)();
        state.manager.set_on(&click, &language, on, &env).map_err(error)?;
        Ok(state.manager.overview(&env))
    })
    .await
}

/// Install, Update or repair (a click): downloads the catalog's version of the language's server
/// with what it needs from their official sources, verifies and installs them (Go's server is
/// built by the user's own Go), and switches the language on. Progress arrives on `on_progress`.
#[tauri::command]
#[specta::specta]
pub async fn lsp_install(
    lsp: State<'_, Arc<LspState>>,
    language: String,
    on_progress: Channel<Progress>,
) -> Result<Overview, CommandError> {
    let click = UserClick::clicked("lsp_install");
    let state = Arc::clone(&lsp);
    blocking(move || {
        let progress = move |p: Progress| {
            let _ = on_progress.send(p);
        };
        let env = (state.env)();
        state.manager.install(&click, &language, &progress, &env).map_err(error)?;
        Ok(state.manager.overview(&env))
    })
    .await
}

/// "Cancel" during an install (a click). Returns whether one was running.
#[tauri::command]
#[specta::specta]
pub async fn lsp_cancel_install(lsp: State<'_, Arc<LspState>>, language: String) -> Result<bool, CommandError> {
    let click = UserClick::clicked("lsp_cancel_install");
    lsp.manager.cancel(&click, &language).map_err(error)
}

/// "Remove" (a click): stops the running instances of the language's server, then deletes it, and
/// Monolith's Node.js when nothing else needs it.
#[tauri::command]
#[specta::specta]
pub async fn lsp_remove(lsp: State<'_, Arc<LspState>>, language: String) -> Result<Overview, CommandError> {
    let click = UserClick::clicked("lsp_remove");
    let state = Arc::clone(&lsp);
    blocking(move || {
        let server = state.manager.catalog().for_language(&language).map(|s| s.id.clone());
        for host in state.hosts.all() {
            if Some(&host.launch.server) == server.as_ref() {
                host.stop(STOP_GRACE);
                state.hosts.remove(&host.id);
            }
        }
        state.manager.remove(&click, &language).map_err(error)?;
        Ok(state.manager.overview(&(state.env)()))
    })
    .await
}

// ---- Hosting ----

/// One LSP message body, as an `ArrayBuffer` (never a JSON number array).
pub struct LspBytes(pub Vec<u8>);

impl specta::Type for LspBytes {
    fn definition(_: &mut specta::Types) -> specta::datatype::DataType {
        specta_typescript::define("ArrayBuffer").into()
    }
}

impl IpcResponse for LspBytes {
    fn body(self) -> tauri::Result<InvokeResponseBody> {
        Ok(InvokeResponseBody::Raw(self.0))
    }
}

struct ChannelSink {
    messages: Channel<LspBytes>,
    events: Channel<HostEvent>,
}

impl HostSink for ChannelSink {
    fn message(&self, body: Vec<u8>) {
        let _ = self.messages.send(LspBytes(body));
    }

    fn event(&self, event: HostEvent) {
        let _ = self.events.send(event);
    }
}

/// The folder a server runs in: the project's, or its worktree's (chat folder).
fn place(
    rt: &Runtime,
    project_id: &ProjectId,
    worktree_id: Option<&WorktreeId>,
) -> Result<(Project, Option<Worktree>, PathBuf), CommandError> {
    let project =
        rt.db()?.get_project(project_id)?.ok_or_else(|| CommandError::not_found(format!("no project {project_id}")))?;
    let worktree = worktree_id.map(|id| crate::worktrees::usable(rt, &project, id)).transpose()?;
    let root = worktree.as_ref().map_or_else(|| project.path.clone(), Worktree::chat_dir);
    Ok((project, worktree, root))
}

fn confirm_key(project: &Project, worktree: Option<&Worktree>, server: &str) -> String {
    match worktree {
        Some(w) => format!("lsp.confirm.worktree.{}.{server}", w.id),
        None => format!("lsp.confirm.project.{}.{server}", project.id),
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConfirmRecord {
    fingerprint: String,
    accepted_at: Timestamp,
}

fn confirmed(rt: &Runtime, key: &str, fingerprint: &str) -> bool {
    rt.store
        .setting_get(key)
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value::<ConfirmRecord>(v).ok())
        .is_some_and(|r| r.fingerprint == fingerprint)
}

/// What starting `language`'s server in a folder would run, and what is still missing.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LaunchPreview {
    pub launch: ServerLaunch,
    /// What `lsp_confirm_start` takes back.
    pub fingerprint: String,
    pub folder: String,
    /// The folder has the user's Monolith trust (the chats' gate).
    pub trusted: bool,
    /// The user confirmed this exact launch in this folder.
    pub confirmed: bool,
    /// The program, or a path among its arguments, lies inside the folder: repository code
    /// (hard constraint 10). Only such a launch is confirmed, each fingerprint on its own.
    pub project_local: bool,
    /// It starts only after the user's Review of exactly this command line (`lsp_confirm_start`):
    /// it is project-local and not confirmed yet.
    pub needs_confirm: bool,
}

/// `program` or an absolute path argument lies inside `root` (compared case-insensitively,
/// by components, after `..` and `.` are resolved lexically).
pub(crate) fn project_local(launch: &ServerLaunch, root: &Path) -> bool {
    fn parts(p: &Path) -> Option<Vec<String>> {
        use std::path::{Component, Prefix};
        if !p.is_absolute() {
            return None;
        }
        let mut out: Vec<String> = Vec::new();
        for c in p.components() {
            match c {
                Component::ParentDir => {
                    out.pop();
                }
                Component::CurDir | Component::RootDir => {}
                // `C:` and `\\?\C:` name the same drive.
                Component::Prefix(pre) => out.push(match pre.kind() {
                    Prefix::Disk(d) | Prefix::VerbatimDisk(d) => format!("{}:", (d as char).to_ascii_lowercase()),
                    _ => pre.as_os_str().to_string_lossy().to_lowercase(),
                }),
                Component::Normal(n) => out.push(n.to_string_lossy().to_lowercase()),
            }
        }
        Some(out)
    }
    let Some(root) = parts(root) else { return false };
    let inside = |p: &Path| parts(p).is_some_and(|c| c.len() > root.len() && c.starts_with(&root));
    inside(&launch.program) || launch.args.iter().any(|a| inside(Path::new(a)))
}

fn preview(
    rt: &Runtime,
    state: &LspState,
    language: &str,
    project_id: &ProjectId,
    worktree_id: Option<&WorktreeId>,
) -> Result<(LaunchPreview, String, Project, Option<Worktree>, PathBuf), CommandError> {
    let (project, worktree, root) = place(rt, project_id, worktree_id)?;
    let launch = state.manager.resolve(language, &root, &(state.env)()).map_err(error)?;
    let fingerprint = launch.fingerprint();
    let key = confirm_key(&project, worktree.as_ref(), &launch.server);
    let trusted = crate::trust::require_trusted_in(rt, &project, worktree.as_ref()).is_ok();
    let local = project_local(&launch, &root);
    let confirmed = local && confirmed(rt, &key, &fingerprint);
    let preview = LaunchPreview {
        confirmed,
        trusted,
        folder: root.display().to_string(),
        project_local: local,
        needs_confirm: local && !confirmed,
        fingerprint,
        launch,
    };
    Ok((preview, key, project, worktree, root))
}

/// The launch `lsp_start` would make for `language` in the folder, its trust, and whether it
/// waits for the user's Review (a program inside the folder). Local only; checks the managed
/// executable's hash before its first start in this run.
#[tauri::command]
#[specta::specta]
pub async fn lsp_launch_preview(
    rt: State<'_, Arc<Runtime>>,
    lsp: State<'_, Arc<LspState>>,
    language: String,
    project_id: ProjectId,
    worktree_id: Option<WorktreeId>,
) -> Result<LaunchPreview, CommandError> {
    let (rt, state) = (Arc::clone(&rt), Arc::clone(&lsp));
    blocking(move || preview(&rt, &state, &language, &project_id, worktree_id.as_ref()).map(|p| p.0)).await
}

/// The user's Start in the Review of a program inside the folder (a click), for exactly the
/// launch the dialog showed. Refused with `launchChanged` when the launch changed since, with
/// `trustRequired` while the folder is not trusted, and with `notNeeded` for a launch from
/// outside the folder, which needs no confirmation.
#[tauri::command]
#[specta::specta]
pub async fn lsp_confirm_start(
    rt: State<'_, Arc<Runtime>>,
    lsp: State<'_, Arc<LspState>>,
    language: String,
    project_id: ProjectId,
    worktree_id: Option<WorktreeId>,
    fingerprint: String,
) -> Result<LaunchPreview, CommandError> {
    let click = UserClick::clicked("lsp_confirm_start");
    let (rt, state) = (Arc::clone(&rt), Arc::clone(&lsp));
    blocking(move || confirm_start(&rt, &state, &click, &language, &project_id, worktree_id.as_ref(), fingerprint))
        .await
}

/// Records the user's confirmation of exactly the launch the dialog showed (`click` comes
/// from `lsp_confirm_start`).
pub(crate) fn confirm_start(
    rt: &Runtime,
    state: &LspState,
    click: &UserClick,
    language: &str,
    project_id: &ProjectId,
    worktree_id: Option<&WorktreeId>,
    fingerprint: String,
) -> Result<LaunchPreview, CommandError> {
    let (mut p, key, project, worktree, _) = preview(rt, state, language, project_id, worktree_id)?;
    crate::trust::require_trusted_in(rt, &project, worktree.as_ref())?;
    if p.fingerprint != fingerprint {
        return Err(CommandError::refused("launchChanged", "the server's command line changed; review it again"));
    }
    if !p.project_local {
        return Err(CommandError::refused("notNeeded", "this server starts without a confirmation"));
    }
    let record = ConfirmRecord { fingerprint, accepted_at: monolith_adapter_claude::session::now() };
    let value = serde_json::to_value(&record).map_err(|e| CommandError::invalid(e.to_string()))?;
    rt.store.setting_set(&key, &value)?;
    tracing::info!(command = click.command(), server = %p.launch.server, "language server: program in the folder confirmed");
    p.confirmed = true;
    p.needs_confirm = false;
    Ok(p)
}

/// A running server, as the client sees it.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HostInfo {
    pub host_id: String,
    pub launch: ServerLaunch,
    /// `true` when this call attached to a server already running for that folder.
    pub attached: bool,
}

/// The gates and the spawn behind `lsp_start`: the folder's trust, then, for a program inside the
/// folder, the recorded confirmation of exactly this launch, then one server per launch and
/// folder. The language's switch is the manager's (`resolve` refuses one that is off). Every spawn
/// is counted in `LspState::spawns`.
pub(crate) fn start_host(
    rt: &Runtime,
    state: &LspState,
    language: &str,
    project_id: &ProjectId,
    worktree_id: Option<&WorktreeId>,
    sink: Arc<dyn HostSink>,
) -> Result<HostInfo, CommandError> {
    let (p, _, project, worktree, root) = preview(rt, state, language, project_id, worktree_id)?;
    crate::trust::require_trusted_in(rt, &project, worktree.as_ref())?;
    if p.needs_confirm {
        return Err(CommandError::refused(
            "confirmationNeeded",
            format!("review the program {} would run from this folder first", p.launch.name),
        ));
    }
    let key = HostKey { server: format!("{}#{}", p.launch.server, p.fingerprint), root: root.clone() };
    let _starting = state.starting.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(host) = state.hosts.running(&key) {
        host.attach(sink);
        return Ok(HostInfo { host_id: host.id.clone(), launch: host.launch.clone(), attached: true });
    }
    let env = server_env(&(state.env)(), &p.launch.env_additions);
    state.spawns.fetch_add(1, Ordering::SeqCst);
    let host = Host::start(key, p.launch, env, root, sink).map_err(host_error)?;
    state.hosts.insert(Arc::clone(&host));
    Ok(HostInfo { host_id: host.id.clone(), launch: host.launch.clone(), attached: false })
}

/// Starts `language`'s server in the project (or worktree) folder, or attaches to the one
/// running there. Refused with `trustRequired` until the folder is trusted, and, for a program
/// inside the folder, with `confirmationNeeded` until `lsp_confirm_start` recorded this exact
/// launch.
#[tauri::command]
#[specta::specta]
pub async fn lsp_start(
    rt: State<'_, Arc<Runtime>>,
    lsp: State<'_, Arc<LspState>>,
    language: String,
    project_id: ProjectId,
    worktree_id: Option<WorktreeId>,
    on_message: Channel<LspBytes>,
    on_event: Channel<HostEvent>,
) -> Result<HostInfo, CommandError> {
    let (rt, state) = (Arc::clone(&rt), Arc::clone(&lsp));
    blocking(move || {
        let sink: Arc<dyn HostSink> = Arc::new(ChannelSink { messages: on_message, events: on_event });
        start_host(&rt, &state, &language, &project_id, worktree_id.as_ref(), sink)
    })
    .await
}

/// One message to the server (the client's `send`).
#[tauri::command]
#[specta::specta]
pub async fn lsp_send(lsp: State<'_, Arc<LspState>>, host_id: String, message: String) -> Result<(), CommandError> {
    lsp.hosts.get(&host_id).map_err(host_error)?.send(message.into_bytes()).map_err(host_error)
}

/// Ends a server (its input closes; the job ends it after a short grace).
#[tauri::command]
#[specta::specta]
pub async fn lsp_stop(lsp: State<'_, Arc<LspState>>, host_id: String) -> Result<(), CommandError> {
    let state = Arc::clone(&lsp);
    blocking(move || {
        let host =
            state.hosts.remove(&host_id).ok_or_else(|| host_error(monolith_lsp_manager::host::HostError::Unknown))?;
        host.stop(STOP_GRACE);
        Ok(())
    })
    .await
}

/// The server's stderr so far (the Output panel; kept in memory only, never logged).
#[tauri::command]
#[specta::specta]
pub async fn lsp_output(lsp: State<'_, Arc<LspState>>, host_id: String) -> Result<String, CommandError> {
    Ok(lsp.hosts.get(&host_id).map_err(host_error)?.stderr())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// A click is created only in a `#[tauri::command]` handler, so nothing installs a new server
    /// or changes a choice about what runs without the user's click in the window.
    #[test]
    fn clicks_come_only_from_command_handlers() {
        let text = std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/lsp_manager.rs"))
            .unwrap()
            .replace("\r\n", "\n");
        let code = text.split("#[cfg(test)]").next().unwrap();
        let lines: Vec<&str> = code.lines().collect();
        let mut seen = 0;
        for (i, line) in lines.iter().enumerate() {
            if !line.contains("UserClick::clicked(") || line.trim_start().starts_with("//") {
                continue;
            }
            let at = (0..=i).rev().find(|&j| lines[j].trim_start().starts_with("pub async fn ")).unwrap();
            let command = (0..at)
                .rev()
                .map(|j| lines[j].trim())
                .take_while(|l| l.starts_with("#[") || l.starts_with("///"))
                .any(|l| l == "#[tauri::command]");
            assert!(command, "UserClick outside a command handler at line {}", i + 1);
            let name = lines[at].trim_start().trim_start_matches("pub async fn ").split('(').next().unwrap();
            assert!(line.contains(&format!("\"{name}\"")), "the click names its command: {name}");
            seen += 1;
        }
        assert_eq!(seen, 5, "every command that changes what runs makes its click");
        // Nothing else in the desktop creates one.
        for entry in walk(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src")) {
            if entry.ends_with("lsp_manager.rs") {
                continue;
            }
            let other = std::fs::read_to_string(&entry).unwrap();
            assert!(!other.contains("UserClick::clicked("), "{}", entry.display());
        }
    }

    fn walk(dir: &std::path::Path) -> Vec<PathBuf> {
        let mut out = Vec::new();
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                out.extend(walk(&p));
            } else if p.extension().is_some_and(|x| x == "rs") {
                out.push(p);
            }
        }
        out
    }

    /// The servers' environment removes at least what docs/constraints.md Appendix B removes from a chat's.
    #[test]
    fn servers_lose_every_name_a_chat_loses() {
        use monolith_adapter_claude::env as chat;
        for prefix in chat::REMOVE_PREFIXES {
            assert!(monolith_lsp_manager::launch::REMOVE_PREFIXES.contains(prefix), "{prefix}");
        }
        let mut base: Vec<(String, String)> = vec![("Path".into(), r"C:\Windows".into())];
        for name in chat::REMOVE_NAMES.iter().chain(chat::NEVER_SET) {
            base.push(((*name).to_string(), "x".into()));
        }
        base.push(("CLAUDE_CODE_SKIP_PROMPT_HISTORY".into(), "1".into()));
        let env = server_env(&base, &[]);
        assert_eq!(env, [("Path".to_string(), r"C:\Windows".to_string())]);
    }

    // ---- The start gates (a trusted folder starts its server
    // without a question; a program inside the folder asks for exactly its command line; an
    // untrusted folder and a language that is off start nothing) ----

    struct NoSink;
    impl HostSink for NoSink {
        fn message(&self, _: Vec<u8>) {}
        fn event(&self, _: HostEvent) {}
    }

    struct World {
        tmp: tempfile::TempDir,
        rt: Arc<Runtime>,
        lsp: LspState,
        project: Project,
    }

    thread_local! {
        /// The folder on PATH of the test that runs on this thread.
        static PATH: std::cell::RefCell<PathBuf> = const { std::cell::RefCell::new(PathBuf::new()) };
    }

    fn test_env() -> Vec<(String, String)> {
        let path = PATH.with_borrow(|p| p.display().to_string());
        let mut env: Vec<(String, String)> =
            base_env().into_iter().filter(|(k, _)| !k.eq_ignore_ascii_case("PATH")).collect();
        env.push(("PATH".into(), path));
        env
    }

    fn world() -> World {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        let folder = tmp.path().join("proj");
        std::fs::create_dir_all(&folder).unwrap();
        let project = Project { id: ProjectId::new("p1"), name: "p".into(), path: folder, repo: None };
        rt.db().unwrap().upsert_project(&project).unwrap();
        let mut lsp = LspState::open(&paths);
        lsp.env = test_env;
        World { tmp, rt, lsp, project }
    }

    fn trust(w: &World) {
        let st = crate::trust::status_of(&w.rt, &w.project.id, None, None).unwrap();
        crate::trust::accept(&w.rt, &w.project.id, &st.fingerprint, None, None).unwrap();
    }

    /// A Marksman on this PC, in `dir`, switched on. It stays up until its input closes: it is
    /// `findstr server` on Windows and `grep server` elsewhere, which read stdin for a pattern.
    fn marksman_in(w: &World, dir: &Path) {
        std::fs::create_dir_all(dir).unwrap();
        let (program, name) = if cfg!(windows) {
            let windows = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
            (Path::new(&windows).join("System32").join("findstr.exe"), "marksman.exe")
        } else {
            (PathBuf::from("/usr/bin/grep"), "marksman")
        };
        std::fs::copy(program, dir.join(name)).unwrap();
        PATH.set(dir.to_path_buf());
        w.lsp.manager.set_on(&UserClick::clicked("test"), "markdown", true, &test_env()).unwrap();
    }

    fn start(w: &World) -> Result<HostInfo, CommandError> {
        start_host(&w.rt, &w.lsp, "markdown", &w.project.id, None, Arc::new(NoSink))
    }

    fn seen(w: &World) -> LaunchPreview {
        preview(&w.rt, &w.lsp, "markdown", &w.project.id, None).unwrap().0
    }

    fn confirm(w: &World, fingerprint: String) -> Result<LaunchPreview, CommandError> {
        let click = UserClick::clicked("test");
        confirm_start(&w.rt, &w.lsp, &click, "markdown", &w.project.id, None, fingerprint)
    }

    fn code<T>(r: Result<T, CommandError>) -> Option<String> {
        r.err().and_then(|e| e.code)
    }

    #[test]
    fn a_trusted_folder_starts_its_server_without_a_question() {
        let w = world();
        marksman_in(&w, &w.tmp.path().join("bin"));
        let spawns = || w.lsp.spawns.load(Ordering::SeqCst);

        // An untrusted folder: refused, nothing spawned, and no confirmation can be recorded.
        assert_eq!(code(start(&w)).as_deref(), Some("trustRequired"));
        let p = seen(&w);
        assert!(!p.trusted && !p.confirmed && !p.project_local && !p.needs_confirm);
        assert_eq!(code(confirm(&w, p.fingerprint.clone())).as_deref(), Some("trustRequired"));
        assert_eq!(spawns(), 0);

        // Trusted: the switch was the consent, it starts at once; a second start attaches.
        trust(&w);
        assert!(!seen(&w).needs_confirm);
        let first = start(&w).unwrap();
        assert!(!first.attached);
        assert_eq!(spawns(), 1);
        let again = start(&w).unwrap();
        assert!(again.attached);
        assert_eq!(again.host_id, first.host_id);
        assert_eq!(spawns(), 1);
        // Nothing to confirm for a program outside the folder, and nothing is recorded.
        assert_eq!(code(confirm(&w, seen(&w).fingerprint)).as_deref(), Some("notNeeded"));
        let key = confirm_key(&w.project, None, "marksman");
        assert!(w.rt.store.setting_get(&key).unwrap().is_none());
        w.lsp.shutdown();
    }

    #[test]
    fn a_language_that_is_off_never_asks_and_never_starts() {
        let w = world();
        trust(&w);
        marksman_in(&w, &w.project.path.join("tools"));
        w.lsp.manager.set_on(&UserClick::clicked("test"), "markdown", false, &test_env()).unwrap();
        assert_eq!(code(preview(&w.rt, &w.lsp, "markdown", &w.project.id, None)).as_deref(), Some("switchedOff"));
        assert_eq!(code(start(&w)).as_deref(), Some("switchedOff"));
        assert_eq!(w.lsp.spawns.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn two_starts_at_once_make_one_server() {
        let w = world();
        trust(&w);
        let bin = w.tmp.path().join("bin");
        marksman_in(&w, &bin);
        let ids: Vec<String> = std::thread::scope(|scope| {
            let threads: Vec<_> = (0..8)
                .map(|_| {
                    scope.spawn(|| {
                        PATH.set(bin.clone());
                        start(&w).unwrap().host_id
                    })
                })
                .collect();
            threads.into_iter().map(|t| t.join().unwrap()).collect()
        });
        assert_eq!(w.lsp.spawns.load(Ordering::SeqCst), 1, "{ids:?}");
        assert!(ids.iter().all(|id| *id == ids[0]), "every start got the one server: {ids:?}");
        w.lsp.shutdown();
    }

    #[test]
    fn a_program_inside_the_folder_asks_for_its_exact_command_line() {
        let w = world();
        let spawns = || w.lsp.spawns.load(Ordering::SeqCst);
        // PATH leads into the folder itself: repository code.
        marksman_in(&w, &w.project.path.join("tools"));
        let local = seen(&w);
        assert!(local.project_local && !local.confirmed && local.needs_confirm);
        // Untrusted: refused, and its Review cannot be recorded either.
        assert_eq!(code(start(&w)).as_deref(), Some("trustRequired"));
        assert_eq!(code(confirm(&w, local.fingerprint.clone())).as_deref(), Some("trustRequired"));

        trust(&w);
        assert_eq!(code(start(&w)).as_deref(), Some("confirmationNeeded"));
        assert_eq!(spawns(), 0);
        // A Review of another command line does not count.
        assert_eq!(code(confirm(&w, "0".repeat(64))).as_deref(), Some("launchChanged"));
        assert_eq!(code(start(&w)).as_deref(), Some("confirmationNeeded"));
        assert_eq!(spawns(), 0);
        // Its Start: recorded for exactly this launch, and it starts.
        let p = confirm(&w, local.fingerprint).unwrap();
        assert!(p.confirmed && !p.needs_confirm);
        start(&w).unwrap();
        assert_eq!(spawns(), 1);
        w.lsp.shutdown();

        // Another program in the folder asks again before anything starts.
        marksman_in(&w, &w.project.path.join("other"));
        let other = seen(&w);
        assert!(other.needs_confirm);
        assert_eq!(code(start(&w)).as_deref(), Some("confirmationNeeded"));
        assert_eq!(spawns(), 1);
        // Trust taken back and given again: the record went with it (trust.rs), so it asks again.
        confirm(&w, other.fingerprint).unwrap();
        crate::trust::forget(&w.rt, &w.project.id).unwrap();
        trust(&w);
        assert!(seen(&w).needs_confirm);
        assert_eq!(code(start(&w)).as_deref(), Some("confirmationNeeded"));
        assert_eq!(spawns(), 1);
    }

    #[test]
    fn the_fingerprint_follows_program_and_arguments() {
        let launch = |program: &str, args: &[&str]| ServerLaunch {
            server: "x".into(),
            name: "x".into(),
            program: PathBuf::from(program),
            args: args.iter().map(|a| (*a).to_string()).collect(),
            env_additions: vec![],
            version: None,
            source: monolith_lsp_manager::launch::LaunchSource::Found,
        };
        let base = launch(r"C:\work\proj\x.exe", &["--stdio"]);
        assert_eq!(base.fingerprint(), launch(r"C:\work\proj\x.exe", &["--stdio"]).fingerprint());
        assert_ne!(base.fingerprint(), launch(r"C:\work\proj\y.exe", &["--stdio"]).fingerprint());
        assert_ne!(base.fingerprint(), launch(r"C:\work\proj\x.exe", &["--stdio", "--log"]).fingerprint());
    }

    #[test]
    fn project_local_compares_by_components() {
        // A fixture's Windows path as this system writes it: `C:\work` is `/work` elsewhere.
        let native = |path: &str| {
            if cfg!(windows) { PathBuf::from(path) } else { PathBuf::from(path[2..].replace('\\', "/")) }
        };
        let root = &native(r"C:\work\proj");
        let mut l = ServerLaunch {
            server: "x".into(),
            name: "x".into(),
            program: native(r"C:\tools\server.exe"),
            args: vec!["--stdio".into()],
            env_additions: vec![],
            version: None,
            source: monolith_lsp_manager::launch::LaunchSource::Found,
        };
        assert!(!project_local(&l, root));
        l.program = native(r"c:\WORK\Proj\node_modules\.bin\x.exe");
        assert!(project_local(&l, root));
        if cfg!(windows) {
            l.program = PathBuf::from(r"\\?\C:\work\proj\x.exe");
            assert!(project_local(&l, root));
        }
        l.program = native(r"C:\work\proj\..\other\x.exe");
        assert!(!project_local(&l, root));
        l.program = native(r"C:\work\project2\x.exe");
        assert!(!project_local(&l, root));
        l.program = native(r"C:\node\node.exe");
        l.args = vec![native(r"C:\work\proj\node_modules\ts\cli.js").display().to_string(), "--stdio".into()];
        assert!(project_local(&l, root));
    }

    /// Opening the manager, reading Settings and switching a language make no request (the
    /// fetcher's counter; the crate's fixture tests count on the server side as well).
    #[test]
    fn opening_the_manager_and_settings_fetch_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let state = LspState::open(&paths);
        assert!(state.manager.catalog().servers.len() >= 15, "the embedded catalog loads");
        let overview = state.manager.overview(&base_env());
        assert!(overview.languages.iter().all(|l| l.version.is_none() && !l.on), "nothing runs on its own");
        for id in ["rust", "typescript", "svelte", "python", "go"] {
            assert!(overview.languages.iter().any(|l| l.id == id), "{id} is listed");
        }
        let _ = state.manager.set_on(&UserClick::clicked("test"), "rust", true, &base_env());
        assert!(state.manager.resolve("python", tmp.path(), &base_env()).is_err());
        // The update at the start: on by default, and nothing is installed to update.
        let store = crate::store::StoreHandle::sqlite_in_memory().unwrap();
        assert!(flag(&store, SettingKey::LspAutoUpdate));
        assert!(state.update_installed(&store).is_empty());
        assert_eq!(state.manager.fetcher().requests(), 0);
    }

    /// The update of installed servers follows its setting: an older install of Monolith's is due,
    /// and waits while the user turned the setting off.
    #[test]
    fn the_update_waits_while_its_setting_is_off() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let old = crate::paths::lsp_dir(&paths).join("marksman").join("0.0.1");
        std::fs::create_dir_all(&old).unwrap();
        let record = serde_json::json!({
            "schema": monolith_lsp_manager::store::INSTALL_SCHEMA,
            "server": "marksman",
            "version": "0.0.1",
            "platform": "any",
            "licence": "MIT",
            "installedAt": 1,
            "assets": [],
            "files": [],
        });
        std::fs::write(old.join(monolith_lsp_manager::store::INSTALL_FILE), record.to_string()).unwrap();
        let state = LspState::open(&paths);
        assert_eq!(state.manager.updates_due(), ["markdown"]);
        let store = crate::store::StoreHandle::sqlite_in_memory().unwrap();
        store.setting_set(SettingKey::LspAutoUpdate.as_str(), &serde_json::Value::Bool(false)).unwrap();
        assert!(!flag(&store, SettingKey::LspAutoUpdate));
        assert!(state.update_installed(&store).is_empty());
        assert_eq!(state.manager.fetcher().requests(), 0);
        assert_eq!(state.manager.updates_due(), ["markdown"], "it waits for the setting or the user's Update");
    }
}
