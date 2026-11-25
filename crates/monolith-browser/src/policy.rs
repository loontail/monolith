//! The URL policy (docs/design/browser.md "URL policy"; ADR 0003 T19, T38, T40): which
//! addresses the pane may load, for the user and for agents alike. It is pure: the engine asks
//! it in every navigation, frame, new-window and request event, and the host sets the parts
//! only it knows (the app's own ports, the managed policy).
//!
//! What is never loaded, whoever asks and whatever was approved:
//!
//! - Anthropic and OpenAI hosts ([`VENDOR_HOSTS`]; C2, C12, D4: "never"), in pages, frames,
//!   new windows and requests;
//! - the app's own hosts ([`is_app_host`]) and ports (`app_ports`: the bridge, the dev server);
//! - every scheme but `http` and `https` (`about:blank`, `about:srcdoc` and, below the top
//!   level, `data:` and `blob:` aside): `file:`, `javascript:`, `view-source:`, `edge:`, ...;
//! - addresses with a user name or password;
//! - another local page's host, and from a local page everything but its own host.
//!
//! Hosts are read by the WHATWG parser (`url`), the one the engine's own parser follows, so
//! `0x7f.1`, full-width letters, trailing dots and percent-encoded hosts mean the same here.

use std::collections::BTreeSet;
use std::net::{Ipv4Addr, Ipv6Addr};

use serde::{Deserialize, Serialize};
use url::{Host, Url};

/// Domains of Anthropic and OpenAI: they and every subdomain are refused. The
/// language-server manager refuses the same list for its downloads
/// (`monolith_lsp_manager::catalog::banned_host`; a desktop test keeps the two in step).
pub const VENDOR_HOSTS: &[&str] = &[
    "anthropic.com",
    "claude.ai",
    "claude.com",
    "claudeusercontent.com",
    "openai.com",
    "chatgpt.com",
    "oaistatic.com",
    "oaiusercontent.com",
];

/// Hosts that mean the app itself (Tauri's protocols, the file protocol, the viewer frames).
/// `*.localhost` resolves to loopback port 80, so a page could otherwise reach whatever
/// listens there under an app name (spike-s8 1.3).
pub const APP_HOSTS: &[&str] =
    &["tauri.localhost", "ipc.localhost", "asset.localhost", "monolith-fs.localhost", "monolith-view.localhost"];

/// The reserved domain under which each local page gets a random host (RFC 6761: `.test`
/// never resolves).
pub const LOCAL_PAGE_DOMAIN: &str = "monolith.test";

/// What an address is asked for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RequestKind {
    /// A top-level navigation.
    Page,
    /// A frame's navigation.
    Frame,
    /// `window.open`, `target=_blank`.
    NewWindow,
    /// Anything a page loads: scripts, images, fetches, sockets.
    Resource,
}

/// Where an allowed address leads.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SiteClass {
    /// `about:blank`, `about:srcdoc`.
    Blank,
    /// `data:` or an opaque `blob:`, below the top level.
    Inline,
    /// The tab's own local page host.
    LocalPage,
    /// This machine.
    Loopback,
    /// The local network.
    Private,
    /// Everything else.
    External,
}

/// Why an address is refused. `as_str` is the stable code in events and logs.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum BlockReason {
    /// Not an address the parser understands.
    Invalid,
    /// A scheme the pane does not load.
    Scheme,
    /// A user name or password in the address.
    Credentials,
    /// An Anthropic or OpenAI host.
    Vendor,
    /// One of the app's own hosts.
    AppHost,
    /// One of the app's own ports.
    AppPort,
    /// A local page's host asked for from somewhere else.
    LocalPage,
    /// A local page asked for something outside its own host.
    Offline,
    /// The organization's policy (`disableBrowserExternalNavigation`).
    Managed,
    /// A new window the user did not open, or one this tab may not open.
    NewWindow,
}

impl BlockReason {
    pub fn as_str(self) -> &'static str {
        match self {
            BlockReason::Invalid => "invalid",
            BlockReason::Scheme => "scheme",
            BlockReason::Credentials => "credentials",
            BlockReason::Vendor => "vendor",
            BlockReason::AppHost => "appHost",
            BlockReason::AppPort => "appPort",
            BlockReason::LocalPage => "localPage",
            BlockReason::Offline => "offline",
            BlockReason::Managed => "managed",
            BlockReason::NewWindow => "newWindow",
        }
    }

    /// The error code of a refused address (the UI words the message from it).
    pub fn code(self) -> &'static str {
        match self {
            BlockReason::Invalid => "blockedInvalid",
            BlockReason::Scheme => "blockedScheme",
            BlockReason::Credentials => "blockedCredentials",
            BlockReason::Vendor => "blockedVendor",
            BlockReason::AppHost => "blockedAppHost",
            BlockReason::AppPort => "blockedAppPort",
            BlockReason::LocalPage => "blockedLocalPage",
            BlockReason::Offline => "blockedOffline",
            BlockReason::Managed => "blockedManaged",
            BlockReason::NewWindow => "blockedNewWindow",
        }
    }
}

/// What the tab may load.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TabScope<'a> {
    /// An ordinary tab.
    Web,
    /// A local page: its own host, and for what it loads (never pages or frames) the web hosts
    /// the user named for it.
    Local { host: &'a str, web: &'a [String] },
}

/// The managed keys the pane mirrors (C8; docs/design/policy.md). Read by the adapter's
/// policy reader; only names cross this boundary.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ManagedBrowser {
    /// `disableBrowserExternalNavigation: true`: pages, frames and new windows outside this
    /// machine are refused, for the user and for agents.
    pub block_external: bool,
    /// `browserExternalPageTools: "disabled"`: agent tools are refused outside this machine.
    pub external_tools_off: bool,
}

/// The policy in force. The host keeps one behind a lock and replaces its parts.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct UrlPolicy {
    /// Ports on which the app listens on loopback (the bridge, the dev server and its HMR
    /// socket). Refused on every host, so a name that resolves to loopback is no way around.
    pub app_ports: BTreeSet<u16>,
    pub managed: ManagedBrowser,
}

/// The host without trailing dots (`claude.ai.` is `claude.ai`).
fn bare(host: &str) -> &str {
    host.trim_end_matches('.')
}

fn is_or_under(host: &str, domain: &str) -> bool {
    host == domain || host.strip_suffix(domain).is_some_and(|rest| rest.ends_with('.'))
}

/// An Anthropic or OpenAI host (lowercase ASCII, as the parser gives it).
pub fn is_vendor_host(host: &str) -> bool {
    let host = bare(host);
    VENDOR_HOSTS.iter().any(|v| is_or_under(host, v))
}

/// One of the app's own hosts, with any port, and any `monolith-*.localhost`.
pub fn is_app_host(host: &str) -> bool {
    let host = bare(host);
    APP_HOSTS.iter().any(|a| is_or_under(host, a))
        || host.strip_suffix(".localhost").is_some_and(|sub| {
            sub.rsplit('.').next().is_some_and(|label| label.starts_with("monolith-") || label == "monolith")
        })
}

fn is_local_page_host(host: &str) -> bool {
    is_or_under(bare(host), LOCAL_PAGE_DOMAIN)
}

fn class_v4(ip: Ipv4Addr) -> SiteClass {
    let [a, b, ..] = ip.octets();
    if ip.is_loopback() || ip.is_unspecified() {
        SiteClass::Loopback
    } else if ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        || (a == 100 && (64..128).contains(&b))
        || a == 0
        || a >= 240
        || (a == 198 && (b == 18 || b == 19))
    {
        SiteClass::Private
    } else {
        SiteClass::External
    }
}

fn class_v6(ip: Ipv6Addr) -> SiteClass {
    if ip.is_loopback() || ip.is_unspecified() {
        return SiteClass::Loopback;
    }
    if let Some(v4) = ip.to_ipv4_mapped() {
        return class_v4(v4);
    }
    let s = ip.segments();
    // NAT64 (64:ff9b::/96): the IPv4 address inside decides.
    if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
        let [a, b] = s[6].to_be_bytes();
        let [c, d] = s[7].to_be_bytes();
        return class_v4(Ipv4Addr::new(a, b, c, d));
    }
    let local = (s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80 || (s[0] & 0xff00) == 0xff00 || s[0] == 0;
    if local { SiteClass::Private } else { SiteClass::External }
}

fn class_domain(host: &str) -> SiteClass {
    let host = bare(host);
    if is_or_under(host, "localhost") {
        return SiteClass::Loopback;
    }
    let private = !host.contains('.')
        || ["local", "internal", "home.arpa", "lan", "localdomain"].iter().any(|d| is_or_under(host, d));
    if private { SiteClass::Private } else { SiteClass::External }
}

/// Where a host leads (a name is judged by its spelling only; nothing is resolved here).
pub fn class_of(host: &Host<&str>) -> SiteClass {
    match host {
        Host::Ipv4(ip) => class_v4(*ip),
        Host::Ipv6(ip) => class_v6(*ip),
        Host::Domain(d) => class_domain(d),
    }
}

impl UrlPolicy {
    /// Whether a tab of `scope` may load `raw` as `kind`.
    pub fn check(&self, raw: &str, kind: RequestKind, scope: TabScope<'_>) -> Result<SiteClass, BlockReason> {
        let url = Url::parse(raw).map_err(|_| BlockReason::Invalid)?;
        self.check_url(&url, kind, scope)
    }

    /// [`UrlPolicy::check`] for a parsed address.
    pub fn check_url(&self, url: &Url, kind: RequestKind, scope: TabScope<'_>) -> Result<SiteClass, BlockReason> {
        let top = matches!(kind, RequestKind::Page | RequestKind::NewWindow);
        match url.scheme() {
            "about" => match url.path() {
                "blank" | "srcdoc" => Ok(SiteClass::Blank),
                // `window.open()` without an address.
                "" if kind == RequestKind::NewWindow => Ok(SiteClass::Blank),
                _ => Err(BlockReason::Scheme),
            },
            "data" if !top => Ok(SiteClass::Inline),
            "blob" => {
                // `blob:<origin>/<uuid>`: the origin decides; an opaque one stays inside its page.
                let inner = url.path();
                if inner.starts_with("null/") {
                    return if top { Err(BlockReason::Scheme) } else { Ok(SiteClass::Inline) };
                }
                let inner = Url::parse(inner).map_err(|_| BlockReason::Invalid)?;
                if !matches!(inner.scheme(), "http" | "https") {
                    return Err(BlockReason::Scheme);
                }
                self.check_web(&inner, kind, scope)
            }
            "http" | "https" => self.check_web(url, kind, scope),
            "ws" | "wss" if kind == RequestKind::Resource => self.check_web(url, kind, scope),
            _ => Err(BlockReason::Scheme),
        }
    }

    fn check_web(&self, url: &Url, kind: RequestKind, scope: TabScope<'_>) -> Result<SiteClass, BlockReason> {
        if !url.username().is_empty() || url.password().is_some() {
            return Err(BlockReason::Credentials);
        }
        let host = url.host().ok_or(BlockReason::Invalid)?;
        if let Host::Domain(d) = host {
            if bare(d).is_empty() {
                return Err(BlockReason::Invalid);
            }
            if is_vendor_host(d) {
                return Err(BlockReason::Vendor);
            }
            if is_app_host(d) {
                return Err(BlockReason::AppHost);
            }
        }
        if url.port_or_known_default().is_some_and(|p| self.app_ports.contains(&p)) {
            return Err(BlockReason::AppPort);
        }
        if let TabScope::Local { host: own, web } = scope {
            let same = matches!(host, Host::Domain(d) if d == own) && url.scheme() == "https" && url.port().is_none();
            return match (same, kind) {
                (true, RequestKind::NewWindow) => Err(BlockReason::NewWindow),
                (true, _) => Ok(SiteClass::LocalPage),
                (false, RequestKind::Resource) => self.check_local_web(url, &host, web),
                (false, _) => Err(BlockReason::Offline),
            };
        }
        if let Host::Domain(d) = host
            && is_local_page_host(d)
        {
            return Err(BlockReason::LocalPage);
        }
        let class = class_of(&host);
        let navigates = kind != RequestKind::Resource;
        if self.managed.block_external && navigates && matches!(class, SiteClass::Private | SiteClass::External) {
            return Err(BlockReason::Managed);
        }
        Ok(class)
    }

    /// What a local page loads from the web: an encrypted request, on the default port, to a
    /// host the user named for this page.
    fn check_local_web(&self, url: &Url, host: &Host<&str>, web: &[String]) -> Result<SiteClass, BlockReason> {
        let Host::Domain(d) = host else { return Err(BlockReason::Offline) };
        let encrypted = matches!(url.scheme(), "https" | "wss") && url.port().is_none();
        if !encrypted || !web.iter().any(|w| w == d) || class_of(host) != SiteClass::External {
            return Err(BlockReason::Offline);
        }
        if self.managed.block_external { Err(BlockReason::Managed) } else { Ok(SiteClass::External) }
    }

    /// Whether a local page may be given `host` ("Load from the web"): a public host name, as
    /// the parser spells it, that no rule refuses.
    pub fn allows_local_web(&self, host: &str) -> Result<(), BlockReason> {
        let plain = !host.is_empty()
            && host.len() <= MAX_HOST
            && host.contains('.')
            && !host.ends_with('.')
            && host.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-' | b'_'));
        if !plain {
            return Err(BlockReason::Invalid);
        }
        let url = Url::parse(&format!("https://{host}/")).map_err(|_| BlockReason::Invalid)?;
        if url.host_str() != Some(host) || !matches!(url.host(), Some(Host::Domain(_))) {
            return Err(BlockReason::Invalid);
        }
        let named = [host.to_string()];
        self.check_url(&url, RequestKind::Resource, TabScope::Local { host: LOCAL_PAGE_DOMAIN, web: &named })?;
        Ok(())
    }
}

/// Bidi overrides, zero-width characters and soft hyphens (as in the desktop's links.rs): they
/// make the address shown differ from the one that is opened.
fn is_invisible(c: char) -> bool {
    matches!(c, '\u{00ad}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
}

/// The longest address the user may type.
pub const MAX_ADDRESS: usize = 8 * 1024;
/// The longest host name.
const MAX_HOST: usize = 253;
/// The longest search address.
const MAX_SEARCH: usize = 512;

/// Where words that are not an address go. Their addresses are fixed here: no setting, page or
/// IPC call names one.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "lowercase")]
pub enum SearchEngine {
    /// Nowhere before the user picked one (L14).
    #[default]
    Ask,
    DuckDuckGo,
    Google,
    Bing,
}

impl SearchEngine {
    /// The engines that are offered.
    pub const ENGINES: [SearchEngine; 3] = [SearchEngine::DuckDuckGo, SearchEngine::Google, SearchEngine::Bing];

    /// Its address, with `%s` for the words.
    pub fn template(self) -> Option<&'static str> {
        match self {
            SearchEngine::Ask => None,
            SearchEngine::DuckDuckGo => Some("https://duckduckgo.com/?q=%s"),
            SearchEngine::Google => Some("https://www.google.com/search?q=%s"),
            SearchEngine::Bing => Some("https://www.bing.com/search?q=%s"),
        }
    }

    /// The engine an earlier version stored as its address; any other address asks.
    pub fn of_template(address: &str) -> SearchEngine {
        Self::ENGINES.into_iter().find(|e| e.template() == Some(address)).unwrap_or_default()
    }
}

/// Whether a search address may be used: an `https` address with one `%s` after the host, to a
/// site the policy loads.
pub(crate) fn check_search(template: &str) -> Result<(), BlockReason> {
    if template.len() > MAX_SEARCH || template.matches("%s").count() != 1 {
        return Err(BlockReason::Invalid);
    }
    let (before, _) = template.split_once("%s").ok_or(BlockReason::Invalid)?;
    let url = parse_address(&template.replace("%s", "x"))?;
    if url.scheme() != "https" || Url::parse(before).map_or(true, |u| u.host_str() != url.host_str()) {
        return Err(BlockReason::Scheme);
    }
    UrlPolicy::default().check_url(&url, RequestKind::Page, TabScope::Web).map(|_| ())
}

/// What a text in the address bar is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InputKind {
    Empty,
    /// An address; the policy decides about it afterwards.
    Address,
    /// Words for a search engine.
    Search,
    /// Neither: control or invisible characters, too long, or not an address after all.
    Invalid,
}

/// What a text in the address bar is. The UI's `inputKind` (lib/browser/model.ts) is its twin:
/// both run the table `fixtures/browser/input-kinds.json`. This one decides.
pub fn input_kind(input: &str) -> InputKind {
    let text = input.trim();
    if text.is_empty() {
        InputKind::Empty
    } else if text.len() > MAX_ADDRESS || text.chars().any(|c| c.is_control() || is_invisible(c)) {
        InputKind::Invalid
    } else if !looks_like_address(text) {
        InputKind::Search
    } else if parse_address(text).is_ok() {
        InputKind::Address
    } else {
        InputKind::Invalid
    }
}

/// What the user typed into the address bar: an address ([`parse_address`]), or, with a search
/// engine's address, a search for anything that is none ([`input_kind`]). Without it nothing is
/// ever sent to a search engine (L14), and words are refused.
pub fn parse_input(input: &str, search: Option<&str>) -> Result<Url, BlockReason> {
    let text = input.trim();
    match (input_kind(text), search.filter(|t| check_search(t).is_ok())) {
        (InputKind::Address, _) => parse_address(text),
        (InputKind::Search, Some(template)) => {
            let words: String = url::form_urlencoded::byte_serialize(text.as_bytes()).collect();
            Url::parse(&template.replace("%s", &words)).map_err(|_| BlockReason::Invalid)
        }
        (InputKind::Search, None) | (InputKind::Empty | InputKind::Invalid, _) => Err(BlockReason::Invalid),
    }
}

/// One word with a scheme, a port, a path or a dot, or a name of this machine.
fn looks_like_address(text: &str) -> bool {
    if text.chars().any(char::is_whitespace) {
        return false;
    }
    if has_scheme(text) || text.starts_with('[') {
        return true;
    }
    let host = text.split(['/', '?', '#']).next().unwrap_or(text);
    let name = host.split(':').next().unwrap_or(host);
    (text.contains('/') && !host.is_empty())
        || host.contains(':')
        || (name.contains('.') && !name.starts_with('.') && !name.ends_with('.'))
        || is_or_under(&name.to_ascii_lowercase(), "localhost")
}

/// A text as an address. `localhost:3000` and other hosts on this machine or the local network
/// get `http`, every other host `https`. The policy decides afterwards.
pub fn parse_address(input: &str) -> Result<Url, BlockReason> {
    let text = input.trim();
    if text.is_empty() || text.len() > MAX_ADDRESS {
        return Err(BlockReason::Invalid);
    }
    if text.chars().any(|c| c.is_control() || c.is_whitespace() || is_invisible(c)) {
        return Err(BlockReason::Invalid);
    }
    if has_scheme(text) {
        return Url::parse(text).map_err(|_| BlockReason::Invalid);
    }
    let https = Url::parse(&format!("https://{text}")).map_err(|_| BlockReason::Invalid)?;
    let host = https.host().ok_or(BlockReason::Invalid)?;
    match class_of(&host) {
        SiteClass::Loopback | SiteClass::Private => {
            Url::parse(&format!("http://{text}")).map_err(|_| BlockReason::Invalid)
        }
        _ => Ok(https),
    }
}

/// `scheme:` at the start, and not `host:port`.
fn has_scheme(text: &str) -> bool {
    let Some((scheme, rest)) = text.split_once(':') else { return false };
    let valid = scheme.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
        && scheme.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'));
    if !valid {
        return false;
    }
    let port: String = rest.chars().take_while(char::is_ascii_digit).collect();
    let after = rest[port.len()..].chars().next();
    let is_port = !port.is_empty() && matches!(after, None | Some('/' | '?' | '#'));
    !is_port
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    const ALL: [RequestKind; 4] =
        [RequestKind::Page, RequestKind::Frame, RequestKind::NewWindow, RequestKind::Resource];

    fn policy() -> UrlPolicy {
        UrlPolicy { app_ports: BTreeSet::from([1420, 1421, 50123]), managed: ManagedBrowser::default() }
    }

    fn page(url: &str) -> Result<SiteClass, BlockReason> {
        policy().check(url, RequestKind::Page, TabScope::Web)
    }

    #[test]
    fn vendor_hosts_are_refused_for_every_kind_and_every_spelling() {
        for url in [
            "https://claude.ai/",
            "https://claude.ai./login",
            "https://CLAUDE.AI/",
            "https://www.claude.ai/",
            "https://claude.com/",
            "https://platform.claude.com/",
            "https://code.claude.com/docs",
            "https://anthropic.com/",
            "https://console.anthropic.com/login",
            "https://api.anthropic.com/v1/messages",
            "https://x.claudeusercontent.com/",
            "https://chatgpt.com/",
            "https://auth.openai.com/authorize",
            "https://api.openai.com/v1",
            "https://platform.openai.com:8443/",
            "http://claude.ai:80/",
            "https://cdn.oaistatic.com/x.js",
            "https://files.oaiusercontent.com/",
            // Full-width letters and percent-encoding in the host.
            "https://\u{ff43}\u{ff4c}\u{ff41}\u{ff55}\u{ff44}\u{ff45}.ai/",
            "https://%63laude.ai/",
            "https://claude\u{3002}ai/",
        ] {
            for kind in ALL {
                assert_eq!(policy().check(url, kind, TabScope::Web), Err(BlockReason::Vendor), "{url} {kind:?}");
            }
        }
        // `blob:` of a vendor origin, and a socket.
        assert_eq!(page("blob:https://claude.ai/8d2b"), Err(BlockReason::Vendor));
        assert_eq!(
            policy().check("wss://api.openai.com/v1/realtime", RequestKind::Resource, TabScope::Web),
            Err(BlockReason::Vendor)
        );
        // Lookalikes are other people's sites.
        for url in ["https://notclaude.ai/", "https://claude.ai.example/", "https://openai.com.example/"] {
            assert_eq!(page(url), Ok(SiteClass::External), "{url}");
        }
    }

    #[test]
    fn schemes_other_than_the_web_are_refused() {
        for url in [
            "file:///C:/Windows/win.ini",
            "file://server/share/x",
            "javascript:alert(1)",
            "JavaScript:alert(1)",
            "view-source:http://localhost:3000/",
            "edge://settings",
            "chrome://version",
            "devtools://devtools/bundled/inspector.html",
            "filesystem:http://localhost/temporary/x",
            "tauri://localhost/",
            "ipc://localhost/app_info",
            "asset://localhost/x",
            "monolith-fs://localhost/r/x",
            "ftp://example.com/",
            "mailto:a@example.com",
            "ms-settings:privacy",
            "vbscript:x",
            "about:flags",
            "about:config",
            "chrome-extension://abc/x.html",
        ] {
            for kind in ALL {
                assert_eq!(policy().check(url, kind, TabScope::Web), Err(BlockReason::Scheme), "{url} {kind:?}");
            }
        }
        assert_eq!(page("data:text/html,<h1>x</h1>"), Err(BlockReason::Scheme), "top-level data:");
        assert_eq!(page("blob:null/8d2b"), Err(BlockReason::Scheme), "a top-level opaque blob:");
        assert_eq!(page("ws://localhost:3000/"), Err(BlockReason::Scheme));
        assert_eq!(page("about:blank"), Ok(SiteClass::Blank));
        assert_eq!(page("about:blank#x"), Ok(SiteClass::Blank));
        for kind in [RequestKind::Frame, RequestKind::Resource] {
            assert_eq!(policy().check("data:image/png;base64,AA", kind, TabScope::Web), Ok(SiteClass::Inline));
            assert_eq!(policy().check("blob:null/8d2b", kind, TabScope::Web), Ok(SiteClass::Inline));
            assert_eq!(policy().check("about:srcdoc", kind, TabScope::Web), Ok(SiteClass::Blank));
        }
        for bad in ["", "http://", "https://[", "::", "/relative", "example.com"] {
            assert_eq!(page(bad), Err(BlockReason::Invalid), "{bad:?}");
        }
    }

    #[test]
    fn the_apps_own_hosts_and_ports_are_refused() {
        for host in ["tauri", "ipc", "asset", "monolith-fs", "monolith-view", "monolith-anything", "monolith"] {
            for url in [
                format!("http://{host}.localhost/"),
                format!("https://{host}.localhost/app_info"),
                format!("http://{host}.localhost:8080/"),
                format!("http://x.{host}.localhost/"),
                format!("http://{}.LOCALHOST./", host.to_uppercase()),
            ] {
                for kind in ALL {
                    assert_eq!(policy().check(&url, kind, TabScope::Web), Err(BlockReason::AppHost), "{url} {kind:?}");
                }
            }
        }
        for url in [
            "http://127.0.0.1:1420/",
            "http://localhost:1420/src/app.html",
            "http://[::1]:1421/",
            "http://app.localhost:1420/",
            "http://0x7f.1:50123/hooks/Stop",
            "http://2130706433:50123/",
            // A public name that resolves to loopback (DNS rebinding).
            "http://rebind.example:50123/",
        ] {
            for kind in ALL {
                assert_eq!(policy().check(url, kind, TabScope::Web), Err(BlockReason::AppPort), "{url} {kind:?}");
            }
        }
        assert_eq!(
            policy().check("ws://127.0.0.1:1421/", RequestKind::Resource, TabScope::Web),
            Err(BlockReason::AppPort)
        );
        assert_eq!(page("http://localhost:3000/"), Ok(SiteClass::Loopback));
        assert_eq!(page("http://mytauri.localhost/"), Ok(SiteClass::Loopback));
    }

    #[test]
    fn credentials_in_an_address_are_refused() {
        for url in ["http://user@localhost:3000/", "https://user:pw@example.com/", "https://:pw@example.com/"] {
            for kind in ALL {
                assert_eq!(policy().check(url, kind, TabScope::Web), Err(BlockReason::Credentials), "{url}");
            }
        }
    }

    #[test]
    fn hosts_are_classified() {
        use SiteClass::{External, Loopback, Private};
        for (url, class) in [
            ("http://localhost/", Loopback),
            ("http://localhost./", Loopback),
            ("http://a.b.localhost:3000/", Loopback),
            ("http://127.0.0.1:8080/", Loopback),
            ("http://127.8.9.1/", Loopback),
            ("http://127.1/", Loopback),
            ("http://0.0.0.0:3000/", Loopback),
            ("http://[::1]/", Loopback),
            ("http://[::]/", Loopback),
            ("http://[::ffff:127.0.0.1]/", Loopback),
            ("http://[64:ff9b::7f00:1]/", Loopback),
            ("http://10.0.0.5/", Private),
            ("http://192.168.1.1/", Private),
            ("http://172.16.0.1/", Private),
            ("http://172.32.0.1/", External),
            ("http://169.254.169.254/latest/meta-data", Private),
            ("http://100.64.0.1/", Private),
            ("http://100.128.0.1/", External),
            ("http://[fd00::1]/", Private),
            ("http://[fe80::1]/", Private),
            ("http://[::ffff:192.168.0.1]/", Private),
            ("http://router/", Private),
            ("http://nas.local/", Private),
            ("http://db.internal/", Private),
            ("http://8.8.8.8/", External),
            ("http://[2001:4860:4860::8888]/", External),
            ("https://example.com/", External),
            ("https://localhost.example.com/", External),
            ("https://127.0.0.1.nip.io/", External),
        ] {
            assert_eq!(page(url), Ok(class), "{url}");
        }
    }

    #[test]
    fn managed_policy_blocks_navigation_outside_this_machine() {
        let p = UrlPolicy {
            managed: ManagedBrowser { block_external: true, external_tools_off: false },
            ..UrlPolicy::default()
        };
        for url in ["https://example.com/", "http://192.168.1.1/", "http://router/"] {
            for kind in [RequestKind::Page, RequestKind::Frame, RequestKind::NewWindow] {
                assert_eq!(p.check(url, kind, TabScope::Web), Err(BlockReason::Managed), "{url} {kind:?}");
            }
        }
        assert_eq!(p.check("http://localhost:3000/", RequestKind::Page, TabScope::Web), Ok(SiteClass::Loopback));
        assert_eq!(p.check("about:blank", RequestKind::Page, TabScope::Web), Ok(SiteClass::Blank));
        // The key is about navigation: a local page's own CDN scripts still load.
        assert_eq!(p.check("https://example.com/x.js", RequestKind::Resource, TabScope::Web), Ok(SiteClass::External));
    }

    #[test]
    fn a_local_page_reaches_only_its_own_host() {
        let own = "0123456789abcdef.monolith.test";
        let scope = TabScope::Local { host: own, web: &[] };
        let p = policy();
        for url in [format!("https://{own}/"), format!("https://{own}/a/b.js?x#y")] {
            assert_eq!(p.check(&url, RequestKind::Page, scope), Ok(SiteClass::LocalPage));
            assert_eq!(p.check(&url, RequestKind::Resource, scope), Ok(SiteClass::LocalPage));
            assert_eq!(p.check(&url, RequestKind::NewWindow, scope), Err(BlockReason::NewWindow));
            // From anywhere else the host does not exist.
            for kind in ALL {
                assert_eq!(p.check(&url, kind, TabScope::Web), Err(BlockReason::LocalPage));
            }
        }
        assert_eq!(p.check(&format!("blob:https://{own}/8d2b"), RequestKind::Frame, scope), Ok(SiteClass::LocalPage));
        for url in [
            "https://other.monolith.test/".to_string(),
            format!("http://{own}/"),
            format!("https://{own}:8443/"),
            format!("https://x.{own}/"),
            format!("https://{own}./"),
            "http://127.0.0.1:3000/".to_string(),
            "http://localhost:3000/".to_string(),
            "https://example.com/".to_string(),
        ] {
            for kind in [RequestKind::Page, RequestKind::Frame, RequestKind::Resource] {
                assert_eq!(p.check(&url, kind, scope), Err(BlockReason::Offline), "{url}");
            }
        }
        assert_eq!(p.check("https://claude.ai/", RequestKind::Page, scope), Err(BlockReason::Vendor));
        assert_eq!(p.check("file:///C:/x", RequestKind::Page, scope), Err(BlockReason::Scheme));
    }

    /// "Load from the web": the named hosts, encrypted, for what the page loads; nothing else.
    #[test]
    fn a_local_page_loads_only_from_the_hosts_the_user_named() {
        let own = "0123456789abcdef.monolith.test";
        let web = ["cdn.example".to_string(), "fonts.example.org".to_string()];
        let scope = TabScope::Local { host: own, web: &web };
        let p = policy();
        let load = |url: &str| p.check(url, RequestKind::Resource, scope);
        for url in ["https://cdn.example/x.js", "wss://cdn.example/s", "https://FONTS.example.org/a"] {
            assert_eq!(load(url), Ok(SiteClass::External), "{url}");
        }
        for url in [
            "http://cdn.example/x.js",
            "ws://cdn.example/s",
            "https://cdn.example./x",
            "https://cdn.example:8443/x",
            "https://x.cdn.example/",
            "https://other.example/",
            "http://127.0.0.1:3000/",
            "https://127.0.0.1/",
            "https://localhost/",
            "https://other.monolith.test/",
        ] {
            assert_eq!(load(url), Err(BlockReason::Offline), "{url}");
        }
        assert_eq!(load("https://cdn.example:1420/x"), Err(BlockReason::AppPort));
        // Never a page, a frame or a window.
        for kind in [RequestKind::Page, RequestKind::Frame, RequestKind::NewWindow] {
            assert_eq!(p.check("https://cdn.example/x", kind, scope), Err(BlockReason::Offline), "{kind:?}");
        }
        // A list that names what must never load changes nothing.
        let bad: Vec<String> =
            ["claude.ai", "localhost", "127.0.0.1", "10.0.0.1", "router", "nas.local", "tauri.localhost"]
                .map(String::from)
                .to_vec();
        let scope = TabScope::Local { host: own, web: &bad };
        for host in &bad {
            assert!(p.check(&format!("https://{host}/"), RequestKind::Resource, scope).is_err(), "{host}");
            assert!(p.allows_local_web(host).is_err(), "{host}");
        }
        for bad in [
            "",
            "cdn",
            "CDN.example",
            "cdn.example.",
            "a b.example",
            "cdn.example:443",
            "*.example",
            "x,y.example",
            "1.2.3.4",
            "[::1]",
            "x/y.example",
            "0x7f.1",
        ] {
            assert!(p.allows_local_web(bad).is_err(), "{bad:?}");
        }
        assert_eq!(p.allows_local_web("cdn.example"), Ok(()));
        assert_eq!(p.allows_local_web("xn--80ak6aa92e.com"), Ok(()));
        let managed = UrlPolicy {
            managed: ManagedBrowser { block_external: true, external_tools_off: false },
            ..UrlPolicy::default()
        };
        assert_eq!(managed.allows_local_web("cdn.example"), Err(BlockReason::Managed));
    }

    /// One table, two languages (`model.test.ts` runs it too).
    #[test]
    fn inputs_are_addresses_searches_or_neither() {
        #[derive(serde::Deserialize)]
        struct Row {
            text: String,
            kind: InputKind,
        }
        let rows: Vec<Row> = serde_json::from_str(include_str!("../../../fixtures/browser/input-kinds.json")).unwrap();
        assert!(rows.len() > 60, "{}", rows.len());
        for row in &rows {
            assert_eq!(input_kind(&row.text), row.kind, "{:?}", row.text);
            // What is sent, and where: an address goes nowhere else, words only to the engine.
            let template = SearchEngine::DuckDuckGo.template();
            match row.kind {
                InputKind::Address => {
                    let url = parse_input(&row.text, template).unwrap();
                    assert_eq!(parse_input(&row.text, None).as_ref(), Ok(&url), "{:?}", row.text);
                    assert_eq!(parse_address(&row.text).as_ref(), Ok(&url), "{:?}", row.text);
                }
                InputKind::Search => {
                    let url = parse_input(&row.text, template).unwrap();
                    assert_eq!(url.host_str(), Some("duckduckgo.com"), "{:?}", row.text);
                    assert_eq!(parse_input(&row.text, None), Err(BlockReason::Invalid), "{:?}", row.text);
                }
                InputKind::Empty | InputKind::Invalid => {
                    for search in [template, None] {
                        assert_eq!(parse_input(&row.text, search), Err(BlockReason::Invalid), "{:?}", row.text);
                    }
                }
            }
        }
        assert_eq!(input_kind(&"a".repeat(MAX_ADDRESS)), InputKind::Search);
        assert_eq!(input_kind(&"a".repeat(MAX_ADDRESS + 1)), InputKind::Invalid);
        let spaces = " ".repeat(1_000_000);
        for (text, kind) in [
            (format!("a{spaces}b"), InputKind::Invalid),
            (format!("a{spaces}"), InputKind::Search),
            (format!("{spaces}example.com{spaces}"), InputKind::Address),
            (spaces, InputKind::Empty),
        ] {
            assert_eq!(input_kind(&text), kind);
        }
    }

    #[test]
    fn search_engines_have_fixed_addresses() {
        for engine in SearchEngine::ENGINES {
            let template = engine.template().unwrap();
            assert_eq!(check_search(template), Ok(()), "{engine:?}");
            assert_eq!(SearchEngine::of_template(template), engine, "as an earlier version stored it");
        }
        assert_eq!(SearchEngine::default(), SearchEngine::Ask);
        assert_eq!(SearchEngine::Ask.template(), None);
        for other in ["", "https://search.example/?q=%s", "duckduckgo", "https://duckduckgo.com/?q=%s&x"] {
            assert_eq!(SearchEngine::of_template(other), SearchEngine::Ask, "{other:?}");
        }
        for (engine, name) in [
            (SearchEngine::Ask, "ask"),
            (SearchEngine::DuckDuckGo, "duckduckgo"),
            (SearchEngine::Google, "google"),
            (SearchEngine::Bing, "bing"),
        ] {
            assert_eq!(serde_json::to_value(engine).unwrap(), name);
        }
    }

    #[test]
    fn searches_need_a_search_address() {
        let engine = "https://search.example/?q=%s&x=1";
        assert_eq!(check_search(engine), Ok(()));
        for bad in [
            "",
            "https://search.example/",
            "https://search.example/?a=%s&b=%s",
            "http://search.example/?q=%s",
            "https://%s.example/",
            "https://claude.ai/?q=%s",
            "https://user@search.example/?q=%s",
            "javascript:%s",
            "file:///%s",
            "search.example/?q=two words%s",
        ] {
            assert!(check_search(bad).is_err(), "{bad:?}");
        }
        for (typed, url) in [
            ("two words", "https://search.example/?q=two+words&x=1"),
            ("rust", "https://search.example/?q=rust&x=1"),
            ("a&b=c#d", "https://search.example/?q=a%26b%3Dc%23d&x=1"),
            ("what is 1.5?", "https://search.example/?q=what+is+1.5%3F&x=1"),
            ("example.com", "https://example.com/"),
            ("localhost", "http://localhost/"),
            ("localhost:3000", "http://localhost:3000/"),
            ("router/", "http://router/"),
            ("https://example.com/a b", "https://search.example/?q=https%3A%2F%2Fexample.com%2Fa+b&x=1"),
        ] {
            assert_eq!(parse_input(typed, Some(engine)).unwrap().as_str(), url, "{typed:?}");
        }
        // A scheme stays a scheme and the policy refuses it; nothing invisible is searched for.
        assert_eq!(parse_input("javascript:alert(1)", Some(engine)).unwrap().scheme(), "javascript");
        assert_eq!(parse_input("a\u{202e}b", Some(engine)), Err(BlockReason::Invalid));
        // Without one, or with one that is not allowed: never a search, and no word is looked up
        // as a host either.
        for none in [None, Some(""), Some("http://search.example/?q=%s")] {
            assert_eq!(parse_input("two words", none), Err(BlockReason::Invalid));
            assert_eq!(parse_input("rust", none), Err(BlockReason::Invalid));
            assert_eq!(parse_input("rust/", none).unwrap().as_str(), "http://rust/");
        }
    }

    #[test]
    fn typed_addresses_become_urls_and_never_searches() {
        for (typed, url) in [
            ("localhost:3000", "http://localhost:3000/"),
            (" localhost ", "http://localhost/"),
            ("127.0.0.1:8080/x?y", "http://127.0.0.1:8080/x?y"),
            ("192.168.0.1", "http://192.168.0.1/"),
            ("example.com", "https://example.com/"),
            ("example.com:8443/p", "https://example.com:8443/p"),
            ("http://example.com", "http://example.com/"),
            ("about:blank", "about:blank"),
            ("[::1]:3000", "http://[::1]:3000/"),
            ("router", "http://router/"),
        ] {
            assert_eq!(parse_address(typed).unwrap().as_str(), url, "{typed:?}");
        }
        for bad in ["", "  ", "two words", "a\u{202e}b.com", "x\u{200b}.com", "a\nb", "https://", &"a".repeat(9000)] {
            assert_eq!(parse_address(bad), Err(BlockReason::Invalid), "{bad:?}");
        }
        // A scheme stays a scheme; the policy refuses it.
        for typed in ["javascript:alert(1)", "file:///C:/x", "view-source:http://localhost/", "data:text/html,x"] {
            let url = parse_address(typed).unwrap();
            assert_eq!(policy().check_url(&url, RequestKind::Page, TabScope::Web), Err(BlockReason::Scheme), "{typed}");
        }
        let vendor = parse_address("claude.ai").unwrap();
        assert_eq!(policy().check_url(&vendor, RequestKind::Page, TabScope::Web), Err(BlockReason::Vendor));
        let app = parse_address("localhost:1420").unwrap();
        assert_eq!(policy().check_url(&app, RequestKind::Page, TabScope::Web), Err(BlockReason::AppPort));
    }

    #[test]
    fn codes_match_the_wire_names() {
        for reason in [
            BlockReason::Invalid,
            BlockReason::Scheme,
            BlockReason::Credentials,
            BlockReason::Vendor,
            BlockReason::AppHost,
            BlockReason::AppPort,
            BlockReason::LocalPage,
            BlockReason::Offline,
            BlockReason::Managed,
            BlockReason::NewWindow,
        ] {
            assert_eq!(serde_json::to_value(reason).unwrap(), reason.as_str());
            let code = format!("blocked{}{}", reason.as_str()[..1].to_uppercase(), &reason.as_str()[1..]);
            assert_eq!(reason.code(), code);
        }
    }
}
