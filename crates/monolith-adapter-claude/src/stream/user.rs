//! `user` messages: tool results (bounded for storage) and user text the CLI emits
//! itself (subagent prompts, synthetic and injected messages).
//!
//! A finished call carries its `tool_use_result` as a bounded, version-tagged
//! `structured` projection when the shape is known (`results.rs`), and its image
//! blocks (and a Read's image) as `result.attachments` references; the images themselves
//! go to [`Mapped::attachments`] for the chat to store by hash.
//!
//! An Agent call that returns `tool_use_result.status` `async_launched` (a background
//! subagent, the `-p` default) or `remote_launched` (a cloud session) has not ended: its
//! `toolCallFinished` carries `background` and no `subagentStopped` follows; the
//! subagent ends with its task's `system/task_notification` (`tasks.rs`, `taskEnded`).
//! A `subagentBackgrounded` event follows its `toolCallFinished`,
//! as it does for a foreground Agent call the user moved to the background.
//!
//! Main-thread scheduling results feed the schedule (`schedule.rs`) and TaskCreate,
//! TaskUpdate and TaskList the checklist (`checklist.rs`). Turns a peer session or a channel
//! injected arrive as `isReplay` user messages and become labelled `userMessage` events
//! (`injected: true`); Monolith's own messages echoed back stay dropped.

use monolith_core::{EventKind, ItemId, Timestamp};
use serde_json::{Value, json};

use super::tools::is_subagent_tool;
use super::{MAX_RESULT_BYTES, Mapped, StreamMapper, clean_text, results, s, truncate};
use crate::attachments::{MAX_IMAGES_PER_RESULT, NewAttachment, Origin};

/// The note the CLI writes into the conversation when the user interrupts (b1-main:157):
/// its own text, not a message. The turn's end says it was interrupted.
fn is_interrupt_note(text: &str) -> bool {
    matches!(text.trim(), "[Request interrupted by user]" | "[Request interrupted by user for tool use]")
}

/// How a background Agent launch reports itself: `(status, task id)`, where the task id is
/// `agentId` (`async_launched`) or `taskId` (`remote_launched`), or None for any other
/// result (a `completed` report, no structured result).
fn background_launch(structured: Option<&Value>) -> Option<(&'static str, Option<String>)> {
    let r = structured?;
    let status = match s(r, "status")? {
        "async_launched" => "async_launched",
        "remote_launched" => "remote_launched",
        _ => return None,
    };
    let task = s(r, "agentId").or_else(|| s(r, "taskId")).filter(|t| !t.is_empty()).map(clean_text);
    Some((status, task))
}

/// The file a shell's background launch names for its output, cut at `<task id>.output` (a
/// path may hold spaces), or None.
// shape: "Command running in background with ID: b4x6ulr4d. Output is being written to:
// C:\…\tmp\claude\<project>\<conversation>\tasks\b4x6ulr4d.output. You will be notified …"
// (b3-background:26, d1-wallclock, d2-stdin-closed); a command that outran its timeout says
// "… was moved to the background (ID: …). Output is being written to: …" the same way.
fn named_output_file(text: &str, task_id: &str) -> Option<String> {
    const SAYS: &str = "Output is being written to: ";
    let rest = &text[text.find(SAYS)? + SAYS.len()..];
    let name = format!("{task_id}.output");
    let at = rest.find(&name)?;
    let folder = rest[..at].trim_start();
    if !folder.ends_with(['\\', '/']) || folder.contains(['\n', '\r']) {
        return None;
    }
    let path = format!("{folder}{name}");
    (path.len() <= 1024).then_some(path)
}

/// The text of a tool result's `content` (a string or text blocks), the number of image
/// blocks, and the total text size.
fn result_text(content: Option<&Value>) -> (String, usize) {
    match content {
        Some(Value::String(t)) => (t.clone(), 0),
        Some(Value::Array(blocks)) => {
            let mut text = String::new();
            let mut images = 0;
            for b in blocks {
                match s(b, "type") {
                    Some("text") => {
                        if !text.is_empty() {
                            text.push('\n');
                        }
                        text.push_str(s(b, "text").unwrap_or(""));
                    }
                    Some("image") => images += 1,
                    _ => {}
                }
            }
            (text, images)
        }
        Some(other) if !other.is_null() => (other.to_string(), 0),
        _ => (String::new(), 0),
    }
}

/// The base64 data of a tool result's image blocks.
// shape: the Messages API image block `{type: "image", source: {type: "base64",
// media_type, data}}` that tool results carry (TS:1829; Read of an image, MCP screenshots);
// an MCP-style `{type: "image", data, mimeType}` is read too.
fn image_data(content: Option<&Value>) -> Vec<&str> {
    let Some(Value::Array(blocks)) = content else { return Vec::new() };
    blocks
        .iter()
        .filter(|b| s(b, "type") == Some("image"))
        .filter_map(|b| {
            let src = b.get("source");
            match src.and_then(|x| s(x, "type")) {
                Some("base64") => src.and_then(|x| s(x, "data")),
                Some(_) => None,
                None => s(b, "data"),
            }
        })
        .collect()
}

/// The bounded result payload of `toolCallFinished`.
pub fn result_payload(content: Option<&Value>) -> Value {
    let (text, images) = result_text(content);
    let bytes = text.len();
    let (kept, truncated) = truncate(&text, MAX_RESULT_BYTES);
    let mut r = json!({ "text": clean_text(kept), "truncated": truncated, "bytes": bytes });
    if images > 0 {
        r["images"] = json!(images);
    }
    r
}

impl StreamMapper {
    /// One `tool_result` block; `structured` is the message's `tool_use_result`, `parent`
    /// the subagent call it belongs to.
    pub(super) fn tool_result(
        &mut self,
        block: &Value,
        structured: Option<&Value>,
        parent: Option<&str>,
        ts: Timestamp,
        out: &mut Mapped,
    ) {
        let id = s(block, "tool_use_id").unwrap_or("").to_string();
        let call = self.tools.remove(&id);
        let is_error = block.get("is_error").and_then(Value::as_bool).unwrap_or(false);
        let subagent = call.as_ref().is_some_and(|c| is_subagent_tool(&c.name));
        // A foreground Agent call the user moved to the background (`task_updated`
        // `is_backgrounded`): its result is not its subagent's end either.
        let moved = self.background.iter().find(|(_, c)| **c == id).map(|(t, _)| t.clone());
        let background = if subagent && !is_error {
            background_launch(structured).or_else(|| moved.map(|t| ("moved", Some(t))))
        } else {
            None
        };
        let name = call.as_ref().map_or(String::new(), |c| c.name.clone());
        let hooked = matches!(
            name.as_str(),
            "ScheduleWakeup" | "CronCreate" | "CronDelete" | "CronList" | "TaskCreate" | "TaskUpdate" | "TaskList"
        );
        let mut kept_projection: Option<Value> = None;
        let mut e = if is_error {
            let (text, _) = result_text(block.get("content"));
            let (kept, _) = truncate(&text, MAX_RESULT_BYTES);
            self.event(ts, EventKind::ToolCallFailed, json!({ "toolUseId": id, "error": clean_text(kept) }))
        } else {
            let mut result = result_payload(block.get("content"));
            let mut projected = structured.and_then(|r| results::project(&name, r));
            // The images: the result's image blocks, and a Read's image data (most often
            // the same bytes, so the same hash).
            let mut images: Vec<NewAttachment> = image_data(block.get("content"))
                .into_iter()
                .take(MAX_IMAGES_PER_RESULT)
                .filter_map(|d| NewAttachment::from_base64(d, Origin::Tool))
                .collect();
            if name == "Read"
                && let Some((_, data)) = structured.and_then(results::read_image)
                && let Some(a) = NewAttachment::from_base64(data, Origin::Tool)
            {
                if let Some(v) = projected.as_mut() {
                    v["hash"] = json!(a.hash);
                }
                images.push(a);
            }
            let mut refs: Vec<Value> = Vec::new();
            for a in images {
                if refs.iter().any(|r| r["hash"] == a.hash.as_str()) {
                    continue;
                }
                refs.push(a.reference());
                out.attachments.push(a);
            }
            if !refs.is_empty() {
                result["attachments"] = Value::Array(refs);
            }
            let mut p = json!({ "toolUseId": id, "result": result });
            if hooked {
                kept_projection.clone_from(&projected);
            }
            if let Some(v) = projected {
                p["structured"] = v;
            }
            if let Some(c) = &call {
                p["durationMs"] = json!((ts.0 - c.started.0).max(0));
            }
            if let Some((status, task)) = &background {
                p["background"] = json!({ "status": status, "taskId": task });
            }
            self.event(ts, EventKind::ToolCallFinished, p)
        };
        e.item_id = Some(ItemId::new(id.clone()));
        let mut after = Vec::new();
        if let Some((status, task)) = &background {
            // Launched, not ended: the subagent runs on until its task's notification.
            let task = task.clone().unwrap_or_else(|| id.clone());
            self.background.insert(task.clone(), id.clone());
            self.launched(&task, &id, out);
            if *status != "moved" {
                after.push(self.event(
                    ts,
                    EventKind::Other("subagentBackgrounded".into()),
                    json!({ "toolUseId": id, "taskId": task, "via": "launch", "status": status }),
                ));
            }
        } else if let Some(c) = &call
            && subagent
        {
            out.events.push(self.event(
                ts,
                EventKind::SubagentStopped,
                json!({ "toolUseId": id, "agentType": c.agent_type, "description": c.description, "failed": is_error }),
            ));
        }
        out.events.push(e);
        out.events.extend(after);
        // A shell in the background: the file its result names is where its output goes while
        // it runs (the task's end names it again).
        if !is_error
            && let Some(task) = structured.and_then(|r| super::tasks::id(r, "backgroundTaskId"))
            && let Some(path) = named_output_file(&result_text(block.get("content")).0, &task)
        {
            self.note_output_file(&task, path);
        }
        if hooked && !is_error {
            let main = parent.is_none() && self.call_info.get(&id).is_none_or(|i| i.parent.is_none());
            self.schedule_result(&name, &id, kept_projection.as_ref(), main, ts, out);
            self.checklist_result(&name, &id, kept_projection.as_ref(), ts, out);
        }
        self.call_info.remove(&id);
    }

    pub(super) fn user(&mut self, v: &Value, ts: Timestamp, out: &mut Mapped) {
        let origin = v.get("origin").and_then(|o| o.get("kind")).and_then(Value::as_str);
        // Replays: Monolith's own messages echoed back are dropped; a turn a peer session or
        // a channel injected is shown, labelled (TS:1858).
        let injected = v.get("isReplay").and_then(Value::as_bool) == Some(true);
        if injected && !matches!(origin, Some("peer" | "channel")) {
            return;
        }
        let parent = Self::parent(v);
        let content = v.get("message").and_then(|m| m.get("content"));
        let mut texts = Vec::new();
        match content {
            Some(Value::String(t)) => texts.push(t.clone()),
            Some(Value::Array(blocks)) => {
                for b in blocks {
                    match s(b, "type") {
                        Some("tool_result") => {
                            self.tool_result(b, v.get("tool_use_result"), parent.as_deref(), ts, out);
                        }
                        Some("text") => texts.push(s(b, "text").unwrap_or("").to_string()),
                        _ => {}
                    }
                }
            }
            _ => {}
        }
        texts.retain(|t| !is_interrupt_note(t));
        if texts.is_empty() {
            return;
        }
        let text = texts.join("\n");
        let (kept, truncated) = truncate(&text, MAX_RESULT_BYTES);
        let name = if parent.is_some() { "subagentPrompt" } else { "userMessage" };
        let mut p = json!({
            "text": clean_text(kept),
            "truncated": truncated,
            "parentToolUseId": parent,
            "synthetic": v.get("isSynthetic").and_then(Value::as_bool).unwrap_or(false),
            "origin": origin.map(|o| clean_text(truncate(o, 64).0)),
        });
        if injected {
            p["injected"] = Value::Bool(true);
        }
        out.events.push(self.event(ts, EventKind::Other(name.into()), p));
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::stream::tests::{kinds, mapper};
    use crate::stream::*;

    #[test]
    fn a_shell_launch_names_its_output_file() {
        use super::named_output_file;
        let launched = "Command running in background with ID: b4x6ulr4d. Output is being written to: C:\\Users\\Jo Ann\\AppData\\Local\\Monolith\\profiles\\p1\\tmp\\claude\\7168faf0f15882de\\c1\\tasks\\b4x6ulr4d.output. You will be notified when it completes.";
        assert_eq!(
            named_output_file(launched, "b4x6ulr4d").as_deref(),
            Some(
                r"C:\Users\Jo Ann\AppData\Local\Monolith\profiles\p1\tmp\claude\7168faf0f15882de\c1\tasks\b4x6ulr4d.output"
            ),
            "a user name with a space"
        );
        let moved = "Command did not complete within its 60s timeout and was moved to the background (ID: ble1rk6y2). Output is being written to: C:\\t\\claude\\h\\c\\tasks\\ble1rk6y2.output. You will be notified when it completes.";
        assert_eq!(named_output_file(moved, "ble1rk6y2").as_deref(), Some(r"C:\t\claude\h\c\tasks\ble1rk6y2.output"));
        // Another task's name, a name glued to another word, no such sentence: nothing.
        assert_eq!(named_output_file(launched, "bother"), None);
        assert_eq!(named_output_file("Output is being written to: C:\\t\\xb1.output", "b1"), None);
        assert_eq!(named_output_file("Command running in background with ID: b1", "b1"), None);
        assert_eq!(named_output_file("Output is being written to: C:\\t\nC:\\u\\b1.output", "b1"), None);
    }

    #[test]
    fn large_results_are_truncated_for_storage() {
        let big = "x".repeat(MAX_RESULT_BYTES + 10);
        let p = result_payload(Some(&Value::String(big)));
        assert_eq!(p["truncated"], true);
        assert_eq!(p["bytes"], MAX_RESULT_BYTES + 10);
        assert_eq!(p["text"].as_str().unwrap().len(), MAX_RESULT_BYTES);
        let mut m = mapper();
        let huge = json!({ "content": "y".repeat(MAX_INPUT_BYTES + 1) });
        let e = m.map(&json!({ "type": "assistant", "message": { "id": "m", "content": [{ "type": "tool_use", "id": "w", "name": "Write", "input": huge }] } }), Timestamp(1));
        assert_eq!(e.events[0].payload["inputTruncated"], true);
    }

    fn call(m: &mut StreamMapper, id: &str, name: &str) {
        m.map(
            &json!({ "type": "assistant", "message": { "id": format!("m-{id}"), "content": [{ "type": "tool_use", "id": id, "name": name, "input": {} }] } }),
            Timestamp(1),
        );
    }

    fn result(m: &mut StreamMapper, id: &str, content: Value, structured: Value) -> Mapped {
        m.map(
            &json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": id, "content": content }] }, "tool_use_result": structured }),
            Timestamp(5),
        )
    }

    /// The interruption note is no message of the user's.
    #[test]
    fn the_interrupt_note_is_dropped() {
        for text in [
            include_str!("../../../../fixtures/claude/2.1.331/stream/b1-main.ndjson"),
            include_str!("../../../../fixtures/claude/2.1.331/stream/b3-background.ndjson"),
        ] {
            assert!(text.contains("[Request interrupted by user for tool use]"));
            let mut m = mapper();
            for l in text.lines() {
                let r: Value = serde_json::from_str(l).unwrap();
                if r["dir"] != "out" || !r["line"].is_object() {
                    continue;
                }
                for e in m.map(&r["line"], Timestamp(1)).events {
                    assert_ne!(e.kind, EventKind::Other("userMessage".into()), "{}", e.payload);
                }
            }
        }
        let mut m = mapper();
        let said = json!({ "type": "user", "message": { "content": [
            { "type": "text", "text": "[Request interrupted by user]" }, { "type": "text", "text": "Use [brackets] instead" }] } });
        let out = m.map(&said, Timestamp(1));
        assert_eq!(out.events[0].payload["text"], "Use [brackets] instead", "only the note goes");
    }

    #[test]
    fn a_finished_call_carries_its_structured_projection() {
        let mut m = mapper();
        call(&mut m, "e1", "Edit");
        let out = result(
            &mut m,
            "e1",
            json!("The file was updated."),
            json!({ "filePath": "C:\\p\\a.rs", "oldString": "a", "newString": "b", "originalFile": "a\n", "userModified": false,
                    "replaceAll": false, "structuredPatch": [{ "oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 1, "lines": ["-a", "+b"] }] }),
        );
        let p = &out.events[0].payload;
        assert_eq!(out.events[0].kind, EventKind::ToolCallFinished);
        assert_eq!(p["structured"]["v"], 1);
        assert_eq!(p["structured"]["kind"], "edit");
        assert_eq!(p["structured"]["patch"][0]["lines"], json!(["-a", "+b"]));
        assert!(!p.to_string().contains("originalFile"));
        // An unknown shape: no `structured`, no warning, the text result as before.
        call(&mut m, "x1", "Edit");
        let out = result(&mut m, "x1", json!("ok"), json!({ "somethingNew": [1, 2, 3] }));
        assert_eq!(kinds(&out), vec![EventKind::ToolCallFinished]);
        assert!(out.events[0].payload.get("structured").is_none());
        assert_eq!(out.events[0].payload["result"]["text"], "ok");
        // A WebFetch moved to the background.
        call(&mut m, "w1", "WebFetch");
        let out = result(&mut m, "w1", json!("[moved to the background]"), json!({ "detachedToolCall": true }));
        assert_eq!(out.events[0].payload["structured"]["detached"], true);
        // A failed call keeps no projection.
        call(&mut m, "f1", "Bash");
        let out = m.map(&json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": "f1", "content": "boom", "is_error": true }] }, "tool_use_result": { "stdout": "", "interrupted": false } }), Timestamp(6));
        assert_eq!(out.events[0].kind, EventKind::ToolCallFailed);
        assert!(out.events[0].payload.get("structured").is_none());
    }

    #[test]
    fn tool_result_images_become_attachments_referenced_by_hash() {
        use crate::attachments::tests::{b64, png};
        let mut m = mapper();
        let shot = png(40, 30, false);
        let data = b64(&shot);
        call(&mut m, "r1", "Read");
        let out = result(
            &mut m,
            "r1",
            json!([{ "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": data } }]),
            json!({ "type": "image", "file": { "base64": data, "type": "image/png", "originalSize": shot.len(),
                    "dimensions": { "originalWidth": 40, "originalHeight": 30 } } }),
        );
        let p = &out.events[0].payload;
        let hash = crate::attachments::sha256_hex(&shot);
        assert_eq!(out.attachments.len(), 1, "the block and the Read data are one image");
        assert_eq!(out.attachments[0].hash, hash);
        assert_eq!(out.attachments[0].data, shot);
        assert_eq!(p["result"]["images"], 1);
        assert_eq!(
            p["result"]["attachments"],
            json!([{ "hash": hash, "mediaType": "image/png", "bytes": shot.len() }])
        );
        assert_eq!(p["structured"]["hash"], hash.as_str());
        assert_eq!(p["structured"]["dimensions"]["originalWidth"], 40);
        assert!(!p.to_string().contains(&data[..40]), "no image data in the event");
        // An MCP screenshot (two images, one not an image at all).
        call(&mut m, "s1", "mcp__browser__screenshot");
        let other = png(12, 12, true);
        let out = result(
            &mut m,
            "s1",
            json!([
                { "type": "text", "text": "Screenshot taken" },
                { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": b64(&other) } },
                { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": b64(b"<svg onload=x>") } },
                { "type": "image", "source": { "type": "url", "url": "https://example.com/x.png" } }
            ]),
            json!([{ "type": "text", "text": "Screenshot taken" }]),
        );
        assert_eq!(out.attachments.len(), 1, "only real image bytes, never a URL");
        assert_eq!(out.events[0].payload["result"]["images"], 3);
        assert_eq!(out.events[0].payload["result"]["attachments"].as_array().unwrap().len(), 1);
        assert_eq!(out.events[0].payload["result"]["text"], "Screenshot taken");
    }
}
