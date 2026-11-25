//! Worktree chats (roadmap W2-11, docs/design/worktrees.md) with fake-claude on the
//! structured transport: the chat runs at the project's place inside the worktree (the
//! fake reports its cwd), its file tools may not edit the main checkout (deny rules in
//! `--settings` and in `--disallowedTools`, only the latter under a managed
//! `allowManagedPermissionRulesOnly`), it gets the worktree's ports, and the worktree
//! folder needs its own trust.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::path::{Path, PathBuf};

use common::chat::*;
use common::*;
use monolith_adapter_claude::adapter::{error_code, normalize_cwd};
use monolith_adapter_claude::structured::{ChatRequest, ChatSession};
use monolith_core::{EventKind, PortRange, Profile, ProjectId, Timestamp, Worktree, WorktreeId};

/// A worktree of the harness project, as worktree_create records it (the folder is made
/// here; git itself is covered by monolith-git and the desktop tests).
fn worktree(h: &Harness) -> Worktree {
    let root = h.paths.worktrees().join("abc123def456").join("cedar-3f2");
    std::fs::create_dir_all(root.join("packages").join("app")).unwrap();
    std::fs::write(root.join(".git"), "gitdir: elsewhere\n").unwrap();
    std::fs::create_dir_all(h.project.path.join("packages").join("app")).unwrap();
    Worktree {
        id: WorktreeId::new("wt-test"),
        project_id: ProjectId::new("p1"),
        path: root,
        branch: "monolith/cedar-3f2".into(),
        base: "main".into(),
        base_commit: Some("1111".into()),
        main_checkout: h.project.path.clone(),
        subdir: r"packages\app".into(),
        ports: Some(PortRange { start: 41_020, count: 10 }),
        created_at: Timestamp(1),
        removed_at: None,
    }
}

fn fingerprint(dir: &Path) -> String {
    monolith_adapter_claude::trust::inspect(&normalize_cwd(dir).unwrap()).fingerprint
}

fn open(h: &Harness, profile: &Profile, w: &Worktree, trusted: Option<String>) -> (ChatSession, Recorder) {
    let mut start = h.start_request(profile, h.chat_session(profile));
    start.worktree = Some(w.clone());
    let chat = h
        .adapter
        .open_chat(ChatRequest {
            start,
            trusted_fingerprint: trusted,
            resume: false,
            ultracode: false,
            add_dirs: Vec::new(),
            bypass_opt_in: false,
            extensions: Default::default(),
            probe: false,
        })
        .unwrap();
    let rec = Recorder::of(&chat);
    (chat, rec)
}

fn argv(start: &serde_json::Value) -> Vec<String> {
    start["argv"].as_array().unwrap().iter().map(|a| a.as_str().unwrap().to_string()).collect()
}

/// The values after `--disallowedTools` up to the next flag.
fn disallowed(start: &serde_json::Value) -> Vec<String> {
    let a = argv(start);
    let i = a.iter().position(|x| x == "--disallowedTools").expect("--disallowedTools");
    a[i + 1..].iter().take_while(|x| !x.starts_with("--")).cloned().collect()
}

fn settings_deny(start: &serde_json::Value) -> Vec<String> {
    let file = PathBuf::from(argv_after(start, "--settings").unwrap());
    let v: serde_json::Value = serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap();
    v["permissions"]["deny"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().to_string()).collect()
}

fn checkout_rules(h: &Harness) -> Vec<String> {
    let base = monolith_adapter_claude::plugin::permission_path(&normalize_cwd(&h.project.path).unwrap()).unwrap();
    vec![format!("Edit({base}/**)"), format!("Write({base}/**)")]
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_worktree_chat_runs_in_the_worktree_and_cannot_edit_the_main_checkout() {
    let h = Harness::new(Options::default()).await;
    std::fs::create_dir_all(h.project.path.join(".git")).unwrap();
    let profile = h.signed_in_profile().await;
    let w = worktree(&h);
    let (chat, mut rec) = open(&h, &profile, &w, Some(fingerprint(&w.chat_dir())));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    let init = rec.next_kind(from, EventKind::VendorSessionStarted).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;
    chat_idle(&mut rec).await;

    // fake-claude reports the cwd it runs in: the project's place inside the worktree.
    let cwd = normalize_cwd(&w.chat_dir()).unwrap();
    assert_eq!(init.payload["cwd"].as_str().map(PathBuf::from), Some(cwd.clone()));
    let started = rec.seen.iter().find(|e| e.kind == EventKind::ProcessStarted).unwrap();
    assert_eq!(started.payload["cwd"].as_str().map(PathBuf::from), Some(cwd.clone()));
    let start = &h.chat_starts()[0];
    assert_eq!(start["cwd"].as_str().map(PathBuf::from), Some(cwd));
    // Edit and Write of the main checkout are denied in the settings and on the command line.
    let rules = checkout_rules(&h);
    let deny = settings_deny(start);
    let flag = disallowed(start);
    for r in &rules {
        assert!(deny.contains(r), "{r} not in the settings: {deny:?}");
        assert!(flag.contains(r), "{r} not in --disallowedTools: {flag:?}");
    }
    assert!(!deny.iter().chain(&flag).any(|r| r.contains("worktrees")), "the worktree itself stays writable");
    // The worktree's ports.
    assert_eq!(start["env"]["PORT"], "41020");
    assert_eq!(start["env"]["MONOLITH_PORT_RANGE"], "41020-41029");
    stop_and_check(&h, &chat, &mut rec).await;

    // The organization allows managed permission rules only: settings rules are ignored,
    // so the rules travel on the command line alone (amendments CLO-26).
    std::fs::write(h.managed_dir().join("managed-settings.json"), r#"{ "allowManagedPermissionRulesOnly": true }"#)
        .unwrap();
    let from = rec.mark();
    chat.send(text("are you back")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let start = &h.chat_starts()[1];
    let deny = settings_deny(start);
    let flag = disallowed(start);
    for r in &rules {
        assert!(!deny.contains(r), "{r} should not be in the settings under rules-only: {deny:?}");
        assert!(flag.contains(r), "{r} not in --disallowedTools: {flag:?}");
    }
    stop_and_check(&h, &chat, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_worktree_folder_needs_its_own_trust() {
    let h = Harness::new(Options::default()).await;
    std::fs::create_dir_all(h.project.path.join(".git")).unwrap();
    let profile = h.signed_in_profile().await;
    let w = worktree(&h);
    // A worktree whose folder runs something the project folder does not.
    std::fs::write(w.chat_dir().join(".mcp.json"), r#"{ "mcpServers": { "x": { "command": "x" } } }"#).unwrap();
    // The project's trust does not cover the worktree.
    let (chat, _rec) = open(&h, &profile, &w, Some(h.trusted()));
    let err = chat.launch().await.unwrap_err();
    assert_eq!(error_code(&err), Some("trustRequired"), "{err}");
    assert!(h.chat_starts().is_empty(), "nothing was spawned");
    chat.close().await;
    // Trusted for exactly what the worktree folder runs: it starts.
    let (chat, mut rec) = open(&h, &profile, &w, Some(fingerprint(&w.chat_dir())));
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;
    stop_and_check(&h, &chat, &mut rec).await;
}
