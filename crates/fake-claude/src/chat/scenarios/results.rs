//! Structured tool results (W2-09): the `tool_use_result` each scenario's tool result
//! carries, in the documented shape per tool (Agent SDK reference, Tool Output Types;
//! protocol.md P18), and `screenshot`: an MCP browser screenshot whose result carries a
//! PNG image block and a `resourceLinks` entry.
//!
//! Knobs: `FAKE_CLAUDE_TOOL_USE_RESULT` picks the documented shapes (`full`), none (the
//! fake's earlier results) or an unknown shape for every tool (`unknown`, for tolerant
//! parsing); `FAKE_CLAUDE_READ=image` makes the `read` scenario read a PNG instead of the
//! README; `FAKE_CLAUDE_SCREENSHOT_PX` sizes both images.

use serde_json::{Value, json};

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_TOOL_USE_RESULT", "full|none|unknown", "full", "structured mode: tool results carry the documented tool_use_result per tool, none, or an unknown shape"),
    knob("FAKE_CLAUDE_READ", "text|image", "text", "structured mode: the `read` scenario reads the README or a PNG (an image block and the image tool_use_result)"),
    knob("FAKE_CLAUDE_SCREENSHOT_PX", "<w>x<h> (16-4096 each)", "1280x800", "structured mode: size of the `screenshot` and `FAKE_CLAUDE_READ=image` PNGs"),
];

/// What `tool_use_result` a tool result carries (`FAKE_CLAUDE_TOOL_USE_RESULT`).
pub(in crate::chat) fn shaped(structured: Value) -> Value {
    match std::env::var("FAKE_CLAUDE_TOOL_USE_RESULT").ok().as_deref().map(str::trim) {
        Some("none") => Value::Null,
        Some("unknown") if !structured.is_null() => json!({ "fakeFutureShape": { "version": 99 } }),
        _ => structured,
    }
}

/// The `read` scenario's image variant (`FAKE_CLAUDE_READ=image`).
pub(super) fn read_image_mode() -> bool {
    std::env::var("FAKE_CLAUDE_READ").ok().as_deref().map(str::trim) == Some("image")
}

fn image_size() -> (u32, u32) {
    let v = std::env::var("FAKE_CLAUDE_SCREENSHOT_PX").unwrap_or_default();
    let parsed = v.trim().split_once('x').and_then(|(w, h)| Some((w.trim().parse().ok()?, h.trim().parse().ok()?)));
    match parsed {
        Some((w, h)) if (16..=4096).contains(&w) && (16..=4096).contains(&h) => (w, h),
        _ => {
            if !v.trim().is_empty() {
                log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_SCREENSHOT_PX", "value": v }));
            }
            (1280, 800)
        }
    }
}

// shape: TS:4316-4328 (`FileReadOutput`, `type: "text"`).
pub(super) fn read_text(path: &str, content: &str) -> Value {
    let lines = content.lines().count();
    json!({ "type": "text", "file": { "filePath": path, "content": content, "numLines": lines, "startLine": 1, "totalLines": lines } })
}

// shape: TS:4329-4342 (`FileReadOutput`, `type: "image"`).
pub(super) fn read_image(png: &[u8], w: u32, h: u32) -> Value {
    json!({ "type": "image", "file": { "base64": base64(png), "type": "image/png", "originalSize": png.len(),
            "dimensions": { "originalWidth": w, "originalHeight": h, "displayWidth": w, "displayHeight": h } } })
}

// shape: TS:4110-4156 (`AgentOutput`, `status: "completed"`). `responses` are the API usages of
// its responses: `totalTokens` is the last context and all output, which is each token once.
pub(super) fn agent_completed(
    agent_id: &str,
    agent_type: &str,
    model: &str,
    prompt: &str,
    report: &str,
    ms: u64,
    responses: &[Value],
) -> Value {
    let sum = |key: &str| responses.iter().filter_map(|u| u[key].as_u64()).sum::<u64>();
    let (input, output) = (sum("input_tokens"), sum("output_tokens"));
    let (written, read) = (sum("cache_creation_input_tokens"), sum("cache_read_input_tokens"));
    json!({
        "status": "completed", "agentId": agent_id, "agentType": agent_type,
        "content": [{ "type": "text", "text": report }],
        "resolvedModel": model, "totalToolUseCount": 1, "totalDurationMs": ms, "totalTokens": input + written + output,
        "usage": { "input_tokens": input, "output_tokens": output, "cache_creation_input_tokens": written,
                   "cache_read_input_tokens": read,
                   "server_tool_use": null, "service_tier": "standard", "cache_creation": null,
                   "output_tokens_details": { "thinking_tokens": 0 } },
        "toolStats": { "readCount": 1, "searchCount": 0, "bashCount": 0, "editFileCount": 0, "linesAdded": 0,
                       "linesRemoved": 0, "otherToolCount": 0 },
        "prompt": prompt
    })
}

// shape: TS:4447-4459 (`GrepOutput`, `content` mode).
pub(super) fn grep_content(content: &str) -> Value {
    json!({ "mode": "content", "numFiles": 1, "filenames": ["src/big.txt"], "content": content, "numLines": 1 })
}

// shape: TS:4588-4599 (`TodoWriteOutput`).
pub(super) fn todo_write(new_todos: &Value) -> Value {
    json!({ "oldTodos": [], "newTodos": new_todos })
}

// shape: TS:4625-4689 (`TaskCreateOutput`).
pub(super) fn task_create(id: &str, subject: &str) -> Value {
    json!({ "task": { "id": id, "subject": subject } })
}

// shape: TS:4625-4689 (`TaskUpdateOutput`), a status change.
pub(super) fn task_update(id: &str, from: &str, to: &str) -> Value {
    json!({ "success": true, "taskId": id, "updatedFields": ["status"], "statusChange": { "from": from, "to": to } })
}

// shape: TS:4552-4581 (`WorkflowOutput`, `status: "async_launched"`); the paths are the
// fake's (it writes neither).
pub(super) fn workflow_launched(
    task_id: &str,
    name: &str,
    run_id: &str,
    summary: &str,
    transcript_dir: &str,
    script_path: &str,
) -> Value {
    json!({
        "status": "async_launched", "taskId": task_id, "taskType": "local_workflow", "workflowName": name,
        "runId": run_id, "summary": summary, "transcriptDir": transcript_dir, "scriptPath": script_path
    })
}

// shape: TS:4696-4704 (`ExitPlanModeOutput`).
pub(super) fn exit_plan(plan: &str) -> Value {
    json!({ "plan": plan, "isAgent": false })
}

impl Chat {
    /// `screenshot`: `mcp__fake-browser__screenshot` of the dev server page. The result is
    /// a text block and a PNG image block; `tool_use_result` holds the text (the image is
    /// not repeated there) and the saved file as a resource link.
    pub(super) fn screenshot(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let id = self.tool_id();
        let input = json!({ "url": "http://localhost:5173/", "fullPage": false });
        self.model_call(
            acc,
            vec![
                json!({ "type": "text", "text": "I'll take a screenshot of the page." }),
                json!({ "type": "tool_use", "id": id, "name": "mcp__fake-browser__screenshot", "input": input }),
            ],
            "tool_use",
            2,
        )?;
        self.tool_started(&id, "mcp__fake-browser__screenshot");
        self.pause(self.delay)?;
        let (w, h) = image_size();
        let png = screenshot_png(w, h);
        let text = format!("Took a screenshot of http://localhost:5173/ ({w}x{h}).");
        let file = self.s.cwd.join("screenshot.png");
        // shape: TS:1833 and TS:5457-5468 (`tool_use_result.resourceLinks`, `SDKMcpResourceLink`).
        let structured = json!({
            "content": [{ "type": "text", "text": text }],
            "resourceLinks": [{ "uri": format!("file:///{}", file.to_string_lossy().replace('\\', "/")), "name": "screenshot.png",
                                "mimeType": "image/png", "size": png.len() }]
        });
        self.tool_result(
            &id,
            json!([
                { "type": "text", "text": text },
                { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": base64(&png) } }
            ]),
            false,
            None,
            structured,
        );
        log("screenshot", json!({ "width": w, "height": h, "bytes": png.len() }));
        notes.push("The screenshot shows the page.".into());
        Ok(())
    }

    /// The `read` scenario's result: the README as text, or a PNG with
    /// `FAKE_CLAUDE_READ=image` (an image block plus the image `tool_use_result`).
    pub(super) fn read_result(&mut self, id: &str, path: &str) {
        if read_image_mode() {
            let (w, h) = image_size();
            let png = screenshot_png(w, h);
            let block = json!({ "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": base64(&png) } });
            self.tool_result(id, json!([block]), false, None, read_image(&png, w, h));
        } else {
            let content = "1\t# Fake project\n";
            self.tool_result(id, json!(content), false, None, read_text(path, content));
        }
    }
}

/// Standard base64 with padding.
pub(super) fn base64(data: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n =
            (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
        for i in 0..4 {
            out.push(if i <= c.len() { A[((n >> (18 - 6 * i)) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

fn crc32(data: &[u8]) -> u32 {
    let mut c = 0xffff_ffffu32;
    for b in data {
        c ^= u32::from(*b);
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
        }
    }
    !c
}

fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend((data.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend(kind);
    out.extend(data);
    let crc = crc32(&out[start..]);
    out.extend(crc.to_be_bytes());
}

/// A zlib stream of stored (uncompressed) deflate blocks.
fn zlib_stored(raw: &[u8]) -> Vec<u8> {
    let mut z = vec![0x78, 0x01];
    let blocks: Vec<&[u8]> = raw.chunks(65_535).collect();
    for (i, b) in blocks.iter().enumerate() {
        z.push(u8::from(i + 1 == blocks.len()));
        let len = b.len() as u16;
        z.extend(len.to_le_bytes());
        z.extend((!len).to_le_bytes());
        z.extend(*b);
    }
    if blocks.is_empty() {
        z.extend([1, 0, 0, 0xff, 0xff]);
    }
    let (mut a, mut s) = (1u32, 0u32);
    for x in raw {
        a = (a + u32::from(*x)) % 65_521;
        s = (s + a) % 65_521;
    }
    z.extend(((s << 16) | a).to_be_bytes());
    z
}

/// A fake browser window as an RGB PNG: a title bar with three dots, an address bar, a
/// heading, a text column and three cards.
pub(super) fn screenshot_png(w: u32, h: u32) -> Vec<u8> {
    let pixel = |x: u32, y: u32| -> [u8; 3] {
        let (fx, fy) = (x as f32 / w as f32, y as f32 / h as f32);
        let bar = h / 16;
        if y < bar {
            let dot = |cx: u32| {
                (x as i64 - cx as i64).pow(2) + (y as i64 - (bar / 2) as i64).pow(2) < ((bar / 4) as i64).pow(2)
            };
            if dot(bar) {
                return [237, 106, 94];
            }
            if dot(2 * bar) {
                return [245, 191, 79];
            }
            if dot(3 * bar) {
                return [98, 197, 84];
            }
            return [44, 46, 52];
        }
        if y < 2 * bar {
            let inside = fx > 0.18 && fx < 0.82 && y > bar + bar / 5 && y < 2 * bar - bar / 5;
            return if inside { [250, 250, 252] } else { [58, 61, 68] };
        }
        if fy > 0.18 && fy < 0.26 && fx > 0.08 && fx < 0.55 {
            return [36, 99, 235];
        }
        if fx > 0.08
            && fx < 0.62
            && fy > 0.32
            && fy < 0.52
            && ((y - (0.32 * h as f32) as u32) / (h / 40).max(1)).is_multiple_of(2)
        {
            return [203, 208, 216];
        }
        for (i, color) in [[16u8, 185, 129], [245, 158, 11], [139, 92, 246]].iter().enumerate() {
            let left = 0.08 + i as f32 * 0.3;
            if fx > left && fx < left + 0.26 && fy > 0.6 && fy < 0.9 {
                return if fy < 0.68 { *color } else { [255, 255, 255] };
            }
        }
        [241, 243, 246]
    };
    let mut raw = Vec::with_capacity(((w * 3 + 1) * h) as usize);
    for y in 0..h {
        raw.push(0);
        for x in 0..w {
            raw.extend(pixel(x, y));
        }
    }
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend(w.to_be_bytes());
    ihdr.extend(h.to_be_bytes());
    ihdr.extend([8, 2, 0, 0, 0]);
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    chunk(&mut out, b"IHDR", &ihdr);
    chunk(&mut out, b"IDAT", &zlib_stored(&raw));
    chunk(&mut out, b"IEND", &[]);
    out
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::chat::turn::api_usage;

    #[test]
    fn base64_and_the_png_frame() {
        assert_eq!(base64(b"hello"), "aGVsbG8=");
        assert_eq!(base64(b"abc"), "YWJj");
        assert_eq!(base64(b""), "");
        let png = screenshot_png(64, 40);
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
        assert_eq!(&png[12..16], b"IHDR");
        assert_eq!(u32::from_be_bytes(png[16..20].try_into().unwrap()), 64);
        assert_eq!(u32::from_be_bytes(png[20..24].try_into().unwrap()), 40);
        assert!(png.ends_with(&[0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]), "IEND with its CRC");
        // Over one stored block.
        assert!(screenshot_png(300, 300).len() > 3 * 65_535);
    }

    #[test]
    fn shapes_follow_the_typings() {
        let r = read_text("C:\\p\\README.md", "1\t# Fake project\n");
        assert_eq!(r["type"], "text");
        assert_eq!(r["file"]["numLines"], 1);
        let i = read_image(&screenshot_png(20, 10), 20, 10);
        assert_eq!(i["file"]["type"], "image/png");
        assert_eq!(i["file"]["dimensions"]["originalWidth"], 20);
        let responses = [api_usage(1_100, 0, 30), api_usage(1_200, 1_100, 20)];
        let a = agent_completed("a1", "Explore", "m", "p", "found", 10, &responses);
        assert_eq!((a["status"].as_str(), a["agentId"].as_str()), (Some("completed"), Some("a1")));
        assert_eq!((a["resolvedModel"].as_str(), a["totalTokens"].as_u64()), (Some("m"), Some(1_250)));
        assert_eq!(a["usage"]["cache_read_input_tokens"], 1_100);
        assert_eq!(todo_write(&json!([]))["newTodos"], json!([]));
        assert_eq!(task_create("1", "Read the code"), json!({ "task": { "id": "1", "subject": "Read the code" } }));
        let u = task_update("2", "pending", "in_progress");
        assert_eq!((u["success"].as_bool(), u["taskId"].as_str()), (Some(true), Some("2")));
        assert_eq!(u["statusChange"], json!({ "from": "pending", "to": "in_progress" }));
        let w = workflow_launched("w1", "audit-routes", "wf_1", "Audit", "C:\\t", "C:\\s.js");
        assert_eq!((w["status"].as_str(), w["taskType"].as_str()), (Some("async_launched"), Some("local_workflow")));
        assert_eq!((w["workflowName"].as_str(), w["runId"].as_str()), (Some("audit-routes"), Some("wf_1")));
        assert_eq!(exit_plan("x")["plan"], "x");
        assert_eq!(grep_content("x")["mode"], "content");
    }
}
