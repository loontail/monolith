//! The main window. Its config lives in tauri.conf.json with `create: false`; it is built
//! here so the webview gets Dardanus's navigation, new-window and download policies and
//! its own data folder (brief 9.2, 9.5).

use std::path::PathBuf;

use anyhow::Context;
use tauri::webview::NewWindowResponse;
use tauri::{App, WebviewWindowBuilder};

use crate::navigation;

pub const MAIN_LABEL: &str = "main";
/// The main window's title (tauri.conf.json); a second instance finds the window by it.
pub const MAIN_TITLE: &str = "Dardanus";

pub fn create_main(app: &App, data_dir: PathBuf) -> anyhow::Result<()> {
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
        .context("cannot create the main window")?;
    Ok(())
}
