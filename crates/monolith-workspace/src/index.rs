//! The file index of a root, for quick open and the composer's `@` picker.
//!
//! - **Built on first use** by a parallel walk (`walk.rs`: no links followed, protected and
//!   denied paths never listed, `.gitignore` and generated folders left out). The first walk
//!   publishes what it has found every few thousand entries, so a query on a large tree
//!   answers before the walk is done ([`QuickOpenResult::complete`] says when it is).
//! - **Kept current by the root's watcher** (`watch.rs`, already filtered): a removed path
//!   goes with everything under it; a created one is checked by the guard (a folder is walked);
//!   a changed `.gitignore`, a rescan or a collapsed batch rebuilds it. Changes are applied at
//!   most once per [`SETTLE_MAX`], after [`QUIET`] without news.
//! - **Ranked by frizbee** (MIT, not nucleo-matcher's MPL-2.0) over the relative paths,
//!   then again over the file names, so `main.rs` puts `src/main.rs` before
//!   `docs/maintenance/rs.md`. Every answer is checked against the deny rules once more.
//! - **Bounded:** [`INDEX_CAP`] entries per root, [`INDEXES`] roots (the least recently used
//!   one goes, its watcher too); a forgotten scope drops its indexes.
//!
//! Several roots of one folder (a project's and a chat's) share one index. Nothing here logs
//! a path or a query.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use monolith_core::RootId;
use monolith_core::search::{QuickOpenItem, QuickOpenResult};
use monolith_core::workspace::{FsChangeBatch, FsChangeKind, FsErrorCode};

use crate::deny::DenyRules;
use crate::gitignore::{self, Chain};
use crate::roots::Root;
use crate::walk::{Found, Walk, read_small};
use crate::watch::{NOISE_ANYWHERE, NOISE_TOP, WatchId, is_save_temp};
use crate::{FsResult, guard, paths};

/// Entries (files and folders) one index holds at most.
pub const INDEX_CAP: usize = 500_000;
/// Roots indexed at once.
pub const INDEXES: usize = 6;
/// Answers one query returns at most.
pub const QUERY_CAP: usize = 200;
/// News is applied after this long without more.
pub const QUIET: Duration = Duration::from_millis(150);
/// … and at least this often while it keeps coming.
pub const SETTLE_MAX: Duration = Duration::from_secs(1);
/// An index whose folder could not be watched (a network drive) is built again when a query
/// finds it older than this.
pub const UNWATCHED_AGE: Duration = Duration::from_secs(10);
/// The first walk publishes after this many entries.
const PUBLISH_EVERY: usize = 4096;
/// Candidates re-ranked by their file names.
const RERANK: usize = 500;
/// Threads of an index walk.
const WALK_THREADS: usize = 6;

/// Files and folders found and not yet published.
type Unpublished = (Vec<Box<str>>, Vec<Box<str>>);

#[derive(Default)]
struct Data {
    /// Sorted once the first walk is done (unsorted while it runs).
    files: Vec<Box<str>>,
    dirs: Vec<Box<str>>,
    complete: bool,
    truncated: bool,
}

impl Data {
    fn len(&self) -> usize {
        self.files.len() + self.dirs.len()
    }
}

pub(crate) struct RootIndex {
    /// The root that built it (its scope's forgetting drops the index).
    root: RootId,
    /// The folder ([`paths::comps`]): roots of the same folder share the index.
    comps: Vec<String>,
    data: RwLock<Data>,
    /// The index was dropped: walks and updates stop.
    stop: AtomicBool,
    watch: Mutex<Option<WatchId>>,
    made: Instant,
    used: Mutex<Instant>,
}

impl RootIndex {
    /// No watcher keeps it current, and it is old.
    fn stale(&self) -> bool {
        self.made.elapsed() > UNWATCHED_AGE
            && self.watch.lock().is_ok_and(|w| w.is_none())
            && self.data.read().is_ok_and(|d| d.complete)
    }

    fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }
}

/// What a build or an update needs from the service (no `&Workspace` on the index thread).
pub(crate) struct Source {
    pub rules: Arc<DenyRules>,
    pub root: Arc<Root>,
    pub siblings: Vec<Arc<Root>>,
}

impl Source {
    fn walk<'a>(&'a self, stop: &'a AtomicBool) -> Walk<'a> {
        Walk {
            rules: &self.rules,
            root: &self.root,
            siblings: &self.siblings,
            include_ignored: false,
            include_vcs: false,
            exclude: None,
            stop,
            threads: WALK_THREADS,
        }
    }
}

#[derive(Default)]
pub(crate) struct Indexes {
    list: Mutex<Vec<Arc<RootIndex>>>,
}

/// What the service does when an index is made or dropped (watching lives in `Workspace`).
pub(crate) trait Host {
    fn subscribe(&self, root: &RootId, tx: mpsc::Sender<FsChangeBatch>) -> Option<WatchId>;
    fn unsubscribe(&self, watch: WatchId);
}

impl Indexes {
    /// The index of `source`'s folder, made (and its first walk started) when there is none.
    pub(crate) fn get(&self, source: Source, host: &dyn Host) -> FsResult<Arc<RootIndex>> {
        if source.root.is_file {
            return Err(FsErrorCode::Invalid);
        }
        let mut list = self.list.lock().map_err(|_| FsErrorCode::Unavailable)?;
        list.retain(|ix| {
            let stale = ix.stale();
            if stale {
                drop_index(ix, host);
            }
            !stale
        });
        if let Some(ix) = list.iter().find(|ix| ix.comps == source.root.comps && !ix.stopped()) {
            if let Ok(mut u) = ix.used.lock() {
                *u = Instant::now();
            }
            return Ok(Arc::clone(ix));
        }
        let ix = Arc::new(RootIndex {
            root: source.root.id.clone(),
            comps: source.root.comps.clone(),
            data: RwLock::new(Data::default()),
            stop: AtomicBool::new(false),
            watch: Mutex::new(None),
            made: Instant::now(),
            used: Mutex::new(Instant::now()),
        });
        // Watch first, so nothing that changes during the walk is missed.
        let (tx, rx) = mpsc::channel();
        let watch = host.subscribe(&source.root.id, tx);
        if let Ok(mut w) = ix.watch.lock() {
            *w = watch;
        }
        let thread_ix = Arc::clone(&ix);
        std::thread::Builder::new()
            .name("monolith-index".into())
            .spawn(move || run(&thread_ix, &source, &rx))
            .map_err(|_| FsErrorCode::Unavailable)?;
        tracing::debug!(root = %ix.root, "indexing a root");
        list.push(Arc::clone(&ix));
        while list.len() > INDEXES {
            let oldest = list
                .iter()
                .enumerate()
                .min_by_key(|(_, x)| x.used.lock().map(|u| *u).unwrap_or_else(|_| Instant::now()))
                .map(|(i, _)| i);
            match oldest {
                Some(i) => {
                    let gone = list.remove(i);
                    drop_index(&gone, host);
                }
                None => break,
            }
        }
        Ok(ix)
    }

    /// Drops the indexes these roots built (their scope was forgotten).
    pub(crate) fn forget(&self, roots: &[RootId], host: &dyn Host) {
        if let Ok(mut list) = self.list.lock() {
            list.retain(|ix| {
                let keep = !roots.contains(&ix.root);
                if !keep {
                    drop_index(ix, host);
                }
                keep
            });
        }
    }

    /// Drops every index (the deny rules changed).
    pub(crate) fn clear(&self, host: &dyn Host) {
        if let Ok(mut list) = self.list.lock() {
            for ix in list.drain(..) {
                drop_index(&ix, host);
            }
        }
    }

    /// Indexes held (tests and diagnostics).
    pub(crate) fn count(&self) -> usize {
        self.list.lock().map(|l| l.len()).unwrap_or(0)
    }
}

fn drop_index(ix: &RootIndex, host: &dyn Host) {
    ix.stop.store(true, Ordering::Relaxed);
    if let Some(w) = ix.watch.lock().ok().and_then(|mut w| w.take()) {
        host.unsubscribe(w);
    }
}

/// The index thread: the first walk, then the watcher's news until the index is dropped.
fn run(ix: &RootIndex, source: &Source, rx: &mpsc::Receiver<FsChangeBatch>) {
    build(ix, source, true);
    loop {
        let Ok(first) = rx.recv() else { return };
        let mut batches = vec![first];
        let start = Instant::now();
        while start.elapsed() < SETTLE_MAX {
            match rx.recv_timeout(QUIET) {
                Ok(b) => batches.push(b),
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
        if ix.stopped() {
            return;
        }
        apply(ix, source, &batches);
    }
}

/// Walks the whole root. The first build publishes as it goes; a rebuild swaps the result in
/// when it is done, so queries keep the old entries meanwhile.
fn build(ix: &RootIndex, source: &Source, progressive: bool) {
    let started = Instant::now();
    let halt = AtomicBool::new(false);
    let pending: Mutex<Unpublished> = Mutex::default();
    let fresh: Mutex<Data> = Mutex::default();
    let count = std::sync::atomic::AtomicUsize::new(0);
    let truncated = AtomicBool::new(false);
    let publish = |files: Vec<Box<str>>, dirs: Vec<Box<str>>| {
        if progressive {
            if let Ok(mut d) = ix.data.write() {
                d.files.extend(files);
                d.dirs.extend(dirs);
            }
        } else if let Ok(mut d) = fresh.lock() {
            d.files.extend(files);
            d.dirs.extend(dirs);
        }
    };
    if progressive && let Ok(mut d) = ix.data.write() {
        *d = Data::default();
    }
    let visit = |f: Found| -> bool {
        if ix.stopped() {
            return false;
        }
        if count.fetch_add(1, Ordering::Relaxed) >= INDEX_CAP {
            truncated.store(true, Ordering::Relaxed);
            return false;
        }
        let batch = {
            let Ok(mut p) = pending.lock() else { return false };
            if f.is_dir {
                p.1.push(f.rel.into())
            } else {
                p.0.push(f.rel.into())
            }
            if p.0.len() + p.1.len() >= PUBLISH_EVERY { Some(std::mem::take(&mut *p)) } else { None }
        };
        if let Some((files, dirs)) = batch {
            publish(files, dirs);
        }
        true
    };
    let walked = source.walk(&halt).run("", &visit);
    if let Ok(mut p) = pending.lock() {
        let (files, dirs) = std::mem::take(&mut *p);
        publish(files, dirs);
    }
    if ix.stopped() {
        return;
    }
    let truncated = truncated.load(Ordering::Relaxed);
    let finish = |d: &mut Data| {
        d.files.sort_unstable();
        d.dirs.sort_unstable();
        d.files.dedup();
        d.dirs.dedup();
        d.complete = true;
        d.truncated = truncated;
    };
    if progressive {
        if let Ok(mut d) = ix.data.write() {
            finish(&mut d);
        }
    } else if let (Ok(mut f), Ok(mut d)) = (fresh.lock(), ix.data.write()) {
        finish(&mut f);
        *d = std::mem::take(&mut *f);
    }
    let entries = ix.data.read().map(|d| d.len()).unwrap_or(0);
    tracing::debug!(
        root = %ix.root,
        entries,
        truncated,
        ok = walked.is_ok(),
        ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        "indexed a root"
    );
}

/// A path the watcher reported that the index never holds (as the walk leaves it out).
fn left_out(rel: &str) -> bool {
    let parts: Vec<String> = rel.split('/').map(paths::fold).collect();
    parts.iter().any(|c| matches!(c.as_str(), ".GIT" | ".HG" | ".SVN") || NOISE_ANYWHERE.contains(&c.as_str()))
        || parts.first().is_some_and(|c| NOISE_TOP.contains(&c.as_str()))
        || parts.last().is_some_and(|c| is_save_temp(c))
}

/// Applies the watcher's news: removals, then creations checked through the guard.
fn apply(ix: &RootIndex, source: &Source, batches: &[FsChangeBatch]) {
    let rebuild = batches.iter().any(|b| {
        b.rescan
            || !b.folders.is_empty()
            || b.changes.iter().any(|c| c.path.rsplit('/').next().is_some_and(|n| n.eq_ignore_ascii_case(".gitignore")))
    });
    if rebuild {
        build(ix, source, false);
        return;
    }
    // The last news per path decides (a file created and removed again is gone).
    let mut last: HashMap<String, (String, FsChangeKind)> = HashMap::new();
    for c in batches.iter().flat_map(|b| &b.changes) {
        if c.kind == FsChangeKind::Changed || c.path.is_empty() || left_out(&c.path) {
            continue;
        }
        last.insert(c.path.to_lowercase(), (c.path.clone(), c.kind));
    }
    if last.is_empty() {
        return;
    }
    let mut removed: HashSet<String> = HashSet::new();
    let mut added_files: Vec<Box<str>> = Vec::new();
    let mut added_dirs: Vec<Box<str>> = Vec::new();
    let halt = AtomicBool::new(false);
    for (key, (path, kind)) in last {
        if kind == FsChangeKind::Removed {
            removed.insert(key);
            continue;
        }
        match created(source, &path) {
            Created::Gone => {
                removed.insert(key);
            }
            Created::LeftOut => {}
            Created::File => added_files.push(path.into()),
            Created::Link { is_dir } => {
                if is_dir {
                    added_dirs.push(path.into())
                } else {
                    added_files.push(path.into())
                }
            }
            Created::Dir => {
                added_dirs.push(path.as_str().into());
                let found: Mutex<Vec<Found>> = Mutex::default();
                let _ = source.walk(&halt).run(&path, &|f| {
                    if ix.stopped() {
                        return false;
                    }
                    found.lock().map(|mut v| v.push(f)).is_ok()
                });
                for f in found.into_inner().unwrap_or_default() {
                    if f.is_dir { added_dirs.push(f.rel.into()) } else { added_files.push(f.rel.into()) }
                }
            }
        }
    }
    let Ok(mut d) = ix.data.write() else { return };
    if !removed.is_empty() {
        d.files.retain(|p| !gone_under(p, &removed));
        d.dirs.retain(|p| !gone_under(p, &removed));
    }
    let room = INDEX_CAP.saturating_sub(d.len());
    if added_files.len() + added_dirs.len() > room {
        d.truncated = true;
    }
    added_dirs.truncate(room);
    added_files.truncate(room.saturating_sub(added_dirs.len()));
    merge(&mut d.files, added_files);
    merge(&mut d.dirs, added_dirs);
}

/// `p` or a folder above it was removed (`removed` holds lower-case paths).
fn gone_under(p: &str, removed: &HashSet<String>) -> bool {
    let low = p.to_lowercase();
    if removed.contains(&low) {
        return true;
    }
    let mut at = low.len();
    while let Some(i) = low[..at].rfind('/') {
        if removed.contains(&low[..i]) {
            return true;
        }
        at = i;
    }
    false
}

/// Merges new paths into a sorted list, without duplicates.
fn merge(list: &mut Vec<Box<str>>, mut add: Vec<Box<str>>) {
    if add.is_empty() {
        return;
    }
    add.sort_unstable();
    add.dedup();
    let old = std::mem::take(list);
    let mut out = Vec::with_capacity(old.len() + add.len());
    let (mut a, mut b) = (old.into_iter().peekable(), add.into_iter().peekable());
    loop {
        let next = match (a.peek(), b.peek()) {
            (Some(x), Some(y)) => match x.cmp(y) {
                std::cmp::Ordering::Less => a.next(),
                std::cmp::Ordering::Greater => b.next(),
                std::cmp::Ordering::Equal => {
                    b.next();
                    a.next()
                }
            },
            (Some(_), None) => a.next(),
            (None, Some(_)) => b.next(),
            (None, None) => break,
        };
        out.extend(next);
    }
    *list = out;
}

enum Created {
    Gone,
    LeftOut,
    File,
    Dir,
    Link { is_dir: bool },
}

/// What a created path is, checked by the guard as a walk would check it.
fn created(source: &Source, rel: &str) -> Created {
    let Ok(r) = guard::resolve(&source.rules, &source.root, &source.siblings, rel) else {
        return Created::Gone;
    };
    let is_dir = r.info.is_dir();
    let parts: Vec<&str> = rel.split('/').collect();
    let parent = &parts[..parts.len().saturating_sub(1)];
    let chain =
        Chain::load(parent, |p| read_small(&source.rules, &source.root, &source.siblings, p, gitignore::FILE_CAP));
    if chain.is_ignored(&parts, is_dir) {
        return Created::LeftOut;
    }
    // A link on the way: the walk would have listed the last link but entered none.
    if r.redirected {
        return if is_link_here(&source.root, &parts) { Created::Link { is_dir } } else { Created::LeftOut };
    }
    if is_dir { Created::Dir } else { Created::File }
}

/// The path itself is the link (its parents are ordinary folders).
fn is_link_here(root: &Root, parts: &[&str]) -> bool {
    let mut cur = root.verbatim.clone();
    for (i, p) in parts.iter().enumerate() {
        cur = paths::join(&cur, &[p]);
        let Ok(h) = crate::win::open_meta(&cur, true) else { return false };
        let link = crate::win::reparse_tag(&h).ok().flatten().is_some_and(|t| t & 0x2000_0000 != 0);
        if link != (i + 1 == parts.len()) {
            return false;
        }
    }
    true
}

/// UTF-16 offsets of byte offsets into `s`.
fn utf16_positions(s: &str, mut bytes: Vec<usize>) -> Vec<u32> {
    bytes.sort_unstable();
    bytes.dedup();
    let mut out = Vec::with_capacity(bytes.len());
    let mut units = 0u32;
    let mut want = bytes.into_iter().peekable();
    for (at, ch) in s.char_indices() {
        while want.peek().is_some_and(|b| *b < at) {
            want.next();
        }
        if want.peek() == Some(&at) {
            out.push(units);
            want.next();
        }
        units += u32::try_from(ch.len_utf16()).unwrap_or(1);
    }
    out
}

fn name_of(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

struct Candidate<'a> {
    path: &'a str,
    is_dir: bool,
    score: u32,
    name_hit: bool,
}

/// Ranks `query` over the index: the path first, then the file name for the best ones.
fn rank(data: &Data, query: &str, limit: usize, dirs: bool) -> Vec<QuickOpenItem> {
    let config = frizbee::Config::default();
    let mut path_matcher = frizbee::Matcher::from_query(query, &config);
    // The name only counts for one plain word (no folders, no several atoms).
    let mut name_matcher = (!query.contains('/') && !query.contains(char::is_whitespace))
        .then(|| frizbee::Matcher::from_query(query, &config));
    let mut cands: Vec<Candidate<'_>> = Vec::new();
    let lists: [(&[Box<str>], bool); 2] = [(&data.files, false), (&data.dirs, true)];
    for (list, is_dir) in lists {
        if is_dir && !dirs {
            continue;
        }
        let matches =
            if list.len() > 20_000 { path_matcher.match_list_parallel(list, 0) } else { path_matcher.match_list(list) };
        for m in matches.into_iter().take(RERANK) {
            let Some(path) = list.get(m.index as usize) else { continue };
            cands.push(Candidate { path, is_dir, score: u32::from(m.score), name_hit: false });
        }
    }
    if let Some(nm) = name_matcher.as_mut() {
        for (i, c) in cands.iter_mut().enumerate() {
            if let Some(m) = nm.match_one(name_of(c.path), u32::try_from(i).unwrap_or(u32::MAX)) {
                // The name's score counts twice: a hit in the name beats one spread over folders.
                c.score += 2 * u32::from(m.score);
                c.name_hit = true;
            }
        }
    }
    cands.sort_by(|a, b| b.score.cmp(&a.score).then(a.path.len().cmp(&b.path.len())).then(a.path.cmp(b.path)));
    cands.truncate(limit);
    cands
        .into_iter()
        .map(|c| {
            let bytes: Vec<usize> = match (c.name_hit, name_matcher.as_mut()) {
                (true, Some(nm)) => {
                    let name = name_of(c.path);
                    let offset = c.path.len() - name.len();
                    nm.match_one_indices(name, 0)
                        .map(|m| m.indices.iter().map(|i| *i as usize + offset).collect())
                        .unwrap_or_default()
                }
                _ => path_matcher
                    .match_one_indices(c.path, 0)
                    .map(|m| m.indices.iter().map(|i| *i as usize).collect())
                    .unwrap_or_default(),
            };
            QuickOpenItem { positions: utf16_positions(c.path, bytes), path: c.path.to_string(), is_dir: c.is_dir }
        })
        .collect()
}

/// Everything the index holds now, folders marked (tests).
pub(crate) fn entries(ix: &RootIndex) -> (Vec<(String, bool)>, bool) {
    let Ok(d) = ix.data.read() else { return (Vec::new(), false) };
    let list =
        d.files.iter().map(|p| (p.to_string(), false)).chain(d.dirs.iter().map(|p| (p.to_string(), true))).collect();
    (list, d.complete)
}

/// Answers a query from the index of `ix` (what it holds now).
pub(crate) fn query(
    ix: &RootIndex,
    rules: &DenyRules,
    root: &Root,
    query: &str,
    limit: usize,
    dirs: bool,
) -> FsResult<QuickOpenResult> {
    let limit = limit.clamp(1, QUERY_CAP);
    let q = query.trim().replace('\\', "/");
    let data = ix.data.read().map_err(|_| FsErrorCode::Unavailable)?;
    let items = if q.is_empty() {
        // The root's own entries, folders first (the `@` picker before anything is typed).
        let top = |list: &[Box<str>], is_dir: bool| -> Vec<QuickOpenItem> {
            let mut v: Vec<&str> = list.iter().map(AsRef::as_ref).filter(|p: &&str| !p.contains('/')).collect();
            v.sort_unstable_by_key(|p| p.to_lowercase());
            v.into_iter().map(|p| QuickOpenItem { path: p.to_string(), is_dir, positions: Vec::new() }).collect()
        };
        let mut items = if dirs { top(&data.dirs, true) } else { Vec::new() };
        items.extend(top(&data.files, false));
        items.truncate(limit);
        items
    } else {
        rank(&data, &q, limit, dirs)
    };
    // Once more against the rules as they are now (they may have changed since the walk).
    let items = items
        .into_iter()
        .filter(|item| {
            let parts: Vec<&str> = item.path.split('/').collect();
            if parts.iter().any(|p| rules.is_protected_name(p)) {
                return false;
            }
            let mut comps = root.comps.clone();
            comps.extend(parts.iter().map(|p| paths::fold(p)));
            !rules.is_denied(&comps, &[])
        })
        .collect();
    Ok(QuickOpenResult {
        items,
        indexed: u32::try_from(data.len()).unwrap_or(u32::MAX),
        complete: data.complete,
        truncated: data.truncated,
    })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn data(files: &[&str], dirs: &[&str]) -> Data {
        Data {
            files: files.iter().map(|s| (*s).into()).collect(),
            dirs: dirs.iter().map(|s| (*s).into()).collect(),
            complete: true,
            truncated: false,
        }
    }

    #[test]
    fn the_file_name_wins_over_a_spread_match() {
        let d = data(
            &["docs/maintenance/rs.md", "src/main.rs", "crates/x/src/main.rs", "src/domain.rs", "README.md"],
            &["src"],
        );
        let got: Vec<String> = rank(&d, "main.rs", 10, false).into_iter().map(|i| i.path).collect();
        assert_eq!(got[..2], ["src/main.rs".to_string(), "crates/x/src/main.rs".to_string()]);
        let got = rank(&d, "src", 10, true);
        assert!(got.iter().any(|i| i.is_dir && i.path == "src"));
        assert!(rank(&d, "src", 10, false).iter().all(|i| !i.is_dir));
        assert!(rank(&d, "zzz", 10, false).is_empty());
    }

    #[test]
    fn positions_mark_the_name_when_it_matched() {
        let d = data(&["src/lib/main.rs"], &[]);
        let item = rank(&d, "main", 10, false).remove(0);
        assert_eq!(item.positions, [8, 9, 10, 11]);
        // Not ASCII: offsets in UTF-16 units.
        let d = data(&["докум/файл.txt"], &[]);
        let item = rank(&d, "файл", 10, false).remove(0);
        assert_eq!(item.positions, [6, 7, 8, 9]);
    }

    #[test]
    fn several_words_and_folders_match_the_path() {
        let d = data(&["apps/desktop/src/lib/keys.ts", "crates/keys/src/lib.rs"], &[]);
        let got: Vec<String> = rank(&d, "desktop keys", 10, false).into_iter().map(|i| i.path).collect();
        assert_eq!(got, ["apps/desktop/src/lib/keys.ts"]);
        let got: Vec<String> = rank(&d, "keys/src", 10, false).into_iter().map(|i| i.path).collect();
        assert_eq!(got[0], "crates/keys/src/lib.rs");
    }

    #[test]
    fn merge_keeps_order_and_drops_duplicates() {
        let mut list: Vec<Box<str>> = vec!["a".into(), "c".into(), "e".into()];
        merge(&mut list, vec!["d".into(), "a".into(), "b".into(), "d".into()]);
        assert_eq!(list, ["a", "b", "c", "d", "e"].map(Box::<str>::from));
    }

    #[test]
    fn a_removed_folder_takes_its_contents() {
        let removed: HashSet<String> = ["src/old".to_string(), "x.txt".to_string()].into();
        assert!(gone_under("src/old", &removed));
        assert!(gone_under("src/Old/a/b.rs", &removed));
        assert!(gone_under("X.txt", &removed));
        assert!(!gone_under("src/older/a.rs", &removed));
        assert!(!gone_under("src/new.rs", &removed));
    }

    #[test]
    fn watcher_paths_the_walk_never_lists() {
        for p in
            ["node_modules/x/y.js", "a/.git/HEAD", "target/debug/x", ".x.rs.1a2b.monolith-tmp", "web/.svelte-kit/a"]
        {
            assert!(left_out(p), "{p}");
        }
        for p in ["src/target/x.rs", "a/b.rs", "gitx/y"] {
            assert!(!left_out(p), "{p}");
        }
    }

    #[test]
    fn utf16_positions_of_byte_offsets() {
        assert_eq!(utf16_positions("abc", vec![2, 0]), [0, 2]);
        assert_eq!(utf16_positions("я😀b", vec![0, 2, 6]), [0, 1, 3]);
    }
}
