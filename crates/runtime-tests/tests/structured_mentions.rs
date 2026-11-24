//! W3-06b end to end against fake-claude: the composer's `@` picker. `file_suggestions` goes
//! out only from the picker's view (decision D1 (a)): one request per call, none sooner than
//! 100 ms after the last, none for a query it cannot send, none without a ready process; a
//! chat with only the composer on screen writes none. Counted on the fake's stdin.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::chat::*;
use common::*;
use dardanus_adapter_claude::adapter::error_code;
use dardanus_adapter_claude::structured::{FileSuggestion, ViewOpen};

fn suggestion_requests(h: &Harness) -> usize {
    h.log_events("stdin")
        .into_iter()
        .filter(|l| l["type"] == "control_request" && l["subtype"] == "file_suggestions")
        .count()
}

fn view() -> ViewOpen {
    ViewOpen::visible("session_file_suggestions")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_at_picker_asks_the_cli_only_while_it_shows_and_within_its_rate() {
    let h = Harness::new(Options::default()).await;
    std::fs::create_dir_all(h.project.path.join("src")).unwrap();
    std::fs::write(h.project.path.join("src").join("main.rs"), "fn main() {}\n").unwrap();
    std::fs::write(h.project.path.join("README.md"), "# project\n").unwrap();
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("hello")).await.unwrap();
    rec.wait_from(from, "idle", |e| state(e, "idle")).await;
    // Only the composer on screen: no request.
    assert_eq!(suggestion_requests(&h), 0);

    // The picker shows: one request, the CLI's matches as paths.
    let got = chat.file_suggestions(&view(), "srma").await.unwrap();
    assert_eq!(got, [FileSuggestion { path: "src/main.rs".into(), is_dir: false }]);
    assert_eq!(suggestion_requests(&h), 1);

    // Sooner than the floor: refused without a write.
    let e = chat.file_suggestions(&view(), "srm").await.unwrap_err();
    assert_eq!(error_code(&e), Some("tooSoon"));
    assert_eq!(suggestion_requests(&h), 1);

    // The next pause in the typing: one more.
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    let got = chat.file_suggestions(&view(), "").await.unwrap();
    assert!(got.contains(&FileSuggestion { path: "src/".into(), is_dir: true }), "{got:?}");
    assert!(got.contains(&FileSuggestion { path: "README.md".into(), is_dir: false }), "{got:?}");
    assert_eq!(suggestion_requests(&h), 2);

    // A query it cannot send is refused before anything is written.
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    let e = chat.file_suggestions(&view(), "a\u{0007}b").await.unwrap_err();
    assert_eq!(error_code(&e), Some("invalidQuery"));
    let e = chat.file_suggestions(&view(), &"x".repeat(201)).await.unwrap_err();
    assert_eq!(error_code(&e), Some("invalidQuery"));
    assert_eq!(suggestion_requests(&h), 2);
    // The fake logs the query's length only.
    assert!(h.log_events("file_suggestions").iter().all(|l| l.get("query").is_none()));
    stop_and_check(&h, &chat, &mut rec).await;

    // No process: nothing is written and the chat does not start.
    let e = chat.file_suggestions(&view(), "src").await.unwrap_err();
    assert_eq!(error_code(&e), Some("notRunning"));
    assert_eq!(suggestion_requests(&h), 2);
}
