//! One watcher per root.
//!
//! - notify's own `ReadDirectoryChangesW` watcher, one recursive watch per root, and no
//!   debouncer: notify-debouncer-full's Windows file-ID cache walks every root through
//!   junctions, keeps walking new folders and slowed `pnpm install` the most (4.5-4.11).
//! - **Filter first.** The event handler drops `node_modules`, the top-level `target`,
//!   `.git/objects` and generated folders, and every protected name, before anything is
//!   queued; it never opens a file. `.git/HEAD`, `.git/index` and refs only set the batch's
//!   `git` flag.
//! - **Batch.** A leading-edge throttle: the first change goes out at once, the rest wait
//!   until 100 ms after the last batch. A batch holds at most 256 paths; above that it
//!   names the top-level folders that changed.
//! - **Rescans** (the change buffer overflowed) are routine: they go out as a flag, at most
//!   once a second.
//!
//! Idle, each root costs one thread blocked on its channel and notify's own wait.

use std::collections::HashMap;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use monolith_core::RootId;
use monolith_core::workspace::{FsChange, FsChangeBatch, FsChangeKind, FsErrorCode};
use notify::event::{ModifyKind, RenameMode};
use notify::{Config, EventKind, EventKindMask, RecommendedWatcher, RecursiveMode, Watcher};

use crate::deny::DenyRules;
use crate::roots::Root;

pub const THROTTLE: Duration = Duration::from_millis(100);
pub const BATCH_CAP: usize = 256;
pub const RESCAN_EVERY: Duration = Duration::from_secs(1);

/// Folders whose events never reach the UI, at any depth.
pub(crate) const NOISE_ANYWHERE: &[&str] =
    &["NODE_MODULES", "__PYCACHE__", ".SVELTE-KIT", ".VITE", ".TURBO", ".NEXT", ".PYTEST_CACHE"];
/// Folders dropped only at the top of a root (`target` may be a source folder deeper down).
pub(crate) const NOISE_TOP: &[&str] = &["TARGET"];

/// Receives a root's change batches (the shell forwards them to the UI).
pub type Sink = Arc<dyn Fn(FsChangeBatch) + Send + Sync>;

/// A subscription to a root's changes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct WatchId(pub u64);

enum Msg {
    Changes(Vec<FsChange>, bool),
    Rescan,
    Stop,
}

struct RootWatch {
    _watcher: RecommendedWatcher,
    tx: mpsc::Sender<Msg>,
    sinks: Arc<Mutex<Vec<(WatchId, Sink)>>>,
}

impl Drop for RootWatch {
    fn drop(&mut self) {
        let _ = self.tx.send(Msg::Stop);
    }
}

#[derive(Default)]
pub struct Watchers {
    roots: Mutex<HashMap<RootId, RootWatch>>,
    next: Mutex<u64>,
}

/// What a raw path means for the UI.
#[derive(Debug, PartialEq, Eq)]
pub enum Filtered {
    Drop,
    Git,
    Path(String),
}

/// Classifies one event path. `root` is the watched path's components ([`crate::paths::comps`]);
/// `path` an event path. No file is opened.
pub fn classify(rules: &DenyRules, root: &Root, path: &std::path::Path, exempt: &[&[String]]) -> Filtered {
    let Some(s) = path.to_str() else { return Filtered::Drop };
    let comps = crate::paths::comps(s);
    if !root.contains(&comps) {
        return Filtered::Drop;
    }
    let rel_up = &comps[root.comps.len()..];
    if root.is_file {
        return if rel_up.is_empty() { Filtered::Path(String::new()) } else { Filtered::Drop };
    }
    let Some(first) = rel_up.first() else { return Filtered::Drop };
    if first == ".GIT" {
        return match rel_up.get(1).map(String::as_str) {
            Some("HEAD" | "INDEX" | "PACKED-REFS" | "REFS") => Filtered::Git,
            _ => Filtered::Drop,
        };
    }
    if noise(rel_up) || rules.is_denied(&comps, exempt) {
        return Filtered::Drop;
    }
    Filtered::Path(crate::paths::relative_original(s, root.comps.len()))
}

/// A change nobody looks at, by its folded parts below the watched folder.
fn noise(rel_up: &[String]) -> bool {
    rel_up.first().is_some_and(|c| NOISE_TOP.contains(&c.as_str()))
        // ReadDirectoryChangesW may report an 8.3 name (`CREDEN~1.JSO`), which the name rules
        // cannot see through and the handler may not open to expand: dropped.
        || rel_up.iter().any(|c| NOISE_ANYWHERE.contains(&c.as_str()) || looks_short(c))
        // The save path's temp file (`write.rs`) lives for the few milliseconds of a
        // save; the change that matters is the target's.
        || rel_up.last().is_some_and(|c| is_save_temp(c))
}

/// [`noise`] for a path as an event spells it: its parts below the watched folder. The Git
/// view's watch asks it too.
pub fn is_noise(rel: &[&str]) -> bool {
    noise(&rel.iter().map(|c| crate::paths::fold(c)).collect::<Vec<_>>())
}

/// A save's temp name (`.<name>.<hex>.monolith-tmp`), compared as [`crate::paths::comps`]
/// folds it.
pub fn is_save_temp(folded: &str) -> bool {
    folded.ends_with(".MONOLITH-TMP")
}

/// A name shaped like an 8.3 alias: up to 8 characters ending in `~` and digits, then at
/// most 3 after the dot.
pub fn looks_short(name: &str) -> bool {
    let (base, ext) = name.rsplit_once('.').unwrap_or((name, ""));
    let Some((head, digits)) = base.rsplit_once('~') else { return false };
    base.chars().count() <= 8
        && !head.is_empty()
        && !digits.is_empty()
        && digits.bytes().all(|b| b.is_ascii_digit())
        && ext.chars().count() <= 3
}

/// A rename whose event does not say which side the path is (FSEvents on macOS reports the old
/// and the new name alike; ReadDirectoryChangesW says `From` and `To`).
fn unpaired_rename(k: &EventKind) -> bool {
    matches!(k, EventKind::Modify(ModifyKind::Name(RenameMode::Any)))
}

/// Which side of an unpaired rename a path is: the new name when something is there now (its
/// own entry, not followed; nothing is opened), else the old one.
fn rename_side(path: &std::path::Path) -> FsChangeKind {
    if path.symlink_metadata().is_ok() { FsChangeKind::Created } else { FsChangeKind::Removed }
}

fn kind_of(k: &EventKind) -> Option<FsChangeKind> {
    Some(match k {
        EventKind::Create(_) => FsChangeKind::Created,
        EventKind::Remove(_) => FsChangeKind::Removed,
        EventKind::Modify(ModifyKind::Name(RenameMode::From)) => FsChangeKind::Removed,
        EventKind::Modify(ModifyKind::Name(RenameMode::To)) => FsChangeKind::Created,
        EventKind::Modify(_) | EventKind::Any | EventKind::Other => FsChangeKind::Changed,
        EventKind::Access(_) => return None,
    })
}

/// Collects changes between two batches.
#[derive(Default)]
struct Pending {
    order: Vec<String>,
    kinds: HashMap<String, FsChangeKind>,
    git: bool,
    rescan: bool,
}

impl Pending {
    fn is_empty(&self) -> bool {
        self.order.is_empty() && !self.git && !self.rescan
    }

    fn only_rescan(&self) -> bool {
        self.rescan && self.order.is_empty() && !self.git
    }

    fn add(&mut self, c: FsChange) {
        match self.kinds.get(&c.path).copied() {
            None => {
                self.order.push(c.path.clone());
                self.kinds.insert(c.path, c.kind);
            }
            // Created then changed stays created; removed then created is a change.
            Some(FsChangeKind::Created) if c.kind == FsChangeKind::Changed => {}
            Some(FsChangeKind::Removed) if c.kind == FsChangeKind::Created => {
                self.kinds.insert(c.path, FsChangeKind::Changed);
            }
            Some(_) => {
                self.kinds.insert(c.path, c.kind);
            }
        }
    }

    /// The batch so far; the rescan flag goes with it only when `rescan` (else it stays).
    fn take(&mut self, root: &RootId, rescan: bool) -> FsChangeBatch {
        let order = std::mem::take(&mut self.order);
        let mut kinds = std::mem::take(&mut self.kinds);
        let (changes, folders) = if order.len() > BATCH_CAP {
            let mut folders: Vec<String> = Vec::new();
            for p in &order {
                let top = if p.contains('/') { p.split('/').next().unwrap_or("").to_string() } else { String::new() };
                if !folders.contains(&top) {
                    folders.push(top);
                }
            }
            (Vec::new(), folders)
        } else {
            let changes = order
                .into_iter()
                .map(|p| FsChange { kind: kinds.remove(&p).unwrap_or(FsChangeKind::Changed), path: p })
                .collect();
            (changes, Vec::new())
        };
        let batch =
            FsChangeBatch { root: root.clone(), changes, folders, rescan: rescan && self.rescan, git: self.git };
        self.git = false;
        if rescan {
            self.rescan = false;
        }
        batch
    }
}

fn deliver(sinks: &Mutex<Vec<(WatchId, Sink)>>, batch: &FsChangeBatch) {
    let list: Vec<Sink> = match sinks.lock() {
        Ok(s) => s.iter().map(|(_, s)| Arc::clone(s)).collect(),
        Err(_) => return,
    };
    for s in list {
        s(batch.clone());
    }
}

/// The batching loop of one root: leading edge, then at most one batch per [`THROTTLE`];
/// rescans at most once per [`RESCAN_EVERY`].
fn run(root: RootId, rx: mpsc::Receiver<Msg>, sinks: Arc<Mutex<Vec<(WatchId, Sink)>>>) {
    let mut pending = Pending::default();
    let mut last_emit: Option<Instant> = None;
    let mut last_rescan: Option<Instant> = None;
    loop {
        let msg = if pending.is_empty() {
            match rx.recv() {
                Ok(m) => Some(m),
                Err(_) => return,
            }
        } else {
            let now = Instant::now();
            let mut due = last_emit.map_or(now, |t| t + THROTTLE);
            if pending.only_rescan()
                && let Some(t) = last_rescan
            {
                due = due.max(t + RESCAN_EVERY);
            }
            match rx.recv_timeout(due.saturating_duration_since(now)) {
                Ok(m) => Some(m),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        };
        match msg {
            Some(Msg::Stop) => return,
            Some(Msg::Changes(list, git)) => {
                for c in list {
                    pending.add(c);
                }
                pending.git |= git;
            }
            Some(Msg::Rescan) => pending.rescan = true,
            None => {}
        }
        if pending.is_empty() {
            continue;
        }
        let now = Instant::now();
        if last_emit.is_some_and(|t| now < t + THROTTLE) {
            continue;
        }
        // A rescan within a second of the last one waits; the paths go out without it.
        let rescan_now = pending.rescan && last_rescan.is_none_or(|t| now >= t + RESCAN_EVERY);
        if pending.only_rescan() && !rescan_now {
            continue;
        }
        if rescan_now {
            last_rescan = Some(now);
        }
        last_emit = Some(now);
        let batch = pending.take(&root, rescan_now);
        deliver(&sinks, &batch);
    }
}

impl Watchers {
    /// Subscribes `sink` to `root`'s changes, starting its watcher if it has none.
    pub fn watch(
        &self,
        rules: Arc<DenyRules>,
        root: Arc<Root>,
        exempt: Vec<Vec<String>>,
        sink: Sink,
    ) -> Result<WatchId, FsErrorCode> {
        let id = {
            let mut n = self.next.lock().map_err(|_| FsErrorCode::Unavailable)?;
            *n += 1;
            WatchId(*n)
        };
        let mut roots = self.roots.lock().map_err(|_| FsErrorCode::Unavailable)?;
        if let Some(w) = roots.get(&root.id) {
            w.sinks.lock().map_err(|_| FsErrorCode::Unavailable)?.push((id, sink));
            return Ok(id);
        }
        let (tx, rx) = mpsc::channel::<Msg>();
        let sinks = Arc::new(Mutex::new(vec![(id, sink)]));
        let handler_tx = tx.clone();
        let handler_root = Arc::clone(&root);
        let handler = move |res: notify::Result<notify::Event>| {
            let ex: Vec<&[String]> = exempt.iter().map(Vec::as_slice).collect();
            match res {
                Ok(event) => {
                    if event.need_rescan() {
                        let _ = handler_tx.send(Msg::Rescan);
                    }
                    let Some(kind) = kind_of(&event.kind) else { return };
                    let mut changes = Vec::new();
                    let mut git = false;
                    for p in &event.paths {
                        match classify(&rules, &handler_root, p, &ex) {
                            Filtered::Drop => {}
                            Filtered::Git => git = true,
                            Filtered::Path(path) => {
                                let kind = if unpaired_rename(&event.kind) { rename_side(p) } else { kind };
                                changes.push(FsChange { path, kind });
                            }
                        }
                    }
                    if !changes.is_empty() || git {
                        let _ = handler_tx.send(Msg::Changes(changes, git));
                    }
                }
                // notify's errors can name paths: only the fact is passed on.
                Err(_) => {
                    let _ = handler_tx.send(Msg::Rescan);
                }
            }
        };
        let mut watcher = RecommendedWatcher::new(handler, Config::default().with_event_kinds(EventKindMask::CORE))
            .map_err(|_| FsErrorCode::Unavailable)?;
        let (target, mode) = if root.is_file {
            // A picked file: its folder, not recursively (the handler keeps only the file).
            let parent = root.verbatim.rsplit_once('\\').map(|(p, _)| p.to_string()).unwrap_or_default();
            (parent, RecursiveMode::NonRecursive)
        } else {
            (root.verbatim.clone(), RecursiveMode::Recursive)
        };
        watcher.watch(std::path::Path::new(&target), mode).map_err(|_| FsErrorCode::Unavailable)?;
        let loop_sinks = Arc::clone(&sinks);
        let loop_root = root.id.clone();
        std::thread::Builder::new()
            .name("monolith-watch".into())
            .spawn(move || run(loop_root, rx, loop_sinks))
            .map_err(|_| FsErrorCode::Unavailable)?;
        tracing::debug!(root = %root.id, "watching a root");
        roots.insert(root.id.clone(), RootWatch { _watcher: watcher, tx, sinks });
        Ok(id)
    }

    /// Ends a subscription; the root's watcher stops with its last one.
    pub fn unwatch(&self, id: WatchId) {
        let Ok(mut roots) = self.roots.lock() else { return };
        let mut empty = None;
        for (root, w) in roots.iter() {
            if let Ok(mut s) = w.sinks.lock()
                && let Some(at) = s.iter().position(|(i, _)| *i == id)
            {
                s.remove(at);
                if s.is_empty() {
                    empty = Some(root.clone());
                }
                break;
            }
        }
        if let Some(root) = empty {
            roots.remove(&root);
            tracing::debug!(root = %root, "stopped watching a root");
        }
    }

    /// Stops the watchers of these roots (their scope was forgotten) and returns the
    /// subscriptions that ended with them.
    pub fn forget(&self, roots: &[RootId]) -> Vec<WatchId> {
        let mut ended = Vec::new();
        if let Ok(mut r) = self.roots.lock() {
            r.retain(|id, w| {
                let keep = !roots.contains(id);
                if !keep && let Ok(s) = w.sinks.lock() {
                    ended.extend(s.iter().map(|(i, _)| *i));
                }
                keep
            });
        }
        ended
    }

    /// Roots with a running watcher.
    pub fn watched(&self) -> usize {
        self.roots.lock().map(|r| r.len()).unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn noise_is_told_by_the_parts_alone() {
        for rel in [
            &["node_modules", "a", "index.js"][..],
            &["packages", "web", "Node_Modules", "x"],
            &["target", "debug", "x.exe"],
            &["src", ".svelte-kit", "x"],
            &["CREDEN~1.JSO"],
            &["src", ".a.txt.0f.monolith-tmp"],
        ] {
            assert!(is_noise(rel), "{rel:?}");
        }
        for rel in [&["src", "target", "x.rs"][..], &["a.txt"], &[".env"], &["src", "node_modules.md"], &[]] {
            assert!(!is_noise(rel), "{rel:?}");
        }
    }

    #[test]
    fn short_name_shapes() {
        for n in ["CREDEN~1.JSO", "PROGRA~1", "A~12.TXT", "X~1"] {
            assert!(looks_short(n), "{n}");
        }
        for n in ["file.txt", "~1.txt", "notes~.md", "longername~1.txt", "a~1.json", "x~y.txt"] {
            assert!(!looks_short(n), "{n}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn save_temp_files_are_not_news() {
        let temp = crate::write::temp_name("main.rs").unwrap();
        assert!(is_save_temp(&crate::paths::fold(&temp)));
        assert!(!is_save_temp(&crate::paths::fold("main.rs")));
        assert!(!is_save_temp(&crate::paths::fold("monolith-tmp")));
    }

    #[test]
    fn pending_merges_kinds_and_collapses_large_batches() {
        let root = RootId::new("r");
        let mut p = Pending::default();
        p.add(FsChange { path: "a".into(), kind: FsChangeKind::Created });
        p.add(FsChange { path: "a".into(), kind: FsChangeKind::Changed });
        p.add(FsChange { path: "b".into(), kind: FsChangeKind::Removed });
        p.add(FsChange { path: "b".into(), kind: FsChangeKind::Created });
        let b = p.take(&root, true);
        assert_eq!(
            b.changes,
            [
                FsChange { path: "a".into(), kind: FsChangeKind::Created },
                FsChange { path: "b".into(), kind: FsChangeKind::Changed }
            ]
        );
        assert!(p.is_empty());
        for i in 0..300 {
            p.add(FsChange { path: format!("dir{}/f{i}", i % 3), kind: FsChangeKind::Changed });
        }
        p.add(FsChange { path: "top.txt".into(), kind: FsChangeKind::Changed });
        let b = p.take(&root, true);
        assert!(b.changes.is_empty());
        assert_eq!(b.folders, ["dir0", "dir1", "dir2", ""]);
    }
}
