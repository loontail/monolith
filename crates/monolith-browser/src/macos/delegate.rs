//! One tab's delegate: its navigation policy (where every page, frame and window is asked of the
//! policy), its shown state, its new windows and what its page asks the user (handed to
//! [`super::ask`]). WebKit holds delegates weakly: the tab keeps it.

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::ffi::c_void;
use std::sync::{Arc, Weak};

use block2::DynBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, ProtocolObject, Sel};
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
use objc2_foundation::{
    NSArray, NSDictionary, NSError, NSHTTPURLResponse, NSKeyValueObservingOptions, NSObject,
    NSObjectNSKeyValueObserverRegistration, NSObjectProtocol, NSString, NSURL, NSURLAuthenticationChallenge,
    NSURLCredential, NSURLProtectionSpace, NSURLSessionAuthChallengeDisposition, ns_string,
};
use objc2_web_kit::{
    WKDownload, WKFrameInfo, WKMediaCaptureType, WKNavigation, WKNavigationAction, WKNavigationActionPolicy,
    WKNavigationDelegate, WKNavigationResponse, WKNavigationResponsePolicy, WKNavigationType, WKOpenPanelParameters,
    WKPermissionDecision, WKSecurityOrigin, WKUIDelegate, WKWebView, WKWebViewConfiguration, WKWindowFeatures,
};
use url::Url;

use super::views::PageView;
use super::{Shared, adopt_popup, ask, close_tab, find, from_engine, load, scope_of, tab_ready, ui, update_tab, zoom};
use crate::engine::{CloseReason, EngineEvent, LoadError, Refused, TabId, TabInfo};
use crate::local::LocalSite;
use crate::policy::{BlockReason, MAX_ADDRESS, RequestKind, SiteClass, TabScope};

/// What the tab shows that WebKit changes without a navigation (a title, `pushState`).
const OBSERVED: [&str; 4] = ["title", "URL", "canGoBack", "canGoForward"];

/// The kinds of refusals a tab has logged.
type Logged = BTreeSet<(Refused, Option<BlockReason>)>;

/// What a delegate needs: the tab and the engine, which may be gone.
pub struct Ctx {
    pub id: TabId,
    pub shared: Weak<Shared>,
    pub local: Option<LocalSite>,
    /// Refusals already in the log: each kind once per tab, so a page cannot fill it.
    logged: RefCell<Logged>,
}

impl Ctx {
    pub fn refused(&self, what: Refused, reason: Option<BlockReason>, uri: &str) {
        let Some(shared) = self.shared.upgrade() else { return };
        let host = Url::parse(uri).ok().and_then(|u| u.host_str().map(|h| h.chars().take(253).collect()));
        if self.logged.borrow_mut().insert((what, reason)) {
            tracing::info!(
                tab = self.id.0,
                what = ?what,
                reason = reason.map_or("", BlockReason::as_str),
                "browser: refused (later ones of this kind are not logged)"
            );
        }
        shared.emit(EngineEvent::Refused { tab: self.id, what, reason, host });
    }

    /// The policy's answer for this tab (`uri` as the host sees it); refused when the engine is
    /// gone.
    pub fn check(&self, uri: &str, kind: RequestKind) -> Result<SiteClass, BlockReason> {
        let Some(shared) = self.shared.upgrade() else { return Err(BlockReason::Invalid) };
        shared.config.policy.get().check(uri, kind, scope_of(self.local.as_ref()))
    }

    /// The user followed a link out of a local page: the host asks before it goes anywhere.
    fn left_local_page(&self, uri: &str) {
        let Some(shared) = self.shared.upgrade() else { return };
        let web = shared.config.policy.get().check(uri, RequestKind::Page, TabScope::Web);
        let a_site = matches!(web, Ok(SiteClass::Loopback | SiteClass::Private | SiteClass::External));
        if self.local.is_some() && a_site && uri.len() <= MAX_ADDRESS && uri.starts_with("http") {
            shared.emit(EngineEvent::Link { tab: self.id, url: uri.to_string() });
        }
    }

    fn update(&self, change: impl FnOnce(&mut TabInfo)) {
        if let Some(shared) = self.shared.upgrade() {
            update_tab(&shared, self.id, change);
        }
    }

    fn mark(&self, change: impl FnOnce(&mut super::Tab)) {
        ui(|u| {
            if let Some(t) = u.tabs.get_mut(&self.id) {
                change(t);
            }
        });
    }
}

fn text(s: Option<Retained<NSString>>) -> String {
    s.map(|s| s.to_string()).unwrap_or_default()
}

fn address_of(url: Option<Retained<NSURL>>) -> String {
    from_engine(&text(url.and_then(|u| u.absoluteString())))
}

/// The address of the page a frame shows.
pub fn frame_address(frame: &WKFrameInfo) -> String {
    // SAFETY: plain getters on the main thread.
    address_of(unsafe { frame.request() }.URL())
}

/// A challenge's protection space. WebKit's challenge is a wrapper that forwards its methods to
/// the challenge it holds, so the class itself has none: the message is sent without objc2's
/// check that it has, which would refuse it.
pub fn protection_space(challenge: &NSURLAuthenticationChallenge) -> Option<Retained<NSURLProtectionSpace>> {
    type Send = unsafe extern "C-unwind" fn(*const NSURLAuthenticationChallenge, Sel) -> *mut NSURLProtectionSpace;
    // SAFETY: `protectionSpace` takes no argument and returns an object or nil, which this
    // retains; `objc_msgSend` called with the method's own signature.
    unsafe {
        let send: Send = std::mem::transmute(objc2::ffi::objc_msgSend as unsafe extern "C-unwind" fn());
        Retained::retain(send(std::ptr::from_ref(challenge), objc2::sel!(protectionSpace)))
    }
}

/// Why a page did not load, from WebKit's error.
fn load_error(domain: &str, code: isize) -> LoadError {
    if domain != "NSURLErrorDomain" {
        return LoadError::Other;
    }
    match code {
        -1206..=-1200 => LoadError::Certificate,
        -1003 | -1006 => LoadError::NotFound,
        -1004 | -1005 => LoadError::Refused,
        -1001 => LoadError::Timeout,
        -1009 | -1018 | -1020 => LoadError::Disconnected,
        _ => LoadError::Other,
    }
}

define_class!(
    // SAFETY: NSObject may be subclassed; no Drop.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MonolithBrowserTabDelegate"]
    #[ivars = Ctx]
    pub struct TabDelegate;

    impl TabDelegate {
        /// One of [`OBSERVED`] changed.
        #[unsafe(method(observeValueForKeyPath:ofObject:change:context:))]
        fn observe(
            &self,
            _key: Option<&NSString>,
            _object: Option<&AnyObject>,
            _change: Option<&NSDictionary>,
            _context: *mut c_void,
        ) {
            self.ivars().update(|_| {});
        }
    }

    unsafe impl NSObjectProtocol for TabDelegate {}

    unsafe impl WKNavigationDelegate for TabDelegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide_action(
            &self,
            _web_view: &WKWebView,
            action: &WKNavigationAction,
            handler: &DynBlock<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            handler.call((self.decide(action),));
        }

        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn decide_response(
            &self,
            _web_view: &WKWebView,
            response: &WKNavigationResponse,
            handler: &DynBlock<dyn Fn(WKNavigationResponsePolicy)>,
        ) {
            // SAFETY: plain getters on the main thread.
            let (shows, attachment) = unsafe {
                let r = response.response();
                let attachment = r
                    .downcast_ref::<NSHTTPURLResponse>()
                    .and_then(|h| h.valueForHTTPHeaderField(ns_string!("Content-Disposition")))
                    .is_some_and(|d| d.to_string().trim_start().to_ascii_lowercase().starts_with("attachment"));
                (response.canShowMIMEType(), attachment)
            };
            let policy = if shows && !attachment { WKNavigationResponsePolicy::Allow } else { WKNavigationResponsePolicy::Download };
            handler.call((policy,));
        }

        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn started(&self, web_view: &WKWebView, _navigation: Option<&WKNavigation>) {
            let c = self.ivars();
            // SAFETY: a plain getter on the main thread.
            let address = address_of(unsafe { web_view.URL() });
            // The page is left: what it asked is refused, and it may ask anew.
            if let Some(shared) = c.shared.upgrade() {
                ask::refuse_all(&shared, c.id, false);
            }
            c.mark(|t| {
                (t.stopped, t.replaced) = (false, false);
                t.navigating = address;
                t.bad_certificate = false;
                t.downloaded = false;
                t.muted = false;
            });
            c.update(|t| {
                t.loading = true;
                t.error = None;
            });
        }

        #[unsafe(method(webView:didReceiveServerRedirectForProvisionalNavigation:))]
        fn redirected(&self, web_view: &WKWebView, _navigation: Option<&WKNavigation>) {
            // SAFETY: a plain getter on the main thread.
            let address = address_of(unsafe { web_view.URL() });
            self.ivars().mark(|t| t.navigating = address);
        }

        /// A new document: the search of the last one ends, and it is shown at its site's zoom.
        #[unsafe(method(webView:didCommitNavigation:))]
        fn committed(&self, _web_view: &WKWebView, _navigation: Option<&WKNavigation>) {
            let c = self.ivars();
            let Some(shared) = c.shared.upgrade() else { return };
            let mtm = self.mtm();
            find::stop(&shared, mtm, c.id);
            c.update(|t| t.document = t.document.wrapping_add(1));
            zoom::document(&shared, c.id);
            tab_ready(&shared, mtm, c.id);
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn finished(&self, _web_view: &WKWebView, _navigation: Option<&WKNavigation>) {
            self.completed(None);
        }

        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed_early(&self, _web_view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
            self.completed(Some(error));
        }

        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn failed(&self, _web_view: &WKWebView, _navigation: Option<&WKNavigation>, error: &NSError) {
            self.completed(Some(error));
        }

        /// The system checks certificates; a sign-in prompt and a client certificate are refused,
        /// and so is the system's own sign-in (Kerberos, NTLM) for a site.
        #[unsafe(method(webView:didReceiveAuthenticationChallenge:completionHandler:))]
        fn challenged(
            &self,
            _web_view: &WKWebView,
            challenge: &NSURLAuthenticationChallenge,
            handler: &DynBlock<dyn Fn(NSURLSessionAuthChallengeDisposition, *mut NSURLCredential)>,
        ) {
            let Some(space) = protection_space(challenge) else {
                handler.call((NSURLSessionAuthChallengeDisposition::CancelAuthenticationChallenge, std::ptr::null_mut()));
                return;
            };
            let (method, host) = (space.authenticationMethod().to_string(), space.host().to_string());
            let c = self.ivars();
            let uri = format!("https://{host}/");
            let answer = match method.as_str() {
                "NSURLAuthenticationMethodServerTrust" => NSURLSessionAuthChallengeDisposition::PerformDefaultHandling,
                "NSURLAuthenticationMethodClientCertificate" => {
                    c.refused(Refused::ClientCertificate, None, "");
                    NSURLSessionAuthChallengeDisposition::CancelAuthenticationChallenge
                }
                _ => {
                    c.refused(Refused::SignInPrompt, None, &uri);
                    NSURLSessionAuthChallengeDisposition::CancelAuthenticationChallenge
                }
            };
            handler.call((answer, std::ptr::null_mut()));
        }

        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn crashed(&self, _web_view: &WKWebView) {
            tracing::warn!(tab = self.ivars().id.0, "browser: a page's process ended");
            self.ivars().update(|t| {
                t.crashed = true;
                t.loading = false;
            });
        }

        #[unsafe(method(webView:navigationAction:didBecomeDownload:))]
        fn action_download(&self, _web_view: &WKWebView, action: &WKNavigationAction, download: &WKDownload) {
            // SAFETY: plain getters on the main thread.
            let address = address_of(unsafe { action.request() }.URL());
            self.became_download(&address, download);
        }

        #[unsafe(method(webView:navigationResponse:didBecomeDownload:))]
        fn response_download(&self, _web_view: &WKWebView, response: &WKNavigationResponse, download: &WKDownload) {
            // SAFETY: plain getters on the main thread.
            let address = address_of(unsafe { response.response().URL() });
            self.became_download(&address, download);
        }
    }

    unsafe impl WKUIDelegate for TabDelegate {
        /// A new window becomes a tab of the opener's identity, so `window.opener` and the cookies
        /// carry over (an OAuth popup on a dev server). WebKit asks only for one the user opened
        /// (pages cannot open windows by themselves); a local page opens none.
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn create_web_view(
            &self,
            _web_view: &WKWebView,
            config: &WKWebViewConfiguration,
            action: &WKNavigationAction,
            _features: &WKWindowFeatures,
        ) -> Option<Retained<WKWebView>> {
            self.new_window(config, action)
        }

        #[unsafe(method(webViewDidClose:))]
        fn closed(&self, _web_view: &WKWebView) {
            let c = self.ivars();
            if let Some(shared) = c.shared.upgrade() {
                close_tab(&shared, self.mtm(), c.id, CloseReason::Page);
            }
        }

        #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn alert(&self, _web_view: &WKWebView, message: &NSString, frame: &WKFrameInfo, done: &DynBlock<dyn Fn()>) {
            ask::alert(self.ivars(), message, frame, done);
        }

        #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn confirm(
            &self,
            _web_view: &WKWebView,
            message: &NSString,
            frame: &WKFrameInfo,
            done: &DynBlock<dyn Fn(objc2::runtime::Bool)>,
        ) {
            ask::confirm(self.ivars(), message, frame, done);
        }

        #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
        fn prompt(
            &self,
            _web_view: &WKWebView,
            message: &NSString,
            default_text: Option<&NSString>,
            frame: &WKFrameInfo,
            done: &DynBlock<dyn Fn(*mut NSString)>,
        ) {
            ask::prompt(self.ivars(), message, default_text, frame, done);
        }

        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        fn media(
            &self,
            _web_view: &WKWebView,
            origin: &WKSecurityOrigin,
            frame: &WKFrameInfo,
            kind: WKMediaCaptureType,
            decide: &DynBlock<dyn Fn(WKPermissionDecision)>,
        ) {
            ask::media(self.ivars(), origin, frame, kind, decide);
        }

        /// `<input type=file>`: the system's own panel, on the user's click in the page.
        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn open_panel(
            &self,
            web_view: &WKWebView,
            parameters: &WKOpenPanelParameters,
            _frame: &WKFrameInfo,
            done: &DynBlock<dyn Fn(*mut NSArray<NSURL>)>,
        ) {
            ask::open_panel(self.mtm(), web_view, parameters, done);
        }
    }
);

impl TabDelegate {
    pub fn new(
        mtm: MainThreadMarker,
        shared: &Arc<Shared>,
        id: TabId,
        local: Option<LocalSite>,
    ) -> Retained<TabDelegate> {
        let ctx = Ctx { id, shared: Arc::downgrade(shared), local, logged: RefCell::default() };
        let this = TabDelegate::alloc(mtm).set_ivars(ctx);
        // SAFETY: NSObject's initializer.
        unsafe { msg_send![super(this), init] }
    }

    fn new_window(&self, config: &WKWebViewConfiguration, action: &WKNavigationAction) -> Option<Retained<WKWebView>> {
        let c = self.ivars();
        // SAFETY: plain getters on the main thread.
        let address = address_of(unsafe { action.request() }.URL());
        let asked = if address.is_empty() { "about:blank".to_string() } else { address };
        let verdict = c
            .check(&asked, RequestKind::NewWindow)
            .and_then(|_| if c.local.is_none() { Ok(()) } else { Err(BlockReason::NewWindow) });
        if let Err(reason) = verdict {
            // SAFETY: as above.
            let by_user = unsafe { action.navigationType() } == WKNavigationType::LinkActivated;
            if c.local.is_some() && by_user && self.local_window(&asked) {
                return None;
            }
            c.refused(Refused::NewWindow, Some(reason), &asked);
            return None;
        }
        let shared = c.shared.upgrade()?;
        let mtm = self.mtm();
        match adopt_popup(&shared, mtm, c.id, config) {
            Ok(view) => {
                let id = view.id();
                // A blank window loads nothing: its opener writes on it.
                if asked.starts_with("about:blank") {
                    tab_ready(&shared, mtm, id);
                }
                Some(Retained::into_super(view))
            }
            Err(e) => {
                tracing::info!(tab = c.id.0, code = e.code(), "browser: a new window could not open");
                c.refused(Refused::NewWindow, None, &asked);
                None
            }
        }
    }

    /// The policy's decision on a navigation of a page, a frame or a new window.
    fn decide(&self, action: &WKNavigationAction) -> WKNavigationActionPolicy {
        let c = self.ivars();
        // SAFETY: plain getters on the main thread.
        let (raw, target, by_user, download) = unsafe {
            let url = action.request().URL();
            let raw = text(url.as_ref().and_then(|u| u.absoluteString()));
            (
                raw,
                action.targetFrame(),
                action.navigationType() == WKNavigationType::LinkActivated,
                action.shouldPerformDownload(),
            )
        };
        // `window.open()` without an address asks for a blank window.
        let address = if raw.is_empty() { "about:blank".to_string() } else { from_engine(&raw) };
        // SAFETY: as above.
        let kind = match &target {
            None => RequestKind::NewWindow,
            Some(frame) if unsafe { frame.isMainFrame() } => RequestKind::Page,
            Some(_) => RequestKind::Frame,
        };
        match c.check(&address, kind) {
            Ok(class) => {
                // A local page's own host asked for as a web address: its own scheme instead.
                if kind == RequestKind::Page
                    && c.local.is_some()
                    && class == SiteClass::LocalPage
                    && raw.starts_with("https:")
                {
                    if let (Some(shared), Ok(url)) = (c.shared.upgrade(), Url::parse(&address)) {
                        let _ = load(&shared, c.id, &url);
                    }
                    return WKNavigationActionPolicy::Cancel;
                }
                if download && kind != RequestKind::NewWindow {
                    WKNavigationActionPolicy::Download
                } else {
                    WKNavigationActionPolicy::Allow
                }
            }
            Err(reason) => {
                // A local page's link with a target: its own folder loads here, a site goes to the host.
                if kind == RequestKind::NewWindow && c.local.is_some() && by_user && self.local_window(&address) {
                    return WKNavigationActionPolicy::Cancel;
                }
                let what = match kind {
                    RequestKind::Frame => Refused::Frame,
                    RequestKind::NewWindow => Refused::NewWindow,
                    RequestKind::Page | RequestKind::Resource => Refused::Navigation,
                };
                c.refused(what, Some(reason), &address);
                if reason == BlockReason::Offline && kind == RequestKind::Page && by_user {
                    c.left_local_page(&address);
                }
                WKNavigationActionPolicy::Cancel
            }
        }
    }

    /// A local page opens no window: the user's click on a link of its own folder loads in the
    /// same tab, and one to a site is handed to the host. `false` when neither fits.
    fn local_window(&self, address: &str) -> bool {
        let c = self.ivars();
        if c.check(address, RequestKind::Page) == Ok(SiteClass::LocalPage) {
            let (Some(shared), Ok(url)) = (c.shared.upgrade(), Url::parse(address)) else { return false };
            return load(&shared, c.id, &url).is_ok();
        }
        c.left_local_page(address);
        false
    }

    /// A navigation ended, well (`None`) or not.
    fn completed(&self, error: Option<&NSError>) {
        let c = self.ivars();
        let ok = error.is_none();
        let (domain, code) = error.map_or((String::new(), 0), |e| (e.domain().to_string(), e.code()));
        // Cancelled: by the user, by the policy, by another navigation, or turned into a download.
        let mut cancelled =
            (domain == "NSURLErrorDomain" && code == -999) || (domain == "WebKitErrorDomain" && code == 102);
        // The guard's rules blocked a page (a redirect to a refused host, say).
        if domain == "WebKitErrorDomain" && code == 104 {
            cancelled = true;
            let failing = error.and_then(|e| {
                e.userInfo()
                    .objectForKey(ns_string!("NSErrorFailingURLStringKey"))
                    .and_then(|o| o.downcast::<NSString>().ok())
                    .map(|s| s.to_string())
            });
            let address = failing.map(|f| from_engine(&f)).unwrap_or_default();
            c.refused(Refused::Navigation, c.check(&address, RequestKind::Page).err(), &address);
        }
        let error = load_error(&domain, code);
        if !ok && error == LoadError::Certificate {
            let navigating = ui(|u| u.tabs.get(&c.id).map(|t| t.navigating.clone())).unwrap_or_default();
            c.mark(|t| t.bad_certificate = true);
            c.refused(Refused::Certificate, None, &navigating);
        }
        let (certificate, quiet, replaced) = ui(|u| {
            u.tabs
                .get(&c.id)
                .map_or((false, false, false), |t| (t.bad_certificate, t.downloaded || t.stopped, t.replaced))
        });
        if replaced && !ok {
            // The tab still loads: what was entered last starts now.
            return;
        }
        c.update(|t| {
            t.loading = false;
            if certificate && !ok {
                t.error = Some(LoadError::Certificate);
            } else if !cancelled && !quiet {
                t.error = (!ok).then_some(error);
            }
            t.crashed &= !ok;
        });
        if let Some(shared) = c.shared.upgrade() {
            tab_ready(&shared, self.mtm(), c.id);
        }
    }

    /// The navigation under way turned into a download: the page stays, and nothing failed.
    fn became_download(&self, address: &str, download: &WKDownload) {
        let c = self.ivars();
        let own = ui(|u| {
            u.tabs.get_mut(&c.id).is_some_and(|t| {
                t.downloaded |= t.navigating == address;
                t.downloaded
            })
        });
        if own {
            c.update(|t| {
                t.loading = false;
                t.error = None;
            });
        }
        if let Some(shared) = c.shared.upgrade() {
            ask::download_started(&shared, self.mtm(), c, download);
        }
    }
}

/// Hands the page to its delegate and watches what changes without a navigation.
pub fn arm(view: &PageView, delegate: &TabDelegate) {
    // SAFETY: plain calls on the main thread; the tab keeps the delegate as long as the page, and
    // [`disarm`] undoes this before either goes.
    unsafe {
        view.setNavigationDelegate(Some(ProtocolObject::from_ref(delegate)));
        view.setUIDelegate(Some(ProtocolObject::from_ref(delegate)));
        for key in OBSERVED {
            view.addObserver_forKeyPath_options_context(
                delegate,
                &NSString::from_str(key),
                NSKeyValueObservingOptions::New,
                std::ptr::null_mut(),
            );
        }
    }
}

pub fn disarm(view: &PageView, delegate: &TabDelegate) {
    // SAFETY: undoes [`arm`], on the main thread.
    unsafe {
        for key in OBSERVED {
            view.removeObserver_forKeyPath(delegate, &NSString::from_str(key));
        }
        view.setNavigationDelegate(None);
        view.setUIDelegate(None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_have_the_reasons_the_host_knows() {
        assert_eq!(load_error("NSURLErrorDomain", -1202), LoadError::Certificate);
        assert_eq!(load_error("NSURLErrorDomain", -1003), LoadError::NotFound);
        assert_eq!(load_error("NSURLErrorDomain", -1004), LoadError::Refused);
        assert_eq!(load_error("NSURLErrorDomain", -1001), LoadError::Timeout);
        assert_eq!(load_error("NSURLErrorDomain", -1009), LoadError::Disconnected);
        assert_eq!(load_error("NSURLErrorDomain", -1100), LoadError::Other);
        assert_eq!(load_error("WebKitErrorDomain", -1202), LoadError::Other);
    }
}
