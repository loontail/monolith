//! What a page asks the user, and the answers (docs/design/browser.md "What a page asks for").
//!
//! The engine holds the page's question open and reports a [`Prompt`]; the pane's own UI shows
//! it; [`crate::BrowserEngine::answer`] takes the user's click ([`crate::BrowserClick`]).
//! Nothing on any other route answers one (ADR 0003 T39). A prompt nobody answers is refused
//! when the page goes away.

use serde::{Deserialize, Serialize};

use crate::approvals::SiteOrigin;
use crate::engine::{TabId, shown_text};
use crate::sites::SiteFeature;

/// Questions of one tab that wait at once; more are refused.
pub const MAX_WAITING: usize = 4;
/// The longest dialog text and reply.
pub const MAX_MESSAGE: usize = 2000;

/// A question of this run.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(transparent)]
pub struct PromptId(pub u32);

/// `alert`, `confirm`, `prompt`, and leaving a page that asks to stay.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum DialogKind {
    Alert,
    Confirm,
    Prompt,
    BeforeUnload,
}

/// What is asked. Text from the page is cut and without control or bidi characters.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Ask {
    /// A site wants to use something.
    Feature { feature: SiteFeature, origin: SiteOrigin },
    /// A page's own dialog.
    Dialog { dialog: DialogKind, message: String, default_text: String, host: Option<String> },
    /// A download: nothing is written before the answer.
    Download {
        file_name: String,
        host: Option<String>,
        /// Bytes; `None` when the server did not say.
        size: Option<f64>,
        /// A file that can run a program when it is opened.
        runs: bool,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Prompt {
    pub id: PromptId,
    pub tab: TabId,
    pub ask: Ask,
}

/// The user's answer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Answer {
    /// No.
    Refuse,
    /// Yes, this once; a prompt's text.
    Accept { text: Option<String> },
    /// A feature: yes or no for this site from now on.
    Remember { allow: bool },
    /// A dialog: no, and no more dialogs until the page is left.
    RefuseAll,
}

/// Where a download is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum DownloadState {
    Running,
    Done,
    /// It stopped, or the user cancelled it.
    Failed,
}

/// A download the user accepted.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DownloadInfo {
    /// The prompt it was accepted on.
    pub id: PromptId,
    pub tab: TabId,
    pub file_name: String,
    /// Bytes.
    pub received: f64,
    pub total: Option<f64>,
    pub state: DownloadState,
}

/// Extensions that run a program when the file is opened (the confirm says so).
const RUNS: &[&str] = &[
    "appinstaller",
    "application",
    "appref-ms",
    "appx",
    "appxbundle",
    "bat",
    "chm",
    "cmd",
    "com",
    "cpl",
    "dll",
    "exe",
    "gadget",
    "hta",
    "img",
    "inf",
    "iso",
    "jar",
    "js",
    "jse",
    "library-ms",
    "lnk",
    "msc",
    "msi",
    "msix",
    "msixbundle",
    "msp",
    "pif",
    "ps1",
    "py",
    "pyw",
    "rdp",
    "reg",
    "scf",
    "scr",
    "sct",
    "settingcontent-ms",
    "sh",
    "theme",
    "url",
    "vb",
    "vbe",
    "vbs",
    "vhd",
    "vhdx",
    "website",
    "wsf",
    "wsh",
    "xll",
];

/// Whether opening the file runs a program.
pub fn runs(file_name: &str) -> bool {
    let name = file_name.trim_end_matches(['.', ' ']).to_ascii_lowercase();
    name.rsplit_once('.').is_some_and(|(_, ext)| RUNS.contains(&ext))
}

/// A file name that is safe to write in a folder: the last part of what the engine or the
/// server proposed, without characters or names that mean something else.
pub fn safe_file_name(proposed: &str) -> String {
    let last = proposed.rsplit(['/', '\\']).next().unwrap_or_default();
    let clean: String = shown_text(last, 32 * 1024)
        .chars()
        .map(|c| if matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*') { '_' } else { c })
        .collect();
    let clean = clean.trim().trim_matches(['.', ' ']);
    let stem = clean.split('.').next().unwrap_or_default().trim_end().to_ascii_lowercase();
    let device = matches!(stem.as_str(), "con" | "prn" | "aux" | "nul" | "conin$" | "conout$")
        || (stem.chars().count() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.ends_with(|c: char| c.is_ascii_digit() || matches!(c, '\u{b9}' | '\u{b2}' | '\u{b3}')));
    let name = if clean.is_empty() || device { format!("download {clean}").trim().to_string() } else { clean.into() };
    // Room for a counter and the engine's own suffix; the extension stays.
    let (stem, ext) = split_name(&name);
    let ext: String = ext.chars().take(40).collect();
    let stem: String = stem.chars().take(120 - ext.chars().count()).collect();
    format!("{stem}{ext}").trim_end_matches([' ', '.']).to_string()
}

/// A name's stem and its extension with the dot.
fn split_name(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(at) if at > 0 => name.split_at(at),
        _ => (name, ""),
    }
}

/// `name`, or `name (2)`, ... : the first one `taken` does not have.
pub fn free_name(name: &str, taken: impl Fn(&str) -> bool) -> Option<String> {
    if !taken(name) {
        return Some(name.to_string());
    }
    let (stem, ext) = split_name(name);
    (2..1000).map(|n| format!("{stem} ({n}){ext}")).find(|n| !taken(n))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn file_names_are_safe_to_write() {
        for (proposed, safe) in [
            ("report.zip", "report.zip"),
            (r"C:\Users\x\Downloads\report.zip", "report.zip"),
            ("../../evil.exe", "evil.exe"),
            ("a/b\\c.txt", "c.txt"),
            ("", "download"),
            ("...", "download"),
            (" . ", "download"),
            ("con.txt", "download con.txt"),
            ("NUL", "download NUL"),
            ("com1.log", "download com1.log"),
            ("x.txt. . ", "x.txt"),
            ("a:b.txt", "a_b.txt"),
            ("a\u{202e}txt.exe", "atxt.exe"),
            ("\u{43e}\u{442}\u{447}\u{435}\u{442}.pdf", "\u{43e}\u{442}\u{447}\u{435}\u{442}.pdf"),
            (".gitignore", "gitignore"),
        ] {
            assert_eq!(safe_file_name(proposed), safe, "{proposed:?}");
        }
        let long = safe_file_name(&format!("{}.tar", "a".repeat(5000)));
        assert!(long.chars().count() <= 120 && long.ends_with(".tar"), "{long}");
        let long = safe_file_name(&format!("a.{}", "b".repeat(5000)));
        assert!(long.chars().count() <= 120, "{long}");
    }

    #[test]
    fn a_taken_name_gets_a_number() {
        let taken = ["a.zip", "a (2).zip", "b"];
        let has = |n: &str| taken.contains(&n);
        assert_eq!(free_name("c.zip", has).unwrap(), "c.zip");
        assert_eq!(free_name("a.zip", has).unwrap(), "a (3).zip");
        assert_eq!(free_name("b", has).unwrap(), "b (2)");
        assert_eq!(free_name("x", |_| true), None);
    }

    #[test]
    fn files_that_run_are_known() {
        for name in ["a.exe", "a.EXE", "a.txt.lnk", "setup.msi", "x.ps1", "x.exe. ", "a.url", "a.js"] {
            assert!(runs(name), "{name}");
        }
        for name in ["a.zip", "a.pdf", "exe", "a.exe.txt", "a"] {
            assert!(!runs(name), "{name}");
        }
    }

    #[test]
    fn the_wire_shape_is_tagged() {
        let ask = Ask::Download { file_name: "a.zip".into(), host: None, size: Some(3.0), runs: false };
        assert_eq!(
            serde_json::to_value(Prompt { id: PromptId(4), tab: TabId(2), ask }).unwrap(),
            serde_json::json!({ "id": 4, "tab": 2, "ask":
                { "kind": "download", "fileName": "a.zip", "host": null, "size": 3.0, "runs": false } })
        );
        let answer: Answer = serde_json::from_str(r#"{ "kind": "remember", "allow": false }"#).unwrap();
        assert_eq!(answer, Answer::Remember { allow: false });
        let answer: Answer = serde_json::from_str(r#"{ "kind": "accept", "text": null }"#).unwrap();
        assert_eq!(answer, Answer::Accept { text: None });
    }
}
