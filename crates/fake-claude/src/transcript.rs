//! The session transcript, `<config>/projects/<sanitized cwd>/<session-id>.jsonl`. The
//! real format is internal and changes between versions; these lines only
//! resemble it: `type` user/assistant, `message`, `uuid`, `parentUuid`, `sessionId`,
//! `timestamp`, `cwd`, `version`.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;

use serde_json::{Map, Value, json};

use crate::log::log;

#[derive(Debug)]
pub struct Transcript {
    pub path: PathBuf,
    /// False unless the path lies under an explicit `CLAUDE_CONFIG_DIR`.
    pub enabled: bool,
    last_uuid: Option<String>,
    /// A fork whose copy waits for the file's first entry (`FAKE_CLAUDE_FORK_TRANSCRIPT=first-message`):
    /// the parent's transcript, copied in when the file is created (up to the entry
    /// `--resume-session-at` names, if any).
    seed: Option<(PathBuf, Option<String>)>,
}

/// The lines of transcript `from` up to and including the first entry whose `uuid` is `at`
/// (all of them without `at`); `None` when the file cannot be read or no entry has that uuid.
pub fn lines_until(from: &std::path::Path, at: Option<&str>) -> Option<String> {
    let text = fs::read_to_string(from).ok()?;
    let Some(at) = at else { return Some(text) };
    let mut kept = String::new();
    for line in text.split_inclusive('\n') {
        kept.push_str(line);
        let uuid = serde_json::from_str::<Value>(line)
            .ok()
            .and_then(|v| v.get("uuid").and_then(Value::as_str).map(str::to_string));
        if uuid.as_deref() == Some(at) {
            return Some(kept);
        }
    }
    None
}

/// Writes the lines of `from` up to the entry `at` (all of them without it) as `to`.
pub fn copy_until(from: &std::path::Path, to: &std::path::Path, at: Option<&str>) -> std::io::Result<()> {
    let kept = lines_until(from, at).ok_or_else(|| std::io::Error::other("the entry is not in the transcript"))?;
    fs::write(to, kept)
}

impl Transcript {
    pub fn new(path: PathBuf, enabled: bool) -> Self {
        Transcript { path, enabled, last_uuid: None, seed: None }
    }

    /// A fork's transcript that is written with its first entry: `seed` is copied in then, up to
    /// the entry `until` names (all of it without one).
    pub fn seeded(path: PathBuf, enabled: bool, seed: PathBuf, until: Option<String>) -> Self {
        Transcript { path, enabled, last_uuid: None, seed: Some((seed, until)) }
    }

    pub fn path_string(&self) -> String {
        self.path.to_string_lossy().into_owned()
    }

    /// Creates the folder and an empty file (or keeps an existing one).
    pub fn touch(&mut self) {
        if !self.enabled {
            return;
        }
        if let Some(dir) = self.path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let Some((seed, until)) = &self.seed
            && !self.path.exists()
            && let Err(e) = copy_until(seed, &self.path, until.as_deref())
        {
            log("transcript_error", json!({ "error": e.to_string() }));
        }
        if let Err(e) = OpenOptions::new().create(true).append(true).open(&self.path) {
            log("transcript_error", json!({ "error": e.to_string() }));
        }
        self.seed = None;
    }

    /// Appends one entry, linking it to the previous one with `parentUuid`.
    pub fn append(&mut self, mut entry: Map<String, Value>, uuid: String) {
        entry.insert("parentUuid".into(), self.last_uuid.clone().map_or(Value::Null, Value::String));
        entry.insert("uuid".into(), Value::String(uuid.clone()));
        self.last_uuid = Some(uuid);
        if !self.enabled {
            return;
        }
        self.touch();
        let mut line = Value::Object(entry).to_string();
        line.push('\n');
        if let Ok(mut f) = OpenOptions::new().append(true).open(&self.path) {
            let _ = f.write_all(line.as_bytes());
        }
    }
}
