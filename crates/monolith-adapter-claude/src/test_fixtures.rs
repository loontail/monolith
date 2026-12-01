//! The real recordings the unit tests read: the newest fixtures/claude/<version>/stream
//! (`scrub_fixtures::fixtures::newest`), so a new version's recordings are what they check; and
//! the relative paths the tests write their files at.

/// A relative fixture path written with `\` (`.claude\settings.json`) as a path of this OS, one
/// component per part.
pub(crate) fn native(rel: &str) -> std::path::PathBuf {
    rel.split(['\\', '/']).filter(|p| !p.is_empty()).collect()
}

/// The text of the newest folder's recording `name` (`stream/<name>.ndjson`).
pub(crate) fn recording(name: &str) -> String {
    let path = scrub_fixtures::fixtures::newest().1.join("stream").join(format!("{name}.ndjson"));
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}
