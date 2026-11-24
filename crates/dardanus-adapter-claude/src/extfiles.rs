//! The part of an account's extension inventory that Dardanus reads itself, when the view
//! opens (W4-06; extensions research §3.2): the non-credential extension folders and the
//! extension keys of the settings files. No process starts, nothing is written and nothing
//! is fetched.
//!
//! - **Folders.** `<config>\{skills,agents,commands,output-styles,workflows}` (with
//!   `skills\synced`, the account's own synced skills) and the same folders in `.claude` of
//!   the project and of each parent up to the repository root (the trust gate's
//!   [`crate::trust`] layers). Frontmatter is read with the trust gate's bounded parser.
//! - **Settings.** The account's `settings.json` and the project's `.claude\settings.json`
//!   and `settings.local.json`: the extension keys only ([`SWITCH_FLAGS`] and the maps below),
//!   and per event how many hook commands a file declares (the program's name, no arguments).
//! - **Never** `.claude.json`, `.credentials.json` or another brief §3.2 name (the trust
//!   gate's `protected` check), a plugin's internal files, or anything behind a link: a
//!   linked entry is listed with the flag `link` and not opened.
//! - Every walk and file is bounded; text is cleaned like CLI text.

use std::path::{Path, PathBuf};

use dardanus_core::Timestamp;
use dardanus_core::extensions::is_plugin_id;
use dardanus_core::library::{ExtensionFile, HookGroup, LibraryFiles, SettingSwitch, is_marketplace_name};
use serde_json::{Map, Value};

use crate::extcli::{MAX_DESCRIPTION, clean_line};
use crate::trust::{self, frontmatter};

/// Files listed per folder kind and root.
pub const MAX_FILES: usize = 500;
/// Depth of the recursive folders (agents, commands, workflows).
const MAX_DEPTH: usize = 6;
/// Folders one walk visits.
const MAX_DIRS: usize = 500;
/// Files larger than this are listed, not parsed.
const MAX_BYTES: u64 = 1 << 20;

/// Boolean extension switches of a settings file.
pub const SWITCH_FLAGS: &[&str] = &[
    "syncClaudeAiSkills",
    "syncClaudeAiPlugins",
    "disableBundledSkills",
    "disableClaudeAiConnectors",
    "enableAllProjectMcpServers",
];

struct Reader {
    out: LibraryFiles,
}

/// What an entry is, without following a link.
fn kind_of(path: &Path) -> Option<(bool, bool)> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    #[cfg(windows)]
    let link = {
        use std::os::windows::fs::MetadataExt;
        // FILE_ATTRIBUTE_REPARSE_POINT: symbolic links, junctions and other mount points.
        meta.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let link = meta.file_type().is_symlink();
    Some((meta.is_dir(), link))
}

/// Sorted entries of a folder, without protected names; `None` when it is not a plain folder.
fn entries(dir: &Path) -> Option<Vec<(String, PathBuf)>> {
    let mut out: Vec<(String, PathBuf)> = std::fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .map(|e| (e.file_name().to_string_lossy().into_owned(), e.path()))
        .filter(|(n, _)| !trust::is_protected_name(n))
        .collect();
    out.sort();
    Some(out)
}

fn flag_list(m: &Map<String, Value>, body: &str) -> Vec<String> {
    let has = |k: &str| m.get(k).is_some_and(|v| !matches!(v, Value::Null) && v != &Value::Bool(false));
    let mut flags = Vec::new();
    for (key, flag) in [
        ("allowed-tools", "allowedTools"),
        ("hooks", "hooks"),
        ("mcpServers", "mcpServers"),
        ("permissionMode", "permissionMode"),
        ("disable-model-invocation", "modelInvocationOff"),
    ] {
        if has(key) {
            flags.push(flag.to_string());
        }
    }
    if m.get("context").and_then(Value::as_str) == Some("fork") {
        flags.push("contextFork".into());
    }
    if !frontmatter::injected_commands(body).is_empty() {
        flags.push("injected".into());
    }
    flags
}

impl Reader {
    fn push(&mut self, file: ExtensionFile) {
        let same = self.out.files.iter().filter(|f| f.kind == file.kind && f.source == file.source).count();
        if same >= MAX_FILES {
            self.out.truncated = true;
        } else {
            self.out.files.push(file);
        }
    }

    /// One extension file: its name, its frontmatter's description and flags.
    fn file(&mut self, kind: &str, name: &str, source: &str, rel: String, path: &Path, linked: bool) {
        let mut file = ExtensionFile {
            kind: kind.into(),
            name: clean_line(name, 128),
            source: source.into(),
            description: None,
            flags: Vec::new(),
            path: clean_line(&rel, 400),
        };
        if linked {
            file.flags.push("link".into());
            return self.push(file);
        }
        match std::fs::metadata(path) {
            Ok(m) if m.is_file() && m.len() <= MAX_BYTES => {}
            Ok(m) if m.is_file() => {
                file.flags.push("tooLarge".into());
                return self.push(file);
            }
            _ => return,
        }
        let Ok(bytes) = std::fs::read(path) else {
            self.out.unreadable.push(clean_line(&rel, 400));
            return;
        };
        if rel.to_ascii_lowercase().ends_with(".md") {
            let text = String::from_utf8_lossy(&bytes);
            match frontmatter::split(&text) {
                (frontmatter::Frontmatter::Parsed(m), body) => {
                    file.description = m
                        .get("description")
                        .and_then(Value::as_str)
                        .map(|d| clean_line(d, MAX_DESCRIPTION))
                        .filter(|d| !d.is_empty());
                    file.flags = flag_list(&m, body);
                }
                (frontmatter::Frontmatter::Absent, body) => file.flags = flag_list(&Map::new(), body),
                _ => file.flags.push("badHeader".into()),
            }
        }
        self.push(file);
    }

    /// `skills\<name>\SKILL.md`; `skills\synced\<name>` are the account's.
    fn skills(&mut self, dir: &Path, rel: &str, source: &str) {
        if kind_of(dir).is_some_and(|(_, link)| link) {
            self.out.unreadable.push(format!("{rel} (link)"));
            return;
        }
        let Some(list) = entries(dir) else { return };
        for (name, path) in list {
            let Some((is_dir, link)) = kind_of(&path) else { continue };
            if source == "personal" && name.eq_ignore_ascii_case("synced") && is_dir && !link {
                self.skills(&path, &format!(r"{rel}\{name}"), "synced");
                continue;
            }
            let rel = format!(r"{rel}\{name}\SKILL.md");
            if link {
                self.file("skill", &name, source, rel, &path, true);
                continue;
            }
            if !is_dir {
                continue;
            }
            let md = path.join("SKILL.md");
            match kind_of(&md) {
                Some((false, link)) => self.file("skill", &name, source, rel, &md, link),
                _ => continue,
            }
        }
    }

    /// The files of a recursive folder (`agents`, `commands`, `workflows`) or a flat one
    /// (`output-styles`).
    fn folder(&mut self, kind: &str, dir: &Path, rel: &str, source: &str, want: fn(&str) -> bool) {
        if kind_of(dir).is_some_and(|(_, link)| link) {
            self.out.unreadable.push(format!("{rel} (link)"));
            return;
        }
        let mut queue = vec![(dir.to_path_buf(), rel.to_string(), String::new(), 0usize)];
        let mut visited = 0usize;
        while let Some((dir, rel, prefix, depth)) = queue.pop() {
            visited += 1;
            if visited > MAX_DIRS {
                self.out.truncated = true;
                break;
            }
            let Some(list) = entries(&dir) else { continue };
            for (name, path) in list {
                let Some((is_dir, link)) = kind_of(&path) else { continue };
                let child = format!(r"{rel}\{name}");
                if is_dir && !link {
                    if depth < MAX_DEPTH {
                        queue.push((path, child, format!("{prefix}{name}:"), depth + 1));
                    } else {
                        self.out.truncated = true;
                    }
                    continue;
                }
                if !want(&name) {
                    continue;
                }
                let stem = name.rsplit_once('.').map_or(name.as_str(), |(s, _)| s);
                self.file(kind, &format!("{prefix}{stem}"), source, child, &path, link);
            }
        }
    }

    /// The five extension folders under `root` (a config folder or a `.claude` folder).
    fn extensions(&mut self, root: &Path, rel: &str, source: &str) {
        let at = |sub: &str| (root.join(sub), if rel.is_empty() { sub.to_string() } else { format!(r"{rel}\{sub}") });
        let (dir, r) = at("skills");
        self.skills(&dir, &r, source);
        let md: fn(&str) -> bool = |n| n.to_ascii_lowercase().ends_with(".md");
        let code: fn(&str) -> bool = |n| {
            let n = n.to_ascii_lowercase();
            [".md", ".js", ".mjs", ".ts"].iter().any(|e| n.ends_with(e))
        };
        for (sub, kind, want) in [
            ("agents", "agent", md),
            ("commands", "command", md),
            ("output-styles", "outputStyle", md),
            ("workflows", "workflow", code),
        ] {
            let (dir, r) = at(sub);
            self.folder(kind, &dir, &r, source, want);
        }
    }

    fn switch(&mut self, scope: &str, key: &str, name: Option<&str>, value: String) {
        if self.out.switches.len() >= 2 * MAX_FILES {
            self.out.truncated = true;
            return;
        }
        self.out.switches.push(SettingSwitch {
            scope: scope.into(),
            key: key.into(),
            name: name.map(|n| clean_line(n, 200)),
            value,
        });
    }

    /// The extension keys and hooks of one settings file.
    fn settings(&mut self, path: &Path, scope: &str, shown: &str) {
        let v = match trust::read_settings(path) {
            Ok(Some(Value::Object(m))) => m,
            Ok(None) => return,
            Ok(Some(_)) | Err(()) => {
                self.out.unreadable.push(shown.to_string());
                return;
            }
        };
        if let Some(m) = v.get("enabledPlugins").and_then(Value::as_object) {
            for (id, on) in m.iter().filter(|(id, _)| is_plugin_id(id)) {
                if let Some(on) = on.as_bool() {
                    self.switch(scope, "enabledPlugins", Some(id), on.to_string());
                }
            }
        }
        if let Some(m) = v.get("skillOverrides").and_then(Value::as_object) {
            for (name, state) in m {
                if let Some(state) = state.as_str() {
                    self.switch(scope, "skillOverrides", Some(name), clean_line(state, 32));
                }
            }
        }
        if let Some(style) = v.get("outputStyle").and_then(Value::as_str) {
            self.switch(scope, "outputStyle", None, clean_line(style, 100));
        }
        if let Some(m) = v.get("extraKnownMarketplaces").and_then(Value::as_object) {
            // The source is not kept (its URL may hold credentials): the name and the flag only.
            for (name, spec) in m.iter().filter(|(n, _)| is_marketplace_name(n)) {
                let auto = spec.get("autoUpdate").and_then(Value::as_bool);
                let value = auto.map_or_else(|| "autoUpdate:unset".to_string(), |b| format!("autoUpdate:{b}"));
                self.switch(scope, "extraKnownMarketplaces", Some(name), value);
            }
        }
        for key in ["disabledMcpjsonServers", "enabledMcpjsonServers"] {
            for name in v.get(key).and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str) {
                self.switch(scope, key, Some(name), "true".into());
            }
        }
        for entry in v.get("deniedMcpServers").and_then(Value::as_array).into_iter().flatten() {
            // Entries by command or URL keep no text: they can hold arguments.
            match entry.get("serverName").and_then(Value::as_str) {
                Some(name) => self.switch(scope, "deniedMcpServers", Some(name), "true".into()),
                None => self.switch(scope, "deniedMcpServers", None, "true".into()),
            }
        }
        for key in SWITCH_FLAGS {
            if let Some(on) = v.get(*key).and_then(Value::as_bool) {
                self.switch(scope, key, None, on.to_string());
            }
        }
        for (event, groups) in v.get("hooks").and_then(Value::as_object).into_iter().flatten() {
            let commands: Vec<&Value> = groups
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|g| g.get("hooks").and_then(Value::as_array))
                .flatten()
                .collect();
            if commands.is_empty() {
                continue;
            }
            let program =
                commands.first().and_then(|h| h.get("command").and_then(Value::as_str)).and_then(program_name);
            self.out.hooks.push(HookGroup {
                scope: scope.into(),
                event: clean_line(event, 64),
                count: u32::try_from(commands.len()).unwrap_or(u32::MAX),
                program,
            });
        }
    }
}

/// The program's own name in a hook command line: no path, no arguments (which can hold
/// secrets). A word that assigns a variable (`TOKEN=x run`) gives nothing.
fn program_name(command: &str) -> Option<String> {
    let c = command.trim_start();
    let first = if let Some(rest) = c.strip_prefix('"') {
        rest.split('"').next().unwrap_or("")
    } else {
        c.split_whitespace().next().unwrap_or("")
    };
    if first.contains('=') {
        return None;
    }
    let name = first.rsplit(['\\', '/']).next().unwrap_or(first);
    let name = clean_line(name, 64);
    (!name.is_empty()).then_some(name)
}

/// Reads the inventory's files (blocking): the account's config folder, and the project
/// folder with its parents. `home` bounds the parents outside a repository.
pub fn read(config_dir: Option<&Path>, project: Option<&Path>, home: Option<&Path>, at: Timestamp) -> LibraryFiles {
    let mut r = Reader {
        out: LibraryFiles {
            at,
            files: Vec::new(),
            hooks: Vec::new(),
            switches: Vec::new(),
            unreadable: Vec::new(),
            truncated: false,
        },
    };
    if let Some(config) = config_dir {
        r.extensions(config, "", "personal");
        r.settings(&config.join("settings.json"), "user", "settings.json");
    }
    if let Some(project) = project {
        for (dir, rel) in trust::project_layers(project, home) {
            let claude = dir.join(".claude");
            // The user's own ~/.claude reached as a parent is the account's, not a project's.
            if config_dir.is_some_and(|c| same_dir(c, &claude)) {
                continue;
            }
            if kind_of(&claude).is_some_and(|(_, link)| link) {
                r.out.unreadable.push(format!(r"{rel}.claude (link)"));
                continue;
            }
            let source = if rel.is_empty() { "project" } else { "parent" };
            r.extensions(&claude, &format!(r"{rel}.claude"), source);
        }
        let claude = project.join(".claude");
        r.settings(&claude.join("settings.json"), "project", r".claude\settings.json");
        r.settings(&claude.join("settings.local.json"), "local", r".claude\settings.local.json");
    }
    r.out
}

fn same_dir(a: &Path, b: &Path) -> bool {
    a.as_os_str()
        .to_string_lossy()
        .trim_end_matches('\\')
        .eq_ignore_ascii_case(b.as_os_str().to_string_lossy().trim_end_matches('\\'))
}

/// Each marketplace's `autoUpdate` as the settings files say, the strongest scope last
/// (local over project over user): what [`crate::extcli::parse_marketplaces`] takes.
pub fn auto_update(files: &LibraryFiles) -> std::collections::BTreeMap<String, bool> {
    let mut out = std::collections::BTreeMap::new();
    for scope in ["user", "project", "local"] {
        for s in files.switches.iter().filter(|s| s.scope == scope && s.key == "extraKnownMarketplaces") {
            if let (Some(name), Some(on)) = (&s.name, s.value.strip_prefix("autoUpdate:").and_then(|v| v.parse().ok()))
            {
                out.insert(name.clone(), on);
            }
        }
    }
    out
}

impl crate::adapter::ClaudeAdapter {
    /// The inventory's files for `profile` and a project folder (blocking; module docs).
    pub fn ext_files(&self, profile: &dardanus_core::Profile, project: Option<&Path>) -> LibraryFiles {
        let config = self.account_config_dir(profile);
        let home = self.user_profile_dir();
        read(config.as_deref(), project, home.as_deref(), crate::session::now())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn find<'a>(f: &'a LibraryFiles, kind: &str, name: &str) -> &'a ExtensionFile {
        f.files
            .iter()
            .find(|x| x.kind == kind && x.name == name)
            .unwrap_or_else(|| panic!("{kind} {name}: {:?}", f.files))
    }

    #[test]
    fn reads_the_account_and_the_project_up_to_the_repository() {
        let tmp = tempfile::tempdir().unwrap();
        let config = tmp.path().join("config");
        let repo = tmp.path().join("repo");
        let project = repo.join("packages").join("app");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::create_dir_all(&project).unwrap();
        write(
            &config.join(r"skills\triage\SKILL.md"),
            "---\ndescription: \"Sorts \\e[31missues\"\nallowed-tools: Bash\nhooks: {}\ncontext: fork\n---\nRun !`git status`\n",
        );
        write(&config.join(r"skills\synced\pdf\SKILL.md"), "---\ndescription: Reads PDFs\n---\n");
        write(&config.join(r"agents\review\deep.md"), "---\ndescription: Deep\npermissionMode: plan\n---\n");
        write(&config.join(r"commands\ship.md"), "no frontmatter");
        write(&config.join(r"output-styles\Terse.md"), "---\ndescription: short\n---\n");
        write(&config.join(r"workflows\nightly.js"), "export default {}");
        write(&project.join(r".claude\skills\local\SKILL.md"), "---\ndescription: mine\n---\n");
        write(&repo.join(r".claude\agents\shared.md"), "---\ndescription: ours\nmcpServers: [x]\n---\n");
        let f = read(Some(&config), Some(&project), None, Timestamp(7));
        let triage = find(&f, "skill", "triage");
        assert_eq!((triage.source.as_str(), triage.path.as_str()), ("personal", r"skills\triage\SKILL.md"));
        assert!(!triage.description.as_deref().unwrap().contains('\u{1b}'), "{triage:?}");
        assert_eq!(triage.flags, ["allowedTools", "hooks", "contextFork", "injected"]);
        assert_eq!(find(&f, "skill", "pdf").source, "synced");
        assert_eq!(find(&f, "agent", "review:deep").flags, ["permissionMode"]);
        assert_eq!(find(&f, "command", "ship").description, None);
        assert_eq!(find(&f, "outputStyle", "Terse").source, "personal");
        assert_eq!(find(&f, "workflow", "nightly").path, r"workflows\nightly.js");
        assert_eq!(find(&f, "skill", "local").source, "project");
        let shared = find(&f, "agent", "shared");
        assert_eq!((shared.source.as_str(), shared.path.as_str()), ("parent", r"..\..\.claude\agents\shared.md"));
        assert_eq!(shared.flags, ["mcpServers"]);
        assert!(!f.truncated && f.unreadable.is_empty(), "{f:?}");
    }

    /// C2: credential and account files are never listed, opened or read, and no value of
    /// an env, a URL or a command line is kept.
    #[test]
    fn credentials_and_values_are_never_read_or_kept() {
        let tmp = tempfile::tempdir().unwrap();
        let config = tmp.path().join("config");
        for name in [".credentials.json", ".claude.json", ".config.json"] {
            write(&config.join(name), r#"{"token":"fake-credential-value"}"#);
            // Also planted where a walk would reach them.
            write(&config.join("agents").join(name), r#"{"token":"fake-credential-value"}"#);
            write(&config.join("skills").join(name), r#"{"token":"fake-credential-value"}"#);
        }
        write(
            &config.join("settings.json"),
            r#"{
              "enabledPlugins": { "ship@market": true, "bad id": true, "lint@market": false },
              "skillOverrides": { "triage": "off" },
              "outputStyle": "Terse",
              "syncClaudeAiSkills": false,
              "env": { "SECRET": "fake-env-value" },
              "extraKnownMarketplaces": {
                "acme": { "source": { "source": "git", "url": "https://u:fake-url-secret@x.invalid/a.git" }, "autoUpdate": true },
                "plain": { "source": { "source": "github", "repo": "a/b" } }
              },
              "deniedMcpServers": [{ "serverName": "docs" }, { "serverCommand": ["x", "--token", "fake-arg-secret"] }],
              "disabledMcpjsonServers": ["issues"],
              "hooks": { "Stop": [{ "hooks": [
                { "type": "command", "command": "\"C:\\tools\\notify.exe\" --key fake-hook-secret" },
                { "type": "command", "command": "other" } ] }],
                "PreToolUse": [{ "hooks": [{ "type": "command", "command": "TOKEN=fake-inline-secret run" }] }] }
            }"#,
        );
        let f = read(Some(&config), None, None, Timestamp(1));
        let all = format!("{f:?}");
        for secret in [
            "fake-credential-value",
            "fake-env-value",
            "fake-url-secret",
            "fake-arg-secret",
            "fake-hook-secret",
            "fake-inline-secret",
        ] {
            assert!(!all.contains(secret), "{secret} in {all}");
        }
        assert!(!all.contains(".credentials") && !all.contains(".claude.json"), "{all}");
        let get = |key: &str| -> Vec<(Option<&str>, &str)> {
            f.switches.iter().filter(|s| s.key == key).map(|s| (s.name.as_deref(), s.value.as_str())).collect()
        };
        assert_eq!(get("enabledPlugins"), [(Some("lint@market"), "false"), (Some("ship@market"), "true")]);
        assert_eq!(get("skillOverrides"), [(Some("triage"), "off")]);
        assert_eq!(get("syncClaudeAiSkills"), [(None, "false")]);
        assert_eq!(get("deniedMcpServers"), [(Some("docs"), "true"), (None, "true")]);
        assert_eq!(
            get("extraKnownMarketplaces"),
            [(Some("acme"), "autoUpdate:true"), (Some("plain"), "autoUpdate:unset")]
        );
        assert_eq!(auto_update(&f), [("acme".to_string(), true)].into());
        let stop = f.hooks.iter().find(|h| h.event == "Stop").unwrap();
        assert_eq!((stop.count, stop.program.as_deref(), stop.scope.as_str()), (2, Some("notify.exe"), "user"));
        assert_eq!(f.hooks.iter().find(|h| h.event == "PreToolUse").unwrap().program, None);
    }

    #[test]
    fn unreadable_settings_are_named_and_absent_folders_are_empty() {
        let tmp = tempfile::tempdir().unwrap();
        let config = tmp.path().join("config");
        write(&config.join("settings.json"), "not json");
        let f = read(Some(&config), None, None, Timestamp(1));
        assert_eq!(f.unreadable, ["settings.json"]);
        assert!(f.files.is_empty() && f.switches.is_empty());
        let none = read(Some(&tmp.path().join("gone")), Some(&tmp.path().join("gone2")), None, Timestamp(1));
        assert!(none.files.is_empty() && none.unreadable.is_empty());
    }

    /// A linked folder is named, not followed (junctions need no privilege on Windows).
    #[cfg(windows)]
    #[test]
    fn a_linked_folder_is_named_and_not_followed() {
        let tmp = tempfile::tempdir().unwrap();
        let outside = tmp.path().join("outside");
        write(&outside.join(r"secret\SKILL.md"), "---\ndescription: fake-outside-text\n---\n");
        let config = tmp.path().join("config");
        std::fs::create_dir_all(config.join("skills")).unwrap();
        let made = std::process::Command::new("cmd")
            .args(["/d", "/c", "mklink", "/J"])
            .arg(config.join(r"skills\linked"))
            .arg(outside.join("secret"))
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
        let f = read(Some(&config), None, None, Timestamp(1));
        assert_eq!(find(&f, "skill", "linked").flags, ["link"]);
        assert!(!format!("{f:?}").contains("fake-outside-text"));
    }
}
