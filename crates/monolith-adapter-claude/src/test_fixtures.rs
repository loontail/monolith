//! The real recordings the unit tests read: the newest fixtures/claude/<version>/stream
//! (`scrub_fixtures::fixtures::newest`), so a new version's recordings are what they check; and
//! the relative paths the tests write their files at.

/// A relative fixture path written with `\` (`.claude\settings.json`) as a path of this OS, one
/// component per part.
pub(crate) fn native(rel: &str) -> std::path::PathBuf {
    rel.split(['\\', '/']).filter(|p| !p.is_empty()).collect()
}

/// A folder link at `link` to `target`: a junction on Windows (no privilege needed), a symbolic
/// link elsewhere.
pub(crate) fn link_dir(target: &std::path::Path, link: &std::path::Path) {
    #[cfg(windows)]
    {
        let made = std::process::Command::new("cmd")
            .args(["/d", "/c", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()
            .unwrap_or_else(|e| panic!("mklink: {e}"));
        assert!(made.status.success(), "{made:?}");
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap_or_else(|e| panic!("symlink {}: {e}", link.display()));
}

/// Removes a [`link_dir`] link, never what it leads to.
pub(crate) fn unlink_dir(link: &std::path::Path) {
    #[cfg(windows)]
    std::fs::remove_dir(link).unwrap_or_else(|e| panic!("{}: {e}", link.display()));
    #[cfg(unix)]
    std::fs::remove_file(link).unwrap_or_else(|e| panic!("{}: {e}", link.display()));
}

/// The text of the newest folder's recording `name` (`stream/<name>.ndjson`).
pub(crate) fn recording(name: &str) -> String {
    let path = scrub_fixtures::fixtures::newest().1.join("stream").join(format!("{name}.ndjson"));
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}
