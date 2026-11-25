use std::collections::HashSet;
use std::ffi::OsString;
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};

use monolith_adapter_claude::policy::PolicyConfig;
use monolith_browser::policy::{APP_HOSTS, RequestKind, TabScope, VENDOR_HOSTS};
use monolith_browser::{
    Answer, BlockReason, EngineChoices, EngineResult, LocalFile, LocalFiles, LocalSite, PromptId, SiteFeature,
    SiteOrigin, SiteRule,
};
use monolith_core::{Profile, ProviderId, Timestamp};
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
    tabs: Mutex<Vec<TabInfo>>,
    choices: Mutex<Vec<EngineChoices>>,
    ended: Mutex<Vec<Identity>>,
    chords: Mutex<Vec<Chord>>,
    /// Every `window_minimized` (the pages are off).
    away: Mutex<Vec<bool>>,
    /// Refuses every tab above this many (0: no limit).
    limit: AtomicU32,
}

impl BrowserEngine for Counting {
    fn capabilities(&self) -> EngineCapabilities {
        EngineCapabilities::default()
    }
    fn open_tab(&self, _cleared: EnvironmentCleared, tab: OpenTab) -> EngineResult<TabInfo> {
        let limit = self.limit.load(Ordering::SeqCst) as usize;
        if limit > 0 && lock(&self.tabs).len() >= limit {
            return Err(EngineError::TabLimit);
        }
        let id = TabId(self.opened.fetch_add(1, Ordering::SeqCst) + 1);
        lock(&self.started).insert(tab.identity.clone());
        lock(&self.choices).push(tab.choices);
        let (url, web) = match &tab.content {
            TabContent::Page(url) => (url.clone(), Vec::new()),
            TabContent::Local(site, url) => (url.clone(), site.web().to_vec()),
        };
        let info = TabInfo {
            id,
            identity: tab.identity,
            opener: None,
            local: matches!(tab.content, TabContent::Local(..)),
            web,
            url: url.to_string(),
            title: String::new(),
            loading: false,
            can_go_back: false,
            can_go_forward: false,
            error: None,
            crashed: false,
        };
        lock(&self.tabs).push(info.clone());
        Ok(info)
    }
    fn close_tab(&self, tab: TabId) -> EngineResult<()> {
        lock(&self.tabs).retain(|t| t.id != tab);
        Ok(())
    }
    fn tabs(&self) -> EngineResult<Vec<TabInfo>> {
        Ok(lock(&self.tabs).clone())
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
    fn window_minimized(&self, minimized: bool) {
        lock(&self.away).push(minimized);
    }
    fn focus(&self, _tab: TabId) -> EngineResult<()> {
        Ok(())
    }
    fn set_chords(&self, chords: Vec<Chord>) {
        *lock(&self.chords) = chords;
    }
    fn suspend(&self, _tab: TabId, _suspended: bool) -> EngineResult<()> {
        Ok(())
    }
    fn answer(&self, _click: &BrowserClick, _tab: TabId, _prompt: PromptId, _answer: Answer) -> EngineResult<()> {
        Ok(())
    }
    fn prompts(&self) -> EngineResult<Vec<Prompt>> {
        Ok(Vec::new())
    }
    fn downloads(&self) -> EngineResult<Vec<DownloadInfo>> {
        Ok(Vec::new())
    }
    fn cancel_download(&self, _download: PromptId) -> EngineResult<()> {
        Err(EngineError::NoDownload)
    }
    fn download_path(&self, _download: PromptId) -> EngineResult<PathBuf> {
        Err(EngineError::NoDownload)
    }
    fn open_dev_tools(&self, _tab: TabId) -> EngineResult<()> {
        Ok(())
    }
    fn capture(&self, _tab: TabId) -> EngineResult<Vec<u8>> {
        Ok(Vec::new())
    }
    fn stop_identity(&self, identity: &Identity, _grace: Duration) -> EngineResult<()> {
        lock(&self.tabs).retain(|t| &t.identity != identity);
        lock(&self.ended).push(identity.clone());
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
        webview_env::check(env, &Values(values.clone()), &["monolith.exe".to_string()])
            .map(EnvironmentCleared::new)
            .map_err(|r| r.iter().map(ToString::to_string).collect())
    })
}

/// Accept: the engine refuses to start under `MONOLITH_DEV_CDP=1`, under every documented
/// override and under a registry override; nothing is created and the reasons are said.
#[test]
fn nothing_starts_while_the_guard_refuses() {
    let tmp = tempfile::tempdir().unwrap();
    const ARGS: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";
    let cases: Vec<(StartGuard, &str)> = vec![
        (guard(&[("MONOLITH_DEV_CDP", "1")], &[]), "MONOLITH_DEV_CDP"),
        (guard(&[(ARGS, "--remote-debugging-port=9331"), ("MONOLITH_DEV_CDP", "1")], &[]), ARGS),
        (guard(&[(ARGS, "x")], &[]), ARGS),
        (guard(&[("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER", "x")], &[]), "EXECUTABLE_FOLDER"),
        (guard(&[("WEBVIEW2_USER_DATA_FOLDER", "x")], &[]), "USER_DATA_FOLDER"),
        (guard(&[("WEBVIEW2_RELEASE_CHANNEL_PREFERENCE", "1")], &[]), "CHANNEL_PREFERENCE"),
        (guard(&[("WEBVIEW2_CHANNEL_SEARCH_KIND", "1")], &[]), "CHANNEL_SEARCH"),
        (guard(&[("WEBVIEW2_RELEASE_CHANNELS", "1")], &[]), "RELEASE_CHANNELS"),
        (guard(&[("WEBVIEW2_WAIT_FOR_SCRIPT_DEBUGGER", "1")], &[]), "WAIT_FOR"),
        (guard(&[("WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER", "x")], &[]), "PIPE_FOR"),
        (
            guard(&[], &[(PolicyRoot::LocalMachine, "AdditionalBrowserArguments", "monolith.exe")]),
            r"HKLM\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments",
        ),
        (guard(&[], &[(PolicyRoot::CurrentUser, "AdditionalBrowserArguments", "*")]), "HKCU"),
        (
            guard(&[], &[(PolicyRoot::CurrentUser, "BrowserExecutableFolder", "monolith.exe")]),
            "BrowserExecutableFolder",
        ),
        (guard(&[], &[(PolicyRoot::LocalMachine, "UserDataFolder", "monolith.exe")]), "UserDataFolder"),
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
    let keep = IdentityPrefs { keep_data: true, keep_asked: true };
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

/// The tray (ADR 0027): the pages are off while the window is minimized or hidden, and on again only
/// when it is neither.
#[test]
fn the_pages_are_off_while_the_window_is_minimized_or_in_the_tray() {
    let tmp = tempfile::tempdir().unwrap();
    let engine = Arc::new(Counting::default());
    let state = BrowserState::with_guard(&paths(tmp.path()), store_with(&[]), guard(&[], &[]));
    // Nothing runs yet: what is asked is kept for the next call.
    state.window_hidden(true);
    let state = state.with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    let last = || lock(&engine.away).last().copied();
    state.window_minimized(false);
    assert_eq!(last(), Some(true), "in the tray");
    state.window_minimized(true);
    assert_eq!(last(), Some(true));
    state.window_hidden(false);
    assert_eq!(last(), Some(true), "still minimized");
    state.window_minimized(false);
    assert_eq!(last(), Some(false));
    state.window_hidden(true);
    assert_eq!(last(), Some(true));
    state.window_hidden(false);
    assert_eq!(last(), Some(false));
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
        (Identity::LocalWeb(1), None),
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
fn vendor_hosts_are_the_ones_monolith_never_calls() {
    for host in VENDOR_HOSTS {
        assert!(monolith_lsp_manager::catalog::banned_host(host), "{host}");
        assert!(monolith_lsp_manager::catalog::banned_host(&format!("x.{host}")), "x.{host}");
    }
    let source = std::fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../crates/monolith-lsp-manager/src/catalog.rs"),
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

/// A chord as `src/lib/keys/actions.ts` writes it.
fn ui_chord(text: &str) -> Chord {
    let mut parts: Vec<&str> = text.split('+').collect();
    let code = parts.pop().unwrap();
    let key = match code {
        "Backspace" => 0x08,
        "Tab" => 0x09,
        "Enter" => 0x0D,
        "PageUp" => 0x21,
        "PageDown" => 0x22,
        "F4" => 0x73,
        "Comma" => 0xBC,
        "Period" => 0xBE,
        "Backquote" => 0xC0,
        _ if code.starts_with("Key") || code.starts_with("Digit") => u16::from(*code.as_bytes().last().unwrap()),
        _ => panic!("{text}"),
    };
    Chord { ctrl: parts.contains(&"Ctrl"), shift: parts.contains(&"Shift"), alt: parts.contains(&"Alt"), key }
}

/// The app's chords at the start are the defaults of the UI's actions that act everywhere, the
/// fixed ones and the aliases; none of them is the chat's, and the chat's are never handed over.
#[test]
fn the_kept_chords_cover_the_ui_shortcuts() {
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/lib/keys/actions.ts");
    let file = std::fs::read_to_string(file).unwrap();
    let mut wanted: BTreeSet<Chord> = ('2'..='9').map(|c| ctrl(letter(c))).collect();
    let mut of_the_chat = 0;
    for entry in file.split("id: '").skip(1) {
        let quoted = |text: &str| text.split('\'').skip(1).step_by(2).map(str::to_owned).collect::<Vec<_>>();
        let id = entry.split('\'').next().unwrap();
        let key = entry.split("chord: '").nth(1).and_then(|r| r.split('\'').next()).unwrap();
        let aliases = entry.split("aliases: [").nth(1).map(|r| quoted(r.split(']').next().unwrap()));
        if entry.contains("group: 'chat'") {
            of_the_chat += 1;
            assert!(!may_hand(&ui_chord(key)), "{id}");
            continue;
        }
        // A page may save with Ctrl+S: it is the editor's, which is not on screen then.
        if entry.split('}').next().unwrap().contains("pageKeeps: true") {
            assert_eq!(id, "save");
            continue;
        }
        wanted.insert(ui_chord(key));
        wanted.extend(aliases.unwrap_or_default().iter().map(|alias| ui_chord(alias)));
    }
    assert_eq!(of_the_chat, 5);
    let kept: BTreeSet<Chord> = app_chords().into_iter().collect();
    assert_eq!(kept, wanted);
    assert!(kept.contains(&ctrl(letter('N'))) && kept.contains(&ctrl(letter('J'))));
    assert!(kept.iter().chain(&pane_chords()).all(may_hand));
    assert!(kept.len() < MAX_CHORDS);
}

#[test]
fn the_chords_follow_the_user_and_the_pane_keeps_its_own() {
    let tmp = tempfile::tempdir().unwrap();
    let state = BrowserState::with_guard(&paths(tmp.path()), store_with(&[]), guard(&[], &[]));
    assert!(state.chords.contains(&ctrl(letter('K'))), "the defaults until the UI sends them");
    // Before the engine starts: what it will start with.
    state.set_chords(vec![ctrl(letter('M'))]).unwrap();
    assert!(state.chords.contains(&ctrl(letter('M'))) && !state.chords.contains(&ctrl(letter('K'))));
    assert!(pane_chords().iter().all(|c| state.chords.contains(c)), "the pane's own stay");
    // While it runs: it is told, at once.
    let engine = Arc::new(Counting::default());
    let state = state.with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    let f9 = Chord { ctrl: false, shift: true, alt: false, key: 0x78 };
    state.set_chords(vec![f9]).unwrap();
    let told: BTreeSet<Chord> = lock(&engine.chords).iter().copied().collect();
    assert_eq!(told, pane_chords().into_iter().chain([f9]).collect());
    assert!(state.chords.contains(&f9) && !state.chords.contains(&ctrl(letter('M'))));
}

/// A key pressed in a page never sends, stops or answers a card in the chat beside it.
#[test]
fn chords_of_the_chat_and_plain_keys_are_refused() {
    let tmp = tempfile::tempdir().unwrap();
    let engine = Arc::new(Counting::default());
    let state = BrowserState::with_guard(&paths(tmp.path()), store_with(&[]), guard(&[], &[]))
        .with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    let refused = |chord: Chord| {
        // Not even beside chords that are fine.
        let e = state.set_chords(vec![ctrl(letter('K')), chord]).unwrap_err();
        assert_eq!(e.kind, CommandErrorKind::InvalidValue, "{chord:?}");
    };
    // Backspace, Enter, Escape, Space, Delete, the numeric period and the period.
    for key in [0x08, 0x0D, 0x1B, 0x20, 0x2E, 0x6E, 0xBE] {
        for bits in 0..8 {
            refused(Chord { ctrl: bits & 1 != 0, shift: bits & 2 != 0, alt: bits & 4 != 0, key });
        }
    }
    for key in [letter('A'), letter('1'), 0x09, 0x25] {
        refused(Chord { ctrl: false, shift: false, alt: false, key });
        refused(Chord { ctrl: false, shift: true, alt: false, key });
    }
    refused(ctrl(0));
    refused(ctrl(0xFF));
    assert!(lock(&engine.chords).is_empty(), "nothing of a refused list is taken");
    assert!(state.chords.contains(&Chord { alt: true, ..ctrl(letter('B')) }), "the chords before stay");
    let many = |n: u16| (0..n).map(|i| Chord { shift: i % 2 == 1, ..ctrl(0x30 + i / 2) }).collect::<Vec<_>>();
    assert_eq!(state.set_chords(many(65)).unwrap_err().kind, CommandErrorKind::InvalidValue);
    state.set_chords(many(64)).unwrap();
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

/// Settings › Browser: the defaults, what reaches the engine, and the one value that is checked.
#[test]
fn settings_reach_the_next_environment() {
    let tmp = tempfile::tempdir().unwrap();
    let store = store_with(&["work1234"]);
    let engine = Arc::new(Counting::default());
    let state = BrowserState::with_guard(&paths(tmp.path()), Arc::clone(&store), guard(&[], &[]))
        .with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    let open = || {
        let engine = Arc::clone(&engine) as Arc<dyn BrowserEngine>;
        state.open(|| Ok(engine), Identity::Clean, blank()).unwrap();
    };
    open();
    // D4, C12: SmartScreen and Do Not Track off, no search engine, links in the system browser;
    // the runtime's component downloads on (the lead's default).
    let defaults = state.settings();
    assert_eq!(defaults, BrowserSettings::default());
    assert!(!defaults.smart_screen && !defaults.smart_screen_asked && !defaults.do_not_track);
    assert!(defaults.component_updates && defaults.search.is_empty() && !defaults.links_in_pane);
    assert_eq!(*lock(&engine.choices), [EngineChoices::default()]);
    let click = BrowserClick::clicked("test");
    let changed = BrowserSettings {
        smart_screen: true,
        smart_screen_asked: true,
        do_not_track: true,
        component_updates: false,
        search: "https://search.example/?q=%s".into(),
        links_in_pane: true,
    };
    state.set_settings(&click, &changed).unwrap();
    assert_eq!(state.settings(), changed);
    assert_eq!(state.typed("two words").unwrap().as_str(), "https://search.example/?q=two+words");
    open();
    assert_eq!(
        lock(&engine.choices).last(),
        Some(&EngineChoices { smart_screen: true, runtime_services: false, do_not_track: true })
    );
    for bad in ["http://search.example/?q=%s", "https://claude.ai/?q=%s", "nonsense"] {
        let refused =
            state.set_settings(&click, &BrowserSettings { search: bad.into(), ..changed.clone() }).unwrap_err();
        assert_eq!(refused.code.as_deref(), Some("searchAddress"), "{bad}");
    }
    assert_eq!(state.settings(), changed, "nothing of a refused change is kept");
    // Without one nothing is searched for, and a stored value that is not one counts as none.
    for stored in
        [serde_json::json!({ "search": "" }), serde_json::json!({ "search": "http://x/%s" }), serde_json::json!(7)]
    {
        store.setting_set("browser.settings", &stored).unwrap();
        assert!(state.typed("two words").is_err(), "{stored}");
        assert!(state.settings().component_updates, "{stored}");
    }
}

fn camera(url: &str, allow: bool) -> SiteRule {
    SiteRule { origin: SiteOrigin::of(&Url::parse(url).unwrap()).unwrap(), feature: SiteFeature::Camera, allow }
}

/// What a site may use is kept in the identity's own folder only, lives as long as its cookies,
/// and is gone with "Clear data"; "Delete identity" removes the folder (Accept).
#[test]
fn answers_and_data_stay_in_the_identitys_folder() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let store = store_with(&["work1234", "home1234"]);
    let start = || {
        let engine = Arc::new(Counting::default());
        let state = BrowserState::with_guard(&paths, Arc::clone(&store), guard(&[], &[]))
            .with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
        (state, engine)
    };
    let (work, home, clean) = (account("work1234"), account("home1234"), Identity::Clean);
    let click = BrowserClick::clicked("test");
    let dir = |i: &Identity| data::identity_dir(&paths.browser(), i).unwrap();
    let (state, engine) = start();
    for identity in [&work, &home, &clean] {
        let rule = camera(&format!("https://{}.example/", identity.key()), true);
        state.sites.remember(&click, identity, rule);
        state.store_sites(identity);
    }
    let stored: Vec<bool> = [&work, &home, &clean].iter().map(|i| dir(i).join("sites.json").exists()).collect();
    assert_eq!(stored, [true, true, false], "InPrivate keeps none");
    assert!(store.setting_get("browser.identity.acct-work1234").unwrap().is_none(), "nothing in the database");
    // Another run reads them back, per identity.
    let (again, _) = start();
    for identity in [&work, &home, &clean] {
        again.load_sites(identity);
    }
    assert_eq!(again.sites.list(&work), [camera("https://acct-work1234.example/", true)]);
    assert_eq!(again.sites.list(&home), [camera("https://acct-home1234.example/", true)]);
    assert!(again.sites.list(&clean).is_empty());
    // A file that was swapped for a link, or is too large, is not read.
    let (third, _) = start();
    std::fs::write(dir(&work).join("sites.json"), vec![b' '; 300 * 1024]).unwrap();
    third.load_sites(&work);
    assert!(third.sites.list(&work).is_empty());

    // Clear data: its browser ends, its data and answers go, the others' stay.
    let cookies = |i: &Identity| dir(i).join("EBWebView/WV2Profile_account/Network/Cookies");
    for identity in [&work, &home] {
        std::fs::create_dir_all(cookies(identity).parent().unwrap()).unwrap();
        std::fs::write(cookies(identity), b"x").unwrap();
    }
    let keep = IdentityPrefs { keep_data: true, keep_asked: true };
    state.set_prefs(&click, &work, keep).unwrap();
    state.set_prefs(&click, &home, keep).unwrap();
    state.clear(&click, &work, false).unwrap();
    assert_eq!(*lock(&engine.ended), std::slice::from_ref(&work));
    assert!(!cookies(&work).exists() && !dir(&work).join("sites.json").exists());
    assert!(cookies(&home).exists() && dir(&home).join("sites.json").exists());
    assert!(state.sites.list(&work).is_empty() && !state.sites.list(&home).is_empty());
    assert_eq!(state.prefs(&work), keep, "the choice stays");
    // Delete identity: its folder and its choices too.
    state.clear(&click, &home, true).unwrap();
    assert!(!dir(&home).exists());
    assert!(dir(&work).exists());
    assert_eq!(state.prefs(&home), IdentityPrefs::default());
    assert_eq!(*lock(&engine.ended), [work, home.clone()]);
    // Nothing there yet: deleting is not an error.
    state.clear(&click, &home, true).unwrap();
}

/// Not kept: the answers go with the cookies when the app exits and when it starts.
#[test]
fn answers_end_with_the_data_they_belong_to() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let store = store_with(&["kept1234", "gone1234"]);
    let state = BrowserState::with_guard(&paths, Arc::clone(&store), guard(&[], &[]));
    let click = BrowserClick::clicked("test");
    state.set_prefs(&click, &account("kept1234"), IdentityPrefs { keep_data: true, keep_asked: true }).unwrap();
    for id in ["kept1234", "gone1234"] {
        state.sites.remember(&click, &account(id), camera("https://x.example/", true));
        state.store_sites(&account(id));
    }
    state.sweep_once();
    let file = |id: &str| data::identity_dir(&paths.browser(), &account(id)).unwrap().join("sites.json");
    assert!(file("kept1234").exists() && !file("gone1234").exists());
}

struct NoFiles;
impl LocalFiles for NoFiles {
    fn read(&self, _path: &str) -> Option<LocalFile> {
        None
    }
}

/// "Load from the web": the page opens again with the named hosts, in an environment of its
/// own; off, it is offline again. Nothing else changes the hosts.
#[test]
fn a_local_page_gets_the_named_hosts_and_its_own_environment() {
    let tmp = tempfile::tempdir().unwrap();
    let engine = Arc::new(Counting::default());
    let state = BrowserState::with_guard(&paths(tmp.path()), store_with(&[]), guard(&[], &[]))
        .with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    let make = || Ok(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    let site = LocalSite::new(Arc::new(NoFiles)).unwrap();
    state.local_sites.insert(site.clone());
    let url = site.url("report.html").unwrap();
    let local = || TabContent::Local(site.clone(), url.clone());
    let first = state.open(make, Identity::LocalPages, local()).unwrap();
    let cdn = ["cdn.example".to_string()];

    let on = state.local_web(make, first.id, &cdn).unwrap();
    assert_eq!((&on.identity, &*on.web, on.url.as_str()), (&Identity::LocalWeb(1), &cdn[..], url.as_str()));
    assert_eq!(engine.tabs().unwrap(), std::slice::from_ref(&on), "the offline tab is gone");
    // More hosts: another environment, ended before it starts.
    let more = state.local_web(make, on.id, &["cdn.example".to_string(), "fonts.example".to_string()]).unwrap();
    assert_eq!((more.identity.clone(), more.web.len()), (Identity::LocalWeb(2), 2));
    assert_eq!(*lock(&engine.ended), [Identity::LocalWeb(1), Identity::LocalWeb(2)]);
    // Off.
    let off = state.local_web(make, more.id, &[]).unwrap();
    assert_eq!((&off.identity, off.web.len()), (&Identity::LocalPages, 0));

    // Never: this machine, the network, the app, the vendors, or a list that is not hosts.
    for bad in ["localhost", "127.0.0.1", "10.0.0.1", "router", "tauri.localhost", "claude.ai", "x.example:8080", ""] {
        let refused = state.local_web(make, off.id, &[bad.to_string()]).unwrap_err();
        assert!(refused.code.as_deref().unwrap().starts_with("blocked"), "{bad}: {refused:?}");
    }
    assert_eq!(engine.tabs().unwrap(), std::slice::from_ref(&off), "a refusal changes nothing");
    // Only a local page of this run.
    let web = state.open(make, Identity::Clean, blank()).unwrap();
    assert_eq!(state.local_web(make, web.id, &cdn).unwrap_err().code.as_deref(), Some("noTab"));
    assert_eq!(state.local_web(make, TabId(999), &cdn).unwrap_err().code.as_deref(), Some("noTab"));
    engine.close_tab(web.id).unwrap();
    // The organization's block on external pages covers it.
    state.policy.set_managed(ManagedBrowser { block_external: true, external_tools_off: false });
    assert_eq!(state.local_web(make, off.id, &cdn).unwrap_err().code.as_deref(), Some("blockedManaged"));
    state.policy.set_managed(ManagedBrowser::default());
    // Twelve tabs open: the page makes room for itself.
    engine.limit.store(1, Ordering::SeqCst);
    let on = state.local_web(make, off.id, &cdn).unwrap();
    assert_eq!(engine.tabs().unwrap(), [on]);
    // The slots go round.
    engine.limit.store(0, Ordering::SeqCst);
    for _ in 0..30 {
        let page = state.open(make, Identity::LocalPages, local()).unwrap();
        let on = state.local_web(make, page.id, &cdn).unwrap();
        assert!(on.identity.folder().is_some(), "{:?}", on.identity);
        engine.close_tab(on.id).unwrap();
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
    let (_, module) = all.iter().find(|(p, _)| p.ends_with("browser/mod.rs")).unwrap();
    let open = module.split("    fn open(").nth(1).unwrap().split("\n    }\n").next().unwrap();
    let (guard, engine) = (open.find("(self.guard)()").unwrap(), open.find("engine()?").unwrap());
    assert!(guard < engine, "the guard comes first");
    assert!(engine < open.find(".open_tab(").unwrap());
}

/// C12: the app makes one environment, the main window's, and the engine crate one kind, every
/// identity's. Each is made from the options of one function, and that function says that crash
/// reports are the app's own. (What WebView2 reads from them: window.rs, `live.rs`.)
#[test]
fn the_main_environment_and_every_identitys_have_the_crash_switch() {
    const MAKES: &str = "CreateCoreWebView2EnvironmentWithOptions(";
    const OPTIONS: &str = "CoreWebView2EnvironmentOptions::default()";
    const SWITCH: &str = ".set_is_custom_crash_reporting_enabled(";
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let in_window = ("window.rs", "pub(super) fn options() -> ICoreWebView2EnvironmentOptions {", "&options(),");
    let in_engine = (
        "windows/mod.rs",
        "fn environment_options(arguments: String, language: String) -> ICoreWebView2EnvironmentOptions {",
        "&options, &handler",
    );
    for (dir, (file, function, given)) in
        [(root.join("src"), in_window), (root.join("../../../crates/monolith-browser/src"), in_engine)]
    {
        let mut all = Vec::new();
        sources(&dir, &mut all);
        // live.rs is a test module in a file of its own: its needles are not calls.
        all.retain(|(p, _)| !p.ends_with("live.rs"));
        let files = |needle: &str| -> Vec<(bool, usize)> {
            let found = all.iter().map(|(p, t)| (p == &dir.join(file), t.matches(needle).count()));
            found.filter(|(_, n)| *n > 0).collect()
        };
        for needle in [MAKES, OPTIONS, SWITCH] {
            assert_eq!(files(needle), [(true, 1)], "{needle} once, in {file}");
        }
        let (_, text) = all.iter().find(|(p, _)| p == &dir.join(file)).unwrap();
        let body = text.split(function).nth(1).unwrap().split("options.into()").next().unwrap();
        assert!(body.contains(OPTIONS) && body.contains(&format!("{SWITCH}true)")), "{file}");
        let call = text.split(MAKES).nth(1).unwrap().split(';').next().unwrap();
        assert!(call.contains(given), "{file}: made from these options: {call}");
    }
    let mut all = Vec::new();
    sources(&root.join("../../../crates/monolith-browser/src/windows"), &mut all);
    let (_, engine) = all.into_iter().find(|(p, _)| p.ends_with("mod.rs")).unwrap();
    assert_eq!(engine.matches("let options = environment_options(").count(), 1);
    assert_eq!(engine.matches("environment_options(").count(), 2, "made in one place, used in one place");
}

/// A click is made in the command that bears its name, and nowhere else: nothing that is not
/// the user's click in the window can answer a page, change a choice or delete data (C11).
#[test]
fn clicks_are_made_by_their_own_commands() {
    let mut all = Vec::new();
    sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut all);
    let mut made: Vec<String> = Vec::new();
    for (path, text) in &all {
        for (at, _) in text.match_indices("BrowserClick::clicked(") {
            let name = text[at..].split('"').nth(1).unwrap().to_string();
            assert_eq!(path.parent().unwrap().file_name().unwrap(), "browser", "{name}");
            let before = &text[..at];
            let function = before.rsplit("fn ").next().unwrap().split('(').next().unwrap();
            assert_eq!(function, name, "{}", path.display());
            let start = before.rfind("pub async fn ").unwrap();
            assert!(text[..start].trim_end().ends_with("#[specta::specta]"), "{name} is a command");
            made.push(name);
        }
    }
    made.sort();
    assert_eq!(
        made,
        [
            "browser_answer",
            "browser_clear_data",
            "browser_delete_identity",
            "browser_local_web",
            "browser_set_prefs",
            "browser_set_settings",
            "browser_site_forget",
        ]
    );
}

/// The pane's page requests never reach the store, the log or an event with an address: logs
/// carry codes only.
#[test]
fn logs_carry_no_addresses() {
    let mut all = Vec::new();
    sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src/browser"), &mut all);
    sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../crates/monolith-browser/src"), &mut all);
    let mut seen = 0;
    for (path, text) in all.iter().filter(|(p, _)| !p.ends_with("live.rs")) {
        for (at, _) in text.match_indices("tracing::") {
            let call = text[at..].split(");").next().unwrap();
            seen += 1;
            for word in ["uri", "url", "title", "address", "origin", "host =", "hosts"] {
                assert!(!call.contains(word), "{}: {call}", path.display());
            }
        }
    }
    assert!(seen > 10, "{seen}");
}
