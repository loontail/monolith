//! "Check for updates" (Settings, About; docs/design/redesign/accounts-settings.md 2.9, 6.10; plan
//! R13). Only a build with a feed address compiled in (`MONOLITH_UPDATE_FEED`) can ask, only on the
//! user's click, and only for the version and the page to download it from: nothing is downloaded
//! and nothing asks on its own (hard constraint 12).
//!
//! The feed is one JSON file over https, `{ "version": "0.2.0", "page": "https://…" }`, read through
//! the client the language servers use: redirects only within the feed's host, 64 KiB at most, AI
//! vendors' hosts refused. The page must be on the feed's host; it opens behind the link dialog.

use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use monolith_adapter_claude::structured::UserAction;
use monolith_lsp_manager::Fetcher;
use monolith_lsp_manager::catalog::{banned_host, https_host};
use monolith_lsp_manager::grant::Grant;
use monolith_lsp_manager::net::Limits;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::runtime::{CommandError, CommandErrorKind, Runtime};

/// The feed's address, or none. A build for people has one once there is a release channel.
const FEED: Option<&str> = option_env!("MONOLITH_UPDATE_FEED");

const MAX_BYTES: u64 = 64 << 10;
const MAX_TIME: Duration = Duration::from_secs(20);
const MAX_PAGE: usize = 500;

/// This build can ask.
pub fn has_feed() -> bool {
    FEED.is_some_and(|feed| feed_host(feed).is_some())
}

/// What the feed says is newest.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
    /// `latest` is newer than `current`.
    pub newer: bool,
    /// Where it is downloaded from.
    pub page: String,
}

#[derive(Deserialize)]
struct Feed {
    version: String,
    page: String,
}

/// The host of a feed that may be asked: https, and none of the AI vendors'.
fn feed_host(feed: &str) -> Option<String> {
    https_host(feed).filter(|host| !banned_host(host))
}

/// `0.2.0` as numbers; anything else is no version of Monolith.
fn version(text: &str) -> Option<[u64; 3]> {
    let parts: Vec<&str> = text.split('.').collect();
    let [major, minor, patch] = parts.as_slice() else { return None };
    let number = |part: &str| -> Option<u64> {
        let plain = !part.is_empty() && part.len() <= 6 && part.bytes().all(|b| b.is_ascii_digit());
        plain.then(|| part.parse().ok()).flatten()
    };
    Some([number(major)?, number(minor)?, number(patch)?])
}

fn bad_feed(message: &str) -> CommandError {
    CommandError::new(CommandErrorKind::Unavailable, Some("badFeed"), message)
}

/// What a feed's answer says, checked.
fn read_feed(body: &[u8], host: &str, current: &str) -> Result<UpdateInfo, CommandError> {
    let feed: Feed = serde_json::from_slice(body).map_err(|_| bad_feed("the feed's answer cannot be read"))?;
    let latest = version(&feed.version).ok_or_else(|| bad_feed("the feed's answer names no version"))?;
    let page =
        crate::links::validate_external_url(&feed.page).map_err(|_| bad_feed("the feed's answer names no page"))?;
    if feed.page.len() > MAX_PAGE || https_host(page.as_str()).as_deref() != Some(host) {
        return Err(bad_feed("the feed's page is on another host"));
    }
    let newer = version(current).is_some_and(|current| latest > current);
    Ok(UpdateInfo { current: current.to_string(), latest: feed.version, newer, page: page.to_string() })
}

/// The user's click as the fetcher's permit.
struct ByClick<'a>(&'a UserAction);

impl Grant for ByClick<'_> {
    fn label(&self) -> &'static str {
        self.0.command()
    }
}

/// The feed's client. Creating one makes no request.
pub struct Updates {
    feed: Option<String>,
    fetcher: Fetcher,
}

impl Default for Updates {
    fn default() -> Updates {
        Updates::with(FEED, Fetcher::new(env!("CARGO_PKG_VERSION")))
    }
}

impl Updates {
    fn with(feed: Option<&str>, fetcher: Fetcher) -> Updates {
        Updates { feed: feed.map(str::to_string), fetcher }
    }

    /// Asks the feed once (blocking).
    pub fn check(&self, by: &UserAction) -> Result<UpdateInfo, CommandError> {
        let feed = self.feed.as_deref().and_then(|feed| Some((feed, feed_host(feed)?)));
        let Some((feed, host)) = feed else {
            return Err(CommandError::refused("noFeed", "this build has no feed to ask"));
        };
        let limits = Limits { max_bytes: MAX_BYTES, expected: None, total: MAX_TIME };
        let mut body = Vec::new();
        let never = AtomicBool::new(false);
        let hosts = [host.clone()];
        self.fetcher.get(&ByClick(by), feed, &hosts, &limits, &mut body, &mut |_, _| {}, &never).map_err(|e| {
            tracing::info!(code = e.code(), "the update feed did not answer");
            CommandError::new(CommandErrorKind::Unavailable, Some("offline"), e.to_string())
        })?;
        read_feed(&body, &host, env!("CARGO_PKG_VERSION"))
    }
}

/// Asks the build's feed for the newest version, the user's click on "Check for updates": one
/// request. Refused before any request: `noFeed`, `devCdpActive`. Failed: `offline` (no answer, and
/// why), `badFeed` (an answer that is not a feed's).
#[tauri::command]
#[specta::specta]
pub async fn app_update_check(
    rt: State<'_, Arc<Runtime>>,
    updates: State<'_, Arc<Updates>>,
) -> Result<UpdateInfo, CommandError> {
    let by = UserAction::clicked("app_update_check");
    if rt.cdp {
        return Err(CommandError::refused("devCdpActive", "the debug webview accepts CDP; nothing is asked"));
    }
    let updates = Arc::clone(&updates);
    tauri::async_runtime::spawn_blocking(move || updates.check(&by)).await.map_err(CommandError::join)?
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn updates(feed: Option<&str>) -> Updates {
        Updates::with(feed, Fetcher::new("0.1.0"))
    }

    fn code(result: Result<UpdateInfo, CommandError>) -> Option<String> {
        result.unwrap_err().code
    }

    #[test]
    fn without_a_feed_nothing_is_ever_asked() {
        let by = UserAction::clicked("app_update_check");
        for feed in [
            None,
            Some(""),
            Some("http://example.org/feed.json"),
            Some("file:///C:/feed.json"),
            Some("https://user@example.org/feed.json"),
            Some("https://claude.ai/feed.json"),
            Some("https://downloads.openai.com/feed.json"),
        ] {
            let updates = updates(feed);
            assert_eq!(code(updates.check(&by)).as_deref(), Some("noFeed"), "{feed:?}");
            assert_eq!(updates.fetcher.requests(), 0, "{feed:?}");
        }
    }

    /// Starting the app asks nothing; a click asks once, and what is not there is `offline`.
    #[test]
    fn a_feed_is_asked_once_per_click() {
        // A port that was free a moment ago: nobody answers.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let updates = updates(Some(&format!("https://127.0.0.1:{port}/feed.json")));
        assert_eq!(updates.fetcher.requests(), 0);
        let by = UserAction::clicked("app_update_check");
        assert_eq!(code(updates.check(&by)).as_deref(), Some("offline"));
        assert_eq!(updates.fetcher.requests(), 1);
        assert_eq!(code(updates.check(&by)).as_deref(), Some("offline"));
        assert_eq!(updates.fetcher.requests(), 2);
    }

    #[test]
    fn a_feed_says_a_version_and_a_page_of_its_own_host() {
        let read = |body: &str| read_feed(body.as_bytes(), "example.org", "0.1.9");
        let info = read(r#"{ "version": "0.2.0", "page": "https://example.org/get", "more": 1 }"#).unwrap();
        assert_eq!((info.current.as_str(), info.latest.as_str(), info.newer), ("0.1.9", "0.2.0", true));
        assert_eq!(info.page, "https://example.org/get");
        for same in ["0.1.9", "0.1.8", "0.0.99"] {
            let body = format!(r#"{{ "version": "{same}", "page": "https://example.org/get" }}"#);
            assert!(!read(&body).unwrap().newer, "{same}");
        }
        // As numbers, not as text.
        let body = r#"{ "version": "0.1.10", "page": "https://example.org/get" }"#;
        assert!(read(body).unwrap().newer);
        for bad in [
            "",
            "[]",
            "<html>",
            r#"{ "version": "0.2.0" }"#,
            r#"{ "version": "0.2", "page": "https://example.org/get" }"#,
            r#"{ "version": "0.2.0-beta", "page": "https://example.org/get" }"#,
            r#"{ "version": "0.2.+1", "page": "https://example.org/get" }"#,
            r#"{ "version": "0.2.0", "page": "http://example.org/get" }"#,
            r#"{ "version": "0.2.0", "page": "https://example.com/get" }"#,
            r#"{ "version": "0.2.0", "page": "https://example.org@evil.example/get" }"#,
            r#"{ "version": "0.2.0", "page": "javascript:alert(1)" }"#,
        ] {
            assert_eq!(code(read(bad)).as_deref(), Some("badFeed"), "{bad}");
        }
        let long = format!(r#"{{ "version": "0.2.0", "page": "https://example.org/{}" }}"#, "a".repeat(MAX_PAGE));
        assert_eq!(code(read(&long)).as_deref(), Some("badFeed"));
    }
}
