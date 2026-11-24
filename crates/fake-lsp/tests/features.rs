//! fake-lsp driven through the real host (pipes, job, Content-Length framing, the sink the
//! desktop's IPC channel implements): every feature the editor's client uses, message order
//! under a 10 MB `didOpen`, and the lifecycle (W4-10 Accept).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::*;
use monolith_lsp_manager::host::HostEvent;
use serde_json::{Value, json};

fn project() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("src")).unwrap();
    std::fs::write(dir.path().join("src").join("lib.rs"), "pub fn helper() -> u32 {\n    7\n}\n").unwrap();
    dir
}

const MAIN: &str = "fn main() {   \n    let bad = helper();\n    // TODO tidy\n}";

#[test]
fn every_feature_round_trips_over_the_host() {
    let dir = project();
    let root = dir.path();
    let mut c = Client::start(root, &[]);
    let init = c.initialize(root);
    let caps = &init["capabilities"];
    for cap in ["hoverProvider", "definitionProvider", "renameProvider", "documentFormattingProvider"] {
        assert_eq!(caps[cap], json!(true), "{cap}");
    }
    let main = root.join("src").join("main.rs");
    std::fs::write(&main, MAIN).unwrap();
    let u = c.open(&main, "rust", MAIN);

    // Diagnostics: an error for `bad`, a warning for `TODO`.
    let diags = c.diagnostics_for(&u);
    assert_eq!(diags.len(), 2, "{diags:?}");
    assert_eq!(diags[0]["severity"], 1);
    assert_eq!(diags[0]["range"]["start"], position(1, 8));
    assert_eq!(diags[1]["severity"], 2);

    // Hover: Markdown for the word under the cursor.
    let hover = c.request("textDocument/hover", json!({ "textDocument": { "uri": u }, "position": position(1, 16) }));
    assert_eq!(hover["contents"]["kind"], "markdown");
    assert!(hover["contents"]["value"].as_str().unwrap().contains("**helper**"));

    // Completion.
    let items =
        c.request("textDocument/completion", json!({ "textDocument": { "uri": u }, "position": position(1, 4) }));
    let labels: Vec<&str> = items["items"].as_array().unwrap().iter().map(|i| i["label"].as_str().unwrap()).collect();
    assert!(labels.contains(&"fake_alpha") && labels.contains(&"helper"), "{labels:?}");

    // Definition in a file that is not open (found on disk, in VS Code's URI spelling).
    let def =
        c.request("textDocument/definition", json!({ "textDocument": { "uri": u }, "position": position(1, 16) }));
    assert_eq!(uri_key(def["uri"].as_str().unwrap()), uri_key(&uri(&root.join("src").join("lib.rs"))));
    assert!(def["uri"].as_str().unwrap().starts_with("file:///"));
    assert_eq!(def["range"]["start"], position(0, 7));

    // Rename: the open file and the one on disk.
    let edit = c.request(
        "textDocument/rename",
        json!({ "textDocument": { "uri": u }, "position": position(1, 16), "newName": "assist" }),
    );
    let changes = edit["changes"].as_object().unwrap();
    assert_eq!(changes.len(), 2, "{changes:?}");
    assert!(changes.values().all(|e| e[0]["newText"] == "assist"));

    // A rename the client must refuse: it touches a file beside the root.
    let edit = c.request(
        "textDocument/rename",
        json!({ "textDocument": { "uri": u }, "position": position(1, 16), "newName": "outside_the_roots" }),
    );
    let outside = uri_key(&uri(&root.parent().unwrap().join("outside-the-roots.txt")));
    assert!(edit["changes"].as_object().unwrap().keys().any(|k| uri_key(k) == outside));

    // Formatting: the trailing spaces of line 0 and a final line break.
    let edits = c.request(
        "textDocument/formatting",
        json!({ "textDocument": { "uri": u }, "options": { "tabSize": 4, "insertSpaces": true } }),
    );
    let edits = edits.as_array().unwrap();
    assert_eq!(edits.len(), 2, "{edits:?}");
    assert_eq!(edits[0]["range"]["start"], position(0, 11));
    assert_eq!(edits[1]["newText"], "\n");

    // Code actions: the quick fix for the diagnostic, and a command.
    let actions = c.request(
        "textDocument/codeAction",
        json!({ "textDocument": { "uri": u }, "range": diags[0]["range"], "context": { "diagnostics": [diags[0]] } }),
    );
    let actions = actions.as_array().unwrap();
    assert_eq!(actions[0]["kind"], "quickfix");
    assert_eq!(actions[0]["edit"]["changes"][&u][0]["newText"], "good");
    let command = actions[1]["command"].clone();

    // The command answers with a server request (a solicited workspace/applyEdit), then the
    // command's own result once the client answered.
    let id = c.request_id(
        "workspace/executeCommand",
        json!({ "command": command["command"], "arguments": command["arguments"] }),
    );
    let apply = c.wait_for("applyEdit", |v| v["method"] == "workspace/applyEdit");
    c.send(&json!({ "jsonrpc": "2.0", "id": apply["id"], "result": { "applied": true } }));
    c.wait_for("executeCommand", |v| v["id"] == json!(id) && v.get("method").is_none());
    let state = c.request("fake/state", Value::Null);
    assert_eq!(state["answers"][0]["method"], "workspace/applyEdit");
    assert_eq!(state["answers"][0]["result"]["applied"], true);

    // Changes and close.
    c.notify(
        "textDocument/didChange",
        json!({ "textDocument": { "uri": u, "version": 1 }, "contentChanges": [{ "text": "fn main() {}\n" }] }),
    );
    assert!(c.diagnostics_for(&u).is_empty());
    assert_eq!(c.shut_down(), HostEvent::Exited { code: Some(0) });
}

#[test]
fn message_order_is_kept_under_a_10_mb_did_open() {
    let dir = project();
    let root = dir.path();
    let mut c = Client::start(root, &[]);
    c.initialize(root);
    // echo 1, a 10 MB document, echo 2: the answers come back in that order, and the server
    // had the whole document when it answered the second echo.
    let big = format!("{} bad\n", "x".repeat(10 * 1024 * 1024));
    let first = c.request_id("fake/echo", json!({ "n": 1 }));
    let u = c.open(&root.join("big.txt"), "plaintext", &big);
    let second = c.request_id("fake/state", Value::Null);
    let mut order = Vec::new();
    while order.len() < 3 {
        let v = c.wait_for("answers", |_| true);
        if v["id"] == json!(first) {
            order.push("echo");
        } else if v["method"] == "textDocument/publishDiagnostics"
            && uri_key(v["params"]["uri"].as_str().unwrap()) == uri_key(&u)
        {
            assert_eq!(v["params"]["diagnostics"].as_array().unwrap().len(), 1);
            order.push("diagnostics");
        } else if v["id"] == json!(second) {
            assert_eq!(v["result"]["lastOpenLength"], json!(big.len()));
            order.push("state");
        }
    }
    assert_eq!(order, ["echo", "diagnostics", "state"]);
    assert_eq!(c.shut_down(), HostEvent::Exited { code: Some(0) });
}

#[test]
fn an_unsolicited_apply_edit_arrives_as_a_server_request() {
    // The server's side of "an unsolicited applyEdit changes nothing": it asks right after
    // the first didOpen; the client's answer (here `applied: false`) is what it records.
    let dir = project();
    let root = dir.path();
    let mut c = Client::start(root, &["--apply-edit-on-open"]);
    c.initialize(root);
    let u = c.open(&root.join("src").join("lib.rs"), "rust", "pub fn helper() {}\n");
    let apply = c.wait_for("applyEdit", |v| v["method"] == "workspace/applyEdit");
    assert!(apply["params"]["edit"]["changes"][&u].is_array());
    c.send(&json!({ "jsonrpc": "2.0", "id": apply["id"], "result": { "applied": false, "failureReason": "x" } }));
    let state = c.request("fake/state", Value::Null);
    assert_eq!(state["answers"][0]["result"]["applied"], false);
    c.shut_down();
}

#[test]
fn a_crash_is_reported_with_its_exit_code() {
    let dir = project();
    let root = dir.path();
    let mut c = Client::start(root, &["--crash-on-open"]);
    c.initialize(root);
    c.open(&root.join("src").join("lib.rs"), "rust", "pub fn helper() {}\n");
    assert_eq!(c.events.recv_timeout(WAIT).unwrap(), HostEvent::Exited { code: Some(3) });
    assert!(c.host.ended().is_some());
    assert!(c.host.send(b"{}".to_vec()).is_err(), "nothing is sent to an ended server");
}
