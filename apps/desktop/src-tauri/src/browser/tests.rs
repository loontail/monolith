use std::collections::HashSet;
use std::ffi::OsString;
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};

use dardanus_adapter_claude::policy::PolicyConfig;
use dardanus_browser::policy::{APP_HOSTS, RequestKind, TabScope, VENDOR_HOSTS};
use dardanus_browser::{BlockReason, EngineResult};
use dardanus_core::{Profile, ProviderId, Timestamp};
use tauri::Url;

use super::*;
use crate::webview_env::{self, PolicyReader, PolicyRoot};

/// An engine that only counts.
#[derive(Default)]
struct Counting {
    opened: AtomicU32,
    started: Mutex<BTreeSet<Identity>>,
    stopped_at_once: Mutex<Vec<Identity>>,
    given_time: Mutex<Vec<Identity>>,
}

impl BrowserEngine for Counting {
    fn capabilities(&self) -> EngineCapabilities {
        EngineCapabilities::default()
    }
    fn open_tab(&self, _cleared: EnvironmentCleared, tab: OpenTab) -> EngineResult<TabInfo> {
        let id = TabId(self.opened.fetch_add(1, Ordering::SeqCst) + 1);
        lock(&self.started).insert(tab.identity.clone());
        Ok(TabInfo {
            id,
            identity: tab.identity,
            opener: None,
            local: matches!(tab.content, TabContent::Local(..)),
            url: "about:blank".into(),
            title: String::new(),
            loading: false,
            can_go_back: false,
            can_go_forward: false,
            error: None,
            crashed: false,
        })
    }
    fn close_tab(&self, _tab: TabId) -> EngineResult<()> {
        Ok(())
    }
    fn tabs(&self) -> EngineResult<Vec<TabInfo>> {
        Ok(Vec::new())
    }
    fn navigate(&self, _tab: TabId, _url: &Url) -> EngineResult<()> {
        Ok(())
    }
    fn history(&self, _tab: TabId, _action: HistoryAction) -> EngineResult<()> {
        Ok(())
    }
    fn place(&self, _rect: Option<PixelRect>, _active: Option<TabId>) -> EngineResult<()> {
        Ok(())
    }
    fn window_moved(&self) {}
    fn window_minimized(&self, _minimized: bool) {}
    fn focus(&self, _tab: TabId) -> EngineResult<()> {
        Ok(())
    }
    fn suspend(&self, _tab: TabId, _suspended: bool) -> EngineResult<()> {
        Ok(())
    }
    fn capture(&self, _tab: TabId) -> EngineResult<Vec<u8>> {
        Ok(Vec::new())
    }
    fn stop_identity(&self, _identity: &Identity, _grace: Duration) -> EngineResult<()> {
        Ok(())
    }
    fn started(&self) -> BTreeSet<Identity> {
        lock(&self.started).clone()
    }
    fn shutdown(&self, grace_for: &dyn Fn(&Identity) -> Duration) {
        for i in lock(&self.started).iter() {
            let list = if grace_for(i).is_zero() { &self.stopped_at_once } else { &self.given_time };
            lock(list).push(i.clone());
        }
    }
}

fn account(id: &str) -> Identity {
    Identity::Account(ProfileId::new(id))
}

fn blank() -> TabContent {
    TabContent::Page(Url::parse("about:blank").unwrap())
}

fn paths(tmp: &Path) -> Paths {
    Paths { root: tmp.join("home") }
}

fn profile(id: &str) -> Profile {
    Profile {
        id: ProfileId::new(id),
        provider_id: ProviderId::new("claude"),
        label: id.into(),
        color: "#888888".into(),
        home_dir: None,
        env_allowlist: Vec::new(),
        identity_pin: None,
        policy_flags: Default::default(),
        created_at: Timestamp(0),
    }
}

fn store_with(ids: &[&str]) -> Arc<StoreHandle> {
    let store = StoreHandle::sqlite_in_memory().unwrap();
    if let StoreHandle::Sqlite(db) = &store {
        for id in ids {
            db.upsert_profile(&profile(id)).unwrap();
        }
    }
    Arc::new(store)
}

/// Registry values that exist.
struct Values(HashSet<(PolicyRoot, &'static str, &'static str)>);

impl PolicyReader for Values {
    fn has_value(&self, root: PolicyRoot, policy: &str, name: &str) -> std::io::Result<bool> {
        Ok(self.0.iter().any(|(r, p, n)| *r == root && *p == policy && *n == name))
    }
}

type Vars = &'static [(&'static str, &'static str)];

/// The real guard over an environment and a registry of the test's.
fn guard(vars: Vars, values: &[(PolicyRoot, &'static str, &'static str)]) -> StartGuard {
    let values: HashSet<_> = values.iter().copied().collect();
    Box::new(move || {
        let env = |name: &str| vars.iter().find(|(k, _)| *k == name).map(|(_, v)| OsString::from(v));
        webview_env::check(env, &Values(values.clone()), &["dardanus.exe".to_string()])
            .map(EnvironmentCleared::new)
            .map_err(|r| r.iter().map(ToString::to_string).collect())
    })
}

/// Accept: the engine refuses to start under `DARDANUS_DEV_CDP=1`, under every documented
/// override and under a registry override; nothing is created and the reasons are said.
#[test]
fn nothing_starts_while_the_guard_refuses() {
    let tmp = tempfile::tempdir().unwrap();
    const ARGS: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";
    let cases: Vec<(StartGuard, &str)> = vec![
        (guard(&[("DARDANUS_DEV_CDP", "1")], &[]), "DARDANUS_DEV_CDP"),
        (guard(&[(ARGS, "--remote-debugging-port=9331"), ("DARDANUS_DEV_CDP", "1")], &[]), ARGS),
        (guard(&[(ARGS, "x")], &[]), ARGS),
        (guard(&[("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", "x")], &[]), "EXECUTABLE_FOLDER"),
        (guard(&[("WEBVIEW2_USER_DATA_FOLDER", "x")], &[]), "USER_DATA_FOLDER"),
        (guard(&[("WEBVIEW2_RELEASE_CHANNEL_PREFERENCE", "1")], &[]), "CHANNEL_PREFERENCE"),
        (guard(&[("WEBVIEW2_CHANNEL_SEARCH_KIND", "1")], &[]), "CHANNEL_SEARCH"),
        (guard(&[("WEBVIEW2_RELEASE_CHANNELS", "1")], &[]), "RELEASE_CHANNELS"),
        (guard(&[("WEBVIEW2_WAIT_FOR_SCRIPT_DEBUGGER", "1")], &[]), "WAIT_FOR"),
        (guard(&[("WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER", "x")], &[]), "PIPE_FOR"),
        (
            guard(&[], &[(PolicyRoot::LocalMachine, "AdditionalBrowserArguments", "dardanus.exe")]),
            r"HKLM\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments",
        ),
        (guard(&[], &[(PolicyRoot::CurrentUser, "AdditionalBrowserArguments", "*")]), "HKCU"),
        (
            guard(&[], &[(PolicyRoot::CurrentUser, "BrowserExecutableFolder", "dardanus.exe")]),
            "BrowserExecutableFolder",
        ),
        (guard(&[], &[(PolicyRoot::LocalMachine, "UserDataFolder", "dardanus.exe")]), "UserDataFolder"),
    ];
    for (guard, reason) in cases {
        let engine = Arc::new(Counting::default());
        let state = BrowserState::with_guard(&paths(tmp.path()), store_with(&[]), guard)
            .with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
        let refused =
            state.open(|| panic!("{reason}: the engine was asked for"), Identity::Clean, blank()).unwrap_err();
        assert_eq!(refused.code.as_deref(), Some("browserGuard"));
        assert_eq!(refused.kind, CommandErrorKind::Refused);
        assert!(refused.message.contains(reason), "{reason}: {}", refused.message);
        assert_eq!(engine.opened.load(Ordering::SeqCst), 0);
        assert!(!paths(tmp.path()).browser().join("clean").exists(), "no folder either");
    }
    // Control: without any of them a tab opens, and every tab asks again.
    let asked = Arc::new(AtomicU32::new(0));
    let count = Arc::clone(&asked);
    let real = guard(&[("PATH", "x")], &[(PolicyRoot::LocalMachine, "AdditionalBrowserArguments", "other.exe")]);
    let counting: StartGuard = Box::new(move || {
        count.fetch_add(1, Ordering::SeqCst);
        real()
    });
    let engine = Arc::new(Counting::default());
    let state = BrowserState::with_guard(&paths(tmp.path()), store_with(&[]), counting);
    for n in 1..=3 {
        let engine = Arc::clone(&engine) as Arc<dyn BrowserEngine>;
        state.open(|| Ok(engine), Identity::Clean, blank()).unwrap();
        assert_eq!(asked.load(Ordering::SeqCst), n);
    }
    assert_eq!(engine.opened.load(Ordering::SeqCst), 3);
}

/// This process's own guard, as the app uses it: a refusal carries its reasons.
#[test]
fn the_app_uses_the_w3_00_check() {
    if let Err(reasons) = (start_guard())() {
        assert!(!reasons.is_empty());
    }
}

/// Accept: with Keep cookies off, the data is cleared at exit and after a crash.
#[test]
fn data_is_kept_only_when_the_user_said_so() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let store = store_with(&["kept1234", "gone1234", "left1234"]);
    let state = BrowserState::with_guard(&paths, Arc::clone(&store), guard(&[], &[]));
    let click = BrowserClick::clicked("test");
    let keep = IdentityPrefs { keep_data: true };
    assert_eq!(state.prefs(&account("kept1234")), IdentityPrefs::default(), "off by default (D4)");
    state.set_prefs(&click, &account("kept1234"), keep).unwrap();
    // A removed account keeps nothing, whatever was chosen; nor does the clean identity.
    state.set_prefs(&click, &account("left1234"), keep).unwrap();
    store.setting_set("profile.state.left1234", &serde_json::json!({ "removedAt": 1 })).unwrap();
    state.set_prefs(&click, &Identity::Clean, keep).unwrap();
    let retention = state.retention();
    for (identity, what) in [
        (account("kept1234"), Retention::Keep),
        (account("gone1234"), Retention::Wipe),
        (account("left1234"), Retention::Wipe),
        (account("never123"), Retention::Wipe),
        (Identity::Clean, Retention::Wipe),
        (Identity::LocalPages, Retention::Wipe),
    ] {
        assert_eq!(retention(&identity), what, "{identity:?}");
    }

    // What a crash left, cleared by the start.
    let cookies = |i: &Identity| {
        data::identity_dir(&paths.browser(), i).unwrap().join("EBWebView/WV2Profile_account/Network/Cookies")
    };
    let all = [account("kept1234"), account("gone1234"), account("left1234"), Identity::Clean, Identity::LocalPages];
    let fill = || {
        for i in &all {
            std::fs::create_dir_all(cookies(i).parent().unwrap()).unwrap();
            std::fs::write(cookies(i), b"x").unwrap();
        }
    };
    fill();
    state.sweep_once();
    let left = |i: &&Identity| cookies(i).exists();
    assert_eq!(all.iter().filter(left).collect::<Vec<_>>(), [&account("kept1234")]);
    // Once per run: a tab that opens later does not empty what is in use.
    fill();
    state.sweep_once();
    assert_eq!(all.iter().filter(left).count(), all.len());

    // At exit: those that ran. Kept ones get time to write, the others end at once.
    let engine = Arc::new(Counting::default());
    let state = BrowserState::with_guard(&paths, Arc::clone(&store), guard(&[], &[]))
        .with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    fill();
    *lock(&state.swept) = true;
    for i in [account("kept1234"), account("gone1234"), Identity::Clean] {
        let engine = Arc::clone(&engine) as Arc<dyn BrowserEngine>;
        state.open(|| Ok(engine), i, blank()).unwrap();
    }
    state.shutdown();
    assert_eq!(*lock(&engine.given_time), [account("kept1234")]);
    assert_eq!(lock(&engine.stopped_at_once).len(), 2);
    assert!(cookies(&account("kept1234")).exists());
    assert!(!cookies(&account("gone1234")).exists() && !cookies(&Identity::Clean).exists());
    // Quitting twice does no harm.
    state.shutdown();
}

#[test]
fn without_the_database_account_data_is_left_alone() {
    let tmp = tempfile::tempdir().unwrap();
    for store in [StoreHandle::memory(false), StoreHandle::memory(true)] {
        let state = BrowserState::with_guard(&paths(tmp.path()), Arc::new(store), guard(&[], &[]));
        let retention = state.retention();
        assert_eq!(retention(&account("kept1234")), Retention::Unknown);
        assert_eq!(retention(&Identity::Clean), Retention::Wipe);
    }
}

#[test]
fn only_choosable_identities_of_existing_accounts_open() {
    let tmp = tempfile::tempdir().unwrap();
    let store = store_with(&["work1234", "left1234"]);
    store.setting_set("profile.state.left1234", &serde_json::json!({ "removedAt": 1 })).unwrap();
    let rt = Runtime::for_tests(&paths(tmp.path()), store);
    assert!(check_identity(&rt, &account("work1234")).is_ok());
    assert!(check_identity(&rt, &Identity::Clean).is_ok());
    for (identity, code) in [
        (Identity::LocalPages, None),
        (account("left1234"), Some("profileRemoved")),
        (account("none1234"), None),
        (account("../x"), None),
    ] {
        let refused = check_identity(&rt, &identity).unwrap_err();
        assert_eq!(refused.code.as_deref(), code, "{identity:?}");
    }
}

#[test]
fn the_apps_ports_are_the_bridge_and_the_dev_server() {
    assert_eq!(app_ports(Some(50123), Some(1531)), BTreeSet::from([50123, 1531, 1532]));
    assert_eq!(app_ports(Some(50123), None), BTreeSet::from([50123]));
    assert_eq!(app_ports(None, Some(u16::MAX)), BTreeSet::from([u16::MAX]));
    assert!(app_ports(None, None).is_empty());
}

/// C8: the managed keys reach the URL policy; a setting of the user's own does not.
#[test]
fn managed_keys_are_mirrored() {
    let tmp = tempfile::tempdir().unwrap();
    let read = |json: &str| {
        std::fs::write(tmp.path().join("managed-settings.json"), json).unwrap();
        let config = PolicyConfig { managed_dir: Some(tmp.path().to_path_buf()), ..PolicyConfig::none() };
        let view = policy::read_view(
            &config,
            &PolicyInputs {
                profile_id: &ProfileId::new("default"),
                project_id: None,
                config_dir: None,
                project_dir: None,
                cli_version: None,
            },
        );
        managed_browser(&view)
    };
    assert_eq!(read("{}"), ManagedBrowser::default());
    assert_eq!(
        read(r#"{ "disableBrowserExternalNavigation": true }"#),
        ManagedBrowser { block_external: true, external_tools_off: false }
    );
    assert_eq!(
        read(r#"{ "browserExternalPageTools": "disabled" }"#),
        ManagedBrowser { block_external: false, external_tools_off: true }
    );
    // JSON true only (policy.md).
    assert_eq!(read(r#"{ "disableBrowserExternalNavigation": "true" }"#), ManagedBrowser::default());

    let shared = SharedPolicy::default();
    shared.set_managed(read(r#"{ "disableBrowserExternalNavigation": true }"#));
    let check = |url: &str| shared.get().check(url, RequestKind::Page, TabScope::Web);
    assert_eq!(check("https://example.com/"), Err(BlockReason::Managed));
    assert!(check("http://localhost:3000/").is_ok());
}

/// The vendor list is one list in two crates (the language-server manager's downloads).
#[test]
fn vendor_hosts_are_the_ones_dardanus_never_calls() {
    for host in VENDOR_HOSTS {
        assert!(dardanus_lsp_manager::catalog::banned_host(host), "{host}");
        assert!(dardanus_lsp_manager::catalog::banned_host(&format!("x.{host}")), "x.{host}");
    }
    let source = std::fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../crates/dardanus-lsp-manager/src/catalog.rs"),
    )
    .unwrap();
    let list = source.split("const BANNED: &[&str] = &[").nth(1).unwrap().split("];").next().unwrap();
    let banned: Vec<&str> = list.split('"').skip(1).step_by(2).collect();
    assert_eq!(banned, VENDOR_HOSTS);
}

/// Every host the app itself answers is on the pane's block list: a protocol or a CSP source
/// added later that is not fails here.
#[test]
fn the_apps_own_hosts_are_blocked() {
    let fs = format!("{}.localhost", crate::fsproto::SCHEME);
    let view = crate::fsproto::VIEW_ORIGIN.trim_start_matches("http://");
    for host in ["tauri.localhost", "ipc.localhost", "asset.localhost", fs.as_str(), view] {
        assert!(APP_HOSTS.contains(&host), "{host}");
    }
    for origin in crate::viewproto::SINKS.iter().chain(&[crate::viewproto::ORIGIN]) {
        for kind in [RequestKind::Page, RequestKind::Frame, RequestKind::NewWindow, RequestKind::Resource] {
            let refused = UrlPolicy::default().check(origin, kind, TabScope::Web);
            assert_eq!(refused, Err(BlockReason::AppHost), "{origin} {kind:?}");
        }
    }
    let conf: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let dev: Url = conf["build"]["devUrl"].as_str().unwrap().parse().unwrap();
    // The dev page's policy is this one plus the HMR socket (scripts/lib/dev-csp.mjs).
    let port = dev.port().unwrap();
    let csp = format!("{} ; {dev} ws://localhost:{port} ws://127.0.0.1:{port}", conf["app"]["security"]["csp"]);
    let policy = UrlPolicy { app_ports: app_ports(None, dev.port()), ..UrlPolicy::default() };
    let mut seen = 0;
    for source in csp.split(|c: char| c.is_whitespace() || c == ';' || c == '"') {
        let Ok(url) = Url::parse(source) else { continue };
        if url.host_str().is_none() {
            continue;
        }
        seen += 1;
        for kind in [RequestKind::Page, RequestKind::Frame, RequestKind::NewWindow, RequestKind::Resource] {
            assert!(policy.check(source, kind, TabScope::Web).is_err(), "{source} {kind:?}");
        }
    }
    assert!(seen >= 4, "{seen} sources");
}

/// The pane keeps every chord the UI acts on (`src/lib/keys.ts`).
#[test]
fn the_kept_chords_cover_the_ui_shortcuts() {
    let keys = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/lib/keys.ts")).unwrap();
    let chords = app_chords();
    let table = keys.split("const CTRL_SHIFT").nth(1).unwrap().split("};").next().unwrap();
    let mut found = 0;
    for line in table.lines() {
        let code = line.trim().split(':').next().unwrap_or("");
        let key = match code.strip_prefix("Key") {
            Some(letter) => u16::from(letter.as_bytes()[0]),
            None if code == "Tab" => 0x09,
            None => continue,
        };
        found += 1;
        assert!(chords.contains(&Chord { ctrl: true, shift: true, alt: false, key }), "Ctrl+Shift+{code}");
    }
    assert!(found >= 6, "{found}");
    for line in keys.split("export function shortcutFor").nth(1).unwrap().lines() {
        let Some(code) = line.split("e.code === 'Key").nth(1).and_then(|r| r.chars().next()) else { continue };
        // Ctrl+S saves a file tab, which is not on screen while the pane is.
        if code == 'S' {
            continue;
        }
        let key = u16::try_from(u32::from(code)).unwrap();
        assert!(chords.iter().any(|c| c.ctrl && c.key == key), "Ctrl+{code}");
    }
}

#[test]
fn errors_have_kinds_and_codes() {
    for (e, kind, code) in [
        (EngineError::Unsupported, CommandErrorKind::Unavailable, "browserUnsupported"),
        (EngineError::FolderInUse, CommandErrorKind::Refused, "browserFolderInUse"),
        (EngineError::Blocked(BlockReason::Vendor), CommandErrorKind::Refused, "blockedVendor"),
        (EngineError::NoTab, CommandErrorKind::NotFound, "noTab"),
        (EngineError::Os("x".into()), CommandErrorKind::Platform, "browserFailed"),
    ] {
        let c = engine_error(e);
        assert_eq!((c.kind, c.code.as_deref()), (kind, Some(code)));
    }
}

fn sources(dir: &Path, out: &mut Vec<(PathBuf, String)>) {
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        let path = e.path();
        if path.is_dir() {
            sources(&path, out);
        } else if path.extension().is_some_and(|x| x == "rs") && path.file_name().is_some_and(|n| n != "tests.rs") {
            let text = std::fs::read_to_string(&path).unwrap().replace("\r\n", "\n");
            // The app's own code: no test modules, no comments.
            let code = text.split("#[cfg(test)]\nmod tests {").next().unwrap();
            let code = code.lines().filter(|l| !l.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n");
            out.push((path, code));
        }
    }
}

/// The start guard cannot be stepped around: one proof, made in one place, spent in one place.
#[test]
fn every_environment_goes_through_the_guard() {
    let mut all = Vec::new();
    sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut all);
    let uses = |needle: &str| -> Vec<(String, usize)> {
        all.iter()
            .filter_map(|(p, t)| {
                let n = t.matches(needle).count();
                let dir = p.parent().unwrap().file_name().unwrap().to_string_lossy().into_owned();
                (n > 0).then_some((dir, n))
            })
            .collect()
    };
    let once = [("browser".to_string(), 1)];
    assert_eq!(uses("impl GuardProof for"), once);
    assert_eq!(uses("EnvironmentCleared::new("), once);
    assert_eq!(uses(".open_tab("), once);
    assert_eq!(uses("create_engine("), once);
    // The main window's own (window.rs; not guarded); the engine crate makes every other.
    assert_eq!(uses("CreateCoreWebView2EnvironmentWithOptions("), [("src".to_string(), 1)]);
    // No command grants a site approval or changes an identity yet: no click is made.
    assert!(uses("BrowserClick::clicked(").is_empty());
    let (_, module) = all.iter().find(|(p, _)| p.ends_with("browser/mod.rs")).unwrap();
    let open = module.split("    fn open(").nth(1).unwrap().split("\n    }\n").next().unwrap();
    let (guard, engine) = (open.find("(self.guard)()").unwrap(), open.find("engine()?").unwrap());
    assert!(guard < engine, "the guard comes first");
    assert!(engine < open.find(".open_tab(").unwrap());
}
