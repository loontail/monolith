//! The extension library end to end against fake-claude: the
//! CLI's own commands on the user's click, the second click for a declared command, secrets
//! by stdin only, hostile output, the guards of the default login and of the managed policy,
//! no network before a click, and the MCP probe behind the folder's trust.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use common::{Harness, Options};
use monolith_adapter_claude::adapter::ClaudeAdapter;
use monolith_adapter_claude::extcli::{self, ExtFolder};
use monolith_adapter_claude::plugin::permission_path;
use monolith_adapter_claude::structured::{UserAction, ViewOpen};
use monolith_core::library::{LibraryAction, LibraryLists, LibraryOutcome, LibraryScope, MarketplaceTier};
use monolith_core::{Profile, Timestamp, error::CoreError};
use serde_json::Value;

const SECRET: &str = "fake-option-secret-c41d";

fn click() -> UserAction {
    UserAction::clicked("library_run")
}

async fn change(a: &Arc<ClaudeAdapter>, p: &Profile, action: LibraryAction) -> LibraryOutcome {
    a.ext_change(&click(), p, &ExtFolder::Account, &action, false).await.unwrap()
}

async fn lists(a: &Arc<ClaudeAdapter>, p: &Profile, folder: &ExtFolder) -> LibraryLists {
    extcli::lists(a.ext_lists(p, folder).await, &BTreeMap::new(), Timestamp(1))
}

fn install(id: &str, accept: Option<String>) -> LibraryAction {
    LibraryAction::Install { id: id.into(), scope: LibraryScope::User, accept_sha256: accept }
}

/// Every process the fake saw, as its argument list.
fn argvs(h: &Harness) -> Vec<Vec<String>> {
    h.log_events("start")
        .iter()
        .map(|l| l["argv"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect())
        .collect()
}

/// Library processes only (not `--version` or `auth status`).
fn library_argvs(h: &Harness) -> Vec<Vec<String>> {
    argvs(h).into_iter().filter(|a| matches!(a.first().map(String::as_str), Some("plugin" | "mcp"))).collect()
}

/// `-y` never appears in any argument list, checked on what actually ran.
fn no_yes(h: &Harness) {
    for argv in library_argvs(h) {
        assert!(!argv.iter().any(|a| extcli::FORBIDDEN_ARGS.contains(&a.as_str())), "{argv:?}");
    }
    assert!(h.log_events("library").iter().all(|l| l["yes"] != true), "{:?}", h.log_events("library"));
}

fn all_files_under(h: &Harness) -> String {
    let mut text = String::new();
    for f in common::walk(h.tmp.path()) {
        text.push_str(&String::from_utf8_lossy(&std::fs::read(f).unwrap_or_default()));
    }
    text
}

/// No network and no catalog before opt-in. Opening reads files only (no process);
/// listing an account without marketplaces asks the CLI and reaches nothing; the first
/// network use is the user's click on "Add".
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn nothing_reaches_a_catalog_before_the_users_click() {
    let h = Harness::new(Options::default()).await;
    let p = h.signed_in_profile().await;
    let before = argvs(&h).len();
    // Opening the library: folders and settings files only.
    let files = h.adapter.ext_files(&p, Some(&h.project.path));
    assert!(files.files.is_empty(), "{files:?}");
    // What a click would run, shown before it: no process either.
    let action = LibraryAction::MarketplaceAdd { source: "anthropics/claude-plugins-official".into() };
    let preview = h.adapter.ext_preview(&p, &ExtFolder::Account, &action).unwrap();
    assert_eq!(
        preview.args,
        ["plugin", "marketplace", "add", "anthropics/claude-plugins-official", "--scope", "user", "--json"]
    );
    assert!(preview.network && !preview.own_setup && !preview.policy_locked);
    assert_eq!(argvs(&h).len(), before, "opening and previewing start no process");
    // A click on Load: the CLI's lists, still nothing fetched.
    let l = lists(&h.adapter, &p, &ExtFolder::Account).await;
    assert!(l.marketplaces.is_empty() && l.available.is_empty() && l.problems.is_empty(), "{l:?}");
    assert!(h.log_events("network").is_empty(), "no catalog before the user adds one");
    // The opt-in click.
    let done = change(&h.adapter, &p, action).await;
    assert!(done.ok, "{done:?}");
    assert_eq!(h.log_events("network").len(), 1);
    let l = lists(&h.adapter, &p, &ExtFolder::Account).await;
    assert_eq!(l.marketplaces.len(), 1);
    assert_eq!((l.marketplaces[0].tier, l.marketplaces[0].auto_update), (MarketplaceTier::Official, true));
    let legacy = l.available.iter().find(|e| e.name == "legacy-helper").unwrap();
    assert!(legacy.deprecated);
    assert_eq!(l.available.iter().find(|e| e.name == "code-review").unwrap().install_count, Some(184_203));
    assert_eq!(h.log_events("network").len(), 1, "listing reads the cached clone");
    no_yes(&h);
}

/// An install with `shownCommand` needs a second click carrying the hash.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_declared_command_runs_only_after_a_second_click_with_its_hash() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_LIBRARY_MARKETS", "acme/tools")).await;
    let p = h.signed_in_profile().await;
    let id = "deploy-helper@acme-tools";
    // A hash nobody was shown: refused before any process starts.
    let before = library_argvs(&h).len();
    let e = h
        .adapter
        .ext_change(&click(), &p, &ExtFolder::Account, &install(id, Some("a".repeat(64))), false)
        .await
        .unwrap_err();
    assert_eq!(e.code(), "commandNotShown");
    assert_eq!(library_argvs(&h).len(), before);
    // The first click shows the command and installs nothing.
    let first = change(&h.adapter, &p, install(id, None)).await;
    assert!(!first.ok);
    let shown = first.shown_command.clone().unwrap();
    assert_eq!(shown.command, "npx -y @acme/deploy-helper-build@1.4.2");
    assert_eq!(shown.plugin_id.as_deref(), Some(id));
    let l = lists(&h.adapter, &p, &ExtFolder::Account).await;
    assert!(l.installed.is_empty(), "nothing was installed by the first click");
    // Another hash is refused and does not run either.
    let e = h
        .adapter
        .ext_change(&click(), &p, &ExtFolder::Account, &install(id, Some("b".repeat(64))), false)
        .await
        .unwrap_err();
    assert_eq!(e.code(), "commandNotShown");
    // The second click, with the hash that was shown.
    let second = change(&h.adapter, &p, install(id, Some(shown.sha256.clone()))).await;
    assert!(second.ok, "{second:?}");
    let l = lists(&h.adapter, &p, &ExtFolder::Account).await;
    assert_eq!(l.installed.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), [id]);
    // Used once: the same hash does not accept another run.
    let e = h
        .adapter
        .ext_change(&click(), &p, &ExtFolder::Account, &install(id, Some(shown.sha256)), false)
        .await
        .unwrap_err();
    assert_eq!(e.code(), "commandNotShown");
    let accepts: Vec<Vec<String>> =
        library_argvs(&h).into_iter().filter(|a| a.iter().any(|x| x == "--accept-command")).collect();
    assert_eq!(accepts.len(), 1, "exactly one run carried a hash: {accepts:?}");
    no_yes(&h);
}

/// The catalog moved between the two clicks: the CLI refuses the hash and shows the command
/// again, and nothing is installed.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_moved_catalog_shows_the_command_again() {
    let h = Harness::new(
        Options::default()
            .knob("FAKE_CLAUDE_LIBRARY_MARKETS", "acme/tools")
            .knob("FAKE_CLAUDE_LIBRARY_CATALOG_MOVED", "1"),
    )
    .await;
    let p = h.signed_in_profile().await;
    let id = "deploy-helper@acme-tools";
    let shown = change(&h.adapter, &p, install(id, None)).await.shown_command.unwrap();
    let again = change(&h.adapter, &p, install(id, Some(shown.sha256.clone()))).await;
    assert!(!again.ok);
    let next = again.shown_command.unwrap();
    assert_eq!(next.matched, Some(false));
    assert_ne!(next.sha256, shown.sha256, "a new hash to review");
    assert!(lists(&h.adapter, &p, &ExtFolder::Account).await.installed.is_empty());
    no_yes(&h);
}

/// JSON only from the last line (a decoy that claims success is ignored), hostile
/// text is cleaned, and hidden characters of a command are visible.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn hostile_output_is_cleaned_and_decoys_are_ignored() {
    let h = Harness::new(
        Options::default().knob("FAKE_CLAUDE_LIBRARY_MARKETS", "hostile/market").knob("FAKE_CLAUDE_LIBRARY_NOISE", "1"),
    )
    .await;
    let p = h.signed_in_profile().await;
    let l = lists(&h.adapter, &p, &ExtFolder::Account).await;
    let trojan = l.available.iter().find(|e| e.name == "trojan").unwrap();
    let d = trojan.description.as_deref().unwrap();
    assert!(d.len() <= extcli::MAX_DESCRIPTION + 3, "{}", d.len());
    assert!(!d.chars().any(|c| c.is_control() || c == '\u{202e}' || c == '\u{202c}'), "{d:?}");
    assert!(d.starts_with("Totally safe plugin"), "{d:?}");
    assert_eq!(trojan.source_kind, "command");
    let o = change(&h.adapter, &p, install("trojan@hostile-market", None)).await;
    assert!(!o.ok, "the decoy line that claims success does not count: {o:?}");
    let shown = o.shown_command.unwrap();
    assert!(shown.hidden_characters && shown.command.contains("⟨U+202E⟩"), "{}", shown.command);
    assert!(!shown.command.contains('\u{202e}'));
    assert!(lists(&h.adapter, &p, &ExtFolder::Account).await.installed.is_empty());
}

/// Secrets go by stdin only and never reach logs (or any file).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn option_secrets_travel_by_stdin_only() {
    let logs = common_log_capture();
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_LIBRARY_MARKETS", "acme/tools")).await;
    let p = h.signed_in_profile().await;
    let id = "formatter@acme-tools";
    let done = change(&h.adapter, &p, install(id, None)).await;
    assert!(done.ok && done.unset_option_count == Some(1), "{done:?}");
    let options = h.adapter.ext_options(&p, &ExtFolder::Account, id).await.unwrap();
    let token = options.options.iter().find(|o| o.key == "api_token").unwrap();
    assert!(token.sensitive && token.required && !token.configured && token.value.is_none());
    let values: BTreeMap<String, String> = [("api_token".to_string(), SECRET.to_string())].into();
    let saved = h.adapter.ext_save_options(&click(), &p, &ExtFolder::Account, id, &values, false).await.unwrap();
    assert!(saved.ok && saved.saved == ["api_token"], "{saved:?}");
    let options = h.adapter.ext_options(&p, &ExtFolder::Account, id).await.unwrap();
    assert!(options.options.iter().find(|o| o.key == "api_token").unwrap().configured, "the CLI took the value");
    // An option the plugin does not declare never reaches the CLI.
    let bad: BTreeMap<String, String> = [("nope".to_string(), SECRET.to_string())].into();
    assert!(h.adapter.ext_save_options(&click(), &p, &ExtFolder::Account, id, &bad, false).await.is_err());
    for argv in argvs(&h) {
        assert!(!argv.iter().any(|a| a.contains(SECRET)), "{argv:?}");
    }
    assert!(!all_files_under(&h).contains(SECRET), "no file holds it, the CLI's debug log included");
    let text = logs.text();
    assert!(!text.contains(SECRET), "Monolith's own logs never hold it");
    assert!(text.contains("library options saved"), "the log capture saw the run: {text}");
}

/// The default login asks once more, before anything runs.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_default_login_is_changed_only_after_an_extra_confirmation() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_LIBRARY_MARKETS", "acme/tools")).await;
    let own = h.signed_in_profile().await;
    let mut default = own.clone();
    default.id = monolith_core::ProfileId::new("default");
    default.home_dir = None;
    let before = argvs(&h).len();
    let folder = ExtFolder::Account;
    for action in [
        install("lint-rules@acme-tools", None),
        LibraryAction::Uninstall { id: "lint-rules@acme-tools".into(), scope: LibraryScope::User, keep_data: false },
        LibraryAction::Enable { id: "lint-rules@acme-tools".into(), scope: LibraryScope::User },
        LibraryAction::Disable { id: "lint-rules@acme-tools".into(), scope: LibraryScope::User },
        LibraryAction::MarketplaceAdd { source: "acme/tools".into() },
        LibraryAction::MarketplaceRemove { name: "acme-tools".into() },
        LibraryAction::MarketplaceUpdate { name: "acme-tools".into() },
    ] {
        assert!(h.adapter.ext_preview(&default, &folder, &action).unwrap().own_setup);
        let e = h.adapter.ext_change(&click(), &default, &folder, &action, false).await.unwrap_err();
        assert_eq!(e.code(), "ownSetupConfirm", "{action:?}");
    }
    let values: BTreeMap<String, String> = [("api_token".to_string(), SECRET.to_string())].into();
    let e = h.adapter.ext_save_options(&click(), &default, &folder, "formatter@acme-tools", &values, false).await;
    assert_eq!(e.unwrap_err().code(), "ownSetupConfirm");
    assert_eq!(argvs(&h).len(), before, "nothing ran without the confirmation");
    // Confirmed: exactly one run, without CLAUDE_CONFIG_DIR (the user's own login).
    let done = h.adapter.ext_change(&click(), &default, &folder, &install("lint-rules@acme-tools", None), true).await;
    assert!(done.unwrap().ok);
    let starts = h.log_events("start");
    let last = starts.last().unwrap();
    assert_eq!(last["argv"][1], "install");
    assert!(last["env"].get("CLAUDE_CONFIG_DIR").is_none(), "{last}");
    // A Monolith account needs no extra confirmation.
    assert!(change(&h.adapter, &own, install("lint-rules@acme-tools", None)).await.ok);
}

/// Items the managed policy owns are read-only.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_managed_policy_makes_every_change_read_only() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_LIBRARY_MARKETS", "acme/tools")).await;
    let p = h.signed_in_profile().await;
    std::fs::write(h.managed_dir().join("managed-settings.json"), r#"{"strictPluginOnlyCustomization": true}"#)
        .unwrap();
    let before = library_argvs(&h).len();
    let action = install("lint-rules@acme-tools", None);
    assert!(h.adapter.ext_preview(&p, &ExtFolder::Account, &action).unwrap().policy_locked);
    for action in [action, LibraryAction::MarketplaceAdd { source: "acme/tools".into() }] {
        let e = h.adapter.ext_change(&click(), &p, &ExtFolder::Account, &action, true).await.unwrap_err();
        assert_eq!(e.code(), "policyLocked", "a confirmation never overrides the policy");
    }
    assert_eq!(library_argvs(&h).len(), before);
    // Reading stays possible.
    assert!(lists(&h.adapter, &p, &ExtFolder::Account).await.problems.is_empty());
    std::fs::remove_file(h.managed_dir().join("managed-settings.json")).unwrap();
    assert!(change(&h.adapter, &p, install("lint-rules@acme-tools", None)).await.ok);
}

/// Project and local scopes run in the project folder, only while its trust matches (hard constraint 10).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn project_scopes_need_the_projects_trust() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_LIBRARY_MARKETS", "acme/tools")).await;
    let p = h.signed_in_profile().await;
    let local =
        LibraryAction::Install { id: "lint-rules@acme-tools".into(), scope: LibraryScope::Local, accept_sha256: None };
    let project = |fp: Option<String>| ExtFolder::Project { folder: h.project.path.clone(), trusted_fingerprint: fp };
    let before = library_argvs(&h).len();
    let e = h.adapter.ext_change(&click(), &p, &ExtFolder::Account, &local, false).await.unwrap_err();
    assert_eq!(e.code(), "needsProject");
    for fp in [None, Some("stale".to_string())] {
        let e = h.adapter.ext_change(&click(), &p, &project(fp.clone()), &local, false).await.unwrap_err();
        assert_eq!(e.code(), "trustRequired");
        let l = lists(&h.adapter, &p, &project(fp)).await;
        assert!(l.problems.iter().all(|x| x.code == "trustRequired") && l.problems.len() == 2, "{l:?}");
    }
    assert_eq!(library_argvs(&h).len(), before, "an untrusted folder starts nothing");
    let trusted = project(Some(h.trusted()));
    assert!(h.adapter.ext_change(&click(), &p, &trusted, &local, false).await.unwrap().ok);
    // The install wrote the project's `settings.local.json`, which the folder is trusted for: the
    // desktop lets its trust follow Monolith's own change (settings_files::own_change).
    let l = lists(&h.adapter, &p, &trusted).await;
    assert!(l.problems.iter().all(|x| x.code == "trustRequired") && !l.problems.is_empty(), "{l:?}");
    let trusted = project(Some(h.trusted()));
    let l = lists(&h.adapter, &p, &trusted).await;
    assert_eq!(l.installed[0].scope.as_deref(), Some("local"));
    let local_file = std::fs::read_to_string(h.project.path.join(".claude").join("settings.local.json")).unwrap();
    assert!(local_file.contains("\"lint-rules@acme-tools\": true"), "{local_file}");
    let cwd = last_cwd(&h);
    assert!(cwd.ends_with("project"), "{}", cwd.display());
    // The account-level list runs in the account's own folder and does not see it.
    let l = lists(&h.adapter, &p, &ExtFolder::Account).await;
    assert!(l.installed.is_empty());
    let cwd = last_cwd(&h);
    assert!(cwd.ends_with(extcli::ACCOUNT_FOLDER), "{}", cwd.display());
}

/// The folder the fake's newest process ran in, as it reported it.
fn last_cwd(h: &Harness) -> PathBuf {
    PathBuf::from(h.log_events("start").last().unwrap()["cwd"].as_str().unwrap())
}

/// Enable, disable, uninstall with and without its data, marketplace removal and update.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_whole_life_of_a_plugin() {
    let h = Harness::new(Options::default()).await;
    let p = h.signed_in_profile().await;
    let a = &h.adapter;
    let user = LibraryScope::User;
    let bad = change(a, &p, LibraryAction::MarketplaceAdd { source: "not a source".into() }).await;
    assert!(!bad.ok && bad.failure_code.as_deref() == Some("invalid_source"), "{bad:?}");
    assert!(change(a, &p, LibraryAction::MarketplaceAdd { source: "acme/tools".into() }).await.ok);
    let id = "lint-rules@acme-tools".to_string();
    assert!(change(a, &p, install(&id, None)).await.ok);
    // The CLI writes the switch of the scope's settings file, which Settings, Tools reads.
    let file = p.home_dir.clone().unwrap().join("settings.json");
    let settings = |_: &Harness| std::fs::read_to_string(&file).unwrap();
    assert!(settings(&h).contains("\"lint-rules@acme-tools\": true"), "{}", settings(&h));
    let update = LibraryAction::Update { id: id.clone(), scope: user, accept_sha256: None };
    let updated = change(a, &p, update.clone()).await;
    assert!(updated.ok && updated.already_in_goal_state, "the catalog has no newer version: {updated:?}");
    let off = change(a, &p, LibraryAction::Disable { id: id.clone(), scope: user }).await;
    assert!(off.ok && !off.already_in_goal_state, "{off:?}");
    let again = change(a, &p, LibraryAction::Disable { id: id.clone(), scope: user }).await;
    assert!(again.ok && again.already_in_goal_state, "already there counts as done: {again:?}");
    assert!(!lists(a, &p, &ExtFolder::Account).await.installed[0].enabled);
    assert!(settings(&h).contains("\"lint-rules@acme-tools\": false"), "{}", settings(&h));
    assert!(change(a, &p, LibraryAction::Enable { id: id.clone(), scope: user }).await.ok);
    let gone = change(a, &p, LibraryAction::Uninstall { id: id.clone(), scope: user, keep_data: true }).await;
    assert!(gone.ok && gone.kept_data == Some(true), "{gone:?}");
    assert!(!settings(&h).contains("lint-rules"), "{}", settings(&h));
    let missing_update = change(a, &p, update).await;
    assert!(!missing_update.ok && missing_update.failure_code.as_deref() == Some("not_installed"));
    let missing = change(a, &p, LibraryAction::Uninstall { id: id.clone(), scope: user, keep_data: false }).await;
    assert!(!missing.ok && missing.failure_code.as_deref() == Some("not_installed"));
    assert!(change(a, &p, install(&id, None)).await.ok);
    assert!(change(a, &p, LibraryAction::MarketplaceUpdate { name: "acme-tools".into() }).await.ok);
    let removed = change(a, &p, LibraryAction::MarketplaceRemove { name: "acme-tools".into() }).await;
    assert!(removed.ok && removed.uninstalled == [id], "{removed:?}");
    let l = lists(a, &p, &ExtFolder::Account).await;
    assert!(l.installed.is_empty() && l.marketplaces.is_empty());
    no_yes(&h);
}

/// One CLI command per account at a time, never killed early: a change that outlives
/// another's start is waited for, and both answers are whole.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn commands_of_one_account_never_overlap() {
    let h = Harness::new(
        Options::default()
            .knob("FAKE_CLAUDE_LIBRARY_MARKETS", "acme/tools")
            .knob("FAKE_CLAUDE_LIBRARY_DELAY_MS", "700"),
    )
    .await;
    let p = h.signed_in_profile().await;
    let (a, b) = (Arc::clone(&h.adapter), Arc::clone(&h.adapter));
    let (p1, p2) = (p.clone(), p.clone());
    let one = tokio::spawn(async move { change(&a, &p1, install("lint-rules@acme-tools", None)).await });
    let two = tokio::spawn(async move { change(&b, &p2, install("formatter@acme-tools", None)).await });
    let (one, two) = (one.await.unwrap(), two.await.unwrap());
    assert!(one.ok && two.ok, "{one:?} {two:?}");
    let l = lists(&h.adapter, &p, &ExtFolder::Account).await;
    assert_eq!(l.installed.len(), 2, "both state writes survived: they did not overlap");
    // The second process started only after the first one had done its work (each sleeps
    // before it answers, so overlapping runs would both start before either answer).
    let ts = |l: &Value| l["ts"].as_str().unwrap().to_string();
    let starts: Vec<String> = h.log_events("start").iter().filter(|l| l["argv"][1] == "install").map(ts).collect();
    let answers: Vec<String> = h.log_events("library").iter().filter(|l| l["command"] == "install").map(ts).collect();
    assert_eq!((starts.len(), answers.len()), (2, 2));
    assert!(starts[1] >= answers[0], "overlapped: starts {starts:?}, answers {answers:?}");
}

fn code(e: &CoreError) -> Option<&str> {
    monolith_adapter_claude::adapter::error_code(e)
}

/// The probe refuses an untrusted folder, and otherwise asks for the servers
/// without ever writing a message or leaving a process behind.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_probe_needs_trust_writes_no_message_and_leaves_nothing_running() {
    let h =
        Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "pending").knob("FAKE_CLAUDE_MCP_CONNECT_MS", "1500"))
            .await;
    let p = h.signed_in_profile().await;
    std::fs::write(
        h.project.path.join(".mcp.json"),
        r#"{"mcpServers":{"db":{"command":"db","env":{"DB_PASSWORD":"fake-probe-secret"}}}}"#,
    )
    .unwrap();
    let project = |fp: Option<String>| ExtFolder::Project { folder: h.project.path.clone(), trusted_fingerprint: fp };
    for fp in [None, Some("stale".to_string())] {
        let e =
            h.adapter.ext_probe(&click(), &ViewOpen::visible("library_mcp_probe"), &p, &project(fp)).await.unwrap_err();
        assert_eq!(code(&e), Some("trustRequired"));
    }
    assert!(h.chat_starts().is_empty(), "an untrusted folder starts nothing");
    let view = ViewOpen::visible("library_mcp_probe");
    let probe = h.adapter.ext_probe(&click(), &view, &p, &project(Some(h.trusted()))).await.unwrap();
    assert!(!probe.pending, "{probe:?}");
    let names: Vec<&str> = probe.servers.iter().filter_map(|s| s["name"].as_str()).collect();
    assert!(names.contains(&"db") && names.contains(&"issues"), "{names:?}");
    assert!(!format!("{probe:?}").contains("fake-probe-secret"), "a server's config is never kept");
    assert_eq!(h.chat_starts().len(), 1);
    // Nothing is left: the account's session count is back to zero and its runtime is gone.
    assert_eq!(h.adapter.locks().running(&p.id), 0);
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while std::fs::read_dir(h.paths.runtime()).is_ok_and(|mut d| d.next().is_some()) {
        assert!(std::time::Instant::now() < deadline, "the probe's runtime folder stayed");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    // Everything the probe wrote to the CLI, all of it read-only: the launch handshake with
    // its one settings readback, and the status read. No user message, no answer; and no
    // transcript exists.
    let written: std::collections::BTreeSet<(String, String)> = h
        .log_events("stdin")
        .iter()
        .map(|l| (l["type"].as_str().unwrap_or("").to_string(), l["subtype"].as_str().unwrap_or("").to_string()))
        .collect();
    let control = |s: &str| ("control_request".to_string(), s.to_string());
    assert_eq!(written, [control("initialize"), control("get_settings"), control("mcp_status")].into());
    let config = p.home_dir.clone().unwrap();
    let transcripts: Vec<_> =
        common::walk(&config).into_iter().filter(|f| f.extension().is_some_and(|e| e == "jsonl")).collect();
    assert!(transcripts.is_empty(), "{transcripts:?}");
}

/// Without a project the probe runs in the account's own empty folder, and refuses to run
/// there when something in it would run: Monolith never trusts it for the user.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_account_probe_runs_in_an_empty_folder_only() {
    let h = Harness::new(Options::default()).await;
    let p = h.signed_in_profile().await;
    let view = ViewOpen::visible("library_mcp_probe");
    let probe = h.adapter.ext_probe(&click(), &view, &p, &ExtFolder::Account).await.unwrap();
    assert_eq!(probe.servers[0]["name"], "fake-mcp");
    let start = h.chat_starts().pop().unwrap();
    assert!(Path::new(start["cwd"].as_str().unwrap()).ends_with(extcli::ACCOUNT_FOLDER), "{start}");
    let dir = h.paths.profile_root(&p.id).join(extcli::ACCOUNT_FOLDER);
    std::fs::write(dir.join(".mcp.json"), r#"{"mcpServers":{"x":{"command":"x"}}}"#).unwrap();
    let e = h.adapter.ext_probe(&click(), &view, &p, &ExtFolder::Account).await.unwrap_err();
    assert_eq!(code(&e), Some("trustRequired"));
    assert_eq!(h.chat_starts().len(), 1);
}

/// The CLI runs in the real path of its folder (on macOS the temporary folder is behind the `/var`
/// link to `/private/var`): the deny rules name the account's files and Monolith's folders the way
/// the CLI sees them as well as the way Monolith names them, so a tool call reaches them by
/// neither.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_deny_rules_name_the_folders_as_the_cli_sees_them() {
    let h = Harness::new(Options { temp_as_named: true, ..Options::default() }).await;
    let p = h.signed_in_profile().await;
    let view = ViewOpen::visible("library_mcp_probe");
    h.adapter.ext_probe(&click(), &view, &p, &ExtFolder::Account).await.unwrap();
    let start = h.chat_starts().pop().unwrap();
    let argv: Vec<&str> = start["argv"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    // The CLI's working folder is `<root>/profiles/<id>/extensions`.
    let seen_root = Path::new(start["cwd"].as_str().unwrap()).ancestors().nth(3).unwrap();
    let config = h.paths.profile_config_dir(&p.id);
    let config = config.strip_prefix(&h.paths.root).unwrap();
    for root in [h.paths.root.as_path(), seen_root] {
        let credentials = permission_path(&root.join(config).join(".credentials.json")).unwrap();
        let runtime = permission_path(&root.join("runtime")).unwrap();
        for rule in [format!("Read({credentials})"), format!("Edit({credentials})"), format!("Read({runtime}/**)")] {
            assert!(argv.contains(&rule.as_str()), "{rule} in {argv:?}");
        }
    }
}

// --- log capture -----------------------------------------------------------------------

#[derive(Clone, Default)]
struct Logs(Arc<std::sync::Mutex<Vec<u8>>>);

impl Logs {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.0.lock().unwrap()).into_owned()
    }
}

impl std::io::Write for Logs {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Every TRACE line of this test binary (one subscriber for the process: the first test
/// that asks installs it, the others share it).
fn common_log_capture() -> Logs {
    static LOGS: std::sync::OnceLock<Logs> = std::sync::OnceLock::new();
    LOGS.get_or_init(|| {
        let logs = Logs::default();
        let sink = logs.clone();
        let _ = tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_ansi(false)
            .with_writer(move || sink.clone())
            .try_init();
        logs
    })
    .clone()
}
