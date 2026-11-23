//! The read-only managed-policy reader (brief §A.10 and hard constraint 8, as amended by
//! docs/research/verification-2026-11-22/amendments.md §A.10; roadmap W2-12; the key table
//! is docs/design/policy.md). It is the only reader: later work packages add a row to
//! [`RULES`] with its test, never a second reader (roadmap §2.2).
//!
//! Sources, all read-only, in rank order (first wins, amendments §A.10 SET-40):
//!
//! 1. server-managed settings (remote): never readable; the CLI's refusals show them;
//! 2. `HKLM\SOFTWARE\Policies\ClaudeCode`, value `Settings` (JSON in REG_SZ or REG_EXPAND_SZ);
//! 3. `C:\Program Files\ClaudeCode\managed-settings.json`, then `managed-settings.d\*.json`
//!    merged after it in alphabetical order (hidden and non-`.json` files skipped); the
//!    legacy `C:\ProgramData\ClaudeCode` file is not read;
//! 4. `HKCU\SOFTWARE\Policies\ClaudeCode`, value `Settings`, only when no admin document
//!    (2 or 3) is present.
//!
//! Under the default `managedSourcesBehavior` ("first-wins") only the highest present
//! managed source applies; an admin document that exists but cannot be read still counts
//! as present. With `"merge"` in an admin document the admin sources combine (HKLM over
//! the files). `managed-mcp.json` counts by its presence. Then the profile's own
//! `settings.json` and the project's `.claude\settings.json` and `.claude\settings.local.json`
//! for the keys that work from any scope.
//!
//! Every document is capped at [`MAX_DOCUMENT_BYTES`] and parsed tolerantly (a BOM is
//! skipped; a document that is not a JSON object is a note). Values are evaluated here, in
//! memory, and dropped: a [`PolicyView`] carries key names, sources and effects only, and
//! nothing here logs a value or a parser message. A `policyHelper` or an admin document
//! that cannot be read makes the view "policy may apply" (`may_apply_unknown`).
//!
//! Never `.claude.json`, `.credentials.json` or another brief §3.2 name ([`is_never_read`]);
//! nothing here writes anything anywhere. The registry goes through [`PolicyRegistry`], so
//! tests use a fake and never read the real registry or `C:\Program Files`.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use dardanus_core::{
    PolicyEffect, PolicyKey, PolicyNote, PolicyProblem, PolicySource, PolicySourceKind, PolicyView, ProfileId,
    ProjectId,
};
use serde_json::Value;

use crate::detect::Version;

/// The machine's managed-settings folder (amendments §A.10).
pub const MANAGED_DIR: &str = r"C:\Program Files\ClaudeCode";
pub const MANAGED_SETTINGS: &str = "managed-settings.json";
pub const DROP_IN_DIR: &str = "managed-settings.d";
pub const MANAGED_MCP: &str = "managed-mcp.json";
/// The policy key under HKLM and HKCU, and its value.
pub const REGISTRY_KEY: &str = r"SOFTWARE\Policies\ClaudeCode";
pub const REGISTRY_VALUE: &str = "Settings";
/// Documents (files and registry values) larger than this are not parsed.
pub const MAX_DOCUMENT_BYTES: u64 = 1 << 20;
/// At most this many `managed-settings.d` drop-ins are read.
pub const MAX_DROP_INS: usize = 64;

/// File names the reader never opens, wherever they are (brief §3.2; B2 SET-64).
const NEVER_READ: &[&str] =
    &[".credentials.json", ".claude.json", ".config.json", "remote-settings", "policy-limits", ".oauth_refresh.lock"];

/// True for a file name the reader must never open (brief §3.2).
pub fn is_never_read(path: &Path) -> bool {
    let name = path.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    NEVER_READ.iter().any(|n| name.starts_with(n))
}

// ---------------------------------------------------------------------------------------
// The registry

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RegistryHive {
    LocalMachine,
    CurrentUser,
}

impl RegistryHive {
    fn location(self) -> String {
        let root = match self {
            RegistryHive::LocalMachine => "HKLM",
            RegistryHive::CurrentUser => "HKCU",
        };
        format!(r"{root}\{REGISTRY_KEY}\{REGISTRY_VALUE}")
    }
}

/// One read of the `Settings` value.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RegistryRead {
    /// No key or no value.
    Absent,
    /// The value's text (unexpanded).
    Text(String),
    /// Larger than [`MAX_DOCUMENT_BYTES`].
    TooLarge,
    /// The OS refused the read, or the value is not a string.
    Unreadable,
}

/// Read-only access to the policy registry values. The app uses [`SystemRegistry`]; tests
/// pass a fake.
pub trait PolicyRegistry: Send + Sync {
    fn settings(&self, hive: RegistryHive) -> RegistryRead;
}

/// No registry policy (tests, and the adapter's default configuration).
#[derive(Clone, Copy, Debug, Default)]
pub struct NoRegistry;

impl PolicyRegistry for NoRegistry {
    fn settings(&self, _hive: RegistryHive) -> RegistryRead {
        RegistryRead::Absent
    }
}

/// The machine's registry, read-only (`RegGetValueW` on the 64-bit view, never expanded,
/// never opened for writing).
#[derive(Clone, Copy, Debug, Default)]
pub struct SystemRegistry;

impl PolicyRegistry for SystemRegistry {
    fn settings(&self, hive: RegistryHive) -> RegistryRead {
        #[cfg(windows)]
        {
            win::read_settings(hive)
        }
        #[cfg(not(windows))]
        {
            let _ = hive;
            RegistryRead::Absent
        }
    }
}

#[cfg(windows)]
mod win {
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
    use windows::Win32::System::Registry::{
        HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_NOEXPAND, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ,
        RRF_SUBKEY_WOW6464KEY, RegGetValueW,
    };
    use windows::core::PCWSTR;

    use super::{MAX_DOCUMENT_BYTES, REGISTRY_KEY, REGISTRY_VALUE, RegistryHive, RegistryRead};

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub(super) fn read_settings(hive: RegistryHive) -> RegistryRead {
        let root = match hive {
            RegistryHive::LocalMachine => HKEY_LOCAL_MACHINE,
            RegistryHive::CurrentUser => HKEY_CURRENT_USER,
        };
        let key = wide(REGISTRY_KEY);
        let value = wide(REGISTRY_VALUE);
        let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND | RRF_SUBKEY_WOW6464KEY;
        // UTF-16: two bytes per unit, plus the terminator.
        let cap = u32::try_from(MAX_DOCUMENT_BYTES * 2 + 2).unwrap_or(u32::MAX);
        for _ in 0..2 {
            let mut size: u32 = 0;
            // SAFETY: both names are NUL-terminated and live across the call; no data
            // buffer is passed, so the call only writes the size.
            let rc = unsafe {
                RegGetValueW(root, PCWSTR(key.as_ptr()), PCWSTR(value.as_ptr()), flags, None, None, Some(&mut size))
            };
            if rc == ERROR_FILE_NOT_FOUND {
                return RegistryRead::Absent;
            }
            if rc != ERROR_SUCCESS {
                return RegistryRead::Unreadable;
            }
            if size > cap {
                return RegistryRead::TooLarge;
            }
            let mut buf = vec![0u16; (size as usize).div_ceil(2) + 1];
            let mut len = u32::try_from(buf.len() * 2).unwrap_or(u32::MAX);
            // SAFETY: `buf` holds `len` bytes and outlives the call; the names as above.
            let rc = unsafe {
                RegGetValueW(
                    root,
                    PCWSTR(key.as_ptr()),
                    PCWSTR(value.as_ptr()),
                    flags,
                    None,
                    Some(buf.as_mut_ptr().cast()),
                    Some(&mut len),
                )
            };
            if rc == ERROR_FILE_NOT_FOUND {
                return RegistryRead::Absent;
            }
            if rc != ERROR_SUCCESS {
                // Most likely the value grew between the two calls: once more.
                continue;
            }
            let units = (len as usize / 2).min(buf.len());
            let text = &buf[..units];
            let end = text.iter().position(|&c| c == 0).unwrap_or(text.len());
            return RegistryRead::Text(String::from_utf16_lossy(&text[..end]));
        }
        RegistryRead::Unreadable
    }
}

// ---------------------------------------------------------------------------------------
// Configuration and inputs

/// Where the managed sources are: the app reads the machine's ([`PolicyConfig::system`]);
/// tests and the adapter's default configuration read none, or a temporary folder.
#[derive(Clone)]
pub struct PolicyConfig {
    /// The managed-settings folder; `None` reads no managed files.
    pub managed_dir: Option<PathBuf>,
    pub registry: Arc<dyn PolicyRegistry>,
}

impl std::fmt::Debug for PolicyConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PolicyConfig").field("managed_dir", &self.managed_dir).finish_non_exhaustive()
    }
}

impl PolicyConfig {
    /// No managed sources (the profile's and the project's settings are still read).
    pub fn none() -> PolicyConfig {
        PolicyConfig { managed_dir: None, registry: Arc::new(NoRegistry) }
    }

    /// The machine's sources: [`MANAGED_DIR`] and the registry.
    pub fn system() -> PolicyConfig {
        PolicyConfig { managed_dir: Some(PathBuf::from(MANAGED_DIR)), registry: Arc::new(SystemRegistry) }
    }

    pub fn new(managed_dir: Option<PathBuf>, registry: Arc<dyn PolicyRegistry>) -> PolicyConfig {
        PolicyConfig { managed_dir, registry }
    }
}

/// What one view is read for.
#[derive(Clone, Copy, Debug)]
pub struct PolicyInputs<'a> {
    pub profile_id: &'a ProfileId,
    pub project_id: Option<&'a ProjectId>,
    /// The profile's CLI config folder (its `settings.json`), when known.
    pub config_dir: Option<&'a Path>,
    /// The project folder (its `.claude\settings*.json`); `None` for a profile-only view.
    pub project_dir: Option<&'a Path>,
    /// The CLI a launch uses, for the version-range keys; `None` when not known.
    pub cli_version: Option<Version>,
}

// ---------------------------------------------------------------------------------------
// The key table (docs/design/policy.md): one row per key path, in display order.

/// Which sources a key is read from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Scope {
    /// Managed sources only (the winning one, or the merged admin sources).
    Managed,
    /// Admin sources only: HKLM and the managed files (B2 SET-63: "the MDM policy or the
    /// managed settings file").
    Admin,
    /// Managed sources and the profile's own settings (B2 SDK-56).
    ManagedOrUser,
    /// Every source, the strictest wins (B2 SET-54, SET-55).
    Any,
}

#[derive(Clone, Copy, Debug)]
enum Test {
    /// The string `"disable"`.
    Disable,
    /// The Boolean `true`.
    True,
    /// `true` or a non-empty array (`strictPluginOnlyCustomization`).
    TrueOrList,
    /// An object.
    Object,
    /// An array.
    List,
    /// Anything but `null` and `false`.
    Set,
    /// `"disabled"` or `"disable"` (`browserExternalPageTools`).
    Disabled,
    /// A version `x.y.z` (invalid values fail open, B2 CLO-22).
    Version,
}

impl Test {
    fn holds(self, v: &Value) -> bool {
        match self {
            Test::Disable => v.as_str() == Some("disable"),
            Test::True => v.as_bool() == Some(true),
            Test::TrueOrList => v.as_bool() == Some(true) || v.as_array().is_some_and(|a| !a.is_empty()),
            Test::Object => v.is_object(),
            Test::List => v.is_array(),
            Test::Set => !v.is_null() && v.as_bool() != Some(false),
            Test::Disabled => matches!(v.as_str(), Some("disabled" | "disable")),
            Test::Version => v.as_str().and_then(Version::parse).is_some(),
        }
    }
}

struct Rule {
    /// The dotted key path.
    key: &'static str,
    scope: Scope,
    test: Test,
    effect: PolicyEffect,
}

const fn rule(key: &'static str, scope: Scope, test: Test, effect: PolicyEffect) -> Rule {
    Rule { key, scope, test, effect }
}

/// The core key table (roadmap W2-12). Version keys get their effect from
/// [`version_effect`]; `managed-mcp.json` counts by its presence (not a row).
const RULES: &[Rule] = &[
    rule("permissions.disableBypassPermissionsMode", Scope::Any, Test::Disable, PolicyEffect::BypassUnavailable),
    rule("disableAutoMode", Scope::Any, Test::Disable, PolicyEffect::AutoUnavailable),
    rule("permissions.disableAutoMode", Scope::Any, Test::Disable, PolicyEffect::AutoUnavailable),
    rule("allowManagedPermissionRulesOnly", Scope::Managed, Test::True, PolicyEffect::NoRememberRules),
    rule("permissions.denyInsteadOfPrompting", Scope::ManagedOrUser, Test::True, PolicyEffect::NoPrompts),
    rule("allowManagedHooksOnly", Scope::Managed, Test::True, PolicyEffect::NoHookRoute),
    rule("disableAllHooks", Scope::Managed, Test::True, PolicyEffect::NoHookRoute),
    rule("strictPluginOnlyCustomization", Scope::Managed, Test::TrueOrList, PolicyEffect::ExtensionsReadOnly),
    rule("enabledPlugins", Scope::Managed, Test::Object, PolicyEffect::ExtensionsReadOnly),
    rule("managedMcpServers", Scope::Managed, Test::Set, PolicyEffect::McpRestricted),
    rule("allowedMcpServers", Scope::Managed, Test::List, PolicyEffect::McpRestricted),
    rule("deniedMcpServers", Scope::Managed, Test::List, PolicyEffect::McpRestricted),
    rule("disableBrowserExternalNavigation", Scope::Managed, Test::True, PolicyEffect::BrowserRestricted),
    rule("browserExternalPageTools", Scope::Managed, Test::Disabled, PolicyEffect::BrowserRestricted),
    rule("requiredMinimumVersion", Scope::Managed, Test::Version, PolicyEffect::VersionRestricted),
    rule("requiredMaximumVersion", Scope::Managed, Test::Version, PolicyEffect::VersionRestricted),
    rule("enforceAnthropicSignIn", Scope::Admin, Test::True, PolicyEffect::SignInEnforced),
    rule("policyHelper", Scope::Managed, Test::Set, PolicyEffect::UnknownManaged),
];

/// The key names of the table (key names may be shown and stored; values never).
pub fn table_keys() -> impl Iterator<Item = &'static str> {
    RULES.iter().map(|r| r.key).chain(std::iter::once(MANAGED_MCP))
}

fn lookup<'v>(doc: &'v Value, dotted: &str) -> Option<&'v Value> {
    dotted.split('.').try_fold(doc, |v, part| v.get(part))
}

/// The document's value for `rule` when the rule's test holds for it.
fn hit<'d>(rule: &Rule, doc: &'d Doc) -> Option<(&'d Doc, &'d Value)> {
    lookup(&doc.value, rule.key).filter(|v| rule.test.holds(v)).map(|v| (doc, v))
}

// ---------------------------------------------------------------------------------------
// Reading documents

/// One parsed document. Its values live only here, in memory, while the view is built.
struct Doc {
    source: PolicySource,
    value: Value,
}

enum Loaded {
    Absent,
    Doc(Value),
    Problem(PolicyProblem),
}

fn parse(bytes: &[u8]) -> Loaded {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    match serde_json::from_slice::<Value>(bytes) {
        Ok(v) if v.is_object() => Loaded::Doc(v),
        Ok(_) => Loaded::Problem(PolicyProblem::NotAnObject),
        Err(_) => Loaded::Problem(PolicyProblem::Invalid),
    }
}

fn load_file(path: &Path) -> Loaded {
    if is_never_read(path) {
        return Loaded::Absent;
    }
    let meta = match std::fs::metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Loaded::Absent,
        Err(_) => return Loaded::Problem(PolicyProblem::Unreadable),
    };
    if !meta.is_file() {
        return Loaded::Problem(PolicyProblem::Unreadable);
    }
    if meta.len() > MAX_DOCUMENT_BYTES {
        return Loaded::Problem(PolicyProblem::TooLarge);
    }
    match std::fs::read(path) {
        // It may have grown since the stat.
        Ok(bytes) if bytes.len() as u64 > MAX_DOCUMENT_BYTES => Loaded::Problem(PolicyProblem::TooLarge),
        Ok(bytes) => parse(&bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Loaded::Absent,
        Err(_) => Loaded::Problem(PolicyProblem::Unreadable),
    }
}

fn load_registry(read: RegistryRead) -> Loaded {
    match read {
        RegistryRead::Absent => Loaded::Absent,
        RegistryRead::Text(text) if text.len() as u64 > MAX_DOCUMENT_BYTES => Loaded::Problem(PolicyProblem::TooLarge),
        RegistryRead::Text(text) => parse(text.as_bytes()),
        RegistryRead::TooLarge => Loaded::Problem(PolicyProblem::TooLarge),
        RegistryRead::Unreadable => Loaded::Problem(PolicyProblem::Unreadable),
    }
}

/// What the reading of one tier found.
#[derive(Default)]
struct Tier {
    docs: Vec<Doc>,
    /// The tier counts as present: a document with at least one key, or one that exists
    /// but cannot be read (it then blocks the lower tiers, amendments §A.10).
    present: bool,
}

struct Reader {
    notes: Vec<PolicyNote>,
    unknown: bool,
}

impl Reader {
    fn note(&mut self, source: PolicySource, problem: PolicyProblem, managed: bool) {
        tracing::info!(source = source.kind.as_str(), problem = ?problem, "policy source cannot be read");
        if managed {
            self.unknown = true;
        }
        self.notes.push(PolicyNote { source, problem });
    }

    /// Adds `loaded` to `tier`.
    fn take(&mut self, tier: &mut Tier, source: PolicySource, loaded: Loaded) {
        let managed = source.kind.is_managed();
        match loaded {
            Loaded::Absent => {}
            Loaded::Doc(value) => {
                if value.as_object().is_some_and(|o| !o.is_empty()) {
                    tier.present = true;
                }
                tier.docs.push(Doc { source, value });
            }
            Loaded::Problem(problem) => {
                tier.present = true;
                self.note(source, problem, managed);
            }
        }
    }

    fn registry(&mut self, registry: &dyn PolicyRegistry, hive: RegistryHive) -> Tier {
        let kind = match hive {
            RegistryHive::LocalMachine => PolicySourceKind::MachineRegistry,
            RegistryHive::CurrentUser => PolicySourceKind::UserRegistry,
        };
        let mut tier = Tier::default();
        let source = PolicySource { kind, location: hive.location() };
        self.take(&mut tier, source, load_registry(registry.settings(hive)));
        tier
    }

    /// `managed-settings.json`, then the drop-ins in alphabetical order (later files win).
    fn files(&mut self, dir: &Path) -> Tier {
        let mut tier = Tier::default();
        let main = dir.join(MANAGED_SETTINGS);
        let source = |path: &Path| PolicySource { kind: PolicySourceKind::ManagedFile, location: path_text(path) };
        self.take(&mut tier, source(&main), load_file(&main));
        let drop_ins = dir.join(DROP_IN_DIR);
        let entries = match std::fs::read_dir(&drop_ins) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return tier,
            Err(_) => {
                tier.present = true;
                self.note(source(&drop_ins), PolicyProblem::Unreadable, true);
                return tier;
            }
        };
        let mut names: Vec<String> = entries
            .filter_map(Result::ok)
            .filter(|e| e.file_type().is_ok_and(|t| t.is_file()) && !is_hidden(e))
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| !n.starts_with('.') && n.to_ascii_lowercase().ends_with(".json"))
            .collect();
        names.sort();
        if names.len() > MAX_DROP_INS {
            tier.present = true;
            self.note(source(&drop_ins), PolicyProblem::TooMany, true);
            names.truncate(MAX_DROP_INS);
        }
        for name in names {
            let path = drop_ins.join(&name);
            self.take(&mut tier, source(&path), load_file(&path));
        }
        tier
    }

    fn settings_file(&mut self, kind: PolicySourceKind, path: &Path, location: String) -> Option<Doc> {
        let mut tier = Tier::default();
        self.take(&mut tier, PolicySource { kind, location }, load_file(path));
        tier.docs.pop()
    }
}

#[cfg(windows)]
fn is_hidden(entry: &std::fs::DirEntry) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
    entry.metadata().is_ok_and(|m| m.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0)
}

#[cfg(not(windows))]
fn is_hidden(_entry: &std::fs::DirEntry) -> bool {
    false
}

fn path_text(path: &Path) -> String {
    path.display().to_string()
}

/// The managed documents in force, lowest precedence first (the last one that sets a key
/// wins it). Both admin tiers are read (for `managedSourcesBehavior` and their notes);
/// HKCU only when neither is present.
fn managed_docs(config: &PolicyConfig, reader: &mut Reader) -> Vec<Doc> {
    let machine = reader.registry(config.registry.as_ref(), RegistryHive::LocalMachine);
    let files = match &config.managed_dir {
        Some(dir) => reader.files(dir),
        None => Tier::default(),
    };
    let merge = machine
        .docs
        .iter()
        .chain(&files.docs)
        .any(|d| lookup(&d.value, "managedSourcesBehavior").and_then(Value::as_str) == Some("merge"));
    if merge {
        tracing::debug!("managed sources merged (managedSourcesBehavior)");
        let mut docs = files.docs;
        docs.extend(machine.docs);
        return docs;
    }
    if machine.present {
        return machine.docs;
    }
    if files.present {
        return files.docs;
    }
    // HKCU only when no admin document is present above it.
    let user = reader.registry(config.registry.as_ref(), RegistryHive::CurrentUser);
    user.docs
}

/// The effect of the version-range keys for the CLI in use: blocked when it is outside the
/// range, or when the range excludes Dardanus's version gate (amendments §A.10 CLO-22).
fn version_effect(min: Option<Version>, max: Option<Version>, cli: Option<Version>) -> PolicyEffect {
    let gate = Version::gate();
    let empty = matches!((min, max), (Some(a), Some(b)) if a > b);
    let below_gate = max.is_some_and(|m| m < gate);
    let outside = cli.is_some_and(|v| min.is_some_and(|m| v < m) || max.is_some_and(|m| v > m));
    if empty || below_gate || outside { PolicyEffect::VersionBlocked } else { PolicyEffect::VersionRestricted }
}

/// Reads the policy for `inputs` (blocking: a few small files and two registry values).
pub fn read_view(config: &PolicyConfig, inputs: &PolicyInputs<'_>) -> PolicyView {
    let mut reader = Reader { notes: Vec::new(), unknown: false };
    let managed = managed_docs(config, &mut reader);
    let admin_kinds = [PolicySourceKind::MachineRegistry, PolicySourceKind::ManagedFile];

    let user = inputs.config_dir.and_then(|dir| {
        let path = dir.join("settings.json");
        reader.settings_file(PolicySourceKind::UserSettings, &path, path_text(&path))
    });
    let mut project = Vec::new();
    if let Some(dir) = inputs.project_dir {
        for (kind, name) in [
            (PolicySourceKind::ProjectSettings, "settings.json"),
            (PolicySourceKind::LocalSettings, "settings.local.json"),
        ] {
            let path = dir.join(".claude").join(name);
            if let Some(doc) = reader.settings_file(kind, &path, format!(r".claude\{name}")) {
                project.push(doc);
            }
        }
    }

    let mut keys: Vec<PolicyKey> = Vec::new();
    let mut versions: (Option<Version>, Option<Version>) = (None, None);
    for rule in RULES {
        // The managed value: the last document that sets the key wins it.
        let managed_hit = managed
            .iter()
            .rev()
            .find(|d| lookup(&d.value, rule.key).is_some())
            .and_then(|d| hit(rule, d))
            .filter(|(d, _)| rule.scope != Scope::Admin || admin_kinds.contains(&d.source.kind));
        if let Some((doc, value)) = managed_hit {
            if matches!(rule.test, Test::Version) {
                let v = value.as_str().and_then(Version::parse);
                if rule.key == "requiredMinimumVersion" {
                    versions.0 = v;
                } else {
                    versions.1 = v;
                }
            }
            if rule.effect == PolicyEffect::UnknownManaged {
                reader.unknown = true;
            }
            keys.push(PolicyKey { key: rule.key.to_string(), source: doc.source.clone(), effect: rule.effect });
        }
        let own: Vec<&Doc> = match rule.scope {
            Scope::Any => user.iter().chain(project.iter()).collect(),
            Scope::ManagedOrUser => user.iter().collect(),
            Scope::Managed | Scope::Admin => Vec::new(),
        };
        for doc in own {
            if hit(rule, doc).is_some() {
                keys.push(PolicyKey { key: rule.key.to_string(), source: doc.source.clone(), effect: rule.effect });
            }
        }
    }
    let version = version_effect(versions.0, versions.1, inputs.cli_version);
    for k in keys.iter_mut().filter(|k| k.effect == PolicyEffect::VersionRestricted) {
        k.effect = version;
    }
    if let Some(dir) = &config.managed_dir {
        let path = dir.join(MANAGED_MCP);
        if std::fs::metadata(&path).is_ok_and(|m| m.is_file()) {
            let source = PolicySource { kind: PolicySourceKind::ManagedMcp, location: path_text(&path) };
            keys.push(PolicyKey { key: MANAGED_MCP.to_string(), source, effect: PolicyEffect::McpRestricted });
        }
    }
    // Highest-ranked source first; the table order within a source.
    keys.sort_by_key(|k| k.source.kind);

    let view = PolicyView {
        profile_id: inputs.profile_id.clone(),
        project_id: inputs.project_id.cloned(),
        keys,
        may_apply_unknown: reader.unknown,
        notes: reader.notes,
    };
    let names: Vec<&str> = view.keys.iter().map(|k| k.key.as_str()).collect();
    tracing::debug!(
        profile = %view.profile_id,
        keys = ?names,
        notes = view.notes.len(),
        unknown = view.may_apply_unknown,
        "policy view read"
    );
    view
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::io::Write;
    use std::sync::Mutex;

    use super::*;

    /// A registry with fixed answers; it records which hives were read.
    #[derive(Default)]
    struct FakeRegistry {
        machine: Option<RegistryRead>,
        user: Option<RegistryRead>,
        reads: Mutex<Vec<RegistryHive>>,
    }

    impl FakeRegistry {
        fn machine(text: &str) -> FakeRegistry {
            FakeRegistry { machine: Some(RegistryRead::Text(text.into())), ..FakeRegistry::default() }
        }
        fn user(text: &str) -> FakeRegistry {
            FakeRegistry { user: Some(RegistryRead::Text(text.into())), ..FakeRegistry::default() }
        }
    }

    impl PolicyRegistry for FakeRegistry {
        fn settings(&self, hive: RegistryHive) -> RegistryRead {
            self.reads.lock().unwrap().push(hive);
            let v = match hive {
                RegistryHive::LocalMachine => &self.machine,
                RegistryHive::CurrentUser => &self.user,
            };
            v.clone().unwrap_or(RegistryRead::Absent)
        }
    }

    /// A temporary machine: a managed folder, a profile config folder and a project.
    struct Machine {
        tmp: tempfile::TempDir,
    }

    impl Machine {
        fn new() -> Machine {
            let m = Machine { tmp: tempfile::tempdir().unwrap() };
            for d in [m.managed(), m.config(), m.project().join(".claude")] {
                std::fs::create_dir_all(d).unwrap();
            }
            m
        }
        fn managed(&self) -> PathBuf {
            self.tmp.path().join("ClaudeCode")
        }
        fn config(&self) -> PathBuf {
            self.tmp.path().join("profile").join("claude")
        }
        fn project(&self) -> PathBuf {
            self.tmp.path().join("project")
        }
        fn write(&self, path: PathBuf, text: &str) -> &Machine {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
            self
        }
        fn managed_file(&self, text: &str) -> &Machine {
            self.write(self.managed().join(MANAGED_SETTINGS), text)
        }
        fn drop_in(&self, name: &str, text: &str) -> &Machine {
            self.write(self.managed().join(DROP_IN_DIR).join(name), text)
        }
        fn user_settings(&self, text: &str) -> &Machine {
            self.write(self.config().join("settings.json"), text)
        }
        fn project_settings(&self, name: &str, text: &str) -> &Machine {
            self.write(self.project().join(".claude").join(name), text)
        }
        fn read(&self, registry: FakeRegistry) -> PolicyView {
            self.read_with(registry, None)
        }
        fn read_with(&self, registry: FakeRegistry, cli: Option<Version>) -> PolicyView {
            let config = PolicyConfig::new(Some(self.managed()), Arc::new(registry));
            let profile = ProfileId::new("p1");
            let project = ProjectId::new("j1");
            let config_dir = self.config();
            let project_dir = self.project();
            read_view(
                &config,
                &PolicyInputs {
                    profile_id: &profile,
                    project_id: Some(&project),
                    config_dir: Some(&config_dir),
                    project_dir: Some(&project_dir),
                    cli_version: cli,
                },
            )
        }
    }

    fn keys(view: &PolicyView) -> Vec<(String, PolicySourceKind, PolicyEffect)> {
        view.keys.iter().map(|k| (k.key.clone(), k.source.kind, k.effect)).collect()
    }

    fn one(key: &str, kind: PolicySourceKind, effect: PolicyEffect) -> Vec<(String, PolicySourceKind, PolicyEffect)> {
        vec![(key.to_string(), kind, effect)]
    }

    use PolicyEffect as E;
    use PolicySourceKind as K;

    // ---- One test per core key (roadmap W2-12 Accept) ----

    #[test]
    fn disable_bypass_permissions_mode_from_any_scope() {
        let m = Machine::new();
        m.managed_file(r#"{ "permissions": { "disableBypassPermissionsMode": "disable" } }"#);
        assert_eq!(
            keys(&m.read(FakeRegistry::default())),
            one("permissions.disableBypassPermissionsMode", K::ManagedFile, E::BypassUnavailable)
        );
        let m = Machine::new();
        m.user_settings(r#"{ "permissions": { "disableBypassPermissionsMode": "disable" } }"#);
        m.project_settings(
            "settings.local.json",
            r#"{ "permissions": { "disableBypassPermissionsMode": "disable" } }"#,
        );
        let view = m.read(FakeRegistry::default());
        assert_eq!(
            keys(&view),
            vec![
                ("permissions.disableBypassPermissionsMode".into(), K::UserSettings, E::BypassUnavailable),
                ("permissions.disableBypassPermissionsMode".into(), K::LocalSettings, E::BypassUnavailable),
            ]
        );
        assert_eq!(view.keys[1].source.location, r".claude\settings.local.json");
        // Another value does nothing.
        let m = Machine::new();
        m.user_settings(r#"{ "permissions": { "disableBypassPermissionsMode": "allow" } }"#);
        assert!(m.read(FakeRegistry::default()).keys.is_empty());
    }

    #[test]
    fn disable_auto_mode_top_level_or_under_permissions() {
        let m = Machine::new();
        let view = m.read(FakeRegistry::machine(r#"{ "disableAutoMode": "disable" }"#));
        assert_eq!(keys(&view), one("disableAutoMode", K::MachineRegistry, E::AutoUnavailable));
        assert_eq!(view.keys[0].source.location, r"HKLM\SOFTWARE\Policies\ClaudeCode\Settings");
        let m = Machine::new();
        m.project_settings("settings.json", r#"{ "permissions": { "disableAutoMode": "disable" } }"#);
        assert_eq!(
            keys(&m.read(FakeRegistry::default())),
            one("permissions.disableAutoMode", K::ProjectSettings, E::AutoUnavailable)
        );
        let m = Machine::new();
        m.user_settings(r#"{ "disableAutoMode": true }"#);
        assert!(m.read(FakeRegistry::default()).keys.is_empty(), "only the string \"disable\"");
    }

    #[test]
    fn allow_managed_permission_rules_only_is_managed_only() {
        let m = Machine::new();
        m.managed_file(r#"{ "allowManagedPermissionRulesOnly": true }"#);
        assert_eq!(
            keys(&m.read(FakeRegistry::default())),
            one("allowManagedPermissionRulesOnly", K::ManagedFile, E::NoRememberRules)
        );
        let m = Machine::new();
        m.user_settings(r#"{ "allowManagedPermissionRulesOnly": true }"#);
        m.project_settings("settings.json", r#"{ "allowManagedPermissionRulesOnly": true }"#);
        assert!(m.read(FakeRegistry::default()).keys.is_empty());
    }

    #[test]
    fn deny_instead_of_prompting_from_managed_or_user_settings() {
        let m = Machine::new();
        m.user_settings(r#"{ "permissions": { "denyInsteadOfPrompting": true } }"#);
        m.project_settings("settings.json", r#"{ "permissions": { "denyInsteadOfPrompting": true } }"#);
        assert_eq!(
            keys(&m.read(FakeRegistry::default())),
            one("permissions.denyInsteadOfPrompting", K::UserSettings, E::NoPrompts)
        );
        let m = Machine::new();
        let view = m.read(FakeRegistry::user(r#"{ "permissions": { "denyInsteadOfPrompting": true } }"#));
        assert_eq!(keys(&view), one("permissions.denyInsteadOfPrompting", K::UserRegistry, E::NoPrompts));
    }

    #[test]
    fn managed_hook_keys_close_the_hook_route() {
        let m = Machine::new();
        m.managed_file(r#"{ "allowManagedHooksOnly": true, "disableAllHooks": true }"#);
        assert_eq!(
            keys(&m.read(FakeRegistry::default())),
            vec![
                ("allowManagedHooksOnly".into(), K::ManagedFile, E::NoHookRoute),
                ("disableAllHooks".into(), K::ManagedFile, E::NoHookRoute),
            ]
        );
        // A user's own disableAllHooks is not this row.
        let m = Machine::new();
        m.user_settings(r#"{ "disableAllHooks": true }"#);
        assert!(m.read(FakeRegistry::default()).keys.is_empty());
    }

    #[test]
    fn plugin_customization_keys_make_extensions_read_only() {
        let m = Machine::new();
        m.managed_file(
            r#"{ "strictPluginOnlyCustomization": ["skills", "hooks"], "enabledPlugins": { "x@y": true } }"#,
        );
        assert_eq!(
            keys(&m.read(FakeRegistry::default())),
            vec![
                ("strictPluginOnlyCustomization".into(), K::ManagedFile, E::ExtensionsReadOnly),
                ("enabledPlugins".into(), K::ManagedFile, E::ExtensionsReadOnly),
            ]
        );
        let m = Machine::new();
        m.managed_file(r#"{ "strictPluginOnlyCustomization": true }"#);
        assert_eq!(keys(&m.read(FakeRegistry::default())).len(), 1);
        let m = Machine::new();
        m.managed_file(r#"{ "strictPluginOnlyCustomization": [] }"#);
        m.user_settings(r#"{ "enabledPlugins": { "x@y": true } }"#);
        assert!(m.read(FakeRegistry::default()).keys.is_empty());
    }

    #[test]
    fn managed_mcp_keys_and_the_managed_mcp_file() {
        let m = Machine::new();
        m.write(m.managed().join(MANAGED_MCP), "{ \"mcpServers\": {} }");
        m.managed_file(r#"{ "managedMcpServers": [{"name": "x"}], "allowedMcpServers": [], "deniedMcpServers": [] }"#);
        assert_eq!(
            keys(&m.read(FakeRegistry::default())),
            vec![
                ("managedMcpServers".into(), K::ManagedFile, E::McpRestricted),
                ("allowedMcpServers".into(), K::ManagedFile, E::McpRestricted),
                ("deniedMcpServers".into(), K::ManagedFile, E::McpRestricted),
                ("managed-mcp.json".into(), K::ManagedMcp, E::McpRestricted),
            ]
        );
        // managed-mcp.json counts by its presence, whatever it holds.
        let m = Machine::new();
        m.write(m.managed().join(MANAGED_MCP), "not json");
        assert_eq!(keys(&m.read(FakeRegistry::default())), one("managed-mcp.json", K::ManagedMcp, E::McpRestricted));
    }

    #[test]
    fn browser_keys_honour_only_their_values() {
        let m = Machine::new();
        m.managed_file(r#"{ "disableBrowserExternalNavigation": true, "browserExternalPageTools": "disabled" }"#);
        assert_eq!(
            keys(&m.read(FakeRegistry::default())),
            vec![
                ("disableBrowserExternalNavigation".into(), K::ManagedFile, E::BrowserRestricted),
                ("browserExternalPageTools".into(), K::ManagedFile, E::BrowserRestricted),
            ]
        );
        // Boolean true only (B2 SET-56); "disable" is the other spelling of the tools key.
        let m = Machine::new();
        m.managed_file(r#"{ "disableBrowserExternalNavigation": "true", "browserExternalPageTools": "disable" }"#);
        assert_eq!(
            keys(&m.read(FakeRegistry::default())),
            one("browserExternalPageTools", K::ManagedFile, E::BrowserRestricted)
        );
    }

    #[test]
    fn version_range_blocks_a_cli_outside_it() {
        let m = Machine::new();
        m.managed_file(r#"{ "requiredMinimumVersion": "2.1.330", "requiredMaximumVersion": "2.1.400" }"#);
        let inside = m.read_with(FakeRegistry::default(), Some(Version::new(2, 1, 335)));
        assert_eq!(
            keys(&inside),
            vec![
                ("requiredMinimumVersion".into(), K::ManagedFile, E::VersionRestricted),
                ("requiredMaximumVersion".into(), K::ManagedFile, E::VersionRestricted),
            ]
        );
        assert!(!inside.has(E::VersionBlocked));
        let above = m.read_with(FakeRegistry::default(), Some(Version::new(2, 1, 401)));
        assert!(above.keys.iter().all(|k| k.effect == E::VersionBlocked));
        let unknown = m.read_with(FakeRegistry::default(), None);
        assert!(unknown.has(E::VersionRestricted) && !unknown.has(E::VersionBlocked));
        // A ceiling below Dardanus's gate blocks whatever is installed.
        let m = Machine::new();
        m.managed_file(r#"{ "requiredMaximumVersion": "2.1.200" }"#);
        assert_eq!(
            keys(&m.read(FakeRegistry::default())),
            one("requiredMaximumVersion", K::ManagedFile, E::VersionBlocked)
        );
        // Invalid values fail open.
        let m = Machine::new();
        m.managed_file(r#"{ "requiredMinimumVersion": "latest", "requiredMaximumVersion": 3 }"#);
        assert!(m.read_with(FakeRegistry::default(), Some(Version::new(2, 1, 330))).keys.is_empty());
    }

    #[test]
    fn enforce_anthropic_sign_in_from_admin_sources_only() {
        let m = Machine::new();
        let view = m.read(FakeRegistry::machine(r#"{ "enforceAnthropicSignIn": true }"#));
        assert_eq!(keys(&view), one("enforceAnthropicSignIn", K::MachineRegistry, E::SignInEnforced));
        let m = Machine::new();
        assert!(m.read(FakeRegistry::user(r#"{ "enforceAnthropicSignIn": true }"#)).keys.is_empty());
    }

    #[test]
    fn a_policy_helper_means_policy_may_apply() {
        let m = Machine::new();
        m.managed_file(r#"{ "policyHelper": { "command": "C:\\tools\\policy.exe" } }"#);
        let view = m.read(FakeRegistry::default());
        assert_eq!(keys(&view), one("policyHelper", K::ManagedFile, E::UnknownManaged));
        assert!(view.may_apply_unknown);
        assert!(view.notes.is_empty());
    }

    // ---- Ranking and merging ----

    #[test]
    fn first_wins_hklm_over_files_over_hkcu() {
        let m = Machine::new();
        m.managed_file(r#"{ "allowManagedHooksOnly": true }"#);
        // HKLM present: the files and HKCU are skipped.
        let reg = FakeRegistry {
            machine: Some(RegistryRead::Text(r#"{ "disableAutoMode": "disable" }"#.into())),
            user: Some(RegistryRead::Text(r#"{ "allowManagedPermissionRulesOnly": true }"#.into())),
            ..FakeRegistry::default()
        };
        assert_eq!(keys(&m.read(reg)), one("disableAutoMode", K::MachineRegistry, E::AutoUnavailable));
        // No HKLM: the files win and HKCU is not even read.
        let reg = FakeRegistry::user(r#"{ "allowManagedPermissionRulesOnly": true }"#);
        assert_eq!(keys(&m.read(reg)), one("allowManagedHooksOnly", K::ManagedFile, E::NoHookRoute));
        // Neither: HKCU applies.
        let m = Machine::new();
        let reg = FakeRegistry::user(r#"{ "allowManagedPermissionRulesOnly": true }"#);
        assert_eq!(keys(&m.read(reg)), one("allowManagedPermissionRulesOnly", K::UserRegistry, E::NoRememberRules));
    }

    #[test]
    fn hkcu_is_not_read_when_an_admin_document_is_present() {
        let m = Machine::new();
        m.managed_file(r#"{ "disableAllHooks": true }"#);
        let reg = Arc::new(FakeRegistry::user(r#"{ "disableAutoMode": "disable" }"#));
        let config = PolicyConfig::new(Some(m.managed()), reg.clone());
        let profile = ProfileId::new("p1");
        let inputs = PolicyInputs {
            profile_id: &profile,
            project_id: None,
            config_dir: None,
            project_dir: None,
            cli_version: None,
        };
        read_view(&config, &inputs);
        assert_eq!(*reg.reads.lock().unwrap(), vec![RegistryHive::LocalMachine]);
    }

    #[test]
    fn an_empty_admin_document_does_not_count_as_present() {
        let m = Machine::new();
        m.managed_file("{}");
        let view = m.read(FakeRegistry::user(r#"{ "disableAutoMode": "disable" }"#));
        assert_eq!(keys(&view), one("disableAutoMode", K::UserRegistry, E::AutoUnavailable));
    }

    #[test]
    fn drop_ins_merge_after_the_main_file_in_alphabetical_order() {
        let m = Machine::new();
        m.managed_file(r#"{ "disableAutoMode": "disable", "allowManagedHooksOnly": true }"#);
        m.drop_in("20-hooks.json", r#"{ "allowManagedHooksOnly": false }"#);
        m.drop_in("10-rules.json", r#"{ "allowManagedPermissionRulesOnly": true }"#);
        m.drop_in("05-auto.json", r#"{ "disableAutoMode": "enable" }"#);
        m.drop_in("30-auto.json", r#"{ "disableAutoMode": "disable" }"#);
        m.drop_in("notes.txt", r#"{ "disableAllHooks": true }"#);
        m.drop_in(".hidden.json", r#"{ "disableAllHooks": true }"#);
        let view = m.read(FakeRegistry::default());
        assert_eq!(
            keys(&view),
            vec![
                ("disableAutoMode".into(), K::ManagedFile, E::AutoUnavailable),
                ("allowManagedPermissionRulesOnly".into(), K::ManagedFile, E::NoRememberRules),
            ]
        );
        // The source is the drop-in that won the key.
        assert!(view.keys[0].source.location.ends_with("30-auto.json"), "{:?}", view.keys[0]);
        assert!(view.keys[1].source.location.ends_with("10-rules.json"));
    }

    #[test]
    fn merge_combines_the_admin_sources_hklm_first() {
        let m = Machine::new();
        m.managed_file(
            r#"{ "managedSourcesBehavior": "merge", "allowManagedHooksOnly": true, "disableAutoMode": "enable" }"#,
        );
        let view = m.read(FakeRegistry::machine(r#"{ "disableAutoMode": "disable" }"#));
        assert_eq!(
            keys(&view),
            vec![
                ("disableAutoMode".into(), K::MachineRegistry, E::AutoUnavailable),
                ("allowManagedHooksOnly".into(), K::ManagedFile, E::NoHookRoute),
            ]
        );
    }

    // ---- Caps and tolerant parsing ----

    #[test]
    fn an_over_cap_managed_document_means_policy_may_apply() {
        let m = Machine::new();
        let big =
            format!(r#"{{ "disableAutoMode": "disable", "pad": "{}" }}"#, "x".repeat(MAX_DOCUMENT_BYTES as usize));
        m.managed_file(&big);
        let view = m.read(FakeRegistry::user(r#"{ "allowManagedPermissionRulesOnly": true }"#));
        assert!(view.keys.is_empty(), "nothing parsed, and HKCU is blocked by the present file");
        assert!(view.may_apply_unknown);
        assert_eq!(view.notes.len(), 1);
        assert_eq!(view.notes[0].problem, PolicyProblem::TooLarge);
        assert_eq!(view.notes[0].source.kind, K::ManagedFile);
        // The same for a registry value.
        let m = Machine::new();
        let view = m.read(FakeRegistry { machine: Some(RegistryRead::TooLarge), ..FakeRegistry::default() });
        assert!(view.may_apply_unknown);
        assert_eq!(view.notes[0].source.kind, K::MachineRegistry);
    }

    #[test]
    fn an_invalid_managed_document_means_policy_may_apply() {
        for (text, problem) in [("{ not json", PolicyProblem::Invalid), ("[1, 2]", PolicyProblem::NotAnObject)] {
            let m = Machine::new();
            m.drop_in("10-x.json", text);
            let view = m.read(FakeRegistry::default());
            assert!(view.may_apply_unknown, "{text}");
            assert_eq!(view.notes.len(), 1);
            assert_eq!(view.notes[0].problem, problem);
            assert!(view.notes[0].source.location.ends_with("10-x.json"));
        }
        let m = Machine::new();
        let view = m.read(FakeRegistry { machine: Some(RegistryRead::Unreadable), ..FakeRegistry::default() });
        assert!(view.may_apply_unknown);
        assert_eq!(view.notes[0].problem, PolicyProblem::Unreadable);
    }

    #[test]
    fn a_broken_own_settings_file_is_a_note_only() {
        let m = Machine::new();
        m.user_settings("{ broken");
        m.project_settings("settings.json", "\u{feff}{ \"permissions\": { \"disableAutoMode\": \"disable\" } }");
        let view = m.read(FakeRegistry::default());
        assert!(!view.may_apply_unknown);
        assert_eq!(view.notes.len(), 1);
        assert_eq!(view.notes[0].source.kind, K::UserSettings);
        // A BOM is skipped.
        assert_eq!(keys(&view), one("permissions.disableAutoMode", K::ProjectSettings, E::AutoUnavailable));
    }

    #[test]
    fn too_many_drop_ins_are_a_note() {
        let m = Machine::new();
        for i in 0..=MAX_DROP_INS {
            m.drop_in(&format!("{i:03}.json"), "{}");
        }
        let view = m.read(FakeRegistry::default());
        assert!(view.may_apply_unknown);
        assert_eq!(view.notes[0].problem, PolicyProblem::TooMany);
    }

    #[test]
    fn nothing_found_is_a_clear_view() {
        let m = Machine::new();
        let view = m.read(FakeRegistry::default());
        assert!(view.is_clear());
        assert_eq!(view.profile_id.as_str(), "p1");
        assert_eq!(view.project_id.as_ref().map(ProjectId::as_str), Some("j1"));
        let none = read_view(
            &PolicyConfig::none(),
            &PolicyInputs {
                profile_id: &ProfileId::new("p1"),
                project_id: None,
                config_dir: None,
                project_dir: None,
                cli_version: None,
            },
        );
        assert!(none.is_clear());
    }

    // ---- What is never read, written or logged ----

    #[test]
    fn protected_names_are_never_read() {
        for name in [".credentials.json", ".claude.json", "remote-settings.json", "policy-limits.json"] {
            assert!(is_never_read(Path::new(name)), "{name}");
            let m = Machine::new();
            let path = m.config().join(name);
            m.write(path.clone(), r#"{ "disableAutoMode": "disable" }"#);
            assert!(matches!(load_file(&path), Loaded::Absent), "{name}");
        }
        assert!(!is_never_read(Path::new("settings.json")));
        assert!(!is_never_read(Path::new(MANAGED_SETTINGS)));
    }

    #[test]
    fn reading_writes_nothing() {
        let m = Machine::new();
        m.managed_file(r#"{ "disableAutoMode": "disable" }"#);
        m.user_settings(r#"{ "permissions": { "disableBypassPermissionsMode": "disable" } }"#);
        let before = tree(m.tmp.path());
        m.read(FakeRegistry::machine(r#"{ "allowManagedHooksOnly": true }"#));
        assert_eq!(tree(m.tmp.path()), before);
    }

    fn tree(root: &Path) -> Vec<(PathBuf, Vec<u8>)> {
        let mut out = Vec::new();
        let mut stack = vec![root.to_path_buf()];
        while let Some(dir) = stack.pop() {
            for e in std::fs::read_dir(&dir).unwrap() {
                let p = e.unwrap().path();
                if p.is_dir() {
                    out.push((p.clone(), Vec::new()));
                    stack.push(p);
                } else {
                    out.push((p.clone(), std::fs::read(&p).unwrap()));
                }
            }
        }
        out.sort();
        out
    }

    thread_local! {
        static CAPTURED: std::cell::RefCell<Option<Vec<u8>>> = const { std::cell::RefCell::new(None) };
    }

    /// Writes into this thread's capture buffer, if one is open.
    struct ThreadSink;

    impl Write for ThreadSink {
        fn write(&mut self, data: &[u8]) -> std::io::Result<usize> {
            CAPTURED.with(|c| {
                if let Some(buf) = c.borrow_mut().as_mut() {
                    buf.extend_from_slice(data);
                }
            });
            Ok(data.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    /// Runs `f` and returns what it logged at any level. A global TRACE subscriber (set
    /// once) keeps every callsite enabled while other tests run in parallel; it keeps only
    /// what the capturing thread writes.
    fn capture_logs<T>(f: impl FnOnce() -> T) -> (T, String) {
        static INSTALL: std::sync::Once = std::sync::Once::new();
        INSTALL.call_once(|| {
            let subscriber = tracing_subscriber::fmt()
                .with_ansi(false)
                .with_writer(|| ThreadSink)
                .with_max_level(tracing::Level::TRACE)
                .finish();
            tracing::subscriber::set_global_default(subscriber).unwrap();
        });
        CAPTURED.with(|c| *c.borrow_mut() = Some(Vec::new()));
        let out = f();
        let buf = CAPTURED.with(|c| c.borrow_mut().take()).unwrap_or_default();
        (out, String::from_utf8(buf).unwrap())
    }

    #[test]
    fn values_never_reach_logs_or_the_view() {
        let m = Machine::new();
        m.managed_file(
            r#"{
                "disableAutoMode": "disable",
                "policyHelper": { "command": "SENTINEL-helper.exe" },
                "requiredMinimumVersion": "2.1.331",
                "env": { "OTEL_EXPORTER_OTLP_HEADERS": "SENTINEL-token" },
                "enabledPlugins": { "SENTINEL-plugin@market": true }
            }"#,
        );
        m.drop_in("50-broken.json", r#"{ "allowedMcpServers": ["SENTINEL-server"], oops }"#);
        m.user_settings(
            r#"{ "permissions": { "disableBypassPermissionsMode": "disable", "allow": ["SENTINEL-rule"] } }"#,
        );
        let (view, logs) = capture_logs(|| m.read_with(FakeRegistry::default(), Some(Version::new(2, 1, 330))));
        let shown = serde_json::to_string(&view).unwrap();
        for text in [&logs, &shown] {
            assert!(!text.contains("SENTINEL"), "{text}");
            assert!(!text.contains("2.1.331"), "{text}");
        }
        assert!(logs.contains("policy view read"), "{logs}");
        assert!(logs.contains("disableAutoMode") && logs.contains("policyHelper"), "key names may be logged: {logs}");
        assert!(logs.contains("policy source cannot be read"), "{logs}");
        assert!(view.may_apply_unknown);
        assert_eq!(
            keys(&view),
            vec![
                ("disableAutoMode".into(), K::ManagedFile, E::AutoUnavailable),
                ("enabledPlugins".into(), K::ManagedFile, E::ExtensionsReadOnly),
                ("requiredMinimumVersion".into(), K::ManagedFile, E::VersionBlocked),
                ("policyHelper".into(), K::ManagedFile, E::UnknownManaged),
                ("permissions.disableBypassPermissionsMode".into(), K::UserSettings, E::BypassUnavailable),
            ]
        );
        // A broken registry value wins the ranking; neither its text nor the files' values
        // show anywhere.
        let registry = FakeRegistry::machine(r#"{ "disableAutoMode": "SENTINEL-registry" "#);
        let (view, logs) = capture_logs(|| m.read(registry));
        let shown = serde_json::to_string(&view).unwrap();
        for text in [&logs, &shown] {
            assert!(!text.contains("SENTINEL"), "{text}");
        }
        assert!(view.may_apply_unknown);
        assert_eq!(view.notes.iter().filter(|n| n.source.kind == K::MachineRegistry).count(), 1);
        assert_eq!(keys(&view), one("permissions.disableBypassPermissionsMode", K::UserSettings, E::BypassUnavailable));
    }

    #[test]
    fn the_table_lists_every_core_key() {
        let names: Vec<&str> = table_keys().collect();
        for key in [
            "permissions.disableBypassPermissionsMode",
            "disableAutoMode",
            "allowManagedPermissionRulesOnly",
            "permissions.denyInsteadOfPrompting",
            "allowManagedHooksOnly",
            "disableAllHooks",
            "strictPluginOnlyCustomization",
            "enabledPlugins",
            "managed-mcp.json",
            "managedMcpServers",
            "allowedMcpServers",
            "deniedMcpServers",
            "disableBrowserExternalNavigation",
            "browserExternalPageTools",
            "requiredMinimumVersion",
            "requiredMaximumVersion",
            "enforceAnthropicSignIn",
            "policyHelper",
        ] {
            assert!(names.contains(&key), "{key}");
        }
    }
}
