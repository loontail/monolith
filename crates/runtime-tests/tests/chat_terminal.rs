//! "Open in terminal" (docs/design/redesign/chat.md 6.4, ADR 0034): the command that resumes a
//! chat's conversation in a terminal, against fake-claude. Its argv and environment (the account's
//! folder, nothing of Monolith's but the terminal's name), what refuses it, and the lock that keeps
//! the chat from starting while it runs.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::{AdapterError, ResumeCommand, error_code, resume_args};
use monolith_core::{Profile, Session};

fn resume(
    h: &Harness,
    session: &Session,
    profile: &Profile,
    trusted: Option<&str>,
) -> Result<ResumeCommand, AdapterError> {
    h.adapter.resume_command_blocking(session, profile, None, &h.project.path, trusted)
}

fn value<'a>(command: &'a ResumeCommand, name: &str) -> Option<&'a str> {
    command.spec.env.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_cli_resumes_the_conversation_with_the_accounts_folder_and_nothing_else() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let session = h.session(&profile);
    let conversation = session.vendor_sessions[0].vendor_session_id.clone();
    let trusted = h.trusted();
    let command = tokio::task::block_in_place(|| resume(&h, &session, &profile, Some(&trusted))).unwrap();

    assert_eq!(command.conversation, conversation);
    assert_eq!(command.spec.program, std::path::PathBuf::from(FAKE), "the installed CLI, by its absolute path");
    assert_eq!(command.spec.args, resume_args(&conversation));
    assert_eq!(command.spec.args, ["--resume".to_string(), conversation.clone()], "nothing of Monolith's");
    assert_eq!(
        command.spec.cwd.as_deref(),
        Some(monolith_adapter_claude::adapter::normalize_cwd(&h.project.path).unwrap().as_path())
    );
    // The account's own folder, as its sign-in console gets it.
    let home = profile.home_dir.as_ref().unwrap().display().to_string();
    assert_eq!(value(&command, "CLAUDE_CONFIG_DIR"), Some(home.as_str()));
    assert_eq!(value(&command, "TERM_PROGRAM"), Some("Monolith"));
    // No bridge, no generated settings, no client markers, no credential.
    for (name, v) in &command.spec.env {
        let up = name.to_ascii_uppercase();
        assert!(!up.starts_with("MONOLITH_BRIDGE") && !up.starts_with("ANTHROPIC_"), "{name}");
        assert!(!monolith_adapter_claude::env::is_never_set(name), "{name}");
        assert!(!has_token_shape(v), "{name} holds a token");
    }
    assert!(value(&command, "CLAUDE_CODE_ENTRYPOINT").is_none());
    assert!(!format!("{command:?}").contains(&home), "its Debug names variables, never their values");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_default_login_runs_without_the_folder_variable() {
    let h = Harness::new(Options::default()).await;
    let mut profile = h.signed_in_profile().await;
    profile.home_dir = None;
    let session = h.session(&profile);
    let trusted = h.trusted();
    let command = tokio::task::block_in_place(|| resume(&h, &session, &profile, Some(&trusted))).unwrap();
    assert!(value(&command, "CLAUDE_CONFIG_DIR").is_none(), "setting it to the default path is not the same");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn what_refuses_it() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let trusted = h.trusted();
    let code = |r: Result<ResumeCommand, AdapterError>| r.unwrap_err().code();

    // No conversation yet.
    let mut fresh = h.session(&profile);
    fresh.vendor_sessions.clear();
    assert_eq!(tokio::task::block_in_place(|| code(resume(&h, &fresh, &profile, Some(&trusted)))), "refused");

    // A conversation id that is not a UUID is never put on a command line.
    let mut odd = h.session(&profile);
    odd.vendor_sessions[0].vendor_session_id = "x; rm -rf /".into();
    assert_eq!(tokio::task::block_in_place(|| code(resume(&h, &odd, &profile, Some(&trusted)))), "refused");

    // Not signed in.
    let mut signed_out = profile.clone();
    signed_out.identity_pin = None;
    let session = h.session(&signed_out);
    assert_eq!(tokio::task::block_in_place(|| code(resume(&h, &session, &signed_out, Some(&trusted)))), "notSignedIn");

    // A folder the user did not trust, or that changed since.
    let session = h.session(&profile);
    assert_eq!(tokio::task::block_in_place(|| code(resume(&h, &session, &profile, None))), "trustRequired");
    assert_eq!(tokio::task::block_in_place(|| code(resume(&h, &session, &profile, Some("0000")))), "trustRequired");

    // Another account's session.
    let other = h.adapter.new_profile("Other", "#4f9fd5", monolith_core::Timestamp(2)).unwrap();
    assert_eq!(tokio::task::block_in_place(|| code(resume(&h, &session, &other, Some(&trusted)))), "invalid");

    // Below the gate.
    let old = h.with_options(Options::default().knob("FAKE_CLAUDE_VERSION", "2.1.329"));
    let r = tokio::task::block_in_place(|| {
        old.resume_command_blocking(&session, &profile, None, &h.project.path, Some(&trusted))
    });
    assert_eq!(r.unwrap_err().code(), "belowGate");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn while_it_runs_the_chat_cannot_start_and_after_it_can() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let session = h.session(&profile);
    let trusted = h.trusted();
    let command = tokio::task::block_in_place(|| resume(&h, &session, &profile, Some(&trusted))).unwrap();
    // The lock the desktop holds until the terminal's program ends.
    let guard =
        h.adapter.locks().acquire(&profile.id, &[session.id.to_string(), command.conversation.clone()]).unwrap();
    let chat = h
        .adapter
        .open_chat(monolith_adapter_claude::structured::ChatRequest {
            start: h.start_request(&profile, session.clone()),
            trusted_fingerprint: Some(trusted.clone()),
            resume: false,
            ultracode: false,
            add_dirs: vec![],
            bypass_opt_in: false,
            extensions: Default::default(),
        })
        .unwrap();
    let err = chat.launch().await.unwrap_err();
    assert_eq!(error_code(&err), Some("conversationOpen"), "{err}");
    assert!(h.chat_starts().is_empty(), "nothing started");
    drop(guard);
    assert_eq!(h.adapter.locks().running(&profile.id), 0, "its slot of the account is free again");
    let mut rec = Recorder::of(&chat);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    stop_and_check(&h, &chat, &mut rec).await;
}
