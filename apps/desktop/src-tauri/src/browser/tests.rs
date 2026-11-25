use std::collections::HashSet;
use std::ffi::OsString;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use monolith_adapter_claude::policy::PolicyConfig;
use monolith_browser::policy::{APP_HOSTS, RequestKind, TabScope, VENDOR_HOSTS};
use monolith_browser::{
    Answer, BlockReason, BrowserClick, EngineChoices, EngineResult, FindRequest, IdentityPrefs, LocalFile, LocalFiles,
    LocalSite, PromptId, SearchEngine, SiteFeature, SiteOrigin, SiteRule,
};
use monolith_core::GitProfileId;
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
    chords: Mutex<Vec<Chord>>,
    schemes: Mutex<Vec<ColorScheme>>,
    /// Every `window_minimized` (the pages are off).
    away: Mutex<Vec<bool>>,
    /// Refuses every tab above this many (0: no limit).
    limit: AtomicU32,
    /// Does not answer.
    hangs: AtomicBool,
    /// Has ended: the app quits.
    quits: AtomicBool,
    /// Happens while its processes end.
    at_shutdown: Mutex<Option<Box<dyn FnOnce() + Send>>>,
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
            zoom: 100,
            ready: true,
            document: 1,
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
    fn place(&self, _rect: Option<PixelRect>, _active: Option<TabId>, _holes: &[PixelHole]) -> EngineResult<()> {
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
    fn find(&self, _tab: TabId, _request: FindRequest) -> EngineResult<()> {
        Ok(())
    }
    fn zoom(&self, _tab: TabId, percent: u16) -> EngineResult<u16> {
        Ok(percent)
    }
    fn set_color_scheme(&self, scheme: ColorScheme) {
        lock(&self.schemes).push(scheme);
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
        if self.quits.load(Ordering::SeqCst) {
            return Err(EngineError::Stopped);
        }
        if self.hangs.load(Ordering::SeqCst) {
            return Err(EngineError::Deadline);
        }
        lock(&self.tabs).retain(|t| &t.identity != identity);
        lock(&self.ended).push(identity.clone());
        Ok(())
    }
    fn shutdown(&self, grace_for: &dyn Fn(&Identity) -> Duration) {
        for i in lock(&self.started).iter() {
            let list = if grace_for(i).is_zero() { &self.stopped_at_once } else { &self.given_time };
            lock(list).push(i.clone());
        }
        let meanwhile = lock(&self.at_shutdown).take();
        if let Some(meanwhile) = meanwhile {
            meanwhile();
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

fn store() -> Arc<StoreHandle> {
    Arc::new(StoreHandle::sqlite_in_memory().unwrap())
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
const COOKIES: &str = "EBWebView/WV2Profile_git/Network/Cookies";
const COMPONENT: &str = "EBWebView/WidevineCdm/latest";

fn fill(dir: &Path) {
    for file in [COOKIES, COMPONENT] {
        let path = dir.join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, b"x").unwrap();
    }
}

const KEEP: IdentityPrefs = IdentityPrefs { keep_data: true };

/// What holds a file is hardly waited for.
#[cfg(windows)]
const BRIEF: Waits = Waits { clear: Duration::from_millis(150), exit: Duration::from_millis(150) };

/// Holds a file: until it is dropped nobody else may delete it. (Reading it is fine.)
#[cfg(windows)]
fn hold(file: &Path) -> std::fs::File {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_SHARE_READ: u32 = 1;
    std::fs::OpenOptions::new().read(true).share_mode(FILE_SHARE_READ).open(file).unwrap()
}

#[cfg(windows)]
fn code(refused: Result<(), CommandError>) -> Result<(), String> {
    refused.map_err(|e| e.code.unwrap_or_else(|| format!("{:?}", e.kind)))
}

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
    // A profile that is gone takes no choice and keeps nothing, whatever was chosen.
    let refused = state.set_prefs(&click, &profile("gone1234"), KEEP).unwrap_err();
    assert_eq!(refused.code.as_deref(), Some("gitProfileGone"));
    // Nor does an InPrivate identity, or a local page's.
    for identity in [Identity::Private, Identity::LocalPages, Identity::LocalWeb(1)] {
        assert_eq!(state.set_prefs(&click, &identity, KEEP).unwrap_err().kind, CommandErrorKind::InvalidValue);
    }
    for key in ["browser.identity.gone1234", "browser.identity.private", "browser.identity.local"] {
        assert_eq!(store.setting_get(key).unwrap(), None, "{key}");
    }
    for key in ["browser.identity.git-gone1234", "browser.identity.private"] {
        store.setting_set(key, &json!({ "keepData": true })).unwrap();
    }
    assert_eq!(state.prefs(&profile("gone1234")), KEEP);
    // What is no choice keeps nothing.
    store.setting_set("browser.identity.git-left1234", &json!(7)).unwrap();
    assert_eq!(state.prefs(&profile("left1234")), IdentityPrefs::default());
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

    // At exit: every folder there is. Of those that ran, kept ones get time to write, the others
    // end at once.
    let engine = Arc::new(Counting::default());
    let state = start().with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    fill_all();
    *lock(&state.swept) = true;
    known.set(&["kept1234", "left1234", "gone1234"]);
    for i in [profile("kept1234"), profile("left1234"), profile("gone1234"), Identity::Private] {
        let engine = Arc::clone(&engine) as Arc<dyn BrowserEngine>;
        state.open(|| Ok(engine), i, blank()).unwrap();
    }
    known.set(&["kept1234", "left1234"]);
    state.shutdown();
    assert_eq!(*lock(&engine.given_time), [profile("kept1234")]);
    assert_eq!(lock(&engine.stopped_at_once).len(), 3);
    assert!(dir(&profile("kept1234")).join(COOKIES).exists());
    assert!(!dir(&profile("left1234")).join(COOKIES).exists() && !dir(&Identity::Private).join(COOKIES).exists());
    assert!(!dir(&profile("gone1234")).exists());
    assert!(!dir(&Identity::LocalPages).join(COOKIES).exists(), "it was not opened in this run");
    // Quitting twice does no harm.
    state.shutdown();
}

/// The tray (ADR 0027): the pages are off while the window is minimized or hidden, and on again only
/// when it is neither.
#[test]
fn the_pages_are_off_while_the_window_is_minimized_or_in_the_tray() {
    let tmp = tempfile::tempdir().unwrap();
    let engine = Arc::new(Counting::default());
    let state = plain_state(&paths(tmp.path()), store(), guard(&[], &[]));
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

/// The user stops keeping a profile that is not opened in this run: the exit deletes its data all
/// the same, also when no page was opened at all. What is kept, or not known, stays.
#[test]
fn the_exit_looks_after_what_was_not_opened() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let click = BrowserClick::clicked("test");
    let (work, home) = (profile("work1234"), profile("home1234"));
    let dir = |i: &Identity| data::identity_dir(&paths.browser(), i).unwrap();
    let signed_in = |i: &Identity| dir(i).join(COOKIES).exists();
    for with_engine in [false, true] {
        let (store, known) = (store(), profiles(&["work1234", "home1234"]));
        let start = |known: Arc<dyn BrowserProfiles>| {
            let state = BrowserState::with_guard(&paths, Arc::clone(&store), known, guard(&[], &[]));
            if with_engine { state.with_engine(Arc::new(Counting::default())) } else { state }
        };
        let state = start(known.clone());
        for identity in [&work, &home] {
            fill(&dir(identity));
            state.set_prefs(&click, identity, KEEP).unwrap();
        }
        state.sweep_once();
        state.set_prefs(&click, &work, IdentityPrefs::default()).unwrap();
        assert!(signed_in(&work) && signed_in(&home), "until the exit");
        // Which profiles there are is not known now: nothing is deleted.
        start(Arc::new(Profiles(Mutex::default()))).shutdown();
        assert!(signed_in(&work) && signed_in(&home));
        state.shutdown();
        assert!(!signed_in(&work) && signed_in(&home));
        assert!(dir(&work).join(COMPONENT).exists());
        // Without a folder of the pane's there is nothing to do, and none is made.
        std::fs::remove_dir_all(paths.browser()).unwrap();
        state.shutdown();
        assert!(!paths.browser().exists());
    }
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
    let shown = || -> Vec<_> {
        let views = state.identity_views(&engine.tabs().unwrap());
        views.iter().map(|v| (v.identity.clone(), v.in_private, v.keep_data, v.running)).collect()
    };
    let work = (profile("work1234"), false, false, true);
    assert_eq!(shown(), [work, (profile("home1234"), false, true, false), (Identity::Private, true, false, false)]);
    known.set(&["home1234"]);
    assert_eq!(state.identities(), [profile("home1234"), Identity::Private]);
    assert_eq!(state.check(&profile("work1234")).unwrap_err().kind, CommandErrorKind::NotFound);
    // Asked again by the open itself: the profile may go between the two.
    let refused = state.open(|| panic!("the engine was asked for"), profile("work1234"), blank());
    assert_eq!(refused.unwrap_err().code.as_deref(), Some("gitProfileGone"));
    known.set(&[]);
    assert_eq!(state.identities(), [Identity::Private]);
    // No Git profiles are known: Private only.
    let state = plain_state(&paths(tmp.path()), store(), guard(&[], &[]));
    assert_eq!(state.identities(), [Identity::Private]);
    assert!(state.check(&Identity::Private).is_ok() && state.check(&profile("work1234")).is_err());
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
        state.store_sites(identity).unwrap();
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
    let chosen = |i: &Identity| store.setting_get(&format!("browser.identity.{}", i.key())).unwrap().is_some();
    assert!(!chosen(&work) && chosen(&home));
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
    assert!(!dir(&home).exists() && !chosen(&home));
    let idle = BrowserState::with_guard(&paths, Arc::clone(&store), known, guard(&[], &[]));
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
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let (store, known) = (store(), profiles(&["work1234"]));
    let start =
        || BrowserState::with_guard(&paths, Arc::clone(&store), known.clone(), guard(&[], &[])).with_waits(BRIEF);
    let state = start();
    state.set_prefs(&BrowserClick::clicked("test"), &profile("work1234"), KEEP).unwrap();
    let dir = data::identity_dir(&paths.browser(), &profile("work1234")).unwrap();
    fill(&dir);
    let held = hold(&dir.join(COOKIES));
    known.set(&[]);
    let refused = state.retire(&GitProfileId::new("work1234")).unwrap_err();
    assert_eq!(refused.code.as_deref(), Some("browserNotCleared"));
    assert!(dir.join(COOKIES).exists());
    drop(held);
    start().sweep_once();
    assert!(!dir.exists());
}

/// A pane with Work, a Git profile that has something of its own and a page open.
#[cfg(windows)]
struct Pane {
    paths: Paths,
    store: Arc<StoreHandle>,
    known: Arc<Profiles>,
    engine: Arc<Counting>,
    state: BrowserState,
}

#[cfg(windows)]
impl Pane {
    fn new(tmp: &Path, waits: Waits) -> Pane {
        let paths = paths(tmp);
        let (store, known) = (store(), profiles(&["work1234"]));
        let engine = Arc::new(Counting::default());
        let state = BrowserState::with_guard(&paths, Arc::clone(&store), known.clone(), guard(&[], &[]))
            .with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>)
            .with_waits(waits);
        let pane = Pane { paths, store, known, engine, state };
        pane.fill();
        // The start's clean-up is over.
        *lock(&pane.state.swept) = true;
        pane.open().unwrap();
        pane
    }

    fn work(&self) -> Identity {
        profile("work1234")
    }

    /// Work's folder.
    fn dir(&self) -> PathBuf {
        data::identity_dir(&self.paths.browser(), &self.work()).unwrap()
    }

    /// Work is signed in, and one of its sites got an answer.
    fn fill(&self) {
        fill(&self.dir());
        let rule = r#"[{"origin":"https://own.example","feature":"camera","allow":true}]"#;
        std::fs::write(self.dir().join("sites.json"), rule).unwrap();
    }

    fn has_cookies(&self) -> bool {
        self.dir().join(COOKIES).exists()
    }

    /// Opens a page as Work.
    fn open(&self) -> Result<TabInfo, CommandError> {
        let engine = Arc::clone(&self.engine) as Arc<dyn BrowserEngine>;
        self.state.open(|| Ok(engine), self.work(), blank())
    }

    fn opened(&self) -> u32 {
        self.engine.opened.load(Ordering::SeqCst)
    }

    fn clear(&self) -> Result<(), String> {
        code(self.state.clear(&BrowserClick::clicked("test"), &self.work()))
    }

    /// The Git profile is removed.
    fn retire(&self) -> Result<(), String> {
        self.known.set(&[]);
        code(self.state.retire(&GitProfileId::new("work1234")))
    }

    fn sites(&self) -> Vec<SiteRule> {
        self.state.load_sites(&self.work()).unwrap();
        self.state.sites.list(&self.work())
    }

    /// "Clear data" is noted as not finished.
    fn noted(&self) -> bool {
        self.store.setting_get("browser.clear.git-work1234").unwrap().is_some()
    }

    /// The pane at the next start.
    fn again(&self) -> BrowserState {
        BrowserState::with_guard(&self.paths, Arc::clone(&self.store), self.known.clone(), guard(&[], &[]))
    }

    /// Runs `first`, and while it has Work's folder alone and waits for `held`, `second`.
    fn while_held<A: Send, B: Send>(
        &self,
        held: std::fs::File,
        first: impl FnOnce() -> A + Send,
        second: impl FnOnce() -> B + Send,
    ) -> (A, B) {
        std::thread::scope(|scope| {
            let first = scope.spawn(first);
            while !self.state.folders.is_claimed("git-work1234") {
                std::thread::yield_now();
            }
            let second = scope.spawn(second);
            std::thread::sleep(Duration::from_millis(150));
            drop(held);
            (first.join().unwrap(), second.join().unwrap())
        })
    }
}

/// What deletes a folder has it alone: whoever comes second finds things as the first left them.
#[cfg(windows)]
#[test]
fn two_that_delete_a_folder_never_meet() {
    let in_folder = |pane: &Pane| hold(&pane.dir().join(COOKIES));
    let tmp = tempfile::tempdir().unwrap();
    let pane = Pane::new(tmp.path(), Waits::default());
    let done = pane.while_held(in_folder(&pane), || pane.clear(), || pane.clear());
    assert_eq!(done, (Ok(()), Ok(())), "a second click");
    assert!(!pane.has_cookies() && !pane.noted());
    // The profile is removed while it is cleared, and while its removal waits again.
    pane.fill();
    let done = pane.while_held(in_folder(&pane), || pane.clear(), || pane.retire());
    assert_eq!(done, (Ok(()), Ok(())));
    assert!(!pane.dir().exists() && !pane.noted());
    pane.fill();
    let done = pane.while_held(in_folder(&pane), || pane.retire(), || pane.retire());
    assert_eq!(done, (Ok(()), Ok(())));
    assert!(!pane.dir().exists());
}

/// A page does not open on a folder that is being emptied or removed, and the answers of its
/// sites are those of the folder that is there then.
#[cfg(windows)]
#[test]
fn pages_and_answers_wait_for_a_folder_that_goes() {
    let tmp = tempfile::tempdir().unwrap();
    let pane = Pane::new(tmp.path(), Waits::default());
    let before = pane.opened();
    let open = || (pane.open().is_ok(), pane.has_cookies());
    let held = hold(&pane.dir().join(COOKIES));
    let (cleared, opened) = std::thread::scope(|scope| {
        let clear = scope.spawn(|| pane.clear());
        while !pane.state.folders.is_claimed("git-work1234") {
            std::thread::yield_now();
        }
        let open = scope.spawn(open);
        std::thread::sleep(Duration::from_millis(150));
        assert_eq!(pane.opened(), before, "it waits");
        drop(held);
        (clear.join().unwrap(), open.join().unwrap())
    });
    assert_eq!((cleared, opened), (Ok(()), (true, false)), "on an empty folder");
    assert_eq!(pane.opened(), before + 1);
    // Removed instead: it opens nothing.
    pane.fill();
    let held = hold(&pane.dir().join(COOKIES));
    let (retired, refused) = pane.while_held(held, || pane.retire(), || code(pane.open().map(drop)));
    assert_eq!((retired, refused), (Ok(()), Err("gitProfileGone".into())));
    assert_eq!(pane.opened(), before + 1);

    // Read while a clear waits, and written by an answer that came before it.
    let tmp = tempfile::tempdir().unwrap();
    let pane = Pane::new(tmp.path(), Waits::default());
    assert_eq!(pane.sites(), [camera("https://own.example/", true)]);
    let held = hold(&pane.dir().join(COOKIES));
    let done = pane.while_held(held, || pane.clear(), || pane.sites());
    assert_eq!(done, (Ok(()), Vec::new()));
    pane.fill();
    let held = hold(&pane.dir().join(COOKIES));
    let done = pane.while_held(held, || pane.clear(), || code(pane.state.store_sites(&pane.work())));
    assert_eq!(done, (Ok(()), Ok(())));
    assert!(pane.sites().is_empty() && !pane.dir().join("sites.json").exists());
    // Answers that were not read are not written over, and Forget knows them without being asked
    // for them first.
    pane.fill();
    let (click, work) = (BrowserClick::clicked("test"), pane.work());
    pane.state.set_prefs(&click, &work, KEEP).unwrap();
    let again = pane.again();
    again.sites.remember(&click, &work, camera("https://new.example/", false));
    again.store_sites(&work).unwrap();
    let again = pane.again();
    again.forget_site(&click, &work, &camera("https://own.example/", true).origin, SiteFeature::Camera).unwrap();
    assert_eq!(again.sites.list(&work), [camera("https://new.example/", false)]);
    // None is left: no file.
    again.forget_site(&click, &work, &camera("https://new.example/", false).origin, SiteFeature::Camera).unwrap();
    assert!(!pane.dir().join("sites.json").exists());
    // A profile that was removed meanwhile gets no folder again.
    assert_eq!(pane.retire(), Ok(()));
    pane.state.sites.remember(&click, &work, camera("https://late.example/", true));
    pane.state.store_sites(&work).unwrap();
    assert!(!pane.dir().exists());
}

/// The app quits while something is being cleared: the exit does not wait for it, and what is left
/// goes with the next start. What the exit does is decided when the browser has ended.
#[cfg(windows)]
#[test]
fn quitting_waits_for_nobody_and_decides_last() {
    let tmp = tempfile::tempdir().unwrap();
    let pane = Pane::new(tmp.path(), Waits { exit: BRIEF.exit, ..Waits::default() });
    let held = hold(&pane.dir().join(COOKIES));
    let asked = Instant::now();
    let quit = || {
        pane.state.shutdown();
        asked.elapsed()
    };
    let (cleared, quit) = std::thread::scope(|scope| {
        let clear = scope.spawn(|| pane.clear());
        while !pane.state.folders.is_claimed("git-work1234") {
            std::thread::yield_now();
        }
        let quit = quit();
        assert!(pane.has_cookies() && pane.noted(), "as if the app had ended here");
        pane.again().sweep_once();
        assert!(pane.has_cookies(), "still held");
        drop(held);
        (clear.join().unwrap(), quit)
    });
    assert_eq!(cleared, Ok(()));
    assert!(quit < Duration::from_secs(2), "{quit:?}");
    assert!(!pane.has_cookies() && !pane.noted());

    // The user keeps it while its browser ends.
    let tmp = tempfile::tempdir().unwrap();
    let pane = Arc::new(Pane::new(tmp.path(), Waits::default()));
    let meanwhile = Arc::clone(&pane);
    let keep = move || meanwhile.state.set_prefs(&BrowserClick::clicked("test"), &meanwhile.work(), KEEP).unwrap();
    *lock(&pane.engine.at_shutdown) = Some(Box::new(keep));
    pane.state.shutdown();
    assert!(pane.has_cookies());
}

/// The app quits, or is cut off, before "Clear data" has deleted anything: the user said it, so it
/// is done by the exit or by the next start, also when they stay signed in.
#[cfg(windows)]
#[test]
fn a_clear_that_is_cut_off_is_done() {
    let kept = |tmp: &Path| {
        let pane = Pane::new(tmp, Waits::default());
        pane.state.set_prefs(&BrowserClick::clicked("test"), &pane.work(), KEEP).unwrap();
        pane
    };
    let is_done = |pane: &Pane| !pane.has_cookies() && pane.state.prefs(&pane.work()) == KEEP;
    // Its browser is being ended when the engine ends.
    let tmp = tempfile::tempdir().unwrap();
    let pane = kept(tmp.path());
    pane.engine.quits.store(true, Ordering::SeqCst);
    assert_eq!(pane.clear(), Err("browserStopped".into()));
    assert!(pane.has_cookies() && pane.noted() && pane.sites().is_empty());
    pane.state.shutdown();
    assert!(is_done(&pane) && !pane.noted());
    // As if the app had ended there instead.
    let tmp = tempfile::tempdir().unwrap();
    let pane = kept(tmp.path());
    pane.engine.quits.store(true, Ordering::SeqCst);
    assert_eq!(pane.clear(), Err("browserStopped".into()));
    pane.again().sweep_once();
    assert!(is_done(&pane));
    // A second click, whose turn comes when the first has finished: what came since is cleared too.
    let tmp = tempfile::tempdir().unwrap();
    let pane = kept(tmp.path());
    let quit_and_clear = || {
        while lock(&pane.engine.ended).is_empty() {
            std::thread::yield_now();
        }
        pane.engine.quits.store(true, Ordering::SeqCst);
        pane.clear()
    };
    let done = pane.while_held(hold(&pane.dir().join(COOKIES)), || pane.clear(), quit_and_clear);
    assert_eq!(done, (Ok(()), Err("browserStopped".into())));
    assert!(!pane.has_cookies() && pane.noted());
    // It still waits for a page that is being opened.
    let tmp = tempfile::tempdir().unwrap();
    let pane = kept(tmp.path());
    let opening = pane.state.folders.together("git-work1234");
    std::thread::scope(|scope| {
        let clear = scope.spawn(|| pane.clear());
        while !pane.state.folders.is_claimed("git-work1234") {
            std::thread::yield_now();
        }
        assert!(pane.has_cookies() && pane.noted(), "as if the app had ended here");
        pane.again().sweep_once();
        assert!(is_done(&pane));
        pane.fill();
        drop(opening);
        assert_eq!(clear.join().unwrap(), Ok(()));
    });
    assert!(is_done(&pane) && !pane.noted());

    // Its browser does not answer: nothing is deleted under it, and it ends for good before a page
    // opens on what is left.
    let tmp = tempfile::tempdir().unwrap();
    let pane = kept(tmp.path());
    pane.engine.hangs.store(true, Ordering::SeqCst);
    assert_eq!(pane.clear(), Err("browserTimeout".into()));
    assert!(pane.has_cookies() && pane.noted());
    let before = pane.opened();
    assert_eq!(code(pane.open().map(drop)), Err("browserTimeout".into()));
    assert!(pane.has_cookies() && pane.opened() == before);
    pane.engine.hangs.store(false, Ordering::SeqCst);
    pane.open().unwrap();
    assert!(is_done(&pane) && !pane.noted());
    assert_eq!(*lock(&pane.engine.ended), [pane.work()]);
}

/// Nothing can be written to the database (the disk is full, which is a reason to clear): the data
/// goes all the same, and what is left of it goes before a page opens, or at the exit.
#[cfg(windows)]
#[test]
fn clearing_needs_no_database() {
    let click = BrowserClick::clicked("test");
    let kept = |tmp: &Path| {
        let pane = Pane::new(tmp, BRIEF);
        pane.state.set_prefs(&click, &pane.work(), KEEP).unwrap();
        pane.store.set_writable(false).unwrap();
        pane
    };
    let tmp = tempfile::tempdir().unwrap();
    let pane = kept(tmp.path());
    assert_eq!(pane.clear(), Ok(()));
    assert!(!pane.has_cookies() && !pane.noted());
    // Nothing is left to do, so nothing more needs it.
    pane.open().unwrap();
    pane.fill();
    pane.state.shutdown();
    assert!(pane.has_cookies(), "signed in anew, and kept");
    // Something is held: that nothing finishes it after this run is said.
    let held = hold(&pane.dir().join(COOKIES));
    assert_eq!(pane.clear(), Err("Storage".into()));
    assert!(pane.has_cookies() && !pane.noted());
    assert_eq!(code(pane.open().map(drop)), Err("browserNotCleared".into()));
    drop(held);
    pane.open().unwrap();
    assert!(!pane.has_cookies());
    // The same, until the exit.
    pane.fill();
    let held = hold(&pane.dir().join(COOKIES));
    assert_eq!(pane.clear(), Err("Storage".into()));
    drop(held);
    pane.state.shutdown();
    assert!(!pane.has_cookies());

    // It was noted before, and that it is over cannot be: the clear is done, and no page opens
    // whose data the exit would delete.
    let tmp = tempfile::tempdir().unwrap();
    let pane = kept(tmp.path());
    pane.store.set_writable(true).unwrap();
    let held = hold(&pane.dir().join(COOKIES));
    assert_eq!(pane.clear(), Err("browserNotCleared".into()));
    drop(held);
    pane.store.set_writable(false).unwrap();
    assert_eq!(pane.clear(), Ok(()));
    assert!(!pane.has_cookies() && pane.noted());
    let before = pane.opened();
    assert_eq!(code(pane.open().map(drop)), Err("Storage".into()));
    assert_eq!(pane.opened(), before);
    pane.store.set_writable(true).unwrap();
    pane.open().unwrap();
    assert!(!pane.noted());
}

/// What an earlier run left and the start could not delete, or did not know whether to: no page
/// opens on it, and the choice to stay signed in does not save it.
#[cfg(windows)]
#[test]
fn no_page_opens_on_what_an_earlier_run_left() {
    let click = BrowserClick::clicked("test");
    let tmp = tempfile::tempdir().unwrap();
    let pane = Pane::new(tmp.path(), BRIEF);
    let held = hold(&pane.dir().join(COOKIES));
    pane.state.shutdown();
    assert!(pane.has_cookies(), "held at the exit");
    let next = || pane.again().with_waits(BRIEF);
    let open = |state: &BrowserState| {
        let engine = Arc::clone(&pane.engine) as Arc<dyn BrowserEngine>;
        code(state.open(|| Ok(engine), pane.work(), blank()).map(drop))
    };
    let state = next();
    let before = pane.opened();
    assert_eq!(open(&state), Err("browserNotCleared".into()), "and at the start");
    assert_eq!(pane.opened(), before);
    // Kept from now on, not from then on.
    state.set_prefs(&click, &pane.work(), KEEP).unwrap();
    assert_eq!(open(&state), Err("browserNotCleared".into()));
    drop(held);
    assert_eq!(open(&state), Ok(()));
    assert!(!pane.has_cookies() && !pane.noted());
    pane.fill();
    assert_eq!(open(&state), Ok(()));
    assert!(pane.has_cookies(), "signed in anew");
    // Nor when the profile is first opened in a later run.
    state.set_prefs(&click, &pane.work(), IdentityPrefs::default()).unwrap();
    let held = hold(&pane.dir().join(COOKIES));
    let state = next();
    state.sweep_once();
    state.set_prefs(&click, &pane.work(), KEEP).unwrap();
    state.load_sites(&pane.work()).unwrap();
    assert!(state.sites.list(&pane.work()).is_empty(), "nor are its answers read");
    drop(held);
    let state = next();
    state.sweep_once();
    assert!(!pane.has_cookies());
    assert_eq!(open(&state), Ok(()));
    assert!(!pane.noted());
    // At the exit, when nothing was opened.
    state.set_prefs(&click, &pane.work(), IdentityPrefs::default()).unwrap();
    pane.fill();
    let held = hold(&pane.dir().join(COOKIES));
    let state = next();
    state.sweep_once();
    drop(held);
    state.shutdown();
    assert!(!pane.has_cookies());

    // Which profiles there are was not known at the start: what is so now decides, once.
    for keeps in [false, true] {
        let prefs = IdentityPrefs { keep_data: keeps };
        pane.state.set_prefs(&click, &pane.work(), prefs).unwrap();
        pane.fill();
        *lock(&pane.known.0) = None;
        let state = next();
        state.sweep_once();
        assert!(pane.has_cookies());
        assert_eq!(open(&state), Err("Storage".into()));
        pane.known.set(&["work1234"]);
        assert_eq!(open(&state), Ok(()));
        assert_eq!(pane.has_cookies(), keeps);
        pane.fill();
        assert_eq!(open(&state), Ok(()));
        assert!(pane.has_cookies(), "what came since is this run's");
    }
}

/// "Clear data" that could not delete everything: what is left goes before the identity opens
/// again, at the exit or at the next start, also when the user stays signed in (they cleared it).
#[cfg(windows)]
#[test]
fn what_was_cleared_goes_whatever_is_kept() {
    let click = BrowserClick::clicked("test");
    let not_cleared = || Err("browserNotCleared".to_string());
    // Nobody may delete its cookies, nor its sites' answers.
    let prepared = |tmp: &Path| {
        let pane = Pane::new(tmp, BRIEF);
        pane.state.set_prefs(&click, &pane.work(), KEEP).unwrap();
        let held = [COOKIES, "sites.json"].map(|file| hold(&pane.dir().join(file)));
        assert_eq!(pane.clear(), not_cleared());
        assert!(pane.has_cookies() && pane.noted());
        (pane, held)
    };
    let done = |pane: &Pane| {
        assert!(!pane.has_cookies() && !pane.noted());
        assert_eq!(pane.state.prefs(&pane.work()), KEEP, "the choice stays");
    };
    // The next start, and a page after it.
    let tmp = tempfile::tempdir().unwrap();
    let (pane, held) = prepared(tmp.path());
    pane.again().sweep_once();
    assert!(pane.has_cookies(), "still held");
    drop(held);
    pane.again().sweep_once();
    assert!(!pane.has_cookies() && pane.dir().join(COMPONENT).exists());
    pane.open().unwrap();
    done(&pane);
    // What comes after is kept again.
    pane.fill();
    pane.again().sweep_once();
    assert!(pane.has_cookies());
    // The exit.
    let tmp = tempfile::tempdir().unwrap();
    let (pane, held) = prepared(tmp.path());
    drop(held);
    pane.state.shutdown();
    done(&pane);
    // Opened again in the same run: not with what was cleared.
    let tmp = tempfile::tempdir().unwrap();
    let (pane, held) = prepared(tmp.path());
    let before = pane.opened();
    assert_eq!(code(pane.open().map(drop)), not_cleared());
    assert_eq!(pane.opened(), before, "nothing opens on it");
    for state in [&pane.state, &pane.again()] {
        state.load_sites(&pane.work()).unwrap();
        assert!(state.sites.list(&pane.work()).is_empty(), "cleared answers are not read again");
    }
    drop(held);
    pane.open().unwrap();
    done(&pane);
    assert!(pane.sites().is_empty());
    pane.fill();
    pane.state.shutdown();
    assert!(pane.has_cookies(), "signed in anew, and kept");
    // Cleared again.
    let tmp = tempfile::tempdir().unwrap();
    let (pane, held) = prepared(tmp.path());
    drop(held);
    assert_eq!(pane.clear(), Ok(()));
    done(&pane);
    // Its profile is removed.
    let tmp = tempfile::tempdir().unwrap();
    let (pane, held) = prepared(tmp.path());
    drop(held);
    assert_eq!(pane.retire(), Ok(()));
    assert!(!pane.dir().exists() && !pane.noted());
    // Private keeps nothing, so nothing is noted.
    let private = data::identity_dir(&pane.paths.browser(), &Identity::Private).unwrap();
    fill(&private);
    let held = hold(&private.join(COOKIES));
    assert_eq!(code(pane.state.clear(&click, &Identity::Private)), not_cleared());
    assert_eq!(pane.store.setting_get("browser.clear.private").unwrap(), None);
    drop(held);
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
    let state = plain_state(&paths(tmp.path()), store(), guard(&[], &[]));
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

/// The pane's own keys (docs/design/redesign/browser.md 2.12), with the main keys and the numeric
/// ones.
#[test]
fn the_pane_has_its_own_chords() {
    let plain = |key: u16| Chord { ctrl: false, shift: false, alt: false, key };
    let shift = |chord: Chord| Chord { shift: true, ..chord };
    let alt = |key: u16| Chord { alt: true, ..plain(key) };
    let wanted: BTreeSet<Chord> = [
        // Address, new tab, reload, find.
        ctrl(letter('L')),
        ctrl(letter('T')),
        ctrl(letter('R')),
        ctrl(letter('F')),
        // F5, F12, F3 and back; Alt with the arrows.
        plain(0x74),
        plain(0x7B),
        plain(0x72),
        shift(plain(0x72)),
        alt(0x25),
        alt(0x27),
        // Larger, smaller, as it is: `=` (also with Shift), `-`, `0`, and on the numeric pad.
        ctrl(0xBB),
        shift(ctrl(0xBB)),
        ctrl(0xBD),
        ctrl(letter('0')),
        ctrl(0x6B),
        ctrl(0x6D),
        ctrl(0x60),
    ]
    .into();
    let pane: BTreeSet<Chord> = pane_chords().into_iter().collect();
    assert_eq!(pane, wanted);
    assert!(pane.is_disjoint(&app_chords().into_iter().collect()), "the app's are the app's");
}

/// A key pressed in a page never sends, stops or answers a card in the chat beside it.
#[test]
fn chords_of_the_chat_and_plain_keys_are_refused() {
    let tmp = tempfile::tempdir().unwrap();
    let engine = Arc::new(Counting::default());
    let state = plain_state(&paths(tmp.path()), store(), guard(&[], &[]))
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

/// Stored settings that are none, or that name what there is not, are the defaults; what is left
/// out of them is its own default.
#[test]
fn settings_that_cannot_be_read_are_the_defaults() {
    let tmp = tempfile::tempdir().unwrap();
    let store = store();
    let state = plain_state(&paths(tmp.path()), Arc::clone(&store), guard(&[], &[]));
    for (stored, settings) in [
        (json!(7), BrowserSettings::default()),
        (json!({ "smartScreen": true, "search": "none of these" }), BrowserSettings::default()),
        (json!({ "smartScreen": 1 }), BrowserSettings::default()),
        (json!({}), BrowserSettings::default()),
        (json!({ "search": "bing" }), BrowserSettings { search: SearchEngine::Bing, ..BrowserSettings::default() }),
    ] {
        store.setting_set("browser.settings", &stored).unwrap();
        assert_eq!(state.settings(), settings, "{stored}");
    }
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
    for identity in [&work, &home] {
        state.set_prefs(&click, identity, KEEP).unwrap();
    }
    for identity in [&work, &home, &private] {
        let rule = camera(&format!("https://{}.example/", identity.key()), true);
        state.sites.remember(&click, identity, rule);
        state.store_sites(identity).unwrap();
    }
    let stored: Vec<bool> = [&work, &home, &private].iter().map(|i| dir(i).join("sites.json").exists()).collect();
    assert_eq!(stored, [true, true, false], "InPrivate keeps none");
    let chosen = store.setting_get("browser.identity.git-work1234").unwrap();
    assert_eq!(chosen, Some(json!({ "keepData": true })), "nothing of a site is in the database");
    // Another run reads them back, per identity.
    let (again, _) = start();
    for identity in [&work, &home, &private] {
        again.load_sites(identity).unwrap();
    }
    assert_eq!(again.sites.list(&work), [camera("https://git-work1234.example/", true)]);
    assert_eq!(again.sites.list(&home), [camera("https://git-home1234.example/", true)]);
    assert!(again.sites.list(&private).is_empty());
    // A file that was swapped for a link, or is too large, is not read; one that is damaged gives
    // what can be read of it, and can be written again.
    let file = dir(&work).join("sites.json");
    let end = br#".example","feature":"camera","allow":true}"#;
    let rule = |host: &[u8]| [br#"{"origin":"https://"#, host, end].concat();
    let damaged = [b"[", &rule(b"a\xff")[..], b",", &rule(b"x"), b"]"].concat();
    for (text, left) in [(vec![b' '; 300 * 1024], &[][..]), (vec![0xff; 40], &[]), (damaged, &["https://x.example/"])] {
        std::fs::write(&file, text).unwrap();
        let (third, _) = start();
        third.load_sites(&work).unwrap();
        assert_eq!(third.sites.list(&work), left.iter().map(|url| camera(url, true)).collect::<Vec<_>>());
        third.store_sites(&work).unwrap();
        assert_eq!(file.exists(), !left.is_empty());
    }

    // Clear data: its browser ends, its data and answers go, the others' stay.
    for identity in [&work, &home] {
        fill(&dir(identity));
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

fn site(url: &str) -> SiteOrigin {
    SiteOrigin::of(&Url::parse(url).unwrap()).unwrap()
}

/// How large a site is shown is kept like its answers: in the identity's folder, read once when it
/// opens, gone with its data. Private's is never written.
#[test]
fn sizes_stay_in_the_identitys_folder() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let store = store();
    let start = || {
        let engine = Arc::new(Counting::default());
        let known = profiles(&["work1234", "home1234"]);
        let state = BrowserState::with_guard(&paths, Arc::clone(&store), known, guard(&[], &[]))
            .with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
        Arc::new(state)
    };
    let (work, home, private) = (profile("work1234"), profile("home1234"), Identity::Private);
    let click = BrowserClick::clicked("test");
    let file = |i: &Identity| data::identity_dir(&paths.browser(), i).unwrap().join("zoom.json");
    let open = |state: &BrowserState, identity: &Identity| {
        state.open(|| state.require(), identity.clone(), blank()).unwrap();
    };
    let (docs, dev) = (site("https://docs.example/"), site("http://localhost:3000/"));
    let state = start();
    for identity in [&work, &home] {
        state.set_prefs(&click, identity, KEEP).unwrap();
    }
    // Written a moment after the change, all of them at once.
    for identity in [&work, &home, &private] {
        open(&state, identity);
        state.zooms.set(identity, &docs, 110);
        state.zooms.set(identity, &docs, 125);
        state.zooms_changed();
    }
    state.zooms.set(&work, &dev, 75);
    state.zooms_changed();
    assert!(!file(&work).exists(), "not at once: the wheel makes many changes");
    let written = Instant::now();
    while !(file(&work).exists() && file(&home).exists()) {
        assert!(written.elapsed() < Duration::from_secs(20), "the sizes were not written");
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(!file(&private).exists(), "InPrivate keeps none");
    // Another run shows them as they were, per identity, from the first page on.
    let again = start();
    assert_eq!(again.zooms.of(&work, &docs), 100, "nothing is read before");
    for identity in [&work, &home, &private] {
        open(&again, identity);
    }
    let sizes = |state: &BrowserState, i: &Identity| (state.zooms.of(i, &docs), state.zooms.of(i, &dev));
    assert_eq!([&work, &home, &private].map(|i| sizes(&again, i)), [(125, 75), (125, 100), (100, 100)]);
    // At 100 % there is nothing to keep, and no file.
    again.zooms.set(&home, &docs, 100);
    again.store_zooms(&home);
    assert!(!file(&home).exists());
    // What cannot be read of a file is left out.
    std::fs::write(file(&home), vec![0xff; 40]).unwrap();
    let third = start();
    open(&third, &home);
    assert_eq!(sizes(&third, &home), (100, 100));

    // Clear data: gone, and what was about to be written is not written either.
    again.zooms.set(&work, &dev, 50);
    again.clear(&click, &work).unwrap();
    assert!(!file(&work).exists());
    assert_eq!(sizes(&again, &work), (100, 100));
    again.zooms_changed();
    again.store_zooms(&work);
    assert!(!file(&work).exists());
    // A profile that was removed: nothing of it is written any more.
    let gone = profile("gone1234");
    again.zooms.set(&gone, &docs, 150);
    again.store_zooms(&gone);
    assert!(!file(&gone).parent().unwrap().exists());
}

/// The exit writes what was about to be written, of what is kept.
#[test]
fn the_exit_keeps_the_sizes_of_what_is_kept() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let (kept, not) = (profile("kept1234"), profile("free1234"));
    let state = BrowserState::with_guard(&paths, store(), profiles(&["kept1234", "free1234"]), guard(&[], &[]))
        .with_engine(Arc::new(Counting::default()));
    state.set_prefs(&BrowserClick::clicked("test"), &kept, KEEP).unwrap();
    for identity in [&kept, &not] {
        state.open(|| state.require(), identity.clone(), blank()).unwrap();
        fill(&data::identity_dir(&paths.browser(), identity).unwrap());
        state.zooms.set(identity, &site("https://docs.example/"), 150);
    }
    state.shutdown();
    let file = |i: &Identity| data::identity_dir(&paths.browser(), i).unwrap().join("zoom.json");
    assert!(std::fs::read_to_string(file(&kept)).unwrap().contains("https://docs.example"));
    assert!(!file(&not).exists());
    // What comes after that writes nothing.
    state.store_zooms(&not);
    assert!(!file(&not).exists());
}

/// Answers that another program holds are not written over: they are read when that is possible,
/// and what was answered meanwhile is added.
#[cfg(windows)]
#[test]
fn answers_that_cannot_be_read_are_not_lost() {
    use std::os::windows::fs::OpenOptionsExt;
    let tmp = tempfile::tempdir().unwrap();
    let pane = Pane::new(tmp.path(), Waits::default());
    let (click, work, file) = (BrowserClick::clicked("test"), pane.work(), pane.dir().join("sites.json"));
    let own = camera("https://own.example/", true);
    let (new, late) = (camera("https://new.example/", false), camera("https://late.example/", true));
    // Nobody else may read it; whether they may put another one in its place is the share mode.
    const FILE_SHARE_DELETE: u32 = 4;
    let alone = |share| std::fs::OpenOptions::new().read(true).share_mode(share).open(&file).unwrap();
    pane.state.set_prefs(&click, &work, KEEP).unwrap();
    let before = std::fs::read(&file).unwrap();
    let not_stored = || Err("browserNotStored".to_string());

    // A page opens on it, the list in Settings is asked for, and a question is answered.
    let state = pane.again();
    let held = alone(FILE_SHARE_DELETE);
    state.open(|| Ok(Arc::clone(&pane.engine) as Arc<dyn BrowserEngine>), work.clone(), blank()).unwrap();
    assert!(state.load_sites(&work).is_err(), "not known is not none");
    assert!(state.forget_site(&click, &work, &own.origin, own.feature).is_err());
    state.sites.remember(&click, &work, new.clone());
    assert_eq!(code(state.store_sites(&work)), not_stored());
    assert_eq!(state.sites.decide(&work, &new.origin, new.feature), Some(false), "it counts for this run");
    drop(held);
    assert_eq!(std::fs::read(&file).unwrap(), before);
    state.sites.remember(&click, &work, late.clone());
    assert_eq!(code(state.store_sites(&work)), Ok(()));
    let all = [late.clone(), new.clone(), own.clone()];
    assert_eq!(state.sites.list(&work), all);
    let next = pane.again();
    next.load_sites(&work).unwrap();
    assert_eq!(next.sites.list(&work), all);
    // Held for a moment only: the first answer is stored with the others.
    let state = pane.again();
    let held = alone(FILE_SHARE_DELETE);
    let freed = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(60));
        drop(held);
    });
    state.load_sites(&work).unwrap();
    freed.join().unwrap();
    assert_eq!(state.sites.list(&work), all);
    // It cannot be written: that is said, and it counts for this run.
    let held = alone(0);
    assert_eq!(code(state.forget_site(&click, &work, &own.origin, own.feature)), not_stored());
    assert_eq!(state.sites.list(&work), [late, new]);
    drop(held);
    assert_eq!(code(state.store_sites(&work)), Ok(()));
    next.sites.clear(&work);
    lock(&next.sites_loaded).clear();
    next.load_sites(&work).unwrap();
    assert_eq!(next.sites.list(&work), state.sites.list(&work));
}

/// Not kept: the answers go with the cookies when the app exits and when it starts, before any of
/// them is read.
#[test]
fn answers_end_with_the_data_they_belong_to() {
    let tmp = tempfile::tempdir().unwrap();
    let paths = paths(tmp.path());
    let (store, known) = (store(), profiles(&["kept1234", "left1234"]));
    let start = || BrowserState::with_guard(&paths, Arc::clone(&store), known.clone(), guard(&[], &[]));
    let state = start();
    let click = BrowserClick::clicked("test");
    state.set_prefs(&click, &profile("kept1234"), KEEP).unwrap();
    let file = |id: &str| data::identity_dir(&paths.browser(), &profile(id)).unwrap().join("sites.json");
    for swept in [false, true] {
        for id in ["kept1234", "left1234"] {
            state.sites.remember(&click, &profile(id), camera("https://x.example/", true));
            state.store_sites(&profile(id)).unwrap();
        }
        assert!(file("kept1234").exists() && file("left1234").exists());
        let next = start();
        if swept {
            next.sweep_once();
        }
        let read = ["left1234", "kept1234"].map(|id| {
            next.load_sites(&profile(id)).unwrap();
            next.sites.list(&profile(id))
        });
        assert_eq!(read, [vec![], vec![camera("https://x.example/", true)]]);
        assert!(file("kept1234").exists() && !file("left1234").exists());
    }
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

/// What the app draws over the pane, as the engine cuts it.
#[test]
fn holes_are_those_that_touch_the_pane() {
    let pane = PixelRect { x: 100, y: 100, width: 600, height: 400 };
    let hole = |x: f64, y: f64| PaneHole { x, y, width: 50.0, height: 40.0, radius: 12.0 };
    let cut = pixel_holes(&[hole(100.0, 100.0), hole(0.0, 0.0), hole(f64::NAN, 100.0), hole(300.5, 60.0)], 1.5, pane);
    assert_eq!(
        cut,
        [
            PixelHole { rect: PixelRect { x: 150, y: 150, width: 75, height: 60 }, radius: 18 },
            PixelHole { rect: PixelRect { x: 450, y: 90, width: 76, height: 60 }, radius: 18 },
        ]
    );
    let many: Vec<PaneHole> = (0..20).map(|n| hole(100.0 + f64::from(n), 100.0)).collect();
    assert_eq!(pixel_holes(&many, 1.0, pane).len(), 8);
    // One that is nowhere does not take another one's place.
    let behind: Vec<PaneHole> = (0..9).map(|_| hole(0.0, 0.0)).chain([hole(100.0, 100.0)]).collect();
    assert_eq!(pixel_holes(&behind, 1.0, pane).len(), 1);
    let wire: PaneHole =
        serde_json::from_value(json!({ "x": 1, "y": 2, "width": 3, "height": 4, "radius": 5 })).unwrap();
    assert_eq!(wire, PaneHole { x: 1.0, y: 2.0, width: 3.0, height: 4.0, radius: 5.0 });
}

/// NaN and infinity come as `null` (JSON has neither): only what has one is left out, and the pane
/// is still placed.
#[test]
fn a_measure_that_is_no_number_leaves_out_only_its_own() {
    let pane = PixelRect { x: 100, y: 100, width: 600, height: 400 };
    let args = json!({
        "rect": { "x": 100, "y": 100, "width": 600, "height": 400 },
        "holes": [
            { "x": null, "y": 100, "width": 50, "height": 40, "radius": 12 },
            { "x": 100, "y": 100, "width": 50, "height": 40, "radius": null },
            { "x": 100, "y": 100, "width": 50, "height": 40, "radius": 12 },
        ],
    });
    let holes: Vec<PaneHole> = serde_json::from_value(args["holes"].clone()).unwrap();
    assert!(holes[0].x.is_nan() && holes[1].radius.is_nan());
    let cut = pixel_holes(&holes, 1.0, pane);
    assert_eq!(cut, [PixelHole { rect: PixelRect { x: 100, y: 100, width: 50, height: 40 }, radius: 12 }]);
    let rect: PaneRect = serde_json::from_value(args["rect"].clone()).unwrap();
    assert_eq!(rect, PaneRect { x: 100.0, y: 100.0, width: 600.0, height: 400.0 });
    // A rectangle that is no place hides the pane.
    let rect: PaneRect = serde_json::from_value(json!({ "x": 0, "y": 0, "width": null, "height": 400 })).unwrap();
    assert_eq!(PixelRect::from_css([rect.x, rect.y, rect.width, rect.height], 1.0, (800, 600)), None);
    // Anything else is still refused.
    for bad in [json!({ "x": "1", "y": 0, "width": 1, "height": 1, "radius": 0 }), json!({ "x": 1 })] {
        assert!(serde_json::from_value::<PaneHole>(bad.clone()).is_err(), "{bad}");
    }
}

/// Pages follow the app's theme, also in an engine that starts later.
#[test]
fn pages_follow_the_theme() {
    let tmp = tempfile::tempdir().unwrap();
    let state = plain_state(&paths(tmp.path()), store(), guard(&[], &[]));
    assert_eq!(*lock(&state.scheme), ColorScheme::Auto);
    state.set_scheme(ColorScheme::Dark);
    assert_eq!(*lock(&state.scheme), ColorScheme::Dark, "what an engine starts with");
    let engine = Arc::new(Counting::default());
    let state = state.with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    state.set_scheme(ColorScheme::Light);
    assert_eq!(*lock(&engine.schemes), [ColorScheme::Light]);
}

/// What a link's dialog asks: the policy's answer, and nothing opens.
#[test]
fn an_address_is_checked_without_opening_it() {
    let tmp = tempfile::tempdir().unwrap();
    let engine = Arc::new(Counting::default());
    let state = plain_state(&paths(tmp.path()), store(), guard(&[], &[]))
        .with_engine(Arc::clone(&engine) as Arc<dyn BrowserEngine>);
    state.policy.set_app_ports(BTreeSet::from([4321]));
    let code = |address: &str| state.may_open(address).err().map(|e| (e.kind, e.code.unwrap()));
    for open in ["https://tracker.example.org/x?y#z", "http://localhost:5173/", "http://10.0.0.1/"] {
        assert_eq!(code(open), None, "{open}");
    }
    for (closed, why) in [
        ("https://claude.ai/login", "blockedVendor"),
        ("http://tauri.localhost/", "blockedAppHost"),
        ("http://127.0.0.1:4321/", "blockedAppPort"),
        ("https://user:pass@x.example/", "blockedCredentials"),
        ("file:///C:/x.html", "blockedScheme"),
        ("javascript:alert(1)", "blockedScheme"),
        // A link's address is whole; what a user types is something else.
        ("tracker.example.org", "blockedInvalid"),
        ("two words", "blockedInvalid"),
        ("", "blockedInvalid"),
    ] {
        assert_eq!(code(closed), Some((CommandErrorKind::Refused, why.to_string())), "{closed}");
    }
    state.policy.set_managed(ManagedBrowser { block_external: true, external_tools_off: false });
    assert_eq!(code("https://tracker.example.org/").unwrap().1, "blockedManaged");
    assert_eq!(code("http://localhost:5173/"), None);
    assert_eq!(engine.opened.load(Ordering::SeqCst), 0);
}

/// The list of local servers sends nothing and tells nothing but ports and projects.
#[test]
fn local_servers_are_never_contacted() {
    let mut all = Vec::new();
    sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src/browser"), &mut all);
    let listen = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../crates/monolith-browser/src");
    sources(&listen, &mut all);
    for name in ["servers.rs", "listen.rs"] {
        let files: Vec<&(PathBuf, String)> = all.iter().filter(|(p, _)| p.ends_with(name)).collect();
        assert!(!files.is_empty(), "{name}");
        for (path, code) in files {
            for word in ["TcpStream", "connect", "UdpSocket", "http", "reqwest", "ureq", "PROCESS_VM_READ", "tracing::"]
            {
                assert!(!code.contains(word), "{} mentions {word}", path.display());
            }
        }
    }
    let wire = serde_json::to_value(servers::LocalServer { port: 5173, project: monolith_core::ProjectId::new("p1") });
    assert_eq!(wire.unwrap(), json!({ "port": 5173, "project": "p1" }));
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
