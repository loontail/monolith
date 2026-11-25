//! The language-server manager's IPC (W4-12; ADR 0014; docs/design/lsp.md): Settings ›
//! Language servers, the first-open prompt, and the stdio host W4-10's editor client uses.
//!
//! What may reach the network: `lsp_install`, `lsp_install_update` and `lsp_check_updates`,
//! each a click (a `UserClick` made here and nowhere else; the source scan in the tests below
//! checks it), and the opt-in daily update check at startup, off by default. Every other
//! command is local. The downloads run in Rust; the webview never fetches and never supplies a
//! hash.
//!
//! Hosting (`lsp_start`) needs the folder's Monolith trust (the chats' gate) and the user's
//! first-start confirmation for exactly that server, command line and folder (L16), recorded
//! by the click-only `lsp_confirm_start`. Messages reach the webview on a raw channel (one
//! LSP body per `ArrayBuffer`), lifecycle events on a second one.
//!
//! W4-10 (the editor's client): the start gates live in [`start_host`], which counts every
//! spawn (`LspState::spawns`) so the tests can show that nothing starts in an untrusted folder
//! or before its confirmation; a launch whose program (or a path argument) lies inside the
//! folder is repository code (C10) and says so (`projectLocal`), and its own fingerprint needs
//! its own confirmation.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use monolith_core::{Paths, Project, ProjectId, Timestamp, Worktree, WorktreeId};
use monolith_lsp_manager::catalog::Catalog;
use monolith_lsp_manager::grant::{CheckGrant, UserClick};
use monolith_lsp_manager::host::{Host, HostEvent, HostKey, HostRegistry, HostSink};
use monolith_lsp_manager::install::Progress;
use monolith_lsp_manager::launch::{ServerLaunch, server_env};
use monolith_lsp_manager::state::{Choice, PromptAnswer, RuntimeChoice};
use monolith_lsp_manager::updates::UpdateStatus;
use monolith_lsp_manager::{Fetcher, InstalledView, Manager, ManagerError, Overview, PromptView};
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::{Channel, InvokeResponseBody, IpcResponse};

use crate::runtime::{CommandError, CommandErrorKind, Runtime};

/// How long a stopped server may take to exit before its job ends it.
const STOP_GRACE: Duration = Duration::from_secs(2);

/// The manager and the running servers (app state).
pub struct LspState {
    pub manager: Arc<Manager>,
    pub hosts: HostRegistry,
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
            spawns: AtomicU64::new(0),
            starting: std::sync::Mutex::new(()),
        }
    }

    /// At startup: the opt-in daily update check, when the user turned it on (off by
    /// default). It only checks; installing stays a click.
    pub fn startup(&self) {
        let now = monolith_lsp_manager::store::now_ms();
        if let Some(due) = self.manager.startup(now) {
            let manager = Arc::clone(&self.manager);
            let spawned = std::thread::Builder::new().name("lsp-update-check".into()).spawn(move || {
                manager.check_updates(&CheckGrant::Scheduled(&due), None);
            });
            if let Err(e) = spawned {
                tracing::warn!(error = %e, "language servers: cannot start the update check");
            }
        }
    }

    /// On app exit: every server ends (their jobs would end them anyway).
    pub fn shutdown(&self) {
        self.hosts.stop_all(Duration::from_millis(500));
    }
}

fn error(e: ManagerError) -> CommandError {
    let kind = match &e {
        ManagerError::UnknownServer(_) | ManagerError::UnknownLanguage(_) => CommandErrorKind::NotFound,
        ManagerError::InvalidChoice(_) => CommandErrorKind::InvalidValue,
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

// ---- Settings › Language servers ----

/// Everything Settings › Language servers shows: the catalog, installs, disk use, what
/// detection found, the choices. Local only: opening Settings makes no request.
#[tauri::command]
#[specta::specta]
pub async fn lsp_overview(lsp: State<'_, Arc<LspState>>) -> Result<Overview, CommandError> {
    let manager = Arc::clone(&lsp.manager);
    blocking(move || Ok(manager.overview(&base_env()))).await
}

/// "Download" / "Reinstall" (a click): downloads the catalog's version from its official
/// source, verifies it and installs it. Progress arrives on `on_progress`.
#[tauri::command]
#[specta::specta]
pub async fn lsp_install(
    lsp: State<'_, Arc<LspState>>,
    server_id: String,
    on_progress: Channel<Progress>,
) -> Result<InstalledView, CommandError> {
    let click = UserClick::clicked("lsp_install");
    let manager = Arc::clone(&lsp.manager);
    blocking(move || {
        let progress = move |p: Progress| {
            let _ = on_progress.send(p);
        };
        manager.install(&click, &server_id, &progress, &base_env()).map_err(error)
    })
    .await
}

/// "Install <version>" after a check found a newer version with its publisher's digest (a
/// click). The digests come from that check, never from the webview.
#[tauri::command]
#[specta::specta]
pub async fn lsp_install_update(
    lsp: State<'_, Arc<LspState>>,
    server_id: String,
    on_progress: Channel<Progress>,
) -> Result<InstalledView, CommandError> {
    let click = UserClick::clicked("lsp_install_update");
    let manager = Arc::clone(&lsp.manager);
    blocking(move || {
        let progress = move |p: Progress| {
            let _ = on_progress.send(p);
        };
        manager.install_update(&click, &server_id, &progress, &base_env()).map_err(error)
    })
    .await
}

/// "Cancel" during a download (a click). Returns whether an install was running.
#[tauri::command]
#[specta::specta]
pub async fn lsp_cancel_install(lsp: State<'_, Arc<LspState>>, server_id: String) -> Result<bool, CommandError> {
    let click = UserClick::clicked("lsp_cancel_install");
    Ok(lsp.manager.cancel(&click, &server_id))
}

/// "Remove" (a click): stops the server's running instances, then deletes every installed
/// version. Returns the bytes freed.
#[tauri::command]
#[specta::specta]
pub async fn lsp_remove(lsp: State<'_, Arc<LspState>>, server_id: String) -> Result<u64, CommandError> {
    let click = UserClick::clicked("lsp_remove");
    let state = Arc::clone(&lsp);
    blocking(move || {
        for host in state.hosts.all() {
            if host.launch.server == server_id
                || (server_id == "node" && host.launch.program.to_string_lossy().contains("\\lsp\\node\\"))
            {
                host.stop(STOP_GRACE);
                state.hosts.remove(&host.id);
            }
        }
        state.manager.remove(&click, &server_id).map_err(error)
    })
    .await
}

/// One server's answer from "Check for updates".
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateItem {
    pub server: String,
    pub status: UpdateStatus,
}

/// "Check for updates" (a click): asks each entry's update source (all entries, or
/// `server_ids`). Installing a newer version is a separate click.
#[tauri::command]
#[specta::specta]
pub async fn lsp_check_updates(
    lsp: State<'_, Arc<LspState>>,
    server_ids: Option<Vec<String>>,
) -> Result<Vec<UpdateItem>, CommandError> {
    let click = UserClick::clicked("lsp_check_updates");
    let manager = Arc::clone(&lsp.manager);
    blocking(move || {
        let grant = CheckGrant::Click(&click);
        Ok(manager
            .check_updates(&grant, server_ids.as_deref())
            .into_iter()
            .map(|(server, status)| UpdateItem { server, status })
            .collect())
    })
    .await
}

/// "Check for language-server updates when Monolith starts" (a click; off by default).
#[tauri::command]
#[specta::specta]
pub async fn lsp_set_check_on_start(lsp: State<'_, Arc<LspState>>, enabled: bool) -> Result<(), CommandError> {
    let click = UserClick::clicked("lsp_set_check_on_start");
    lsp.manager.set_check_on_start(&click, enabled).map_err(error)
}

/// Which server runs for a language (a click): Managed, an Installed path detection found, a
/// Custom `.exe` with arguments, or none.
#[tauri::command]
#[specta::specta]
pub async fn lsp_set_choice(
    lsp: State<'_, Arc<LspState>>,
    language: String,
    choice: Option<Choice>,
) -> Result<(), CommandError> {
    let click = UserClick::clicked("lsp_set_choice");
    let manager = Arc::clone(&lsp.manager);
    blocking(move || manager.set_choice(&click, &language, choice, &base_env()).map_err(error)).await
}

/// "Use installed Node.js" (a click): runs that `node.exe --version` once and records it with
/// the version it printed; `None` returns to Monolith's own Node.js.
#[tauri::command]
#[specta::specta]
pub async fn lsp_use_installed_node(
    lsp: State<'_, Arc<LspState>>,
    path: Option<String>,
) -> Result<Option<String>, CommandError> {
    let click = UserClick::clicked("lsp_use_installed_node");
    let manager = Arc::clone(&lsp.manager);
    blocking(move || {
        let Some(path) = path else {
            manager.set_runtime(&click, "node", None).map_err(error)?;
            return Ok(None);
        };
        let env = base_env();
        let found =
            monolith_lsp_manager::detect::detect_runtime("node", &env, &monolith_lsp_manager::detect::RealFiles);
        if !found.iter().any(|p| p.as_os_str().eq_ignore_ascii_case(&path)) {
            return Err(CommandError::invalid("that node.exe was not found"));
        }
        let version = monolith_lsp_manager::probe_node(std::path::Path::new(&path), &env).map_err(error)?;
        manager
            .set_runtime(&click, "node", Some(RuntimeChoice::Installed { path, version: version.clone() }))
            .map_err(error)?;
        Ok(Some(version))
    })
    .await
}

// ---- The first-open prompt (W3-14 asks when a file of a language opens) ----

/// Whether to ask "Install the <language> language server …?" now, with what it would
/// install. Local only.
#[tauri::command]
#[specta::specta]
pub async fn lsp_prompt(lsp: State<'_, Arc<LspState>>, language: String) -> Result<PromptView, CommandError> {
    let manager = Arc::clone(&lsp.manager);
    blocking(move || manager.prompt(&language, &base_env()).map_err(error)).await
}

/// The user's answer (a click). "Download and use" records the choice; the UI's next call,
/// from the same click, is `lsp_install`. "Never" sticks across restarts.
#[tauri::command]
#[specta::specta]
pub async fn lsp_prompt_answer(
    lsp: State<'_, Arc<LspState>>,
    language: String,
    answer: PromptAnswer,
    installed_path: Option<String>,
) -> Result<(), CommandError> {
    let click = UserClick::clicked("lsp_prompt_answer");
    let manager = Arc::clone(&lsp.manager);
    blocking(move || {
        manager.answer_prompt(&click, &language, answer, installed_path.as_deref(), &base_env()).map_err(error)
    })
    .await
}

// ---- Hosting (W4-10's transport) ----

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
    /// (C10). The dialog says so; its fingerprint is confirmed on its own.
    pub project_local: bool,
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
    manager: &Manager,
    language: &str,
    project_id: &ProjectId,
    worktree_id: Option<&WorktreeId>,
) -> Result<(LaunchPreview, String, Project, Option<Worktree>, PathBuf), CommandError> {
    let (project, worktree, root) = place(rt, project_id, worktree_id)?;
    let launch = manager.resolve(language, &root, &base_env()).map_err(error)?;
    let fingerprint = launch.fingerprint();
    let key = confirm_key(&project, worktree.as_ref(), &launch.server);
    let trusted = crate::trust::require_trusted_in(rt, &project, worktree.as_ref()).is_ok();
    let preview = LaunchPreview {
        confirmed: confirmed(rt, &key, &fingerprint),
        trusted,
        folder: root.display().to_string(),
        project_local: project_local(&launch, &root),
        fingerprint,
        launch,
    };
    Ok((preview, key, project, worktree, root))
}

/// The launch `lsp_start` would make for `language` in the folder, its trust and whether the
/// user confirmed it (W4-10's first-start dialog shows it). Local only; checks the managed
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
    let (rt, manager) = (Arc::clone(&rt), Arc::clone(&lsp.manager));
    blocking(move || preview(&rt, &manager, &language, &project_id, worktree_id.as_ref()).map(|p| p.0)).await
}

/// The user's first-start confirmation (a click, L16) for exactly the launch the dialog
/// showed. Refused with `launchChanged` when the launch changed since, and with
/// `trustRequired` while the folder is not trusted.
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
    let (rt, manager) = (Arc::clone(&rt), Arc::clone(&lsp.manager));
    blocking(move || confirm_start(&rt, &manager, &click, &language, &project_id, worktree_id.as_ref(), fingerprint))
        .await
}

/// Records the user's confirmation of exactly the launch the dialog showed (`click` comes
/// from `lsp_confirm_start`).
pub(crate) fn confirm_start(
    rt: &Runtime,
    manager: &Manager,
    click: &UserClick,
    language: &str,
    project_id: &ProjectId,
    worktree_id: Option<&WorktreeId>,
    fingerprint: String,
) -> Result<LaunchPreview, CommandError> {
    let (mut p, key, project, worktree, _) = preview(rt, manager, language, project_id, worktree_id)?;
    crate::trust::require_trusted_in(rt, &project, worktree.as_ref())?;
    if p.fingerprint != fingerprint {
        return Err(CommandError::refused("launchChanged", "the server's command line changed; review it again"));
    }
    let record = ConfirmRecord { fingerprint, accepted_at: monolith_adapter_claude::session::now() };
    let value = serde_json::to_value(&record).map_err(|e| CommandError::invalid(e.to_string()))?;
    rt.store.setting_set(&key, &value)?;
    tracing::info!(command = click.command(), server = %p.launch.server, "language server: first start confirmed");
    p.confirmed = true;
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

/// The gates and the spawn behind `lsp_start`: the folder's trust, then the recorded
/// confirmation of exactly this launch (L16), then one server per launch and folder. Every
/// spawn is counted in `LspState::spawns`.
pub(crate) fn start_host(
    rt: &Runtime,
    state: &LspState,
    language: &str,
    project_id: &ProjectId,
    worktree_id: Option<&WorktreeId>,
    sink: Arc<dyn HostSink>,
) -> Result<HostInfo, CommandError> {
    let (p, _, project, worktree, root) = preview(rt, &state.manager, language, project_id, worktree_id)?;
    crate::trust::require_trusted_in(rt, &project, worktree.as_ref())?;
    if !p.confirmed {
        return Err(CommandError::refused(
            "confirmationNeeded",
            format!("confirm starting {} in this folder first", p.launch.name),
        ));
    }
    let key = HostKey { server: format!("{}#{}", p.launch.server, p.fingerprint), root: root.clone() };
    let _starting = state.starting.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(host) = state.hosts.running(&key) {
        host.attach(sink);
        return Ok(HostInfo { host_id: host.id.clone(), launch: host.launch.clone(), attached: true });
    }
    let env = server_env(&base_env(), &p.launch.env_additions);
    state.spawns.fetch_add(1, Ordering::SeqCst);
    let host = Host::start(key, p.launch, env, root, sink).map_err(host_error)?;
    state.hosts.insert(Arc::clone(&host));
    Ok(HostInfo { host_id: host.id.clone(), launch: host.launch.clone(), attached: false })
}

/// Starts `language`'s server in the project (or worktree) folder, or attaches to the one
/// running there. Refused with `trustRequired` until the folder is trusted and with
/// `confirmationNeeded` until `lsp_confirm_start` recorded this exact launch (L16).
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

    /// A click is created only in a `#[tauri::command]` handler (C12: nothing downloads,
    /// checks or changes a choice without the user's click in the window).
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
        assert_eq!(seen, 10, "every state-changing or network command makes its click");
        // Nothing else in the desktop creates one.
        for entry in walk(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src")) {
            if entry.ends_with("lsp_manager.rs") {
                continue;
            }
            let other = std::fs::read_to_string(&entry).unwrap();
            assert!(!other.contains("UserClick::clicked("), "{}", entry.display());
            assert!(!other.contains("ScheduledCheck"), "{}", entry.display());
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

    /// The servers' environment removes at least what Appendix B removes from a chat's.
    #[test]
    fn servers_lose_every_name_a_chat_loses() {
        use monolith_adapter_claude::env as chat;
        let servers = monolith_lsp_manager::launch::REMOVE_PREFIXES;
        for prefix in chat::REMOVE_PREFIXES {
            assert!(servers.iter().any(|p| prefix.starts_with(p)), "{prefix}");
        }
        let mut base: Vec<(String, String)> = vec![("Path".into(), r"C:\Windows".into())];
        for name in chat::REMOVE_NAMES.iter().chain(chat::NEVER_SET) {
            base.push(((*name).to_string(), "x".into()));
        }
        base.push(("CLAUDE_CODE_SKIP_PROMPT_HISTORY".into(), "1".into()));
        let env = server_env(&base, &[]);
        assert_eq!(env, [("Path".to_string(), r"C:\Windows".to_string())]);
    }

    // ---- The start gates (W4-10 Accept: no server starts in an untrusted folder or before
    // its confirmation; a project-local server asks on its own) ----

    struct NoSink;
    impl HostSink for NoSink {
        fn message(&self, _: Vec<u8>) {}
        fn event(&self, _: HostEvent) {}
    }

    struct World {
        _tmp: tempfile::TempDir,
        rt: Arc<Runtime>,
        lsp: LspState,
        project: Project,
    }

    fn world() -> World {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        let folder = tmp.path().join("proj");
        std::fs::create_dir_all(&folder).unwrap();
        let project = Project { id: ProjectId::new("p1"), name: "p".into(), path: folder, repo: None };
        rt.db().unwrap().upsert_project(&project).unwrap();
        let lsp = LspState::open(&paths);
        World { _tmp: tmp, rt, lsp, project }
    }

    fn trust(w: &World) {
        let st = crate::trust::status_of(&w.rt, &w.project.id, None, None).unwrap();
        crate::trust::accept(&w.rt, &w.project.id, &st.fingerprint, None, None).unwrap();
    }

    /// A Custom server for Rust: `program` with `args`.
    fn custom(w: &World, program: &Path, args: &[&str]) {
        let choice = Choice::Custom {
            program: program.display().to_string(),
            args: args.iter().map(|a| (*a).to_string()).collect(),
        };
        w.lsp.manager.set_choice(&UserClick::clicked("test"), "rust", Some(choice), &base_env()).unwrap();
    }

    /// A program that stays up until its input closes (it reads stdin for a pattern).
    fn waiting_program() -> PathBuf {
        PathBuf::from(std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into()))
            .join("System32")
            .join("findstr.exe")
    }

    fn start(w: &World) -> Result<HostInfo, CommandError> {
        start_host(&w.rt, &w.lsp, "rust", &w.project.id, None, Arc::new(NoSink))
    }

    fn code<T>(r: Result<T, CommandError>) -> Option<String> {
        r.err().and_then(|e| e.code)
    }

    #[test]
    fn nothing_starts_before_trust_and_confirmation() {
        let w = world();
        custom(&w, &waiting_program(), &["x"]);
        let spawns = || w.lsp.spawns.load(Ordering::SeqCst);

        // An untrusted folder: refused, nothing spawned, and no confirmation can be recorded.
        assert_eq!(code(start(&w)).as_deref(), Some("trustRequired"));
        let p = preview(&w.rt, &w.lsp.manager, "rust", &w.project.id, None).unwrap().0;
        assert!(!p.trusted && !p.confirmed && !p.project_local);
        let click = UserClick::clicked("test");
        let refused = confirm_start(&w.rt, &w.lsp.manager, &click, "rust", &w.project.id, None, p.fingerprint.clone());
        assert_eq!(code(refused).as_deref(), Some("trustRequired"));
        assert_eq!(spawns(), 0);

        // Trusted, not confirmed: still nothing.
        trust(&w);
        assert_eq!(code(start(&w)).as_deref(), Some("confirmationNeeded"));
        assert_eq!(spawns(), 0);

        // A confirmation of another command line does not count.
        let stale = confirm_start(&w.rt, &w.lsp.manager, &click, "rust", &w.project.id, None, "0".repeat(64));
        assert_eq!(code(stale).as_deref(), Some("launchChanged"));
        assert_eq!(code(start(&w)).as_deref(), Some("confirmationNeeded"));
        assert_eq!(spawns(), 0);

        // Confirmed: one spawn; a second start attaches to it.
        confirm_start(&w.rt, &w.lsp.manager, &click, "rust", &w.project.id, None, p.fingerprint).unwrap();
        let first = start(&w).unwrap();
        assert!(!first.attached);
        assert_eq!(spawns(), 1);
        let again = start(&w).unwrap();
        assert!(again.attached);
        assert_eq!(again.host_id, first.host_id);
        assert_eq!(spawns(), 1);

        // A changed command line asks again before anything starts.
        custom(&w, &waiting_program(), &["y"]);
        assert_eq!(code(start(&w)).as_deref(), Some("confirmationNeeded"));
        assert_eq!(spawns(), 1);
        w.lsp.shutdown();
    }

    #[test]
    fn two_starts_at_once_make_one_server() {
        let w = world();
        trust(&w);
        custom(&w, &waiting_program(), &["x"]);
        let click = UserClick::clicked("test");
        let p = preview(&w.rt, &w.lsp.manager, "rust", &w.project.id, None).unwrap().0;
        confirm_start(&w.rt, &w.lsp.manager, &click, "rust", &w.project.id, None, p.fingerprint).unwrap();
        let ids: Vec<String> = std::thread::scope(|scope| {
            let threads: Vec<_> = (0..8).map(|_| scope.spawn(|| start(&w).unwrap().host_id)).collect();
            threads.into_iter().map(|t| t.join().unwrap()).collect()
        });
        assert_eq!(w.lsp.spawns.load(Ordering::SeqCst), 1, "{ids:?}");
        assert!(ids.iter().all(|id| *id == ids[0]), "every start got the one server: {ids:?}");
        w.lsp.shutdown();
    }

    #[test]
    fn a_project_local_server_asks_on_its_own() {
        let w = world();
        trust(&w);
        let click = UserClick::clicked("test");
        // The user confirmed an outside server for this folder...
        custom(&w, &waiting_program(), &["x"]);
        let outside = preview(&w.rt, &w.lsp.manager, "rust", &w.project.id, None).unwrap().0;
        assert!(!outside.project_local);
        confirm_start(&w.rt, &w.lsp.manager, &click, "rust", &w.project.id, None, outside.fingerprint).unwrap();
        // ...then picked a program from the folder itself: repository code, its own question.
        let tools = w.project.path.join("tools");
        std::fs::create_dir_all(&tools).unwrap();
        std::fs::write(tools.join("server.exe"), b"MZ").unwrap();
        custom(&w, &tools.join("server.exe"), &[]);
        let local = preview(&w.rt, &w.lsp.manager, "rust", &w.project.id, None).unwrap().0;
        assert!(local.project_local && !local.confirmed);
        assert_eq!(code(start(&w)).as_deref(), Some("confirmationNeeded"));
        assert_eq!(w.lsp.spawns.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn project_local_compares_by_components() {
        let root = Path::new(r"C:\work\proj");
        let mut l = ServerLaunch {
            server: "custom".into(),
            name: "x".into(),
            program: PathBuf::from(r"C:\tools\server.exe"),
            args: vec!["--stdio".into()],
            env_additions: vec![],
            version: None,
            source: monolith_lsp_manager::launch::LaunchSource::Custom,
        };
        assert!(!project_local(&l, root));
        l.program = PathBuf::from(r"c:\WORK\Proj\node_modules\.bin\x.exe");
        assert!(project_local(&l, root));
        l.program = PathBuf::from(r"\\?\C:\work\proj\x.exe");
        assert!(project_local(&l, root));
        l.program = PathBuf::from(r"C:\work\proj\..\other\x.exe");
        assert!(!project_local(&l, root));
        l.program = PathBuf::from(r"C:\work\project2\x.exe");
        assert!(!project_local(&l, root));
        l.program = PathBuf::from(r"C:\node\node.exe");
        l.args = vec![r"C:\work\proj\node_modules\ts\cli.js".into(), "--stdio".into()];
        assert!(project_local(&l, root));
    }

    /// Opening the manager, reading Settings and the prompt make no request (the fetcher's
    /// counter; the crate's fixture tests count on the server side as well).
    #[test]
    fn opening_the_manager_and_settings_fetch_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let state = LspState::open(&paths);
        assert!(state.manager.catalog().servers.len() >= 15, "the embedded catalog loads");
        state.startup();
        let overview = state.manager.overview(&base_env());
        assert!(!overview.check_on_start, "the startup check is off by default");
        assert!(overview.servers.iter().all(|s| s.installed.is_none() && s.update.is_none()));
        state.manager.prompt("rust", &base_env()).unwrap();
        assert!(state.manager.resolve("python", tmp.path(), &base_env()).is_err());
        assert_eq!(state.manager.fetcher().requests(), 0);
    }
}
