//! Generates the per-run bridge plugin and the per-session `--settings` file
//! (brief A.1, corrected by B2: verification-2026-11-22/hooks.md, mods.md, settings.md,
//! otel.md).
//!
//! Layout under the runtime root (`%LOCALAPPDATA%\Dardanus-dev\runtime\s2-<random>\`):
//!
//! ```text
//! bin\relay.exe                       copy of the relay (exec-form hook + statusline)
//! plugin\.claude-plugin\plugin.json   manifest (plugins__mods__reference.md:21: required)
//! plugin\hooks\hooks.json             HTTP hooks, exec-form SessionStart, "modules"
//! plugin\hooks\register.js            the fixed mod template (mod/register.js)
//! settings.json                       the --settings file, merged into the dev guard
//! ```
//!
//! No generated file contains a token: hook headers reference `$DARDANUS_BRIDGE_TOKEN`
//! and the CLI interpolates it from its own environment (hooks.md:501-510), the mod
//! reads it with `$.env.get`, and the OTLP header travels only in the process
//! environment (brief §9.3).

use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use serde_json::{Map, Value, json};

/// Manifest name. Distinctive and Dardanus-specific (B2 MOD-07, HOOK-59, SET-12): it
/// must not start with `claude-`, `anthropic-` or `cc-plugin-` (plugins__manifest-reference.md:174).
pub const PLUGIN_NAME: &str = "dardanus-bridge-spike";
/// The fixed mod template, embedded in the binary (brief A.4, §3.9).
pub const MOD_TEMPLATE: &str = include_str!("../mod/register.js");

/// Settings hook events delivered over HTTP (brief A.2 list; names checked against the
/// matcher table, hooks.md:293-313). `SessionStart` is absent on purpose: it accepts
/// only `command` and `mcp_tool` handlers (hooks.md:1289).
pub const HTTP_HOOK_EVENTS: &[&str] = &[
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "PostToolBatch",
    "PermissionRequest",
    "PermissionDenied",
    "MessageDisplay",
    "Notification",
    "Stop",
    "StopFailure",
    "SubagentStart",
    "SubagentStop",
    "SessionEnd",
    "PreCompact",
    "PostCompact",
    "TaskCreated",
    "TaskCompleted",
];

/// Events the relay handles as exec-form command hooks.
pub const RELAY_HOOK_EVENTS: &[&str] = &["SessionStart"];

/// Mod events the template may hook (brief A.4 minus the gating events, B2 CLM-13 and
/// MOD-63, plus `session.start` for the flush timer, B2 MOD-62).
pub const MOD_ALLOWED_HOOKS: &[&str] = &[
    "session.start",
    "turn.start",
    "turn.step",
    "turn.complete",
    "session.append",
    "session.measure",
    "session.stop",
    "session.end",
];
/// Mods API calls the template may make (brief A.4 allowed list).
pub const MOD_ALLOWED_CALLS: &[&str] = &[
    "env.get",
    "clock.every",
    "http.fetch",
    "session.usage",
    "session.messages",
];

/// Top-level keys the harness itself adds to the dev guard. Everything else in the
/// output must come from the guard (B2 SET-13: the file never carries dialog-answering
/// keys such as `skipDangerousModePermissionPrompt` or `autoContinueAtUsageLimit`).
pub const OWN_SETTINGS_KEYS: &[&str] = &[
    "env",
    "statusLine",
    "disableAllHooks",
    "preferredNotifChannel",
    "enabledPlugins",
    "allowedHttpHookUrls",
    "httpHookAllowedEnvVars",
];

/// Keys that must never appear in the generated settings, whatever their source
/// (brief §3.2, §3.4, §3.7; B2 SET-13; scripts/lib/DardanusDev.psm1 ForbiddenSettingsKeys).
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
];

/// Content-capture flags pinned to "0" in the settings env (brief A.6 bullet 3; B2
/// OTEL-18, OTEL-24: settings env beats the process env, so "unset" is not enough).
pub const OTEL_CONTENT_FLAGS: &[&str] = &[
    "OTEL_LOG_USER_PROMPTS",
    "OTEL_LOG_ASSISTANT_RESPONSES",
    "OTEL_LOG_TOOL_DETAILS",
    "OTEL_LOG_TOOL_CONTENT",
    "OTEL_LOG_RAW_API_BODIES",
    "ENABLE_BETA_TRACING_DETAILED",
];

/// Inputs for one generation.
pub struct Options<'a> {
    pub port: u16,
    /// The relay binary to copy into `bin\`.
    pub relay_source: &'a Path,
    /// The dev guard (`DARDANUS_DEV_CLAUDE_SETTINGS`), a JSON object.
    pub guard: &'a Value,
    /// Write `allowedHttpHookUrls` / `httpHookAllowedEnvVars` (see `settings_json`).
    pub hook_allowlist: bool,
    /// Per-handler timeout for `PermissionRequest`, in seconds.
    pub permission_timeout_s: u64,
}

/// Paths of the generated files.
#[derive(Debug, Clone)]
pub struct Layout {
    pub plugin_dir: PathBuf,
    pub manifest: PathBuf,
    pub hooks_json: PathBuf,
    pub register_js: PathBuf,
    pub settings: PathBuf,
    pub relay: PathBuf,
    /// Notes about guard keys that won over the harness's own values.
    pub merge_notes: Vec<String>,
}

/// Writes everything under `root` (which must not exist yet or be empty).
pub fn generate(root: &Path, o: &Options<'_>) -> Result<Layout> {
    let bin = root.join("bin");
    let plugin_dir = root.join("plugin");
    let manifest_dir = plugin_dir.join(".claude-plugin");
    let hooks_dir = plugin_dir.join("hooks");
    for d in [&bin, &manifest_dir, &hooks_dir] {
        fs::create_dir_all(d).with_context(|| format!("creating {}", d.display()))?;
    }
    let relay = bin.join("relay.exe");
    fs::copy(o.relay_source, &relay).with_context(|| {
        format!(
            "copying the relay from {} (build it with cargo build --release)",
            o.relay_source.display()
        )
    })?;

    let manifest = manifest_dir.join("plugin.json");
    write_json(&manifest, &manifest_json())?;
    let hooks_json_path = hooks_dir.join("hooks.json");
    write_json(
        &hooks_json_path,
        &hooks_json(o.port, &relay, o.permission_timeout_s),
    )?;
    // plugins__mods__reference.md:22: the `modules` path is relative to hooks/hooks.json,
    // so "./register.js" is hooks/register.js (B2 HOOK-57, MOD-09).
    let register_js = hooks_dir.join("register.js");
    fs::write(&register_js, MOD_TEMPLATE)
        .with_context(|| format!("writing {}", register_js.display()))?;

    let (settings, merge_notes) = settings_json(o.guard, o.port, &relay, o.hook_allowlist)?;
    let settings_path = root.join("settings.json");
    write_json(&settings_path, &settings)?;

    Ok(Layout {
        plugin_dir,
        manifest,
        hooks_json: hooks_json_path,
        register_js,
        settings: settings_path,
        relay,
        merge_notes,
    })
}

fn write_json(path: &Path, v: &Value) -> Result<()> {
    let mut text = serde_json::to_string_pretty(v)?;
    text.push('\n');
    fs::write(path, text).with_context(|| format!("writing {}", path.display()))
}

/// `plugin.json`: only `name` is required (B2 HOOK-56); `version`, `description` and
/// `author` avoid `claude plugin validate` warnings (B2 MOD-07). No `userConfig`: its
/// sensitive answers would land in `.credentials.json` (B2 MOD-69, brief §3.2).
pub fn manifest_json() -> Value {
    json!({
        "name": PLUGIN_NAME,
        "version": "0.0.0",
        "description": "Dardanus S2 bridge spike: observe-only hooks and mod, generated per run",
        "author": { "name": "The Dardanus Authors" }
    })
}

/// Per-event timeout in seconds. MessageDisplay holds each batch until the hook returns,
/// so 1 s (brief A.3; hooks.md:1667 default 10 s). SessionEnd shares a 1.5 s budget that
/// plugin timeouts cannot raise (brief A.1; hooks.md:425). Everything else is answered
/// at once, so 5 s is ample; UserPromptSubmit holds the prompt (hooks.md:425, default 30).
fn timeout_for(event: &str, permission_timeout_s: u64) -> u64 {
    match event {
        "MessageDisplay" | "SessionEnd" => 1,
        "PermissionRequest" => permission_timeout_s,
        _ => 5,
    }
}

/// `hooks/hooks.json` with the `"hooks"` wrapper and the `"modules"` key side by side
/// (plugins__mods__reference.md:22; B2 MOD-10).
pub fn hooks_json(port: u16, relay: &Path, permission_timeout_s: u64) -> Value {
    let mut hooks = Map::new();
    for event in RELAY_HOOK_EVENTS {
        // Exec form: with `args`, `command` is spawned directly with no shell
        // (hooks.md:460-466); on Windows it must be a real .exe and an absolute path
        // with spaces is fine (hooks.md:470, 499). No matcher: all sources.
        hooks.insert(
            (*event).to_string(),
            json!([{ "hooks": [{
                "type": "command",
                "command": relay.to_string_lossy(),
                "args": ["hook", event],
                "timeout": 5
            }]}]),
        );
    }
    for event in HTTP_HOOK_EVENTS {
        // hooks.md:501-510: `url`, `headers` with `$VAR` interpolation, and
        // `allowedEnvVars`, which is required for any interpolation (brief §9.3).
        // No `onFailure`: a bridge failure must never block or deny anything
        // (brief A.2: never `onFailure: "block"`, hooks.md:988 it would deny).
        // No matcher: events without matcher support ignore it (hooks.md:339), and the
        // tool events match all tools when it is omitted (hooks.md:281).
        hooks.insert(
            (*event).to_string(),
            json!([{ "hooks": [{
                "type": "http",
                "url": format!("http://127.0.0.1:{port}/hooks/{event}"),
                "headers": { "Authorization": format!("Bearer ${}", bridge_probe::ENV_BRIDGE_TOKEN) },
                "allowedEnvVars": [bridge_probe::ENV_BRIDGE_TOKEN],
                "timeout": timeout_for(event, permission_timeout_s)
            }]}]),
        );
    }
    json!({
        "description": "Dardanus S2 bridge spike: observe-only HTTP hooks, exec-form SessionStart relay and the bridge mod",
        "hooks": Value::Object(hooks),
        "modules": ["./register.js"]
    })
}

/// The statusline command: the relay path with forward slashes, unquoted (statusline.md:1039
/// "Write file paths in the command string with forward slashes"; brief A.5). Git Bash
/// or PowerShell runs it, so a path with spaces would need its 8.3 short form (brief
/// A.5 [verify]); the harness refuses such a path instead of guessing.
pub fn statusline_command(relay: &Path) -> Result<String> {
    let p = relay.to_string_lossy().replace('\\', "/");
    if p.chars().any(char::is_whitespace) {
        bail!("the relay path contains whitespace, which the statusline shell would split: {p}");
    }
    Ok(format!("{p} statusline"))
}

/// The settings env the harness adds: OTEL per brief A.6, moved into `--settings`
/// because settings-file `env` beats the process env (B2 OTEL-18). The OTLP bearer
/// header is NOT here: it goes only into the process environment (brief §9.3).
pub fn otel_env(port: u16) -> Map<String, Value> {
    let base = format!("http://127.0.0.1:{port}");
    let mut env = Map::new();
    let mut put = |k: &str, v: String| {
        env.insert(k.to_string(), Value::String(v));
    };
    put("CLAUDE_CODE_ENABLE_TELEMETRY", "1".into());
    put("OTEL_METRICS_EXPORTER", "otlp".into());
    put("OTEL_LOGS_EXPORTER", "otlp".into());
    // B2 OTEL-18/OTEL-24: Dardanus uses no traces; pin the selector off.
    put("OTEL_TRACES_EXPORTER", "none".into());
    // monitoring-usage.md:113: explicit protocol; per-signal values replace the generic
    // one for their signal (monitoring-usage.md:104), so both are pinned (B2 OTEL-18).
    put("OTEL_EXPORTER_OTLP_PROTOCOL", "http/protobuf".into());
    put(
        "OTEL_EXPORTER_OTLP_METRICS_PROTOCOL",
        "http/protobuf".into(),
    );
    put("OTEL_EXPORTER_OTLP_LOGS_PROTOCOL", "http/protobuf".into());
    // The generic endpoint is a base URL; exporters append /v1/metrics and /v1/logs
    // (brief A.6; B2 OTEL-10). Per-signal endpoints are full URLs (monitoring-usage.md:116).
    put("OTEL_EXPORTER_OTLP_ENDPOINT", base.clone());
    put(
        "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT",
        format!("{base}/v1/metrics"),
    );
    put(
        "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
        format!("{base}/v1/logs"),
    );
    // Standard OTel SDK variable; env-vars.md:557 says the compression variables apply.
    // The receiver does not inflate gzip (B2 OTEL-27), so compression is pinned off.
    put("OTEL_EXPORTER_OTLP_COMPRESSION", "none".into());
    put("OTEL_METRIC_EXPORT_INTERVAL", "10000".into());
    put("OTEL_LOGS_EXPORT_INTERVAL", "2000".into());
    // monitoring-usage.md:154-159 and B2 OTEL-50: entrypoint on, account UUIDs, custom
    // resource attributes and repository identity off.
    put("OTEL_METRICS_INCLUDE_ENTRYPOINT", "true".into());
    put("OTEL_METRICS_INCLUDE_SESSION_ID", "true".into());
    put("OTEL_METRICS_INCLUDE_ACCOUNT_UUID", "false".into());
    put("OTEL_METRICS_INCLUDE_RESOURCE_ATTRIBUTES", "false".into());
    put("OTEL_METRICS_INCLUDE_REPOSITORY", "false".into());
    // monitoring-usage.md:131 host name and MachineGuid stay off (B2 OTEL-49).
    put("OTEL_RESOURCE_INCLUDE_HOST", "0".into());
    // monitoring-usage.md:128 (B2 OTEL-17): managed_settings_resolved carries settings.
    put("OTEL_LOG_MANAGED_SETTINGS", "1".into());
    for flag in OTEL_CONTENT_FLAGS {
        put(flag, "0".into());
    }
    env
}

/// The `--settings` JSON: the harness's keys merged INTO the dev guard. The guard's
/// keys are never dropped; where both set the same scalar, the guard wins and a note is
/// returned. Objects merge key by key and arrays are unioned.
///
/// `hook_allowlist` writes `allowedHttpHookUrls` and `httpHookAllowedEnvVars`
/// (settings-reference.md:3592-3615, 3747-3765: "Arrays merge across settings files"),
/// so a repository list cannot drop the bridge or blank its token (B2 SET-49). B2
/// HOOK-50 notes the side effect: once either list is defined, every other HTTP hook of
/// the user must match it too. The flag exists so S2 can test both variants.
pub fn settings_json(
    guard: &Value,
    port: u16,
    relay: &Path,
    hook_allowlist: bool,
) -> Result<(Value, Vec<String>)> {
    let Value::Object(guard_map) = guard else {
        bail!("the dev settings guard is not a JSON object")
    };
    for key in guard_map.keys() {
        if FORBIDDEN_SETTINGS_KEYS
            .iter()
            .any(|f| f.eq_ignore_ascii_case(key))
        {
            bail!(
                "refusing a settings guard with the key '{key}' (credential, login, hook or dialog-answering key)"
            );
        }
    }
    let mut own = Map::new();
    own.insert("env".into(), Value::Object(otel_env(port)));
    // statusline.md:41-53 and settings-reference.md:3160-3166: type "command" + command.
    own.insert(
        "statusLine".into(),
        json!({ "type": "command", "command": statusline_command(relay)? }),
    );
    // Brief A.1: a repository's project settings cannot switch the bridge off; managed
    // values still win (settings-reference.md:3642-3650).
    own.insert("disableAllHooks".into(), Value::Bool(false));
    // settings-reference.md:5052-5064 (brief A.1).
    own.insert(
        "preferredNotifChannel".into(),
        Value::String("terminal_bell".into()),
    );
    // plugins__loading.md:53, 445: a --plugin-dir plugin is `<name>@inline` and any
    // settings file can set it to false; --settings outranks project and local
    // (B2 SET-12, MOD-60).
    own.insert(
        "enabledPlugins".into(),
        json!({ format!("{PLUGIN_NAME}@inline"): true }),
    );
    if hook_allowlist {
        own.insert(
            "allowedHttpHookUrls".into(),
            json!([format!("http://127.0.0.1:{port}/hooks/*")]),
        );
        own.insert(
            "httpHookAllowedEnvVars".into(),
            json!([bridge_probe::ENV_BRIDGE_TOKEN]),
        );
    }
    let mut out = guard_map.clone();
    let mut notes = Vec::new();
    merge_into(&mut out, own, "", &mut notes);
    Ok((Value::Object(out), notes))
}

/// Merges `add` into `base`; `base` wins on conflicting scalars.
fn merge_into(
    base: &mut Map<String, Value>,
    add: Map<String, Value>,
    prefix: &str,
    notes: &mut Vec<String>,
) {
    for (k, v) in add {
        let path = if prefix.is_empty() {
            k.clone()
        } else {
            format!("{prefix}.{k}")
        };
        match (base.get_mut(&k), v) {
            (None, v) => {
                base.insert(k, v);
            }
            (Some(Value::Object(b)), Value::Object(a)) => merge_into(b, a, &path, notes),
            (Some(Value::Array(b)), Value::Array(a)) => {
                for item in a {
                    if !b.contains(&item) {
                        b.push(item);
                    }
                }
            }
            (Some(existing), v) => {
                if *existing != v {
                    notes.push(format!("{path}: the guard's value was kept"));
                }
            }
        }
    }
}

/// Checks a generated settings value against the rules above. Returns problems found.
pub fn check_settings(settings: &Value, guard: &Value) -> Vec<String> {
    let mut problems = Vec::new();
    let (Value::Object(s), Value::Object(g)) = (settings, guard) else {
        return vec!["settings or guard is not an object".into()];
    };
    for key in s.keys() {
        if FORBIDDEN_SETTINGS_KEYS
            .iter()
            .any(|f| f.eq_ignore_ascii_case(key))
        {
            problems.push(format!("forbidden key {key}"));
        }
        if !OWN_SETTINGS_KEYS.contains(&key.as_str()) && !g.contains_key(key) {
            problems.push(format!(
                "key {key} is neither the harness's nor the guard's"
            ));
        }
    }
    for (key, gv) in g {
        match s.get(key) {
            None => problems.push(format!("guard key {key} was dropped")),
            Some(sv) => {
                if let (Value::Object(go), Some(so)) = (gv, sv.as_object()) {
                    for (k, v) in go {
                        if so.get(k) != Some(v) {
                            problems.push(format!("guard key {key}.{k} changed or dropped"));
                        }
                    }
                } else if !gv.is_object() && !gv.is_array() && sv != gv {
                    problems.push(format!("guard key {key} changed"));
                }
            }
        }
    }
    if let Some(env) = s.get("env").and_then(Value::as_object) {
        let otel_headers = |k: &String| {
            let up = k.to_ascii_uppercase();
            up.starts_with("OTEL_") && up.ends_with("_HEADERS")
        };
        if env.keys().any(otel_headers) {
            problems.push(
                "an OTLP headers variable is in the settings env (it must stay in the process env)"
                    .into(),
            );
        }
        for flag in OTEL_CONTENT_FLAGS {
            if env.get(*flag).and_then(Value::as_str) != Some("0") {
                problems.push(format!("{flag} is not pinned to \"0\""));
            }
        }
    } else {
        problems.push("no env block".into());
    }
    problems
}

/// Static lint of the mod template: event names registered with `on('...')`, mods API
/// calls written as `$.namespace.method`, and env names read with `$.env.get('...')`
/// must all be on the allowlists (brief A.4; B2 MOD-62, MOD-64). Full-line `//`
/// comments are skipped. Returns problems found.
pub fn lint_mod(source: &str) -> Vec<String> {
    let code: String = source
        .lines()
        .filter(|l| !l.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n");
    let mut problems = Vec::new();
    for name in quoted_after(&code, "on('") {
        if !MOD_ALLOWED_HOOKS.contains(&name.as_str()) {
            problems.push(format!("hooks a disallowed event: {name}"));
        }
    }
    let mut rest = code.as_str();
    while let Some(i) = rest.find("$.") {
        let tail = &rest[i + 2..];
        let ident: String = tail
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '_')
            .collect();
        let ident = ident.trim_end_matches('.').to_string();
        if !MOD_ALLOWED_CALLS.contains(&ident.as_str()) {
            problems.push(format!("calls a disallowed mods API method: $.{ident}"));
        }
        rest = &tail[ident.len().min(tail.len())..];
    }
    for name in quoted_after(&code, "$.env.get('") {
        if !name.starts_with("DARDANUS_") {
            problems.push(format!("reads a non-DARDANUS_ variable: {name}"));
        }
    }
    if code.contains("$.env.set") || code.contains("on(\"") || code.contains("on(`") {
        problems.push("env writes or non-literal/double-quoted event names".into());
    }
    problems
}

fn quoted_after(code: &str, marker: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = code;
    while let Some(i) = rest.find(marker) {
        let tail = &rest[i + marker.len()..];
        let end = tail.find('\'').unwrap_or(tail.len());
        out.push(tail[..end].to_string());
        rest = &tail[end..];
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn guard() -> Value {
        json!({ "env": { "ANTHROPIC_API_KEY": "", "ANTHROPIC_CUSTOM_HEADERS": "", "CLAUDE_CODE_USE_BEDROCK": "" }, "cleanupPeriodDays": 3650 })
    }

    #[test]
    fn settings_keep_the_guard_and_pass_the_checks() {
        let relay = Path::new("C:\\x\\bin\\relay.exe");
        let (s, notes) = settings_json(&guard(), 4242, relay, true).unwrap();
        assert!(notes.is_empty(), "{notes:?}");
        assert_eq!(check_settings(&s, &guard()), Vec::<String>::new());
        assert_eq!(s["env"]["ANTHROPIC_API_KEY"], "");
        assert_eq!(s["cleanupPeriodDays"], 3650);
        assert_eq!(s["statusLine"]["command"], "C:/x/bin/relay.exe statusline");
        assert_eq!(s["enabledPlugins"][format!("{PLUGIN_NAME}@inline")], true);
        assert_eq!(s["allowedHttpHookUrls"][0], "http://127.0.0.1:4242/hooks/*");
    }

    #[test]
    fn guard_wins_on_conflicts_and_forbidden_keys_are_refused() {
        let g = json!({ "env": { "OTEL_LOG_USER_PROMPTS": "1" }, "cleanupPeriodDays": 3650 });
        let (s, notes) = settings_json(&g, 1, Path::new("C:/r.exe"), false).unwrap();
        assert_eq!(s["env"]["OTEL_LOG_USER_PROMPTS"], "1");
        assert_eq!(
            notes,
            vec!["env.OTEL_LOG_USER_PROMPTS: the guard's value was kept".to_string()]
        );
        // check_settings flags the unpinned content flag even though the guard set it.
        assert!(
            check_settings(&s, &g)
                .iter()
                .any(|p| p.contains("OTEL_LOG_USER_PROMPTS"))
        );
        let bad = json!({ "env": {}, "autoContinueAtUsageLimit": true });
        assert!(settings_json(&bad, 1, Path::new("C:/r.exe"), true).is_err());
    }

    #[test]
    fn the_template_passes_the_lint_and_bad_mods_do_not() {
        assert_eq!(lint_mod(MOD_TEMPLATE), Vec::<String>::new());
        let bad = "export function register(on) {\n on('tool.call', async ($, e, next) => next(e))\n on('turn.start', async ($, e, next) => { await $.fs.read('x'); await $.env.get('HOME'); return next(e) })\n}";
        let p = lint_mod(bad);
        assert!(p.iter().any(|x| x.contains("tool.call")));
        assert!(p.iter().any(|x| x.contains("$.fs.read")));
        assert!(p.iter().any(|x| x.contains("HOME")));
    }

    #[test]
    fn hooks_json_has_every_event_and_no_secret() {
        let h = hooks_json(5555, Path::new("C:\\rt\\bin\\relay.exe"), 10);
        let hooks = h["hooks"].as_object().unwrap();
        assert_eq!(
            hooks.len(),
            HTTP_HOOK_EVENTS.len() + RELAY_HOOK_EVENTS.len()
        );
        assert_eq!(
            hooks["SessionStart"][0]["hooks"][0]["args"],
            json!(["hook", "SessionStart"])
        );
        assert_eq!(hooks["MessageDisplay"][0]["hooks"][0]["timeout"], 1);
        assert_eq!(
            hooks["PreToolUse"][0]["hooks"][0]["headers"]["Authorization"],
            "Bearer $DARDANUS_BRIDGE_TOKEN"
        );
        assert_eq!(h["modules"], json!(["./register.js"]));
    }
}
