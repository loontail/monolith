//! Continue in another account (docs/design/redesign/accounts-settings.md 6.6.2; ADR 0033): the
//! copy of one conversation's transcript from one account's config folder into another's, so the
//! first launch there can fork it with `--resume <id> --fork-session --session-id <own>`, every
//! process staying inside its own account's folder.
//!
//! What is read: the names in `<source>\projects\`, then exactly `<folder>\<id>.jsonl`,
//! `<folder>\<id>\subagents\**` and `<folder>\<id>\tool-results\**`. What is written: the same
//! relative paths under `<target>\projects\<the same folder>` (the folder name encodes the working
//! folder, which is the same). Nothing else in either account folder is opened: credentials,
//! `.claude.json`, settings, memory, mods and history are never touched (hard constraint 2), and a
//! brief §3.2 name anywhere refuses the copy.
//!
//! Rules: regular files only and no reparse point in any component; at most 512 MiB for the
//! transcript and 1 GiB and 5,000 files for the side folders, 3 levels deep; each file goes
//! through a temporary name in its target folder, flushed, then linked to its name without
//! replacing anything. A target file that is there already with the same bytes counts as staged
//! (and is not this staging's to remove); with other bytes it is a conflict. Each source file is
//! hashed while it is copied and again after: a writer meanwhile refuses the copy
//! (`sourceBusy`). Whatever a failed staging made is removed again. [`unstage`] removes only the
//! files a staging made, and only while they are unchanged.

use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::detect::is_reparse_point;
use crate::profiles::is_protected_entry;
use crate::vendor;

/// The largest transcript a move copies.
pub const MAX_TRANSCRIPT_BYTES: u64 = 512 << 20;
/// What the side folders of one conversation may hold in all.
pub const MAX_SIDE_BYTES: u64 = 1 << 30;
pub const MAX_SIDE_FILES: usize = 5_000;
/// How deep below `<id>\` a side file may be (`<id>\tool-results\a\b` is 3).
pub const MAX_DEPTH: usize = 3;
/// The folders beside a transcript that belong to it.
const SIDE_FOLDERS: [&str; 2] = ["subagents", "tool-results"];
/// Whether a fork's transcript resumes without the file it was forked from (the S4 run decides;
/// `spikes/s3-s4/run-s4.ps1` step 3). Until then a staged copy stays as long as its chat.
pub const STAGED_COPY_SELF_CONTAINED: bool = false;

/// Why no single transcript was found.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum FindError {
    #[error("the conversation has no transcript in this account's folder")]
    None,
    #[error("the conversation has more than one transcript in this account's folder")]
    Many,
}

/// Why a conversation was not staged; nothing of it is left in the target.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum StageError {
    #[error(transparent)]
    Find(#[from] FindError),
    /// A file was written while it was copied.
    #[error("the conversation changed while it was copied")]
    SourceBusy,
    #[error("{0} is a link")]
    Link(String),
    #[error("{0} is no regular file")]
    NotFile(String),
    #[error("{0} is a name Monolith never copies")]
    Protected(String),
    #[error("{0}")]
    TooLarge(String),
    #[error("{0} is there already with other contents")]
    Conflict(String),
    #[error("{0}")]
    Io(String),
}

impl StageError {
    /// The refusal code (accounts-settings.md 6.6.6).
    pub fn code(&self) -> &'static str {
        match self {
            StageError::Find(FindError::None) => "noTranscript",
            StageError::Find(FindError::Many) => "ambiguousTranscript",
            StageError::SourceBusy => "sourceBusy",
            _ => "stageFailed",
        }
    }
}

/// One file a staging put in the target, by its path below `projects\<folder>\` (`/`-separated).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedFile {
    pub rel: String,
    pub sha256: String,
    pub bytes: u64,
    /// This staging made it (else the same bytes were there already).
    pub created: bool,
}

/// What a staging put in the target account's folder.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Staged {
    /// The folder below `projects\` (the same name in both accounts).
    pub folder: String,
    pub files: Vec<StagedFile>,
    /// Folders this staging made, outermost first (`/`-separated, below the target's config
    /// folder).
    #[serde(default)]
    pub dirs: Vec<String>,
}

impl Staged {
    /// The transcript's copy, when the staging made or found it.
    pub fn transcript(&self, id: &str) -> Option<&StagedFile> {
        let name = format!("{}.jsonl", vendor::session_id(id)?);
        self.files.iter().find(|f| f.rel.eq_ignore_ascii_case(&name))
    }
}

/// What [`unstage`] did.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct UnstageReport {
    pub removed: usize,
    /// Files left because they changed since (the CLI's now) or could not be removed.
    pub kept: Vec<String>,
}

fn display(path: &Path) -> String {
    path.display().to_string()
}

/// A link (or another reparse point) at `path`; `None` when it does not exist.
fn link_at(path: &Path) -> std::io::Result<Option<bool>> {
    match std::fs::symlink_metadata(path) {
        Ok(m) => Ok(Some(m.file_type().is_symlink() || is_reparse_point(&m))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// A folder that is no link (it must exist).
fn plain_dir(path: &Path) -> Result<(), StageError> {
    let m = std::fs::symlink_metadata(path).map_err(|e| StageError::Io(format!("{}: {e}", display(path))))?;
    if m.file_type().is_symlink() || is_reparse_point(&m) {
        return Err(StageError::Link(display(path)));
    }
    if !m.is_dir() {
        return Err(StageError::NotFile(display(path)));
    }
    Ok(())
}

/// A regular file that is no link, and its size.
fn plain_file(path: &Path) -> Result<u64, StageError> {
    let m = std::fs::symlink_metadata(path).map_err(|e| StageError::Io(format!("{}: {e}", display(path))))?;
    if m.file_type().is_symlink() || is_reparse_point(&m) {
        return Err(StageError::Link(display(path)));
    }
    if !m.is_file() {
        return Err(StageError::NotFile(display(path)));
    }
    Ok(m.len())
}

/// The transcript of conversation `id` in an account's config folder:
/// `<config>\projects\<folder>\<id>.jsonl`, a regular file reached without a link.
pub fn find_transcript(config: &Path, id: &str) -> Result<PathBuf, FindError> {
    let id = vendor::session_id(id).ok_or(FindError::None)?;
    let projects = vendor::projects_dir(config);
    if plain_dir(config).is_err() || plain_dir(&projects).is_err() {
        return Err(FindError::None);
    }
    let Ok(read) = std::fs::read_dir(&projects) else { return Err(FindError::None) };
    let name = format!("{id}.jsonl");
    let mut found = read
        .flatten()
        .map(|e| e.path())
        .filter(|folder| plain_dir(folder).is_ok())
        .map(|folder| folder.join(&name))
        .filter(|file| plain_file(file).is_ok());
    let first = found.next().ok_or(FindError::None)?;
    if found.next().is_some() {
        return Err(FindError::Many);
    }
    Ok(first)
}

/// The side files of a conversation (`<id>\subagents\**`, `<id>\tool-results\**`), as paths
/// relative to `folder` with their sizes, within the caps.
fn side_files(folder: &Path, id: &str) -> Result<Vec<(PathBuf, u64)>, StageError> {
    let own = folder.join(id);
    match link_at(&own).map_err(|e| StageError::Io(e.to_string()))? {
        None => return Ok(Vec::new()),
        Some(true) => return Err(StageError::Link(display(&own))),
        Some(false) => plain_dir(&own)?,
    }
    let mut out = Vec::new();
    let mut total = 0u64;
    for side in SIDE_FOLDERS {
        let root = own.join(side);
        match link_at(&root).map_err(|e| StageError::Io(e.to_string()))? {
            None => continue,
            Some(true) => return Err(StageError::Link(display(&root))),
            Some(false) => plain_dir(&root)?,
        }
        // (folder, depth below `<id>\`)
        let mut stack = vec![(root, 2usize)];
        while let Some((dir, depth)) = stack.pop() {
            let read = std::fs::read_dir(&dir).map_err(|e| StageError::Io(format!("{}: {e}", display(&dir))))?;
            for entry in read {
                let path = entry.map_err(|e| StageError::Io(e.to_string()))?.path();
                let m = std::fs::symlink_metadata(&path).map_err(|e| StageError::Io(e.to_string()))?;
                if m.file_type().is_symlink() || is_reparse_point(&m) {
                    return Err(StageError::Link(display(&path)));
                }
                if m.is_dir() {
                    if depth >= MAX_DEPTH {
                        return Err(StageError::TooLarge(format!(
                            "{} is deeper than {MAX_DEPTH} levels",
                            display(&path)
                        )));
                    }
                    stack.push((path, depth + 1));
                } else if m.is_file() {
                    total += m.len();
                    if out.len() >= MAX_SIDE_FILES || total > MAX_SIDE_BYTES {
                        return Err(StageError::TooLarge(format!(
                            "the conversation's side folders hold more than {MAX_SIDE_FILES} files or 1 GiB"
                        )));
                    }
                    let rel = path.strip_prefix(folder).map_err(|e| StageError::Io(e.to_string()))?.to_path_buf();
                    out.push((rel, m.len()));
                } else {
                    return Err(StageError::NotFile(display(&path)));
                }
            }
        }
    }
    Ok(out)
}

/// `rel` with `/` separators; only plain names (no `..`, no prefix).
fn rel_text(rel: &Path) -> Result<String, StageError> {
    let mut parts = Vec::new();
    for c in rel.components() {
        match c {
            Component::Normal(n) => parts.push(n.to_string_lossy().into_owned()),
            _ => return Err(StageError::Io(format!("{} is no plain relative path", display(rel)))),
        }
    }
    Ok(parts.join("/"))
}

/// Copies `src` to a new file `dst` (temporary name, flush, a link to the name that replaces
/// nothing). Returns the hash and size of what was read.
fn copy_new(src: &Path, dst: &Path) -> Result<(String, u64), StageError> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = dst.parent().ok_or_else(|| StageError::Io(format!("{} has no folder", display(dst))))?;
    let tmp = dir.join(format!(".monolith-stage-{}-{}.tmp", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    let io = |e: std::io::Error| StageError::Io(format!("{}: {e}", display(dst)));
    let result = (|| {
        let mut input = std::fs::File::open(src).map_err(|e| StageError::Io(format!("{}: {e}", display(src))))?;
        let mut output = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp).map_err(io)?;
        let mut hasher = Sha256::new();
        let mut bytes = 0u64;
        let mut buf = vec![0u8; 1 << 20];
        loop {
            let n = input.read(&mut buf).map_err(|e| StageError::Io(format!("{}: {e}", display(src))))?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            output.write_all(&buf[..n]).map_err(io)?;
            bytes += n as u64;
        }
        output.sync_all().map_err(io)?;
        drop(output);
        // A link to the name fails when anything is there: nothing is ever replaced.
        std::fs::hard_link(&tmp, dst).map_err(|e| {
            if e.kind() == std::io::ErrorKind::AlreadyExists { StageError::Conflict(display(dst)) } else { io(e) }
        })?;
        Ok((hex(&hasher.finalize()), bytes))
    })();
    let _ = std::fs::remove_file(&tmp);
    result
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The SHA-256 of a file's bytes.
pub fn hash_file(path: &Path) -> std::io::Result<String> {
    let mut input = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = input.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex(&hasher.finalize()))
}

/// Makes the folders of `rel` below `base` that are missing (none may be a link); records the
/// ones it made in `made`, by their path below `base`.
fn make_dirs(base: &Path, rel: &[String], made: &mut Vec<String>) -> Result<PathBuf, StageError> {
    let mut dir = base.to_path_buf();
    let mut name = String::new();
    for part in rel {
        dir.push(part);
        name = if name.is_empty() { part.clone() } else { format!("{name}/{part}") };
        match link_at(&dir).map_err(|e| StageError::Io(e.to_string()))? {
            Some(true) => return Err(StageError::Link(display(&dir))),
            Some(false) => plain_dir(&dir)?,
            None => {
                std::fs::create_dir(&dir).map_err(|e| StageError::Io(format!("{}: {e}", display(&dir))))?;
                made.push(name.clone());
            }
        }
    }
    Ok(dir)
}

/// Copies conversation `id` from the `source` account's config folder into `target`'s (module
/// docs). On any failure what it made is removed again and nothing is left.
pub fn stage(source: &Path, target: &Path, id: &str) -> Result<Staged, StageError> {
    let id = vendor::session_id(id).ok_or(StageError::Find(FindError::None))?;
    let transcript = find_transcript(source, &id)?;
    let folder_path = transcript.parent().ok_or(StageError::Find(FindError::None))?.to_path_buf();
    let folder =
        folder_path.file_name().map(|n| n.to_string_lossy().into_owned()).ok_or(StageError::Find(FindError::None))?;
    let size = plain_file(&transcript)?;
    if size > MAX_TRANSCRIPT_BYTES {
        return Err(StageError::TooLarge("the transcript is larger than 512 MiB".into()));
    }
    let mut files: Vec<(PathBuf, u64)> = vec![(PathBuf::from(format!("{id}.jsonl")), size)];
    files.extend(side_files(&folder_path, &id)?);
    // Never a §3.2 name, wherever it is.
    for (rel, _) in &files {
        let below_config = Path::new("projects").join(&folder).join(rel);
        if is_protected_entry(&below_config) {
            return Err(StageError::Protected(display(rel)));
        }
    }
    plain_dir(target)?;
    let mut staged = Staged { folder: folder.clone(), files: Vec::new(), dirs: Vec::new() };
    let result = (|| -> Result<(), StageError> {
        for (rel, _) in &files {
            let text = rel_text(rel)?;
            let mut parts: Vec<String> = vec!["projects".into(), folder.clone()];
            parts.extend(text.split('/').map(str::to_string));
            let (name, dirs) = parts.split_last().ok_or_else(|| StageError::Io("an empty name".into()))?;
            let dst_dir = make_dirs(target, dirs, &mut staged.dirs)?;
            let dst = dst_dir.join(name);
            let src = folder_path.join(rel);
            let file = match link_at(&dst).map_err(|e| StageError::Io(e.to_string()))? {
                Some(true) => return Err(StageError::Link(display(&dst))),
                Some(false) => {
                    plain_file(&dst)?;
                    let there = hash_file(&dst).map_err(|e| StageError::Io(e.to_string()))?;
                    let want = hash_file(&src).map_err(|e| StageError::Io(e.to_string()))?;
                    if there != want {
                        return Err(StageError::Conflict(display(&dst)));
                    }
                    let bytes = plain_file(&dst)?;
                    StagedFile { rel: text, sha256: there, bytes, created: false }
                }
                None => {
                    let (sha256, bytes) = copy_new(&src, &dst)?;
                    let file = StagedFile { rel: text, sha256, bytes, created: true };
                    // Recorded before the check, so a writer's copy is removed with the rest.
                    staged.files.push(file.clone());
                    let after = hash_file(&src).map_err(|e| StageError::Io(e.to_string()))?;
                    if after != file.sha256 {
                        return Err(StageError::SourceBusy);
                    }
                    continue;
                }
            };
            staged.files.push(file);
        }
        Ok(())
    })();
    match result {
        Ok(()) => Ok(staged),
        Err(e) => {
            let report = unstage(target, &staged);
            if !report.kept.is_empty() {
                tracing::warn!(kept = report.kept.len(), "a failed staging left files it could not remove");
            }
            Err(e)
        }
    }
}

/// Removes what a staging made in `target`: its files while they are unchanged (one the CLI
/// wrote to since is its own now and stays), then its folders when they are empty.
pub fn unstage(target: &Path, staged: &Staged) -> UnstageReport {
    let mut report = UnstageReport::default();
    let base = vendor::projects_dir(target).join(&staged.folder);
    for f in staged.files.iter().filter(|f| f.created) {
        let path = f.rel.split('/').fold(base.clone(), |p, part| p.join(part));
        let unchanged = plain_file(&path).is_ok() && hash_file(&path).is_ok_and(|h| h == f.sha256);
        if !unchanged {
            if path.exists() {
                report.kept.push(f.rel.clone());
            }
            continue;
        }
        match std::fs::remove_file(&path) {
            Ok(()) => report.removed += 1,
            Err(_) => report.kept.push(f.rel.clone()),
        }
    }
    for dir in staged.dirs.iter().rev() {
        let path = dir.split('/').fold(target.to_path_buf(), |p, part| p.join(part));
        // Only an empty folder that is no link goes.
        if plain_dir(&path).is_ok() {
            let _ = std::fs::remove_dir(&path);
        }
    }
    report
}

/// Whether the copy `staged` made for conversation `id` is still the one in `target`, and the
/// source still has the same transcript: the first launch can use it as it is.
pub fn still_staged(source: &Path, target: &Path, staged: &Staged, id: &str) -> bool {
    let Some(copy) = staged.transcript(id) else { return false };
    let path = vendor::projects_dir(target).join(&staged.folder).join(&copy.rel);
    let here = plain_file(&path).is_ok() && hash_file(&path).is_ok_and(|h| h == copy.sha256);
    let there = find_transcript(source, id).ok().is_none_or(|src| hash_file(&src).is_ok_and(|h| h == copy.sha256));
    here && there
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    const ID: &str = "0e7c5b8e-4c61-4f6a-9a0b-4a3a1e2f6d10";

    struct World {
        _tmp: tempfile::TempDir,
        a: PathBuf,
        b: PathBuf,
    }

    fn world() -> World {
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("a").join("claude");
        let b = tmp.path().join("b").join("claude");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        World { _tmp: tmp, a, b }
    }

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn conversation(config: &Path) -> PathBuf {
        let folder = config.join("projects").join("C--proj");
        write(&folder.join(format!("{ID}.jsonl")), "{\"type\":\"user\",\"text\":\"lantern\"}\n");
        write(&folder.join(ID).join("subagents").join("agent-1.jsonl"), "{}\n");
        write(&folder.join(ID).join("tool-results").join("r").join("out.txt"), "output\n");
        folder
    }

    fn tree(dir: &Path) -> Vec<String> {
        let mut out = Vec::new();
        let mut stack = vec![dir.to_path_buf()];
        while let Some(d) = stack.pop() {
            for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
                let p = e.path();
                if p.is_dir() {
                    stack.push(p);
                } else {
                    out.push(p.strip_prefix(dir).unwrap().display().to_string().replace('\\', "/"));
                }
            }
        }
        out.sort();
        out
    }

    #[test]
    fn the_transcript_and_its_side_folders_are_copied_and_nothing_else() {
        let w = world();
        let folder = conversation(&w.a);
        // The account's own files beside it are never read or copied.
        write(&w.a.join(".credentials.json"), "canary");
        write(&w.a.join("settings.json"), "{}");
        write(&folder.join("11111111-2222-4333-8444-555555555555.jsonl"), "another conversation");
        let before = hash_file(&folder.join(format!("{ID}.jsonl"))).unwrap();

        let staged = stage(&w.a, &w.b, ID).unwrap();
        assert_eq!(staged.folder, "C--proj");
        assert!(staged.files.iter().all(|f| f.created));
        assert_eq!(
            tree(&w.b),
            vec![
                format!("projects/C--proj/{ID}.jsonl"),
                format!("projects/C--proj/{ID}/subagents/agent-1.jsonl"),
                format!("projects/C--proj/{ID}/tool-results/r/out.txt"),
            ]
        );
        assert_eq!(hash_file(&folder.join(format!("{ID}.jsonl"))).unwrap(), before, "the source is unchanged");
        assert_eq!(staged.transcript(ID).unwrap().sha256, before);
        assert!(still_staged(&w.a, &w.b, &staged, ID));

        // Again: the same bytes count as staged, and are not this staging's to remove.
        let again = stage(&w.a, &w.b, ID).unwrap();
        assert!(again.files.iter().all(|f| !f.created));
        assert_eq!(unstage(&w.b, &again).removed, 0);

        // Undo removes exactly what the first one made, folders included.
        let report = unstage(&w.b, &staged);
        assert_eq!((report.removed, report.kept.len()), (3, 0));
        assert!(tree(&w.b).is_empty());
        assert!(!w.b.join("projects").exists(), "the folders it made went too");
        assert!(w.a.join(".credentials.json").is_file());
    }

    #[test]
    fn a_file_the_cli_changed_since_stays_and_a_conflict_refuses() {
        let w = world();
        conversation(&w.a);
        let staged = stage(&w.a, &w.b, ID).unwrap();
        let copy = w.b.join("projects").join("C--proj").join(format!("{ID}.jsonl"));
        std::fs::write(&copy, "the CLI wrote here").unwrap();
        assert!(!still_staged(&w.a, &w.b, &staged, ID));
        let report = unstage(&w.b, &staged);
        assert_eq!(report.kept, vec![format!("{ID}.jsonl")]);
        assert!(copy.is_file(), "the CLI's file stays");
        // Another file under the name: refused, and nothing new is left behind.
        let err = stage(&w.a, &w.b, ID).unwrap_err();
        assert!(matches!(err, StageError::Conflict(_)), "{err}");
        assert_eq!(err.code(), "stageFailed");
        assert_eq!(tree(&w.b), vec![format!("projects/C--proj/{ID}.jsonl")]);
    }

    #[test]
    fn missing_and_doubled_transcripts_are_refused() {
        let w = world();
        assert_eq!(find_transcript(&w.a, ID), Err(FindError::None));
        assert_eq!(stage(&w.a, &w.b, ID).unwrap_err().code(), "noTranscript");
        assert_eq!(stage(&w.a, &w.b, "not-a-uuid").unwrap_err().code(), "noTranscript");
        conversation(&w.a);
        write(&w.a.join("projects").join("D--other").join(format!("{ID}.jsonl")), "{}\n");
        assert_eq!(find_transcript(&w.a, ID), Err(FindError::Many));
        assert_eq!(stage(&w.a, &w.b, ID).unwrap_err().code(), "ambiguousTranscript");
        assert!(tree(&w.b).is_empty());
    }

    #[test]
    fn protected_names_caps_and_depth_refuse_the_copy() {
        let w = world();
        let folder = conversation(&w.a);
        write(&folder.join(ID).join("tool-results").join(".credentials.json"), "canary");
        let err = stage(&w.a, &w.b, ID).unwrap_err();
        assert!(matches!(err, StageError::Protected(_)), "{err}");
        assert!(tree(&w.b).is_empty(), "nothing was written");
        std::fs::remove_file(folder.join(ID).join("tool-results").join(".credentials.json")).unwrap();

        write(&folder.join(ID).join("tool-results").join("a").join("b").join("deep.txt"), "x");
        let err = stage(&w.a, &w.b, ID).unwrap_err();
        assert!(matches!(err, StageError::TooLarge(_)), "{err}");
        std::fs::remove_dir_all(folder.join(ID).join("tool-results").join("a")).unwrap();
        assert!(stage(&w.a, &w.b, ID).is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_anywhere_refuses_the_copy() {
        let w = world();
        let folder = conversation(&w.a);
        let outside = w.a.parent().unwrap().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.txt"), "canary").unwrap();
        let link = folder.join(ID).join("subagents").join("linked");
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&outside)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        let err = stage(&w.a, &w.b, ID).unwrap_err();
        assert!(matches!(err, StageError::Link(_)), "{err}");
        assert!(tree(&w.b).is_empty());
        // A junction in the target's own folders refuses too.
        std::fs::remove_dir(&link).unwrap();
        std::fs::create_dir_all(w.b.join("projects")).unwrap();
        let target_link = w.b.join("projects").join("C--proj");
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&target_link)
            .arg(&outside)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        assert!(matches!(stage(&w.a, &w.b, ID).unwrap_err(), StageError::Link(_)));
        assert!(!outside.join(format!("{ID}.jsonl")).exists(), "nothing was written through it");
    }

    #[test]
    fn a_large_transcript_is_staged_quickly() {
        let w = world();
        let folder = w.a.join("projects").join("C--proj");
        std::fs::create_dir_all(&folder).unwrap();
        let line = format!("{{\"type\":\"assistant\",\"text\":\"{}\"}}\n", "x".repeat(1000));
        let mut file = std::fs::File::create(folder.join(format!("{ID}.jsonl"))).unwrap();
        for _ in 0..(50 << 20) / line.len() {
            file.write_all(line.as_bytes()).unwrap();
        }
        drop(file);
        let started = std::time::Instant::now();
        let staged = stage(&w.a, &w.b, ID).unwrap();
        let took = started.elapsed();
        assert!(staged.files[0].bytes >= 49 << 20);
        // accounts-settings.md 8 (AS-3): a 50 MB transcript in under a second.
        assert!(took < std::time::Duration::from_secs(1), "{took:?}");
    }
}
