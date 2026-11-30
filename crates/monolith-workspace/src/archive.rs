//! Archive operations, each on the user's own action: extracting entries into a folder of a
//! root, adding files and folders to an archive, compressing them into a new one, and Undo.
//! Every file goes through the write path's checks (`write.rs`: held chains, no link followed,
//! protected and view-only names refused, the deny list), every source through the guard.
//!
//! - **Extraction** walks the archive twice: once to plan (where each entry goes, which files
//!   it would replace, which entries unpack to far more than they take up), once to write.
//!   Each name is made safe by [`monolith_archive::safe_relative`] or left out (a zip slip, a
//!   device name, an alternate stream); links, special files, entries that need a password not
//!   read here and protected names are left out too, and named in the result. Files are written
//!   to temp files beside their targets first, under caps on each file and on the total counted
//!   on the bytes written; only when all are written do they take their names, so Stop or a
//!   failure leaves nothing behind. Folders merge: an entry goes into a folder that is there
//!   already. A replaced file goes to the Recycle Bin first; one the window holds with unsaved
//!   edits is never replaced (its entry is left out); on a volume without a Recycle Bin, or
//!   where a folder has the name, the new file is kept beside it under the next free name.
//! - **Adding** writes the archive again beside itself (the old entries copied unchanged, see
//!   `monolith-archive`) and puts the new one in its place with `ReplaceFileW`, after checking
//!   the archive is still the version it read. Zip, tar and 7z take entries (a 7z's blocks are
//!   copied packed); compressed tars are written again whole (the plan says how large); signed
//!   packages never.
//! - **Changes inside an archive** (moves, renames, deletes, new folders; `archive_edit.rs` plans
//!   a batch of them) write it again the same way, its entries copied packed under their new
//!   names; a move onto files of the same name asks first, folders merge.
//! - **Passwords**: a 7z's AES and a zip's ZipCrypto or WinZip AES open with the password the
//!   user typed in the window ([`Workspace::archive_unlock`] checks it first). It is kept in
//!   memory per archive, never written or logged, until [`Workspace::archive_lock`] (its tab
//!   closed) or its project goes; previews, extraction, adding and changes use it. Without it an
//!   encrypted header, an extraction of encrypted entries or an add to an encrypted archive is
//!   `Encrypted`; an add keeps the archive encrypted with the same password. A new archive can
//!   get a password ([`Workspace::archive_create`]; zip: AES-256, 7z: AES-256 and its names), and
//!   an archive's password is set, changed or removed by writing it again with every entry
//!   unpacked and packed again ([`Workspace::archive_password`]); the passwords for that come with
//!   the call and are dropped (wiped) when it ends, the new one kept like a typed one.
//! - **Compressing** takes the chosen files and folders as they are on disk, what `.gitignore`
//!   ignores, `.git` and `node_modules` too (adding to an archive takes them the same way). Only
//!   links (never entered; named in the result), protected names, what the deny list refuses and
//!   the save path's temp files stay out; a file that is gone or held by another program by the
//!   time it is packed is left out and named. The new archive goes beside them under the next
//!   free name.
//! - **Undo** keeps, per operation, what it created and the old bytes of what it replaced (up to
//!   [`UNDO_KEEP`] in memory): created files go to the Recycle Bin, replaced files are written
//!   back, but only where they are still what the operation left (another change is kept). An
//!   archive whose password changed comes back with its old one: the password kept for it is
//!   forgotten, so it is asked for again.
//!
//! Nothing here logs a path or a name.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::File;
use std::io::{Read, Seek, Write};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use monolith_archive::{ArchiveError, Kind, Lock, safe_relative, unique_name};
use monolith_core::RootId;
use monolith_core::archive::{
    ArchiveDone, ArchiveEdit, ArchiveEvent, ArchivePlan, ArchiveRun, Clash, CreateFormat, SkipReason, Skipped,
    UndoDone, UndoKind,
};
use monolith_core::preview::{ArchiveFormat, ArchiveWrite};
use monolith_core::workspace::{FileVersion, FsErrorCode};
/// A password the user typed, as the operations take it.
pub use monolith_preview::archive::Secret;
use monolith_preview::archive::{self as reader, Item, ItemKind, Visitor, Want};

use crate::roots::Root;
use crate::walk::{Found, Walk};
use crate::write::{self, Chain, hold_chain};
use crate::{FsResult, Workspace, guard, paths, version_tag, win, win_write as ww};

/// Entries one extraction looks at.
pub const EXTRACT_ENTRIES: usize = 50_000;
/// One extracted file, and all of them, counted on the bytes written.
pub const EXTRACT_FILE: u64 = 4 << 30;
pub const EXTRACT_TOTAL: u64 = 16 << 30;
/// Bytes of an unpacked tar stream an extraction walks.
const EXTRACT_STREAM: u64 = 64 << 30;
/// Files one add or compress takes.
pub const PACK_FILES: usize = 100_000;
/// Old bytes one operation keeps in memory for its Undo.
pub const UNDO_KEEP: u64 = 64 << 20;
/// Operations whose Undo is kept.
const UNDO_OPS: usize = 8;
/// Names a plan or a result lists.
const LISTED: usize = 50;
/// "Unpacks to far more than it takes up" (as the listing marks it).
const RATIO: u64 = 200;
const RATIO_MIN: u64 = 10 << 20;
/// Progress events at most this often.
const TICK: Duration = Duration::from_millis(80);
const CHUNK: usize = 256 << 10;

/// What an operation tells as it runs.
pub type Events<'a> = &'a (dyn Fn(ArchiveEvent) + Sync);

/// An extraction.
pub struct ExtractRequest<'a> {
    /// The archive, a file of the root the call names.
    pub archive: &'a str,
    /// Entries by their place in the listing; empty: all of them.
    pub entries: &'a [u32],
    /// The archive folder the entries are taken from: that part of their names is left off.
    pub strip: &'a str,
    /// The root (of the same scope) and the folder in it the entries go into.
    pub to: &'a RootId,
    pub into: &'a str,
    /// `into`'s last folder gets the next free name when it is taken (Extract all).
    pub fresh: bool,
    pub clash: Clash,
    /// Entries that unpack to far more than they take up are written too.
    pub large: bool,
    /// Files of `to` open in the window with unsaved edits: never replaced.
    pub keep: &'a [String],
}

/// An add to an archive.
pub struct AddRequest<'a> {
    pub archive: &'a str,
    /// The root (of the same scope) the files and folders are in, and their paths.
    pub from: &'a RootId,
    pub sources: &'a [String],
    /// The folder inside the archive they go into ("" for its top).
    pub into: &'a str,
    pub clash: Clash,
}

/// What Undo takes back.
enum Record {
    /// Files and folders an extraction or a compress created, and files it replaced.
    Files { root: RootId, created: Vec<(String, String)>, folders: Vec<String>, replaced: Vec<Replaced> },
    /// An archive written again; `relock`: its password changed.
    Archive { root: RootId, path: String, old: Option<Vec<u8>>, tag: String, relock: bool },
}

struct Replaced {
    path: String,
    /// The old bytes, when they fit in [`UNDO_KEEP`] (else the old file is in the Recycle Bin).
    old: Option<Vec<u8>>,
    /// The version the operation left.
    tag: String,
}

/// Running operations and their Undo, and the passwords of encrypted archives.
#[derive(Default)]
pub struct Ops {
    next: AtomicU32,
    running: Mutex<HashMap<u32, Arc<AtomicBool>>>,
    undos: Mutex<VecDeque<(u32, Record)>>,
    /// By the archive's root and folded path; in memory only (see the module docs).
    secrets: Mutex<HashMap<(RootId, String), Secret>>,
}

impl Ops {
    fn secrets(&self) -> std::sync::MutexGuard<'_, HashMap<(RootId, String), Secret>> {
        self.secrets.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The passwords of archives of these roots go (their project went).
    pub(crate) fn forget(&self, roots: &[RootId]) {
        self.secrets().retain(|(root, _), _| !roots.contains(root));
    }

    fn keep(&self, op: u32, record: Record) {
        let mut u = self.undos.lock().unwrap_or_else(PoisonError::into_inner);
        u.push_back((op, record));
        while u.len() > UNDO_OPS {
            u.pop_front();
        }
    }

    fn take(&self, op: u32) -> Option<Record> {
        let mut u = self.undos.lock().unwrap_or_else(PoisonError::into_inner);
        let at = u.iter().position(|(id, _)| *id == op)?;
        u.remove(at).map(|(_, r)| r)
    }
}

/// Throttled progress.
struct Ticker<'a> {
    on: Events<'a>,
    last: Instant,
    total: u32,
    total_bytes: u64,
}

impl Ticker<'_> {
    fn tell(&mut self, done: u32, bytes: u64, name: &str, force: bool) {
        if !force && self.last.elapsed() < TICK {
            return;
        }
        self.last = Instant::now();
        (self.on)(ArchiveEvent::Progress {
            done,
            total: self.total,
            bytes,
            total_bytes: self.total_bytes,
            name: name.to_string(),
        });
    }
}

fn stopped(stop: &AtomicBool) -> FsResult<()> {
    if stop.load(Ordering::Relaxed) { Err(FsErrorCode::Stopped) } else { Ok(()) }
}

fn archive_code(e: ArchiveError) -> FsErrorCode {
    match e {
        ArchiveError::Io(e) => guard::io_code(&e),
        ArchiveError::Damaged => FsErrorCode::Damaged,
        ArchiveError::TooLarge => FsErrorCode::TooLarge,
        ArchiveError::Unsupported => FsErrorCode::Unsupported,
        ArchiveError::Changed => FsErrorCode::Conflict,
        ArchiveError::Stopped => FsErrorCode::Stopped,
        ArchiveError::Encrypted => FsErrorCode::Encrypted,
    }
}

fn join(dir: &str, name: &str) -> String {
    match (dir.is_empty(), name.is_empty()) {
        (true, _) => name.to_string(),
        (_, true) => dir.to_string(),
        _ => format!("{dir}/{name}"),
    }
}

fn parent_of(rel: &str) -> &str {
    rel.rsplit_once('/').map_or("", |(p, _)| p)
}

fn name_of(rel: &str) -> &str {
    rel.rsplit_once('/').map_or(rel, |(_, n)| n)
}

/// The paths among `rels` no other one is inside.
fn topmost(rels: &[String]) -> Vec<String> {
    let mut sorted: Vec<&String> = rels.iter().collect();
    sorted.sort_by_key(|r| r.len());
    let mut out: Vec<String> = Vec::new();
    for r in sorted {
        let folded = paths::fold(r);
        if !out.iter().any(|o| {
            let f = paths::fold(o);
            folded == f || folded.starts_with(&format!("{f}/"))
        }) {
            out.push(r.clone());
        }
    }
    out
}

fn push_skip(list: &mut Vec<Skipped>, count: &mut u32, path: &str, why: SkipReason) {
    *count += 1;
    if list.len() < LISTED {
        list.push(Skipped { path: path.to_string(), why });
    }
}

/// The shown form of a stored name (control characters escaped, `/` separators).
fn shown(name: &str) -> String {
    monolith_preview::text::visible(&name.replace('\\', "/"))
}

/// An entry an extraction writes.
#[derive(Clone)]
struct Target {
    /// Its path in the target root.
    rel: String,
    size: u64,
    taken: bool,
}

/// The first walk: where each wanted entry goes.
struct Planner<'a> {
    rules: &'a crate::deny::DenyRules,
    wanted: Option<HashSet<u32>>,
    strip: String,
    into: String,
    large: bool,
    files: HashMap<u32, Target>,
    folders: Vec<String>,
    large_names: Vec<String>,
    skipped: Vec<Skipped>,
    skipped_count: u32,
    /// Files that need a password none was given for.
    locked: u32,
    /// The first targets left out as protected: those that are there are kept.
    guarded: Vec<String>,
    stop: &'a AtomicBool,
}

impl Planner<'_> {
    /// The target path of a stored name, or why there is none.
    fn place(&self, name: &str) -> Result<String, SkipReason> {
        let rel = self.target(name)?;
        if self.protected(name, &rel) {
            return Err(SkipReason::Protected);
        }
        Ok(rel)
    }

    /// Where a stored name goes, protected or not.
    fn target(&self, name: &str) -> Result<String, SkipReason> {
        let safe = safe_relative(name).ok_or(SkipReason::UnsafePath)?;
        let rest = if self.strip.is_empty() {
            safe.as_str()
        } else {
            match safe.strip_prefix(self.strip.as_str()) {
                Some(r) if r.starts_with('/') => &r[1..],
                Some("") => "",
                _ => safe.as_str(),
            }
        };
        if rest.is_empty() {
            return Err(SkipReason::UnsafePath);
        }
        Ok(join(&self.into, rest))
    }

    /// A protected or view-only name, or a path the guard refuses: never written.
    fn protected(&self, name: &str, rel: &str) -> bool {
        let parts: Vec<&str> = rel.split('/').collect();
        self.rules.is_protected_entry(name)
            || parts.iter().any(|p| self.rules.is_protected_name(p))
            || write::is_view_only(&parts)
            || guard::check_relative(rel).is_err()
    }
}

impl Visitor for Planner<'_> {
    fn wants(&mut self, item: &Item<'_>) -> Want {
        if self.stop.load(Ordering::Relaxed) {
            return Want::Stop;
        }
        if self.wanted.as_ref().is_some_and(|w| !w.contains(&item.index)) {
            return Want::Skip;
        }
        let seen = shown(item.name);
        let why = match item.kind {
            ItemKind::Link | ItemKind::Other => Some(SkipReason::Link),
            ItemKind::Dir => {
                if let Ok(rel) = self.place(item.name.trim_end_matches(['/', '\\'])) {
                    self.folders.push(rel);
                }
                return Want::Skip;
            }
            ItemKind::File if item.locked => {
                self.locked += 1;
                return Want::Skip;
            }
            ItemKind::File if item.encrypted && !item.readable => Some(SkipReason::Encrypted),
            ItemKind::File if !item.readable => Some(SkipReason::Unsupported),
            ItemKind::File => None,
        };
        if let Some(why) = why {
            push_skip(&mut self.skipped, &mut self.skipped_count, &seen, why);
            return Want::Skip;
        }
        let rel = match self.target(item.name) {
            Ok(rel) if self.protected(item.name, &rel) => {
                push_skip(&mut self.skipped, &mut self.skipped_count, &seen, SkipReason::Protected);
                if self.guarded.len() < LISTED {
                    self.guarded.push(rel);
                }
                return Want::Skip;
            }
            Ok(rel) => rel,
            Err(why) => {
                push_skip(&mut self.skipped, &mut self.skipped_count, &seen, why);
                return Want::Skip;
            }
        };
        if item.packed > 0 && item.size > RATIO_MIN && item.size / item.packed > RATIO {
            if self.large_names.len() < LISTED {
                self.large_names.push(seen.clone());
            }
            if !self.large {
                push_skip(&mut self.skipped, &mut self.skipped_count, &seen, SkipReason::Large);
                return Want::Skip;
            }
        }
        self.files.insert(item.index, Target { rel, size: item.size, taken: false });
        Want::Skip
    }

    fn take(&mut self, _: &Item<'_>, _: &mut dyn Read) -> monolith_preview::Result<()> {
        Ok(())
    }
}

/// A file written to its temp name, waiting for its own.
struct Written {
    tmp: String,
    rel: String,
    taken: bool,
}

/// The second walk: each planned entry into a temp file beside its target.
struct Extractor<'a> {
    ws: &'a Workspace,
    root: Arc<Root>,
    siblings: Vec<Arc<Root>>,
    to: &'a RootId,
    targets: &'a HashMap<u32, Target>,
    /// Folders known to be there, and those made here.
    known: HashSet<String>,
    made: Vec<String>,
    chain: Option<(String, Chain)>,
    /// The folder the entries go into: progress names the files below it.
    into: String,
    written: Vec<Written>,
    total: u64,
    done: u32,
    ticker: Ticker<'a>,
    stop: &'a AtomicBool,
    failed: Option<FsErrorCode>,
}

impl Extractor<'_> {
    /// The folder `rel` and those above it, made where they are missing.
    fn ensure(&mut self, rel: &str) -> FsResult<()> {
        if rel.is_empty() || self.known.contains(&paths::fold(rel)) {
            return Ok(());
        }
        self.ensure(parent_of(rel))?;
        match self.ws.create(self.to, rel, true) {
            Ok(()) => self.made.push(rel.to_string()),
            Err(FsErrorCode::Exists) => {}
            Err(code) => return Err(code),
        }
        self.known.insert(paths::fold(rel));
        Ok(())
    }

    fn chain(&mut self, dir: &str) -> FsResult<&Chain> {
        if self.chain.as_ref().is_none_or(|(d, _)| d != dir) {
            self.chain = None;
            let parts: Vec<&str> = if dir.is_empty() { Vec::new() } else { dir.split('/').collect() };
            let chain = hold_chain(&self.root, &parts).map_err(FsErrorCode::from)?;
            self.chain = Some((dir.to_string(), chain));
        }
        match &self.chain {
            Some((_, c)) => Ok(c),
            None => Err(FsErrorCode::Unavailable),
        }
    }

    fn write_one(&mut self, target: &Target, data: &mut dyn Read) -> FsResult<()> {
        let dir = parent_of(&target.rel).to_string();
        self.ensure(&dir)?;
        let rules = self.ws.rules();
        let name = name_of(&target.rel).to_string();
        let (root, siblings) = (Arc::clone(&self.root), self.siblings.clone());
        let chain = self.chain(&dir)?;
        write::check_place(&rules, &root, &siblings, &chain.child(&name))?;
        let tmp = chain.child(&write::temp_name(&name)?);
        let mut file = ww::create_new(&tmp).map_err(|e| guard::io_code(&e))?;
        let copied = self.copy(data, &mut file, &target.rel);
        drop(file);
        if let Err(code) = copied {
            let _ = ww::delete_file(&tmp);
            return Err(code);
        }
        self.written.push(Written { tmp, rel: target.rel.clone(), taken: target.taken });
        Ok(())
    }

    /// A target as progress names it: below the folder the entries go into.
    fn shown(&self, rel: &str) -> String {
        if self.into.is_empty() {
            return rel.to_string();
        }
        rel.strip_prefix(self.into.as_str()).and_then(|r| r.strip_prefix('/')).unwrap_or(rel).to_string()
    }

    fn copy(&mut self, data: &mut dyn Read, file: &mut File, rel: &str) -> FsResult<()> {
        let rel = self.shown(rel);
        let rel = rel.as_str();
        let mut buf = vec![0u8; CHUNK];
        let mut size = 0u64;
        loop {
            stopped(self.stop)?;
            let n = data.read(&mut buf).map_err(|_| FsErrorCode::Damaged)?;
            if n == 0 {
                break;
            }
            size += n as u64;
            self.total += n as u64;
            if size > EXTRACT_FILE || self.total > EXTRACT_TOTAL {
                return Err(FsErrorCode::TooLarge);
            }
            file.write_all(&buf[..n]).map_err(|e| guard::io_code(&e))?;
            self.ticker.tell(self.done, self.total, rel, false);
        }
        file.flush().map_err(|e| guard::io_code(&e))
    }
}

impl Visitor for Extractor<'_> {
    fn wants(&mut self, item: &Item<'_>) -> Want {
        if self.failed.is_some() || self.stop.load(Ordering::Relaxed) {
            return Want::Stop;
        }
        if self.targets.contains_key(&item.index) && item.readable { Want::Take } else { Want::Skip }
    }

    fn take(&mut self, item: &Item<'_>, data: &mut dyn Read) -> monolith_preview::Result<()> {
        let Some(target) = self.targets.get(&item.index).cloned() else { return Ok(()) };
        let shown = self.shown(&target.rel);
        self.ticker.tell(self.done, self.total, &shown, true);
        if let Err(code) = self.write_one(&target, data) {
            self.failed = Some(code);
            return Err(code);
        }
        self.done += 1;
        Ok(())
    }
}

/// The version tag of what is at `verbatim` now (not followed).
fn tag_at(verbatim: &str) -> Option<String> {
    let h = win::open_meta(verbatim, true).ok()?;
    let info = win::info(&h).ok()?;
    Some(version_tag(info.size, info.write_time))
}

impl Workspace {
    /// A new archive operation's id and stop flag.
    pub fn begin_archive_op(&self) -> (u32, Arc<AtomicBool>) {
        let op = self.archives.next.fetch_add(1, Ordering::Relaxed) + 1;
        let stop = Arc::new(AtomicBool::new(false));
        self.archives.running.lock().unwrap_or_else(PoisonError::into_inner).insert(op, Arc::clone(&stop));
        (op, stop)
    }

    /// The operation is over: its stop flag goes.
    pub fn end_archive_op(&self, op: u32) {
        self.archives.running.lock().unwrap_or_else(PoisonError::into_inner).remove(&op);
    }

    /// Stops a running operation (the user's Stop): what it wrote so far is removed.
    pub fn stop_archive_op(&self, op: u32) {
        if let Some(stop) = self.archives.running.lock().unwrap_or_else(PoisonError::into_inner).get(&op) {
            stop.store(true, Ordering::Relaxed);
        }
    }

    /// The writable folder root of `near`'s scope that holds `place` (an absolute path the user
    /// picked in the system's folder dialog), the deepest one, and the folder's path in it;
    /// `Outside` when none does.
    pub fn place_of(
        &self,
        near: &RootId,
        place: &std::path::Path,
    ) -> FsResult<(monolith_core::workspace::RootInfo, String)> {
        let (root, _) = self.find(near)?;
        let verbatim = paths::verbatim(place).ok_or(FsErrorCode::Outside)?;
        let comps = paths::comps(&verbatim);
        let list = self.roots.lock().map_err(|_| FsErrorCode::Unavailable)?;
        let found = list
            .iter()
            .filter(|r| r.scope == root.scope && !r.read_only && !r.is_file && r.contains(&comps))
            .max_by_key(|r| r.comps.len())
            .cloned()
            .ok_or(FsErrorCode::Outside)?;
        drop(list);
        Ok((found.info(), paths::relative_original(&verbatim, found.comps.len())))
    }

    /// The password kept for the archive `rel` of root `id`.
    pub(crate) fn archive_secret(&self, id: &RootId, rel: &str) -> Option<Secret> {
        self.archives.secrets().get(&(id.clone(), paths::fold(rel.trim_matches('/')))).cloned()
    }

    /// Checks a password the user typed against the archive `rel` of root `id` (a 7z's encrypted
    /// header, else its encrypted entry quickest to read): a right one is kept in memory for the
    /// archive until [`Workspace::archive_lock`]; false for a wrong one; `Unsupported` for an
    /// archive whose passwords are not read here.
    pub fn archive_unlock(&self, id: &RootId, rel: &str, password: String) -> FsResult<bool> {
        let secret = Secret::new(password);
        if secret.is_empty() {
            return Ok(false);
        }
        let (mut f, _, _, _) = self.open_archive(id, rel)?;
        let right = monolith_preview::guarded(|| reader::check_password(&mut f, &secret))?;
        if right {
            self.archives.secrets().insert((id.clone(), paths::fold(rel.trim_matches('/'))), secret);
            tracing::debug!(root = %id, "an archive was unlocked");
        }
        Ok(right)
    }

    /// Forgets the password of the archive `rel` of root `id` (its tab closed), and the previews
    /// of its entries kept in memory.
    pub fn archive_lock(&self, id: &RootId, rel: &str) {
        let gone = self.archives.secrets().remove(&(id.clone(), paths::fold(rel.trim_matches('/'))));
        if gone.is_some() {
            self.forget_entries(id, rel);
        }
    }

    /// The archive `rel` of root `id`, opened through the guard, and its name.
    fn open_archive(&self, id: &RootId, rel: &str) -> FsResult<(File, String, String, u64)> {
        let r = self.resolve(id, rel)?;
        if r.info.is_dir() {
            return Err(FsErrorCode::Invalid);
        }
        let name = r.parts.last().cloned().ok_or(FsErrorCode::Invalid)?;
        let tag = version_tag(r.info.size, r.info.write_time);
        let f = win::reopen_read(&r.handle).map_err(|e| guard::io_code(&e))?;
        Ok((f, name, tag, r.info.size))
    }

    /// Extracts entries of an archive into a folder (see the module docs). With
    /// [`Clash::Ask`], a taken name or an entry that needs a yes brings the plan back and
    /// nothing is written.
    pub fn archive_extract(
        &self,
        id: &RootId,
        req: &ExtractRequest<'_>,
        op: u32,
        stop: &AtomicBool,
        on: Events<'_>,
    ) -> FsResult<ArchiveRun> {
        let (from, _) = self.find(id)?;
        let (root, siblings) = self.find(req.to)?;
        if from.scope != root.scope {
            return Err(FsErrorCode::Invalid);
        }
        if root.read_only || root.is_file {
            return Err(FsErrorCode::Denied);
        }
        let rules = self.rules();
        let mut into = req.into.trim_matches('/').to_string();
        if !into.is_empty() {
            guard::check_relative(&into)?;
        }
        if req.fresh && !into.is_empty() {
            let parent = parent_of(&into).to_string();
            let wanted = name_of(&into).to_string();
            let fresh = unique_name(&wanted, |n| {
                let rel = join(&parent, n);
                !matches!(self.stat(req.to, &[rel]).ok().and_then(|mut v| v.pop()), Some(Err(FsErrorCode::NotFound)))
            })
            .ok_or(FsErrorCode::Exists)?;
            into = join(&parent, &fresh);
        }
        let strip = req.strip.trim_matches('/');
        let strip = if strip.is_empty() { String::new() } else { safe_relative(strip).ok_or(FsErrorCode::Invalid)? };
        let (mut f, name, _, _) = self.open_archive(id, req.archive)?;
        let secret = self.archive_secret(id, req.archive);
        let caps = reader::Caps { entries: EXTRACT_ENTRIES, bytes: EXTRACT_STREAM };

        // The plan.
        let mut plan = Planner {
            rules: &rules,
            wanted: (!req.entries.is_empty()).then(|| req.entries.iter().copied().collect()),
            strip,
            into: into.clone(),
            large: req.large,
            files: HashMap::new(),
            folders: Vec::new(),
            large_names: Vec::new(),
            skipped: Vec::new(),
            skipped_count: 0,
            locked: 0,
            guarded: Vec::new(),
            stop,
        };
        let complete = monolith_preview::guarded(|| reader::each(&mut f, &name, caps, secret.as_ref(), &mut plan))?;
        stopped(stop)?;
        // Entries that need the password: it is asked for first.
        if plan.locked > 0 {
            return Err(FsErrorCode::Encrypted);
        }
        // Which targets are taken: a file there is replaced, unless the window holds it with
        // unsaved edits; where a folder has the name, the file is kept beside it.
        let held: HashSet<String> = req.keep.iter().map(|p| paths::fold(p.trim_matches('/'))).collect();
        let mut order: Vec<u32> = plan.files.keys().copied().collect();
        order.sort_unstable();
        let mut clashes = Vec::new();
        let mut clash_count = 0u32;
        let mut kept = Vec::new();
        let mut unsaved: Vec<u32> = Vec::new();
        for chunk in order.chunks(crate::STAT_CAP) {
            let rels: Vec<String> = chunk.iter().filter_map(|i| plan.files.get(i).map(|t| t.rel.clone())).collect();
            let found = self.stat(req.to, &rels)?;
            for (i, r) in chunk.iter().zip(found) {
                let (Ok(stat), Some(t)) = (r, plan.files.get_mut(i)) else { continue };
                if stat.is_dir {
                    continue;
                }
                if held.contains(&paths::fold(&t.rel)) {
                    unsaved.push(*i);
                    if kept.len() < LISTED {
                        kept.push(t.rel.clone());
                    }
                    continue;
                }
                t.taken = true;
                clash_count += 1;
                if clashes.len() < LISTED {
                    clashes.push(t.rel.clone());
                }
            }
        }
        // Protected files that are there stay too.
        if !plan.guarded.is_empty() {
            let found = self.stat(req.to, &plan.guarded)?;
            for (rel, r) in plan.guarded.iter().zip(found) {
                if r.is_ok_and(|s| !s.is_dir) && kept.len() < LISTED {
                    kept.push(rel.clone());
                }
            }
        }
        let bytes = plan.files.values().map(|t| t.size).fold(0u64, u64::saturating_add);
        let needs_yes = !req.large && !plan.large_names.is_empty();
        if req.clash == Clash::Ask && (clash_count > 0 || needs_yes) {
            return Ok(ArchiveRun::Ask {
                plan: ArchivePlan {
                    files: (plan.files.len() - unsaved.len()) as u32,
                    bytes,
                    clashes,
                    clash_count,
                    kept,
                    large: plan.large_names,
                    rewrite: None,
                },
            });
        }
        let Planner { files: mut targets, folders, mut skipped, mut skipped_count, .. } = plan;
        for i in &unsaved {
            if let Some(t) = targets.remove(i) {
                push_skip(&mut skipped, &mut skipped_count, &t.rel, SkipReason::Unsaved);
            }
        }

        // The temps.
        let mut ex = Extractor {
            ws: self,
            root: Arc::clone(&root),
            siblings: siblings.clone(),
            to: req.to,
            targets: &targets,
            known: HashSet::new(),
            made: Vec::new(),
            chain: None,
            into: into.clone(),
            written: Vec::new(),
            total: 0,
            done: 0,
            ticker: Ticker { on, last: Instant::now(), total: targets.len() as u32, total_bytes: bytes },
            stop,
            failed: None,
        };
        let walked = monolith_preview::guarded(|| reader::each(&mut f, &name, caps, secret.as_ref(), &mut ex));
        let failed = ex.failed.or_else(|| stop.load(Ordering::Relaxed).then_some(FsErrorCode::Stopped));
        let walked = match (walked, failed) {
            (_, Some(code)) | (Err(code), None) => Err(code),
            (Ok(c), None) => Ok(c),
        };
        let Extractor { written, made, total, .. } = ex;
        let complete = match walked {
            Ok(c) => complete && c,
            Err(code) => {
                // Nothing stays: the temps, then the folders made for them (empty again).
                for w in &written {
                    let _ = self.delete_temp(&root, w);
                }
                self.remove_empty(&root, &made);
                return Err(code);
            }
        };
        drop(f);

        // The names. Replaced files go to the Recycle Bin together, their bytes kept first.
        let mut keep_left = UNDO_KEEP;
        let mut replaced: Vec<Replaced> = Vec::new();
        let mut renamed = 0u32;
        let old: Vec<&Written> = written.iter().filter(|w| w.taken).collect();
        for w in &old {
            let bytes = self.read_small_file(req.to, &w.rel, &mut keep_left);
            replaced.push(Replaced { path: w.rel.clone(), old: bytes, tag: String::new() });
        }
        let rels: Vec<String> = old.iter().map(|w| w.rel.clone()).collect();
        for chunk in rels.chunks(crate::ops::TRASH_CAP) {
            if self.trash(req.to, chunk, 0).is_err() {
                // No Recycle Bin here (or one of them is held): nothing is lost, these new files
                // take the next free names beside the old ones.
                replaced.retain(|r| !chunk.contains(&r.path));
            }
        }
        let mut created: Vec<(String, String)> = Vec::new();
        let mut top: Vec<String> = Vec::new();
        let mut files = 0u32;
        for w in &written {
            match self.settle(&root, w) {
                Ok((rel, tag, was_renamed)) => {
                    files += 1;
                    renamed += u32::from(was_renamed);
                    if let Some(r) = replaced.iter_mut().find(|r| r.path == rel) {
                        r.tag = tag;
                    } else {
                        created.push((rel.clone(), tag));
                    }
                    push_top(&mut top, &into, &rel);
                }
                Err(why) => push_skip(&mut skipped, &mut skipped_count, &w.rel, why),
            }
        }
        // Folders the archive lists, empty ones too.
        let mut made = made;
        for folder in &folders {
            let mut parts = Vec::new();
            for p in folder.split('/') {
                parts.push(p);
                let rel = parts.join("/");
                match self.create(req.to, &rel, true) {
                    Ok(()) => made.push(rel),
                    Err(FsErrorCode::Exists) => {}
                    Err(_) => break,
                }
            }
            push_top(&mut top, &into, folder);
        }
        replaced.retain(|r| !r.tag.is_empty());
        let undo = if replaced.iter().any(|r| r.old.is_none()) { UndoKind::Partial } else { UndoKind::Full };
        let done = ArchiveDone {
            op,
            files,
            replaced: replaced.len() as u32,
            renamed,
            skipped,
            skipped_count,
            top,
            bytes: total,
            undo,
            complete,
        };
        self.archives.keep(op, Record::Files { root: req.to.clone(), created, folders: topmost(&made), replaced });
        tracing::debug!(root = %root.id, files, "an archive was extracted");
        Ok(ArchiveRun::Done { done })
    }

    fn delete_temp(&self, root: &Root, w: &Written) -> FsResult<()> {
        let parts: Vec<&str> = parent_of(&w.rel).split('/').filter(|p| !p.is_empty()).collect();
        let _chain = hold_chain(root, &parts).map_err(FsErrorCode::from)?;
        ww::delete_file(&w.tmp).map_err(|e| guard::io_code(&e))
    }

    /// Removes the folders in `made` that are empty, deepest first.
    fn remove_empty(&self, root: &Root, made: &[String]) {
        let mut list: Vec<&String> = made.iter().collect();
        list.sort_by_key(|r| std::cmp::Reverse(r.len()));
        for rel in list {
            let parts: Vec<&str> = parent_of(rel).split('/').filter(|p| !p.is_empty()).collect();
            if let Ok(chain) = hold_chain(root, &parts) {
                let _ = ww::remove_dir(&chain.child(name_of(rel)));
            }
        }
    }

    /// A file's bytes when they fit in what is `left` of the Undo budget.
    fn read_small_file(&self, id: &RootId, rel: &str, left: &mut u64) -> Option<Vec<u8>> {
        let r = self.resolve(id, rel).ok()?;
        if r.info.is_dir() || r.info.size > *left {
            return None;
        }
        let mut f = win::reopen_read(&r.handle).ok()?;
        let mut out = Vec::with_capacity(usize::try_from(r.info.size).unwrap_or(0));
        Read::by_ref(&mut f).take(*left + 1).read_to_end(&mut out).ok()?;
        if out.len() as u64 > *left {
            return None;
        }
        *left -= out.len() as u64;
        Some(out)
    }

    /// Gives a written temp its name: the path it ends at, its version, and whether it took the
    /// next free name.
    fn settle(&self, root: &Root, w: &Written) -> Result<(String, String, bool), SkipReason> {
        let rules = self.rules();
        let dir = parent_of(&w.rel);
        let parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
        let chain = match hold_chain(root, &parts) {
            Ok(c) => c,
            Err(_) => {
                let _ = ww::delete_file(&w.tmp);
                return Err(SkipReason::Failed);
            }
        };
        let exists = |n: &str| !matches!(write::existing(&rules, &chain.child(n)), Ok(None));
        let mut name = name_of(&w.rel).to_string();
        let free = !exists(&name);
        let mut renamed = false;
        // Taken: a folder of that name, a volume without a Recycle Bin, or another program that
        // put a file there after the old copy went to the bin. The new file is kept beside it.
        if !free {
            match unique_name(&name, exists) {
                Some(n) => {
                    name = n;
                    renamed = true;
                }
                None => {
                    let _ = ww::delete_file(&w.tmp);
                    return Err(SkipReason::Failed);
                }
            }
        }
        let target = chain.child(&name);
        if ww::move_new(&w.tmp, &target, false).is_err() {
            let _ = ww::delete_file(&w.tmp);
            return Err(SkipReason::Failed);
        }
        let tag = tag_at(&target).unwrap_or_default();
        Ok((join(dir, &name), tag, renamed))
    }

    /// The files under `sources` of root `from`, as `(name in the archive, path in the root,
    /// size, mtime)` with folders as `(name, path, None…)`; `base` is put before each name.
    fn gather(
        &self,
        from: &RootId,
        sources: &[String],
        base: &str,
        stop: &AtomicBool,
        skipped: &mut Vec<Skipped>,
        skipped_count: &mut u32,
    ) -> FsResult<Vec<Packed>> {
        let (root, siblings) = self.find(from)?;
        let rules = self.rules();
        let mut out: Vec<Packed> = Vec::new();
        for source in sources {
            let parts = guard::check_relative(source)?;
            let Some(own) = parts.last() else { return Err(FsErrorCode::Invalid) };
            if rules.is_protected_name(own) {
                push_skip(skipped, skipped_count, source, SkipReason::Protected);
                continue;
            }
            let r = self.resolve(from, source)?;
            let top = join(base, own);
            if !r.info.is_dir() {
                out.push(Packed {
                    name: top,
                    path: source.clone(),
                    size: r.info.size,
                    mtime_ms: Some(crate::filetime_ms(r.info.write_time)),
                    dir: false,
                });
                continue;
            }
            out.push(Packed { name: top.clone(), path: source.clone(), size: 0, mtime_ms: None, dir: true });
            let found: Mutex<Vec<Found>> = Mutex::new(Vec::new());
            let too_many = AtomicBool::new(false);
            let walk = Walk {
                rules: &rules,
                root: &root,
                siblings: &siblings,
                include_ignored: true,
                include_vcs: true,
                exclude: None,
                stop,
                threads: 4,
            };
            walk.run(source, &|f| {
                let mut list = found.lock().unwrap_or_else(PoisonError::into_inner);
                list.push(f);
                if list.len() > PACK_FILES {
                    too_many.store(true, Ordering::Relaxed);
                    return false;
                }
                true
            })?;
            stopped(stop)?;
            if too_many.load(Ordering::Relaxed) {
                return Err(FsErrorCode::TooLarge);
            }
            let mut list = found.into_inner().unwrap_or_else(PoisonError::into_inner);
            list.sort_by(|a, b| a.rel.cmp(&b.rel));
            for f in list {
                let inside = f.rel.strip_prefix(source.as_str()).and_then(|r| r.strip_prefix('/')).unwrap_or(&f.rel);
                if f.link {
                    push_skip(skipped, skipped_count, &f.rel, SkipReason::Link);
                    continue;
                }
                if f.not_local {
                    push_skip(skipped, skipped_count, &f.rel, SkipReason::Unsupported);
                    continue;
                }
                out.push(Packed {
                    name: join(&top, inside),
                    path: f.rel.clone(),
                    size: f.size,
                    mtime_ms: None,
                    dir: f.is_dir,
                });
            }
        }
        if out.len() > PACK_FILES {
            return Err(FsErrorCode::TooLarge);
        }
        Ok(out)
    }

    /// Writes `items` (and, with `old`, the old archive's kept entries first) into `out`, its
    /// files encrypted with `lock`; the archive, and the files left out because they were gone or
    /// held by another program by the time their turn came.
    #[allow(clippy::too_many_arguments)]
    fn pack(
        &self,
        kind: Kind,
        out: File,
        lock: Option<Lock<'_>>,
        from: &RootId,
        items: &[Packed],
        old: Option<Old<'_>>,
        stop: &AtomicBool,
        on: Events<'_>,
    ) -> FsResult<(File, Vec<String>)> {
        let files: Vec<&Packed> = items.iter().filter(|p| !p.dir).collect();
        let total_bytes = files.iter().map(|p| p.size).fold(0u64, u64::saturating_add);
        let ticker = Mutex::new(Ticker { on, last: Instant::now(), total: files.len() as u32, total_bytes });
        let moved = std::sync::atomic::AtomicU64::new(0);
        let done = AtomicU32::new(0);
        let current = Mutex::new(String::new());
        let progress = |n: u64| {
            let bytes = moved.fetch_add(n, Ordering::Relaxed) + n;
            let name = current.lock().unwrap_or_else(PoisonError::into_inner).clone();
            ticker.lock().unwrap_or_else(PoisonError::into_inner).tell(
                done.load(Ordering::Relaxed),
                bytes,
                &name,
                false,
            );
        };
        let mut failure: Option<FsErrorCode> = None;
        let mut left_out: Vec<String> = Vec::new();
        // A panic of a writer (copying a hostile old archive) is a damaged archive, logged by its
        // place only.
        let written = monolith_preview::guarded(|| {
            Ok(monolith_archive::write(kind, out, lock, stop, &progress, |sink| {
                if let Some(old) = old {
                    let source = monolith_archive::Old {
                        data: old.file,
                        password: old.secret.map(Secret::text),
                        recode: old.recode,
                    };
                    sink.copy(source, old.keep)?;
                }
                for p in items {
                    if p.dir {
                        sink.dir(&p.name, p.mtime_ms)?;
                        continue;
                    }
                    *current.lock().unwrap_or_else(PoisonError::into_inner) = p.name.clone();
                    // Gone or held since the walk found it (a lock file of git or a build): left
                    // out and named, the rest goes on.
                    let r = match self.resolve(from, &p.path) {
                        Ok(r) if !r.info.is_dir() => r,
                        Ok(_) => continue,
                        Err(FsErrorCode::NotFound | FsErrorCode::InUse) => {
                            left_out.push(p.path.clone());
                            continue;
                        }
                        Err(code) => {
                            failure = Some(code);
                            return Err(ArchiveError::Stopped);
                        }
                    };
                    let mut src = match win::reopen_read(&r.handle) {
                        Ok(f) => f,
                        Err(e) => match guard::io_code(&e) {
                            FsErrorCode::NotFound | FsErrorCode::InUse => {
                                left_out.push(p.path.clone());
                                continue;
                            }
                            code => {
                                failure = Some(code);
                                return Err(ArchiveError::Stopped);
                            }
                        },
                    };
                    let mtime = p.mtime_ms.or(Some(crate::filetime_ms(r.info.write_time)));
                    sink.file(&p.name, mtime, r.info.size, &mut src)?;
                    done.fetch_add(1, Ordering::Relaxed);
                }
                Ok(())
            }))
        });
        match (written, failure) {
            (_, Some(code)) | (Err(code), None) => Err(code),
            (Ok(Err(e)), None) => Err(archive_code(e)),
            (Ok(Ok(f)), None) => {
                ticker.lock().unwrap_or_else(PoisonError::into_inner).tell(
                    done.load(Ordering::Relaxed),
                    moved.load(Ordering::Relaxed),
                    "",
                    true,
                );
                Ok((f, left_out))
            }
        }
    }

    /// The archive `rel` of root `id` opened to be written again: its listing must be complete
    /// (every name known) and of a kind written here. Where it is encrypted and `password` says
    /// the write needs its password (adding, which encrypts with it; a 7z, whose blocks may be
    /// unpacked), the one kept must still open it (`Encrypted` otherwise: it is asked for).
    fn open_rewrite(&self, id: &RootId, rel: &str, password: Need) -> FsResult<Rewriting> {
        let (mut f, name, tag, size) = self.open_archive(id, rel)?;
        let secret = self.archive_secret(id, rel);
        let listing = monolith_preview::guarded(|| reader::list(&mut f, &name, secret.as_ref()))?;
        let kind = match (listing.write, listing.format) {
            (ArchiveWrite::InPlace, ArchiveFormat::Zip) => Kind::Zip,
            (ArchiveWrite::InPlace, ArchiveFormat::Tar) => Kind::Tar,
            (ArchiveWrite::InPlace, ArchiveFormat::SevenZ) => Kind::SevenZ,
            (ArchiveWrite::Rewrite, ArchiveFormat::TarGz) => Kind::TarGz,
            (ArchiveWrite::Rewrite, ArchiveFormat::TarZst) => Kind::TarZst,
            _ => return Err(FsErrorCode::Unsupported),
        };
        let needed = match password {
            Need::Always => listing.encrypted,
            Need::SevenZ => listing.encrypted && kind == Kind::SevenZ,
        };
        if needed {
            let Some(secret) = secret.as_ref() else { return Err(FsErrorCode::Encrypted) };
            if !monolith_preview::guarded(|| reader::check_password(&mut f, secret))? {
                return Err(FsErrorCode::Encrypted);
            }
        }
        // Every name must be known to tell what is taken.
        if listing.total as usize > listing.entries.len()
            || listing.notes.iter().any(|n| n.code == monolith_core::preview::PreviewNoteCode::Truncated)
        {
            return Err(FsErrorCode::TooLarge);
        }
        Ok(Rewriting { f, name, tag, size, secret, listing, kind })
    }

    /// Writes the archive `rel` of root `id` again beside itself (`write` fills the new one from
    /// the old) and puts it in its place, once the old one is still the version `at` read; its old
    /// bytes are kept for Undo where they fit. The files `write` left out, and Undo's reach.
    fn rewrite(
        &self,
        id: &RootId,
        rel: &str,
        at: &mut Rewriting,
        op: u32,
        relock: bool,
        write: impl FnOnce(File, &mut File) -> FsResult<(File, Vec<String>)>,
    ) -> FsResult<(Vec<String>, UndoKind)> {
        let (root, siblings) = self.find(id)?;
        let rules = self.rules();
        let parts = write::target_parts(&rules, &root, rel)?;
        // The old bytes for Undo, while they fit.
        let old = if at.size <= UNDO_KEEP {
            let mut bytes = Vec::with_capacity(usize::try_from(at.size).unwrap_or(0));
            at.f.rewind().map_err(|e| guard::io_code(&e))?;
            Read::by_ref(&mut at.f).take(UNDO_KEEP + 1).read_to_end(&mut bytes).map_err(|e| guard::io_code(&e))?;
            (bytes.len() as u64 <= UNDO_KEEP).then_some(bytes)
        } else {
            None
        };
        // The new archive beside the old one.
        let (dir, own) = parts.split_at(parts.len() - 1);
        let chain = hold_chain(&root, dir).map_err(FsErrorCode::from)?;
        let target = chain.child(own[0]);
        write::check_place(&rules, &root, &siblings, &target)?;
        let tmp = chain.child(&write::temp_name(own[0])?);
        let out = ww::create_new(&tmp).map_err(|e| guard::io_code(&e))?;
        let (file, left_out) = match write(out, &mut at.f) {
            Ok(packed) => packed,
            Err(code) => {
                let _ = ww::delete_file(&tmp);
                return Err(code);
            }
        };
        let synced = file.sync_all().map_err(|e| guard::io_code(&e));
        drop(file);
        // Still the version that was read, then in its place.
        let still = write::existing(&rules, &target)?.map(|e| version_tag(e.info.size, e.info.write_time));
        let swapped = synced.and_then(|()| {
            if still.as_deref() != Some(at.tag.as_str()) {
                return Err(FsErrorCode::Conflict);
            }
            write::retry(|| ww::replace_file(&target, &tmp))
        });
        if let Err(code) = swapped {
            let _ = ww::delete_file(&tmp);
            return Err(code);
        }
        let after = tag_at(&target).unwrap_or_default();
        let undo = if old.is_some() { UndoKind::Full } else { UndoKind::None };
        self.archives.keep(op, Record::Archive { root: id.clone(), path: rel.to_string(), old, tag: after, relock });
        Ok((left_out, undo))
    }

    /// Adds files and folders to an archive (see the module docs).
    pub fn archive_add(
        &self,
        id: &RootId,
        req: &AddRequest<'_>,
        op: u32,
        stop: &AtomicBool,
        on: Events<'_>,
    ) -> FsResult<ArchiveRun> {
        let (root, _) = self.find(id)?;
        let (from, _) = self.find(req.from)?;
        if from.scope != root.scope {
            return Err(FsErrorCode::Invalid);
        }
        let rules = self.rules();
        write::target_parts(&rules, &root, req.archive)?;
        // An encrypted archive takes files only with its password (they are encrypted with it
        // too): the one kept must still open it.
        let mut at = self.open_rewrite(id, req.archive, Need::Always)?;
        let (kind, size) = (at.kind, at.size);
        let listing = &at.listing;
        let into = req.into.trim_matches('/');
        let into = if into.is_empty() { String::new() } else { safe_relative(into).ok_or(FsErrorCode::Invalid)? };
        let mut skipped = Vec::new();
        let mut skipped_count = 0u32;
        let mut items = self.gather(req.from, req.sources, &into, stop, &mut skipped, &mut skipped_count)?;
        // What the archive holds, by name (a folder's without its `/`): its files, and its folders
        // (those above a file too). Folders merge; a file takes the place of the one there.
        let held_files: HashSet<String> =
            listing.entries.iter().filter(|e| !e.is_dir).map(|e| e.path.clone()).collect();
        let mut held_dirs: HashSet<String> = HashSet::new();
        for e in &listing.entries {
            let path = e.path.trim_end_matches('/');
            if e.is_dir {
                held_dirs.insert(path.to_string());
            }
            let mut at = path;
            while let Some((up, _)) = at.rsplit_once('/') {
                held_dirs.insert(up.to_string());
                at = up;
            }
        }
        let taken: Vec<String> =
            items.iter().filter(|p| !p.dir && held_files.contains(&p.name)).map(|p| p.name.clone()).collect();
        let rewrite = (kind.compressed()).then_some(size);
        if req.clash == Clash::Ask && !taken.is_empty() {
            return Ok(ArchiveRun::Ask {
                plan: ArchivePlan {
                    files: items.iter().filter(|p| !p.dir).count() as u32,
                    bytes: items.iter().map(|p| p.size).fold(0u64, u64::saturating_add),
                    clashes: taken.iter().take(LISTED).cloned().collect(),
                    clash_count: taken.len() as u32,
                    kept: Vec::new(),
                    large: Vec::new(),
                    rewrite,
                },
            });
        }
        // Folders already there are not listed twice. A file where the archive has a folder of its
        // name cannot go in, nor a folder (and what it holds) where it has a file.
        let blocked: Vec<String> =
            items.iter().filter(|p| p.dir && held_files.contains(&p.name)).map(|p| format!("{}/", p.name)).collect();
        items.retain(|p| {
            let under = blocked.iter().any(|b| p.name.starts_with(b.as_str()) || b.strip_suffix('/') == Some(&p.name));
            if p.dir {
                return !under && !held_dirs.contains(&p.name);
            }
            let refused = under || held_dirs.contains(&p.name);
            if refused {
                push_skip(&mut skipped, &mut skipped_count, &p.path, SkipReason::Failed);
            }
            !refused
        });
        let replace: HashSet<String> = taken.into_iter().collect();
        let replaced = replace.len() as u32;
        let secret = at.secret.clone();
        let (left_out, undo) = self.rewrite(id, req.archive, &mut at, op, false, |out, f| {
            let mut keep = |_: usize, n: &str| {
                (!replace.contains(n.replace('\\', "/").trim_end_matches('/'))).then(|| n.to_string())
            };
            let old = Old { file: f, secret: secret.as_ref(), recode: false, keep: &mut keep };
            self.pack(kind, out, None, req.from, &items, Some(old), stop, on)
        })?;
        for path in &left_out {
            push_skip(&mut skipped, &mut skipped_count, path, SkipReason::Failed);
        }
        let files = (items.iter().filter(|p| !p.dir).count() - left_out.len()) as u32;
        tracing::debug!(root = %root.id, files, "files were added to an archive");
        Ok(ArchiveRun::Done {
            done: ArchiveDone {
                op,
                files,
                replaced,
                renamed: 0,
                skipped,
                skipped_count,
                top: vec![req.archive.to_string()],
                bytes: items.iter().map(|p| p.size).fold(0u64, u64::saturating_add),
                undo,
                complete: true,
            },
        })
    }

    /// Compresses files and folders of one folder into a new archive beside them, named after
    /// the one file or folder (several: after their folder), with the next free name. With
    /// `lock` (a zip or a 7z) its files are encrypted with the password the user typed (AES-256),
    /// a 7z's names too when it says so; the password goes when the call ends.
    #[allow(clippy::too_many_arguments)]
    pub fn archive_create(
        &self,
        id: &RootId,
        sources: &[String],
        format: CreateFormat,
        lock: Option<(&Secret, bool)>,
        op: u32,
        stop: &AtomicBool,
        on: Events<'_>,
    ) -> FsResult<ArchiveDone> {
        let lock = lock.filter(|(s, _)| !s.is_empty()).map(|(s, names)| Lock { password: s.text(), names });
        if lock.is_some() && !matches!(format, CreateFormat::Zip | CreateFormat::SevenZ) {
            return Err(FsErrorCode::Unsupported);
        }
        let (root, siblings) = self.find(id)?;
        let rules = self.rules();
        let first = sources.first().ok_or(FsErrorCode::Invalid)?;
        let place = parent_of(first).to_string();
        let ext = format.extension();
        let stem = if sources.len() == 1 {
            let own = name_of(first);
            let r = self.resolve(id, first)?;
            match own.rsplit_once('.') {
                Some((stem, _)) if !r.info.is_dir() && !stem.is_empty() => stem.to_string(),
                _ => own.to_string(),
            }
        } else if place.is_empty() {
            root.name.clone()
        } else {
            name_of(&place).to_string()
        };
        let mut skipped = Vec::new();
        let mut skipped_count = 0u32;
        let items = self.gather(id, sources, "", stop, &mut skipped, &mut skipped_count)?;
        let parts: Vec<&str> = if place.is_empty() { Vec::new() } else { place.split('/').collect() };
        let chain = hold_chain(&root, &parts).map_err(FsErrorCode::from)?;
        let exists = |n: &str| !matches!(write::existing(&rules, &chain.child(n)), Ok(None));
        let name = unique_name(&format!("{stem}.{ext}"), exists).ok_or(FsErrorCode::Exists)?;
        let rel = join(&place, &name);
        write::target_parts(&rules, &root, &rel)?;
        let target = chain.child(&name);
        write::check_place(&rules, &root, &siblings, &target)?;
        let tmp = chain.child(&write::temp_name(&name)?);
        let out = ww::create_new(&tmp).map_err(|e| guard::io_code(&e))?;
        let kind = match format {
            CreateFormat::Zip => Kind::Zip,
            CreateFormat::TarGz => Kind::TarGz,
            CreateFormat::TarZst => Kind::TarZst,
            CreateFormat::SevenZ => Kind::SevenZ,
        };
        let packed = self.pack(kind, out, lock, id, &items, None, stop, on);
        let (file, left_out) = match packed {
            Ok(packed) => packed,
            Err(code) => {
                let _ = ww::delete_file(&tmp);
                return Err(code);
            }
        };
        for path in &left_out {
            push_skip(&mut skipped, &mut skipped_count, path, SkipReason::Failed);
        }
        let synced = file.sync_all().map_err(|e| guard::io_code(&e));
        drop(file);
        if let Err(code) = synced.and_then(|()| {
            ww::move_new(&tmp, &target, true).map_err(|e| match e.raw_os_error() {
                Some(80 | 183) => FsErrorCode::Exists,
                _ => guard::io_code(&e),
            })
        }) {
            let _ = ww::delete_file(&tmp);
            return Err(code);
        }
        let tag = tag_at(&target).unwrap_or_default();
        let files = (items.iter().filter(|p| !p.dir).count() - left_out.len()) as u32;
        let bytes = items.iter().map(|p| p.size).fold(0u64, u64::saturating_add);
        self.archives.keep(
            op,
            Record::Files {
                root: id.clone(),
                created: vec![(rel.clone(), tag)],
                folders: Vec::new(),
                replaced: Vec::new(),
            },
        );
        tracing::debug!(root = %root.id, files, "an archive was created");
        Ok(ArchiveDone {
            op,
            files,
            replaced: 0,
            renamed: 0,
            skipped,
            skipped_count,
            top: vec![rel],
            bytes,
            undo: UndoKind::Full,
            complete: true,
        })
    }

    /// Sets, changes or removes the password of the zip or 7z `rel` of root `id`: the archive is
    /// written again with every entry unpacked (with the password kept for it, where it is
    /// encrypted) and packed again under `password` (zip: AES-256; 7z: AES-256, its names too with
    /// `names`), or none. The new password is kept for the archive as a typed one is; the one it
    /// takes the place of goes.
    #[allow(clippy::too_many_arguments)]
    pub fn archive_password(
        &self,
        id: &RootId,
        rel: &str,
        password: Option<Secret>,
        names: bool,
        op: u32,
        stop: &AtomicBool,
        on: Events<'_>,
    ) -> FsResult<ArchiveDone> {
        let (root, _) = self.find(id)?;
        write::target_parts(&self.rules(), &root, rel)?;
        let password = password.filter(|p| !p.is_empty());
        let mut at = self.open_rewrite(id, rel, Need::Always)?;
        let kind = at.kind;
        if !matches!(kind, Kind::Zip | Kind::SevenZ) {
            return Err(FsErrorCode::Unsupported);
        }
        let lock = password.as_ref().map(|p| Lock { password: p.text(), names: names && kind == Kind::SevenZ });
        let files = at.listing.entries.iter().filter(|e| !e.is_dir).count() as u32;
        let bytes = at.listing.unpacked;
        let secret = at.secret.clone();
        let (_, undo) = self.rewrite(id, rel, &mut at, op, true, |out, f| {
            let mut keep = |_: usize, n: &str| Some(n.to_string());
            let old = Old { file: f, secret: secret.as_ref(), recode: true, keep: &mut keep };
            self.pack(kind, out, lock, id, &[], Some(old), stop, on)
        })?;
        drop(at);
        let key = (id.clone(), paths::fold(rel.trim_matches('/')));
        match password {
            Some(p) => {
                self.archives.secrets().insert(key, p);
            }
            None => {
                self.archives.secrets().remove(&key);
            }
        }
        self.forget_entries(id, rel);
        tracing::debug!(root = %root.id, "an archive's password was changed");
        Ok(ArchiveDone {
            op,
            files,
            replaced: 0,
            renamed: 0,
            skipped: Vec::new(),
            skipped_count: 0,
            top: vec![rel.to_string()],
            bytes,
            undo,
            complete: true,
        })
    }

    /// Changes inside an archive: moves, renames, deletes and new folders, in one rewrite (see
    /// `archive_edit.rs`). With [`Clash::Ask`], a move onto files of the same name brings the plan
    /// back and nothing is written; with [`Clash::Replace`] those files leave the archive.
    #[allow(clippy::too_many_arguments)]
    pub fn archive_edit(
        &self,
        id: &RootId,
        rel: &str,
        edits: &[ArchiveEdit],
        clash: Clash,
        op: u32,
        stop: &AtomicBool,
        on: Events<'_>,
    ) -> FsResult<ArchiveRun> {
        let (root, _) = self.find(id)?;
        write::target_parts(&self.rules(), &root, rel)?;
        if edits.is_empty() {
            return Err(FsErrorCode::Invalid);
        }
        let mut at = self.open_rewrite(id, rel, Need::SevenZ)?;
        let kind = at.kind;
        // The stored names, in order.
        let mut names = Names(Vec::new());
        let caps = reader::Caps { entries: monolith_archive::write::COPY_ENTRIES, bytes: EXTRACT_STREAM };
        let (name, secret) = (at.name.clone(), at.secret.clone());
        let complete = monolith_preview::guarded(|| reader::each(&mut at.f, &name, caps, secret.as_ref(), &mut names))?;
        if !complete || names.0.len() != at.listing.entries.len() {
            return Err(FsErrorCode::TooLarge);
        }
        let plan = crate::archive_edit::plan(&names.0, edits)?;
        let moving = plan.changed.saturating_sub(plan.replaced.len() as u32);
        // Files of the same name to replace, or what stays where it is (a file and a folder of one
        // name): asked about, or said, first. Where nothing would move the question says why.
        let rewrite = kind.compressed().then_some(at.size);
        if clash == Clash::Ask && (!plan.replaced.is_empty() || !plan.kept.is_empty()) {
            return Ok(ArchiveRun::Ask {
                plan: ArchivePlan {
                    files: moving,
                    bytes: 0,
                    clashes: plan.replaced.iter().take(LISTED).cloned().collect(),
                    clash_count: plan.replaced.len() as u32,
                    kept: plan.kept.iter().take(LISTED).cloned().collect(),
                    large: Vec::new(),
                    rewrite,
                },
            });
        }
        if plan.changed == 0 && plan.folders.is_empty() {
            return Err(FsErrorCode::Invalid);
        }
        let folders: Vec<Packed> = plan
            .folders
            .iter()
            .map(|f| Packed { name: f.clone(), path: String::new(), size: 0, mtime_ms: None, dir: true })
            .collect();
        let (_, undo) = self.rewrite(id, rel, &mut at, op, false, |out, f| {
            // An entry that stays where it is keeps its name as the writer reads it (a zip's in
            // its own code page).
            let mut keep = |i: usize, stored: &str| match (plan.names.get(i), names.0.get(i)) {
                (Some(Some(new)), Some(was)) if *new == was.name => Some(stored.to_string()),
                (Some(new), _) => new.clone(),
                (None, _) => None,
            };
            let old = Old { file: f, secret: secret.as_ref(), recode: false, keep: &mut keep };
            self.pack(kind, out, None, id, &folders, Some(old), stop, on)
        })?;
        drop(at);
        self.forget_entries(id, rel);
        tracing::debug!(root = %root.id, changed = plan.changed, "an archive was changed");
        Ok(ArchiveRun::Done {
            done: ArchiveDone {
                op,
                files: plan.changed.saturating_sub(plan.replaced.len() as u32),
                replaced: plan.replaced.len() as u32,
                renamed: 0,
                skipped: Vec::new(),
                skipped_count: 0,
                top: vec![rel.to_string()],
                bytes: 0,
                undo,
                complete: true,
            },
        })
    }

    /// The version `rel` has now, as a save names it.
    fn version_now(&self, id: &RootId, rel: &str) -> Option<FileVersion> {
        match self.stat(id, &[rel.to_string()]).ok()?.pop()? {
            Ok(stat) if !stat.is_dir => Some(stat.version),
            _ => None,
        }
    }

    /// Takes an operation back (see the module docs); `owner` owns the shell's own dialogs.
    pub fn archive_undo(&self, op: u32, owner: isize) -> FsResult<UndoDone> {
        let record = self.archives.take(op).ok_or(FsErrorCode::NotFound)?;
        let mut out = UndoDone::default();
        match record {
            Record::Files { root, created, folders, replaced } => {
                let mut bin: Vec<String> = Vec::new();
                for (rel, tag) in &created {
                    match self.version_now(&root, rel) {
                        Some(v) if &v.tag == tag => bin.push(rel.clone()),
                        Some(_) => out.kept += 1,
                        None => {}
                    }
                }
                for r in &replaced {
                    let Some(now) = self.version_now(&root, &r.path) else { continue };
                    if now.tag != r.tag {
                        out.kept += 1;
                        continue;
                    }
                    match &r.old {
                        Some(bytes) => {
                            self.write_bytes(&root, &r.path, bytes, Some(&now), true)?;
                            out.restored += 1;
                        }
                        None => bin.push(r.path.clone()),
                    }
                }
                for chunk in bin.chunks(crate::ops::TRASH_CAP) {
                    self.trash(&root, chunk, owner)?;
                    out.removed += chunk.len() as u32;
                }
                // The folders it made, where they are empty again.
                let (r, _) = self.find(&root)?;
                let mut all: Vec<String> = Vec::new();
                for f in &folders {
                    all.push(f.clone());
                }
                self.remove_empty_tree(&r, &all);
            }
            Record::Archive { root, path, old, tag, relock } => {
                let Some(now) = self.version_now(&root, &path) else { return Err(FsErrorCode::NotFound) };
                if now.tag != tag {
                    out.kept += 1;
                    return Ok(out);
                }
                let bytes = old.ok_or(FsErrorCode::Unsupported)?;
                self.write_bytes(&root, &path, &bytes, Some(&now), true)?;
                out.restored += 1;
                // Its old password opens it again: the one kept goes, and is asked for anew.
                if relock {
                    self.archives.secrets().remove(&(root.clone(), paths::fold(path.trim_matches('/'))));
                }
                self.forget_entries(&root, &path);
            }
        }
        Ok(out)
    }

    /// Removes each folder of `tops` and the folders below it, where they are empty, deepest
    /// first (a folder that holds anything stays).
    fn remove_empty_tree(&self, root: &Root, tops: &[String]) {
        let (Some(_), true) = (tops.first(), !root.read_only) else { return };
        let mut all: Vec<String> = Vec::new();
        for top in tops {
            let mut stack = vec![top.clone()];
            while let Some(dir) = stack.pop() {
                all.push(dir.clone());
                if let Ok(list) = self.list_names(root, &dir) {
                    stack.extend(list.into_iter().map(|n| join(&dir, &n)));
                }
            }
        }
        self.remove_empty(root, &all);
    }

    /// The subfolders of a folder (no link followed).
    fn list_names(&self, root: &Root, rel: &str) -> FsResult<Vec<String>> {
        let parts: Vec<&str> = rel.split('/').filter(|p| !p.is_empty()).collect();
        let chain = hold_chain(root, &parts).map_err(FsErrorCode::from)?;
        let f = ww::open_list(&chain.dir).map_err(|e| guard::io_code(&e))?;
        let (entries, _) = win::list_dir(&f, 10_000).map_err(|e| guard::io_code(&e))?;
        Ok(entries.into_iter().filter(|e| e.is_dir() && e.reparse_tag.is_none()).map(|e| e.name).collect())
    }
}

/// Collects every entry's stored name, in order.
struct Names(Vec<crate::archive_edit::Named>);

impl Visitor for Names {
    fn wants(&mut self, item: &Item<'_>) -> Want {
        self.0.push(crate::archive_edit::Named { name: item.name.to_string(), dir: item.kind == ItemKind::Dir });
        Want::Skip
    }

    fn take(&mut self, _: &Item<'_>, _: &mut dyn Read) -> monolith_preview::Result<()> {
        Ok(())
    }
}

/// When writing an archive again needs its password.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Need {
    /// Wherever it is encrypted (what is added is encrypted with it; every entry is unpacked).
    Always,
    /// Only for a 7z: its blocks may be unpacked, its header may need it. A zip's entries are
    /// moved and left out as they are packed.
    SevenZ,
}

/// An archive opened to be written again ([`Workspace::open_rewrite`]).
struct Rewriting {
    f: File,
    name: String,
    /// The version that was read.
    tag: String,
    size: u64,
    secret: Option<Secret>,
    listing: monolith_core::preview::ArchiveListing,
    kind: Kind,
}

/// An archive being written again: the password that opens it, whether every entry is packed
/// again (its password changes), and which of its entries stay under which names.
struct Old<'a> {
    file: &'a mut File,
    secret: Option<&'a Secret>,
    recode: bool,
    keep: monolith_archive::Keep<'a>,
}

/// A file or folder that goes into an archive.
struct Packed {
    name: String,
    path: String,
    size: u64,
    mtime_ms: Option<i64>,
    dir: bool,
}

/// Adds the top-level path of `rel` below `into` to `top`.
fn push_top(top: &mut Vec<String>, into: &str, rel: &str) {
    let below =
        if into.is_empty() { rel } else { rel.strip_prefix(into).and_then(|r| r.strip_prefix('/')).unwrap_or(rel) };
    let first = below.split('/').next().unwrap_or(below);
    let path = join(into, first);
    if !top.contains(&path) && top.len() < LISTED {
        top.push(path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_topmost_paths() {
        let rels = ["a/b", "a", "c/d", "c/d/e", "C/D/f"].map(String::from);
        assert_eq!(topmost(&rels), ["a", "c/d"]);
    }

    #[test]
    fn tops_below_the_target() {
        let mut top = Vec::new();
        for rel in ["out/src/a.rs", "out/src/b.rs", "out/README.md"] {
            push_top(&mut top, "out", rel);
        }
        assert_eq!(top, ["out/src", "out/README.md"]);
        let mut top = Vec::new();
        push_top(&mut top, "", "src/a.rs");
        assert_eq!(top, ["src"]);
    }
}
