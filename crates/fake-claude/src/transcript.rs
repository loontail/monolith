//! The session transcript, `<config>/projects/<sanitized cwd>/<session-id>.jsonl`. The
//! real format is internal and changes between versions (brief A.11); these lines only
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
    /// the parent's transcript, copied in when the file is created.
    seed: Option<PathBuf>,
}

impl Transcript {
    pub fn new(path: PathBuf, enabled: bool) -> Self {
        Transcript { path, enabled, last_uuid: None, seed: None }
    }

    /// A fork's transcript that is written with its first entry: `seed` is copied in then.
    pub fn seeded(path: PathBuf, enabled: bool, seed: PathBuf) -> Self {
        Transcript { path, enabled, last_uuid: None, seed: Some(seed) }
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
        if let Some(seed) = &self.seed
            && !self.path.exists()
            && let Err(e) = fs::copy(seed, &self.path)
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
