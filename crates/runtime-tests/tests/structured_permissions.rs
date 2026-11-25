//! W3-07 end to end against fake-claude: the Permissions view's `list_permission_rules`
//! (decision D1 (a), ADR 0009: on open only, a 1 s floor) counted on the fake's stdin; the
//! rules with their sources, a session grant from the user's own card answer, the managed
//! read-only rows, the skipped settings files and the withheld cut; no request writes a rule
//! (roadmap L2).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::{ChatSession, ViewOpen};
use monolith_core::{EventKind, InteractionAnswer, PermissionRules, RuleBehavior, RuleEditability, SessionHandle};

/// The control subtypes fake-claude received on stdin, in order.
fn control_subtypes(h: &Harness) -> Vec<String> {
    h.log_events("stdin")
        .into_iter()
        .filter(|l| l["type"] == "control_request")
        .map(|l| l["subtype"].as_str().unwrap_or("").to_string())
        .collect()
}

fn count(h: &Harness, subtype: &str) -> usize {
    control_subtypes(h).iter().filter(|s| *s == subtype).count()
}

fn view() -> ViewOpen {
    ViewOpen::visible("session_permission_rules")
}

/// Past the read-only floor of `list_permission_rules` (1 s, `ControlSubtype::min_interval`).
async fn past_the_floor() {
    tokio::time::sleep(std::time::Duration::from_millis(1_100)).await;
}

/// A started chat that has run one turn.
async fn chat_after_a_turn(h: &Harness) -> (ChatSession, Recorder) {
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    (chat, rec)
}

async fn rules_now(chat: &ChatSession) -> PermissionRules {
    chat.permission_rules(&view()).await.unwrap().expect("a ready process answers")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_view_lists_the_rules_with_their_sources_and_the_users_session_grant() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;

    // The user allows a Bash call for this chat (a session grant, the user's own click).
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let always = opened.payload["request"]["options"]
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["kind"] == "allowAlways" || o["kind"] == "allowSession")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let answer = InteractionAnswer { destination: Some("session".into()), ..pick(&always) };
    chat.answer(request_id(&opened), answer).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    assert_eq!(count(&h, "list_permission_rules"), 0, "nothing before a view opened");

    // The view opens: one list_permission_rules.
    let r = rules_now(&chat).await;
    assert_eq!(count(&h, "list_permission_rules"), 1);
    let grant = r.rules.iter().find(|x| x.rule == "Bash(echo fake-claude)").expect("the session grant is listed");
    assert_eq!(grant.behavior, RuleBehavior::Allow);
    assert_eq!(grant.source, "session");
    assert_eq!(grant.editability, RuleEditability::Session);
    // Monolith's own restriction-only rules: in the generated --settings (flag settings,
    // read-only) and on the command line (`--disallowedTools`, this session).
    assert!(r.rules.iter().any(|x| x.behavior == RuleBehavior::Deny && x.source == "flagSettings"));
    assert!(r.rules.iter().any(|x| x.behavior == RuleBehavior::Deny && x.source == "cliArg"));
    assert!(r.rules.iter().filter(|x| x.source == "flagSettings").all(|x| x.editability == RuleEditability::Readonly));
    assert!(!r.managed_only && !r.withheld && !r.truncated && r.errors.is_empty());
    assert!(r.original_cwd.is_some());
    // Reading changed nothing: no settings request, no other write.
    let subtypes = control_subtypes(&h);
    let read = |s: &str| s == "list_permission_rules" || LAUNCH_REQUESTS.contains(&s);
    assert!(subtypes.iter().all(|s| read(s)), "{subtypes:?}");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_composer_alone_writes_no_list_permission_rules_across_five_turns() {
    let h = Harness::new(Options::default()).await;
    let (chat, mut rec) = chat_after_a_turn(&h).await;
    for i in 0..4 {
        let from = rec.mark();
        chat.send(text(&format!("turn {i}"))).await.unwrap();
        rec.next_kind(from, EventKind::TurnCompleted).await;
    }
    rec.wait_from(0, "idle", |e| state(e, "idle")).await;
    let subtypes = control_subtypes(&h);
    assert_eq!(count(&h, "list_permission_rules"), 0, "{subtypes:?}");
    // The launch's initialize and its reads, nothing else.
    let mut subtypes = subtypes;
    subtypes.sort();
    assert_eq!(subtypes, LAUNCH_REQUESTS);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_open_view_reads_once_and_a_call_within_the_floor_writes_nothing() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    // No process yet: nothing is asked.
    let (idle, _idle_rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    assert!(idle.permission_rules(&view()).await.unwrap().is_none());
    assert_eq!(count(&h, "list_permission_rules"), 0);

    let (chat, mut rec) = chat_after_a_turn(&h).await;
    rules_now(&chat).await;
    // An impatient view calling again at once: refused before a write.
    for _ in 0..5 {
        let e = chat.permission_rules(&view()).await.unwrap_err();
        assert_eq!(error_code(&e), Some("tooSoon"), "{e}");
    }
    assert_eq!(count(&h, "list_permission_rules"), 1);
    // A second open (or the Refresh click) a second later reads again.
    past_the_floor().await;
    rules_now(&chat).await;
    assert_eq!(count(&h, "list_permission_rules"), 2);
    // After Stop nothing is asked.
    stop_and_check(&h, &chat, &mut rec).await;
    assert!(chat.permission_rules(&view()).await.unwrap().is_none());
    assert_eq!(count(&h, "list_permission_rules"), 2);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn managed_only_skipped_files_and_the_withheld_cut_come_through() {
    let h =
        Harness::new(Options::default().knob("FAKE_CLAUDE_PERMISSION_RULES", "managed,errors,withheld,hidden,many"))
            .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let r = rules_now(&chat).await;
    assert!(r.managed_only);
    assert!(r.withheld);
    assert!(r.truncated, "600 rules are more than the cap");
    assert_eq!(r.rules.len(), monolith_adapter_claude::stream::permissions::MAX_RULES);
    assert!(r.workspace_directories.is_empty() && r.original_cwd.is_none(), "withheld folders");
    let policy: Vec<_> = r.rules.iter().filter(|x| x.source == "policySettings").collect();
    assert_eq!(policy.len(), 2);
    assert!(policy.iter().all(|x| x.editability == RuleEditability::Readonly));
    assert_eq!(r.errors.len(), 1);
    assert_eq!(r.errors[0].path, "permissions.allow");
    assert!(r.errors[0].file.as_deref().is_some_and(|f| f.ends_with("settings.json")));
    // A rule's hidden character stays for the UI to show as a token.
    assert!(r.rules.iter().any(|x| x.rule.contains('\u{202e}')));
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_cli_s_error_reply_is_a_refusal_the_view_can_show() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_PERMISSION_RULES", "refuse")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    let e = chat.permission_rules(&view()).await.unwrap_err();
    assert_eq!(error_code(&e), Some("controlRequestRefused"), "{e}");
    let refused = rec.wait_from(from, "refusal", |e| is_other(e, "controlRequestRefused")).await;
    assert_eq!(refused.payload["subtype"], "list_permission_rules");
    assert_eq!(refused.payload["reason"], "cliError");
    assert_eq!(count(&h, "list_permission_rules"), 1);
    stop_and_check(&h, &chat, &mut rec).await;
}
