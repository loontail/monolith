//! Entry names: what an archive's stored name may become on disk, and the next free name
//! beside a taken one.

use std::path::{Component, Path};

const RESERVED: &[&str] = &["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"];

fn reserved(component: &str) -> bool {
    let stem = component.split('.').next().unwrap_or(component).trim_end().to_ascii_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        return true;
    }
    let b = stem.as_bytes();
    b.len() == 4
        && (stem.starts_with("COM") || stem.starts_with("LPT"))
        && (b[3].is_ascii_digit() || matches!(stem.chars().nth(3), Some('¹' | '²' | '³')))
}

/// A relative path that stays inside the folder it is joined to, with `/` separators: no
/// absolute or drive paths, no `..`, no alternate data streams, no reserved device names, no
/// trailing dots or spaces (which Windows strips, so two names could land on one file), no
/// control characters. `.` and empty components fall away. `None` when nothing safe is left.
pub fn safe_relative(name: &str) -> Option<String> {
    let normalized = name.replace('\\', "/");
    if normalized.is_empty() || normalized.starts_with('/') || normalized.contains('\0') {
        return None;
    }
    let mut parts = Vec::new();
    for part in normalized.split('/') {
        match part {
            "" | "." => continue,
            ".." => return None,
            p => {
                if p.chars().any(|c| c.is_control() || matches!(c, ':' | '<' | '>' | '"' | '|' | '?' | '*'))
                    || p.ends_with('.')
                    || p.ends_with(' ')
                    || reserved(p)
                {
                    return None;
                }
                parts.push(p);
            }
        }
    }
    if parts.is_empty() {
        return None;
    }
    let joined = parts.join("/");
    // Belt and braces: what std makes of it must be plain normal components.
    if !Path::new(&joined).components().all(|c| matches!(c, Component::Normal(_))) {
        return None;
    }
    Some(joined)
}

/// Extensions that stay together when a number goes before them.
const DOUBLE: &[&str] = &[".tar.gz", ".tar.xz", ".tar.zst", ".tar.bz2"];

/// `name` itself when `taken` says it is free, else `stem (1).ext`, `stem (2).ext` and so on,
/// as Explorer numbers a copy (`a.tar.gz` becomes `a (1).tar.gz`). `None` past 9999.
pub fn unique_name(name: &str, taken: impl Fn(&str) -> bool) -> Option<String> {
    if !taken(name) {
        return Some(name.to_string());
    }
    let lower = name.to_ascii_lowercase();
    let split = DOUBLE
        .iter()
        .find(|ext| lower.ends_with(*ext) && lower.len() > ext.len())
        .map(|ext| name.len() - ext.len())
        .or_else(|| name.rfind('.').filter(|at| *at > 0))
        .unwrap_or(name.len());
    let (stem, ext) = name.split_at(split);
    (1..10_000).map(|n| format!("{stem} ({n}){ext}")).find(|candidate| !taken(candidate))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn unsafe_names_are_refused() {
        for bad in [
            "../evil.exe",
            "a/../../evil.exe",
            "/abs/path",
            "\\abs\\path",
            "C:\\Windows\\evil.exe",
            "C:evil.exe",
            "a/b:stream",
            "nul",
            "NUL.txt",
            "bin/COM1.exe",
            "lpt9",
            "trailing./x",
            "space /x",
            "a\0b",
            "a\u{7}b",
            "",
            ".",
            "./",
            "a/<b>",
        ] {
            assert!(safe_relative(bad).is_none(), "{bad:?} passed");
        }
        assert_eq!(safe_relative("bin/clangd.exe").as_deref(), Some("bin/clangd.exe"));
        assert_eq!(safe_relative("bin\\clangd.exe").as_deref(), Some("bin/clangd.exe"));
        assert_eq!(safe_relative("./a//b/").as_deref(), Some("a/b"));
        assert_eq!(safe_relative("console.log.js").as_deref(), Some("console.log.js"));
        assert_eq!(safe_relative("company.txt").as_deref(), Some("company.txt"));
    }

    #[test]
    fn a_taken_name_gets_the_next_number() {
        let taken = ["a.zip", "a (1).zip", "src", "runtime.tar.gz", ".env"];
        let is = |n: &str| taken.contains(&n);
        assert_eq!(unique_name("b.zip", is).as_deref(), Some("b.zip"));
        assert_eq!(unique_name("a.zip", is).as_deref(), Some("a (2).zip"));
        assert_eq!(unique_name("src", is).as_deref(), Some("src (1)"));
        assert_eq!(unique_name("runtime.tar.gz", is).as_deref(), Some("runtime (1).tar.gz"));
        assert_eq!(unique_name(".env", is).as_deref(), Some(".env (1)"));
        assert_eq!(unique_name("x", |_| true), None);
    }
}
