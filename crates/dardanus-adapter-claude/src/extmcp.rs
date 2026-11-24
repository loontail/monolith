//! Adding, signing out of and removing MCP servers through the CLI's own commands (W4-07;
//! docs/design/extensions.md "MCP servers and registries"; extensions research §4.2; D5).
//!
//! - **Add:** `claude mcp add-json <name> - --scope <s>` with the server's JSON on stdin, so
//!   no value is ever on a command line. A pre-registered OAuth client's secret goes in that
//!   one child's environment (`MCP_CLIENT_SECRET`, with `--client-secret`).
//! - **Remove:** `claude mcp logout <name>` first when the user keeps that ticked (it revokes
//!   tokens where the server supports it), then `claude mcp remove <name> --scope <s>`. A
//!   failed sign-out stops the removal, so the user decides about tokens that were not revoked.
//! - **Only what was shown runs** ([`ShownPlans`]): a plan ([`ClaudeAdapter::ext_mcp_plan`])
//!   leaves a salted digest of its arguments, its whole stdin and its folder, and the run is
//!   refused unless it is exactly that, once (`planNotShown`).
//! - **Guards before anything runs:** the server's own checks (`reservedName`,
//!   `literalSecret` in project scope, `mcpUrl`, …), the managed policy per server
//!   ([`crate::policy::mcp_verdict`]; `policyLocked`, which no confirmation overrides, C8),
//!   `shareRequired` for the project's shared file, `ownSetupConfirm` for the adopted default
//!   login, `needsProject` and `trustRequired`.
//! - **Nothing typed is kept.** Values live in the request only. What the CLI prints is
//!   cleaned, capped and scrubbed of every value before it is returned; nothing of it is
//!   logged. `.claude.json` is never read: what a scope holds comes from the CLI's reports.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};

use dardanus_core::library::LibraryScope;
use dardanus_core::mcp_library::{
    McpBlock, McpDraft, McpOutcome, McpPlan, McpPlanCommand, McpProblem, McpRemoval, McpServerDef,
};
use dardanus_core::{Profile, ProfileId, Timestamp};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::adapter::{AdapterError, ClaudeAdapter, normalize_cwd};
use crate::extcli::{ExtCommand, ExtFolder, MAX_MESSAGE, clean, is_own_setup, scrub};
use crate::mcp_login::check_server_name;
use crate::policy::{McpCandidate, McpVerdict, PolicyInputs};
use crate::runner::{RunOutput, Stdin};

/// The variable that carries a client secret to the one `add-json` child.
pub const CLIENT_SECRET_ENV: &str = "MCP_CLIENT_SECRET";

/// The largest `.mcp.json` read for its server names.
const MAX_MCP_JSON: u64 = 1 << 20;

fn refuse(code: &'static str, message: impl Into<String>) -> AdapterError {
    AdapterError::Library { code, message: message.into() }
}

impl From<McpProblem> for AdapterError {
    fn from(p: McpProblem) -> AdapterError {
        refuse(p.code, p.message)
    }
}

/// The plans the UI was given to show: per account, a salted digest of the latest one, used
/// once. In memory only; a digest of a secret cannot be tried offline without the salt.
#[derive(Default)]
pub struct ShownPlans {
    salt: OnceLock<Vec<u8>>,
    map: Mutex<HashMap<ProfileId, [u8; 32]>>,
}

impl ShownPlans {
    fn digest(&self, parts: &[&[u8]]) -> Result<[u8; 32], AdapterError> {
        if self.salt.get().is_none() {
            let mut raw = vec![0u8; 32];
            getrandom::fill(&mut raw).map_err(|e| AdapterError::Io(e.to_string()))?;
            let _ = self.salt.set(raw);
        }
        let mut h = Sha256::new();
        h.update(self.salt.get().map_or(&[][..], Vec::as_slice));
        for p in parts {
            h.update((p.len() as u64).to_le_bytes());
            h.update(p);
        }
        Ok(h.finalize().into())
    }

    fn map(&self) -> std::sync::MutexGuard<'_, HashMap<ProfileId, [u8; 32]>> {
        self.map.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn record(&self, profile: &ProfileId, digest: [u8; 32]) {
        self.map().insert(profile.clone(), digest);
    }

    /// Takes the shown plan when it is `digest`.
    fn take(&self, profile: &ProfileId, digest: &[u8; 32]) -> bool {
        let mut map = self.map();
        if map.get(profile) == Some(digest) {
            map.remove(profile);
            return true;
        }
        false
    }
}

/// What one add runs.
struct AddRun {
    command: ExtCommand,
    stdin: Vec<u8>,
}

fn add_run(draft: &McpDraft) -> AddRun {
    AddRun {
        command: ExtCommand::McpAdd {
            name: draft.name.clone(),
            scope: draft.scope,
            client_secret: draft.server.client_secret().is_some(),
        },
        stdin: draft.server.config().to_string().into_bytes(),
    }
}

fn folder_key(folder: &ExtFolder) -> String {
    match folder {
        ExtFolder::Account => "account".into(),
        ExtFolder::Project { folder, .. } => format!("project:{}", folder.display()),
    }
}

/// A scope that writes into a project runs in it; a user-scope one in the account's own
/// folder, so no project file loads.
fn scoped_folder(scope: LibraryScope, folder: &ExtFolder) -> Result<ExtFolder, AdapterError> {
    if !scope.in_project() {
        return Ok(ExtFolder::Account);
    }
    if matches!(folder, ExtFolder::Account) {
        return Err(refuse("needsProject", "a project or local server is changed in its project; pick the project"));
    }
    Ok(folder.clone())
}

fn writes(scope: LibraryScope, client_secret: bool, sign_out: bool) -> Vec<String> {
    let mut out = vec![if scope == LibraryScope::Project { "mcpJson" } else { "claudeJson" }];
    if client_secret || sign_out {
        out.push("credentials");
    }
    out.into_iter().map(str::to_string).collect()
}

/// The server names of the folder's `.mcp.json` (names only).
fn project_names(folder: &ExtFolder) -> Vec<String> {
    let ExtFolder::Project { folder, .. } = folder else { return Vec::new() };
    let path = folder.join(".mcp.json");
    if std::fs::metadata(&path).map(|m| !m.is_file() || m.len() > MAX_MCP_JSON).unwrap_or(true) {
        return Vec::new();
    }
    let Ok(bytes) = std::fs::read(&path) else { return Vec::new() };
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
    serde_json::from_slice::<Value>(bytes)
        .ok()
        .and_then(|v| v.get("mcpServers").and_then(Value::as_object).map(|m| m.keys().cloned().collect()))
        .unwrap_or_default()
}

fn blocked_error(block: &McpBlock) -> AdapterError {
    let message = match (block.code.as_str(), block.organization) {
        ("managed", _) => "your organization provides this MCP server; it is not changed from here",
        ("exclusive", _) => "your organization controls the MCP servers of this computer; none can be added",
        ("pluginsOnly", _) => "your organization allows only MCP servers that plugins provide",
        ("denied", true) => "your organization's policy blocks this MCP server",
        ("notAllowed", true) => "this MCP server is not on your organization's list of allowed servers",
        ("denied", false) => "your own settings block this MCP server",
        _ => "this MCP server is not on the list of allowed servers in your own settings",
    };
    refuse("policyLocked", message)
}

fn own_setup(profile: &Profile, confirmed: bool) -> Result<(), AdapterError> {
    if is_own_setup(profile) && !confirmed {
        return Err(refuse(
            "ownSetupConfirm",
            "this changes your own Claude Code setup outside Dardanus; confirm it first",
        ));
    }
    Ok(())
}

fn check_share(scope: LibraryScope, share: bool) -> Result<(), AdapterError> {
    if scope == LibraryScope::Project && !share {
        return Err(refuse(
            "shareRequired",
            "a project server is shared with everyone who uses the repository; choose that explicitly",
        ));
    }
    Ok(())
}

/// A server whose configuration is the user's or the project's own.
fn check_removable(name: &str) -> Result<(), AdapterError> {
    check_server_name(name)?;
    if name.starts_with("plugin:") || name.starts_with("claude.ai ") {
        return Err(refuse(
            "notRemovable",
            "a plugin's server goes with its plugin, and an account connector is changed in the account's settings",
        ));
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------
// What the CLI said
// ---------------------------------------------------------------------------------------

fn message(out: &RunOutput, values: &[String], prefer_stdout: bool) -> String {
    // A value as it stands in JSON text, too (a parse error quotes its input).
    let values: Vec<String> = values
        .iter()
        .flat_map(|v| {
            let quoted = Value::String(v.clone()).to_string();
            [v.clone(), quoted.trim_matches('"').to_string()]
        })
        .collect();
    let (first, second) = if prefer_stdout { (&out.stdout, &out.stderr) } else { (&out.stderr, &out.stdout) };
    let text = if first.trim().is_empty() { second } else { first };
    let tail: Vec<&str> = text.lines().rev().filter(|l| !l.trim().is_empty()).take(6).collect();
    let tail: String = tail.into_iter().rev().collect::<Vec<_>>().join("\n");
    // Scrubbed before and after: cleaning can join what a value was split by.
    let cleaned = clean(&scrub(&tail, values.iter()), MAX_MESSAGE);
    scrub(&cleaned, values.iter())
}

/// The result of `mcp add-json`: the `Added …` line and exit code 0 are a success; "was not
/// saved" and "may not have been saved" are failures whatever the exit code says
/// (pages/errors.md).
pub fn add_outcome(out: &RunOutput, values: &[String], at: Timestamp) -> McpOutcome {
    let text = format!("{}\n{}", out.stdout, out.stderr).to_lowercase();
    let added = out.stdout.lines().any(|l| l.trim_start().starts_with("Added "));
    let state = if text.contains("was not saved") {
        "notSaved"
    } else if text.contains("may not have been saved") {
        "unconfirmed"
    } else if out.exit_code == Some(0) && added {
        "added"
    } else if text.contains("already exists") {
        "exists"
    } else if text.contains("reserved") {
        "reserved"
    } else if text.contains("cannot add mcp server")
        && (text.contains("policy") || text.contains("managed") || text.contains("enterprise"))
    {
        "blocked"
    } else {
        "failed"
    };
    let ok = state == "added";
    McpOutcome {
        ok,
        state: state.into(),
        message: message(out, values, ok),
        signed_out: None,
        exit_code: out.exit_code,
        at,
    }
}

/// The result of `mcp remove`: exit code 0 without "was not removed" or "may not have been
/// removed".
pub fn remove_outcome(out: &RunOutput, signed_out: Option<bool>, at: Timestamp) -> McpOutcome {
    let text = format!("{}\n{}", out.stdout, out.stderr).to_lowercase();
    let state = if text.contains("was not removed") {
        "notSaved"
    } else if text.contains("may not have been removed") {
        "unconfirmed"
    } else if out.exit_code == Some(0) {
        "removed"
    } else if text.contains("no mcp server") || text.contains("not found") {
        "notFound"
    } else if text.contains("provided by your organization") {
        "blocked"
    } else {
        "failed"
    };
    let ok = state == "removed";
    McpOutcome { ok, state: state.into(), message: message(out, &[], ok), signed_out, exit_code: out.exit_code, at }
}

// ---------------------------------------------------------------------------------------
// Plans and runs
// ---------------------------------------------------------------------------------------

impl ClaudeAdapter {
    /// The managed policy's answer for one server (blocking: a few small files).
    fn mcp_policy(
        &self,
        profile: &Profile,
        folder: &ExtFolder,
        name: &str,
        server: Option<&McpServerDef>,
    ) -> McpVerdict {
        let project = match folder {
            ExtFolder::Project { folder, .. } => normalize_cwd(folder).ok(),
            ExtFolder::Account => None,
        };
        let config_dir = self.account_config_dir(profile);
        let id = dardanus_core::ProjectId::new("library");
        let command = server.and_then(McpServerDef::command_line);
        let candidate = McpCandidate { name, command: command.as_deref(), url: server.and_then(McpServerDef::url) };
        crate::policy::mcp_verdict(
            &self.config.policy,
            &PolicyInputs {
                profile_id: &profile.id,
                project_id: project.is_some().then_some(&id),
                config_dir: config_dir.as_deref(),
                project_dir: project.as_deref().map(Path::new),
                cli_version: None,
            },
            &candidate,
        )
    }

    fn add_digest(&self, folder: &ExtFolder, run: &AddRun, secret: Option<&str>) -> Result<[u8; 32], AdapterError> {
        let args = run.command.args()?.join("\n");
        self.mcp_shown.digest(&[
            b"add",
            folder_key(folder).as_bytes(),
            args.as_bytes(),
            &run.stdin,
            secret.unwrap_or("").as_bytes(),
        ])
    }

    fn remove_digest(&self, folder: &ExtFolder, removal: &McpRemoval) -> Result<[u8; 32], AdapterError> {
        self.mcp_shown.digest(&[
            b"remove",
            folder_key(folder).as_bytes(),
            removal.name.as_bytes(),
            removal.scope.as_str().as_bytes(),
            &[u8::from(removal.sign_out)],
        ])
    }

    /// Exactly what adding `draft` will run (blocking; no process). Secrets are masked; a
    /// server that cannot be added is refused with its reason, one a policy blocks is shown
    /// as blocked.
    pub fn ext_mcp_plan(
        &self,
        profile: &Profile,
        folder: &ExtFolder,
        draft: &McpDraft,
    ) -> Result<McpPlan, AdapterError> {
        draft.check()?;
        let names = project_names(folder);
        let folder = scoped_folder(draft.scope, folder)?;
        let run = add_run(draft);
        let verdict = self.mcp_policy(profile, &folder, &draft.name, Some(&draft.server));
        let secret = draft.server.client_secret();
        let mut notes: Vec<String> = draft.server.notes().into_iter().map(str::to_string).collect();
        if draft.scope == LibraryScope::Project {
            notes.push("trustAgain".into());
        }
        if verdict.managed_name {
            notes.push("managedName".into());
        }
        let (kind, path) = match &folder {
            ExtFolder::Account => ("account", None),
            ExtFolder::Project { folder, .. } => ("project", Some(folder.display().to_string())),
        };
        let plan = McpPlan {
            commands: vec![McpPlanCommand { program: "claude".into(), args: run.command.args()? }],
            stdin: Some(serde_json::to_string_pretty(&draft.server.masked_config()).unwrap_or_default()),
            child_env: secret.map(|_| CLIENT_SECRET_ENV.to_string()).into_iter().collect(),
            folder: kind.into(),
            folder_path: path,
            writes: writes(draft.scope, secret.is_some(), false),
            runs: Some(draft.server.runs()),
            fields: draft.server.plan_fields(),
            notes,
            blocked: verdict.block,
            policy_unknown: verdict.unknown,
            clashes: if names.contains(&draft.name) { vec!["project".into()] } else { Vec::new() },
            own_setup: is_own_setup(profile),
        };
        self.mcp_shown.record(&profile.id, self.add_digest(&folder, &run, secret)?);
        Ok(plan)
    }

    /// Adds a server, the user's click on the plan that was shown: exactly one CLI command,
    /// its configuration on stdin. Refused before anything runs: module docs.
    pub async fn ext_mcp_add(
        self: &Arc<Self>,
        by: &crate::structured::UserAction,
        profile: &Profile,
        folder: &ExtFolder,
        draft: &McpDraft,
        share: bool,
        own_setup_confirmed: bool,
    ) -> Result<McpOutcome, AdapterError> {
        draft.check()?;
        let folder = scoped_folder(draft.scope, folder)?;
        let verdict = {
            let (me, p, f, d) = (Arc::clone(self), profile.clone(), folder.clone(), draft.clone());
            tokio::task::spawn_blocking(move || me.mcp_policy(&p, &f, &d.name, Some(&d.server)))
                .await
                .map_err(|e| AdapterError::Io(e.to_string()))?
        };
        if let Some(block) = &verdict.block {
            return Err(blocked_error(block));
        }
        check_share(draft.scope, share)?;
        own_setup(profile, own_setup_confirmed)?;
        let run = add_run(draft);
        let secret = draft.server.client_secret();
        let digest = self.add_digest(&folder, &run, secret)?;
        if !self.mcp_shown.take(&profile.id, &digest) {
            return Err(refuse("planNotShown", "this is not what was shown; review it again"));
        }
        let env: Vec<(&str, &str)> = secret.map(|s| (CLIENT_SECRET_ENV, s)).into_iter().collect();
        tracing::info!(
            profile = %profile.id,
            scope = draft.scope.as_str(),
            remote = draft.server.is_remote(),
            by = by.command(),
            "mcp server add"
        );
        let out = self.ext_run_env(profile, &folder, &run.command, Some(Stdin::new(run.stdin)), &env).await?;
        Ok(add_outcome(&out, &draft.server.values(), crate::session::now()))
    }

    /// Exactly what removing a server will run (blocking; no process).
    pub fn ext_mcp_remove_plan(
        &self,
        profile: &Profile,
        folder: &ExtFolder,
        removal: &McpRemoval,
    ) -> Result<McpPlan, AdapterError> {
        check_removable(&removal.name)?;
        let folder = scoped_folder(removal.scope, folder)?;
        let verdict = self.mcp_policy(profile, &folder, &removal.name, None);
        let mut commands = Vec::new();
        for command in remove_commands(removal) {
            commands.push(McpPlanCommand { program: "claude".into(), args: command.args()? });
        }
        let (kind, path) = match &folder {
            ExtFolder::Account => ("account", None),
            ExtFolder::Project { folder, .. } => ("project", Some(folder.display().to_string())),
        };
        let mut notes = Vec::new();
        if removal.scope == LibraryScope::Project {
            notes.push("trustAgain".to_string());
        }
        let plan = McpPlan {
            commands,
            stdin: None,
            child_env: Vec::new(),
            folder: kind.into(),
            folder_path: path,
            writes: writes(removal.scope, false, true),
            runs: None,
            fields: Vec::new(),
            notes,
            // Removing is always a restriction: only a server the organization provides stays.
            blocked: verdict.managed_name.then(|| McpBlock { code: "managed".into(), organization: true }),
            policy_unknown: false,
            clashes: Vec::new(),
            own_setup: is_own_setup(profile),
        };
        self.mcp_shown.record(&profile.id, self.remove_digest(&folder, removal)?);
        Ok(plan)
    }

    /// Removes a server, the user's click on the plan that was shown: `mcp logout` (when
    /// ticked), then `mcp remove`. A failed sign-out stops there.
    pub async fn ext_mcp_remove(
        self: &Arc<Self>,
        by: &crate::structured::UserAction,
        profile: &Profile,
        folder: &ExtFolder,
        removal: &McpRemoval,
        share: bool,
        own_setup_confirmed: bool,
    ) -> Result<McpOutcome, AdapterError> {
        check_removable(&removal.name)?;
        let folder = scoped_folder(removal.scope, folder)?;
        let verdict = {
            let (me, p, f, n) = (Arc::clone(self), profile.clone(), folder.clone(), removal.name.clone());
            tokio::task::spawn_blocking(move || me.mcp_policy(&p, &f, &n, None))
                .await
                .map_err(|e| AdapterError::Io(e.to_string()))?
        };
        if verdict.managed_name {
            return Err(blocked_error(&McpBlock { code: "managed".into(), organization: true }));
        }
        check_share(removal.scope, share)?;
        own_setup(profile, own_setup_confirmed)?;
        let digest = self.remove_digest(&folder, removal)?;
        if !self.mcp_shown.take(&profile.id, &digest) {
            return Err(refuse("planNotShown", "this is not what was shown; review it again"));
        }
        tracing::info!(
            profile = %profile.id,
            scope = removal.scope.as_str(),
            sign_out = removal.sign_out,
            by = by.command(),
            "mcp server removal"
        );
        let mut signed_out = None;
        for command in remove_commands(removal) {
            let out = self.ext_run(profile, &folder, &command, None).await?;
            let at = crate::session::now();
            if matches!(command, ExtCommand::McpLogout { .. }) {
                if out.exit_code != Some(0) {
                    return Ok(McpOutcome {
                        ok: false,
                        state: "signOutFailed".into(),
                        message: message(&out, &[], false),
                        signed_out: Some(false),
                        exit_code: out.exit_code,
                        at,
                    });
                }
                signed_out = Some(true);
            } else {
                return Ok(remove_outcome(&out, signed_out, at));
            }
        }
        Err(AdapterError::Invalid("nothing to run".into()))
    }
}

fn remove_commands(removal: &McpRemoval) -> Vec<ExtCommand> {
    let mut out = Vec::new();
    if removal.sign_out {
        out.push(ExtCommand::McpLogout { name: removal.name.clone() });
    }
    out.push(ExtCommand::McpRemove { name: removal.name.clone(), scope: removal.scope });
    out
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use dardanus_core::mcp_library::{McpField, McpOauth, McpTransport};

    use super::*;

    const SECRET: &str = "fake-mcp-add-secret-77c1";

    fn out(code: i32, stdout: &str, stderr: &str) -> RunOutput {
        RunOutput { exit_code: Some(code), stdout: stdout.into(), stderr: stderr.into() }
    }

    fn draft() -> McpDraft {
        McpDraft {
            name: "docs".into(),
            scope: LibraryScope::User,
            server: McpServerDef::Remote {
                transport: McpTransport::Http,
                url: "https://mcp.example.invalid/v1".into(),
                headers: vec![McpField {
                    name: "Authorization".into(),
                    value: format!("Bearer {SECRET}"),
                    secret: true,
                }],
                oauth: Some(McpOauth {
                    client_id: Some("client-1".into()),
                    callback_port: None,
                    client_secret: Some(SECRET.into()),
                }),
            },
        }
    }

    /// Accept: no secret on a command line. The whole configuration is on stdin, the client
    /// secret in one variable of one child.
    #[test]
    fn the_command_line_carries_no_value() {
        let run = add_run(&draft());
        let args = run.command.args().unwrap();
        assert_eq!(args, ["mcp", "add-json", "docs", "-", "--scope", "user", "--client-secret"]);
        let stdin = String::from_utf8(run.stdin).unwrap();
        assert!(stdin.contains(&format!("Bearer {SECRET}")) && stdin.contains("client-1"));
        assert_eq!(stdin.matches(SECRET).count(), 1, "the client secret is not in the JSON");
        assert!(!format!("{:?}", Stdin::new(stdin.into_bytes())).contains(SECRET));
        let removal = McpRemoval { name: "docs".into(), scope: LibraryScope::Local, sign_out: true };
        let lines: Vec<String> = remove_commands(&removal).iter().map(|c| c.args().unwrap().join(" ")).collect();
        assert_eq!(lines, ["mcp logout docs", "mcp remove docs --scope local"], "sign out first, then remove");
        let plain = McpRemoval { sign_out: false, ..removal };
        assert_eq!(remove_commands(&plain).len(), 1);
    }

    #[test]
    fn results_are_read_from_the_documented_phrases() {
        let values = draft().server.values();
        let state = |o: &RunOutput| add_outcome(o, &values, Timestamp(1)).state;
        assert_eq!(state(&out(0, "Added http MCP server docs to user config\n", "")), "added");
        for (o, want) in [
            (out(0, "", ""), "failed"),
            (out(0, "Done.", ""), "failed"),
            (out(1, "Added something else", ""), "failed"),
            (
                out(0, "Added http MCP server docs to user config", "MCP server \"docs\" was not saved to C:\\x"),
                "notSaved",
            ),
            (out(0, "", "MCP server \"docs\" may not have been saved: C:\\x could not be read"), "unconfirmed"),
            (out(1, "", "MCP server docs already exists in user config"), "exists"),
            (out(1, "", "Error: the name \"workspace\" is reserved"), "reserved"),
            (
                out(1, "", "Cannot add MCP server: enterprise MCP configuration is active and has exclusive control"),
                "blocked",
            ),
            (out(1, "", "Cannot add MCP server \"docs\": not allowed by enterprise policy"), "blocked"),
            (
                out(
                    1,
                    "",
                    "Cannot add MCP server: your organization's managed settings allow only MCP servers that plugins provide",
                ),
                "blocked",
            ),
            (out(1, "", "boom"), "failed"),
        ] {
            let r = add_outcome(&o, &values, Timestamp(1));
            assert_eq!((r.state.as_str(), r.ok), (want, false), "{o:?}");
        }
        let removed = remove_outcome(&out(0, "Removed MCP server docs from user config", ""), Some(true), Timestamp(1));
        assert!(removed.ok && removed.state == "removed" && removed.signed_out == Some(true));
        for (o, want) in [
            (out(0, "", "MCP server \"docs\" was not removed from C:\\x"), "notSaved"),
            (out(0, "", "MCP server \"docs\" may not have been removed"), "unconfirmed"),
            (out(1, "", "No MCP server found with name: docs"), "notFound"),
            (
                out(
                    1,
                    "",
                    "MCP server \"docs\" is provided by your organization (managed settings) and cannot be removed locally.",
                ),
                "blocked",
            ),
            (out(1, "", "boom"), "failed"),
        ] {
            let r = remove_outcome(&o, None, Timestamp(1));
            assert_eq!((r.state.as_str(), r.ok), (want, false), "{o:?}");
        }
    }

    /// A CLI message never repeats a value, also one an escape sequence splits.
    #[test]
    fn messages_are_cleaned_and_scrubbed() {
        let values = draft().server.values();
        let split = format!("{}\u{1b}[0m{}", &SECRET[..8], &SECRET[8..]);
        let quoted = vec![r#"fake"quoted\value-1"#.to_string()];
        let echo = r#"Unexpected token in {"A":"fake\"quoted\\value-1"}"#;
        let r = add_outcome(&out(1, "", echo), &quoted, Timestamp(1));
        assert_eq!(r.message, r#"Unexpected token in {"A":"•••"}"#);
        let r = add_outcome(
            &out(1, "", &format!("Error: \u{1b}[31mbad header Bearer {SECRET}\u{1b}[0m\nthen {split} \u{202e}x")),
            &values,
            Timestamp(1),
        );
        assert!(!r.message.contains(SECRET), "{}", r.message);
        assert_eq!(r.message, "Error: bad header •••\nthen ••• x");
    }

    /// Only the plan that was shown runs, for that account, once.
    #[test]
    fn a_shown_plan_is_used_once_and_by_its_account() {
        let shown = ShownPlans::default();
        let (a, b) = (ProfileId::new("ab12cd34"), ProfileId::new("zz99yy88"));
        let one = shown.digest(&[b"add", b"x"]).unwrap();
        assert!(!shown.take(&a, &one), "nothing was shown");
        shown.record(&a, one);
        assert!(!shown.take(&b, &one), "another account");
        assert!(!shown.take(&a, &shown.digest(&[b"add", b"y"]).unwrap()), "another server");
        assert!(shown.take(&a, &one));
        assert!(!shown.take(&a, &one), "used once");
        // Parts are not joined, and another process has another salt.
        assert_ne!(shown.digest(&[b"ab", b"c"]).unwrap(), shown.digest(&[b"a", b"bc"]).unwrap());
        assert_ne!(ShownPlans::default().digest(&[b"add", b"x"]).unwrap(), one);
    }

    #[test]
    fn plugin_servers_and_account_connectors_are_not_removed_here() {
        for name in ["plugin:issue-kit:tracker", "claude.ai Calendar"] {
            assert_eq!(check_removable(name).unwrap_err().code(), "notRemovable");
        }
        assert!(check_removable("docs").is_ok() && check_removable("workspace").is_ok());
        assert!(check_removable("--all").is_err());
    }
}
