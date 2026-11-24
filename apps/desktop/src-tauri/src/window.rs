//! The main window. Its config lives in tauri.conf.json with `create: false`; it is built
//! here so the webview gets Dardanus's navigation, new-window and download policies and
//! its own data folder (brief 9.2, 9.5). WebView2's browser accelerator keys are off
//! (Ctrl+F find, Ctrl+P print, Ctrl+R / F5 reload, Ctrl+G, zoom, F12 ...), so these keys
//! reach the page and the terminal; devtools exist in debug builds only. Its form autofill is
//! off, so nothing typed is written to the webview's own files. The viewer frames' handler goes
//! on the same webview (viewproto.rs, ADR 0022).

use std::path::PathBuf;
use std::sync::Arc;

use anyhow::Context;
use tauri::webview::NewWindowResponse;
use tauri::{App, WebviewWindowBuilder};

use crate::{fsproto, navigation, viewproto};

pub const MAIN_LABEL: &str = "main";
/// The main window's title (tauri.conf.json); a second instance finds the window by it.
pub const MAIN_TITLE: &str = "Dardanus";

pub fn create_main(app: &App, data_dir: PathBuf, viewers: &Arc<viewproto::ViewerHost>) -> anyhow::Result<()> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_LABEL)
        .cloned()
        .context("tauri.conf.json has no window labelled \"main\"")?;
    // The Vite dev server is an allowed origin only in development builds (`tauri dev`).
    let dev_url = if cfg!(dev) { app.config().build.dev_url.clone() } else { None };
    // The viewer pages may be framed by the app origin only (and the dev server in `tauri dev`).
    let pages = Arc::new(viewproto::Pages::embedded(&fsproto::origins(app.config().build.dev_url.as_ref())));
    let viewers = Arc::clone(viewers);

    WebviewWindowBuilder::from_config(app.handle(), &config)?
        .on_navigation(move |url| {
            let allowed = navigation::is_allowed(url, dev_url.as_ref());
            if !allowed {
                tracing::warn!(scheme = url.scheme(), host = url.host_str().unwrap_or(""), "navigation blocked");
            }
            allowed
        })
        .on_new_window(|url, _features| {
            tracing::warn!(scheme = url.scheme(), host = url.host_str().unwrap_or(""), "new window blocked");
            NewWindowResponse::Deny
        })
        .on_download(|_webview, _event| {
            tracing::warn!("download blocked");
            false
        })
        .devtools(cfg!(debug_assertions))
        // WebView2 keeps what is typed into plain text fields in its own database on disk,
        // `autocomplete="off"` or not (W4-07 saw it): a token in a URL or an argument must not
        // get there. Passwords are never saved (WebView2's default).
        .general_autofill_enabled(false)
        .data_directory(data_dir)
        .build()
        .context("cannot create the main window")?
        .with_webview(move |webview| {
            disable_browser_keys(&webview);
            // W4-01: the viewer frames' origin, answered by our own handler (viewproto.rs).
            viewproto::install(&webview, pages, &viewers);
        })
        .context("cannot reach the main webview")?;
    Ok(())
}

/// Turns WebView2's browser accelerator keys off (runs on the UI thread).
#[cfg(windows)]
fn disable_browser_keys(webview: &tauri::webview::PlatformWebview) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
    use windows::core::Interface;
    // SAFETY: COM calls on the WebView2 objects tauri hands us, on the thread that owns them.
    let result = unsafe {
        webview
            .controller()
            .CoreWebView2()
            .and_then(|core| core.Settings())
            .and_then(|settings| settings.cast::<ICoreWebView2Settings3>())
            .and_then(|settings| settings.SetAreBrowserAcceleratorKeysEnabled(false))
    };
    match result {
        Ok(()) => tracing::debug!("browser accelerator keys are off"),
        Err(e) => tracing::warn!(error = %e, "cannot turn the browser accelerator keys off"),
    }
}

#[cfg(not(windows))]
fn disable_browser_keys(_webview: &tauri::webview::PlatformWebview) {}

/// Why the viewer frames' handler could not be installed (`viewproto::install` reports
/// `noHandler` and the UI makes no frame).
#[derive(Debug, thiserror::Error)]
pub enum ViewerHandlerError {
    #[cfg(windows)]
    #[error("WebView2: {0}")]
    WebView2(String),
    /// There is no implementation on this platform yet (ADR 0019: refused, never approximated).
    #[cfg(not(windows))]
    #[error("viewer frames are not ported to this platform yet")]
    Unsupported,
}

/// Answers the viewer origin on this webview and keeps its frames on it (W4-01, ADR 0022;
/// what is served and allowed is viewproto.rs's). Runs on the UI thread.
#[cfg(windows)]
pub fn install_viewer_handler(
    webview: &tauri::webview::PlatformWebview,
    pages: Arc<viewproto::Pages>,
) -> Result<(), ViewerHandlerError> {
    viewer_frames::install(webview, pages)
}

#[cfg(not(windows))]
pub fn install_viewer_handler(
    _webview: &tauri::webview::PlatformWebview,
    _pages: Arc<viewproto::Pages>,
) -> Result<(), ViewerHandlerError> {
    Err(ViewerHandlerError::Unsupported)
}

#[cfg(windows)]
mod viewer_frames {
    use std::sync::Arc;

    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL, ICoreWebView2_22,
        ICoreWebView2Environment, ICoreWebView2WebResourceRequestedEventArgs,
    };
    use webview2_com::{NavigationStartingEventHandler, WebResourceRequestedEventHandler, take_pwstr};
    use windows::Win32::UI::Shell::SHCreateMemStream;
    use windows::core::{HSTRING, Interface, PWSTR};

    use crate::viewproto::{ORIGIN, Pages, SINKS, Served, frame_may_navigate, nothing};

    pub fn install(
        webview: &tauri::webview::PlatformWebview,
        pages: Arc<Pages>,
    ) -> Result<(), super::ViewerHandlerError> {
        install_handlers(webview, pages).map_err(|e| super::ViewerHandlerError::WebView2(e.to_string()))
    }

    fn install_handlers(webview: &tauri::webview::PlatformWebview, pages: Arc<Pages>) -> windows::core::Result<()> {
        // SAFETY: COM calls on the WebView2 objects tauri hands us, on the thread that owns
        // them (with_webview runs on the UI thread); the handler runs there too.
        unsafe {
            let core = webview.controller().CoreWebView2()?;
            // Frames, dedicated, shared and service workers: only the source-kinds filter
            // covers them all; without it a request from a shared worker would go to the
            // network (127.0.0.1), so there is no fallback to the old filter.
            let core22 = core.cast::<ICoreWebView2_22>()?;
            for origin in std::iter::once(ORIGIN).chain(SINKS) {
                core22.AddWebResourceRequestedFilterWithRequestSourceKinds(
                    &HSTRING::from(format!("{origin}/*")),
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                )?;
            }
            let env = webview.environment();
            let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                respond(&env, &args, &pages);
                Ok(())
            }));
            let mut token = 0i64;
            core.add_WebResourceRequested(&handler, &mut token)?;

            // Frames go nowhere but the viewer origin, whatever the page's CSP says (the dev
            // page has none: `tauri dev` loads the Vite server directly).
            let guard = NavigationStartingEventHandler::create(Box::new(|_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut uri = PWSTR::null();
                args.Uri(&mut uri)?;
                let uri = take_pwstr(uri);
                if !frame_may_navigate(&uri) {
                    args.SetCancel(true)?;
                    let scheme = uri.split(':').next().unwrap_or("");
                    tracing::warn!(scheme, "viewer frames: a frame navigation was blocked");
                }
                Ok(())
            }));
            let mut token = 0i64;
            core.add_FrameNavigationStarting(&guard, &mut token)?;
        }
        Ok(())
    }

    /// Answers a request for a claimed URI; every claimed URI gets an answer (a 404 at
    /// worst), because one without an answer would go to the network.
    unsafe fn respond(
        env: &ICoreWebView2Environment,
        args: &ICoreWebView2WebResourceRequestedEventArgs,
        pages: &Pages,
    ) {
        // SAFETY: see `install`.
        unsafe {
            let Ok(request) = args.Request() else { return };
            let mut uri = PWSTR::null();
            if request.Uri(&mut uri).is_err() {
                return;
            }
            let uri = take_pwstr(uri);
            if !Pages::claims(&uri) {
                return;
            }
            let served = served_for(&request, &uri, pages);
            if set(env, args, &served).is_err() {
                // A 404 with no body, the simplest answer there is.
                let _ = set(env, args, &nothing(404));
                tracing::warn!("viewer frames: an answer failed; sent a 404");
            }
        }
    }

    unsafe fn served_for(
        request: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2WebResourceRequest,
        uri: &str,
        pages: &Pages,
    ) -> Served {
        // SAFETY: see `install`.
        unsafe {
            let mut method = PWSTR::null();
            let method = if request.Method(&mut method).is_ok() { take_pwstr(method) } else { String::new() };
            let service_worker = request
                .Headers()
                .ok()
                .and_then(|h| {
                    let mut v = PWSTR::null();
                    h.GetHeader(&HSTRING::from("Service-Worker"), &mut v).ok()?;
                    Some(take_pwstr(v))
                })
                .is_some_and(|v| !v.is_empty());
            pages.serve(&method, uri, service_worker)
        }
    }

    unsafe fn set(
        env: &ICoreWebView2Environment,
        args: &ICoreWebView2WebResourceRequestedEventArgs,
        served: &Served,
    ) -> windows::core::Result<()> {
        // SAFETY: see `install`.
        unsafe {
            let mut headers = String::new();
            for (k, v) in &served.headers {
                headers.push_str(k);
                headers.push_str(": ");
                headers.push_str(v);
                headers.push_str("\r\n");
            }
            let stream = if served.body.is_empty() { None } else { SHCreateMemStream(Some(&served.body)) };
            let response = env.CreateWebResourceResponse(
                stream.as_ref(),
                i32::from(served.status),
                &HSTRING::from(served.reason()),
                &HSTRING::from(headers),
            )?;
            args.SetResponse(&response)
        }
    }
}
