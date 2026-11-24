//! A stand-in for the CLI side of the stream-json control protocol, for the offline model of
//! the in-band SDK MCP route. It is NOT Claude Code: it plays an assumed order
//! (tool_use block, then `can_use_tool`, then `tools/call` through `mcp_message`) taken from
//! the SDK documentation, so the host side can be exercised without a real CLI. What the
//! real CLI does is listed as "needs real CLI" in spike-s8.md.
//!
//! Protocol on stdin/stdout, one JSON object per line. Its assertions and timings go into
//! the final `result` line.

use std::collections::BTreeMap;
use std::io::{BufRead, Write};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

struct Cli {
    lines: std::sync::mpsc::Receiver<Value>,
    seq: u64,
    tool_seq: u64,
    report: Vec<Value>,
    pending: BTreeMap<String, Value>,
    t0: Instant,
}

impl Cli {
    fn send(&mut self, v: &Value) {
        let mut out = std::io::stdout().lock();
        let _ = writeln!(out, "{v}");
        let _ = out.flush();
    }

    fn next_id(&mut self, p: &str) -> String {
        self.seq += 1;
        format!("{p}{}", self.seq)
    }

    /// Sends a control request and returns its id.
    fn request(&mut self, request: Value) -> String {
        let id = self.next_id("c");
        let v = json!({ "type": "control_request", "request_id": id, "request": request });
        self.send(&v);
        id
    }

    /// Reads until the control_response for `id` (others are kept aside).
    fn wait(&mut self, id: &str, timeout: Duration) -> Option<Value> {
        if let Some(v) = self.pending.remove(id) {
            return Some(v);
        }
        let deadline = Instant::now() + timeout;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return None;
            }
            match self.lines.recv_timeout(left) {
                Ok(v) if v["type"] == "control_response" => {
                    let rid = v["response"]["request_id"].as_str().unwrap_or("").to_string();
                    if rid == id {
                        return Some(v);
                    }
                    self.pending.insert(rid, v);
                }
                Ok(_) => {}
                Err(_) => return None,
            }
        }
    }

    fn mcp(&mut self, message: Value) -> String {
        self.request(json!({ "subtype": "mcp_message", "server_name": "monolith-browser", "message": message }))
    }

    fn mcp_response(&mut self, id: &str, timeout: Duration) -> Value {
        match self.wait(id, timeout) {
            Some(v) => v["response"]["response"]["mcp_response"].clone(),
            None => json!({ "timeout": true }),
        }
    }

    /// One tool use in the assumed order. `skip_permission` plays a client that does not ask.
    fn turn(&mut self, tool: &str, input: Value, skip_permission: bool) -> Value {
        self.tool_seq += 1;
        let tuid = format!("toolu_{}", self.tool_seq);
        let full = format!("mcp__monolith-browser__{tool}");
        let t = Instant::now();
        self.send(&json!({
            "type": "assistant",
            "message": { "role": "assistant", "content": [{ "type": "tool_use", "id": tuid, "name": full, "input": input }] },
            "session_id": "fake",
        }));
        let mut decision = json!("skipped");
        if !skip_permission {
            let id = self.request(json!({
                "subtype": "can_use_tool", "tool_name": full, "input": input, "tool_use_id": tuid,
                "mcp_server": { "name": "monolith-browser", "source": "sdk" },
            }));
            let r = self.wait(&id, Duration::from_secs(30));
            decision = r.map(|v| v["response"]["response"].clone()).unwrap_or(json!({ "behavior": "timeout" }));
            if decision["behavior"] != "allow" {
                let out = json!({ "tool": tool, "toolUseId": tuid, "decision": decision, "called": false, "ms": t.elapsed().as_millis() as u64 });
                self.report.push(out.clone());
                return out;
            }
        }
        let cid = self.mcp(json!({
            "jsonrpc": "2.0", "id": format!("call-{tuid}"), "method": "tools/call",
            "params": { "name": tool, "arguments": input },
        }));
        let t_call = Instant::now();
        let resp = self.mcp_response(&cid, Duration::from_secs(60));
        let call_ms = t_call.elapsed().as_millis() as u64;
        let content = resp["result"]["content"].clone();
        let image_len = content
            .as_array()
            .and_then(|c| c.iter().find(|x| x["type"] == "image"))
            .and_then(|x| x["data"].as_str())
            .map(str::len);
        let text_head: String = content
            .as_array()
            .and_then(|c| c.iter().find(|x| x["type"] == "text"))
            .and_then(|x| x["text"].as_str())
            .unwrap_or("")
            .chars()
            .take(300)
            .collect();
        self.send(&json!({
            "type": "user",
            "message": { "role": "user", "content": [{ "type": "tool_result", "tool_use_id": tuid, "content": content, "is_error": resp["result"]["isError"] }] },
        }));
        let out = json!({
            "tool": tool, "toolUseId": tuid, "decision": decision["behavior"], "called": true, "callMs": call_ms,
            "isError": resp["result"]["isError"], "rpcError": resp["error"], "imageBase64Len": image_len, "textHead": text_head,
            "ms": t.elapsed().as_millis() as u64,
        });
        self.report.push(out.clone());
        out
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let port = args.iter().position(|a| a == "--port").and_then(|i| args.get(i + 1)).cloned().unwrap_or_default();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            if let Ok(v) = serde_json::from_str::<Value>(&line)
                && tx.send(v).is_err()
            {
                break;
            }
        }
    });
    let mut cli =
        Cli { lines: rx, seq: 0, tool_seq: 0, report: Vec::new(), pending: BTreeMap::new(), t0: Instant::now() };
    let mut checks = serde_json::Map::new();

    // 1. The host's `initialize` (it names its SDK servers); answer it.
    let init = loop {
        match cli.lines.recv_timeout(Duration::from_secs(20)) {
            Ok(v) if v["type"] == "control_request" => break v,
            Ok(_) => continue,
            Err(_) => {
                eprintln!("no initialize");
                return;
            }
        }
    };
    checks.insert("hostInitialize".into(), init["request"].clone());
    let rid = init["request_id"].clone();
    cli.send(&json!({ "type": "control_response", "response": { "subtype": "success", "request_id": rid, "response": { "commands": [], "mcp_servers_applied": ["monolith-browser"] } } }));

    // 2. The MCP handshake through mcp_message.
    let t = Instant::now();
    let id = cli.mcp(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "fake-cli", "version": "0" } } }));
    let init_resp = cli.mcp_response(&id, Duration::from_secs(10));
    let id = cli.mcp(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
    let notif_resp = cli.mcp_response(&id, Duration::from_secs(10));
    let id = cli.mcp(json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} }));
    let tools = cli.mcp_response(&id, Duration::from_secs(10));
    checks.insert(
        "handshake".into(),
        json!({
            "ms": t.elapsed().as_millis() as u64,
            "serverInfo": init_resp["result"]["serverInfo"],
            "capabilities": init_resp["result"]["capabilities"],
            "hasInstructions": init_resp["result"]["instructions"].is_string(),
            "initializedAck": notif_resp,
            "tools": tools["result"]["tools"].as_array().map(|a| a.iter().map(|t| t["name"].clone()).collect::<Vec<_>>()),
        }),
    );
    cli.send(&json!({ "type": "system", "subtype": "init", "session_id": "fake", "mcp_servers": [{ "name": "monolith-browser", "status": "connected", "source": "sdk" }] }));

    // 3. Turns over the session-local test page.
    let url = format!("http://127.0.0.1:{port}/ax.html");
    cli.turn("browser_navigate", json!({ "url": url }), false);
    let snap = cli.turn("browser_snapshot", json!({}), false);
    let ref_of = |name: &str| -> Option<String> {
        let text = snap["textHead"].as_str()?;
        text.lines()
            .find(|l| l.contains(&format!("\"{name}\"")))
            .and_then(|l| l.split("[ref=").nth(1))
            .map(|s| s.trim_end_matches(']').to_string())
    };
    let save = ref_of("Save");
    checks.insert("refInFirst300Chars".into(), json!(save));
    let click_ref = save.unwrap_or_else(|| "e-missing".into());
    cli.turn("browser_click", json!({ "ref": click_ref, "actionSummary": "Clicks Save" }), false);
    cli.turn("browser_screenshot", json!({}), false);
    cli.turn("browser_console", json!({}), false);

    // 4. A slow call must not block the channel: tools/list is answered while wait_for runs.
    let t = Instant::now();
    let slow = cli.mcp(json!({ "jsonrpc": "2.0", "id": "slow-1", "method": "tools/call", "params": { "name": "browser_wait_for", "arguments": { "text": "Loaded later", "timeoutMs": 6000 } } }));
    let list = cli.mcp(json!({ "jsonrpc": "2.0", "id": "list-2", "method": "tools/list", "params": {} }));
    let list_resp = cli.mcp_response(&list, Duration::from_secs(10));
    let list_ms = t.elapsed().as_millis() as u64;
    let slow_resp = cli.mcp_response(&slow, Duration::from_secs(20));
    checks.insert(
        "concurrency".into(),
        json!({ "toolsListWhileWaitingMs": list_ms, "toolsListOk": list_resp["result"]["tools"].is_array(), "waitForMs": t.elapsed().as_millis() as u64, "waitForIsError": slow_resp["result"]["isError"] }),
    );

    // 5. Cancellation.
    let t = Instant::now();
    let never = cli.mcp(json!({ "jsonrpc": "2.0", "id": "never-1", "method": "tools/call", "params": { "name": "browser_wait_for", "arguments": { "text": "THIS NEVER APPEARS", "timeoutMs": 25000 } } }));
    std::thread::sleep(Duration::from_millis(300));
    let cancel = cli.mcp(json!({ "jsonrpc": "2.0", "method": "notifications/cancelled", "params": { "requestId": "never-1", "reason": "interrupt" } }));
    let cancel_ack = cli.mcp_response(&cancel, Duration::from_secs(10));
    let never_resp = cli.mcp_response(&never, Duration::from_secs(10));
    checks.insert(
        "cancellation".into(),
        json!({ "ms": t.elapsed().as_millis() as u64, "cancelAck": cancel_ack, "cancelledResponse": never_resp }),
    );

    // 6. A client that skips can_use_tool meets Monolith's own gates.
    cli.turn("browser_navigate", json!({ "url": "https://example.com/" }), true);
    cli.turn("browser_navigate", json!({ "url": "http://tauri.localhost/" }), true);
    cli.turn("browser_navigate", json!({ "url": "file:///C:/Windows/win.ini" }), true);
    // 7. Unknown tool; bad arguments.
    cli.turn("browser_cookies", json!({}), true);
    cli.turn("browser_click", json!({ "ref": "e9999" }), true);

    // 8. Two identical tool uses in one message, then two calls: FIFO correlation.
    let ids: Vec<String> = (0..2)
        .map(|_| {
            cli.tool_seq += 1;
            format!("toolu_{}", cli.tool_seq)
        })
        .collect();
    cli.send(&json!({
        "type": "assistant",
        "message": { "role": "assistant", "content": ids.iter().map(|i| json!({ "type": "tool_use", "id": i, "name": "mcp__monolith-browser__browser_console", "input": {} })).collect::<Vec<_>>() },
    }));
    let calls: Vec<String> = ids
        .iter()
        .map(|i| cli.mcp(json!({ "jsonrpc": "2.0", "id": format!("call-{i}"), "method": "tools/call", "params": { "name": "browser_console", "arguments": {} } })))
        .collect();
    let mut dup = Vec::new();
    for c in calls {
        dup.push(cli.mcp_response(&c, Duration::from_secs(20))["result"]["_meta"].clone());
    }
    checks.insert("duplicateToolUses".into(), json!(dup));

    let total = cli.t0.elapsed().as_millis() as u64;
    let report = cli.report.clone();
    cli.send(&json!({ "type": "result", "subtype": "success", "session_id": "fake", "fake_cli_report": { "totalMs": total, "turns": report, "checks": checks } }));
}
