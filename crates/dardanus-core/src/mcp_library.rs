//! MCP servers in the extension library (W4-07; docs/design/extensions.md "MCP servers"):
//! what the user asks to add, remove or sign in to, what a registry lists, and exactly what a
//! click will run.
//!
//! Pure data and its checks (no IO). Values the user types can be secrets: [`McpField`],
//! [`McpArg`] and [`McpOauth`] never show a value in `Debug`, and everything that leaves for
//! the UI ([`McpPlan`]) carries masked text only. Registry texts in here were cleaned by the
//! adapter (a registry entry is hostile text).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::ids::Timestamp;
use crate::library::LibraryScope;

/// What stands for a secret in anything that is shown.
pub const MASK: &str = "•••";
/// Caps on what a user (or a registry entry) may put in one server.
pub const MAX_SERVER_NAME: usize = 64;
pub const MAX_FIELDS: usize = 64;
pub const MAX_ARGS: usize = 64;
pub const MAX_VALUE: usize = 8 << 10;
pub const MAX_URL: usize = 2_000;
/// The largest JSON handed to the CLI on stdin.
pub const MAX_CONFIG: usize = 64 << 10;

/// Names the CLI keeps for its own servers (pages/mcp.md "Configuration warnings" and
/// managed-mcp.md), compared without case and with every other character as `-`, since the
/// CLI builds tool names that way.
pub const RESERVED_NAMES: &[&str] =
    &["workspace", "claude-in-chrome", "computer-use", "claude-preview", "claude-browser", "anthropic-skills", "ide"];
/// Prefixes whose tool names would read as another kind of server: an account connector
/// (`claude.ai X`), a plugin's server (`plugin:p:s`), Dardanus's own tools.
pub const RESERVED_PREFIXES: &[&str] = &["claude-ai-", "dardanus"];

// ---------------------------------------------------------------------------------------
// Problems
// ---------------------------------------------------------------------------------------

/// Why a server cannot be added as asked: a stable code and the field it is about. Never a
/// value.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[error("{message}")]
pub struct McpProblem {
    pub code: &'static str,
    pub field: Option<String>,
    pub message: String,
}

impl McpProblem {
    pub fn new(code: &'static str, field: Option<&str>, message: impl Into<String>) -> McpProblem {
        McpProblem { code, field: field.map(str::to_string), message: message.into() }
    }
}

// ---------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------

/// Whether the CLI (or Dardanus) keeps this name for its own servers.
pub fn is_reserved_name(name: &str) -> bool {
    let norm: String =
        name.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' }).collect();
    RESERVED_NAMES.contains(&norm.as_str())
        || RESERVED_PREFIXES.iter().any(|p| norm.starts_with(p))
        // `plugin_issue-kit_tracker` has the tool names of `plugin:issue-kit:tracker`.
        || name.to_ascii_lowercase().starts_with("plugin_")
}

/// A server name a user may add: 1-64 characters of `[A-Za-z0-9_-]`, not starting with `-`
/// (it is never read as an option), not reserved.
pub fn check_new_name(name: &str) -> Result<(), McpProblem> {
    let ok = !name.is_empty()
        && name.len() <= MAX_SERVER_NAME
        && !name.starts_with('-')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'));
    if !ok {
        return Err(McpProblem::new(
            "mcpName",
            Some("name"),
            "a server name has 1-64 letters, digits, hyphens or underscores and does not start with a hyphen",
        ));
    }
    if is_reserved_name(name) {
        return Err(McpProblem::new("reservedName", Some("name"), "that name is reserved; choose another one"));
    }
    Ok(())
}

/// A short name for a registry entry (`io.example/weather-mcp` → `weather-mcp`), or an empty
/// string when nothing usable is left. The user can change it.
pub fn suggest_name(registry_name: &str) -> String {
    let last = registry_name.rsplit('/').next().unwrap_or("");
    let mut out = String::new();
    for c in last.chars() {
        let c = if c.is_ascii_alphanumeric() || c == '_' { c } else { '-' };
        if c == '-' && (out.is_empty() || out.ends_with('-')) {
            continue;
        }
        out.push(c);
    }
    let out: String = out.trim_matches('-').chars().take(MAX_SERVER_NAME).collect();
    if check_new_name(&out).is_ok() { out } else { String::new() }
}

// ---------------------------------------------------------------------------------------
// Secrets
// ---------------------------------------------------------------------------------------

/// The words of a name (`apiKey`, `API_KEY`, `x-api-key` → `api`, `key`).
fn words(name: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut prev_lower = false;
    for c in name.chars() {
        if !c.is_ascii_alphanumeric() || (prev_lower && c.is_ascii_uppercase()) {
            out.push(String::new());
        }
        if c.is_ascii_alphanumeric()
            && let Some(w) = out.last_mut()
        {
            w.push(c.to_ascii_lowercase());
        }
        prev_lower = c.is_ascii_lowercase() || c.is_ascii_digit();
    }
    out.retain(|w| !w.is_empty());
    out
}

/// A name that says its value is a secret, whatever a registry claims.
pub fn secret_name(name: &str) -> bool {
    const WORDS: &[&str] = &[
        "key",
        "keys",
        "apikey",
        "token",
        "tokens",
        "secret",
        "secrets",
        "password",
        "passwd",
        "passphrase",
        "pwd",
        "pass",
        "auth",
        "authorization",
        "credential",
        "credentials",
        "cookie",
        "bearer",
        "pat",
        "jwt",
        "dsn",
        "signature",
        "private",
    ];
    const PARTS: &[&str] = &["token", "secret", "password", "passwd", "apikey", "credential"];
    let words = words(name);
    words.iter().any(|w| WORDS.contains(&w.as_str()) || PARTS.iter().any(|p| w.contains(p)))
        || words.windows(2).any(|w| w[0] == "connection" && matches!(w[1].as_str(), "string" | "url" | "uri"))
}

/// A value that looks like a credential, whatever its field is called.
pub fn secret_shape(value: &str) -> bool {
    const PREFIXES: &[&str] = &[
        "ghp_",
        "gho_",
        "ghu_",
        "ghs_",
        "ghr_",
        "github_pat_",
        "glpat-",
        "sk-",
        "sk_",
        "rk_",
        "pk_",
        "xoxa-",
        "xoxb-",
        "xoxp-",
        "xoxs-",
        "xapp-",
        "AKIA",
        "ASIA",
        "AIza",
        "ya29.",
        "eyJ",
        "npm_",
        "hf_",
        "dop_v1_",
        "shpat_",
        "SG.",
        "-----BEGIN",
        "whsec_",
        "lin_api_",
        "secret_",
        "ntn_",
    ];
    let v = value.trim();
    let bare = ["Bearer ", "bearer ", "Basic ", "basic ", "Token ", "token "]
        .iter()
        .find_map(|p| v.strip_prefix(p))
        .map(str::trim);
    if bare.is_some_and(|b| !b.is_empty() && !only_references(b)) {
        return true;
    }
    if PREFIXES.iter().any(|p| v.starts_with(p) && v.len() >= p.len() + 6) {
        return true;
    }
    // A password in a URL's authority.
    if let Some((_, rest)) = v.split_once("://")
        && let Some((user, _)) = rest.split(['/', '?', '#']).next().unwrap_or("").rsplit_once('@')
        && user.contains(':')
        && !only_references(user.split_once(':').map_or("", |(_, p)| p))
    {
        return true;
    }
    // A long run of one token alphabet with letters and digits mixed. What pins code is none:
    // it must stay readable in what is shown.
    without_pins(v)
        .split(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '+' | '/' | '=')))
        .filter(|run| run.len() >= 24)
        .any(|run| {
            let digits = run.chars().filter(char::is_ascii_digit).count();
            let letters = run.chars().filter(char::is_ascii_alphabetic).count();
            let seps = run.len() - digits - letters;
            digits >= 4 && letters >= 4 && seps * 6 < run.len()
        })
}

/// `value` without image digests (`sha256:<64 hex>`) and commits a git URL is pinned to
/// (`git…@<40 hex>`).
fn without_pins(value: &str) -> String {
    let pinned = |rest: &str, n: usize| {
        let hex = rest.chars().take_while(char::is_ascii_hexdigit).count();
        hex == n
    };
    let mut out = value.to_string();
    for (mark, n, needs) in [("sha256:", 64, ""), ("@", 40, "git")] {
        while let Some(i) = out.match_indices(mark).map(|(i, _)| i).find(|i| pinned(&out[i + mark.len()..], n)) {
            if !out[..i].contains(needs) {
                break;
            }
            out.replace_range(i..i + mark.len() + n, " ");
        }
    }
    out
}

/// The value is nothing but `${VAR}` references (no `:-default`, which would be a literal).
fn only_references(value: &str) -> bool {
    let mut rest = value.trim();
    if rest.is_empty() {
        return false;
    }
    while !rest.is_empty() {
        let Some(body) = rest.strip_prefix("${") else { return false };
        let Some((name, after)) = body.split_once('}') else { return false };
        if !is_env_name(name) {
            return false;
        }
        rest = after;
    }
    true
}

/// A value that carries no literal of its own: `${VAR}` references, optionally after an
/// authorization scheme (`Bearer ${TOKEN}`).
pub fn is_reference(value: &str) -> bool {
    let v = value.trim();
    let v = ["Bearer ", "bearer ", "Basic ", "basic ", "Token ", "token "]
        .iter()
        .find_map(|p| v.strip_prefix(p))
        .unwrap_or(v);
    only_references(v)
}

/// What is shown for a value that must not be: its `${VAR}` references when it is nothing
/// else, else the mask.
fn masked(value: &str) -> String {
    if value.is_empty() || is_reference(value) { value.to_string() } else { MASK.to_string() }
}

/// `[A-Za-z_][A-Za-z0-9_]*`.
pub fn is_env_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && !name.starts_with(|c: char| c.is_ascii_digit())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// An HTTP header name (RFC 9110 token), at most 128 characters.
pub fn is_header_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "!#$%&'*+-.^_`|~".contains(c))
}

// ---------------------------------------------------------------------------------------
// What the user asks to add
// ---------------------------------------------------------------------------------------

/// One environment variable or header. `Debug` shows no value.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct McpField {
    pub name: String,
    pub value: String,
    /// Declared secret (by the user or the registry); names and values that look like one
    /// count as secrets anyway ([`McpField::is_secret`]).
    pub secret: bool,
}

impl McpField {
    pub fn is_secret(&self) -> bool {
        self.secret || secret_name(&self.name) || secret_shape(&self.value)
    }
}

impl std::fmt::Debug for McpField {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("McpField").field("name", &self.name).field("bytes", &self.value.len()).finish()
    }
}

/// One argument of a local server's command. `Debug` shows no value.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct McpArg {
    pub value: String,
    pub secret: bool,
}

impl McpArg {
    pub fn plain(value: impl Into<String>) -> McpArg {
        McpArg { value: value.into(), secret: false }
    }
}

impl std::fmt::Debug for McpArg {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("McpArg").field("bytes", &self.value.len()).field("secret", &self.secret).finish()
    }
}

/// A pre-registered OAuth client of a remote server. The secret goes to the CLI in one
/// child's environment (`MCP_CLIENT_SECRET`), never on its command line. `Debug` shows none.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct McpOauth {
    pub client_id: Option<String>,
    pub callback_port: Option<u16>,
    pub client_secret: Option<String>,
}

impl McpOauth {
    fn is_empty(&self) -> bool {
        self.client_id.is_none() && self.callback_port.is_none() && self.client_secret.is_none()
    }
}

impl std::fmt::Debug for McpOauth {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("McpOauth")
            .field("client_id", &self.client_id.is_some())
            .field("callback_port", &self.callback_port)
            .field("client_secret", &self.client_secret.is_some())
            .finish()
    }
}

/// How a remote server is reached.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum McpTransport {
    /// Streamable HTTP.
    Http,
    /// Server-sent events (deprecated by the protocol).
    Sse,
}

impl McpTransport {
    pub fn as_str(self) -> &'static str {
        match self {
            McpTransport::Http => "http",
            McpTransport::Sse => "sse",
        }
    }
}

/// One server as Claude Code takes it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum McpServerDef {
    /// A program Claude Code starts on every start.
    Local { command: String, args: Vec<McpArg>, env: Vec<McpField> },
    /// A URL Claude Code connects to.
    Remote { transport: McpTransport, url: String, headers: Vec<McpField>, oauth: Option<McpOauth> },
}

/// A server to add: what, under which name, for whom.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct McpDraft {
    pub name: String,
    pub scope: LibraryScope,
    pub server: McpServerDef,
}

/// Which arguments are secrets: declared, shaped like one, or the value of a flag that names
/// one (`--token x`, `--api-key=x`).
pub fn secret_args(args: &[McpArg]) -> Vec<bool> {
    let mut out = Vec::with_capacity(args.len());
    let mut after_flag = false;
    for a in args {
        let (flag, inline) = match a.value.strip_prefix('-') {
            Some(_) => match a.value.split_once('=') {
                Some((f, _)) => (Some(f), true),
                None => (Some(a.value.as_str()), false),
            },
            None => (None, false),
        };
        let names_secret = flag.is_some_and(secret_name);
        let value = flag.is_none();
        out.push(a.secret || (value && after_flag) || (names_secret && inline) || secret_shape(&a.value));
        after_flag = names_secret && !inline;
    }
    out
}

fn mask_arg(arg: &McpArg, secret: bool) -> String {
    if !secret {
        return arg.value.clone();
    }
    match arg.value.split_once('=') {
        Some((flag, value)) if flag.starts_with('-') && !arg.secret => format!("{flag}={}", masked(value)),
        _ => masked(&arg.value),
    }
}

fn percent_free(s: &str) -> bool {
    !s.chars().any(|c| c.is_control() || c.is_whitespace())
}

/// A URL's parts as far as this module needs them.
struct UrlParts<'a> {
    scheme: &'a str,
    authority: &'a str,
    path: &'a str,
    query: Option<&'a str>,
}

fn url_parts(url: &str) -> Option<UrlParts<'_>> {
    let (scheme, rest) = url.split_once("://")?;
    let rest = rest.split('#').next().unwrap_or(rest);
    let (before, query) = match rest.split_once('?') {
        Some((b, q)) => (b, Some(q)),
        None => (rest, None),
    };
    let (authority, path) = match before.find('/') {
        Some(i) => (&before[..i], &before[i..]),
        None => (before, ""),
    };
    Some(UrlParts { scheme, authority, path, query })
}

/// The host of an authority, without port, lowercased (`[::1]` keeps its brackets).
fn host_of(authority: &str) -> String {
    let host = match authority.strip_prefix('[') {
        Some(rest) => match rest.split_once(']') {
            Some((h, _)) => format!("[{h}]"),
            None => authority.to_string(),
        },
        None => authority.split(':').next().unwrap_or(authority).to_string(),
    };
    host.trim_end_matches('.').to_ascii_lowercase()
}

/// A host on this computer.
pub fn is_loopback_host(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]")
}

/// A URL as shown: query values and path segments that look like secrets masked.
pub fn mask_url(url: &str) -> String {
    let Some(p) = url_parts(url) else { return MASK.to_string() };
    let authority = p.authority.rsplit_once('@').map_or(p.authority, |(_, h)| h);
    let path: Vec<String> =
        p.path.split('/').map(|s| if secret_shape(s) { MASK.to_string() } else { s.to_string() }).collect();
    let mut out = format!("{}://{authority}{}", p.scheme, path.join("/"));
    if let Some(q) = p.query {
        let pairs: Vec<String> = q
            .split('&')
            .map(|kv| match kv.split_once('=') {
                Some((k, v)) if secret_name(k) || secret_shape(v) => format!("{k}={}", masked(v)),
                _ => kv.to_string(),
            })
            .collect();
        out.push('?');
        out.push_str(&pairs.join("&"));
    }
    out
}

/// The query parameters of a URL that hold a literal secret.
fn url_secrets(url: &str) -> Vec<String> {
    let Some(p) = url_parts(url) else { return Vec::new() };
    let mut out: Vec<String> = p
        .query
        .map(|q| {
            q.split('&')
                .filter_map(|kv| kv.split_once('='))
                .filter(|(k, v)| !v.is_empty() && (secret_name(k) || secret_shape(v)) && !is_reference(v))
                .map(|(k, _)| format!("url?{k}"))
                .collect()
        })
        .unwrap_or_default();
    if p.path.split('/').any(secret_shape) {
        out.push("url".into());
    }
    out
}

/// A remote server's URL: `https://` (or `http://`), a host, no credentials, no spaces. Text
/// in `${VAR}` is kept as it is (the CLI expands it).
pub fn check_url(url: &str) -> Result<(), McpProblem> {
    let bad = |m: &str| Err(McpProblem::new("mcpUrl", Some("url"), m));
    if url.len() > MAX_URL || !percent_free(url) || !url.is_ascii() {
        return bad("a URL has no spaces or non-ASCII characters and at most 2,000 characters");
    }
    if url.starts_with("${") {
        return Ok(());
    }
    let Some(p) = url_parts(url) else { return bad("a URL starts with https:// or http://") };
    if !matches!(p.scheme.to_ascii_lowercase().as_str(), "https" | "http") {
        return bad("a URL starts with https:// or http://");
    }
    if p.authority.contains('@') {
        return bad("a URL carries no user name or password; use a header");
    }
    if host_of(p.authority).is_empty() || p.authority.starts_with(':') {
        return bad("a URL names a host");
    }
    Ok(())
}

/// `http://` to another computer: the traffic is not encrypted.
pub fn is_plain_http(url: &str) -> bool {
    url_parts(url).is_some_and(|p| p.scheme.eq_ignore_ascii_case("http") && !is_loopback_host(&host_of(p.authority)))
}

fn check_value(code: &'static str, field: &str, value: &str) -> Result<(), McpProblem> {
    if value.len() > MAX_VALUE || value.chars().any(char::is_control) {
        return Err(McpProblem::new(code, Some(field), "a value is one line without control characters"));
    }
    if value.trim() != value {
        // pages/mcp.md "Hidden whitespace": kept as written and then refused by servers.
        return Err(McpProblem::new(code, Some(field), "a value starts or ends with a space; remove it"));
    }
    Ok(())
}

impl McpServerDef {
    /// Checks every part (names, lengths, characters). Never repeats a value.
    pub fn check(&self) -> Result<(), McpProblem> {
        let fields = match self {
            McpServerDef::Local { command, args, env } => {
                if command.is_empty() || command.starts_with('-') {
                    return Err(McpProblem::new("mcpCommand", Some("command"), "a local server needs a program"));
                }
                check_value("mcpCommand", "command", command)?;
                if args.len() > MAX_ARGS {
                    return Err(McpProblem::new("mcpArgs", Some("args"), "too many arguments"));
                }
                for (i, a) in args.iter().enumerate() {
                    check_value("mcpArgs", &format!("args[{i}]"), &a.value)?;
                }
                env
            }
            McpServerDef::Remote { url, headers, oauth, .. } => {
                check_url(url)?;
                if let Some(o) = oauth {
                    if let Some(id) = &o.client_id {
                        check_value("mcpOauth", "clientId", id)?;
                        if id.is_empty() {
                            return Err(McpProblem::new("mcpOauth", Some("clientId"), "the client id is empty"));
                        }
                    }
                    if let Some(s) = &o.client_secret {
                        check_value("mcpOauth", "clientSecret", s)?;
                        if s.is_empty() || o.client_id.is_none() {
                            return Err(McpProblem::new(
                                "mcpOauth",
                                Some("clientSecret"),
                                "a client secret needs the client id it belongs to",
                            ));
                        }
                    }
                    if o.callback_port == Some(0) {
                        return Err(McpProblem::new("mcpOauth", Some("callbackPort"), "not a port"));
                    }
                }
                headers
            }
        };
        if fields.len() > MAX_FIELDS {
            return Err(McpProblem::new("mcpValue", None, "too many values"));
        }
        let mut seen: Vec<String> = Vec::new();
        for f in fields {
            let ok = match self {
                McpServerDef::Local { .. } => is_env_name(&f.name),
                McpServerDef::Remote { .. } => is_header_name(&f.name),
            };
            let key = f.name.to_ascii_lowercase();
            if !ok || seen.contains(&key) {
                return Err(McpProblem::new("mcpField", Some(&f.name), "not a name that can be used, or used twice"));
            }
            seen.push(key);
            check_value("mcpValue", &f.name, &f.value)?;
        }
        if self.config().to_string().len() > MAX_CONFIG {
            return Err(McpProblem::new("mcpValue", None, "the server's configuration is too large"));
        }
        Ok(())
    }

    /// The JSON `claude mcp add-json` reads on stdin.
    pub fn config(&self) -> Value {
        self.json(|a, _| a.value.clone(), |f| f.value.clone(), str::to_string)
    }

    /// The same JSON as shown: secrets masked, `${VAR}` references kept.
    pub fn masked_config(&self) -> Value {
        self.json(mask_arg, |f| if f.is_secret() { masked(&f.value) } else { f.value.clone() }, mask_url)
    }

    /// The masked JSON as text: one key per line, in the order Claude Code's docs use.
    pub fn masked_text(&self) -> String {
        let config = self.masked_config();
        let order = ["type", "command", "args", "env", "url", "headers", "oauth"];
        let lines: Vec<String> =
            order.iter().filter_map(|k| config.get(*k).map(|v| format!("  \"{k}\": {}", spaced(v)))).collect();
        format!("{{\n{}\n}}", lines.join(",\n"))
    }

    fn json(
        &self,
        arg: impl Fn(&McpArg, bool) -> String,
        field: impl Fn(&McpField) -> String,
        url: impl Fn(&str) -> String,
    ) -> Value {
        let map = |fields: &[McpField]| -> Map<String, Value> {
            fields.iter().map(|f| (f.name.clone(), Value::String(field(f)))).collect()
        };
        match self {
            McpServerDef::Local { command, args, env } => {
                let secrets = secret_args(args);
                let args: Vec<String> = args.iter().zip(secrets).map(|(a, s)| arg(a, s)).collect();
                let mut v = json!({ "type": "stdio", "command": command, "args": args });
                if !env.is_empty() {
                    v["env"] = Value::Object(map(env));
                }
                v
            }
            McpServerDef::Remote { transport, url: u, headers, oauth } => {
                let mut v = json!({ "type": transport.as_str(), "url": url(u) });
                if !headers.is_empty() {
                    v["headers"] = Value::Object(map(headers));
                }
                // The secret itself is not in the JSON (`MCP_CLIENT_SECRET`).
                let mut o = Map::new();
                if let Some(oauth) = oauth {
                    if let Some(id) = &oauth.client_id {
                        o.insert("clientId".into(), json!(id));
                    }
                    if let Some(port) = oauth.callback_port {
                        o.insert("callbackPort".into(), json!(port));
                    }
                }
                if !o.is_empty() {
                    v["oauth"] = Value::Object(o);
                }
                v
            }
        }
    }

    /// The fields that hold a literal secret (names only): nothing of these may go into a
    /// project's committed `.mcp.json`.
    pub fn literal_secrets(&self) -> Vec<String> {
        let of = |fields: &[McpField]| -> Vec<String> {
            fields
                .iter()
                .filter(|f| f.is_secret() && !f.value.is_empty() && !is_reference(&f.value))
                .map(|f| f.name.clone())
                .collect()
        };
        match self {
            McpServerDef::Local { command, args, env } => {
                let mut out = of(env);
                if secret_shape(command) {
                    out.push("command".into());
                }
                for (i, (a, secret)) in args.iter().zip(secret_args(args)).enumerate() {
                    let value =
                        a.value.split_once('=').filter(|(f, _)| f.starts_with('-')).map_or(&a.value[..], |p| p.1);
                    if secret && !is_reference(value) {
                        out.push(format!("args[{i}]"));
                    }
                }
                out
            }
            McpServerDef::Remote { url, headers, oauth, .. } => {
                let mut out = of(headers);
                out.extend(url_secrets(url));
                if oauth.as_ref().is_some_and(|o| o.client_secret.is_some()) {
                    out.push("clientSecret".into());
                }
                out
            }
        }
    }

    /// Every literal value that may be a secret, for scrubbing the CLI's messages.
    pub fn values(&self) -> Vec<String> {
        let mut out: Vec<String> = match self {
            McpServerDef::Local { args, env, .. } => env
                .iter()
                .map(|f| f.value.clone())
                .chain(args.iter().zip(secret_args(args)).filter(|(_, s)| *s).flat_map(|(a, _)| {
                    let inline = a.value.split_once('=').map(|(_, v)| v.to_string());
                    std::iter::once(a.value.clone()).chain(inline)
                }))
                .collect(),
            McpServerDef::Remote { headers, oauth, url, .. } => {
                let mut v: Vec<String> = Vec::new();
                for f in headers {
                    v.push(f.value.clone());
                    v.extend(f.value.split_once(' ').map(|(_, t)| t.to_string()));
                }
                v.extend(oauth.iter().filter_map(|o| o.client_secret.clone()));
                if let Some(q) = url_parts(url).and_then(|p| p.query) {
                    v.extend(
                        q.split('&')
                            .filter_map(|kv| kv.split_once('='))
                            .filter(|(k, v)| secret_name(k) || secret_shape(v))
                            .map(|(_, v)| v.to_string()),
                    );
                }
                v
            }
        };
        // A short or empty value would blank ordinary words.
        out.retain(|v| v.len() >= 4);
        out
    }

    /// The client secret that goes into the one child's environment.
    pub fn client_secret(&self) -> Option<&str> {
        match self {
            McpServerDef::Remote { oauth: Some(o), .. } => o.client_secret.as_deref(),
            _ => None,
        }
    }

    pub fn is_remote(&self) -> bool {
        matches!(self, McpServerDef::Remote { .. })
    }

    /// The command and its arguments, as a policy compares them (local servers).
    pub fn command_line(&self) -> Option<Vec<String>> {
        match self {
            McpServerDef::Local { command, args, .. } => {
                Some(std::iter::once(command.clone()).chain(args.iter().map(|a| a.value.clone())).collect())
            }
            McpServerDef::Remote { .. } => None,
        }
    }

    pub fn url(&self) -> Option<&str> {
        match self {
            McpServerDef::Remote { url, .. } => Some(url),
            McpServerDef::Local { .. } => None,
        }
    }

    /// What Claude Code starts or connects to, as shown (secrets masked).
    pub fn runs(&self) -> McpRuns {
        match self {
            McpServerDef::Local { command, args, .. } => {
                let words = std::iter::once(command.clone())
                    .chain(args.iter().zip(secret_args(args)).map(|(a, s)| mask_arg(a, s)))
                    .collect();
                McpRuns { kind: "program".into(), words, url: None, downloads: downloader(command, args) }
            }
            McpServerDef::Remote { url, .. } => {
                McpRuns { kind: "url".into(), words: Vec::new(), url: Some(mask_url(url)), downloads: None }
            }
        }
    }

    /// The env variables or headers as the plan names them.
    pub fn plan_fields(&self) -> Vec<McpPlanField> {
        let (place, fields) = match self {
            McpServerDef::Local { env, .. } => ("env", env),
            McpServerDef::Remote { headers, .. } => ("header", headers),
        };
        let mut out: Vec<McpPlanField> = fields
            .iter()
            .map(|f| McpPlanField {
                place: place.into(),
                name: f.name.clone(),
                secret: f.is_secret(),
                reference: is_reference(&f.value),
            })
            .collect();
        if self.client_secret().is_some() {
            out.push(McpPlanField {
                place: "oauth".into(),
                name: "client secret".into(),
                secret: true,
                reference: false,
            });
        }
        out
    }

    /// Notes about what it does (codes).
    pub fn notes(&self) -> Vec<&'static str> {
        let mut out = Vec::new();
        match self {
            McpServerDef::Local { command, args, .. } => {
                if downloader(command, args).is_some() {
                    out.push("downloads");
                    if !is_pinned(command, args) {
                        out.push("unpinned");
                    }
                }
                if secret_args(args).iter().zip(args).any(|(s, a)| *s && !is_reference(&a.value)) {
                    out.push("secretInArgs");
                }
                if mounts(command, args) {
                    out.push("mounts");
                }
            }
            McpServerDef::Remote { transport, url, oauth, .. } => {
                if is_plain_http(url) {
                    out.push("plainHttp");
                }
                if *transport == McpTransport::Sse {
                    out.push("sse");
                }
                if oauth.as_ref().is_some_and(|o| !o.is_empty()) {
                    out.push("oauthClient");
                }
            }
        }
        out
    }
}

/// JSON on one line, with a space after each `,` and `:` outside texts.
fn spaced(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(spaced).collect::<Vec<_>>().join(", ")),
        Value::Object(o) if o.is_empty() => "{}".into(),
        Value::Object(o) => {
            let pairs: Vec<String> =
                o.iter().map(|(k, v)| format!("{}: {}", Value::String(k.clone()), spaced(v))).collect();
            format!("{{ {} }}", pairs.join(", "))
        }
        other => other.to_string(),
    }
}

/// The program's bare name (`C:\x\npx.cmd` → `npx`).
fn program_name(command: &str) -> String {
    let last = command.rsplit(['/', '\\']).next().unwrap_or(command).to_ascii_lowercase();
    for ext in [".cmd", ".exe", ".bat", ".ps1"] {
        if let Some(s) = last.strip_suffix(ext) {
            return s.to_string();
        }
    }
    last
}

/// A command that downloads and runs code on every start, by where from.
fn downloader(command: &str, args: &[McpArg]) -> Option<String> {
    let first = args.iter().map(|a| a.value.as_str()).find(|a| !a.starts_with('-'));
    let source = match (program_name(command).as_str(), first) {
        ("npx" | "pnpx" | "bunx", _) => "npm",
        ("npm", Some("exec" | "x")) | ("pnpm" | "yarn", Some("dlx")) => "npm",
        ("uvx" | "pipx", _) | ("uv", Some("tool")) => "PyPI",
        ("docker" | "podman", Some("run")) => "container",
        ("dnx", _) => "NuGet",
        _ => return None,
    };
    Some(source.into())
}

/// An exact version as npm and PyPI publish it: digits first, no range, tag or wildcard.
pub fn is_exact_version(version: &str) -> bool {
    !version.is_empty()
        && version.len() <= 100
        && version.starts_with(|c: char| c.is_ascii_digit())
        && version.contains('.')
        && version.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+' | '_' | '!'))
        && !version.split(['.', '-', '+']).any(|p| p.is_empty() || p.eq_ignore_ascii_case("x"))
}

/// The package a downloader fetches is pinned to one version.
fn is_pinned(command: &str, args: &[McpArg]) -> bool {
    let values: Vec<&str> = args.iter().map(|a| a.value.as_str()).collect();
    match program_name(command).as_str() {
        "docker" | "podman" => {
            // The image is the first word after `run` that is no option and no option's value
            // Dardanus knows; a digest or a tag other than `latest` pins it.
            values.iter().any(|v| {
                !v.starts_with('-')
                    && (v.contains("@sha256:") || v.rsplit_once(':').is_some_and(|(_, t)| is_image_tag(t)))
                    && !v.contains('=')
                    && !v.contains('\\')
            })
        }
        "uvx" | "uv" | "pipx" => {
            values.iter().any(|v| !v.starts_with('-') && v.split_once("==").is_some_and(|(_, v)| is_exact_version(v)))
        }
        _ => values.iter().any(|v| {
            !v.starts_with('-') && v.rsplit_once('@').is_some_and(|(n, ver)| !n.is_empty() && is_exact_version(ver))
        }),
    }
}

/// A container tag that pins (`1.4.2`): not `latest`, not empty.
pub fn is_image_tag(tag: &str) -> bool {
    !tag.is_empty()
        && tag.len() <= 128
        && !tag.eq_ignore_ascii_case("latest")
        && tag.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        && !tag.starts_with(['.', '-'])
}

/// A container that gets folders of this computer.
fn mounts(command: &str, args: &[McpArg]) -> bool {
    matches!(program_name(command).as_str(), "docker" | "podman")
        && args.iter().any(|a| {
            let flag = a.value.split('=').next().unwrap_or("");
            matches!(flag, "-v" | "--volume" | "--mount")
        })
}

impl McpDraft {
    /// Checks the draft; a project-scope server takes no literal secret (its `.mcp.json` is
    /// committed): only `${VAR}` references, plus OAuth.
    pub fn check(&self) -> Result<(), McpProblem> {
        check_new_name(&self.name)?;
        self.server.check()?;
        if self.scope == LibraryScope::Project {
            let literal = self.server.literal_secrets();
            if let Some(first) = literal.first() {
                return Err(McpProblem::new(
                    "literalSecret",
                    Some(first),
                    format!(
                        "a shared project server takes no literal secret; use a ${{VAR}} reference for: {}",
                        literal.join(", ")
                    ),
                ));
            }
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------------------
// What a click runs, and what it did
// ---------------------------------------------------------------------------------------

/// One command of a plan: `claude`, then the arguments, exactly as they are passed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct McpPlanCommand {
    pub program: String,
    pub args: Vec<String>,
}

/// What Claude Code will start or connect to.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct McpRuns {
    /// `program` or `url`.
    pub kind: String,
    /// The program and its arguments, secrets masked.
    pub words: Vec<String>,
    pub url: Option<String>,
    /// Where code is downloaded from on every start (`npm`, `PyPI`, `container`, `NuGet`).
    pub downloads: Option<String>,
}

/// One value's name in a plan (never the value).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct McpPlanField {
    /// `env`, `header` or `oauth`.
    pub place: String,
    pub name: String,
    pub secret: bool,
    /// A `${VAR}` reference: the CLI reads the variable when the server starts.
    pub reference: bool,
}

/// A policy that blocks a server.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct McpBlock {
    /// `exclusive` (`managed-mcp.json`), `pluginsOnly` (`strictPluginOnlyCustomization`),
    /// `denied`, `notAllowed`, `managed` (the organization provides this server).
    pub code: String,
    /// An organization's policy (else the user's or the project's own settings).
    pub organization: bool,
}

/// Exactly what a click will run, shown before it does (D5).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct McpPlan {
    /// In order; a later one runs only when the earlier ones worked.
    pub commands: Vec<McpPlanCommand>,
    /// What the command reads on stdin, secrets masked.
    pub stdin: Option<String>,
    /// Variables set in that one command's environment, by name (`MCP_CLIENT_SECRET`).
    pub child_env: Vec<String>,
    /// `account` (the account's own empty folder) or `project`.
    pub folder: String,
    pub folder_path: Option<String>,
    /// `claudeJson`, `mcpJson`, `credentials`.
    pub writes: Vec<String>,
    pub runs: Option<McpRuns>,
    pub fields: Vec<McpPlanField>,
    /// Notes (codes; the UI has the words).
    pub notes: Vec<String>,
    /// Refused: a policy blocks it.
    pub blocked: Option<McpBlock>,
    /// A managed policy may apply that Dardanus cannot read.
    pub policy_unknown: bool,
    /// Scopes of the same project file that already use this name (`project`).
    pub clashes: Vec<String>,
    /// The adopted default login: it asks once more.
    pub own_setup: bool,
}

/// A removal the user asks for.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct McpRemoval {
    pub name: String,
    pub scope: LibraryScope,
    /// `claude mcp logout <name>` first (it revokes tokens where the server supports it); a
    /// failed sign-out stops the removal.
    pub sign_out: bool,
}

/// What an add or a removal did.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct McpOutcome {
    pub ok: bool,
    /// `added`, `removed`, or why not: `notSaved`, `unconfirmed`, `exists`, `blocked`,
    /// `reserved`, `signOutFailed`, `notFound`, `failed`.
    pub state: String,
    /// The CLI's own message, cleaned, capped and without any value the user typed.
    pub message: String,
    /// The sign-out before a removal worked (`None`: not asked for).
    pub signed_out: Option<bool>,
    pub exit_code: Option<i32>,
    pub at: Timestamp,
}

// ---------------------------------------------------------------------------------------
// Registries
// ---------------------------------------------------------------------------------------

/// One registry the library knows. Off until the user turns it on (D5).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct McpRegistry {
    /// `official`, `github`, or `custom-<n>`.
    pub id: String,
    /// What the user called it (custom), else its own name.
    pub name: String,
    /// The base URL the v0.1 paths are added to.
    pub url: String,
    pub on: bool,
    /// The user added it (it can be forgotten).
    pub custom: bool,
}

/// One value an entry asks for.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RegistryInput {
    /// Stable within the option (`env:API_KEY`, `header:Authorization:token`, `arg:2`).
    pub id: String,
    /// What it is called: the variable, header, flag or placeholder name.
    pub label: String,
    /// `env`, `header`, `arg` or `url`.
    pub place: String,
    pub description: Option<String>,
    pub required: bool,
    pub secret: bool,
    /// A starting value (never of a secret).
    pub default: Option<String>,
    pub placeholder: Option<String>,
    pub choices: Vec<String>,
    /// `string`, `number`, `boolean` or `filepath`.
    pub format: String,
    /// Takes several values, one per line.
    pub repeated: bool,
}

/// One way to install an entry.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RegistryOption {
    /// `package:<n>` or `remote:<n>`.
    pub id: String,
    /// `npm`, `pypi`, `oci`, `http`, `sse`, or the registry's word for one Claude Code cannot
    /// start (`mcpb`, `cargo`, `nuget`, …).
    pub kind: String,
    /// The package or the URL, as shown.
    pub target: String,
    pub version: Option<String>,
    pub installable: bool,
    /// Why not (a code).
    pub reason: Option<String>,
    pub inputs: Vec<RegistryInput>,
}

/// One server a registry lists.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RegistryEntry {
    /// The registry's name for it (`io.example/weather`).
    pub name: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub version: String,
    /// `active`, `deprecated` or `deleted`.
    pub status: String,
    pub published_at: Option<String>,
    pub repository_url: Option<String>,
    pub website_url: Option<String>,
    /// A name to start from.
    pub suggested_name: String,
    pub options: Vec<RegistryOption>,
}

/// One page of a registry's answer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RegistryPage {
    pub registry_id: String,
    pub query: String,
    pub entries: Vec<RegistryEntry>,
    /// Asks for the next page (another click).
    pub next_cursor: Option<String>,
    pub as_of: Timestamp,
    /// From the cache (at most an hour old): nothing was contacted.
    pub cached: bool,
    /// Entries that could not be read and were left out.
    pub skipped: u32,
}

/// Values typed for a registry entry's inputs, by input id. `Debug` shows ids only.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(transparent)]
pub struct McpInputs(pub BTreeMap<String, String>);

impl std::fmt::Debug for McpInputs {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_set().entries(self.0.keys()).finish()
    }
}

/// What to add: a server described by hand, or an entry of a registry page the user loaded.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum McpAddRequest {
    Manual {
        name: String,
        scope: LibraryScope,
        server: McpServerDef,
    },
    Registry {
        name: String,
        scope: LibraryScope,
        registry_id: String,
        entry: String,
        version: String,
        option: String,
        inputs: McpInputs,
    },
}

impl McpAddRequest {
    pub fn scope(&self) -> LibraryScope {
        match self {
            McpAddRequest::Manual { scope, .. } | McpAddRequest::Registry { scope, .. } => *scope,
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    const SECRET: &str = "fake-mcp-secret-3b9e";

    fn field(name: &str, value: &str, secret: bool) -> McpField {
        McpField { name: name.into(), value: value.into(), secret }
    }

    fn local(args: &[&str], env: Vec<McpField>) -> McpServerDef {
        McpServerDef::Local { command: "npx".into(), args: args.iter().map(|a| McpArg::plain(*a)).collect(), env }
    }

    fn remote(url: &str, headers: Vec<McpField>) -> McpServerDef {
        McpServerDef::Remote { transport: McpTransport::Http, url: url.into(), headers, oauth: None }
    }

    /// Accept: reserved names refused.
    #[test]
    fn reserved_and_malformed_names_are_refused() {
        for name in [
            "workspace",
            "Workspace",
            "claude-in-chrome",
            "claude_in_chrome",
            "computer-use",
            "COMPUTER_USE",
            "Claude-Preview",
            "claude_preview",
            "claude-browser",
            "anthropic-skills",
            "ide",
            "dardanus",
            "dardanus-browser",
            "claude_ai_Slack",
            "plugin_issue-kit_tracker",
        ] {
            assert_eq!(check_new_name(name).unwrap_err().code, "reservedName", "{name}");
        }
        for name in ["", "-x", "--scope", "a b", "a.b", "a/b", "a:b", "é", "x\n", "Claude Preview", &"x".repeat(65)] {
            assert_eq!(check_new_name(name).unwrap_err().code, "mcpName", "{name:?}");
        }
        for name in ["docs", "weather-mcp", "a_b", "9lives", "my-workspace", "plugin-docs", "ideas"] {
            assert!(check_new_name(name).is_ok(), "{name}");
        }
    }

    #[test]
    fn suggested_names_come_from_the_last_segment() {
        assert_eq!(suggest_name("io.example/weather-mcp"), "weather-mcp");
        assert_eq!(suggest_name("com.acme/My Server!!v2"), "My-Server-v2");
        assert_eq!(suggest_name("io.example/---"), "");
        assert_eq!(suggest_name("io.example/workspace"), "", "a reserved name is not suggested");
        assert_eq!(suggest_name(&format!("x/{}", "a".repeat(200))).len(), MAX_SERVER_NAME);
    }

    #[test]
    fn secrets_are_found_by_name_and_by_shape() {
        for n in [
            "API_KEY",
            "apiKey",
            "x-api-key",
            "GITHUB_TOKEN",
            "Authorization",
            "DB_PASSWORD",
            "AUTH",
            "sessionCookie",
            "myapikey2",
            "CONNECTION_STRING",
        ] {
            assert!(secret_name(n), "{n}");
        }
        for n in ["LOG_LEVEL", "PORT", "MONKEY_NAME", "KEYBOARD", "AUTHOR", "REGION", "PASSENGER", "Accept", "COMPASS"]
        {
            assert!(!secret_name(n), "{n}");
        }
        for v in [
            "ghp_0123456789abcdef",
            "Bearer abcdef",
            "sk-proj-0123456789",
            "postgres://me:hunter2@db/x",
            "f3a9c81be27d4460a51b9c0e77d2146f",
            "AKIAIOSFODNN7EXAMPLE",
        ] {
            assert!(secret_shape(v), "{v}");
        }
        for v in [
            "info",
            "8080",
            "https://api.example.invalid/v1",
            "eu-central-1",
            "Bearer ${TOKEN}",
            "@acme/weather-mcp@1.4.2",
            "io.github.example.some-long-package-name",
        ] {
            assert!(!secret_shape(v), "{v}");
        }
        // What pins code stays readable: a digest, a commit. The same hex elsewhere does not.
        let (digest, commit) = ("0a1b2c3d".repeat(8), "0a1b2c3d4e".repeat(4));
        assert!(!secret_shape(&format!("ghcr.io/acme/w@sha256:{digest}")));
        assert!(!secret_shape(&format!("git+https://git.example.invalid/a/b@{commit}")));
        for v in [digest.clone(), commit.clone(), format!("x@{commit}"), format!("sha256:{digest}{digest}")] {
            assert!(secret_shape(&v), "{v}");
        }
        let pinned = McpServerDef::Local {
            command: "docker".into(),
            args: ["run".to_string(), format!("acme/w@sha256:{digest}")].into_iter().map(McpArg::plain).collect(),
            env: vec![],
        };
        assert!(pinned.masked_text().contains(&digest), "what runs is shown in full");
        assert!(is_reference("${TOKEN}") && is_reference("Bearer ${TOKEN}") && is_reference("${A}${B}"));
        for v in ["${TOKEN:-abc}", "x${TOKEN}", "Bearer x", "", "${}", "${1A}", "${A", "$A"] {
            assert!(!is_reference(v), "{v}");
        }
    }

    /// Accept: secrets shown masked; `Debug` never shows a value.
    #[test]
    fn plans_and_debug_never_show_a_secret() {
        let def = local(
            &["-y", "@acme/weather@1.0.0", "--token", SECRET, "--api-key=fake-inline-9a", "--verbose"],
            vec![field("API_KEY", SECRET, false), field("LOG_LEVEL", "info", false), field("REGION", SECRET, true)],
        );
        let config = def.config().to_string();
        assert!(config.contains(SECRET) && config.contains("fake-inline-9a"), "the CLI gets the values");
        let shown = format!("{} {:?} {:?} {:?}", def.masked_config(), def, def.runs(), def.plan_fields());
        assert!(!shown.contains(SECRET) && !shown.contains("fake-inline"), "{shown}");
        assert_eq!(
            def.masked_config()["args"],
            json!(["-y", "@acme/weather@1.0.0", "--token", MASK, format!("--api-key={MASK}"), "--verbose"])
        );
        assert_eq!(def.masked_config()["env"], json!({ "API_KEY": MASK, "LOG_LEVEL": "info", "REGION": MASK }));
        assert!(def.notes().contains(&"secretInArgs"));
        // What is shown is that JSON, nothing left out.
        let shown: Value = serde_json::from_str(&def.masked_text()).unwrap();
        assert_eq!(shown, def.masked_config());
        assert!(
            def.masked_text().starts_with("{\n  \"type\": \"stdio\",\n  \"command\": \"npx\",\n  \"args\": [\"-y\", ")
        );
        let def = remote(
            &format!("https://mcp.example.invalid/v1?region=eu&api_key={SECRET}"),
            vec![field("Authorization", &format!("Bearer {SECRET}"), false), field("X-Team", "core", false)],
        );
        let shown = format!("{} {:?} {:?}", def.masked_config(), def.runs(), def.plan_fields());
        assert!(!shown.contains(SECRET), "{shown}");
        assert_eq!(def.masked_config()["url"], format!("https://mcp.example.invalid/v1?region=eu&api_key={MASK}"));
        assert_eq!(def.masked_config()["headers"], json!({ "Authorization": MASK, "X-Team": "core" }));
        let mut values = def.values();
        values.sort();
        assert!(values.contains(&SECRET.to_string()), "what a CLI message is scrubbed of");
        let oauth = McpServerDef::Remote {
            transport: McpTransport::Sse,
            url: "https://x.example.invalid/sse".into(),
            headers: vec![],
            oauth: Some(McpOauth {
                client_id: Some("client-1".into()),
                callback_port: Some(8080),
                client_secret: Some(SECRET.into()),
            }),
        };
        assert!(!oauth.config().to_string().contains(SECRET), "the client secret is not in the JSON");
        assert_eq!(oauth.config()["oauth"], json!({ "clientId": "client-1", "callbackPort": 8080 }));
        assert_eq!(oauth.client_secret(), Some(SECRET));
        assert!(!format!("{oauth:?}").contains(SECRET));
        assert!(!format!("{:?}", McpInputs([("env:A".to_string(), SECRET.to_string())].into())).contains(SECRET));
    }

    /// Accept: project scope refuses literal secrets.
    #[test]
    fn a_project_server_takes_no_literal_secret() {
        let draft = |server: McpServerDef, scope: LibraryScope| McpDraft { name: "docs".into(), scope, server };
        let cases: Vec<(McpServerDef, &str)> = vec![
            (local(&["-y", "a@1.0.0"], vec![field("REGION", "anything", true)]), "REGION"),
            (local(&["-y", "a@1.0.0"], vec![field("API_KEY", "x", false)]), "API_KEY"),
            (local(&["-y", "a@1.0.0"], vec![field("REGION", "ghp_0123456789abcdef", false)]), "REGION"),
            (local(&["-y", "a@1.0.0"], vec![field("API_KEY", "${KEY:-abc}", false)]), "API_KEY"),
            (local(&["-y", "a@1.0.0", "--token", "abc"], vec![]), "args[3]"),
            (local(&["-y", "a@1.0.0", "--token=abc"], vec![]), "args[2]"),
            (remote("https://x.invalid/mcp?token=abc", vec![]), "url?token"),
            (remote("https://x.invalid/f3a9c81be27d4460a51b9c0e77d2146f/mcp", vec![]), "url"),
            (remote("https://x.invalid/mcp", vec![field("Authorization", "Bearer abc", false)]), "Authorization"),
        ];
        for (server, name) in cases {
            let e = draft(server.clone(), LibraryScope::Project).check().unwrap_err();
            assert_eq!((e.code, e.field.as_deref()), ("literalSecret", Some(name)), "{server:?}");
            for scope in [LibraryScope::Local, LibraryScope::User] {
                assert!(draft(server.clone(), scope).check().is_ok(), "{server:?}");
            }
        }
        let oauth = McpServerDef::Remote {
            transport: McpTransport::Http,
            url: "https://x.invalid/mcp".into(),
            headers: vec![],
            oauth: Some(McpOauth {
                client_id: Some("c".into()),
                callback_port: None,
                client_secret: Some("abc".into()),
            }),
        };
        assert_eq!(draft(oauth, LibraryScope::Project).check().unwrap_err().field.as_deref(), Some("clientSecret"));
        for ok in [
            local(
                &["-y", "a@1.0.0", "--token", "${T}"],
                vec![field("API_KEY", "${API_KEY}", true), field("LOG", "info", false)],
            ),
            remote("https://x.invalid/mcp?token=${T}", vec![field("Authorization", "Bearer ${T}", true)]),
            remote("https://x.invalid/mcp", vec![]),
        ] {
            assert!(draft(ok.clone(), LibraryScope::Project).check().is_ok(), "{ok:?}");
        }
    }

    #[test]
    fn values_and_urls_are_checked_without_repeating_them() {
        for url in [
            "",
            "ftp://x/y",
            "x.invalid/mcp",
            "https://",
            "https://u:p@x.invalid/",
            "https://x.invalid/a b",
            "https://x.invalid/\n",
            "javascript:alert(1)",
            "https://é.invalid/",
        ] {
            let e = remote(url, vec![]).check().unwrap_err();
            assert_eq!(e.code, "mcpUrl", "{url}");
            assert!(url.is_empty() || !e.message.contains(url));
        }
        for url in ["https://x.invalid", "http://127.0.0.1:8080/mcp", "https://x.invalid:8443/a?b=c", "${BASE}/mcp"] {
            assert!(remote(url, vec![]).check().is_ok(), "{url}");
        }
        assert!(
            is_plain_http("http://x.invalid/")
                && !is_plain_http("http://localhost:1/")
                && !is_plain_http("https://x.invalid/")
        );
        for (name, value) in [("1A", "x"), ("A-B", "x"), ("", "x"), ("A", "x\ny"), ("A", " x"), ("A", "x\u{0}")] {
            let e = local(&[], vec![field(name, value, true)]).check().unwrap_err();
            assert!(!e.message.contains('\n') && matches!(e.code, "mcpField" | "mcpValue"), "{name:?}");
        }
        let twice = local(&[], vec![field("A", "1", false), field("a", "2", false)]);
        assert_eq!(twice.check().unwrap_err().code, "mcpField");
        assert_eq!(remote("https://x.invalid", vec![field("X Y", "1", false)]).check().unwrap_err().code, "mcpField");
        for command in ["", "-y", "a\nb", " npx"] {
            let d = McpServerDef::Local { command: command.into(), args: vec![], env: vec![] };
            assert_eq!(d.check().unwrap_err().code, "mcpCommand", "{command:?}");
        }
        let big = local(&[], (0..20).map(|i| field(&format!("A{i}"), &"x".repeat(8_000), false)).collect());
        assert_eq!(big.check().unwrap_err().code, "mcpValue");
        // A URL that cannot be read is never shown as it is.
        assert_eq!(mask_url("not a url"), MASK);
    }

    #[test]
    fn notes_say_what_downloads_code_and_what_is_not_pinned() {
        let notes = |command: &str, args: &[&str]| {
            McpServerDef::Local {
                command: command.into(),
                args: args.iter().map(|a| McpArg::plain(*a)).collect(),
                env: vec![],
            }
            .notes()
        };
        assert_eq!(notes("npx", &["-y", "@acme/weather@1.4.2"]), ["downloads"]);
        for args in [&["-y", "@acme/weather"][..], &["@acme/weather@latest"], &["weather@^1.0.0"], &["weather@1.x"]] {
            assert_eq!(notes("npx", args), ["downloads", "unpinned"], "{args:?}");
        }
        assert_eq!(notes(r"C:\n\npx.cmd", &["-y", "a@1.0.0"]), ["downloads"]);
        assert_eq!(notes("uvx", &["weather==0.3.1"]), ["downloads"]);
        assert_eq!(notes("uvx", &["weather"]), ["downloads", "unpinned"]);
        assert_eq!(notes("docker", &["run", "-i", "--rm", "ghcr.io/acme/w:1.2.0"]), ["downloads"]);
        assert_eq!(notes("docker", &["run", "acme/w:latest"]), ["downloads", "unpinned"]);
        assert_eq!(notes("docker", &["run", "-v", "C:/x:/x", "acme/w@sha256:abc"]), ["downloads", "mounts"]);
        assert!(notes("node", &["server.js"]).is_empty());
        assert_eq!(notes("pnpm", &["dlx", "a@1.0.0"]), ["downloads"]);
        assert!(notes("pnpm", &["start"]).is_empty());
        for v in ["1.0.0", "0.3.1", "1.0.0-beta.1", "2024.11.5", "1.0.0+b1", "1!2.0"] {
            assert!(is_exact_version(v), "{v}");
        }
        for v in ["", "latest", "^1.0.0", "~1.2", "1.x", "1.2.*", ">=1.0", "1 - 2", "*", "v1", "1", "1.", "1..2"] {
            assert!(!is_exact_version(v), "{v}");
        }
    }

    #[test]
    fn requests_serialize_with_camel_case_kinds() {
        let r: McpAddRequest = serde_json::from_value(json!({
            "kind": "registry", "name": "w", "scope": "local", "registryId": "official", "entry": "io.x/w",
            "version": "1.0.0", "option": "package:0", "inputs": { "env:API_KEY": SECRET }
        }))
        .unwrap();
        assert_eq!(r.scope(), LibraryScope::Local);
        assert!(!format!("{r:?}").contains(SECRET));
        let m: McpAddRequest = serde_json::from_value(json!({
            "kind": "manual", "name": "w", "scope": "project",
            "server": { "kind": "remote", "transport": "http", "url": "https://x.invalid/mcp",
                "headers": [{ "name": "Authorization", "value": SECRET, "secret": true }],
                "oauth": { "clientId": null, "callbackPort": null, "clientSecret": null } }
        }))
        .unwrap();
        assert!(!format!("{m:?}").contains(SECRET));
    }
}
