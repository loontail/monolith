//! MCP servers of the extension library end to end against fake-claude (W4-07; roadmap
//! "Accept"): the configuration on stdin, no secret on a command line, in a log or in a file,
//! project scope without literal secrets, reserved names, the managed policy, the plan that
//! was shown, sign-out before a removal, and the added server in a chat.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::Arc;

use common::{Harness, Options};
use monolith_adapter_claude::adapter::{AdapterError, ClaudeAdapter};
use monolith_adapter_claude::extcli::{self, ExtFolder};
use monolith_adapter_claude::mcp_login::McpLoginFolder;
use monolith_adapter_claude::structured::{UserAction, ViewOpen};
use monolith_core::Profile;
use monolith_core::library::LibraryScope;
use monolith_core::mcp_library::{
    MASK, McpArg, McpDraft, McpField, McpOauth, McpOutcome, McpPlan, McpRemoval, McpServerDef, McpTransport,
};
use serde_json::Value;

/// Spelled in pieces nowhere: one literal, so a scan of every file finds any copy.
const SECRET: &str = "fake-mcp-env-secret-8d41f0";
const TOKEN: &str = "fake-mcp-header-secret-51c7aa";
const CLIENT_SECRET: &str = "fake-mcp-client-secret-c09e12";

fn click() -> UserAction {
    UserAction::clicked("library_mcp_add")
}

fn field(name: &str, value: &str) -> McpField {
    McpField { name: name.into(), value: value.into(), secret: true }
}

fn local(scope: LibraryScope, env: Vec<McpField>) -> McpDraft {
    McpDraft {
        name: "weather".into(),
        scope,
        server: McpServerDef::Local {
            command: "npx".into(),
            args: ["-y", "@example/weather-mcp@1.4.2"].into_iter().map(McpArg::plain).collect(),
            env,
        },
    }
}

fn remote(scope: LibraryScope, headers: Vec<McpField>, oauth: Option<McpOauth>) -> McpDraft {
    McpDraft {
        name: "team-docs".into(),
        scope,
        server: McpServerDef::Remote {
            transport: McpTransport::Http,
            url: "https://mcp.docs.example.invalid/v1".into(),
            headers,
            oauth,
        },
    }
}

fn removal(name: &str, scope: LibraryScope, sign_out: bool) -> McpRemoval {
    McpRemoval { name: name.into(), scope, sign_out }
}

/// The plan is shown, then its click runs it.
async fn add(
    a: &Arc<ClaudeAdapter>,
    p: &Profile,
    folder: &ExtFolder,
    d: &McpDraft,
) -> Result<(McpPlan, McpOutcome), AdapterError> {
    let plan = a.ext_mcp_plan(p, folder, d)?;
    Ok((plan, a.ext_mcp_add(&click(), p, folder, d, d.scope == LibraryScope::Project, false).await?))
}

async fn remove(
    a: &Arc<ClaudeAdapter>,
    p: &Profile,
    folder: &ExtFolder,
    r: &McpRemoval,
) -> Result<(McpPlan, McpOutcome), AdapterError> {
    let plan = a.ext_mcp_remove_plan(p, folder, r)?;
    Ok((plan, a.ext_mcp_remove(&click(), p, folder, r, r.scope == LibraryScope::Project, false).await?))
}

fn trusted(h: &Harness) -> ExtFolder {
    ExtFolder::Project { folder: h.project.path.clone(), trusted_fingerprint: Some(h.trusted()) }
}

fn argvs(h: &Harness) -> Vec<Vec<String>> {
    h.log_events("start")
        .iter()
        .map(|l| l["argv"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect())
        .collect()
}

/// `mcp …` processes only.
fn mcp_argvs(h: &Harness) -> Vec<String> {
    argvs(h).into_iter().filter(|a| a.first().is_some_and(|x| x == "mcp")).map(|a| a.join(" ")).collect()
}

fn files_with(h: &Harness, needle: &str) -> Vec<String> {
    common::walk(h.tmp.path())
        .into_iter()
        .filter(|f| String::from_utf8_lossy(&std::fs::read(f).unwrap_or_default()).contains(needle))
        .map(|f| f.display().to_string())
        .collect()
}

/// Accept: no secret on a command line, in a log or in a file. What ran is what was shown.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_secret_travels_on_stdin_only_and_stays_in_no_file_or_log() {
    let logs = log_capture();
    let h = Harness::new(Options::default()).await;
    let p = h.signed_in_profile().await;
    let before = argvs(&h).len();
    let d = local(LibraryScope::User, vec![field("WEATHER_API_KEY", SECRET)]);
    let plan = h.adapter.ext_mcp_plan(&p, &ExtFolder::Account, &d).unwrap();
    assert_eq!(argvs(&h).len(), before, "showing a plan starts no process");
    assert_eq!(plan.commands.len(), 1);
    assert_eq!(plan.commands[0].args, ["mcp", "add-json", "weather", "-", "--scope", "user"]);
    let shown = serde_json::to_string(&plan).unwrap();
    assert!(!shown.contains(SECRET) && shown.contains(MASK), "{shown}");
    assert!(plan.notes.iter().any(|n| n == "downloads") && plan.blocked.is_none() && !plan.own_setup);
    let done = h.adapter.ext_mcp_add(&click(), &p, &ExtFolder::Account, &d, false, false).await.unwrap();
    assert!(done.ok && done.state == "added", "{done:?}");
    assert_eq!(mcp_argvs(&h), ["mcp add-json weather - --scope user"], "exactly the command that was shown");
    let run = h.log_events("mcp_add").pop().unwrap();
    assert_eq!((run["stdin"].as_bool(), run["outcome"].as_str()), (Some(true), Some("added")));
    assert!(run["cwd"].as_str().unwrap().to_lowercase().ends_with(r"\extensions"), "the account's own folder: {run}");
    // A header and a pre-registered OAuth client.
    let oauth = McpOauth {
        client_id: Some("client-1".into()),
        callback_port: Some(8085),
        client_secret: Some(CLIENT_SECRET.into()),
    };
    let d = remote(LibraryScope::User, vec![field("Authorization", &format!("Bearer {TOKEN}"))], Some(oauth));
    let (plan, done) = add(&h.adapter, &p, &ExtFolder::Account, &d).await.unwrap();
    assert!(done.ok, "{done:?}");
    assert_eq!(plan.child_env, ["MCP_CLIENT_SECRET"]);
    assert_eq!(plan.commands[0].args.last().unwrap(), "--client-secret");
    let run = h.log_events("mcp_add").pop().unwrap();
    assert_eq!((run["client_secret"].as_bool(), run["client_secret_flag"].as_bool()), (Some(true), Some(true)));
    // Only that one child got the variable.
    let with_secret = h
        .log_events("start")
        .iter()
        .filter(|l| l["env_names"].as_array().is_some_and(|n| n.iter().any(|x| x == "MCP_CLIENT_SECRET")))
        .count();
    assert_eq!(with_secret, 1);
    for secret in [SECRET, TOKEN, CLIENT_SECRET] {
        assert!(!argvs(&h).iter().flatten().any(|a| a.contains(secret)), "on a command line: {secret}");
        assert!(files_with(&h, secret).is_empty(), "in a file: {:?}", files_with(&h, secret));
        assert!(!logs.text().contains(secret), "in Monolith's logs: {secret}");
    }
    assert!(logs.text().contains("mcp server add"), "the log capture saw the run");
    // The CLI repeats the whole configuration in an error: none of it comes back.
    let noisy = h.with_options(Options::default().knob("FAKE_CLAUDE_MCP_ADD", "echo"));
    let d = local(LibraryScope::User, vec![field("WEATHER_API_KEY", SECRET)]);
    let (_, done) = add(&noisy, &p, &ExtFolder::Account, &d).await.unwrap();
    assert!(!done.ok && done.state == "failed", "{done:?}");
    assert!(!done.message.contains(SECRET) && done.message.contains(MASK), "{}", done.message);
    assert!(!logs.text().contains(SECRET) && files_with(&h, SECRET).is_empty());
}

/// Only the plan that was shown runs, for that account, once.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn only_the_plan_that_was_shown_runs() {
    let h = Harness::new(Options::default()).await;
    let p = h.signed_in_profile().await;
    let d = local(LibraryScope::User, vec![field("A", SECRET)]);
    let run = |d: McpDraft| {
        let (a, p) = (Arc::clone(&h.adapter), p.clone());
        async move { a.ext_mcp_add(&click(), &p, &ExtFolder::Account, &d, false, false).await }
    };
    assert_eq!(run(d.clone()).await.unwrap_err().code(), "planNotShown", "nothing was shown");
    // Another value, argument, name or scope than the shown one.
    for other in [
        local(LibraryScope::User, vec![field("A", "another-value")]),
        local(LibraryScope::User, vec![]),
        McpDraft { name: "other".into(), ..d.clone() },
    ] {
        h.adapter.ext_mcp_plan(&p, &ExtFolder::Account, &d).unwrap();
        assert_eq!(run(other).await.unwrap_err().code(), "planNotShown");
    }
    // A removal's plan does not stand for an add.
    h.adapter.ext_mcp_remove_plan(&p, &ExtFolder::Account, &removal("weather", LibraryScope::User, true)).unwrap();
    assert_eq!(run(d.clone()).await.unwrap_err().code(), "planNotShown");
    assert!(mcp_argvs(&h).is_empty(), "nothing ran");
    h.adapter.ext_mcp_plan(&p, &ExtFolder::Account, &d).unwrap();
    assert!(run(d.clone()).await.unwrap().ok);
    assert_eq!(run(d).await.unwrap_err().code(), "planNotShown", "used once");
    // The removal's own: another choice of sign-out than shown.
    h.adapter.ext_mcp_remove_plan(&p, &ExtFolder::Account, &removal("weather", LibraryScope::User, true)).unwrap();
    let e = h
        .adapter
        .ext_mcp_remove(&click(), &p, &ExtFolder::Account, &removal("weather", LibraryScope::User, false), false, false)
        .await
        .unwrap_err();
    assert_eq!(e.code(), "planNotShown");
    assert_eq!(mcp_argvs(&h).len(), 1);
}

/// Accept: project scope refuses literal secrets; a `${VAR}` reference is written as it is.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_shared_project_server_takes_references_only() {
    let h = Harness::new(Options::default()).await;
    let p = h.signed_in_profile().await;
    let folder = trusted(&h);
    for d in [
        local(LibraryScope::Project, vec![field("API_KEY", SECRET)]),
        // Declared harmless, named like a secret.
        local(LibraryScope::Project, vec![McpField { name: "API_KEY".into(), value: "x".into(), secret: false }]),
        remote(LibraryScope::Project, vec![field("Authorization", &format!("Bearer {TOKEN}"))], None),
    ] {
        assert_eq!(h.adapter.ext_mcp_plan(&p, &folder, &d).unwrap_err().code(), "literalSecret", "{d:?}");
        let e = h.adapter.ext_mcp_add(&click(), &p, &folder, &d, true, true).await.unwrap_err();
        assert_eq!(e.code(), "literalSecret", "{d:?}");
    }
    assert!(mcp_argvs(&h).is_empty() && !h.project.path.join(".mcp.json").exists());
    let d = local(LibraryScope::Project, vec![field("API_KEY", "${WEATHER_KEY}")]);
    let plan = h.adapter.ext_mcp_plan(&p, &folder, &d).unwrap();
    assert!(plan.notes.iter().any(|n| n == "trustAgain") && plan.writes == ["mcpJson"], "{plan:?}");
    assert!(plan.stdin.as_ref().unwrap().contains("${WEATHER_KEY}"), "a reference is shown as it is");
    // Sharing is its own choice.
    let e = h.adapter.ext_mcp_add(&click(), &p, &folder, &d, false, false).await.unwrap_err();
    assert_eq!(e.code(), "shareRequired");
    assert!(mcp_argvs(&h).is_empty());
    assert!(h.adapter.ext_mcp_add(&click(), &p, &folder, &d, true, false).await.unwrap().ok);
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(h.project.path.join(".mcp.json")).unwrap()).unwrap();
    assert_eq!(doc["mcpServers"]["weather"]["env"]["API_KEY"], "${WEATHER_KEY}");
    // The folder changed, so its trust no longer matches: nothing more runs in it.
    let e = h.adapter.ext_mcp_remove_plan(&p, &folder, &removal("weather", LibraryScope::Project, false)).unwrap();
    assert!(e.notes.iter().any(|n| n == "trustAgain"));
    let e = h
        .adapter
        .ext_mcp_remove(&click(), &p, &folder, &removal("weather", LibraryScope::Project, false), true, false)
        .await
        .unwrap_err();
    assert_eq!(e.code(), "trustRequired");
    // The name is taken in the project: the next plan says so.
    let again = trusted(&h);
    let d = local(LibraryScope::Local, vec![]);
    assert_eq!(h.adapter.ext_mcp_plan(&p, &again, &d).unwrap().clashes, ["project"]);
    let (_, done) = remove(&h.adapter, &p, &again, &removal("weather", LibraryScope::Project, false)).await.unwrap();
    assert!(done.ok, "{done:?}");
}

/// Accept: reserved names refused, before anything runs.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn reserved_names_are_refused_before_anything_runs() {
    let h = Harness::new(Options::default()).await;
    let p = h.signed_in_profile().await;
    for name in ["workspace", "computer-use", "Claude_Preview", "monolith-browser", "claude_ai_Slack"] {
        let d = McpDraft { name: name.into(), ..local(LibraryScope::User, vec![]) };
        assert_eq!(h.adapter.ext_mcp_plan(&p, &ExtFolder::Account, &d).unwrap_err().code(), "reservedName", "{name}");
        let e = h.adapter.ext_mcp_add(&click(), &p, &ExtFolder::Account, &d, false, true).await.unwrap_err();
        assert_eq!(e.code(), "reservedName", "{name}");
    }
    assert!(mcp_argvs(&h).is_empty());
}

/// Accept: a server blocked by a policy fixture cannot be added, confirmed or not.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_server_the_policy_blocks_cannot_be_added() {
    let h = Harness::new(Options::default()).await;
    let p = h.signed_in_profile().await;
    let settings = h.managed_dir().join("managed-settings.json");
    let mcp = h.managed_dir().join("managed-mcp.json");
    let allow = r#"{ "allowedMcpServers": [{ "serverUrl": "https://mcp.docs.example.invalid/*" }, { "serverCommand": ["npx", "-y", "@example/other@1.0.0"] }] }"#;
    let deny = r#"{ "deniedMcpServers": [{ "serverUrl": "https://mcp.docs.example.invalid/*" }, { "serverName": "weather" }] }"#;
    let weather = local(LibraryScope::User, vec![]);
    let docs = remote(LibraryScope::User, vec![], None);
    for (file, text, d, want) in [
        (&settings, allow, &weather, Some("notAllowed")),
        (&settings, allow, &docs, None),
        (&settings, deny, &weather, Some("denied")),
        (&settings, deny, &docs, Some("denied")),
        (&settings, r#"{ "strictPluginOnlyCustomization": ["mcp"] }"#, &docs, Some("pluginsOnly")),
        (&mcp, r#"{ "mcpServers": {} }"#, &docs, Some("exclusive")),
        (&mcp, r#"{ "mcpServers": {} }"#, &weather, Some("exclusive")),
    ] {
        std::fs::write(file, text).unwrap();
        let plan = h.adapter.ext_mcp_plan(&p, &ExtFolder::Account, d).unwrap();
        assert_eq!(plan.blocked.as_ref().map(|b| b.code.as_str()), want, "{text}");
        let run = h.adapter.ext_mcp_add(&click(), &p, &ExtFolder::Account, d, true, true).await;
        match want {
            Some(_) => assert_eq!(run.unwrap_err().code(), "policyLocked", "{text}"),
            None => assert!(run.unwrap().ok),
        }
        std::fs::remove_file(file).unwrap();
    }
    assert_eq!(mcp_argvs(&h).len(), 1, "only the allowed server ran: {:?}", mcp_argvs(&h));
    // A server the organization provides is not removed here; the user's own still is.
    std::fs::write(
        &settings,
        r#"{ "managedMcpServers": { "corp": { "type": "http", "url": "https://corp.invalid" } }, "deniedMcpServers": [{ "serverName": "team-docs" }] }"#,
    )
    .unwrap();
    let corp = removal("corp", LibraryScope::User, false);
    assert_eq!(h.adapter.ext_mcp_remove_plan(&p, &ExtFolder::Account, &corp).unwrap().blocked.unwrap().code, "managed");
    let e = h.adapter.ext_mcp_remove(&click(), &p, &ExtFolder::Account, &corp, false, true).await.unwrap_err();
    assert_eq!(e.code(), "policyLocked");
    let (_, done) =
        remove(&h.adapter, &p, &ExtFolder::Account, &removal("team-docs", LibraryScope::User, false)).await.unwrap();
    assert!(done.ok, "removing is never blocked by a denylist: {done:?}");
}

/// The default login asks once more; a project scope needs the project and its trust.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_default_login_and_the_project_guard_every_change() {
    let h = Harness::new(Options::default()).await;
    let p = h.signed_in_profile().await;
    let mut default = p.clone();
    default.id = monolith_core::ProfileId::new("default");
    default.home_dir = None;
    let d = local(LibraryScope::User, vec![]);
    let r = removal("weather", LibraryScope::User, false);
    assert!(h.adapter.ext_mcp_plan(&default, &ExtFolder::Account, &d).unwrap().own_setup);
    let e = h.adapter.ext_mcp_add(&click(), &default, &ExtFolder::Account, &d, false, false).await.unwrap_err();
    assert_eq!(e.code(), "ownSetupConfirm");
    assert!(h.adapter.ext_mcp_remove_plan(&default, &ExtFolder::Account, &r).unwrap().own_setup);
    let e = h.adapter.ext_mcp_remove(&click(), &default, &ExtFolder::Account, &r, false, false).await.unwrap_err();
    assert_eq!(e.code(), "ownSetupConfirm");
    assert!(mcp_argvs(&h).is_empty());
    h.adapter.ext_mcp_plan(&default, &ExtFolder::Account, &d).unwrap();
    assert!(h.adapter.ext_mcp_add(&click(), &default, &ExtFolder::Account, &d, false, true).await.unwrap().ok);
    let last = h.log_events("start").pop().unwrap();
    assert!(last["env"].get("CLAUDE_CONFIG_DIR").is_none(), "the user's own setup: {last}");
    // Local and project scopes.
    let d = local(LibraryScope::Local, vec![]);
    assert_eq!(h.adapter.ext_mcp_plan(&p, &ExtFolder::Account, &d).unwrap_err().code(), "needsProject");
    let before = mcp_argvs(&h).len();
    for fp in [None, Some("stale".to_string())] {
        let folder = ExtFolder::Project { folder: h.project.path.clone(), trusted_fingerprint: fp };
        h.adapter.ext_mcp_plan(&p, &folder, &d).unwrap();
        let e = h.adapter.ext_mcp_add(&click(), &p, &folder, &d, false, false).await.unwrap_err();
        assert_eq!(e.code(), "trustRequired");
    }
    assert_eq!(mcp_argvs(&h).len(), before, "an untrusted folder starts nothing");
    let (plan, done) = add(&h.adapter, &p, &trusted(&h), &d).await.unwrap();
    assert!(done.ok && plan.folder == "project" && plan.writes == ["claudeJson"], "{plan:?}");
    let run = h.log_events("mcp_add").pop().unwrap();
    assert!(run["cwd"].as_str().unwrap().to_lowercase().ends_with("project"), "{run}");
    assert_eq!(run["scope"], "local");
}

/// Accept ("removal runs logout first"): sign out, then remove; a failed sign-out stops.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_removal_signs_out_first_and_a_failed_sign_out_stops_it() {
    let h = Harness::new(Options::default()).await;
    let p = h.signed_in_profile().await;
    let docs = remote(LibraryScope::User, vec![], None);
    assert!(add(&h.adapter, &p, &ExtFolder::Account, &docs).await.unwrap().1.ok);
    // Signed in: the CLI keeps the token (here a marker), Monolith sees none.
    let login = h.adapter.mcp_login_process(&p, "team-docs", &McpLoginFolder::Profile).unwrap();
    let code = tokio::task::spawn_blocking(move || login.wait(None)).await.unwrap();
    assert_eq!(code, Some(0));
    let marker = p.home_dir.clone().unwrap().join("fake-mcp-auth").join("team-docs");
    assert!(marker.is_file());
    let r = removal("team-docs", LibraryScope::User, true);
    // The server's revocation fails: nothing is removed, and the user decides.
    let failing = h.with_options(Options::default().knob("FAKE_CLAUDE_MCP_LOGOUT_EXIT", "1"));
    let (plan, done) = remove(&failing, &p, &ExtFolder::Account, &r).await.unwrap();
    assert_eq!(
        plan.commands.iter().map(|c| c.args.join(" ")).collect::<Vec<_>>(),
        ["mcp logout team-docs", "mcp remove team-docs --scope user"]
    );
    assert_eq!(plan.writes, ["claudeJson", "credentials"]);
    assert!(!done.ok && done.state == "signOutFailed" && done.signed_out == Some(false), "{done:?}");
    assert!(marker.is_file() && h.log_events("mcp_remove").is_empty());
    // It works: both commands, in this order.
    let before = mcp_argvs(&h).len();
    let (_, done) = remove(&h.adapter, &p, &ExtFolder::Account, &r).await.unwrap();
    assert!(done.ok && done.signed_out == Some(true), "{done:?}");
    assert_eq!(mcp_argvs(&h)[before..], ["mcp logout team-docs", "mcp remove team-docs --scope user"]);
    assert!(!marker.exists());
    // Without the sign-out: one command. A server that is not there, and one that is not the
    // user's.
    let (plan, done) =
        remove(&h.adapter, &p, &ExtFolder::Account, &removal("team-docs", LibraryScope::User, false)).await.unwrap();
    assert!(!done.ok && done.state == "notFound" && plan.commands.len() == 1, "{done:?}");
    for name in ["plugin:issue-kit:tracker", "claude.ai Calendar"] {
        let e = h
            .adapter
            .ext_mcp_remove_plan(&p, &ExtFolder::Account, &removal(name, LibraryScope::User, false))
            .unwrap_err();
        assert_eq!(e.code(), "notRemovable");
    }
}

/// Failures the CLI reports with exit 0, and the ones with their own words.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_server_that_was_not_saved_is_not_a_success() {
    let h = Harness::new(Options::default()).await;
    let p = h.signed_in_profile().await;
    let d = local(LibraryScope::User, vec![]);
    for (knob, want) in [("not-saved", "notSaved"), ("unconfirmed", "unconfirmed"), ("blocked", "blocked")] {
        let a = h.with_options(Options::default().knob("FAKE_CLAUDE_MCP_ADD", knob));
        let (_, done) = add(&a, &p, &ExtFolder::Account, &d).await.unwrap();
        assert!(!done.ok && done.state == want, "{knob}: {done:?}");
    }
    assert!(add(&h.adapter, &p, &ExtFolder::Account, &d).await.unwrap().1.ok);
    let (_, again) = add(&h.adapter, &p, &ExtFolder::Account, &d).await.unwrap();
    assert!(!again.ok && again.state == "exists", "{again:?}");
    let a = h.with_options(Options::default().knob("FAKE_CLAUDE_MCP_REMOVE", "not-removed"));
    let (_, done) = remove(&a, &p, &ExtFolder::Account, &removal("weather", LibraryScope::User, false)).await.unwrap();
    assert!(!done.ok && done.state == "notSaved", "{done:?}");
    // Never an option Monolith does not pass.
    for argv in argvs(&h) {
        assert!(!argv.iter().any(|a| extcli::FORBIDDEN_ARGS.contains(&a.as_str())), "{argv:?}");
    }
}

/// The added server is in the account's next start: needs a sign-in, and connects after it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_added_server_is_known_to_the_next_start() {
    let h =
        Harness::new(Options::default().knob("FAKE_CLAUDE_MCP", "none").knob("FAKE_CLAUDE_MCP_CONNECT_MS", "0")).await;
    let p = h.signed_in_profile().await;
    let docs = remote(LibraryScope::User, vec![], None);
    assert!(add(&h.adapter, &p, &ExtFolder::Account, &docs).await.unwrap().1.ok);
    let status = async |h: &Harness| -> Vec<(String, String)> {
        let view = ViewOpen::visible("library_mcp_probe");
        let probe = h.adapter.ext_probe(&click(), &view, &p, &ExtFolder::Account).await.unwrap();
        let text = |s: &Value, k: &str| s[k].as_str().unwrap_or("").to_string();
        probe.servers.iter().map(|s| (text(s, "name"), text(s, "status"))).collect()
    };
    assert_eq!(status(&h).await, [("team-docs".to_string(), "needs-auth".to_string())]);
    let login = h.adapter.mcp_login_process(&p, "team-docs", &McpLoginFolder::Profile).unwrap();
    assert_eq!(tokio::task::spawn_blocking(move || login.wait(None)).await.unwrap(), Some(0));
    assert_eq!(status(&h).await, [("team-docs".to_string(), "connected".to_string())]);
    assert!(
        remove(&h.adapter, &p, &ExtFolder::Account, &removal("team-docs", LibraryScope::User, true))
            .await
            .unwrap()
            .1
            .ok
    );
    assert!(status(&h).await.is_empty());
}

// --- log capture -----------------------------------------------------------------------

#[derive(Clone, Default)]
struct Logs(Arc<std::sync::Mutex<Vec<u8>>>);

impl Logs {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.0.lock().unwrap()).into_owned()
    }
}

impl std::io::Write for Logs {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(b);
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Every TRACE line of this test binary (one subscriber for the process).
fn log_capture() -> Logs {
    static LOGS: std::sync::OnceLock<Logs> = std::sync::OnceLock::new();
    LOGS.get_or_init(|| {
        let logs = Logs::default();
        let sink = logs.clone();
        let _ = tracing_subscriber::fmt()
            .with_max_level(tracing::Level::TRACE)
            .with_ansi(false)
            .with_writer(move || sink.clone())
            .try_init();
        logs
    })
    .clone()
}
