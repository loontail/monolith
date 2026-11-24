use std::collections::HashSet;
use std::ffi::OsString;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use monolith_adapter_claude::policy::PolicyConfig;
use monolith_browser::policy::{APP_HOSTS, RequestKind, TabScope, VENDOR_HOSTS};
use monolith_browser::{
    Answer, BlockReason, BrowserClick, EngineChoices, EngineResult, IdentityPrefs, LocalFile, LocalFiles, LocalSite,
    PromptId, SearchEngine, SiteFeature, SiteOrigin, SiteRule,
};
use monolith_core::{GitProfileId, Profile, ProviderId, Timestamp};
use monolith_store::StoreError;
use serde_json::json;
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
    /// What each tab opened with, and what open pages were given later.
    choices: Mutex<Vec<EngineChoices>>,
    given: Mutex<Vec<EngineChoices>>,
    ended: Mutex<Vec<Identity>>,
    /// Refuses every tab above this many (0: no limit).
    limit: AtomicU32,
    /// Does not answer.
    hangs: AtomicBool,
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
    fn window_minimized(&self, _minimized: bool) {}
    fn focus(&self, _tab: TabId) -> EngineResult<()> {
        Ok(())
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
    fn set_choices(&self, choices: EngineChoices) -> EngineResult<()> {
        if self.hangs.load(Ordering::SeqCst) {
            return Err(EngineError::Deadline);
        }
        lock(&self.given).push(choices);
        Ok(())
    }
    fn runs_with_other(&self, choices: EngineChoices) -> bool {
        lock(&self.choices).iter().any(|started| started.differs_while_running(choices))
    }
    fn stop_identity(&self, identity: &Identity, _grace: Duration) -> EngineResult<()> {
        if self.hangs.load(Ordering::SeqCst) {
            return Err(EngineError::Deadline);
        }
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

fn profile(id: &str) -> Identity {
    Identity::Git(GitProfileId::new(id))
}

/// Git profiles of a test; `None`: not known now.
struct Profiles(Mutex<Option<Vec<GitProfileId>>>);

impl Profiles {
    fn set(&self, ids: &[&str]) {
        *lock(&self.0) = Some(ids.iter().copied().map(GitProfileId::new).collect());
    }
}

impl BrowserProfiles for Profiles {
    fn list(&self) -> Result<Vec<GitProfileId>, StoreError> {
        lock(&self.0).clone().ok_or_else(|| StoreError::Invalid("the database is not open".into()))
    }
}

fn profiles(ids: &[&str]) -> Arc<Profiles> {
    let profiles = Profiles(Mutex::default());
    profiles.set(ids);
    Arc::new(profiles)
}

/// The pane without Git profiles.
fn plain_state(paths: &Paths, store: Arc<StoreHandle>, guard: StartGuard) -> BrowserState {
    BrowserState::with_guard(paths, store, Arc::new(NoProfiles), guard)
}

fn blank() -> TabContent {
    TabContent::Page(Url::parse("about:blank").unwrap())
}

fn paths(tmp: &Path) -> Paths {
    Paths { root: tmp.join("home") }
}

/// An AI account.
fn account(id: &str) -> Profile {
    Profile {
        id: ProfileId::new(id),
        provider_id: ProviderId::new("claude"),
        label: format!("Account {id}"),
        color: "#888888".into(),
        home_dir: None,
        env_allowlist: Vec::new(),
        identity_pin: None,
        policy_flags: Default::default(),
        created_at: Timestamp(0),
    }
}

fn store() -> Arc<StoreHandle> {
    store_with(&[])
}

/// A database with AI accounts.
fn store_with(accounts: &[&str]) -> Arc<StoreHandle> {
    let store = StoreHandle::sqlite_in_memory().unwrap();
    if let StoreHandle::Sqlite(db) = &store {
        for id in accounts {
            db.upsert_profile(&account(id)).unwrap();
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
        let state =
            plain_state(&paths(tmp.path()), store(), guard).with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
        let refused =
            state.open(|| panic!("{reason}: the engine was asked for"), Identity::Private, blank()).unwrap_err();
        assert_eq!(refused.code.as_deref(), Some("browserGuard"));
        assert_eq!(refused.kind, CommandErrorKind::Refused);
        assert!(refused.message.contains(reason), "{reason}: {}", refused.message);
        assert_eq!(engine.opened.load(Ordering::SeqCst), 0);
        assert!(!paths(tmp.path()).browser().join("private").exists(), "no folder either");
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
    let state = plain_state(&paths(tmp.path()), store(), counting);
    for n in 1..=3 {
        let engine = Arc::clone(&engine) as Arc<dyn BrowserEngine>;
        state.open(|| Ok(engine), Identity::Private, blank()).unwrap();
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

/// What an engine's folder holds; a wipe leaves the components, a removal nothing.
const COOKIES: &str = "EBWebView/WV2Profile_account/Network/Cookies";
const COMPONENT: &str = "EBWebView/WidevineCdm/latest";

fn fill(dir: &Path) {
    for file in [COOKIES, COMPONENT] {
        let path = dir.join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, b"x").unwrap();
    }
}

const KEEP: IdentityPrefs = IdentityPrefs { keep_data: true };

/// Accept: not kept, the data is cleared at exit and after a crash.
#[test]
fn data_is_kept_only_when_the_user_said_so() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let (store, known) = (store(), profiles(&["kept1234", "left1234"]));
    let start = || BrowserState::with_guard(&paths, Arc::clone(&store), known.clone(), guard(&[], &[]));
    let state = start();
    let click = BrowserClick::clicked("test");
    assert_eq!(state.prefs(&profile("kept1234")), IdentityPrefs::default(), "off by default (D4)");
    state.set_prefs(&click, &profile("kept1234"), KEEP).unwrap();
    // A profile that is gone keeps nothing, whatever was chosen.
    state.set_prefs(&click, &profile("gone1234"), KEEP).unwrap();
    // Nor does an InPrivate identity; it takes no choice, and one that is there has no effect.
    assert_eq!(state.set_prefs(&click, &Identity::Private, KEEP).unwrap_err().kind, CommandErrorKind::InvalidValue);
    assert_eq!(store.setting_keys("browser.").unwrap().len(), 2);
    store.setting_set("browser.identity.private", &json!({ "keepData": true })).unwrap();
    let retention = state.retention();
    for (identity, what) in [
        (profile("kept1234"), Retention::Keep),
        (profile("left1234"), Retention::Wipe),
        (profile("gone1234"), Retention::Remove),
        (profile("never123"), Retention::Remove),
        (Identity::Private, Retention::Wipe),
        (Identity::LocalPages, Retention::Wipe),
    ] {
        assert_eq!(retention(&identity), what, "{identity:?}");
    }

    // What a crash left, cleared by the start.
    let dir = |i: &Identity| data::identity_dir(&paths.browser(), i).unwrap();
    let all = [profile("kept1234"), profile("left1234"), profile("gone1234"), Identity::Private, Identity::LocalPages];
    let fill_all = || all.iter().for_each(|i| fill(&dir(i)));
    let left = |i: &&Identity| dir(i).join(COOKIES).exists();
    fill_all();
    state.sweep_once();
    assert_eq!(all.iter().filter(left).collect::<Vec<_>>(), [&profile("kept1234")]);
    assert!(dir(&profile("left1234")).join(COMPONENT).exists(), "its next start needs them");
    assert!(!dir(&profile("gone1234")).exists(), "nothing opens it again");
    // Once per run: a tab that opens later does not empty what is in use.
    fill_all();
    state.sweep_once();
    assert_eq!(all.iter().filter(left).count(), all.len());

    // At exit: those that ran. Kept ones get time to write, the others end at once.
    let engine = Arc::new(Counting::default());
    let state = start().with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    fill_all();
    *lock(&state.swept) = true;
    for i in [profile("kept1234"), profile("left1234"), profile("gone1234"), Identity::Private] {
        let engine = Arc::clone(&engine) as Arc<dyn BrowserEngine>;
        state.open(|| Ok(engine), i, blank()).unwrap();
    }
    state.shutdown();
    assert_eq!(*lock(&engine.given_time), [profile("kept1234")]);
    assert_eq!(lock(&engine.stopped_at_once).len(), 3);
    assert!(dir(&profile("kept1234")).join(COOKIES).exists());
    assert!(!dir(&profile("left1234")).join(COOKIES).exists() && !dir(&Identity::Private).join(COOKIES).exists());
    assert!(!dir(&profile("gone1234")).exists());
    // Quitting twice does no harm.
    state.shutdown();
}

/// What is not known is left alone: without the database, and while the Git profiles cannot be
/// listed. The InPrivate identities are never kept.
#[test]
fn what_is_not_known_is_left_alone() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let listed = || profiles(&["kept1234"]);
    let unknown = || Arc::new(Profiles(Mutex::default()));
    let no_profiles: Arc<dyn BrowserProfiles> = Arc::new(NoProfiles);
    for (store, known) in [
        (Arc::new(StoreHandle::memory(false)), listed() as Arc<dyn BrowserProfiles>),
        (Arc::new(StoreHandle::memory(true)), listed()),
        (store(), unknown()),
        (store(), no_profiles),
    ] {
        let state = BrowserState::with_guard(&paths, store, known, guard(&[], &[]));
        let retention = state.retention();
        assert_eq!(retention(&profile("kept1234")), Retention::Unknown);
        assert_eq!(retention(&profile("other123")), Retention::Unknown);
        assert_eq!(retention(&Identity::Private), Retention::Wipe);
    }
    // The pane still works, as Private.
    let state = BrowserState::with_guard(&paths, store(), unknown(), guard(&[], &[]));
    assert_eq!(state.identities(), [Identity::Private]);
    assert!(state.check(&Identity::Private).is_ok());
    assert_eq!(state.check(&profile("kept1234")).unwrap_err().kind, CommandErrorKind::Storage);
}

#[test]
fn only_private_and_listed_profiles_open() {
    let tmp = tempfile::tempdir().unwrap();
    let known = profiles(&["work1234", "home1234"]);
    let state = BrowserState::with_guard(&paths(tmp.path()), store(), known.clone(), guard(&[], &[]));
    assert!(state.check(&profile("work1234")).is_ok() && state.check(&Identity::Private).is_ok());
    for (identity, code) in [
        (Identity::LocalPages, None),
        (Identity::LocalWeb(1), None),
        (profile("none1234"), Some("gitProfileGone")),
        (profile("../x"), Some("gitProfileGone")),
    ] {
        assert_eq!(state.check(&identity).unwrap_err().code.as_deref(), code, "{identity:?}");
    }
    // As the list says now, in its order, then Private; what is open and kept is marked.
    state.set_prefs(&BrowserClick::clicked("test"), &profile("home1234"), KEEP).unwrap();
    let engine = Arc::new(Counting::default());
    let open = |i: Identity| state.open(|| Ok(Arc::clone(&engine) as Arc<dyn BrowserEngine>), i, blank()).unwrap();
    open(profile("work1234"));
    let views = state.identity_views(&engine.tabs().unwrap());
    let shown: Vec<_> = views.iter().map(|v| (v.identity.clone(), v.in_private, v.keep_data, v.running)).collect();
    assert_eq!(
        shown,
        [
            (profile("work1234"), false, false, true),
            (profile("home1234"), false, true, false),
            (Identity::Private, true, false, false)
        ]
    );
    known.set(&["home1234"]);
    assert_eq!(state.identities(), [profile("home1234"), Identity::Private]);
    assert_eq!(state.check(&profile("work1234")).unwrap_err().kind, CommandErrorKind::NotFound);
    known.set(&[]);
    assert_eq!(state.identities(), [Identity::Private]);
    // A build without Git profiles: Private only.
    let state = plain_state(&paths(tmp.path()), store(), guard(&[], &[]));
    assert_eq!(state.identities(), [Identity::Private]);
    assert!(state.check(&Identity::Private).is_ok() && state.check(&profile("work1234")).is_err());
}

/// A build without Git profiles on the data of one that has them: what a profile keeps, and what
/// it does not, is left to that one.
#[test]
fn a_build_without_profiles_leaves_their_folders_alone() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let store = store();
    store.setting_set("browser.identity.git-work1234", &json!({ "keepData": true })).unwrap();
    for name in ["git-work1234", "git-home1234", "private", "clean"] {
        fill(&paths.browser().join(name));
    }
    plain_state(&paths, Arc::clone(&store), guard(&[], &[])).sweep_once();
    let there = |name: &str| paths.browser().join(name).join(COOKIES).exists();
    assert!(there("git-work1234") && there("git-home1234"));
    assert!(!there("private") && !there("clean"), "these never stay");
    assert_eq!(store.setting_keys("browser.identity.").unwrap(), ["browser.identity.git-work1234"]);
}

/// Accept: removing a Git profile ends its browser and removes its folder and its choice, and
/// only its own.
#[test]
fn a_removed_profile_takes_its_folder_along() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let (store, known) = (store(), profiles(&["work1234", "home1234"]));
    let engine = Arc::new(Counting::default());
    let state = BrowserState::with_guard(&paths, Arc::clone(&store), known.clone(), guard(&[], &[]))
        .with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    let click = BrowserClick::clicked("test");
    let (work, home) = (profile("work1234"), profile("home1234"));
    let dir = |i: &Identity| data::identity_dir(&paths.browser(), i).unwrap();
    for identity in [&work, &home, &work] {
        fill(&dir(identity));
        state.set_prefs(&click, identity, KEEP).unwrap();
        state.sites.remember(&click, identity, camera("https://x.example/", true));
        state.store_sites(identity);
        let engine = Arc::clone(&engine) as Arc<dyn BrowserEngine>;
        state.open(|| Ok(engine), identity.clone(), blank()).unwrap();
    }
    let id = |identity: &Identity| identity.git().unwrap().clone();
    assert_eq!((state.tabs_of(&id(&work)), state.tabs_of(&id(&home))), (2, 1));
    known.set(&["home1234"]);
    state.retire(&id(&work)).unwrap();
    assert_eq!(*lock(&engine.ended), std::slice::from_ref(&work));
    assert_eq!((state.tabs_of(&id(&work)), state.tabs_of(&id(&home))), (0, 1));
    assert!(!dir(&work).exists(), "the components too");
    assert!(state.sites.list(&work).is_empty());
    assert_eq!(store.setting_keys("browser.identity.").unwrap(), ["browser.identity.git-home1234"]);
    assert!(dir(&home).join(COOKIES).exists() && !state.sites.list(&home).is_empty());
    // Nothing there (any more), or no folder name: nothing to do.
    state.retire(&id(&work)).unwrap();
    state.retire(&GitProfileId::new("../x")).unwrap();
    // Its browser does not answer: the rest still goes, and the caller hears of it. Without one
    // running there is none to end.
    fill(&dir(&home));
    engine.hangs.store(true, Ordering::SeqCst);
    let refused = state.retire(&id(&home)).unwrap_err();
    assert_eq!(refused.code.as_deref(), Some("browserTimeout"));
    assert!(!dir(&home).exists() && store.setting_keys("browser.identity.").unwrap().is_empty());
    let idle = BrowserState::with_guard(&paths, store, known, guard(&[], &[]));
    fill(&dir(&home));
    assert_eq!(idle.tabs_of(&id(&home)), 0);
    idle.retire(&id(&home)).unwrap();
    assert!(!dir(&home).exists());
}

/// Something still holds a file of a removed profile: that is said, and the next start removes
/// the folder, because the profile is not listed then either.
#[cfg(windows)]
#[test]
fn what_a_removed_profile_leaves_goes_with_the_next_start() {
    use std::os::windows::fs::OpenOptionsExt;
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let (store, known) = (store(), profiles(&["work1234"]));
    let start = || BrowserState::with_guard(&paths, Arc::clone(&store), known.clone(), guard(&[], &[]));
    let state = start();
    state.set_prefs(&BrowserClick::clicked("test"), &profile("work1234"), KEEP).unwrap();
    let dir = data::identity_dir(&paths.browser(), &profile("work1234")).unwrap();
    fill(&dir);
    let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(dir.join(COOKIES)).unwrap();
    known.set(&[]);
    let refused = state.retire(&GitProfileId::new("work1234")).unwrap_err();
    assert_eq!(refused.code.as_deref(), Some("browserNotCleared"));
    assert!(dir.join(COOKIES).exists());
    drop(held);
    start().sweep_once();
    assert!(!dir.exists());
}

/// The old identities of a test's data folder: one per AI account, and the clean one.
fn old_identities(paths: &Paths, store: &StoreHandle) {
    for name in ["clean", "acct-kept1234", "acct-left1234", "acct-asked123", "acct-gone1234", "acct-else1234"] {
        fill(&paths.browser().join(name));
    }
    let key = |name: &str| format!("browser.identity.{name}");
    let prefs = |keep: bool| json!({ "keepData": keep, "keepAsked": true });
    store.setting_set(&key("clean"), &prefs(false)).unwrap();
    store.setting_set(&key("acct-kept1234"), &prefs(true)).unwrap();
    store.setting_set(&key("acct-asked123"), &prefs(false)).unwrap();
    // A removed account's, kept; a row that is no choice; rows without a folder.
    store.setting_set(&key("acct-gone1234"), &prefs(true)).unwrap();
    store.setting_set(&key("acct-else1234"), &json!(7)).unwrap();
    store.setting_set(&key("acct-none1234"), &prefs(true)).unwrap();
    store.setting_set(&key("acct-NONE"), &prefs(true)).unwrap();
    store.setting_set("profile.state.gone1234", &json!({ "removedAt": 1 })).unwrap();
    store.setting_set(&key("git-work1234"), &prefs(true)).unwrap();
}

/// Accept: at the first start the clean identity and what was not kept of an account are gone,
/// with their choices; what was kept is listed, opens nothing, and waits for the user.
#[test]
fn what_earlier_versions_left_is_cleared_up_at_the_start() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let store = store_with(&["else1234", "gone1234", "kept1234", "left1234"]);
    let known = profiles(&["work1234"]);
    old_identities(&paths, &store);
    fill(&paths.browser().join("git-work1234"));
    let start = || BrowserState::with_guard(&paths, Arc::clone(&store), known.clone(), guard(&[], &[]));
    let state = start();
    // Listed before the sweep as after it.
    let listed = [
        LegacyIdentity { account: ProfileId::new("kept1234"), label: Some("Account kept1234".into()) },
        LegacyIdentity { account: ProfileId::new("gone1234"), label: None },
    ];
    for _ in 0..2 {
        assert_eq!(state.legacy(), listed);
        state.sweep_once();
    }
    let mut folders: Vec<String> = std::fs::read_dir(paths.browser())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    folders.sort();
    assert_eq!(folders, ["acct-gone1234", "acct-kept1234", "git-work1234"]);
    assert!(paths.browser().join("acct-kept1234").join(COOKIES).exists());
    assert_eq!(
        store.setting_keys("browser.identity.").unwrap(),
        ["browser.identity.acct-gone1234", "browser.identity.acct-kept1234", "browser.identity.git-work1234"]
    );
    // It is not an identity: it is not offered, and nothing can name it.
    assert_eq!(state.identities(), [profile("work1234"), Identity::Private]);
    for id in ["kept1234", "acct-kept1234"] {
        assert_eq!(state.check(&profile(id)).unwrap_err().code.as_deref(), Some("gitProfileGone"));
    }
    // The next starts change nothing, however often.
    start().sweep_once();
    assert_eq!(start().legacy(), listed);
    // The user turned it off meanwhile (no row): it goes.
    store.setting_delete("browser.identity.acct-gone1234").unwrap();
    start().sweep_once();
    assert_eq!(start().legacy(), listed[..1]);
    assert!(!paths.browser().join("acct-gone1234").exists());
}

/// Without the database nobody knows what was kept: only the clean identity goes.
#[test]
fn without_the_database_old_identities_are_left_alone() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let store = Arc::new(StoreHandle::memory(true));
    old_identities(&paths, &store);
    let rows = store.setting_keys("").unwrap();
    let state = BrowserState::with_guard(&paths, Arc::clone(&store), profiles(&["work1234"]), guard(&[], &[]));
    state.sweep_once();
    assert!(!paths.browser().join("clean").exists());
    for name in ["acct-kept1234", "acct-left1234", "acct-asked123", "acct-gone1234", "acct-else1234"] {
        assert!(paths.browser().join(name).join(COOKIES).exists(), "{name}");
    }
    assert_eq!(store.setting_keys("").unwrap(), rows);
    assert!(state.legacy().is_empty(), "nothing to decide about now");
    let (click, kept) = (BrowserClick::clicked("test"), ProfileId::new("kept1234"));
    assert_eq!(state.delete_legacy(&click, &kept).unwrap_err().code.as_deref(), Some("noLegacy"));
    let refused = state.move_legacy(&click, &kept, &GitProfileId::new("work1234")).unwrap_err();
    assert_eq!(refused.code.as_deref(), Some("noLegacy"));
    assert!(paths.browser().join("acct-kept1234").join(COOKIES).exists());
}

/// Accept: the user's click moves what was kept to a Git profile, whole; never over sign-ins the
/// profile keeps.
#[test]
fn an_old_identity_moves_to_a_profile_on_a_click() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let store = store_with(&["kept1234", "left1234", "gone1234"]);
    let known = profiles(&["work1234", "home1234"]);
    old_identities(&paths, &store);
    let old = paths.browser().join("acct-kept1234");
    std::fs::write(old.join("sites.json"), r#"[{"origin":"https://kept.example","feature":"camera","allow":true}]"#)
        .unwrap();
    let engine = Arc::new(Counting::default());
    let state = BrowserState::with_guard(&paths, Arc::clone(&store), known, guard(&[], &[]))
        .with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    let click = BrowserClick::clicked("test");
    let dir = |i: &Identity| data::identity_dir(&paths.browser(), i).unwrap();
    let go = |account: &str, to: &str| {
        state.move_legacy(&click, &ProfileId::new(account), &GitProfileId::new(to)).map_err(|e| e.code.unwrap())
    };
    let (work, home) = (profile("work1234"), profile("home1234"));

    // The profile keeps sign-ins of its own (the row is of `old_identities`): refused, untouched.
    fill(&dir(&work));
    assert_eq!(go("kept1234", "work1234"), Err("identityHasData".into()));
    assert!(dir(&work).join(COOKIES).exists() && old.join(COOKIES).exists());
    assert!(lock(&engine.ended).is_empty(), "no page closed");
    // No such profile, account or folder; one that was not kept; a name that is no id.
    assert_eq!(go("kept1234", "none1234"), Err("gitProfileGone".into()));
    for account in ["left1234", "asked123", "none1234", "", "..", "kept1234/..", "KEPT1234"] {
        assert_eq!(go(account, "home1234"), Err("noLegacy".into()), "{account:?}");
    }

    // Not kept: what the profile has goes, its pages close, and it stays signed in from now on.
    fill(&dir(&home));
    std::fs::write(dir(&home).join("own.txt"), b"x").unwrap();
    state.sites.remember(&click, &home, camera("https://own.example/", true));
    state.store_sites(&home);
    let opened = Arc::clone(&engine) as Arc<dyn BrowserEngine>;
    state.open(|| Ok(opened), home.clone(), blank()).unwrap();
    assert_eq!(go("kept1234", "home1234"), Ok(()));
    assert_eq!(*lock(&engine.ended), std::slice::from_ref(&home));
    assert!(!old.exists() && dir(&home).join(COOKIES).exists() && !dir(&home).join("own.txt").exists());
    assert_eq!(state.prefs(&home), KEEP);
    assert_eq!(state.retention()(&home), Retention::Keep);
    assert!(store.setting_get("browser.identity.acct-kept1234").unwrap().is_none());
    state.load_sites(&home);
    assert_eq!(state.sites.list(&home), [camera("https://kept.example/", true)], "its answers, not the old ones");
    assert_eq!(state.legacy(), [LegacyIdentity { account: ProfileId::new("gone1234"), label: None }]);
    // Gone: not twice, and not onto what is kept now.
    assert_eq!(go("kept1234", "home1234"), Err("noLegacy".into()));
    assert_eq!(go("gone1234", "home1234"), Err("identityHasData".into()));
    // A kept profile without data takes a removed account's too: cleared, only the components
    // are left.
    state.clear(&click, &work).unwrap();
    assert!(dir(&work).join(COMPONENT).exists());
    assert_eq!(go("gone1234", "work1234"), Ok(()));
    assert!(dir(&work).join(COOKIES).exists() && state.legacy().is_empty());
}

/// A move that cannot happen now changes nothing: the old identity stays as it is, and the
/// profile keeps what the user chose for it.
#[cfg(windows)]
#[test]
fn a_move_that_fails_changes_nothing() {
    use std::os::windows::fs::OpenOptionsExt;
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let store = store_with(&["kept1234"]);
    old_identities(&paths, &store);
    let state = BrowserState::with_guard(&paths, Arc::clone(&store), profiles(&["home1234"]), guard(&[], &[]));
    state.sweep_once();
    let click = BrowserClick::clicked("test");
    let old = paths.browser().join("acct-kept1234").join(COOKIES);
    let go = || state.move_legacy(&click, &ProfileId::new("kept1234"), &GitProfileId::new("home1234"));
    let listed = state.legacy();
    assert_eq!(listed.len(), 2);
    let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(&old).unwrap();
    assert_eq!(go().unwrap_err().code.as_deref(), Some("browserFolderInUse"));
    assert_eq!(state.prefs(&profile("home1234")), IdentityPrefs::default());
    assert_eq!(state.legacy(), listed);
    drop(held);
    go().unwrap();
    assert!(!old.exists());
}

#[test]
fn an_old_identity_is_deleted_on_a_click() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let store = store_with(&["kept1234"]);
    old_identities(&paths, &store);
    let state = BrowserState::with_guard(&paths, Arc::clone(&store), profiles(&[]), guard(&[], &[]));
    let click = BrowserClick::clicked("test");
    let go = |account: &str| state.delete_legacy(&click, &ProfileId::new(account)).map_err(|e| e.code.unwrap());
    for account in ["left1234", "none1234", "", "..", "kept1234/.."] {
        assert_eq!(go(account), Err("noLegacy".into()), "{account:?}");
    }
    assert_eq!(go("kept1234"), Ok(()));
    assert!(!paths.browser().join("acct-kept1234").exists(), "the components too");
    assert!(store.setting_get("browser.identity.acct-kept1234").unwrap().is_none());
    assert_eq!(state.legacy().len(), 1, "the other one stays");
    assert_eq!(go("kept1234"), Err("noLegacy".into()));
}

/// Something holds a file: it is not kept any more, so the next start deletes the rest.
#[cfg(windows)]
#[test]
fn what_is_left_of_a_deleted_old_identity_goes_with_the_next_start() {
    use std::os::windows::fs::OpenOptionsExt;
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let store = store_with(&["kept1234"]);
    old_identities(&paths, &store);
    let start = || BrowserState::with_guard(&paths, Arc::clone(&store), profiles(&[]), guard(&[], &[]));
    let old = paths.browser().join("acct-kept1234");
    let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(old.join(COOKIES)).unwrap();
    let refused = start().delete_legacy(&BrowserClick::clicked("test"), &ProfileId::new("kept1234")).unwrap_err();
    assert_eq!(refused.code.as_deref(), Some("browserNotCleared"));
    assert_eq!(start().legacy().len(), 1, "it is not listed any more");
    drop(held);
    start().sweep_once();
    assert!(!old.exists());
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

/// Settings › Browser: the defaults, and what reaches the engine, now and at the next start.
#[test]
fn settings_reach_the_engine() {
    let tmp = tempfile::tempdir().unwrap();
    let store = store();
    let engine = Arc::new(Counting::default());
    let state = plain_state(&paths(tmp.path()), Arc::clone(&store), guard(&[], &[]));
    // D4, C12, L14: SmartScreen off, no search engine before the user picks one; the runtime's
    // component downloads on (the lead's default).
    let defaults = BrowserSettings { smart_screen: false, component_updates: true, search: SearchEngine::Ask };
    assert_eq!((state.settings(), BrowserSettings::default()), (defaults.clone(), defaults));
    let click = BrowserClick::clicked("test");
    // Before the engine runs there is nothing to tell.
    state.set_settings(&click, &BrowserSettings::default()).unwrap();
    let state = state.with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    let open = || {
        let engine = Arc::clone(&engine) as Arc<dyn BrowserEngine>;
        state.open(|| Ok(engine), Identity::Private, blank()).unwrap();
    };
    open();
    assert_eq!(*lock(&engine.choices), [EngineChoices::default()]);
    assert!(state.typed("two words").is_err(), "nothing is sent before a choice");
    let changed = BrowserSettings { smart_screen: true, component_updates: false, search: SearchEngine::DuckDuckGo };
    state.set_settings(&click, &changed).unwrap();
    assert_eq!(state.settings(), changed);
    assert_eq!(state.typed("two words").unwrap().as_str(), "https://duckduckgo.com/?q=two+words");
    let choices = EngineChoices { smart_screen: true, runtime_services: false };
    assert_eq!(*lock(&engine.given), [choices], "the open pages hear of it");
    open();
    assert_eq!(lock(&engine.choices).last(), Some(&choices), "the next environment starts with it");
    // An engine that does not answer keeps nothing of a change that was stored.
    engine.hangs.store(true, Ordering::SeqCst);
    state.set_settings(&click, &BrowserSettings::default()).unwrap();
    assert_eq!(state.settings(), BrowserSettings::default());
    // Only an engine of the list, by its name.
    assert_eq!(
        serde_json::to_value(&changed).unwrap(),
        json!({ "smartScreen": true, "componentUpdates": false, "search": "duckduckgo" })
    );
    for bad in ["https://search.example/?q=%s", "", "DuckDuckGo"] {
        assert!(serde_json::from_value::<BrowserSettings>(json!({ "search": bad })).is_err(), "{bad:?}");
    }
}

/// Settings of earlier versions: their search address becomes the engine it belongs to (any
/// other address asks), what is gone is left out, and the rest stays as the user chose.
#[test]
fn settings_of_earlier_versions_are_read_and_rewritten() {
    let tmp = tempfile::tempdir().unwrap();
    let old = |search: &str| {
        json!({
            "smartScreen": true, "smartScreenAsked": true, "doNotTrack": true,
            "componentUpdates": false, "search": search, "linksInPane": true
        })
    };
    for (search, engine) in [
        ("", SearchEngine::Ask),
        ("https://duckduckgo.com/?q=%s", SearchEngine::DuckDuckGo),
        ("https://www.google.com/search?q=%s", SearchEngine::Google),
        ("https://www.bing.com/search?q=%s", SearchEngine::Bing),
        ("https://search.example/?q=%s", SearchEngine::Ask),
        ("http://x/%s", SearchEngine::Ask),
    ] {
        let store = store();
        store.setting_set("browser.settings", &old(search)).unwrap();
        let state = plain_state(&paths(tmp.path()), Arc::clone(&store), guard(&[], &[]));
        let now = BrowserSettings { smart_screen: true, component_updates: false, search: engine };
        assert_eq!(state.settings(), now, "before the start's clean-up: {search:?}");
        state.sweep_once();
        assert_eq!(state.settings(), now, "{search:?}");
        assert_eq!(store.setting_get("browser.settings").unwrap(), Some(serde_json::to_value(&now).unwrap()));
    }
    // What is no setting counts as none, a field alone, and a later version's is left as it is.
    for (stored, search) in [
        (json!(7), SearchEngine::Ask),
        (json!({ "search": 7 }), SearchEngine::Ask),
        (json!({}), SearchEngine::Ask),
        (json!({ "search": "bing" }), SearchEngine::Bing),
        (json!({ "search": "later", "more": 1 }), SearchEngine::Ask),
    ] {
        let store = store();
        store.setting_set("browser.settings", &stored).unwrap();
        let state = plain_state(&paths(tmp.path()), Arc::clone(&store), guard(&[], &[]));
        state.sweep_once();
        assert_eq!(state.settings(), BrowserSettings { search, ..BrowserSettings::default() }, "{stored}");
        assert_eq!(store.setting_get("browser.settings").unwrap(), Some(stored));
    }
    let none = plain_state(&paths(tmp.path()), store(), guard(&[], &[]));
    none.sweep_once();
    assert_eq!(none.store.setting_get("browser.settings").unwrap(), None, "nothing is written for nothing");
}

fn camera(url: &str, allow: bool) -> SiteRule {
    SiteRule { origin: SiteOrigin::of(&Url::parse(url).unwrap()).unwrap(), feature: SiteFeature::Camera, allow }
}

/// What a site may use is kept in the identity's own folder only, lives as long as its cookies,
/// and is gone with "Clear data".
#[test]
fn answers_and_data_stay_in_the_identitys_folder() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let store = store();
    let start = || {
        let engine = Arc::new(Counting::default());
        let known = profiles(&["work1234", "home1234"]);
        let state = BrowserState::with_guard(&paths, Arc::clone(&store), known, guard(&[], &[]))
            .with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
        (state, engine)
    };
    let (work, home, private) = (profile("work1234"), profile("home1234"), Identity::Private);
    let click = BrowserClick::clicked("test");
    let dir = |i: &Identity| data::identity_dir(&paths.browser(), i).unwrap();
    let (state, engine) = start();
    for identity in [&work, &home, &private] {
        let rule = camera(&format!("https://{}.example/", identity.key()), true);
        state.sites.remember(&click, identity, rule);
        state.store_sites(identity);
    }
    let stored: Vec<bool> = [&work, &home, &private].iter().map(|i| dir(i).join("sites.json").exists()).collect();
    assert_eq!(stored, [true, true, false], "InPrivate keeps none");
    assert!(store.setting_get("browser.identity.git-work1234").unwrap().is_none(), "nothing in the database");
    // Another run reads them back, per identity.
    let (again, _) = start();
    for identity in [&work, &home, &private] {
        again.load_sites(identity);
    }
    assert_eq!(again.sites.list(&work), [camera("https://git-work1234.example/", true)]);
    assert_eq!(again.sites.list(&home), [camera("https://git-home1234.example/", true)]);
    assert!(again.sites.list(&private).is_empty());
    // A file that was swapped for a link, or is too large, is not read.
    let (third, _) = start();
    std::fs::write(dir(&work).join("sites.json"), vec![b' '; 300 * 1024]).unwrap();
    third.load_sites(&work);
    assert!(third.sites.list(&work).is_empty());

    // Clear data: its browser ends, its data and answers go, the others' stay.
    for identity in [&work, &home] {
        fill(&dir(identity));
        state.set_prefs(&click, identity, KEEP).unwrap();
    }
    state.clear(&click, &work).unwrap();
    assert_eq!(*lock(&engine.ended), std::slice::from_ref(&work));
    assert!(!dir(&work).join(COOKIES).exists() && !dir(&work).join("sites.json").exists());
    assert!(dir(&home).join(COOKIES).exists() && dir(&home).join("sites.json").exists());
    assert!(state.sites.list(&work).is_empty() && !state.sites.list(&home).is_empty());
    assert_eq!(state.prefs(&work), KEEP, "the choice stays");
    // Private: what this run knows of its sites goes with its pages.
    state.clear(&click, &private).unwrap();
    assert!(state.sites.list(&private).is_empty());
    assert_eq!(*lock(&engine.ended), [work, private]);
    // Nothing there yet: clearing is not an error; its browser must have ended first.
    state.clear(&click, &home).unwrap();
    state.clear(&click, &home).unwrap();
    fill(&dir(&home));
    engine.hangs.store(true, Ordering::SeqCst);
    assert_eq!(state.clear(&click, &home).unwrap_err().code.as_deref(), Some("browserTimeout"));
    assert!(dir(&home).join(COOKIES).exists());
}

/// Not kept: the answers go with the cookies when the app exits and when it starts.
#[test]
fn answers_end_with_the_data_they_belong_to() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let known = profiles(&["kept1234", "left1234"]);
    let state = BrowserState::with_guard(&paths, store(), known, guard(&[], &[]));
    let click = BrowserClick::clicked("test");
    state.set_prefs(&click, &profile("kept1234"), KEEP).unwrap();
    for id in ["kept1234", "left1234"] {
        state.sites.remember(&click, &profile(id), camera("https://x.example/", true));
        state.store_sites(&profile(id));
    }
    state.sweep_once();
    let file = |id: &str| data::identity_dir(&paths.browser(), &profile(id)).unwrap().join("sites.json");
    assert!(file("kept1234").exists() && !file("left1234").exists());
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
    let state = plain_state(&paths(tmp.path()), store(), guard(&[], &[]))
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
    let web = state.open(make, Identity::Private, blank()).unwrap();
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
            "browser_legacy_delete",
            "browser_legacy_move",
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
