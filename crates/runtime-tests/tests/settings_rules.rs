//! The settings writer end to end against fake-claude (ADR 0032): a rule taken out of a settings
//! file is gone for the chat that runs, at its next call, and is there again after the undo; the
//! folder's trust stands, and nothing is written to the chat.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use monolith_adapter_claude::settings_edit::{Known, SettingsFile, SettingsOp};
use monolith_adapter_claude::structured::{ChatSession, UserAction};
use monolith_core::{EventKind, RuleBehavior, SessionHandle};

const RULES: &str =
    "{\n  \"permissions\": {\n    \"allow\": [\n      \"Bash(echo fake-claude)\",\n      \"WebFetch\"\n    ]\n  }\n}\n";

/// Asks for the Bash call and says whether a card opened for it; the card is denied.
async fn asked(chat: &ChatSession, rec: &mut Recorder) -> bool {
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    let first = rec
        .wait_from(from, "a card or the end of the turn", |e| {
            matches!(e.kind, EventKind::InteractionOpened | EventKind::TurnCompleted)
        })
        .await;
    let card = first.kind == EventKind::InteractionOpened;
    if card {
        chat.answer(request_id(&first), pick("deny")).await.unwrap();
        rec.next_kind(from, EventKind::TurnCompleted).await;
    }
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    card
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_running_chat_follows_a_rule_that_is_removed_and_put_back() {
    for account in [false, true] {
        let h = Harness::new(Options::default().knob("FAKE_CLAUDE_SETTINGS_RULES", "1")).await;
        let profile = h.signed_in_profile().await;
        let file = if account {
            h.adapter.account_settings(&profile).unwrap()
        } else {
            SettingsFile::local(h.project.path.clone())
        };
        std::fs::create_dir_all(file.path().parent().unwrap()).unwrap();
        std::fs::write(file.path(), RULES).unwrap();
        let (chat, mut rec) = h.started_chat(&profile).await;
        assert!(!asked(&chat, &mut rec).await, "the rule allows it");

        let trusted = h.trusted();
        let etag = file.read().unwrap().etag;
        let raw = "Bash(echo fake-claude)".to_string();
        let op = SettingsOp::RemoveRule { list: RuleBehavior::Allow, index: 0, raw };
        let by = UserAction::clicked("test");
        let done = h.adapter.settings_apply(&by, &profile, file.clone(), Known::Etag(&etag), op, false).await.unwrap();
        assert!(asked(&chat, &mut rec).await, "nothing allows it any more");
        assert_eq!(h.trusted(), trusted, "the folder is not asked about again");

        let undo = done.undo.unwrap();
        h.adapter.settings_apply(&by, &profile, file.clone(), Known::Now, undo, false).await.unwrap();
        assert_eq!(std::fs::read_to_string(file.path()).unwrap(), RULES, "byte for byte");
        assert!(!asked(&chat, &mut rec).await, "the rule allows it again");
        let mut asked_of_it: Vec<String> = h
            .log_events("stdin")
            .into_iter()
            .filter(|l| l["type"] == "control_request")
            .map(|l| l["subtype"].as_str().unwrap_or("").to_string())
            .collect();
        // The launch's own reads go out together, in no fixed order (ADR 0009, CT-1 amendment).
        asked_of_it[1..].sort();
        assert_eq!(
            asked_of_it,
            ["initialize", "get_context_usage", "get_settings", "mcp_status"],
            "one launch, and nothing but its own"
        );
        stop_and_check(&h, &chat, &mut rec).await;
    }
}
