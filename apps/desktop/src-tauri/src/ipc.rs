//! Typed IPC: every command the UI can call, exported to TypeScript with
//! tauri-specta. The UI imports `src/lib/ipc/bindings.ts` only; nothing calls `invoke`
//! by hand.
//!
//! Commands are `async` so they run on the async runtime instead of the main (UI)
//! thread; store calls go through `spawn_blocking`.

use std::sync::Arc;

use monolith_core::{LimitStop, Paths, Session, Timestamp};
use monolith_store::StoreError;
use serde::Serialize;
use tauri_specta::{Builder, ErrorHandlingMode, collect_commands, collect_events};

use crate::store::StoreHandle;

#[cfg(test)]
mod acl;
mod app;
pub(crate) mod folders;

/// Shared state of the running app.
pub struct AppState {
    pub paths: Paths,
    pub store: Arc<StoreHandle>,
    pub warnings: Vec<AppWarning>,
    /// The project folders made in this run (projects.rs).
    pub made: Arc<crate::projects::MadeFolders>,
}

/// Errors the UI can tell apart; the message is plain text for logs and details.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type, thiserror::Error)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub enum IpcError {
    #[error("invalid value: {0}")]
    InvalidValue(String),
    #[error("invalid link: {0}")]
    InvalidUrl(String),
    #[error("storage error: {0}")]
    Storage(String),
    #[error("system error: {0}")]
    Platform(String),
    #[error("not found: {0}")]
    NotFound(String),
    /// Refused because something still refers to it (a project that has chats).
    #[error("still in use: {0}")]
    InUse(String),
}

impl From<StoreError> for IpcError {
    fn from(e: StoreError) -> Self {
        match e {
            StoreError::NotFound(what) => IpcError::NotFound(what),
            StoreError::InUse { .. } => {
                tracing::info!(error = %e, "store refused a delete");
                IpcError::InUse(e.to_string())
            }
            e => {
                tracing::error!(error = %e, "store call failed");
                IpcError::Storage(e.to_string())
            }
        }
    }
}

pub(crate) fn platform_error(context: &'static str) -> impl FnOnce(std::io::Error) -> IpcError {
    move |e| {
        tracing::error!(error = %e, "{context}");
        IpcError::Platform(e.to_string())
    }
}

pub(crate) fn join_error(e: tauri::Error) -> IpcError {
    tracing::error!(error = %e, "background task failed");
    IpcError::Platform("background task failed".to_string())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum StorageMode {
    /// Settings and history are saved in the database.
    Database,
    /// Settings last until the app exits (the database is not available).
    Memory,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum WarningCode {
    /// The database is not enabled yet; settings are kept for this run only.
    SettingsNotSaved,
    /// The database failed to open; settings are kept for this run only.
    StorageFailed,
    /// Some data folders could not get the protected access list.
    FoldersNotProtected,
    /// The log file could not be set up; logging is limited.
    LoggingDegraded,
}

/// A startup problem of the app (the strip over the content or Settings › About); the UI words it
/// from `code`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppWarning {
    pub code: WarningCode,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BuildInfo {
    /// Rust target triple, e.g. "x86_64-pc-windows-msvc".
    pub target: String,
    /// "debug" or "release".
    pub profile: String,
    pub tauri_version: String,
    /// The WebView2 runtime version, when it can be read.
    pub webview_version: Option<String>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub debug: bool,
    /// The data root (MONOLITH_HOME or the LocalAppData default).
    pub data_root: String,
    /// The user's home folder, which the UI writes as `~` at the start of a path under it.
    pub home: Option<String>,
    pub storage: StorageMode,
    pub warnings: Vec<AppWarning>,
    pub build: BuildInfo,
    /// This build checks for updates: a release build with the updater's key (updates.rs).
    pub update_feed: bool,
    /// The licences of what ships with the app are beside it ([`folders::open_licenses`]).
    pub licenses: bool,
}

/// One sidebar row (mirrors `monolith_store::SessionRow`, which has no specta derive).
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SessionListItem {
    pub session: Session,
    pub project_path: String,
    pub profile_label: String,
    pub profile_color: String,
    pub last_event_at: Option<Timestamp>,
    pub open_interactions: u32,
    pub running_subagents: u32,
    /// An app exit cut this chat's turn or wait (the startup pass); it is exited now.
    pub interrupted: bool,
    /// A bypass chat: a chat with the bypass opt-in whose last pick is
    /// Bypass permissions, in any folder. The sidebar marks it.
    pub bypass: bool,
    /// Its latest turn was refused at a plan limit and nothing was sent since: the rows mark it
    /// as stopped, with the time the refusing window opens again.
    pub limit_stop: Option<LimitStop>,
}

impl From<monolith_store::SessionRow> for SessionListItem {
    fn from(row: monolith_store::SessionRow) -> Self {
        SessionListItem {
            session: row.session,
            project_path: row.project_path.to_string_lossy().into_owned(),
            profile_label: row.profile_label,
            profile_color: row.profile_color,
            last_event_at: row.last_event_at,
            open_interactions: row.open_interactions,
            running_subagents: row.running_subagents,
            interrupted: row.interrupted,
            bypass: false,
            limit_stop: row.limit_stop,
        }
    }
}

/// The command set and binding options; used by the app and by the bindings test.
pub fn specta_builder() -> Builder<tauri::Wry> {
    Builder::<tauri::Wry>::new()
        // One fenced block per area, in the order the bindings list them (tauri-specta keeps
        // this order). A work package adds its commands at the end of its area's block, or a
        // new block for a new area module; merges keep both sides. Each command
        // also goes into ipc/acl_commands.rs, the app ACL list; the main webview cannot call
        // it otherwise (ipc/acl.rs).
        .commands(collect_commands![
            // ---- App shell (ipc/app.rs) ----
            app::app_info,
            app::settings_get,
            app::settings_get_all,
            app::settings_set,
            app::list_sessions,
            app::open_external_url,
            // ---- Projects (projects.rs) ----
            crate::projects::projects_list,
            crate::projects::project_add,
            crate::projects::project_create,
            crate::projects::project_rename,
            crate::projects::project_reveal,
            crate::project_settings::project_settings_get,
            crate::project_settings::project_folder_add,
            crate::project_settings::project_folder_remove,
            crate::project_settings::project_relocate,
            crate::project_settings::project_trust_revoke,
            crate::project_settings::project_remove,
            crate::project_settings::project_discard,
            crate::project_settings::project_running,
            crate::projects::project_place,
            // ---- New worktrees of a project (worktree_setup.rs) ----
            crate::worktree_setup::project_worktree_get,
            crate::worktree_setup::project_worktree_set,
            crate::worktree_setup::shell_open_setup,
            // ---- Folders and dialogs (ipc/folders.rs) ----
            folders::open_logs_folder,
            folders::open_data_folder,
            folders::open_licenses,
            folders::pick_folder,
            // ---- Programs and updates (programs.rs, updates.rs) ----
            crate::programs::programs_status,
            crate::updates::app_update_state,
            crate::updates::app_update_check,
            crate::updates::app_update_install,
            // ---- Runtime (runtime.rs) ----
            crate::runtime::cli_status,
            crate::runtime::runtime_status,
            // ---- Profiles and sign-in (profiles.rs) ----
            crate::profiles::profiles_list,
            crate::profiles::profile_login_start,
            crate::profiles::profile_check_sign_in,
            crate::profiles::profile_logout,
            crate::profiles::profile_remove,
            // ---- Linking an account (link.rs) ----
            crate::link::profile_link_start,
            crate::link::profile_link_retry,
            crate::link::profile_link_cancel,
            crate::link::profile_link_status,
            // ---- Terminals (terminals.rs) ----
            crate::terminals::terminal_write,
            crate::terminals::terminal_resize,
            crate::terminals::terminal_close,
            crate::terminals::terminal_attach,
            crate::terminals::terminals_list,
            // ---- Sessions (sessions/: lifecycle, attach, options, interactions, tasks) ----
            crate::sessions::lifecycle::session_start,
            crate::sessions::lifecycle::session_send,
            crate::sessions::attach::session_attach_events,
            crate::sessions::lifecycle::session_interrupt,
            crate::sessions::lifecycle::session_stop,
            crate::sessions::options::session_set_model,
            crate::sessions::options::session_set_permission_mode,
            crate::sessions::options::session_apply_settings,
            crate::sessions::options::session_remove_folder,
            crate::sessions::options::profile_models,
            crate::sessions::options::profile_models_check,
            crate::sessions::options::session_options,
            crate::sessions::chat_rename,
            crate::sessions::interactions::interactions_open,
            crate::sessions::interactions::interaction_answer,
            crate::sessions::lifecycle::profile_idle_chats,
            crate::sessions::lifecycle::profile_stop_idle_chats,
            crate::sessions::tasks::session_stop_task,
            crate::sessions::tasks::session_background,
            crate::sessions::tasks::session_task_output,
            crate::sessions::tasks::session_cancel_queued,
            crate::sessions::bypass::session_set_bypass_opt_in,
            // The chat menu's lifecycle and Send now (sessions/manage.rs); Take back
            // is session_cancel_queued.
            crate::sessions::manage::session_archive,
            crate::sessions::manage::session_delete,
            crate::sessions::manage::session_export_markdown,
            crate::sessions::manage::session_export_show,
            crate::sessions::manage::session_send_now,
            // Branch chat and the lineage view (sessions/branch.rs).
            crate::sessions::branch::session_branch,
            crate::sessions::branch::session_lineage,
            crate::sessions::branch::session_lineage_events,
            // Continue in another account, Undo, the hand-off and the organization gate
            // (sessions/continue_in.rs, sessions/handoff.rs).
            crate::sessions::continue_in::session_continue_preview,
            crate::sessions::continue_in::session_continue,
            crate::sessions::continue_in::session_continue_undo,
            crate::sessions::continue_in::account_continue_set,
            crate::sessions::handoff::session_handoff_draft,
            // ---- Search (chats_search.rs) ----
            crate::chats_search::chats_search,
            // ---- Attachments (attachments.rs) ----
            crate::attachments::attachment_thumbnail,
            crate::attachments::attachment_save_as,
            // ---- Trust (trust.rs) ----
            crate::trust::project_trust_status,
            crate::trust::project_trust_accept,
            // ---- Quit (quit.rs) ----
            crate::quit::app_quit,
            crate::quit::app_quit_request,
            // ---- Policy (policy.rs) ----
            crate::policy::policy_view,
            // ---- Usage (sessions/usage.rs) ----
            crate::sessions::usage::session_usage_view,
            crate::sessions::usage::profiles_limits,
            crate::sessions::usage::profiles_limits_refresh,
            crate::sessions::usage::profile_limits_check,
            // ---- The Context panel (context.rs, extensions.rs) ----
            crate::context::session_context_files,
            crate::context::context_open_file,
            crate::extensions::session_extensions_view,
            crate::extensions::session_extensions_choose,
            crate::extensions::session_extensions_reload,
            crate::extensions::session_mcp_enable,
            crate::extensions::session_mcp_reconnect,
            crate::extensions::session_mcp_sign_in,
            // ---- Settings, Tools (tools.rs) ----
            crate::tools::tools_open,
            crate::tools::tools_set,
            crate::tools::tools_remove,
            crate::tools::tools_hook_read,
            crate::tools::tools_hook_save,
            crate::tools::tools_skill_create,
            crate::tools::tools_skill_import,
            crate::tools::tools_open_file,
            crate::tools::tools_server_read,
            // ---- The CLI's commands behind Settings, Tools (library.rs, mcp_library.rs) ----
            crate::library::library_lists,
            crate::library::library_preview,
            crate::library::library_run,
            crate::library::library_options,
            crate::library::library_options_save,
            crate::library::library_mcp_probe,
            // ---- Extension library: MCP servers and registries (mcp_library.rs, registry.rs) ----
            crate::mcp_library::library_mcp_plan,
            crate::mcp_library::library_mcp_add,
            crate::mcp_library::library_mcp_remove_plan,
            crate::mcp_library::library_mcp_remove,
            crate::mcp_library::library_mcp_sign_in,
            crate::registry::registries_list,
            crate::registry::registry_set,
            crate::registry::registry_add,
            crate::registry::registry_remove,
            crate::registry::registry_search,
            // ---- Settings files and permission rules (permission_rules.rs, settings_files.rs) ----
            crate::permission_rules::permission_rules_list,
            crate::permission_rules::permission_rule_remove,
            crate::permission_rules::permission_rule_restore,
            crate::settings_files::tools_show_file,
            // ---- Worktrees (worktrees.rs) ----
            crate::worktrees::worktree_plan,
            crate::worktrees::worktree_create,
            crate::worktrees::worktree_list,
            crate::worktrees::worktree_removal_check,
            crate::worktrees::worktree_remove,
            // ---- Accounts (accounts.rs) ----
            crate::accounts::project_accounts,
            crate::accounts::profile_rename,
            crate::accounts::profile_set_look,
            crate::accounts::profile_open_folder,
            // ---- The side bar's projects (project_meta.rs) ----
            crate::project_meta::project_metas,
            crate::project_meta::project_set_look,
            crate::project_meta::project_set_pins,
            crate::project_meta::project_pin_chats,
            // ---- Workspace (workspace/: mod.rs roots and watching, fs.rs reads, ops.rs writes) ----
            crate::workspace::ws_roots,
            crate::workspace::ws_refused_roots,
            crate::workspace::ws_watch,
            crate::workspace::ws_unwatch,
            crate::workspace::fs::fs_list,
            crate::workspace::fs::fs_stat,
            crate::workspace::fs::fs_resolve,
            crate::workspace::fs::fs_read_text,
            crate::workspace::fs::fs_open_text,
            crate::workspace::fs::fs_read_range,
            crate::workspace::fs::fs_line_index,
            crate::workspace::fs::fs_read_lines,
            crate::workspace::fs::fs_table_page,
            crate::workspace::fs::fs_capability_url,
            crate::workspace::fs::fs_capability_revoke,
            crate::workspace::fs::fs_reveal,
            crate::workspace::ops::fs_access,
            crate::workspace::ops::fs_write_text,
            crate::workspace::ops::fs_create,
            crate::workspace::ops::fs_rename,
            crate::workspace::ops::fs_copy,
            crate::workspace::ops::fs_trash,
            crate::workspace::ops::fs_remove_emptied,
            crate::workspace::ops::ws_save_as,
            crate::workspace::drafts::draft_put,
            crate::workspace::drafts::draft_list,
            crate::workspace::drafts::draft_read,
            crate::workspace::drafts::draft_delete,
            crate::workspace::search::ws_quick_open,
            crate::workspace::search::ws_search,
            crate::workspace::search::ws_search_cancel,
            crate::workspace::search::ws_replace,
            crate::workspace::search::ws_replace_undo,
            crate::workspace::search::ws_replace_text,
            crate::workspace::preview::preview_tables,
            crate::workspace::preview::preview_table_page,
            crate::workspace::preview::preview_archive,
            crate::workspace::preview::preview_archive_entry,
            crate::workspace::preview::preview_document,
            crate::workspace::preview::preview_part,
            crate::workspace::preview::preview_epub,
            crate::workspace::preview::preview_epub_chapter,
            crate::workspace::preview::preview_notebook,
            crate::workspace::preview::preview_font,
            crate::workspace::preview::preview_tree,
            crate::workspace::preview::preview_release,
            crate::workspace::archive::archive_extract,
            crate::workspace::archive::archive_add,
            crate::workspace::archive::archive_create,
            crate::workspace::archive::archive_password,
            crate::workspace::archive::archive_edit,
            crate::workspace::archive::archive_unlock,
            crate::workspace::archive::archive_lock,
            crate::workspace::archive::archive_stop,
            crate::workspace::archive::archive_undo,
            crate::workspace::archive::archive_pick_folder,
            crate::office::office_status,
            crate::office::office_convert,
            crate::office::office_discard,
            // ---- Shells (shells/) ----
            crate::shells::shells_detect,
            crate::shells::shell_open,
            crate::shells::shell_write,
            crate::shells::shell_resize,
            crate::shells::shell_close,
            crate::shells::shell_attach,
            crate::shells::shells_list,
            crate::shells::shell_ack,
            // ---- Language servers (lsp_manager.rs) ----
            crate::lsp_manager::lsp_overview,
            crate::lsp_manager::lsp_language_set,
            crate::lsp_manager::lsp_install,
            crate::lsp_manager::lsp_cancel_install,
            crate::lsp_manager::lsp_remove,
            crate::lsp_manager::lsp_launch_preview,
            crate::lsp_manager::lsp_confirm_start,
            crate::lsp_manager::lsp_start,
            crate::lsp_manager::lsp_send,
            crate::lsp_manager::lsp_stop,
            crate::lsp_manager::lsp_output,
            // ---- Attention (notifications.rs) ----
            crate::notifications::attention_notify,
            crate::notifications::attention_state,
            crate::notifications::attention_status,
            crate::notifications::open_windows_settings,
            // ---- Start with Windows (autostart.rs) ----
            crate::autostart::autostart_get,
            crate::autostart::autostart_set,
            // ---- Git (git/): reads, then what only a click starts ----
            crate::git::registry::git_repos,
            crate::git::read::git_repo,
            crate::git::read::git_refs,
            crate::git::read::git_graph,
            crate::git::find::git_filter,
            crate::git::read::git_commit_view,
            crate::git::read::git_range_view,
            crate::git::read::git_diff,
            crate::git::read::git_blob,
            crate::git::read::git_blame,
            crate::git::read::git_file_history,
            crate::git::read::git_in_head,
            crate::git::read::git_conflict,
            crate::git::read::git_locate,
            crate::git::prs::git_prs,
            crate::git::hosted::git_remote_hosts,
            crate::git::hosted::git_remote_repos,
            crate::git::hosted::git_remote_parent,
            crate::git::hosted::git_profile_hosts,
            crate::git::hosted::git_profile_repos,
            crate::git::avatars::git_avatars,
            crate::git::watch::git_watch,
            crate::git::watch::git_unwatch,
            crate::git::folders::git_trusted_folders,
            crate::worktrees::git_worktree_check,
            crate::git::ops::git_op,
            crate::git::ops::git_op_cancel,
            crate::git::ops::git_output,
            crate::git::ops::git_prompt_answer,
            crate::git::folders::git_first_branch,
            crate::git::folders::git_init,
            crate::git::ops::git_clone,
            crate::git::folders::git_trust_folder,
            crate::git::folders::git_untrust_folder,
            crate::git::hosted::git_remote_search,
            crate::git::hosted::git_profile_search,
            crate::git::hosted::git_check_access,
            // ---- Git profiles (git_profiles/): reads, then what only a click starts ----
            crate::git_profiles::profiles::git_profiles_list,
            crate::git_profiles::repos::git_identity,
            crate::git_profiles::repos::git_project_identities,
            crate::git_profiles::repos::git_clone_profile,
            crate::git_profiles::profiles::git_profile_remove_plan,
            crate::git_profiles::hosts::git_host_options,
            crate::git_profiles::hosts::git_host_check,
            crate::git_profiles::hosts::git_host_disconnect_plan,
            crate::git_profiles::keys::git_signing_keys,
            crate::git_profiles::keys::git_ssh_keys,
            crate::git_profiles::keys::git_ssh_public_key,
            crate::git_profiles::profiles::git_profile_create,
            crate::git_profiles::profiles::git_profile_update,
            crate::git_profiles::profiles::git_profile_pictures,
            crate::git_profiles::profiles::git_profile_retry,
            crate::git_profiles::profiles::git_profile_remove,
            crate::git_profiles::repos::git_identity_set,
            crate::git_profiles::signin::git_host_connect,
            crate::git_profiles::signin::git_host_again,
            crate::git_profiles::signin::git_host_flow_answer,
            crate::git_profiles::signin::git_host_flow_cancel,
            crate::git_profiles::hosts::git_host_update,
            crate::git_profiles::hosts::git_host_disconnect,
            crate::git_profiles::keys::git_signing_set,
            crate::git_profiles::keys::git_ssh_key_create,
            // ---- Viewer frames (viewproto.rs) ----
            crate::viewproto::viewer_status,
            // ---- Browser pane (browser/) ----
            crate::browser::browser_status,
            crate::browser::browser_open,
            crate::browser::browser_open_file,
            crate::browser::browser_close,
            crate::browser::browser_navigate,
            crate::browser::browser_history,
            crate::browser::browser_place,
            crate::browser::browser_focus,
            crate::browser::browser_set_chords,
            crate::browser::browser_set_theme,
            crate::browser::browser_check,
            crate::browser::pane::browser_answer,
            crate::browser::pane::browser_find,
            crate::browser::pane::browser_zoom,
            crate::browser::pane::browser_capture,
            crate::browser::pane::browser_suspend,
            crate::browser::pane::browser_dev_tools,
            crate::browser::pane::browser_download_cancel,
            crate::browser::pane::browser_download_show,
            crate::browser::pane::browser_local_web,
            crate::browser::choices::browser_set_settings,
            crate::browser::profiles::browser_profile_create,
            crate::browser::profiles::browser_profile_update,
            crate::browser::profiles::browser_profile_reorder,
            crate::browser::profiles::browser_profile_remove,
            crate::browser::profiles::browser_project_profiles,
            crate::browser::profiles::browser_set_project_profile,
            crate::browser::choices::browser_sites,
            crate::browser::choices::browser_site_forget,
            crate::browser::choices::browser_clear_data,
            crate::browser::servers::browser_local_servers,
        ])
        .events(collect_events![
            crate::quit::QuitRequested,
            crate::policy::PolicyChanged,
            crate::git_profiles::GitProfilesChanged,
            crate::notifications::AttentionActivated,
            crate::browser::BrowserChanged,
            crate::browser::BrowserProfilesChanged,
            crate::limits::LimitReset,
            crate::look::TransparencyChanged,
            crate::accounts::AccountChanged,
            crate::accounts::LimitsChanged,
            crate::tray::OpenInbox,
            crate::settings_files::ToolsChanged,
            crate::updates::UpdateChanged
        ])
        // The colours of the Git profiles' rings, in the order new profiles take them.
        .constant("RING_COLORS", monolith_core::git_profile::RING_COLORS)
        // The hook events Settings, Tools offers, and whether a matcher selects within them.
        .constant("HOOK_EVENTS", monolith_core::tools::HOOK_EVENTS)
        .error_handling(ErrorHandlingMode::Result)
        // Timestamps (ms since 1970) and counters stay far below 2^53.
        .dangerously_cast_bigints_to_number()
}

/// Generating `src/lib/ipc/bindings.ts` (debug builds and tests only, so release
/// binaries carry no build-machine path).
#[cfg(any(debug_assertions, test))]
pub mod bindings {
    use std::path::Path;

    use specta_typescript::Typescript;
    use tauri_specta::Builder;

    /// Where the generated bindings live (committed).
    pub const PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/lib/ipc/bindings.ts");

    const HEADER: &str = "// Generated by tauri-specta from apps/desktop/src-tauri/src/ipc.rs; do not edit.\n\
        // Regenerate: start the debug app, or run `cargo test -p monolith-desktop bindings` with \
        MONOLITH_UPDATE_BINDINGS=1.\n";

    /// Renders the TypeScript bindings into a string. Each call has its own temporary file,
    /// so tests may render in parallel.
    pub fn render(builder: &Builder<tauri::Wry>) -> anyhow::Result<String> {
        static CALLS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let call = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let tmp = std::env::temp_dir().join(format!("monolith-bindings-{}-{call}.ts", std::process::id()));
        let result = builder.export(Typescript::default().header(HEADER), &tmp);
        let text = result.map_err(anyhow::Error::from).and_then(|()| Ok(std::fs::read_to_string(&tmp)?));
        let _ = std::fs::remove_file(&tmp);
        Ok(text?.replace("\r\n", "\n"))
    }

    /// Writes the bindings when they changed. Returns whether the file was rewritten.
    pub fn export(builder: &Builder<tauri::Wry>, path: &Path) -> anyhow::Result<bool> {
        let fresh = render(builder)?;
        let current = std::fs::read_to_string(path).unwrap_or_default().replace("\r\n", "\n");
        if current == fresh {
            return Ok(false);
        }
        std::fs::write(path, fresh)?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bindings_are_up_to_date() {
        let builder = specta_builder();
        if std::env::var_os("MONOLITH_UPDATE_BINDINGS").is_some() {
            bindings::export(&builder, std::path::Path::new(bindings::PATH)).unwrap();
        }
        let fresh = bindings::render(&builder).unwrap();
        let committed = std::fs::read_to_string(bindings::PATH).unwrap_or_default().replace("\r\n", "\n");
        assert!(
            committed == fresh,
            "src/lib/ipc/bindings.ts is stale: run this test with MONOLITH_UPDATE_BINDINGS=1 and commit the result"
        );
        for command in [
            "appInfo",
            "settingsGet",
            "settingsSet",
            "listSessions",
            "openExternalUrl",
            "projectsList",
            "projectAdd",
            "projectRename",
            "projectRemove",
            "projectDiscard",
            "projectReveal",
            "openLogsFolder",
            "pickFolder",
            "cliStatus",
            "runtimeStatus",
            "profilesList",
            "profileLoginStart",
            "profileCheckSignIn",
            "profileLogout",
            "profileRemove",
            "profileLinkStart",
            "profileLinkRetry",
            "profileLinkCancel",
            "profileLinkStatus",
            "profileRename",
            "profilesLimits",
            "profilesLimitsRefresh",
            "profileLimitsCheck",
            "accountChanged",
            "limitsChanged",
            "terminalWrite",
            "terminalResize",
            "terminalClose",
            "terminalAttach",
            "terminalsList",
            "sessionStart",
            "sessionSend",
            "sessionAttachEvents",
            "sessionInterrupt",
            "sessionStop",
            "sessionSetModel",
            "sessionSetPermissionMode",
            "sessionApplySettings",
            "profileModels",
            "sessionOptions",
            "chatRename",
            "sessionArchive",
            "sessionDelete",
            "sessionExportMarkdown",
            "sessionExportShow",
            "sessionSendNow",
            "sessionBranch",
            "sessionLineage",
            "sessionLineageEvents",
            "projectTrustStatus",
            "projectTrustAccept",
            "interactionsOpen",
            "interactionAnswer",
            "attachmentThumbnail",
            "appQuit",
            "quitRequested",
            "policyView",
            "policyChanged",
            "worktreePlan",
            "worktreeCreate",
            "worktreeList",
            "worktreeRemovalCheck",
            "worktreeRemove",
            "projectAccounts",
            "wsRoots",
            "wsRefusedRoots",
            "wsWatch",
            "wsUnwatch",
            "fsList",
            "fsStat",
            "fsResolve",
            "fsReadText",
            "fsReadRange",
            "fsLineIndex",
            "fsReadLines",
            "fsTablePage",
            "fsCapabilityUrl",
            "fsCapabilityRevoke",
            "fsReveal",
            "shellsDetect",
            "shellOpen",
            "shellWrite",
            "shellResize",
            "shellClose",
            "shellAttach",
            "shellsList",
            "lspOverview",
            "lspLanguageSet",
            "lspInstall",
            "projectSettingsGet",
            "projectTrustRevoke",
            "lspStart",
            "lspSend",
            "attentionNotify",
            "attentionState",
            "attentionStatus",
            "attentionActivated",
            "openWindowsSettings",
            "autostartGet",
            "autostartSet",
            "appQuitRequest",
            "appUpdateState",
            "appUpdateCheck",
            "appUpdateInstall",
            "updateChanged",
            "limitReset",
            "openInbox",
            "gitRepos",
            "gitRepo",
            "gitRefs",
            "gitGraph",
            "gitFilter",
            "gitCommitView",
            "gitDiff",
            "gitBlob",
            "gitBlame",
            "gitFileHistory",
            "gitConflict",
            "gitLocate",
            "gitPrs",
            "gitWatch",
            "gitUnwatch",
            "gitTrustedFolders",
            "gitWorktreeCheck",
            "gitOp",
            "gitOpCancel",
            "gitOutput",
            "gitFirstBranch",
            "gitInit",
            "gitClone",
            "gitTrustFolder",
            "gitUntrustFolder",
            "gitProfilesList",
            "gitProfileCreate",
            "gitProfileUpdate",
            "gitProfileRetry",
            "gitProfileRemovePlan",
            "gitProfileRemove",
            "gitIdentity",
            "gitIdentitySet",
            "gitProjectIdentities",
            "gitProfilesChanged",
            "RING_COLORS",
        ] {
            assert!(fresh.contains(command), "{command} missing from the bindings");
        }
    }

    #[test]
    fn ipc_errors_serialize_with_a_kind() {
        let json = serde_json::to_value(IpcError::InvalidUrl("x".into())).unwrap();
        assert_eq!(json, serde_json::json!({ "kind": "invalidUrl", "message": "x" }));
        let json = serde_json::to_value(IpcError::InUse("project p".into())).unwrap();
        assert_eq!(json, serde_json::json!({ "kind": "inUse", "message": "project p" }));
    }

    #[test]
    fn store_errors_map_to_kinds_the_ui_tells_apart() {
        let in_use = IpcError::from(StoreError::InUse { what: "project p".into(), sessions: 2 });
        assert!(matches!(in_use, IpcError::InUse(ref m) if m.contains('2')), "{in_use:?}");
        assert_eq!(IpcError::from(StoreError::NotFound("project p".into())), IpcError::NotFound("project p".into()));
        assert!(matches!(IpcError::from(StoreError::Invalid("x".into())), IpcError::Storage(_)));
    }
}
