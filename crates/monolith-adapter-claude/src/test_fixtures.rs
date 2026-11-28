//! The real recordings the unit tests read: the newest fixtures/claude/<version>/stream
//! (`scrub_fixtures::fixtures::newest`), so a new version's recordings are what they check.

/// The text of the newest folder's recording `name` (`stream/<name>.ndjson`).
pub(crate) fn recording(name: &str) -> String {
    let path = scrub_fixtures::fixtures::newest().1.join("stream").join(format!("{name}.ndjson"));
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}
