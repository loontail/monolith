//! The main window. Its config lives in tauri.conf.json with `create: false`; it is built
//! here so the webview gets Dardanus's navigation, new-window and download policies and
//! its own data folder (brief 9.2, 9.5). WebView2's browser accelerator keys are off
//! (Ctrl+F find, Ctrl+P print, Ctrl+R / F5 reload, Ctrl+G, zoom, F12 ...), so these keys
//! reach the page and the terminal; devtools exist in debug builds only. The viewer frames'
//! handler goes on the same webview (viewproto.rs, ADR 0019).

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
