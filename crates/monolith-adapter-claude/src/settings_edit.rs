//! The settings writer: the one place that changes a settings file of Claude Code,
//! one entry per click of the user.
//!
//! - **Which files.** The account's `settings.json`, a project's `.claude\settings.json` and its
//!   `.claude\settings.local.json` ([`SettingsFile`]; nothing else can be named). Never a managed
//!   file, `.mcp.json`, `.claude.json` or a credential file name (hard constraint 2).
//! - **Which changes.** [`SettingsOp`]: a permission rule, a skill or server switched off, a hook.
//!   The page never sends JSON.
//! - **How.** The folder chain is held without following links ([`monolith_workspace::held`]); the
//!   file is at most [`MAX_BYTES`] of UTF-8 (a BOM is kept) and strict JSON; the caller's `etag`
//!   (SHA-256 of the bytes it saw) must still match. The edit changes the bytes of the entry and
//!   its separator only ([`crate::json_edit`]); then the new text must parse to exactly the old
//!   value with the operation applied, else nothing is written. The bytes on disk are compared once
//!   more right before they are replaced.
//! - **No copies.** A settings file may hold secrets in `env`: there is no backup. Undo is the
//!   inverse operation on the one entry, held in memory.
//! - Nothing here logs a path, a rule, a command or a parser's message.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use monolith_core::permissions::MAX_RAW;
use monolith_core::workspace::FsErrorCode;
use monolith_core::{Profile, RuleBehavior};
use monolith_workspace::held::{self, HeldError};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use crate::ClaudeAdapter;
use crate::extcli::is_own_setup;
use crate::json_edit::{self, Cut, Json, JsonError, Node, Splice, Style};
use crate::structured::UserAction;

/// A settings file larger than this is not edited (nor listed).
pub const MAX_BYTES: u64 = 1 << 20;
/// The `etag` of a file that is not there.
pub const NO_FILE: &str = "none";

/// Why a settings file was not read or not changed.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum SettingsError {
    #[error("the file changed; nothing was written")]
    Changed,
    #[error("the file is not valid JSON, line {line}")]
    Invalid { line: u32 },
    #[error("the file has the same key twice, line {line}")]
    Duplicate { line: u32 },
    #[error("the file is too large")]
    TooLarge,
    #[error("the file is marked read-only")]
    ReadOnly,
    #[error("the file is a link")]
    Link,
    #[error("the file is open in another program")]
    Busy,
    #[error("the change could not be checked; nothing was written")]
    Verify,
    #[error("your organization set it")]
    Managed,
    #[error("it is not there any more")]
    NotFound,
    #[error("this changes your own Claude Code setup outside Monolith; confirm it first")]
    OwnSetup,
    #[error("the file cannot be opened here")]
    Denied,
}

impl SettingsError {
    pub fn code(self) -> &'static str {
        match self {
            SettingsError::Changed => "settingsChanged",
            SettingsError::Invalid { .. } => "settingsInvalid",
            SettingsError::Duplicate { .. } => "settingsDuplicate",
            SettingsError::TooLarge => "settingsTooLarge",
            SettingsError::ReadOnly => "settingsReadOnly",
            SettingsError::Link => "settingsLink",
            SettingsError::Busy => "settingsBusy",
            SettingsError::Verify => "settingsVerify",
            SettingsError::Managed => "managed",
            SettingsError::NotFound => "notFound",
            SettingsError::OwnSetup => "ownSetup",
            SettingsError::Denied => "denied",
        }
    }

    /// The line it stopped at.
    pub fn line(self) -> Option<u32> {
        match self {
            SettingsError::Invalid { line } | SettingsError::Duplicate { line } => Some(line),
            _ => None,
        }
    }
}

impl From<HeldError> for SettingsError {
    fn from(e: HeldError) -> SettingsError {
        match e {
            HeldError::Link => SettingsError::Link,
            HeldError::Code(code) => match code {
                FsErrorCode::NotFound => SettingsError::NotFound,
                FsErrorCode::Conflict => SettingsError::Changed,
                FsErrorCode::TooLarge => SettingsError::TooLarge,
                FsErrorCode::InUse => SettingsError::Busy,
                FsErrorCode::ReadOnly => SettingsError::ReadOnly,
                _ => SettingsError::Denied,
            },
        }
    }
}

impl From<JsonError> for SettingsError {
    fn from(e: JsonError) -> SettingsError {
        match e {
            JsonError::Invalid { line } => SettingsError::Invalid { line },
            JsonError::Duplicate { line } => SettingsError::Duplicate { line },
            JsonError::TooDeep { .. } => SettingsError::TooLarge,
        }
    }
}

// ---------------------------------------------------------------------------------------
// The files
// ---------------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum Layer {
    Account,
    Shared,
    Local,
}

/// One of the files this writes.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct SettingsFile {
    folder: PathBuf,
    layer: Layer,
}

impl SettingsFile {
    /// An account's own, in its settings folder.
    pub fn account(config_dir: PathBuf) -> SettingsFile {
        SettingsFile { folder: config_dir, layer: Layer::Account }
    }

    /// A project's, shared with its repository.
    pub fn shared(project: PathBuf) -> SettingsFile {
        SettingsFile { folder: project, layer: Layer::Shared }
    }

    /// A project's, this user's own.
    pub fn local(project: PathBuf) -> SettingsFile {
        SettingsFile { folder: project, layer: Layer::Local }
    }

    fn rel(&self) -> &'static [&'static str] {
        match self.layer {
            Layer::Account => &["settings.json"],
            Layer::Shared => &[".claude", "settings.json"],
            Layer::Local => &[".claude", "settings.local.json"],
        }
    }

    pub fn path(&self) -> PathBuf {
        self.rel().iter().fold(self.folder.clone(), |p, part| p.join(part))
    }

    /// The file in its folder, with `/`.
    pub fn rel_path(&self) -> String {
        self.rel().join("/")
    }

    /// The account's own: the CLI's commands of the account write it too.
    pub fn is_account(&self) -> bool {
        self.layer == Layer::Account
    }

    /// A project's file this user alone has: Git should not list it.
    pub fn is_local(&self) -> bool {
        self.layer == Layer::Local
    }

    /// The part of the trust gate's fingerprint it makes ([`crate::trust`]).
    pub fn trust_source(&self) -> Option<&'static str> {
        match self.layer {
            Layer::Account => None,
            Layer::Shared => Some(r".claude\settings.json"),
            Layer::Local => Some(r".claude\settings.local.json"),
        }
    }

    /// The file as it is now (blocking). One that is not there reads as an empty object.
    pub fn read(&self) -> Result<SettingsText, SettingsError> {
        match held::open(&self.folder, self.rel(), MAX_BYTES) {
            Ok(held) => SettingsText::of(held.bytes()),
            // Not even its folder is there.
            Err(HeldError::Code(FsErrorCode::NotFound)) => SettingsText::of(None),
            Err(e) => Err(e.into()),
        }
    }
}

const BOM: char = '\u{feff}';

/// The text of a settings file. It may hold secrets, so it is never logged.
#[derive(Clone, PartialEq, Eq)]
pub struct SettingsText {
    /// Without its BOM; `{}` for a file that is missing or empty.
    pub text: String,
    pub etag: String,
    bom: bool,
}

impl std::fmt::Debug for SettingsText {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SettingsText").field("etag", &self.etag).finish_non_exhaustive()
    }
}

fn etag_of(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

impl SettingsText {
    fn of(bytes: Option<&[u8]>) -> Result<SettingsText, SettingsError> {
        let Some(bytes) = bytes else {
            return Ok(SettingsText { text: "{}".into(), etag: NO_FILE.into(), bom: false });
        };
        let text = std::str::from_utf8(bytes).map_err(|e| {
            let good = std::str::from_utf8(&bytes[..e.valid_up_to()]).unwrap_or_default();
            SettingsError::Invalid { line: json_edit::line_of(good, good.len()) }
        })?;
        let plain = text.strip_prefix(BOM);
        let (text, bom) = (plain.unwrap_or(text), plain.is_some());
        let text = if text.trim().is_empty() { "{}" } else { text };
        Ok(SettingsText { text: text.to_string(), etag: etag_of(bytes), bom })
    }

    /// The same file with another text.
    fn bytes(&self, text: &str) -> Vec<u8> {
        let mut out = Vec::with_capacity(text.len() + BOM.len_utf8());
        if self.bom {
            out.extend_from_slice("\u{feff}".as_bytes());
        }
        out.extend_from_slice(text.as_bytes());
        out
    }

    /// Where everything in it stands; an object.
    pub fn parse(&self) -> Result<Node, SettingsError> {
        root_of(&self.text)
    }
}

fn root_of(text: &str) -> Result<Node, SettingsError> {
    let root = json_edit::parse(text)?;
    if root.members().is_none() {
        return Err(SettingsError::Invalid { line: json_edit::line_of(text, root.span.start) });
    }
    Ok(root)
}

// ---------------------------------------------------------------------------------------
// The operations
// ---------------------------------------------------------------------------------------

/// A handler of a settings file's `hooks`, as it was read.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookRef {
    pub event: String,
    /// The matcher group in the event's list.
    pub group: usize,
    pub handler: usize,
    /// [`hook_digest`] of the handler.
    pub digest: String,
}

/// Where a handler goes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookPlace {
    pub event: String,
    pub matcher: Option<String>,
    /// The event's place in `hooks`, the group's in the event and the handler's in the group;
    /// what is past the end goes last.
    pub event_index: usize,
    pub group: usize,
    pub handler: usize,
}

impl HookPlace {
    /// Last in its event and group.
    pub fn last(event: &str, matcher: Option<&str>) -> HookPlace {
        HookPlace {
            event: event.to_string(),
            matcher: matcher.filter(|m| !m.is_empty()).map(str::to_string),
            event_index: usize::MAX,
            group: usize::MAX,
            handler: usize::MAX,
        }
    }
}

/// What went with a handler that was taken out: the outermost part it was alone in.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum HookLevel {
    Handler,
    Group,
    Event,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HookCut {
    level: HookLevel,
    cut: Cut,
}

/// A handler as a JSON text. A command may hold a secret, so it is never logged.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HookEntry {
    handler: String,
    /// It stood like this where it goes: its lines are not moved.
    exact: bool,
    taken: Option<HookCut>,
}

impl std::fmt::Debug for HookEntry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HookEntry").field("taken", &self.taken.as_ref().map(|t| t.level)).finish_non_exhaustive()
    }
}

impl HookEntry {
    /// A new handler: an object.
    pub fn new(handler: &str) -> Option<HookEntry> {
        let handler = handler.trim();
        root_of(handler).ok()?;
        Some(HookEntry { handler: handler.to_string(), exact: false, taken: None })
    }

    pub fn handler(&self) -> &str {
        &self.handler
    }

    /// The group's text that was taken out with it.
    fn group(&self) -> Option<String> {
        let taken = self.taken.as_ref()?;
        match taken.level {
            HookLevel::Handler => None,
            HookLevel::Group => Some(taken.cut.text.clone()),
            HookLevel::Event => {
                let text = format!("{{{}}}", taken.cut.text);
                let root = json_edit::parse(&text).ok()?;
                let group = root.members()?.first()?.value.items()?.first()?.span.clone();
                Some(text[group].to_string())
            }
        }
    }

    fn cut(&self, level: HookLevel) -> Option<&Cut> {
        self.taken.as_ref().filter(|t| t.level == level).map(|t| &t.cut)
    }

    /// The handler to write where no text of it stood: one that came out of a file keeps its own
    /// text; a new one (a form's) is written in the manner of the file it goes into.
    fn json(&self) -> Json {
        if self.exact || self.taken.is_some() {
            return Json::Raw(self.handler.clone());
        }
        match json_edit::parse(&self.handler) {
            Ok(node) => json_edit::shaped(&self.handler, &node),
            Err(_) => Json::Raw(self.handler.clone()),
        }
    }
}

/// One change of a settings file.
#[derive(Clone, PartialEq, Eq)]
pub enum SettingsOp {
    /// Takes the rule out that stands at `index`; `raw` is what the page showed of it.
    RemoveRule {
        list: RuleBehavior,
        index: usize,
        raw: String,
    },
    InsertRule {
        list: RuleBehavior,
        index: usize,
        raw: String,
        /// The text it was taken out with.
        cut: Option<Cut>,
    },
    /// `skillOverrides`: the skill off, or as it is without an entry.
    SkillOverride {
        name: String,
        off: bool,
    },
    /// `deniedMcpServers`, by name.
    DenyServer {
        name: String,
        off: bool,
    },
    /// `disabledMcpjsonServers`.
    DisableProjectServer {
        name: String,
        off: bool,
    },
    TakeHook {
        hook: HookRef,
    },
    PutHook {
        at: HookPlace,
        entry: HookEntry,
    },
    ReplaceHook {
        hook: HookRef,
        entry: HookEntry,
    },
}

impl std::fmt::Debug for SettingsOp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.kind())
    }
}

impl SettingsOp {
    /// It changes what the folder runs or loads: the trust gate's fingerprint covers it.
    pub fn touches_trust(&self) -> bool {
        match self {
            SettingsOp::RemoveRule { .. }
            | SettingsOp::InsertRule { .. }
            | SettingsOp::SkillOverride { .. }
            | SettingsOp::DenyServer { .. } => false,
            SettingsOp::DisableProjectServer { .. }
            | SettingsOp::TakeHook { .. }
            | SettingsOp::PutHook { .. }
            | SettingsOp::ReplaceHook { .. } => true,
        }
    }

    /// Its name, for the log.
    pub fn kind(&self) -> &'static str {
        match self {
            SettingsOp::RemoveRule { .. } => "removeRule",
            SettingsOp::InsertRule { .. } => "insertRule",
            SettingsOp::SkillOverride { .. } => "skillOverride",
            SettingsOp::DenyServer { .. } => "denyServer",
            SettingsOp::DisableProjectServer { .. } => "disableProjectServer",
            SettingsOp::TakeHook { .. } => "takeHook",
            SettingsOp::PutHook { .. } => "putHook",
            SettingsOp::ReplaceHook { .. } => "replaceHook",
        }
    }
}

/// What a page shows of a rule.
pub fn shown_rule(raw: &str) -> &str {
    raw.char_indices().nth(MAX_RAW).map_or(raw, |(end, _)| &raw[..end])
}

/// A handler's digest, whatever its layout.
pub fn hook_digest(handler: &Value) -> String {
    etag_of(handler.to_string().as_bytes())
}

/// A text with one operation done, and the operation that undoes it. `None` undoes nothing:
/// the file is as it should be already.
type Edited = (String, Option<SettingsOp>);

struct Doc<'a> {
    text: &'a str,
    root: Node,
    style: Style,
}

impl<'a> Doc<'a> {
    fn of(text: &'a str) -> Result<Doc<'a>, SettingsError> {
        let root = root_of(text)?;
        let style = Style::of(text, &root);
        Ok(Doc { text, root, style })
    }

    /// A value is not what Claude Code reads there.
    fn shape<T>(&self, node: &Node) -> Result<T, SettingsError> {
        Err(SettingsError::Invalid { line: json_edit::line_of(self.text, node.span.start) })
    }

    fn object<'n>(&self, node: &'n Node) -> Result<&'n Node, SettingsError> {
        if node.members().is_some() { Ok(node) } else { self.shape(node) }
    }

    fn array<'n>(&self, node: &'n Node) -> Result<&'n Node, SettingsError> {
        if node.items().is_some() { Ok(node) } else { self.shape(node) }
    }

    fn insert(&self, into: &Node, index: usize, key: Option<&str>, value: &Json) -> String {
        json_edit::insert(self.text, into, index, key, value, &self.style).apply(self.text)
    }

    /// Without the entry at `index` of `from`.
    fn cut(&self, from: &Node, index: usize) -> Result<(String, Cut), SettingsError> {
        let (splice, cut) = json_edit::cut(self.text, from, index).ok_or(SettingsError::NotFound)?;
        Ok((splice.apply(self.text), cut))
    }

    /// Without `key` of the file.
    fn without(&self, key: &str) -> Result<String, SettingsError> {
        let (index, _) = self.root.member(key).ok_or(SettingsError::NotFound)?;
        Ok(self.cut(&self.root, index)?.0)
    }

    fn put_back(&self, into: &Node, index: usize, cut: &Cut) -> String {
        json_edit::put_back(self.text, into, index, cut, &self.style).apply(self.text)
    }
}

fn edit(text: &str, op: &SettingsOp) -> Result<Edited, SettingsError> {
    match op {
        SettingsOp::RemoveRule { list, index, raw } => remove_rule(text, *list, *index, raw),
        SettingsOp::InsertRule { list, index, raw, cut } => insert_rule(text, *list, *index, raw, cut.as_ref()),
        SettingsOp::SkillOverride { name, off } => skill_override(text, name, *off),
        SettingsOp::DenyServer { name, off } => {
            let entry = Json::Object(vec![("serverName".into(), Json::Text(name.clone()))]);
            let mine = |n: &Node| {
                n.members().is_some_and(|m| m.len() == 1)
                    && n.get("serverName").and_then(Node::text).is_some_and(|t| t.trim() == name)
            };
            let done = list_switch(text, DENIED_SERVERS, &entry, &mine, *off)?;
            let undo = SettingsOp::DenyServer { name: name.clone(), off: !off };
            Ok(done.map_or((text.to_string(), None), |text| (text, Some(undo))))
        }
        SettingsOp::DisableProjectServer { name, off } => {
            let entry = Json::Text(name.clone());
            let mine = |n: &Node| n.text().is_some_and(|t| t == name);
            let done = list_switch(text, DISABLED_PROJECT_SERVERS, &entry, &mine, *off)?;
            let undo = SettingsOp::DisableProjectServer { name: name.clone(), off: !off };
            Ok(done.map_or((text.to_string(), None), |text| (text, Some(undo))))
        }
        SettingsOp::TakeHook { hook } => take_hook(text, hook),
        SettingsOp::PutHook { at, entry } => put_hook(text, at, entry),
        SettingsOp::ReplaceHook { hook, entry } => replace_hook(text, hook, entry),
    }
}

const PERMISSIONS: &str = "permissions";
const SKILL_OVERRIDES: &str = "skillOverrides";
const OFF: &str = "off";
const DENIED_SERVERS: &str = "deniedMcpServers";
const DISABLED_PROJECT_SERVERS: &str = "disabledMcpjsonServers";
const HOOKS: &str = "hooks";

fn remove_rule(text: &str, list: RuleBehavior, index: usize, raw: &str) -> Result<Edited, SettingsError> {
    let doc = Doc::of(text)?;
    let permissions = doc.object(doc.root.get(PERMISSIONS).ok_or(SettingsError::NotFound)?)?;
    let rules = doc.array(permissions.get(list.key()).ok_or(SettingsError::NotFound)?)?;
    let rule = rules.items().and_then(|i| i.get(index)).and_then(Node::text).ok_or(SettingsError::NotFound)?;
    if shown_rule(rule) != shown_rule(raw) {
        return Err(SettingsError::NotFound);
    }
    let undo = |cut| SettingsOp::InsertRule { list, index, raw: rule.to_string(), cut: Some(cut) };
    let (less, cut) = doc.cut(rules, index)?;
    Ok((less, Some(undo(cut))))
}

fn insert_rule(
    text: &str,
    list: RuleBehavior,
    index: usize,
    raw: &str,
    cut: Option<&Cut>,
) -> Result<Edited, SettingsError> {
    let doc = Doc::of(text)?;
    let rule = || Json::Text(raw.to_string());
    let last = usize::MAX;
    let (more, at) = match doc.root.get(PERMISSIONS) {
        None => {
            let lists = Json::Object(vec![(list.key().into(), Json::Array(vec![rule()]))]);
            (doc.insert(&doc.root, last, Some(PERMISSIONS), &lists), 0)
        }
        Some(permissions) => {
            let permissions = doc.object(permissions)?;
            match permissions.get(list.key()) {
                None => (doc.insert(permissions, last, Some(list.key()), &Json::Array(vec![rule()])), 0),
                Some(rules) => {
                    let rules = doc.array(rules)?;
                    let at = index.min(rules.items().map_or(0, <[Node]>::len));
                    let cut = cut.filter(|c| serde_json::from_str::<String>(&c.text).is_ok_and(|t| t == raw));
                    let more = match cut {
                        Some(cut) => doc.put_back(rules, at, cut),
                        None => doc.insert(rules, at, None, &rule()),
                    };
                    (more, at)
                }
            }
        }
    };
    Ok((more, Some(SettingsOp::RemoveRule { list, index: at, raw: raw.to_string() })))
}

fn skill_override(text: &str, name: &str, off: bool) -> Result<Edited, SettingsError> {
    let doc = Doc::of(text)?;
    let same = || Ok((text.to_string(), None));
    let undo = SettingsOp::SkillOverride { name: name.to_string(), off: !off };
    let value = Json::Text(OFF.into());
    let Some(overrides) = doc.root.get(SKILL_OVERRIDES) else {
        if !off {
            return same();
        }
        let all = Json::Object(vec![(name.to_string(), value)]);
        return Ok((doc.insert(&doc.root, usize::MAX, Some(SKILL_OVERRIDES), &all), Some(undo)));
    };
    let overrides = doc.object(overrides)?;
    match (overrides.member(name), off) {
        (None, false) => same(),
        (None, true) => Ok((doc.insert(overrides, usize::MAX, Some(name), &value), Some(undo))),
        (Some((_, m)), true) if m.value.text() == Some(OFF) => same(),
        // What it was (`name-only`, …) is not kept: on again is the skill as it comes.
        (Some((_, m)), true) => Ok((json_edit::replace(text, &m.value, &value, &doc.style).apply(text), None)),
        (Some((index, m)), false) if m.value.text() == Some(OFF) => {
            let last = overrides.members().is_some_and(|m| m.len() == 1);
            let less = if last { doc.without(SKILL_OVERRIDES)? } else { doc.cut(overrides, index)?.0 };
            Ok((less, Some(undo)))
        }
        (Some(_), false) => same(),
    }
}

/// An entry in the list `key` of the file, or none of it (`mine`); the key goes with the last one.
/// `None`: nothing to do.
fn list_switch(
    text: &str,
    key: &str,
    entry: &Json,
    mine: &dyn Fn(&Node) -> bool,
    on: bool,
) -> Result<Option<String>, SettingsError> {
    let doc = Doc::of(text)?;
    let Some(list) = doc.root.get(key) else {
        let all = Json::Array(vec![entry.clone()]);
        return Ok(on.then(|| doc.insert(&doc.root, usize::MAX, Some(key), &all)));
    };
    let list = doc.array(list)?;
    let items = list.items().unwrap_or_default();
    if on {
        return Ok((!items.iter().any(mine)).then(|| doc.insert(list, usize::MAX, None, entry)));
    }
    let Some(index) = items.iter().position(mine) else { return Ok(None) };
    let less = if items.len() == 1 { doc.without(key)? } else { doc.cut(list, index)?.0 };
    // It may be there more than once.
    Ok(Some(list_switch(&less, key, entry, mine, false)?.unwrap_or(less)))
}

/// The matcher of a group, as it is compared: none, an empty one and no matcher are one.
fn matcher_of(group: &Node) -> Option<&str> {
    group.get("matcher").and_then(Node::text).filter(|m| !m.is_empty())
}

/// A group written without its matcher: the handler itself.
fn is_loose(group: &Node) -> bool {
    group.get(HOOKS).is_none() && group.get("type").is_some()
}

struct FoundHook<'a> {
    event_index: usize,
    events: &'a Node,
    groups: &'a Node,
    group: &'a Node,
    /// The group's handlers; `None` for a loose one.
    handlers: Option<&'a Node>,
    handler: &'a Node,
}

fn find_hook<'a>(doc: &'a Doc<'_>, hook: &HookRef) -> Result<FoundHook<'a>, SettingsError> {
    let missing = || SettingsError::NotFound;
    let events = doc.root.get(HOOKS).ok_or_else(missing)?;
    let (event_index, event) = events.member(&hook.event).ok_or_else(missing)?;
    let groups = &event.value;
    let group = groups.items().and_then(|g| g.get(hook.group)).ok_or_else(missing)?;
    let (handlers, handler) = if is_loose(group) && hook.handler == 0 {
        (None, group)
    } else {
        let handlers = group.get(HOOKS).ok_or_else(missing)?;
        (Some(handlers), handlers.items().and_then(|h| h.get(hook.handler)).ok_or_else(missing)?)
    };
    let value: Value = serde_json::from_str(&doc.text[handler.span.clone()]).map_err(|_| SettingsError::Verify)?;
    if hook_digest(&value) != hook.digest {
        return Err(SettingsError::NotFound);
    }
    Ok(FoundHook { event_index, events, groups, group, handlers, handler })
}

fn take_hook(text: &str, hook: &HookRef) -> Result<Edited, SettingsError> {
    let doc = Doc::of(text)?;
    let found = find_hook(&doc, hook)?;
    let one = |n: &Node| n.items().is_some_and(|i| i.len() == 1);
    let alone_in_group = found.handlers.is_none_or(one);
    let (level, (less, cut)) = if !alone_in_group {
        let handlers = found.handlers.ok_or(SettingsError::NotFound)?;
        (HookLevel::Handler, doc.cut(handlers, hook.handler)?)
    } else if !one(found.groups) {
        (HookLevel::Group, doc.cut(found.groups, hook.group)?)
    } else {
        (HookLevel::Event, doc.cut(found.events, found.event_index)?)
    };
    let at = HookPlace {
        event: hook.event.clone(),
        matcher: matcher_of(found.group).map(str::to_string),
        event_index: found.event_index,
        group: hook.group,
        handler: hook.handler,
    };
    let handler = text[found.handler.span.clone()].to_string();
    let entry = HookEntry { handler, exact: false, taken: Some(HookCut { level, cut }) };
    Ok((less, Some(SettingsOp::PutHook { at, entry })))
}

/// The group a handler goes into: at its old place when the matcher is still the same, else the
/// first with the matcher.
fn group_for<'a>(groups: &'a [Node], at: &HookPlace) -> Option<(usize, &'a Node)> {
    let fits = |g: &Node| g.get(HOOKS).is_some_and(|h| h.items().is_some()) && matcher_of(g) == at.matcher.as_deref();
    groups
        .get(at.group)
        .filter(|g| fits(g))
        .map(|g| (at.group, g))
        .or_else(|| groups.iter().enumerate().find(|(_, g)| fits(g)))
}

/// A group with the one handler.
fn new_group(at: &HookPlace, entry: &HookEntry) -> Json {
    if let Some(group) = entry.group() {
        return Json::Raw(group);
    }
    let mut members = Vec::new();
    if let Some(matcher) = &at.matcher {
        members.push(("matcher".to_string(), Json::Text(matcher.clone())));
    }
    members.push((HOOKS.to_string(), Json::Array(vec![entry.json()])));
    Json::Object(members)
}

fn put_hook(text: &str, at: &HookPlace, entry: &HookEntry) -> Result<Edited, SettingsError> {
    let doc = Doc::of(text)?;
    let handler: Value = serde_json::from_str(&entry.handler).map_err(|_| SettingsError::Verify)?;
    let undo = |group: usize, handler_at: usize| SettingsOp::TakeHook {
        hook: HookRef { event: at.event.clone(), group, handler: handler_at, digest: hook_digest(&handler) },
    };
    let Some(events) = doc.root.get(HOOKS) else {
        let event = Json::Object(vec![(at.event.clone(), Json::Array(vec![new_group(at, entry)]))]);
        return Ok((doc.insert(&doc.root, usize::MAX, Some(HOOKS), &event), Some(undo(0, 0))));
    };
    let events = doc.object(events)?;
    let Some((_, event)) = events.member(&at.event) else {
        let more = match entry.cut(HookLevel::Event) {
            Some(cut) => doc.put_back(events, at.event_index, cut),
            None => {
                let groups = Json::Array(vec![new_group(at, entry)]);
                doc.insert(events, at.event_index, Some(&at.event), &groups)
            }
        };
        return Ok((more, Some(undo(0, 0))));
    };
    let groups = doc.array(&event.value)?;
    let all = groups.items().unwrap_or_default();
    if entry.group().is_none()
        && let Some((index, group)) = group_for(all, at)
        && let Some(handlers) = group.get(HOOKS)
    {
        let place = at.handler.min(handlers.items().map_or(0, <[Node]>::len));
        let more = match entry.cut(HookLevel::Handler) {
            Some(cut) => doc.put_back(handlers, place, cut),
            None => doc.insert(handlers, place, None, &entry.json()),
        };
        return Ok((more, Some(undo(index, place))));
    }
    let place = at.group.min(all.len());
    let more = match entry.cut(HookLevel::Group) {
        Some(cut) => doc.put_back(groups, place, cut),
        None => doc.insert(groups, place, None, &new_group(at, entry)),
    };
    Ok((more, Some(undo(place, 0))))
}

fn replace_hook(text: &str, hook: &HookRef, entry: &HookEntry) -> Result<Edited, SettingsError> {
    let doc = Doc::of(text)?;
    let found = find_hook(&doc, hook)?;
    let old = text[found.handler.span.clone()].to_string();
    let value: Value = serde_json::from_str(&entry.handler).map_err(|_| SettingsError::Verify)?;
    let next = if entry.exact {
        Splice { at: found.handler.span.clone(), with: entry.handler.clone() }.apply(text)
    } else {
        match changed_values(&doc, found.handler, &entry.handler) {
            Some(next) => next,
            None => json_edit::replace(text, found.handler, &entry.json(), &doc.style).apply(text),
        }
    };
    let undo = SettingsOp::ReplaceHook {
        hook: HookRef { digest: hook_digest(&value), ..hook.clone() },
        entry: HookEntry { handler: old, exact: true, taken: None },
    };
    Ok((next, Some(undo)))
}

/// The text of a hook's handler as it stands in a settings file's `text`.
pub fn handler_text(text: &str, hook: &HookRef) -> Result<String, SettingsError> {
    let doc = Doc::of(text)?;
    let found = find_hook(&doc, hook)?;
    Ok(text[found.handler.span.clone()].to_string())
}

/// A handler changed in its place: when the new one has the same keys (in any order), only the
/// values that differ are written, where they stand (an edited command changes the command and
/// nothing else); `None` when the keys differ.
fn changed_values(doc: &Doc<'_>, old: &Node, new: &str) -> Option<String> {
    let new_root = json_edit::parse(new).ok()?;
    let (was, now) = (old.members()?, new_root.members()?);
    if was.len() != now.len() {
        return None;
    }
    let pairs: Vec<(&json_edit::Member, &json_edit::Member)> =
        was.iter().map(|a| now.iter().find(|b| b.key == a.key).map(|b| (a, b))).collect::<Option<_>>()?;
    let same = |a: &Node, b: &Node| {
        let a: Option<Value> = serde_json::from_str(&doc.text[a.span.clone()]).ok();
        let b: Option<Value> = serde_json::from_str(&new[b.span.clone()]).ok();
        a.is_some() && a == b
    };
    let mut next = doc.text.to_string();
    // From the end, so that the places of the ones before stay.
    for (a, b) in pairs.into_iter().rev() {
        if !same(&a.value, &b.value) {
            let value = json_edit::shaped(new, &b.value);
            next = json_edit::replace(&next, &a.value, &value, &doc.style).apply(&next);
        }
    }
    Some(next)
}

// ---------------------------------------------------------------------------------------
// The check: the same operation on the parsed value
// ---------------------------------------------------------------------------------------

/// The operation on the parsed file, apart from the text; `None` when it does not fit.
fn apply_value(root: &mut Value, op: &SettingsOp) -> Option<()> {
    let file = root.as_object_mut()?;
    match op {
        SettingsOp::RemoveRule { list, index, .. } => {
            let rules = file.get_mut(PERMISSIONS)?.get_mut(list.key())?.as_array_mut()?;
            if *index >= rules.len() {
                return None;
            }
            rules.remove(*index);
        }
        SettingsOp::InsertRule { list, index, raw, .. } => {
            let permissions = file.entry(PERMISSIONS).or_insert_with(|| Value::Object(Map::new()));
            let rules = permissions.as_object_mut()?.entry(list.key()).or_insert_with(|| Value::Array(Vec::new()));
            let rules = rules.as_array_mut()?;
            rules.insert((*index).min(rules.len()), Value::String(raw.clone()));
        }
        SettingsOp::SkillOverride { name, off } => {
            let overrides = file.entry(SKILL_OVERRIDES).or_insert_with(|| Value::Object(Map::new())).as_object_mut()?;
            if *off {
                overrides.insert(name.clone(), Value::String(OFF.into()));
            } else if overrides.get(name).and_then(Value::as_str) == Some(OFF) {
                overrides.remove(name);
            }
            if overrides.is_empty() {
                file.remove(SKILL_OVERRIDES);
            }
        }
        SettingsOp::DenyServer { name, off } => {
            let entry = serde_json::json!({ "serverName": name });
            let mine = |v: &Value| {
                v.as_object().is_some_and(|o| o.len() == 1)
                    && v.get("serverName").and_then(Value::as_str).is_some_and(|t| t.trim() == name)
            };
            list_value(file, DENIED_SERVERS, entry, &mine, *off)?;
        }
        SettingsOp::DisableProjectServer { name, off } => {
            let mine = |v: &Value| v.as_str() == Some(name);
            list_value(file, DISABLED_PROJECT_SERVERS, Value::String(name.clone()), &mine, *off)?;
        }
        SettingsOp::TakeHook { hook } => {
            let events = file.get_mut(HOOKS)?.as_object_mut()?;
            let groups = events.get_mut(&hook.event)?.as_array_mut()?;
            let group = groups.get_mut(hook.group)?;
            let left = match group.get_mut(HOOKS) {
                Some(handlers) => {
                    let handlers = handlers.as_array_mut()?;
                    if hook.handler >= handlers.len() {
                        return None;
                    }
                    handlers.remove(hook.handler);
                    handlers.len()
                }
                None => 0,
            };
            if left == 0 {
                groups.remove(hook.group);
            }
            if groups.is_empty() {
                events.remove(&hook.event);
            }
        }
        SettingsOp::PutHook { at, entry } => {
            let handler: Value = serde_json::from_str(&entry.handler).ok()?;
            let group = entry.group().map(|g| serde_json::from_str::<Value>(&g)).transpose().ok()?;
            let events = file.entry(HOOKS).or_insert_with(|| Value::Object(Map::new())).as_object_mut()?;
            let groups = events.entry(at.event.clone()).or_insert_with(|| Value::Array(Vec::new())).as_array_mut()?;
            let fits = |g: &Value| {
                g.get(HOOKS).is_some_and(Value::is_array)
                    && g.get("matcher").and_then(Value::as_str).filter(|m| !m.is_empty()) == at.matcher.as_deref()
            };
            let known = groups.get(at.group).filter(|g| fits(g)).map(|_| at.group);
            let into = if group.is_some() { None } else { known.or_else(|| groups.iter().position(fits)) };
            if let Some(index) = into {
                let handlers = groups.get_mut(index)?.get_mut(HOOKS)?.as_array_mut()?;
                handlers.insert(at.handler.min(handlers.len()), handler);
            } else {
                let group = group.unwrap_or_else(|| match &at.matcher {
                    Some(m) => serde_json::json!({ "matcher": m, HOOKS: [handler] }),
                    None => serde_json::json!({ HOOKS: [handler] }),
                });
                groups.insert(at.group.min(groups.len()), group);
            }
        }
        SettingsOp::ReplaceHook { hook, entry } => {
            let group = file.get_mut(HOOKS)?.get_mut(&hook.event)?.as_array_mut()?.get_mut(hook.group)?;
            let new: Value = serde_json::from_str(&entry.handler).ok()?;
            match group.get_mut(HOOKS) {
                Some(handlers) => *handlers.as_array_mut()?.get_mut(hook.handler)? = new,
                None => *group = new,
            }
        }
    }
    Some(())
}

fn list_value(
    file: &mut Map<String, Value>,
    key: &str,
    entry: Value,
    mine: &dyn Fn(&Value) -> bool,
    on: bool,
) -> Option<()> {
    let Some(list) = file.get_mut(key) else {
        if on {
            file.insert(key.to_string(), Value::Array(vec![entry]));
        }
        return Some(());
    };
    let list = list.as_array_mut()?;
    if !on {
        let before = list.len();
        list.retain(|v| !mine(v));
        if list.is_empty() && before > 0 {
            file.remove(key);
        }
    } else if !list.iter().any(mine) {
        list.push(entry);
    }
    Some(())
}

fn verified(old: &str, new: &str, op: &SettingsOp) -> bool {
    let (Ok(mut want), Ok(have)) = (serde_json::from_str::<Value>(old), serde_json::from_str::<Value>(new)) else {
        return false;
    };
    root_of(new).is_ok() && apply_value(&mut want, op).is_some() && want == have
}

// ---------------------------------------------------------------------------------------
// Applying one
// ---------------------------------------------------------------------------------------

/// What a change did. It holds the file's text (for the trust gate), so it is never logged.
pub struct Applied {
    /// What the file was, and is now.
    pub was: String,
    pub etag: String,
    /// The change that takes this one back; `None` when nothing was written, or when it cannot
    /// be taken back exactly.
    pub undo: Option<SettingsOp>,
    /// The file was made.
    pub created: bool,
    /// The text before and after.
    pub before: String,
    pub after: String,
}

impl std::fmt::Debug for Applied {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Applied")
            .field("etag", &self.etag)
            .field("undo", &self.undo)
            .field("created", &self.created)
            .finish_non_exhaustive()
    }
}

/// What a change knows of its file.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Known<'a> {
    /// What the page saw (its `etag`); anything else is [`SettingsError::Changed`].
    Etag(&'a str),
    /// Whatever it is when the change runs, read under the file's lock: the operation says all there
    /// is to know (an Undo that puts back what this run took out).
    Now,
}

impl Known<'_> {
    fn owned(self) -> Option<String> {
        match self {
            Known::Etag(etag) => Some(etag.to_string()),
            Known::Now => None,
        }
    }
}

/// One operation on one file, if it is still what `known` says (blocking).
pub fn apply(file: &SettingsFile, known: Known<'_>, op: &SettingsOp) -> Result<Applied, SettingsError> {
    let held = held::open(&file.folder, file.rel(), MAX_BYTES)?;
    let was = SettingsText::of(held.bytes())?;
    if let Known::Etag(etag) = known
        && was.etag != etag
    {
        return Err(SettingsError::Changed);
    }
    if held.is_read_only() {
        return Err(SettingsError::ReadOnly);
    }
    let (text, undo) = edit(&was.text, op)?;
    if text == was.text {
        let etag = was.etag;
        return Ok(Applied { was: etag.clone(), etag, undo: None, created: false, before: was.text, after: text });
    }
    if !verified(&was.text, &text, op) {
        return Err(SettingsError::Verify);
    }
    let bytes = was.bytes(&text);
    if bytes.len() as u64 > MAX_BYTES {
        return Err(SettingsError::TooLarge);
    }
    let created = held.bytes().is_none();
    held.replace(&bytes)?;
    Ok(Applied { was: was.etag, etag: etag_of(&bytes), undo, created, before: was.text, after: text })
}

/// What an operation would do to a file, worked out without writing it ([`plan`]).
#[derive(Debug)]
pub struct Planned {
    /// The file it was worked out on.
    pub etag: String,
    /// The change that takes it back; `None` when it would write nothing.
    pub undo: Option<SettingsOp>,
}

/// What `op` would do to `file` as it is now, written nowhere (blocking). [`apply`] with
/// `Known::Etag(&planned.etag)` does exactly this, or nothing ([`SettingsError::Changed`]), so what
/// takes a change back can be kept before the file changes.
pub fn plan(file: &SettingsFile, known: Known<'_>, op: &SettingsOp) -> Result<Planned, SettingsError> {
    let was = file.read()?;
    if let Known::Etag(etag) = known
        && was.etag != etag
    {
        return Err(SettingsError::Changed);
    }
    let (text, undo) = edit(&was.text, op)?;
    let undo = if text == was.text { None } else { undo };
    Ok(Planned { etag: was.etag, undo })
}

/// One change at a time per file.
#[derive(Debug, Default)]
pub(crate) struct SettingsLocks {
    files: Mutex<HashMap<PathBuf, Arc<tokio::sync::Mutex<()>>>>,
}

impl SettingsLocks {
    fn of(&self, path: &Path) -> Arc<tokio::sync::Mutex<()>> {
        let mut files = self.files.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        Arc::clone(files.entry(path.to_path_buf()).or_default())
    }
}

impl ClaudeAdapter {
    /// The account's own settings file.
    pub fn account_settings(&self, profile: &Profile) -> Option<SettingsFile> {
        self.account_config_dir(profile).map(SettingsFile::account)
    }

    /// A change the user clicked. On the user's own setup (the adopted default login) only once
    /// they confirmed that. A change of the account's file waits for the account's CLI commands;
    /// [`Known::Now`] reads the file once it is this change's turn.
    pub async fn settings_apply(
        self: &Arc<Self>,
        by: &UserAction,
        profile: &Profile,
        file: SettingsFile,
        known: Known<'_>,
        op: SettingsOp,
        own_setup_confirmed: bool,
    ) -> Result<Applied, SettingsError> {
        if is_own_setup(profile) && !own_setup_confirmed {
            return Err(SettingsError::OwnSetup);
        }
        let _cli = match file.is_account() {
            true => Some(self.cli_lock(&profile.id).await.map_err(|_| SettingsError::Busy)?),
            false => None,
        };
        let lock = self.settings_locks.of(&file.path());
        let _one = lock.lock().await;
        let (kind, etag) = (op.kind(), known.owned());
        let done = tokio::task::spawn_blocking(move || {
            let known = etag.as_deref().map_or(Known::Now, Known::Etag);
            apply(&file, known, &op)
        })
        .await
        .unwrap_or(Err(SettingsError::Verify));
        match &done {
            Ok(_) => tracing::info!(profile = %profile.id, by = by.command(), kind, "a settings file was changed"),
            Err(e) => {
                tracing::info!(profile = %profile.id, by = by.command(), kind, code = e.code(), "a settings file was not changed");
            }
        }
        done
    }
}

#[cfg(test)]
mod tests;
