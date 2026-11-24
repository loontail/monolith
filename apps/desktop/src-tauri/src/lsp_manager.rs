//! The language-server manager's IPC (W4-12; ADR 0012; docs/design/lsp.md): Settings ›
//! Language servers, the first-open prompt, and the stdio host W4-10's editor client uses.
//!
//! What may reach the network: `lsp_install`, `lsp_install_update` and `lsp_check_updates`,
//! each a click (a `UserClick` made here and nowhere else; the source scan in the tests below
//! checks it), and the opt-in daily update check at startup, off by default. Every other
//! command is local. The downloads run in Rust; the webview never fetches and never supplies a
//! hash.
//!
//! Hosting (`lsp_start`) needs the folder's Dardanus trust (the chats' gate) and the user's
//! first-start confirmation for exactly that server, command line and folder (L16), recorded
//! by the click-only `lsp_confirm_start`. Messages reach the webview on a raw channel (one
//! LSP body per `ArrayBuffer`), lifecycle events on a second one.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use dardanus_core::{Paths, Project, ProjectId, Timestamp, Worktree, WorktreeId};
use dardanus_lsp_manager::catalog::Catalog;
use dardanus_lsp_manager::grant::{CheckGrant, UserClick};
use dardanus_lsp_manager::host::{Host, HostEvent, HostKey, HostRegistry, HostSink};
use dardanus_lsp_manager::install::Progress;
use dardanus_lsp_manager::launch::{ServerLaunch, server_env};
use dardanus_lsp_manager::state::{Choice, PromptAnswer, RuntimeChoice};
use dardanus_lsp_manager::updates::UpdateStatus;
use dardanus_lsp_manager::{Fetcher, InstalledView, Manager, ManagerError, Overview, PromptView};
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
}

impl LspState {
    /// Opens the store under `<DARDANUS_HOME>\lsp` (paths.rs creates and protects it). Local
    /// only: nothing is fetched. A broken embedded catalog (a build error the tests catch)
    /// leaves an empty catalog.
    pub fn open(paths: &Paths) -> LspState {
        let catalog = Catalog::embedded().unwrap_or_else(|e| {
            tracing::error!(error = %e, "language servers: the embedded catalog is invalid");
            Catalog { schema: dardanus_lsp_manager::catalog::SCHEMA, reviewed: String::new(), servers: Vec::new() }
        });
        let fetcher = Fetcher::new(env!("CARGO_PKG_VERSION"));
        let manager = Manager::new(crate::paths::lsp_dir(paths), catalog, fetcher);
        LspState { manager: Arc::new(manager), hosts: HostRegistry::default() }
    }

    /// At startup: the opt-in daily update check, when the user turned it on (off by
    /// default). It only checks; installing stays a click.
    pub fn startup(&self) {
        let now = dardanus_lsp_manager::store::now_ms();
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

fn host_error(e: dardanus_lsp_manager::host::HostError) -> CommandError {
    let kind = match e {
        dardanus_lsp_manager::host::HostError::Unknown => CommandErrorKind::NotFound,
        dardanus_lsp_manager::host::HostError::Spawn(_) => CommandErrorKind::Platform,
        _ => CommandErrorKind::Refused,
    };
    CommandError::new(kind, Some(e.code()), e.to_string())
}

/// The user's default environment block (what servers and detection see), never Dardanus's
/// own environment. Without one, the process environment filtered the same way.
fn base_env() -> Vec<(String, String)> {
    match dardanus_adapter_claude::env::user_default_environment() {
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

/// "Check for language-server updates when Dardanus starts" (a click; off by default).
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
/// the version it printed; `None` returns to Dardanus's own Node.js.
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
            dardanus_lsp_manager::detect::detect_runtime("node", &env, &dardanus_lsp_manager::detect::RealFiles);
        if !found.iter().any(|p| p.as_os_str().eq_ignore_ascii_case(&path)) {
            return Err(CommandError::invalid("that node.exe was not found"));
        }
        let version = dardanus_lsp_manager::probe_node(std::path::Path::new(&path), &env).map_err(error)?;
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
    /// The folder has the user's Dardanus trust (the chats' gate).
    pub trusted: bool,
    /// The user confirmed this exact launch in this folder.
    pub confirmed: bool,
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
    blocking(move || {
        let (mut p, key, project, worktree, _) = preview(&rt, &manager, &language, &project_id, worktree_id.as_ref())?;
        crate::trust::require_trusted_in(&rt, &project, worktree.as_ref())?;
        if p.fingerprint != fingerprint {
            return Err(CommandError::refused("launchChanged", "the server's command line changed; review it again"));
        }
        let record = ConfirmRecord { fingerprint, accepted_at: dardanus_adapter_claude::session::now() };
        let value = serde_json::to_value(&record).map_err(|e| CommandError::invalid(e.to_string()))?;
        rt.store.setting_set(&key, &value)?;
        tracing::info!(command = click.command(), server = %p.launch.server, "language server: first start confirmed");
        p.confirmed = true;
        Ok(p)
    })
    .await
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
        let (p, _, project, worktree, root) =
            preview(&rt, &state.manager, &language, &project_id, worktree_id.as_ref())?;
        crate::trust::require_trusted_in(&rt, &project, worktree.as_ref())?;
        if !p.confirmed {
            return Err(CommandError::refused(
                "confirmationNeeded",
                format!("confirm starting {} in this folder first", p.launch.name),
            ));
        }
        let key = HostKey { server: format!("{}#{}", p.launch.server, p.fingerprint), root: root.clone() };
        let sink: Arc<dyn HostSink> = Arc::new(ChannelSink { messages: on_message, events: on_event });
        if let Some(host) = state.hosts.running(&key) {
            host.attach(sink);
            return Ok(HostInfo { host_id: host.id.clone(), launch: host.launch.clone(), attached: true });
        }
        let env = server_env(&base_env(), &p.launch.env_additions);
        let host = Host::start(key, p.launch, env, root, sink).map_err(host_error)?;
        state.hosts.insert(Arc::clone(&host));
        Ok(HostInfo { host_id: host.id.clone(), launch: host.launch.clone(), attached: false })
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
            state.hosts.remove(&host_id).ok_or_else(|| host_error(dardanus_lsp_manager::host::HostError::Unknown))?;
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
        use dardanus_adapter_claude::env as chat;
        for prefix in chat::REMOVE_PREFIXES {
            assert!(dardanus_lsp_manager::launch::REMOVE_PREFIXES.contains(prefix), "{prefix}");
        }
        let mut base: Vec<(String, String)> = vec![("Path".into(), r"C:\Windows".into())];
        for name in chat::REMOVE_NAMES.iter().chain(chat::NEVER_SET) {
            base.push(((*name).to_string(), "x".into()));
        }
        base.push(("CLAUDE_CODE_SKIP_PROMPT_HISTORY".into(), "1".into()));
        let env = server_env(&base, &[]);
        assert_eq!(env, [("Path".to_string(), r"C:\Windows".to_string())]);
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
