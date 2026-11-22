//! Vendor conversation ids and transcript paths that arrive from the CLI side (brief A.9,
//! A.11; review finding: a forged SessionStart).
//!
//! `SessionStart` reaches Dardanus through the bridge, and anything that holds the
//! session's bridge token can forge it (ADR 0003 T1). Its `session_id` and
//! `transcript_path` decide what a later Resume runs (`--resume <id | path>`), so they are
//! checked before they are stored or used:
//!
//! - a conversation id must be a UUID (stored in its canonical lowercase form);
//! - a transcript path must be a plain local drive path (no UNC, `\\?\` or `\\.\` device
//!   form, no `..`), `<config>\projects\<project folder>\<id>.jsonl` of the session's own
//!   profile folder, with the file stem equal to the id;
//! - Resume runs only the id Dardanus assigned with `--session-id` or an id whose
//!   transcript exists in the profile's own `projects\` folder ([`has_transcript`]).
//!
//! Only names inside the profile's `projects\` folder are looked at; credential and
//! account files are never opened (hard constraint 2).

use std::path::{Component, Path, PathBuf, Prefix};

use crate::detect::path_inside;

/// The canonical form of a vendor conversation id (a UUID), or `None`.
pub fn session_id(raw: &str) -> Option<String> {
    let t = raw.trim();
    if t.len() != 36 {
        return None;
    }
    uuid::Uuid::parse_str(t).ok().map(|u| u.hyphenated().to_string())
}

/// `raw` as a plain local drive path (`X:\...`): no UNC, verbatim or device prefix, no
/// `.` or `..` component, absolute. Forward slashes are accepted.
pub fn local_drive_path(raw: &str) -> Option<PathBuf> {
    let text = raw.trim().replace('/', "\\");
    let text = text.trim_end_matches('\\');
    if text.is_empty() || text.len() > 1024 || text.chars().any(char::is_control) {
        return None;
    }
    // `Path::components` drops `.` segments silently; refuse them (and empty ones) here.
    if text.split('\\').skip(1).any(|seg| seg == "." || seg == ".." || seg.is_empty()) {
        return None;
    }
    let path = PathBuf::from(&text);
    let mut components = path.components();
    match components.next()? {
        Component::Prefix(p) => match p.kind() {
            Prefix::Disk(_) => {}
            _ => return None,
        },
        _ => return None,
    }
    if components.next()? != Component::RootDir {
        return None;
    }
    for c in components {
        match c {
            Component::Normal(_) => {}
            _ => return None,
        }
    }
    Some(path)
}

/// The profile's `projects\` folder.
pub fn projects_dir(config_dir: &Path) -> PathBuf {
    config_dir.join("projects")
}

/// A main transcript path the CLI reported for conversation `id`: a local drive path of
/// the form `<config_dir>\projects\<folder>\<id>.jsonl`. The file need not exist yet (the
/// CLI writes it asynchronously, brief A.2).
pub fn transcript_path(raw: &str, config_dir: &Path, id: &str) -> Option<PathBuf> {
    let path = local_drive_path(raw)?;
    let id = session_id(id)?;
    let stem = path.file_stem()?.to_str()?;
    let ext = path.extension()?.to_str()?;
    if !ext.eq_ignore_ascii_case("jsonl") || session_id(stem)? != id {
        return None;
    }
    let project = path.parent()?;
    let projects = project.parent()?;
    let config = local_drive_path(&config_dir.to_string_lossy())?;
    let own = projects_dir(&config);
    (path_inside(projects, &own) && path_inside(&own, projects)).then_some(path)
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

/// A `--resume <path>` target: an existing main transcript of the profile
/// (`<config_dir>\projects\<folder>\<id>.jsonl`) or a file inside the profile's archive
/// folder (`archive_dir`, brief §5.6 restore fallback) named `<id>.jsonl`. Returns the
/// path and the conversation id (the lock key).
pub fn resume_path(raw: &str, config_dir: Option<&Path>, archive_dir: &Path) -> Option<(PathBuf, String)> {
    let path = local_drive_path(raw)?;
    let stem = path.file_stem()?.to_str()?;
    let id = session_id(stem)?;
    if !path.extension()?.to_str()?.eq_ignore_ascii_case("jsonl") {
        return None;
    }
    let in_projects = config_dir.and_then(|c| transcript_path(raw, c, &id)).is_some();
    let in_archive = local_drive_path(&archive_dir.to_string_lossy()).is_some_and(|a| path_inside(&path, &a));
    ((in_projects || in_archive) && plain_file(&path)).then_some((path, id))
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
        }
    }

    #[test]
    fn only_plain_local_drive_paths_pass() {
        assert!(local_drive_path(r"C:\a\b.jsonl").is_some());
        assert!(local_drive_path("c:/a/b.jsonl").is_some());
        for bad in [
            r"\\server\share\b.jsonl",
            r"//server/share/b.jsonl",
            r"\\?\C:\a\b.jsonl",
            r"\\?\UNC\server\share\b.jsonl",
            r"\\.\pipe\x",
            r"\\.\C:\a\b.jsonl",
            r"C:a\b.jsonl",
            r"\a\b.jsonl",
            r"a\b.jsonl",
            r"C:\a\..\b.jsonl",
            r"C:\a\.\b.jsonl",
            "C:\\a\u{7}b.jsonl",
        ] {
            assert!(local_drive_path(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn transcript_paths_stay_in_the_profiles_projects_folder() {
        let config = Path::new(r"D:\dh\profiles\ab12cd34\claude");
        let good = format!(r"D:\dh\profiles\ab12cd34\claude\projects\D--proj\{ID}.jsonl");
        assert_eq!(transcript_path(&good, config, ID), Some(PathBuf::from(&good)));
        assert!(transcript_path(&good.to_lowercase(), config, ID).is_some(), "case-insensitive");
        for bad in [
            format!(r"D:\dh\profiles\zz99yy88\claude\projects\D--proj\{ID}.jsonl"),
            format!(r"D:\dh\profiles\ab12cd34\claude\projects\{ID}.jsonl"),
            format!(r"D:\dh\profiles\ab12cd34\claude\projects\D--proj\{ID}\subagents\{ID}.jsonl"),
            format!(r"D:\dh\profiles\ab12cd34\claude\other\D--proj\{ID}.jsonl"),
            format!(r"D:\dh\profiles\ab12cd34\claude\projects\..\..\x\{ID}.jsonl"),
            format!(r"\\attacker\share\projects\D--proj\{ID}.jsonl"),
            r"D:\dh\profiles\ab12cd34\claude\projects\D--proj\1e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10.jsonl".into(),
            format!(r"D:\dh\profiles\ab12cd34\claude\projects\D--proj\{ID}.json"),
        ] {
            assert_eq!(transcript_path(&bad, config, ID), None, "{bad}");
        }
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

        let archive = tmp.path().join("archive").join("ab12cd34");
        let raw = file.display().to_string();
        assert_eq!(resume_path(&raw, Some(&config), &archive), Some((file.clone(), ID.to_string())));
        assert_eq!(resume_path(&raw, None, &archive), None, "outside the archive and no profile folder");
        std::fs::create_dir_all(&archive).unwrap();
        let archived = archive.join(format!("{ID}.jsonl"));
        std::fs::write(&archived, b"{}\n").unwrap();
        assert!(resume_path(&archived.display().to_string(), None, &archive).is_some());
        let missing = project.join("2e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10.jsonl");
        assert_eq!(resume_path(&missing.display().to_string(), Some(&config), &archive), None, "must exist");
        let elsewhere = tmp.path().join(format!("{ID}.jsonl"));
        std::fs::write(&elsewhere, b"{}\n").unwrap();
        assert_eq!(resume_path(&elsewhere.display().to_string(), Some(&config), &archive), None);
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
        let via = link.join(format!("{ID}.jsonl")).display().to_string();
        assert_eq!(resume_path(&via, Some(&config), &tmp.path().join("archive")), None);
    }
}
