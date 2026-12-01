//! The extension files a folder loads, for the trust gate.
//!
//! Claude Code loads project skills, commands, agents, output styles, rules and saved
//! workflows from the cwd **and every parent up to the repository root**, and nested
//! `.claude\skills` once it touches a subfolder. A skill's or command's frontmatter `hooks`
//! and `allowed-tools` apply under untrusted `-p`, and its injected commands run while it
//! renders. So every such file is listed, its contents are hashed into the fingerprint, and
//! its frontmatter ([`super::frontmatter`]) becomes items: hooks, pre-approved tools,
//! injected commands, agents' MCP servers and permission modes.
//!
//! Scanned places:
//! - the cwd and its parents up to the first folder with `.git` (a repository or a
//!   worktree); outside a repository up to the folder below the user's home (or the drive
//!   root outside the home);
//! - folders below the cwd down to [`NESTED_DEPTH`] for `.claude\skills`, never entering
//!   `.git`, `node_modules`, `target` or a link;
//! - on a structured resume, the conversation's mods folder ([`session_mods`]).
//!
//! Entries with a protected name (hard constraint 2: `.credentials.json`, `.claude.json`,
//! `backups`, ...) are listed by name and never opened. Every walk is bounded (entries per
//! folder, depth, folders visited); a cut walk is listed, never trusted silently.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};

use super::frontmatter::{self, Frontmatter};
use super::{MAX_FILE_BYTES, TrustItem, clip, hook_items, item, mcp_items, read_json};

/// Folder levels below the cwd searched for nested `.claude\skills`.
pub const NESTED_DEPTH: usize = 4;
/// Folders the nested search visits at most.
pub const MAX_NESTED_DIRS: usize = 20_000;
/// Folder names the nested search never enters.
pub const NESTED_SKIP: &[&str] = &[".git", "node_modules", "target"];
/// Entries listed per extension folder (and files hashed per skill or mod folder).
pub const MAX_ENTRIES: usize = 500;
/// Depth of the recursive extension folders (commands, agents, rules, workflows).
const MAX_FOLDER_DEPTH: usize = 6;
/// Folders one extension walk (a skill or mod folder, a recursive extension folder)
/// visits at most; links and empty folders count too, so a walk stays small.
pub const MAX_WALK_DIRS: usize = 2_000;
/// Files larger than this are fingerprinted by size and time, not by content.
const MAX_HASHED_BYTES: u64 = 1 << 20;

/// A scanned folder: the cwd, a parent, or a nested folder below the cwd.
#[derive(Clone, Debug)]
pub(super) struct Place {
    pub dir: PathBuf,
    /// The folder relative to the cwd, as a source prefix (`""`, `..\`, `packages\app\`).
    pub rel: String,
    /// `parent` or `nested` (none for the cwd).
    pub flag: Option<&'static str>,
}

impl Place {
    fn source(&self, tail: &str) -> String {
        format!("{}{tail}", self.rel)
    }

    fn mark(&self, mut it: TrustItem) -> TrustItem {
        self.mark_mut(&mut it);
        it
    }

    fn mark_mut(&self, it: &mut TrustItem) {
        if let Some(f) = self.flag {
            it.add_flag(f);
        }
    }
}

/// True for a name hard constraint 2 protects: never opened, listed by name only.
pub(super) fn protected(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    crate::profiles::SKIP_PREFIXES.iter().any(|p| {
        let stem = p.trim_end_matches('/');
        n == stem || (!p.ends_with('/') && n.starts_with(stem))
    })
}

fn same_path(a: &Path, b: &Path) -> bool {
    a.as_os_str()
        .to_string_lossy()
        .trim_end_matches('\\')
        .eq_ignore_ascii_case(b.as_os_str().to_string_lossy().trim_end_matches('\\'))
}

/// The cwd and its parents that Claude Code loads project extensions from (module docs).
pub(super) fn layers(cwd: &Path, home: Option<&Path>) -> Vec<Place> {
    let mut out = Vec::new();
    let mut dir = Some(cwd);
    let mut up = 0usize;
    while let Some(d) = dir {
        if up > 0 && home.is_some_and(|h| same_path(d, h)) {
            break;
        }
        out.push(Place {
            dir: d.to_path_buf(),
            rel: r"..\".repeat(up),
            flag: if up == 0 { None } else { Some("parent") },
        });
        if d.join(".git").exists() {
            break;
        }
        dir = d.parent();
        up += 1;
        if up > 64 {
            break;
        }
    }
    out
}

/// `sha256` hex of `bytes`.
pub(super) fn hex_digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// Size and modification time (for files that are not hashed).
fn stamp(meta: &std::fs::Metadata) -> String {
    let secs =
        meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
    format!("size:{}:{secs}", meta.len())
}

/// A file's fingerprint part: its content hash, or a stamp for a large file.
fn file_digest(path: &Path) -> String {
    match std::fs::metadata(path) {
        Ok(m) if m.len() > MAX_HASHED_BYTES => stamp(&m),
        Ok(_) => std::fs::read(path).map_or_else(|_| "unreadable".into(), |b| hex_digest(&b)),
        Err(_) => "unreadable".into(),
    }
}

/// One folder entry.
struct Entry {
    name: String,
    path: PathBuf,
    link: bool,
    dir: bool,
}

/// The entries of `dir`, sorted by name, at most [`MAX_ENTRIES`]; `true` when cut.
fn entries(dir: &Path) -> (Vec<Entry>, bool) {
    let Ok(read) = std::fs::read_dir(dir) else { return (Vec::new(), false) };
    let mut out: Vec<Entry> = read
        .flatten()
        .map(|e| {
            let ft = e.file_type().ok();
            let link = ft.is_some_and(|t| t.is_symlink());
            let path = e.path();
            // A link counts as a folder when its target is one (followed on purpose).
            let dir = if link { path.is_dir() } else { ft.is_some_and(|t| t.is_dir()) };
            Entry { name: e.file_name().to_string_lossy().into_owned(), path, link, dir }
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    let cut = out.len() > MAX_ENTRIES;
    out.truncate(MAX_ENTRIES);
    (out, cut)
}

/// A link's resolved target, for the dialog and the fingerprint (`None` when broken).
fn resolve(path: &Path) -> Option<String> {
    let t = std::fs::canonicalize(path).ok()?;
    let s = t.display().to_string();
    Some(s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s))
}

/// Content hashes of the files below `dir` (links are recorded, not followed), skipping
/// `skip` at the top; at most [`MAX_ENTRIES`] files in [`MAX_WALK_DIRS`] folders.
/// `(hashes, cut)`.
fn tree(dir: &Path, skip: Option<&str>) -> (Map<String, Value>, bool) {
    let mut out = Map::new();
    let mut stack = vec![(dir.to_path_buf(), String::new(), 0usize)];
    let mut visited = 0usize;
    while let Some((d, rel, depth)) = stack.pop() {
        visited += 1;
        let (list, cut) = entries(&d);
        if cut || visited > MAX_WALK_DIRS {
            return (out, true);
        }
        for e in list.into_iter().rev() {
            let key = format!("{rel}{}", e.name);
            if depth == 0 && skip.is_some_and(|s| e.name.eq_ignore_ascii_case(s)) {
                continue;
            }
            if protected(&e.name) {
                out.insert(key, json!("protected"));
            } else if e.link {
                out.insert(key, json!(format!("link:{}", resolve(&e.path).unwrap_or_default().to_lowercase())));
            } else if e.dir {
                if depth < MAX_FOLDER_DEPTH && !NESTED_SKIP.iter().any(|s| e.name.eq_ignore_ascii_case(s)) {
                    stack.push((e.path, format!(r"{key}\"), depth + 1));
                } else {
                    out.insert(key, json!("folder"));
                }
            } else {
                out.insert(key, json!(file_digest(&e.path)));
            }
            if out.len() > MAX_ENTRIES {
                return (out, true);
            }
        }
    }
    (out, false)
}

/// The kinds of files with frontmatter.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Ext {
    Skill,
    Command,
    Agent,
}

impl Ext {
    fn kind(self) -> &'static str {
        match self {
            Ext::Skill => "skill",
            Ext::Command => "command",
            Ext::Agent => "agent",
        }
    }

    /// The frontmatter keys the canonical form keeps and the dialog shows.
    fn keys(self) -> &'static [&'static str] {
        match self {
            Ext::Skill | Ext::Command => &[
                "hooks",
                "allowed-tools",
                "disallowed-tools",
                "model",
                "context",
                "agent",
                "disable-model-invocation",
                "shell",
            ],
            Ext::Agent => &["mcpServers", "hooks", "permissionMode", "tools", "disallowedTools", "model"],
        }
    }
}

/// A frontmatter value as one line (`Bash(git *), Read`).
fn value_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(value_text).collect::<Vec<_>>().join(", "),
        other => other.to_string(),
    }
}

fn non_empty(v: &Value) -> bool {
    match v {
        Value::Null | Value::Bool(false) => false,
        Value::String(s) => !s.trim().is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(m) => !m.is_empty(),
        _ => true,
    }
}

/// Reads one skill, command or agent file: its item, the items its frontmatter adds
/// (hooks, injected commands, an agent's MCP servers), and its canonical part.
fn extension_file(
    ext: Ext,
    path: &Path,
    source: &str,
    name: &str,
    place: &Place,
    link: Option<&str>,
    items: &mut Vec<TrustItem>,
) -> Map<String, Value> {
    let mut canon = Map::new();
    let mut main = place.mark(item(ext.kind(), source, name, None));
    let mut detail: Vec<String> = Vec::new();
    if let Some(target) = link {
        main = main.flag("symlink");
        detail.push(format!("→ {target}"));
        canon.insert("link".into(), json!(target.to_lowercase()));
    }
    let meta = std::fs::metadata(path);
    let bytes = match &meta {
        Ok(m) if m.is_file() && m.len() <= MAX_FILE_BYTES => std::fs::read(path).ok(),
        _ => None,
    };
    let Some(bytes) = bytes else {
        let too_large = meta.as_ref().is_ok_and(|m| m.len() > MAX_FILE_BYTES);
        canon.insert("sha256".into(), json!(meta.as_ref().map_or_else(|_| "unreadable".into(), stamp)));
        main = main.flag(if too_large { "tooLarge" } else { "unreadable" });
        main.detail = (!detail.is_empty()).then(|| detail.join(" · "));
        items.push(main);
        return canon;
    };
    canon.insert("sha256".into(), json!(hex_digest(&bytes)));
    let text = String::from_utf8_lossy(&bytes);
    let (fm, body) = frontmatter::split(&text);
    let mut sub = Vec::new();
    match fm {
        Frontmatter::Absent => {}
        Frontmatter::TooLarge => {
            main = main.flag("tooLarge");
            canon.insert("frontmatter".into(), json!("tooLarge"));
        }
        Frontmatter::Invalid => {
            main = main.flag("badHeader");
            canon.insert("frontmatter".into(), json!("invalid"));
        }
        Frontmatter::Parsed(m) => {
            let mut kept = Map::new();
            for key in ext.keys() {
                let Some(v) = m.get(*key) else { continue };
                kept.insert((*key).to_string(), v.clone());
                if !non_empty(v) && *key != "disable-model-invocation" {
                    continue;
                }
                match *key {
                    "hooks" => {
                        main = main.flag("hooks");
                        let before = sub.len();
                        hook_items(v, source, &mut sub);
                        for h in &mut sub[before..] {
                            place.mark_mut(h);
                            if ext == Ext::Agent {
                                // Agent-file hooks need the CLI's own trust (since 2.1.218).
                                h.applies = super::APPLIES_CLI_TRUST.into();
                            }
                        }
                    }
                    "mcpServers" => {
                        main = main.flag("mcpServers");
                        let mut names = Vec::new();
                        for (server, def) in inline_servers(v) {
                            match def {
                                // An inline server starts once the CLI trusts the folder.
                                Some(d) => {
                                    let it = item("mcpServer", source, &server, Some(super::server_detail(&d)));
                                    sub.push(place.mark(it).applies_after_cli_trust().flag("agent"));
                                }
                                // A name refers to a server configured elsewhere.
                                None => names.push(server),
                            }
                        }
                        if !names.is_empty() {
                            detail.push(format!("mcpServers: {}", names.join(", ")));
                        }
                    }
                    "allowed-tools" => {
                        main = main.flag("allowedTools");
                        detail.push(format!("allowed-tools: {}", value_text(v)));
                    }
                    "permissionMode" => {
                        main = main.flag("permissionMode");
                        detail.push(format!("permissionMode: {}", value_text(v)));
                    }
                    "context" if value_text(v) == "fork" => {
                        main = main.flag("contextFork");
                        detail.push("context: fork".into());
                    }
                    "disable-model-invocation" => {
                        if v.as_bool() == Some(true) {
                            detail.push("disable-model-invocation".into());
                        }
                    }
                    other => detail.push(format!("{other}: {}", value_text(v))),
                }
            }
            canon.insert("frontmatter".into(), Value::Object(kept));
        }
    }
    if ext != Ext::Agent {
        let injected = frontmatter::injected_commands(body);
        if !injected.is_empty() {
            main = main.flag("injected");
            for cmd in &injected {
                sub.push(place.mark(item("injected", source, name, Some(clip(cmd, 500)))));
            }
            canon.insert("injected".into(), json!(injected));
        }
    }
    main.detail = (!detail.is_empty()).then(|| clip(&detail.join(" · "), 500));
    items.push(main);
    items.extend(sub);
    canon
}

/// An agent's `mcpServers`: inline definitions (`{name: {command...}}` or a list of
/// `{name: def}` maps) with their definition; plain names refer to configured servers.
fn inline_servers(v: &Value) -> Vec<(String, Option<Value>)> {
    let mut out = Vec::new();
    match v {
        Value::Object(m) => out.extend(m.iter().map(|(k, d)| (k.clone(), Some(d.clone())))),
        Value::Array(a) => {
            for x in a {
                match x {
                    Value::Object(m) => out.extend(m.iter().map(|(k, d)| (k.clone(), Some(d.clone())))),
                    Value::String(name) => out.push((name.clone(), None)),
                    _ => {}
                }
            }
        }
        Value::String(name) => out.push((name.clone(), None)),
        _ => {}
    }
    out
}

/// An item for a walk that stopped at a cap (never trusted silently).
fn cut_item(place: &Place, folder: &str, items: &mut Vec<TrustItem>) {
    let it = item("unreadable", &place.source(folder), folder, Some(format!("more than {MAX_ENTRIES} entries")));
    items.push(place.mark(it).flag("truncated"));
}

/// `<place>\.claude\skills\<name>\SKILL.md`, each skill folder followed when it is a link.
fn skills(place: &Place, items: &mut Vec<TrustItem>) -> Value {
    let dir = place.dir.join(".claude").join("skills");
    let mut canon = Map::new();
    let (list, cut) = entries(&dir);
    for e in list {
        let folder = format!(r".claude\skills\{}", e.name);
        if protected(&e.name) {
            items.push(place.mark(item("skill", &place.source(&folder), &e.name, None)).flag("protected"));
            canon.insert(e.name, json!("protected"));
            continue;
        }
        let target = if e.link { resolve(&e.path) } else { None };
        if e.link && target.is_none() {
            let it = item("unreadable", &place.source(&folder), &e.name, Some("broken link".into()));
            items.push(place.mark(it).flag("symlink"));
            canon.insert(e.name, json!("brokenLink"));
            continue;
        }
        if !e.dir {
            canon.insert(e.name, json!("file"));
            continue;
        }
        let skill_md = e.path.join("SKILL.md");
        if !skill_md.is_file() {
            canon.insert(e.name, json!({ "missing": true }));
            continue;
        }
        let source = place.source(&format!(r"{folder}\SKILL.md"));
        let mut c = extension_file(Ext::Skill, &skill_md, &source, &e.name, place, target.as_deref(), items);
        let (files, files_cut) = tree(&e.path, Some("SKILL.md"));
        if files_cut {
            cut_item(place, &folder, items);
            c.insert("filesCut".into(), json!(true));
        }
        c.insert("files".into(), Value::Object(files));
        canon.insert(e.name, Value::Object(c));
    }
    if cut {
        cut_item(place, r".claude\skills", items);
        canon.insert("\u{0}cut".into(), json!(true));
    }
    Value::Object(canon)
}

/// The files of a recursive extension folder (links followed, bounded by depth and by
/// [`MAX_WALK_DIRS`]), matching `want`, as `(relative path, path, link target)`; `true`
/// when cut.
fn files(dir: &Path, want: fn(&str) -> bool) -> (Vec<(String, PathBuf, Option<String>)>, bool) {
    let mut out = Vec::new();
    let mut stack = vec![(dir.to_path_buf(), String::new(), 0usize)];
    let mut cut = false;
    let mut visited = 0usize;
    while let Some((d, rel, depth)) = stack.pop() {
        visited += 1;
        if visited > MAX_WALK_DIRS {
            cut = true;
            break;
        }
        let (list, c) = entries(&d);
        cut |= c;
        for e in list.into_iter().rev() {
            if protected(&e.name) {
                continue;
            }
            let key = format!("{rel}{}", e.name);
            if e.dir {
                if depth < MAX_FOLDER_DEPTH {
                    stack.push((e.path, format!(r"{key}\"), depth + 1));
                }
            } else if want(&e.name) {
                let target = if e.link { resolve(&e.path) } else { None };
                out.push((key, e.path, target));
            }
        }
        if out.len() > MAX_ENTRIES {
            out.truncate(MAX_ENTRIES);
            cut = true;
            break;
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    (out, cut)
}

fn is_md(name: &str) -> bool {
    Path::new(name).extension().is_some_and(|e| e.eq_ignore_ascii_case("md"))
}

fn any_file(_: &str) -> bool {
    true
}

/// A relative text of the report (`a\b\`, `.claude\CLAUDE.md`: `\` on every OS, so the
/// fingerprint is the same everywhere) below `dir`, one component per part.
fn join_rel(dir: &Path, rel: &str) -> PathBuf {
    rel.split('\\').filter(|p| !p.is_empty()).fold(dir.to_path_buf(), |path, part| path.join(part))
}

/// `frontend\component.md` → `frontend/component`.
fn display_name(rel: &str) -> String {
    let stem = if is_md(rel) { &rel[..rel.len() - 3] } else { rel };
    stem.replace('\\', "/")
}

/// One recursive extension folder (`commands`, `agents`, `output-styles`, `rules`,
/// `workflows`).
fn folder(place: &Place, sub: &str, items: &mut Vec<TrustItem>) -> Value {
    let dir = place.dir.join(".claude").join(sub);
    let (kind, ext, want): (&str, Option<Ext>, fn(&str) -> bool) = match sub {
        "commands" => ("command", Some(Ext::Command), is_md),
        "agents" => ("agent", Some(Ext::Agent), is_md),
        "output-styles" => ("outputStyle", None, is_md),
        "rules" => ("rule", None, is_md),
        _ => ("workflow", None, any_file),
    };
    let (list, cut) = files(&dir, want);
    let mut canon = Map::new();
    for (rel, path, target) in list {
        let source = place.source(&format!(r".claude\{sub}\{rel}"));
        let name = display_name(&rel);
        let part = match ext {
            Some(ext) => Value::Object(extension_file(ext, &path, &source, &name, place, target.as_deref(), items)),
            None => {
                let mut it = place.mark(item(kind, &source, &name, None));
                if let Some(t) = &target {
                    it = it.flag("symlink");
                    it.detail = Some(format!("→ {t}"));
                }
                items.push(it);
                // Rules are instructions: listed by presence, like CLAUDE.md.
                if sub == "rules" { json!(true) } else { json!(file_digest(&path)) }
            }
        };
        canon.insert(rel, part);
    }
    if cut {
        cut_item(place, &format!(r".claude\{sub}"), items);
        canon.insert("\u{0}cut".into(), json!(true));
    }
    Value::Object(canon)
}

/// Everything one place contributes: `.mcp.json`, instruction files and the extension
/// folders.
pub(super) fn layer(place: &Place, items: &mut Vec<TrustItem>) -> Value {
    let mut canon = Map::new();
    canon.insert("path".into(), json!(place.rel));
    let mcp = place.dir.join(".mcp.json");
    let source = place.source(".mcp.json");
    match read_json(&mcp) {
        Ok(Some(v)) => {
            let servers = v.get("mcpServers").cloned().unwrap_or(Value::Null);
            let before = items.len();
            mcp_items(&servers, &source, items);
            for it in &mut items[before..] {
                place.mark_mut(it);
            }
            canon.insert(".mcp.json".into(), servers);
        }
        Ok(None) => {}
        Err(()) => {
            items.push(place.mark(item("unreadable", &source, ".mcp.json", None)));
            canon.insert(
                ".mcp.json".into(),
                json!(std::fs::metadata(&mcp).map_or_else(|_| "unreadable".into(), |m| stamp(&m))),
            );
        }
    }
    let mut instructions = Vec::new();
    for rel in ["CLAUDE.md", r".claude\CLAUDE.md", "CLAUDE.local.md"] {
        if join_rel(&place.dir, rel).is_file() {
            let source = place.source(rel);
            items.push(place.mark(item("instructions", &source, &source, None)));
            instructions.push(json!(rel));
        }
    }
    canon.insert("instructions".into(), Value::Array(instructions));
    if place.dir.join(".claude").is_dir() {
        canon.insert("skills".into(), skills(place, items));
        for sub in ["commands", "agents", "output-styles", "rules", "workflows"] {
            canon.insert(sub.into(), folder(place, sub, items));
        }
    }
    Value::Object(canon)
}

/// Nested `.claude\skills` below the cwd (module docs).
pub(super) fn nested(cwd: &Path, items: &mut Vec<TrustItem>) -> Value {
    let mut found: Vec<String> = Vec::new();
    let mut queue = VecDeque::from([(cwd.to_path_buf(), String::new(), 0usize)]);
    let mut visited = 0usize;
    let mut cut = false;
    'walk: while let Some((dir, rel, depth)) = queue.pop_front() {
        let Ok(read) = std::fs::read_dir(&dir) else { continue };
        let mut subdirs = Vec::new();
        for e in read.flatten() {
            let Ok(ft) = e.file_type() else { continue };
            let name = e.file_name().to_string_lossy().into_owned();
            if name.eq_ignore_ascii_case(".claude") {
                if depth > 0 && (ft.is_dir() || ft.is_symlink()) && e.path().join("skills").is_dir() {
                    found.push(rel.clone());
                }
                continue;
            }
            if !ft.is_dir()
                || depth >= NESTED_DEPTH
                || NESTED_SKIP.iter().any(|s| name.eq_ignore_ascii_case(s))
                || protected(&name)
            {
                continue;
            }
            subdirs.push(name);
        }
        subdirs.sort();
        for s in subdirs {
            visited += 1;
            if visited > MAX_NESTED_DIRS {
                cut = true;
                break 'walk;
            }
            queue.push_back((dir.join(&s), format!(r"{rel}{s}\"), depth + 1));
        }
    }
    found.sort();
    let mut canon = Map::new();
    for rel in found {
        let place = Place { dir: join_rel(cwd, &rel), rel: rel.clone(), flag: Some("nested") };
        canon.insert(rel, skills(&place, items));
    }
    if cut {
        let it = item("unreadable", "", "nested folders", Some(format!("stopped after {MAX_NESTED_DIRS} folders")));
        items.push(it.flag("truncated"));
        canon.insert("\u{0}cut".into(), json!(true));
    }
    Value::Object(canon)
}

/// The mods a structured resume of a conversation loads from its own mods folder without
/// asking (`<config>\dev-mods\<conversation id>\<mod>\`), the model can write them.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SessionMods {
    pub items: Vec<TrustItem>,
    /// Over the mods' files; `None` when there are no mods.
    pub fingerprint: Option<String>,
}

/// Lists the mods of `conversation_id` (a UUID; anything else has none) in the profile's
/// config folder `config_dir`. Only `dev-mods\<id>\` is read, never the credential files.
pub fn session_mods(config_dir: &Path, conversation_id: &str) -> SessionMods {
    let Some(id) = crate::vendor::session_id(conversation_id) else { return SessionMods::default() };
    let dir = config_dir.join("dev-mods").join(&id);
    let source = format!(r"dev-mods\{id}");
    let (list, cut) = entries(&dir);
    let mut items = Vec::new();
    let mut canon = Map::new();
    for e in list {
        if protected(&e.name) || !e.dir {
            continue;
        }
        let (files, files_cut) = tree(&e.path, None);
        let mut it = item("sessionMod", &source, &e.name, Some(format!("{} files", files.len())));
        if e.link {
            it = it.flag("symlink");
        }
        if files_cut {
            it = it.flag("truncated");
        }
        items.push(it);
        canon.insert(e.name, Value::Object(files));
    }
    if cut {
        items.push(
            item("unreadable", &source, "dev-mods", Some(format!("more than {MAX_ENTRIES} entries"))).flag("truncated"),
        );
        canon.insert("\u{0}cut".into(), json!(true));
    }
    let fingerprint = (!items.is_empty()).then(|| super::fingerprint(&json!({ "sessionMods": canon })));
    SessionMods { items, fingerprint }
}
