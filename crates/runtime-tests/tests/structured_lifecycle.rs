//! Chats on the structured transport end to end (ADR 0008, docs/design/chat-structured.md):
//! fake-claude in `-p` stream-json mode on pipes, the real bridge, the real locks. This
//! file: start, init and a streamed reply, the transparent resume after an exit, the idle
//! ceiling and its timer, the trust gate, the `apiKeySource` refusal, the environment and
//! what never reaches argv, files or events, and the no-console sign-in. The other areas
//! live in `structured_{stream,cards,control}.rs`; shared helpers in `common/chat.rs`.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::time::Duration;

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::structured::{FORBIDDEN_FLAGS, STREAM_FLAGS};
use monolith_adapter_claude::vendor;
use monolith_core::{EventKind, SendOutcome, SessionHandle};
use serde_json::json;

/// `session_send` returns the item id of the message's `userPrompt` (W2-07a): the composer
/// confirms its bubble by that id, also for a queued message with the same text.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_sent_message_returns_the_item_id_of_its_prompt() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    let first = chat.send_message(text("slow story")).await.unwrap();
    assert_eq!(first.outcome, SendOutcome::Sent);
    let prompt = rec.next_kind(from, EventKind::UserPrompt).await;
    assert_eq!(prompt.item_id, first.item_id);
    assert!(first.item_id.is_some());
    rec.next_kind(from, EventKind::AgentTextDelta).await;
    // The same text twice while the turn runs: each send names its own prompt.
    let a = chat.send_message(text("yes")).await.unwrap();
    let b = chat.send_message(text("yes")).await.unwrap();
    assert_eq!((a.outcome.clone(), b.outcome.clone()), (SendOutcome::Queued, SendOutcome::Queued));
    assert_ne!(a.item_id, b.item_id);
    let second = b.item_id.clone();
    rec.wait_from(from, "the second prompt", |e| e.kind == EventKind::UserPrompt && e.item_id == second).await;
    let ids: Vec<_> = rec.seen[from..]
        .iter()
        .filter(|e| e.kind == EventKind::UserPrompt && e.payload["text"] == "yes")
        .map(|e| e.item_id.clone())
        .collect();
    assert_eq!(ids, vec![a.item_id, b.item_id]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_chat_starts_streams_a_reply_and_completes_the_turn() {
    // Summarized thinking: this test checks that streamed thinking text is mapped (2.1.330
    // omits it by default; `thinking_and_output_counters_*` covers the omitted display).
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_THINKING_DISPLAY", "summarized")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let started = rec.wait_kind(EventKind::ProcessStarted).await;
    assert_eq!(started.payload["resumed"], false);
    // Before the first message only the initialize response exists (no init yet).
    let commands = rec.wait("commands", |e| is_other(e, "commandsChanged")).await;
    assert!(commands.payload["commands"].as_array().unwrap().iter().any(|c| c["name"] == "review"));
    assert!(rec.seen.iter().any(|e| state(e, "starting")), "starting before idle");
    assert!(!rec.seen.iter().any(|e| e.kind == EventKind::VendorSessionStarted), "init comes with a message");

    let from = rec.mark();
    assert_eq!(chat.send(text("hello think")).await.unwrap(), SendOutcome::Sent);
    let prompt = rec.next_kind(from, EventKind::UserPrompt).await;
    assert_eq!(prompt.payload["text"], "hello think");
    assert!(prompt.item_id.is_some());
    let init = rec.next_kind(from, EventKind::VendorSessionStarted).await;
    assert_eq!(init.payload["main"], true);
    assert_eq!(init.payload["apiKeySource"], "none");
    assert_eq!(init.payload["assigned"], true, "the id Monolith assigned with --session-id");
    assert!(init.payload["tools"].as_array().unwrap().iter().any(|t| t == "AskUserQuestion"));
    rec.wait_from(from, "working", |e| state(e, "working")).await;
    let thinking = rec.next_kind(from, EventKind::AgentThinking).await;
    assert_eq!(thinking.payload["redacted"], false);
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(done.payload["costUsd"].as_f64().unwrap() > 0.0, "{}", done.payload);
    assert!(done.payload["usage"]["output"].as_u64().unwrap() > 0);
    assert!(done.payload["numTurns"].as_u64().unwrap() >= 1);
    rec.wait_from(from, "idle again", |e| state(e, "idle")).await;
    // The prompt precedes everything the CLI answered.
    let at = |k: EventKind| rec.seen[from..].iter().position(|e| e.kind == k).unwrap();
    assert!(at(EventKind::UserPrompt) < at(EventKind::AgentThinking));
    assert!(at(EventKind::UserPrompt) < at(EventKind::AgentTextDelta));

    // The streamed deltas add up to the final text of the same block.
    let finals: Vec<&monolith_core::Event> =
        rec.seen.iter().filter(|e| e.kind == EventKind::AgentText && e.seq == 0).collect();
    let last = finals.last().unwrap();
    let (mid, bi) = (last.payload["messageId"].clone(), last.payload["blockIndex"].clone());
    let streamed: String = rec
        .seen
        .iter()
        .filter(|e| {
            e.kind == EventKind::AgentTextDelta && e.payload["messageId"] == mid && e.payload["blockIndex"] == bi
        })
        .map(|e| e.payload["delta"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(streamed, last.payload["text"].as_str().unwrap());
    assert!(rec.seen.iter().any(|e| e.kind == EventKind::AgentThinkingDelta));

    // The user's text went with origin human, as one message of text blocks.
    let um = h.log_events("user_message");
    assert_eq!(um.len(), 1);
    assert_eq!(um[0]["origin"], "human");
    assert_eq!(um[0]["blocks"], json!(["text"]));
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn after_an_exit_the_next_message_resumes_transparently() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let vendor = chat.vendor_session().unwrap();

    // The process ends on its own after this turn.
    let from = rec.mark();
    chat.send(text("say bye")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["exitCode"], 0);
    rec.wait_from(from, "exited", |e| state(e, "exited")).await;
    assert!(!chat.is_running());
    assert!(!h.paths.session_runtime(chat.session_id()).exists());

    // The next message starts `--resume <id>` and is delivered.
    let from = rec.mark();
    assert_eq!(chat.send(text("are you back")).await.unwrap(), SendOutcome::Sent);
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["resumed"], true);
    assert_eq!(started.payload["vendorSessionId"], vendor.as_str());
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(done.payload["lastAssistantMessage"].as_str().unwrap().contains("are you back"));
    let starts = h.chat_starts();
    assert_eq!(starts.len(), 2);
    let argv: Vec<String> =
        starts[1]["argv"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect();
    let at = argv.iter().position(|a| a == "--resume").expect("--resume");
    assert_eq!(argv[at + 1], vendor);
    assert!(!argv.iter().any(|a| a == "--session-id"));

    // A crash mid-turn: the chat shows the error, running calls fail, the next send resumes.
    let from = rec.mark();
    chat.send(text("tool then crash")).await.unwrap();
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["exitCode"], 3);
    rec.wait_from(from, "error", |e| state(e, "error") && e.payload["reason"] == "processExited").await;
    let from = rec.mark();
    chat.send(text("still there")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_idle_ceiling_ends_the_process_and_a_send_resumes() {
    let h = Harness::new(Options { chat_idle_exit: Some(Duration::from_millis(1200)), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait_from(from, "idle exit", |e| is_other(e, "idleExit")).await;
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["idleExit"], true);
    let st = rec.wait_from(from, "exited", |e| state(e, "exited")).await;
    assert_eq!(st.payload["reason"], "idle");
    assert_eq!(h.adapter.locks().running(&profile.id), 0, "the profile slot is free");
    let from = rec.mark();
    chat.send(text("again")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(rec.next_kind(from, EventKind::ProcessStarted).await.payload["resumed"], true);
    chat.terminate().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_trust_gate_refuses_until_the_folder_is_trusted_and_again_when_it_changes() {
    // The trusted chat stops before its first message and is sent to later (BT-07).
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, _rec) = h.open_chat(&h.adapter, &profile, None, None);
    let err = chat.launch().await.unwrap_err();
    let err = error_code(&err).unwrap_or_default().to_string();
    assert_eq!(err, "trustRequired");
    assert_eq!(chat.state(), "error");
    assert!(h.chat_starts().is_empty(), "nothing was spawned");
    assert!(h.log_events("auth_status").len() == 1, "only the sign-in check ran (no launch got that far)");

    // Trusted: it starts. A changed folder (a new hook) asks again at the next launch.
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    chat.stop().await.unwrap();
    let dir = h.project.path.join(".claude");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("settings.json"),
        r#"{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "x" }] }] } }"#,
    )
    .unwrap();
    let err = chat.send(text("hi")).await.unwrap_err();
    let err = error_code(&err).unwrap_or_default().to_string();
    assert_eq!(err, "trustRequired");
    let report = monolith_adapter_claude::trust::inspect(
        &monolith_adapter_claude::adapter::normalize_cwd(&h.project.path).unwrap(),
    );
    assert!(report.items.iter().any(|i| i.kind == "hook" && i.name == "Stop"));
    chat.set_context(profile.clone(), h.project.clone(), Some(report.fingerprint.clone()));
    let from = rec.mark();
    chat.send(text("hi")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat.stop().await.unwrap();

    // A project apiKeyHelper refuses chats whatever is trusted.
    std::fs::write(dir.join("settings.local.json"), r#"{ "apiKeyHelper": "get-key.cmd" }"#).unwrap();
    let report = monolith_adapter_claude::trust::inspect(
        &monolith_adapter_claude::adapter::normalize_cwd(&h.project.path).unwrap(),
    );
    chat.set_context(profile.clone(), h.project.clone(), Some(report.fingerprint));
    let err = chat.send(text("hi")).await.unwrap_err();
    let err = error_code(&err).unwrap_or_default().to_string();
    assert_eq!(err, "projectApiKeyHelper");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_api_key_source_other_than_none_stops_the_chat_before_any_message() {
    // The send after the refusal starts the process again with `--resume` (BT-07). A CLI that
    // reports it in `initialize` (2.1.331 does not, V1; the next test).
    let h = Harness::new(
        Options::default()
            .knob("FAKE_CLAUDE_API_KEY_SOURCE", "ANTHROPIC_API_KEY")
            .knob("FAKE_CLAUDE_LEGACY", "initialize"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.open_chat(&h.adapter, &profile, None, Some(h.trusted()));
    chat.launch().await.unwrap();
    let w =
        rec.wait("apiKeySource warning", |e| e.kind == EventKind::Warning && e.payload["code"] == "apiKeySource").await;
    assert_eq!(w.payload["apiKeySource"], "ANTHROPIC_API_KEY");
    rec.wait("error", |e| state(e, "error") && e.payload["reason"] == "apiKeySource").await;
    let exit = rec.wait_kind(EventKind::ProcessExited).await;
    // BT-12: the exit says it was the refusal; BT-15: stdin closed first, no job kill.
    assert_eq!(exit.payload["refused"], "apiKeySource");
    assert_eq!(exit.payload["exitCode"], 0, "it ended on its own after its input closed");
    assert!(chat.wait_stopped(Duration::from_secs(10)).await);
    assert_eq!(chat.state(), "error", "the error stays the chat's state");
    let err = chat.send(text("hi")).await.unwrap_err();
    let err = error_code(&err).unwrap_or_default().to_string();
    assert_eq!(err, "apiKeySource");
    assert!(h.log_events("user_message").is_empty(), "no message ever reached the CLI");
}

/// F17 (V1, a1-control:2): 2.1.331's `initialize` has no `apiKeySource`; the first init, after
/// the first message, does. The job ends that turn's process at once and the chat is refused.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_api_key_source_in_the_first_init_stops_the_chat_at_once() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_API_KEY_SOURCE", "ANTHROPIC_API_KEY")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("slow story")).await.unwrap();
    rec.wait_from(from, "the warning", |e| e.kind == EventKind::Warning && e.payload["code"] == "apiKeySource").await;
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["refused"], "apiKeySource");
    assert!(!rec.seen[from..].iter().any(|e| e.kind == EventKind::TurnCompleted), "the turn never ran to its end");
    assert_eq!(chat.state(), "error");
    assert_eq!(h.log_events("user_message").len(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn argv_env_files_and_events_hold_no_secrets_or_forbidden_flags() {
    let poisoned = vec![
        ("ANTHROPIC_API_KEY".to_string(), "sk-ant-test-poison".to_string()),
        ("CLAUDE_CODE_ENTRYPOINT".to_string(), "sdk-ts".to_string()),
        ("CLAUDE_CODE_SIMPLE".to_string(), "1".to_string()),
        ("CLAUDECODE".to_string(), "1".to_string()),
        ("CLAUDE_CODE_RESUME_INTERRUPTED_TURN".to_string(), "1".to_string()),
        ("CLAUDE_CODE_HOST_SCHEDULED_RUN".to_string(), "1".to_string()),
        ("CLAUDE_AGENT_SDK_CLIENT_APP".to_string(), "x/1".to_string()),
    ];
    let h = Harness::new(Options { extra_env: poisoned.clone(), ..Options::default() }).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;

    // stdin: the launch's initialize and its reads only; nothing is written without a call.
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let stdin = h.log_events("stdin");
    let mut subtypes: Vec<&str> = stdin.iter().filter_map(|l| l["subtype"].as_str()).collect();
    assert_eq!(subtypes[0], "initialize");
    subtypes.sort_unstable();
    assert_eq!(subtypes, LAUNCH_REQUESTS);

    let from = rec.mark();
    chat.send(text("tool please")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    tokio::time::sleep(Duration::from_millis(1000)).await;
    let stdin = h.log_events("stdin");
    assert_eq!(stdin.len(), LAUNCH_REQUESTS.len() + 1, "one line per call: {stdin:?}");
    assert_eq!(stdin[LAUNCH_REQUESTS.len()]["type"], "user");

    let start = &h.chat_starts()[0];
    let argv: Vec<String> = start["argv"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect();
    for flag in STREAM_FLAGS {
        assert!(argv.iter().any(|a| a == flag), "{flag} missing from {argv:?}");
    }
    assert_eq!(&argv[..STREAM_FLAGS.len()], STREAM_FLAGS);
    for bad in FORBIDDEN_FLAGS {
        assert!(!argv.iter().any(|a| a == bad), "{bad} in argv");
    }
    let at = argv.iter().position(|a| a == "--permission-mode").expect("always a permission mode");
    assert_eq!(argv[at + 1], "default");
    for a in &argv {
        assert!(!has_token_shape(a), "token-shaped argument {a}");
    }
    let names: Vec<String> =
        start["env_names"].as_array().unwrap().iter().map(|n| n.as_str().unwrap().to_string()).collect();
    for (bad, _) in &poisoned {
        assert!(!names.iter().any(|n| n.eq_ignore_ascii_case(bad)), "{bad} reached the child");
    }
    assert!(names.iter().any(|n| n == "CLAUDE_CODE_STARTUP_FAILURE_RESULTS"));
    assert!(
        names.iter().any(|n| n == "CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS"),
        "D7 (1): structured chats report their state"
    );
    assert!(names.iter().any(|n| n == "TERM_PROGRAM"));
    assert_eq!(start["env"]["TERM_PROGRAM"], "Monolith");

    let runtime = h.paths.session_runtime(chat.session_id());
    for f in walk(&runtime) {
        let t = String::from_utf8_lossy(&std::fs::read(&f).unwrap()).into_owned();
        assert!(!has_token_shape(&t), "{} holds a token-shaped value", f.display());
    }
    stop_and_check(&h, &chat, &mut rec).await;
    for e in &rec.seen {
        let t = serde_json::to_string(&e.payload).unwrap();
        assert!(!has_token_shape(&t), "event {:?} holds a token-shaped value", e.kind);
        assert!(!t.contains("example.invalid"), "the initialize e-mail reached an event");
        assert!(!t.contains("sk-ant-"), "{t}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_no_console_sign_in_runs_auth_login_and_reports_only_its_exit() {
    let h = Harness::new(Options::default()).await;
    let profile = h.adapter.new_profile("New", "#4f9fd5", monolith_core::Timestamp(1)).unwrap();
    let (adapter, p) = (std::sync::Arc::clone(&h.adapter), profile.clone());
    let login = tokio::task::spawn_blocking(move || adapter.login_process(&p)).await.unwrap().unwrap();
    let code = tokio::task::spawn_blocking(move || login.wait(Some(TIMEOUT))).await.unwrap();
    assert_eq!(code, Some(0));
    let runs = h.log_events("auth_login");
    assert_eq!(runs.len(), 1);
    assert_eq!(runs[0]["method"], "default", "no method flag is chosen for the user");
    assert_eq!(runs[0]["console"], false, "no console");
    let start = h.log_events("start").into_iter().find(|l| l["argv"][0] == "auth").unwrap();
    assert_eq!(start["argv"], json!(["auth", "login"]));
    assert!(start["cwd"].as_str().unwrap().ends_with("login"), "{}", start["cwd"]);

    // A CLI that needs a console fails without one: the dialog offers the console.
    let tty = h.with_options(Options::default().knob("FAKE_CLAUDE_LOGIN", "tty"));
    let p = profile.clone();
    let login = tokio::task::spawn_blocking(move || tty.login_process(&p)).await.unwrap().unwrap();
    let code = tokio::task::spawn_blocking(move || login.wait(Some(TIMEOUT))).await.unwrap();
    assert_eq!(code, Some(1));

    // Cancel ends it at once.
    let slow = h.with_options(Options::default().knob("FAKE_CLAUDE_LOGIN_MS", "60000"));
    let p = profile.clone();
    let login = tokio::task::spawn_blocking(move || slow.login_process(&p)).await.unwrap().unwrap();
    login.terminate();
    let code = tokio::task::spawn_blocking(move || login.wait(Some(TIMEOUT))).await.unwrap();
    assert!(code.is_some(), "the cancelled sign-in ended");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_open_card_past_the_idle_deadline_does_not_spin_the_timer() {
    let h = Harness::new(Options {
        chat_idle_exit: Some(Duration::from_millis(200)),
        chat_decision_timeout: Some(Duration::from_secs(30)),
        ..Options::default()
    })
    .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    let opened = rec.next_kind(from, EventKind::InteractionOpened).await;
    let before = chat.timer_wakeups();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let woke = chat.timer_wakeups() - before;
    assert!(woke <= 3, "the timer woke {woke} times while a card was open past the idle deadline");
    assert!(chat.is_running(), "an open card keeps the process");
    chat.answer(request_id(&opened), pick("deny")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    // Once nothing runs, the idle ceiling still ends the process.
    rec.wait_from(from, "idle exit", |e| is_other(e, "idleExit")).await;
    rec.next_kind(from, EventKind::ProcessExited).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_chat_whose_first_process_ended_before_a_message_continues_under_its_id() {
    // BT-07: no transcript yet, so the next launch passes the same id with --session-id.
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let config = profile.home_dir.clone().unwrap();
    let (chat, mut rec) = h.started_chat(&profile).await;
    let id = chat.vendor_session().unwrap();
    chat.stop().await.unwrap();
    assert!(!vendor::has_transcript(&config, &id), "2.1.330 writes it with the first message");

    let from = rec.mark();
    assert_eq!(chat.send(text("now a message")).await.unwrap(), SendOutcome::Sent);
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["resumed"], false);
    assert_eq!(started.payload["vendorSessionId"], id.as_str());
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let starts = h.chat_starts();
    assert_eq!(argv_after(&starts[1], "--session-id").as_deref(), Some(id.as_str()));
    assert_eq!(argv_after(&starts[1], "--resume"), None);
    assert!(vendor::has_transcript(&config, &id), "the transcript exists afterwards");

    // With a transcript, the next launch resumes it.
    chat.stop().await.unwrap();
    let from = rec.mark();
    chat.send(text("and again")).await.unwrap();
    assert_eq!(rec.next_kind(from, EventKind::ProcessStarted).await.payload["resumed"], true);
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_eq!(argv_after(&h.chat_starts()[2], "--resume").as_deref(), Some(id.as_str()));
    stop_and_check(&h, &chat, &mut rec).await;
}

/// F14 (V1, a3-resume-missing): a conversation the CLI does not know refuses the start with a
/// result that names no reason; the errors do, and the chat says so.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_resume_of_an_unknown_conversation_says_why_it_did_not_start() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let config = profile.home_dir.clone().unwrap();
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat.stop().await.unwrap();
    rec.next_kind(from, EventKind::ProcessExited).await;
    // The transcript is in another project's folder: Monolith finds it, the fake does not.
    let id = chat.vendor_session().unwrap();
    let projects = config.join("projects");
    let old = std::fs::read_dir(&projects)
        .unwrap()
        .flatten()
        .map(|d| d.path().join(format!("{id}.jsonl")))
        .find(|p| p.is_file())
        .expect("the transcript");
    std::fs::create_dir_all(projects.join("elsewhere")).unwrap();
    std::fs::rename(&old, projects.join("elsewhere").join(format!("{id}.jsonl"))).unwrap();

    let from = rec.mark();
    let sent = chat.send(text("are you there")).await;
    let failed = rec.next_kind(from, EventKind::TurnFailed).await;
    assert_eq!(failed.payload["startFailed"], true, "{}", failed.payload);
    assert_eq!(failed.payload["startupFailureReason"], "conversationNotFound");
    assert!(failed.payload["message"].as_str().unwrap().contains(&id));
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["exitCode"], 1);
    rec.wait_from(from, "error", |e| state(e, "error")).await;
    assert!(!chat.is_running());
    drop(sent);
}

/// F6 (V1, b4-fork): a conversation resumed after background work sends an empty result
/// before its first turn. It is no turn: no `turnCompleted` (so no footer and no "finished"),
/// and the chat stays working until the user's own turn ends.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_empty_result_before_a_resumed_chats_first_turn_is_no_turn() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_RESUME_EMPTY_RESULT", "1")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(h.log_events("empty_result").is_empty(), "a new conversation has none");
    chat.stop().await.unwrap();

    let from = rec.mark();
    chat.send(text("and again")).await.unwrap();
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert!(done.payload["lastAssistantMessage"].as_str().unwrap().contains("and again"), "{}", done.payload);
    assert_eq!(done.payload["userMessageIds"].as_array().unwrap().len(), 1);
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    assert_eq!(h.log_events("empty_result").len(), 1);
    let turns = rec.seen[from..].iter().filter(|e| e.kind == EventKind::TurnCompleted).count();
    assert_eq!(turns, 1, "the empty result is no turn");
    let seen = &rec.seen[from..];
    let prompt = seen.iter().position(|e| e.kind == EventKind::UserPrompt).unwrap();
    let end = seen.iter().position(|e| e.kind == EventKind::TurnCompleted).unwrap();
    assert!(!seen[prompt..end].iter().any(|e| state(e, "idle")), "working until the user's turn ends");
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn after_clear_and_an_idle_exit_the_resume_names_the_next_inits_id() {
    // P20: `new_conversation_id` need not be the id of the messages after it (the fake
    // gives them another with FAKE_CLAUDE_CLEAR_ID=other); the next init's id is the one.
    let h = Harness::new(
        Options { chat_idle_exit: Some(Duration::from_millis(800)), ..Options::default() }
            .knob("FAKE_CLAUDE_CLEAR_ID", "other"),
    )
    .await;
    let profile = h.signed_in_profile().await;
    let config = profile.home_dir.clone().unwrap();
    let (chat, mut rec) = h.started_chat(&profile).await;
    let first = chat.vendor_session().unwrap();
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let from = rec.mark();
    chat.send(text("/clear")).await.unwrap();
    let reset = rec
        .wait_from(from, "reset", |e| e.kind == EventKind::VendorSessionStarted && e.payload["source"] == "reset")
        .await;
    let reset_id = reset.payload["vendorSessionId"].as_str().unwrap().to_string();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let from = rec.mark();
    chat.send(text("after the clear")).await.unwrap();
    let init = rec
        .wait_from(from, "init", |e| e.kind == EventKind::VendorSessionStarted && e.payload["source"] == "init")
        .await;
    let next = init.payload["vendorSessionId"].as_str().unwrap().to_string();
    assert!(next != reset_id && next != first, "the fake's later id differs");
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait_from(from, "idle exit", |e| is_other(e, "idleExit")).await;
    rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(chat.vendor_session().as_deref(), Some(next.as_str()));

    let from = rec.mark();
    chat.send(text("are you back")).await.unwrap();
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["vendorSessionId"], next.as_str());
    assert_eq!(started.payload["resumed"], true);
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let starts = h.chat_starts();
    assert_eq!(argv_after(&starts[1], "--resume").as_deref(), Some(next.as_str()));

    // A `/clear`, then an exit before the next message: its id has no transcript, so the
    // next launch starts it with --session-id (the chat stays cleared and goes on).
    let from = rec.mark();
    chat.send(text("/clear")).await.unwrap();
    let reset = rec
        .wait_from(from, "reset", |e| e.kind == EventKind::VendorSessionStarted && e.payload["source"] == "reset")
        .await;
    let cleared = reset.payload["vendorSessionId"].as_str().unwrap().to_string();
    rec.wait_from(from, "idle exit", |e| is_other(e, "idleExit")).await;
    rec.next_kind(from, EventKind::ProcessExited).await;
    assert!(!vendor::has_transcript(&config, &cleared));
    let from = rec.mark();
    chat.send(text("fresh start")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let starts = h.chat_starts();
    assert_eq!(argv_after(&starts[2], "--session-id").as_deref(), Some(cleared.as_str()));
    chat.terminate().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn after_a_pin_change_the_resume_refuses_and_writes_nothing() {
    // T10: "Use the new account" replaced the profile's pin; the chat started under the old one.
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat.stop().await.unwrap();
    rec.drain().await;

    let mut changed = profile.clone();
    changed.identity_pin.as_mut().unwrap().email_hash = Some("another-account-hash".into());
    chat.set_context(changed, h.project.clone(), Some(h.trusted()));
    let (starts, stdin, auth) = (h.chat_starts().len(), h.log_events("stdin").len(), h.log_events("auth_status").len());
    let from = rec.mark();
    for refused in [chat.send(text("continue")).await.unwrap_err(), chat.launch().await.unwrap_err()] {
        assert_eq!(error_code(&refused), Some("chatIdentityChanged"), "{refused}");
    }
    rec.drain().await;
    assert!(rec.seen[from..].is_empty(), "no event: {:?}", &rec.kinds()[from..]);
    assert_eq!(h.chat_starts().len(), starts, "nothing was spawned");
    assert_eq!(h.log_events("stdin").len(), stdin, "nothing was written");
    assert_eq!(h.log_events("auth_status").len(), auth, "nothing new was read");
    assert_eq!(chat.state(), "exited", "the chat stays as it was (readable)");

    // Under the pin it started with, it continues.
    chat.set_context(profile.clone(), h.project.clone(), Some(h.trusted()));
    let from = rec.mark();
    chat.send(text("continue")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    stop_and_check(&h, &chat, &mut rec).await;
}
