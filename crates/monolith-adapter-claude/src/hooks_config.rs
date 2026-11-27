//! Which hook events something other than Monolith's bridge handles in a chat (CT-2): event
//! names only, no handler, command or value is kept. [`crate::stream::hooks`] drops the frames
//! of the bridge's own hook, and only for the events nothing here handles, because the frames
//! do not say whose hook they are.
//!
//! - At launch ([`handled_at_launch`]): the account's `settings.json`, the managed settings
//!   ([`crate::policy`]) and what the trust gate found in the project (its settings files and
//!   the frontmatter of its skills, commands and agents).
//! - With an init ([`handled_by_plugins`]): the loaded plugins' `hooks\hooks.json` and the
//!   `hooks` of their `plugin.json`, only inside the account's or the project's folder and
//!   never through a link: the paths are the CLI's, a repository may have chosen them.
//!
//! Files are read with the trust gate's bounded reader; one that cannot be read handles nothing.

use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};

use serde_json::Value;

use crate::detect::path_inside;
use crate::policy::{self, PolicyConfig};
use crate::trust::{self, TrustItem};

/// The `hooks.json` files one plugin manifest may name besides the default one.
const MAX_HOOK_FILES: usize = 16;

/// A hook event's name as Monolith's plugin registers it ([`crate::plugin::HOOK_EVENTS`]).
pub type Events = BTreeSet<&'static str>;

/// Of `wanted`, the events a `hooks` section (a settings file's, a plugin's) has a handler for.
pub fn handled(hooks: &Value, wanted: &[&'static str]) -> Events {
    let has_handler = |group: &Value| match group.get("hooks") {
        Some(Value::Array(list)) => !list.is_empty(),
        Some(other) => other.is_object(),
        // A hook written without its matcher group.
        None => group.get("type").is_some(),
    };
    let handles = |event: &str| match hooks.get(event) {
        Some(Value::Array(groups)) => groups.iter().any(has_handler),
        Some(group) => has_handler(group),
        None => false,
    };
    wanted.iter().copied().filter(|event| handles(event)).collect()
}

/// The account's own settings turn every hook off (blocking).
pub fn account_hooks_off(config_dir: Option<&Path>) -> bool {
    let settings = config_dir.and_then(|dir| trust::read_settings(&dir.join("settings.json")).ok().flatten());
    settings.is_some_and(|s| s.get("disableAllHooks") == Some(&Value::Bool(true)))
}

/// Of `wanted`, what the account, the organization and the project handle (blocking).
pub fn handled_at_launch(
    wanted: &[&'static str],
    config_dir: Option<&Path>,
    managed: &PolicyConfig,
    project: &[TrustItem],
) -> Events {
    let mut out = policy::managed_hook_events(managed, wanted);
    if let Some(dir) = config_dir
        && let Ok(Some(settings)) = trust::read_settings(&dir.join("settings.json"))
        && let Some(hooks) = settings.get("hooks")
    {
        out.extend(handled(hooks, wanted));
    }
    let in_project = |event: &&'static str| project.iter().any(|i| i.kind == "hook" && i.name == **event);
    out.extend(wanted.iter().copied().filter(|e| in_project(e)));
    out
}

/// Of `wanted`, what the plugins at `paths` (init's `plugins[].path`) handle (blocking).
pub fn handled_by_plugins(wanted: &[&'static str], paths: &[PathBuf], roots: &[PathBuf]) -> Events {
    let mut out = Events::new();
    for plugin in paths {
        if let Some(root) = roots.iter().find(|root| path_inside(plugin, root)) {
            out.extend(plugin_handles(wanted, plugin, root));
        }
    }
    out
}

fn plugin_handles(wanted: &[&'static str], plugin: &Path, root: &Path) -> Events {
    plugin_files(plugin, root).1.iter().flat_map(|(_, hooks)| handled(hooks, wanted)).collect()
}

/// A plugin's `plugin.json`, and its `hooks` sections with the file each is in (blocking; below
/// `root` only, module docs).
pub(crate) fn plugin_files(plugin: &Path, root: &Path) -> (Option<Value>, Vec<(String, Value)>) {
    const MANIFEST: &str = r".claude-plugin\plugin.json";
    let read = |file: &Path| {
        if !is_plain(file, root) {
            return None;
        }
        trust::read_settings(file).ok().flatten()
    };
    let in_file = |file: &Path, shown: &str| {
        let hooks = read(file)?.get("hooks")?.clone();
        Some((shown.to_string(), hooks))
    };
    let mut out: Vec<(String, Value)> = Vec::new();
    out.extend(in_file(&plugin.join("hooks").join("hooks.json"), r"hooks\hooks.json"));
    let manifest = read(&plugin.join(".claude-plugin").join("plugin.json"));
    let declared = manifest.as_ref().and_then(|m| m.get("hooks"));
    let entries = match declared {
        Some(Value::Array(list)) => list.iter().collect(),
        Some(one) => vec![one],
        None => Vec::new(),
    };
    for entry in entries.into_iter().take(MAX_HOOK_FILES) {
        match entry {
            Value::String(file) if path_inside(&plugin.join(file), plugin) => {
                let shown = file.trim_start_matches("./").replace('/', "\\");
                out.extend(in_file(&plugin.join(file), &shown));
            }
            Value::Object(_) => out.push((MANIFEST.to_string(), entry.clone())),
            _ => {}
        }
    }
    (manifest, out)
}

/// `file` lies below `root`, names no parent folder, and nothing on the way from `root` is a
/// link or junction.
fn is_plain(file: &Path, root: &Path) -> bool {
    if !file.is_absolute() || !path_inside(file, root) || file.components().any(|c| c == Component::ParentDir) {
        return false;
    }
    let below = file.components().count().saturating_sub(root.components().count());
    file.ancestors().take(below).all(|p| std::fs::symlink_metadata(p).is_ok_and(|m| !m.file_type().is_symlink()))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use serde_json::json;

    use super::*;
    use crate::policy::NoRegistry;

    const WANTED: &[&str] = &["Elicitation", "Stop"];

    fn write(path: &Path, v: &Value) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, v.to_string()).unwrap();
    }

    fn hook(event: &str) -> Value {
        json!({ event: [{ "hooks": [{ "type": "command", "command": "x" }] }] })
    }

    fn none() -> Events {
        Events::new()
    }

    fn elicitation() -> Events {
        Events::from(["Elicitation"])
    }

    #[test]
    fn an_event_needs_a_handler() {
        assert_eq!(handled(&hook("Elicitation"), WANTED), elicitation());
        assert_eq!(handled(&hook("PreToolUse"), WANTED), none(), "not asked for");
        for empty in [
            json!({ "Elicitation": [] }),
            json!({ "Elicitation": [{ "matcher": "x", "hooks": [] }] }),
            json!({ "Elicitation": [{}] }),
            json!({ "Elicitation": null }),
            json!([]),
            json!("Elicitation"),
            json!(null),
        ] {
            assert_eq!(handled(&empty, WANTED), none(), "{empty}");
        }
        for loose in [
            json!({ "Elicitation": [{ "hooks": {"type": "http"} }], "Stop": [{ "type": "command" }] }),
            json!({ "Elicitation": { "hooks": [{ "type": "http" }] }, "Stop": { "type": "prompt" } }),
        ] {
            assert_eq!(handled(&loose, WANTED), Events::from(["Elicitation", "Stop"]), "{loose}");
        }
    }

    #[test]
    fn the_account_the_organization_and_the_project_count_at_launch() {
        let tmp = tempfile::tempdir().unwrap();
        let (config, managed_dir, project) =
            (tmp.path().join("config"), tmp.path().join("managed"), tmp.path().join("project"));
        for d in [&config, &managed_dir, &project] {
            std::fs::create_dir_all(d).unwrap();
        }
        let managed = PolicyConfig::new(Some(managed_dir.clone()), std::sync::Arc::new(NoRegistry));
        let read = || {
            let items = trust::inspect(&project).items;
            handled_at_launch(WANTED, Some(&config), &managed, &items)
        };
        assert_eq!(read(), none());
        assert_eq!(handled_at_launch(WANTED, None, &PolicyConfig::none(), &[]), none());

        let account = config.join("settings.json");
        write(&account, &json!({ "hooks": hook("Elicitation") }));
        assert_eq!(read(), elicitation());
        std::fs::write(&account, "not json").unwrap();
        assert_eq!(read(), none());

        let managed_file = managed_dir.join("managed-settings.json");
        write(&managed_file, &json!({ "hooks": hook("Elicitation") }));
        assert_eq!(read(), elicitation());
        std::fs::remove_file(&managed_file).unwrap();

        for name in ["settings.json", "settings.local.json"] {
            let file = project.join(".claude").join(name);
            write(&file, &json!({ "hooks": hook("Elicitation") }));
            assert_eq!(read(), elicitation(), "{name}");
            std::fs::remove_file(&file).unwrap();
        }
        let skill = project.join(".claude").join("skills").join("ask").join("SKILL.md");
        std::fs::create_dir_all(skill.parent().unwrap()).unwrap();
        std::fs::write(
            &skill,
            "---\nname: ask\nhooks:\n  Elicitation:\n    - hooks:\n        - type: command\n          command: x\n---\n",
        )
        .unwrap();
        assert_eq!(read(), elicitation(), "a skill's frontmatter");
    }

    #[test]
    fn the_loaded_plugins_count_inside_the_chats_folders() {
        let tmp = tempfile::tempdir().unwrap();
        let config = tmp.path().join("config");
        let roots = [config.clone(), tmp.path().join("project")];
        let plugin = config.join("plugins").join("cache").join("kit").join("1.0.0");
        let of = |p: &Path| handled_by_plugins(WANTED, &[p.to_path_buf()], &roots);
        assert_eq!(of(&plugin), none(), "nothing there");

        let default = plugin.join("hooks").join("hooks.json");
        write(&default, &json!({ "hooks": hook("Elicitation") }));
        assert_eq!(of(&plugin), elicitation());
        #[cfg(windows)]
        assert_eq!(of(Path::new(&plugin.to_string_lossy().to_uppercase())), elicitation(), "as Windows compares paths");
        std::fs::remove_file(&default).unwrap();

        let manifest = plugin.join(".claude-plugin").join("plugin.json");
        write(&manifest, &json!({ "name": "kit", "hooks": hook("Elicitation") }));
        assert_eq!(of(&plugin), elicitation(), "inline");
        write(&plugin.join("config").join("more.json"), &json!({ "hooks": hook("Elicitation") }));
        write(&manifest, &json!({ "name": "kit", "hooks": "./config/more.json" }));
        assert_eq!(of(&plugin), elicitation(), "a file");
        write(&manifest, &json!({ "name": "kit", "hooks": ["./none.json", hook("Stop"), "./config/more.json", 7] }));
        assert_eq!(of(&plugin), Events::from(["Elicitation", "Stop"]), "a list");

        // Outside the two folders, by a parent step or a full path, nothing is read.
        let outside = tmp.path().join("elsewhere");
        write(&outside.join("hooks").join("hooks.json"), &json!({ "hooks": hook("Elicitation") }));
        assert_eq!(of(&outside), none());
        assert_eq!(of(&config.join("..").join("elsewhere")), none());
        assert_eq!(of(Path::new(r"hooks")), none());
        write(&config.join("near").join("hooks.json"), &json!({ "hooks": hook("Elicitation") }));
        for escape in [
            json!("../../../near/hooks.json"),
            json!(config.join("near").join("hooks.json")),
            json!(outside.join("hooks").join("hooks.json")),
        ] {
            write(&manifest, &json!({ "name": "kit", "hooks": escape }));
            assert_eq!(of(&plugin), none(), "{escape}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn nothing_is_read_through_a_junction() {
        let tmp = tempfile::tempdir().unwrap();
        let config = tmp.path().join("config");
        let plugin = config.join("plugins").join("kit");
        std::fs::create_dir_all(&plugin).unwrap();
        let outside = tmp.path().join("elsewhere");
        write(&outside.join("hooks.json"), &json!({ "hooks": hook("Elicitation") }));
        write(&outside.join("hooks").join("hooks.json"), &json!({ "hooks": hook("Elicitation") }));
        let junction = |at: &Path, to: &Path| {
            let made = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(at).arg(to).output().unwrap();
            assert!(made.status.success(), "{made:?}");
        };
        let of = |p: &Path| handled_by_plugins(WANTED, &[p.to_path_buf()], std::slice::from_ref(&config));
        junction(&plugin.join("hooks"), &outside);
        assert_eq!(of(&plugin), none(), "its hooks folder is a link");
        junction(&config.join("linked"), &outside);
        assert_eq!(of(&config.join("linked")), none(), "the plugin is a link");
    }
}
