//! The per-session runtime folder: the bridge plugin and the `--settings` file.
//!
//! Layout under `Paths::session_runtime(session)` (which inherits the protected DACL of
//! `runtime\`):
//!
//! ```text
//! plugin\.claude-plugin\plugin.json   manifest, byte for byte from plugins/claude-bridge
//! plugin\hooks\hooks.json             the Elicitation HTTP hook
//! settings.json                       the --settings file
//! ```
//!
//! No generated file contains a token: hook headers reference `$MONOLITH_BRIDGE_TOKEN`,
//! which the CLI interpolates from its own environment. The settings never contain
//! allow rules, credential or login helpers, or keys that answer, skip or expire CLI dialogs
//! (hard constraints 2-4).

use std::path::{Path, PathBuf};

use monolith_core::{ExtensionChoices, Paths, ProfileId, SessionId};
use serde_json::{Map, Value, json};

use crate::env::ENV_BRIDGE_TOKEN;

/// The plugin's manifest name; a `--plugin-dir` plugin is enabled as `<name>@inline`.
pub const PLUGIN_NAME: &str = "monolith-bridge";
pub const PLUGIN_ID: &str = "monolith-bridge@inline";
/// The fixed manifest, embedded from the repository.
pub const MANIFEST_TEMPLATE: &str = include_str!("../../../plugins/claude-bridge/.claude-plugin/plugin.json");

/// The hooks a chat registers: the stream
/// already carries messages, tools, subagents, todos, compaction and the result, and the
/// stdio permission host answers permissions, AskUserQuestion and ExitPlanMode. A
/// `PermissionRequest` hook would race that host (hooks and a host run side by side and the
/// first decision wins), so there is none: one approval route per
/// session. MCP elicitations also come as `elicitation` control requests on the chat's own
/// stdin when no hook settled them; the hook stays only while [`ELICITATION_HOOK`] is
/// on. Its request stays open until the user decides on the card.
pub const HOOK_EVENTS: &[&str] = &["Elicitation"];

/// Whether chats still register the plugin's `Elicitation` HTTP hook (the default of
/// `AdapterConfig::elicitation_hook`). On until a check shows that the real CLI sends
/// `elicitation` control requests to a stdio host without the hook (otherwise the hook and
/// `--plugin-dir` stay).
/// Off, a chat registers no HTTP hook and loads no plugin at all (`--plugin-dir` is not
/// passed): one route, no network endpoint. A managed `allowManagedHooksOnly` or
/// `disableAllHooks` (`noHookRoute`) and the account's own `disableAllHooks` turn it off per launch
/// already, since the plugin's hook would not run.
pub const ELICITATION_HOOK: bool = true;

/// Provider variables blanked in the settings env of subscription profiles
/// (docs/constraints.md Appendix B item 5, plus a few more).
pub const PROVIDER_GUARD_NAMES: &[&str] = &[
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_CUSTOM_HEADERS",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
    "CLAUDE_CODE_USE_ANTHROPIC_AWS",
    "CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD",
    "CLAUDE_CODE_USE_MANTLE",
];

/// Top-level keys the generated settings may contain.
pub const ALLOWED_SETTINGS_KEYS: &[&str] = &[
    "env",
    "cleanupPeriodDays",
    "disableAllHooks",
    "preferredNotifChannel",
    "enabledPlugins",
    "permissions",
    // The chat's Ultracode switch at launch when it also has an effort level (a level of
    // its own would be replaced by `--effort ultracode`'s xhigh).
    "ultracode",
    // The chat's extension choices (`crate::choices::CHOICE_SETTINGS_KEYS`), each value
    // checked by `choices::check_choice_value`. `enabledPlugins` also carries the bridge entry
    // while `--plugin-dir` is passed.
    "skillOverrides",
    "deniedMcpServers",
    "disabledMcpjsonServers",
];

/// Keys that must never appear in the generated settings (hard constraints 2-4 and 7;
/// scripts/lib/dev-env.mjs FORBIDDEN_SETTINGS_KEYS).
pub const FORBIDDEN_SETTINGS_KEYS: &[&str] = &[
    "apiKeyHelper",
    "awsAuthRefresh",
    "awsCredentialExport",
    "gcpAuthRefresh",
    "otelHeadersHelper",
    "forceLoginMethod",
    "forceLoginOrgUUID",
    "skipDangerousModePermissionPrompt",
    "skipAutoPermissionPrompt",
    "askUserQuestionTimeout",
    "dialogExpiry",
    "autoContinueAtUsageLimit",
    "hooks",
    "allowedHttpHookUrls",
    "httpHookAllowedEnvVars",
];

/// The feature switch a chat's settings env may carry besides the guards, with its only value:
/// Claude's task tools (TaskCreate, TaskUpdate, TaskList, TaskGet) for the checklist, set only
/// while the setting "Checklist" is on. It goes in the per-session
/// `--settings` env, never in the process env (an inherited value is stripped with every
/// `CLAUDE_*` name, docs/constraints.md Appendix B item 2). It names a CLI feature, not the client (hard
/// constraint 3).
pub const CHECKLIST_ENV: (&str, &str) = ("CLAUDE_CODE_ENABLE_TODO_TOOLS", "1");

/// The only key allowed under `permissions` (restriction-only rules).
pub const ALLOWED_PERMISSION_KEYS: &[&str] = &["deny"];

/// Child environment additions of a session with the plugin (no hot reload of
/// the fixed template).
pub const PLUGIN_ENV_ADDITIONS: &[(&str, &str)] = &[("CLAUDE_CODE_PLUGIN_DIR_WATCH", "0")];

/// The default hold time of a decision hook; the CLI's own default handler timeout is 600 s.
pub const DEFAULT_DECISION_TIMEOUT_S: u64 = 600;

#[derive(Debug, thiserror::Error)]
pub enum PluginError {
    #[error("invalid session id {0:?}")]
    InvalidSessionId(String),
    #[error("{0} is not a local drive path; Monolith data must stay on a local disk")]
    NotLocalPath(String),
    #[error("the generated settings failed the checks: {0:?}")]
    Settings(Vec<String>),
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
}

/// The session's own account files, denied to its file tools.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OwnAccount<'a> {
    /// A Monolith profile: `<config_dir>\.credentials.json`, `.claude.json`, `.config.json`.
    Profile { config_dir: &'a Path },
    /// The adopted default login: `~\.claude\.credentials.json`, `~\.claude.json`,
    /// `~\.claude\.config.json`.
    Default { user_profile: &'a Path },
}

impl OwnAccount<'_> {
    pub fn credential_files(&self) -> Vec<PathBuf> {
        match self {
            OwnAccount::Profile { config_dir } => {
                vec![
                    config_dir.join(".credentials.json"),
                    config_dir.join(".claude.json"),
                    config_dir.join(".config.json"),
                ]
            }
            OwnAccount::Default { user_profile } => vec![
                user_profile.join(".claude").join(".credentials.json"),
                user_profile.join(".claude.json"),
                user_profile.join(".claude").join(".config.json"),
            ],
        }
    }
}

/// A chat in a Monolith worktree: the checkout the
/// project lives in, which the chat's file tools may not edit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MainCheckout<'a> {
    /// The project's checkout (its git top level).
    pub root: &'a Path,
    /// The worktree's root folder.
    pub worktree: &'a Path,
    /// The rules also go into `--settings` (`false` under a managed
    /// `allowManagedPermissionRulesOnly`, which ignores settings rules).
    pub in_settings: bool,
}

/// Inputs for one session's runtime folder.
#[derive(Clone, Debug)]
pub struct SessionPlan<'a> {
    pub paths: &'a Paths,
    pub session: &'a SessionId,
    pub profile: &'a ProfileId,
    pub account: OwnAccount<'a>,
    /// Every other profile (their `profiles\<id>\` and `attachments\<id>\` are denied).
    pub other_profiles: &'a [ProfileId],
    /// Other accounts' config folders outside `profiles\` (the adopted default login's
    /// `~\.claude` or its persisted `CLAUDE_CONFIG_DIR`), denied with everything below.
    /// Folders that are not local drive paths (absolute paths off Windows) are skipped (rules
    /// need the `//c/` or `//Users/...` form).
    pub other_account_dirs: &'a [PathBuf],
    /// Other accounts' single files (the default login's `~\.claude.json`).
    pub other_account_files: &'a [PathBuf],
    /// The bridge server port; `None` runs without the hook route or without a bridge
    /// (the sign-in terminal): no plugin and no hook, but the retention pin, the deny rules and
    /// the env guard stay.
    pub bridge_port: Option<u16>,
    /// A managed `cleanupPeriodDays` applies; the pin is left out.
    pub managed_cleanup: bool,
    /// Per-handler timeout of the decision hooks, in seconds.
    pub decision_timeout_s: u64,
    /// The user turned Ultracode on for this chat (`"ultracode": true`).
    pub ultracode: bool,
    /// The setting "Checklist" is on: the settings env carries [`CHECKLIST_ENV`].
    pub checklist: bool,
    /// A worktree chat: Edit and Write are denied for the main checkout.
    pub main_checkout: Option<MainCheckout<'a>>,
    /// The chat's extension choices, written as their settings keys
    /// ([`crate::choices::settings_entries`]); `None` for none.
    pub choices: Option<&'a ExtensionChoices>,
}

/// What the launcher needs from the generated folder.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GeneratedSession {
    pub runtime_dir: PathBuf,
    /// `None` without the hook route.
    pub plugin_dir: Option<PathBuf>,
    pub settings_file: PathBuf,
    /// `--plugin-dir <dir>` (when present) and `--settings <file>`.
    pub args: Vec<String>,
    /// Child environment additions (`ChildEnvSpec::additions`).
    pub env: Vec<(String, String)>,
    /// The restriction-only rules, also written into the settings file.
    pub deny_rules: Vec<String>,
    /// A worktree chat's main-checkout rules ([`main_checkout_rules`]): always on the
    /// command line, in the settings file unless policy ignores settings rules.
    pub main_checkout_rules: Vec<String>,
    fingerprint: Vec<(PathBuf, Vec<u8>)>,
}

impl GeneratedSession {
    /// `--disallowedTools <rule>...` carrying the deny rules on the command line too, so
    /// they still apply under a managed `allowManagedPermissionRulesOnly`.
    /// The flag is variadic: put another flag after it, never a prompt.
    pub fn disallowed_tools_args(&self) -> Vec<String> {
        disallowed_tools_args(&self.deny_rules, &self.main_checkout_rules)
    }

    /// Files Monolith wrote that changed or vanished since generation (the
    /// CLI hot-reloads the plugin folder). The CLI's own `.claude-plugin\types\` and
    /// `tsconfig.json` are not part of the fingerprint.
    pub fn changed_files(&self) -> Vec<PathBuf> {
        self.fingerprint
            .iter()
            .filter(|(path, bytes)| std::fs::read(path).map(|now| &now != bytes).unwrap_or(true))
            .map(|(path, _)| path.clone())
            .collect()
    }
}

/// True for ids that are safe as one folder name.
pub fn is_safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        && !id.starts_with('-')
}

/// Writes the runtime folder of one session, replacing any earlier copy (the folder is
/// regenerated from the embedded template on every spawn and resume).
pub fn generate_session(plan: &SessionPlan<'_>) -> Result<GeneratedSession, PluginError> {
    if !is_safe_id(plan.session.as_str()) {
        return Err(PluginError::InvalidSessionId(plan.session.to_string()));
    }
    let deny = deny_rules(plan)?;
    let main_checkout = match &plan.main_checkout {
        Some(m) => main_checkout_rules(m.root, m.worktree)?,
        None => Vec::new(),
    };
    let mut in_settings = deny.clone();
    if plan.main_checkout.is_some_and(|m| m.in_settings) {
        in_settings.extend(main_checkout.iter().cloned());
    }
    let settings = settings_json(plan, &in_settings);
    let problems = check_settings(&settings);
    if !problems.is_empty() {
        return Err(PluginError::Settings(problems));
    }

    crate::platform::protect_directory(&plan.paths.runtime())?;
    let runtime_dir = plan.paths.session_runtime(plan.session);
    if runtime_dir.exists() {
        std::fs::remove_dir_all(&runtime_dir)?;
    }
    std::fs::create_dir_all(&runtime_dir)?;

    let mut fingerprint = Vec::new();
    let mut write = |path: PathBuf, bytes: Vec<u8>| -> Result<(), PluginError> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&path, &bytes)?;
        fingerprint.push((path, bytes));
        Ok(())
    };

    let mut args = Vec::new();
    let mut env = Vec::new();
    let plugin_dir = match plan.bridge_port {
        Some(port) => {
            let dir = runtime_dir.join("plugin");
            write(dir.join(".claude-plugin").join("plugin.json"), MANIFEST_TEMPLATE.as_bytes().to_vec())?;
            write(dir.join("hooks").join("hooks.json"), pretty(&hooks_json(port, plan.decision_timeout_s))?)?;
            args.push("--plugin-dir".to_string());
            args.push(dir.display().to_string());
            env.extend(PLUGIN_ENV_ADDITIONS.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())));
            Some(dir)
        }
        None => None,
    };
    let settings_file = runtime_dir.join("settings.json");
    write(settings_file.clone(), pretty(&settings)?)?;
    args.push("--settings".to_string());
    args.push(settings_file.display().to_string());

    tracing::debug!(runtime = %runtime_dir.display(), bridge = plugin_dir.is_some(), "generated the session runtime folder");
    Ok(GeneratedSession {
        runtime_dir,
        plugin_dir,
        settings_file,
        args,
        env,
        deny_rules: deny,
        main_checkout_rules: main_checkout,
        fingerprint,
    })
}

/// `--disallowedTools <rule>...` with the restriction-only rules and a worktree chat's main-checkout
/// rules, one flag (under a managed
/// `allowManagedPermissionRulesOnly` only these apply). Empty without rules.
pub fn disallowed_tools_args(deny: &[String], main_checkout: &[String]) -> Vec<String> {
    if deny.is_empty() && main_checkout.is_empty() {
        return Vec::new();
    }
    std::iter::once("--disallowedTools".to_string())
        .chain(deny.iter().cloned())
        .chain(main_checkout.iter().cloned())
        .collect()
}

/// Edit and Write deny rules for the main checkout of a worktree chat (the CLI
/// guards only worktrees it isolated itself). Restriction-only, no `!` carve-outs.
/// The worktree normally sits outside the checkout: one
/// pair for `<root>/**`. With the in-repository location the worktree is inside the
/// checkout, so the pairs go to each top-level entry except the one holding the worktree
/// (a top-level entry created later is not covered). Read stays
/// allowed. The checkout in each of its forms ([`permission_paths`]).
pub fn main_checkout_rules(root: &Path, worktree: &Path) -> Result<Vec<String>, PluginError> {
    let mut out = Vec::new();
    let pair = |out: &mut Vec<String>, pattern: &str| {
        out.push(format!("Edit({pattern})"));
        out.push(format!("Write({pattern})"));
    };
    let given = permission_path(root)?;
    let mut roots = vec![root.to_path_buf()];
    roots.extend(real_path(root).filter(|real| permission_path(real).is_ok_and(|r| r != given)));
    let inside = relative_inside(worktree, root);
    match inside.as_deref().and_then(|rel| rel.split(['\\', '/']).find(|p| !p.is_empty())) {
        None => {
            for r in &roots {
                pair(&mut out, &format!("{}/**", permission_path(r)?));
            }
        }
        Some(holder) => {
            let mut entries: Vec<(String, bool)> = std::fs::read_dir(root)?
                .flatten()
                .map(|e| {
                    let dir = e.file_type().is_ok_and(|t| t.is_dir());
                    (e.file_name().to_string_lossy().into_owned(), dir)
                })
                .filter(|(name, _)| !name.eq_ignore_ascii_case(holder))
                .collect();
            entries.sort();
            for (name, dir) in entries {
                for r in &roots {
                    let p = permission_path(&r.join(&name))?;
                    if dir {
                        pair(&mut out, &format!("{p}/**"));
                    } else {
                        pair(&mut out, &p);
                    }
                }
            }
        }
    }
    Ok(out)
}

/// `path` relative to `root` when it is inside it (case-insensitive), else `None`.
fn relative_inside(path: &Path, root: &Path) -> Option<String> {
    let p = path.to_string_lossy().replace('/', "\\");
    let r = root.to_string_lossy().replace('/', "\\");
    let r = r.trim_end_matches('\\');
    let head = p.get(..r.len())?;
    let rest = &p[r.len()..];
    (head.eq_ignore_ascii_case(r) && rest.starts_with('\\')).then(|| rest.trim_start_matches('\\').to_string())
}

fn pretty(v: &Value) -> Result<Vec<u8>, PluginError> {
    let mut text = serde_json::to_string_pretty(v)?;
    text.push('\n');
    Ok(text.into_bytes())
}

/// `hooks/hooks.json`: the [`HOOK_EVENTS`] over HTTP, nothing else. No matcher and no
/// `onFailure` (a bridge failure never blocks or denies); the handler's timeout outlasts the
/// bridge's hold.
pub fn hooks_json(port: u16, decision_timeout_s: u64) -> Value {
    let mut hooks = Map::new();
    for event in HOOK_EVENTS {
        hooks.insert(
            (*event).to_string(),
            json!([{ "hooks": [{
                "type": "http",
                "url": format!("http://127.0.0.1:{port}/hooks/{event}"),
                "headers": { "Authorization": format!("Bearer ${ENV_BRIDGE_TOKEN}") },
                "allowedEnvVars": [ENV_BRIDGE_TOKEN],
                "timeout": decision_timeout_s
            }]}]),
        );
    }
    json!({
        "description": "Monolith bridge (structured session): the observe-only Elicitation hook",
        "hooks": Value::Object(hooks)
    })
}

/// A path in the `//c/Users/<user>/...` form of Read/Edit rules (Windows paths are normalized
/// to `/c/...`; elsewhere an absolute path is itself, `/Users/<user>/...`; `//` anchors at the
/// file-system root), with the gitignore metacharacters `[ ] * ? !` escaped. Only local drive
/// paths on Windows, only absolute paths elsewhere.
pub fn permission_path(path: &Path) -> Result<String, PluginError> {
    let raw = path.to_string_lossy();
    let (mut out, rest) = rule_root(&raw).ok_or_else(|| PluginError::NotLocalPath(raw.to_string()))?;
    for ch in rest.trim_end_matches('/').chars() {
        if matches!(ch, '[' | ']' | '*' | '?' | '!') {
            out.push('\\');
        }
        out.push(ch);
    }
    Ok(out)
}

/// The rule forms of `path` ([`permission_path`]): the path as given and, where a symbolic link on
/// the way leads elsewhere, its real path too. Off Windows the CLI runs in the real path of its
/// folder (the system resolves links in a working folder: `/private/var/…` for `/var/…` on
/// macOS), so a tool call may name a file in either form, and a rule in one form only would let
/// the other through.
pub fn permission_paths(path: &Path) -> Result<Vec<String>, PluginError> {
    let mut out = vec![permission_path(path)?];
    if let Some(real) = real_path(path).and_then(|p| permission_path(&p).ok())
        && !out.contains(&real)
    {
        out.push(real);
    }
    Ok(out)
}

/// `path` with the links of the folders on its way resolved as far as they exist, the rest as
/// given (it may not exist yet). The last part stays as given too: the rule's own file, an
/// account file among them, is never looked at.
#[cfg(not(windows))]
fn real_path(path: &Path) -> Option<PathBuf> {
    let (parent, name) = (path.parent()?, path.file_name()?);
    parent.ancestors().find_map(|base| {
        let real = std::fs::canonicalize(base).ok()?;
        let rest = parent.strip_prefix(base).ok()?;
        Some(if rest.as_os_str().is_empty() { real.join(name) } else { real.join(rest).join(name) })
    })
}

/// Windows keeps a working folder as it was given (a junction on the way stays in the path the
/// CLI sees), so the path as given is the only form.
#[cfg(windows)]
fn real_path(_: &Path) -> Option<PathBuf> {
    None
}

/// `//<drive>` and the rest of a drive path with `/` separators.
#[cfg(windows)]
fn rule_root(raw: &str) -> Option<(String, String)> {
    let text = raw.strip_prefix(r"\\?\").unwrap_or(raw);
    let bytes = text.as_bytes();
    if bytes.len() < 2 || !bytes[0].is_ascii_alphabetic() || bytes[1] != b':' {
        return None;
    }
    let drive = char::from(bytes[0].to_ascii_lowercase());
    Some((format!("//{drive}"), text[2..].replace('\\', "/")))
}

/// `/` and the absolute path (so the rule starts with `//`), one separator between parts.
#[cfg(not(windows))]
fn rule_root(raw: &str) -> Option<(String, String)> {
    let rest = raw.strip_prefix('/')?;
    let parts: Vec<&str> = rest.split('/').filter(|p| !p.is_empty()).collect();
    if parts.is_empty() {
        return Some(("//".to_string(), String::new()));
    }
    Some(("/".to_string(), format!("/{}", parts.join("/"))))
}

fn rule_pair(out: &mut Vec<String>, pattern: &str) {
    out.push(format!("Read({pattern})"));
    out.push(format!("Edit({pattern})"));
}

/// [`rule_pair`] for each form of `path` ([`permission_paths`]), `suffix` (`/**` or nothing)
/// after it.
fn rule_pairs(out: &mut Vec<String>, path: &Path, suffix: &str) -> Result<(), PluginError> {
    for p in permission_paths(path)? {
        rule_pair(out, &format!("{p}{suffix}"));
    }
    Ok(())
}

/// The restriction-only deny rules: every other profile's `profiles\<id>\` and
/// `attachments\<id>\`, other accounts' folders and files outside `profiles\` (the adopted
/// default login), the session's own account files, and all of `runtime\`, `db\`,
/// `browser\`, `git\` and `bin\` (Monolith's own programs), each in each of its forms
/// ([`permission_paths`]). Never allow rules, never Bash rules.
pub fn deny_rules(plan: &SessionPlan<'_>) -> Result<Vec<String>, PluginError> {
    let mut out = Vec::new();
    let mut others: Vec<&ProfileId> = plan.other_profiles.iter().filter(|p| *p != plan.profile).collect();
    others.sort();
    others.dedup();
    for other in others {
        if !other.is_valid() {
            continue;
        }
        rule_pairs(&mut out, &plan.paths.profile_root(other), "/**")?;
        rule_pairs(&mut out, &plan.paths.attachments().join(other.as_str()), "/**")?;
    }
    for dir in plan.other_account_dirs {
        if let Err(e) = rule_pairs(&mut out, dir, "/**") {
            tracing::debug!(error = %e, "another account's folder is not a local path; no deny rule");
        }
    }
    for file in plan.other_account_files {
        if let Err(e) = rule_pairs(&mut out, file, "") {
            tracing::debug!(error = %e, "another account's file is not a local path; no deny rule");
        }
    }
    for file in plan.account.credential_files() {
        rule_pairs(&mut out, &file, "")?;
    }
    let paths = plan.paths;
    for dir in [paths.runtime(), paths.db(), paths.browser(), paths.git(), paths.bin()] {
        rule_pairs(&mut out, &dir, "/**")?;
    }
    out.dedup();
    Ok(out)
}

/// The `--settings` JSON.
pub fn settings_json(plan: &SessionPlan<'_>, deny: &[String]) -> Value {
    let mut s = Map::new();
    if plan.bridge_port.is_some() {
        // A repository's project settings cannot switch the hooks off; managed values
        // still win. An account that has them off gets no bridge port.
        s.insert("disableAllHooks".into(), Value::Bool(false));
    }
    // The chat's extension choices, only restrictions (crate::choices). While `--plugin-dir` is
    // passed they hold the bridge's entry too: a `"<name>@inline": false` in a repository's
    // settings would otherwise turn the bridge off before trust.
    let none = ExtensionChoices::default();
    s.extend(crate::choices::settings_entries(plan.choices.unwrap_or(&none), plan.bridge_port.is_some()));
    if !plan.managed_cleanup {
        s.insert("cleanupPeriodDays".into(), json!(3650));
    }
    s.insert("preferredNotifChannel".into(), Value::String("terminal_bell".into()));
    let mut env = Map::new();
    for name in PROVIDER_GUARD_NAMES {
        env.insert((*name).to_string(), Value::String(String::new()));
    }
    if plan.checklist {
        env.insert(CHECKLIST_ENV.0.to_string(), Value::String(CHECKLIST_ENV.1.to_string()));
    }
    s.insert("env".into(), Value::Object(env));
    s.insert("permissions".into(), json!({ "deny": deny }));
    if plan.ultracode {
        s.insert("ultracode".into(), Value::Bool(true));
    }
    Value::Object(s)
}

/// Checks a generated settings value against the rules above. Returns the problems found.
pub fn check_settings(settings: &Value) -> Vec<String> {
    let mut problems = Vec::new();
    let Some(s) = settings.as_object() else {
        return vec!["settings is not an object".into()];
    };
    for key in s.keys() {
        if FORBIDDEN_SETTINGS_KEYS.iter().any(|f| f.eq_ignore_ascii_case(key)) {
            problems.push(format!("forbidden key {key}"));
        } else if !ALLOWED_SETTINGS_KEYS.contains(&key.as_str()) {
            problems.push(format!("unexpected key {key}"));
        }
    }
    if let Some(perms) = s.get("permissions") {
        match perms.as_object() {
            Some(p) => {
                for key in p.keys() {
                    if !ALLOWED_PERMISSION_KEYS.contains(&key.as_str()) {
                        problems.push(format!("permissions.{key} is not allowed (restriction-only rules)"));
                    }
                }
                for rule in p.get("deny").and_then(Value::as_array).into_iter().flatten() {
                    let ok = rule.as_str().is_some_and(|r| {
                        (r.starts_with("Read(//") || r.starts_with("Edit(//") || r.starts_with("Write(//"))
                            && r.ends_with(')')
                    });
                    if !ok {
                        problems.push(format!("unexpected deny rule {rule}"));
                    }
                }
            }
            None => problems.push("permissions is not an object".into()),
        }
    }
    for key in crate::choices::CHOICE_SETTINGS_KEYS {
        if let Some(value) = s.get(*key) {
            problems.extend(crate::choices::check_choice_value(key, value));
        }
    }
    match s.get("env").and_then(Value::as_object) {
        Some(env) => {
            for (k, v) in env {
                if PROVIDER_GUARD_NAMES.contains(&k.as_str()) {
                    if v.as_str() != Some("") {
                        problems.push(format!("guard {k} is not blank"));
                    }
                } else if k == CHECKLIST_ENV.0 {
                    if v.as_str() != Some(CHECKLIST_ENV.1) {
                        problems.push(format!("{k} may only be \"{}\"", CHECKLIST_ENV.1));
                    }
                } else {
                    problems.push(format!("unexpected env name {k}"));
                }
            }
            for name in PROVIDER_GUARD_NAMES {
                if !env.contains_key(*name) {
                    problems.push(format!("guard {name} is missing"));
                }
            }
        }
        None => problems.push("no env block".into()),
    }
    problems
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn plan<'a>(
        paths: &'a Paths,
        session: &'a SessionId,
        profile: &'a ProfileId,
        config_dir: &'a Path,
        others: &'a [ProfileId],
    ) -> SessionPlan<'a> {
        SessionPlan {
            paths,
            session,
            profile,
            account: OwnAccount::Profile { config_dir },
            other_profiles: others,
            other_account_dirs: &[],
            other_account_files: &[],
            bridge_port: Some(4242),
            managed_cleanup: false,
            decision_timeout_s: DEFAULT_DECISION_TIMEOUT_S,
            ultracode: false,
            checklist: false,
            main_checkout: None,
            choices: None,
        }
    }

    /// Monolith's data root on this OS, and its rule form.
    fn app_root() -> (&'static Path, &'static str) {
        if cfg!(windows) {
            (Path::new(r"C:\Users\u\AppData\Local\Monolith"), "//c/Users/u/AppData/Local/Monolith")
        } else {
            (
                Path::new("/Users/u/Library/Application Support/Monolith"),
                "//Users/u/Library/Application Support/Monolith",
            )
        }
    }

    /// The user's home folder on this OS, and its rule form.
    fn home() -> (&'static Path, &'static str) {
        if cfg!(windows) { (Path::new(r"C:\Users\u"), "//c/Users/u") } else { (Path::new("/Users/u"), "//Users/u") }
    }

    /// A temporary folder by its real path, as the desktop adds a project (macOS keeps temporary
    /// folders behind the `/var` link to `/private/var`); on Windows as it is.
    fn real_dir(dir: &Path) -> PathBuf {
        if cfg!(windows) { dir.to_path_buf() } else { std::fs::canonicalize(dir).unwrap() }
    }

    /// A path that is not local on this OS (a share on Windows, a relative path elsewhere).
    fn not_local(rest: &str) -> PathBuf {
        if cfg!(windows) {
            PathBuf::from(format!(r"\\server\share\{rest}"))
        } else {
            PathBuf::from(format!("server/share/{rest}"))
        }
    }

    #[cfg(windows)]
    #[test]
    fn permission_paths_use_the_documented_form_and_escape_patterns() {
        assert_eq!(
            permission_path(Path::new(r"C:\Users\u\AppData\Local\Monolith\profiles\ab12cd34")).unwrap(),
            "//c/Users/u/AppData/Local/Monolith/profiles/ab12cd34"
        );
        assert_eq!(
            permission_path(Path::new(r"\\?\D:\Data (x86)\[odd] dir!\star*?\")).unwrap(),
            r"//d/Data (x86)/\[odd\] dir\!/star\*\?"
        );
        assert!(permission_path(Path::new(r"\\server\share\x")).is_err());
        assert!(permission_path(Path::new("relative")).is_err());
    }

    #[cfg(not(windows))]
    #[test]
    fn permission_paths_use_the_documented_form_and_escape_patterns() {
        assert_eq!(
            permission_path(Path::new("/Users/u/Library/Application Support/Monolith/profiles/ab12cd34")).unwrap(),
            "//Users/u/Library/Application Support/Monolith/profiles/ab12cd34"
        );
        assert_eq!(
            permission_path(Path::new("/Data (x86)//[odd] dir!/star*?/")).unwrap(),
            r"//Data (x86)/\[odd\] dir\!/star\*\?"
        );
        assert_eq!(permission_path(Path::new("/")).unwrap(), "//");
        assert!(permission_path(Path::new("relative")).is_err());
        assert!(permission_path(Path::new(r"C:\Users\u")).is_err());
    }

    #[test]
    fn deny_rules_cover_other_profiles_own_credentials_and_app_data() {
        let paths = Paths::resolve(Some(app_root().0), Path::new("unused"), false);
        let session = SessionId::new("s-1");
        let own = ProfileId::new("ab12cd34");
        let config = paths.profile_config_dir(&own);
        let others = vec![ProfileId::new("zz99yy88"), own.clone(), ProfileId::new("zz99yy88"), ProfileId::new("..")];
        let p = plan(&paths, &session, &own, &config, &others);
        let rules = deny_rules(&p).unwrap();
        let root = app_root().1;
        let expected: Vec<String> = [
            format!("{root}/profiles/zz99yy88/**"),
            format!("{root}/attachments/zz99yy88/**"),
            format!("{root}/profiles/ab12cd34/claude/.credentials.json"),
            format!("{root}/profiles/ab12cd34/claude/.claude.json"),
            format!("{root}/profiles/ab12cd34/claude/.config.json"),
            format!("{root}/runtime/**"),
            format!("{root}/db/**"),
            format!("{root}/browser/**"),
            format!("{root}/git/**"),
            format!("{root}/bin/**"),
        ]
        .iter()
        .flat_map(|pat| [format!("Read({pat})"), format!("Edit({pat})")])
        .collect();
        assert_eq!(rules, expected);
        assert!(!rules.iter().any(|r| r.contains("ab12cd34/**")), "own profile stays reachable");

        let (home, home_rule) = home();
        let mut d = p.clone();
        d.account = OwnAccount::Default { user_profile: home };
        let rules = deny_rules(&d).unwrap();
        assert!(rules.contains(&format!("Read({home_rule}/.claude.json)")));
        assert!(rules.contains(&format!("Edit({home_rule}/.claude/.credentials.json)")));

        // Review finding 5: the adopted default login's folder and account file are denied
        // to the sessions of every other profile; a non-local folder is skipped.
        let dirs = [home.join(".claude"), not_local("claude")];
        let files = [home.join(".claude.json")];
        let mut o = p.clone();
        o.other_account_dirs = &dirs;
        o.other_account_files = &files;
        let rules = deny_rules(&o).unwrap();
        for r in [
            format!("Read({home_rule}/.claude/**)"),
            format!("Edit({home_rule}/.claude/**)"),
            format!("Read({home_rule}/.claude.json)"),
        ] {
            assert!(rules.contains(&r), "{r}");
        }
        assert!(!rules.iter().any(|r| r.contains("server")));
    }

    #[test]
    fn settings_carry_the_pins_and_pass_the_checks() {
        let paths = Paths::resolve(Some(app_root().0), Path::new("unused"), false);
        let session = SessionId::new("s1");
        let own = ProfileId::new("ab12cd34");
        let config = paths.profile_config_dir(&own);
        let p = plan(&paths, &session, &own, &config, &[]);
        let deny = deny_rules(&p).unwrap();
        let s = settings_json(&p, &deny);
        assert_eq!(check_settings(&s), Vec::<String>::new());
        assert!(s.get("statusLine").is_none(), "no statusline in -p (B2 SDK-65)");
        assert_eq!(s["cleanupPeriodDays"], 3650);
        assert_eq!(s["disableAllHooks"], false);
        assert_eq!(s["preferredNotifChannel"], "terminal_bell");
        assert_eq!(s["enabledPlugins"]["monolith-bridge@inline"], true);
        for name in PROVIDER_GUARD_NAMES {
            assert_eq!(s["env"][*name], "");
        }
        assert!(!s["env"].as_object().unwrap().keys().any(|k| k.starts_with("OTEL_")));
        assert!(s["env"].get("CLAUDE_CONFIG_DIR").is_none());
        assert!(s["permissions"].get("allow").is_none());
        assert!(s.get("allowedHttpHookUrls").is_none());
        // Without the setting "Checklist" its name is absent.
        assert!(s["env"].get(CHECKLIST_ENV.0).is_none());

        // The switch on: the settings env carries exactly "1", and the settings still pass.
        let mut on = p.clone();
        on.checklist = true;
        let s = settings_json(&on, &deny);
        assert_eq!(check_settings(&s), Vec::<String>::new());
        assert_eq!(s["env"]["CLAUDE_CODE_ENABLE_TODO_TOOLS"], "1");
        assert!(s["env"].get("CLAUDE_CODE_ENABLE_TASKS").is_none());

        // Managed retention, no hook route.
        let mut off = p.clone();
        off.managed_cleanup = true;
        off.bridge_port = None;
        let s = settings_json(&off, &deny);
        assert_eq!(check_settings(&s), Vec::<String>::new());
        assert!(s.get("cleanupPeriodDays").is_none());
        assert!(s.get("disableAllHooks").is_none() && s.get("enabledPlugins").is_none());
        assert_eq!(s["permissions"]["deny"].as_array().unwrap().len(), deny.len());
    }

    #[test]
    fn check_settings_refuses_dangerous_content() {
        let base = || {
            let mut env = Map::new();
            for n in PROVIDER_GUARD_NAMES {
                env.insert((*n).into(), json!(""));
            }
            json!({ "env": env, "permissions": { "deny": [] } })
        };
        assert!(check_settings(&base()).is_empty());
        for (key, value) in [
            ("autoContinueAtUsageLimit", json!(true)),
            ("skipDangerousModePermissionPrompt", json!(true)),
            ("apiKeyHelper", json!("x")),
            ("hooks", json!({})),
            ("allowedHttpHookUrls", json!([])),
            ("statusLine", json!({ "type": "command", "command": "x" })),
            ("model", json!("x")),
        ] {
            let mut v = base();
            v[key] = value;
            assert!(!check_settings(&v).is_empty(), "{key} must be refused");
        }
        let mut v = base();
        v["permissions"]["allow"] = json!(["Bash"]);
        assert!(!check_settings(&v).is_empty());
        let mut v = base();
        v["permissions"]["defaultMode"] = json!("bypassPermissions");
        assert!(!check_settings(&v).is_empty());
        let mut v = base();
        v["permissions"]["deny"] = json!(["Bash(rm *)"]);
        assert!(!check_settings(&v).is_empty());
        // The worktree chats' Write rules pass, still only absolute `//` paths.
        let mut v = base();
        v["permissions"]["deny"] = json!(["Write(//c/src/repo/**)", "Edit(//c/src/repo/**)"]);
        assert_eq!(check_settings(&v), Vec::<String>::new());
        let mut v = base();
        v["permissions"]["deny"] = json!(["Write(src/**)"]);
        assert!(!check_settings(&v).is_empty());
        let mut v = base();
        v["env"]["OTEL_EXPORTER_OTLP_HEADERS"] = json!("Authorization=Bearer x");
        assert!(!check_settings(&v).is_empty());
        let mut v = base();
        v["env"]["OTEL_METRICS_EXPORTER"] = json!("otlp");
        assert!(!check_settings(&v).is_empty());
        let mut v = base();
        v["env"]["ANTHROPIC_API_KEY"] = json!("sk-ant-x");
        assert!(!check_settings(&v).is_empty());
        let mut v = base();
        v["env"]["CLAUDE_CONFIG_DIR"] = json!(r"C:\x");
        assert!(!check_settings(&v).is_empty());
        // The checklist's switch passes only as "1"; its sibling names do not pass.
        let mut v = base();
        v["env"]["CLAUDE_CODE_ENABLE_TODO_TOOLS"] = json!("1");
        assert_eq!(check_settings(&v), Vec::<String>::new());
        for bad in [json!("0"), json!("true"), json!(1), json!("")] {
            let mut v = base();
            v["env"]["CLAUDE_CODE_ENABLE_TODO_TOOLS"] = bad.clone();
            assert!(!check_settings(&v).is_empty(), "{bad} must be refused");
        }
        for name in
            ["CLAUDE_CODE_ENABLE_TASKS", "claude_code_enable_todo_tools", "CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING"]
        {
            let mut v = base();
            v["env"][name] = json!("1");
            assert!(!check_settings(&v).is_empty(), "{name} must be refused");
        }
    }

    #[test]
    fn hooks_json_has_only_the_elicitation_hook_and_no_secret() {
        let h = hooks_json(5555, 600);
        let hooks = h["hooks"].as_object().unwrap();
        assert_eq!(hooks.keys().collect::<Vec<_>>(), ["Elicitation"], "no PermissionRequest hook races the stdio host");
        let hook = &hooks["Elicitation"][0]["hooks"][0];
        assert_eq!(hook["type"], "http");
        assert_eq!(hook["url"], "http://127.0.0.1:5555/hooks/Elicitation");
        assert_eq!(hook["headers"]["Authorization"], "Bearer $MONOLITH_BRIDGE_TOKEN");
        assert_eq!(hook["allowedEnvVars"], json!(["MONOLITH_BRIDGE_TOKEN"]));
        assert_eq!(hook["timeout"], 600);
        assert!(hook.get("onFailure").is_none());
        assert!(hooks["Elicitation"][0].get("matcher").is_none());
        assert!(h.get("modules").is_none(), "no mod in -p");
        let manifest: Value = serde_json::from_str(MANIFEST_TEMPLATE).unwrap();
        assert_eq!(manifest["name"], PLUGIN_NAME);
        assert!(manifest.get("userConfig").is_none());
    }

    /// The bridge holds exactly the events the hooks file registers, and lets go of them
    /// before the CLI's per-handler timeout ends.
    #[test]
    fn decision_hooks_outlast_the_bridge_hold() {
        let bridge = crate::hub::bridge_config();
        let hooks = hooks_json(5555, DEFAULT_DECISION_TIMEOUT_S);
        for event in HOOK_EVENTS {
            assert!(bridge.is_decision_event(event), "{event} is not held by the bridge");
            let timeout = hooks["hooks"][*event][0]["hooks"][0]["timeout"].as_u64().unwrap();
            assert!(
                std::time::Duration::from_secs(timeout) > bridge.decision_timeout,
                "{event}: hook timeout {timeout} s does not outlast the bridge's {:?}",
                bridge.decision_timeout
            );
        }
        assert_eq!(bridge.decision_events, HOOK_EVENTS);
    }

    #[test]
    fn session_ids_are_folder_safe() {
        assert!(is_safe_id("0b6c5e3a-1f2d-4c3b-9a8e-7d6c5b4a3f21"));
        for bad in ["", "..", "a/b", r"a\b", "-x", "x y", &"a".repeat(65)] {
            assert!(!is_safe_id(bad), "{bad}");
        }
    }

    #[test]
    fn sessions_get_only_the_elicitation_hook_and_no_statusline() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths::resolve(Some(tmp.path()), tmp.path(), true);
        let session = SessionId::new("chat1");
        let own = ProfileId::new("ab12cd34");
        let config = paths.profile_config_dir(&own);
        let p = plan(&paths, &session, &own, &config, &[]);
        let g = generate_session(&p).unwrap();
        let plugin = g.plugin_dir.clone().unwrap();
        let hooks: Value =
            serde_json::from_slice(&std::fs::read(plugin.join("hooks").join("hooks.json")).unwrap()).unwrap();
        let events: Vec<&String> = hooks["hooks"].as_object().unwrap().keys().collect();
        assert_eq!(events, vec!["Elicitation"], "no PermissionRequest hook races the stdio host");
        assert!(hooks.get("modules").is_none(), "no mod in -p");
        let settings: Value = serde_json::from_slice(&std::fs::read(&g.settings_file).unwrap()).unwrap();
        assert!(settings.get("statusLine").is_none());
        assert_eq!(settings["enabledPlugins"][PLUGIN_ID], true);
        assert_eq!(check_settings(&settings), Vec::<String>::new());
        assert!(g.changed_files().is_empty());
    }

    /// A structured chat without the Elicitation hook
    /// (no bridge port) loads no plugin: no `--plugin-dir`, no plugin entry or hook switch
    /// in its settings, no plugin-folder watch flag; the deny rules and the guards stay.
    #[test]
    fn a_structured_session_without_the_hook_loads_no_plugin() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths::resolve(Some(tmp.path()), tmp.path(), true);
        let session = SessionId::new("chat2");
        let own = ProfileId::new("ab12cd34");
        let config = paths.profile_config_dir(&own);
        let mut p = plan(&paths, &session, &own, &config, &[]);
        p.bridge_port = None;
        let g = generate_session(&p).unwrap();
        assert!(g.plugin_dir.is_none());
        assert!(!g.args.iter().any(|a| a == "--plugin-dir"), "{:?}", g.args);
        assert_eq!(g.args.first().map(String::as_str), Some("--settings"));
        assert!(!g.runtime_dir.join("plugin").exists());
        assert!(g.env.is_empty(), "no CLAUDE_CODE_PLUGIN_DIR_WATCH without a plugin");
        let settings: Value = serde_json::from_slice(&std::fs::read(&g.settings_file).unwrap()).unwrap();
        for key in ["enabledPlugins", "disableAllHooks", "statusLine", "hooks"] {
            assert!(settings.get(key).is_none(), "{key}");
        }
        assert!(!settings["permissions"]["deny"].as_array().unwrap().is_empty(), "the deny rules stay");
        assert_eq!(check_settings(&settings), Vec::<String>::new());
        // The hook stays the default for now.
        const { assert!(ELICITATION_HOOK) };
        assert_eq!(HOOK_EVENTS, ["Elicitation"]);
    }

    #[test]
    fn generate_writes_the_runtime_folder_without_secrets() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths::resolve(Some(tmp.path()), tmp.path(), true);
        let session = SessionId::new("0b6c5e3a-1f2d-4c3b-9a8e-7d6c5b4a3f21");
        let own = ProfileId::new("ab12cd34");
        let config = paths.profile_config_dir(&own);
        let others = [ProfileId::new("zz99yy88")];
        let p = plan(&paths, &session, &own, &config, &others);

        // A token the bridge would hand to the child env only.
        let token = "f".repeat(64);
        let g = generate_session(&p).unwrap();
        assert_eq!(g.runtime_dir, paths.session_runtime(&session));
        let plugin = g.plugin_dir.clone().unwrap();
        assert_eq!(
            g.args,
            vec![
                "--plugin-dir".to_string(),
                plugin.display().to_string(),
                "--settings".into(),
                g.settings_file.display().to_string()
            ]
        );
        assert_eq!(g.env, vec![("CLAUDE_CODE_PLUGIN_DIR_WATCH".to_string(), "0".to_string())]);
        assert_eq!(
            std::fs::read(plugin.join(".claude-plugin").join("plugin.json")).unwrap(),
            MANIFEST_TEMPLATE.as_bytes()
        );
        let settings: Value = serde_json::from_slice(&std::fs::read(&g.settings_file).unwrap()).unwrap();
        assert_eq!(check_settings(&settings), Vec::<String>::new());
        assert_eq!(settings["permissions"]["deny"].as_array().unwrap().len(), g.deny_rules.len());
        assert_eq!(g.disallowed_tools_args()[0], "--disallowedTools");

        // No generated file contains the token (or any token-shaped value).
        for entry in walk(&g.runtime_dir) {
            let text = String::from_utf8_lossy(&std::fs::read(&entry).unwrap()).to_string();
            assert!(!text.contains(&token), "{} leaks the token", entry.display());
            assert!(!text.contains("Bearer f"), "{}", entry.display());
        }

        assert!(crate::platform::is_protected_directory(&paths.runtime()).unwrap());
        #[cfg(windows)]
        {
            let info = crate::platform::read_dacl(&g.settings_file).unwrap();
            let user = crate::platform::current_user_sid().unwrap();
            let entries = info.entries.unwrap();
            assert!(entries.iter().all(|e| e.sid == user || e.sid == crate::platform::SYSTEM_SID));
        }

        // Tampering is noticed; the CLI's own types folder is ignored.
        assert!(g.changed_files().is_empty());
        std::fs::create_dir_all(plugin.join(".claude-plugin").join("types")).unwrap();
        std::fs::write(plugin.join("tsconfig.json"), "{}").unwrap();
        assert!(g.changed_files().is_empty());
        std::fs::write(plugin.join("hooks").join("hooks.json"), "{\"hooks\":{}}").unwrap();
        assert_eq!(g.changed_files(), vec![plugin.join("hooks").join("hooks.json")]);

        // Regenerated from the template on the next spawn.
        let g2 = generate_session(&p).unwrap();
        assert!(g2.changed_files().is_empty());
        assert!(!plugin.join("tsconfig.json").exists());

        // No hook route: settings only.
        let mut off = p.clone();
        off.bridge_port = None;
        let g3 = generate_session(&off).unwrap();
        assert!(g3.plugin_dir.is_none());
        assert!(g3.env.is_empty());
        assert_eq!(g3.args, vec!["--settings".to_string(), g3.settings_file.display().to_string()]);
        assert!(!g3.runtime_dir.join("plugin").exists());

        let bad = SessionId::new("../x");
        let mut b = p.clone();
        b.session = &bad;
        assert!(matches!(generate_session(&b), Err(PluginError::InvalidSessionId(_))));
    }

    /// A worktree chat may not edit or write the main checkout; it may read
    /// it. With the in-repository location the worktree's own folder is left out.
    #[test]
    fn main_checkout_rules_deny_edit_and_write_for_the_checkout_only() {
        let (repo, worktree, rule) = if cfg!(windows) {
            (r"C:\src\Repo", r"D:\dh\worktrees\abc\cedar-3f2", "//c/src/Repo")
        } else {
            ("/src/Repo", "/dh/worktrees/abc/cedar-3f2", "//src/Repo")
        };
        let rules = main_checkout_rules(Path::new(repo), Path::new(worktree)).unwrap();
        assert_eq!(rules, [format!("Edit({rule}/**)"), format!("Write({rule}/**)")]);
        assert!(!rules.iter().any(|r| r.starts_with("Read(")), "reading the checkout stays allowed");

        let tmp = tempfile::tempdir().unwrap();
        let repo = real_dir(tmp.path()).join("repo");
        std::fs::create_dir_all(repo.join("src")).unwrap();
        std::fs::create_dir_all(repo.join(".monolith").join("worktrees").join("x")).unwrap();
        std::fs::write(repo.join("README.md"), "r").unwrap();
        let rules = main_checkout_rules(&repo, &repo.join(".monolith").join("worktrees").join("x")).unwrap();
        let base = permission_path(&repo).unwrap();
        assert_eq!(
            rules,
            [
                format!("Edit({base}/README.md)"),
                format!("Write({base}/README.md)"),
                format!("Edit({base}/src/**)"),
                format!("Write({base}/src/**)"),
            ]
        );
        assert!(!rules.iter().any(|r| r.contains(".monolith")), "the worktree stays writable");
        assert!(main_checkout_rules(&not_local("repo"), Path::new(worktree)).is_err());
    }

    /// A data root or a checkout reached through a link: off Windows the CLI runs in the real
    /// path, so every rule names it as well, files that do not exist yet included. Windows keeps
    /// the path as given.
    #[test]
    fn rules_name_a_linked_folder_by_its_real_path_too() {
        let tmp = tempfile::tempdir().unwrap();
        let real = real_dir(tmp.path()).join("real");
        std::fs::create_dir_all(real.join("repo").join("src")).unwrap();
        std::fs::create_dir_all(real.join("repo").join(".monolith").join("worktrees").join("x")).unwrap();
        // Through the link, and below the temporary folder as the system names it (on macOS the
        // `/var` link too).
        let linked = tmp.path().join("linked");
        crate::test_fixtures::link_dir(&real, &linked);
        let real_forms = !cfg!(windows);

        let paths = Paths::resolve(Some(&linked.join("dh")), tmp.path(), true);
        let session = SessionId::new("s-link");
        let own = ProfileId::new("ab12cd34");
        let config = paths.profile_config_dir(&own);
        let others = [ProfileId::new("zz99yy88")];
        let rules = deny_rules(&plan(&paths, &session, &own, &config, &others)).unwrap();
        let (given, resolved) = (permission_path(&linked).unwrap(), permission_path(&real).unwrap());
        for rest in ["/dh/profiles/ab12cd34/claude/.credentials.json", "/dh/profiles/zz99yy88/**", "/dh/runtime/**"] {
            for tool in ["Read", "Edit"] {
                assert!(rules.contains(&format!("{tool}({given}{rest})")), "{rules:?}");
                assert_eq!(rules.contains(&format!("{tool}({resolved}{rest})")), real_forms, "{rules:?}");
            }
        }
        assert_eq!(permission_paths(&real.join("dh")).unwrap().len(), 1, "a real path has one form");

        let checkout = linked.join("repo");
        let outside = paths.worktrees().join("abc").join("cedar-3f2");
        let pair = |base: &str, rest: &str| [format!("Edit({base}{rest})"), format!("Write({base}{rest})")];
        let mut expected = pair(&given, "/repo/**").to_vec();
        if real_forms {
            expected.extend(pair(&resolved, "/repo/**"));
        }
        assert_eq!(main_checkout_rules(&checkout, &outside).unwrap(), expected);
        let inside = checkout.join(".monolith").join("worktrees").join("x");
        let mut expected = pair(&given, "/repo/src/**").to_vec();
        if real_forms {
            expected.extend(pair(&resolved, "/repo/src/**"));
        }
        assert_eq!(main_checkout_rules(&checkout, &inside).unwrap(), expected);
    }

    /// The rules travel in `--settings` and in `--disallowedTools`; under a managed
    /// `allowManagedPermissionRulesOnly` (settings rules ignored) only on
    /// the command line.
    #[test]
    fn main_checkout_rules_reach_the_settings_and_the_command_line() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths::resolve(Some(&tmp.path().join("dh")), tmp.path(), true);
        let session = SessionId::new("s-wt");
        let own = ProfileId::new("ab12cd34");
        let config = paths.profile_config_dir(&own);
        let (main, rule) = if cfg!(windows) { (r"C:\src\repo", "//c/src/repo") } else { ("/src/repo", "//src/repo") };
        let main = PathBuf::from(main);
        let wt = paths.worktrees().join("abc").join("cedar-3f2");
        let mut p = plan(&paths, &session, &own, &config, &[]);
        p.main_checkout = Some(MainCheckout { root: &main, worktree: &wt, in_settings: true });
        let g = generate_session(&p).unwrap();
        let expected = [format!("Edit({rule}/**)"), format!("Write({rule}/**)")];
        let expected = [expected[0].as_str(), expected[1].as_str()];
        assert_eq!(g.main_checkout_rules, expected);
        let settings: Value = serde_json::from_slice(&std::fs::read(&g.settings_file).unwrap()).unwrap();
        assert_eq!(check_settings(&settings), Vec::<String>::new());
        let deny: Vec<&str> =
            settings["permissions"]["deny"].as_array().unwrap().iter().map(|r| r.as_str().unwrap()).collect();
        assert!(expected.iter().all(|r| deny.contains(r)), "{deny:?}");
        let args = g.disallowed_tools_args();
        assert_eq!(args[0], "--disallowedTools");
        assert!(expected.iter().all(|r| args.iter().any(|a| a == r)));
        assert_eq!(args.iter().filter(|a| *a == "--disallowedTools").count(), 1, "one variadic flag");

        p.main_checkout = Some(MainCheckout { root: &main, worktree: &wt, in_settings: false });
        let g = generate_session(&p).unwrap();
        let settings: Value = serde_json::from_slice(&std::fs::read(&g.settings_file).unwrap()).unwrap();
        let text = settings["permissions"]["deny"].to_string();
        assert!(!text.contains(rule), "settings rules would be ignored: {text}");
        let args = g.disallowed_tools_args();
        assert!(expected.iter().all(|r| args.iter().any(|a| a == r)), "the flag still carries them");

        // Not a worktree chat: no main-checkout rules anywhere.
        p.main_checkout = None;
        let g = generate_session(&p).unwrap();
        assert!(g.main_checkout_rules.is_empty());
        assert!(!g.disallowed_tools_args().iter().any(|a| a.starts_with("Write(")));
        assert_eq!(disallowed_tools_args(&[], &[]), Vec::<String>::new());
    }

    /// A chat's choices as they reach its settings.
    fn chosen() -> ExtensionChoices {
        use monolith_core::ExtensionChange as C;
        ExtensionChoices::default()
            .with(&C::Plugin { id: "ship@market".into(), off: true }, false)
            .with(&C::Skill { name: "triage".into(), off: true }, false)
            .with(&C::Server { name: "issues".into(), off: true }, true)
            .with(&C::Server { name: "claude.ai Calendar".into(), off: true }, false)
    }

    /// The generator emits only allowlisted keys, never `true` for a plugin of the user's, and
    /// the bridge entry only while `--plugin-dir` is passed.
    #[test]
    fn chat_choices_reach_the_settings_as_allowlisted_restrictions() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths::resolve(Some(tmp.path()), tmp.path(), true);
        let session = SessionId::new("chat3");
        let own = ProfileId::new("ab12cd34");
        let config = paths.profile_config_dir(&own);
        let choices = chosen();
        let mut p = plan(&paths, &session, &own, &config, &[]);
        p.choices = Some(&choices);

        let g = generate_session(&p).unwrap();
        let s: Value = serde_json::from_slice(&std::fs::read(&g.settings_file).unwrap()).unwrap();
        assert_eq!(check_settings(&s), Vec::<String>::new());
        for key in s.as_object().unwrap().keys() {
            assert!(ALLOWED_SETTINGS_KEYS.contains(&key.as_str()), "{key} is not allowlisted");
        }
        assert_eq!(s["enabledPlugins"], json!({ "monolith-bridge@inline": true, "ship@market": false }));
        assert_eq!(s["skillOverrides"], json!({ "triage": "off" }));
        assert_eq!(s["deniedMcpServers"], json!([{ "serverName": "claude.ai Calendar" }, { "serverName": "issues" }]));
        assert_eq!(s["disabledMcpjsonServers"], json!(["issues"]));
        assert!(s["permissions"].get("allow").is_none(), "restrictions only");
        assert!(!g.args.iter().any(|a| a == "--mcp-config" || a == "--strict-mcp-config"));
        assert_eq!(g.args.iter().filter(|a| *a == "--plugin-dir").count(), 1, "only the bridge's own folder");

        // No `--plugin-dir` (the stdio elicitation route, or `noHookRoute`): no bridge entry.
        let mut no_bridge = p.clone();
        no_bridge.bridge_port = None;
        let g = generate_session(&no_bridge).unwrap();
        assert!(!g.args.iter().any(|a| a == "--plugin-dir"));
        let s: Value = serde_json::from_slice(&std::fs::read(&g.settings_file).unwrap()).unwrap();
        assert_eq!(s["enabledPlugins"], json!({ "ship@market": false }));
        assert_eq!(check_settings(&s), Vec::<String>::new());
        // No choices: none of their keys.
        let mut none = no_bridge.clone();
        none.choices = None;
        let s = settings_json(&none, &[]);
        for key in crate::choices::CHOICE_SETTINGS_KEYS {
            assert!(s.get(*key).is_none(), "{key}");
        }
    }

    #[test]
    fn check_settings_refuses_choice_values_a_choice_never_writes() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths::resolve(Some(tmp.path()), tmp.path(), true);
        let session = SessionId::new("chat4");
        let own = ProfileId::new("ab12cd34");
        let config = paths.profile_config_dir(&own);
        let p = plan(&paths, &session, &own, &config, &[]);
        let good = settings_json(&p, &[]);
        assert_eq!(check_settings(&good), Vec::<String>::new());
        let bad: &[(&str, Value)] = &[
            ("enabledPlugins", json!({ "monolith-bridge@inline": false })),
            ("enabledPlugins", json!({ "evil@market": true })),
            ("skillOverrides", json!({ "triage": "name-only" })),
            ("deniedMcpServers", json!([{ "serverCommand": "npx" }])),
            ("disabledMcpjsonServers", json!(["a\"b"])),
            ("disableClaudeAiConnectors", json!(true)),
            ("outputStyle", json!("Terse")),
            ("enableAllProjectMcpServers", json!(true)),
            ("enabledMcpjsonServers", json!(["x"])),
            ("strictKnownMarketplaces", json!([])),
        ];
        for (key, value) in bad {
            let mut s = good.clone();
            s[*key] = value.clone();
            assert!(!check_settings(&s).is_empty(), "{key}: {value}");
        }
        let mut s = good.clone();
        s["permissions"]["deny"].as_array_mut().unwrap().push(json!("Agent(reviewer)"));
        assert!(!check_settings(&s).is_empty(), "only places");
        let mut s = good;
        s["permissions"]["allow"] = json!(["Agent(reviewer)"]);
        assert!(!check_settings(&s).is_empty(), "never allow rules");
    }

    /// The generator's allowlist, the choices' keys and the dev scripts' guard stay together:
    /// every key the dev scripts refuse in a caller's `--settings` is forbidden here too, and
    /// none of them is allowlisted.
    #[test]
    fn the_allowlist_and_the_dev_scripts_guard_agree() {
        for key in crate::choices::CHOICE_SETTINGS_KEYS {
            assert!(ALLOWED_SETTINGS_KEYS.contains(key), "{key}");
            assert!(!FORBIDDEN_SETTINGS_KEYS.contains(key), "{key}");
        }
        let scripts =
            std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/lib/dev-env.mjs"))
                .unwrap();
        let block = scripts.split("export const FORBIDDEN_SETTINGS_KEYS = [").nth(1).unwrap();
        let block = &block[..block.find("\n];").unwrap()];
        let names: Vec<String> = block
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .flat_map(|l| l.split(','))
            .map(|n| n.trim().trim_matches('\'').to_string())
            .filter(|n| !n.is_empty())
            .collect();
        assert!(names.len() >= 10, "{names:?}");
        for name in &names {
            assert!(FORBIDDEN_SETTINGS_KEYS.contains(&name.as_str()), "{name} is refused by the dev scripts only");
            assert!(!ALLOWED_SETTINGS_KEYS.contains(&name.as_str()), "{name}");
        }
    }

    fn walk(dir: &Path) -> Vec<PathBuf> {
        let mut out = Vec::new();
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                out.extend(walk(&path));
            } else {
                out.push(path);
            }
        }
        out
    }
}
