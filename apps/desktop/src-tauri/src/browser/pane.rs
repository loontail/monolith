//! What the pane's UI does with an open tab: answering a page's question, find and zoom, pictures
//! for the freeze-frame, pausing a hidden tab, the developer tools, downloads, and "Load from the
//! web" for a local page.

use std::sync::Arc;

use base64::Engine as _;
use monolith_browser::identity::LOCAL_WEB_SLOTS;
use monolith_browser::{
    Answer, BrowserClick, EngineError, FindRequest, Identity, PromptId, TabContent, TabId, TabInfo,
};
use tauri::{AppHandle, State, Url};

use super::{BrowserState, blocking, engine_error, refresh_policy};
use crate::runtime::{CommandError, CommandErrorKind, Runtime};

/// Answers what a page asks: the user's click in the pane's own UI.
#[tauri::command]
#[specta::specta]
pub async fn browser_answer(
    browser: State<'_, Arc<BrowserState>>,
    tab: TabId,
    prompt: PromptId,
    answer: Answer,
) -> Result<(), CommandError> {
    let click = BrowserClick::clicked("browser_answer");
    let browser = Arc::clone(&browser);
    blocking(move || {
        let engine = browser.require()?;
        let remembers = matches!(answer, Answer::Remember { .. });
        let identity = engine.tabs().map_err(engine_error)?.into_iter().find(|t| t.id == tab).map(|t| t.identity);
        engine.answer(&click, tab, prompt, answer).map_err(engine_error)?;
        identity.filter(|_| remembers).map_or(Ok(()), |identity| browser.store_sites(&identity))
    })
    .await
}

/// Looks for a text in a tab's page, or goes on to the next or previous match. What it found comes
/// as an event.
#[tauri::command]
#[specta::specta]
pub async fn browser_find(
    browser: State<'_, Arc<BrowserState>>,
    tab: TabId,
    request: FindRequest,
) -> Result<(), CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || browser.require()?.find(tab, request).map_err(engine_error)).await
}

/// Zooms a tab's page and its site's other pages. Returns what it is now, in percent.
#[tauri::command]
#[specta::specta]
pub async fn browser_zoom(
    browser: State<'_, Arc<BrowserState>>,
    tab: TabId,
    percent: u16,
) -> Result<u16, CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || browser.require()?.zoom(tab, percent).map_err(engine_error)).await
}

/// A picture of a tab as a `data:` address (PNG): what stands in for the pane while the app
/// shows something over it.
#[tauri::command]
#[specta::specta]
pub async fn browser_capture(browser: State<'_, Arc<BrowserState>>, tab: TabId) -> Result<String, CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || {
        let png = browser.require()?.capture(tab).map_err(engine_error)?;
        Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)))
    })
    .await
}

/// Pauses a hidden tab, or starts it again (showing it does that by itself).
#[tauri::command]
#[specta::specta]
pub async fn browser_suspend(
    browser: State<'_, Arc<BrowserState>>,
    tab: TabId,
    suspended: bool,
) -> Result<(), CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || browser.require()?.suspend(tab, suspended).map_err(engine_error)).await
}

/// Opens the developer tools of the page on screen: the page's own, never the app's webview's.
#[tauri::command]
#[specta::specta]
pub async fn browser_dev_tools(browser: State<'_, Arc<BrowserState>>, tab: TabId) -> Result<(), CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || browser.require()?.open_dev_tools(tab).map_err(engine_error)).await
}

/// Stops a download.
#[tauri::command]
#[specta::specta]
pub async fn browser_download_cancel(
    browser: State<'_, Arc<BrowserState>>,
    download: PromptId,
) -> Result<(), CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || browser.require()?.cancel_download(download).map_err(engine_error)).await
}

/// Shows a finished download in its folder. Nothing is opened.
#[tauri::command]
#[specta::specta]
pub async fn browser_download_show(
    browser: State<'_, Arc<BrowserState>>,
    download: PromptId,
) -> Result<(), CommandError> {
    let browser = Arc::clone(&browser);
    blocking(move || {
        let path = browser.require()?.download_path(download).map_err(engine_error)?;
        crate::external::platform::show_in_explorer(&path)
            .map_err(|e| CommandError::new(CommandErrorKind::Platform, Some("showFailed"), e.to_string()))
    })
    .await
}

/// "Load from the web" for the local page in `tab`: opens it again with exactly these web hosts
/// (none: offline), and closes the tab. Encrypted requests only, never this machine, the local
/// network, the app's own hosts or the vendors'.
#[tauri::command]
#[specta::specta]
pub async fn browser_local_web(
    app: AppHandle,
    rt: State<'_, Arc<Runtime>>,
    browser: State<'_, Arc<BrowserState>>,
    tab: TabId,
    hosts: Vec<String>,
) -> Result<TabInfo, CommandError> {
    let _click = BrowserClick::clicked("browser_local_web");
    let (rt, browser) = (Arc::clone(&rt), Arc::clone(&browser));
    blocking(move || {
        refresh_policy(&app, &rt, &browser);
        browser.local_web(|| browser.engine(&app), tab, &hosts)
    })
    .await
}

impl BrowserState {
    pub(super) fn local_web(
        &self,
        engine: impl Fn() -> Result<Arc<dyn monolith_browser::BrowserEngine>, CommandError>,
        tab: TabId,
        hosts: &[String],
    ) -> Result<TabInfo, CommandError> {
        let running = self.require()?;
        let tabs = running.tabs().map_err(engine_error)?;
        let old = tabs.iter().find(|t| t.id == tab && t.local).ok_or_else(|| engine_error(EngineError::NoTab))?;
        let url = Url::parse(&old.url).map_err(|_| engine_error(EngineError::NoTab))?;
        let site = url.host_str().and_then(|h| self.local_sites.by_host(h));
        let site = site.ok_or_else(|| engine_error(EngineError::NoTab))?;
        let site =
            site.with_web(&self.policy.get(), hosts).map_err(|reason| engine_error(EngineError::Blocked(reason)))?;
        let identity = if hosts.is_empty() {
            Identity::LocalPages
        } else {
            let used: Vec<&Identity> = tabs.iter().map(|t| &t.identity).collect();
            // An environment keeps the hosts it started with: a slot nobody uses, ended first.
            let slot = self.next_slot(|s| used.contains(&&s)).ok_or_else(|| engine_error(EngineError::TabLimit))?;
            running.stop_identity(&slot, std::time::Duration::ZERO).map_err(engine_error)?;
            slot
        };
        let content = TabContent::Local(site, url);
        let opened = match self.open(&engine, identity.clone(), content.clone()) {
            // No room for both: the page goes first.
            Err(e) if e.code.as_deref() == Some(EngineError::TabLimit.code()) => {
                running.close_tab(tab).map_err(engine_error)?;
                return self.open(&engine, identity, content);
            }
            other => other?,
        };
        running.close_tab(tab).map_err(engine_error)?;
        Ok(opened)
    }

    /// The next slot for a local page with web access, in turn.
    fn next_slot(&self, used: impl Fn(Identity) -> bool) -> Option<Identity> {
        let mut last = super::lock(&self.last_slot);
        let found = (1..=LOCAL_WEB_SLOTS).map(|n| (*last + n - 1) % LOCAL_WEB_SLOTS + 1).find(|n| {
            let identity = Identity::LocalWeb(*n);
            !used(identity)
        })?;
        *last = found;
        Some(Identity::LocalWeb(found))
    }
}
