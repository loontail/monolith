//! A local page's request handler: every request of its page on [`super::LOCAL_SCHEME`] is
//! answered from its [`LocalSite`] (the file read off the main thread), with the same headers as
//! on Windows. The site sees `https://<host>/...` addresses; the handler answers nothing of
//! another host.

use std::sync::{Arc, Weak};

use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2::{AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
use objc2_foundation::{NSData, NSDictionary, NSHTTPURLResponse, NSObject, NSObjectProtocol, NSString, ns_string};
use objc2_web_kit::{WKURLSchemeHandler, WKURLSchemeTask, WKWebView};
use url::Url;

use super::{Shared, from_engine, ui};
use crate::engine::{EngineEvent, Refused, TabId};
use crate::local::{LocalAnswer, LocalSite, MAX_REPORT, not_found, reported_host};
use crate::policy::BlockReason;

/// A request whose file is being read.
pub struct Pending {
    task: Retained<ProtocolObject<dyn WKURLSchemeTask>>,
}

pub struct SchemeIvars {
    tab: TabId,
    site: LocalSite,
    shared: Weak<Shared>,
}

define_class!(
    // SAFETY: NSObject may be subclassed; no Drop.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "MonolithBrowserLocalScheme"]
    #[ivars = SchemeIvars]
    pub struct LocalScheme;

    unsafe impl NSObjectProtocol for LocalScheme {}

    unsafe impl WKURLSchemeHandler for LocalScheme {
        #[unsafe(method(webView:startURLSchemeTask:))]
        fn start(&self, _web_view: &WKWebView, task: &ProtocolObject<dyn WKURLSchemeTask>) {
            self.serve(task);
        }

        /// The page no longer wants it: it is never answered.
        #[unsafe(method(webView:stopURLSchemeTask:))]
        fn stop(&self, _web_view: &WKWebView, task: &ProtocolObject<dyn WKURLSchemeTask>) {
            let gone = std::ptr::from_ref(task);
            ui(|u| u.local_tasks.retain(|_, p| !std::ptr::eq(&*p.task, gone)));
        }
    }
);

impl LocalScheme {
    pub fn new(mtm: MainThreadMarker, shared: &Arc<Shared>, tab: TabId, site: LocalSite) -> Retained<LocalScheme> {
        let this = LocalScheme::alloc(mtm).set_ivars(SchemeIvars { tab, site, shared: Arc::downgrade(shared) });
        // SAFETY: NSObject's initializer.
        unsafe { msg_send![super(this), init] }
    }

    fn serve(&self, task: &ProtocolObject<dyn WKURLSchemeTask>) {
        let ivars = self.ivars();
        // SAFETY: plain getters on the main thread.
        let (raw, method, body) = unsafe {
            let request = task.request();
            let raw = request.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
            let method = request.HTTPMethod().map_or_else(|| "GET".to_string(), |m| m.to_string());
            (raw, method, request.HTTPBody())
        };
        let url = Url::parse(&from_engine(&raw)).ok();
        if let Some(url) = &url
            && ivars.site.is_report(&method, url)
        {
            self.blocked_load(body.as_deref());
        }
        // SAFETY: the task is valid; this keeps it until it is answered or stopped.
        let Some(task) = (unsafe { Retained::retain(std::ptr::from_ref(task).cast_mut()) }) else { return };
        let key = ui(|u| {
            u.next_local += 1;
            let key = u.next_local;
            u.local_tasks.insert(key, Pending { task });
            key
        });
        let Some(shared) = ivars.shared.upgrade() else { return answer(key, not_found()) };
        let (site, back) = (ivars.site.clone(), Arc::downgrade(&shared));
        let queued = shared.read(Box::new(move || {
            let answer_ = match &url {
                Some(url) => site.answer(&method, url),
                None => not_found(),
            };
            if let Some(shared) = back.upgrade() {
                shared.post(move |_, _| answer(key, answer_));
            }
        }));
        if !queued {
            answer(key, not_found());
        }
    }

    /// A local page's policy stopped a load: the host it asked for is reported like one the
    /// rules stopped.
    fn blocked_load(&self, body: Option<&NSData>) {
        let Some(body) = body else { return };
        let bytes = body.to_vec();
        let Some(host) = reported_host(&bytes[..bytes.len().min(MAX_REPORT)]) else { return };
        let Some(shared) = self.ivars().shared.upgrade() else { return };
        shared.emit(EngineEvent::Refused {
            tab: self.ivars().tab,
            what: Refused::Request,
            reason: Some(BlockReason::Offline),
            host: Some(host.chars().take(253).collect()),
        });
    }
}

/// Answers a request, unless the page stopped it meanwhile.
fn answer(key: u64, answer: LocalAnswer) {
    let Some(pending) = ui(|u| u.local_tasks.remove(&key)) else { return };
    let task = pending.task;
    // SAFETY: plain calls on the main thread, on a task WebKit has not stopped.
    unsafe {
        let Some(url) = task.request().URL() else { return };
        let keys: Vec<Retained<NSString>> = answer.headers.iter().map(|(k, _)| NSString::from_str(k)).collect();
        let values: Vec<Retained<NSString>> = answer.headers.iter().map(|(_, v)| NSString::from_str(v)).collect();
        let keys: Vec<&NSString> = keys.iter().map(|k| &**k).collect();
        let values: Vec<&NSString> = values.iter().map(|v| &**v).collect();
        let headers = NSDictionary::from_slices(&keys, &values);
        let response = NSHTTPURLResponse::initWithURL_statusCode_HTTPVersion_headerFields(
            NSHTTPURLResponse::alloc(),
            &url,
            answer.status as isize,
            Some(ns_string!("HTTP/1.1")),
            Some(&headers),
        );
        let Some(response) = response else { return };
        task.didReceiveResponse(&response);
        if !answer.body.is_empty() {
            task.didReceiveData(&NSData::with_bytes(&answer.body));
        }
        task.didFinish();
    }
}
