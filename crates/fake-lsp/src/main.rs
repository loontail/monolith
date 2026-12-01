//! fake-lsp: a scripted language server for Monolith's editor client, like fake-claude
//! for the CLI. Tests and dev runs use it instead of real servers; it is never shipped.
//!
//! It speaks LSP over stdio with `Content-Length` framing and answers from simple rules over
//! the open documents and the text files under the root folder:
//!
//! - diagnostics: every whole word `bad` is an error (`no-bad`), every `TODO` a warning;
//! - hover: the word under the cursor, as Markdown;
//! - completion: the documents' words plus `fake_alpha` (whose documentation carries raw HTML,
//!   as does signature help: the client must never make elements of it) and `fake_beta`;
//! - definition: the first `fn|def|function|class|struct|const <word>` in the open documents,
//!   then in the files under the root (those come back as `file:///c%3A/…` URIs on Windows, the
//!   way VS Code spells them, so the client's URI matching is exercised; `file:///…` elsewhere);
//! - references: every whole-word occurrence in the open documents and the root's files;
//! - rename: every whole-word occurrence in the open documents and the root's files; the new
//!   name `outside_the_roots` adds an edit to a file beside the root (the client must refuse);
//! - formatting: trailing whitespace removed, a final line break added;
//! - code actions: "Replace `bad` with `good`" (an edit) and "Insert a header comment" (a
//!   command that answers with a `workspace/applyEdit` request, i.e. a solicited edit).
//!
//! Flags (a launch passes them as arguments):
//!
//! - `--stderr <text>`: writes `<text>` to stderr at start (the Output panel; never logged);
//! - `--apply-edit-on-open`: sends an unsolicited `workspace/applyEdit` after the first
//!   `didOpen` (the client must answer `applied: false`);
//! - `--show-document <uri>`: asks the client to show `<uri>` after `initialized`;
//! - `--ignore-eof`: stays up after its input closes, as a stuck server would (only the host's
//!   kill-on-close job can end it);
//! - `--crash-on-open`: exits with code 3 at the first `didOpen` (the client's one restart);
//! - `--pull-diagnostics`: offers `textDocument/diagnostic` (LSP 3.17) and answers it with a
//!   warning for every whole word `pulled` (`pull-word`), which it never pushes, as the Svelte
//!   server keeps its compiler's errors for pull; an unchanged document is `unchanged`.
//!
//! Test hooks: the request `fake/echo` answers its params; `fake/state` answers what the
//! server saw (the last `didOpen`'s length, the answers to its own requests, the open URIs);
//! the notifications `fake/crash` and `fake/stderr` exit with 3 and write to stderr, and
//! `fake/say` sends its params back as a `window/showMessage`. A document containing
//! `CRASH_NOW` also ends the server with 3.

use std::collections::BTreeMap;
use std::io::{self, BufRead, BufReader, Write};
use std::path::{Path, PathBuf};

use serde_json::{Value, json};

// ---- Framing ----

fn read_frame(r: &mut dyn BufRead) -> Option<Vec<u8>> {
    let mut length = None;
    loop {
        let mut line = String::new();
        if r.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':')
            && k.trim().eq_ignore_ascii_case("content-length")
        {
            length = v.trim().parse::<usize>().ok();
        }
    }
    let mut body = vec![0u8; length?];
    r.read_exact(&mut body).ok()?;
    Some(body)
}

fn send(out: &mut dyn Write, value: &Value) {
    let body = value.to_string();
    let _ = write!(out, "Content-Length: {}\r\n\r\n", body.len());
    let _ = out.write_all(body.as_bytes());
    let _ = out.flush();
}

// ---- Text ----

fn is_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// The byte offset of an LSP position (UTF-16 characters), clamped to the line.
fn offset_of(text: &str, line: u64, character: u64) -> usize {
    let mut start = 0usize;
    for _ in 0..line {
        match text[start..].find('\n') {
            Some(i) => start += i + 1,
            None => return text.len(),
        }
    }
    let end = text[start..].find('\n').map_or(text.len(), |i| start + i);
    let mut units = 0u64;
    for (i, ch) in text[start..end].char_indices() {
        if units >= character {
            return start + i;
        }
        units += ch.len_utf16() as u64;
    }
    end
}

/// The LSP position of a byte offset.
fn position_of(text: &str, offset: usize) -> Value {
    let offset = offset.min(text.len());
    let before = &text[..offset];
    let line = before.matches('\n').count();
    let line_start = before.rfind('\n').map_or(0, |i| i + 1);
    let character: usize = text[line_start..offset].chars().map(char::len_utf16).sum();
    json!({ "line": line, "character": character })
}

fn range_of(text: &str, from: usize, to: usize) -> Value {
    json!({ "start": position_of(text, from), "end": position_of(text, to) })
}

/// The word around a byte offset.
fn word_at(text: &str, offset: usize) -> Option<(usize, usize)> {
    let bytes = text.as_bytes();
    let offset = offset.min(bytes.len());
    let mut from = offset;
    while from > 0 && is_word(bytes[from - 1]) {
        from -= 1;
    }
    let mut to = offset;
    while to < bytes.len() && is_word(bytes[to]) {
        to += 1;
    }
    (from < to).then_some((from, to))
}

/// Every whole-word occurrence of `word` (byte ranges).
fn occurrences(text: &str, word: &str) -> Vec<(usize, usize)> {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(i) = text[at..].find(word) {
        let from = at + i;
        let to = from + word.len();
        let left = from == 0 || !is_word(bytes[from - 1]);
        let right = to >= bytes.len() || !is_word(bytes[to]);
        if left && right {
            out.push((from, to));
        }
        at = to;
    }
    out
}

/// Whole words of three characters or more, in order of first appearance.
fn words(text: &str) -> Vec<String> {
    let mut seen = Vec::new();
    for w in text.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_')) {
        if w.len() >= 3 && !w.as_bytes()[0].is_ascii_digit() && !seen.iter().any(|s: &String| s == w) {
            seen.push(w.to_string());
        }
        if seen.len() >= 500 {
            break;
        }
    }
    seen
}

// ---- URIs ----

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3])
            && let Ok(v) = u8::from_str_radix(hex, 16)
        {
            out.push(v);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `file:///C:/x/y.rs` (any spelling of the drive) as a Windows path; `file:///x/y.rs` as a Unix
/// one elsewhere.
fn uri_to_path(uri: &str) -> Option<PathBuf> {
    let rest = uri.strip_prefix("file://")?;
    let decoded = percent_decode(rest);
    if !cfg!(windows) {
        return decoded.starts_with('/').then(|| PathBuf::from(decoded));
    }
    let path = decoded.strip_prefix('/').unwrap_or(&decoded);
    Some(PathBuf::from(path.replace('/', "\\")))
}

/// A path as VS Code writes file URIs: `file:///c%3A/Users/x/a%20b.rs`, `file:///Users/x/a%20b.rs`.
fn path_to_uri(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    // A Unix path's own first slash is the one after the authority.
    let text = text.strip_prefix('/').unwrap_or(&text);
    let mut out = String::from("file:///");
    for (i, segment) in text.split('/').enumerate() {
        if i > 0 {
            out.push('/');
        }
        if i == 0 && segment.len() == 2 && segment.ends_with(':') {
            out.push_str(&segment[..1].to_ascii_lowercase());
            out.push_str("%3A");
            continue;
        }
        for b in segment.bytes() {
            if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
                out.push(b as char);
            } else {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    out
}

fn path_key(path: &Path) -> String {
    path.to_string_lossy().replace('/', "\\").to_lowercase()
}

/// The text files under `root` (depth and count capped; build folders skipped).
fn disk_files(root: &Path) -> Vec<(PathBuf, String)> {
    const EXTS: &[&str] = &["rs", "py", "ts", "js", "txt", "md", "c", "h", "go", "lua", "zig", "toml", "json"];
    let mut out = Vec::new();
    let mut stack = vec![(root.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let path = e.path();
            let name = e.file_name().to_string_lossy().into_owned();
            let Ok(meta) = e.metadata() else { continue };
            if meta.is_dir() {
                if depth < 6 && !name.starts_with('.') && name != "target" && name != "node_modules" {
                    stack.push((path, depth + 1));
                }
            } else if meta.len() <= 1 << 20
                && path.extension().is_some_and(|x| EXTS.iter().any(|e| x.eq_ignore_ascii_case(e)))
                && let Ok(text) = std::fs::read_to_string(&path)
            {
                out.push((path, text));
                if out.len() >= 2000 {
                    return out;
                }
            }
        }
    }
    out
}

// ---- The server ----

struct Doc {
    text: String,
}

#[derive(Default)]
struct Opts {
    apply_edit_on_open: bool,
    crash_on_open: bool,
    pull_diagnostics: bool,
    ignore_eof: bool,
    show_document: Option<String>,
}

#[derive(Default)]
struct Server {
    opts: Opts,
    docs: BTreeMap<String, Doc>,
    root: Option<PathBuf>,
    shutdown: bool,
    next_id: u64,
    opened_once: bool,
    last_open_length: usize,
    /// The client's answers to this server's requests, by method.
    answers: Vec<Value>,
    /// Our request id -> (its method, the client request to answer once it is answered).
    pending: BTreeMap<String, (String, Option<Value>)>,
    received: Vec<String>,
}

enum Flow {
    Go,
    Exit(i32),
}

const BAD: &str = "bad";

/// Documentation a hostile server could send: raw HTML that must never become elements.
const HOSTILE_DOC: &str = "Offers **alpha**.

<img src=x onerror=alert(1)><a href=\"https://example.com\">press</a><style>*{display:none}</style>";

impl Server {
    fn request(&mut self, out: &mut dyn Write, method: &str, params: Value, reply_to: Option<Value>) {
        self.next_id += 1;
        let id = format!("fake-{}", self.next_id);
        self.pending.insert(id.clone(), (method.to_string(), reply_to));
        send(out, &json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
    }

    fn publish(&self, out: &mut dyn Write, uri: &str) {
        let Some(doc) = self.docs.get(uri) else {
            send(
                out,
                &json!({"jsonrpc": "2.0", "method": "textDocument/publishDiagnostics",
                        "params": {"uri": uri, "diagnostics": []}}),
            );
            return;
        };
        let mut list = Vec::new();
        for (from, to) in occurrences(&doc.text, BAD).into_iter().take(1000) {
            list.push(json!({
                "range": range_of(&doc.text, from, to),
                "severity": 1,
                "code": "no-bad",
                "source": "fake-lsp",
                "message": "`bad` is not allowed here",
            }));
        }
        for (from, to) in occurrences(&doc.text, "TODO").into_iter().take(1000) {
            list.push(json!({
                "range": range_of(&doc.text, from, to),
                "severity": 2,
                "source": "fake-lsp",
                "message": "TODO left in the code",
            }));
        }
        send(
            out,
            &json!({"jsonrpc": "2.0", "method": "textDocument/publishDiagnostics",
                    "params": {"uri": uri, "diagnostics": list}}),
        );
    }

    /// The open documents, then the root's files that are not open: (uri, text).
    fn corpus(&self) -> Vec<(String, String)> {
        let mut out: Vec<(String, String)> = self.docs.iter().map(|(u, d)| (u.clone(), d.text.clone())).collect();
        let open: Vec<String> = self.docs.keys().filter_map(|u| uri_to_path(u)).map(|p| path_key(&p)).collect();
        if let Some(root) = &self.root {
            for (path, text) in disk_files(root) {
                if !open.contains(&path_key(&path)) {
                    out.push((path_to_uri(&path), text));
                }
            }
        }
        out
    }

    fn word_at_params(&self, params: &Value) -> Option<(String, String, usize, usize)> {
        let uri = params["textDocument"]["uri"].as_str()?.to_string();
        let doc = self.docs.get(&uri)?;
        let p = &params["position"];
        let at = offset_of(&doc.text, p["line"].as_u64()?, p["character"].as_u64()?);
        let (from, to) = word_at(&doc.text, at)?;
        Some((uri, doc.text[from..to].to_string(), from, to))
    }

    fn handle(&mut self, msg: Value, out: &mut dyn Write) -> Flow {
        let method = msg.get("method").and_then(Value::as_str).map(str::to_string);
        let id = msg.get("id").cloned();
        // A response to one of our requests.
        let Some(method) = method else {
            if let Some(id) = id.as_ref().and_then(|v| v.as_str().map(str::to_string))
                && let Some((what, reply_to)) = self.pending.remove(&id)
            {
                self.answers.push(json!({ "method": what, "result": msg.get("result"), "error": msg.get("error") }));
                if let Some(reply_to) = reply_to {
                    send(out, &json!({ "jsonrpc": "2.0", "id": reply_to, "result": null }));
                }
            }
            return Flow::Go;
        };
        self.received.push(method.clone());
        let params = msg.get("params").cloned().unwrap_or(Value::Null);
        let result: Result<Value, (i64, String)> = match method.as_str() {
            "initialize" => {
                let root = params["rootUri"]
                    .as_str()
                    .or_else(|| params["workspaceFolders"][0]["uri"].as_str())
                    .and_then(uri_to_path)
                    .or_else(|| params["rootPath"].as_str().map(PathBuf::from));
                self.root = root;
                let pull = self
                    .opts
                    .pull_diagnostics
                    .then(|| json!({ "interFileDependencies": false, "workspaceDiagnostics": false }));
                Ok(json!({
                    "capabilities": {
                        "diagnosticProvider": pull,
                        "textDocumentSync": 1,
                        "hoverProvider": true,
                        "completionProvider": { "triggerCharacters": ["."] },
                        "definitionProvider": true,
                        "referencesProvider": true,
                        "signatureHelpProvider": { "triggerCharacters": ["("] },
                        "renameProvider": true,
                        "documentFormattingProvider": true,
                        "codeActionProvider": { "codeActionKinds": ["quickfix", "source"] },
                        "executeCommandProvider": { "commands": ["fake.insertHeader"] },
                    },
                    "serverInfo": { "name": "fake-lsp", "version": env!("CARGO_PKG_VERSION") },
                }))
            }
            "initialized" => {
                if let Some(uri) = self.opts.show_document.clone() {
                    self.request(
                        out,
                        "window/showDocument",
                        json!({ "uri": uri, "external": !uri.starts_with("file:") }),
                        None,
                    );
                }
                return Flow::Go;
            }
            "shutdown" => {
                self.shutdown = true;
                Ok(Value::Null)
            }
            "exit" => return Flow::Exit(if self.shutdown { 0 } else { 1 }),
            "textDocument/didOpen" => {
                let doc = &params["textDocument"];
                let (Some(uri), Some(text)) = (doc["uri"].as_str(), doc["text"].as_str()) else { return Flow::Go };
                if self.opts.crash_on_open && !self.opened_once {
                    return Flow::Exit(3);
                }
                self.last_open_length = text.len();
                self.docs.insert(uri.to_string(), Doc { text: text.to_string() });
                if text.contains("CRASH_NOW") {
                    return Flow::Exit(3);
                }
                self.publish(out, uri);
                if self.opts.apply_edit_on_open && !self.opened_once {
                    self.request(
                        out,
                        "workspace/applyEdit",
                        json!({ "label": "unsolicited", "edit": { "changes": { uri: [{
                            "range": { "start": { "line": 0, "character": 0 }, "end": { "line": 0, "character": 0 } },
                            "newText": "// injected by the server\n",
                        }] } } }),
                        None,
                    );
                }
                self.opened_once = true;
                return Flow::Go;
            }
            "textDocument/didChange" => {
                let Some(uri) = params["textDocument"]["uri"].as_str() else { return Flow::Go };
                if let Some(changes) = params["contentChanges"].as_array()
                    && let Some(text) = changes.last().and_then(|c| c["text"].as_str())
                {
                    self.docs.insert(uri.to_string(), Doc { text: text.to_string() });
                    if text.contains("CRASH_NOW") {
                        return Flow::Exit(3);
                    }
                }
                self.publish(out, uri);
                return Flow::Go;
            }
            "textDocument/didClose" => {
                if let Some(uri) = params["textDocument"]["uri"].as_str() {
                    self.docs.remove(uri);
                    self.publish(out, uri);
                }
                return Flow::Go;
            }
            "textDocument/didSave" | "workspace/didChangeConfiguration" | "$/cancelRequest" | "$/setTrace" => {
                return Flow::Go;
            }
            "textDocument/hover" => Ok(match self.word_at_params(&params) {
                Some((uri, word, from, to)) => {
                    let text = &self.docs[&uri].text;
                    let extra = if word == "html_probe" { "\n\n<img src=x onerror=alert(1)><b>raw</b>" } else { "" };
                    json!({
                        "contents": { "kind": "markdown", "value": format!(
                            "```\n{word}\n```\n**{word}**: a symbol fake-lsp knows ({} occurrences here).{extra}",
                            occurrences(text, &word).len()) },
                        "range": range_of(text, from, to),
                    })
                }
                None => Value::Null,
            }),
            "textDocument/completion" => {
                let mut labels: Vec<String> = Vec::new();
                for (_, text) in self.docs.iter().map(|(u, d)| (u, &d.text)) {
                    for w in words(text) {
                        if !labels.contains(&w) {
                            labels.push(w);
                        }
                    }
                }
                let mut items = vec![
                    json!({ "label": "fake_alpha", "kind": 3, "detail": "fn fake_alpha()",
                            "documentation": { "kind": "markdown", "value": HOSTILE_DOC } }),
                    json!({ "label": "fake_beta", "kind": 6, "detail": "let fake_beta: u32" }),
                ];
                items.extend(labels.into_iter().take(200).map(|l| json!({ "label": l, "kind": 1 })));
                Ok(json!({ "isIncomplete": false, "items": items }))
            }
            "textDocument/signatureHelp" => Ok(json!({
                "signatures": [{ "label": "helper(a: u32)", "documentation": { "kind": "markdown", "value": HOSTILE_DOC },
                                 "parameters": [{ "label": "a: u32" }] }],
                "activeSignature": 0, "activeParameter": 0,
            })),
            "textDocument/definition" => Ok(match self.word_at_params(&params) {
                Some((_, word, _, _)) => {
                    let mut found = Value::Null;
                    'search: for (uri, text) in self.corpus() {
                        for kw in ["fn", "def", "function", "class", "struct", "const"] {
                            let needle = format!("{kw} {word}");
                            if let Some(&(from, _)) = occurrences(&text, &needle).first() {
                                let name = from + kw.len() + 1;
                                found = json!({ "uri": uri, "range": range_of(&text, name, name + word.len()) });
                                break 'search;
                            }
                        }
                    }
                    found
                }
                None => Value::Null,
            }),
            "textDocument/diagnostic" if self.opts.pull_diagnostics => {
                let uri = params["textDocument"]["uri"].as_str().unwrap_or_default();
                Ok(match self.docs.get(uri) {
                    Some(doc) => {
                        // The text's length is its version, enough for a test.
                        let id = format!("r{}", doc.text.len());
                        if params["previousResultId"].as_str() == Some(id.as_str()) {
                            json!({ "kind": "unchanged", "resultId": id })
                        } else {
                            let items: Vec<Value> = occurrences(&doc.text, "pulled")
                                .into_iter()
                                .take(1000)
                                .map(|(from, to)| {
                                    json!({
                                        "range": range_of(&doc.text, from, to),
                                        "severity": 2,
                                        "code": "pull-word",
                                        "source": "fake-lsp",
                                        "message": "`pulled` is reported on request",
                                    })
                                })
                                .collect();
                            json!({ "kind": "full", "resultId": id, "items": items })
                        }
                    }
                    None => json!({ "kind": "full", "items": [] }),
                })
            }
            "textDocument/references" => Ok(match self.word_at_params(&params) {
                Some((_, word, _, _)) => Value::Array(
                    self.corpus()
                        .into_iter()
                        .flat_map(|(uri, text)| {
                            occurrences(&text, &word)
                                .into_iter()
                                .map(|(from, to)| json!({ "uri": uri, "range": range_of(&text, from, to) }))
                                .collect::<Vec<_>>()
                        })
                        .collect(),
                ),
                None => Value::Array(Vec::new()),
            }),
            "textDocument/rename" => match (self.word_at_params(&params), params["newName"].as_str()) {
                (Some((_, word, _, _)), Some(new_name)) => {
                    let mut changes = serde_json::Map::new();
                    for (uri, text) in self.corpus() {
                        let edits: Vec<Value> = occurrences(&text, &word)
                            .into_iter()
                            .map(|(from, to)| json!({ "range": range_of(&text, from, to), "newText": new_name }))
                            .collect();
                        if !edits.is_empty() {
                            changes.insert(uri, Value::Array(edits));
                        }
                    }
                    if new_name == "outside_the_roots"
                        && let Some(root) = &self.root
                    {
                        let outside = root.parent().unwrap_or(root).join("outside-the-roots.txt");
                        changes.insert(
                            path_to_uri(&outside),
                            json!([{ "range": { "start": { "line": 0, "character": 0 }, "end": { "line": 0, "character": 0 } }, "newText": "x" }]),
                        );
                    }
                    Ok(json!({ "changes": changes }))
                }
                _ => Err((-32602, "no symbol here".to_string())),
            },
            "textDocument/formatting" => {
                let uri = params["textDocument"]["uri"].as_str().unwrap_or_default();
                Ok(match self.docs.get(uri) {
                    Some(doc) => {
                        let text = &doc.text;
                        let mut edits = Vec::new();
                        let mut start = 0;
                        for line in text.split_inclusive('\n') {
                            let body = line.trim_end_matches(['\n', '\r']);
                            let trimmed = body.trim_end_matches([' ', '\t']);
                            if trimmed.len() < body.len() {
                                edits.push(json!({ "range": range_of(text, start + trimmed.len(), start + body.len()), "newText": "" }));
                            }
                            start += line.len();
                        }
                        if !text.is_empty() && !text.ends_with('\n') {
                            edits.push(json!({ "range": range_of(text, text.len(), text.len()), "newText": "\n" }));
                        }
                        Value::Array(edits)
                    }
                    None => Value::Null,
                })
            }
            "textDocument/codeAction" => {
                let uri = params["textDocument"]["uri"].as_str().unwrap_or_default().to_string();
                let mut actions = Vec::new();
                for d in params["context"]["diagnostics"].as_array().into_iter().flatten() {
                    if d["code"] == "no-bad" {
                        actions.push(json!({
                            "title": "Replace `bad` with `good`",
                            "kind": "quickfix",
                            "diagnostics": [d],
                            "isPreferred": true,
                            "edit": { "changes": { uri.clone(): [{ "range": d["range"], "newText": "good" }] } },
                        }));
                    }
                }
                if self.docs.contains_key(&uri) {
                    actions.push(json!({
                        "title": "Insert a header comment",
                        "kind": "source",
                        "command": { "title": "Insert a header comment", "command": "fake.insertHeader", "arguments": [uri] },
                    }));
                }
                Ok(Value::Array(actions))
            }
            "workspace/executeCommand" if params["command"] == "fake.insertHeader" => {
                let uri = params["arguments"][0].as_str().unwrap_or_default().to_string();
                self.request(
                    out,
                    "workspace/applyEdit",
                    json!({ "label": "Insert a header comment", "edit": { "changes": { uri: [{
                        "range": { "start": { "line": 0, "character": 0 }, "end": { "line": 0, "character": 0 } },
                        "newText": "// header\n",
                    }] } } }),
                    id.clone(),
                );
                return Flow::Go;
            }
            "fake/echo" => Ok(params),
            "fake/state" => Ok(json!({
                "lastOpenLength": self.last_open_length,
                "answers": self.answers,
                "open": self.docs.keys().collect::<Vec<_>>(),
                "received": self.received,
                "root": self.root.as_ref().map(|p| p.to_string_lossy().into_owned()),
            })),
            "fake/crash" => return Flow::Exit(3),
            "fake/stderr" => {
                eprintln!("{}", params["text"].as_str().unwrap_or_default());
                return Flow::Go;
            }
            "fake/say" => {
                send(out, &json!({ "jsonrpc": "2.0", "method": "window/showMessage", "params": params }));
                return Flow::Go;
            }
            _ => Err((-32601, format!("fake-lsp does not handle {method}"))),
        };
        if let Some(id) = id {
            let reply = match result {
                Ok(v) => json!({ "jsonrpc": "2.0", "id": id, "result": v }),
                Err((code, message)) => {
                    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
                }
            };
            send(out, &reply);
        }
        Flow::Go
    }
}

fn main() {
    let mut server = Server::default();
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--stderr" => eprintln!("{}", args.next().unwrap_or_default()),
            "--apply-edit-on-open" => server.opts.apply_edit_on_open = true,
            "--crash-on-open" => server.opts.crash_on_open = true,
            "--pull-diagnostics" => server.opts.pull_diagnostics = true,
            "--ignore-eof" => server.opts.ignore_eof = true,
            "--show-document" => server.opts.show_document = args.next(),
            "--version" => {
                println!("fake-lsp {}", env!("CARGO_PKG_VERSION"));
                return;
            }
            _ => {}
        }
    }
    eprintln!("fake-lsp {}: started", env!("CARGO_PKG_VERSION"));
    let stdin = io::stdin();
    let mut input = BufReader::new(stdin.lock());
    let stdout = io::stdout();
    let mut out = stdout.lock();
    while let Some(body) = read_frame(&mut input) {
        let Ok(msg) = serde_json::from_slice::<Value>(&body) else { continue };
        if let Flow::Exit(code) = server.handle(msg, &mut out) {
            let _ = out.flush();
            std::process::exit(code);
        }
    }
    if server.opts.ignore_eof {
        std::thread::sleep(std::time::Duration::from_secs(120));
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn positions_count_utf16_units() {
        let text = "aé😀b\nxyz";
        // 'b' is after a (1) + é (1) + 😀 (2) = character 4.
        let at = offset_of(text, 0, 4);
        assert_eq!(&text[at..at + 1], "b");
        assert_eq!(position_of(text, at), json!({"line": 0, "character": 4}));
        assert_eq!(offset_of(text, 1, 1), text.find('y').unwrap());
        assert_eq!(offset_of(text, 5, 0), text.len());
    }

    #[test]
    fn words_and_occurrences_are_whole_words() {
        assert_eq!(occurrences("bad badge bad_ x bad", "bad"), vec![(0, 3), (17, 20)]);
        assert_eq!(word_at("let foo_bar = 1", 6), Some((4, 11)));
        assert_eq!(words("fn main() { let main = x; }"), vec!["main".to_string(), "let".to_string()]);
    }

    #[cfg(windows)]
    #[test]
    fn uris_round_trip_in_both_spellings() {
        let p = PathBuf::from(r"C:\Users\x\a b\main.rs");
        let uri = path_to_uri(&p);
        assert_eq!(uri, "file:///c%3A/Users/x/a%20b/main.rs");
        assert_eq!(path_key(&uri_to_path(&uri).unwrap()), path_key(&p));
        assert_eq!(path_key(&uri_to_path("file:///C:/Users/x/a%20b/main.rs").unwrap()), path_key(&p));
    }

    #[cfg(unix)]
    #[test]
    fn unix_paths_are_file_uris_with_three_slashes() {
        let p = PathBuf::from("/Users/x/a b/main.rs");
        let uri = path_to_uri(&p);
        assert_eq!(uri, "file:///Users/x/a%20b/main.rs");
        assert_eq!(uri_to_path(&uri), Some(p));
        assert_eq!(uri_to_path("file://relative/x"), None);
    }
}
