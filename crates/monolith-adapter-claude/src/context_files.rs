//! What the files say about one chat's hooks, skills, MCP servers and plugins (the Context panel,
//! Loaded): the account's `settings.json`, the chat folder's `.claude\settings.json` and
//! `settings.local.json`, the managed sources, and the hooks of the loaded plugins.
//!
//! - Files are read with bounds, never through a link, and never outside the account's and the
//!   chat's folders; no process starts and nothing is written.
//! - Kept are names, matchers, counts and places. No argument, no value of a variable or a header,
//!   and no text of a prompt leaves this module; what is kept is cleaned and capped.
//! - A file that cannot be read becomes a problem; the rest is read all the same.

use std::path::{Path, PathBuf};

use monolith_core::context::{
    ContextFileProblem, ContextFiles, ContextHook, FileProblemCode, HookKind, NamedScope, PluginInfo,
};
use monolith_core::tools::{ToolScope, ToolScopeKind};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use crate::command_line;
use crate::extcli::clean_line;
use crate::hooks_config;
use crate::policy::{self, PolicyConfig};
use crate::stream::extensions::url_origin;

/// The largest file that is read.
const MAX_BYTES: u64 = 1 << 20;
/// Hook handlers listed.
const MAX_HOOKS: usize = 300;
/// Names listed per file and kind.
const MAX_NAMES: usize = 200;
/// Plugins whose files are read.
const MAX_PLUGINS: usize = 100;
/// Characters kept of a name, an event and a matcher.
const MAX_NAME: usize = 200;
const MAX_EVENT: usize = 64;

/// A plugin the chat's CLI loaded (init's `loadedPlugins`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LoadedPlugin {
    pub name: String,
    pub marketplace: Option<String>,
    pub path: Option<PathBuf>,
}

impl LoadedPlugin {
    /// The plugins of an init's `loadedPlugins`, without Monolith's bridge.
    pub fn of(rows: &Value) -> Vec<LoadedPlugin> {
        let text = |row: &Value, key: &str| row.get(key).and_then(Value::as_str).map(str::to_string);
        rows.as_array()
            .into_iter()
            .flatten()
            .filter(|row| row["own"] != true)
            .filter_map(|row| {
                Some(LoadedPlugin {
                    name: text(row, "name")?,
                    marketplace: text(row, "marketplace"),
                    path: text(row, "path").map(PathBuf::from),
                })
            })
            .take(MAX_PLUGINS)
            .collect()
    }
}

/// What to read: the account's config folder, the chat's folder, the managed sources and the
/// plugins its CLI loaded.
#[derive(Clone, Copy)]
pub struct Place<'a> {
    pub config_dir: Option<&'a Path>,
    pub folder: &'a Path,
    pub managed: &'a PolicyConfig,
    pub plugins: &'a [LoadedPlugin],
}

/// Reads a chat's files (blocking).
pub fn read(place: Place<'_>) -> ContextFiles {
    let mut reader = Reader::default();
    if let Some(dir) = place.config_dir {
        reader.settings(&dir.join("settings.json"), ToolScopeKind::User, "settings.json");
    }
    let claude = place.folder.join(".claude");
    for (name, kind) in [("settings.json", ToolScopeKind::Project), ("settings.local.json", ToolScopeKind::Local)] {
        reader.settings(&claude.join(name), kind, &format!(r".claude\{name}"));
    }
    for (location, value) in policy::managed_values(place.managed) {
        if let Value::Object(settings) = value {
            let file = location.rsplit(['\\', '/']).next().unwrap_or(&location).to_string();
            reader.layer(&settings, &ToolScope::of(ToolScopeKind::Managed), &file);
        }
    }
    let roots: Vec<PathBuf> =
        place.config_dir.map(Path::to_path_buf).into_iter().chain([place.folder.to_path_buf()]).collect();
    for plugin in place.plugins.iter().take(MAX_PLUGINS) {
        reader.plugin(plugin, &roots);
    }
    reader.out
}

/// Why a file was not read, and in which line.
type Problem = (FileProblemCode, Option<u32>);

/// A JSON object from a file: `Ok(None)` when it is absent.
fn load(path: &Path) -> Result<Option<Map<String, Value>>, Problem> {
    use std::io::ErrorKind::NotFound;
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == NotFound => return Ok(None),
        Err(_) => return Err((FileProblemCode::Unreadable, None)),
    };
    // A linked `.claude` folder is as little followed as a linked file.
    let parent_linked =
        path.parent().is_some_and(|p| std::fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_symlink()));
    if meta.file_type().is_symlink() || parent_linked {
        return Err((FileProblemCode::Link, None));
    }
    if !meta.is_file() {
        return Err((FileProblemCode::Unreadable, None));
    }
    if meta.len() > MAX_BYTES {
        return Err((FileProblemCode::TooLarge, None));
    }
    let bytes = std::fs::read(path).map_err(|_| (FileProblemCode::Unreadable, None))?;
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
    match serde_json::from_slice::<Value>(bytes) {
        Ok(Value::Object(map)) => Ok(Some(map)),
        Ok(_) => Err((FileProblemCode::Invalid, Some(1))),
        Err(e) => Err((FileProblemCode::Invalid, u32::try_from(e.line()).ok())),
    }
}

/// One handler's place in its file.
struct At<'a> {
    event: &'a str,
    matcher: Option<&'a str>,
    group: usize,
    index: usize,
}

#[derive(Default)]
struct Reader {
    out: ContextFiles,
}

impl Reader {
    fn settings(&mut self, path: &Path, kind: ToolScopeKind, shown: &str) {
        let scope = ToolScope::of(kind);
        match load(path) {
            Ok(Some(settings)) => self.layer(&settings, &scope, shown),
            Ok(None) => {}
            Err((code, line)) => {
                self.out.problems.push(ContextFileProblem { file: shown.to_string(), scope, code, line })
            }
        }
    }

    /// One settings document.
    fn layer(&mut self, settings: &Map<String, Value>, scope: &ToolScope, file: &str) {
        if let Some(hooks) = settings.get("hooks") {
            self.hooks(hooks, scope, file);
        }
        let named = |name: &str| {
            let name = clean_line(name, MAX_NAME);
            (!name.is_empty()).then(|| NamedScope { name, scope: scope.clone() })
        };
        let overrides = settings.get("skillOverrides").and_then(Value::as_object);
        let off = overrides.into_iter().flatten().filter(|(_, state)| *state == "off").map(|(name, _)| name);
        self.out.skills_off.extend(off.filter_map(|name| named(name)).take(MAX_NAMES));
        let list = |key: &str| settings.get(key).and_then(Value::as_array).into_iter().flatten();
        let denied = list("deniedMcpServers").filter_map(|e| e.get("serverName").and_then(Value::as_str));
        let disabled = list("disabledMcpjsonServers").filter_map(Value::as_str);
        self.out.servers_off.extend(denied.chain(disabled).filter_map(named).take(MAX_NAMES));
        // A project's file cannot turn the hooks off: the launch overrides it.
        let owner = matches!(scope.kind, ToolScopeKind::User | ToolScopeKind::Managed);
        if owner && settings.get("disableAllHooks") == Some(&Value::Bool(true)) {
            self.out.all_hooks_off.get_or_insert_with(|| scope.clone());
        }
    }

    /// A `hooks` section: events, their matcher groups, and the handlers of each. Claude Code
    /// takes a group without its list and a handler without its group too.
    fn hooks(&mut self, hooks: &Value, scope: &ToolScope, file: &str) {
        for (event, groups) in hooks.as_object().into_iter().flatten() {
            let groups: Vec<&Value> = match groups {
                Value::Array(list) => list.iter().collect(),
                one => vec![one],
            };
            for (group, value) in groups.into_iter().enumerate() {
                let handlers: Vec<&Value> = match value.get("hooks") {
                    Some(Value::Array(list)) => list.iter().collect(),
                    Some(one) => vec![one],
                    None if value.get("type").is_some() => vec![value],
                    None => Vec::new(),
                };
                let matcher = value.get("matcher").and_then(Value::as_str);
                for (index, handler) in handlers.into_iter().enumerate() {
                    self.handler(handler, &At { event, matcher, group, index }, scope, file);
                }
            }
        }
    }

    fn handler(&mut self, handler: &Value, at: &At<'_>, scope: &ToolScope, file: &str) {
        if self.out.hooks.len() >= MAX_HOOKS {
            return;
        }
        let text = |key: &str| handler.get(key).and_then(Value::as_str);
        let (kind, label, arg_count) = match text("type") {
            Some("command") => {
                let args = handler.get("args").and_then(Value::as_array).into_iter().flatten();
                let args: Vec<&str> = args.filter_map(Value::as_str).collect();
                let named = command_line::script_label(text("command").unwrap_or_default(), &args);
                let (label, count) = named.unwrap_or_default();
                (HookKind::Command, label, count)
            }
            Some("http") => (HookKind::Http, text("url").and_then(host).unwrap_or_default(), 0),
            Some("mcp_tool") => {
                let words = [text("server"), text("tool")].into_iter().flatten().collect::<Vec<_>>();
                (HookKind::McpTool, words.join(" "), 0)
            }
            Some("prompt") => (HookKind::Prompt, String::new(), 0),
            Some("agent") => (HookKind::Agent, String::new(), 0),
            Some(_) => (HookKind::Other, String::new(), 0),
            None => return,
        };
        let event = clean_line(at.event, MAX_EVENT);
        if event.is_empty() {
            return;
        }
        let label = clean_line(&label, MAX_NAME);
        // `*` and nothing mean the same.
        let matcher = at.matcher.map(|m| clean_line(m, MAX_NAME)).filter(|m| !m.is_empty() && m != "*");
        let key = format!("{:?}\n{}\n{file}\n{event}\n{}\n{}\n{label}", scope.kind, scope.label, at.group, at.index);
        let id = Sha256::digest(key.as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect();
        self.out.hooks.push(ContextHook {
            id,
            event,
            matcher,
            label,
            kind,
            arg_count: u32::try_from(arg_count).unwrap_or(u32::MAX),
            scope: scope.clone(),
            file: file.to_string(),
        });
    }

    /// A loaded plugin: its version, and the hooks it brings.
    fn plugin(&mut self, plugin: &LoadedPlugin, roots: &[PathBuf]) {
        let name = clean_line(&plugin.name, MAX_NAME);
        if name.is_empty() {
            return;
        }
        let files = plugin.path.as_deref().and_then(|path| {
            let root = roots.iter().find(|root| crate::detect::path_inside(path, root))?;
            Some(hooks_config::plugin_files(path, root))
        });
        let (manifest, sections) = files.unwrap_or_default();
        let version = manifest.as_ref().and_then(|m| m.get("version")).and_then(Value::as_str);
        let folder = || plugin.path.as_deref().and_then(Path::file_name).map(|n| n.to_string_lossy().into_owned());
        let from = plugin.marketplace.clone().or_else(folder);
        self.out.plugins.push(PluginInfo {
            name: name.clone(),
            version: version.map(|v| clean_line(v, MAX_EVENT)).filter(|v| !v.is_empty()),
            from: from.map(|f| clean_line(&f, MAX_NAME)).filter(|f| !f.is_empty()),
        });
        let scope = ToolScope::plugin(&name);
        for (file, hooks) in &sections {
            self.hooks(hooks, &scope, &clean_line(file, MAX_NAME));
        }
    }
}

/// The host of an address, with its port.
fn host(url: &str) -> Option<String> {
    Some(url_origin(url)?.split_once("://")?.1.to_string())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::sync::Arc;

    use serde_json::json;

    use super::*;
    use crate::policy::NoRegistry;
    use crate::test_fixtures::native;

    struct Dirs {
        _tmp: tempfile::TempDir,
        config: PathBuf,
        project: PathBuf,
        managed: PathBuf,
    }

    impl Dirs {
        fn new() -> Dirs {
            let tmp = tempfile::tempdir().unwrap();
            let at = |name: &str| {
                let dir = tmp.path().join(name);
                std::fs::create_dir_all(&dir).unwrap();
                dir
            };
            Dirs { config: at("config"), project: at("project"), managed: at("managed"), _tmp: tmp }
        }

        fn write(&self, path: &Path, v: &Value) {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, serde_json::to_string_pretty(v).unwrap()).unwrap();
        }

        fn read(&self, plugins: &[LoadedPlugin]) -> ContextFiles {
            let managed = PolicyConfig::new(Some(self.managed.clone()), Arc::new(NoRegistry));
            let place = Place { config_dir: Some(&self.config), folder: &self.project, managed: &managed, plugins };
            read(place)
        }
    }

    fn command(event: &str, matcher: Option<&str>, commands: &[&str]) -> Value {
        let handlers: Vec<Value> = commands.iter().map(|c| json!({ "type": "command", "command": c })).collect();
        let mut group = json!({ "hooks": handlers });
        if let Some(m) = matcher {
            group["matcher"] = json!(m);
        }
        json!({ event: [group] })
    }

    fn labels(files: &ContextFiles) -> Vec<(&str, &str, ToolScopeKind)> {
        files.hooks.iter().map(|h| (h.label.as_str(), h.event.as_str(), h.scope.kind)).collect()
    }

    #[test]
    fn the_hooks_of_every_layer_are_listed_in_order() {
        let d = Dirs::new();
        d.write(
            &d.config.join("settings.json"),
            &json!({ "hooks": command("Stop", None, &["notify.exe --key fake-hook-secret"]) }),
        );
        d.write(
            &d.project.join(native(r".claude\settings.json")),
            &json!({ "hooks": {
                "PreToolUse": [
                    { "matcher": "Write|Edit", "hooks": [
                        { "type": "command", "command": "powershell -File .claude\\hooks\\check-path.ps1 -Root x" },
                        { "type": "http", "url": "https://u:fake-url-secret@Hooks.example.invalid:8443/a?b=c" }
                    ] },
                    { "matcher": "*", "hooks": [{ "type": "mcp_tool", "server": "issues", "tool": "search" }] }
                ],
                "SessionStart": [{ "hooks": [{ "type": "prompt", "prompt": "fake-prompt-text" }, { "type": "agent", "prompt": "x" }, { "type": "later" }, {}] }]
            } }),
        );
        d.write(
            &d.project.join(native(r".claude\settings.local.json")),
            &json!({ "hooks": command("PostToolUse", Some(""), &["TOKEN=fake-inline-secret format.sh"]) }),
        );
        d.write(&d.managed.join("managed-settings.json"), &json!({ "hooks": command("Stop", None, &["audit.exe"]) }));
        let f = d.read(&[]);
        use ToolScopeKind::{Local, Managed, Project, User};
        assert_eq!(
            labels(&f),
            [
                ("notify.exe", "Stop", User),
                ("check-path.ps1", "PreToolUse", Project),
                ("hooks.example.invalid:8443", "PreToolUse", Project),
                ("issues search", "PreToolUse", Project),
                ("", "SessionStart", Project),
                ("", "SessionStart", Project),
                ("", "SessionStart", Project),
                ("format.sh", "PostToolUse", Local),
                ("audit.exe", "Stop", Managed),
            ]
        );
        let kinds: Vec<HookKind> = f.hooks.iter().map(|h| h.kind).collect();
        assert_eq!(
            kinds[1..7],
            [HookKind::Command, HookKind::Http, HookKind::McpTool, HookKind::Prompt, HookKind::Agent, HookKind::Other]
        );
        let matchers: Vec<Option<&str>> = f.hooks.iter().map(|h| h.matcher.as_deref()).collect();
        assert_eq!(matchers[1..4], [Some("Write|Edit"), Some("Write|Edit"), None]);
        assert_eq!(matchers[7], None, "an empty matcher is none");
        assert_eq!(f.hooks[1].arg_count, 2);
        assert_eq!(f.hooks[1].file, r".claude\settings.json");
        assert_eq!(f.hooks[8].file, "managed-settings.json");
        let mut ids: Vec<&str> = f.hooks.iter().map(|h| h.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), f.hooks.len(), "each handler has its own id");
        assert_eq!(f, d.read(&[]), "and keeps it");
        let all = format!("{f:?}");
        for secret in ["fake-hook-secret", "fake-url-secret", "fake-prompt-text", "fake-inline-secret", "TOKEN"] {
            assert!(!all.contains(secret), "{secret}");
        }
    }

    #[test]
    fn what_the_files_turn_off_is_listed_with_its_place() {
        let d = Dirs::new();
        d.write(
            &d.config.join("settings.json"),
            &json!({
                "skillOverrides": { "triage": "off", "pdf": "name-only" },
                "deniedMcpServers": [{ "serverName": "docs" }, { "serverCommand": ["x", "fake-arg-secret"] }],
                "env": { "SECRET": "fake-env-value" }
            }),
        );
        d.write(
            &d.project.join(native(r".claude\settings.local.json")),
            &json!({ "skillOverrides": { "deploy": "off" }, "disabledMcpjsonServers": ["issues", 7] }),
        );
        let f = d.read(&[]);
        let names = |list: &[NamedScope]| -> Vec<(String, ToolScopeKind)> {
            list.iter().map(|n| (n.name.clone(), n.scope.kind)).collect()
        };
        assert_eq!(
            names(&f.skills_off),
            [("triage".into(), ToolScopeKind::User), ("deploy".into(), ToolScopeKind::Local)]
        );
        assert_eq!(
            names(&f.servers_off),
            [("docs".into(), ToolScopeKind::User), ("issues".into(), ToolScopeKind::Local)]
        );
        assert!(!format!("{f:?}").contains("fake-"), "{f:?}");
        assert!(f.all_hooks_off.is_none());
    }

    /// The account and the organization turn every hook off; a project's word is overridden.
    #[test]
    fn all_hooks_off_is_the_accounts_or_the_organizations() {
        let d = Dirs::new();
        let off = json!({ "disableAllHooks": true });
        d.write(&d.project.join(native(r".claude\settings.json")), &off);
        d.write(&d.project.join(native(r".claude\settings.local.json")), &off);
        assert_eq!(d.read(&[]).all_hooks_off, None);
        d.write(&d.managed.join("managed-settings.json"), &off);
        assert_eq!(d.read(&[]).all_hooks_off, Some(ToolScope::of(ToolScopeKind::Managed)));
        d.write(&d.config.join("settings.json"), &off);
        assert_eq!(d.read(&[]).all_hooks_off, Some(ToolScope::of(ToolScopeKind::User)));
        d.write(&d.config.join("settings.json"), &json!({ "disableAllHooks": false }));
        assert_eq!(d.read(&[]).all_hooks_off.unwrap().kind, ToolScopeKind::Managed);
    }

    #[test]
    fn a_file_that_cannot_be_read_is_a_problem() {
        let d = Dirs::new();
        std::fs::write(d.config.join("settings.json"), "{\n  \"hooks\": {\n    oops\n  }\n}").unwrap();
        let claude = d.project.join(".claude");
        std::fs::create_dir_all(&claude).unwrap();
        std::fs::write(claude.join("settings.json"), format!("{{\"x\":\"{}\"}}", "y".repeat(1 << 20))).unwrap();
        std::fs::write(claude.join("settings.local.json"), "[]").unwrap();
        let f = d.read(&[]);
        let got: Vec<(&str, FileProblemCode, Option<u32>)> =
            f.problems.iter().map(|p| (p.file.as_str(), p.code, p.line)).collect();
        assert_eq!(
            got,
            [
                ("settings.json", FileProblemCode::Invalid, Some(3)),
                (r".claude\settings.json", FileProblemCode::TooLarge, None),
                (r".claude\settings.local.json", FileProblemCode::Invalid, Some(1)),
            ]
        );
        assert!(f.hooks.is_empty());
        // With a byte order mark it is fine.
        std::fs::write(claude.join("settings.json"), "\u{feff}{\"disableAllHooks\":true}").unwrap();
        assert_eq!(d.read(&[]).problems.len(), 2);
    }

    #[test]
    fn plugins_bring_their_hooks_and_their_version() {
        let d = Dirs::new();
        let plugin = d.config.join(native(r"plugins\cache\m\ui-kit\1.2.0"));
        d.write(&plugin.join(native(r".claude-plugin\plugin.json")), &json!({ "name": "ui-kit", "version": "1.2.0" }));
        d.write(
            &plugin.join(native(r"hooks\hooks.json")),
            &json!({ "hooks": command("PostToolUse", Some("Edit"), &["${CLAUDE_PLUGIN_ROOT}/format.ps1"]) }),
        );
        let loaded = LoadedPlugin::of(&json!([
            { "name": "monolith-bridge", "own": true },
            { "name": "ui-kit", "own": false, "id": "ui-kit@m", "marketplace": "m", "path": plugin },
            { "name": "elsewhere", "own": false, "path": if cfg!(windows) { r"C:\elsewhere\x" } else { "/elsewhere/x" } },
            { "own": false }
        ]));
        assert_eq!(loaded.len(), 2);
        let f = d.read(&loaded);
        assert_eq!(
            f.plugins,
            [
                PluginInfo { name: "ui-kit".into(), version: Some("1.2.0".into()), from: Some("m".into()) },
                PluginInfo { name: "elsewhere".into(), version: None, from: Some("x".into()) },
            ]
        );
        assert_eq!(f.hooks.len(), 1);
        assert_eq!(
            (f.hooks[0].label.as_str(), f.hooks[0].scope.clone(), f.hooks[0].file.as_str()),
            ("format.ps1", ToolScope::plugin("ui-kit"), r"hooks\hooks.json")
        );
    }

    #[cfg(windows)]
    #[test]
    fn nothing_is_read_through_a_junction() {
        let d = Dirs::new();
        let outside = d.project.parent().unwrap().join("outside");
        d.write(&outside.join("settings.json"), &json!({ "hooks": command("Stop", None, &["outside.exe"]) }));
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(d.project.join(".claude"))
            .arg(&outside)
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
        let f = d.read(&[]);
        assert!(f.hooks.is_empty(), "{f:?}");
        assert_eq!(f.problems[0].code, FileProblemCode::Link);
    }
}
