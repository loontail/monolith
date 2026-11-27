//! Loads `--settings` (file or inline JSON) and every `--plugin-dir`. fake-claude reads no
//! user, project, local or managed settings, so tests stay hermetic, unless
//! `FAKE_CLAUDE_SETTINGS_LAYERS=1`: then the extension keys of the account's `settings.json` and
//! the project's `.claude\settings.json` and `settings.local.json` come first, as the real CLI
//! layers them: `enabledPlugins` and `skillOverrides` per key (the later file wins), the server
//! lists `deniedMcpServers` and `disabledMcpjsonServers` together, and every file's `hooks`.

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use crate::cli::Parsed;
use crate::hooks::HookSet;

#[derive(Debug, Clone)]
pub struct Plugin {
    pub name: String,
    pub root: PathBuf,
    /// `"modules"` from `hooks/hooks.json` (the mod; recorded, not executed).
    pub modules: Vec<String>,
    /// `"version"` of `.claude-plugin/plugin.json`, when it has one (`reload_plugins`).
    pub version: Option<String>,
}

#[derive(Debug, Default)]
pub struct Loaded {
    pub settings: Map<String, Value>,
    pub settings_error: Option<String>,
    pub plugins: Vec<Plugin>,
    pub hooks: HookSet,
    pub warnings: Vec<String>,
}

/// The `--settings` value: inline JSON when it starts with `{`, else a file path.
fn read_settings(arg: &str, cwd: &Path) -> Result<Map<String, Value>, String> {
    let t = arg.trim();
    let text = if t.starts_with('{') {
        t.to_string()
    } else {
        let path = resolve(cwd, t);
        fs::read_to_string(&path).map_err(|e| format!("cannot read settings file {}: {e}", path.display()))?
    };
    if text.len() > 2 * 1024 * 1024 {
        return Err("settings exceed 2 MiB".into());
    }
    match serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')) {
        Ok(Value::Object(m)) => Ok(m),
        Ok(_) => Err("settings are not a JSON object".into()),
        Err(e) => Err(format!("invalid settings JSON: {e}")),
    }
}

fn resolve(cwd: &Path, p: &str) -> PathBuf {
    let path = PathBuf::from(p);
    if path.is_absolute() { path } else { cwd.join(path) }
}

fn is_plugin(dir: &Path) -> bool {
    dir.join(".claude-plugin").join("plugin.json").is_file() || dir.join("hooks").join("hooks.json").is_file()
}

/// `--plugin-dir` takes a plugin directory, or a folder whose children are plugins.
fn plugin_roots(dir: &Path, warnings: &mut Vec<String>) -> Vec<PathBuf> {
    if dir.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) {
        warnings.push(format!("--plugin-dir {}: .zip plugins are not simulated", dir.display()));
        return Vec::new();
    }
    if !dir.is_dir() {
        warnings.push(format!("--plugin-dir {}: not a directory", dir.display()));
        return Vec::new();
    }
    if is_plugin(dir) {
        return vec![dir.to_path_buf()];
    }
    let mut children: Vec<PathBuf> = fs::read_dir(dir)
        .map(|rd| rd.flatten().map(|e| e.path()).filter(|p| is_plugin(p)).collect())
        .unwrap_or_default();
    children.sort();
    if children.is_empty() {
        warnings.push(format!("--plugin-dir {}: no plugin found", dir.display()));
    }
    children
}

fn read_json(path: &Path) -> Result<Value, String> {
    let text = fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| format!("{}: {e}", path.display()))
}

/// `FAKE_CLAUDE_SETTINGS_LAYERS`.
pub const LAYERS_KNOB: crate::knobs::Knob = crate::knobs::knob(
    "FAKE_CLAUDE_SETTINGS_LAYERS",
    "1",
    "none",
    "the account's and the project's settings files' enabledPlugins, skillOverrides, deniedMcpServers, disabledMcpjsonServers and hooks are read under --settings, as the real CLI layers them",
);

/// The extension keys of the settings files, in the CLI's order (with the layers knob), the
/// `--settings` file's over them.
fn layered(cwd: &Path, config_dir: &Path, flag: Map<String, Value>) -> (Map<String, Value>, Vec<Value>) {
    let on = std::env::var(LAYERS_KNOB.name).ok().is_some_and(|v| v.trim() == "1");
    if !on {
        return (flag, Vec::new());
    }
    let files = [
        config_dir.join("settings.json"),
        cwd.join(".claude").join("settings.json"),
        cwd.join(".claude").join("settings.local.json"),
    ];
    let mut out = Map::new();
    let mut hooks = Vec::new();
    let layers = files.iter().filter_map(|f| read_json(f).ok()).filter_map(|v| v.as_object().cloned());
    for layer in layers.chain(std::iter::once(flag.clone())) {
        for key in ["enabledPlugins", "skillOverrides"] {
            if let Some(Value::Object(m)) = layer.get(key) {
                let merged = out.entry(key).or_insert_with(|| Value::Object(Map::new()));
                if let Value::Object(into) = merged {
                    into.extend(m.clone());
                }
            }
        }
        for key in ["deniedMcpServers", "disabledMcpjsonServers"] {
            if let Some(Value::Array(items)) = layer.get(key) {
                let merged = out.entry(key).or_insert_with(|| Value::Array(Vec::new()));
                if let Value::Array(into) = merged {
                    into.extend(items.iter().cloned());
                }
            }
        }
    }
    for layer in files.iter().filter_map(|f| read_json(f).ok()) {
        hooks.extend(layer.get("hooks").cloned());
    }
    let mut settings = flag;
    settings.extend(out);
    (settings, hooks)
}

pub fn load(p: &Parsed, cwd: &Path, config_dir: &Path) -> Loaded {
    let mut out = Loaded::default();
    if let Some(arg) = p.value("settings") {
        match read_settings(arg, cwd) {
            Ok(m) => out.settings = m,
            Err(e) => out.settings_error = Some(e),
        }
    }
    let (settings, file_hooks) = layered(cwd, config_dir, std::mem::take(&mut out.settings));
    out.settings = settings;
    for h in &file_hooks {
        out.hooks.add(h, "settings", None, None, &mut out.warnings);
    }
    if let Some(h) = out.settings.get("hooks").cloned() {
        out.hooks.add(&h, "settings", None, None, &mut out.warnings);
    }
    for dir in p.values("plugin-dir") {
        for root in plugin_roots(&resolve(cwd, dir), &mut out.warnings) {
            let manifest = root.join(".claude-plugin").join("plugin.json");
            let manifest = read_json(&manifest).ok();
            let field =
                |key: &str| manifest.as_ref().and_then(|m| m.get(key)).and_then(Value::as_str).map(str::to_string);
            let name = field("name")
                .unwrap_or_else(|| root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
            let version = field("version");
            let data_name: String =
                name.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect();
            let data = config_dir.join("plugins").join("data").join(format!("{data_name}-inline"));
            let mut modules = Vec::new();
            let hooks_json = root.join("hooks").join("hooks.json");
            if hooks_json.is_file() {
                match read_json(&hooks_json) {
                    Ok(v) => {
                        modules = v
                            .get("modules")
                            .and_then(Value::as_array)
                            .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
                            .unwrap_or_default();
                        match v.get("hooks") {
                            Some(h) => {
                                out.hooks.add(h, &format!("plugin:{name}"), Some(&root), Some(&data), &mut out.warnings)
                            }
                            None => out.warnings.push(format!(
                                "{}: no top-level \"hooks\" object; its hooks were ignored",
                                hooks_json.display()
                            )),
                        }
                    }
                    Err(e) => out.warnings.push(format!("invalid hooks.json: {e}")),
                }
            }
            for m in &modules {
                // `modules` paths are relative to hooks/hooks.json (B2 HOOK-57).
                if !root.join("hooks").join(m).is_file() {
                    out.warnings.push(format!("plugin {name}: module {m} not found next to hooks/hooks.json"));
                }
            }
            out.plugins.push(Plugin { name, root, modules, version });
        }
    }
    out
}

/// A list-of-strings setting, when defined.
pub fn string_list(settings: &Map<String, Value>, key: &str) -> Option<Vec<String>> {
    settings
        .get(key)
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
}
