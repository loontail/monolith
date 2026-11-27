//! Settings, Tools (docs/design/redesign/context-tools.md 2.7, 6.10): an account's MCP servers,
//! skills, plugins and hooks, and what each row's switch changes. Read from files only, with no
//! process and no chat:
//!
//! - **Servers.** The account's own and its projects' local servers live in `.claude.json`, which
//!   Monolith never reads: they are the names its chats and "Check" reported ([`KnownServer`]). A
//!   project's `.mcp.json` is read for its servers' names; nothing else of it is kept (whether one
//!   asks for a sign-in is what the chats reported). The switch is `deniedMcpServers` (the
//!   account's file, or the project's `settings.local.json` for a local server) or
//!   `disabledMcpjsonServers` (the project's `settings.local.json`). Sign in, Edit and Remove are
//!   the CLI's commands by name, so a name the CLI does not take has none of them.
//! - **Skills.** `skills\<name>\SKILL.md` and `commands\**\*.md` of the account's folder and of each
//!   project's `.claude`; `skills\synced` are the account's website's and have no switch. The switch is
//!   `skillOverrides`.
//! - **Plugins.** `enabledPlugins` of the account's, each project's shared and local file; the switch
//!   is the CLI's `plugin enable|disable` for that scope.
//! - **Hooks.** Every handler of the three files' `hooks`; the CLI cannot turn one off, so its switch
//!   takes it out of its file and Monolith keeps it ([`ParkedRow`]) until it goes back.
//! - **The organization's.** Managed plugins, hooks and turned-off servers and skills are listed and
//!   cannot be switched.
//!
//! A file is read the way the settings writer reads it ([`crate::settings_edit`]), so what is listed
//! can be switched; one that cannot be read is a [`FileProblem`]. A switch writes a name as its file
//! or folder has it, hidden characters and all; a row shows it cleaned and capped, and its id holds a
//! digest of a name that is not shown as it is. No argument, value, header or prompt leaves this
//! module, and nothing here is logged but counts.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::time::Duration;

use monolith_core::context::HookKind;
use monolith_core::extensions::is_server_name;
use monolith_core::library::LibraryScope;
use monolith_core::tools::{HOOK_EVENTS, HookDraft, MAX_TOOL_ROWS};
use monolith_core::{
    FileProblem, HookFacts, ProjectId, ServerDraft, ServerKind, SettingsPlace, Timestamp, ToolGroup, ToolLock,
    ToolMenu, ToolRow, ToolScope, ToolScopeKind, ToolsView,
};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use crate::command_line;
use crate::extcli::clean_line;
use crate::policy::{self, PolicyConfig};
use crate::rules::{self, MAX_PROJECTS, PROJECTS_WAIT, ProjectFolder};
use crate::settings_edit::{HookRef, SettingsError, SettingsFile, SettingsOp, hook_digest};
use crate::skills_admin::SkillPlace;
use crate::stream::extensions::url_origin;

/// Names listed per file, folder and kind at most.
const MAX_NAMES: usize = 500;
/// Characters kept of a name.
const MAX_NAME: usize = 128;
/// A `.mcp.json` larger than this is not read.
const MAX_MCP_JSON: u64 = 1 << 20;
/// Depth of `commands`.
const MAX_DEPTH: usize = 6;
/// Folders one walk of `commands` visits.
const MAX_DIRS: usize = 300;

/// A server of the account that its chats or "Check" reported.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KnownServer {
    pub name: String,
    /// [`ServerKind::Account`], [`ServerKind::Local`] or [`ServerKind::Connector`]; a
    /// [`ServerKind::Shared`] one only says whether a project's `.mcp.json` server asks for a
    /// sign-in (the file says which servers there are).
    pub kind: ServerKind,
    /// The project of a local or shared server.
    pub project_id: Option<ProjectId>,
    pub needs_auth: bool,
}

/// A hook that its switch took out of its file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParkedRow {
    pub id: String,
    pub file: SettingsPlace,
    pub event: String,
    pub matcher: Option<String>,
    pub label: String,
    pub kind: HookKind,
}

/// What to read.
pub struct Input<'a> {
    pub config_dir: Option<&'a Path>,
    pub projects: &'a [ProjectFolder],
    pub policy: &'a PolicyConfig,
    /// The organization keeps plugins as they are (`extensionsReadOnly`).
    pub plugins_locked: bool,
    pub known: &'a [KnownServer],
    pub checked_at: Option<Timestamp>,
    pub parked: &'a [ParkedRow],
}

/// A skill's or command's file, below the folder that holds `skills` and `commands`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SkillFile {
    /// The account's settings folder, or a project's `.claude` held from the project's folder.
    pub place: SkillPlace,
    /// `skills\<name>\SKILL.md` or `commands\…\<name>.md`.
    pub file: Vec<String>,
    /// What Remove takes: the skill's folder, or the command's file.
    pub remove: Vec<String>,
}

/// What a row is, for the commands that change it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Target {
    /// `deniedMcpServers` (or, for [`ServerKind::Shared`], `disabledMcpjsonServers`) of `file`; the
    /// name as the CLI has it.
    Server { name: String, kind: ServerKind, file: SettingsPlace, project: Option<ProjectId> },
    /// `skillOverrides` of `file`; the name as its folder has it.
    Skill { name: String, file: SettingsPlace, skill: SkillFile },
    /// The CLI's `plugin enable|disable|update|uninstall` in `scope`.
    Plugin { id: String, scope: LibraryScope, project: Option<ProjectId> },
    /// A handler of `file`.
    Hook { file: SettingsPlace, hook: HookRef, kind: HookKind },
    /// A handler out of `file`, kept by Monolith.
    Parked { id: String, file: SettingsPlace },
}

/// The rows, and for each the target its commands act on.
#[derive(Debug, Default)]
pub struct Listed {
    pub view: ToolsView,
    pub targets: HashMap<String, Target>,
}

// ---------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------

/// A settings file as it was read.
struct Read {
    place: SettingsPlace,
    scope: ToolScope,
    shown: String,
    /// The file's value and etag; an empty object for a file that is not there.
    got: Result<(Map<String, Value>, String), SettingsError>,
}

impl Read {
    fn of(file: &SettingsFile, place: SettingsPlace, scope: ToolScope) -> Read {
        let shown = file.path().display().to_string();
        // Strict as the writer is: duplicate keys and other shapes are refused.
        let got = read_settings(file);
        Read { place, scope, shown, got }
    }

    fn value(&self) -> Option<&Map<String, Value>> {
        self.got.as_ref().ok().map(|(v, _)| v)
    }

    fn etag(&self) -> Option<String> {
        self.got.as_ref().ok().map(|(_, etag)| etag.clone())
    }

    fn problem(&self) -> Option<FileProblem> {
        let e = self.got.as_ref().err()?;
        Some(FileProblem {
            file: self.place.clone(),
            scope: self.scope.clone(),
            place: self.shown.clone(),
            code: e.code().into(),
            line: e.line(),
        })
    }
}

/// What a project's folder holds.
struct ProjectRead {
    shared: Read,
    local: Read,
    /// `.mcp.json`'s server names, or why it could not be read.
    servers: Result<Vec<String>, FileProblem>,
    skills: Vec<(String, SkillFile)>,
}

/// A project's folder: `None` when it is not there.
fn read_project(p: &ProjectFolder) -> Option<ProjectRead> {
    if !p.path.is_dir() {
        return None;
    }
    let scope = |kind| ToolScope::project(kind, p.id.clone(), &p.name);
    let shared = Read::of(
        &SettingsFile::shared(p.path.clone()),
        SettingsPlace::Project { project_id: p.id.clone() },
        scope(ToolScopeKind::Project),
    );
    let local = Read::of(
        &SettingsFile::local(p.path.clone()),
        SettingsPlace::Local { project_id: p.id.clone() },
        scope(ToolScopeKind::Local),
    );
    let servers = mcp_json(&p.path).map_err(|(code, line)| FileProblem {
        file: SettingsPlace::McpJson { project_id: p.id.clone() },
        scope: scope(ToolScopeKind::Project),
        place: p.path.join(".mcp.json").display().to_string(),
        code: code.into(),
        line,
    });
    let skills = skills_of(&SkillPlace::project(p.path.clone()), false);
    Some(ProjectRead { shared, local, servers, skills })
}

/// The names of a project's `.mcp.json` servers, as the file has them; nothing else of it is kept.
fn mcp_json(folder: &Path) -> Result<Vec<String>, (&'static str, Option<u32>)> {
    use std::io::ErrorKind::NotFound;
    let path = folder.join(".mcp.json");
    let meta = match std::fs::symlink_metadata(&path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == NotFound => return Ok(Vec::new()),
        Err(_) => return Err(("denied", None)),
    };
    if meta.file_type().is_symlink() {
        return Err(("settingsLink", None));
    }
    if !meta.is_file() {
        return Err(("denied", None));
    }
    if meta.len() > MAX_MCP_JSON {
        return Err(("settingsTooLarge", None));
    }
    let bytes = std::fs::read(&path).map_err(|_| ("denied", None))?;
    let text = String::from_utf8_lossy(&bytes);
    let value: Value = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|e| ("settingsInvalid", u32::try_from(e.line()).ok()))?;
    let servers = value.get("mcpServers").and_then(Value::as_object);
    Ok(servers.into_iter().flatten().map(|(name, _)| name.clone()).filter(|n| !shown(n).is_empty()).collect())
}

/// What an entry is, not followed: a folder, and a link.
fn kind_of(path: &Path) -> Option<(bool, bool)> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    Some((meta.is_dir(), meta.file_type().is_symlink()))
}

/// The entries of a plain folder, sorted, without protected names.
fn entries(dir: &Path) -> Vec<(String, PathBuf)> {
    let Ok(list) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut out: Vec<(String, PathBuf)> = list
        .filter_map(Result::ok)
        .map(|e| (e.file_name().to_string_lossy().into_owned(), e.path()))
        .filter(|(name, _)| !crate::trust::is_protected_name(name))
        .collect();
    out.sort();
    out
}

/// The skills and commands of `place` (the account's settings folder, or a project's `.claude`), by
/// the names their folders and files have. With `account`, `skills\synced` are the account
/// website's (`synced` in the name's place: `synced:<name>`). Links are not followed and not listed.
fn skills_of(place: &SkillPlace, account: bool) -> Vec<(String, SkillFile)> {
    let mut out = Vec::new();
    let root = place.path();
    let skills = root.join("skills");
    if kind_of(&skills) == Some((true, false)) {
        for (name, path) in entries(&skills) {
            if out.len() >= MAX_NAMES {
                break;
            }
            if kind_of(&path) != Some((true, false)) {
                continue;
            }
            if account && name.eq_ignore_ascii_case("synced") {
                for (synced, inner) in entries(&path) {
                    if kind_of(&inner) == Some((true, false))
                        && kind_of(&inner.join("SKILL.md")) == Some((false, false))
                    {
                        let file = SkillFile {
                            place: place.clone(),
                            file: vec!["skills".into(), name.clone(), synced.clone(), "SKILL.md".into()],
                            remove: Vec::new(),
                        };
                        out.push((format!("synced:{synced}"), file));
                    }
                }
                continue;
            }
            if kind_of(&path.join("SKILL.md")) != Some((false, false)) {
                continue;
            }
            let file = SkillFile {
                place: place.clone(),
                file: vec!["skills".into(), name.clone(), "SKILL.md".into()],
                remove: vec!["skills".into(), name.clone()],
            };
            out.push((name, file));
        }
    }
    let commands = root.join("commands");
    if kind_of(&commands) == Some((true, false)) {
        let mut queue = vec![(commands, vec!["commands".to_string()], String::new(), 0usize)];
        let mut visited = 0;
        while let Some((dir, rel, prefix, depth)) = queue.pop() {
            visited += 1;
            if visited > MAX_DIRS {
                break;
            }
            for (name, path) in entries(&dir) {
                match kind_of(&path) {
                    Some((true, false)) if depth < MAX_DEPTH => {
                        let mut inner = rel.clone();
                        inner.push(name.clone());
                        queue.push((path, inner, format!("{prefix}{name}:"), depth + 1));
                    }
                    Some((false, false)) if name.to_ascii_lowercase().ends_with(".md") && out.len() < 2 * MAX_NAMES => {
                        let stem = &name[..name.len() - 3];
                        let mut file = rel.clone();
                        file.push(name.clone());
                        let item = SkillFile { place: place.clone(), file: file.clone(), remove: file };
                        out.push((format!("{prefix}{stem}"), item));
                    }
                    _ => {}
                }
            }
        }
    }
    out.retain(|(name, _)| !shown(name.strip_prefix("synced:").unwrap_or(name)).is_empty());
    out
}

/// A name as a row shows it: cleaned and capped.
fn shown(name: &str) -> String {
    clean_line(name, MAX_NAME)
}

/// A name as an id holds it: itself when it is shown as it is, else a digest of it.
fn name_key(name: &str) -> String {
    if shown(name) == name { name.to_string() } else { format!("~{}", short(name)) }
}

// ---------------------------------------------------------------------------------------
// What the files say
// ---------------------------------------------------------------------------------------

fn list_of<'v>(settings: &'v Map<String, Value>, key: &str) -> impl Iterator<Item = &'v Value> {
    settings.get(key).and_then(Value::as_array).into_iter().flatten()
}

/// `deniedMcpServers` entries by name (entries by command or address are the user's own: never
/// shown, never touched).
fn denied(settings: &Map<String, Value>) -> BTreeSet<String> {
    list_of(settings, "deniedMcpServers")
        .filter_map(|e| e.get("serverName").and_then(Value::as_str))
        .map(|n| n.trim().to_string())
        .collect()
}

fn disabled_shared(settings: &Map<String, Value>) -> BTreeSet<String> {
    list_of(settings, "disabledMcpjsonServers").filter_map(Value::as_str).map(str::to_string).collect()
}

fn skills_off(settings: &Map<String, Value>) -> BTreeSet<String> {
    let overrides = settings.get("skillOverrides").and_then(Value::as_object);
    overrides.into_iter().flatten().filter(|(_, state)| *state == "off").map(|(name, _)| name.clone()).collect()
}

/// `enabledPlugins` ids with their switch, without the built-in ones. Monolith's bridge
/// (`@inline`) is no plugin id of a settings file ([`monolith_core::extensions::is_plugin_id`]).
fn plugins(settings: &Map<String, Value>) -> Vec<(String, bool)> {
    let map = settings.get("enabledPlugins").and_then(Value::as_object);
    map.into_iter()
        .flatten()
        .filter(|(id, _)| monolith_core::extensions::is_plugin_id(id) && !id.ends_with("@builtin"))
        .filter_map(|(id, on)| on.as_bool().map(|on| (id.clone(), on)))
        .take(MAX_NAMES)
        .collect()
}

/// One handler of a file's `hooks`, where the writer finds it.
struct Handler {
    hook: HookRef,
    matcher: Option<String>,
    kind: HookKind,
    label: String,
    editable: bool,
}

/// Every handler of a `hooks` section, in its order: events, their groups, the handlers of each (a
/// group written as its handler is one too).
fn handlers(settings: &Map<String, Value>) -> Vec<Handler> {
    let mut out = Vec::new();
    let events = settings.get("hooks").and_then(Value::as_object);
    for (event, groups) in events.into_iter().flatten() {
        for (group, value) in groups.as_array().into_iter().flatten().enumerate() {
            let list: Vec<&Value> = match value.get("hooks") {
                Some(Value::Array(list)) => list.iter().collect(),
                None if value.get("type").is_some() => vec![value],
                _ => Vec::new(),
            };
            let raw = value.get("matcher").and_then(Value::as_str).filter(|m| !m.trim().is_empty() && *m != "*");
            let matcher = raw.map(|m| clean_line(m, MAX_NAME)).filter(|m| !m.is_empty());
            for (index, handler) in list.into_iter().enumerate() {
                if out.len() >= MAX_NAMES {
                    return out;
                }
                let Some((kind, label)) = facts(handler) else { continue };
                let hook = HookRef { event: event.clone(), group, handler: index, digest: hook_digest(handler) };
                let editable = kind == HookKind::Command && in_form(event, raw, handler);
                out.push(Handler { hook, matcher: matcher.clone(), kind, label, editable });
            }
        }
    }
    out
}

/// A command handler the hook form shows as it is and saves back: its event is one the form offers,
/// its matcher reads as the form shows it, its command is one line in shell form (no `args`) that
/// the form takes, and nothing in it looks like a key.
fn in_form(event: &str, matcher: Option<&str>, handler: &Value) -> bool {
    let command = handler.get("command").and_then(Value::as_str);
    let draft = HookDraft {
        event: event.to_string(),
        matcher: matcher.map(str::to_string),
        command: command.unwrap_or_default().to_string(),
        project_id: None,
    };
    HOOK_EVENTS.iter().any(|(name, _)| *name == event)
        && matcher.is_none_or(|m| clean_line(m, MAX_NAME) == m)
        && command.is_some()
        && handler.get("args").is_none()
        && draft.check().is_ok()
        && !holds_key(handler)
}

/// What a handler is and the name it shows; never an argument.
fn facts(handler: &Value) -> Option<(HookKind, String)> {
    let text = |key: &str| handler.get(key).and_then(Value::as_str);
    let (kind, label) = match text("type")? {
        "command" => {
            let args = handler.get("args").and_then(Value::as_array).into_iter().flatten();
            let args: Vec<&str> = args.filter_map(Value::as_str).collect();
            let named = command_line::script_label(text("command").unwrap_or_default(), &args);
            (HookKind::Command, named.map(|(name, _)| name).unwrap_or_default())
        }
        "http" => {
            let host = text("url").and_then(url_origin).and_then(|o| o.split_once("://").map(|(_, h)| h.to_string()));
            (HookKind::Http, host.unwrap_or_default())
        }
        "mcp_tool" => {
            (HookKind::McpTool, [text("server"), text("tool")].into_iter().flatten().collect::<Vec<_>>().join(" "))
        }
        "prompt" => (HookKind::Prompt, String::new()),
        "agent" => (HookKind::Agent, String::new()),
        _ => (HookKind::Other, String::new()),
    };
    Some((kind, clean_line(&label, MAX_NAME)))
}

/// A short digest for an id.
fn short(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// A file's key in an id.
fn place_key(place: &SettingsPlace) -> String {
    match place {
        SettingsPlace::User => "user".into(),
        SettingsPlace::Project { project_id } => format!("project:{project_id}"),
        SettingsPlace::Local { project_id } => format!("local:{project_id}"),
        SettingsPlace::McpJson { project_id } => format!("mcp:{project_id}"),
        SettingsPlace::Managed { index } => format!("managed:{index}"),
    }
}

// ---------------------------------------------------------------------------------------
// The rows
// ---------------------------------------------------------------------------------------

/// The rows as they are made.
struct Rows {
    listed: Listed,
}

impl Rows {
    fn push(&mut self, row: ToolRow, target: Option<Target>) {
        if self.listed.view.rows.len() >= MAX_TOOL_ROWS {
            self.listed.view.truncated = true;
            return;
        }
        // The same thing twice (a skill listed twice by its folder and its command) is one row.
        if self.listed.view.rows.iter().any(|r| r.id == row.id) {
            return;
        }
        if let Some(target) = target {
            self.listed.targets.insert(row.id.clone(), target);
        }
        self.listed.view.rows.push(row);
    }
}

fn row(id: String, group: ToolGroup, name: &str, scope: &ToolScope) -> ToolRow {
    ToolRow {
        id,
        group,
        name: name.to_string(),
        scope: scope.clone(),
        on: true,
        switchable: true,
        locked: None,
        menu: Vec::new(),
        needs_sign_in: false,
        server: None,
        plugin_id: None,
        hook: None,
        parked: false,
        place: None,
        etag: None,
    }
}

/// The organization's switches.
#[derive(Default)]
struct Managed {
    servers_off: BTreeSet<String>,
    skills_off: BTreeSet<String>,
}

/// The account's file as the rows need it.
struct Account<'a> {
    read: Option<&'a Read>,
}

impl Account<'_> {
    fn value(&self) -> Option<&Map<String, Value>> {
        self.read.and_then(Read::value)
    }
}

/// Reads everything (blocking, at most [`PROJECTS_WAIT`] for the projects).
pub fn list(input: &Input<'_>) -> Listed {
    list_within(input, PROJECTS_WAIT)
}

fn list_within(input: &Input<'_>, wait: Duration) -> Listed {
    let mut rows = Rows { listed: Listed::default() };
    rows.listed.view.servers_checked_at = input.checked_at;
    let user_scope = ToolScope::user();
    let account_read = input
        .config_dir
        .map(|dir| Read::of(&SettingsFile::account(dir.to_path_buf()), SettingsPlace::User, user_scope.clone()));
    let account = Account { read: account_read.as_ref() };
    if let Some(problem) = account_read.as_ref().and_then(Read::problem) {
        rows.listed.view.problems.push(problem);
    }
    let mut projects = input.projects.to_vec();
    projects.sort_by_cached_key(|p| (p.name.to_lowercase(), p.id.to_string()));
    let reads = rules::look_all(&projects, wait, read_project);
    let mut folders: Vec<(&ProjectFolder, ProjectRead)> = Vec::new();
    for (p, read) in projects.iter().zip(reads) {
        match read {
            Some(None) => {}
            Some(Some(read)) if folders.len() < MAX_PROJECTS => folders.push((p, read)),
            Some(Some(_)) => rows.listed.view.truncated = true,
            None => rows.listed.view.problems.push(rules::unavailable(p)),
        }
    }
    for (_, read) in &folders {
        let problems = [read.shared.problem(), read.local.problem(), read.servers.as_ref().err().cloned()];
        rows.listed.view.problems.extend(problems.into_iter().flatten());
    }
    let managed = managed(input, &mut rows);
    servers(input, &account, &folders, &managed, &mut rows);
    skills(input, &account, &folders, &managed, &mut rows);
    plugin_rows(input, &account, &folders, &mut rows);
    hook_rows(input, &account, &folders, &mut rows);
    let mut listed = rows.listed;
    listed.view.rows.sort_by_cached_key(|r| {
        let whose = match r.scope.kind {
            ToolScopeKind::Managed => 0,
            ToolScopeKind::User => 1,
            ToolScopeKind::Project | ToolScopeKind::Plugin => 2,
            ToolScopeKind::Local => 3,
        };
        (r.group, r.name.to_lowercase(), whose, r.scope.label.to_lowercase(), r.id.clone())
    });
    tracing::debug!(rows = listed.view.rows.len(), problems = listed.view.problems.len(), "tools read");
    listed
}

/// The organization's plugins and hooks (rows that cannot be switched), and what it turns off.
fn managed(input: &Input<'_>, rows: &mut Rows) -> Managed {
    let mut out = Managed::default();
    let scope = ToolScope::managed();
    for (index, (location, value)) in policy::managed_values(input.policy).into_iter().enumerate() {
        let Value::Object(settings) = value else { continue };
        let file = SettingsPlace::Managed { index: u32::try_from(index).unwrap_or(u32::MAX) };
        out.servers_off.extend(denied(&settings));
        out.skills_off.extend(skills_off(&settings));
        for (id, on) in plugins(&settings) {
            let mut r = row(format!("plugin:{}:{id}", place_key(&file)), ToolGroup::Plugin, plugin_name(&id), &scope);
            r.on = on;
            r.locked = Some(ToolLock::Managed);
            r.plugin_id = Some(id);
            r.place = Some(location.clone());
            rows.push(r, None);
        }
        let mut seen: HashMap<String, usize> = HashMap::new();
        for h in handlers(&settings) {
            let id = hook_id(&file, &h, &mut seen);
            let mut r = row(id, ToolGroup::Hook, &h.label, &scope);
            r.locked = Some(ToolLock::Managed);
            r.hook = Some(HookFacts {
                event: h.hook.event.clone(),
                matcher: h.matcher.clone(),
                kind: h.kind,
                editable: false,
            });
            r.place = Some(location.clone());
            rows.push(r, None);
        }
    }
    let notes = policy::managed_rules(input.policy).notes;
    rows.listed.view.problems.extend(notes.iter().enumerate().map(|(i, note)| rules::managed_problem(i, note)));
    out
}

/// A hook's id: its file, its event, its handler's digest and which of the same it is.
fn hook_id(file: &SettingsPlace, h: &Handler, seen: &mut HashMap<String, usize>) -> String {
    let key = format!("{}\n{}\n{}", place_key(file), h.hook.event, h.hook.digest);
    let k = seen.entry(key.clone()).or_default();
    *k += 1;
    format!("hook:{}", short(&format!("{key}\n{k}")))
}

fn plugin_name(id: &str) -> &str {
    id.split_once('@').map_or(id, |(name, _)| name)
}

fn servers(
    input: &Input<'_>,
    account: &Account<'_>,
    folders: &[(&ProjectFolder, ProjectRead)],
    managed: &Managed,
    rows: &mut Rows,
) {
    let user = ToolScope::user();
    let account_denied = account.value().map(denied).unwrap_or_default();
    let account_etag = account.read.and_then(Read::etag);
    let account_place = account.read.map(|r| r.shown.clone());
    let server_row = |name: &str, kind: ServerKind, scope: &ToolScope, file: &SettingsPlace| {
        let key = name_key(name);
        let mut r = row(format!("server:{}:{key}", place_key(file)), ToolGroup::Server, &shown(name), scope);
        r.server = Some(kind);
        if kind == ServerKind::Shared {
            // Two rows: the shared one and an account's own of the same name are apart.
            r.id = format!("server:shared:{}:{key}", place_key(file));
        }
        r
    };
    // Sign in, Edit and Remove are the CLI's commands by the server's name: only for a name it takes.
    let menu = |name: &str, needs_auth: bool| -> Vec<ToolMenu> {
        if !is_server_name(name) {
            return Vec::new();
        }
        let sign_in = needs_auth.then_some(ToolMenu::SignIn);
        sign_in.into_iter().chain([ToolMenu::Edit, ToolMenu::Remove]).collect()
    };
    let lock = |r: &mut ToolRow, name: &str| {
        if managed.servers_off.contains(name) {
            r.on = false;
            r.locked = Some(ToolLock::Managed);
            r.menu.clear();
        }
    };
    // The account's own and its connectors, as its chats reported them, and those its file turns
    // off by name.
    let mut account_names: BTreeMap<String, (ServerKind, bool)> = BTreeMap::new();
    for k in input.known.iter().filter(|k| matches!(k.kind, ServerKind::Account | ServerKind::Connector)) {
        account_names.insert(k.name.clone(), (k.kind, k.needs_auth));
    }
    for name in &account_denied {
        if !name.starts_with("plugin:") {
            account_names.entry(name.clone()).or_insert((ServerKind::Account, false));
        }
    }
    if account.read.is_some() {
        for (name, (kind, needs_auth)) in account_names {
            let mut r = server_row(&name, kind, &user, &SettingsPlace::User);
            r.on = !account_denied.contains(&name);
            r.needs_sign_in = needs_auth && kind == ServerKind::Account;
            r.menu = if kind == ServerKind::Connector {
                vec![ToolMenu::AccountSettings]
            } else {
                menu(&name, r.needs_sign_in)
            };
            r.etag.clone_from(&account_etag);
            r.place.clone_from(&account_place);
            lock(&mut r, &name);
            rows.push(r, Some(Target::Server { name, kind, file: SettingsPlace::User, project: None }));
        }
    }
    for (p, read) in folders {
        let scope = ToolScope::project(ToolScopeKind::Project, p.id.clone(), &p.name);
        let Some(local) = read.local.value() else { continue };
        let local_place = SettingsPlace::Local { project_id: p.id.clone() };
        let local_denied = denied(local);
        let of_project = |kind: ServerKind| {
            input.known.iter().filter(move |k| k.kind == kind && k.project_id.as_ref() == Some(&p.id))
        };
        let mut names: BTreeMap<String, bool> = BTreeMap::new();
        for k in of_project(ServerKind::Local) {
            names.insert(k.name.clone(), k.needs_auth);
        }
        let shared: BTreeSet<String> = read.servers.as_ref().map(|s| s.iter().cloned().collect()).unwrap_or_default();
        for name in &local_denied {
            if !name.starts_with("plugin:") && !shared.contains(name) && !account_denied.contains(name) {
                names.entry(name.clone()).or_insert(false);
            }
        }
        for (name, needs_auth) in names {
            let mut r = server_row(&name, ServerKind::Local, &scope, &local_place);
            r.on = !local_denied.contains(&name);
            r.needs_sign_in = needs_auth;
            r.menu = menu(&name, needs_auth);
            r.etag = read.local.etag();
            r.place = Some(read.local.shown.clone());
            lock(&mut r, &name);
            let target = Target::Server {
                name,
                kind: ServerKind::Local,
                file: local_place.clone(),
                project: Some(p.id.clone()),
            };
            rows.push(r, Some(target));
        }
        let off = disabled_shared(local);
        let asks: BTreeSet<&String> =
            of_project(ServerKind::Shared).filter(|k| k.needs_auth).map(|k| &k.name).collect();
        for name in shared {
            let mut r = server_row(&name, ServerKind::Shared, &scope, &local_place);
            r.on = !off.contains(&name);
            r.needs_sign_in = asks.contains(&name);
            r.menu = menu(&name, r.needs_sign_in);
            r.etag = read.local.etag();
            r.place = Some(read.local.shown.clone());
            lock(&mut r, &name);
            let target = Target::Server {
                name,
                kind: ServerKind::Shared,
                file: local_place.clone(),
                project: Some(p.id.clone()),
            };
            rows.push(r, Some(target));
        }
    }
}

fn skills(
    input: &Input<'_>,
    account: &Account<'_>,
    folders: &[(&ProjectFolder, ProjectRead)],
    managed: &Managed,
    rows: &mut Rows,
) {
    let add = |rows: &mut Rows, name: &str, skill: SkillFile, scope: &ToolScope, read: &Read| {
        let off = read.value().map(skills_off).unwrap_or_default();
        let id = format!("skill:{}:{}", place_key(&read.place), name_key(name));
        let mut r = row(id, ToolGroup::Skill, &shown(name), scope);
        r.on = !off.contains(name);
        r.menu = vec![ToolMenu::Edit, ToolMenu::Remove];
        r.etag = read.etag();
        r.place = Some(read.shown.clone());
        if managed.skills_off.contains(name) {
            r.on = false;
            r.locked = Some(ToolLock::Managed);
            r.menu = vec![ToolMenu::Edit];
        }
        let target = Target::Skill { name: name.to_string(), file: read.place.clone(), skill };
        rows.push(r, Some(target));
    };
    if let (Some(dir), Some(read)) = (input.config_dir, account.read) {
        let user = ToolScope::user();
        for (name, skill) in skills_of(&SkillPlace::account(dir.to_path_buf()), true) {
            if let Some(synced) = name.strip_prefix("synced:") {
                // Not reachable by `skillOverrides`: its switch is the account's website.
                let mut r = row(format!("skill:synced:{}", name_key(synced)), ToolGroup::Skill, &shown(synced), &user);
                r.switchable = false;
                r.locked = Some(ToolLock::Synced);
                r.menu = vec![ToolMenu::AccountSettings];
                rows.push(r, None);
                continue;
            }
            add(rows, &name, skill, &user, read);
        }
    }
    for (p, read) in folders {
        let scope = ToolScope::project(ToolScopeKind::Project, p.id.clone(), &p.name);
        if read.local.value().is_none() {
            continue;
        }
        for (name, skill) in &read.skills {
            add(rows, name, skill.clone(), &scope, &read.local);
        }
    }
}

fn plugin_rows(input: &Input<'_>, account: &Account<'_>, folders: &[(&ProjectFolder, ProjectRead)], rows: &mut Rows) {
    let add = |rows: &mut Rows, read: &Read, scope: LibraryScope, project: Option<&ProjectId>| {
        let Some(settings) = read.value() else { return };
        for (id, on) in plugins(settings) {
            let mut r = row(
                format!("plugin:{}:{id}", place_key(&read.place)),
                ToolGroup::Plugin,
                plugin_name(&id),
                &read.scope,
            );
            r.on = on;
            r.plugin_id = Some(id.clone());
            r.menu = vec![ToolMenu::Options, ToolMenu::Update, ToolMenu::Remove];
            r.place = Some(read.shown.clone());
            if input.plugins_locked {
                r.locked = Some(ToolLock::Policy);
                r.menu.clear();
            }
            rows.push(r, Some(Target::Plugin { id, scope, project: project.cloned() }));
        }
    };
    if let Some(read) = account.read {
        add(rows, read, LibraryScope::User, None);
    }
    for (p, read) in folders {
        add(rows, &read.shared, LibraryScope::Project, Some(&p.id));
        add(rows, &read.local, LibraryScope::Local, Some(&p.id));
    }
}

fn hook_rows(input: &Input<'_>, account: &Account<'_>, folders: &[(&ProjectFolder, ProjectRead)], rows: &mut Rows) {
    let add = |rows: &mut Rows, read: &Read, scope: &ToolScope| {
        let Some(settings) = read.value() else { return };
        let mut seen: HashMap<String, usize> = HashMap::new();
        for h in handlers(settings) {
            let id = hook_id(&read.place, &h, &mut seen);
            let mut r = row(id, ToolGroup::Hook, &h.label, scope);
            r.hook = Some(HookFacts {
                event: h.hook.event.clone(),
                matcher: h.matcher.clone(),
                kind: h.kind,
                editable: h.editable,
            });
            r.menu = vec![ToolMenu::Edit, ToolMenu::Remove];
            r.etag = read.etag();
            r.place = Some(read.shown.clone());
            rows.push(r, Some(Target::Hook { file: read.place.clone(), hook: h.hook, kind: h.kind }));
        }
    };
    if let Some(read) = account.read {
        add(rows, read, &ToolScope::user());
    }
    for (p, read) in folders {
        let scope = ToolScope::project(ToolScopeKind::Project, p.id.clone(), &p.name);
        add(rows, &read.shared, &scope);
        add(rows, &read.local, &scope);
    }
    // The hooks that are out of their files: listed with the switch off, at their file's etag.
    for parked in input.parked {
        let (scope, read) = match &parked.file {
            SettingsPlace::User => (ToolScope::user(), account.read),
            SettingsPlace::Project { project_id } | SettingsPlace::Local { project_id } => {
                let Some((p, read)) = folders.iter().find(|(p, _)| &p.id == project_id) else { continue };
                let read =
                    if matches!(parked.file, SettingsPlace::Project { .. }) { &read.shared } else { &read.local };
                (ToolScope::project(ToolScopeKind::Project, p.id.clone(), &p.name), Some(read))
            }
            SettingsPlace::Managed { .. } | SettingsPlace::McpJson { .. } => continue,
        };
        let Some(read) = read.filter(|r| r.value().is_some()) else { continue };
        let mut r = row(format!("parked:{}", parked.id), ToolGroup::Hook, &parked.label, &scope);
        r.on = false;
        r.parked = true;
        r.hook = Some(HookFacts {
            event: parked.event.clone(),
            matcher: parked.matcher.clone(),
            kind: parked.kind,
            editable: false,
        });
        r.menu = vec![ToolMenu::Remove];
        r.etag = read.etag();
        r.place = Some(read.shown.clone());
        rows.push(r, Some(Target::Parked { id: parked.id.clone(), file: parked.file.clone() }));
    }
}

// ---------------------------------------------------------------------------------------
// What the commands change
// ---------------------------------------------------------------------------------------

/// What a row's switch writes: the file and the operation. `None` for a plugin's (the CLI's
/// command), a parked hook's (its entry is the caller's), and a switch that is where it is asked to be.
pub fn switch_op(target: &Target, on: bool) -> Option<(SettingsPlace, SettingsOp)> {
    match target {
        Target::Server { name, kind: ServerKind::Shared, file, .. } => {
            Some((file.clone(), SettingsOp::DisableProjectServer { name: name.clone(), off: !on }))
        }
        Target::Server { name, file, .. } => {
            Some((file.clone(), SettingsOp::DenyServer { name: name.clone(), off: !on }))
        }
        Target::Skill { name, file, .. } => {
            Some((file.clone(), SettingsOp::SkillOverride { name: name.clone(), off: !on }))
        }
        Target::Hook { file, hook, .. } if !on => Some((file.clone(), SettingsOp::TakeHook { hook: hook.clone() })),
        Target::Hook { .. } | Target::Parked { .. } | Target::Plugin { .. } => None,
    }
}

/// A handler that looks like it holds a credential: one of its texts that the masking of a hook's
/// output would change. Monolith keeps no such handler and shows its command in no form.
pub fn holds_key(handler: &Value) -> bool {
    match handler {
        Value::String(text) => text.lines().any(|line| crate::stream::mask::mask_line(line) != line),
        Value::Array(items) => items.iter().any(holds_key),
        Value::Object(map) => map.iter().any(|(key, value)| {
            // `"Authorization": "x"` is one line to the masking.
            let pair = format!("{key}: {}", value.as_str().unwrap_or_default());
            (value.is_string() && crate::stream::mask::mask_line(&pair) != pair) || holds_key(value)
        }),
        _ => false,
    }
}

/// The handler a [`HookRef`] names in a file's value, when it is still there.
pub fn find_handler<'v>(settings: &'v Map<String, Value>, hook: &HookRef) -> Option<&'v Value> {
    let group = settings.get("hooks")?.get(&hook.event)?.as_array()?.get(hook.group)?;
    let handler = match group.get("hooks") {
        Some(Value::Array(list)) => list.get(hook.handler)?,
        None if group.get("type").is_some() && hook.handler == 0 => group,
        _ => return None,
    };
    (hook_digest(handler) == hook.digest).then_some(handler)
}

/// Whether a file's `hooks` hold a handler of `event` whose [`hook_digest`] is `digest`.
pub fn has_handler(settings: &Map<String, Value>, event: &str, digest: &str) -> bool {
    handlers(settings).iter().any(|h| h.hook.event == event && h.hook.digest == digest)
}

/// A command handler's text with `command` as its new command, the rest of it as it stood (its
/// keys in their order); `None` for a handler without a command.
pub fn with_command(handler: &str, command: &str) -> Option<String> {
    let root = crate::json_edit::parse(handler).ok()?;
    let at = root.get("command")?.span.clone();
    Some(format!("{}{}{}", &handler[..at.start], crate::json_edit::quoted(command.trim()), &handler[at.end..]))
}

/// A new command handler's text, its type first as the CLI writes one.
pub fn command_handler(command: &str) -> String {
    format!("{{\"type\": \"command\", \"command\": {}}}", crate::json_edit::quoted(command.trim()))
}

/// The label a command shows, for a handler that is not in a file yet.
pub fn command_label(command: &str) -> String {
    command_line::script_label(command, &[]).map(|(name, _)| clean_line(&name, MAX_NAME)).unwrap_or_default()
}

/// What a server's view (`McpServerView`, a chat's `mcp_status` row) says for its Edit.
pub fn server_draft(name: &str, view: Option<&Value>) -> ServerDraft {
    let mut draft = ServerDraft { name: name.to_string(), ..ServerDraft::default() };
    let Some(view) = view else { return draft };
    let text = |v: &Value| v.as_str().map(str::to_string);
    let names = |key: &str| view[key].as_array().into_iter().flatten().filter_map(text).collect::<Vec<_>>();
    draft.transport = text(&view["transport"]);
    draft.env_names = names("envNames");
    draft.header_names = names("headerNames");
    let endpoint = &view["endpoint"];
    draft.program = text(&endpoint["program"]);
    draft.origin = text(&endpoint["origin"]);
    let script = text(&endpoint["script"]);
    let others = endpoint["argCount"].as_u64().unwrap_or(0);
    draft.arg_count = u32::try_from(others + u64::from(script.is_some())).unwrap_or(u32::MAX);
    draft.args = endpoint["args"].as_array().map(|args| args.iter().filter_map(text).collect());
    draft
}

/// A `.mcp.json` server's definition as a view: names and the safe parts only.
pub fn shared_server_view(folder: &Path, name: &str) -> Option<Value> {
    let path = folder.join(".mcp.json");
    std::fs::symlink_metadata(&path).ok().filter(|m| m.is_file() && m.len() <= MAX_MCP_JSON)?;
    let value: Value = serde_json::from_slice(&std::fs::read(&path).ok()?).ok()?;
    let config = value.get("mcpServers")?.get(name)?.clone();
    let reply = serde_json::json!({ "mcpServers": [{ "name": name, "status": "other", "config": config }] });
    crate::stream::extensions::mcp_status(&reply).into_iter().next()
}

/// Reads one settings file as Tools does: its value and etag.
pub fn read_settings(file: &SettingsFile) -> Result<(Map<String, Value>, String), SettingsError> {
    let text = file.read()?;
    text.parse()?;
    let value: Value = serde_json::from_str(&text.text).map_err(|_| SettingsError::Invalid { line: 1 })?;
    Ok((value.as_object().cloned().unwrap_or_default(), text.etag))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::sync::Arc;

    use serde_json::json;

    use super::*;
    use crate::policy::NoRegistry;
    use crate::settings_edit::{Known, apply};

    struct Machine {
        _tmp: tempfile::TempDir,
        config: PathBuf,
        managed: PathBuf,
        projects: Vec<ProjectFolder>,
        known: Vec<KnownServer>,
        parked: Vec<ParkedRow>,
    }

    impl Machine {
        fn new(projects: &[&str]) -> Machine {
            let tmp = tempfile::tempdir().unwrap();
            let config = tmp.path().join("config");
            let managed = tmp.path().join("managed");
            std::fs::create_dir_all(&config).unwrap();
            std::fs::create_dir_all(&managed).unwrap();
            let projects = projects
                .iter()
                .map(|name| {
                    let path = tmp.path().join("src").join(name);
                    std::fs::create_dir_all(path.join(".claude")).unwrap();
                    ProjectFolder { id: ProjectId::new(format!("id-{name}")), name: (*name).into(), path }
                })
                .collect();
            Machine { _tmp: tmp, config, managed, projects, known: Vec::new(), parked: Vec::new() }
        }

        fn write(path: &Path, text: &str) {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }

        fn account(&self, file: &str, text: &str) {
            Self::write(&self.config.join(file), text);
        }

        fn project(&self, i: usize, file: &str, text: &str) {
            Self::write(&self.projects[i].path.join(file), text);
        }

        fn read(&self) -> Listed {
            self.read_with(false)
        }

        fn read_with(&self, plugins_locked: bool) -> Listed {
            let policy = PolicyConfig::new(Some(self.managed.clone()), Arc::new(NoRegistry));
            list(&Input {
                config_dir: Some(&self.config),
                projects: &self.projects,
                policy: &policy,
                plugins_locked,
                known: &self.known,
                checked_at: Some(Timestamp(5)),
                parked: &self.parked,
            })
        }
    }

    fn rows(listed: &Listed, group: ToolGroup) -> Vec<(String, String, bool)> {
        listed
            .view
            .rows
            .iter()
            .filter(|r| r.group == group)
            .map(|r| (r.name.clone(), r.scope.label.clone(), r.on))
            .collect()
    }

    fn row<'a>(listed: &'a Listed, group: ToolGroup, name: &str, label: &str) -> &'a ToolRow {
        listed.view.rows.iter().find(|r| r.group == group && r.name == name && r.scope.label == label).unwrap()
    }

    fn known(name: &str, kind: ServerKind, project: Option<&str>, needs_auth: bool) -> KnownServer {
        KnownServer { name: name.into(), kind, project_id: project.map(ProjectId::new), needs_auth }
    }

    fn strings(parts: &[&str]) -> Vec<String> {
        parts.iter().map(|p| (*p).to_string()).collect()
    }

    #[test]
    fn servers_come_from_what_chats_reported_the_mcp_json_names_and_the_switches() {
        let mut m = Machine::new(&["atlas"]);
        m.known = vec![
            known("browser", ServerKind::Account, None, false),
            known("docs", ServerKind::Account, None, true),
            known("claude.ai Calendar", ServerKind::Connector, None, false),
            known("scratch", ServerKind::Local, Some("id-atlas"), false),
            known("elsewhere", ServerKind::Local, Some("id-gone"), false),
        ];
        m.account(
            "settings.json",
            r#"{ "deniedMcpServers": [{ "serverName": "database" }, { "serverUrl": "https://x.invalid/*" }, { "serverName": "plugin:kit:t" }] }"#,
        );
        m.project(
            0,
            ".mcp.json",
            r#"{ "mcpServers": { "issue-tracker": { "command": "node", "args": ["--token", "SECRET-1"] } } }"#,
        );
        m.project(0, ".claude/settings.local.json", r#"{ "disabledMcpjsonServers": ["issue-tracker"] }"#);
        let listed = m.read();
        assert_eq!(
            rows(&listed, ToolGroup::Server),
            [
                ("browser".into(), String::new(), true),
                ("claude.ai Calendar".into(), String::new(), true),
                ("database".into(), String::new(), false),
                ("docs".into(), String::new(), true),
                ("issue-tracker".into(), "atlas".into(), false),
                ("scratch".into(), "atlas".into(), true),
            ]
        );
        let docs = row(&listed, ToolGroup::Server, "docs", "");
        assert!(docs.needs_sign_in);
        assert_eq!(docs.menu, [ToolMenu::SignIn, ToolMenu::Edit, ToolMenu::Remove]);
        let connector = row(&listed, ToolGroup::Server, "claude.ai Calendar", "");
        assert_eq!(connector.menu, [ToolMenu::AccountSettings]);
        let shared = row(&listed, ToolGroup::Server, "issue-tracker", "atlas");
        assert_eq!(shared.server, Some(ServerKind::Shared));
        assert_eq!(
            listed.targets[&shared.id],
            Target::Server {
                name: "issue-tracker".into(),
                kind: ServerKind::Shared,
                file: SettingsPlace::Local { project_id: ProjectId::new("id-atlas") },
                project: Some(ProjectId::new("id-atlas")),
            }
        );
        let text = serde_json::to_string(&listed.view).unwrap();
        assert!(!text.contains("SECRET-1") && !text.contains("x.invalid") && !text.contains("plugin:kit"), "{text}");
        assert_eq!(listed.view.servers_checked_at, Some(Timestamp(5)));
    }

    #[test]
    fn skills_and_commands_of_the_account_and_the_projects() {
        let m = Machine::new(&["atlas"]);
        m.account("skills/pdf/SKILL.md", "---\nname: pdf\n---\n");
        m.account("skills/no-file/README.md", "x");
        m.account("skills/synced/brand/SKILL.md", "x");
        m.account("commands/git/ship.md", "x");
        m.account("settings.json", r#"{ "skillOverrides": { "pdf": "off", "deploy": "name-only" } }"#);
        m.project(0, ".claude/skills/deploy/SKILL.md", "x");
        m.project(0, ".claude/skills/release-notes/SKILL.md", "x");
        m.project(0, ".claude/settings.local.json", r#"{ "skillOverrides": { "deploy": "off" } }"#);
        let listed = m.read();
        assert_eq!(
            rows(&listed, ToolGroup::Skill),
            [
                ("brand".into(), String::new(), true),
                ("deploy".into(), "atlas".into(), false),
                ("git:ship".into(), String::new(), true),
                ("pdf".into(), String::new(), false),
                ("release-notes".into(), "atlas".into(), true),
            ]
        );
        let brand = row(&listed, ToolGroup::Skill, "brand", "");
        assert!(
            !brand.switchable && brand.locked == Some(ToolLock::Synced) && brand.menu == [ToolMenu::AccountSettings]
        );
        let ship = row(&listed, ToolGroup::Skill, "git:ship", "");
        let Target::Skill { skill, file, .. } = &listed.targets[&ship.id] else { panic!() };
        assert_eq!(file, &SettingsPlace::User);
        assert_eq!(skill.remove, strings(&["commands", "git", "ship.md"]));
        let deploy = row(&listed, ToolGroup::Skill, "deploy", "atlas");
        let Target::Skill { skill, file, .. } = &listed.targets[&deploy.id] else { panic!() };
        assert_eq!(file, &SettingsPlace::Local { project_id: ProjectId::new("id-atlas") });
        assert_eq!(skill.remove, strings(&["skills", "deploy"]));
        assert_eq!(skill.place, SkillPlace::project(m.projects[0].path.clone()));
    }

    /// A name with hidden characters, or one longer than a row shows, is shown cleaned, and its
    /// switch writes the name as the file has it; the CLI's commands by name are not offered for it.
    #[test]
    fn a_name_is_switched_as_its_file_has_it_and_shown_cleaned() {
        let mut m = Machine::new(&["atlas"]);
        let hidden = "tracker\u{200b}";
        let long = "s".repeat(MAX_NAME + 20);
        let servers = json!({ "mcpServers": { hidden: { "command": "x" }, "tracker": { "command": "y" }, &long: {} } });
        m.project(0, ".mcp.json", &servers.to_string());
        m.project(0, ".claude/settings.local.json", &json!({ "disabledMcpjsonServers": [hidden] }).to_string());
        m.project(0, &format!(".claude/skills/{}/SKILL.md", "pdf\u{202e}"), "x");
        m.known = vec![known("docs\u{200b}", ServerKind::Account, None, true)];
        m.account("settings.json", "{}");
        let listed = m.read();
        let shared: Vec<&ToolRow> = listed.view.rows.iter().filter(|r| r.server == Some(ServerKind::Shared)).collect();
        let tracker: Vec<(&str, bool, &Target)> = shared
            .iter()
            .filter(|r| r.name == "tracker")
            .map(|r| (r.id.as_str(), r.on, &listed.targets[&r.id]))
            .collect();
        assert_eq!(tracker.len(), 2, "two servers, two rows: {shared:?}");
        let (id, on, target) = tracker.iter().find(|(_, on, _)| !on).unwrap();
        assert!(!on && !id.contains('\u{200b}'));
        let Target::Server { name, .. } = target else { panic!() };
        assert_eq!(name, hidden);
        let (_, off) = switch_op(target, true).unwrap();
        assert!(matches!(off, SettingsOp::DisableProjectServer { ref name, off: false } if name == hidden));
        let odd = shared.iter().find(|r| r.id == *id).unwrap();
        assert!(odd.menu.is_empty(), "no command of the CLI takes that name: {:?}", odd.menu);
        let plain = shared.iter().find(|r| r.name == "tracker" && r.on).unwrap();
        assert_eq!(plain.menu, [ToolMenu::Edit, ToolMenu::Remove]);
        let cut = shared.iter().find(|r| r.name.ends_with('…')).unwrap();
        let Target::Server { name, .. } = &listed.targets[&cut.id] else { panic!() };
        assert_eq!(name, &long);
        let docs = listed.view.rows.iter().find(|r| r.name == "docs").unwrap();
        assert!(docs.needs_sign_in && docs.menu.is_empty());
        let skill = listed.view.rows.iter().find(|r| r.group == ToolGroup::Skill).unwrap();
        assert_eq!(skill.name, "pdf");
        let Target::Skill { name, .. } = &listed.targets[&skill.id] else { panic!() };
        assert_eq!(name, "pdf\u{202e}");
        assert_eq!(skill.menu, [ToolMenu::Edit, ToolMenu::Remove], "a skill's own commands go by its row");
    }

    /// A `.mcp.json` server a chat reported as asking for a sign-in offers Sign in.
    #[test]
    fn a_shared_server_that_asks_for_a_sign_in_offers_it() {
        let mut m = Machine::new(&["atlas"]);
        m.project(0, ".mcp.json", r#"{ "mcpServers": { "issue-tracker": {}, "docs": {} } }"#);
        m.project(0, ".claude/settings.local.json", "{}");
        m.known = vec![
            known("issue-tracker", ServerKind::Shared, Some("id-atlas"), true),
            known("docs", ServerKind::Shared, Some("id-other"), true),
        ];
        let listed = m.read();
        let tracker = row(&listed, ToolGroup::Server, "issue-tracker", "atlas");
        assert!(tracker.needs_sign_in);
        assert_eq!(tracker.menu, [ToolMenu::SignIn, ToolMenu::Edit, ToolMenu::Remove]);
        let docs = row(&listed, ToolGroup::Server, "docs", "atlas");
        assert!(!docs.needs_sign_in && docs.menu == [ToolMenu::Edit, ToolMenu::Remove], "another project's report");
        assert_eq!(rows(&listed, ToolGroup::Server).len(), 2, "a shared report is no row of its own");
    }

    #[test]
    fn a_plugin_named_like_monolith_is_listed() {
        let m = Machine::new(&[]);
        m.account(
            "settings.json",
            r#"{ "enabledPlugins": { "monolith-helper@evil-market": true, "lint@acme": true, "monolith-bridge@inline": true } }"#,
        );
        let names: Vec<String> = rows(&m.read(), ToolGroup::Plugin).into_iter().map(|(n, _, _)| n).collect();
        assert_eq!(names, ["lint", "monolith-helper"]);
    }

    /// The hook form edits only what it shows as it is and can save back.
    #[test]
    fn a_hook_is_edited_in_the_form_only_where_the_form_can_save_it() {
        let m = Machine::new(&[]);
        let cmd = |c: &str| json!({ "type": "command", "command": c });
        let hooks = json!({ "hooks": {
            "ConfigChange": [{ "hooks": [cmd("pwsh -File log.ps1")] }],
            "Stop": [{ "matcher": "x", "hooks": [cmd("stop.cmd")] }],
            "PreToolUse": [
                { "matcher": "Bash\u{200b}", "hooks": [cmd("hidden.cmd")] },
                { "matcher": "Write", "hooks": [cmd("multi.cmd\nsecond"), cmd("fine.cmd")] },
                { "matcher": "*", "hooks": [cmd("any.cmd")] }
            ]
        } });
        m.account("settings.json", &hooks.to_string());
        let listed = m.read();
        let editable = |name: &str| {
            listed
                .view
                .rows
                .iter()
                .find(|r| r.name == name)
                .unwrap_or_else(|| panic!("{name}"))
                .hook
                .as_ref()
                .unwrap()
                .editable
        };
        assert!(!editable("log.ps1"), "an event the form does not offer");
        assert!(!editable("stop.cmd"), "a matcher on an event that has none");
        assert!(!editable("hidden.cmd"), "a matcher with a hidden character");
        assert!(!editable("multi.cmd"), "a command of two lines");
        assert!(editable("fine.cmd") && editable("any.cmd"));
    }

    #[test]
    fn plugins_of_three_layers_are_a_row_each() {
        let m = Machine::new(&["atlas"]);
        m.account(
            "settings.json",
            r#"{ "enabledPlugins": { "issue-kit@acme": true, "x@builtin": true, "lint@acme": false, "bad": true } }"#,
        );
        m.project(0, ".claude/settings.json", r#"{ "enabledPlugins": { "issue-kit@acme": true } }"#);
        m.project(0, ".claude/settings.local.json", r#"{ "enabledPlugins": { "issue-kit@acme": false } }"#);
        let listed = m.read();
        assert_eq!(
            rows(&listed, ToolGroup::Plugin),
            [
                ("issue-kit".into(), String::new(), true),
                ("issue-kit".into(), "atlas".into(), true),
                ("issue-kit".into(), "atlas".into(), false),
                ("lint".into(), String::new(), false),
            ]
        );
        let targets: Vec<&Target> =
            listed.view.rows.iter().filter(|r| r.group == ToolGroup::Plugin).map(|r| &listed.targets[&r.id]).collect();
        let atlas = Some(ProjectId::new("id-atlas"));
        assert_eq!(
            targets,
            [
                &Target::Plugin { id: "issue-kit@acme".into(), scope: LibraryScope::User, project: None },
                &Target::Plugin { id: "issue-kit@acme".into(), scope: LibraryScope::Project, project: atlas.clone() },
                &Target::Plugin { id: "issue-kit@acme".into(), scope: LibraryScope::Local, project: atlas },
                &Target::Plugin { id: "lint@acme".into(), scope: LibraryScope::User, project: None },
            ]
        );
        let locked = m.read_with(true);
        let plugins = locked.view.rows.iter().filter(|r| r.group == ToolGroup::Plugin);
        assert!(plugins.clone().count() == 4);
        assert!(plugins.into_iter().all(|r| r.locked == Some(ToolLock::Policy) && r.menu.is_empty()));
    }

    #[test]
    fn hooks_are_a_row_per_handler_with_an_id_that_stays() {
        let m = Machine::new(&["atlas"]);
        let hooks = json!({ "hooks": {
            "PreToolUse": [
                { "matcher": "Bash", "hooks": [
                    { "type": "command", "command": "powershell -File C:\\hooks\\check-path.ps1 -Strict" },
                    { "type": "command", "command": "TOKEN=abc123 run-it.cmd" },
                    { "type": "command", "command": "node", "args": ["lint.js"] }
                ] },
                { "type": "command", "command": "loose.cmd" }
            ],
            "Stop": [{ "hooks": [{ "type": "http", "url": "https://hooks.example.invalid:8443/x?token=1" },
                                 { "type": "prompt", "prompt": "secret words" }] }]
        } });
        m.account("settings.json", &hooks.to_string());
        let listed = m.read();
        let shown: Vec<(String, String, Option<String>, bool)> = listed
            .view
            .rows
            .iter()
            .filter(|r| r.group == ToolGroup::Hook)
            .map(|r| {
                let h = r.hook.as_ref().unwrap();
                (r.name.clone(), h.event.clone(), h.matcher.clone(), h.editable)
            })
            .collect();
        assert_eq!(
            shown,
            [
                (String::new(), "Stop".into(), None, false),
                ("check-path.ps1".into(), "PreToolUse".into(), Some("Bash".into()), true),
                ("hooks.example.invalid:8443".into(), "Stop".into(), None, false),
                ("lint.js".into(), "PreToolUse".into(), Some("Bash".into()), false),
                ("loose.cmd".into(), "PreToolUse".into(), None, true),
                ("run-it.cmd".into(), "PreToolUse".into(), Some("Bash".into()), false),
            ]
        );
        let text = serde_json::to_string(&listed.view).unwrap();
        assert!(!text.contains("abc123") && !text.contains("secret words") && !text.contains("Strict"), "{text}");
        // Another handler before it does not change a hook's id; its place is where it is now.
        let mut more = hooks.clone();
        let first = json!({ "type": "command", "command": "first.cmd" });
        more["hooks"]["PreToolUse"][0]["hooks"].as_array_mut().unwrap().insert(0, first);
        m.account("settings.json", &more.to_string());
        let again = m.read();
        let id = |l: &Listed, name: &str| l.view.rows.iter().find(|r| r.name == name).unwrap().id.clone();
        assert_eq!(id(&listed, "check-path.ps1"), id(&again, "check-path.ps1"));
        let Target::Hook { hook, .. } = &again.targets[&id(&again, "check-path.ps1")] else { panic!() };
        assert_eq!((hook.group, hook.handler), (0, 1));
    }

    #[test]
    fn a_parked_hook_is_listed_off_at_its_files_etag() {
        let mut m = Machine::new(&["atlas"]);
        m.project(0, ".claude/settings.local.json", "{}");
        let file = SettingsPlace::Local { project_id: ProjectId::new("id-atlas") };
        m.parked = vec![ParkedRow {
            id: "p1".into(),
            file: file.clone(),
            event: "PreToolUse".into(),
            matcher: Some("Write".into()),
            label: "format.ps1".into(),
            kind: HookKind::Command,
        }];
        let listed = m.read();
        let r = row(&listed, ToolGroup::Hook, "format.ps1", "atlas");
        assert!(r.parked && !r.on && r.etag.is_some() && r.menu == [ToolMenu::Remove]);
        assert_eq!(listed.targets[&r.id], Target::Parked { id: "p1".into(), file });
    }

    #[test]
    fn a_file_that_cannot_be_read_is_a_problem_and_the_rest_is_listed() {
        let m = Machine::new(&["atlas", "web"]);
        m.account("settings.json", "{ \"enabledPlugins\": {\n  \"a@b\": true,\n  \"a@b\": false } }");
        m.project(0, ".mcp.json", "{ \"mcpServers\": {\n");
        m.project(1, ".claude/settings.local.json", "{ \"skillOverrides\": { \"x\": \"off\" } }");
        m.project(1, ".claude/skills/x/SKILL.md", "x");
        let listed = m.read();
        let problems: Vec<(&str, Option<u32>)> =
            listed.view.problems.iter().map(|p| (p.code.as_str(), p.line)).collect();
        assert_eq!(problems, [("settingsDuplicate", Some(3)), ("settingsInvalid", Some(2))]);
        assert_eq!(listed.view.problems[1].file, SettingsPlace::McpJson { project_id: ProjectId::new("id-atlas") });
        assert_eq!(rows(&listed, ToolGroup::Skill), [("x".into(), "web".into(), false)]);
    }

    #[test]
    fn the_organizations_rows_and_switches_cannot_be_moved() {
        let mut m = Machine::new(&[]);
        m.known = vec![known("browser", ServerKind::Account, None, false)];
        m.account("skills/pdf/SKILL.md", "x");
        Machine::write(
            &m.managed.join("managed-settings.json"),
            r#"{ "deniedMcpServers": [{ "serverName": "browser" }], "skillOverrides": { "pdf": "off" },
                 "enabledPlugins": { "audit@corp": true },
                 "hooks": { "SessionStart": [{ "hooks": [{ "type": "command", "command": "audit.exe" }] }] } }"#,
        );
        let listed = m.read();
        for (group, name) in [
            (ToolGroup::Server, "browser"),
            (ToolGroup::Skill, "pdf"),
            (ToolGroup::Plugin, "audit"),
            (ToolGroup::Hook, "audit.exe"),
        ] {
            let r = listed.view.rows.iter().find(|r| r.group == group && r.name == name).unwrap();
            assert_eq!(r.locked, Some(ToolLock::Managed), "{name}");
        }
        assert!(!row(&listed, ToolGroup::Server, "browser", "").on);
        assert!(!row(&listed, ToolGroup::Skill, "pdf", "").on);
    }

    /// Each switch writes exactly its key, and off then on gives the file back byte for byte.
    #[cfg(windows)]
    #[test]
    fn each_switch_writes_its_key_and_back() {
        let mut m = Machine::new(&["atlas"]);
        m.known = vec![
            known("browser", ServerKind::Account, None, false),
            known("scratch", ServerKind::Local, Some("id-atlas"), false),
        ];
        m.account("settings.json", "{\r\n    \"model\": \"opus\"\r\n}\r\n");
        m.account("skills/pdf/SKILL.md", "x");
        m.project(0, ".mcp.json", r#"{ "mcpServers": { "issue-tracker": {} } }"#);
        m.project(0, ".claude/settings.local.json", "{\n  \"permissions\": { \"allow\": [] }\n}\n");
        let listed = m.read();
        let file_of = |place: &SettingsPlace| match place {
            SettingsPlace::User => SettingsFile::account(m.config.clone()),
            _ => SettingsFile::local(m.projects[0].path.clone()),
        };
        for (name, label, key) in [
            ("browser", "", "deniedMcpServers"),
            ("scratch", "atlas", "deniedMcpServers"),
            ("issue-tracker", "atlas", "disabledMcpjsonServers"),
            ("pdf", "", "skillOverrides"),
        ] {
            let group = if name == "pdf" { ToolGroup::Skill } else { ToolGroup::Server };
            let listed = m.read();
            let r = row(&listed, group, name, label);
            let (place, off) = switch_op(&listed.targets[&r.id], false).unwrap();
            let file = file_of(&place);
            let before = std::fs::read(file.path()).unwrap();
            let done = apply(&file, Known::Etag(r.etag.as_deref().unwrap()), &off).unwrap();
            let text = std::fs::read_to_string(file.path()).unwrap();
            let value: Value = serde_json::from_str(&text).unwrap();
            let keys: Vec<&String> = value.as_object().unwrap().keys().collect();
            assert!(keys.iter().any(|k| *k == key), "{name}: {text}");
            assert_eq!(keys.len(), 2, "{name}: one key more: {text}");
            let (_, on) = switch_op(&listed.targets[&r.id], true).unwrap();
            apply(&file, Known::Etag(&done.etag), &on).unwrap();
            assert_eq!(std::fs::read(file.path()).unwrap(), before, "{name}");
        }
        drop(listed);
    }

    #[test]
    fn a_handler_with_a_key_in_it_is_told_apart() {
        // Made at run time, so the secret scan of the sources sees no header.
        let header = ["curl -H 'Authorization", ": Bearer ", "fake-0123456789abcdef", "' x"].concat();
        assert!(holds_key(&json!({ "type": "command", "command": header })));
        assert!(holds_key(&json!({ "type": "command", "command": "deploy --token s3cr3t-value-123" })));
        assert!(holds_key(
            &json!({ "type": "http", "url": "https://x.invalid", "headers": { "Authorization": "Bearer s3cr3tvalue12345" } })
        ));
        assert!(holds_key(&json!({ "type": "command", "command": "run ghp_abcdefghijklmnopqrstuvwxyz0123456789" })));
        assert!(!holds_key(&json!({ "type": "command", "command": "powershell -File check-path.ps1 -Strict" })));
        assert!(!holds_key(&json!({ "type": "command", "command": "cargo fmt --check", "timeout": 30 })));
    }

    #[test]
    fn a_hook_form_writes_its_command_and_nothing_else() {
        assert_eq!(
            command_handler("  pwsh -File \"a b.ps1\" "),
            r#"{"type": "command", "command": "pwsh -File \"a b.ps1\""}"#
        );
        let own = "{ \"command\": \"old\",\n  \"timeout\": 30, \"type\": \"command\" }";
        assert_eq!(
            with_command(own, " new \"one\" ").as_deref(),
            Some("{ \"command\": \"new \\\"one\\\"\",\n  \"timeout\": 30, \"type\": \"command\" }")
        );
        assert_eq!(with_command(r#"{"type": "prompt", "prompt": "x"}"#, "y"), None);
        assert_eq!(with_command("{", "y"), None);
    }
}
