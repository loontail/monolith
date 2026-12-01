//! Path forms. Opening uses the OS's own absolute form, so nothing is normalized behind the
//! guard's back: on Windows verbatim paths (`\\?\C:\…`, `\\?\UNC\server\share\…`), so long
//! paths work; on Unix plain absolute paths (`/Users/…`). Comparisons use components: the
//! first one names where the path starts (the drive, `UNC` for shares, `/` on Unix), the rest
//! are each [`fold`]ed, so they are component-wise and case-insensitive.

pub use form::{comps, display, is_drive, is_unc, join, original_parts, parent, share, split_root, verbatim};

/// Upper case one character at a time, as NTFS compares names (its upcase table maps each
/// UTF-16 unit to one unit): a character whose upper case is longer (`ß` → `SS`) stays as
/// it is, so names NTFS keeps apart never compare equal here.
///
/// The same on every OS. Windows (NTFS) and macOS (APFS and HFS+ as macOS formats them) find
/// a name in any case, so a protected place or name must match in any case there, or
/// `.CLAUDE` would open what `.claude` names. On a case-sensitive volume (Linux, a
/// case-sensitive APFS volume, a case-sensitive NTFS folder) this errs on one side only for the
/// deny list: it denies more, never less; and two folders whose names differ only in case
/// count as one place for the containment check. Final paths are the OS's own spelling
/// (`GetFinalPathNameByHandleW`, `F_GETPATH`), so on the default volumes nothing else depends
/// on the case of a request.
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

/// The components of `path` after `base` (both from [`comps`]), joined with `/` in their
/// original case taken from `original` (the absolute path `path` was built from).
pub fn relative_original(original: &str, base_len: usize) -> String {
    let all: Vec<&str> = original_parts(original);
    all.get(base_len..).map(|r| r.join("/")).unwrap_or_default()
}

#[cfg(windows)]
mod form {
    use std::path::Path;

    use super::fold;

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

    /// Where a verbatim path starts (`\\?\C:\`, or `\\?\UNC\server\share\` for a share) and its
    /// components below that; `None` for any other form.
    pub fn split_root(v: &str) -> Option<(String, Vec<&str>)> {
        if let Some(rest) = v.strip_prefix(r"\\?\UNC\") {
            let mut it = rest.split('\\').filter(|c| !c.is_empty());
            let (server, share) = (it.next()?, it.next()?);
            return Some((format!(r"\\?\UNC\{server}\{share}\"), it.collect()));
        }
        let rest = v.strip_prefix(r"\\?\")?;
        let mut it = rest.split('\\').filter(|c| !c.is_empty());
        let drive = it.next()?;
        let b = drive.as_bytes();
        if b.len() != 2 || b[1] != b':' || !b[0].is_ascii_alphabetic() {
            return None;
        }
        Some((format!(r"\\?\{drive}\"), it.collect()))
    }

    /// The folder a verbatim path lies in; `None` for a drive or share root.
    pub fn parent(v: &str) -> Option<String> {
        let (start, parts) = split_root(v)?;
        let (_, above) = parts.split_last()?;
        Some(if above.is_empty() { start } else { join(start.trim_end_matches('\\'), above) })
    }
}

#[cfg(unix)]
mod form {
    use std::path::Path;

    use super::fold;

    /// Comparable components of an absolute path: `/`, then each component folded.
    pub fn comps(path: &str) -> Vec<String> {
        let root = path.starts_with('/').then(|| "/".to_string());
        root.into_iter().chain(path.split('/').filter(|c| !c.is_empty()).map(fold)).collect()
    }

    /// An absolute path (the first component is `/`): what a drive path is on Windows.
    pub fn is_drive(comps: &[String]) -> bool {
        comps.first().is_some_and(|c| c == "/")
    }

    /// Unix has no share form: a network volume is mounted into the one tree.
    pub fn is_unc(_comps: &[String]) -> bool {
        false
    }

    /// See [`is_unc`].
    pub fn share(_comps: &[String]) -> Option<&[String]> {
        None
    }

    /// The path as the system shows it: the absolute path itself.
    pub fn display(path: &str) -> String {
        path.to_string()
    }

    /// The absolute form of a path, for opening: relative paths are taken against the
    /// working folder, `.` and `..` resolved lexically, as Windows resolves them. Paths that are
    /// not UTF-8 give `None`.
    pub fn verbatim(path: &Path) -> Option<String> {
        let abs = std::path::absolute(path).ok()?;
        let s = abs.to_str()?;
        if !s.starts_with('/') {
            return None;
        }
        let mut parts: Vec<&str> = Vec::new();
        for c in s.split('/') {
            match c {
                "" | "." => {}
                ".." => {
                    parts.pop();
                }
                c => parts.push(c),
            }
        }
        Some(format!("/{}", parts.join("/")))
    }

    /// Joins checked components (see `guard::check_relative`) to an absolute folder path.
    pub fn join(base: &str, parts: &[&str]) -> String {
        let mut out = String::with_capacity(base.len() + parts.iter().map(|p| p.len() + 1).sum::<usize>());
        out.push_str(base);
        for p in parts {
            if !out.ends_with('/') {
                out.push('/');
            }
            out.push_str(p);
        }
        out
    }

    /// Components of a path in their original case, with the same rules as [`comps`].
    pub fn original_parts(path: &str) -> Vec<&str> {
        let root = path.starts_with('/').then_some("/");
        root.into_iter().chain(path.split('/').filter(|c| !c.is_empty())).collect()
    }

    /// `/` and the components of an absolute path below it; `None` for a relative one.
    pub fn split_root(v: &str) -> Option<(String, Vec<&str>)> {
        let rest = v.strip_prefix('/')?;
        Some(("/".to_string(), rest.split('/').filter(|c| !c.is_empty()).collect()))
    }

    /// The folder an absolute path lies in; `None` for `/`.
    pub fn parent(v: &str) -> Option<String> {
        let (start, parts) = split_root(v)?;
        let (_, above) = parts.split_last()?;
        Some(join(&start, above))
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::path::Path;

    use super::*;

    #[test]
    fn folding_is_one_character_at_a_time() {
        assert_eq!(fold("Straße.txt"), "STRAßE.TXT");
        assert_ne!(fold("straße"), fold("strasse"));
        assert_eq!(fold("Проект"), "ПРОЕКТ");
        assert_ne!(fold("\u{FB01}le"), fold("FILE"));
    }

    #[cfg(windows)]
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
        assert!(!within(&comps(r"C:\w\straße\x"), &comps(r"C:\w\strasse")));
    }

    #[cfg(windows)]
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

    #[cfg(windows)]
    #[test]
    fn roots_and_parents() {
        assert_eq!(split_root(r"\\?\C:\a\b"), Some((r"\\?\C:\".to_string(), vec!["a", "b"])));
        assert_eq!(split_root(r"\\?\UNC\s\sh\a"), Some((r"\\?\UNC\s\sh\".to_string(), vec!["a"])));
        assert_eq!(split_root(r"\\?\UNC\s"), None);
        assert_eq!(split_root(r"\\?\Volume{1}\a"), None);
        assert_eq!(split_root(r"C:\a"), None);
        assert_eq!(parent(r"\\?\C:\a\b").as_deref(), Some(r"\\?\C:\a"));
        assert_eq!(parent(r"\\?\C:\a").as_deref(), Some(r"\\?\C:\"));
        assert_eq!(parent(r"\\?\C:\"), None);
        assert_eq!(parent(r"\\?\UNC\s\sh\a").as_deref(), Some(r"\\?\UNC\s\sh\"));
    }

    #[cfg(unix)]
    #[test]
    fn forms_compare_alike() {
        assert_eq!(comps("/Users/X/a"), comps("/users/x/A/"));
        assert_eq!(comps("/Users/X/a")[0], "/");
        assert_eq!(comps("/"), ["/"]);
        assert_eq!(comps("a/b"), ["A", "B"], "a relative path has no start");
        assert!(within(&comps("/a/b/c"), &comps("/A/B")));
        assert!(!within(&comps("/a/bc"), &comps("/A/B")));
        assert!(!within(&comps("/a"), &[]));
        assert!(within(&comps("/a"), &comps("/")));
        assert!(is_drive(&comps("/x")));
        assert!(!is_drive(&comps("x/y")));
        assert!(!is_unc(&comps("//srv/share")) && share(&comps("//srv/share")).is_none());
        assert_eq!(comps(r"/a\b"), ["/", r"A\B"], "a backslash is part of a Unix name");
        assert!(!within(&comps("/w/straße/x"), &comps("/w/strasse")));
    }

    #[cfg(unix)]
    #[test]
    fn verbatim_and_display_round_trip() {
        assert_eq!(verbatim(Path::new("/x/y/")).as_deref(), Some("/x/y"));
        assert_eq!(verbatim(Path::new("/x/./z/../y")).as_deref(), Some("/x/y"));
        assert_eq!(verbatim(Path::new("/")).as_deref(), Some("/"));
        assert_eq!(verbatim(Path::new("/..")).as_deref(), Some("/"));
        assert_eq!(verbatim(Path::new("//x//y")).as_deref(), Some("/x/y"));
        let rel = verbatim(Path::new("a/b")).unwrap();
        assert!(rel.starts_with('/') && rel.ends_with("/a/b"), "{rel}");
        assert_eq!(display("/x/y"), "/x/y");
        assert_eq!(join("/x", &["a", "b"]), "/x/a/b");
        assert_eq!(join("/", &["a"]), "/a");
        assert_eq!(relative_original("/Root/Sub/File.TXT", 2), "Sub/File.TXT");
        assert_eq!(original_parts("/a/B"), ["/", "a", "B"]);
    }

    #[cfg(unix)]
    #[test]
    fn roots_and_parents() {
        assert_eq!(split_root("/a/b"), Some(("/".to_string(), vec!["a", "b"])));
        assert_eq!(split_root("/"), Some(("/".to_string(), vec![])));
        assert_eq!(split_root("a/b"), None);
        assert_eq!(parent("/a/b").as_deref(), Some("/a"));
        assert_eq!(parent("/a").as_deref(), Some("/"));
        assert_eq!(parent("/"), None);
    }
}
