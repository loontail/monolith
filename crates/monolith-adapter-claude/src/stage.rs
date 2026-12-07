//! Continue in another account: the
//! conversation's transcript and the files beside it brought from one account's config folder into
//! another's, so the first launch there can fork it with `--resume <id> --fork-session
//! --session-id <own>`, every process staying inside its own account's folder.
//!
//! What is read: the names in `<source>\projects\`, then exactly `<folder>\<id>.jsonl`,
//! `<folder>\<id>\subagents\**` and `<folder>\<id>\tool-results\**`. What is written: the same
//! relative paths under `<target>\projects\<the same folder>` (the folder name encodes the working
//! folder, which is the same). Nothing else in either account folder is opened: credentials,
//! `.claude.json`, settings, memory, mods and history are never touched (hard constraint 2), and a
//! credential file name (hard constraint 2) anywhere refuses the staging.
//!
//! How, the same on every system: the transcript is copied (the CLI may write to the target's
//! copy, the source's stays as it was); a side file (an agent's transcript, a tool's saved output:
//! finished files, and most of the bytes) gets a second name in the target, a hard link, so it
//! takes no room twice and stays there when the source's goes. Where a link cannot be made
//! (another volume, a file system without them) the side file is copied too. A copy leaves
//! [`KEEP_FREE`] free on the target's volume, or the staging is refused before it.
//!
//! Rules: regular files only and no reparse point in any component; every file is read through a
//! handle opened on the name itself (a link is never followed) that names a file with one name
//! only, so a hard link to an account's credentials is refused like any link. The one exception
//! is a file a staging of this conversation linked itself (the caller hands those stagings in as
//! `known`): its other name is that staging's, and the file was checked then. A link is made only
//! to a file checked that way, and its new name is checked to reach that very file; a copy goes
//! through a temporary name in its target folder, flushed, then linked to its name without
//! replacing anything. No size, count or depth is capped: the room a copy needs is the only
//! bound. A target file that is there already with the same
//! bytes (or as a name of the same file) counts as staged (and is not this staging's to remove);
//! otherwise it is a conflict. Each copied file is hashed while it is copied and again after: a
//! writer meanwhile refuses the staging (`sourceBusy`). Whatever a failed staging made is removed
//! again. [`unstage`] removes only the names a staging made, and only while their bytes are
//! unchanged; removing a link's name leaves the source's file as it is.
//!
//! Before it writes anything a staging says what it will write ([`Planned`], given to the caller
//! of [`stage_recorded`] to keep): what a run that died during the staging left in the target is
//! found by it and removed again ([`discard`]).

use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::detect::is_reparse_point;
use crate::platform::{self, FileId, OpenedAsItself, OpenedFile, open_plain_file};
use crate::profiles::is_protected_entry;
use crate::vendor;

/// What a copy leaves free on the target's volume: a move never fills the disk the CLI and the
/// rest of the system write to.
pub const KEEP_FREE: u64 = 1 << 30;
/// The folders beside a transcript that belong to it.
const SIDE_FOLDERS: [&str; 2] = ["subagents", "tool-results"];
/// How the temporary file of a copy under way starts (`<prefix><pid>-<n>.tmp`).
const TEMP_PREFIX: &str = ".monolith-stage-";
/// Whether a fork's transcript resumes without the file it was forked from (not verified yet).
/// Until then a staged copy stays as long as its chat.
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
    /// A file with another name too: its bytes may be any other file's.
    #[error("{0} has more than one name (a hard link)")]
    HardLink(String),
    #[error("{0} is no regular file")]
    NotFile(String),
    #[error("{0} is a name Monolith never copies")]
    Protected(String),
    /// A copy would leave less than [`KEEP_FREE`] on the target's volume.
    #[error("{0}")]
    NoSpace(String),
    #[error("{0} is there already with other contents")]
    Conflict(String),
    #[error("{0}")]
    Io(String),
}

impl StageError {
    /// The refusal code.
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
    /// The name is a hard link: the file on disk it shares with the source (`None`: a copy).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub linked: Option<FileId>,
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

/// What a staging is about to write, known before it writes anything: what is not in the target
/// yet. A run that dies during the staging leaves at most these files, its temporary files beside
/// them and these folders.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Planned {
    /// The folder below `projects\` (the same name in both accounts).
    pub folder: String,
    /// Files below `projects\<folder>\` that are not there yet (`/`-separated).
    pub files: Vec<String>,
    /// Folders below the target's config folder that are not there yet, outermost first
    /// (`/`-separated).
    pub dirs: Vec<String>,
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

/// Opens a regular file with one name, reached without a link, for reading; its size.
fn open_plain(path: &Path) -> Result<(std::fs::File, u64), StageError> {
    match open_plain_file(path).map_err(|e| StageError::Io(format!("{}: {e}", display(path))))? {
        OpenedFile::Plain { file, len } => Ok((file, len)),
        OpenedFile::Link => Err(StageError::Link(display(path))),
        OpenedFile::HardLinked => Err(StageError::HardLink(display(path))),
        OpenedFile::NotFile => Err(StageError::NotFile(display(path))),
    }
}

/// A regular file reached without a link, whatever its count of names: the open handle and which
/// file it is. Nothing is read.
fn open_itself(path: &Path) -> Option<(std::fs::File, FileId)> {
    match platform::open_file_as_itself(path) {
        Ok(OpenedAsItself::File { file, id, .. }) => Some((file, id)),
        _ => None,
    }
}

/// Whether two names are the same file on disk (neither a link): nothing is read.
fn same_file(a: &Path, b: &Path) -> bool {
    matches!((open_itself(a), open_itself(b)), (Some((_, x)), Some((_, y))) if x == y)
}

/// Whether one of `known` (stagings of this conversation) linked the file `id` as `rel` below
/// `folder`.
fn linked_before(known: &[&Staged], folder: &str, rel: &str, id: FileId) -> bool {
    known.iter().filter(|s| s.folder == folder).flat_map(|s| &s.files).any(|f| f.rel == rel && f.linked == Some(id))
}

/// Opens a source file for reading (module docs): a regular file reached without a link that has
/// one name, or the file a known staging linked under this path. Its handle, size and identity.
fn open_source(
    path: &Path,
    folder: &str,
    rel: &str,
    known: &[&Staged],
) -> Result<(std::fs::File, u64, FileId), StageError> {
    match platform::open_file_as_itself(path).map_err(|e| StageError::Io(format!("{}: {e}", display(path))))? {
        OpenedAsItself::File { file, len, id, names } if names == 1 || linked_before(known, folder, rel, id) => {
            Ok((file, len, id))
        }
        OpenedAsItself::File { .. } => Err(StageError::HardLink(display(path))),
        OpenedAsItself::Link => Err(StageError::Link(display(path))),
        OpenedAsItself::NotFile => Err(StageError::NotFile(display(path))),
    }
}

/// The SHA-256 of what a reader gives, and how many bytes it gave.
fn hash_counted(mut input: impl Read) -> std::io::Result<(String, u64)> {
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut bytes = 0u64;
    loop {
        let n = input.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        bytes += n as u64;
    }
    Ok((hex(&hasher.finalize()), bytes))
}

/// The SHA-256 of a regular file with one name, read without following a link.
fn hash_plain(path: &Path) -> Result<String, StageError> {
    let (file, _) = open_plain(path)?;
    hash_counted(file).map(|(h, _)| h).map_err(|e| StageError::Io(format!("{}: {e}", display(path))))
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
/// relative to `folder`. No link is followed (one refuses the staging), so the walk ends.
fn side_files(folder: &Path, id: &str) -> Result<Vec<PathBuf>, StageError> {
    let own = folder.join(id);
    match link_at(&own).map_err(|e| StageError::Io(e.to_string()))? {
        None => return Ok(Vec::new()),
        Some(true) => return Err(StageError::Link(display(&own))),
        Some(false) => plain_dir(&own)?,
    }
    let mut out = Vec::new();
    for side in SIDE_FOLDERS {
        let root = own.join(side);
        match link_at(&root).map_err(|e| StageError::Io(e.to_string()))? {
            None => continue,
            Some(true) => return Err(StageError::Link(display(&root))),
            Some(false) => plain_dir(&root)?,
        }
        let mut stack = vec![root];
        while let Some(dir) = stack.pop() {
            let read = std::fs::read_dir(&dir).map_err(|e| StageError::Io(format!("{}: {e}", display(&dir))))?;
            for entry in read {
                let path = entry.map_err(|e| StageError::Io(e.to_string()))?.path();
                let m = std::fs::symlink_metadata(&path).map_err(|e| StageError::Io(e.to_string()))?;
                if m.file_type().is_symlink() || is_reparse_point(&m) {
                    return Err(StageError::Link(display(&path)));
                }
                if m.is_dir() {
                    stack.push(path);
                } else if m.is_file() {
                    out.push(path.strip_prefix(folder).map_err(|e| StageError::Io(e.to_string()))?.to_path_buf());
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

/// How a staging reaches the disk: the system's own ways, or a test's.
struct Ways {
    /// Gives the file at the first path a second name, the second path; never replaces anything.
    link: fn(&Path, &Path) -> std::io::Result<()>,
    /// The bytes still free on the volume of a folder.
    room: fn(&Path) -> std::io::Result<u64>,
}

const SYSTEM: Ways = Ways { link: |from, to| std::fs::hard_link(from, to), room: platform::available_space };

/// Refuses a copy of `bytes` into `dir` that would leave less than [`KEEP_FREE`] on its volume. A
/// volume that cannot say lets the copy try (a full disk fails it, and it is removed again).
fn ensure_room(ways: &Ways, dir: &Path, bytes: u64) -> Result<(), StageError> {
    match (ways.room)(dir) {
        Ok(free) if free < bytes.saturating_add(KEEP_FREE) => Err(StageError::NoSpace(format!(
            "not enough free space on the disk: the copy takes {} MiB and {} GiB stays free, {} MiB are free",
            bytes.div_ceil(1 << 20),
            KEEP_FREE >> 30,
            free >> 20
        ))),
        _ => Ok(()),
    }
}

/// Copies what `input` reads (the opened `src`) to a new file `dst` (temporary name, flush, a
/// link to the name that replaces nothing). Returns the hash and size of what was read.
fn copy_new(mut input: std::fs::File, src: &Path, dst: &Path) -> Result<(String, u64), StageError> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = dst.parent().ok_or_else(|| StageError::Io(format!("{} has no folder", display(dst))))?;
    let tmp = dir.join(format!("{TEMP_PREFIX}{}-{}.tmp", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    let io = |e: std::io::Error| StageError::Io(format!("{}: {e}", display(dst)));
    let result = (|| {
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

/// Gives the checked source file `id` (at `src`) the name `dst`, then checks that the name reaches
/// that very file (else the name goes again and the staging is refused). `false` when no link can
/// be made there: the caller copies instead.
fn link_new(ways: &Ways, src: &Path, id: FileId, dst: &Path) -> Result<bool, StageError> {
    match (ways.link)(src, dst) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Err(StageError::Conflict(display(dst))),
        Err(e) => {
            tracing::debug!(error = %e, "no hard link here; the side file is copied");
            return Ok(false);
        }
    }
    if open_itself(dst).is_some_and(|(_, got)| got == id) {
        return Ok(true);
    }
    let _ = std::fs::remove_file(dst);
    Err(StageError::Io(format!("{} changed while it was linked", display(src))))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The SHA-256 of a file's bytes: a regular file with one name, read without following a link.
pub fn hash_file(path: &Path) -> std::io::Result<String> {
    hash_plain(path).map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e.to_string()))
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

/// The files of conversation `id` in the `source` account's config folder, checked (module docs):
/// its folder below `projects\`, that folder's path, and each file below it, the transcript first.
struct Survey {
    folder: String,
    folder_path: PathBuf,
    files: Vec<PathBuf>,
}

fn survey(source: &Path, id: &str) -> Result<Survey, StageError> {
    let transcript = find_transcript(source, id)?;
    let folder_path = transcript.parent().ok_or(StageError::Find(FindError::None))?.to_path_buf();
    let folder =
        folder_path.file_name().map(|n| n.to_string_lossy().into_owned()).ok_or(StageError::Find(FindError::None))?;
    let mut files = vec![PathBuf::from(format!("{id}.jsonl"))];
    files.extend(side_files(&folder_path, id)?);
    // Never a credential file name (hard constraint 2), wherever it is.
    for rel in &files {
        let below_config = Path::new("projects").join(&folder).join(rel);
        if is_protected_entry(&below_config) {
            return Err(StageError::Protected(display(rel)));
        }
    }
    Ok(Survey { folder, folder_path, files })
}

/// Where a surveyed file goes below the target's config folder: its folders and its name.
fn target_parts(folder: &str, rel: &Path) -> Result<(Vec<String>, String), StageError> {
    let text = rel_text(rel)?;
    let mut parts: Vec<String> = vec!["projects".into(), folder.to_string()];
    parts.extend(text.split('/').map(str::to_string));
    let (name, dirs) = parts.split_last().ok_or_else(|| StageError::Io("an empty name".into()))?;
    Ok((dirs.to_vec(), name.clone()))
}

/// What a staging of `survey` into `target` writes that is not there now (nothing is written).
fn plan_of(survey: &Survey, target: &Path) -> Result<Planned, StageError> {
    let missing = |path: &Path| link_at(path).map(|l| l.is_none()).map_err(|e| StageError::Io(e.to_string()));
    let mut planned = Planned { folder: survey.folder.clone(), files: Vec::new(), dirs: Vec::new() };
    for rel in &survey.files {
        let (dirs, name) = target_parts(&survey.folder, rel)?;
        let mut dir = target.to_path_buf();
        let mut below = String::new();
        for part in &dirs {
            dir.push(part);
            below = if below.is_empty() { part.clone() } else { format!("{below}/{part}") };
            if !planned.dirs.contains(&below) && missing(&dir)? {
                planned.dirs.push(below.clone());
            }
        }
        if missing(&dir.join(&name))? {
            planned.files.push(rel_text(rel)?);
        }
    }
    Ok(planned)
}

/// Brings conversation `id` from the `source` account's config folder into `target`'s (module
/// docs). On any failure what it made is removed again and nothing is left.
pub fn stage(source: &Path, target: &Path, id: &str) -> Result<Staged, StageError> {
    stage_recorded(source, target, id, &[], |_| Ok(()))
}

/// [`stage`], which first hands `record` what it will write; a refusal of `record` stops it before
/// anything is written. The caller keeps it, so a run that dies during the staging leaves nothing
/// unknown behind ([`discard`]). `known`: the stagings of this conversation made before, whose
/// links may be in `source` (module docs).
pub fn stage_recorded(
    source: &Path,
    target: &Path,
    id: &str,
    known: &[&Staged],
    record: impl FnOnce(&Planned) -> Result<(), StageError>,
) -> Result<Staged, StageError> {
    stage_with(&SYSTEM, source, target, id, known, record)
}

fn stage_with(
    ways: &Ways,
    source: &Path,
    target: &Path,
    id: &str,
    known: &[&Staged],
    record: impl FnOnce(&Planned) -> Result<(), StageError>,
) -> Result<Staged, StageError> {
    let id = vendor::session_id(id).ok_or(StageError::Find(FindError::None))?;
    let survey = survey(source, &id)?;
    plain_dir(target)?;
    record(&plan_of(&survey, target)?)?;
    let Survey { folder, folder_path, files } = survey;
    let mut staged = Staged { folder: folder.clone(), files: Vec::new(), dirs: Vec::new() };
    let result = (|| -> Result<(), StageError> {
        // The transcript comes first, and is always copied.
        for (i, rel) in files.iter().enumerate() {
            let side = i > 0;
            let text = rel_text(rel)?;
            let (dirs, name) = target_parts(&folder, rel)?;
            let dst_dir = make_dirs(target, &dirs, &mut staged.dirs)?;
            let dst = dst_dir.join(name);
            let src = folder_path.join(rel);
            let read_err = |e: std::io::Error| StageError::Io(format!("{}: {e}", display(&src)));
            match link_at(&dst).map_err(|e| StageError::Io(e.to_string()))? {
                Some(true) => return Err(StageError::Link(display(&dst))),
                Some(false) => {
                    // There already: the very file a known staging linked, or a copy of its bytes.
                    let (input, _, src_id) = open_source(&src, &folder, &text, known)?;
                    let linked = open_itself(&dst).is_some_and(|(_, got)| got == src_id).then_some(src_id);
                    let there = if linked.is_none() { Some(hash_plain(&dst)?) } else { None };
                    let (sha256, bytes) = hash_counted(input).map_err(read_err)?;
                    if there.is_some_and(|h| h != sha256) {
                        return Err(StageError::Conflict(display(&dst)));
                    }
                    staged.files.push(StagedFile { rel: text, sha256, bytes, created: false, linked });
                }
                None => {
                    let (input, len, src_id) = open_source(&src, &folder, &text, known)?;
                    if side && link_new(ways, &src, src_id, &dst)? {
                        // Hashed through the handle that was checked; a failure takes the name back.
                        match hash_counted(input) {
                            Ok((sha256, bytes)) => staged.files.push(StagedFile {
                                rel: text,
                                sha256,
                                bytes,
                                created: true,
                                linked: Some(src_id),
                            }),
                            Err(e) => {
                                let _ = std::fs::remove_file(&dst);
                                return Err(read_err(e));
                            }
                        }
                        continue;
                    }
                    ensure_room(ways, &dst_dir, len)?;
                    let (sha256, bytes) = copy_new(input, &src, &dst)?;
                    let file = StagedFile { rel: text.clone(), sha256, bytes, created: true, linked: None };
                    // Recorded before the check, so a writer's copy is removed with the rest.
                    staged.files.push(file.clone());
                    let (again, _, _) = open_source(&src, &folder, &text, known)?;
                    if hash_counted(again).map_err(read_err)?.0 != file.sha256 {
                        return Err(StageError::SourceBusy);
                    }
                }
            }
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

/// Whether `path` is a regular file with one name whose bytes hash to `sha256`.
fn same_bytes(path: &Path, sha256: &str) -> bool {
    hash_plain(path).is_ok_and(|h| h == sha256)
}

/// Whether `path` is still the file `id` a staging linked (whatever its count of names), with the
/// bytes it had then. Nothing of another file is read.
fn same_link(path: &Path, id: FileId, sha256: &str) -> bool {
    match open_itself(path) {
        Some((file, got)) if got == id => hash_counted(file).is_ok_and(|(h, _)| h == sha256),
        _ => false,
    }
}

/// Removes what a staging made in `target`: its names while their bytes are unchanged (a file the
/// CLI wrote to since is its own now and stays; a link's name goes, the source's file stays), then
/// its folders when they are empty.
pub fn unstage(target: &Path, staged: &Staged) -> UnstageReport {
    let mut report = UnstageReport::default();
    let base = vendor::projects_dir(target).join(&staged.folder);
    for f in staged.files.iter().filter(|f| f.created) {
        let path = f.rel.split('/').fold(base.clone(), |p, part| p.join(part));
        let unchanged = match f.linked {
            Some(id) => same_link(&path, id, &f.sha256),
            None => same_bytes(&path, &f.sha256),
        };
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
    remove_empty(target, &staged.dirs);
    report
}

/// Removes the folders `dirs` (below `target`, outermost first) that are empty and no link,
/// innermost first.
fn remove_empty(target: &Path, dirs: &[String]) {
    for dir in dirs.iter().rev() {
        let path = dir.split('/').fold(target.to_path_buf(), |p, part| p.join(part));
        if plain_dir(&path).is_ok() {
            let _ = std::fs::remove_dir(&path);
        }
    }
}

/// Removes what a staging that a run did not finish left in `target` (its [`Planned`]): each
/// planned name that is still a name of the source's file (a link) or holds the source's bytes (a
/// copy gets its name only once it is complete; one that differs from the source now may hold what
/// came after it, so it stays), the temporary files of a copy cut short beside them, and the
/// planned folders once empty. Without the source's folder (`source: None`: its account went)
/// nothing proves a file is the staging's, so only the temporary files and the empty folders go.
pub fn discard(source: Option<&Path>, target: &Path, planned: &Planned) -> UnstageReport {
    let mut report = UnstageReport::default();
    let base = vendor::projects_dir(target).join(&planned.folder);
    let origin = source.map(|s| vendor::projects_dir(s).join(&planned.folder));
    let under = |root: &Path, rel: &str| rel.split('/').fold(root.to_path_buf(), |p, part| p.join(part));
    let mut folders: Vec<PathBuf> = Vec::new();
    for rel in &planned.files {
        let path = under(&base, rel);
        if let Some(parent) = path.parent().filter(|p| !folders.iter().any(|f| f == p)) {
            folders.push(parent.to_path_buf());
        }
        if !matches!(link_at(&path), Ok(Some(_))) {
            continue;
        }
        let ours = origin
            .as_ref()
            .map(|o| under(o, rel))
            .is_some_and(|src| same_file(&src, &path) || hash_plain(&src).ok().is_some_and(|h| same_bytes(&path, &h)));
        if ours && std::fs::remove_file(&path).is_ok() {
            report.removed += 1;
        } else {
            report.kept.push(rel.clone());
        }
    }
    for folder in folders {
        if plain_dir(&folder).is_err() {
            continue;
        }
        let Ok(read) = std::fs::read_dir(&folder) else { continue };
        for entry in read.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            let temporary = name.starts_with(TEMP_PREFIX) && name.ends_with(".tmp");
            if temporary && plain_file(&path).is_ok() && std::fs::remove_file(&path).is_ok() {
                report.removed += 1;
            }
        }
    }
    remove_empty(target, &planned.dirs);
    report
}

/// Whether the copy `staged` made for conversation `id` is still the one in `target`, and the
/// source (while its account has a folder) still has the same transcript: the first launch can use
/// it as it is. A source without the transcript any more changed nothing.
pub fn still_staged(source: Option<&Path>, target: &Path, staged: &Staged, id: &str) -> bool {
    let Some(copy) = staged.transcript(id) else { return false };
    let path = vendor::projects_dir(target).join(&staged.folder).join(&copy.rel);
    let here = same_bytes(&path, &copy.sha256);
    let there = source.and_then(|s| find_transcript(s, id).ok()).is_none_or(|src| same_bytes(&src, &copy.sha256));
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

    /// Which file a name is, and how many names it has.
    fn identity(path: &Path) -> (FileId, u64) {
        match platform::open_file_as_itself(path).unwrap() {
            OpenedAsItself::File { id, names, .. } => (id, names),
            other => panic!("{other:?}"),
        }
    }

    fn side(config: &Path) -> [PathBuf; 2] {
        let own = config.join("projects").join("C--proj").join(ID);
        [own.join("subagents").join("agent-1.jsonl"), own.join("tool-results").join("r").join("out.txt")]
    }

    fn no_link(_: &Path, _: &Path) -> std::io::Result<()> {
        Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "no links on this volume"))
    }

    fn all_room(_: &Path) -> std::io::Result<u64> {
        Ok(u64::MAX)
    }

    #[test]
    fn the_transcript_is_copied_its_side_files_linked_and_nothing_else_touched() {
        let w = world();
        let folder = conversation(&w.a);
        // The account's own files beside it are never read or copied.
        write(&w.a.join(".credentials.json"), "canary");
        write(&w.a.join("settings.json"), "{}");
        write(&folder.join("11111111-2222-4333-8444-555555555555.jsonl"), "another conversation");
        let transcript = folder.join(format!("{ID}.jsonl"));
        let before = hash_file(&transcript).unwrap();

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
        // The transcript is a copy of its own; each side file is the source's file under a second
        // name.
        let copy = w.b.join("projects").join("C--proj").join(format!("{ID}.jsonl"));
        assert_eq!(staged.transcript(ID).unwrap().linked, None);
        assert_ne!(identity(&copy).0, identity(&transcript).0);
        for (there, here) in side(&w.a).iter().zip(side(&w.b).iter()) {
            assert_eq!(identity(here), (identity(there).0, 2));
        }
        assert!(staged.files.iter().filter(|f| f.rel != format!("{ID}.jsonl")).all(|f| f.linked.is_some()));
        assert_eq!(hash_file(&transcript).unwrap(), before, "the source is unchanged");
        assert_eq!(staged.transcript(ID).unwrap().sha256, before);
        assert!(still_staged(Some(&w.a), &w.b, &staged, ID));

        // Again, not knowing the first: the source's side files have two names now, refused.
        let err = stage(&w.a, &w.b, ID).unwrap_err();
        assert!(matches!(err, StageError::HardLink(_)), "{err}");
        assert_eq!(tree(&w.b).len(), 3, "and what the first one made stays");
        // Knowing it: the same bytes and the same files count as staged, not this one's to remove.
        let again = stage_recorded(&w.a, &w.b, ID, &[&staged], |_| Ok(())).unwrap();
        assert!(again.files.iter().all(|f| !f.created));
        assert_eq!(again.files.iter().filter(|f| f.linked.is_some()).count(), 2);
        assert_eq!(unstage(&w.b, &again).removed, 0);

        // Undo removes exactly the names the first one made, folders included; the source's files
        // have their one name again.
        let report = unstage(&w.b, &staged);
        assert_eq!((report.removed, report.kept.len()), (3, 0));
        assert!(tree(&w.b).is_empty());
        assert!(!w.b.join("projects").exists(), "the folders it made went too");
        for there in side(&w.a) {
            assert_eq!(identity(&there).1, 1);
        }
        assert!(w.a.join(".credentials.json").is_file());
    }

    /// A side file written to since it was linked (on either side) is the CLI's now: its name
    /// stays.
    #[test]
    fn a_linked_file_written_to_since_stays() {
        let w = world();
        conversation(&w.a);
        let staged = stage(&w.a, &w.b, ID).unwrap();
        let [agent, _] = side(&w.a);
        std::fs::OpenOptions::new().append(true).open(&agent).unwrap().write_all(b"{}\n").unwrap();
        let report = unstage(&w.b, &staged);
        assert_eq!(report.removed, 2);
        assert_eq!(report.kept, vec![format!("{ID}/subagents/agent-1.jsonl")]);
        assert_eq!(std::fs::read_to_string(&side(&w.b)[0]).unwrap(), "{}\n{}\n");
    }

    /// A move on from the target before anything was said there: the files the first one linked
    /// are taken as checked then, and nothing else with a second name is.
    #[test]
    fn a_move_on_from_the_target_takes_the_links_it_made() {
        let w = world();
        conversation(&w.a);
        let c = w.a.parent().unwrap().parent().unwrap().join("c").join("claude");
        std::fs::create_dir_all(&c).unwrap();
        let first = stage(&w.a, &w.b, ID).unwrap();
        assert!(matches!(stage(&w.b, &c, ID).unwrap_err(), StageError::HardLink(_)));
        assert!(tree(&c).is_empty());
        // Another staging's record names other files: still refused.
        let mut other = first.clone();
        other.folder = "D--other".into();
        assert!(matches!(stage_recorded(&w.b, &c, ID, &[&other], |_| Ok(())).unwrap_err(), StageError::HardLink(_)));
        let second = stage_recorded(&w.b, &c, ID, &[&first], |_| Ok(())).unwrap();
        for (there, here) in side(&w.a).iter().zip(side(&c).iter()) {
            assert_eq!(identity(here), (identity(there).0, 3), "one file under three names");
        }
        assert_eq!(unstage(&c, &second).removed, 3);
        assert_eq!(unstage(&w.b, &first).removed, 3);
        assert!(side(&w.a).iter().all(|f| identity(f).1 == 1));
    }

    /// Where no hard link can be made, the side files are copied as the transcript is.
    #[test]
    fn where_no_link_can_be_made_the_side_files_are_copied() {
        let w = world();
        conversation(&w.a);
        let ways = Ways { link: no_link, room: all_room };
        let staged = stage_with(&ways, &w.a, &w.b, ID, &[], |_| Ok(())).unwrap();
        assert!(staged.files.iter().all(|f| f.created && f.linked.is_none()));
        for (there, here) in side(&w.a).iter().zip(side(&w.b).iter()) {
            assert_ne!(identity(here).0, identity(there).0);
            assert_eq!((identity(here).1, identity(there).1), (1, 1));
            assert_eq!(std::fs::read(here).unwrap(), std::fs::read(there).unwrap());
        }
        assert_eq!(unstage(&w.b, &staged).removed, 3);
        assert!(tree(&w.b).is_empty());
    }

    /// A copy leaves [`KEEP_FREE`] on the disk, or nothing is written; a link takes no room.
    #[test]
    fn a_copy_leaves_room_on_the_disk() {
        let w = world();
        conversation(&w.a);
        let tight = Ways { link: |from, to| std::fs::hard_link(from, to), room: |_| Ok(KEEP_FREE) };
        let err = stage_with(&tight, &w.a, &w.b, ID, &[], |_| Ok(())).unwrap_err();
        assert!(matches!(err, StageError::NoSpace(_)), "{err}");
        assert_eq!(err.code(), "stageFailed");
        assert!(tree(&w.b).is_empty(), "nothing was written");
        // Room for the transcript only: the side files are linked, so it is enough.
        let enough = Ways { link: |from, to| std::fs::hard_link(from, to), room: |_| Ok(KEEP_FREE + 1024) };
        let staged = stage_with(&enough, &w.a, &w.b, ID, &[], |_| Ok(())).unwrap();
        assert_eq!(staged.files.iter().filter(|f| f.linked.is_some()).count(), 2);
        unstage(&w.b, &staged);
        // Without links each side file needs room of its own: here only the transcript has it.
        let copies =
            Ways { link: no_link, room: |dir| Ok(if dir.ends_with("C--proj") { KEEP_FREE + 1024 } else { KEEP_FREE }) };
        assert!(matches!(stage_with(&copies, &w.a, &w.b, ID, &[], |_| Ok(())).unwrap_err(), StageError::NoSpace(_)));
        assert!(tree(&w.b).is_empty(), "the transcript's copy went again");
    }

    /// A name that reaches another file than the one checked is taken back, never kept.
    #[test]
    fn a_link_that_reaches_another_file_is_refused() {
        let w = world();
        conversation(&w.a);
        let swapped = Ways { link: |_, to| std::fs::write(to, "another file"), room: all_room };
        let err = stage_with(&swapped, &w.a, &w.b, ID, &[], |_| Ok(())).unwrap_err();
        assert!(matches!(err, StageError::Io(ref m) if m.contains("changed while it was linked")), "{err}");
        assert!(tree(&w.b).is_empty());
    }

    #[test]
    fn a_file_the_cli_changed_since_stays_and_a_conflict_refuses() {
        let w = world();
        conversation(&w.a);
        let staged = stage(&w.a, &w.b, ID).unwrap();
        let copy = w.b.join("projects").join("C--proj").join(format!("{ID}.jsonl"));
        std::fs::write(&copy, "the CLI wrote here").unwrap();
        assert!(!still_staged(Some(&w.a), &w.b, &staged, ID));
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

    /// A hard link has no reparse attribute, yet its bytes are another file's: one to the
    /// account's credentials under a conversation's folder is never read or copied (hard
    /// constraint 2).
    #[test]
    fn a_hard_link_anywhere_refuses_the_copy() {
        let w = world();
        let folder = conversation(&w.a);
        write(&w.a.join(".credentials.json"), "canary");
        let note = folder.join(ID).join("tool-results").join("note.txt");
        std::fs::hard_link(w.a.join(".credentials.json"), &note).unwrap();
        let err = stage(&w.a, &w.b, ID).unwrap_err();
        assert!(matches!(err, StageError::HardLink(_)), "{err}");
        assert_eq!(err.code(), "stageFailed");
        assert!(tree(&w.b).is_empty(), "nothing was written");
        assert!(hash_file(&note).is_err(), "nor read");
        std::fs::remove_file(&note).unwrap();
        // The transcript itself, too.
        let transcript = folder.join(format!("{ID}.jsonl"));
        let other = folder.join("elsewhere.txt");
        std::fs::hard_link(&transcript, &other).unwrap();
        assert!(matches!(stage(&w.a, &w.b, ID).unwrap_err(), StageError::HardLink(_)));
        std::fs::remove_file(&other).unwrap();
        // A copy in the target that became a second name of something is no copy any more.
        let staged = stage(&w.a, &w.b, ID).unwrap();
        let copy = w.b.join("projects").join("C--proj").join(format!("{ID}.jsonl"));
        std::fs::hard_link(&copy, w.b.join("held.jsonl")).unwrap();
        assert!(!still_staged(Some(&w.a), &w.b, &staged, ID));
        assert_eq!(unstage(&w.b, &staged).kept, vec![format!("{ID}.jsonl")], "it is not removed blind");
    }

    /// A run that died during the copy: what its plan named is found and removed again, the
    /// source and what was there before stay.
    #[test]
    fn what_a_copy_cut_short_left_is_discarded() {
        let w = world();
        let folder = conversation(&w.a);
        // An earlier copy of this conversation's subagent file is there already: not this plan's.
        write(&w.b.join("projects").join("C--proj").join("keep.txt"), "the target's own");
        let mut planned = None;
        let staged = stage_recorded(&w.a, &w.b, ID, &[], |p| {
            planned = Some(p.clone());
            Ok(())
        })
        .unwrap();
        let planned = planned.unwrap();
        assert_eq!(planned.folder, "C--proj");
        assert_eq!(
            planned.files,
            vec![
                format!("{ID}.jsonl"),
                format!("{ID}/subagents/agent-1.jsonl"),
                format!("{ID}/tool-results/r/out.txt")
            ]
        );
        assert!(!planned.dirs.contains(&"projects/C--proj".to_string()), "it was there");
        assert!(planned.dirs.contains(&format!("projects/C--proj/{ID}/tool-results/r")));
        // As the run left it: the files, one temporary file of the next copy, and no record of
        // what the staging made.
        drop(staged);
        let tmp = w.b.join("projects").join("C--proj").join(ID).join("subagents").join(".monolith-stage-7-3.tmp");
        std::fs::write(&tmp, "half a copy").unwrap();
        let report = discard(Some(&w.a), &w.b, &planned);
        assert_eq!((report.removed, report.kept.len()), (4, 0));
        assert_eq!(tree(&w.b), vec!["projects/C--proj/keep.txt".to_string()]);
        assert!(folder.join(format!("{ID}.jsonl")).is_file(), "the source stays");
        // A planned file that differs from the source now stays (it may hold what came after).
        let again = stage(&w.a, &w.b, ID).unwrap();
        let copy = w.b.join("projects").join("C--proj").join(format!("{ID}.jsonl"));
        std::fs::write(&copy, "the CLI wrote here").unwrap();
        let report = discard(Some(&w.a), &w.b, &planned);
        assert_eq!(report.kept, vec![format!("{ID}.jsonl")]);
        assert!(copy.is_file());
        // Without the source's folder nothing proves a file is a copy.
        std::fs::remove_file(&copy).unwrap();
        unstage(&w.b, &again);
        let staged = stage(&w.a, &w.b, ID).unwrap();
        assert_eq!(discard(None, &w.b, &planned).kept.len(), 3);
        unstage(&w.b, &staged);
        // A refused record writes nothing.
        let err = stage_recorded(&w.a, &w.b, ID, &[], |_| Err(StageError::Io("no record".into()))).unwrap_err();
        assert_eq!(err, StageError::Io("no record".into()));
        assert_eq!(tree(&w.b), vec!["projects/C--proj/keep.txt".to_string()]);
    }

    /// A source account whose folder went changes nothing of a copy that is intact.
    #[test]
    fn a_copy_without_its_source_is_still_staged() {
        let w = world();
        conversation(&w.a);
        let staged = stage(&w.a, &w.b, ID).unwrap();
        std::fs::remove_dir_all(&w.a).unwrap();
        assert!(still_staged(None, &w.b, &staged, ID));
        assert!(still_staged(Some(&w.a), &w.b, &staged, ID));
        std::fs::remove_file(w.b.join("projects").join("C--proj").join(format!("{ID}.jsonl"))).unwrap();
        assert!(!still_staged(None, &w.b, &staged, ID));
    }

    #[test]
    fn a_protected_name_anywhere_refuses_and_any_depth_or_count_comes_along() {
        let w = world();
        let folder = conversation(&w.a);
        let deep = ["a", "b", "c", "d", "e", "f", "g", "h"]
            .iter()
            .fold(folder.join(ID).join("tool-results"), |p, n| p.join(n));
        write(&deep.join(".credentials.json"), "canary");
        let err = stage(&w.a, &w.b, ID).unwrap_err();
        assert!(matches!(err, StageError::Protected(_)), "{err}");
        assert!(tree(&w.b).is_empty(), "nothing was written");
        std::fs::remove_file(deep.join(".credentials.json")).unwrap();

        // No depth and no count is capped.
        write(&deep.join("deep.txt"), "x");
        for n in 0..300 {
            write(
                &folder.join(ID).join("subagents").join(format!("agent-w{n}.jsonl")),
                "{}
",
            );
        }
        let staged = stage(&w.a, &w.b, ID).unwrap();
        assert!(staged.files.iter().any(|f| f.rel == format!("{ID}/tool-results/a/b/c/d/e/f/g/h/deep.txt")));
        assert_eq!(staged.files.len(), 1 + 1 + 1 + 300 + 1, "the transcript, agent-1, out.txt, 300 agents, deep.txt");
        assert_eq!(unstage(&w.b, &staged).removed, staged.files.len());
        assert!(tree(&w.b).is_empty());
    }

    /// A workflow's agents keep their transcripts a run's folder down in `subagents\`.
    #[test]
    fn a_workflows_agents_come_along() {
        let w = world();
        let folder = conversation(&w.a);
        let run = folder.join(ID).join("subagents").join("workflows").join("wf_07f82ecf-159");
        write(&run.join("agent-a1b2c3d4e5f60718.jsonl"), "{}\n");
        write(&run.join("agent-a1b2c3d4e5f60718.meta.json"), "{}");
        stage(&w.a, &w.b, ID).unwrap();
        let copied = tree(&w.b);
        for name in ["agent-a1b2c3d4e5f60718.jsonl", "agent-a1b2c3d4e5f60718.meta.json"] {
            let rel = format!("projects/C--proj/{ID}/subagents/workflows/wf_07f82ecf-159/{name}");
            assert!(copied.contains(&rel), "{rel} in {copied:?}");
        }
    }

    #[test]
    fn a_junction_anywhere_refuses_the_copy() {
        let w = world();
        let folder = conversation(&w.a);
        let outside = w.a.parent().unwrap().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.txt"), "canary").unwrap();
        let link = folder.join(ID).join("subagents").join("linked");
        crate::test_fixtures::link_dir(&outside, &link);
        let err = stage(&w.a, &w.b, ID).unwrap_err();
        assert!(matches!(err, StageError::Link(_)), "{err}");
        assert!(tree(&w.b).is_empty());
        // A junction in the target's own folders refuses too.
        crate::test_fixtures::unlink_dir(&link);
        std::fs::create_dir_all(w.b.join("projects")).unwrap();
        crate::test_fixtures::link_dir(&outside, &w.b.join("projects").join("C--proj"));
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
        // A 50 MB transcript in under a second.
        assert!(took < std::time::Duration::from_secs(1), "{took:?}");
    }
}
