//! Dev raw capture of a chat's stream-json traffic (debug builds only).
//!
//! With `MONOLITH_DEV_CAPTURE=1` in the app's environment, every line written to a chat's
//! stdin and every JSON line read from its stdout goes to
//! `<MONOLITH_HOME>\captures\<session>.ndjson`, one object per line:
//! `{"ts": <ms>, "dir": "in" | "out", "line": <the message>}`. The file is local only and
//! never committed (fixtures come only through `crates/scrub-fixtures`).
//!
//! Even here a few things are left out: the `account` of the `initialize` response is
//! cut to `apiKeySource` (it carries the e-mail), a `get_settings` response is cut to its
//! `applied` part (settings can hold `env` values), and the base64 data of attached images
//! and documents is replaced by its length. Release builds compile all of this out:
//! [`Capture::open`] always returns `None` there and nothing is written.

use monolith_core::{Paths, SessionId};
use serde_json::Value;

/// The environment switch.
pub const ENV: &str = "MONOLITH_DEV_CAPTURE";

/// Whether this build can capture at all (debug builds).
pub const AVAILABLE: bool = cfg!(debug_assertions);

/// Where a chat's capture goes.
pub fn path(paths: &Paths, session: &SessionId) -> std::path::PathBuf {
    paths.root.join("captures").join(format!("{session}.ndjson"))
}

/// The capture of one chat process (appends to the chat's file).
#[derive(Debug)]
pub struct Capture {
    #[cfg(debug_assertions)]
    inner: imp::Inner,
}

impl Capture {
    /// Opens the capture of `session` when the build and the environment allow it.
    pub fn open(paths: &Paths, session: &SessionId) -> Option<Capture> {
        #[cfg(debug_assertions)]
        {
            if std::env::var_os(ENV).is_some_and(|v| v == "1") {
                return imp::Inner::open(&path(paths, session)).map(|inner| Capture { inner });
            }
            None
        }
        #[cfg(not(debug_assertions))]
        {
            let _ = (paths, session);
            None
        }
    }

    /// A line Monolith wrote to stdin.
    pub fn stdin(&self, line: &Value) {
        #[cfg(debug_assertions)]
        self.inner.write("in", line);
        #[cfg(not(debug_assertions))]
        let _ = line;
    }

    /// A line the CLI wrote to stdout.
    pub fn stdout(&self, line: &Value) {
        #[cfg(debug_assertions)]
        self.inner.write("out", line);
        #[cfg(not(debug_assertions))]
        let _ = line;
    }

    /// The response to this request id is cut to its `applied` part (`get_settings`).
    pub fn settings_request(&self, request_id: &str) {
        #[cfg(debug_assertions)]
        self.inner.settings_request(request_id);
        #[cfg(not(debug_assertions))]
        let _ = request_id;
    }
}

/// The line as it is captured (see the module docs for what is cut).
pub fn sanitize(line: &Value, settings_ids: &[String]) -> Value {
    let mut v = line.clone();
    match v.get("type").and_then(Value::as_str) {
        Some("control_response") => {
            let id = v["response"]["request_id"].as_str().unwrap_or("").to_string();
            if let Some(body) = v.get_mut("response").and_then(|r| r.get_mut("response")) {
                if settings_ids.contains(&id) {
                    let applied = body.get("applied").cloned().unwrap_or(Value::Null);
                    *body = serde_json::json!({ "applied": applied, "omitted": "the rest of get_settings" });
                } else if let Some(account) = body.get_mut("account") {
                    let source = account.get("apiKeySource").cloned().unwrap_or(Value::Null);
                    *account = serde_json::json!({ "apiKeySource": source });
                }
            }
        }
        Some("user") => {
            if let Some(blocks) = v.pointer_mut("/message/content").and_then(Value::as_array_mut) {
                for b in blocks {
                    if let Some(data) = b.pointer_mut("/source/data")
                        && let Some(text) = data.as_str()
                        && b_is_base64(text)
                    {
                        *data = Value::String(format!("<{} base64 characters>", text.len()));
                    }
                }
            }
        }
        _ => {}
    }
    v
}

/// Base64 data (not a text document's own text, which is short and readable).
fn b_is_base64(text: &str) -> bool {
    text.len() > 64 && !text.contains(char::is_whitespace)
}

#[cfg(debug_assertions)]
mod imp {
    use std::fs::File;
    use std::io::Write;
    use std::path::Path;
    use std::sync::Mutex;

    use serde_json::{Value, json};

    #[derive(Debug)]
    pub(super) struct Inner {
        file: Mutex<File>,
        settings_ids: Mutex<Vec<String>>,
    }

    impl Inner {
        pub(super) fn open(path: &Path) -> Option<Inner> {
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir).ok()?;
            }
            let file = std::fs::OpenOptions::new().create(true).append(true).open(path).ok()?;
            tracing::warn!(file = %path.display(), "MONOLITH_DEV_CAPTURE=1: this chat's stream-json lines are captured");
            Some(Inner { file: Mutex::new(file), settings_ids: Mutex::new(Vec::new()) })
        }

        pub(super) fn settings_request(&self, id: &str) {
            let mut ids = self.settings_ids.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            ids.push(id.to_string());
            if ids.len() > 64 {
                ids.remove(0);
            }
        }

        pub(super) fn write(&self, dir: &str, line: &Value) {
            let ids = self.settings_ids.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone();
            let entry = json!({ "ts": crate::session::now().0, "dir": dir, "line": super::sanitize(line, &ids) });
            let mut bytes = serde_json::to_vec(&entry).unwrap_or_default();
            bytes.push(b'\n');
            let mut f = self.file.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            if let Err(e) = f.write_all(&bytes) {
                tracing::debug!(error = %e, "capture write failed");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use serde_json::json;

    #[test]
    fn captures_cut_what_the_account_sets_and_attachment_data() {
        let init = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": "init-1",
            "response": { "commands": [], "account": { "email": "someone@example.invalid", "apiKeySource": "none" } } } });
        let cut = sanitize(&init, &[]);
        assert_eq!(cut["response"]["response"]["account"], json!({ "apiKeySource": "none" }));
        assert!(!cut.to_string().contains("example.invalid"));
        let settings = json!({ "type": "control_response", "response": { "subtype": "success", "request_id": "req-2",
            "response": { "applied": { "effort": "high" }, "effective": { "env": { "SECRET": "x" } } } } });
        let cut = sanitize(&settings, &["req-2".to_string()]);
        assert_eq!(cut["response"]["response"]["applied"], json!({ "effort": "high" }));
        assert!(!cut.to_string().contains("SECRET"));
        let data = "A".repeat(200);
        let user = json!({ "type": "user", "message": { "content": [{ "type": "text", "text": "hi" },
            { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": data } }] } });
        let cut = sanitize(&user, &[]);
        assert_eq!(cut["message"]["content"][1]["source"]["data"], "<200 base64 characters>");
        assert_eq!(cut["message"]["content"][0]["text"], "hi");
    }

    #[test]
    fn capture_needs_the_switch_and_a_debug_build() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().to_path_buf() };
        let session = SessionId::new("s1");
        // The test process never sets the switch.
        if std::env::var_os(ENV).is_none() {
            assert!(Capture::open(&paths, &session).is_none());
        }
        assert_eq!(AVAILABLE, cfg!(debug_assertions));
        assert!(
            path(&paths, &session).ends_with("captures\\s1.ndjson")
                || path(&paths, &session).ends_with("captures/s1.ndjson")
        );
    }

    /// Release builds have no capture at all (run with `cargo test --release`).
    #[cfg(not(debug_assertions))]
    #[test]
    fn capture_is_compiled_out_of_release_builds() {
        assert!(!AVAILABLE);
        let tmp = tempfile::tempdir().unwrap();
        // SAFETY: a single-threaded check of the switch in this test only.
        unsafe { std::env::set_var(ENV, "1") };
        assert!(Capture::open(&Paths { root: tmp.path().to_path_buf() }, &SessionId::new("s1")).is_none());
        assert!(!tmp.path().join("captures").exists());
    }
}
