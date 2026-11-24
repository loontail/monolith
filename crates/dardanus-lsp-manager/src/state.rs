//! The user's choices, kept in `lsp\state.json` (written atomically; an unreadable file is
//! moved aside and the defaults apply):
//!
//! - per language: the answer to the first-open prompt and which server runs (Managed,
//!   Installed or Custom);
//! - per runtime: Managed (Dardanus's pinned Node.js) or an installed one the user picked;
//! - the update setting ("Check for language-server updates when Dardanus starts", off by
//!   default) and when the last check ran.
//!
//! Every change comes from a click (the desktop passes a `UserClick`), so a file the user
//! never touched keeps the defaults: nothing is downloaded, nothing is checked.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const STATE_SCHEMA: u32 = 1;

/// The answer to "Install the <language> language server …?".
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum PromptAnswer {
    /// "Download and use": the managed server is chosen (the download is its own click).
    Download,
    /// "Use installed …": an installed server is chosen.
    UseInstalled,
    /// "Not now": no prompt again; Settings and the editor's passive offer stay.
    NotNow,
    /// "Never for <language>": no prompt and no offer again.
    Never,
}

/// Which server runs for a language.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Choice {
    /// The catalog server Dardanus downloaded.
    Managed { server: String },
    /// A catalog server installed outside Dardanus, at a path detection found.
    Installed { server: String, path: String },
    /// A program and arguments the user entered.
    Custom { program: String, args: Vec<String> },
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanguageState {
    #[serde(default)]
    pub prompt: Option<PromptAnswer>,
    #[serde(default)]
    pub choice: Option<Choice>,
}

/// Which Node.js runs npm-based servers.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RuntimeChoice {
    /// Dardanus's pinned download (`lsp\node\<version>\`).
    Managed,
    /// An installed `node.exe` the user picked, with the version it reported then.
    Installed { path: String, version: String },
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePrefs {
    /// "Check for language-server updates when Dardanus starts" (at most once a day).
    #[serde(default)]
    pub check_on_start: bool,
    /// When the last check ran (ms since 1970), by click or schedule.
    #[serde(default)]
    pub last_check: Option<u64>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    #[serde(default)]
    pub schema: u32,
    #[serde(default)]
    pub languages: BTreeMap<String, LanguageState>,
    #[serde(default)]
    pub runtimes: BTreeMap<String, RuntimeChoice>,
    #[serde(default)]
    pub updates: UpdatePrefs,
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

    pub fn language(&self, language: &str) -> LanguageState {
        self.languages.get(language).cloned().unwrap_or_default()
    }

    pub fn language_mut(&mut self, language: &str) -> &mut LanguageState {
        self.languages.entry(language.to_string()).or_default()
    }
}
