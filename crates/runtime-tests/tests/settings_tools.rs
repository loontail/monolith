//! Settings, Tools against fake-claude (docs/design/redesign/context-tools.md 8, CT-4): a switch writes
//! exactly its key, and the CLI follows it at the next launch (the fake layers the settings files as
//! the real CLI does, `FAKE_CLAUDE_SETTINGS_LAYERS`).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use monolith_adapter_claude::settings_edit::{Known, SettingsFile, SettingsOp};
use monolith_adapter_claude::structured::UserAction;
use monolith_adapter_claude::tools::{self, Input, Target};
use monolith_core::{EventKind, Profile, ToolGroup};
use serde_json::Value;

fn click() -> UserAction {
    UserAction::clicked("tools_set")
}

/// What the launch's init named: its MCP servers and its skills.
async fn launched(h: &Harness, profile: &Profile) -> (Vec<String>, Vec<String>) {
    let (chat, mut rec) = h.started_chat(profile).await;
    // The CLI's init comes with the first message.
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    let init = rec.seen.iter().find(|e| e.kind == EventKind::VendorSessionStarted).unwrap().clone();
    let names = |key: &str, field: Option<&str>| -> Vec<String> {
        let rows = init.payload[key].as_array().cloned().unwrap_or_default();
        rows.iter()
            .filter_map(|r| match field {
                Some(f) => r[f].as_str().map(str::to_string),
                None => r.as_str().map(str::to_string),
            })
            .collect()
    };
    let out = (names("mcpServers", Some("name")), names("skills", None));
    stop_and_check(h, &chat, &mut rec).await;
    out
}

/// The rows Tools lists of the account and the harness's project.
fn rows(h: &Harness, profile: &Profile) -> tools::Listed {
    let config = profile.home_dir.clone().unwrap();
    let projects = [monolith_adapter_claude::rules::ProjectFolder {
        id: h.project.id.clone(),
        name: h.project.name.clone(),
        path: h.project.path.clone(),
    }];
    tools::list(&Input {
        config_dir: Some(&config),
        projects: &projects,
        policy: &h.adapter.config().policy,
        plugins_locked: false,
        known: &[],
        checked_at: None,
        parked: &[],
    })
}

/// Turns a row's switch through the settings writer, as `tools_set` does.
async fn switch(h: &Harness, profile: &Profile, name: &str, on: bool) {
    let listed = rows(h, profile);
    let row = listed.view.rows.iter().find(|r| r.name == name).unwrap();
    let target = &listed.targets[&row.id];
    let (place, op) = tools::switch_op(target, on).unwrap();
    let file = match place {
        monolith_core::SettingsPlace::User => SettingsFile::account(profile.home_dir.clone().unwrap()),
        _ => SettingsFile::local(h.project.path.clone()),
    };
    let etag = row.etag.clone().unwrap();
    h.adapter.settings_apply(&click(), profile, file, Known::Etag(&etag), op, false).await.unwrap();
    assert!(matches!(target, Target::Server { .. } | Target::Skill { .. }));
}

/// Accept: a `.mcp.json` server and a skill switched off are gone at the next launch, and back after
/// on; each switch wrote its own key and nothing else.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_switch_is_followed_at_the_next_launch() {
    let h = Harness::new(
        Options::default()
            .knob("FAKE_CLAUDE_SETTINGS_LAYERS", "1")
            .knob("FAKE_CLAUDE_EXTENSIONS", "rich")
            .knob("FAKE_CLAUDE_MCP_CONNECT_MS", "0"),
    )
    .await;
    std::fs::write(h.project.path.join(".mcp.json"), r#"{ "mcpServers": { "issue-tracker": { "command": "node" } } }"#)
        .unwrap();
    let profile = h.signed_in_profile().await;
    std::fs::create_dir_all(profile.home_dir.clone().unwrap().join("skills").join("triage")).unwrap();
    std::fs::write(profile.home_dir.clone().unwrap().join("skills").join("triage").join("SKILL.md"), "x").unwrap();
    let (servers, skills) = launched(&h, &profile).await;
    assert!(servers.contains(&"issue-tracker".to_string()), "{servers:?}");
    assert!(skills.contains(&"triage".to_string()), "{skills:?}");
    let listed = rows(&h, &profile);
    assert!(listed.view.rows.iter().any(|r| r.group == ToolGroup::Server && r.name == "issue-tracker" && r.on));

    switch(&h, &profile, "issue-tracker", false).await;
    switch(&h, &profile, "triage", false).await;
    let local: Value = serde_json::from_str(
        &std::fs::read_to_string(h.project.path.join(".claude").join("settings.local.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(local, serde_json::json!({ "disabledMcpjsonServers": ["issue-tracker"] }));
    let account: Value = serde_json::from_str(
        &std::fs::read_to_string(profile.home_dir.clone().unwrap().join("settings.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(account["skillOverrides"], serde_json::json!({ "triage": "off" }));
    let (servers, skills) = launched(&h, &profile).await;
    assert!(!servers.contains(&"issue-tracker".to_string()), "{servers:?}");
    assert!(!skills.contains(&"triage".to_string()), "{skills:?}");

    switch(&h, &profile, "issue-tracker", true).await;
    switch(&h, &profile, "triage", true).await;
    let (servers, skills) = launched(&h, &profile).await;
    assert!(servers.contains(&"issue-tracker".to_string()) && skills.contains(&"triage".to_string()));
}

/// Accept: a hook taken out of its file runs no more at the next launch, and runs again once it is
/// back; the file is then as it was.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_hook_out_of_its_file_does_not_run() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_SETTINGS_LAYERS", "1")).await;
    let profile = h.signed_in_profile().await;
    let file = profile.home_dir.clone().unwrap().join("settings.json");
    let text = "{\n  \"hooks\": {\n    \"SessionStart\": [\n      { \"hooks\": [{ \"type\": \"command\", \"command\": \"cmd\", \"args\": [\"/c\", \"exit\", \"0\"] }] }\n    ]\n  }\n}\n";
    std::fs::write(&file, text).unwrap();
    let ran = |h: &Harness| h.log_events("hook").iter().filter(|l| l["hook_event"] == "SessionStart").count();
    let before = ran(&h);
    launched(&h, &profile).await;
    let once = ran(&h);
    assert!(once > before, "the hook ran: {:?}", h.log_events("hook"));
    let listed = rows(&h, &profile);
    let row = listed.view.rows.iter().find(|r| r.group == ToolGroup::Hook).unwrap();
    let Target::Hook { hook, .. } = &listed.targets[&row.id] else { panic!() };
    let settings = SettingsFile::account(profile.home_dir.clone().unwrap());
    let taken = SettingsOp::TakeHook { hook: hook.clone() };
    let etag = row.etag.clone().unwrap();
    let done =
        h.adapter.settings_apply(&click(), &profile, settings.clone(), Known::Etag(&etag), taken, false).await.unwrap();
    launched(&h, &profile).await;
    assert_eq!(ran(&h), once, "out of its file, it does not run");
    let back = done.undo.unwrap();
    h.adapter.settings_apply(&click(), &profile, settings, Known::Now, back, false).await.unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), text);
    launched(&h, &profile).await;
    assert!(ran(&h) > once, "back in its file, it runs again");
}
