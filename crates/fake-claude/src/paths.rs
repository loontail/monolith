//! Config directory and transcript locations (brief A.11).

use std::path::{Path, PathBuf};

use crate::rng::fnv1a;

/// The profile's config directory: `CLAUDE_CONFIG_DIR`, else `%USERPROFILE%\.claude`
/// (`$HOME/.claude` elsewhere). The flag says whether it came from `CLAUDE_CONFIG_DIR`.
///
/// fake-claude writes files only under an explicit `CLAUDE_CONFIG_DIR`; the default
/// directory is reported but never written, so a test run cannot touch the user's real
/// Claude Code data.
pub fn config_dir() -> (PathBuf, bool) {
    if let Some(dir) = std::env::var_os("CLAUDE_CONFIG_DIR").filter(|v| !v.is_empty()) {
        return (PathBuf::from(dir), true);
    }
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    (home.join(".claude"), false)
}

/// Where `auth login` leaves what it signed in with, for `FAKE_CLAUDE_AUTH=folder` (under an
/// explicit `CLAUDE_CONFIG_DIR` only).
pub fn sign_in_file() -> Option<PathBuf> {
    let (dir, explicit) = config_dir();
    explicit.then(|| dir.join("fake-sign-in"))
}

/// Whether the sign-in state is the account folder's own.
pub fn sign_in_in_folder() -> bool {
    std::env::var("FAKE_CLAUDE_AUTH").is_ok_and(|v| v.trim() == "folder")
}

/// Project folder name: every non-alphanumeric character becomes `-`; names longer than
/// 200 characters are cut and get a hash suffix (the real hash function is internal and
/// unknown; this one is FNV-1a in base 36).
pub fn sanitize(cwd: &str) -> String {
    let s: String = cwd.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    if s.chars().count() <= 200 {
        return s;
    }
    let head: String = s.chars().take(200).collect();
    format!("{head}-{}", base36(fnv1a(cwd.as_bytes())))
}

fn base36(mut n: u64) -> String {
    const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut out = Vec::new();
    loop {
        out.push(DIGITS[(n % 36) as usize]);
        n /= 36;
        if n == 0 {
            break;
        }
    }
    out.reverse();
    String::from_utf8_lossy(&out).into_owned()
}

/// `<config>/projects/<sanitized cwd>`.
pub fn project_dir(config: &Path, cwd: &Path) -> PathBuf {
    config.join("projects").join(sanitize(&cwd.to_string_lossy()))
}

pub fn transcript_path(config: &Path, cwd: &Path, session_id: &str) -> PathBuf {
    project_dir(config, cwd).join(format!("{session_id}.jsonl"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_like_the_cli() {
        assert_eq!(sanitize(r"e:\workspace\monolith"), "e--workspace-monolith");
        assert_eq!(sanitize("/home/u/my.project"), "-home-u-my-project");
        let long = "a".repeat(250);
        let s = sanitize(&long);
        assert!(s.starts_with(&"a".repeat(200)));
        assert!(s.len() > 201 && s.len() < 220);
    }
}
