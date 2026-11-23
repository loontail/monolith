//! The second viewer-origin transport: a WebView2 `WebResourceRequested` handler of our own
//! for `http://dardanus-view2.localhost/*`, installed on the main webview only. Tauri does
//! not list this host among its custom protocols, so `Webview::is_local_url` classifies IPC
//! from it as Remote (tauri 2.12.7 `webview/mod.rs`), and the ACL refuses app commands.
//! wry's own handler ignores URIs it does not own, so both handlers coexist.

use std::sync::Arc;
use std::time::Instant;

use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL, ICoreWebView2_22,
};
use webview2_com::{WebResourceRequestedEventHandler, take_pwstr};
use windows::Win32::UI::Shell::SHCreateMemStream;
use windows::core::{HSTRING, Interface, PWSTR};

use crate::{Shared, viewproto};

pub const ORIGIN: &str = "http://dardanus-view2.localhost";

pub fn install(pw: &tauri::webview::PlatformWebview, s: Arc<Shared>) {
    // SAFETY: COM calls on the webview's own thread (with_webview runs on the main thread).
    unsafe {
        let core = match pw.controller().CoreWebView2() {
            Ok(c) => c,
            Err(e) => {
                eprintln!("rawview: no CoreWebView2: {e}");
                return;
            }
        };
        let env = pw.environment();
        let filter = HSTRING::from(format!("{ORIGIN}/*"));
        let added = match core.cast::<ICoreWebView2_22>() {
            Ok(c22) => c22.AddWebResourceRequestedFilterWithRequestSourceKinds(
                &filter,
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
            ),
            Err(_) => core.AddWebResourceRequestedFilter(&filter, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL),
        };
        if let Err(e) = added {
            eprintln!("rawview: filter: {e}");
            return;
        }
        let mut token = 0i64;
        let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let req = args.Request()?;
            let mut uri = PWSTR::null();
            req.Uri(&mut uri)?;
            let uri = take_pwstr(uri);
            let Some(rest) = uri.strip_prefix(ORIGIN) else { return Ok(()) };
            let start = Instant::now();
            let t_ms = s.now_ms();
            let mut method = PWSTR::null();
            req.Method(&mut method)?;
            let method = take_pwstr(method);
            let headers = req.Headers()?;
            let get = |name: &str| -> Option<String> {
                let mut v = PWSTR::null();
                headers.GetHeader(&HSTRING::from(name), &mut v).ok()?;
                Some(take_pwstr(v))
            };
            let (path, query) = rest.split_once('?').unwrap_or((rest, ""));
            let path = if path.is_empty() { "/" } else { path };
            let served = viewproto::serve(&s, &method, path, query);
            viewproto::record(
                &s,
                "view2",
                "main",
                &method,
                rest,
                get("Origin"),
                get("Sec-Fetch-Dest"),
                &served,
                start,
                t_ms,
            );
            let mut hdrs = String::new();
            for (k, v) in &served.headers {
                hdrs.push_str(&format!("{k}: {v}\r\n"));
            }
            let stream = if served.body.is_empty() { None } else { SHCreateMemStream(Some(&served.body)) };
            let reason = match served.status {
                200 => "OK",
                404 => "Not Found",
                405 => "Method Not Allowed",
                _ => "Error",
            };
            let resp = env.CreateWebResourceResponse(
                stream.as_ref(),
                served.status as i32,
                &HSTRING::from(reason),
                &HSTRING::from(hdrs),
            )?;
            args.SetResponse(&resp)?;
            Ok(())
        }));
        if let Err(e) = core.add_WebResourceRequested(&handler, &mut token) {
            eprintln!("rawview: handler: {e}");
        }
    }
}
