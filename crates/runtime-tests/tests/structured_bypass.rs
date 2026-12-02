//! Bypass permissions per chat, in any folder (as decided by
//! the user on 2026-11-24) with fake-claude on the structured transport: no launch path of a
//! chat without the opt-in passes a bypass flag, in its project folder or a worktree; every
//! launch of an opted-in chat passes `--allow-dangerously-skip-permissions`, in the project's
//! own folder as in a worktree, and `--permission-mode bypassPermissions` only while the
//! chat's last pick is Bypass; a removed worktree's chat is refused; the pick is refused
//! before the opt-in; a policy in any readable scope turns it off; the CLI's own refusal is
//! shown as it is; a runtime-file change ends a bypass chat; turning the opt-in off drops
//! the flag at the next launch. Turning it on restarts a quiet chat on that click, so Bypass
//! applies at once; a chat at work restarts by itself once its turn ends, in Bypass.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::path::Path;

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::{error_code, normalize_cwd};
use monolith_adapter_claude::bypass::{ALLOW_FLAG, BYPASS_MODE, SKIP_FLAG};
use monolith_adapter_claude::structured::{Applied, ChatRequest, ChatSession};
use monolith_core::{Event, EventKind, PortRange, Profile, ProjectId, Session, Timestamp, Worktree, WorktreeId};

const APPROVALS: &str = "Approvals you gave in this chat will be asked again.";

/// A registered Monolith worktree of the harness project (as worktree_create records it).
fn worktree(h: &Harness) -> Worktree {
    let root = h.paths.worktrees().join("abc123def456").join("cedar-3f2");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join(".git"), "gitdir: elsewhere\n").unwrap();
    std::fs::create_dir_all(h.project.path.join(".git")).unwrap();
    Worktree {
        id: WorktreeId::new("wt-bypass"),
        project_id: ProjectId::new("p1"),
        path: root,
        branch: "monolith/cedar-3f2".into(),
        base: "main".into(),
        base_commit: Some("1111".into()),
        main_checkout: h.project.path.clone(),
        subdir: String::new(),
        ports: Some(PortRange { start: 41_040, count: 10 }),
        created_at: Timestamp(1),
        removed_at: None,
    }
}

fn fingerprint(dir: &Path) -> String {
    monolith_adapter_claude::trust::inspect(&normalize_cwd(dir).unwrap()).fingerprint
}

/// Opens a chat (no process yet): in `w` when given (the session recorded in it), with
/// the stored mode and opt-in.
fn open(
    h: &Harness,
    profile: &Profile,
    session: &Session,
    w: Option<&Worktree>,
    mode: Option<&str>,
    opt_in: bool,
    resume: bool,
) -> (ChatSession, Recorder) {
    let mut start = h.start_request(profile, session.clone());
    start.worktree = w.cloned();
    start.permission_mode = mode.map(str::to_string);
    let trusted = Some(match w {
        Some(w) => fingerprint(&w.chat_dir()),
        None => h.trusted(),
    });
    let chat = h
        .adapter
        .open_chat(ChatRequest {
            start,
            trusted_fingerprint: trusted,
            resume,
            ultracode: false,
            add_dirs: Vec::new(),
            bypass_opt_in: opt_in,
            extensions: Default::default(),
            probe: false,
        })
        .unwrap();
    let rec = Recorder::of(&chat);
    (chat, rec)
}

fn worktree_session(h: &Harness, profile: &Profile, w: &Worktree) -> Session {
    let mut s = h.chat_session(profile);
    s.worktree_id = Some(w.id.clone());
    s
}

fn argv(start: &serde_json::Value) -> Vec<String> {
    start["argv"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect()
}

fn has_flag(start: &serde_json::Value) -> bool {
    argv(start).iter().any(|a| a == ALLOW_FLAG)
}

/// No bypass enabler on a launch: neither flag, no bypass mode, and the generated settings
/// hold neither `defaultMode` nor `skipDangerousModePermissionPrompt`.
fn assert_no_bypass(start: &serde_json::Value) {
    let a = argv(start);
    assert!(!a.iter().any(|x| x == ALLOW_FLAG || x == SKIP_FLAG), "{a:?}");
    assert_ne!(argv_after(start, "--permission-mode").as_deref(), Some(BYPASS_MODE), "{a:?}");
    assert_clean_settings(start);
}

fn assert_clean_settings(start: &serde_json::Value) {
    let s = launch_settings(start);
    assert!(s.get("skipDangerousModePermissionPrompt").is_none(), "{s}");
    assert!(s["permissions"].get("defaultMode").is_none(), "{s}");
    assert!(monolith_adapter_claude::plugin::check_settings(&s).is_empty(), "{s}");
}

fn notice(e: &Event, code: &str) -> bool {
    e.kind == EventKind::Notification && e.payload["source"] == "monolith" && e.payload["code"] == code
}

/// Sends `t` and waits for its turn to finish.
async fn turn(chat: &ChatSession, rec: &mut Recorder, t: &str) {
    let from = rec.mark();
    chat.send(text(t)).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat_idle(rec).await;
}

fn mode_requests(h: &Harness) -> Vec<String> {
    h.log_events("set_permission_mode").iter().map(|l| l["mode"].as_str().unwrap().to_string()).collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn no_launch_without_the_opt_in_passes_a_bypass_flag() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;

    // A project chat whose stored pick says Bypass but which has no opt-in (a stale or
    // edited store): the adapter launches it in Manual and says why.
    let plain = h.chat_session(&profile);
    let (chat, mut rec) = open(&h, &profile, &plain, None, Some(BYPASS_MODE), false, false);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let started = rec.seen.iter().find(|e| e.kind == EventKind::ProcessStarted).unwrap().clone();
    assert_eq!(started.payload["permissionMode"], "default");
    assert_eq!(started.payload["bypass"], serde_json::json!({ "optIn": false, "flag": false, "blocked": null }));
    assert!(rec.seen.iter().any(|e| notice(e, "bypassOff")), "the notice says why");
    assert!(
        rec.seen.iter().any(|e| is_other(e, "permissionModeChanged") && e.payload["reason"] == "bypassUnavailable")
    );
    assert_eq!(chat.permission_mode(), "default");
    assert_no_bypass(&h.chat_starts()[0]);
    let err = chat.set_permission_mode(BYPASS_MODE).await.unwrap_err();
    assert_eq!(error_code(&err), Some("bypassNotOptedIn"), "{err}");
    assert!(mode_requests(&h).is_empty(), "nothing was written: {:?}", mode_requests(&h));
    // Resumed after Stop: the same.
    stop_and_check(&h, &chat, &mut rec).await;
    turn(&chat, &mut rec, "are you back").await;
    assert_no_bypass(&h.chat_starts()[1]);
    chat.close().await;

    // A worktree chat without the opt-in: the start, the resume after Stop and a reopen
    // (after an app restart) pass nothing, and the pick is refused without a write.
    let w = worktree(&h);
    let session = worktree_session(&h, &profile, &w);
    let (chat, mut rec) = open(&h, &profile, &session, Some(&w), None, false, false);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    turn(&chat, &mut rec, "hello").await;
    let err = chat.set_permission_mode(BYPASS_MODE).await.unwrap_err();
    assert_eq!(error_code(&err), Some("bypassNotOptedIn"), "{err}");
    assert!(mode_requests(&h).is_empty(), "nothing was written: {:?}", mode_requests(&h));
    assert_eq!(chat.permission_mode(), "default");
    stop_and_check(&h, &chat, &mut rec).await;
    turn(&chat, &mut rec, "are you back").await;
    stop_and_check(&h, &chat, &mut rec).await;
    chat.close().await;
    let (chat, mut rec) = open(&h, &profile, &session, Some(&w), None, false, true);
    turn(&chat, &mut rec, "after a restart").await;
    let starts = h.chat_starts();
    assert_eq!(starts.len(), 5);
    for s in &starts[2..] {
        assert_no_bypass(s);
    }
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_opted_in_project_chat_passes_the_flag_on_every_launch_until_turned_off() {
    // The project's own folder, no worktree (the user's decision of 2026-11-24).
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let session = h.chat_session(&profile);
    let (chat, mut rec) = open(&h, &profile, &session, None, None, false, false);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    assert!(!has_flag(&h.chat_starts()[0]));

    // The user turns it on (the dialog's click): nothing is written to the quiet process, which
    // restarts on that click with the flag, and the chat says the approvals sentence.
    let from = rec.mark();
    let on = chat.set_bypass_opt_in(true).await.unwrap();
    assert!(on.opt_in && !on.restart_at_next_message);
    let changed = rec.wait_from(from, "bypassChanged", |e| is_other(e, "bypassChanged")).await;
    assert_eq!(changed.payload, serde_json::json!({ "optIn": true, "restartAtNextMessage": false }));
    rec.wait_from(from, "the notice", |e| notice(e, "bypassOn")).await;
    let n = rec.wait_from(from, "the restart notice", |e| notice(e, "bypassRestart")).await;
    assert!(n.payload["message"].as_str().unwrap().contains(APPROVALS), "{}", n.payload);
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["stopRequested"], true);
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["bypass"], serde_json::json!({ "optIn": true, "flag": true, "blocked": null }));
    assert_eq!(started.payload["permissionMode"], "default", "the mode stays until the pick");
    assert!(!h.log_events("stdin").iter().any(|l| l["type"] == "user"), "no message was written");
    // The pick goes to the new process at once.
    assert_eq!(chat.set_permission_mode(BYPASS_MODE).await.unwrap(), Applied::Now);
    assert_eq!(mode_requests(&h), vec![BYPASS_MODE]);
    assert_eq!(chat.permission_mode(), BYPASS_MODE);
    let start = &h.chat_starts()[1];
    assert!(has_flag(start));
    assert!(!argv(start).iter().any(|a| a == SKIP_FLAG));
    assert_clean_settings(start);

    // The next message: no restart, in bypass.
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat_idle(&mut rec).await;
    assert!(!rec.seen[from..].iter().any(|e| notice(e, "bypassRestart")));
    assert_eq!(h.chat_starts().len(), 2);
    assert_eq!(chat.permission_mode(), BYPASS_MODE);

    // In bypass a call that would ask runs without a card.
    let from = rec.mark();
    chat.send(text("perm please")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat_idle(&mut rec).await;
    assert!(!rec.seen[from..].iter().any(|e| e.kind == EventKind::InteractionOpened));

    // With the flag, picks go to the running CLI as control requests.
    assert_eq!(chat.set_permission_mode("default").await.unwrap(), Applied::Now);
    assert_eq!(chat.set_permission_mode(BYPASS_MODE).await.unwrap(), Applied::Now);
    assert_eq!(mode_requests(&h), vec![BYPASS_MODE, "default", BYPASS_MODE]);
    assert_eq!(h.chat_starts().len(), 2, "a process with the flag never restarts for a pick");

    // Resumed after Stop, and reopened after an app restart: the flag and the last pick.
    stop_and_check(&h, &chat, &mut rec).await;
    turn(&chat, &mut rec, "are you back").await;
    stop_and_check(&h, &chat, &mut rec).await;
    chat.close().await;
    let (chat, mut rec) = open(&h, &profile, &session, None, Some(BYPASS_MODE), true, true);
    turn(&chat, &mut rec, "after a restart").await;
    for s in &h.chat_starts()[2..] {
        assert!(has_flag(s), "{:?}", argv(s));
        assert_eq!(argv_after(s, "--permission-mode").as_deref(), Some(BYPASS_MODE));
        assert_clean_settings(s);
    }

    // The user turns it off: Bypass becomes Manual on the same click, and the next message
    // restarts the chat without the flag.
    let from = rec.mark();
    let off = chat.set_bypass_opt_in(false).await.unwrap();
    assert!(!off.opt_in && off.restart_at_next_message);
    assert_eq!(off.permission_mode, "default");
    assert_eq!(mode_requests(&h).last().map(String::as_str), Some("default"));
    rec.wait_from(from, "the off notice", |e| notice(e, "bypassOff")).await;
    let err = chat.set_permission_mode(BYPASS_MODE).await.unwrap_err();
    assert_eq!(error_code(&err), Some("bypassNotOptedIn"));
    let from = rec.mark();
    chat.send(text("hello again")).await.unwrap();
    rec.wait_from(from, "the restart notice", |e| notice(e, "bypassRestart")).await;
    let started = rec.next_kind(from, EventKind::ProcessStarted).await;
    assert_eq!(started.payload["bypass"]["flag"], false);
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat_idle(&mut rec).await;
    let last = h.chat_starts().last().cloned().unwrap();
    assert_no_bypass(&last);
    assert_eq!(argv_after(&last, "--permission-mode").as_deref(), Some("default"));
    stop_and_check(&h, &chat, &mut rec).await;
}

/// A chat at work takes the opt-in and the pick of Bypass once its work is done: nothing it does
/// is cut short, and no message has to come first. The restart is the click's own consequence: it
/// writes nothing to the CLI, and the new process resumes in Bypass, so later picks are instant.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_chat_at_work_takes_bypass_once_its_turn_ends() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let session = h.chat_session(&profile);
    let (chat, mut rec) = open(&h, &profile, &session, None, None, false, false);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let from = rec.mark();
    chat.send(text("slow please")).await.unwrap();
    rec.wait_from(from, "working", |e| state(e, "working")).await;
    let on = chat.set_bypass_opt_in(true).await.unwrap();
    assert!(on.opt_in && on.restart_at_next_message, "the turn goes on");
    assert_eq!(chat.set_permission_mode(BYPASS_MODE).await.unwrap(), Applied::NextStart);
    assert!(mode_requests(&h).is_empty(), "nothing was written: {:?}", mode_requests(&h));
    assert_eq!(chat.permission_mode(), BYPASS_MODE, "the pick waits for the restart");
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_ne!(done.payload["interrupted"], true);

    // The turn ended: the chat restarts by itself, with the flag, in Bypass.
    let n = rec.wait_from(from, "the restart notice", |e| notice(e, "bypassRestart")).await;
    assert!(n.payload["message"].as_str().unwrap().contains(APPROVALS), "{}", n.payload);
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["stopRequested"], true);
    let exited = rec.mark();
    let started = rec
        .wait_from(from, "the second process", |e| {
            e.kind == EventKind::ProcessStarted && e.payload["bypass"]["flag"] == true
        })
        .await;
    assert_eq!(started.payload["permissionMode"], BYPASS_MODE);
    rec.wait_from(exited, "idle again", |e| state(e, "idle")).await;
    // The new process logs its start as it comes up.
    for _ in 0..100 {
        if h.chat_starts().len() == 2 {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert_eq!(h.chat_starts().len(), 2);
    let start = h.chat_starts().last().cloned().unwrap();
    assert!(has_flag(&start));
    assert_eq!(argv_after(&start, "--permission-mode").as_deref(), Some(BYPASS_MODE));
    let prompts = h.log_events("stdin").iter().filter(|l| l["type"] == "user").count();
    assert_eq!(prompts, 1, "the restart wrote no message");
    assert_eq!(chat.permission_mode(), BYPASS_MODE);

    // Later picks go to the process with the flag at once, and the next message restarts nothing.
    assert_eq!(chat.set_permission_mode("default").await.unwrap(), Applied::Now);
    assert_eq!(chat.set_permission_mode(BYPASS_MODE).await.unwrap(), Applied::Now);
    turn(&chat, &mut rec, "hello").await;
    assert_eq!(h.chat_starts().len(), 2);
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_worktree_chat_gets_the_flag_too_but_a_removed_worktrees_chat_is_refused() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let w = worktree(&h);
    let session = worktree_session(&h, &profile, &w);
    let (chat, mut rec) = open(&h, &profile, &session, Some(&w), Some(BYPASS_MODE), true, false);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let start = &h.chat_starts()[0];
    assert!(has_flag(start));
    assert_eq!(argv_after(start, "--permission-mode").as_deref(), Some(BYPASS_MODE));
    assert_clean_settings(start);
    stop_and_check(&h, &chat, &mut rec).await;
    chat.close().await;

    // A removed worktree's chat can only be read: the opt-in and the pick are refused.
    let mut gone = w.clone();
    gone.removed_at = Some(Timestamp(2));
    let (chat, _rec) = open(&h, &profile, &session, Some(&gone), None, false, false);
    let err = chat.set_bypass_opt_in(true).await.unwrap_err();
    assert_eq!(error_code(&err), Some("bypassUnavailable"));
    assert!(err.to_string().contains("removed"), "{err}");
    chat.close().await;
    let (chat, _rec) = open(&h, &profile, &session, Some(&gone), None, true, false);
    let err = chat.set_permission_mode(BYPASS_MODE).await.unwrap_err();
    assert_eq!(error_code(&err), Some("bypassUnavailable"));
    assert!(mode_requests(&h).is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_policy_turns_bypass_off_from_any_scope() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let off = r#"{ "permissions": { "disableBypassPermissionsMode": "disable" } }"#;
    let user = profile.home_dir.clone().unwrap().join("settings.json");
    let project = h.project.path.join(".claude").join("settings.json");
    let local = h.project.path.join(".claude").join("settings.local.json");
    let managed = h.managed_dir().join("managed-settings.json");
    for (scope, file) in [("managed", &managed), ("user", &user), ("project", &project), ("local", &local)] {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, off).unwrap();
        let session = h.chat_session(&profile);
        // Turning it on is refused, with the reason.
        let (chat, rec) = open(&h, &profile, &session, None, None, false, false);
        let err = chat.set_bypass_opt_in(true).await.unwrap_err();
        assert_eq!(error_code(&err), Some("bypassUnavailable"), "{scope}");
        assert!(err.to_string().contains("policy"), "{scope}: {err}");
        assert!(!chat.bypass_opt_in());
        chat.close().await;
        // A chat opted in before the policy came launches without the flag, in Manual.
        let (chat, mut rec2) = open(&h, &profile, &session, None, Some(BYPASS_MODE), true, false);
        drop(rec);
        chat.launch().await.unwrap();
        chat_idle(&mut rec2).await;
        let started = rec2.seen.iter().find(|e| e.kind == EventKind::ProcessStarted).unwrap();
        assert_eq!(started.payload["bypass"]["blocked"], "policy", "{scope}");
        assert_eq!(started.payload["permissionMode"], "default", "{scope}");
        assert!(rec2.seen.iter().any(|e| notice(e, "bypassUnavailable")), "{scope}");
        assert!(rec2.seen.iter().any(|e| e.kind == EventKind::PolicyViewChanged), "{scope}");
        assert_no_bypass(h.chat_starts().last().unwrap());
        let err = chat.set_permission_mode(BYPASS_MODE).await.unwrap_err();
        assert_eq!(error_code(&err), Some("bypassUnavailable"), "{scope}");
        stop_and_check(&h, &chat, &mut rec2).await;
        chat.close().await;
        std::fs::remove_file(file).unwrap();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_clis_own_refusal_is_shown_as_it_is() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_BYPASS_DISABLED", "1")).await;
    let profile = h.signed_in_profile().await;
    let session = h.chat_session(&profile);
    // Monolith reads no policy here (server-managed, `--restricted`): the opt-in is taken
    // and the flag goes; the CLI refuses the switch, and its text comes back unchanged.
    let (chat, mut rec) = open(&h, &profile, &session, None, None, true, false);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    assert!(has_flag(&h.chat_starts()[0]));
    let err = chat.set_permission_mode(BYPASS_MODE).await.unwrap_err();
    assert_eq!(error_code(&err), Some("modeRefused"));
    let cli = "Cannot set permission mode to bypassPermissions: bypass permissions mode is disabled by your settings (permissions.disableBypassPermissionsMode)";
    assert!(err.to_string().contains(cli), "{err}");
    assert_eq!(chat.permission_mode(), "default", "a refused mode is not kept");
    assert_eq!(h.log_events("set_permission_mode_refused")[0]["reason"], "disabled");

    // A launch in Bypass (the pick made while no process ran): the CLI refuses to start,
    // and its message is the error the chat shows. Nothing retries.
    stop_and_check(&h, &chat, &mut rec).await;
    assert_eq!(chat.set_permission_mode(BYPASS_MODE).await.unwrap(), Applied::NextStart);
    let from = rec.mark();
    assert!(chat.send(text("hello")).await.is_err());
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    let shown = exit.payload["error"].as_str().unwrap_or_default().to_string();
    assert!(
        shown
            .contains("bypassPermissions mode is disabled by your settings (permissions.disableBypassPermissionsMode)"),
        "{}",
        exit.payload
    );
    assert_eq!(h.chat_starts().len(), 2, "no retry");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_runtime_file_change_ends_a_bypass_chat() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let session = h.chat_session(&profile);
    let (chat, mut rec) = open(&h, &profile, &session, None, Some(BYPASS_MODE), true, false);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let start = h.chat_starts()[0].clone();
    assert!(has_flag(&start));
    // The agent (or anything) edits Monolith's --settings file while the chat runs.
    let file = argv_after(&start, "--settings").unwrap();
    std::fs::write(&file, r#"{ "permissions": { "defaultMode": "bypassPermissions" } }"#).unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(2_100)).await;
    let from = rec.mark();
    let _ = chat.send(text("hello")).await;
    let n = rec.wait_from(from, "the end notice", |e| notice(e, "bypassEnded")).await;
    assert!(n.payload["message"].as_str().unwrap().contains(APPROVALS), "{}", n.payload);
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["refused"], "runtimeFilesChanged");
    assert!(
        rec.seen[from..].iter().any(|e| e.kind == EventKind::Warning && e.payload["code"] == "runtimeFilesChanged")
    );
    assert!(!chat.is_running());
    // The next message starts a new process with new files (generated again).
    turn(&chat, &mut rec, "are you back").await;
    let again = h.chat_starts().last().cloned().unwrap();
    assert!(has_flag(&again));
    assert_clean_settings(&again);
    stop_and_check(&h, &chat, &mut rec).await;
}
