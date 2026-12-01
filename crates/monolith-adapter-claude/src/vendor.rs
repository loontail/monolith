//! Vendor conversation ids and transcripts.
//!
//! - a conversation id must be a UUID (stored in its canonical lowercase form);
//! - Resume runs only the id Monolith assigned with `--session-id` or an id whose
//!   transcript exists in the profile's own `projects` folder ([`has_transcript`]), and
//!   never a path (`--resume <id>` only).
//!
//! Only names inside the profile's `projects` folder are looked at; credential and
//! account files are never opened (hard constraint 2).

use std::path::{Path, PathBuf};

/// The canonical form of a vendor conversation id (a UUID), or `None`.
pub fn session_id(raw: &str) -> Option<String> {
    let t = raw.trim();
    if t.len() != 36 {
        return None;
    }
    uuid::Uuid::parse_str(t).ok().map(|u| u.hyphenated().to_string())
}

/// A transcript entry's uuid exactly as the CLI wrote it (it compares them as strings), when
/// it has a UUID's hyphenated shape; `None` for anything else.
pub fn entry_uuid(raw: &str) -> Option<&str> {
    (raw.len() == 36 && uuid::Uuid::parse_str(raw).is_ok()).then_some(raw)
}

/// The profile's `projects\` folder.
pub fn projects_dir(config_dir: &Path) -> PathBuf {
    config_dir.join("projects")
}

/// True when `path` is a regular file reached without a symbolic link or junction at the
/// file itself or its folder.
fn plain_file(path: &Path) -> bool {
    let not_link = |p: &Path| std::fs::symlink_metadata(p).is_ok_and(|m| !m.file_type().is_symlink());
    std::fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && !m.file_type().is_symlink())
        && path.parent().is_some_and(not_link)
}

/// True when conversation `id` has a transcript in the profile's own `projects\` folder
/// (`<config_dir>\projects\<folder>\<id>.jsonl`, a regular file).
pub fn has_transcript(config_dir: &Path, id: &str) -> bool {
    let Some(id) = session_id(id) else { return false };
    let Ok(read) = std::fs::read_dir(projects_dir(config_dir)) else { return false };
    let name = format!("{id}.jsonl");
    read.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).any(|e| plain_file(&e.path().join(&name)))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    const ID: &str = "0e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10";

    #[test]
    fn ids_must_be_uuids() {
        assert_eq!(session_id(ID).as_deref(), Some(ID));
        assert_eq!(session_id(&ID.to_uppercase()).as_deref(), Some(ID), "canonical lowercase");
        for bad in [
            "",
            "name",
            "--dangerously-skip-permissions",
            "0e7c5b8e4c614f6a9a0b4a3a1e2f6d10",
            "{0e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10}",
            "urn:uuid:0e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10",
            r"\\server\share\x.jsonl",
        ] {
            assert_eq!(session_id(bad), None, "{bad}");
            assert_eq!(entry_uuid(bad), None, "{bad}");
        }
    }

    /// An entry's uuid stays as written: the CLI finds it by string comparison.
    #[test]
    fn entry_uuids_are_kept_as_written() {
        assert_eq!(entry_uuid(ID), Some(ID));
        let upper = ID.to_uppercase();
        assert_eq!(entry_uuid(&upper), Some(upper.as_str()));
        assert_eq!(entry_uuid(&format!(" {ID}")), None, "nothing around it");
        assert_eq!(entry_uuid("--resume-session-at"), None);
    }

    #[test]
    fn transcripts_are_found_only_in_the_own_projects_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let config = tmp.path().join("claude");
        let project = projects_dir(&config).join("D--proj");
        std::fs::create_dir_all(&project).unwrap();
        assert!(!has_transcript(&config, ID));
        let file = project.join(format!("{ID}.jsonl"));
        std::fs::write(&file, b"{}\n").unwrap();
        assert!(has_transcript(&config, ID));
        assert!(has_transcript(&config, &ID.to_uppercase()));
        assert!(!has_transcript(&config, "not-a-uuid"));
        assert!(!has_transcript(&tmp.path().join("other"), ID));
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_in_projects_is_not_followed() {
        let tmp = tempfile::tempdir().unwrap();
        let config = tmp.path().join("claude");
        std::fs::create_dir_all(projects_dir(&config)).unwrap();
        let outside = tmp.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join(format!("{ID}.jsonl")), b"{}\n").unwrap();
        let link = projects_dir(&config).join("D--proj");
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&outside)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        assert!(!has_transcript(&config, ID));
    }
}
