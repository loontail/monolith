//! Where the recorded CLI fixtures live: `fixtures/claude/<version>/`, one folder per Claude
//! Code version (`stream/` recordings, `events/` what the mapper gives for them,
//! `cli-strings.json` what the binary names). Tests read the newest folder, so a new
//! version's recordings replace the old ones in every test at once.

use std::path::{Path, PathBuf};

/// `fixtures/claude` of this repository.
pub fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/claude")
}

/// A version folder's name as numbers (`2.1.331` → `[2, 1, 331]`); None for other names.
pub fn parse_version(name: &str) -> Option<Vec<u64>> {
    let parts: Option<Vec<u64>> = name.split('.').map(|p| p.parse().ok()).collect();
    parts.filter(|p| p.len() == 3)
}

/// The version folders under `dir`, oldest first.
pub fn versions_in(dir: &Path) -> Vec<(String, PathBuf)> {
    let mut out: Vec<(Vec<u64>, String, PathBuf)> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            parse_version(&name).map(|v| (v, name, e.path()))
        })
        .collect();
    out.sort();
    out.into_iter().map(|(_, name, path)| (name, path)).collect()
}

/// The newest version folder of [`root`]: its version and its path.
///
/// # Panics
/// When there is none (the repository always has one).
pub fn newest() -> (String, PathBuf) {
    versions_in(&root()).pop().unwrap_or_else(|| panic!("no version folder in {}", root().display()))
}

/// The recordings (`stream/*.ndjson`) of a version folder by name, sorted.
pub fn recordings(version_dir: &Path) -> Vec<(String, PathBuf)> {
    let mut out: Vec<(String, PathBuf)> = std::fs::read_dir(version_dir.join("stream"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "ndjson"))
        .filter_map(|p| Some((p.file_stem()?.to_string_lossy().into_owned(), p)))
        .collect();
    out.sort();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_sort_by_number_not_by_text() {
        let tmp = std::env::temp_dir().join(format!("scrub-fixtures-versions-{}", std::process::id()));
        for name in ["2.1.99", "2.1.331", "2.1.4", "notes", "2.1"] {
            std::fs::create_dir_all(tmp.join(name)).unwrap();
        }
        let names: Vec<String> = versions_in(&tmp).into_iter().map(|(n, _)| n).collect();
        let _ = std::fs::remove_dir_all(&tmp);
        assert_eq!(names, ["2.1.4", "2.1.99", "2.1.331"]);
        assert_eq!(parse_version("2.1.331"), Some(vec![2, 1, 331]));
        assert_eq!(parse_version("2.1.x"), None);
    }

    #[test]
    fn the_repository_has_a_newest_folder_with_recordings() {
        let (version, dir) = newest();
        assert!(parse_version(&version).is_some());
        assert!(!recordings(&dir).is_empty(), "{} has no stream/*.ndjson", dir.display());
    }
}
