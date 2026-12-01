//! A tiny LSP client over the real host (`monolith_lsp_manager::host`): the pipe child in its
//! job, the Content-Length framing and the sink the desktop's channel implements.

#![allow(clippy::unwrap_used, clippy::expect_used, dead_code)]

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use monolith_lsp_manager::host::{Host, HostEvent, HostKey, HostSink};
use monolith_lsp_manager::launch::{LaunchSource, ServerLaunch, server_env};
use serde_json::{Value, json};

pub const WAIT: Duration = Duration::from_secs(20);

struct Sink {
    messages: Mutex<Sender<Vec<u8>>>,
    events: Mutex<Sender<HostEvent>>,
}

impl HostSink for Sink {
    fn message(&self, body: Vec<u8>) {
        let _ = self.messages.lock().unwrap().send(body);
    }
    fn event(&self, event: HostEvent) {
        let _ = self.events.lock().unwrap().send(event);
    }
}

pub fn fake_lsp() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_fake-lsp"))
}

pub fn launch(args: &[&str]) -> ServerLaunch {
    ServerLaunch {
        server: "fake-lsp".into(),
        name: "fake-lsp".into(),
        program: fake_lsp(),
        args: args.iter().map(|s| s.to_string()).collect(),
        env_additions: vec![],
        version: None,
        source: LaunchSource::Found,
    }
}

/// `file:///C:/…` for a path, as Monolith's client writes them (`file:///…` for a Unix path).
pub fn uri(path: &Path) -> String {
    let text = path.to_string_lossy().replace('\\', "/");
    let text = text.strip_prefix('/').unwrap_or(&text);
    let mut out = String::from("file:///");
    for (i, seg) in text.split('/').enumerate() {
        if i > 0 {
            out.push('/');
        }
        for b in seg.bytes() {
            if b.is_ascii_alphanumeric() || b"-._~:".contains(&b) {
                out.push(b as char);
            } else {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    out
}

/// The path of a `file:` URI in either spelling (lowercased, for comparisons).
pub fn uri_key(uri: &str) -> String {
    let rest = uri.trim_start_matches("file:///");
    let mut out = Vec::new();
    let bytes = rest.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 3 <= bytes.len()
            && let Ok(v) = u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("zz"), 16)
        {
            out.push(v);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).replace('/', "\\").to_lowercase()
}

pub struct Client {
    pub host: Arc<Host>,
    messages: Receiver<Vec<u8>>,
    pub events: Receiver<HostEvent>,
    /// Server messages that arrived while waiting for something else.
    queue: VecDeque<Value>,
    next: u64,
}

impl Client {
    pub fn start(root: &Path, args: &[&str]) -> Client {
        let (mt, mr) = mpsc::channel();
        let (et, er) = mpsc::channel();
        let sink = Arc::new(Sink { messages: Mutex::new(mt), events: Mutex::new(et) });
        let base: Vec<(String, String)> = std::env::vars().collect();
        let host = Host::start(
            HostKey { server: "fake-lsp".into(), root: root.to_path_buf() },
            launch(args),
            server_env(&base, &[]),
            root.to_path_buf(),
            sink,
        )
        .unwrap();
        Client { host, messages: mr, events: er, queue: VecDeque::new(), next: 0 }
    }

    pub fn send(&self, value: &Value) {
        self.host.send(value.to_string().into_bytes()).unwrap();
    }

    pub fn notify(&self, method: &str, params: Value) {
        self.send(&json!({ "jsonrpc": "2.0", "method": method, "params": params }));
    }

    /// Sends a request without waiting; returns its id.
    pub fn request_id(&mut self, method: &str, params: Value) -> u64 {
        self.next += 1;
        self.send(&json!({ "jsonrpc": "2.0", "id": self.next, "method": method, "params": params }));
        self.next
    }

    fn receive(&mut self, deadline: Instant) -> Value {
        if let Some(v) = self.queue.pop_front() {
            return v;
        }
        let left = deadline.saturating_duration_since(Instant::now());
        let body = self.messages.recv_timeout(left).expect("a message from the server");
        serde_json::from_slice(&body).unwrap()
    }

    /// The next server message that matches, keeping the others in order for later.
    pub fn wait_for(&mut self, what: &str, pred: impl Fn(&Value) -> bool) -> Value {
        let deadline = Instant::now() + WAIT;
        let mut skipped = VecDeque::new();
        loop {
            assert!(Instant::now() < deadline, "timed out waiting for {what}");
            let v = self.receive(deadline);
            if pred(&v) {
                skipped.extend(self.queue.drain(..));
                self.queue = skipped;
                return v;
            }
            skipped.push_back(v);
        }
    }

    /// A request and its result (an error fails the test).
    pub fn request(&mut self, method: &str, params: Value) -> Value {
        let id = self.request_id(method, params);
        let reply = self.wait_for(method, |v| v["id"] == json!(id) && v.get("method").is_none());
        assert!(reply.get("error").is_none_or(Value::is_null), "{method}: {reply}");
        reply["result"].clone()
    }

    pub fn initialize(&mut self, root: &Path) -> Value {
        let result = self.request(
            "initialize",
            json!({ "processId": null, "rootUri": uri(root), "capabilities": {
                "workspace": { "applyEdit": true } } }),
        );
        self.notify("initialized", json!({}));
        result
    }

    pub fn open(&self, path: &Path, language: &str, text: &str) -> String {
        let u = uri(path);
        self.notify(
            "textDocument/didOpen",
            json!({ "textDocument": { "uri": u, "languageId": language, "version": 0, "text": text } }),
        );
        u
    }

    pub fn diagnostics_for(&mut self, uri: &str) -> Vec<Value> {
        let key = uri_key(uri);
        let v = self.wait_for("diagnostics", |v| {
            v["method"] == "textDocument/publishDiagnostics"
                && uri_key(v["params"]["uri"].as_str().unwrap_or("")) == key
        });
        v["params"]["diagnostics"].as_array().cloned().unwrap_or_default()
    }

    /// shutdown, exit, and the host's report that the process ended.
    pub fn shut_down(mut self) -> HostEvent {
        self.request("shutdown", Value::Null);
        self.notify("exit", Value::Null);
        self.events.recv_timeout(WAIT).expect("the server ended")
    }
}

pub fn position(line: u64, character: u64) -> Value {
    json!({ "line": line, "character": character })
}
