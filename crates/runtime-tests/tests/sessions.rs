//! Session runtime end to end: start, hooks over the real bridge and relay, the input
//! gate, cards answered from the test, hand-back, interrupt, stop and cleanup, resume,
//! locks, refusals (identity, version gate), the Appendix B environment, and the trust
//! screen that Monolith never answers (brief §11 Phase 2 accept list).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::time::Duration;

use common::*;
use monolith_adapter_claude::console::ConptyPreference;
use monolith_core::{EventKind, InteractionAnswer, SendOutcome, SessionHandle, UserInput};
use serde_json::Value;

fn typed(t: &str) -> UserInput {
    UserInput::Typed(t.to_string())
}

fn pick(id: &str) -> InteractionAnswer {
    InteractionAnswer {
        option_id: Some(id.into()),
        form_values: None,
        message: None,
        destination: None,
        interrupt: false,
    }
}

/// Stops the session and checks the exit cleanup.
async fn stop_and_check(h: &Harness, s: &monolith_adapter_claude::ClaudeSession, rec: &mut Recorder) {
    let id = session_id(s);
    let runtime = h.paths.session_runtime(&id);
    s.stop().await.unwrap();
    let exit = rec.wait_kind(EventKind::ProcessExited).await;
    assert_eq!(exit.payload["stopRequested"], true);
    assert_eq!(exit.payload["exitCode"], 0, "the fake exits 0 on Ctrl+C twice at the prompt");
    assert_eq!(exit.payload["runtimeRemoved"], true);
    assert!(s.has_exited());
    assert!(!runtime.exists(), "runtime folder removed");
    assert!(!h.hub.has_session(&id), "bridge route and tokens gone");
    assert_eq!(h.adapter.locks().running(s.profile_id()), 0, "locks released");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn start_maps_hooks_from_the_real_bridge_and_stop_cleans_up() {
    // The bundled ConPTY is preferred but missing: the inbox one hosts the session, with a warning.
    let missing = std::env::temp_dir().join("monolith-no-conpty-here").join("conpty.dll");
    let h = Harness::new(Options { conpty: ConptyPreference::Bundled(missing), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    let started = rec.wait_kind(EventKind::ProcessStarted).await;
    assert_eq!(started.payload["bundledConpty"], false);
    rec.wait("ConPTY fallback warning", |e| e.kind == EventKind::Warning && e.payload["code"] == "inboxConpty").await;
    ready(&mut rec).await;
    assert!(s.live_channels().hooks);

    // While it runs: the runtime folder holds no token, and the bridge refuses a request
    // without one.
    let runtime = h.paths.session_runtime(&session_id(&s));
    let files = walk(&runtime);
    assert!(files.iter().any(|f| f.ends_with("settings.json")));
    for f in &files {
        let text = String::from_utf8_lossy(&std::fs::read(f).unwrap()).into_owned();
        assert!(!has_token_shape(&text), "{} holds a token-shaped value", f.display());
    }
    let port = h.hub.port();
    let code = tokio::task::spawn_blocking(move || post(port, "/hooks/Stop", None, "{}")).await.unwrap();
    assert_eq!(code, 404);

    assert_eq!(s.send_input(typed("hello tool")).await.unwrap(), SendOutcome::Sent);
    let prompt = rec.wait_kind(EventKind::UserPrompt).await;
    assert_eq!(prompt.payload["prompt"], "hello tool");
    rec.wait("inputDelivered", |e| is_other(e, "inputDelivered")).await;
    let pre = rec.wait_kind(EventKind::ToolCallStarted).await;
    assert_eq!(pre.payload["toolName"], "Bash");
    rec.wait_kind(EventKind::ToolCallFinished).await;
    rec.wait_kind(EventKind::AgentText).await;
    let stop = rec.wait_kind(EventKind::TurnCompleted).await;
    assert!(stop.payload["lastAssistantMessage"].is_string());
    assert!(rec.wait_output("fake-claude").await, "terminal output reaches the output stream");

    stop_and_check(&h, &s, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_permission_card_allowed_from_the_test_runs_the_tool() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    ready(&mut rec).await;
    assert_eq!(s.send_input(typed("perm please")).await.unwrap(), SendOutcome::Sent);
    let opened = rec.wait_kind(EventKind::InteractionOpened).await;
    let request = &opened.payload["request"];
    assert_eq!(request["kind"]["type"], "permission");
    assert_eq!(request["payload"]["toolName"], "Bash");
    assert!(request["options"].as_array().unwrap().iter().any(|o| o["id"] == "allow-once"));
    let id: monolith_core::RequestId = serde_json::from_value(request["id"].clone()).unwrap();
    assert_eq!(s.open_interactions().len(), 1);
    // The gate holds input-box text while the card is open.
    assert_eq!(s.send_input(typed("more")).await.unwrap(), SendOutcome::Held("decisionOpen".into()));

    s.answer(id.clone(), pick("allow-once")).await.unwrap();
    let answered = rec.wait_kind(EventKind::InteractionAnswered).await;
    assert_eq!(answered.payload["handedBack"], false);
    rec.wait_kind(EventKind::ToolCallFinished).await;
    rec.wait_kind(EventKind::TurnCompleted).await;
    assert!(s.answer(id, pick("allow-once")).await.is_err(), "a card is answerable once");
    stop_and_check(&h, &s, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_denied_card_never_runs_the_tool() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    ready(&mut rec).await;
    s.send_input(typed("perm please")).await.unwrap();
    let opened = rec.wait_kind(EventKind::InteractionOpened).await;
    let id: monolith_core::RequestId = serde_json::from_value(opened.payload["request"]["id"].clone()).unwrap();
    let mut deny = pick("deny");
    deny.message = Some("not now".into());
    s.answer(id, deny).await.unwrap();
    rec.wait_kind(EventKind::TurnCompleted).await;
    assert_eq!(rec.count(&EventKind::ToolCallFinished), 0);
    stop_and_check(&h, &s, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn answer_in_terminal_hands_back_and_the_user_answers_there() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    ready(&mut rec).await;
    s.send_input(typed("perm please")).await.unwrap();
    let opened = rec.wait_kind(EventKind::InteractionOpened).await;
    let id: monolith_core::RequestId = serde_json::from_value(opened.payload["request"]["id"].clone()).unwrap();
    s.answer(id, InteractionAnswer::hand_back()).await.unwrap();
    let answered = rec.wait_kind(EventKind::InteractionAnswered).await;
    assert_eq!(answered.payload["handedBack"], true);
    // The TUI's own dialog is up: the gate stays closed and nothing was answered for the user.
    assert_eq!(s.send_input(typed("x")).await.unwrap(), SendOutcome::Held("answeredInTerminal".into()));
    assert!(rec.wait_output("Allow? 1 yes").await);
    tokio::time::sleep(Duration::from_millis(300)).await;
    rec.drain().await;
    assert_eq!(rec.count(&EventKind::ToolCallFinished), 0, "no answer without the user");
    // The user presses 1 in the terminal pane.
    let pty = s.pty().unwrap();
    tokio::task::spawn_blocking(move || pty.0.write_user_bytes(b"1")).await.unwrap().unwrap();
    rec.wait_kind(EventKind::ToolCallFinished).await;
    rec.wait_kind(EventKind::TurnCompleted).await;
    stop_and_check(&h, &s, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn interrupt_sends_one_esc_while_a_turn_runs() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_STEP_MS", "400")).await;
    let profile = h.signed_in_profile().await;
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    ready(&mut rec).await;
    // Interrupt is refused while no turn runs.
    assert!(s.interrupt().await.is_err());
    s.send_input(typed("tool please")).await.unwrap();
    rec.wait_kind(EventKind::UserPrompt).await;
    // Working: the keep-draft policy (queue_while_working off) writes nothing.
    assert_eq!(s.send_input(typed("later")).await.unwrap(), SendOutcome::Queued);
    s.interrupt().await.unwrap();
    let again = s.interrupt().await.unwrap_err().to_string();
    assert!(again.contains("interruptSent"), "{again}");
    assert!(h.wait_log("turn_interrupted", 1).await, "the fake saw the Esc");
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(h.log_events("turn_start").len(), 1, "the queued text was not written");
    s.terminate().await.unwrap();
    let exit = rec.wait_kind(EventKind::ProcessExited).await;
    assert_eq!(exit.payload["runtimeRemoved"], true);
    assert!(!h.hub.has_session(&session_id(&s)));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn with_the_queue_policy_text_sent_while_working_is_queued_by_the_cli() {
    let h =
        Harness::new(Options { queue_while_working: true, ..Options::default() }.knob("FAKE_CLAUDE_STEP_MS", "300"))
            .await;
    let profile = h.signed_in_profile().await;
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    ready(&mut rec).await;
    s.send_input(typed("tool please")).await.unwrap();
    rec.wait_kind(EventKind::UserPrompt).await;
    assert_eq!(s.send_input(typed("second")).await.unwrap(), SendOutcome::Queued);
    assert!(h.wait_log("turn_start", 2).await, "the CLI ran the queued message after the turn");
    rec.wait("second prompt", |e| e.kind == EventKind::UserPrompt && e.payload["prompt"] == "second").await;
    stop_and_check(&h, &s, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn resume_continues_the_same_conversation() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let session = h.session(&profile);
    let vendor = session.vendor_sessions[0].vendor_session_id.clone();
    let (s, mut rec) = h.launch_with(&h.adapter, &profile, session.clone(), None).await.unwrap();
    ready(&mut rec).await;
    let start = rec.seen.iter().find(|e| e.kind == EventKind::VendorSessionStarted).unwrap().clone();
    assert_eq!(start.payload["vendorSessionId"], vendor.as_str());
    assert_eq!(start.payload["source"], "startup");
    stop_and_check(&h, &s, &mut rec).await;

    let (s, mut rec) = h.launch_with(&h.adapter, &profile, session, Some(vendor.clone())).await.unwrap();
    let started = rec.wait_kind(EventKind::ProcessStarted).await;
    assert_eq!(started.payload["resumed"], true);
    let again = rec.wait("SessionStart", |e| e.kind == EventKind::VendorSessionStarted).await;
    assert_eq!(again.payload["source"], "resume");
    assert_eq!(again.payload["vendorSessionId"], vendor.as_str());
    let argv = h.log_events("start").last().unwrap()["argv"].clone();
    let argv: Vec<String> = serde_json::from_value(argv).unwrap();
    assert!(argv.windows(2).any(|w| w[0] == "--resume" && w[1] == vendor), "{argv:?}");
    assert!(argv.iter().any(|a| a == "--plugin-dir") && argv.iter().any(|a| a == "--settings"));
    stop_and_check(&h, &s, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn one_process_per_conversation_and_the_profile_cap() {
    let h = Harness::new(Options { cap: 1, ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let session = h.session(&profile);
    let (s, mut rec) = h.launch_with(&h.adapter, &profile, session.clone(), None).await.unwrap();
    ready(&mut rec).await;
    let busy = h.launch(&profile).await.unwrap_err();
    assert_eq!(busy.code(), "profileBusy");

    // A second adapter has its own lock table: there, resuming a conversation that runs is refused.
    let wide = h.with_options(Options { cap: 4, ..Options::default() });
    let (s2, mut rec2) = h.launch_with(&wide, &profile, h.session(&profile), None).await.unwrap();
    ready(&mut rec2).await;
    let vendor = rec2.seen.iter().find(|e| e.kind == EventKind::ProcessStarted).unwrap().payload["vendorSessionId"]
        .as_str()
        .unwrap()
        .to_string();
    let open = h.launch_with(&wide, &profile, h.session(&profile), Some(vendor)).await.unwrap_err();
    assert_eq!(open.code(), "conversationOpen");
    assert_eq!(wide.locks().running(&profile.id), 1, "the refused launch holds nothing");
    s2.stop().await.unwrap();
    rec2.wait_kind(EventKind::ProcessExited).await;
    stop_and_check(&h, &s, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_wrong_sign_in_method_refuses_to_start() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let api_key = h.with_options(Options::default().knob("FAKE_CLAUDE_AUTH", "api_key"));
    let session = h.session(&profile);
    let id = session.id.clone();
    let err = h.launch_with(&api_key, &profile, session, None).await.unwrap_err();
    assert_eq!(err.code(), "identityMismatch", "{err}");
    assert!(err.to_string().contains("api_key"));
    assert!(!h.paths.session_runtime(&id).exists(), "the runtime folder is removed");
    assert!(!h.hub.has_session(&id), "the tokens are revoked");
    assert_eq!(api_key.locks().running(&profile.id), 0);
    assert!(h.log_events("turn_start").is_empty());
    // Only `auth status` ran; the TUI never started.
    assert!(h.log_events("start").iter().all(|l| l["argv"][0] == "auth" || l["argv"][0] == "--version"));

    let signed_out = h.with_options(Options::default().knob("FAKE_CLAUDE_AUTH", "none"));
    let err = h.launch_with(&signed_out, &profile, h.session(&profile), None).await.unwrap_err();
    assert_eq!(err.code(), "notSignedIn", "{err}");

    let mut unpinned = profile.clone();
    unpinned.identity_pin = None;
    let err = h.launch_with(&h.adapter, &unpinned, h.session(&unpinned), None).await.unwrap_err();
    assert_eq!(err.code(), "notSignedIn");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_cli_below_the_gate_refuses_to_start() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_VERSION", "2.1.329")).await;
    let mut profile = h.adapter.new_profile("Old", "#abc", monolith_core::Timestamp(1)).unwrap();
    let ok = h.with_options(Options::default());
    profile.identity_pin = ok.check_sign_in(&profile).await.unwrap().pin;
    let err = h.launch(&profile).await.unwrap_err();
    assert_eq!(err.code(), "belowGate", "{err}");
    assert!(err.to_string().contains("2.1.329"));
    let status = h.adapter.cli_status().await;
    assert!(!status.meets_gate);
    assert!(status.override_active);
    assert_eq!(status.installation.candidates[0].version.as_deref(), Some("2.1.329"));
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
        ("DISABLE_AUTOUPDATER", "1"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
    .collect();
    let h = Harness::new(Options { extra_env: poison.clone(), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    ready(&mut rec).await;
    let starts = h.log_events("start");
    assert!(starts.len() >= 2, "auth status and the TUI ran");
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
        assert!(!names.iter().any(|n| n.starts_with("OTEL_")), "no OTEL variable without the policy check");
    }
    // The TUI run carries the fresh bridge token, never the stale one (the fake logs no
    // values for it, so check that the hooks were accepted).
    assert!(s.live_channels().hooks);
    stop_and_check(&h, &s, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_trust_screen_holds_input_and_is_never_answered_for_the_user() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_TRUST", "ask")).await;
    let profile = h.signed_in_profile().await;
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    rec.wait_kind(EventKind::ProcessStarted).await;
    assert!(rec.wait_output("Do you trust the files in this folder?").await);
    assert_eq!(s.send_input(typed("hello")).await.unwrap(), SendOutcome::Held("notStarted".into()));
    tokio::time::sleep(Duration::from_millis(500)).await;
    rec.drain().await;
    assert_eq!(rec.count(&EventKind::VendorSessionStarted), 0, "Monolith answered nothing");
    // The user trusts the folder in the terminal pane.
    let pty = s.pty().unwrap();
    tokio::task::spawn_blocking(move || pty.0.write_user_bytes(b"1")).await.unwrap().unwrap();
    ready(&mut rec).await;
    stop_and_check(&h, &s, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn bundled_conpty_reports_terminal_status() {
    let Some(dll) = cached_conpty() else {
        println!(
            "SKIP bundled_conpty_reports_terminal_status: no verified ConPTY cache (run scripts/fetch-conpty.ps1)"
        );
        return;
    };
    let h = Harness::new(Options { conpty: ConptyPreference::Bundled(dll), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    let started = rec.wait_kind(EventKind::ProcessStarted).await;
    assert_eq!(started.payload["bundledConpty"], true);
    ready(&mut rec).await;
    rec.wait("OSC 7501", |e| is_other(e, "terminalStatus")).await;
    assert!(s.live_channels().osc7501);
    s.send_input(typed("hello")).await.unwrap();
    rec.wait("working", |e| is_other(e, "terminalStatus") && e.payload["state"] == "working").await;
    rec.wait_kind(EventKind::TurnCompleted).await;
    stop_and_check(&h, &s, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn with_terminal_status_an_interrupted_turn_reopens_the_gate() {
    let Some(dll) = cached_conpty() else {
        println!("SKIP with_terminal_status_an_interrupted_turn_reopens_the_gate: no verified ConPTY cache");
        return;
    };
    let h = Harness::new(
        Options { conpty: ConptyPreference::Bundled(dll), ..Options::default() }.knob("FAKE_CLAUDE_STEP_MS", "400"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    ready(&mut rec).await;
    s.send_input(typed("tool please")).await.unwrap();
    rec.wait_kind(EventKind::UserPrompt).await;
    s.interrupt().await.unwrap();
    assert!(h.wait_log("turn_interrupted", 1).await);
    // No Stop hook fires on Esc; OSC 7501 idle ends the turn, and the box sends again.
    let deadline = std::time::Instant::now() + TIMEOUT;
    loop {
        if s.gate_decision() == monolith_adapter_claude::gate::GateDecision::Send {
            break;
        }
        assert!(std::time::Instant::now() < deadline, "the gate did not reopen: {:?}", s.gate_decision());
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(s.send_input(typed("again")).await.unwrap(), SendOutcome::Sent);
    rec.wait("second prompt", |e| e.kind == EventKind::UserPrompt && e.payload["prompt"] == "again").await;
    stop_and_check(&h, &s, &mut rec).await;
}

fn cached_conpty() -> Option<std::path::PathBuf> {
    let root = std::env::var_os("MONOLITH_CONPTY_CACHE").map(std::path::PathBuf::from).or_else(|| {
        std::env::var_os("LOCALAPPDATA")
            .map(|l| std::path::PathBuf::from(l).join("Monolith-dev").join("cache").join("conpty"))
    })?;
    let dll = root.join("1.25.261109001").join("conpty.dll");
    monolith_adapter_claude::console::bundled_files_present(&dll).then_some(dll)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn fork_into_is_not_implemented_yet() {
    use monolith_core::AgentAdapter;
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let shared = monolith_adapter_claude::SharedAdapter(std::sync::Arc::clone(&h.adapter));
    let req = monolith_core::ForkSession {
        start: h.start_request(&profile, h.session(&profile)),
        source_transcript: h.tmp.path().join("x.jsonl"),
    };
    let err = shared.fork_into(req).await.err().unwrap();
    assert!(matches!(err, monolith_core::CoreError::Unsupported(_)));
    assert!(shared.list_sessions(&profile).await.unwrap().is_empty());
    let inst = shared.detect().await.unwrap();
    assert!(inst.selected.is_some());
    let _: Value = serde_json::to_value(shared.provider()).unwrap();
}

/// Review finding 1: Resume runs only the conversation Monolith assigned or one whose
/// transcript exists in the profile's own projects folder; never an id or a path that a
/// (forged) SessionStart reported, never a UNC, device or foreign path.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn resume_runs_only_assigned_or_verified_conversations() {
    use monolith_core::{Timestamp, VendorSessionRef};
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let other = h.adapter.new_profile("Other", "#abc", Timestamp(1)).unwrap();
    let mut session = h.session(&profile);
    let assigned = session.vendor_sessions[0].vendor_session_id.clone();
    let forged = monolith_adapter_claude::adapter::new_vendor_session_id();
    session.vendor_sessions.push(VendorSessionRef {
        vendor_session_id: forged.clone(),
        transcript_path: Some(format!(r"\attacker\share\{forged}.jsonl").into()),
        started_at: Timestamp(2),
    });
    assert_eq!(h.adapter.resume_target(&session, &profile).as_deref(), Some(assigned.as_str()));
    let err = h.launch_with(&h.adapter, &profile, session.clone(), Some(forged.clone())).await.unwrap_err();
    assert_eq!(err.code(), "refused", "{err}");

    let own_projects = profile.home_dir.clone().unwrap().join("projects").join("C--proj");
    std::fs::create_dir_all(&own_projects).unwrap();
    let foreign_projects = other.home_dir.clone().unwrap().join("projects").join("C--proj");
    std::fs::create_dir_all(&foreign_projects).unwrap();
    std::fs::write(foreign_projects.join(format!("{forged}.jsonl")), b"{}\n").unwrap();
    let loose = h.tmp.path().join(format!("{forged}.jsonl"));
    std::fs::write(&loose, b"{}\n").unwrap();
    for bad in [
        format!(r"\attacker\share\projects\C--proj\{forged}.jsonl"),
        format!(r"\?\{}", own_projects.join(format!("{forged}.jsonl")).display()),
        format!(r"\.\{}", own_projects.join(format!("{forged}.jsonl")).display()),
        foreign_projects.join(format!("{forged}.jsonl")).display().to_string(),
        loose.display().to_string(),
        own_projects.join(format!("{forged}.jsonl")).display().to_string(), // missing
        "--dangerously-skip-permissions".into(),
    ] {
        let err = h.launch_with(&h.adapter, &profile, session.clone(), Some(bad.clone())).await.unwrap_err();
        assert!(matches!(err.code(), "invalid" | "refused"), "{bad}: {err}");
    }
    assert!(
        h.log_events("start").iter().all(|l| l["argv"][0] == "auth" || l["argv"][0] == "--version"),
        "nothing was launched for a refused target"
    );

    // With a transcript in the profile's own projects folder (as after /clear in the TUI)
    // the id becomes resumable, and so does the transcript path.
    let own = own_projects.join(format!("{forged}.jsonl"));
    std::fs::write(&own, b"{}\n").unwrap();
    assert_eq!(h.adapter.resume_target(&session, &profile).as_deref(), Some(forged.as_str()));
    let (target, key) = h.adapter.check_resume_target(&own.display().to_string(), &session, &profile).unwrap();
    assert_eq!((target, key), (own.display().to_string(), forged.clone()));
}

/// `/clear` in the TUI: the new conversation id and its transcript path pass the checks
/// and become the resume target once the CLI wrote the transcript.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_cleared_conversation_is_reported_checked_and_resumable() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let mut session = h.session(&profile);
    let assigned = session.vendor_sessions[0].vendor_session_id.clone();
    let (s, mut rec) = h.launch_with(&h.adapter, &profile, session.clone(), None).await.unwrap();
    ready(&mut rec).await;
    let first = rec.seen.iter().find(|e| e.kind == EventKind::VendorSessionStarted).unwrap().clone();
    assert_eq!(first.payload["assigned"], true);
    let pty = s.pty().unwrap();
    tokio::task::spawn_blocking(move || pty.0.write_user_bytes(b"/clear\r")).await.unwrap().unwrap();
    let cleared =
        rec.wait("clear", |e| e.kind == EventKind::VendorSessionStarted && e.payload["source"] == "clear").await;
    assert_eq!(cleared.payload["assigned"], false);
    let new_id = cleared.payload["vendorSessionId"].as_str().unwrap().to_string();
    assert_ne!(new_id, assigned);
    let path = cleared.payload["transcriptPath"].as_str().expect("the fake's transcript path passes the check");
    assert!(monolith_adapter_claude::detect::path_inside(
        std::path::Path::new(path),
        &profile.home_dir.clone().unwrap().join("projects")
    ));
    assert!(!rec.seen.iter().any(|e| e.payload["code"] == "vendorSessionRejected"));
    stop_and_check(&h, &s, &mut rec).await;
    session.vendor_sessions.push(monolith_core::VendorSessionRef {
        vendor_session_id: new_id.clone(),
        transcript_path: Some(path.into()),
        started_at: monolith_core::Timestamp(2),
    });
    assert_eq!(h.adapter.resume_target(&session, &profile).as_deref(), Some(new_id.as_str()));
}
