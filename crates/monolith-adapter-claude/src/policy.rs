//! The read-only managed-policy reader (hard constraint 8). It is the only reader: later
//! work packages add a row to [`RULES`] with its test, never a second reader.
//!
//! Sources, all read-only, in rank order (first wins):
//!
//! 1. server-managed settings (remote): never readable; the CLI's refusals show them;
//! 2. MDM: on Windows `HKLM\SOFTWARE\Policies\ClaudeCode`, value `Settings` (JSON in REG_SZ or
//!    REG_EXPAND_SZ); on macOS the managed preferences of a configuration profile,
//!    `/Library/Managed Preferences/<user>/com.anthropic.claudecode.plist`, else the device-level
//!    `/Library/Managed Preferences/com.anthropic.claudecode.plist` (the first one there that
//!    can be read is the document; one that cannot be read before it is a note), as JSON the way
//!    `plutil -convert json` gives it (a date or data value makes it unreadable);
//! 3. `managed-settings.json` in [`MANAGED_DIR`] (`C:\Program Files\ClaudeCode`,
//!    `/Library/Application Support/ClaudeCode` on macOS, `/etc/claude-code` on Linux), then
//!    `managed-settings.d/*.json` merged after it in alphabetical order (hidden and non-`.json`
//!    files skipped); the legacy `C:\ProgramData\ClaudeCode` file is not read;
//! 4. `HKCU\SOFTWARE\Policies\ClaudeCode`, value `Settings`, only when no admin document
//!    (2 or 3) is present (Windows only).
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
//! Never `.claude.json`, `.credentials.json` or another credential file name ([`is_never_read`]);
//! nothing here writes anything anywhere. The registry goes through [`PolicyRegistry`] and the
//! managed preferences through [`ManagedPreferences`], so tests use fakes and never read the real
//! registry, `/Library` or `C:\Program Files`. Where the CLI reads no registry (macOS, Linux) or
//! no managed preferences (Windows, Linux), the system readers find nothing, as the CLI does.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use monolith_core::mcp_library::McpBlock;
use monolith_core::{
    PolicyEffect, PolicyKey, PolicyNote, PolicyProblem, PolicySource, PolicySourceKind, PolicyView, ProfileId,
    ProjectId, RuleBehavior,
};
use serde_json::Value;

use crate::detect::Version;

/// The machine's managed-settings folder, where the CLI of this OS reads it.
#[cfg(windows)]
pub const MANAGED_DIR: &str = r"C:\Program Files\ClaudeCode";
#[cfg(target_os = "macos")]
pub const MANAGED_DIR: &str = "/Library/Application Support/ClaudeCode";
#[cfg(not(any(windows, target_os = "macos")))]
pub const MANAGED_DIR: &str = "/etc/claude-code";
/// The preferences domain of an MDM configuration profile (macOS).
pub const PREFERENCES_DOMAIN: &str = "com.anthropic.claudecode";
/// Where macOS keeps the managed preferences a configuration profile installs.
pub const MANAGED_PREFERENCES_DIR: &str = "/Library/Managed Preferences";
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

/// File names the reader never opens, wherever they are (hard constraint 2).
const NEVER_READ: &[&str] =
    &[".credentials.json", ".claude.json", ".config.json", "remote-settings", "policy-limits", ".oauth_refresh.lock"];

/// True for a file name the reader must never open (hard constraint 2).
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
/// never opened for writing). Elsewhere there is no registry and the CLI reads none: absent.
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

// ---------------------------------------------------------------------------------------
// Managed preferences (macOS)

/// One read of a managed preferences plist.
#[derive(Clone, Debug, PartialEq)]
pub enum PreferencesRead {
    /// No file.
    Absent,
    /// The plist as JSON, as `plutil -convert json` makes it.
    Json(Value),
    /// Larger than [`MAX_DOCUMENT_BYTES`].
    TooLarge,
    /// The OS refused the read, or it is not a file.
    Unreadable,
    /// Not a property list, or one with a value JSON has no form for (a date or data value).
    Invalid,
}

/// One managed preferences plist and what reading it gave.
#[derive(Clone, Debug, PartialEq)]
pub struct PreferencesDocument {
    pub path: PathBuf,
    pub read: PreferencesRead,
}

/// Read-only access to the managed preferences of an MDM configuration profile. The app uses
/// [`SystemPreferences`]; tests pass a fake.
pub trait ManagedPreferences: Send + Sync {
    /// The plists in the order the CLI reads them: the user's own, then the device's.
    fn documents(&self) -> Vec<PreferencesDocument>;
}

/// No managed preferences (tests, and the adapter's default configuration).
#[derive(Clone, Copy, Debug, Default)]
pub struct NoPreferences;

impl ManagedPreferences for NoPreferences {
    fn documents(&self) -> Vec<PreferencesDocument> {
        Vec::new()
    }
}

/// The machine's managed preferences: on macOS the per-user plist under
/// [`MANAGED_PREFERENCES_DIR`] (when the account has a name), then the device-level one; read as
/// files, never written. Elsewhere the CLI reads none: no documents.
#[derive(Clone, Copy, Debug, Default)]
pub struct SystemPreferences;

impl ManagedPreferences for SystemPreferences {
    fn documents(&self) -> Vec<PreferencesDocument> {
        #[cfg(target_os = "macos")]
        {
            let user = crate::env::login::account().ok().map(|a| a.name);
            mac::preference_paths(Path::new(MANAGED_PREFERENCES_DIR), user.as_deref())
                .into_iter()
                .map(|path| PreferencesDocument { read: mac::read_plist(&path), path })
                .collect()
        }
        #[cfg(not(target_os = "macos"))]
        {
            Vec::new()
        }
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use std::path::{Path, PathBuf};

    use serde_json::Value;

    use super::{MAX_DOCUMENT_BYTES, PREFERENCES_DOMAIN, PreferencesRead};

    /// `<dir>/<user>/<domain>.plist` (when there is a user name), then `<dir>/<domain>.plist`.
    pub(super) fn preference_paths(dir: &Path, user: Option<&str>) -> Vec<PathBuf> {
        let file = format!("{PREFERENCES_DOMAIN}.plist");
        let own = user.filter(|u| !u.is_empty() && !u.contains(['/', '\0']) && *u != "." && *u != "..");
        own.map(|u| dir.join(u).join(&file)).into_iter().chain(std::iter::once(dir.join(file))).collect()
    }

    /// Reads one plist (XML, binary or ASCII) as a file, capped, and converts it to JSON.
    pub(super) fn read_plist(path: &Path) -> PreferencesRead {
        let meta = match std::fs::metadata(path) {
            Ok(m) => m,
            Err(e) if matches!(e.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => {
                return PreferencesRead::Absent;
            }
            Err(_) => return PreferencesRead::Unreadable,
        };
        if !meta.is_file() {
            return PreferencesRead::Unreadable;
        }
        if meta.len() > MAX_DOCUMENT_BYTES {
            return PreferencesRead::TooLarge;
        }
        let bytes = match std::fs::read(path) {
            Ok(b) if b.len() as u64 > MAX_DOCUMENT_BYTES => return PreferencesRead::TooLarge,
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return PreferencesRead::Absent,
            Err(_) => return PreferencesRead::Unreadable,
        };
        parse_plist(&bytes)
    }

    pub(super) fn parse_plist(bytes: &[u8]) -> PreferencesRead {
        match plist::Value::from_reader(std::io::Cursor::new(bytes)) {
            Ok(value) => json_of(value).map_or(PreferencesRead::Invalid, PreferencesRead::Json),
            Err(_) => PreferencesRead::Invalid,
        }
    }

    /// The JSON form of a plist value; `None` for a date, data, a UID or a real JSON cannot hold.
    fn json_of(value: plist::Value) -> Option<Value> {
        Some(match value {
            plist::Value::Dictionary(d) => {
                Value::Object(d.into_iter().map(|(k, v)| json_of(v).map(|v| (k, v))).collect::<Option<_>>()?)
            }
            plist::Value::Array(a) => Value::Array(a.into_iter().map(json_of).collect::<Option<_>>()?),
            plist::Value::Boolean(b) => Value::Bool(b),
            plist::Value::String(s) => Value::String(s),
            plist::Value::Integer(i) => match i.as_signed() {
                Some(n) => Value::from(n),
                None => Value::from(i.as_unsigned()?),
            },
            plist::Value::Real(r) => Value::Number(serde_json::Number::from_f64(r)?),
            _ => return None,
        })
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
    pub preferences: Arc<dyn ManagedPreferences>,
}

impl std::fmt::Debug for PolicyConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PolicyConfig").field("managed_dir", &self.managed_dir).finish_non_exhaustive()
    }
}

impl PolicyConfig {
    /// No managed sources (the profile's and the project's settings are still read).
    pub fn none() -> PolicyConfig {
        PolicyConfig { managed_dir: None, registry: Arc::new(NoRegistry), preferences: Arc::new(NoPreferences) }
    }

    /// The machine's sources: [`MANAGED_DIR`], the registry and the managed preferences.
    pub fn system() -> PolicyConfig {
        PolicyConfig {
            managed_dir: Some(PathBuf::from(MANAGED_DIR)),
            registry: Arc::new(SystemRegistry),
            preferences: Arc::new(SystemPreferences),
        }
    }

    /// A folder and a registry; no managed preferences ([`PolicyConfig::with_preferences`]).
    pub fn new(managed_dir: Option<PathBuf>, registry: Arc<dyn PolicyRegistry>) -> PolicyConfig {
        PolicyConfig { managed_dir, registry, preferences: Arc::new(NoPreferences) }
    }

    pub fn with_preferences(mut self, preferences: Arc<dyn ManagedPreferences>) -> PolicyConfig {
        self.preferences = preferences;
        self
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
// The key table: one row per key path, in display order.

/// Which sources a key is read from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Scope {
    /// Managed sources only (the winning one, or the merged admin sources).
    Managed,
    /// Admin sources only: HKLM and the managed files ("the MDM policy or the
    /// managed settings file").
    Admin,
    /// Managed sources and the profile's own settings.
    ManagedOrUser,
    /// Every source, the strictest wins.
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
    /// A version `x.y.z` (invalid values fail open).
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

/// The core key table. Version keys get their effect from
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
    /// but cannot be read (it then blocks the lower tiers).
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

    /// The managed preferences, as the CLI reads them: in order, a plist that is not there is
    /// passed over, one that cannot be read is a note (and counts as present), and the first one
    /// that is read is the document; none after it is looked at.
    fn preferences(&mut self, preferences: &dyn ManagedPreferences) -> Tier {
        let mut tier = Tier::default();
        for doc in preferences.documents() {
            let source = PolicySource { kind: PolicySourceKind::ManagedPreferences, location: path_text(&doc.path) };
            let read = matches!(doc.read, PreferencesRead::Json(_));
            let loaded = match doc.read {
                PreferencesRead::Absent => Loaded::Absent,
                PreferencesRead::Json(value) if value.is_object() => Loaded::Doc(value),
                PreferencesRead::Json(_) => Loaded::Problem(PolicyProblem::NotAnObject),
                PreferencesRead::TooLarge => Loaded::Problem(PolicyProblem::TooLarge),
                PreferencesRead::Unreadable => Loaded::Problem(PolicyProblem::Unreadable),
                PreferencesRead::Invalid => Loaded::Problem(PolicyProblem::Invalid),
            };
            self.take(&mut tier, source, loaded);
            if read {
                break;
            }
        }
        tier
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

/// Off Windows a hidden file is one whose name starts with a dot, which the caller skips by its
/// name, as the CLI does (no attribute or file flag counts).
#[cfg(not(windows))]
fn is_hidden(_entry: &std::fs::DirEntry) -> bool {
    false
}

fn path_text(path: &Path) -> String {
    path.display().to_string()
}

/// The managed documents: those in force, and the admin documents that are not (a few keys
/// are read from every admin source, pages/managed-settings.md).
struct Managed {
    /// Lowest precedence first (the last one that sets a key wins it).
    applied: Vec<Doc>,
    /// Admin documents below the selected one, lowest precedence first.
    other: Vec<Doc>,
    /// `managedSourcesBehavior: "merge"` (lists union).
    merged: bool,
}

/// Reads the managed documents. Both admin tiers are read (for `managedSourcesBehavior`, the
/// cross-source keys and their notes); HKCU only when neither is present. The MDM tier is HKLM
/// on Windows and the managed preferences on macOS; no system has both.
fn managed_docs(config: &PolicyConfig, reader: &mut Reader) -> Managed {
    let mut machine = reader.registry(config.registry.as_ref(), RegistryHive::LocalMachine);
    let preferences = reader.preferences(config.preferences.as_ref());
    machine.present |= preferences.present;
    machine.docs.extend(preferences.docs);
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
        return Managed { applied: docs, other: Vec::new(), merged: true };
    }
    if machine.present {
        return Managed { applied: machine.docs, other: files.docs, merged: false };
    }
    if files.present {
        return Managed { applied: files.docs, other: Vec::new(), merged: false };
    }
    // HKCU only when no admin document is present above it.
    let user = reader.registry(config.registry.as_ref(), RegistryHive::CurrentUser);
    Managed { applied: user.docs, other: Vec::new(), merged: false }
}

/// The profile's and the project's own settings files.
fn own_docs(inputs: &PolicyInputs<'_>, reader: &mut Reader) -> (Option<Doc>, Vec<Doc>) {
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
            let location = format!(".claude{}{name}", std::path::MAIN_SEPARATOR);
            if let Some(doc) = reader.settings_file(kind, &path, location) {
                project.push(doc);
            }
        }
    }
    (user, project)
}

/// Whether `managed-mcp.json` is deployed.
fn managed_mcp_file(config: &PolicyConfig) -> Option<PathBuf> {
    let path = config.managed_dir.as_ref()?.join(MANAGED_MCP);
    std::fs::metadata(&path).is_ok_and(|m| m.is_file()).then_some(path)
}

/// The effect of the version-range keys for the CLI in use: blocked when it is outside the
/// range, or when the range excludes Monolith's version gate.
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
    let managed = managed_docs(config, &mut reader).applied;
    let admin_kinds =
        [PolicySourceKind::MachineRegistry, PolicySourceKind::ManagedPreferences, PolicySourceKind::ManagedFile];
    let (user, project) = own_docs(inputs, &mut reader);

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
    if let Some(path) = managed_mcp_file(config) {
        let source = PolicySource { kind: PolicySourceKind::ManagedMcp, location: path_text(&path) };
        keys.push(PolicyKey { key: MANAGED_MCP.to_string(), source, effect: PolicyEffect::McpRestricted });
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

/// Of `wanted`, the hook events the managed settings in force handle (names only; read like
/// [`read_view`]; [`crate::hooks_config`]).
pub fn managed_hook_events(config: &PolicyConfig, wanted: &[&'static str]) -> std::collections::BTreeSet<&'static str> {
    let mut reader = Reader { notes: Vec::new(), unknown: false };
    let managed = managed_docs(config, &mut reader).applied;
    managed
        .iter()
        .filter_map(|d| d.value.get("hooks"))
        .flat_map(|hooks| crate::hooks_config::handled(hooks, wanted))
        .collect()
}

/// The managed settings in force with their places, the strongest last (blocking; read like
/// [`read_view`]; [`crate::context_files`]).
pub(crate) fn managed_values(config: &PolicyConfig) -> Vec<(String, Value)> {
    let mut reader = Reader { notes: Vec::new(), unknown: false };
    let managed = managed_docs(config, &mut reader).applied;
    managed.into_iter().map(|d| (d.source.location, d.value)).collect()
}

/// The permission rules of one managed document.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ManagedRuleDoc {
    pub source: PolicySource,
    /// Each rule with its list and its place in it, in the lists' order.
    pub rules: Vec<crate::rules::Rule>,
}

/// The organization's permission rules.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ManagedRules {
    /// The documents in force, the highest-ranked first; those without a rule are kept, so a
    /// document's place says which it is.
    pub docs: Vec<ManagedRuleDoc>,
    /// `allowManagedPermissionRulesOnly`.
    pub only: bool,
    pub notes: Vec<PolicyNote>,
}

/// The permission rules of the managed sources in force, read like [`read_view`]. The view keeps
/// values back; these are meant to be seen: the user's own CLI lists them.
pub fn managed_rules(config: &PolicyConfig) -> ManagedRules {
    let mut reader = Reader { notes: Vec::new(), unknown: false };
    let managed = managed_docs(config, &mut reader).applied;
    let only = managed.iter().rev().find_map(|d| d.value.get("allowManagedPermissionRulesOnly"));
    let only = only.and_then(Value::as_bool) == Some(true);
    let docs =
        managed.iter().rev().map(|d| ManagedRuleDoc { source: d.source.clone(), rules: rules_of(&d.value) }).collect();
    ManagedRules { docs, only, notes: reader.notes }
}

/// The rules of a settings document; what is not a text is none.
fn rules_of(doc: &Value) -> Vec<crate::rules::Rule> {
    let permissions = doc.get("permissions");
    let mut out = Vec::new();
    for list in RuleBehavior::ALL {
        let rules = permissions.and_then(|p| p.get(list.key())).and_then(Value::as_array);
        for (index, rule) in rules.into_iter().flatten().enumerate() {
            out.extend(rule.as_str().map(|raw| (list, index, raw.to_string())));
        }
    }
    out
}

// ---------------------------------------------------------------------------------------
// MCP servers: would the policy let this server be added?

/// A server as the MCP lists compare it (pages/managed-mcp.md "How a server is evaluated").
/// Its command can hold secrets: compared in memory and dropped, so no `Debug`.
#[derive(Clone, Copy)]
pub struct McpCandidate<'a> {
    pub name: &'a str,
    /// The command and its arguments (a local server).
    pub command: Option<&'a [String]>,
    pub url: Option<&'a str>,
}

/// What the policy says about one server.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct McpVerdict {
    /// The server may not be added.
    pub block: Option<McpBlock>,
    /// The organization provides a server of this name (`managedMcpServers`): it is not
    /// removed from here, and it wins over one the user adds.
    pub managed_name: bool,
    /// A policy may apply that Monolith cannot read.
    pub unknown: bool,
}

fn entries<'d>(doc: &'d Doc, key: &str) -> Option<&'d Vec<Value>> {
    doc.value.get(key)?.as_array()
}

/// The policy's answer for one server, read like [`read_view`] (the same sources, the same
/// ranking; values stay in memory and are dropped). In order, as the CLI checks them:
///
/// - `managed-mcp.json` has exclusive control (`exclusive`);
/// - `strictPluginOnlyCustomization` `true` or with `"mcp"`: plugin servers only
///   (`pluginsOnly`);
/// - `deniedMcpServers` of every source (`denied`);
/// - `allowedMcpServers` (`notAllowed`): the managed list, plus the user's and the project's
///   own unless `allowManagedMcpServersOnly` is on in any admin source.
///
/// A `${VAR}` in a policy entry is not expanded here: a deny entry with one matches anything
/// in its place and an allow entry with one matches nothing, so Monolith never lets through
/// what the CLI may block.
pub fn mcp_verdict(config: &PolicyConfig, inputs: &PolicyInputs<'_>, server: &McpCandidate<'_>) -> McpVerdict {
    let mut reader = Reader { notes: Vec::new(), unknown: false };
    let managed = managed_docs(config, &mut reader);
    let (user, project) = own_docs(inputs, &mut reader);
    let own: Vec<&Doc> = user.iter().chain(&project).collect();
    let top = |key: &str| managed.applied.iter().rev().find_map(|d| d.value.get(key));
    // Every admin source, the highest-ranked first.
    let admin: Vec<&Doc> = managed.applied.iter().rev().chain(managed.other.iter().rev()).collect();

    let managed_name =
        top("managedMcpServers").and_then(Value::as_object).is_some_and(|servers| servers.contains_key(server.name));
    let plugins_only = top("strictPluginOnlyCustomization").is_some_and(|v| {
        v.as_bool() == Some(true) || v.as_array().is_some_and(|a| a.iter().any(|s| s.as_str() == Some("mcp")))
    });
    let denied = |d: &&&Doc| entries(d, "deniedMcpServers").is_some_and(|l| l.iter().any(|e| denies(e, server)));
    let locked = admin.iter().any(|d| d.value.get("allowManagedMcpServersOnly").and_then(Value::as_bool) == Some(true));

    // The allowlists that count; none set anywhere allows everything.
    let lists = |d: &&Doc| entries(d, "allowedMcpServers").is_some();
    let managed_lists: Vec<&Doc> = if managed.merged {
        managed.applied.iter().filter(lists).collect()
    } else if locked {
        admin.iter().copied().find(lists).into_iter().collect()
    } else {
        managed.applied.iter().rev().find(lists).into_iter().collect()
    };
    let own_lists: Vec<&Doc> = if locked { Vec::new() } else { own.iter().copied().filter(lists).collect() };
    let allow: Vec<&Value> =
        managed_lists.iter().chain(&own_lists).filter_map(|d| entries(d, "allowedMcpServers")).flatten().collect();
    let listed = !managed_lists.is_empty() || !own_lists.is_empty();

    let (code, organization) = if managed_mcp_file(config).is_some() {
        ("exclusive", true)
    } else if plugins_only {
        ("pluginsOnly", true)
    } else if admin.iter().any(|d| denied(&d)) {
        ("denied", true)
    } else if own.iter().any(|d| denied(&d)) {
        ("denied", false)
    } else if listed && !allowed(&allow, server) {
        ("notAllowed", !managed_lists.is_empty())
    } else {
        ("", false)
    };
    let block = (!code.is_empty()).then(|| McpBlock { code: code.into(), organization });
    let unknown = reader.unknown || top("policyHelper").is_some_and(|v| !v.is_null());
    tracing::debug!(profile = %inputs.profile_id, block = code, unknown, "mcp policy read");
    McpVerdict { block, managed_name, unknown }
}

/// `${...}` in a policy text, as one character no URL or argument holds.
const VAR: char = '\u{1}';

fn with_vars(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(i) = rest.find("${") {
        let Some(end) = rest[i..].find('}') else { break };
        out.push_str(&rest[..i]);
        out.push(VAR);
        rest = &rest[i + end + 1..];
    }
    out.push_str(rest);
    out
}

/// `*` (and a variable) matches any run of characters.
fn glob(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let wild = |c: &char| *c == '*' || *c == VAR;
    let (mut i, mut j) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while j < t.len() {
        if p.get(i).is_some_and(wild) {
            star = Some((i, j));
            i += 1;
        } else if p.get(i) == t.get(j) {
            i += 1;
            j += 1;
        } else if let Some((si, sj)) = star {
            i = si + 1;
            j = sj + 1;
            star = Some((si, sj + 1));
        } else {
            return false;
        }
    }
    p[i..].iter().all(wild)
}

struct PolicyUrl {
    scheme: String,
    host: String,
    port: Option<String>,
    path: Option<String>,
}

fn policy_url(text: &str) -> Option<PolicyUrl> {
    let (scheme, rest) = text.split_once("://")?;
    let rest = rest.split('#').next().unwrap_or(rest);
    let (authority, path) = match rest.find(['/', '?']) {
        Some(i) => (&rest[..i], Some(rest[i..].to_string())),
        None => (rest, None),
    };
    let authority = authority.rsplit_once('@').map_or(authority, |(_, h)| h);
    let (host, port) = match authority.strip_prefix('[') {
        Some(v6) => {
            let (h, after) = v6.split_once(']')?;
            (format!("[{h}]"), after.strip_prefix(':').map(str::to_string))
        }
        None => match authority.rsplit_once(':') {
            Some((h, p)) => (h.to_string(), Some(p.to_string())),
            None => (authority.to_string(), None),
        },
    };
    Some(PolicyUrl {
        scheme: scheme.to_ascii_lowercase(),
        host: host.trim_end_matches('.').to_ascii_lowercase(),
        port,
        path,
    })
}

/// A `serverUrl` entry against a server's URL (pages/managed-mcp.md "How serverUrl entries
/// match"): `*` anywhere, the host without case, a pattern without a path matches any path, a
/// pattern without a port the scheme's default one (every port when its host has a `*`).
fn url_matches(pattern: &str, url: &str, deny: bool) -> bool {
    let pattern = with_vars(pattern);
    // What a variable (the entry's or the server's own) expands to is not known here.
    if (pattern.contains(VAR) || url.contains("${")) && !deny {
        return false;
    }
    if url.contains("${") {
        return true;
    }
    let (Some(p), Some(u)) = (policy_url(&pattern), policy_url(url)) else {
        // A deny entry that is one variable could be any URL.
        return pattern.contains(VAR);
    };
    let default = if u.scheme == "https" || u.scheme == "wss" { "443" } else { "80" };
    let port = u.port.as_deref().filter(|p| !p.is_empty()).unwrap_or(default);
    let port_ok = match p.port.as_deref() {
        Some(want) => glob(want, port),
        None => p.host.contains(['*', VAR]) || port == default,
    };
    let path = u.path.as_deref().filter(|p| !p.is_empty()).unwrap_or("/");
    let path_ok = match p.path.as_deref() {
        None => true,
        // A deny entry also matches the path alone, whatever the query says.
        Some(want) => glob(want, path) || (deny && glob(want, path.split('?').next().unwrap_or(path))),
    };
    glob(&p.scheme, &u.scheme) && glob(&p.host, &u.host) && port_ok && path_ok
}

/// A `serverCommand` entry: the command and every argument, in order.
fn command_matches(entry: &[Value], command: &[String], deny: bool) -> bool {
    entry.len() == command.len()
        && entry.iter().zip(command).all(|(want, have)| {
            let Some(want) = want.as_str() else { return false };
            let want = with_vars(want);
            if have.contains("${") {
                return deny;
            }
            if want.contains(VAR) { deny && glob(&want, have) } else { want == *have }
        })
}

fn denies(entry: &Value, server: &McpCandidate<'_>) -> bool {
    let name = entry.get("serverName").and_then(Value::as_str);
    let command = entry.get("serverCommand").and_then(Value::as_array);
    let url = entry.get("serverUrl").and_then(Value::as_str);
    name.is_some_and(|n| n.trim() == server.name)
        || command.zip(server.command).is_some_and(|(want, have)| command_matches(want, have, true))
        || url.zip(server.url).is_some_and(|(want, have)| url_matches(want, have, true))
}

/// The allowlist: a `serverName` counts only when no entry of the server's own kind exists.
fn allowed(list: &[&Value], server: &McpCandidate<'_>) -> bool {
    let name = || list.iter().any(|e| e.get("serverName").and_then(Value::as_str) == Some(server.name));
    if let Some(url) = server.url {
        let urls: Vec<&str> = list.iter().filter_map(|e| e.get("serverUrl").and_then(Value::as_str)).collect();
        return if urls.is_empty() { name() } else { urls.iter().any(|p| url_matches(p, url, false)) };
    }
    let Some(command) = server.command else { return name() };
    let commands: Vec<&Vec<Value>> =
        list.iter().filter_map(|e| e.get("serverCommand").and_then(Value::as_array)).collect();
    if commands.is_empty() { name() } else { commands.iter().any(|c| command_matches(c, command, false)) }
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

    /// Managed preferences with fixed answers, in the CLI's order (the user's, the device's).
    #[derive(Default)]
    struct FakePreferences(Vec<(&'static str, PreferencesRead)>);

    impl FakePreferences {
        fn json(path: &'static str, text: &str) -> (&'static str, PreferencesRead) {
            (path, PreferencesRead::Json(serde_json::from_str(text).unwrap()))
        }
    }

    impl ManagedPreferences for FakePreferences {
        fn documents(&self) -> Vec<PreferencesDocument> {
            self.0.iter().map(|(p, r)| PreferencesDocument { path: PathBuf::from(p), read: r.clone() }).collect()
        }
    }

    const USER_PLIST: &str = "/Library/Managed Preferences/u/com.anthropic.claudecode.plist";
    const DEVICE_PLIST: &str = "/Library/Managed Preferences/com.anthropic.claudecode.plist";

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
            self.read_config(&config, cli)
        }
        /// With managed preferences (and a registry that records what was read).
        fn read_preferences(&self, preferences: FakePreferences, registry: &Arc<FakeRegistry>) -> PolicyView {
            let config =
                PolicyConfig::new(Some(self.managed()), registry.clone()).with_preferences(Arc::new(preferences));
            self.read_config(&config, None)
        }
        fn read_config(&self, config: &PolicyConfig, cli: Option<Version>) -> PolicyView {
            let profile = ProfileId::new("p1");
            let project = ProjectId::new("j1");
            let config_dir = self.config();
            let project_dir = self.project();
            read_view(
                config,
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

    // ---- One test per core key ----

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
        let local = if cfg!(windows) { r".claude\settings.local.json" } else { ".claude/settings.local.json" };
        assert_eq!(view.keys[1].source.location, local);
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

    /// macOS: the managed preferences are the MDM tier, in HKLM's place: over the file, and with
    /// one present HKCU is not read (there is none on macOS; the rule is the same).
    #[test]
    fn managed_preferences_are_the_mdm_tier() {
        let m = Machine::new();
        m.managed_file(r#"{ "disableAutoMode": "disable", "allowManagedHooksOnly": true }"#);
        let registry = Arc::new(FakeRegistry::default());
        let prefs = FakePreferences(vec![FakePreferences::json(
            USER_PLIST,
            r#"{ "permissions": { "disableBypassPermissionsMode": "disable" }, "enforceAnthropicSignIn": true }"#,
        )]);
        let view = m.read_preferences(prefs, &registry);
        assert_eq!(
            keys(&view),
            vec![
                ("permissions.disableBypassPermissionsMode".into(), K::ManagedPreferences, E::BypassUnavailable),
                ("enforceAnthropicSignIn".into(), K::ManagedPreferences, E::SignInEnforced),
            ],
            "first-wins: the file is not in force, and the admin key counts from the plist"
        );
        assert_eq!(view.keys[0].source.location, USER_PLIST);
        assert!(!view.may_apply_unknown);
        assert_eq!(*registry.reads.lock().unwrap(), [RegistryHive::LocalMachine], "no HKCU under an admin tier");
        // "merge" in either combines them.
        let prefs = FakePreferences(vec![FakePreferences::json(
            USER_PLIST,
            r#"{ "managedSourcesBehavior": "merge", "disableAllHooks": true }"#,
        )]);
        let view = m.read_preferences(prefs, &Arc::new(FakeRegistry::default()));
        let mut found = keys(&view);
        found.sort();
        assert_eq!(
            found,
            vec![
                ("allowManagedHooksOnly".into(), K::ManagedFile, E::NoHookRoute),
                ("disableAllHooks".into(), K::ManagedPreferences, E::NoHookRoute),
                ("disableAutoMode".into(), K::ManagedFile, E::AutoUnavailable),
            ]
        );
    }

    /// The first plist that can be read is the document: an unreadable one before it is a note
    /// that makes the view unknown, and none after it is looked at, even with keys.
    #[test]
    fn the_first_readable_plist_is_the_document() {
        let m = Machine::new();
        let registry = Arc::new(FakeRegistry::default());
        let prefs = FakePreferences(vec![
            (USER_PLIST, PreferencesRead::Unreadable),
            FakePreferences::json(DEVICE_PLIST, r#"{ "disableAutoMode": "disable" }"#),
        ]);
        let view = m.read_preferences(prefs, &registry);
        assert_eq!(keys(&view), one("disableAutoMode", K::ManagedPreferences, E::AutoUnavailable));
        assert_eq!(view.keys[0].source.location, DEVICE_PLIST);
        assert_eq!(view.notes.len(), 1);
        assert_eq!(
            (view.notes[0].source.kind, view.notes[0].problem),
            (K::ManagedPreferences, PolicyProblem::Unreadable)
        );
        assert_eq!(view.notes[0].source.location, USER_PLIST);
        assert!(view.may_apply_unknown);

        // The user's plist is there and says nothing: the device's is not read.
        let prefs = FakePreferences(vec![
            FakePreferences::json(USER_PLIST, "{}"),
            FakePreferences::json(DEVICE_PLIST, r#"{ "disableAutoMode": "disable" }"#),
        ]);
        m.managed_file(r#"{ "allowManagedHooksOnly": true }"#);
        let view = m.read_preferences(prefs, &Arc::new(FakeRegistry::default()));
        assert_eq!(
            keys(&view),
            one("allowManagedHooksOnly", K::ManagedFile, E::NoHookRoute),
            "an empty plist is absent"
        );

        // A plist that cannot be converted, or is no dictionary, is present and unknown.
        for (read, problem) in [
            (PreferencesRead::Invalid, PolicyProblem::Invalid),
            (PreferencesRead::TooLarge, PolicyProblem::TooLarge),
            (PreferencesRead::Json(serde_json::json!([1])), PolicyProblem::NotAnObject),
        ] {
            let view =
                m.read_preferences(FakePreferences(vec![(USER_PLIST, read)]), &Arc::new(FakeRegistry::default()));
            assert!(view.keys.is_empty(), "the file is shadowed by the unreadable admin document");
            assert_eq!(view.notes.iter().map(|n| n.problem).collect::<Vec<_>>(), [problem]);
            assert!(view.may_apply_unknown);
        }
        // Absent ones are passed over.
        let prefs =
            FakePreferences(vec![(USER_PLIST, PreferencesRead::Absent), (DEVICE_PLIST, PreferencesRead::Absent)]);
        let view = m.read_preferences(prefs, &Arc::new(FakeRegistry::default()));
        assert_eq!(keys(&view), one("allowManagedHooksOnly", K::ManagedFile, E::NoHookRoute));
        assert!(view.notes.is_empty());
    }

    #[test]
    fn the_managed_folder_is_where_the_cli_of_this_os_reads_it() {
        let expected = if cfg!(windows) {
            r"C:\Program Files\ClaudeCode"
        } else if cfg!(target_os = "macos") {
            "/Library/Application Support/ClaudeCode"
        } else {
            "/etc/claude-code"
        };
        assert_eq!(MANAGED_DIR, expected);
        assert_eq!(PolicyConfig::system().managed_dir.as_deref(), Some(Path::new(expected)));
        assert!(NoPreferences.documents().is_empty());
        #[cfg(not(target_os = "macos"))]
        assert!(SystemPreferences.documents().is_empty(), "the CLI reads managed preferences on macOS only");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn plists_become_json_as_plutil_makes_them() {
        let xml = br#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>permissions</key><dict><key>disableBypassPermissionsMode</key><string>disable</string></dict>
  <key>allowedMcpServers</key><array><dict><key>serverName</key><string>docs</string></dict></array>
  <key>enforceAnthropicSignIn</key><true/>
  <key>cleanupPeriodDays</key><integer>30</integer>
  <key>ratio</key><real>0.5</real>
</dict></plist>"#;
        let PreferencesRead::Json(v) = mac::parse_plist(xml) else { panic!("{:?}", mac::parse_plist(xml)) };
        assert_eq!(
            v,
            serde_json::json!({
                "permissions": { "disableBypassPermissionsMode": "disable" },
                "allowedMcpServers": [{ "serverName": "docs" }],
                "enforceAnthropicSignIn": true,
                "cleanupPeriodDays": 30,
                "ratio": 0.5
            })
        );
        // Binary plists too.
        let mut binary = Vec::new();
        plist::Value::from_reader(std::io::Cursor::new(&xml[..])).unwrap().to_writer_binary(&mut binary).unwrap();
        assert_eq!(mac::parse_plist(&binary), PreferencesRead::Json(v));
        // A date or data value has no JSON form: the whole document is unreadable, as with plutil.
        let dated = br#"<plist version="1.0"><dict><key>d</key><date>2026-12-01T00:00:00Z</date></dict></plist>"#;
        assert_eq!(mac::parse_plist(dated), PreferencesRead::Invalid);
        let data = br#"<plist version="1.0"><dict><key>d</key><data>AAEC</data></dict></plist>"#;
        assert_eq!(mac::parse_plist(data), PreferencesRead::Invalid);
        assert_eq!(mac::parse_plist(b"not a plist"), PreferencesRead::Invalid);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_users_plist_comes_before_the_devices_and_files_are_read_capped() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        assert_eq!(
            mac::preference_paths(dir, Some("u")),
            [dir.join("u").join("com.anthropic.claudecode.plist"), dir.join("com.anthropic.claudecode.plist")]
        );
        for odd in [None, Some(""), Some("../x"), Some("..")] {
            assert_eq!(mac::preference_paths(dir, odd), [dir.join("com.anthropic.claudecode.plist")], "{odd:?}");
        }
        let file = dir.join("com.anthropic.claudecode.plist");
        assert_eq!(mac::read_plist(&file), PreferencesRead::Absent);
        assert_eq!(mac::read_plist(&dir.join("not-a-dir").join("x.plist")), PreferencesRead::Absent);
        std::fs::write(&file, br#"<plist version="1.0"><dict><key>a</key><true/></dict></plist>"#).unwrap();
        assert_eq!(mac::read_plist(&file), PreferencesRead::Json(serde_json::json!({ "a": true })));
        std::fs::write(&file, vec![b' '; usize::try_from(MAX_DOCUMENT_BYTES).unwrap() + 1]).unwrap();
        assert_eq!(mac::read_plist(&file), PreferencesRead::TooLarge);
        assert_eq!(mac::read_plist(dir), PreferencesRead::Unreadable, "a folder");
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
        // Boolean true only; "disable" is the other spelling of the tools key.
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
        // A ceiling below Monolith's gate blocks whatever is installed.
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

    // The MCP lists, per server.

    fn verdict(m: &Machine, registry: FakeRegistry, server: McpCandidate<'_>) -> McpVerdict {
        let config = PolicyConfig::new(Some(m.managed()), Arc::new(registry));
        let (id, project_id) = (ProfileId::new("ab12cd34"), ProjectId::new("p1"));
        let (cfg, dir) = (m.config(), m.project());
        let inputs = PolicyInputs {
            profile_id: &id,
            project_id: Some(&project_id),
            config_dir: Some(&cfg),
            project_dir: Some(&dir),
            cli_version: None,
        };
        mcp_verdict(&config, &inputs, &server)
    }

    fn url_server<'a>(name: &'a str, url: &'a str) -> McpCandidate<'a> {
        McpCandidate { name, command: None, url: Some(url) }
    }

    fn code(v: &McpVerdict) -> Option<(&str, bool)> {
        v.block.as_ref().map(|b| (b.code.as_str(), b.organization))
    }

    /// A server a policy blocks cannot be added. Every key of the MCP policy.
    #[test]
    fn each_mcp_policy_key_blocks_what_it_says() {
        let npx = ["npx".to_string(), "-y".to_string(), "@acme/w@1.0.0".to_string()];
        let local = McpCandidate { name: "w", command: Some(&npx), url: None };
        let docs = url_server("docs", "https://mcp.example.invalid/v1");
        let clear = Machine::new();
        assert_eq!(verdict(&clear, FakeRegistry::default(), docs), McpVerdict::default());

        let m = Machine::new();
        m.write(m.managed().join(MANAGED_MCP), r#"{ "mcpServers": {} }"#);
        assert_eq!(code(&verdict(&m, FakeRegistry::default(), docs)), Some(("exclusive", true)));
        assert_eq!(code(&verdict(&m, FakeRegistry::default(), local)), Some(("exclusive", true)));

        for (text, want) in [
            (r#"{ "strictPluginOnlyCustomization": true }"#, Some(("pluginsOnly", true))),
            (r#"{ "strictPluginOnlyCustomization": ["mcp"] }"#, Some(("pluginsOnly", true))),
            (r#"{ "strictPluginOnlyCustomization": ["skills", "hooks"] }"#, None),
            (r#"{ "deniedMcpServers": [{ "serverName": "docs" }] }"#, Some(("denied", true))),
            (r#"{ "deniedMcpServers": [{ "serverUrl": "https://*.example.invalid/*" }] }"#, Some(("denied", true))),
            (r#"{ "deniedMcpServers": [{ "serverUrl": "${CORP}/*" }] }"#, Some(("denied", true))),
            (r#"{ "deniedMcpServers": [{ "serverUrl": "https://other.invalid/*" }] }"#, None),
            (r#"{ "allowedMcpServers": [] }"#, Some(("notAllowed", true))),
            (r#"{ "allowedMcpServers": [{ "serverUrl": "https://mcp.example.invalid/*" }] }"#, None),
            (r#"{ "allowedMcpServers": [{ "serverUrl": "https://${H}/*" }] }"#, Some(("notAllowed", true))),
            (r#"{ "allowedMcpServers": [{ "serverName": "docs" }] }"#, None),
            // A name does not count once a URL entry exists.
            (
                r#"{ "allowedMcpServers": [{ "serverName": "docs" }, { "serverUrl": "https://other.invalid" }] }"#,
                Some(("notAllowed", true)),
            ),
            // Denied wins over allowed.
            (
                r#"{ "allowedMcpServers": [{ "serverName": "docs" }], "deniedMcpServers": [{ "serverName": "docs" }] }"#,
                Some(("denied", true)),
            ),
            (r#"{ "managedMcpServers": { "docs": { "type": "http", "url": "https://x.invalid" } } }"#, None),
        ] {
            let m = Machine::new();
            m.managed_file(text);
            let v = verdict(&m, FakeRegistry::default(), docs);
            assert_eq!(code(&v), want, "{text}");
            assert_eq!(v.managed_name, text.contains("managedMcpServers"), "{text}");
            assert!(!v.unknown);
            // The same key in the registry.
            let m = Machine::new();
            assert_eq!(code(&verdict(&m, FakeRegistry::machine(text), docs)), want, "{text}");
        }
        for (text, want) in [
            (r#"{ "allowedMcpServers": [{ "serverCommand": ["npx", "-y", "@acme/w@1.0.0"] }] }"#, None),
            (r#"{ "allowedMcpServers": [{ "serverCommand": ["npx", "-y"] }] }"#, Some(("notAllowed", true))),
            (
                r#"{ "allowedMcpServers": [{ "serverName": "w" }, { "serverCommand": ["node", "x"] }] }"#,
                Some(("notAllowed", true)),
            ),
            (r#"{ "allowedMcpServers": [{ "serverName": "w" }] }"#, None),
            (
                r#"{ "deniedMcpServers": [{ "serverCommand": ["npx", "-y", "@acme/w@1.0.0"] }] }"#,
                Some(("denied", true)),
            ),
            (r#"{ "deniedMcpServers": [{ "serverCommand": ["npx", "-y", "@acme/${P}"] }] }"#, Some(("denied", true))),
            (r#"{ "deniedMcpServers": [{ "serverCommand": ["npx", "-y", "@acme/w@1.0.0", "--x"] }] }"#, None),
        ] {
            let m = Machine::new();
            m.managed_file(text);
            assert_eq!(code(&verdict(&m, FakeRegistry::default(), local)), want, "{text}");
        }
    }

    /// Which sources the lists come from (pages/managed-settings.md "Keys read from every
    /// admin source").
    #[test]
    fn mcp_lists_merge_across_scopes_and_the_lock_keeps_the_managed_one() {
        let docs = url_server("docs", "https://mcp.example.invalid/v1");
        let allow_docs = r#"{ "allowedMcpServers": [{ "serverUrl": "https://mcp.example.invalid" }] }"#;
        let allow_other = r#"{ "allowedMcpServers": [{ "serverUrl": "https://other.invalid" }] }"#;
        // The user's own list broadens an unlocked managed one.
        let m = Machine::new();
        m.managed_file(allow_other).write(m.config().join("settings.json"), allow_docs);
        assert_eq!(code(&verdict(&m, FakeRegistry::default(), docs)), None);
        // Locked: only the managed list counts.
        m.managed_file(
            r#"{ "allowManagedMcpServersOnly": true, "allowedMcpServers": [{ "serverUrl": "https://other.invalid" }] }"#,
        );
        assert_eq!(code(&verdict(&m, FakeRegistry::default(), docs)), Some(("notAllowed", true)));
        // The lock in a lower admin source still holds, and its list is used.
        let m = Machine::new();
        m.managed_file(
            r#"{ "allowManagedMcpServersOnly": true, "allowedMcpServers": [{ "serverUrl": "https://other.invalid" }] }"#,
        );
        let higher = || FakeRegistry::machine(r#"{ "disableAutoMode": "disable" }"#);
        assert_eq!(code(&verdict(&m, higher(), docs)), Some(("notAllowed", true)));
        // Without the lock, a lower admin source's allowlist is not read; its denylist is.
        let m = Machine::new();
        m.managed_file(allow_other);
        assert_eq!(code(&verdict(&m, higher(), docs)), None);
        m.managed_file(r#"{ "deniedMcpServers": [{ "serverName": "docs" }] }"#);
        assert_eq!(code(&verdict(&m, higher(), docs)), Some(("denied", true)));
        // Own lists block too, and are named as the user's own.
        let m = Machine::new();
        m.write(m.config().join("settings.json"), r#"{ "deniedMcpServers": [{ "serverName": "docs" }] }"#);
        assert_eq!(code(&verdict(&m, FakeRegistry::default(), docs)), Some(("denied", false)));
        let m = Machine::new();
        m.write(m.project().join(".claude").join("settings.json"), allow_other);
        assert_eq!(code(&verdict(&m, FakeRegistry::default(), docs)), Some(("notAllowed", false)));
        // An admin document that cannot be read: unknown, the CLI decides.
        let m = Machine::new();
        m.managed_file("{ not json");
        let v = verdict(&m, FakeRegistry::default(), docs);
        assert!(v.unknown && v.block.is_none());
    }

    #[test]
    fn mcp_url_patterns_match_as_documented() {
        for (pattern, url, want) in [
            ("https://mcp.example.com/*", "https://mcp.example.com/api", true),
            ("https://Mcp.Example.com./*", "https://mcp.example.com/api", true),
            ("https://mcp.example.com/*", "https://mcp.example.com:8443/api", false),
            ("https://mcp.example.com/*", "https://mcp.example.com:443/api", true),
            ("https://mcp.example.com", "https://mcp.example.com/any/path?q=1", true),
            ("https://mcp.example.com:8443/*", "https://mcp.example.com:8443/x", true),
            ("https://mcp.example.com:*/*", "https://mcp.example.com/x", true),
            ("https://*.example.com/*", "https://a.b.example.com:9000/x", true),
            ("https://*.example.com/*", "https://example.com/x", false),
            ("http://localhost:*/*", "http://localhost:3000/mcp", true),
            ("*://mcp.example.com/*", "http://mcp.example.com/mcp", true),
            ("*://mcp.example.com/*", "http://mcp.example.com:8080/mcp", false),
            ("https://mcp.example.com/API/*", "https://mcp.example.com/api/x", false),
            ("https://mcp.example.com/mcp", "https://mcp.example.com/mcp", true),
            ("https://mcp.example.com/mcp", "https://evil.com/?https://mcp.example.com/mcp", false),
            ("https://mcp.example.com/*", "https://user:p@mcp.example.com/x", true),
            ("https://mcp.example.com/*", "https://mcp.example.com.evil.com/x", false),
        ] {
            assert_eq!(url_matches(pattern, url, false), want, "{pattern} {url}");
            assert_eq!(url_matches(pattern, url, true), want, "{pattern} {url} (deny)");
        }
        // The query never hides a denied path; an allow entry must match it.
        assert!(url_matches("https://a.invalid/mcp", "https://a.invalid/mcp?x=1", true));
        assert!(!url_matches("https://a.invalid/mcp", "https://a.invalid/mcp?x=1", false));
        // A server whose own URL has a variable: denied by any URL entry, allowed by none.
        assert!(url_matches("https://a.invalid/*", "${BASE}/mcp", true));
        assert!(!url_matches("https://a.invalid/*", "https://a.invalid/${X}", false));
    }
}
