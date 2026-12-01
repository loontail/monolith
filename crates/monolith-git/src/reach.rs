//! Where a repository's own links and settings lead, looked at before git is started in it.
//!
//! Whoever writes into a folder decides what git opens there: a `.git` file, the links of a
//! linked worktree, alternates, included settings, `core.worktree`. A path on another computer
//! makes Windows sign in there as the user (macOS's automounter mounts it), and one that does not
//! answer holds the run. Such a
//! repository is not read, unless its folder is on that share too. Nothing here opens a path that
//! leads out.

use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use crate::config;
use crate::native_path;

/// Links followed on the way to one path.
const MAX_HOPS: usize = 40;
/// The largest link file read (git's own limit), the largest file of settings, and all of these
/// together.
const MAX_LINK: u64 = 1 << 20;
pub(crate) const MAX_SETTINGS: u64 = 4 << 20;
const MAX_ALL: u64 = 16 << 20;
/// Files of settings and object stores looked into, and how deep one names the next.
const MAX_FILES: usize = 200;
const MAX_DEPTH: usize = 10;
/// Entries of a git folder looked at for links.
const MAX_ENTRIES: usize = 500;
/// How often and how long a file that cannot be opened is waited for.
const TRIES: usize = 5;
const PAUSE: Duration = Duration::from_millis(20);

/// Where a path that is not on a local drive is.
#[derive(Debug, PartialEq, Eq)]
enum Far {
    /// `server\share`, in lower case.
    Share(String),
    Device,
}

fn far(text: &str) -> Option<Far> {
    if cfg!(target_os = "macos") {
        return automounted(text);
    }
    if !cfg!(windows) {
        return None;
    }
    let text = text.replace('/', "\\").to_lowercase();
    let drive = |rest: &str| {
        let b = rest.as_bytes();
        b.len() > 1 && b[0].is_ascii_alphabetic() && b[1] == b':'
    };
    let share = |rest: &str| {
        let parts: Vec<&str> = rest.split('\\').filter(|p| !p.is_empty()).take(2).collect();
        Some(Far::Share(parts.join("\\")))
    };
    if let Some(rest) = text.strip_prefix(r"\??\") {
        return (!drive(rest)).then_some(Far::Device);
    }
    let rest = text.strip_prefix(r"\\")?;
    match rest.strip_prefix(r"?\") {
        Some(rest) => match rest.strip_prefix(r"unc\") {
            Some(rest) => share(rest),
            None => (!drive(rest) && !rest.starts_with("volume{")).then_some(Far::Device),
        },
        None if rest.starts_with(r".\") => Some(Far::Device),
        None => share(rest),
    }
}

/// macOS's automounter reaches another computer when a path below `/net/<host>` (its `-hosts`
/// map, when the user turned it on) or `/Network/Servers/<host>` is first opened, and holds the
/// run while that computer does not answer. Names are compared without case, as the system
/// volume does; `..` is taken as the system takes it before any link.
fn automounted(text: &str) -> Option<Far> {
    if !text.starts_with('/') {
        return None;
    }
    let mut parts: Vec<String> = Vec::new();
    for part in text.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            p => parts.push(p.to_lowercase()),
        }
    }
    let host = match parts.as_slice() {
        [net, host, ..] if net == "net" => host,
        [network, servers, host, ..] if network == "network" && servers == "servers" => host,
        _ => return None,
    };
    Some(Far::Share(host.clone()))
}

/// `path` is on another computer, or a device, and `near` is not on that share.
pub fn leads_out(path: &str, near: &Path) -> bool {
    match far(path) {
        None => false,
        Some(Far::Device) => true,
        share => far(&near.to_string_lossy()) != share,
    }
}

/// `path` with the links on its way followed one by one; `None` when one leads out.
pub fn follow(path: &Path, near: &Path) -> Option<PathBuf> {
    let mut at = path.to_path_buf();
    for _ in 0..=MAX_HOPS {
        if leads_out(&at.to_string_lossy(), near) {
            return None;
        }
        match first_link(&at) {
            Ok(done) => return Some(done),
            Err(next) => at = next,
        }
    }
    None
}

/// The path without `.` and `..`; or, when a part of it is a link, the path that stands for it.
fn first_link(path: &Path) -> Result<PathBuf, PathBuf> {
    let mut done = PathBuf::new();
    let mut parts = path.components();
    while let Some(part) = parts.next() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                done.pop();
            }
            Component::Normal(name) => {
                let dir = done.clone();
                done.push(name);
                if let Ok(target) = std::fs::read_link(&done) {
                    return Err(dir.join(target).join(parts.as_path()));
                }
            }
            part => done.push(part),
        }
    }
    Ok(done)
}

/// The bytes of a file, when it is no larger than `max`.
fn bytes(path: &Path, max: u64) -> Option<Vec<u8>> {
    use std::io::Read;
    let file = std::fs::File::open(path).ok()?;
    let mut out = Vec::new();
    file.take(max + 1).read_to_end(&mut out).ok()?;
    (out.len() as u64 <= max).then_some(out)
}

/// [`bytes`] of a file of settings. While somebody replaces it, it cannot be opened for a moment.
fn whole(path: &Path) -> Option<Vec<u8>> {
    for _ in 0..TRIES {
        if let Some(text) = bytes(path, MAX_SETTINGS) {
            return Some(text);
        }
        match std::fs::metadata(path) {
            Ok(meta) if meta.len() > MAX_SETTINGS => return None,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Some(Vec::new()),
            _ => std::thread::sleep(PAUSE),
        }
    }
    None
}

/// What a link file holds; nothing when it is not there. One nobody can read may lead anywhere.
fn link_file(path: &Path) -> Result<String, String> {
    if !path.is_file() {
        return Ok(String::new());
    }
    let text = bytes(path, MAX_LINK).ok_or("a file that links the git folder cannot be read, or is too large")?;
    Ok(String::from_utf8_lossy(&text).into_owned())
}

/// What a repository names that git opens.
const FOLDER: &str = "the git folder";
pub(crate) const SETTINGS: &str = "a file the repository's settings name";

/// Why git is not started where `what` leads out.
pub(crate) fn far_away(what: &str) -> String {
    format!("{what} is on another computer")
}

/// A folder's real path (as it is when that cannot be told).
pub fn real(dir: &Path) -> PathBuf {
    let real = std::fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    match real.to_string_lossy().strip_prefix(r"\\?\") {
        Some(plain) if !plain.to_ascii_lowercase().starts_with(r"unc\") => PathBuf::from(plain),
        _ => real,
    }
}

struct Look<'a> {
    /// The real path of the folder git is started in.
    near: PathBuf,
    home: Option<&'a Path>,
    /// The files looked into (also those that are not there).
    files: Vec<PathBuf>,
    seen: HashSet<String>,
    read: u64,
}

type Checked = Result<(), String>;

/// The files that say where git goes in `dir`, when none of them leads out; why git is not
/// started there otherwise.
pub(crate) fn check(dir: &Path, home: Option<&Path>) -> Result<Vec<PathBuf>, String> {
    let near = real(dir);
    let mut spellings = vec![near.clone()];
    if !crate::same_path(&near, dir) {
        spellings.push(dir.to_path_buf());
    }
    let mut look = Look { near, home, files: Vec::new(), seen: HashSet::new(), read: 0 };
    for folder in spellings.iter().flat_map(|s| s.ancestors()) {
        let dot = folder.join(".git");
        if std::fs::symlink_metadata(&dot).is_ok() {
            look.dot_git(&dot)?;
        } else if folder.join("HEAD").is_file() && folder.join("objects").is_dir() {
            look.git_folder(folder)?;
        }
    }
    Ok(look.files)
}

impl Look<'_> {
    fn local(&self, path: &Path, what: &str) -> Result<PathBuf, String> {
        follow(path, &self.near).ok_or_else(|| far_away(what))
    }

    /// Counts a file; false when it was looked into before.
    fn look_into(&mut self, file: &Path) -> Result<bool, String> {
        if !self.seen.insert(crate::path_text(file)) {
            return Ok(false);
        }
        self.files.push(file.to_path_buf());
        if self.files.len() > MAX_FILES {
            return Err("the repository's settings name too many files".into());
        }
        Ok(true)
    }

    fn dot_git(&mut self, dot: &Path) -> Checked {
        let real = self.local(dot, FOLDER)?;
        let text = link_file(&real)?;
        let git_dir = match text.strip_prefix("gitdir:") {
            Some(text) => self.local(&real.parent().unwrap_or(&real).join(native_path(text.trim())), FOLDER)?,
            None => real,
        };
        self.git_folder(&git_dir)
    }

    fn git_folder(&mut self, dir: &Path) -> Checked {
        self.links_in(dir)?;
        self.look_into(&dir.join("commondir"))?;
        let common = self.local(&dir.join(native_path(link_file(&dir.join("commondir"))?.trim())), FOLDER)?;
        if common != dir {
            self.links_in(&common)?;
        }
        self.settings(&common.join("config"), 0)?;
        self.settings(&dir.join("config.worktree"), 0)?;
        self.objects(&common.join("objects"), 0)
    }

    /// The links in a git folder and in the folders it always has.
    fn links_in(&self, dir: &Path) -> Checked {
        for folder in ["", "info", "objects", "objects/info", "refs", "logs"] {
            let Ok(entries) = std::fs::read_dir(dir.join(folder)) else { continue };
            for entry in entries.flatten().take(MAX_ENTRIES) {
                if entry.file_type().is_ok_and(|t| t.is_symlink()) {
                    self.local(&entry.path(), "a part of the git folder")?;
                }
            }
        }
        Ok(())
    }

    fn settings(&mut self, file: &Path, depth: usize) -> Checked {
        let file = self.local(file, SETTINGS)?;
        if depth > MAX_DEPTH || !self.look_into(&file)? || !file.is_file() {
            return Ok(());
        }
        let text = whole(&file).ok_or("the repository's settings cannot be read, or are too large")?;
        self.read += text.len() as u64;
        if self.read > MAX_ALL {
            return Err("the repository's settings are too large".into());
        }
        for (key, value) in settings(&text) {
            let include = config::is_include(&key);
            if !include && key != "core.worktree" {
                continue;
            }
            let Some(value) = value else { continue };
            let Ok(value) = String::from_utf8(value) else {
                return Err("the repository's settings name a file in an unknown encoding".into());
            };
            let base = file.parent().unwrap_or(&file);
            let Some(target) = config::named_file(&value, base, self.home) else { continue };
            let target = self.local(&target, if include { SETTINGS } else { "the work tree" })?;
            if include {
                self.settings(&target, depth + 1)?;
            }
        }
        Ok(())
    }

    /// The object stores this one borrows from.
    fn objects(&mut self, dir: &Path, depth: usize) -> Checked {
        let file = dir.join("info").join("alternates");
        if depth > MAX_DEPTH || !self.look_into(&file)? {
            return Ok(());
        }
        for line in link_file(&file)?.lines().filter(|l| !l.is_empty() && !l.starts_with('#')) {
            // In quotes it is an escaped path.
            let path = line.strip_prefix('"').map_or_else(|| line.to_string(), |l| l.replace("\\\\", "\\"));
            let store = self.local(&dir.join(native_path(path.trim_end_matches('"'))), "an object store it uses")?;
            self.objects(&store, depth + 1)?;
        }
        Ok(())
    }
}

/// Reads a file of settings as git does.
struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

fn space(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\n' | b'\r')
}

fn key_char(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'-'
}

impl Reader<'_> {
    /// The next byte, `\r\n` as `\n`; after the end only `\n` comes.
    fn next(&mut self) -> u8 {
        let c = self.bytes.get(self.at).copied();
        self.at += 1;
        if c == Some(b'\r') && self.bytes.get(self.at) == Some(&b'\n') {
            self.at += 1;
            return b'\n';
        }
        c.unwrap_or(b'\n')
    }

    /// After `[`: the section, with its subsection.
    fn section(&mut self) -> Option<Vec<u8>> {
        let mut name = Vec::new();
        let mut c = loop {
            match self.next() {
                b']' => return Some(name),
                c if space(c) => break c,
                c if key_char(c) || c == b'.' => name.push(c.to_ascii_lowercase()),
                _ => return None,
            }
        };
        while space(c) {
            if c == b'\n' {
                return None;
            }
            c = self.next();
        }
        if c != b'"' {
            return None;
        }
        name.push(b'.');
        loop {
            let c = match self.next() {
                b'"' => break,
                b'\\' => self.next(),
                c => c,
            };
            if c == b'\n' {
                return None;
            }
            name.push(c);
        }
        (self.next() == b']').then_some(name)
    }

    /// After the first letter of a name: the name and its value.
    fn entry(&mut self, first: u8) -> Option<(Vec<u8>, Option<Vec<u8>>)> {
        let mut name = vec![first.to_ascii_lowercase()];
        let mut c = self.next();
        while key_char(c) {
            name.push(c.to_ascii_lowercase());
            c = self.next();
        }
        while matches!(c, b' ' | b'\t') {
            c = self.next();
        }
        match c {
            b'\n' => Some((name, None)),
            b'=' => Some((name, Some(self.value()?))),
            _ => None,
        }
    }

    fn value(&mut self) -> Option<Vec<u8>> {
        let (mut out, mut quoted, mut comment) = (Vec::new(), false, false);
        // Where spaces that may be at the end begin.
        let mut trim: Option<usize> = None;
        loop {
            let c = self.next();
            if c == b'\n' {
                out.truncate(trim.unwrap_or(out.len()));
                return (!quoted).then_some(out);
            }
            if comment {
                continue;
            }
            if space(c) && !quoted {
                trim.get_or_insert(out.len());
                if !out.is_empty() {
                    out.push(c);
                }
                continue;
            }
            if !quoted && matches!(c, b';' | b'#') {
                comment = true;
                continue;
            }
            trim = None;
            match c {
                b'\\' => match self.next() {
                    b'\n' => {}
                    b't' => out.push(b'\t'),
                    b'b' => out.push(8),
                    b'n' => out.push(b'\n'),
                    c @ (b'\\' | b'"') => out.push(c),
                    _ => return None,
                },
                b'"' => quoted = !quoted,
                c => out.push(c),
            }
        }
    }
}

/// The settings in a file, as git reads them: key (section and name in lower case) and value.
/// Where git would stop with an error, this stops too.
fn settings(bytes: &[u8]) -> Vec<(String, Option<Vec<u8>>)> {
    let mut reader = Reader { bytes: bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes), at: 0 };
    let mut out = Vec::new();
    let mut section: Vec<u8> = Vec::new();
    while reader.at < reader.bytes.len() {
        match reader.next() {
            b'#' | b';' => while reader.next() != b'\n' {},
            c if space(c) => {}
            b'[' => match reader.section() {
                Some(name) => section = name,
                None => return out,
            },
            c if c.is_ascii_alphabetic() => {
                let Some((name, value)) = reader.entry(c) else { return out };
                // What stands before the first section has none.
                let dot: &[u8] = if section.is_empty() { b"" } else { b"." };
                let key = [&section[..], dot, &name[..]].concat();
                out.push((String::from_utf8_lossy(&key).into_owned(), value));
            }
            _ => return out,
        }
    }
    out
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{git, git_ok, git_try};

    #[test]
    fn settings_are_read_as_git_reads_them() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let file = tmp.path().join("config");
        let name = file.display().to_string();
        for text in [
            "[core]\n\tbare = false\n[a \"B.c\"]x=1;no\n\ty = \" q # \" z  # c\n flag\n",
            "\u{feff}[A.Sub]\r\n\tKey-1 = v \\\r\n  more\r\n\tother = \"a\\\\b\\\"c\\t\"\r\n",
            "[i \"x\\\\y\\q\"] p = \"//s/h\"\n[include]path = \"\\\\\\\\server\\\\share\"\n",
            "; c\n# c\n[x]a=\n[x]b=  \n[x] c = a  b \n",
            "[x]a = 1\nb = \"unfinished\n[y]c = 2\n",
            "[x]a = 1\n[bad\nb = 2\n",
            "[x]a = 1\n[bad\n\"sub\"]b = 2\n",
            "[x]a = 1\n=\n",
            "[x]a = \\",
            "[x]a = b\\q\n",
            "[x]\na",
            "[x]a=1\n[y \"z\"]",
            "[x]a=1\n[y \"z\\\n\"]b=2\n",
            "a = 1\n",
        ] {
            std::fs::write(&file, text).unwrap();
            let ours = settings(text.as_bytes());
            if !git_try(&git, tmp.path(), &["config", "--file", &name, "--list"]) {
                assert!(ours.len() < 2, "read past the error in {text:?}: {ours:?}");
                continue;
            }
            let listed = git_ok(&git, tmp.path(), &["config", "--file", &name, "--no-includes", "--null", "--list"]);
            let shown: String = ours
                .iter()
                .map(|(k, v)| match v {
                    Some(v) => format!("{k}\n{}\0", String::from_utf8_lossy(v)),
                    None => format!("{k}\0"),
                })
                .collect();
            assert_eq!(shown, listed, "{text:?}");
        }
    }

    #[cfg(windows)]
    mod windows {
        use super::super::*;

        #[test]
        fn paths_on_other_computers_and_devices_are_told_from_local_ones() {
            let here = Path::new(r"C:\src\atlas");
            for local in
                [r"C:\x", "c:/x", "x/y", "/x", r"\x", "", r"\\?\C:\x", r"\??\C:\x", r"\\?\Volume{1-2}\x", "https://h/x"]
            {
                assert!(!leads_out(local, here), "{local}");
            }
            for out in [
                "//server/share/x",
                r"\\server\share",
                r"/\server\share",
                "///server/share/x",
                r"\\?\UNC\server\share",
                r"\\.\pipe\x",
                r"\\?\GLOBALROOT\x",
                r"\??\UNC\server\share",
                "//?/unc/server/share",
                r"\\localhost\c$\x",
            ] {
                assert!(leads_out(out, here), "{out}");
            }
            // A folder on a share may lead to the same share.
            for near in [r"\\Server\Share\proj", r"\\?\UNC\server\share\proj"] {
                assert!(!leads_out("//SERVER/share/other", Path::new(near)), "{near}");
                assert!(leads_out("//server/other/x", Path::new(near)), "{near}");
                assert!(leads_out(r"\\.\C:", Path::new(near)), "{near}");
            }
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn paths_the_automounter_takes_elsewhere_are_told_from_local_ones() {
        let here = Path::new("/Users/sam/src/atlas");
        for local in ["/Users/x", "net/h/x", "/Volumes/share/x", "/network/x", "/netx/h", "", "https://h/x"] {
            assert!(!leads_out(local, here), "{local}");
        }
        for out in ["/net/server/x", "/NET/Server", "/net/192.0.2.1", "/x/../net/h/y", "/Network/Servers/h/x"] {
            assert!(leads_out(out, here), "{out}");
        }
        // A folder on a share may lead to the same share.
        let near = Path::new("/net/Server/proj");
        assert!(!leads_out("/net/SERVER/other", near));
        assert!(leads_out("/net/other/x", near));
    }

    #[test]
    fn links_are_followed_one_by_one() {
        use crate::testing::link;
        let tmp = crate::testing::tempdir();
        let root = std::fs::canonicalize(tmp.path()).unwrap();
        std::fs::create_dir_all(root.join("real").join("deep")).unwrap();
        link(&root.join("link"), &root.join("real"));
        let path = root.join("link").join(".").join("deep").join("..").join("x");
        assert!(crate::same_path(&follow(&path, &root).unwrap(), &root.join("real").join("x")));
        #[cfg(any(windows, target_os = "macos"))]
        assert!(follow(Path::new(&crate::testing::far(41, "s/x")), &root).is_none());
        // Two that lead to each other.
        std::fs::create_dir_all(root.join("a")).unwrap();
        link(&root.join("b"), &root.join("a"));
        std::fs::remove_dir(root.join("a")).unwrap();
        link(&root.join("a"), &root.join("b"));
        assert!(follow(&root.join("a").join("x"), &root).is_none());
    }

    /// Repositories whose links and settings lead to another computer.
    #[cfg(any(windows, target_os = "macos"))]
    mod far {
        use super::super::*;
        use crate::Probe;
        use crate::testing::{counting, far, git_ok, init_repo};

        fn append(file: &Path, text: &str) {
            let was = std::fs::read_to_string(file).unwrap();
            std::fs::write(file, was + text).unwrap();
        }

        /// `path` as a quoted value of git's settings.
        fn quoted(path: &str) -> String {
            format!("\"{}\"", path.replace('\\', "\\\\"))
        }

        /// The same path with the system's own separators (backslashes on Windows).
        fn native(path: &str) -> String {
            if cfg!(windows) { path.replace('/', "\\") } else { path.to_string() }
        }

        type Break = fn(&Path);

        /// The addresses are documentation ones that nothing answers at.
        fn cases() -> Vec<(&'static str, Break)> {
            let mut out: Vec<(&'static str, Break)> = vec![
                ("gitfile", |d| {
                    std::fs::rename(d.join(".git"), d.join("moved")).unwrap();
                    std::fs::write(d.join(".git"), format!("gitdir: {}\n", far(31, "share/x"))).unwrap();
                }),
                ("commondir", |d| {
                    std::fs::write(d.join(".git/commondir"), format!("{}\n", far(32, "share/x"))).unwrap()
                }),
                ("include", |d| append(&d.join(".git/config"), &format!("[include]\n\tpath = {}\n", far(33, "s/c")))),
                ("include-if", |d| {
                    let path = quoted(&native(&far(34, "s/c")));
                    append(&d.join(".git/config"), &format!("[includeIf \"gitdir:**\"]\n\tpath = {path}\n"));
                }),
                ("include-of-include", |d| {
                    append(&d.join(".git/config"), "[include]\n\tpath = ../more.inc\n");
                    let path = format!("%(prefix)/{}", far(35, "s/c"));
                    std::fs::write(d.join("more.inc"), format!("[include]\n\tpath = {path}\n")).unwrap();
                }),
                ("worktree", |d| append(&d.join(".git/config"), &format!("[core]\n\tworktree = {}\n", far(36, "s/w")))),
                ("worktree-config", |d| {
                    let text = format!("[core]\n\tworktree = {}\n", far(37, "s/w"));
                    std::fs::write(d.join(".git/config.worktree"), text).unwrap();
                }),
                ("alternates", |d| {
                    std::fs::write(d.join(".git/objects/info/alternates"), format!("{}\n", far(38, "s/objects")))
                        .unwrap();
                }),
                ("alternates-of-alternates", |d| {
                    let store = d.join("store");
                    std::fs::create_dir_all(store.join("info")).unwrap();
                    let path = quoted(&native(&far(39, "s/objects")));
                    std::fs::write(store.join("info/alternates"), format!("{path}\n")).unwrap();
                    std::fs::write(d.join(".git/objects/info/alternates"), format!("{}\n", store.display())).unwrap();
                }),
                ("long", |d| {
                    let text = format!("{}{}", far(42, "share/x"), "\n".repeat(3 << 20));
                    std::fs::write(d.join(".git/commondir"), text).unwrap();
                }),
            ];
            if cfg!(windows) {
                out.push(("device", |d| append(&d.join(".git/config"), "[include]\n\tpath = //./pipe/x\n")));
            }
            out
        }

        #[test]
        fn git_is_not_started_where_a_link_or_a_setting_leads_out() {
            let Some((git, runs)) = counting() else { return };
            let tmp = crate::testing::tempdir();
            for (name, break_it) in cases() {
                let dir = init_repo(&git, &tmp.path().join(name));
                std::fs::create_dir_all(dir.join(".git/objects/info")).unwrap();
                assert!(check(&dir, None).is_ok(), "{name}");
                // Also where git answered for it before.
                assert!(matches!(git.probe(&dir).unwrap(), Probe::Checkout(_)));
                break_it(&dir);
                runs.take();
                for at in [dir.clone(), dir.join("src")] {
                    let Probe::Failed { detail } = git.probe(&at).unwrap() else { unreachable!("{name}") };
                    let why = if name == "long" { "too large" } else { "another computer" };
                    assert!(detail.contains(why), "{name}: {detail}");
                }
                assert!(git.status(&dir).is_err() && git.current_branch(&dir.join("src")).is_err(), "{name}");
                assert_eq!(runs.take(), Vec::<String>::new(), "{name}: git was started");
            }
            let bare = tmp.path().join("bare.git");
            git_ok(&git, tmp.path(), &["init", "-q", "--bare", &bare.display().to_string()]);
            append(&bare.join("config"), &format!("[include]\n\tpath = {}\n", far(40, "s/c")));
            assert!(matches!(git.probe(&bare).unwrap(), Probe::Failed { .. }));
        }
    }
}
