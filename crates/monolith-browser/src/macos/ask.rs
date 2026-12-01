//! What a page asks the user (the camera and the microphone, dialogs, downloads), held open until
//! the host answers with the user's click, and the downloads that were accepted. Nothing is ever
//! granted here by itself: a question nobody answers is refused when its page goes. WebKit wants
//! every handler it hands over called once, so every path ends in one: the answer, or a refusal.
//!
//! What WebKit decides without asking: `beforeunload` (it leaves the page; its question is not
//! public API), geolocation, notifications and screen capture (refused unless a private delegate
//! allows them), and pasting from a script (WebKit's own Paste button, a click of the user's).

use std::cell::Cell;
use std::ffi::c_void;
use std::path::PathBuf;
use std::sync::{Arc, Weak};

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool};
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
use objc2_app_kit::{NSModalResponse, NSOpenPanel};
use objc2_foundation::{
    NSArray, NSBundle, NSData, NSDictionary, NSError, NSHTTPURLResponse, NSKeyValueObservingOptions, NSObject,
    NSObjectNSKeyValueObserverRegistration, NSObjectProtocol, NSProgressReporting, NSString, NSURL,
    NSURLAuthenticationChallenge, NSURLCredential, NSURLRequest, NSURLResponse, NSURLSessionAuthChallengeDisposition,
    ns_string,
};
use objc2_web_kit::{
    WKDownload, WKDownloadDelegate, WKDownloadRedirectPolicy, WKFrameInfo, WKMediaCaptureType, WKOpenPanelParameters,
    WKPermissionDecision, WKSecurityOrigin, WKWebView,
};
use url::Url;

use super::delegate::{Ctx, frame_address};
use super::{Shared, from_engine, lock, ui};
use crate::approvals::SiteOrigin;
use crate::engine::{EngineError, EngineEvent, EngineResult, Refused, TabId, shown_text};
use crate::grant::BrowserClick;
use crate::identity::Identity;
use crate::policy::{RequestKind, SiteClass};
use crate::prompts::{
    Answer, Ask, DialogKind, DownloadInfo, DownloadState, MAX_MESSAGE, MAX_WAITING, Prompt, PromptId, free_name, runs,
    safe_file_name,
};
use crate::sites::{SiteFeature, SiteRule};

/// A question of a page, with what answers it.
pub struct Waiting {
    prompt: Prompt,
    held: Held,
}

enum Held {
    /// The camera, the microphone or both: one question per feature nobody decided yet, the next
    /// after the first is answered.
    Feature {
        decide: RcBlock<dyn Fn(WKPermissionDecision)>,
        identity: Identity,
        origin: SiteOrigin,
        asked: SiteFeature,
        rest: Vec<SiteFeature>,
    },
    Alert(RcBlock<dyn Fn()>),
    Confirm(RcBlock<dyn Fn(Bool)>),
    Prompt(RcBlock<dyn Fn(*mut NSString)>),
    Download {
        key: usize,
        done: RcBlock<dyn Fn(*mut NSURL)>,
        name: String,
    },
}

/// A download that has not asked yet (or waits for its answer).
pub struct Starting {
    key: usize,
    download: Retained<WKDownload>,
    watch: Retained<DownloadWatch>,
}

/// A download the user accepted.
pub struct Download {
    download: Retained<WKDownload>,
    watch: Retained<DownloadWatch>,
    identity: Identity,
    path: PathBuf,
}

fn key_of(download: &WKDownload) -> usize {
    std::ptr::from_ref(download) as usize
}

/// Holds `held` open and reports it. Refused when the tab has asked enough already, or is gone.
fn hold(tab: TabId, shared: &Arc<Shared>, ask: Ask, held: Held) {
    let id = shared.next_prompt();
    let prompt = Prompt { id, tab, ask };
    let waiting = Waiting { prompt: prompt.clone(), held };
    let full = ui(|u| {
        let asked = u.prompts.values().filter(|w| w.prompt.tab == tab).count();
        if asked >= MAX_WAITING || !u.tabs.contains_key(&tab) {
            return Some(waiting);
        }
        u.prompts.insert(id, waiting);
        None
    });
    match full {
        Some(waiting) => refuse(waiting.held),
        None => shared.emit(EngineEvent::Prompt { prompt }),
    }
}

fn refuse(held: Held) {
    match held {
        Held::Feature { decide, .. } => decide.call((WKPermissionDecision::Deny,)),
        // Not accepted: alert closes, confirm is false, prompt is null, the page stays.
        Held::Alert(done) => done.call(()),
        Held::Confirm(done) => done.call((Bool::NO,)),
        Held::Prompt(done) => done.call((std::ptr::null_mut(),)),
        Held::Download { key, done, .. } => {
            done.call((std::ptr::null_mut(),));
            ui(|u| u.starting.retain(|s| s.key != key));
        }
    }
}

/// Refuses what a tab still asks: its page was left (`downloads` stay) or the tab closes.
pub fn refuse_all(shared: &Arc<Shared>, tab: TabId, downloads: bool) {
    let gone: Vec<Waiting> = ui(|u| {
        let ids: Vec<PromptId> = u
            .prompts
            .iter()
            .filter(|(_, w)| w.prompt.tab == tab && (downloads || !matches!(w.held, Held::Download { .. })))
            .map(|(id, _)| *id)
            .collect();
        ids.iter().filter_map(|id| u.prompts.remove(id)).collect()
    });
    for waiting in gone {
        let prompt = waiting.prompt.id;
        refuse(waiting.held);
        shared.emit(EngineEvent::PromptGone { tab, prompt });
    }
}

/// The questions that wait, oldest first.
pub fn waiting() -> Vec<Prompt> {
    ui(|u| u.prompts.values().map(|w| w.prompt.clone()).collect())
}

/// The user's answer.
pub fn answer(
    shared: &Arc<Shared>,
    mtm: MainThreadMarker,
    click: &BrowserClick,
    tab: TabId,
    id: PromptId,
    answer: Answer,
) -> EngineResult<()> {
    let waiting = ui(|u| match u.prompts.get(&id) {
        Some(w) if w.prompt.tab == tab => u.prompts.remove(&id),
        Some(_) | None => None,
    });
    let Some(waiting) = waiting else { return Err(EngineError::NoPrompt) };
    shared.emit(EngineEvent::PromptGone { tab, prompt: id });
    match waiting.held {
        Held::Feature { decide, identity, origin, asked, rest } => {
            let allow = matches!(answer, Answer::Accept { .. } | Answer::Remember { allow: true });
            if let Answer::Remember { allow } = answer {
                let rule = SiteRule { origin: origin.clone(), feature: asked, allow };
                shared.config.sites.remember(click, &identity, rule);
            }
            match (allow, rest.split_first()) {
                (false, _) => decide.call((WKPermissionDecision::Deny,)),
                (true, None) => decide.call((WKPermissionDecision::Grant,)),
                (true, Some((next, rest))) => {
                    let ask = Ask::Feature { feature: *next, origin: origin.clone() };
                    let held = Held::Feature { decide, identity, origin, asked: *next, rest: rest.to_vec() };
                    hold(tab, shared, ask, held);
                }
            }
            Ok(())
        }
        Held::Alert(done) => {
            mute_on(tab, &answer);
            done.call(());
            Ok(())
        }
        Held::Confirm(done) => {
            mute_on(tab, &answer);
            done.call((Bool::new(matches!(answer, Answer::Accept { .. })),));
            Ok(())
        }
        Held::Prompt(done) => {
            mute_on(tab, &answer);
            match answer {
                Answer::Accept { text } => {
                    let text: String = text.unwrap_or_default().chars().take(MAX_MESSAGE).collect();
                    let text = NSString::from_str(&text);
                    done.call((Retained::as_ptr(&text).cast_mut(),));
                }
                _ => done.call((std::ptr::null_mut(),)),
            }
            Ok(())
        }
        Held::Download { key, done, name } => {
            if !matches!(answer, Answer::Accept { .. }) {
                refuse(Held::Download { key, done, name });
                return Ok(());
            }
            accept_download(shared, mtm, tab, id, key, done, name)
        }
    }
}

/// "No more dialogs" until the page is left.
fn mute_on(tab: TabId, answer: &Answer) {
    if *answer == Answer::RefuseAll {
        ui(|u| {
            if let Some(t) = u.tabs.get_mut(&tab) {
                t.muted = true;
            }
        });
    }
}

// ---- Features ----------------------------------------------------------------------------

/// The page's origin, as the site rules name it.
fn origin_of(origin: &WKSecurityOrigin) -> Option<SiteOrigin> {
    // SAFETY: plain getters on the main thread.
    let (scheme, host, port) = unsafe { (origin.protocol().to_string(), origin.host().to_string(), origin.port()) };
    let port = if port > 0 { format!(":{port}") } else { String::new() };
    SiteOrigin::of(&Url::parse(&format!("{scheme}://{host}{port}/")).ok()?)
}

pub fn media(
    c: &Ctx,
    origin: &WKSecurityOrigin,
    frame: &WKFrameInfo,
    kind: WKMediaCaptureType,
    decide: &DynBlock<dyn Fn(WKPermissionDecision)>,
) {
    let features: Vec<SiteFeature> = match kind {
        WKMediaCaptureType::Camera => vec![SiteFeature::Camera],
        WKMediaCaptureType::Microphone => vec![SiteFeature::Microphone],
        WKMediaCaptureType::CameraAndMicrophone => vec![SiteFeature::Camera, SiteFeature::Microphone],
        _ => Vec::new(),
    };
    let uri = frame_address(frame);
    let site =
        matches!(c.check(&uri, RequestKind::Frame), Ok(SiteClass::Loopback | SiteClass::Private | SiteClass::External));
    let identity = ui(|u| u.tabs.get(&c.id).map(|t| t.info.identity.clone()));
    let (false, Some(origin), Some(identity), true, Some(shared)) =
        (features.is_empty(), origin_of(origin), identity, site && c.local.is_none(), c.shared.upgrade())
    else {
        decide.call((WKPermissionDecision::Deny,));
        c.refused(Refused::Permission, None, &uri);
        return;
    };
    // The system ends an app that uses the camera or the microphone without saying why in its
    // Info.plist: without that, the page gets no.
    if let Some(missing) = features.iter().find(|f| !described(**f)) {
        tracing::warn!(feature = ?missing, "browser: the app's Info.plist does not say why it uses this; refused");
        decide.call((WKPermissionDecision::Deny,));
        c.refused(Refused::Permission, None, &uri);
        return;
    }
    let decided: Vec<Option<bool>> =
        features.iter().map(|f| shared.config.sites.decide(&identity, &origin, *f)).collect();
    if decided.contains(&Some(false)) {
        decide.call((WKPermissionDecision::Deny,));
        c.refused(Refused::Permission, None, &uri);
        return;
    }
    let open: Vec<SiteFeature> = features.iter().zip(&decided).filter(|(_, d)| d.is_none()).map(|(f, _)| *f).collect();
    let Some((asked, rest)) = open.split_first() else {
        decide.call((WKPermissionDecision::Grant,));
        return;
    };
    let ask = Ask::Feature { feature: *asked, origin: origin.clone() };
    let held = Held::Feature { decide: decide.copy(), identity, origin, asked: *asked, rest: rest.to_vec() };
    hold(c.id, &shared, ask, held);
}

/// Whether the app's Info.plist says why it uses a feature (`NSCameraUsageDescription`,
/// `NSMicrophoneUsageDescription`).
fn described(feature: SiteFeature) -> bool {
    let key = match feature {
        SiteFeature::Camera => ns_string!("NSCameraUsageDescription"),
        SiteFeature::Microphone => ns_string!("NSMicrophoneUsageDescription"),
        SiteFeature::Location | SiteFeature::ClipboardRead => return false,
    };
    NSBundle::mainBundle().objectForInfoDictionaryKey(key).is_some()
}

// ---- Dialogs -----------------------------------------------------------------------------

/// The site as the strips name it: its host, with the port where it is not the scheme's own.
fn host_of(url: &Url) -> Option<String> {
    let host: String = url.host_str().filter(|h| !h.is_empty())?.chars().take(253).collect();
    Some(match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host,
    })
}

/// What a dialog asks, or `None` when the page was told to be quiet (or is gone).
fn dialog(
    c: &Ctx,
    kind: DialogKind,
    message: &NSString,
    default_text: &str,
    frame: &WKFrameInfo,
) -> Option<(Arc<Shared>, Ask)> {
    let uri = frame_address(frame);
    let muted = ui(|u| u.tabs.get(&c.id).is_none_or(|t| t.muted));
    let (false, Some(shared)) = (muted, c.shared.upgrade()) else {
        c.refused(Refused::Dialog, None, &uri);
        return None;
    };
    let host = if c.local.is_some() { None } else { Url::parse(&uri).ok().and_then(|u| host_of(&u)) };
    let ask = Ask::Dialog {
        dialog: kind,
        message: shown_text(&message.to_string(), MAX_MESSAGE),
        default_text: shown_text(default_text, MAX_MESSAGE),
        host,
    };
    Some((shared, ask))
}

pub fn alert(c: &Ctx, message: &NSString, frame: &WKFrameInfo, done: &DynBlock<dyn Fn()>) {
    match dialog(c, DialogKind::Alert, message, "", frame) {
        Some((shared, ask)) => hold(c.id, &shared, ask, Held::Alert(done.copy())),
        None => done.call(()),
    }
}

pub fn confirm(c: &Ctx, message: &NSString, frame: &WKFrameInfo, done: &DynBlock<dyn Fn(Bool)>) {
    match dialog(c, DialogKind::Confirm, message, "", frame) {
        Some((shared, ask)) => hold(c.id, &shared, ask, Held::Confirm(done.copy())),
        None => done.call((Bool::NO,)),
    }
}

pub fn prompt(
    c: &Ctx,
    message: &NSString,
    default_text: Option<&NSString>,
    frame: &WKFrameInfo,
    done: &DynBlock<dyn Fn(*mut NSString)>,
) {
    let default_text = default_text.map(|t| t.to_string()).unwrap_or_default();
    match dialog(c, DialogKind::Prompt, message, &default_text, frame) {
        Some((shared, ask)) => hold(c.id, &shared, ask, Held::Prompt(done.copy())),
        None => done.call((std::ptr::null_mut(),)),
    }
}

/// `<input type=file>`: the system's open panel as a sheet of the window, as WebView2 shows the
/// system's own dialog. What the user picks goes to the page; nothing else does.
pub fn open_panel(
    mtm: MainThreadMarker,
    web_view: &WKWebView,
    parameters: &WKOpenPanelParameters,
    done: &DynBlock<dyn Fn(*mut NSArray<NSURL>)>,
) {
    let Some(window) = web_view.window() else {
        done.call((std::ptr::null_mut(),));
        return;
    };
    let panel = NSOpenPanel::openPanel(mtm);
    panel.setCanChooseFiles(true);
    // SAFETY: plain getters on the main thread.
    unsafe {
        panel.setCanChooseDirectories(parameters.allowsDirectories());
        panel.setAllowsMultipleSelection(parameters.allowsMultipleSelection());
    }
    let done = done.copy();
    let shown = panel.clone();
    let block = RcBlock::new(move |response: NSModalResponse| {
        // `NSModalResponseOK`.
        if response == 1 {
            let urls = shown.URLs();
            done.call((Retained::as_ptr(&urls).cast_mut(),));
        } else {
            done.call((std::ptr::null_mut(),));
        }
    });
    panel.beginSheetModalForWindow_completionHandler(&window, &block);
}

// ---- Downloads ---------------------------------------------------------------------------

pub struct WatchIvars {
    tab: TabId,
    identity: Option<Identity>,
    local: bool,
    shared: Weak<Shared>,
    /// The prompt it was accepted on.
    id: Cell<Option<PromptId>>,
    /// Its progress is watched.
    observing: Cell<bool>,
}

define_class!(
    // SAFETY: NSObject may be subclassed; no Drop.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MonolithBrowserDownload"]
    #[ivars = WatchIvars]
    pub struct DownloadWatch;

    impl DownloadWatch {
        /// Its progress changed.
        #[unsafe(method(observeValueForKeyPath:ofObject:change:context:))]
        fn observe(
            &self,
            _key: Option<&NSString>,
            _object: Option<&AnyObject>,
            _change: Option<&NSDictionary>,
            _context: *mut c_void,
        ) {
            let (Some(id), Some(shared)) = (self.ivars().id.get(), self.ivars().shared.upgrade()) else { return };
            if MainThreadMarker::new().is_some() {
                report_download(&shared, id, None);
            } else {
                shared.post(move |shared, _| report_download(shared, id, None));
            }
        }
    }

    unsafe impl NSObjectProtocol for DownloadWatch {}

    unsafe impl WKDownloadDelegate for DownloadWatch {
        #[unsafe(method(download:decideDestinationUsingResponse:suggestedFilename:completionHandler:))]
        fn decide_destination(
            &self,
            download: &WKDownload,
            response: &NSURLResponse,
            suggested: &NSString,
            done: &DynBlock<dyn Fn(*mut NSURL)>,
        ) {
            self.destination(download, response, suggested, done);
        }

        /// Each hop of a download's redirects is asked of the policy.
        #[unsafe(method(download:willPerformHTTPRedirection:newRequest:decisionHandler:))]
        fn redirect(
            &self,
            _download: &WKDownload,
            _response: &NSHTTPURLResponse,
            request: &NSURLRequest,
            decide: &DynBlock<dyn Fn(WKDownloadRedirectPolicy)>,
        ) {
            let address = from_engine(&request.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default());
            match self.check(&address) {
                Ok(_) => decide.call((WKDownloadRedirectPolicy::Allow,)),
                Err(reason) => {
                    decide.call((WKDownloadRedirectPolicy::Cancel,));
                    self.refused(Refused::Download, Some(reason), &address);
                }
            }
        }

        #[unsafe(method(download:didReceiveAuthenticationChallenge:completionHandler:))]
        fn challenged(
            &self,
            _download: &WKDownload,
            challenge: &NSURLAuthenticationChallenge,
            handler: &DynBlock<dyn Fn(NSURLSessionAuthChallengeDisposition, *mut NSURLCredential)>,
        ) {
            let method = super::delegate::protection_space(challenge).map(|s| s.authenticationMethod().to_string());
            let answer = if method.as_deref() == Some("NSURLAuthenticationMethodServerTrust") {
                NSURLSessionAuthChallengeDisposition::PerformDefaultHandling
            } else {
                self.refused(Refused::SignInPrompt, None, "");
                NSURLSessionAuthChallengeDisposition::CancelAuthenticationChallenge
            };
            handler.call((answer, std::ptr::null_mut()));
        }

        #[unsafe(method(downloadDidFinish:))]
        fn finished(&self, download: &WKDownload) {
            self.ended(download, DownloadState::Done);
        }

        #[unsafe(method(download:didFailWithError:resumeData:))]
        fn failed(&self, download: &WKDownload, _error: &NSError, _resume: Option<&NSData>) {
            self.ended(download, DownloadState::Failed);
        }
    }
);

impl DownloadWatch {
    fn new(
        mtm: MainThreadMarker,
        shared: &Arc<Shared>,
        c: &Ctx,
        identity: Option<Identity>,
    ) -> Retained<DownloadWatch> {
        let ivars = WatchIvars {
            tab: c.id,
            identity,
            local: c.local.is_some(),
            shared: Arc::downgrade(shared),
            id: Cell::new(None),
            observing: Cell::new(false),
        };
        let this = DownloadWatch::alloc(mtm).set_ivars(ivars);
        // SAFETY: NSObject's initializer.
        unsafe { msg_send![super(this), init] }
    }

    fn check(&self, address: &str) -> Result<SiteClass, crate::policy::BlockReason> {
        let shared = self.ivars().shared.upgrade().ok_or(crate::policy::BlockReason::Invalid)?;
        if self.ivars().local {
            return Err(crate::policy::BlockReason::Offline);
        }
        shared.config.policy.get().check(address, RequestKind::Resource, crate::policy::TabScope::Web)
    }

    fn refused(&self, what: Refused, reason: Option<crate::policy::BlockReason>, uri: &str) {
        let Some(shared) = self.ivars().shared.upgrade() else { return };
        let host = Url::parse(uri).ok().and_then(|u| u.host_str().map(|h| h.chars().take(253).collect()));
        shared.emit(EngineEvent::Refused { tab: self.ivars().tab, what, reason, host });
    }

    /// Asks the user, with nothing written before the answer.
    fn destination(
        &self,
        download: &WKDownload,
        response: &NSURLResponse,
        suggested: &NSString,
        done: &DynBlock<dyn Fn(*mut NSURL)>,
    ) {
        let key = key_of(download);
        // SAFETY: plain getters on the main thread.
        let address = from_engine(
            &unsafe { download.originalRequest() }
                .and_then(|r| r.URL())
                .and_then(|u| u.absoluteString())
                .map(|s| s.to_string())
                .unwrap_or_default(),
        );
        let verdict = self.check(&address);
        let shared = self.ivars().shared.upgrade().filter(|s| s.config.downloads.is_some());
        let (Ok(_), Some(shared)) = (verdict, shared) else {
            done.call((std::ptr::null_mut(),));
            ui(|u| u.starting.retain(|s| s.key != key));
            self.refused(Refused::Download, verdict.err(), &address);
            return;
        };
        let name = safe_file_name(&suggested.to_string());
        let size = response.expectedContentLength();
        let url = Url::parse(&address).ok();
        let host = url.as_ref().and_then(|u| match u.scheme() {
            "blob" => Url::parse(u.path()).ok().and_then(|inner| host_of(&inner)),
            _ => host_of(u),
        });
        let ask = Ask::Download {
            file_name: name.clone(),
            host,
            size: (size >= 0).then_some(size as f64),
            runs: runs(&name),
        };
        hold(self.ivars().tab, &shared, ask, Held::Download { key, done: done.copy(), name });
    }

    fn watch_progress(&self, download: &WKDownload) {
        // SAFETY: plain calls on the main thread; undone in [`Self::stop_watching`] before the
        // download goes.
        unsafe {
            download.progress().addObserver_forKeyPath_options_context(
                self,
                ns_string!("completedUnitCount"),
                NSKeyValueObservingOptions::New,
                std::ptr::null_mut(),
            );
        }
        self.ivars().observing.set(true);
    }

    fn stop_watching(&self, download: &WKDownload) {
        if self.ivars().observing.replace(false) {
            // SAFETY: undoes [`Self::watch_progress`].
            unsafe { download.progress().removeObserver_forKeyPath(self, ns_string!("completedUnitCount")) };
        }
    }

    fn ended(&self, download: &WKDownload, state: DownloadState) {
        self.stop_watching(download);
        let key = key_of(download);
        ui(|u| u.starting.retain(|s| s.key != key));
        let (Some(id), Some(shared)) = (self.ivars().id.get(), self.ivars().shared.upgrade()) else { return };
        report_download(&shared, id, Some(state));
    }
}

/// A navigation became a download: it waits for WebKit to ask where it goes.
pub fn download_started(shared: &Arc<Shared>, mtm: MainThreadMarker, c: &Ctx, download: &WKDownload) {
    let identity = ui(|u| u.tabs.get(&c.id).map(|t| t.info.identity.clone()));
    let watch = DownloadWatch::new(mtm, shared, c, identity);
    // SAFETY: a plain setter on the main thread; the watch is kept as long as the download.
    unsafe { download.setDelegate(Some(objc2::runtime::ProtocolObject::from_ref(&*watch))) };
    // SAFETY: the download is valid; this keeps it.
    let Some(download) = (unsafe { Retained::retain(std::ptr::from_ref(download).cast_mut()) }) else { return };
    ui(|u| u.starting.push(Starting { key: key_of(&download), download, watch }));
}

fn accept_download(
    shared: &Arc<Shared>,
    _mtm: MainThreadMarker,
    tab: TabId,
    id: PromptId,
    key: usize,
    done: RcBlock<dyn Fn(*mut NSURL)>,
    name: String,
) -> EngineResult<()> {
    let target = || -> EngineResult<PathBuf> {
        let dir =
            shared.config.downloads.as_ref().filter(|d| d.is_absolute()).ok_or(EngineError::Download("folder"))?;
        std::fs::create_dir_all(dir).map_err(|_| EngineError::Download("folder"))?;
        let free = free_name(&name, |n| dir.join(n).symlink_metadata().is_ok()).ok_or(EngineError::Download("name"))?;
        Ok(dir.join(free))
    };
    let starting = ui(|u| u.starting.iter().position(|s| s.key == key).map(|at| u.starting.remove(at)));
    let (path, starting) = match (target(), starting) {
        (Ok(path), Some(starting)) => (path, starting),
        (Err(e), starting) => {
            done.call((std::ptr::null_mut(),));
            drop(starting);
            return Err(e);
        }
        (Ok(_), None) => {
            done.call((std::ptr::null_mut(),));
            return Err(EngineError::NoDownload);
        }
    };
    let file_name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or(name);
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
    starting.watch.ivars().id.set(Some(id));
    starting.watch.watch_progress(&starting.download);
    let identity = starting.watch.ivars().identity.clone().unwrap_or(Identity::Private);
    let info = DownloadInfo { id, tab, file_name, received: 0.0, total: None, state: DownloadState::Running };
    lock(&shared.downloads).insert(id, info);
    ui(|u| u.downloads.insert(id, Download { download: starting.download, watch: starting.watch, identity, path }));
    done.call((Retained::as_ptr(&url).cast_mut(),));
    report_download(shared, id, None);
    Ok(())
}

/// Reads a download's progress and reports it. `ended`: how it ended.
fn report_download(shared: &Arc<Shared>, id: PromptId, ended: Option<DownloadState>) {
    let Some(download) = ui(|u| u.downloads.get(&id).map(|d| d.download.clone())) else { return };
    let progress = download.progress();
    let (received, total) = (progress.completedUnitCount(), progress.totalUnitCount());
    let now = ended.unwrap_or(DownloadState::Running);
    let changed = {
        let mut all = lock(&shared.downloads);
        let Some(info) = all.get_mut(&id).filter(|i| i.state == DownloadState::Running) else { return };
        let before = info.clone();
        if received >= 0 {
            info.received = received as f64;
        }
        if total > 0 {
            info.total = Some(total as f64);
        }
        info.state = now;
        (*info != before || now == DownloadState::Running).then(|| info.clone())
    };
    if let Some(download) = changed {
        shared.emit(EngineEvent::Download { download });
    }
}

/// The identity was stopped: its downloads that still run are cancelled.
pub fn downloads_ended(shared: &Arc<Shared>, identity: &Identity) {
    let ids: Vec<PromptId> =
        ui(|u| u.downloads.iter().filter(|(_, d)| &d.identity == identity).map(|(id, _)| *id).collect());
    for id in ids {
        let _ = cancel_download(shared, id);
    }
}

pub fn cancel_download(shared: &Arc<Shared>, id: PromptId) -> EngineResult<()> {
    let (download, watch) =
        ui(|u| u.downloads.get(&id).map(|d| (d.download.clone(), d.watch.clone()))).ok_or(EngineError::NoDownload)?;
    // A completion that does nothing: WebKit may call one it was not given.
    let done = RcBlock::new(|_: *mut NSData| {});
    // SAFETY: a plain call on the main thread, with a block that outlives it.
    unsafe { download.cancel(Some(&done)) };
    watch.stop_watching(&download);
    report_download(shared, id, Some(DownloadState::Failed));
    Ok(())
}

pub fn download_path(id: PromptId) -> EngineResult<PathBuf> {
    ui(|u| u.downloads.get(&id).map(|d| d.path.clone())).ok_or(EngineError::NoDownload)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]
    use super::*;

    #[test]
    fn a_site_is_named_with_its_port() {
        let of = |u: &str| host_of(&Url::parse(u).unwrap());
        assert_eq!(of("http://localhost:5173/x"), Some("localhost:5173".into()));
        assert_eq!(of("https://tracker.example.org:443/issues"), Some("tracker.example.org".into()));
        assert_eq!(of("data:text/plain,x"), None);
    }
}
