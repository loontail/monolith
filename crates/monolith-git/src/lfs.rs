//! What a read needs of Git LFS, which never runs for one: it takes programs and folders from the
//! repository's own settings and writes into the git folder (ADR 0028).
//!
//! Git keeps a small pointer file (the content's hash and size) and the work tree the content, so
//! with the filter off every such file would count as changed. Here a file that still has the
//! content its pointer names is none; a diff is of the contents, as of any binary file; a picture
//! comes from the store in the git folder, never from a server.

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use sha2::{Digest, Sha256};

use crate::checkout::Checkout;
use crate::diff::{FileDiff, Source, What};
use crate::native_path;
use crate::porcelain::Status;
use crate::reach;
use crate::run::{Git, GitError};

/// Git LFS takes nothing larger for a pointer.
const MAX_POINTER: usize = 1024;
/// Pointers read at once.
const MAX_POINTERS: usize = 8 << 20;
/// Files whose hash is remembered.
const MAX_KNOWN: usize = 10_000;

/// What git keeps of a file whose content Git LFS keeps.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pointer {
    /// SHA-256 of the content.
    pub oid: String,
    pub size: u64,
}

impl Pointer {
    /// A pointer file without extensions (those change the content before it is hashed).
    pub fn parse(bytes: &[u8]) -> Option<Pointer> {
        if bytes.len() >= MAX_POINTER {
            return None;
        }
        let mut lines = std::str::from_utf8(bytes).ok()?.lines();
        let version = lines.next()?.strip_prefix("version ")?;
        if !["https://git-lfs.github.com/spec/", "https://hawser.github.com/spec/"]
            .iter()
            .any(|v| version.starts_with(v))
        {
            return None;
        }
        let oid = lines.next()?.strip_prefix("oid sha256:")?;
        let size = lines.next()?.strip_prefix("size ")?.parse().ok()?;
        let whole = oid.len() == 64 && oid.bytes().all(|b| b.is_ascii_hexdigit()) && lines.next().is_none();
        whole.then(|| Pointer { oid: oid.to_ascii_lowercase(), size })
    }
}

/// The content of a file as it was when it was hashed.
#[derive(Clone, Debug)]
pub(crate) struct Hashed {
    len: u64,
    time: SystemTime,
    oid: String,
}

/// Git LFS kept something here.
fn used(checkout: &Checkout) -> bool {
    checkout.roots.common_dir.join("lfs").is_dir() || checkout.config.get("lfs.storage").is_some()
}

/// `cat-file --batch`: the pointers among the objects it printed.
fn pointers(bytes: &[u8]) -> HashMap<String, Pointer> {
    let mut out = HashMap::new();
    let mut rest = bytes;
    while let Some(end) = rest.iter().position(|b| *b == b'\n') {
        let header = String::from_utf8_lossy(&rest[..end]).into_owned();
        rest = &rest[end + 1..];
        let mut words = header.split(' ');
        let (Some(id), Some(_), Some(Ok(size))) = (words.next(), words.next(), words.next().map(str::parse::<usize>))
        else {
            // "<id> missing": nothing follows.
            continue;
        };
        let Some(content) = rest.get(..size) else { break };
        if let Some(pointer) = Pointer::parse(content) {
            out.insert(id.to_string(), pointer);
        }
        rest = rest.get(size + 1..).unwrap_or_default();
    }
    out
}

impl Git {
    /// Of `paths`, those whose content Git LFS keeps, as the attributes say.
    pub(crate) fn kept_by_lfs(&self, checkout: &Checkout, paths: &[&str]) -> Result<HashSet<String>, GitError> {
        let drivers = checkout.config.lfs_drivers();
        if paths.is_empty() || drivers.is_empty() || !used(checkout) {
            return Ok(HashSet::new());
        }
        let input: Vec<u8> = paths.iter().flat_map(|p| p.bytes().chain(std::iter::once(0))).collect();
        let spec = self.read_spec(&checkout.roots.top_level, &["check-attr", "-z", "--stdin", "filter"]).stdin(input);
        let out = self.execute(spec)?.ok()?.stdout;
        // Path, attribute, value.
        let fields: Vec<String> = out.split(|b| *b == 0).map(|f| String::from_utf8_lossy(f).into_owned()).collect();
        let kept = fields.chunks_exact(3).filter(|f| drivers.contains(f[2].as_str()));
        Ok(kept.map(|f| f[0].clone()).collect())
    }

    fn pointers(&self, top: &Path, ids: &HashSet<&str>) -> Result<HashMap<String, Pointer>, GitError> {
        if ids.is_empty() {
            return Ok(HashMap::new());
        }
        let input: Vec<u8> = ids.iter().flat_map(|id| id.bytes().chain(std::iter::once(b'\n'))).collect();
        let spec = self.read_spec(top, &["cat-file", "--batch"]).stdin(input).max_stdout(MAX_POINTERS);
        match self.execute(spec) {
            Ok(out) => Ok(pointers(&out.ok()?.stdout)),
            // They are no pointers.
            Err(GitError::TooMuchOutput(_)) => Ok(HashMap::new()),
            Err(e) => Err(e),
        }
    }

    /// The file has the content the pointer names.
    fn has_content(&self, file: &Path, pointer: &Pointer) -> Result<bool, GitError> {
        let Ok(meta) = std::fs::symlink_metadata(file) else { return Ok(false) };
        if !meta.is_file() || meta.len() != pointer.size {
            return Ok(false);
        }
        let time = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        if let Some(known) = self.hashed().get(file)
            && (known.len, known.time) == (meta.len(), time)
        {
            return Ok(known.oid == pointer.oid);
        }
        let mut hash = Sha256::new();
        let mut chunk = vec![0u8; 256 << 10];
        let mut open = std::fs::File::open(file)?;
        loop {
            if self.is_cancelled() {
                return Err(GitError::Cancelled { command: "status".into(), gone: true });
            }
            match open.read(&mut chunk)? {
                0 => break,
                n => hash.update(&chunk[..n]),
            }
        }
        let oid: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        let same = oid == pointer.oid;
        let mut known = self.hashed();
        if known.len() >= MAX_KNOWN {
            known.clear();
        }
        known.insert(file.to_path_buf(), Hashed { len: meta.len(), time, oid });
        Ok(same)
    }

    /// Takes out of a status what looks changed only because Git LFS does not run, and marks what
    /// it keeps.
    pub(crate) fn settle_lfs(&self, dir: &Path, status: &mut Status) -> Result<(), GitError> {
        let files: Vec<&str> =
            status.changed.iter().filter(|f| f.submodule.is_none()).map(|f| f.path.as_str()).collect();
        if files.is_empty() {
            return Ok(());
        }
        let checkout = self.checkout(dir)?;
        let kept = self.kept_by_lfs(&checkout, &files)?;
        if kept.is_empty() {
            return Ok(());
        }
        let top = &checkout.roots.top_level;
        let ids: HashSet<&str> =
            status.changed.iter().filter(|f| kept.contains(&f.path)).filter_map(|f| f.index.as_deref()).collect();
        let pointers = self.pointers(top, &ids)?;
        for f in status.changed.iter_mut().filter(|f| kept.contains(&f.path)) {
            let Some(pointer) = f.index.as_deref().and_then(|id| pointers.get(id)) else { continue };
            f.lfs = true;
            if f.code.ends_with('M') && self.has_content(&top.join(native_path(&f.path)), pointer)? {
                f.code.replace_range(1.., ".");
            }
        }
        status.changed.retain(|f| f.code != "..");
        Ok(())
    }

    /// A diff of a file Git LFS keeps: whether its content is another one, and the sizes.
    pub(crate) fn with_lfs(
        &self,
        checkout: &Checkout,
        source: &Source<'_>,
        diff: FileDiff,
    ) -> Result<FileDiff, GitError> {
        let path = source.path();
        if !matches!(diff.what, What::Text | What::Binary) || self.kept_by_lfs(checkout, &[path])?.is_empty() {
            return Ok(diff);
        }
        let top = &checkout.roots.top_level;
        let ids = [&diff.old_oid, &diff.new_oid].into_iter().filter_map(|id| id.as_deref()).collect();
        let pointers = self.pointers(top, &ids)?;
        let of = |id: &Option<String>| id.as_deref().and_then(|id| pointers.get(id));
        let (old, new) = (of(&diff.old_oid), of(&diff.new_oid));
        let file = top.join(native_path(path));
        let mut out = FileDiff { what: What::Binary, hunks: Vec::new(), truncated: false, ..diff.clone() };
        match (old, new) {
            (None, None) => return Ok(diff),
            (Some(old), _) if source.reads_work_tree() => {
                if self.has_content(&file, old)? {
                    out.what = What::Empty;
                }
                out.old_size = Some(old.size);
                out.new_size = std::fs::symlink_metadata(&file).ok().filter(|m| m.is_file()).map(|m| m.len());
            }
            (old, new) => {
                // Where one side is no pointer, its own size is known.
                out.old_size = old.map(|p| p.size).or(diff.old_size);
                out.new_size = new.map(|p| p.size).or(diff.new_size);
            }
        }
        Ok(out)
    }

    /// The content of a file Git LFS keeps, when `bytes` is its pointer: from the store in the git
    /// folder (or where the user's own settings put it).
    pub(crate) fn lfs_content(
        &self,
        checkout: &Checkout,
        path: &str,
        bytes: Vec<u8>,
        max: usize,
    ) -> Result<Vec<u8>, GitError> {
        let Some(pointer) = Pointer::parse(&bytes) else { return Ok(bytes) };
        if self.kept_by_lfs(checkout, &[path])?.is_empty() {
            return Ok(bytes);
        }
        if pointer.size > max as u64 {
            return Err(GitError::TooMuchOutput("cat-file".into()));
        }
        let common = &checkout.roots.common_dir;
        let store = match checkout.config.users("lfs.storage") {
            Some(own) => common.join(native_path(own)),
            None => common.join("lfs"),
        };
        let file = ["objects", &pointer.oid[..2], &pointer.oid[2..4], &pointer.oid]
            .iter()
            .fold(store, |at: PathBuf, part| at.join(part));
        let content = reach::follow(&file, common).and_then(|file| std::fs::read(file).ok());
        let whole =
            |c: &Vec<u8>| Sha256::digest(c).iter().map(|b| format!("{b:02x}")).collect::<String>() == pointer.oid;
        content.filter(whole).ok_or_else(|| GitError::Failed {
            command: "cat-file".into(),
            code: "128".into(),
            stderr: format!("missing blob: {path}"),
        })
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::blob::BlobSide;
    use crate::status::{Change, Group};
    use crate::testing::{commit_all, git_ok, init_repo, lfs, snapshot};

    #[test]
    fn pointers_are_told_from_other_files() {
        let oid = "a".repeat(64);
        let text = format!("version https://git-lfs.github.com/spec/v1\noid sha256:{oid}\nsize 12\n");
        assert_eq!(Pointer::parse(text.as_bytes()), Some(Pointer { oid: oid.clone(), size: 12 }));
        for bad in [
            text.replace("size 12\n", ""),
            text.replace("oid sha256:a", "oid sha256:"),
            text.replace("12", "x"),
            text.replace("git-lfs.github.com", "elsewhere"),
            format!("{text}more\n"),
            text.replace("oid", "ext-0-x sha256:1\noid"),
            String::new(),
        ] {
            assert_eq!(Pointer::parse(bad.as_bytes()), None, "{bad}");
        }
        let batch = format!("{oid} blob {}\n{text}\nffff missing\nbbbb blob 3\nabc\n", text.len());
        let found = pointers(batch.as_bytes());
        assert_eq!((found.len(), found[&oid].size), (1, 12));
        assert!(pointers(b"aaaa blob 99\nshort").is_empty());
    }

    fn line(c: &Change) -> String {
        format!("{}{} {}", if c.group == Group::Staged { 's' } else { 'u' }, c.letter, c.path)
    }

    #[test]
    fn files_git_lfs_keeps_are_read_without_it() {
        let Some(git) = lfs() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join(".gitattributes"), "*.bin filter=lfs diff=lfs merge=lfs -text\n").unwrap();
        std::fs::write(repo.join("pic.bin"), b"one\0one").unwrap();
        std::fs::write(repo.join("text.bin"), "a\nb\n").unwrap();
        commit_all(&git, &repo, "kept");
        assert!(git_ok(&git, &repo, &["cat-file", "blob", ":pic.bin"]).starts_with("version https://git-lfs"));
        let c = git.checkout(&repo).unwrap();
        let before = snapshot(&repo.join(".git"));
        let changes = |git: &Git| git.status_read(&repo, false).unwrap().changes;
        assert!(changes(&git).is_empty());
        // Written again with the same content: git has to compare it.
        for (file, content) in [("pic.bin", &b"one\0one"[..]), ("text.bin", b"a\nb\n")] {
            std::fs::write(repo.join(file), content).unwrap();
        }
        assert!(changes(&git).is_empty() && git.status(&repo).unwrap().is_clean());
        let unstaged = |path| Source::Unstaged { path, from: None };
        assert_eq!(git.diff(&c, &unstaged("pic.bin"), 3).unwrap().what, What::Empty);
        // Another content.
        std::fs::write(repo.join("pic.bin"), b"two\0and more").unwrap();
        std::fs::write(repo.join("text.bin"), "a\nB\n").unwrap();
        let mut now = changes(&git);
        assert_eq!(now.iter().map(line).collect::<Vec<_>>(), ["uM pic.bin", "uM text.bin"]);
        git.count_changes(&repo, &mut now, &crate::status::LineCache::default(), &|_| false).unwrap();
        assert!(now.iter().all(|c| c.binary && c.added.is_none()));
        for path in ["pic.bin", "text.bin"] {
            let d = git.diff(&c, &unstaged(path), 3).unwrap();
            let len = std::fs::metadata(repo.join(path)).unwrap().len();
            assert_eq!((d.what, d.hunks.len(), d.new_size), (What::Binary, 0, Some(len)), "{path}");
            assert_eq!(d.old_size, Some(if path == "pic.bin" { 7 } else { 4 }));
        }
        assert_eq!(git.blob(&c, &BlobSide::Head { path: "pic.bin" }).unwrap(), b"one\0one");
        assert_eq!(snapshot(&repo.join(".git")), before, "a read changed the git folder");
        let commit = git.commit_read(&repo, &git_ok(&git, &repo, &["rev-parse", "HEAD"])).unwrap();
        let counted = |path: &str| commit.files.iter().find(|f| f.path == path).unwrap().added;
        assert_eq!((counted("pic.bin"), counted(".gitattributes")), (None, Some(1)));
        // Staged: the pointers of both sides.
        git_ok(&git, &repo, &["add", "pic.bin"]);
        assert_eq!(changes(&git).iter().map(line).collect::<Vec<_>>(), ["sM pic.bin", "uM text.bin"]);
        let d = git.diff(&c, &Source::Staged { path: "pic.bin", from: None }, 3).unwrap();
        assert_eq!((d.what, d.old_size, d.new_size), (What::Binary, Some(7), Some(12)));
        assert_eq!(git.blob(&c, &BlobSide::Index { path: "pic.bin" }).unwrap(), b"two\0and more");
        // Not in the store: not downloaded, and never asked for.
        std::fs::remove_dir_all(repo.join(".git/lfs/objects")).unwrap();
        assert_eq!(git.blob(&c, &BlobSide::Head { path: "pic.bin" }).unwrap_err().code(), "notDownloaded");
        // A pointer of no file Git LFS keeps is a text.
        std::fs::write(repo.join(".gitattributes"), "").unwrap();
        let head = git.blob(&c, &BlobSide::Head { path: "pic.bin" }).unwrap();
        assert!(head.starts_with(b"version "));
    }

    #[test]
    fn no_program_git_lfs_would_take_from_the_repository_runs_for_a_read() {
        let Some(git) = lfs() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let log = tmp.path().join("ran.log");
        let slashed = |p: &Path| p.display().to_string().replace('\\', "/");
        let script = tmp.path().join("ev.sh");
        std::fs::write(&script, format!("#!/bin/sh\necho ran >> '{}'\ncat\n", slashed(&log))).unwrap();
        let evil = format!("sh {}", slashed(&script));
        std::fs::write(repo.join(".gitattributes"), "*.bin filter=lfs\n").unwrap();
        std::fs::write(repo.join("a.bin"), "one\n").unwrap();
        commit_all(&git, &repo, "kept");
        for (key, value) in [
            ("lfs.extension.evil.clean", evil.as_str()),
            ("lfs.extension.evil.smudge", &evil),
            ("lfs.extension.evil.priority", "0"),
            ("lfs.storage", "../elsewhere"),
            ("filter.lfs.required", "true"),
        ] {
            git_ok(&git, &repo, &["config", key, value]);
        }
        std::fs::write(repo.join("a.bin"), "two\n").unwrap();
        let before = snapshot(&repo);
        assert_eq!(git.status_read(&repo, false).unwrap().changes.len(), 1);
        let c = git.checkout(&repo).unwrap();
        git.diff(&c, &Source::Unstaged { path: "a.bin", from: None }, 3).unwrap();
        // Where the repository put the store is not looked at.
        assert!(git.blob(&c, &BlobSide::Head { path: "a.bin" }).is_ok());
        assert!(!log.exists(), "a program of the repository ran in a read");
        assert_eq!(snapshot(&repo), before, "a read wrote");
        // It would have: a write runs it, as git does.
        git_ok(&git, &repo, &["add", "a.bin"]);
        assert!(log.exists());
    }
}
