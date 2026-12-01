//! The user's switches, kept in `lsp\state.json` (written atomically; an unreadable file is
//! moved aside and the defaults apply): per language on or off, and for a server found on this
//! PC the path the user switched on. A server Monolith installed is on until it is switched off,
//! one found on this PC is off until it is switched on.
//!
//! Every change comes from a click (the desktop passes a `UserClick`), so a file the user
//! never touched keeps the defaults: nothing is installed, nothing that was found runs. The update
//! of an installed server changes no switch.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const STATE_SCHEMA: u32 = 2;

/// What the user said about one language.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Switch {
    /// Not said: what the state of its server makes of it.
    #[serde(default)]
    pub on: Option<bool>,
    /// The server found on this PC that was switched on. Another one asks for its own click.
    #[serde(default)]
    pub found: Option<PathBuf>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    #[serde(default)]
    pub schema: u32,
    #[serde(default)]
    pub switches: BTreeMap<String, Switch>,
}

impl State {
    /// Loads `path`; a missing file gives the defaults, an unreadable one is moved aside.
    pub fn load(path: &Path) -> State {
        match std::fs::read(path) {
            Ok(bytes) => match serde_json::from_slice::<State>(&bytes) {
                Ok(s) => s,
                Err(e) => {
                    tracing::warn!(error = %e, "language servers: state.json is unreadable; using the defaults");
                    let aside = path.with_extension("json.bad");
                    let _ = std::fs::rename(path, aside);
                    State::default()
                }
            },
            Err(_) => State::default(),
        }
    }

    /// Writes `path` atomically (a temporary file, then a rename over it).
    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut copy = self.clone();
        copy.schema = STATE_SCHEMA;
        let bytes = serde_json::to_vec_pretty(&copy).map_err(std::io::Error::other)?;
        let tmp: PathBuf = path.with_extension("json.tmp");
        std::fs::write(&tmp, bytes)?;
        std::fs::rename(&tmp, path)
    }

    pub fn switch(&self, language: &str) -> Switch {
        self.switches.get(language).cloned().unwrap_or_default()
    }
}
