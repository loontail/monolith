//! Structured tool results and the attachment store end to end (W2-09): a sent image and
//! a tool-result screenshot are stored by hash before their events go out, the events
//! carry references (never the data), and after a restart the history's references still
//! resolve to thumbnails.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::io::Cursor;

use common::chat::*;
use common::*;
use monolith_adapter_claude::attachments::{self, sha256_hex};
use monolith_adapter_claude::structured::{ChatAttachment, ChatMessage, ChatRequest};
use monolith_core::{EventKind, SessionHandle};
use serde_json::Value;

fn png(w: u32, h: u32) -> Vec<u8> {
    let img = image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x % 251) as u8, (y % 241) as u8, 120]));
    let mut out = Vec::new();
    img.write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png).unwrap();
    out
}

fn b64(data: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in data.chunks(3) {
        let n =
            (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
        for i in 0..4 {
            out.push(if i <= c.len() { A[((n >> (18 - 6 * i)) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

fn dims(bytes: &[u8]) -> (u32, u32) {
    let img = image::load_from_memory(bytes).unwrap();
    (img.width(), img.height())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_sent_image_and_a_screenshot_are_kept_and_resolve_after_a_restart() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let session = h.chat_session(&profile);
    let request = |adapter: &std::sync::Arc<monolith_adapter_claude::ClaudeAdapter>, resume: bool| {
        adapter
            .open_chat(ChatRequest {
                start: h.start_request(&profile, session.clone()),
                trusted_fingerprint: Some(h.trusted()),
                resume,
                ultracode: false,
                add_dirs: Vec::new(),
                bypass_opt_in: false,
                extensions: Default::default(),
                probe: false,
            })
            .unwrap()
    };
    let chat = request(&h.adapter, false);
    let mut rec = Recorder::of(&chat);
    chat.launch().await.unwrap();
    chat_idle(&mut rec).await;

    let sent = png(300, 200);
    let from = rec.mark();
    chat.send(ChatMessage {
        text: "take a screenshot of this".into(),
        attachments: vec![ChatAttachment {
            name: "mockup.png".into(),
            media_type: "image/png".into(),
            data_base64: b64(&sent),
        }],
    })
    .await
    .unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;

    // The prompt names its image by hash; the file was written before the event went out.
    let prompt = rec.seen[from..].iter().find(|e| e.kind == EventKind::UserPrompt).unwrap().clone();
    let r = &prompt.payload["attachments"][0];
    assert_eq!(r["hash"], sha256_hex(&sent).as_str());
    assert_eq!((r["stored"].as_bool(), r["original"].as_bool()), (Some(true), Some(true)));
    assert_eq!((r["width"].as_u64(), r["height"].as_u64()), (Some(300), Some(200)));
    assert!(!prompt.payload.to_string().contains(&b64(&sent)[..64]), "no image data in the event");

    // The screenshot: an image reference on the result and the MCP projection.
    let shot = rec.seen[from..]
        .iter()
        .find(|e| e.kind == EventKind::ToolCallFinished && e.payload["structured"]["kind"] == "mcp")
        .expect("the screenshot's result")
        .clone();
    let s = &shot.payload["result"]["attachments"][0];
    assert_eq!(s["stored"], true);
    assert_eq!((s["width"].as_u64(), s["height"].as_u64()), (Some(1280), Some(800)));
    assert_eq!(shot.payload["result"]["images"], 1);
    assert_eq!(shot.payload["structured"]["v"], 1);
    assert_eq!(shot.payload["structured"]["resourceLinks"][0]["name"], "screenshot.png");
    let shot_hash = s["hash"].as_str().unwrap().to_string();
    let dir = attachments::session_dir(&h.paths, &profile.id, chat.session_id()).unwrap();
    assert!(dir.join(&shot_hash).is_file(), "the original");
    let thumb = attachments::thumbnail(&dir, &shot_hash).unwrap();
    assert_eq!(dims(&thumb), (1024, 640), "a thumbnail of at most 1024 px");
    // Every other call of the turn carries no image and its text as before.
    assert!(
        rec.seen[from..]
            .iter()
            .filter(|e| e.kind == EventKind::ToolCallFinished && e.payload["toolUseId"] != shot.payload["toolUseId"])
            .all(|e| e.payload["result"].get("attachments").is_none())
    );
    stop_and_check(&h, &chat, &mut rec).await;
    let history: Vec<monolith_core::Event> = rec.seen.clone();
    drop(chat);

    // "Restart": a new adapter over the same data root opens the chat again. The stored
    // history's references still resolve, and a resumed turn adds to the same folder.
    let adapter = h.with_options(Options::default());
    let again = request(&adapter, true);
    let mut rec = Recorder::of(&again);
    let refs: Vec<&Value> = history
        .iter()
        .flat_map(|e| {
            e.payload["attachments"]
                .as_array()
                .into_iter()
                .flatten()
                .chain(e.payload["result"]["attachments"].as_array().into_iter().flatten())
        })
        .collect();
    assert_eq!(refs.len(), 2, "{refs:?}");
    for r in refs {
        let bytes = attachments::thumbnail(&dir, r["hash"].as_str().unwrap()).unwrap();
        assert!(dims(&bytes).0 <= 1024);
    }
    assert_eq!(attachments::thumbnail(&dir, &sha256_hex(&sent)).unwrap(), sent, "a small image is its own thumbnail");
    let from = rec.mark();
    again
        .send(ChatMessage {
            text: "same image again".into(),
            attachments: vec![ChatAttachment {
                name: "again.png".into(),
                media_type: "image/png".into(),
                data_base64: b64(&sent),
            }],
        })
        .await
        .unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let files: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap())
        .filter(|e| e.file_type().unwrap().is_file())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(files.len(), 2, "one stored file per hash: {files:?}");
    stop_and_check(&h, &again, &mut rec).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn tool_results_carry_structured_projections_and_unknown_shapes_are_dropped() {
    let h =
        Harness::new(Options::default().knob("FAKE_CLAUDE_READ", "image").knob("FAKE_CLAUDE_SCREENSHOT_PX", "640x400"))
            .await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("read tool agent")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let finished: Vec<&monolith_core::Event> =
        rec.seen[from..].iter().filter(|e| e.kind == EventKind::ToolCallFinished).collect();
    let kind_of = |k: &str| finished.iter().find(|e| e.payload["structured"]["kind"] == k).copied();
    let read = kind_of("read").expect("the Read of an image");
    assert_eq!(read.payload["structured"]["type"], "image");
    assert_eq!(read.payload["structured"]["dimensions"]["originalWidth"], 640);
    let hash = read.payload["structured"]["hash"].as_str().unwrap();
    assert_eq!(read.payload["result"]["attachments"][0]["hash"], hash, "the block and the Read data are one image");
    let shell = kind_of("shell").expect("the Bash call");
    assert_eq!(shell.payload["structured"]["interrupted"], false);
    let agent = kind_of("agent").expect("the Agent call");
    assert_eq!(agent.payload["structured"]["status"], "completed");
    assert_eq!(agent.payload["structured"]["toolStats"]["readCount"], 1);
    assert!(agent.payload["structured"].get("prompt").is_none());
    stop_and_check(&h, &chat, &mut rec).await;

    // Every tool answers with a shape this version does not know: nothing breaks.
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_TOOL_USE_RESULT", "unknown")).await;
    let profile = h.signed_in_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let from = rec.mark();
    chat.send(text("read tool agent")).await.unwrap();
    rec.next_kind(from, EventKind::TurnCompleted).await;
    let finished: Vec<&monolith_core::Event> =
        rec.seen[from..].iter().filter(|e| e.kind == EventKind::ToolCallFinished).collect();
    assert!(finished.len() >= 3);
    assert!(finished.iter().all(|e| e.payload.get("structured").is_none()));
    assert!(finished.iter().any(|e| e.payload["result"]["text"].as_str().is_some_and(|t| t.contains("Fake project"))));
    assert!(rec.seen[from..].iter().all(|e| e.kind != EventKind::Warning), "dropped without a warning");
    stop_and_check(&h, &chat, &mut rec).await;
}
