//! What a chat launch refuses and what it never passes on: the identity check, the version
//! gate, the conversation lock and the per-account cap, the Appendix B environment, resume
//! targets, and a bridge without a token (brief §5.3, §5.7, §9.3, Appendix B).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::Arc;
use std::time::Duration;

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::{ClaudeAdapter, error_code};
use monolith_adapter_claude::structured::{ChatRequest, ChatSession, UserAction};
use monolith_core::{CoreError, EventKind, Profile, Session, SessionHandle, Timestamp, VendorSessionRef};

/// Opens `session` as a trusted chat of `adapter` (no process yet).
fn open(h: &Harness, adapter: &Arc<ClaudeAdapter>, profile: &Profile, session: Session) -> ChatSession {
    adapter
        .open_chat(ChatRequest {
            start: h.start_request(profile, session),
            trusted_fingerprint: Some(h.trusted()),
            resume: false,
            ultracode: false,
            add_dirs: vec![],
            bypass_opt_in: false,
            extensions: Default::default(),
            probe: false,
        })
        .unwrap()
}

fn code(e: &CoreError) -> &str {
    error_code(e).unwrap_or_default()
}

/// Only utility commands ran: no chat process was started.
fn nothing_started(h: &Harness) -> bool {
    h.log_events("start").iter().all(|l| l["argv"][0] == "auth" || l["argv"][0] == "--version")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_wrong_sign_in_method_refuses_to_start() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let api_key = h.with_options(Options::default().knob("FAKE_CLAUDE_AUTH", "api_key"));
    let session = h.session(&profile);
    let id = session.id.clone();
    let err = open(&h, &api_key, &profile, session).launch().await.unwrap_err();
    assert_eq!(code(&err), "identityMismatch", "{err}");
    assert!(err.to_string().contains("api_key"));
    assert!(!h.paths.session_runtime(&id).exists(), "the runtime folder is removed");
    assert!(!h.hub.has_session(&id), "the token is revoked");
    assert_eq!(api_key.locks().running(&profile.id), 0);
    assert!(nothing_started(&h));

    let signed_out = h.with_options(Options::default().knob("FAKE_CLAUDE_AUTH", "none"));
    let err = open(&h, &signed_out, &profile, h.session(&profile)).launch().await.unwrap_err();
    assert_eq!(code(&err), "notSignedIn", "{err}");

    let mut unpinned = profile.clone();
    unpinned.identity_pin = None;
    let err = open(&h, &h.adapter, &unpinned, h.session(&unpinned)).launch().await.unwrap_err();
    assert_eq!(code(&err), "notSignedIn");
    assert!(nothing_started(&h));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_cli_below_the_gate_refuses_to_start() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_VERSION", "2.1.329")).await;
    let mut profile = h.adapter.new_profile("Old", "#abc", Timestamp(1)).unwrap();
    let ok = h.with_options(Options::default());
    profile.identity_pin = ok.check_sign_in(&profile).await.unwrap().pin;
    let err = open(&h, &h.adapter, &profile, h.session(&profile)).launch().await.unwrap_err();
    assert_eq!(code(&err), "belowGate", "{err}");
    assert!(err.to_string().contains("2.1.329"));
    assert!(nothing_started(&h));
    let status = h.adapter.cli_status().await;
    assert!(!status.meets_gate);
    assert!(status.override_active);
    assert_eq!(status.installation.candidates[0].version.as_deref(), Some("2.1.329"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn one_process_per_conversation_and_the_profile_cap() {
    let h = Harness::new(Options { cap: 1, ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (first, mut rec) = h.started_chat(&profile).await;
    let busy = open(&h, &h.adapter, &profile, h.session(&profile)).launch().await.unwrap_err();
    assert_eq!(code(&busy), "profileBusy");

    // A second adapter has its own lock table: there, a conversation that runs is refused.
    let wide = h.with_options(Options { cap: 4, ..Options::default() });
    let running = h.session(&profile);
    let vendor = running.vendor_sessions.clone();
    let second = open(&h, &wide, &profile, running);
    let mut rec2 = Recorder::of(&second);
    second.launch().await.unwrap();
    chat_idle(&mut rec2).await;
    let mut same = h.session(&profile);
    same.vendor_sessions = vendor;
    let err = open(&h, &wide, &profile, same).launch().await.unwrap_err();
    assert_eq!(code(&err), "conversationOpen");
    assert_eq!(wide.locks().running(&profile.id), 1, "the refused launch holds nothing");
    second.stop().await.unwrap();
    stop_and_check(&h, &first, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_poisoned_parent_environment_never_reaches_the_cli() {
    let poison: Vec<(String, String)> = [
        ("CLAUDECODE", "1"),
        ("CLAUDE_CODE_ENTRYPOINT", "cli"),
        ("CLAUDE_CODE_CHILD_SESSION", "1"),
        ("CLAUDE_CODE_SESSION_ID", "parent"),
        ("ANTHROPIC_API_KEY", "sk-ant-api03-poison"),
        ("ANTHROPIC_BASE_URL", "http://127.0.0.1:9"),
        ("CLAUDE_CODE_OAUTH_TOKEN", "sk-ant-oat01-poison"),
        ("CLAUDE_CODE_USE_BEDROCK", "1"),
        ("VSCODE_PID", "1"),
        ("TERM_PROGRAM", "vscode"),
        ("OTEL_LOG_USER_PROMPTS", "1"),
        ("WT_SESSION", "x"),
        ("MONOLITH_BRIDGE_TOKEN", "stale"),
        ("MONOLITH_BRIDGE_PORT", "1"),
        ("DISABLE_AUTOUPDATER", "1"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
    .collect();
    let h = Harness::new(Options { extra_env: poison.clone(), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let starts = h.log_events("start");
    assert!(starts.len() >= 2, "auth status and the chat ran");
    for line in &starts {
        let names: Vec<String> = serde_json::from_value(line["env_names"].clone()).unwrap();
        for (bad, _) in &poison {
            if bad == "MONOLITH_BRIDGE_TOKEN" || bad == "TERM_PROGRAM" {
                continue;
            }
            assert!(!names.iter().any(|n| n.eq_ignore_ascii_case(bad)), "{bad} reached {:?}", line["argv"]);
        }
        assert_eq!(line["env"]["TERM_PROGRAM"], "Monolith");
        if line["argv"][0] != "--version" {
            assert_eq!(
                line["env"]["CLAUDE_CONFIG_DIR"].as_str().map(str::to_lowercase),
                profile.home_dir.as_ref().map(|d| d.display().to_string().to_lowercase())
            );
        }
        assert!(!names.iter().any(|n| n.starts_with("OTEL_")), "no OTEL variable");
    }
    // The chat carries the fresh bridge token, never the stale one (the fake logs no value
    // for it): the bridge takes the hook request of an MCP elicitation.
    let from = rec.mark();
    chat.send(text("elicit")).await.unwrap();
    let opened = rec.next_kind(from, monolith_core::EventKind::InteractionOpened).await;
    assert_eq!(opened.payload["request"]["payload"]["hookEvent"], "Elicitation");
    chat.answer(request_id(&opened), pick("decline")).await.unwrap();
    rec.next_kind(from, monolith_core::EventKind::TurnCompleted).await;
    // Without the token the bridge answers nothing.
    let port = h.hub.port();
    let answered = tokio::task::spawn_blocking(move || post(port, "/hooks/Elicitation", None, "{}")).await.unwrap();
    assert_eq!(answered, 404);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// Review finding 1: Resume runs only the conversation Monolith assigned or one whose
/// transcript exists in the profile's own projects folder; never an id or a path from
/// elsewhere, never a UNC, device or foreign path.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn resume_runs_only_assigned_or_verified_conversations() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let other = h.adapter.new_profile("Other", "#abc", Timestamp(1)).unwrap();
    let mut session = h.session(&profile);
    let assigned = session.vendor_sessions[0].vendor_session_id.clone();
    let forged = monolith_adapter_claude::adapter::new_vendor_session_id();
    session.vendor_sessions.push(VendorSessionRef {
        vendor_session_id: forged.clone(),
        transcript_path: Some(format!(r"\\attacker\share\{forged}.jsonl").into()),
        started_at: Timestamp(2),
        profile_id: None,
    });
    assert_eq!(h.adapter.resume_target(&session, &profile).as_deref(), Some(assigned.as_str()));
    assert_eq!(h.adapter.check_resume_target(&forged, &session, &profile).unwrap_err().code(), "refused");

    let own_projects = profile.home_dir.clone().unwrap().join("projects").join("C--proj");
    std::fs::create_dir_all(&own_projects).unwrap();
    let foreign_projects = other.home_dir.clone().unwrap().join("projects").join("C--proj");
    std::fs::create_dir_all(&foreign_projects).unwrap();
    std::fs::write(foreign_projects.join(format!("{forged}.jsonl")), b"{}\n").unwrap();
    let loose = h.tmp.path().join(format!("{forged}.jsonl"));
    std::fs::write(&loose, b"{}\n").unwrap();
    for bad in [
        format!(r"\\attacker\share\projects\C--proj\{forged}.jsonl"),
        format!(r"\\?\{}", own_projects.join(format!("{forged}.jsonl")).display()),
        format!(r"\\.\{}", own_projects.join(format!("{forged}.jsonl")).display()),
        foreign_projects.join(format!("{forged}.jsonl")).display().to_string(),
        loose.display().to_string(),
        own_projects.join(format!("{forged}.jsonl")).display().to_string(), // missing
        "--dangerously-skip-permissions".into(),
    ] {
        let err = h.adapter.check_resume_target(&bad, &session, &profile).unwrap_err();
        assert!(matches!(err.code(), "invalid" | "refused"), "{bad}: {err}");
    }

    // With a transcript in the profile's own projects folder (as after `/clear`) the id
    // becomes resumable; a path never is, not even that transcript's.
    let own = own_projects.join(format!("{forged}.jsonl"));
    std::fs::write(&own, b"{}\n").unwrap();
    assert_eq!(h.adapter.resume_target(&session, &profile).as_deref(), Some(forged.as_str()));
    let (target, key) = h.adapter.check_resume_target(&forged, &session, &profile).unwrap();
    assert_eq!((target, key), (forged.clone(), forged.clone()));
    let path = h.adapter.check_resume_target(&own.display().to_string(), &session, &profile).unwrap_err();
    assert_eq!(path.code(), "invalid", "{path}");
}

/// Start in the Context panel (`wake`, context-tools.md 6.7): the launch of a send without the
/// message. The launch's own reads follow, nothing else is written, a second Start on a running
/// chat starts nothing, and the idle ceiling ends the process like any other.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn wake_starts_the_chat_without_a_message() {
    let h = Harness::new(Options { chat_idle_exit: Some(Duration::from_millis(2_500)), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    assert!(!chat.is_running());
    let by = UserAction::clicked("session_wake");
    chat.wake(&by).await.unwrap();
    assert!(chat.is_running(), "ready when it returns");
    rec.wait("started", |e| e.kind == EventKind::ProcessStarted).await;
    rec.wait("settings", |e| is_other(e, "settingsReported")).await;
    rec.wait("usage", |e| e.kind == EventKind::ContextUsageReported).await;
    rec.wait("servers", |e| e.kind == EventKind::McpStatusChanged).await;
    let stdin = h.log_events("stdin");
    assert!(stdin.iter().all(|l| l["type"] != "user"), "no user line: {stdin:?}");
    assert_eq!(h.chat_starts().len(), 1);

    // Start again while it runs: nothing new.
    chat.wake(&by).await.unwrap();
    assert_eq!(h.chat_starts().len(), 1);

    // Quiet reads are no activity: the idle ceiling ends it.
    let exit = rec.wait("the idle exit", |e| e.kind == EventKind::ProcessExited).await;
    assert_eq!(exit.payload["idleExit"], true, "{}", exit.payload);
    assert!(!chat.is_running());
    assert!(h.log_events("stdin").iter().all(|l| l["type"] != "user"));

    // A later Start is a new process.
    chat.wake(&by).await.unwrap();
    assert!(chat.is_running());
    assert_eq!(h.chat_starts().len(), 2);
    stop_and_check(&h, &chat, &mut rec).await;
}

/// A refused Start says why, as a send's launch would, and starts nothing.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refused_wake_says_why() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let signed_out = h.with_options(Options::default().knob("FAKE_CLAUDE_AUTH", "none"));
    let chat = open(&h, &signed_out, &profile, h.session(&profile));
    let err = chat.wake(&UserAction::clicked("session_wake")).await.unwrap_err();
    assert_eq!(code(&err), "notSignedIn", "{err}");
    assert!(!chat.is_running());
    assert!(nothing_started(&h));
    assert_eq!(signed_out.locks().running(&profile.id), 0, "the refused Start holds nothing");
}
