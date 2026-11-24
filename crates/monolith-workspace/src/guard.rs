//! The path guard (ide §5.2). Every file operation goes through [`resolve`]:
//!
//! 1. **Input.** A root plus a relative path with `/`: no empty, `.` or `..` components;
//!    no `:` (drives, alternate data streams), `\`, wildcards, quotes, NUL or control
//!    characters; no component ending in `.` or a space; no device names with any
//!    extension (`CON.txt`); at most 32 760 characters. A component with a credential name
//!    is refused before anything is opened.
//! 2. **Join** to the root's final path (verbatim, so long paths work).
//! 3. **Walk** the components below the root without following links: each symbolic link
//!    or mount point on the way has its target read and checked the same way, from its
//!    drive root, before anything follows it. A target on a share (or in any form that is
//!    not a local drive or volume) is refused there, so no request ever goes to another
//!    machine (opening `\\host\share` sends the user's NTLM credentials; ide I5).
//! 4. **Open** for attributes only, with every share mode (Monolith never blocks Claude, git
//!    or the user); folders with backup semantics. Reparse points are followed.
//! 5. **Resolve** the final path of that handle (`GetFinalPathNameByHandleW`, normalized,
//!    which expands 8.3 names). It must lie in this root or in another root of the same
//!    scope, compared component-wise and case-insensitively. Without a link on the way it
//!    must also name the same components as the request: an 8.3 alias (or any other
//!    second name for a component) is refused.
//! 6. **UNC.** A share path is refused unless the root is on that share.
//! 7. **Deny** by the rules (`deny.rs`).
//! 8. **Hard links.** A file with more than one link is refused when any of its names is
//!    denied (or the names cannot be listed).
//! 9. The caller reads through [`crate::win::reopen_read`] on the same handle, so nothing
//!    is opened by path between the checks and the read.
//!
//! Failures carry only a code: never the path, never the OS message.

use std::io;
use std::sync::Arc;

use monolith_core::workspace::{FsErrorCode, RootKind};

use crate::deny::DenyRules;
use crate::paths;
use crate::roots::Root;
#[cfg(windows)]
use crate::win;

/// The longest path Windows opens (verbatim paths), in UTF-16 units, less a little room.
pub const MAX_PATH_UNITS: usize = 32_760;

const DEVICES: [&str; 6] = ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"];

/// `CON`, `nul.txt`, `COM1.log`, `lpt¹` …: Win32 opens a device for these names whatever
/// the extension.
pub fn is_device_name(component: &str) -> bool {
    let base = paths::fold(component.split('.').next().unwrap_or("").trim_end_matches(' '));
    if DEVICES.contains(&base.as_str()) {
        return true;
    }
    let mut chars = base.chars();
    let prefix: String = chars.by_ref().take(3).collect();
    let rest: Vec<char> = chars.collect();
    (prefix == "COM" || prefix == "LPT")
        && rest.len() == 1
        && matches!(rest[0], '0'..='9' | '\u{00b9}' | '\u{00b2}' | '\u{00b3}')
}

/// Step 1: the components of a relative path, or `Denied`. `""` is the root itself.
pub fn check_relative(rel: &str) -> Result<Vec<&str>, FsErrorCode> {
    if rel.is_empty() {
        return Ok(Vec::new());
    }
    if rel.encode_utf16().count() > MAX_PATH_UNITS {
        return Err(FsErrorCode::Denied);
    }
    let mut out = Vec::new();
    for c in rel.split('/') {
        let bad_char = c
            .chars()
            .any(|ch| ch < ' ' || ch == '\u{7f}' || matches!(ch, '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'));
        if c.is_empty()
            || c == "."
            || c == ".."
            || bad_char
            || c.ends_with('.')
            || c.ends_with(' ')
            || is_device_name(c)
        {
            return Err(FsErrorCode::Denied);
        }
        out.push(c);
    }
    Ok(out)
}

/// An OS error as a code.
pub fn io_code(e: &io::Error) -> FsErrorCode {
    match e.raw_os_error() {
        // FILE_NOT_FOUND, PATH_NOT_FOUND, BAD_NETPATH, BAD_NET_NAME, DIRECTORY (a file where
        // a folder was expected), INVALID_NAME.
        Some(2 | 3 | 53 | 67 | 267 | 123) => FsErrorCode::NotFound,
        // ACCESS_DENIED, FILENAME_EXCED_RANGE, CANT_ACCESS_FILE, CANT_RESOLVE_FILENAME (a link
        // loop), NOT_A_REPARSE_POINT.
        Some(5 | 206 | 1920 | 1921 | 4390) => FsErrorCode::Denied,
        // SHARING_VIOLATION, LOCK_VIOLATION, USER_MAPPED_FILE.
        Some(32 | 33 | 1224) => FsErrorCode::InUse,
        _ => match e.kind() {
            io::ErrorKind::NotFound => FsErrorCode::NotFound,
            io::ErrorKind::PermissionDenied => FsErrorCode::Denied,
            _ => FsErrorCode::Unavailable,
        },
    }
}

/// A path that passed every check, with the handle that was checked.
pub struct Resolved {
    #[cfg(windows)]
    pub handle: win::Handle,
    #[cfg(windows)]
    pub info: win::Info,
    /// The final path, verbatim.
    pub final_path: String,
    /// The checked components of the request.
    pub parts: Vec<String>,
    /// A symbolic link or mount point lies on the way.
    pub redirected: bool,
    /// The root the final path lies in (the asked root or another of its scope).
    pub container: Arc<Root>,
}

impl Resolved {
    /// The file name of the final path (the root's name for "").
    pub fn name(&self) -> String {
        paths::original_parts(&self.final_path).last().map(|s| (*s).to_string()).unwrap_or_default()
    }
}

/// The attachments roots of a scope, which the data-root rule lets through.
fn exempt<'a>(root: &'a Root, siblings: &'a [Arc<Root>]) -> Vec<&'a [String]> {
    std::iter::once(root)
        .chain(siblings.iter().map(Arc::as_ref))
        .filter(|r| r.kind == RootKind::Attachments)
        .map(|r| r.comps.as_slice())
        .collect()
}

/// Steps 1-8 for `rel` in `root`; `siblings` are the other roots of its scope.
#[cfg(windows)]
pub fn resolve(
    rules: &DenyRules,
    root: &Arc<Root>,
    siblings: &[Arc<Root>],
    rel: &str,
) -> Result<Resolved, FsErrorCode> {
    let parts = check_relative(rel)?;
    if parts.iter().any(|p| rules.is_protected_name(p)) {
        return Err(FsErrorCode::Denied);
    }
    if root.is_file && !parts.is_empty() {
        return Err(FsErrorCode::Denied);
    }
    let requested = paths::join(&root.verbatim, &parts);
    if requested.encode_utf16().count() > MAX_PATH_UNITS {
        return Err(FsErrorCode::Denied);
    }
    let mut budget = LINK_BUDGET;
    let linked = walk(&root.verbatim, &parts, &mut budget)?;
    let handle = win::open_meta(&requested, false).map_err(|e| io_code(&e))?;
    let final_path = win::final_path(&handle).map_err(|e| io_code(&e))?;
    let comps = paths::comps(&final_path);
    check_final(rules, root, siblings, &comps)?;
    if !linked && !same_names(&comps, &root.comps, &parts) {
        return Err(FsErrorCode::Denied);
    }
    let container = std::iter::once(root)
        .chain(siblings)
        .find(|r| if r.is_file { comps == r.comps } else { paths::within(&comps, &r.comps) })
        .cloned()
        .ok_or(FsErrorCode::Denied)?;
    let info = win::info(&handle).map_err(|e| io_code(&e))?;
    if !info.is_dir() && info.links > 1 {
        let names = win::link_names(&final_path).map_err(|_| FsErrorCode::Denied)?;
        let ex = exempt(root, siblings);
        if names.is_empty() || names.iter().any(|n| rules.is_denied(&paths::comps(n), &ex)) {
            return Err(FsErrorCode::Denied);
        }
        // The names were listed by path: the checked handle must still be one of them, or
        // the path was swapped for another file in between.
        let now = paths::comps(&win::final_path(&handle).map_err(|e| io_code(&e))?);
        if !names.iter().any(|n| paths::comps(n) == now) {
            return Err(FsErrorCode::Denied);
        }
    }
    let redirected = linked;
    Ok(Resolved {
        handle,
        info,
        final_path,
        parts: parts.into_iter().map(str::to_string).collect(),
        redirected,
        container,
    })
}

#[cfg(not(windows))]
pub fn resolve(
    _rules: &DenyRules,
    _root: &Arc<Root>,
    _siblings: &[Arc<Root>],
    _rel: &str,
) -> Result<Resolved, FsErrorCode> {
    Err(FsErrorCode::Unavailable)
}

/// Links one request may pass through, nested targets included.
const LINK_BUDGET: u32 = 32;

/// Without links, the final path names exactly the requested components (case aside).
fn same_names(final_comps: &[String], root: &[String], parts: &[&str]) -> bool {
    final_comps.len() == root.len() + parts.len()
        && final_comps[root.len()..].iter().zip(parts).all(|(f, p)| *f == paths::fold(p))
}

/// Step 3 for `parts` below `base` (a checked final path): opens each prefix without
/// following it and checks the target of every link found. Returns whether one was found.
#[cfg(windows)]
fn walk(base: &str, parts: &[&str], budget: &mut u32) -> Result<bool, FsErrorCode> {
    let mut cur = base.to_string();
    let mut linked = false;
    for p in parts {
        let parent = cur.clone();
        cur = paths::join(&cur, &[p]);
        let h = win::open_meta(&cur, true).map_err(|e| io_code(&e))?;
        let Some(target) = win::link_target(&h).map_err(|e| io_code(&e))? else { continue };
        linked = true;
        if *budget == 0 {
            return Err(FsErrorCode::Denied);
        }
        *budget -= 1;
        let abs = if target.relative {
            relative_target(&parent, &target.substitute).ok_or(FsErrorCode::Denied)?
        } else {
            local_target(&target.substitute).ok_or(FsErrorCode::Denied)?
        };
        // A drive letter may be a mapped share, a WebDAV drive or a `subst` of a share.
        let drive =
            abs.strip_prefix(r"\\?\").and_then(|r| r.chars().next()).filter(|_| abs.as_bytes().get(5) == Some(&b':'));
        if let Some(letter) = drive
            && !win::drive_is_local(letter)
        {
            return Err(FsErrorCode::Denied);
        }
        verify(&abs, budget)?;
        // The rest resolves where the link points, as Windows does: a relative link further
        // down is taken against its real folder.
        cur = abs;
    }
    Ok(linked)
}

/// Checks every component of an absolute verbatim path from its drive (or volume) root.
#[cfg(windows)]
fn verify(abs: &str, budget: &mut u32) -> Result<(), FsErrorCode> {
    let rest = abs.strip_prefix(r"\\?\").ok_or(FsErrorCode::Denied)?;
    let mut it = rest.split('\\').filter(|c| !c.is_empty());
    let first = it.next().ok_or(FsErrorCode::Denied)?;
    let comps: Vec<&str> = it.collect();
    if comps.iter().any(|c| *c == "." || *c == "..") {
        return Err(FsErrorCode::Denied);
    }
    walk(&format!(r"\\?\{first}\"), &comps, budget).map(|_| ())
}

/// A link's absolute substitute name as a verbatim path on a local drive or volume; `None`
/// for shares (`\??\UNC\…`), device paths and anything unexpected.
pub fn local_target(substitute: &str) -> Option<String> {
    let rest = substitute.strip_prefix(r"\??\").or_else(|| substitute.strip_prefix(r"\\?\"))?;
    let first = rest.split('\\').next()?;
    let drive = first.len() == 2 && first.as_bytes()[1] == b':' && first.as_bytes()[0].is_ascii_alphabetic();
    let volume =
        first.len() > 8 && first.get(..7).is_some_and(|p| p.eq_ignore_ascii_case("Volume{")) && first.ends_with('}');
    (drive || volume).then(|| format!(r"\\?\{}", rest.trim_end_matches('\\')))
}

/// A relative link target, resolved lexically against the link's folder (`parent`, a
/// verbatim path); `None` when it climbs above the drive or is not relative.
pub fn relative_target(parent: &str, target: &str) -> Option<String> {
    if target.starts_with('\\') || target.contains(':') {
        return None;
    }
    let rest = parent.strip_prefix(r"\\?\")?;
    let mut parts: Vec<&str> = rest.split('\\').filter(|c| !c.is_empty()).collect();
    for c in target.split(['\\', '/']).filter(|c| !c.is_empty()) {
        match c {
            "." => {}
            ".." => {
                // The drive itself stays.
                if parts.len() <= 1 {
                    return None;
                }
                parts.pop();
            }
            c => parts.push(c),
        }
    }
    Some(format!(r"\\?\{}", parts.join("\\")))
}

/// Steps 5-7 on a final path: a drive path or the root's own share, inside a root of the
/// scope, not denied.
pub fn check_final(
    rules: &DenyRules,
    root: &Root,
    siblings: &[Arc<Root>],
    comps: &[String],
) -> Result<(), FsErrorCode> {
    if !paths::is_drive(comps) {
        match (paths::share(comps), paths::share(&root.comps)) {
            (Some(a), Some(b)) if a == b => {}
            _ => return Err(FsErrorCode::Denied),
        }
    }
    let inside = std::iter::once(root)
        .chain(siblings.iter().map(Arc::as_ref))
        .any(|r| if r.is_file { comps == r.comps.as_slice() } else { paths::within(comps, &r.comps) });
    if !inside {
        return Err(FsErrorCode::Denied);
    }
    if rules.is_denied(comps, &exempt(root, siblings)) {
        return Err(FsErrorCode::Denied);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn input_checks_refuse_every_hostile_shape() {
        for bad in [
            "/a",
            "a/",
            "a//b",
            ".",
            "..",
            "a/../b",
            "a/./b",
            "..\\x",
            "a\\b",
            "C:/x",
            "C:x",
            "a.txt:stream",
            "a.txt::$DATA",
            "a\u{0}b",
            "a\nb",
            "a\u{7f}",
            "x*",
            "x?",
            "x\"",
            "x<y",
            "x>y",
            "x|y",
            "trailing.",
            "trailing ",
            "dir./x",
            "CON",
            "con.txt",
            "CON.tar.gz",
            "Nul",
            "aux.c",
            "prn.log",
            "COM1",
            "com9.txt",
            "LPT1.md",
            "lpt0",
            "COM\u{00b9}",
            "CONIN$",
            "conout$.x",
            "CON .txt",
            "dir/CON.txt",
        ] {
            assert_eq!(check_relative(bad), Err(FsErrorCode::Denied), "{bad:?}");
        }
        let long = "a".repeat(MAX_PATH_UNITS + 1);
        assert_eq!(check_relative(&long), Err(FsErrorCode::Denied));
    }

    #[test]
    fn input_checks_keep_ordinary_names() {
        for ok in
            ["", "a", "a/b/c.txt", ".gitignore", "con", "CONSOLE.md", "COM10", "LPT", "a b/c", "файл.txt", "x~1.txt"]
        {
            if ok.eq_ignore_ascii_case("con") {
                continue;
            }
            assert!(check_relative(ok).is_ok(), "{ok:?}");
        }
        assert_eq!(check_relative("a/b").unwrap(), vec!["a", "b"]);
        assert_eq!(check_relative("").unwrap(), Vec::<&str>::new());
    }

    #[test]
    fn link_targets() {
        assert_eq!(local_target(r"\??\C:\x\y").as_deref(), Some(r"\\?\C:\x\y"));
        assert_eq!(local_target(r"\??\Volume{1-2}\x").as_deref(), Some(r"\\?\Volume{1-2}\x"));
        assert_eq!(local_target(r"\??\UNC\host\share\x"), None);
        assert_eq!(local_target(r"\\host\share"), None);
        assert_eq!(local_target(r"\Device\Mup\host\share"), None);
        assert_eq!(local_target(r"C:\x"), None);
        assert_eq!(relative_target(r"\\?\C:\a\b", r"..\c\.\d").as_deref(), Some(r"\\?\C:\a\c\d"));
        assert_eq!(relative_target(r"\\?\C:\a", r"..\..\x"), None);
        assert_eq!(relative_target(r"\\?\C:\a", r"\\host\x"), None);
        assert_eq!(relative_target(r"\\?\C:\a", r"D:x"), None);
    }

    #[cfg(windows)]
    #[test]
    fn the_system_drive_is_local_and_unused_letters_are_not() {
        let system = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".into());
        assert!(crate::win::drive_is_local(system.chars().next().unwrap()));
        let unused = ('D'..='Z').rev().find(|l| !std::path::Path::new(&format!("{l}:\\")).exists());
        if let Some(l) = unused {
            assert!(!crate::win::drive_is_local(l), "{l}:");
        }
        assert!(!crate::win::drive_is_local('1'));
    }

    #[test]
    fn aliases_are_names_the_request_did_not_use() {
        let root = crate::paths::comps(r"C:\r");
        assert!(same_names(&crate::paths::comps(r"C:\R\Sub\File.txt"), &root, &["sub", "file.TXT"]));
        assert!(!same_names(&crate::paths::comps(r"C:\r\.credentials.json"), &root, &["CREDEN~1.JSO"]));
        assert!(!same_names(&crate::paths::comps(r"C:\r\a\b"), &root, &["a"]));
    }

    #[test]
    fn device_names() {
        for d in ["CON", "con", "Con.txt", "NUL.anything.here", "COM5", "LPT9", "lpt\u{00b3}", "AUX ", "AUX .x"] {
            assert!(is_device_name(d), "{d}");
        }
        for d in ["CONS", "COM", "COM10", "LPTX", "NULL", "auxiliary", "x.CON"] {
            assert!(!is_device_name(d), "{d}");
        }
    }
}
