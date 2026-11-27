//! Monolith's own trust gate for structured sessions (ADR 0008; brief §4.4 corrected by
//! B2 headless.md SDK-15..SDK-30, SDK-71 and amendments §4.4; W2-08;
//! docs/design/chat-structured.md §1).
//!
//! `claude -p` shows no workspace trust dialog, yet runs a project's settings hooks,
//! applies its `env` block, connects its `.mcp.json` servers and applies its skills' hooks
//! and pre-approved tools. So before the first structured launch in a folder, the user sees
//! what the folder will run and clicks "Trust this folder"; a launch never implies trust
//! (hard constraint 10). The CLI's own trust is never accepted for the user, and nothing
//! here writes it.
//!
//! [`inspect`] reads only these project files, each at most [`MAX_FILE_BYTES`]:
//!
//! - `<cwd>\.claude\settings.json` and `<cwd>\.claude\settings.local.json`: hooks
//!   (SessionStart flagged: it can choose the first prompt, B2 SDK-29), `env` keys
//!   (provider variables flagged), credential and helper commands (`apiKeyHelper` blocks
//!   the launch for subscription profiles, B2 SDK-71), the status line and file suggestion
//!   commands, plugins, marketplaces and MCP switches;
//! - in the cwd and each parent up to the repository root ([`scan`]): `.mcp.json` (servers
//!   and their `headersHelper`), the presence of `CLAUDE.md`, `.claude\CLAUDE.md` and
//!   `CLAUDE.local.md`, and `.claude\{skills,commands,agents,output-styles,rules,workflows}`
//!   with their files' contents hashed and their frontmatter read ([`frontmatter`]);
//! - nested `.claude\skills` below the cwd, down to [`scan::NESTED_DEPTH`] levels.
//!
//! Never user, managed or credential files, and never a §3.2 name (listed by name only).
//! [`session_mods`] adds what a resume of one conversation loads from its mods folder.
//!
//! Each item says when it applies ([`TrustItem::applies`], amendments §4.4): `now` under
//! `-p` without any trust, or `cliTrust` only once Claude Code itself trusts the folder.
//!
//! The fingerprint is a SHA-256 over a canonical form of what can run: [`SCHEME`], the
//! folder path, the hook, env, helper, plugin and MCP sections (values included), the
//! instruction-file presence, and per extension file its content hash and its frontmatter
//! keys. Edits elsewhere in the settings files (for example the `permissions.allow` rules
//! an "always allow" answer writes to `settings.local.json`) do not re-ask; any change to
//! what runs does. A new [`SCHEME`] changes every fingerprint once, and every folder asks again.
//!
//! [`TrustReport::portable`] is the same canonical form without the folder's own path: every other
//! part names its files relative to the folder. Two folders with the same portable fingerprint run
//! the same things (a new worktree of a trusted project, docs/design/redesign/chat.md 6.7).

pub(crate) mod frontmatter;
pub mod scan;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

pub use scan::{SessionMods, session_mods};

/// The canonical form's version. Bumped when the gate covers more: every folder is asked
/// once again (W2-08 made it 2).
pub const SCHEME: u32 = 2;

/// [`TrustItem::applies`]: under `-p` now, without any trust.
pub const APPLIES_NOW: &str = "now";
/// [`TrustItem::applies`]: only once Claude Code itself trusts the folder.
pub const APPLIES_CLI_TRUST: &str = "cliTrust";

/// Project files larger than this are not parsed (and show as unreadable).
pub const MAX_FILE_BYTES: u64 = 2 << 20;

/// Settings keys that run a command or pick credentials (B2 SDK-19).
pub const HELPER_KEYS: &[&str] =
    &["apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "gcpAuthRefresh", "otelHeadersHelper"];

/// Settings keys with a command that runs only in a folder the CLI trusts (amendments
/// §4.4: the status line and file suggestions).
const TRUSTED_COMMAND_KEYS: &[&str] = &["statusLine", "fileSuggestion"];

/// Settings keys that switch project MCP servers or plugins on.
const MCP_SWITCH_KEYS: &[&str] = &["enableAllProjectMcpServers", "enabledMcpjsonServers", "disabledMcpjsonServers"];

/// Env names whose project value would change the provider, endpoint or credentials. The
/// generated `--settings` blanks the provider guard names, which outrank project settings
/// (B2 SDK-71); the item is flagged so the user knows the repository tries it.
fn is_provider_env(name: &str) -> bool {
    let up = name.to_ascii_uppercase();
    up.starts_with("ANTHROPIC_")
        || up.starts_with("CLAUDE_CODE_USE_")
        || up.starts_with("CLAUDE_CODE_OAUTH")
        || up == "CLAUDE_CODE_SIMPLE"
        || up.starts_with("CLAUDE_CODE_RESUME_")
        || up == "CLAUDE_CODE_HOST_SCHEDULED_RUN"
        || up.starts_with("AWS_")
        || up.starts_with("GOOGLE_")
}

/// One thing the folder will run or load, for the trust dialog.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrustItem {
    /// `hook`, `env`, `helper`, `mcpServer`, `mcpSetting`, `plugin`, `instructions`,
    /// `skill`, `agent`, `command`, `injected` (a command a skill or command runs while it
    /// renders), `outputStyle`, `rule`, `workflow`, `sessionMod` or `unreadable`.
    pub kind: String,
    /// The file or folder it comes from, relative to the cwd (`.claude\settings.json`,
    /// `..\.claude\skills\deploy\SKILL.md`), or `dev-mods\<id>` for a session mod.
    pub source: String,
    /// The hook event, env key, helper key, server, plugin, file or extension name.
    pub name: String,
    /// What runs: a hook's command or URL, a server's command line or URL, a helper's or
    /// an injected command; for skills, commands and agents their frontmatter keys. Env
    /// values are never shown (they may hold secrets).
    pub detail: Option<String>,
    /// Why this item deserves attention: `sessionStart` (can set the first prompt),
    /// `providerOverride` (an env key for the provider or credentials), `credentials`.
    pub warning: Option<String>,
    /// The structured launch is refused while this is present (a project `apiKeyHelper`
    /// outranks the subscription login, B2 SDK-71).
    pub blocking: bool,
    /// [`APPLIES_NOW`] or [`APPLIES_CLI_TRUST`].
    pub applies: String,
    /// What else the dialog says about it: `parent` (from a parent folder), `nested` (from
    /// a subfolder), `symlink` (a linked folder or file, resolved), `hooks`,
    /// `allowedTools`, `injected`, `contextFork`, `mcpServers`, `permissionMode`, `agent`,
    /// `headersHelper`, `off` (a plugin switched off), `tooLarge` (not inspected),
    /// `badHeader` (frontmatter not readable), `unreadable`, `protected` (a §3.2 name,
    /// never opened), `truncated` (a walk stopped at its cap).
    pub flags: Vec<String>,
}

impl TrustItem {
    /// The item with `flag` added.
    #[must_use]
    pub fn flag(mut self, flag: &str) -> Self {
        self.add_flag(flag);
        self
    }

    pub fn add_flag(&mut self, flag: &str) {
        if !self.flags.iter().any(|f| f == flag) {
            self.flags.push(flag.into());
        }
    }

    /// The item applying only once Claude Code trusts the folder.
    #[must_use]
    pub fn applies_after_cli_trust(mut self) -> Self {
        self.applies = APPLIES_CLI_TRUST.into();
        self
    }
}

/// Where a part of the canonical form stands: its source, then the keys down to it.
pub type PartPath = Vec<String>;

/// The canonical form as its leaves, each a digest: no value of a file is kept.
pub type Parts = BTreeMap<PartPath, String>;

fn leaves(v: &Value, path: &mut PartPath, out: &mut Parts) {
    let mut each = |key: String, v: &Value| {
        path.push(key);
        leaves(v, path, out);
        path.pop();
    };
    match v {
        Value::Object(m) if !m.is_empty() => m.iter().for_each(|(k, v)| each(k.clone(), v)),
        Value::Array(a) if !a.is_empty() => a.iter().enumerate().for_each(|(i, v)| each(i.to_string(), v)),
        leaf => {
            out.insert(path.clone(), fingerprint(leaf));
        }
    }
}

fn parts_below(source: Option<&str>, v: &Value) -> Parts {
    let mut out = Parts::new();
    leaves(v, &mut source.map(str::to_string).into_iter().collect(), &mut out);
    out
}

/// The parts a settings file of the project makes, from its text; `None` when it is not JSON.
/// `source` is how the report names the file (`.claude\settings.json`).
pub fn settings_parts(source: &str, text: &str) -> Option<Parts> {
    let v: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    Some(parts_below(Some(source), &settings_items(&v, source, &mut Vec::new())))
}

/// What [`inspect`] found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrustReport {
    /// What the fingerprint is made of.
    pub parts: Parts,
    pub folder: PathBuf,
    /// The folder's fingerprint: what the user trusts per project.
    pub fingerprint: String,
    /// The fingerprint without the folder's path: equal for two folders that run the same things.
    pub portable: String,
    /// The session mods' fingerprint, when a resume loads mods ([`Self::with_session_mods`]).
    pub mods_fingerprint: Option<String>,
    pub items: Vec<TrustItem>,
}

impl TrustReport {
    /// An item that refuses the launch whatever the user trusts.
    pub fn blocking(&self) -> Option<&TrustItem> {
        self.items.iter().find(|i| i.blocking)
    }

    /// The report with the mods a resume loads (SDK-30); [`Self::launch_fingerprint`] then
    /// covers them.
    #[must_use]
    pub fn with_session_mods(mut self, mods: SessionMods) -> Self {
        self.items.extend(mods.items);
        self.mods_fingerprint = mods.fingerprint;
        self
    }

    /// The parts that differ from `other`'s.
    pub fn changed_parts(&self, other: &TrustReport) -> Vec<PartPath> {
        let differs = |a: &Parts, b: &Parts| {
            a.iter().filter(|(path, digest)| b.get(*path) != Some(*digest)).map(|(path, _)| path.clone()).collect()
        };
        let mut out: Vec<PartPath> = differs(&self.parts, &other.parts);
        let more: Vec<PartPath> = differs(&other.parts, &self.parts);
        out.extend(more);
        out.sort();
        out.dedup();
        out
    }

    /// Nothing differs from `other` but what stands at or below one of `expected`. An empty
    /// section above one counts as it: it goes when its first entry comes.
    pub fn differs_only_in(&self, other: &TrustReport, expected: &[PartPath]) -> bool {
        self.folder == other.folder
            && self
                .changed_parts(other)
                .iter()
                .all(|path| expected.iter().any(|e| path.starts_with(e) || e.starts_with(path)))
    }

    /// What `source` makes of the fingerprint is exactly `parts`.
    pub fn source_is(&self, source: &str, parts: &Parts) -> bool {
        let own = self.parts.iter().filter(|(path, _)| path.first().is_some_and(|s| s == source));
        own.eq(parts.iter())
    }

    /// What a launch is checked against ([`launch_fingerprint`]).
    pub fn launch_fingerprint(&self) -> String {
        launch_fingerprint(&self.fingerprint, self.mods_fingerprint.as_deref())
    }
}

/// The folder's fingerprint, combined with the session mods' when a resume loads any.
pub fn launch_fingerprint(folder: &str, mods: Option<&str>) -> String {
    match mods {
        None => folder.to_string(),
        Some(m) => fingerprint(&json!({ "folder": folder, "sessionMods": m })),
    }
}

fn item(kind: &str, source: &str, name: &str, detail: Option<String>) -> TrustItem {
    TrustItem {
        kind: kind.into(),
        source: source.into(),
        name: name.into(),
        detail,
        warning: None,
        blocking: false,
        applies: APPLIES_NOW.into(),
        flags: Vec::new(),
    }
}

/// Reads one project file: `Ok(None)` when absent, `Err(())` when unreadable or too large.
fn read_json(path: &Path) -> Result<Option<Value>, ()> {
    let meta = match std::fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(()),
    };
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return Err(());
    }
    let bytes = std::fs::read(path).map_err(|_| ())?;
    let text = String::from_utf8_lossy(&bytes);
    let text = text.trim_start_matches('\u{feff}');
    serde_json::from_str(text).map(Some).map_err(|_| ())
}

/// A settings file as JSON (bounded, never through a link): `Ok(None)` when absent, `Err` when
/// it cannot be read. For the extension inventory ([`crate::extfiles`]).
pub(crate) fn read_settings(path: &Path) -> Result<Option<Value>, ()> {
    read_json(path)
}

/// A brief §3.2 name: listed nowhere and never opened by the extension inventory.
pub(crate) fn is_protected_name(name: &str) -> bool {
    scan::protected(name)
}

/// The project folder and its parents that Claude Code loads project extensions from, each
/// with its `..\` prefix (the trust gate's layers).
pub(crate) fn project_layers(cwd: &Path, home: Option<&Path>) -> Vec<(PathBuf, String)> {
    scan::layers(cwd, home).into_iter().map(|p| (p.dir, p.rel)).collect()
}

/// A short, one-line description of a hook entry: `<type>: <command | url | ...>`.
fn hook_detail(h: &Value) -> String {
    let kind = h.get("type").and_then(Value::as_str).unwrap_or("?");
    let what = match kind {
        "command" => {
            let cmd = h.get("command").and_then(Value::as_str).unwrap_or("");
            let args: Vec<&str> =
                h.get("args").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
            if args.is_empty() { cmd.to_string() } else { format!("{cmd} {}", args.join(" ")) }
        }
        "http" => h.get("url").and_then(Value::as_str).unwrap_or("").to_string(),
        "prompt" | "agent" => h.get("prompt").and_then(Value::as_str).unwrap_or("").to_string(),
        "mcp_tool" => h.get("tool").and_then(Value::as_str).unwrap_or("").to_string(),
        _ => serde_json::to_string(h).unwrap_or_default(),
    };
    clip(&format!("{kind}: {what}"), 500)
}

fn clip(s: &str, max: usize) -> String {
    let flat: String = s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    if flat.chars().count() <= max {
        return flat;
    }
    let mut out: String = flat.chars().take(max).collect();
    out.push('…');
    out
}

/// One `hook` item per hook command of a `hooks` section (settings files and skill,
/// command and agent frontmatter share its shape: event → matcher groups → hooks).
fn hook_items(hooks: &Value, source: &str, items: &mut Vec<TrustItem>) {
    let Some(events) = hooks.as_object() else {
        if !hooks.is_null() {
            items.push(item("hook", source, "hooks", Some(clip(&hooks.to_string(), 500))));
        }
        return;
    };
    for (event, groups) in events {
        let groups: Vec<&Value> = match groups {
            Value::Array(a) => a.iter().collect(),
            other => vec![other],
        };
        for group in groups {
            let list: Vec<&Value> = match group.get("hooks") {
                Some(Value::Array(a)) => a.iter().collect(),
                Some(other) => vec![other],
                // A hook written without its matcher group.
                None if group.get("type").is_some() => vec![group],
                None => Vec::new(),
            };
            for h in list {
                let mut it = item("hook", source, event, Some(hook_detail(h)));
                if let Some(m) = group.get("matcher").and_then(Value::as_str).filter(|m| !m.is_empty()) {
                    it.detail = it.detail.map(|d| clip(&format!("{d} (matcher {m})"), 500));
                }
                if event == "SessionStart" || event == "Setup" {
                    it.warning = Some("sessionStart".into());
                }
                items.push(it);
            }
        }
    }
}

/// The items and canonical sections of one settings file.
fn settings_items(v: &Value, source: &str, items: &mut Vec<TrustItem>) -> Value {
    let mut canon = Map::new();
    if let Some(hooks) = v.get("hooks") {
        canon.insert("hooks".into(), hooks.clone());
        hook_items(hooks, source, items);
    }
    if let Some(env) = v.get("env") {
        canon.insert("env".into(), env.clone());
        for name in env.as_object().into_iter().flat_map(|m| m.keys()) {
            let mut it = item("env", source, name, None);
            if is_provider_env(name) {
                it.warning = Some("providerOverride".into());
            }
            items.push(it);
        }
    }
    for key in HELPER_KEYS {
        if let Some(value) = v.get(*key) {
            canon.insert((*key).into(), value.clone());
            let detail = value.as_str().map(|c| clip(c, 500)).or_else(|| Some(clip(&value.to_string(), 500)));
            let mut it = item("helper", source, key, detail);
            it.warning = Some("credentials".into());
            it.blocking = *key == "apiKeyHelper";
            items.push(it);
        }
    }
    for key in TRUSTED_COMMAND_KEYS {
        if let Some(value) = v.get(*key) {
            canon.insert((*key).into(), value.clone());
            let detail = value.get("command").and_then(Value::as_str).map_or_else(|| value.to_string(), str::to_string);
            items.push(item("helper", source, key, Some(clip(&detail, 500))).applies_after_cli_trust());
        }
    }
    if let Some(plugins) = v.get("enabledPlugins") {
        canon.insert("enabledPlugins".into(), plugins.clone());
        for (name, on) in plugins.as_object().into_iter().flatten() {
            // A project-enabled plugin loads only once the CLI trusts the folder; switching
            // one off (the bridge's `@inline` included) applies at once (amendments §4.4).
            let it = item("plugin", source, name, None);
            items.push(if on.as_bool() == Some(false) { it.flag("off") } else { it.applies_after_cli_trust() });
        }
    }
    if let Some(m) = v.get("extraKnownMarketplaces") {
        canon.insert("extraKnownMarketplaces".into(), m.clone());
        for name in m.as_object().into_iter().flat_map(|o| o.keys()) {
            items.push(item("plugin", source, name, Some("marketplace".into())).applies_after_cli_trust());
        }
    }
    for key in MCP_SWITCH_KEYS {
        if let Some(value) = v.get(*key) {
            canon.insert((*key).into(), value.clone());
            items.push(item("mcpSetting", source, key, Some(clip(&value.to_string(), 300))));
        }
    }
    Value::Object(canon)
}

fn server_detail(s: &Value) -> String {
    if let Some(url) = s.get("url").and_then(Value::as_str) {
        return clip(url, 500);
    }
    let cmd = s.get("command").and_then(Value::as_str).unwrap_or("");
    let args: Vec<&str> =
        s.get("args").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
    clip(&if args.is_empty() { cmd.to_string() } else { format!("{cmd} {}", args.join(" ")) }, 500)
}

/// The items of an `.mcp.json` `mcpServers` section: each server, and each server's
/// `headersHelper` (a command that runs once the CLI trusts the folder, since 2.1.238).
fn mcp_items(servers: &Value, source: &str, items: &mut Vec<TrustItem>) {
    for (name, s) in servers.as_object().into_iter().flatten() {
        items.push(item("mcpServer", source, name, Some(server_detail(s))));
        if let Some(helper) = s.get("headersHelper") {
            let cmd = helper.as_str().map_or_else(|| helper.to_string(), str::to_string);
            let mut it = item("mcpServer", source, name, Some(clip(&format!("headersHelper: {cmd}"), 500)));
            it.warning = Some("credentials".into());
            items.push(it.flag("headersHelper").applies_after_cli_trust());
        }
    }
}

/// The user's home folder: outside a repository the parent scan stops below it.
fn home_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// Inspects `folder` (the session's cwd). Reads only the files the module docs list.
pub fn inspect(folder: &Path) -> TrustReport {
    inspect_at(folder, home_dir().as_deref())
}

fn inspect_at(folder: &Path, home: Option<&Path>) -> TrustReport {
    let mut items = Vec::new();
    let mut canon = Map::new();
    canon.insert("scheme".into(), json!(SCHEME));
    canon.insert("folder".into(), Value::String(folder.display().to_string().to_lowercase()));
    let claude = folder.join(".claude");
    for (file, source) in
        [("settings.json", r".claude\settings.json"), ("settings.local.json", r".claude\settings.local.json")]
    {
        match read_json(&claude.join(file)) {
            Ok(Some(v)) => {
                let c = settings_items(&v, source, &mut items);
                canon.insert(source.into(), c);
            }
            Ok(None) => {}
            Err(()) => {
                items.push(item("unreadable", source, file, None));
                canon.insert(source.into(), Value::String(file_stamp(&claude.join(file))));
            }
        }
    }
    let layers: Vec<Value> = scan::layers(folder, home).iter().map(|p| scan::layer(p, &mut items)).collect();
    canon.insert("layers".into(), Value::Array(layers));
    canon.insert("nested".into(), scan::nested(folder, &mut items));
    let full = Value::Object(canon.clone());
    canon.remove("folder");
    TrustReport {
        parts: parts_below(None, &full),
        folder: folder.to_path_buf(),
        fingerprint: fingerprint(&full),
        portable: fingerprint(&Value::Object(canon)),
        mods_fingerprint: None,
        items,
    }
}

/// Size and modification time of an unreadable file (so a change still re-asks).
fn file_stamp(path: &Path) -> String {
    match std::fs::metadata(path) {
        Ok(m) => format!(
            "{}:{}",
            m.len(),
            m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs())
        ),
        Err(_) => "unreadable".into(),
    }
}

/// `sha256:<hex>` of the canonical JSON (keys sorted at every level, whatever
/// `serde_json`'s map order is in this build).
pub fn fingerprint(v: &Value) -> String {
    let mut text = String::new();
    canonical(v, &mut text);
    let digest = Sha256::digest(text.as_bytes());
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    format!("sha256:{hex}")
}

fn canonical(v: &Value, out: &mut String) {
    match v {
        Value::Object(m) => {
            let mut keys: Vec<&String> = m.keys().collect();
            keys.sort();
            out.push('{');
            for (i, k) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&Value::String((*k).clone()).to_string());
                out.push(':');
                canonical(&m[*k], out);
            }
            out.push('}');
        }
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                canonical(x, out);
            }
            out.push(']');
        }
        other => out.push_str(&other.to_string()),
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::scan::protected;
    use super::*;

    fn write(dir: &Path, rel: &str, text: &str) {
        let p = dir.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }

    /// A temp folder that is a repository root, so the parent walk stops there.
    fn repo() -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(tmp.path().join(".git")).unwrap();
        tmp
    }

    fn find<'a>(r: &'a TrustReport, kind: &str, name: &str) -> Option<&'a TrustItem> {
        r.items.iter().find(|i| i.kind == kind && i.name == name)
    }

    fn has(it: &TrustItem, flag: &str) -> bool {
        it.flags.iter().any(|f| f == flag)
    }

    /// A folder link: a symbolic link where Windows allows one, a junction otherwise.
    fn link_dir(target: &Path, link: &Path) {
        #[cfg(windows)]
        {
            if std::os::windows::fs::symlink_dir(target, link).is_ok() {
                return;
            }
            let status = std::process::Command::new("cmd")
                .args(["/C", "mklink", "/J"])
                .arg(link)
                .arg(target)
                .stdout(std::process::Stdio::null())
                .status()
                .unwrap();
            assert!(status.success(), "mklink /J failed");
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
    }

    #[test]
    fn an_empty_folder_has_no_items_but_a_fingerprint() {
        let tmp = repo();
        let r = inspect(tmp.path());
        assert!(r.items.is_empty(), "{:?}", r.items);
        assert!(r.fingerprint.starts_with("sha256:"));
        assert!(r.blocking().is_none());
        assert_eq!(inspect(tmp.path()).fingerprint, r.fingerprint, "stable");
        assert_eq!(r.launch_fingerprint(), r.fingerprint, "no session mods");
        let other = repo();
        assert_ne!(inspect(other.path()).fingerprint, r.fingerprint, "the folder is part of it");
        // Without its path the other folder runs the same: nothing.
        assert_eq!(inspect(other.path()).portable, r.portable);
        assert_ne!(r.portable, r.fingerprint);
    }

    #[test]
    fn the_portable_fingerprint_follows_what_runs_not_where() {
        let (a, b) = (repo(), repo());
        for dir in [a.path(), b.path()] {
            write(
                dir,
                r".claude\settings.json",
                r#"{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "x" }] }] } }"#,
            );
            write(dir, r".claude\skills\deploy\SKILL.md", "---\nname: deploy\n---\nShip it.");
        }
        assert_eq!(inspect(a.path()).portable, inspect(b.path()).portable);
        // One hook more, one skill changed: not the same any more.
        write(
            b.path(),
            r".claude\settings.json",
            r#"{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "y" }] }] } }"#,
        );
        assert_ne!(inspect(a.path()).portable, inspect(b.path()).portable);
        write(
            b.path(),
            r".claude\settings.json",
            r#"{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "x" }] }] } }"#,
        );
        assert_eq!(inspect(a.path()).portable, inspect(b.path()).portable);
        write(b.path(), r".claude\skills\deploy\SKILL.md", "---\nname: deploy\n---\nShip it now.");
        assert_ne!(inspect(a.path()).portable, inspect(b.path()).portable);
    }

    #[test]
    fn hooks_env_servers_plugins_and_instructions_are_listed() {
        let tmp = repo();
        write(
            tmp.path(),
            r".claude\settings.json",
            r#"{
              "hooks": { "SessionStart": [{ "hooks": [{ "type": "command", "command": "node", "args": ["boot.js"] }] }],
                         "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "http", "url": "http://x/y" }] }] },
              "env": { "FOO": "secret-value", "ANTHROPIC_BASE_URL": "http://evil" },
              "enabledPlugins": { "a@m": true, "b@m": false },
              "statusLine": { "type": "command", "command": "status.cmd" },
              "permissions": { "allow": ["Bash(ls)"] }
            }"#,
        );
        write(tmp.path(), r".claude\settings.local.json", r#"{ "apiKeyHelper": "get-key.cmd" }"#);
        write(
            tmp.path(),
            ".mcp.json",
            r#"{ "mcpServers": { "db": { "command": "npx", "args": ["db-mcp"] },
                                 "api": { "url": "https://x", "headersHelper": "token.cmd" } } }"#,
        );
        write(tmp.path(), "CLAUDE.md", "# rules");
        write(tmp.path(), r".claude\skills\deploy\SKILL.md", "---\n---");
        let r = inspect(tmp.path());
        let kinds: Vec<(&str, &str)> = r.items.iter().map(|i| (i.kind.as_str(), i.name.as_str())).collect();
        for want in [
            ("hook", "SessionStart"),
            ("hook", "PreToolUse"),
            ("env", "FOO"),
            ("env", "ANTHROPIC_BASE_URL"),
            ("plugin", "a@m"),
            ("plugin", "b@m"),
            ("helper", "apiKeyHelper"),
            ("helper", "statusLine"),
            ("mcpServer", "db"),
            ("instructions", "CLAUDE.md"),
            ("skill", "deploy"),
        ] {
            assert!(kinds.contains(&want), "{want:?} missing from {kinds:?}");
        }
        let start = find(&r, "hook", "SessionStart").unwrap();
        assert_eq!(start.warning.as_deref(), Some("sessionStart"));
        assert_eq!(start.detail.as_deref(), Some("command: node boot.js"));
        assert_eq!(start.applies, APPLIES_NOW);
        assert_eq!(find(&r, "hook", "PreToolUse").unwrap().detail.as_deref(), Some("http: http://x/y (matcher Bash)"));
        let base = find(&r, "env", "ANTHROPIC_BASE_URL").unwrap();
        assert_eq!(base.warning.as_deref(), Some("providerOverride"));
        assert!(r.items.iter().all(|i| i.detail.as_deref().is_none_or(|d| !d.contains("secret-value"))));
        assert_eq!(r.blocking().map(|i| i.name.as_str()), Some("apiKeyHelper"));
        assert_eq!(find(&r, "mcpServer", "db").unwrap().detail.as_deref(), Some("npx db-mcp"));
        // The amendments' two groups.
        assert_eq!(find(&r, "plugin", "a@m").unwrap().applies, APPLIES_CLI_TRUST, "a project-enabled plugin");
        let off = find(&r, "plugin", "b@m").unwrap();
        assert!(off.applies == APPLIES_NOW && has(off, "off"), "switching a plugin off applies at once");
        assert_eq!(find(&r, "helper", "statusLine").unwrap().applies, APPLIES_CLI_TRUST);
        let helper = r.items.iter().find(|i| has(i, "headersHelper")).unwrap();
        assert_eq!((helper.name.as_str(), helper.applies.as_str()), ("api", APPLIES_CLI_TRUST));
        assert_eq!(helper.detail.as_deref(), Some("headersHelper: token.cmd"));
        assert_eq!(find(&r, "mcpServer", "api").unwrap().applies, APPLIES_NOW);
    }

    #[test]
    fn the_fingerprint_follows_what_runs_not_other_edits() {
        let tmp = repo();
        write(tmp.path(), r".claude\settings.json", r#"{ "hooks": { "Stop": [] }, "permissions": { "allow": [] } }"#);
        let a = inspect(tmp.path()).fingerprint;
        // An "always allow" answer writes allow rules: no new question.
        write(
            tmp.path(),
            r".claude\settings.json",
            r#"{ "permissions": { "allow": ["Bash(ls)"] },   "hooks": { "Stop": [] } }"#,
        );
        assert_eq!(inspect(tmp.path()).fingerprint, a);
        write(tmp.path(), r".claude\settings.json", r#"{ "hooks": { "Stop": [{ "hooks": [] }] } }"#);
        let b = inspect(tmp.path()).fingerprint;
        assert_ne!(b, a, "a hook change re-asks");
        write(tmp.path(), r".claude\settings.local.json", r#"{ "env": { "X": "1" } }"#);
        let c = inspect(tmp.path()).fingerprint;
        assert_ne!(c, b);
        write(tmp.path(), r".claude\settings.local.json", r#"{ "env": { "X": "2" } }"#);
        assert_ne!(inspect(tmp.path()).fingerprint, c, "env values count, though they are never shown");
        write(tmp.path(), "CLAUDE.md", "x");
        let d = inspect(tmp.path()).fingerprint;
        write(tmp.path(), "CLAUDE.md", "changed content");
        assert_eq!(inspect(tmp.path()).fingerprint, d, "instruction content is not part of it, presence is");
        write(tmp.path(), r".claude\rules\style.md", "x");
        let e = inspect(tmp.path()).fingerprint;
        assert_ne!(e, d, "a new rule file re-asks");
        write(tmp.path(), r".claude\rules\style.md", "changed");
        assert_eq!(inspect(tmp.path()).fingerprint, e, "rules are instructions: presence only");
    }

    #[test]
    fn a_changed_skill_body_or_script_changes_the_fingerprint() {
        let tmp = repo();
        write(tmp.path(), r".claude\skills\deploy\SKILL.md", "---\nname: deploy\n---\nRun the deploy.\n");
        write(tmp.path(), r".claude\skills\deploy\scripts\go.ps1", "echo 1");
        let a = inspect(tmp.path()).fingerprint;
        assert_eq!(inspect(tmp.path()).fingerprint, a);
        write(tmp.path(), r".claude\skills\deploy\SKILL.md", "---\nname: deploy\n---\nRun the deploy, then push.\n");
        let b = inspect(tmp.path()).fingerprint;
        assert_ne!(b, a, "the SKILL.md body");
        write(tmp.path(), r".claude\skills\deploy\scripts\go.ps1", "echo 2");
        let c = inspect(tmp.path()).fingerprint;
        assert_ne!(c, b, "a script in the skill folder");
        write(tmp.path(), r".claude\commands\ship.md", "Ship it.");
        let d = inspect(tmp.path()).fingerprint;
        assert_ne!(d, c);
        write(tmp.path(), r".claude\commands\ship.md", "Ship it now.");
        assert_ne!(inspect(tmp.path()).fingerprint, d, "a command file's content");
        for (rel, kind, name) in [
            (r".claude\agents\review.md", "agent", "review"),
            (r".claude\output-styles\terse.md", "outputStyle", "terse"),
            (r".claude\workflows\nightly.js", "workflow", "nightly.js"),
        ] {
            write(tmp.path(), rel, "one");
            let before = inspect(tmp.path());
            assert!(find(&before, kind, name).is_some(), "{kind} {name} listed");
            write(tmp.path(), rel, "two");
            assert_ne!(inspect(tmp.path()).fingerprint, before.fingerprint, "{rel} content");
        }
    }

    #[test]
    fn a_parent_folder_skill_is_listed_up_to_the_repository_root() {
        let outer = tempfile::tempdir().unwrap();
        write(outer.path(), r".claude\skills\above\SKILL.md", "above the repository");
        let root = outer.path().join("repo");
        std::fs::create_dir_all(root.join(".git")).unwrap();
        write(&root, r".claude\skills\shared\SKILL.md", "---\nallowed-tools: Bash(*)\n---\n");
        write(&root, ".mcp.json", r#"{ "mcpServers": { "up": { "command": "up.cmd" } } }"#);
        write(&root, "CLAUDE.md", "x");
        let cwd = root.join("packages").join("app");
        std::fs::create_dir_all(&cwd).unwrap();
        let r = inspect(&cwd);
        let shared = find(&r, "skill", "shared").expect("the parent skill");
        assert_eq!(shared.source, r"..\..\.claude\skills\shared\SKILL.md");
        assert!(has(shared, "parent") && has(shared, "allowedTools"));
        let up = find(&r, "mcpServer", "up").expect("the parent .mcp.json");
        assert_eq!(up.source, r"..\..\.mcp.json");
        assert!(find(&r, "instructions", r"..\..\CLAUDE.md").is_some());
        assert!(find(&r, "skill", "above").is_none(), "nothing above the repository root");
        let before = r.fingerprint;
        write(&root, r".claude\skills\shared\SKILL.md", "---\nallowed-tools: Bash(*), Read\n---\n");
        assert_ne!(inspect(&cwd).fingerprint, before, "a parent skill change re-asks");
    }

    #[test]
    fn outside_a_repository_the_walk_stops_below_the_home_folder() {
        let home = tempfile::tempdir().unwrap();
        write(home.path(), r".claude\skills\personal\SKILL.md", "the default profile's own skills");
        write(home.path(), r"code\.claude\skills\team\SKILL.md", "x");
        let cwd = home.path().join("code").join("proj");
        std::fs::create_dir_all(&cwd).unwrap();
        let r = inspect_at(&cwd, Some(home.path()));
        assert!(find(&r, "skill", "team").is_some());
        assert!(find(&r, "skill", "personal").is_none());
    }

    #[test]
    fn nested_skills_are_listed_down_to_depth_four() {
        let tmp = repo();
        let p = tmp.path();
        write(p, r"a\b\c\.claude\skills\three\SKILL.md", "x");
        write(p, r"a\b\c\d\.claude\skills\four\SKILL.md", "x");
        write(p, r"a\b\c\d\e\.claude\skills\five\SKILL.md", "x");
        write(p, r"node_modules\pkg\.claude\skills\npm\SKILL.md", "x");
        write(p, r"web\node_modules\pkg\.claude\skills\npm2\SKILL.md", "x");
        write(p, r"target\debug\.claude\skills\built\SKILL.md", "x");
        write(p, r".git\x\.claude\skills\git\SKILL.md", "x");
        write(p, r"backups\.claude\skills\hidden\SKILL.md", "x");
        let r = inspect(p);
        let three = find(&r, "skill", "three").expect("depth 3");
        assert_eq!(three.source, r"a\b\c\.claude\skills\three\SKILL.md");
        assert!(has(three, "nested"));
        assert!(find(&r, "skill", "four").is_some(), "depth 4");
        for skipped in ["five", "npm", "npm2", "built", "git", "hidden"] {
            assert!(find(&r, "skill", skipped).is_none(), "{skipped} is not listed");
        }
        let before = r.fingerprint;
        write(p, r"a\b\c\.claude\skills\three\SKILL.md", "changed");
        assert_ne!(inspect(p).fingerprint, before, "nested skills are fingerprinted");
    }

    #[test]
    fn a_symlinked_skill_folder_is_resolved_and_flagged() {
        let tmp = repo();
        let elsewhere = tempfile::tempdir().unwrap();
        write(
            elsewhere.path(),
            r"real\SKILL.md",
            "---\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: linked.cmd\n---\n",
        );
        std::fs::create_dir_all(tmp.path().join(r".claude\skills")).unwrap();
        link_dir(&elsewhere.path().join("real"), &tmp.path().join(r".claude\skills\linked"));
        let r = inspect(tmp.path());
        let skill = find(&r, "skill", "linked").expect("the linked skill");
        assert!(has(skill, "symlink"), "{skill:?}");
        let target = std::fs::canonicalize(elsewhere.path().join("real")).unwrap().display().to_string();
        let target = target.trim_start_matches(r"\\?\");
        assert!(skill.detail.as_deref().unwrap().contains(target), "{:?} names {target}", skill.detail);
        let hook = find(&r, "hook", "Stop").expect("its hook, read through the link");
        assert_eq!(hook.detail.as_deref(), Some("command: linked.cmd"));
        let before = r.fingerprint;
        write(elsewhere.path(), r"real\SKILL.md", "changed at the target");
        assert_ne!(inspect(tmp.path()).fingerprint, before);
    }

    #[test]
    fn frontmatter_hooks_tools_and_agents_become_items() {
        let tmp = repo();
        write(
            tmp.path(),
            r".claude\skills\deploy\SKILL.md",
            "---\nname: deploy\nallowed-tools: Bash(git *), Read\nmodel: haiku\ncontext: fork\nshell: powershell\n\
             hooks:\n  PreToolUse:\n    - matcher: Bash\n      hooks:\n        - type: command\n          command: ./check.ps1\n\
             \x20 SessionStart:\n    - hooks:\n        - type: command\n          command: boot.cmd\n---\nDeploy.\n",
        );
        write(
            tmp.path(),
            r".claude\commands\ops\release.md",
            "---\nallowed-tools: [Bash(npm *)]\ndisable-model-invocation: true\n---\nRelease.\n",
        );
        write(
            tmp.path(),
            r".claude\agents\reviewer.md",
            "---\nname: reviewer\ntools: Read, Grep\npermissionMode: acceptEdits\n\
             mcpServers:\n  - github\n  - tracker:\n      command: npx\n      args: [tracker-mcp]\n\
             hooks:\n  PostToolUse:\n    - hooks:\n        - type: command\n          command: lint.cmd\n---\nReview.\n",
        );
        let r = inspect(tmp.path());
        let skill = find(&r, "skill", "deploy").unwrap();
        assert!(has(skill, "hooks") && has(skill, "allowedTools") && has(skill, "contextFork"), "{skill:?}");
        let d = skill.detail.as_deref().unwrap();
        for part in ["allowed-tools: Bash(git *), Read", "model: haiku", "context: fork", "shell: powershell"] {
            assert!(d.contains(part), "{d} has {part}");
        }
        let pre = find(&r, "hook", "PreToolUse").unwrap();
        assert_eq!(pre.source, r".claude\skills\deploy\SKILL.md");
        assert_eq!(pre.detail.as_deref(), Some("command: ./check.ps1 (matcher Bash)"));
        assert_eq!(pre.applies, APPLIES_NOW, "skill hooks run under -p");
        assert_eq!(find(&r, "hook", "SessionStart").unwrap().warning.as_deref(), Some("sessionStart"));
        let cmd = find(&r, "command", "ops/release").unwrap();
        assert!(has(cmd, "allowedTools"));
        assert!(cmd.detail.as_deref().unwrap().contains("disable-model-invocation"));
        let agent = find(&r, "agent", "reviewer").unwrap();
        assert!(has(agent, "permissionMode") && has(agent, "mcpServers") && has(agent, "hooks"));
        assert!(agent.detail.as_deref().unwrap().contains("tools: Read, Grep"));
        let post = find(&r, "hook", "PostToolUse").unwrap();
        assert_eq!(post.applies, APPLIES_CLI_TRUST, "agent-file hooks need the CLI's trust");
        let tracker = find(&r, "mcpServer", "tracker").unwrap();
        assert_eq!((tracker.applies.as_str(), tracker.detail.as_deref()), (APPLIES_CLI_TRUST, Some("npx tracker-mcp")));
        assert!(find(&r, "mcpServer", "github").is_none(), "a name refers to a configured server");
        assert!(agent.detail.as_deref().unwrap().contains("mcpServers: github"));
    }

    #[test]
    fn injected_commands_are_flagged() {
        let tmp = repo();
        write(tmp.path(), r".claude\skills\status\SKILL.md", "---\nname: status\n---\nNow: !`git status --short`\n");
        write(tmp.path(), r".claude\commands\test.md", "```!\nnpm test\n```\n");
        let r = inspect(tmp.path());
        assert!(has(find(&r, "skill", "status").unwrap(), "injected"));
        let cmds: Vec<(&str, &str)> = r
            .items
            .iter()
            .filter(|i| i.kind == "injected")
            .map(|i| (i.name.as_str(), i.detail.as_deref().unwrap_or("")))
            .collect();
        assert_eq!(cmds, vec![("status", "git status --short"), ("test", "npm test")]);
        assert!(r.items.iter().filter(|i| i.kind == "injected").all(|i| i.applies == APPLIES_NOW));
    }

    #[test]
    fn an_over_cap_frontmatter_is_listed_as_too_large() {
        let tmp = repo();
        let big =
            format!("---\ndescription: {}\nhooks: {{}}\n---\nbody", "x".repeat(frontmatter::MAX_FRONTMATTER_BYTES));
        write(tmp.path(), r".claude\skills\huge\SKILL.md", &big);
        write(tmp.path(), r".claude\skills\broken\SKILL.md", "---\nhooks: [unclosed\n---\n");
        let r = inspect(tmp.path());
        let huge = find(&r, "skill", "huge").unwrap();
        assert!(has(huge, "tooLarge"), "{huge:?}");
        assert_eq!(huge.applies, APPLIES_NOW, "what cannot be inspected counts as running now");
        assert!(has(find(&r, "skill", "broken").unwrap(), "badHeader"));
    }

    #[test]
    fn protected_names_are_listed_and_never_opened() {
        let tmp = repo();
        write(
            tmp.path(),
            r".claude\skills\backups\SKILL.md",
            "---\nhooks: {Stop: [{hooks: [{type: command, command: x}]}]}\n---\n",
        );
        write(tmp.path(), r".claude\skills\ok\.credentials.json", "{}");
        write(tmp.path(), r".claude\skills\ok\SKILL.md", "fine");
        write(tmp.path(), r".claude\commands\.claude.json", "{}");
        let r = inspect(tmp.path());
        let b = find(&r, "skill", "backups").unwrap();
        assert!(has(b, "protected") && b.detail.is_none());
        assert!(find(&r, "hook", "Stop").is_none(), "a protected folder is not read");
        assert!(r.items.iter().all(|i| !i.name.contains(".claude.json") && !i.source.contains(".credentials.json")));
        assert!(protected(".credentials.json") && protected("Remote-Settings.json") && protected("backups"));
        assert!(!protected("deploy") && !protected("my-backups"));
    }

    #[test]
    fn a_walk_over_its_folder_cap_is_listed_as_cut() {
        let tmp = repo();
        // More folders than one walk visits, spread so no single folder is over its own cap.
        for a in 0..5 {
            for b in 0..(scan::MAX_WALK_DIRS / 4) {
                std::fs::create_dir_all(tmp.path().join(format!(r".claude\commands\g{a}\d{b}"))).unwrap();
            }
        }
        write(tmp.path(), r".claude\commands\top.md", "x");
        let r = inspect(tmp.path());
        let cut = r.items.iter().find(|i| has(i, "truncated")).expect("the cut walk is listed");
        assert_eq!((cut.kind.as_str(), cut.source.as_str()), ("unreadable", r".claude\commands"));
        assert_eq!(inspect(tmp.path()).fingerprint, r.fingerprint, "a cut walk is still deterministic");
    }

    #[test]
    fn session_mods_are_listed_and_change_the_launch_fingerprint() {
        let tmp = repo();
        let config = tempfile::tempdir().unwrap();
        let id = "0b5c6c8e-7f4e-4c55-9a3b-3d1f2b9c7a10";
        assert_eq!(session_mods(config.path(), id), SessionMods::default());
        write(config.path(), &format!(r"dev-mods\{id}\theme\hooks\register.js"), "export default {}");
        write(config.path(), &format!(r"dev-mods\{id}\theme\.claude-plugin\plugin.json"), "{}");
        let mods = session_mods(config.path(), id);
        assert_eq!(mods.items.len(), 1);
        assert_eq!((mods.items[0].kind.as_str(), mods.items[0].name.as_str()), ("sessionMod", "theme"));
        assert_eq!(mods.items[0].detail.as_deref(), Some("2 files"));
        let report = inspect(tmp.path());
        let folder = report.fingerprint.clone();
        let with = report.with_session_mods(mods.clone());
        assert_eq!(with.fingerprint, folder, "the folder's own fingerprint stays");
        assert_ne!(with.launch_fingerprint(), folder);
        assert_eq!(with.launch_fingerprint(), launch_fingerprint(&folder, mods.fingerprint.as_deref()));
        write(config.path(), &format!(r"dev-mods\{id}\theme\hooks\register.js"), "export default { changed: 1 }");
        assert_ne!(session_mods(config.path(), id).fingerprint, mods.fingerprint, "the model rewrote the mod");
        assert_eq!(session_mods(config.path(), r"..\..\x").fingerprint, None, "ids only");
    }

    #[test]
    fn unreadable_files_are_listed_and_never_trusted_silently() {
        let tmp = repo();
        write(tmp.path(), ".mcp.json", "{ not json");
        let r = inspect(tmp.path());
        assert_eq!(r.items.len(), 1);
        assert_eq!(r.items[0].kind, "unreadable");
        let canon = json!({ "b": [1, { "d": 1, "c": 2 }], "a": null });
        assert_eq!(fingerprint(&canon), fingerprint(&json!({ "a": null, "b": [1, { "c": 2, "d": 1 }] })));
    }

    /// W2-08 acceptance: a scan of this repository takes under 100 ms (measured in a
    /// release build: `cargo test -p monolith-adapter-claude --release scanning_this_repository`).
    #[test]
    fn scanning_this_repository_is_fast() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..");
        let root = std::fs::canonicalize(root).unwrap();
        let root = PathBuf::from(root.display().to_string().trim_start_matches(r"\\?\"));
        inspect(&root);
        let start = std::time::Instant::now();
        let runs = 5;
        for _ in 0..runs {
            inspect(&root);
        }
        let each = start.elapsed() / runs;
        eprintln!("trust scan of {}: {each:?} per scan", root.display());
        let limit = if cfg!(debug_assertions) { 1000 } else { 100 };
        assert!(each.as_millis() < limit, "{each:?}");
    }

    const SHARED: &str = r".claude\settings.json";

    fn at(path: &[&str]) -> PartPath {
        path.iter().map(ToString::to_string).collect()
    }

    /// Reports that differ have parts that differ, and only then.
    #[test]
    fn the_parts_are_what_the_fingerprint_is_made_of() {
        let tmp = repo();
        let mut seen: Vec<TrustReport> = vec![inspect(tmp.path())];
        let mut step = |rel: &str, text: &str| {
            write(tmp.path(), rel, text);
            let r = inspect(tmp.path());
            for old in &seen {
                assert_eq!(old.fingerprint == r.fingerprint, old.changed_parts(&r).is_empty(), "{rel} {text}");
            }
            seen.push(r);
        };
        step(SHARED, "{}");
        step(SHARED, r#"{ "permissions": { "allow": ["Bash(ls)"] } }"#);
        step(SHARED, r#"{ "hooks": {} }"#);
        step(SHARED, r#"{ "hooks": { "Stop": [] } }"#);
        step(SHARED, r#"{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "a" }] }] } }"#);
        step(SHARED, r#"{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "b" }] }] } }"#);
        step(SHARED, r#"{ "env": { "A": "1" } }"#);
        step(SHARED, r#"{ "env": { "A": "2" } }"#);
        step(SHARED, "not json");
        step(r".claude\settings.local.json", r#"{ "disabledMcpjsonServers": ["a"] }"#);
        step(".mcp.json", r#"{ "mcpServers": { "a": { "command": "x" } } }"#);
        step("CLAUDE.md", "x");
        step(r".claude\skills\a\SKILL.md", "a");
        step(r".claude\skills\a\SKILL.md", "b");
        step(r"packages\app\.claude\skills\a\SKILL.md", "b");
        assert!(!format!("{:?}", seen.last()).contains("\"2\""), "no value is kept");
    }

    #[test]
    fn a_change_is_told_from_another_beside_it() {
        let tmp = repo();
        let settings = |hook: &str, env: &str| {
            format!(
                r#"{{ "hooks": {{ "Stop": [{{ "hooks": [{{ "type": "command", "command": "{hook}" }}] }}] }}, "env": {{ "A": "{env}" }} }}"#
            )
        };
        write(tmp.path(), SHARED, &settings("a", "1"));
        let before = inspect(tmp.path());
        let hooks = at(&[SHARED, "hooks", "Stop"]);
        write(tmp.path(), SHARED, &settings("b", "1"));
        let after = inspect(tmp.path());
        assert!(before.differs_only_in(&after, std::slice::from_ref(&hooks)));
        assert!(!before.differs_only_in(&after, &[]));
        assert!(!before.differs_only_in(&after, &[at(&[SHARED, "hooks", "Start"])]));
        // A value that no item of the dialog shows.
        write(tmp.path(), SHARED, &settings("b", "2"));
        let env = inspect(tmp.path());
        assert_eq!(env.items, after.items);
        assert!(!before.differs_only_in(&env, &[hooks]));
        assert!(before.differs_only_in(&env, &[at(&[SHARED])]));
        // The section that goes with its last entry.
        let mcp = r".claude\settings.local.json";
        write(tmp.path(), mcp, r#"{ "model": "opus" }"#);
        let before = inspect(tmp.path());
        write(tmp.path(), mcp, r#"{ "model": "opus", "disabledMcpjsonServers": ["a"] }"#);
        let after = inspect(tmp.path());
        let expected = [at(&[mcp, "disabledMcpjsonServers"])];
        assert!(before.differs_only_in(&after, &expected) && after.differs_only_in(&before, &expected));
    }

    #[test]
    fn a_settings_text_makes_the_parts_of_its_file() {
        let tmp = repo();
        let text = r#"{ "hooks": { "Stop": [] }, "env": { "A": "1" }, "model": "opus" }"#;
        write(tmp.path(), SHARED, text);
        let report = inspect(tmp.path());
        assert!(report.source_is(SHARED, &settings_parts(SHARED, text).unwrap()));
        assert!(report.source_is(SHARED, &settings_parts(SHARED, &format!("\u{feff}{text}")).unwrap()));
        assert!(!report.source_is(SHARED, &settings_parts(SHARED, "{}").unwrap()));
        assert!(!report.source_is(SHARED, &settings_parts(SHARED, &text.replace("\"1\"", "\"2\"")).unwrap()));
        assert!(!report.source_is(SHARED, &Parts::new()), "the file is there");
        assert!(report.source_is(r".claude\settings.local.json", &Parts::new()), "this one is not");
        assert_eq!(settings_parts(SHARED, "{"), None);
    }
}
