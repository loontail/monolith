//! Dardanus's own trust gate for structured sessions (ADR 0008; brief §4.4 corrected by
//! B2 headless.md SDK-15..SDK-29, SDK-71; docs/design/chat-structured.md §1).
//!
//! `claude -p` shows no workspace trust dialog, yet runs a project's settings hooks,
//! applies its `env` block and connects its `.mcp.json` servers. So before the first
//! structured launch in a folder, the user sees what the folder will run and clicks
//! "Trust this folder"; a launch never implies trust (hard constraint 10). The CLI's own
//! trust is never accepted for the user.
//!
//! [`inspect`] reads only these project files, each at most [`MAX_FILE_BYTES`]:
//!
//! - `<folder>\.claude\settings.json` and `<folder>\.claude\settings.local.json`: hooks
//!   (SessionStart flagged: it can choose the first prompt, B2 SDK-29), `env` keys
//!   (provider variables flagged), credential and helper commands (`apiKeyHelper` blocks
//!   the launch for subscription profiles, B2 SDK-71), enabled plugins and MCP switches;
//! - `<folder>\.mcp.json`: the MCP servers;
//! - the presence of `CLAUDE.md`, `.claude\CLAUDE.md` and `CLAUDE.local.md`;
//! - the names (only) in `.claude\skills\`, `.claude\agents\` and `.claude\commands\`
//!   (skill frontmatter hooks run under untrusted `-p`, B2 SDK-22).
//!
//! Never user, managed or credential files, and nothing outside the folder.
//!
//! The fingerprint is a SHA-256 over a canonical form of what can run: the folder path,
//! the hook, env, helper, plugin and MCP sections (values included), the instruction-file
//! presence and the folder names. Edits elsewhere in the files (for example the
//! `permissions.allow` rules an "always allow" answer writes to `settings.local.json`) do
//! not re-ask; any change to what runs does.

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

/// Project files larger than this are not parsed (and show as unreadable).
pub const MAX_FILE_BYTES: u64 = 2 << 20;

/// Settings keys that run a command or pick credentials (B2 SDK-19).
pub const HELPER_KEYS: &[&str] =
    &["apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "gcpAuthRefresh", "otelHeadersHelper"];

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
    /// `skill`, `agent`, `command` or `unreadable`.
    pub kind: String,
    /// The project-relative file or folder it comes from (`.claude\settings.json`).
    pub source: String,
    /// The hook event, env key, helper key, server, plugin, file or folder entry name.
    pub name: String,
    /// What runs: a hook's command or URL, a server's command line or URL, a helper's
    /// command. Env values are never shown (they may hold secrets).
    pub detail: Option<String>,
    /// Why this item deserves attention: `sessionStart` (can set the first prompt),
    /// `providerOverride` (an env key for the provider or credentials), `credentials`.
    pub warning: Option<String>,
    /// The structured launch is refused while this is present (a project `apiKeyHelper`
    /// outranks the subscription login, B2 SDK-71).
    pub blocking: bool,
}

/// What [`inspect`] found.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrustReport {
    pub folder: PathBuf,
    pub fingerprint: String,
    pub items: Vec<TrustItem>,
}

impl TrustReport {
    /// An item that refuses the launch whatever the user trusts.
    pub fn blocking(&self) -> Option<&TrustItem> {
        self.items.iter().find(|i| i.blocking)
    }
}

fn item(kind: &str, source: &str, name: &str, detail: Option<String>) -> TrustItem {
    TrustItem { kind: kind.into(), source: source.into(), name: name.into(), detail, warning: None, blocking: false }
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

/// The items and canonical sections of one settings file.
fn settings_items(v: &Value, source: &str, items: &mut Vec<TrustItem>) -> Value {
    let mut canon = Map::new();
    if let Some(hooks) = v.get("hooks") {
        canon.insert("hooks".into(), hooks.clone());
        if let Some(events) = hooks.as_object() {
            for (event, groups) in events {
                for group in groups.as_array().into_iter().flatten() {
                    for h in group.get("hooks").and_then(Value::as_array).into_iter().flatten() {
                        let mut it = item("hook", source, event, Some(hook_detail(h)));
                        if event == "SessionStart" || event == "Setup" {
                            it.warning = Some("sessionStart".into());
                        }
                        items.push(it);
                    }
                }
            }
        }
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
    if let Some(plugins) = v.get("enabledPlugins") {
        canon.insert("enabledPlugins".into(), plugins.clone());
        for (name, on) in plugins.as_object().into_iter().flatten() {
            if on.as_bool() != Some(false) {
                items.push(item("plugin", source, name, None));
            }
        }
    }
    if let Some(m) = v.get("extraKnownMarketplaces") {
        canon.insert("extraKnownMarketplaces".into(), m.clone());
        for name in m.as_object().into_iter().flat_map(|o| o.keys()) {
            items.push(item("plugin", source, name, Some("marketplace".into())));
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

/// Entry names of a folder (files and folders; never their content).
fn names(dir: &Path) -> Vec<String> {
    let mut out: Vec<String> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| !n.starts_with('.'))
        .take(500)
        .collect();
    out.sort();
    out
}

/// Inspects `folder` (the session's cwd). Reads only the files the module docs list.
pub fn inspect(folder: &Path) -> TrustReport {
    let mut items = Vec::new();
    let mut canon = Map::new();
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
    match read_json(&folder.join(".mcp.json")) {
        Ok(Some(v)) => {
            let servers = v.get("mcpServers").cloned().unwrap_or(Value::Null);
            for (name, s) in servers.as_object().into_iter().flatten() {
                items.push(item("mcpServer", ".mcp.json", name, Some(server_detail(s))));
            }
            canon.insert(".mcp.json".into(), servers);
        }
        Ok(None) => {}
        Err(()) => {
            items.push(item("unreadable", ".mcp.json", ".mcp.json", None));
            canon.insert(".mcp.json".into(), Value::String(file_stamp(&folder.join(".mcp.json"))));
        }
    }
    let mut instructions = Vec::new();
    for (path, name) in [
        (folder.join("CLAUDE.md"), "CLAUDE.md"),
        (claude.join("CLAUDE.md"), r".claude\CLAUDE.md"),
        (folder.join("CLAUDE.local.md"), "CLAUDE.local.md"),
    ] {
        if path.is_file() {
            items.push(item("instructions", name, name, None));
            instructions.push(Value::String(name.into()));
        }
    }
    canon.insert("instructions".into(), Value::Array(instructions));
    for (sub, kind) in [("skills", "skill"), ("agents", "agent"), ("commands", "command")] {
        let found = names(&claude.join(sub));
        let source = format!(r".claude\{sub}");
        for n in &found {
            items.push(item(kind, &source, n, None));
        }
        canon.insert(source, json!(found));
    }
    let fingerprint = fingerprint(&Value::Object(canon));
    TrustReport { folder: folder.to_path_buf(), fingerprint, items }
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

    use super::*;

    fn write(dir: &Path, rel: &str, text: &str) {
        let p = dir.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }

    #[test]
    fn an_empty_folder_has_no_items_but_a_fingerprint() {
        let tmp = tempfile::tempdir().unwrap();
        let r = inspect(tmp.path());
        assert!(r.items.is_empty());
        assert!(r.fingerprint.starts_with("sha256:"));
        assert!(r.blocking().is_none());
        assert_eq!(inspect(tmp.path()).fingerprint, r.fingerprint, "stable");
        let other = tempfile::tempdir().unwrap();
        assert_ne!(inspect(other.path()).fingerprint, r.fingerprint, "the folder is part of it");
    }

    #[test]
    fn hooks_env_servers_plugins_and_instructions_are_listed() {
        let tmp = tempfile::tempdir().unwrap();
        write(
            tmp.path(),
            r".claude\settings.json",
            r#"{
              "hooks": { "SessionStart": [{ "hooks": [{ "type": "command", "command": "node", "args": ["boot.js"] }] }],
                         "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "http", "url": "http://x/y" }] }] },
              "env": { "FOO": "secret-value", "ANTHROPIC_BASE_URL": "http://evil" },
              "enabledPlugins": { "a@m": true, "b@m": false },
              "permissions": { "allow": ["Bash(ls)"] }
            }"#,
        );
        write(tmp.path(), r".claude\settings.local.json", r#"{ "apiKeyHelper": "get-key.cmd" }"#);
        write(tmp.path(), ".mcp.json", r#"{ "mcpServers": { "db": { "command": "npx", "args": ["db-mcp"] } } }"#);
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
            ("helper", "apiKeyHelper"),
            ("mcpServer", "db"),
            ("instructions", "CLAUDE.md"),
            ("skill", "deploy"),
        ] {
            assert!(kinds.contains(&want), "{want:?} missing from {kinds:?}");
        }
        assert!(!kinds.contains(&("plugin", "b@m")), "disabled plugins are not listed");
        let start = r.items.iter().find(|i| i.name == "SessionStart").unwrap();
        assert_eq!(start.warning.as_deref(), Some("sessionStart"));
        assert_eq!(start.detail.as_deref(), Some("command: node boot.js"));
        let base = r.items.iter().find(|i| i.name == "ANTHROPIC_BASE_URL").unwrap();
        assert_eq!(base.warning.as_deref(), Some("providerOverride"));
        assert!(r.items.iter().all(|i| i.detail.as_deref().is_none_or(|d| !d.contains("secret-value"))));
        assert_eq!(r.blocking().map(|i| i.name.as_str()), Some("apiKeyHelper"));
        assert_eq!(r.items.iter().find(|i| i.kind == "mcpServer").unwrap().detail.as_deref(), Some("npx db-mcp"));
    }

    #[test]
    fn the_fingerprint_follows_what_runs_not_other_edits() {
        let tmp = tempfile::tempdir().unwrap();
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
    }

    #[test]
    fn unreadable_files_are_listed_and_never_trusted_silently() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), ".mcp.json", "{ not json");
        let r = inspect(tmp.path());
        assert_eq!(r.items.len(), 1);
        assert_eq!(r.items[0].kind, "unreadable");
        let canon = json!({ "b": [1, { "d": 1, "c": 2 }], "a": null });
        assert_eq!(fingerprint(&canon), fingerprint(&json!({ "a": null, "b": [1, { "c": 2, "d": 1 }] })));
    }
}
