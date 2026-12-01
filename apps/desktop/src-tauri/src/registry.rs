//! MCP registries.
//!
//! - **Switches.** The MCP Registry and the GitHub MCP Registry are on until the user turns them
//!   off; a v0.1 registry the user adds by its URL is on from its add, and stays as the user
//!   sets it. The switches are kept in the settings (`library.registries`), which the UI can
//!   change only through the commands here.
//! - **When it asks.** [`Registries::search`] refuses a registry that is off (`registryOff`) and
//!   needs no click: Add, MCP server lists the first registry that is on when it opens, and a
//!   search asks with the words the user sends. Nothing is asked at startup or by turning one on.
//! - **One kind of request:** `GET <base>/v0.1/servers?limit=…&version=latest[&search=…]
//!   [&cursor=…]`, through the fetcher the language-server manager uses
//!   ([`Fetcher::for_registries`]): https only (plain http to this computer), no cookies, no
//!   account, redirects only within the same host, 4 MiB and 20 s at most. Anthropic and OpenAI
//!   hosts are refused whatever the URL says. No icon or link of an entry is ever fetched.
//! - **Cached for an hour** in memory, never on disk. An entry is added from the cached page
//!   the user looked at, so its package, version and URL come from here and not from the
//!   webview.
//! - While the debug webview is open to CDP, only a registry on this computer is asked.

use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use monolith_adapter_claude::mcp_registry::{self, Entry, Page};
use monolith_core::Timestamp;
use monolith_core::mcp_library::{McpRegistry, RegistryPage};
use monolith_lsp_manager::Fetcher;
use monolith_lsp_manager::catalog::{authority_host, banned_host};
use monolith_lsp_manager::net::{Limits, NetError, check_registry_url, is_loopback};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::runtime::{CommandError, CommandErrorKind, Runtime};

/// The setting that says which registries are on, and the user's own.
pub const SETTING: &str = "library.registries";
/// Entries per page.
const PAGE: u32 = 30;
/// How long an answer is reused.
pub const CACHE: Duration = Duration::from_secs(3_600);
const MAX_CACHED: usize = 64;
/// Caps of one answer.
const MAX_BYTES: u64 = 4 << 20;
const MAX_TIME: Duration = Duration::from_secs(20);
const MAX_QUERY: usize = 200;
const MAX_CUSTOM: usize = 10;

/// A registry Monolith knows by name.
struct Known {
    id: &'static str,
    name: &'static str,
    url: &'static str,
}

const KNOWN: &[Known] = &[
    Known { id: "official", name: "MCP Registry", url: "https://registry.modelcontextprotocol.io" },
    Known { id: "github", name: "GitHub MCP Registry", url: "https://api.mcp.github.com" },
];

/// What the setting holds. A list of the known registries that were on, from the time they were
/// off by default, is no field any more and is left out when it is read.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Saved {
    /// Ids of the known registries the user turned off.
    off: Vec<String>,
    custom: Vec<Custom>,
    /// The last custom id given (ids are not reused).
    last: u32,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Custom {
    id: String,
    name: String,
    url: String,
    on: bool,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn load(rt: &Runtime) -> Saved {
    rt.store.setting_get(SETTING).ok().flatten().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

fn save(rt: &Runtime, saved: &Saved) -> Result<(), CommandError> {
    let v = serde_json::to_value(saved).map_err(|e| CommandError::invalid(e.to_string()))?;
    rt.store.setting_set(SETTING, &v)?;
    Ok(())
}

/// Every registry: a known one on unless the user turned it off, the user's own as the user set it.
/// A saved custom URL that is not usable (any more) is left out.
fn list(saved: &Saved) -> Vec<McpRegistry> {
    let known = KNOWN.iter().map(|k| McpRegistry {
        id: k.id.into(),
        name: k.name.into(),
        url: k.url.into(),
        on: !saved.off.iter().any(|i| i == k.id),
        custom: false,
    });
    let custom = saved.custom.iter().filter(|c| base_url(&c.url).is_ok_and(|u| u == c.url)).map(|c| McpRegistry {
        id: c.id.clone(),
        name: c.name.clone(),
        url: c.url.clone(),
        on: c.on,
        custom: true,
    });
    known.chain(custom).collect()
}

/// A registry's base URL as kept: `https://` (or `http://` to this computer), no credentials,
/// query or fragment, without the API's own path. Refuses a host Monolith never contacts.
fn base_url(input: &str) -> Result<String, CommandError> {
    let bad = |m: &str| Err(CommandError::refused("registryUrl", m));
    let url = input.trim();
    if url.is_empty() || url.len() > 500 || !url.is_ascii() || url.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return bad("a registry's address is an https:// URL");
    }
    if url.contains(['?', '#', '\\']) {
        return bad("a registry's address has no query or fragment");
    }
    let (rest, plain, port) = match (url.strip_prefix("https://"), url.strip_prefix("http://")) {
        (Some(rest), _) => (rest, false, "443"),
        (None, Some(rest)) => (rest, true, "80"),
        _ => return bad("a registry's address is an https:// URL"),
    };
    let Some(host) = authority_host(rest, port) else {
        return bad("a registry's address names a host, without a user");
    };
    if banned_host(&host) {
        return Err(CommandError::refused("bannedHost", "Monolith never contacts this host"));
    }
    if plain && !is_loopback(&host) {
        return bad("plain http:// is only for a registry on this computer");
    }
    let mut url = url.trim_end_matches('/');
    for suffix in ["/v0.1/servers", "/v0.1"] {
        url = url.strip_suffix(suffix).unwrap_or(url);
    }
    let url = url.trim_end_matches('/').to_string();
    if check_registry_url(&url, std::slice::from_ref(&host)).is_err() {
        return bad("a registry's address is an https:// URL");
    }
    Ok(url)
}

/// RFC 3986 unreserved characters stay; everything else is percent-encoded.
fn encode(text: &str) -> String {
    let mut out = String::new();
    for b in text.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// The request for one page.
fn request_url(base: &str, query: &str, cursor: Option<&str>) -> String {
    let mut url = format!("{base}/v0.1/servers?limit={PAGE}&version=latest");
    if !query.is_empty() {
        url.push_str(&format!("&search={}", encode(query)));
    }
    if let Some(c) = cursor {
        url.push_str(&format!("&cursor={}", encode(c)));
    }
    url
}

fn net_error(e: &NetError) -> CommandError {
    let message = match e {
        NetError::Status(code) => format!("the registry answered HTTP {code}"),
        NetError::TooLarge(_) => "the registry's answer is too large".into(),
        NetError::Timeout => "the registry took too long to answer".into(),
        NetError::HostNotAllowed(_) | NetError::NotHttps => {
            "the registry redirected to another address, which is not followed".into()
        }
        other => other.to_string(),
    };
    CommandError::new(CommandErrorKind::Unavailable, Some(e.code()), message)
}

struct Cached {
    at: Instant,
    as_of: Timestamp,
    page: Page,
}

type Key = (String, String, String);

/// The registries' client and its cache. Creating one makes no request.
pub struct Registries {
    fetcher: Fetcher,
    cache: Mutex<HashMap<Key, Cached>>,
    /// One request at a time.
    asking: Mutex<()>,
}

impl std::fmt::Debug for Registries {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Registries").field("requests", &self.fetcher.requests()).finish()
    }
}

impl Default for Registries {
    fn default() -> Registries {
        Registries {
            fetcher: Fetcher::for_registries(env!("CARGO_PKG_VERSION")),
            cache: Mutex::default(),
            asking: Mutex::default(),
        }
    }
}

impl Registries {
    /// One page of a registry that is on (blocking): from the cache when it is at most an hour
    /// old, else one request. `refresh` asks again.
    pub fn search(
        &self,
        registry: &McpRegistry,
        query: &str,
        cursor: Option<&str>,
        refresh: bool,
        now: Instant,
        at: Timestamp,
    ) -> Result<RegistryPage, CommandError> {
        if !registry.on {
            return Err(CommandError::refused("registryOff", "this registry is turned off"));
        }
        let query = query.trim();
        if query.len() > MAX_QUERY || query.chars().any(char::is_control) {
            return Err(CommandError::invalid("a search is one line of at most 200 characters"));
        }
        if cursor.is_some_and(|c| c.is_empty() || c.len() > mcp_registry::MAX_CURSOR || c.chars().any(char::is_control))
        {
            return Err(CommandError::invalid("not a cursor this registry gave"));
        }
        let key = (registry.id.clone(), query.to_string(), cursor.unwrap_or("").to_string());
        let _asking = lock(&self.asking);
        let fresh = |c: &Cached| now.saturating_duration_since(c.at) < CACHE;
        if !refresh && let Some(c) = lock(&self.cache).get(&key).filter(|c| fresh(c)) {
            return Ok(view(registry, query, c, true));
        }
        let url = request_url(&registry.url, query, cursor);
        let host = match url.split_once("://") {
            Some(("https", rest)) => authority_host(rest, "443"),
            Some((_, rest)) => authority_host(rest, "80"),
            None => None,
        };
        let Some(host) = host else { return Err(CommandError::refused("registryUrl", "not a registry's address")) };
        let limits = Limits { max_bytes: MAX_BYTES, expected: None, total: MAX_TIME };
        let mut body = Vec::new();
        let never = AtomicBool::new(false);
        self.fetcher
            .get(&"registry_search", &url, &[host], &limits, &mut body, &mut |_, _| {}, &never)
            .map_err(|e| net_error(&e))?;
        let json: Value = serde_json::from_slice(&body).map_err(|_| {
            CommandError::new(CommandErrorKind::Unavailable, Some("registryShape"), "the registry's answer is not JSON")
        })?;
        let page = mcp_registry::parse_page(&json)
            .map_err(|e| CommandError::new(CommandErrorKind::Unavailable, Some(e.code), e.message))?;
        let cached = Cached { at: now, as_of: at, page };
        let out = view(registry, query, &cached, false);
        let mut cache = lock(&self.cache);
        cache.retain(|_, c| fresh(c));
        if cache.len() >= MAX_CACHED
            && let Some(oldest) = cache.iter().min_by_key(|(_, c)| c.at).map(|(k, _)| k.clone())
        {
            cache.remove(&oldest);
        }
        cache.insert(key, cached);
        Ok(out)
    }

    /// The entry of a page loaded within the hour.
    pub fn entry(&self, registry: &str, name: &str, version: &str, now: Instant) -> Option<Entry> {
        lock(&self.cache)
            .iter()
            .filter(|((id, ..), c)| id == registry && now.saturating_duration_since(c.at) < CACHE)
            .find_map(|(_, c)| {
                c.page.entries.iter().find(|e| e.view.name == name && e.view.version == version).cloned()
            })
    }

    /// Drops what a registry answered (it was turned off or forgotten).
    fn forget(&self, registry: &str) {
        lock(&self.cache).retain(|(id, ..), _| id != registry);
    }
}

fn view(registry: &McpRegistry, query: &str, c: &Cached, cached: bool) -> RegistryPage {
    RegistryPage {
        registry_id: registry.id.clone(),
        query: query.to_string(),
        entries: c.page.entries.iter().map(|e| e.view.clone()).collect(),
        next_cursor: c.page.next_cursor.clone(),
        as_of: c.as_of,
        cached,
        skipped: c.page.skipped,
    }
}

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(run).await.map_err(CommandError::join)?
}

/// The registry that is on, for a request or an add.
pub(crate) fn turned_on(rt: &Runtime, id: &str) -> Result<McpRegistry, CommandError> {
    let found = list(&load(rt)).into_iter().find(|r| r.id == id);
    let registry = found.ok_or_else(|| CommandError::not_found("no such registry"))?;
    if !registry.on {
        return Err(CommandError::refused("registryOff", "this registry is turned off"));
    }
    Ok(registry)
}

/// Every registry and whether it is on. Nothing is contacted.
#[tauri::command]
#[specta::specta]
pub async fn registries_list(rt: State<'_, Arc<Runtime>>) -> Result<Vec<McpRegistry>, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || Ok(list(&load(&rt)))).await
}

/// Turns a registry on or off, the user's click on its switch. Nothing is contacted by the switch
/// itself. Off drops what it answered.
#[tauri::command]
#[specta::specta]
pub async fn registry_set(
    rt: State<'_, Arc<Runtime>>,
    registries: State<'_, Arc<Registries>>,
    registry_id: String,
    on: bool,
) -> Result<Vec<McpRegistry>, CommandError> {
    let (rt, registries) = (Arc::clone(&rt), Arc::clone(&registries));
    blocking(move || {
        let mut saved = load(&rt);
        if KNOWN.iter().any(|k| k.id == registry_id) {
            saved.off.retain(|i| i != &registry_id);
            if !on {
                saved.off.push(registry_id.clone());
            }
        } else {
            let custom = saved.custom.iter_mut().find(|c| c.id == registry_id);
            custom.ok_or_else(|| CommandError::not_found("no such registry"))?.on = on;
        }
        save(&rt, &saved)?;
        if !on {
            registries.forget(&registry_id);
        }
        Ok(list(&saved))
    })
    .await
}

/// Adds the user's own registry by its URL, on until its switch is turned off. Nothing is
/// contacted by the add. Refused: `registryUrl`, `bannedHost`, `registryExists`, `tooMany`.
#[tauri::command]
#[specta::specta]
pub async fn registry_add(
    rt: State<'_, Arc<Runtime>>,
    name: String,
    url: String,
) -> Result<Vec<McpRegistry>, CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        let mut saved = load(&rt);
        add_custom(&mut saved, &name, &url)?;
        save(&rt, &saved)?;
        Ok(list(&saved))
    })
    .await
}

fn add_custom(saved: &mut Saved, name: &str, url: &str) -> Result<(), CommandError> {
    let url = base_url(url)?;
    let name = monolith_adapter_claude::extcli::clean_line(name, 60);
    let name = if name.is_empty() {
        url.split("://").nth(1).unwrap_or(&url).split('/').next().unwrap_or("").to_string()
    } else {
        name
    };
    if list(saved).iter().any(|r| r.url == url) {
        return Err(CommandError::refused("registryExists", "this registry is already listed"));
    }
    if saved.custom.len() >= MAX_CUSTOM {
        return Err(CommandError::refused("tooMany", "no more than 10 own registries"));
    }
    saved.last += 1;
    saved.custom.push(Custom { id: format!("custom-{}", saved.last), name, url, on: true });
    Ok(())
}

/// Forgets a registry the user added, and what it answered.
#[tauri::command]
#[specta::specta]
pub async fn registry_remove(
    rt: State<'_, Arc<Runtime>>,
    registries: State<'_, Arc<Registries>>,
    registry_id: String,
) -> Result<Vec<McpRegistry>, CommandError> {
    let (rt, registries) = (Arc::clone(&rt), Arc::clone(&registries));
    blocking(move || {
        let mut saved = load(&rt);
        saved.custom.retain(|c| c.id != registry_id);
        save(&rt, &saved)?;
        registries.forget(&registry_id);
        Ok(list(&saved))
    })
    .await
}

/// Asks a registry that is on for a page of servers: its list when Add, MCP server opens (no
/// words), the user's search, or "More". One request, or none when the same page was asked
/// within the hour. Refused before any request: `registryOff`, `devCdpActive`. A failed request
/// carries the failure's code.
#[tauri::command]
#[specta::specta]
pub async fn registry_search(
    rt: State<'_, Arc<Runtime>>,
    registries: State<'_, Arc<Registries>>,
    registry_id: String,
    query: String,
    cursor: Option<String>,
    refresh: bool,
) -> Result<RegistryPage, CommandError> {
    let (rt, registries) = (Arc::clone(&rt), Arc::clone(&registries));
    blocking(move || {
        let registry = turned_on(&rt, &registry_id)?;
        check_cdp(rt.cdp, &registry.url)?;
        let at = monolith_adapter_claude::session::now();
        registries.search(&registry, &query, cursor.as_deref(), refresh, Instant::now(), at)
    })
    .await
}

/// With the debug webview open to CDP, only a registry on this computer is asked.
fn check_cdp(cdp: bool, url: &str) -> Result<(), CommandError> {
    let local = url.split_once("://").is_some_and(|(_, rest)| is_loopback(rest.split('/').next().unwrap_or("")));
    if cdp && !local {
        return Err(CommandError::refused(
            "devCdpActive",
            "the debug webview accepts CDP; only a registry on this computer is asked",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    use super::*;

    const FIXTURE: &str = include_str!("../../../../fixtures/registry/v0.1/servers.json");

    /// A registry on 127.0.0.1 that counts what it is asked.
    struct Server {
        port: u16,
        asked: Arc<Mutex<Vec<String>>>,
        answer: Arc<Mutex<(String, Vec<u8>)>>,
    }

    impl Server {
        fn start() -> Server {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let asked = Arc::new(Mutex::new(Vec::new()));
            let answer = Arc::new(Mutex::new(("200 OK".to_string(), FIXTURE.as_bytes().to_vec())));
            let (a, r) = (Arc::clone(&asked), Arc::clone(&answer));
            std::thread::spawn(move || {
                for stream in listener.incoming().flatten() {
                    let mut reader = BufReader::new(stream);
                    let mut head = String::new();
                    while reader.read_line(&mut head).is_ok_and(|n| n > 2) {}
                    lock(&a).push(head);
                    let (status, body) = lock(&r).clone();
                    let mut stream = reader.into_inner();
                    let _ = write!(
                        stream,
                        "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = stream.write_all(&body);
                }
            });
            Server { port, asked, answer }
        }

        fn base(&self) -> String {
            format!("http://127.0.0.1:{}", self.port)
        }

        fn registry(&self, on: bool) -> McpRegistry {
            McpRegistry { id: "custom-1".into(), name: "Local".into(), url: self.base(), on, custom: true }
        }

        fn asked(&self) -> Vec<String> {
            lock(&self.asked).clone()
        }

        fn answer(&self, status: &str, body: &[u8]) {
            *lock(&self.answer) = (status.to_string(), body.to_vec());
        }
    }

    fn search(r: &Registries, reg: &McpRegistry, query: &str, now: Instant) -> Result<RegistryPage, CommandError> {
        r.search(reg, query, None, false, now, Timestamp(7))
    }

    /// The known registries are on until the user turns them off, the user's own is on from its
    /// add; a registry that is off is never asked, and nothing is asked before a list is read.
    #[test]
    fn known_registries_are_on_and_one_that_is_off_is_never_asked() {
        let server = Server::start();
        // Startup: the client exists, the switches are read. The known ones are on; nothing is asked.
        let r = Registries::default();
        let mut saved: Saved = serde_json::from_value(serde_json::json!({})).unwrap();
        assert!(list(&saved).iter().all(|x| x.on) && list(&saved).len() == KNOWN.len());
        // A setting of the time they were off by default: the old list is no field any more.
        let old: Saved = serde_json::from_value(serde_json::json!({ "on": ["github"], "last": 2 })).unwrap();
        assert!(list(&old).iter().all(|x| x.on) && old.last == 2);
        // The user adds a registry: it is on, and nothing is asked by the add.
        add_custom(&mut saved, "Local", &server.base()).unwrap();
        assert!(list(&saved).iter().all(|x| x.on));
        // Turned off, it is refused before any request.
        let now = Instant::now();
        let e = search(&r, &server.registry(false), "", now).unwrap_err();
        assert_eq!(e.code.as_deref(), Some("registryOff"));
        saved.custom[0].on = false;
        saved.off.push("official".into());
        assert_eq!(list(&saved).iter().filter(|x| x.on).map(|x| x.id.as_str()).collect::<Vec<_>>(), ["github"]);
        assert_eq!((r.fetcher.requests(), server.asked().len()), (0, 0));
        // On: its list is read without words, as Add, MCP server opens.
        let page = search(&r, &server.registry(true), "", now).unwrap();
        assert!(!page.cached && page.entries.iter().any(|e| e.name == "io.example/weather"));
        assert_eq!((r.fetcher.requests(), server.asked().len()), (1, 1));
        let head = server.asked().remove(0);
        assert!(head.starts_with("GET /v0.1/servers?limit=30&version=latest HTTP/1.1\r\n"), "{head}");
        let lower = head.to_lowercase();
        assert!(
            !lower.contains("cookie") && !lower.contains("authorization") && lower.contains("user-agent: monolith/")
        );
    }

    /// The whole way of an entry: asked once, added from the page that was loaded, and from
    /// nowhere else; never from a registry that is off.
    #[test]
    fn an_entry_is_added_only_from_a_loaded_page_of_a_registry_that_is_on() {
        use monolith_core::library::LibraryScope;
        use monolith_core::mcp_library::{McpAddRequest, McpInputs, McpServerDef};
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()));
        let registries = Registries::default();
        // A new installation: the known registries are on, nothing was asked.
        assert!(list(&load(&rt)).iter().all(|r| r.on));
        assert_eq!(turned_on(&rt, "official").unwrap().url, KNOWN[0].url);
        let server = Server::start();
        let mut saved = load(&rt);
        add_custom(&mut saved, "Local", &server.base()).unwrap();
        saved.custom[0].on = false;
        save(&rt, &saved).unwrap();
        let request = |version: &str| McpAddRequest::Registry {
            name: "weather".into(),
            scope: LibraryScope::User,
            registry_id: "custom-1".into(),
            entry: "io.example/weather".into(),
            version: version.into(),
            option: "package:0".into(),
            inputs: McpInputs([("env:WEATHER_API_KEY".to_string(), "fake-key".to_string())].into()),
        };
        let draft = |version: &str| crate::mcp_library::draft(&rt, &registries, request(version));
        let code = |version: &str| draft(version).unwrap_err().code.unwrap();
        assert_eq!(code("1.4.2"), "registryOff");
        saved.custom[0].on = true;
        save(&rt, &saved).unwrap();
        assert_eq!(code("1.4.2"), "entryExpired", "no page was loaded");
        assert_eq!((registries.fetcher.requests(), server.asked().len()), (0, 0));
        let registry = turned_on(&rt, "custom-1").unwrap();
        search(&registries, &registry, "", Instant::now()).unwrap();
        let d = draft("1.4.2").unwrap();
        assert_eq!(d.server.command_line().unwrap(), ["npx", "-y", "@example/weather-mcp@1.4.2", "--units", "metric"]);
        assert!(matches!(d.server, McpServerDef::Local { .. }));
        // Another version than the listed one, or the registry turned off since.
        assert_eq!(code("9.9.9"), "entryExpired");
        saved.custom[0].on = false;
        save(&rt, &saved).unwrap();
        assert_eq!(code("1.4.2"), "registryOff");
        assert_eq!(server.asked().len(), 1, "adding asks nothing more");
        // What was typed is nowhere in the store.
        assert!(!format!("{:?}", rt.store.setting_get(SETTING).unwrap()).contains("fake-key"));
    }

    /// Cached for an hour; another search, another page and Refresh ask again.
    #[test]
    fn answers_are_cached_for_an_hour() {
        let server = Server::start();
        let r = Registries::default();
        let reg = server.registry(true);
        let t0 = Instant::now();
        assert!(!search(&r, &reg, "  weather ", t0).unwrap().cached);
        let again = search(&r, &reg, "weather", t0 + Duration::from_secs(3_599)).unwrap();
        assert!(again.cached && again.as_of == Timestamp(7));
        assert_eq!(server.asked().len(), 1);
        assert!(!search(&r, &reg, "weather", t0 + CACHE).unwrap().cached, "an hour is over");
        r.search(&reg, "weather", Some("page-2"), false, t0 + CACHE, Timestamp(8)).unwrap();
        r.search(&reg, "weather", None, true, t0 + CACHE, Timestamp(9)).unwrap();
        let asked = server.asked();
        assert_eq!(asked.len(), 4);
        assert!(asked[0].contains("&search=weather HTTP"));
        assert!(asked[2].contains("&search=weather&cursor=page-2 HTTP"));
        // An entry comes from a page the user loaded, and not after it expired or was forgotten.
        let t1 = t0 + CACHE;
        assert!(r.entry("custom-1", "io.example/weather", "1.4.2", t1).is_some());
        assert!(r.entry("custom-1", "io.example/weather", "1.3.0", t1).is_none());
        assert!(r.entry("official", "io.example/weather", "1.4.2", t1).is_none());
        assert!(r.entry("custom-1", "io.example/weather", "1.4.2", t1 + CACHE).is_none());
        r.forget("custom-1");
        assert!(r.entry("custom-1", "io.example/weather", "1.4.2", t1).is_none());
        assert!(!search(&r, &reg, "weather", t1).unwrap().cached);
        // The query is only ever part of the query string.
        search(&r, &reg, "a b&cursor=x#/../é", t1).unwrap();
        assert!(server.asked().last().unwrap().contains("&search=a%20b%26cursor%3Dx%23%2F..%2F%C3%A9 HTTP"));
        for bad in ["x".repeat(201), "a\nb".to_string()] {
            assert!(search(&r, &reg, &bad, t1).is_err());
        }
    }

    #[test]
    fn bad_answers_are_refused_and_not_kept() {
        let server = Server::start();
        let r = Registries::default();
        let reg = server.registry(true);
        let now = Instant::now();
        let code = |r: &Registries| search(r, &reg, "", now).unwrap_err().code.unwrap();
        server.answer("500 Oops", b"{}");
        assert_eq!(code(&r), "httpStatus");
        server.answer("200 OK", b"<html>");
        assert_eq!(code(&r), "registryShape");
        server.answer("200 OK", br#"{"items":[]}"#);
        assert_eq!(code(&r), "registryShape");
        server.answer("200 OK", &vec![b' '; (MAX_BYTES + 1) as usize]);
        assert_eq!(code(&r), "tooLarge");
        // A redirect to another host is not followed; nothing else is asked.
        let other = Server::start();
        server.answer(&format!("302 Found\r\nLocation: {}/v0.1/servers", other.base()), b"");
        assert_eq!(code(&r), "hostNotAllowed");
        server.answer("302 Found\r\nLocation: https://api.anthropic.com/mcp-registry", b"");
        assert_eq!(code(&r), "bannedHost");
        assert!(other.asked().is_empty());
        server.answer("200 OK", br#"{"servers":[]}"#);
        assert!(search(&r, &reg, "", now).unwrap().entries.is_empty());
    }

    /// A registry's address: https, or http to this computer; never an Anthropic or OpenAI host.
    #[test]
    fn registry_addresses_are_checked() {
        for (input, want) in [
            ("https://registry.example.invalid", "https://registry.example.invalid"),
            (" https://registry.example.invalid/ ", "https://registry.example.invalid"),
            ("https://registry.example.invalid/v0.1/servers", "https://registry.example.invalid"),
            ("https://registry.example.invalid/mcp/v0.1", "https://registry.example.invalid/mcp"),
            ("http://127.0.0.1:8080", "http://127.0.0.1:8080"),
            ("http://localhost:8080/", "http://localhost:8080"),
        ] {
            assert_eq!(base_url(input).unwrap(), want);
        }
        for (input, code) in [
            ("", "registryUrl"),
            ("registry.example.invalid", "registryUrl"),
            ("http://registry.example.invalid", "registryUrl"),
            ("http://127.0.0.1.example.invalid", "registryUrl"),
            ("ftp://x.invalid", "registryUrl"),
            ("file:///C:/x", "registryUrl"),
            ("https://u:p@x.invalid", "registryUrl"),
            ("https://x.invalid?a=b", "registryUrl"),
            ("https://x.invalid#a", "registryUrl"),
            ("https://x.invalid/a b", "registryUrl"),
            ("https://é.invalid", "registryUrl"),
            ("https://", "registryUrl"),
            ("https://api.anthropic.com/mcp-registry", "bannedHost"),
            ("https://claude.ai", "bannedHost"),
            ("https://API.OpenAI.com./x", "bannedHost"),
        ] {
            assert_eq!(base_url(input).unwrap_err().code.as_deref(), Some(code), "{input}");
        }
        for k in KNOWN {
            assert_eq!(base_url(k.url).unwrap(), k.url, "a known registry is a usable address");
        }
        let mut saved = Saved::default();
        add_custom(&mut saved, "", "https://registry.example.invalid/mcp").unwrap();
        assert_eq!((saved.custom[0].name.as_str(), saved.custom[0].on), ("registry.example.invalid", true));
        let e = add_custom(&mut saved, "x", "https://registry.example.invalid/mcp/").unwrap_err();
        assert_eq!(e.code.as_deref(), Some("registryExists"));
        assert!(add_custom(&mut saved, "x", KNOWN[0].url).is_err());
        for i in 1..MAX_CUSTOM {
            add_custom(&mut saved, "x", &format!("https://r{i}.example.invalid")).unwrap();
        }
        assert_eq!(
            add_custom(&mut saved, "x", "https://z.example.invalid").unwrap_err().code.as_deref(),
            Some("tooMany")
        );
        // A tampered setting cannot name a host that is never contacted.
        saved.custom[0].url = "https://api.anthropic.com".into();
        saved.custom[0].on = true;
        assert!(!list(&saved).iter().any(|r| r.url.contains("anthropic")));
        assert!(check_cdp(true, "http://127.0.0.1:9000").is_ok() && check_cdp(false, KNOWN[0].url).is_ok());
        assert_eq!(check_cdp(true, KNOWN[0].url).unwrap_err().code.as_deref(), Some("devCdpActive"));
        assert_eq!(
            check_cdp(true, "https://localhost.evil.invalid").unwrap_err().code.as_deref(),
            Some("devCdpActive")
        );
    }
}
