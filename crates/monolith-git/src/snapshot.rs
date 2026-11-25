//! Files as they are before an operation replaces them (docs/design/redesign/git.md 6.7): their
//! bytes become objects no ref names (`hash-object -w --no-filters`), so a filter or a line end
//! never changes them. Git keeps such objects for two weeks.
//!
//! Links, folders and files over [`MAX_FILE`] are left out: the caller says so before it replaces
//! them. Files that hold an AI sign-in never get here.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::checkout::Checkout;
use crate::checks::is_commit_id;
use crate::index::check_paths;
use crate::native_path;
use crate::run::{Git, GitError, LONG_READ_TIMEOUT, WriteRun};

/// The largest file kept.
pub const MAX_FILE: u64 = 100 << 20;

/// What a file held.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Content {
    /// Its bytes, as an object.
    pub oid: String,
    pub size: u64,
    /// SHA-256 of its bytes.
    pub sha: String,
}

/// What was at a path: a file, or nothing.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileState {
    /// Relative to the top level, with `/`.
    pub path: String,
    pub content: Option<Content>,
}

/// Files as they were.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Snapshot {
    pub files: Vec<FileState>,
    /// What could not be kept.
    pub left_out: Vec<String>,
}

/// What is at a path now.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum At {
    Nothing,
    File(u64),
    /// A link, a folder, a file that is too large, or a path that goes through a link.
    Other,
}

/// What is at a path, never through a link.
pub fn at(top: &Path, path: &str) -> At {
    let mut full = top.to_path_buf();
    let parts: Vec<&str> = path.split('/').collect();
    for (n, part) in parts.iter().enumerate() {
        full.push(part);
        let Ok(meta) = std::fs::symlink_metadata(&full) else { return At::Nothing };
        let kind = meta.file_type();
        let last = n + 1 == parts.len();
        if kind.is_symlink() {
            return At::Other;
        }
        if last {
            return if kind.is_file() && meta.len() <= MAX_FILE { At::File(meta.len()) } else { At::Other };
        }
        if !kind.is_dir() {
            // A file where a folder would be: nothing can be below it.
            return At::Nothing;
        }
    }
    At::Nothing
}

/// Size and SHA-256 of a file.
fn hashed(file: &Path) -> std::io::Result<(u64, String)> {
    let mut file = std::fs::File::open(file)?.take(MAX_FILE + 1);
    let mut hash = Sha256::new();
    let mut chunk = vec![0u8; 64 << 10];
    let mut size = 0u64;
    loop {
        let n = file.read(&mut chunk)?;
        if n == 0 {
            return Ok((size, hex(&hash.finalize())));
        }
        size += n as u64;
        hash.update(&chunk[..n]);
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// A file's size, write time and SHA-256, by where it is.
type Seen = HashMap<PathBuf, (u64, SystemTime, String)>;

/// Hashes of files by where they are, their size and their write time: a view that asks again and
/// again whether a file is as it was reads it once while it stays as it is.
static SEEN: LazyLock<Mutex<Seen>> = LazyLock::new(Mutex::default);
/// Files remembered at most.
const SEEN_MAX: usize = 20_000;

/// [`hashed`], from what was seen of the file before while its size and write time stay.
fn hashed_as_seen(file: &Path) -> std::io::Result<(u64, String)> {
    let meta = std::fs::symlink_metadata(file)?;
    let stamp = meta.modified()?;
    let seen = |known: &Seen| {
        known.get(file).filter(|(size, time, _)| *size == meta.len() && *time == stamp).map(|(_, _, sha)| sha.clone())
    };
    if let Some(sha) = seen(&SEEN.lock().unwrap_or_else(PoisonError::into_inner)) {
        return Ok((meta.len(), sha));
    }
    let (size, sha) = hashed(file)?;
    let mut known = SEEN.lock().unwrap_or_else(PoisonError::into_inner);
    if known.len() >= SEEN_MAX {
        known.clear();
    }
    known.insert(file.to_path_buf(), (size, stamp, sha.clone()));
    Ok((size, sha))
}

impl FileState {
    /// The path is as it was then: every byte read again.
    pub fn holds(&self, top: &Path) -> bool {
        self.holds_by(top, hashed)
    }

    /// [`FileState::holds`] for a view that asks often: a file whose size and write time did not
    /// change since it was read is not read again. Before anything is written, `holds` decides.
    pub fn holds_as_seen(&self, top: &Path) -> bool {
        self.holds_by(top, hashed_as_seen)
    }

    fn holds_by(&self, top: &Path, hash: fn(&Path) -> std::io::Result<(u64, String)>) -> bool {
        match (at(top, &self.path), &self.content) {
            (At::Nothing, None) => true,
            (At::File(size), Some(content)) if size == content.size => hash(&top.join(native_path(&self.path)))
                .is_ok_and(|(size, sha)| size == content.size && sha == content.sha),
            _ => false,
        }
    }
}

impl Git {
    /// Keeps what is at `paths` now.
    pub fn keep_files(&self, checkout: &Checkout, paths: &[String], run: &WriteRun<'_>) -> Result<Snapshot, GitError> {
        let mut out = Snapshot::default();
        if paths.is_empty() {
            return Ok(out);
        }
        check_paths(paths)?;
        let top = &checkout.roots.top_level;
        let mut kept: Vec<(&String, u64, String)> = Vec::new();
        let mut states: HashMap<&String, Option<Content>> = HashMap::new();
        for path in paths {
            match at(top, path) {
                At::Nothing => {
                    states.insert(path, None);
                }
                At::Other => out.left_out.push(path.clone()),
                At::File(_) => match hashed(&top.join(native_path(path))) {
                    Ok((size, sha)) if size <= MAX_FILE => kept.push((path, size, sha)),
                    _ => out.left_out.push(path.clone()),
                },
            }
        }
        if !kept.is_empty() {
            let names: Vec<&str> = kept.iter().map(|(path, _, _)| path.as_str()).collect();
            let mut list = names.join("\n").into_bytes();
            list.push(b'\n');
            let args = ["hash-object", "-w", "--no-filters", "--stdin-paths"];
            let printed = self.write(top, &args, Some(&list), run)?.text();
            let ids: Vec<&str> = printed.lines().map(str::trim).filter(|id| is_commit_id(id)).collect();
            if ids.len() != kept.len() {
                return Err(GitError::Parse {
                    command: "hash-object".into(),
                    detail: "expected an id per file".into(),
                });
            }
            for ((path, size, sha), oid) in kept.into_iter().zip(ids) {
                states.insert(path, Some(Content { oid: oid.to_string(), size, sha }));
            }
        }
        for path in paths {
            if let Some(content) = states.remove(path) {
                out.files.push(FileState { path: path.clone(), content });
            }
        }
        Ok(out)
    }

    /// The bytes of a kept file; `None` when git let go of them.
    pub fn kept_bytes(&self, checkout: &Checkout, content: &Content) -> Result<Option<Vec<u8>>, GitError> {
        if !is_commit_id(&content.oid) {
            return Err(GitError::Invalid("not an object".into()));
        }
        let max = usize::try_from(content.size).unwrap_or(usize::MAX).saturating_add(1);
        let spec = self
            .read_spec(&checkout.roots.top_level, &["cat-file", "blob", &content.oid])
            .limit(LONG_READ_TIMEOUT)
            .max_stdout(max);
        let out = match self.execute(spec) {
            Ok(out) => out,
            Err(GitError::TooMuchOutput(_)) => return Ok(None),
            Err(e) => return Err(e),
        };
        let same = out.success()
            && out.stdout.len() as u64 == content.size
            && hex(&Sha256::digest(&out.stdout)) == content.sha;
        Ok(same.then_some(out.stdout))
    }

    /// The objects are there still.
    pub fn has_objects(&self, checkout: &Checkout, ids: &[&str]) -> Result<bool, GitError> {
        if ids.is_empty() {
            return Ok(true);
        }
        if !ids.iter().all(|id| is_commit_id(id)) {
            return Err(GitError::Invalid("not objects".into()));
        }
        let mut list = ids.join("\n").into_bytes();
        list.push(b'\n');
        let spec = self
            .read_spec(&checkout.roots.top_level, &["cat-file", "--batch-check=%(objectname)"])
            .stdin(list)
            .limit(LONG_READ_TIMEOUT);
        let out = self.execute(spec)?.ok()?;
        Ok(out.text().lines().all(|l| !l.ends_with(" missing")))
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::testing::{git, git_ok, go, init_repo, snapshot};

    #[test]
    fn files_are_kept_byte_for_byte_and_the_repository_stays_as_it_is() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["config", "core.autocrlf", "true"]);
        std::fs::write(repo.join(".gitattributes"), "*.txt text\n*.x filter=none\n").unwrap();
        let contents: [(&str, &[u8]); 4] =
            [("a.txt", b"one\r\ntwo\n"), ("b.x", &[0, 255, 13, 10]), ("empty", b""), ("deep/c d.txt", b"c")];
        std::fs::create_dir_all(repo.join("deep")).unwrap();
        for (name, bytes) in contents {
            std::fs::write(repo.join(name), bytes).unwrap();
        }
        let c = git.checkout(&repo).unwrap();
        let before = snapshot(&repo.join(".git"));
        let mut paths: Vec<String> = contents.iter().map(|(n, _)| (*n).to_string()).collect();
        paths.push("nothing.txt".into());
        paths.push("a.txt/below".into());
        let kept = git.keep_files(&c, &paths, &go().run()).unwrap();
        assert!(kept.left_out.is_empty());
        assert_eq!(kept.files.iter().map(|f| f.path.clone()).collect::<Vec<_>>(), paths, "in their order");
        for (state, (name, bytes)) in kept.files.iter().zip(contents) {
            assert!(state.holds(&repo), "{name}");
            let content = state.content.as_ref().unwrap();
            assert_eq!(git.kept_bytes(&c, content).unwrap().as_deref(), Some(bytes), "{name}");
        }
        assert!(kept.files[4].content.is_none() && kept.files[5].content.is_none());
        // Objects only.
        let after = snapshot(&repo.join(".git"));
        let new: Vec<_> = after.keys().filter(|k| !before.contains_key(*k)).collect();
        assert!(!new.is_empty() && new.iter().all(|n| n.starts_with("objects/")), "{new:?}");
        assert!(before.iter().all(|(k, v)| after.get(k) == Some(v)));
        // Another byte, another size, or nothing is something else.
        std::fs::write(repo.join("a.txt"), "one\r\ntwo!").unwrap();
        assert!(!kept.files[0].holds(&repo));
        std::fs::remove_file(repo.join("empty")).unwrap();
        assert!(!kept.files[2].holds(&repo));
        std::fs::write(repo.join("nothing.txt"), "").unwrap();
        assert!(!kept.files[4].holds(&repo));
        // Objects git let go of are gone.
        let ids: Vec<&str> = kept.files.iter().filter_map(|f| f.content.as_ref()).map(|c| c.oid.as_str()).collect();
        assert!(git.has_objects(&c, &ids).unwrap() && git.has_objects(&c, &[]).unwrap());
        git_ok(&git, &repo, &["gc", "-q", "--prune=now"]);
        assert!(!git.has_objects(&c, &ids).unwrap());
        assert_eq!(git.kept_bytes(&c, kept.files[0].content.as_ref().unwrap()).unwrap(), None);
    }

    #[test]
    fn a_file_is_read_again_where_its_size_or_write_time_changed() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let file = repo.join("a.txt");
        std::fs::write(&file, "one\n").unwrap();
        let c = git.checkout(&repo).unwrap();
        let kept = git.keep_files(&c, &["a.txt".to_string()], &go().run()).unwrap();
        let state = &kept.files[0];
        assert!(state.holds_as_seen(&repo) && state.holds_as_seen(&repo) && state.holds(&repo));
        // Another byte of the same size, written at another time.
        std::fs::write(&file, "two\n").unwrap();
        let then = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_000_000);
        std::fs::File::options().write(true).open(&file).unwrap().set_modified(then).unwrap();
        assert!(!state.holds_as_seen(&repo) && !state.holds(&repo));
        std::fs::write(&file, "one\n").unwrap();
        assert!(state.holds_as_seen(&repo) && state.holds(&repo));
        std::fs::remove_file(&file).unwrap();
        assert!(!state.holds_as_seen(&repo));
    }

    #[cfg(windows)]
    #[test]
    fn links_and_folders_are_left_out() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let outside = tmp.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.txt"), "s").unwrap();
        crate::testing::junction(&repo.join("link"), &outside);
        let c = git.checkout(&repo).unwrap();
        let paths = ["link".to_string(), "link/secret.txt".into(), "src".into(), "README.md".into()];
        let kept = git.keep_files(&c, &paths, &go().run()).unwrap();
        assert_eq!(kept.left_out, ["link", "link/secret.txt", "src"]);
        assert_eq!(kept.files.len(), 1);
        let secret = FileState { path: "link/secret.txt".into(), content: kept.files[0].content.clone() };
        assert!(!secret.holds(&repo));
    }
}
