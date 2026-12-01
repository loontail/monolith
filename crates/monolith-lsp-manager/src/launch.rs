//! How a server starts: the [`ServerLaunch`] contract,
//! and the environment every server gets.
//!
//! The environment ([`server_env`]) is the user's default environment block (what Explorer
//! gives a new process, never Monolith's own environment), with the docs/constraints.md Appendix B families
//! removed: no variables of an agent's CLI or its service, no OTEL, IDE-terminal or tracing
//! markers, no `TERM_PROGRAM`, and none of Monolith's own `MONOLITH_*` variables. A launch
//! may add variables of its own (`env_additions`); it never sets a removed name. The desktop's
//! tests check the lists against the adapter's (monolith-adapter-claude `env`).

use std::path::{Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};

/// Removed from the base when the name starts with one of these (case-insensitive).
pub const REMOVE_PREFIXES: &[&str] = &[
    "CLAUDE_",
    "ANTHROPIC_",
    "CODEX_",
    "OPENAI_",
    "AZURE_OPENAI_",
    "CHATGPT_",
    "OTEL_",
    "VSCODE_",
    "TERM_PROGRAM",
    "CCR_",
    "MONOLITH_",
];

/// Removed by exact name (case-insensitive).
pub const REMOVE_NAMES: &[&str] = &[
    "CLAUDECODE",
    "AI_AGENT",
    "ENABLE_IDE_INTEGRATION",
    "TERMINAL_EMULATOR",
    "WT_SESSION",
    "WT_PROFILE_ID",
    "ENABLE_BETA_TRACING_DETAILED",
    "BETA_TRACING_ENDPOINT",
    "ENABLE_ENHANCED_TELEMETRY_BETA",
    "TRACEPARENT",
    "TRACESTATE",
    "DISABLE_AUTOUPDATER",
    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
];

/// Where a launch comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum LaunchSource {
    /// Downloaded and verified by Monolith (`lsp\<id>\<version>\`).
    Managed,
    /// Found on this PC, switched on by the user.
    Found,
}

/// What the host starts.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ServerLaunch {
    /// The catalog id.
    pub server: String,
    pub name: String,
    /// Absolute; started by path, never searched.
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub program: PathBuf,
    pub args: Vec<String>,
    /// Variables added to the server's environment.
    pub env_additions: Vec<(String, String)>,
    pub version: Option<String>,
    pub source: LaunchSource,
}

impl ServerLaunch {
    /// What a first-start confirmation is recorded for: the program, its arguments, the
    /// version and the source. A changed command line asks again.
    pub fn fingerprint(&self) -> String {
        let mut h = Sha256::new();
        for part in [self.server.as_str(), &self.program.to_string_lossy(), self.version.as_deref().unwrap_or("")] {
            h.update(part.as_bytes());
            h.update([0]);
        }
        for a in &self.args {
            h.update(a.as_bytes());
            h.update([0]);
        }
        for (k, v) in &self.env_additions {
            h.update(k.as_bytes());
            h.update(*b"=");
            h.update(v.as_bytes());
            h.update([0]);
        }
        h.update(format!("{:?}", self.source).as_bytes());
        crate::verify::hex(&h.finalize())
    }
}

fn removed(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    REMOVE_PREFIXES.iter().any(|p| upper.starts_with(p)) || REMOVE_NAMES.iter().any(|n| upper == *n)
}

/// Not a variable name: empty, or with `=` or NUL in it. Windows keeps each drive's current
/// folder as a hidden `=C:=C:\…` entry in a process's environment (a shell started from
/// PowerShell or cmd has them); that is cwd bookkeeping, and a process spawn refuses such a
/// name, so it never reaches a server (as the adapter's chat environment drops it).
fn not_a_variable(name: &str) -> bool {
    name.is_empty() || name.contains('=') || name.contains('\0')
}

/// The environment of a server: `base` (the user's default block) without the removed names
/// and without entries that are not variables (`=C:`), plus `additions` (which may not bring
/// a removed name back).
pub fn server_env(base: &[(String, String)], additions: &[(String, String)]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> =
        base.iter().filter(|(k, _)| !not_a_variable(k) && !removed(k)).cloned().collect();
    for (k, v) in additions {
        if not_a_variable(k) || removed(k) {
            continue;
        }
        out.retain(|(name, _)| !name.eq_ignore_ascii_case(k));
        out.push((k.clone(), v.clone()));
    }
    out
}

/// The value of `name` in an environment block.
pub fn env_value<'a>(env: &'a [(String, String)], name: &str) -> Option<&'a str> {
    env.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str()).filter(|v| !v.is_empty())
}

/// Replaces `${install}`, `${data}`, `${config}` (the install's folder for this platform) and
/// `${glob:<pattern>}` in Java arguments. A glob has one `*` in its last component and must match
/// exactly one installed file; `${config}` needs a folder for this platform.
pub fn expand_args(
    args: &[String],
    install: &Path,
    data: &Path,
    config: Option<&str>,
    files: &[String],
) -> Result<Vec<String>, String> {
    args.iter()
        .map(|a| {
            let mut out =
                a.replace("${install}", &install.to_string_lossy()).replace("${data}", &data.to_string_lossy());
            if out.contains("${config}") {
                let config = config.ok_or_else(|| "no configuration for this platform".to_string())?;
                out = out.replace("${config}", config);
            }
            while let Some(start) = out.find("${glob:") {
                let end = out[start..].find('}').map(|e| start + e).ok_or_else(|| format!("unclosed glob in {a}"))?;
                let pattern = &out[start + 7..end];
                let (prefix, suffix) = pattern.split_once('*').ok_or_else(|| format!("no * in {pattern}"))?;
                let found: Vec<&String> = files
                    .iter()
                    .filter(|f| {
                        f.len() > prefix.len() + suffix.len()
                            && f.starts_with(prefix)
                            && f.ends_with(suffix)
                            && !f[prefix.len()..f.len() - suffix.len()].contains('/')
                    })
                    .collect();
                let [one] = found.as_slice() else { return Err(format!("{pattern} matches {} files", found.len())) };
                let path = install.join(one.as_str());
                out = format!("{}{}{}", &out[..start], path.to_string_lossy(), &out[end + 1..]);
            }
            Ok(out)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    #[test]
    fn servers_get_the_default_block_without_markers() {
        let base = pairs(&[
            ("Path", r"C:\Windows\system32"),
            ("USERPROFILE", r"C:\Users\u"),
            ("HTTPS_PROXY", "http://proxy.example:8080"),
            ("CLAUDECODE", "1"),
            ("CLAUDE_CODE_ENTRYPOINT", "cli"),
            ("claude_config_dir", r"C:\x"),
            ("ANTHROPIC_API_KEY", "sk-ant-poison"),
            ("CODEX_HOME", r"C:\Users\u\.codex"),
            ("OPENAI_API_KEY", "sk-poison"),
            ("AZURE_OPENAI_API_KEY", "poison"),
            ("CHATGPT_BASE_URL", "http://127.0.0.1:9"),
            ("OTEL_EXPORTER_OTLP_HEADERS", "Authorization=x"),
            ("TERM_PROGRAM", "vscode"),
            ("VSCODE_PID", "1"),
            ("MONOLITH_HOME", r"C:\dh"),
            ("MONOLITH_BRIDGE_TOKEN", "secret"),
            ("WT_SESSION", "x"),
            ("TRACEPARENT", "00-x"),
        ]);
        let env =
            server_env(&base, &pairs(&[("JAVA_TOOL_OPTIONS", "-Xmx1g"), ("CLAUDE_X", "no"), ("path", r"C:\node")]));
        let names: Vec<&str> = env.iter().map(|(k, _)| k.as_str()).collect();
        assert_eq!(names, ["USERPROFILE", "HTTPS_PROXY", "JAVA_TOOL_OPTIONS", "path"]);
        assert_eq!(env_value(&env, "PATH"), Some(r"C:\node"));
    }

    /// A process started from PowerShell or cmd carries `=C:=C:\…` per-drive entries; the
    /// server's environment drops them (and any other name a spawn would refuse).
    #[test]
    fn per_drive_cwd_entries_never_reach_a_server() {
        let base = pairs(&[
            ("=C:", r"C:\work"),
            ("=D:", r"D:\other"),
            ("=ExitCode", "00000000"),
            ("", "empty"),
            ("Path", r"C:\Windows\system32"),
        ]);
        let env = server_env(&base, &pairs(&[("=E:", r"E:\x"), ("A=B", "c"), ("NUL\0X", "v"), ("LANG", "en")]));
        assert_eq!(env, pairs(&[("Path", r"C:\Windows\system32"), ("LANG", "en")]));
    }

    #[test]
    fn java_arguments_expand() {
        let files = vec![
            "plugins/org.eclipse.equinox.launcher_1.7.100.v2026.jar".to_string(),
            "plugins/org.eclipse.equinox.launcher.win32_1.0.jar".to_string(),
            "config_win/config.ini".to_string(),
        ];
        let install = Path::new(r"C:\lsp\jdtls\1.63.0");
        let data = Path::new(r"C:\lsp\.data\jdtls\abc");
        let args = vec![
            "-jar".to_string(),
            "${glob:plugins/org.eclipse.equinox.launcher_*.jar}".to_string(),
            "-configuration".to_string(),
            "${install}/${config}".to_string(),
            "-data".to_string(),
            "${data}".to_string(),
        ];
        let out = expand_args(&args, install, data, Some("config_win"), &files).unwrap();
        assert!(out[1].ends_with("org.eclipse.equinox.launcher_1.7.100.v2026.jar"), "{}", out[1]);
        assert!(out[3].starts_with(r"C:\lsp\jdtls\1.63.0") && out[3].ends_with("/config_win"), "{}", out[3]);
        assert_eq!(out[5], r"C:\lsp\.data\jdtls\abc");
        assert!(expand_args(&args, install, data, None, &files).is_err(), "no configuration here");
        let glob = |pattern: &str| expand_args(&[pattern.to_string()], install, data, None, &files);
        assert!(glob("${glob:plugins/*.jar}").is_err(), "ambiguous");
        assert!(glob("${glob:none_*.jar}").is_err());
    }
}
