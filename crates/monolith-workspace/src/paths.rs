//! Path forms. Opening uses verbatim paths (`\\?\C:\…`, `\\?\UNC\server\share\…`), so long
//! paths work and nothing is normalized behind the guard's back. Comparisons use
//! components: the verbatim prefix dropped, `UNC` first for shares, each component in
//! upper case, so they are component-wise and case-insensitive (ide §5.2 step 4).

use std::path::Path;

/// Comparable components of an absolute path in any of its Windows forms.
pub fn comps(path: &str) -> Vec<String> {
    let rest = if let Some(r) = path.strip_prefix(r"\\?\UNC\") {
        return std::iter::once("UNC".to_string()).chain(split_upper(r)).collect();
    } else if let Some(r) = path.strip_prefix(r"\\?\").or_else(|| path.strip_prefix(r"\\.\")) {
        r
    } else if let Some(r) = path.strip_prefix(r"\\").or_else(|| path.strip_prefix("//")) {
        return std::iter::once("UNC".to_string()).chain(split_upper(r)).collect();
    } else {
        path
    };
    split_upper(rest).collect()
}

fn split_upper(s: &str) -> impl Iterator<Item = String> + '_ {
    s.split(['\\', '/']).filter(|c| !c.is_empty()).map(fold)
}

/// Upper case one character at a time, as NTFS compares names (its upcase table maps each
/// UTF-16 unit to one unit): a character whose upper case is longer (`ß` → `SS`) stays as
/// it is, so names NTFS keeps apart never compare equal here.
pub fn fold(s: &str) -> String {
    s.chars()
        .map(|c| {
            let mut up = c.to_uppercase();
            match (up.next(), up.next()) {
                (Some(u), None) => u,
                _ => c,
            }
        })
        .collect()
}

/// `path` lies in `prefix` (or is it).
pub fn within(path: &[String], prefix: &[String]) -> bool {
    !prefix.is_empty() && path.len() >= prefix.len() && path[..prefix.len()] == *prefix
}

/// The first component is a drive letter (`C:`).
pub fn is_drive(comps: &[String]) -> bool {
    comps.first().is_some_and(|c| c.len() == 2 && c.as_bytes()[1] == b':' && c.as_bytes()[0].is_ascii_alphabetic())
}

/// A share path: `UNC`, server, share.
pub fn is_unc(comps: &[String]) -> bool {
    comps.first().is_some_and(|c| c == "UNC")
}

/// The share prefix of a UNC path (`UNC`, server, share), if it has one.
pub fn share(comps: &[String]) -> Option<&[String]> {
    (is_unc(comps) && comps.len() >= 3).then(|| &comps[..3])
}

/// The path as Windows shows it: `C:\…` or `\\server\share\…`.
pub fn display(verbatim: &str) -> String {
    if let Some(r) = verbatim.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{r}")
    } else if let Some(r) = verbatim.strip_prefix(r"\\?\") {
        r.to_string()
    } else {
        verbatim.to_string()
    }
}

/// The verbatim form of an absolute path, for opening. Relative paths and paths that are
/// not plain drive or share paths (devices, `\\.\`, volume GUIDs) give `None`. `.` and `..`
/// are resolved lexically first (`std::path::absolute`).
pub fn verbatim(path: &Path) -> Option<String> {
    let s = path.to_str()?;
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        let c = comps(s);
        let ok = (is_drive(&c) || (is_unc(&c) && c.len() >= 3)) && !rest.contains('/');
        let clean = rest.split('\\').all(|p| p != "." && p != "..");
        return (ok && clean).then(|| s.trim_end_matches('\\').to_string());
    }
    if s.starts_with(r"\\.\") || s.starts_with("//./") || s.starts_with("//?/") {
        return None;
    }
    let abs = std::path::absolute(path).ok()?;
    let abs = abs.to_str()?.replace('/', "\\");
    if let Some(rest) = abs.strip_prefix(r"\\") {
        let c = comps(&abs);
        return (c.len() >= 3).then(|| format!(r"\\?\UNC\{}", rest.trim_end_matches('\\')));
    }
    let c = comps(&abs);
    if !is_drive(&c) {
        return None;
    }
    let trimmed = abs.trim_end_matches('\\');
    // `C:` alone is the drive's current folder; the root is `C:\`.
    Some(if trimmed.len() == 2 { format!(r"\\?\{trimmed}\") } else { format!(r"\\?\{trimmed}") })
}

/// Joins checked components (see `guard::check_relative`) to a verbatim folder path.
pub fn join(base: &str, parts: &[&str]) -> String {
    let mut out = String::with_capacity(base.len() + parts.iter().map(|p| p.len() + 1).sum::<usize>());
    out.push_str(base);
    for p in parts {
        if !out.ends_with('\\') {
            out.push('\\');
        }
        out.push_str(p);
    }
    out
}

/// The components of `path` after `base` (both from [`comps`]), joined with `/` in their
/// original case taken from `original` (the verbatim path `path` was built from).
pub fn relative_original(original: &str, base_len: usize) -> String {
    let all: Vec<&str> = original_parts(original);
    all.get(base_len..).map(|r| r.join("/")).unwrap_or_default()
}

/// Components of a path in their original case, with the same prefix rules as [`comps`].
pub fn original_parts(path: &str) -> Vec<&str> {
    if let Some(r) = path.strip_prefix(r"\\?\UNC\") {
        std::iter::once("UNC").chain(r.split('\\').filter(|c| !c.is_empty())).collect()
    } else if let Some(r) = path.strip_prefix(r"\\?\") {
        r.split('\\').filter(|c| !c.is_empty()).collect()
    } else if let Some(r) = path.strip_prefix(r"\\") {
        std::iter::once("UNC").chain(r.split(['\\', '/']).filter(|c| !c.is_empty())).collect()
    } else {
        path.split(['\\', '/']).filter(|c| !c.is_empty()).collect()
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn forms_compare_alike() {
        assert_eq!(comps(r"\\?\C:\Users\X\a"), comps(r"c:\users\x\A"));
        assert_eq!(comps(r"\\?\UNC\srv\Share\a"), comps(r"\\SRV\share\a"));
        assert_eq!(comps(r"\\?\UNC\srv\Share\a")[0], "UNC");
        assert!(within(&comps(r"C:\a\b\c"), &comps(r"c:\A\B")));
        assert!(!within(&comps(r"C:\a\bc"), &comps(r"c:\A\B")));
        assert!(!within(&comps(r"C:\a"), &[]));
        assert!(is_drive(&comps(r"\\?\D:\x")));
        assert!(!is_drive(&comps(r"\\?\Volume{1234}\x")));
        assert_eq!(share(&comps(r"\\s\sh\x\y")).map(<[String]>::len), Some(3));
    }

    #[test]
    fn folding_is_one_character_at_a_time() {
        assert_eq!(fold("Straße.txt"), "STRAßE.TXT");
        assert_ne!(fold("straße"), fold("strasse"));
        assert_eq!(fold("Проект"), "ПРОЕКТ");
        assert_ne!(fold("\u{FB01}le"), fold("FILE"));
        assert!(!within(&comps(r"C:\w\straße\x"), &comps(r"C:\w\strasse")));
    }

    #[test]
    fn verbatim_and_display_round_trip() {
        assert_eq!(verbatim(Path::new(r"C:\x\y\")).as_deref(), Some(r"\\?\C:\x\y"));
        assert_eq!(verbatim(Path::new(r"C:\x\.\z\..\y")).as_deref(), Some(r"\\?\C:\x\y"));
        assert_eq!(verbatim(Path::new(r"C:\")).as_deref(), Some(r"\\?\C:\"));
        assert_eq!(verbatim(Path::new(r"\\srv\share\d")).as_deref(), Some(r"\\?\UNC\srv\share\d"));
        assert_eq!(verbatim(Path::new(r"\\?\C:\a")).as_deref(), Some(r"\\?\C:\a"));
        assert_eq!(verbatim(Path::new(r"\\?\C:\a\..\b")), None);
        assert_eq!(verbatim(Path::new(r"\\.\PhysicalDrive0")), None);
        assert_eq!(verbatim(Path::new(r"\\?\Volume{0000}\x")), None);
        assert_eq!(verbatim(Path::new(r"\\srv")), None);
        assert_eq!(display(r"\\?\C:\x"), r"C:\x");
        assert_eq!(display(r"\\?\UNC\s\sh\x"), r"\\s\sh\x");
        assert_eq!(join(r"\\?\C:\x", &["a", "b"]), r"\\?\C:\x\a\b");
        assert_eq!(join(r"\\?\C:\", &["a"]), r"\\?\C:\a");
        assert_eq!(relative_original(r"\\?\C:\Root\Sub\File.TXT", 2), "Sub/File.TXT");
    }
}
