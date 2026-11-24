//! Managed policy at chat launches (roadmap W2-12, docs/design/policy.md), with
//! fake-claude on the structured transport and a temporary managed-settings folder (never
//! `C:\Program Files`, never the registry): the policy is read again before every launch,
//! Auto falls back to Manual under `disableAutoMode`, cards offer no rule-saving options
//! under `allowManagedPermissionRulesOnly`, and a CLI outside a managed version range
//! starts no chat. Values never reach events.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use dardanus_adapter_claude::adapter::error_code;
use dardanus_core::{EventKind, SessionHandle};

fn managed(h: &Harness, text: &str) {
    std::fs::write(h.managed_dir().join("managed-settings.json"), text).unwrap();
}

fn keys(e: &dardanus_core::Event) -> Vec<(String, String, String)> {
    e.payload["keys"]
        .as_array()
        .unwrap()
        .iter()
        .map(|k| {
            (
                k["key"].as_str().unwrap().to_string(),
                k["source"]["kind"].as_str().unwrap().to_string(),
                k["effect"].as_str().unwrap().to_string(),
            )
        })
        .collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_policy_is_read_again_before_every_launch() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, Some("auto"), Some(h.trusted()));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    assert_eq!(argv_after(&h.chat_starts()[0], "--permission-mode").as_deref(), Some("auto"));
    assert!(!rec.seen.iter().any(|e| e.kind == EventKind::PolicyViewChanged), "no policy: nothing to say");

    // The organization turns Auto and rule saving off; the process ends after this turn.
    managed(&h, r#"{ "disableAutoMode": "disable", "allowManagedPermissionRulesOnly": true }"#);
    let from = rec.mark();
    chat.send(text("say bye")).await.unwrap();
    rec.next_kind(from, EventKind::ProcessExited).await;
    rec.wait_from(from, "exited", |e| state(e, "exited")).await;

    // The next message resumes: the launch reads the policy again and degrades.
    let from = rec.mark();
    chat.send(text("are you back")).await.unwrap();
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["permissionMode"], "default");
    let view = rec.next_kind(from, EventKind::PolicyViewChanged).await;
    assert_eq!(
        keys(&view),
        vec![
            ("disableAutoMode".into(), "managedFile".into(), "autoUnavailable".into()),
            ("allowManagedPermissionRulesOnly".into(), "managedFile".into(), "noRememberRules".into()),
        ]
    );
    assert_eq!(view.payload["profileId"], profile.id.as_str());
    assert_eq!(view.payload["projectId"], h.project.id.as_str());
    assert!(!view.payload.to_string().contains("\"disable\""), "no value in the event: {}", view.payload);
    let warn = rec
        .wait_from(from, "the Auto warning", |e| e.kind == EventKind::Warning && e.payload["code"] == "autoOffByPolicy")
        .await;
    assert!(warn.payload["message"].as_str().unwrap().contains("Manual"));
    assert_eq!(argv_after(&h.chat_starts()[1], "--permission-mode").as_deref(), Some("default"));
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat_idle(&mut rec).await;

    // Under managed-only rules a card offers no rule-saving ("always") option.
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let ids: Vec<&str> =
        opened.payload["request"]["options"].as_array().unwrap().iter().map(|o| o["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["allow-once", "deny"]);
    chat.answer(request_id(&opened), pick("allow-once")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat_idle(&mut rec).await;
    stop_and_check(&h, &chat, &mut rec).await;

    // The policy goes away: the next launch says so once.
    std::fs::remove_file(h.managed_dir().join("managed-settings.json")).unwrap();
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    let view = rec.next_kind(from, EventKind::PolicyViewChanged).await;
    assert!(keys(&view).is_empty());
    rec.next_kind(from, EventKind::TurnCompleted).await;
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_cli_outside_the_managed_version_range_starts_no_chat() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    // A ceiling below Dardanus's version gate: no installed CLI can run.
    managed(&h, r#"{ "requiredMaximumVersion": "2.1.200" }"#);
    let (chat, _rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    let err = chat.launch().await.unwrap_err();
    assert_eq!(error_code(&err), Some("policyVersionBlocked"), "{err}");
    assert!(err.to_string().contains("requiredMaximumVersion"), "{err}");
    assert!(!err.to_string().contains("2.1.200"), "no value in the refusal: {err}");
    assert!(h.chat_starts().is_empty(), "nothing was spawned");
    assert_eq!(h.adapter.locks().running(chat.profile_id()), 0);
    chat.close().await;
}
