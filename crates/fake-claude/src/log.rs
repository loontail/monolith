//! Debug log: JSON Lines appended to the file named by `FAKE_CLAUDE_LOG`. Nothing is
//! logged when it is unset. Header values and environment values are never written;
//! callers pass names only.

use std::fs::{File, OpenOptions};
use std::io::Write;
use std::sync::{Mutex, OnceLock};

use serde_json::{Map, Value, json};

static LOG: OnceLock<Option<Mutex<File>>> = OnceLock::new();

pub fn init() {
    LOG.get_or_init(|| {
        let path = std::env::var_os("FAKE_CLAUDE_LOG").filter(|p| !p.is_empty())?;
        OpenOptions::new().create(true).append(true).open(path).ok().map(Mutex::new)
    });
}

pub fn enabled() -> bool {
    matches!(LOG.get(), Some(Some(_)))
}

/// Appends `{"ts", "pid", "event", ...fields}` as one line.
pub fn log(event: &str, fields: Value) {
    let Some(Some(file)) = LOG.get() else { return };
    let mut m = Map::new();
    m.insert("ts".into(), json!(crate::time::now_iso()));
    m.insert("pid".into(), json!(std::process::id()));
    m.insert("event".into(), json!(event));
    if let Value::Object(extra) = fields {
        m.extend(extra);
    }
    let mut line = Value::Object(m).to_string();
    line.push('\n');
    if let Ok(mut f) = file.lock() {
        let _ = f.write_all(line.as_bytes());
    }
}
