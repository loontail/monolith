// Every Dardanus app command, in the blocks and order of `collect_commands!` (src/ipc.rs).
//
// build.rs puts this list into the app ACL manifest (`tauri_build::AppManifest::commands`), so
// Tauri checks app commands against the capabilities, from local pages too, and generates the
// `app-commands` permission set that capabilities/default.json grants to the `main` webview
// only (ipc/acl.rs, ADR 0003 T16). A command missing here is refused even from `main`; the
// tests in ipc/acl.rs fail when this list and `collect_commands!` differ.
//
// Plain items only, no inner doc comments: build.rs and ipc/acl.rs both `include!` this file.

pub const APP_COMMANDS: &[&str] = &[
    // ---- App shell (ipc/app.rs) ----
    "app_info",
    "settings_get",
    "settings_set",
    "list_profiles",
    "list_sessions",
    "open_external_url",
    // ---- Projects (projects.rs) ----
    "projects_list",
    "project_add",
    "project_rename",
    "project_remove",
    "project_reveal",
    // ---- Folders and dialogs (ipc/folders.rs) ----
    "open_logs_folder",
    "pick_folder",
    // ---- Runtime (runtime.rs) ----
    "cli_status",
    "runtime_status",
    // ---- Profiles and sign-in (profiles.rs) ----
    "profiles_list",
    "profile_create",
    "profile_login_start",
    "profile_check_sign_in",
    "profile_adopt_default_detect",
    "profile_adopt_default",
    "profile_update",
    "profile_set_feature",
    "profile_logout",
    "profile_remove",
    // ---- Terminals (terminals.rs) ----
    "terminal_write",
    "terminal_resize",
    "terminal_close",
    "terminal_attach",
    "terminals_list",
    // ---- Sessions (sessions/: lifecycle, attach, options, interactions, tasks) ----
    "session_start",
    "session_send",
    "session_attach_events",
    "session_interrupt",
    "session_stop",
    "session_set_model",
    "session_set_permission_mode",
    "session_apply_settings",
    "session_remove_folder",
    "profile_models",
    "session_options",
    "chat_rename",
    "interactions_open",
    "interaction_answer",
    "profile_idle_chats",
    "profile_stop_idle_chats",
    "session_stop_task",
    "session_background",
    "session_task_output",
    "session_cancel_queued",
    "session_set_bypass_opt_in",
    "session_archive",
    "session_delete",
    "session_export_markdown",
    "session_send_now",
    "session_branch",
    "session_lineage",
    "session_lineage_events",
    "session_file_suggestions",
    // ---- Attachments (attachments.rs) ----
    "attachment_thumbnail",
    // ---- Trust (trust.rs) ----
    "project_trust_status",
    "project_trust_accept",
    // ---- Quit (quit.rs) ----
    "app_quit",
    // ---- Policy (policy.rs) ----
    "policy_view",
    // ---- Usage (sessions/usage.rs; W3-05) ----
    "session_usage_view",
    "session_check_plan_usage",
    "profile_plan_limits",
    // ---- Extensions (extensions.rs; W3-02a) ----
    "session_extensions_view",
    "session_mcp_toggle",
    "session_mcp_reconnect",
    "session_mcp_sign_in",
    // ---- Extensions: per-chat choices (extensions.rs; W3-02b) ----
    "session_extensions_choose",
    "session_extensions_plugins",
    "session_extensions_reload",
    "session_extensions_restart",
    // ---- Permissions (sessions/permissions.rs; W3-07) ----
    "session_permission_rules",
    // ---- Worktrees (worktrees.rs) ----
    "worktree_plan",
    "worktree_create",
    "worktree_list",
    "worktree_removal_check",
    "worktree_remove",
    "worktree_open_folder",
    // ---- Accounts (accounts.rs) ----
    "account_settings_get",
    "project_set_default_profile",
    "account_rules_set",
    "profile_set_kind",
    "session_terminal_command",
    // ---- Workspace (workspace/: mod.rs roots and watching, fs.rs reads, ops.rs writes) ----
    "ws_roots",
    "ws_pick_file",
    "ws_watch",
    "ws_unwatch",
    "fs_list",
    "fs_stat",
    "fs_resolve",
    "fs_read_text",
    "fs_open_text",
    "fs_read_range",
    "fs_line_index",
    "fs_read_lines",
    "fs_table_page",
    "fs_capability_url",
    "fs_capability_revoke",
    "open_external",
    "fs_access",
    "fs_write_text",
    "fs_create",
    "fs_rename",
    "fs_copy",
    "fs_trash",
    // ---- Shells (shells/) ----
    "shells_detect",
    "shell_open",
    "shell_write",
    "shell_resize",
    "shell_close",
    "shell_attach",
    "shells_list",
    // ---- Language servers (lsp_manager.rs) ----
    "lsp_overview",
    "lsp_install",
    "lsp_install_update",
    "lsp_cancel_install",
    "lsp_remove",
    "lsp_check_updates",
    "lsp_set_check_on_start",
    "lsp_set_choice",
    "lsp_use_installed_node",
    "lsp_prompt",
    "lsp_prompt_answer",
    "lsp_launch_preview",
    "lsp_confirm_start",
    "lsp_start",
    "lsp_send",
    "lsp_stop",
    "lsp_output",
    // ---- Attention (notifications.rs) ----
    "attention_notify",
    "attention_badge",
];
