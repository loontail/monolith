//! What a folder's Git profile changes in a chat's environment (docs/design/redesign/
//! git-profiles.md 6.14): exactly the two variables and the four removals, asked at every start,
//! and a process whose folder's profile changed ends like an idle one.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use common::chat::*;
use common::*;
use monolith_adapter_claude::structured::UserAction;
use monolith_core::git_profile::{TOOL_ENV_SET, TOOL_ENV_UNSET};
use monolith_core::{EventKind, SessionHandle, ToolEnv, ToolEnvChange};
use serde_json::Value;

#[derive(Default)]
struct Profiles(Mutex<ToolEnvChange>);

impl Profiles {
    fn set(&self, folder: Option<&str>) {
        let dir = |name: &str, folder: &str| (name.to_string(), format!(r"D:\mono\git\{folder}"));
        *self.0.lock().unwrap() = match folder {
            Some(f) => ToolEnvChange {
                set: TOOL_ENV_SET.iter().map(|n| dir(n, f)).collect(),
                unset: TOOL_ENV_UNSET.iter().map(|n| (*n).to_string()).collect(),
            },
            None => ToolEnvChange::default(),
        };
    }
}

impl ToolEnv for Profiles {
    fn for_folder(&self, cwd: &Path) -> ToolEnvChange {
        assert!(cwd.ends_with("project"), "the chat's folder: {}", cwd.display());
        self.0.lock().unwrap().clone()
    }
}

fn names(start: &Value) -> Vec<String> {
    let mut names: Vec<String> =
        start["env_names"].as_array().unwrap().iter().map(|n| n.as_str().unwrap().to_string()).collect();
    names.sort();
    names
}

fn options() -> Options {
    let mut options = Options::default();
    for name in ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL", "GIT_EDITOR"] {
        options.extra_env.push((name.to_string(), "of the users block".to_string()));
    }
    options
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_chat_gets_exactly_what_its_folders_profile_changes() {
    let h = Harness::new(options()).await;
    let profiles = Arc::new(Profiles::default());
    h.adapter.set_tool_env(Arc::clone(&profiles) as Arc<dyn ToolEnv>);
    let profile = h.signed_in_profile().await;
    let by = UserAction::clicked("git_identity_set");

    // Nobody's folder: the user's block.
    let (chat, mut rec) = h.started_chat(&profile).await;
    let plain = names(&h.chat_starts()[0]);
    assert!(plain.contains(&"GIT_AUTHOR_NAME".to_string()) && !plain.contains(&"GH_CONFIG_DIR".to_string()));

    // The pick: the idle chat ends without a byte, and its next message starts it with the rest.
    let stdin = h.log_events("stdin").len();
    chat.follow_tool_env(&by).await;
    assert!(chat.is_running(), "nothing changed");
    profiles.set(Some("ab12"));
    let from = rec.mark();
    chat.follow_tool_env(&by).await;
    assert!(chat.wait_stopped(Duration::from_secs(8)).await);
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!((&exit.payload["exitCode"], &exit.payload["idleExit"]), (&0.into(), &true.into()));
    assert_eq!(h.log_events("stdin").len(), stdin, "closing stdin writes nothing");
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    let start = h.chat_starts().pop().unwrap();
    let mut expected: Vec<String> = plain.iter().filter(|n| !TOOL_ENV_UNSET.contains(&n.as_str())).cloned().collect();
    expected.extend(TOOL_ENV_SET.iter().map(|n| (*n).to_string()));
    expected.sort();
    assert_eq!(names(&start), expected);
    for name in TOOL_ENV_SET {
        assert_eq!(start["env"][*name], r"D:\mono\git\ab12");
    }
    chat.follow_tool_env(&by).await;
    assert!(chat.is_running(), "it has what the folder has");
    chat.terminate().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_working_chat_ends_after_its_turn() {
    let h = Harness::new(options().knob("FAKE_CLAUDE_STEP_MS", "200")).await;
    let profiles = Arc::new(Profiles::default());
    h.adapter.set_tool_env(Arc::clone(&profiles) as Arc<dyn ToolEnv>);
    let profile = h.signed_in_profile().await;
    let by = UserAction::clicked("git_identity_set");
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("slow please")).await.unwrap();
    rec.wait_from(from, "working", |e| state(e, "working")).await;
    profiles.set(Some("ab12"));
    chat.follow_tool_env(&by).await;
    assert!(chat.is_running() && !chat.may_close(), "the turn goes on");
    let done = rec.next_kind(from, EventKind::TurnCompleted).await;
    assert_ne!(done.payload["interrupted"], true);
    let exit = rec.next_kind(from, EventKind::ProcessExited).await;
    assert_eq!(exit.payload["idleExit"], true);

    // Back before the end of a turn: it stays.
    let from = rec.mark();
    chat.send(text("slow please")).await.unwrap();
    rec.wait_from(from, "working", |e| state(e, "working")).await;
    profiles.set(None);
    chat.follow_tool_env(&by).await;
    profiles.set(Some("ab12"));
    chat.follow_tool_env(&by).await;
    rec.next_kind(from, EventKind::TurnCompleted).await;
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert!(chat.is_running());
    chat.terminate().await.unwrap();
}
