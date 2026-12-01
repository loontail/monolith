//! Watching checkouts.
//!
//! One watcher per set of checkouts, on the outermost folders only. A handle on a folder inside
//! a project would keep everybody from renaming the folders above it, so a nested repository,
//! its `.git` and a submodule's git folder are seen through the folder around them.
//!
//! Every event is sorted by the deepest checkout it belongs to:
//! - below its git folder: index, HEAD, refs, stash, fetch, an operation in progress, settings;
//!   objects, logs, locks and the folders of submodules and linked worktrees are none of these;
//! - below its work tree: a change of the work tree, unless it is noise (the caller's rule) or
//!   inside a folder the top-level `.gitignore` or `info/exclude` ignores.
//!
//! Reports wait for a pause: 120 ms for git folders (1 s at most), 300 ms for work trees (2 s at
//! most). When events were lost, everything counts as changed, at most every two seconds, and
//! less often while that goes on (a build that floods the folder). A watched folder that is
//! deleted ends its watch ([`RepoWatch::ended`]).
//!
//! macOS's watcher (FSEvents) names what changed by its real path (`/private/var/...` for
//! `/var/...`, the target of a linked folder), so there every folder is watched and compared by
//! its real path; the other systems' watchers name it below the folder as it was given.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use notify::event::{ModifyKind, RenameMode};
use notify::{Config, EventKind, EventKindMask, RecommendedWatcher, RecursiveMode, Watcher};

use crate::RepoRoots;
use crate::discover::{self, MAX_DEPTH};

/// What changed in a checkout.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Changed {
    WorkTree,
    Index,
    Head,
    Refs,
    Stash,
    /// An operation began, went on or ended.
    Op,
    Config,
    Fetch,
}

impl Changed {
    pub const ALL: [Changed; 8] = [
        Changed::WorkTree,
        Changed::Index,
        Changed::Head,
        Changed::Refs,
        Changed::Stash,
        Changed::Op,
        Changed::Config,
        Changed::Fetch,
    ];
}

/// What a watch reports.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum News {
    Changed {
        id: String,
        what: Vec<Changed>,
    },
    /// A repository came or went below the folder.
    Repositories,
    /// This checkout is not watched (its folder cannot be, or is gone).
    Lost {
        id: String,
    },
    /// Nor is the folder: what comes and goes in it is not heard of.
    FolderLost,
}

/// A checkout to watch.
#[derive(Clone, Debug)]
pub struct Target {
    pub id: String,
    pub roots: RepoRoots,
    /// `core.ignorecase`.
    pub ignore_case: bool,
}

/// Components below a work tree's top whose changes never matter.
pub type Noise = Arc<dyn Fn(&[&str]) -> bool + Send + Sync>;
pub type Sink = Arc<dyn Fn(News) + Send + Sync>;

const GIT_QUIET: Duration = Duration::from_millis(120);
const GIT_MAX: Duration = Duration::from_secs(1);
const WORK_QUIET: Duration = Duration::from_millis(300);
const WORK_MAX: Duration = Duration::from_secs(2);
const REPOS_QUIET: Duration = Duration::from_millis(500);
const REPOS_MAX: Duration = Duration::from_secs(3);
/// After lost events everything is reported, at most this often; each time events are lost
/// again soon after, half as often.
const LOST_EVERY: Duration = Duration::from_secs(2);
const LOST_SELDOM: Duration = Duration::from_secs(8);
/// New folders looked into for a repository, per report.
const MAX_CREATED: usize = 64;
/// The watcher names what changed by its real path (module docs).
const BY_REAL_PATH: bool = cfg!(target_os = "macos");

/// A folder as the watcher names what is in it.
fn watched_form(path: &Path) -> PathBuf {
    if BY_REAL_PATH { crate::reach::real(path) } else { path.to_path_buf() }
}

/// The components of a path in lower case, without the verbatim prefix.
fn folded(path: &Path) -> Vec<String> {
    let text = path.to_string_lossy();
    let text = text.strip_prefix(r"\\?\").unwrap_or(&text);
    text.split(['/', '\\']).filter(|c| !c.is_empty()).map(str::to_lowercase).collect()
}

/// The components of a path as written.
fn plain(path: &Path) -> Vec<String> {
    let text = path.to_string_lossy();
    let text = text.strip_prefix(r"\\?\").unwrap_or(&text);
    text.split(['/', '\\']).filter(|c| !c.is_empty()).map(str::to_string).collect()
}

/// What of `path` is below `root`.
fn below<'a>(path: &'a [String], root: &[String]) -> Option<&'a [String]> {
    path.strip_prefix(root)
}

/// What a name inside a git folder stands for (`rel` in lower case).
fn git_kind(rel: &[String]) -> Option<Changed> {
    let first = rel.first()?.as_str();
    if rel.last().is_some_and(|l| l.ends_with(".lock")) {
        return None;
    }
    let only = rel.len() == 1;
    match first {
        "index" if only => Some(Changed::Index),
        "head" | "orig_head" if only => Some(Changed::Head),
        "fetch_head" if only => Some(Changed::Fetch),
        "packed-refs" | "shallow" if only => Some(Changed::Refs),
        "refs" if rel.get(1).is_some_and(|r| r == "stash") => Some(Changed::Stash),
        "refs" if rel.len() > 1 => Some(Changed::Refs),
        "reftable" => Some(Changed::Refs),
        "logs" => {
            let stash = rel.len() == 3 && rel[1] == "refs" && rel[2] == "stash";
            stash.then_some(Changed::Stash)
        }
        "cherry_pick_head" | "revert_head" | "sequencer" | "squash_msg" => Some(Changed::Op),
        f if f.starts_with("merge_") || f.starts_with("rebase-") || f.starts_with("bisect_") => Some(Changed::Op),
        f if only && (f == "config" || f.starts_with("config.")) => Some(Changed::Config),
        _ => None,
    }
}

struct Checkout {
    id: String,
    top: Vec<String>,
    git_dir: Vec<String>,
    common_dir: Vec<String>,
    roots: RepoRoots,
    ignore_case: bool,
}

impl Checkout {
    fn new(target: Target) -> Checkout {
        Checkout {
            top: folded(&watched_form(&target.roots.top_level)),
            git_dir: folded(&watched_form(&target.roots.git_dir)),
            common_dir: folded(&watched_form(&target.roots.common_dir)),
            id: target.id,
            roots: target.roots,
            ignore_case: target.ignore_case,
        }
    }

    fn is_linked(&self) -> bool {
        self.git_dir != self.common_dir
    }

    /// Its work tree or its git folder is watched through `root`.
    fn is_seen_through(&self, root: &[String]) -> bool {
        below(&self.top, root).is_some() || below(&self.git_dir, root).is_some()
    }

    /// The folders ignored at the top level.
    fn ignored(&self) -> Gitignore {
        let mut builder = GitignoreBuilder::new(&self.roots.top_level);
        // Errors are lines that are no patterns; the rest counts.
        let _ = builder.case_insensitive(self.ignore_case);
        builder.add(self.roots.common_dir.join("info").join("exclude"));
        builder.add(self.roots.top_level.join(".gitignore"));
        builder.build().unwrap_or_else(|_| Gitignore::empty())
    }

    /// What a path in this checkout's git folders stands for; `None` when it is not there.
    fn git_change(&self, path: &[String]) -> Option<Option<Changed>> {
        if let Some(rel) = below(path, &self.git_dir) {
            let others = ["objects", "lfs", "modules", "worktrees"];
            if rel.first().is_some_and(|f| others.contains(&f.as_str())) {
                return Some(None);
            }
            return Some(git_kind(rel));
        }
        if self.is_linked()
            && let Some(rel) = below(path, &self.common_dir)
        {
            // Shared by every worktree; HEAD and the index are each one's own.
            let shared = matches!(git_kind(rel), Some(Changed::Refs | Changed::Stash | Changed::Config));
            return Some(git_kind(rel).filter(|_| shared));
        }
        None
    }
}

/// What an event means.
#[derive(Debug, PartialEq, Eq)]
enum Meaning {
    /// The checkout at this position changed.
    Change(usize, Changed),
    /// A repository came or went.
    Repositories,
    /// A new folder, which may hold a repository.
    Created(PathBuf),
}

struct Classifier {
    folder: Option<Vec<String>>,
    checkouts: Vec<Checkout>,
    ignored: RwLock<Vec<Gitignore>>,
    noise: Noise,
}

/// The entry came, went or was renamed (as opposed to written).
fn is_entry_change(kind: &EventKind) -> bool {
    matches!(kind, EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(_)))
}

/// A rename the watcher could not pair (FSEvents): what is at its path now came, what is not
/// went.
fn unpaired(kind: &EventKind) -> bool {
    matches!(kind, EventKind::Modify(ModifyKind::Name(RenameMode::Any)))
}

fn is_gone(kind: &EventKind, path: &Path) -> bool {
    matches!(kind, EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(RenameMode::From)))
        || unpaired(kind) && std::fs::symlink_metadata(path).is_err()
}

fn is_new(kind: &EventKind, path: &Path) -> bool {
    matches!(kind, EventKind::Create(_) | EventKind::Modify(ModifyKind::Name(RenameMode::To)))
        || unpaired(kind) && std::fs::symlink_metadata(path).is_ok()
}

impl Classifier {
    fn new(folder: Option<&Path>, targets: Vec<Target>, noise: Noise) -> Classifier {
        let checkouts: Vec<Checkout> = targets.into_iter().map(Checkout::new).collect();
        let ignored = RwLock::new(checkouts.iter().map(Checkout::ignored).collect());
        Classifier { folder: folder.map(|f| folded(&watched_form(f))), checkouts, ignored, noise }
    }

    /// The checkouts watched through `root`.
    fn seen_through(&self, root: &[String]) -> Vec<usize> {
        self.checkouts.iter().enumerate().filter(|(_, c)| c.is_seen_through(root)).map(|(at, _)| at).collect()
    }

    /// Reads the ignore rules of one checkout again.
    fn reload(&self, at: usize) {
        let fresh = self.checkouts[at].ignored();
        if let Ok(mut all) = self.ignored.write() {
            all[at] = fresh;
        }
    }

    fn classify(&self, kind: &EventKind, path: &Path, out: &mut Vec<Meaning>) {
        let comps = folded(path);
        // A repository came, went, or was moved with a folder above it.
        if let Some(folder) = &self.folder
            && is_entry_change(kind)
            && let Some(rel) = below(&comps, folder)
        {
            let dot_git = rel.last().is_some_and(|l| l == ".git") && rel.len() <= MAX_DEPTH + 1;
            let held = is_gone(kind, path)
                && self
                    .checkouts
                    .iter()
                    .any(|c| below(&c.top, &comps).is_some() || below(&c.git_dir, &comps).is_some());
            if dot_git || held {
                out.push(Meaning::Repositories);
            }
        }
        let mut in_git_folder = false;
        for (at, c) in self.checkouts.iter().enumerate() {
            if let Some(change) = c.git_change(&comps) {
                in_git_folder = true;
                if let Some(change) = change {
                    out.push(Meaning::Change(at, change));
                }
            }
        }
        if in_git_folder || comps.iter().any(|c| c == ".git") {
            return;
        }
        // The deepest checkout around it.
        let owner = self
            .checkouts
            .iter()
            .enumerate()
            .filter(|(_, c)| below(&comps, &c.top).is_some())
            .max_by_key(|(_, c)| c.top.len());
        let Some((at, c)) = owner else {
            self.maybe_created(kind, path, &comps, None, out);
            return;
        };
        let rel = plain(path);
        let rel: Vec<&str> = rel.iter().skip(c.top.len()).map(String::as_str).collect();
        if rel.is_empty() || (self.noise)(&rel) || self.is_ignored(at, &rel, path) {
            return;
        }
        out.push(Meaning::Change(at, Changed::WorkTree));
        self.maybe_created(kind, path, &comps, Some(&rel), out);
    }

    /// A folder that was made or moved in below the project: it may hold a repository.
    fn maybe_created(
        &self,
        kind: &EventKind,
        path: &Path,
        comps: &[String],
        rel: Option<&[&str]>,
        out: &mut Vec<Meaning>,
    ) {
        let Some(folder) = &self.folder else { return };
        let Some(inside) = below(comps, folder) else { return };
        if !is_new(kind, path) || inside.is_empty() || inside.len() > MAX_DEPTH {
            return;
        }
        let noisy = match rel {
            Some(_) => false,
            None => {
                let rel = plain(path);
                let rel: Vec<&str> = rel.iter().skip(folder.len()).map(String::as_str).collect();
                (self.noise)(&rel)
            }
        };
        if !noisy {
            out.push(Meaning::Created(path.to_path_buf()));
        }
    }

    /// Inside (or itself) a folder the checkout ignores.
    fn is_ignored(&self, at: usize, rel: &[&str], path: &Path) -> bool {
        let Ok(all) = self.ignored.read() else { return false };
        let Some(rules) = all.get(at) else { return false };
        if rules.is_empty() {
            return false;
        }
        let mut dir = PathBuf::new();
        for (i, part) in rel.iter().enumerate() {
            dir.push(part);
            if !rules.matched(&dir, true).is_ignore() {
                continue;
            }
            // The entry itself counts only when it is a folder.
            if i + 1 < rel.len() || path.is_dir() {
                return true;
            }
        }
        false
    }
}

enum Msg {
    Means(Vec<Meaning>),
    Reload(usize),
    /// Events were lost.
    Lost,
    /// These checkouts are not watched any more, and whether the folder is not.
    Ended(Vec<usize>, bool),
    Stop,
}

/// A wait for quiet: due a while after the last event, and at most so long after the first.
#[derive(Default, Clone, Copy)]
struct Pause {
    first: Option<Instant>,
    last: Option<Instant>,
}

impl Pause {
    fn hit(&mut self, now: Instant) {
        self.first.get_or_insert(now);
        self.last = Some(now);
    }

    fn due(&self, quiet: Duration, max: Duration) -> Option<Instant> {
        Some((self.last? + quiet).min(self.first? + max))
    }
}

#[derive(Default, Clone)]
struct Pending {
    what: BTreeSet<Changed>,
    git: Pause,
    work: Pause,
}

impl Pending {
    fn due(&self) -> Option<Instant> {
        let git = self.git.due(GIT_QUIET, GIT_MAX);
        let work = self.work.due(WORK_QUIET, WORK_MAX);
        match (git, work) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        }
    }
}

struct Batcher {
    classifier: Arc<Classifier>,
    sink: Sink,
    pending: Vec<Pending>,
    repos: Pause,
    created: BTreeSet<PathBuf>,
    lost: bool,
    lost_at: Option<Instant>,
    lost_wait: Duration,
}

impl Batcher {
    fn take(&mut self, means: Vec<Meaning>) {
        let now = Instant::now();
        for m in means {
            match m {
                Meaning::Change(at, what) => {
                    let Some(p) = self.pending.get_mut(at) else { continue };
                    p.what.insert(what);
                    if what == Changed::WorkTree { p.work.hit(now) } else { p.git.hit(now) }
                }
                Meaning::Repositories => self.repos.hit(now),
                Meaning::Created(path) => {
                    if self.created.len() < MAX_CREATED {
                        self.created.insert(path);
                    }
                }
            }
        }
    }

    /// When the next report is due.
    fn due(&self) -> Option<Instant> {
        let lost = self.lost.then(|| self.lost_at.map_or_else(Instant::now, |t| t + self.lost_wait));
        self.pending.iter().filter_map(Pending::due).chain(self.repos.due(REPOS_QUIET, REPOS_MAX)).chain(lost).min()
    }

    fn report(&mut self) {
        let now = Instant::now();
        if self.lost && self.lost_at.is_none_or(|t| now >= t + self.lost_wait) {
            self.lost = false;
            let again = self.lost_at.is_some_and(|t| now < t + 3 * self.lost_wait);
            self.lost_wait = if again { (2 * self.lost_wait).min(LOST_SELDOM) } else { LOST_EVERY };
            self.lost_at = Some(now);
            for p in &mut self.pending {
                p.what.extend(Changed::ALL);
                p.git.hit(now - GIT_MAX);
            }
            self.repos.hit(now);
        }
        // A folder that came with a repository in it.
        let created = std::mem::take(&mut self.created);
        if created.iter().any(|dir| discover::has_git(dir)) {
            self.repos.hit(now);
        }
        for (at, p) in self.pending.iter_mut().enumerate() {
            if p.due().is_some_and(|d| d <= now) {
                let what: Vec<Changed> = std::mem::take(p).what.into_iter().collect();
                (self.sink)(News::Changed { id: self.classifier.checkouts[at].id.clone(), what });
            }
        }
        if self.repos.due(REPOS_QUIET, REPOS_MAX).is_some_and(|d| d <= now) {
            self.repos = Pause::default();
            (self.sink)(News::Repositories);
        }
    }

    fn run(mut self, rx: &mpsc::Receiver<Msg>) {
        loop {
            let msg = match self.due() {
                None if self.created.is_empty() => rx.recv().ok(),
                due => {
                    let wait = due.map_or(GIT_QUIET, |d| d.saturating_duration_since(Instant::now()));
                    match rx.recv_timeout(wait) {
                        Ok(m) => Some(m),
                        Err(RecvTimeoutError::Timeout) => {
                            self.report();
                            continue;
                        }
                        Err(RecvTimeoutError::Disconnected) => None,
                    }
                }
            };
            match msg {
                Some(Msg::Means(means)) => self.take(means),
                Some(Msg::Reload(at)) => self.classifier.reload(at),
                Some(Msg::Lost) => self.lost = true,
                Some(Msg::Ended(all, folder)) => {
                    for at in all {
                        (self.sink)(News::Lost { id: self.classifier.checkouts[at].id.clone() });
                    }
                    if folder {
                        (self.sink)(News::FolderLost);
                    }
                }
                Some(Msg::Stop) | None => return,
            }
            // A stream of events without a pause still reports in time.
            if self.due().is_some_and(|d| d <= Instant::now()) {
                self.report();
            }
        }
    }
}

/// The folders none of the others holds.
fn outermost(folders: &[PathBuf]) -> Vec<PathBuf> {
    let mut out: Vec<(Vec<String>, PathBuf)> = Vec::new();
    let mut all: Vec<(Vec<String>, &PathBuf)> = folders.iter().map(|f| (folded(f), f)).collect();
    all.sort_by_key(|(c, _)| c.len());
    for (comps, folder) in all {
        if !out.iter().any(|(o, _)| below(&comps, o).is_some()) {
            out.push((comps, folder.clone()));
        }
    }
    out.into_iter().map(|(_, f)| f).collect()
}

/// A running watch; dropping it ends it.
pub struct RepoWatch {
    _watcher: Option<RecommendedWatcher>,
    tx: mpsc::Sender<Msg>,
    ended: Arc<AtomicBool>,
    folder: Arc<AtomicBool>,
}

impl Drop for RepoWatch {
    fn drop(&mut self) {
        let _ = self.tx.send(Msg::Stop);
    }
}

impl RepoWatch {
    /// Something of it is not watched any more (a watched folder was deleted): a new watch sees
    /// what is there now.
    pub fn ended(&self) -> bool {
        self.ended.load(Ordering::SeqCst)
    }

    /// Repositories that come and go in the folder are heard of.
    pub fn watches_folder(&self) -> bool {
        self.folder.load(Ordering::SeqCst)
    }

    /// Watches `targets`, and `folder` for repositories that come and go in it. A checkout whose
    /// folders cannot be watched is reported as [`News::Lost`] at once, and the folder as
    /// [`News::FolderLost`].
    pub fn start(folder: Option<&Path>, targets: Vec<Target>, noise: Noise, sink: Sink) -> std::io::Result<RepoWatch> {
        let classifier = Classifier::new(folder, targets, noise);
        let mut folders: Vec<PathBuf> = folder.iter().map(|f| watched_form(f)).collect();
        for c in &classifier.checkouts {
            folders.extend([&c.roots.top_level, &c.roots.git_dir, &c.roots.common_dir].map(|p| watched_form(p)));
        }
        let classifier = Arc::new(classifier);
        let (tx, rx) = mpsc::channel::<Msg>();
        let handler_tx = tx.clone();
        let handler_rules = Arc::clone(&classifier);
        let exclude: Vec<(usize, Vec<String>, Vec<String>)> = classifier
            .checkouts
            .iter()
            .enumerate()
            .map(|(at, c)| {
                let mut gitignore = c.top.clone();
                gitignore.push(".gitignore".into());
                let mut exclude = c.common_dir.clone();
                exclude.extend(["info".to_string(), "exclude".to_string()]);
                (at, gitignore, exclude)
            })
            .collect();
        let folders = outermost(&folders);
        let watched: Vec<Vec<String>> = folders.iter().map(|f| folded(f)).collect();
        let ended = Arc::new(AtomicBool::new(false));
        let watches_folder = Arc::new(AtomicBool::new(folder.is_some()));
        let (handler_ended, handler_folder) = (Arc::clone(&ended), Arc::clone(&watches_folder));
        let below_of = Arc::clone(&classifier);
        // Says that the watch of `root` ended.
        let end = move |tx: &mpsc::Sender<Msg>, root: &[String]| {
            handler_ended.store(true, Ordering::SeqCst);
            let folder = below_of.folder.as_ref().is_some_and(|f| below(f, root).is_some());
            let was = folder && handler_folder.swap(false, Ordering::SeqCst);
            let _ = tx.send(Msg::Ended(below_of.seen_through(root), was));
        };
        let handler = move |res: notify::Result<notify::Event>| match res {
            Ok(event) => {
                if event.need_rescan() {
                    let _ = handler_tx.send(Msg::Lost);
                }
                if matches!(event.kind, EventKind::Access(_)) {
                    return;
                }
                let mut means = Vec::new();
                for path in &event.paths {
                    let comps = folded(path);
                    if is_gone(&event.kind, path) && watched.contains(&comps) {
                        end(&handler_tx, &comps);
                    }
                    for (at, gitignore, exclude) in &exclude {
                        if comps == *gitignore || comps == *exclude {
                            let _ = handler_tx.send(Msg::Reload(*at));
                            means.push(Meaning::Change(*at, Changed::WorkTree));
                        }
                    }
                    handler_rules.classify(&event.kind, path, &mut means);
                }
                if !means.is_empty() {
                    let _ = handler_tx.send(Msg::Means(means));
                }
            }
            Err(e) => {
                let _ = handler_tx.send(Msg::Lost);
                let named: Vec<Vec<String>> = e.paths.iter().map(|p| folded(p)).collect();
                for root in watched.iter().filter(|r| named.is_empty() || named.contains(r)) {
                    end(&handler_tx, root);
                }
            }
        };
        let config = Config::default().with_event_kinds(EventKindMask::CORE);
        let mut watcher = RecommendedWatcher::new(handler, config).ok();
        let mut lost: Vec<Vec<String>> = Vec::new();
        for folder in &folders {
            let watched = watcher.as_mut().is_some_and(|w| w.watch(folder, RecursiveMode::Recursive).is_ok());
            if !watched {
                lost.push(folded(folder));
            }
        }
        for c in &classifier.checkouts {
            if lost.iter().any(|l| c.is_seen_through(l)) {
                sink(News::Lost { id: c.id.clone() });
            }
        }
        if classifier.folder.as_ref().is_some_and(|f| lost.iter().any(|l| below(f, l).is_some())) {
            watches_folder.store(false, Ordering::SeqCst);
            sink(News::FolderLost);
        }
        let batcher = Batcher {
            pending: vec![Pending::default(); classifier.checkouts.len()],
            classifier,
            sink,
            repos: Pause::default(),
            created: BTreeSet::new(),
            lost: false,
            lost_at: None,
            lost_wait: LOST_EVERY,
        };
        std::thread::Builder::new().name("monolith-git-watch".into()).spawn(move || batcher.run(&rx))?;
        Ok(RepoWatch { _watcher: watcher, tx, ended, folder: watches_folder })
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::run::Git;
    use crate::testing::{commit_all, git, git_ok, init_repo};
    use notify::event::{CreateKind, DataChange, RemoveKind};

    fn target(git: &Git, id: &str, dir: &Path) -> Target {
        let c = git.checkout(dir).unwrap();
        Target { id: id.into(), roots: c.roots.clone(), ignore_case: c.config.bool("core.ignorecase") == Some(true) }
    }

    fn quiet() -> Noise {
        Arc::new(|rel: &[&str]| rel.iter().any(|c| c.eq_ignore_ascii_case("node_modules")))
    }

    fn classifier(folder: Option<&Path>, targets: Vec<Target>) -> Classifier {
        Classifier::new(folder, targets, quiet())
    }

    const WRITE: EventKind = EventKind::Modify(ModifyKind::Data(DataChange::Any));
    const MADE: EventKind = EventKind::Create(CreateKind::Any);
    const GONE: EventKind = EventKind::Remove(RemoveKind::Any);

    fn means(c: &Classifier, kind: &EventKind, path: &Path) -> Vec<String> {
        let mut out = Vec::new();
        c.classify(kind, path, &mut out);
        out.into_iter()
            .map(|m| match m {
                Meaning::Change(at, what) => format!("{} {what:?}", c.checkouts[at].id),
                Meaning::Repositories => "repositories".into(),
                Meaning::Created(_) => "created".into(),
            })
            .collect()
    }

    #[test]
    fn names_in_a_git_folder() {
        let kind = |p: &str| git_kind(&p.split('/').map(str::to_lowercase).collect::<Vec<_>>());
        for (path, what) in [
            ("index", Some(Changed::Index)),
            ("HEAD", Some(Changed::Head)),
            ("ORIG_HEAD", Some(Changed::Head)),
            ("refs/heads/main", Some(Changed::Refs)),
            ("refs/remotes/origin/x/y", Some(Changed::Refs)),
            ("packed-refs", Some(Changed::Refs)),
            ("refs/stash", Some(Changed::Stash)),
            ("logs/refs/stash", Some(Changed::Stash)),
            ("FETCH_HEAD", Some(Changed::Fetch)),
            ("MERGE_HEAD", Some(Changed::Op)),
            ("CHERRY_PICK_HEAD", Some(Changed::Op)),
            ("REVERT_HEAD", Some(Changed::Op)),
            ("sequencer/todo", Some(Changed::Op)),
            ("rebase-merge/msgnum", Some(Changed::Op)),
            ("rebase-apply/next", Some(Changed::Op)),
            ("BISECT_LOG", Some(Changed::Op)),
            ("config", Some(Changed::Config)),
            ("config.worktree", Some(Changed::Config)),
            ("index.lock", None),
            ("refs/heads/main.lock", None),
            ("config.lock", None),
            ("logs/HEAD", None),
            ("COMMIT_EDITMSG", None),
            ("hooks/pre-commit", None),
            ("refs", None),
        ] {
            assert_eq!(kind(path), what, "{path}");
        }
    }

    #[test]
    fn events_go_to_the_checkout_they_belong_to() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let root = init_repo(&git, &tmp.path().join("proj"));
        let nested = init_repo(&git, &root.join("libs").join("inner"));
        let lib = init_repo(&git, &tmp.path().join("lib"));
        let url = lib.display().to_string();
        git_ok(&git, &root, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", &url, "sub"]);
        let linked = tmp.path().join("linked");
        git_ok(&git, &root, &["worktree", "add", "-q", "-b", "side", &linked.display().to_string()]);
        std::fs::create_dir_all(root.join("target")).unwrap();
        let c = classifier(
            Some(&root),
            vec![
                target(&git, "root", &root),
                target(&git, "nested", &nested),
                target(&git, "sub", &root.join("sub")),
                target(&git, "linked", &linked),
            ],
        );
        let at = |path: &str| means(&c, &WRITE, &root.join(crate::native_path(path)));
        assert_eq!(at("src/lib.rs"), ["root WorkTree"]);
        assert_eq!(at("SRC/Lib.rs"), ["root WorkTree"], "case aside");
        assert_eq!(at("libs/inner/src/lib.rs"), ["nested WorkTree"]);
        assert_eq!(at("sub/README.md"), ["sub WorkTree"]);
        assert_eq!(at(".git/index"), ["root Index"]);
        assert_eq!(at(".git/HEAD"), ["root Head"]);
        // Refs and settings are shared with the linked worktree.
        assert_eq!(at(".git/refs/heads/main"), ["root Refs", "linked Refs"]);
        assert_eq!(at(".git/packed-refs"), ["root Refs", "linked Refs"]);
        assert_eq!(at(".git/config"), ["root Config", "linked Config"]);
        assert_eq!(at(".git/logs/refs/stash"), ["root Stash", "linked Stash"]);
        // The linked worktree's own HEAD and index, and the submodule's, are not the root's.
        assert_eq!(at(".git/worktrees/linked/index"), ["linked Index"]);
        assert_eq!(at(".git/worktrees/linked/HEAD"), ["linked Head"]);
        assert_eq!(at(".git/modules/sub/index"), ["sub Index"]);
        assert_eq!(at("libs/inner/.git/HEAD"), ["nested Head"]);
        assert_eq!(means(&c, &WRITE, &linked.join("src").join("lib.rs")), ["linked WorkTree"]);
        // Nothing to say.
        for quiet in [
            ".git/objects/ab/cd",
            ".git/index.lock",
            ".git",
            ".git/logs/HEAD",
            "target/debug/x.o",
            "target",
            "node_modules/a/b.js",
            "libs/inner/node_modules/x",
        ] {
            assert!(at(quiet).is_empty(), "{quiet}: {:?}", at(quiet));
        }
        // An ignored file outside an ignored folder may be tracked all the same.
        assert_eq!(at("a.local"), ["root WorkTree"]);
        // Repositories that come, go or are moved along.
        let entry = |kind: &EventKind, path: &str| means(&c, kind, &root.join(crate::native_path(path)));
        assert_eq!(entry(&MADE, "new/.git"), ["repositories"]);
        assert_eq!(entry(&GONE, "libs/inner/.git"), ["repositories"]);
        assert!(entry(&GONE, "libs").contains(&"repositories".to_string()));
        assert_eq!(entry(&MADE, "fresh"), ["root WorkTree", "created"]);
        assert!(entry(&MADE, "a/b/c/d/e/.git").is_empty(), "deeper than repositories are looked for");
        assert!(entry(&MADE, "node_modules/x").is_empty());
    }

    #[test]
    fn a_project_in_a_folder_of_a_repository_sees_its_git_folder() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let root = init_repo(&git, &tmp.path().join("repo"));
        let c = classifier(Some(&root.join("src")), vec![target(&git, "root", &root)]);
        assert_eq!(means(&c, &WRITE, &root.join(".git").join("HEAD")), ["root Head"]);
        assert_eq!(means(&c, &WRITE, &root.join("README.md")), ["root WorkTree"]);
        assert_eq!(means(&c, &MADE, &root.join("src").join("x").join(".git")), ["repositories"]);
        assert!(means(&c, &MADE, &root.join("other").join(".git")).is_empty(), "not below the project");
    }

    #[test]
    fn only_the_outermost_folders_are_watched() {
        let p = |s: &str| PathBuf::from(s);
        let got = outermost(&[p(r"C:\a\b\.git"), p(r"C:\a"), p(r"c:\A\b"), p(r"D:\x\.git"), p(r"D:\x2")]);
        let mut got: Vec<String> = got.iter().map(|g| g.display().to_string()).collect();
        got.sort();
        assert_eq!(got, [r"C:\a", r"D:\x2", r"D:\x\.git"]);
    }

    /// Collects the news of a running watch.
    struct Heard(Arc<std::sync::Mutex<Vec<News>>>);

    impl Heard {
        fn new() -> (Heard, Sink) {
            let list = Arc::new(std::sync::Mutex::new(Vec::new()));
            let into = Arc::clone(&list);
            (Heard(list), Arc::new(move |n| into.lock().unwrap().push(n)))
        }

        fn what(&self, id: &str) -> BTreeSet<Changed> {
            let list = self.0.lock().unwrap();
            list.iter()
                .filter_map(|n| match n {
                    News::Changed { id: i, what } if i == id => Some(what.clone()),
                    _ => None,
                })
                .flatten()
                .collect()
        }

        fn reports(&self) -> usize {
            self.0.lock().unwrap().iter().filter(|n| matches!(n, News::Changed { .. })).count()
        }

        fn clear(&self) {
            // Let what is under way arrive first.
            std::thread::sleep(WORK_QUIET * 3);
            self.0.lock().unwrap().clear();
        }

        fn wait(&self, what: &str, f: impl Fn(&Heard) -> bool) {
            let until = Instant::now() + Duration::from_secs(15);
            while !f(self) {
                assert!(Instant::now() < until, "{what}: {:?}", self.0.lock().unwrap());
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }

    #[test]
    fn a_running_watch_reports_work_commits_and_bursts_in_few_reports() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let root = init_repo(&git, &tmp.path().join("proj"));
        let linked = tmp.path().join("linked");
        git_ok(&git, &root, &["worktree", "add", "-q", "-b", "side", &linked.display().to_string()]);
        let (heard, sink) = Heard::new();
        let targets = vec![target(&git, "root", &root), target(&git, "linked", &linked)];
        let watch = RepoWatch::start(Some(&root), targets, quiet(), sink).unwrap();
        std::thread::sleep(Duration::from_millis(200));

        std::fs::write(root.join("README.md"), "changed\n").unwrap();
        heard.wait("a change of the work tree", |h| h.what("root").contains(&Changed::WorkTree));
        heard.clear();
        // Staging is the index; it moves no ref.
        git_ok(&git, &root, &["add", "-A"]);
        heard.wait("the index", |h| h.what("root").contains(&Changed::Index));
        assert!(!heard.what("root").contains(&Changed::Refs), "{:?}", heard.what("root"));
        heard.clear();
        git_ok(&git, &root, &["commit", "-q", "-m", "x"]);
        heard.wait("a commit", |h| h.what("root").contains(&Changed::Refs));
        // The linked worktree's own files and HEAD.
        heard.clear();
        std::fs::write(linked.join("README.md"), "side\n").unwrap();
        commit_all(&git, &linked, "in the worktree");
        heard.wait("the linked worktree", |h| {
            let w = h.what("linked");
            w.contains(&Changed::WorkTree) && w.contains(&Changed::Index) && w.contains(&Changed::Refs)
        });
        assert!(!heard.what("root").contains(&Changed::Index), "{:?}", heard.what("root"));
        // A burst of 200 changes is a few reports.
        heard.clear();
        for i in 0..200 {
            std::fs::write(root.join(format!("f{i}.txt")), "x").unwrap();
        }
        heard.wait("the burst", |h| h.what("root").contains(&Changed::WorkTree));
        std::thread::sleep(WORK_MAX);
        assert!(heard.reports() <= 3, "{} reports", heard.reports());
        // A repository is made below: the list is to be read again.
        heard.clear();
        let inner = root.join("inner");
        std::fs::create_dir_all(&inner).unwrap();
        git_ok(&git, &inner, &["init", "-q"]);
        heard.wait("a new repository", |h| h.0.lock().unwrap().contains(&News::Repositories));
        // The folder above a watched checkout can still be renamed, and that is news too.
        heard.clear();
        std::fs::create_dir_all(root.join("libs")).unwrap();
        drop(watch);
        let moved = init_repo(&git, &root.join("libs").join("moved"));
        let (heard, sink) = Heard::new();
        let targets = vec![target(&git, "root", &root), target(&git, "moved", &moved)];
        let watch = RepoWatch::start(Some(&root), targets, quiet(), sink).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        std::fs::rename(root.join("libs"), root.join("libraries")).expect("no handle inside keeps the folder");
        heard.wait("a moved repository", |h| h.0.lock().unwrap().contains(&News::Repositories));
        drop(watch);
    }

    #[test]
    fn a_watched_folder_that_is_deleted_ends_its_watch_and_says_so() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let root = init_repo(&git, &tmp.path().join("proj"));
        let other = init_repo(&git, &tmp.path().join("other"));
        let (heard, sink) = Heard::new();
        let targets = vec![target(&git, "root", &root), target(&git, "other", &other)];
        let watch = RepoWatch::start(Some(&root), targets, quiet(), sink).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        assert!(!watch.ended());
        // Somebody else may hold a file of it for a moment.
        for _ in 0..50 {
            if std::fs::remove_dir_all(&root).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        heard.wait("the end", |h| h.0.lock().unwrap().contains(&News::Lost { id: "root".into() }));
        heard.wait("the list", |h| h.0.lock().unwrap().contains(&News::Repositories));
        assert!(watch.ended());
        assert!(!heard.0.lock().unwrap().contains(&News::Lost { id: "other".into() }));
        // The other one is still watched.
        std::fs::write(other.join("README.md"), "changed\n").unwrap();
        heard.wait("the other one", |h| h.what("other").contains(&Changed::WorkTree));
    }

    #[test]
    fn lost_events_are_reported_less_often_while_they_go_on() {
        let reports = Arc::new(std::sync::Mutex::new(0));
        let count = Arc::clone(&reports);
        let mut b = Batcher {
            classifier: Arc::new(classifier(None, Vec::new())),
            sink: Arc::new(move |_| *count.lock().unwrap() += 1),
            pending: Vec::new(),
            repos: Pause::default(),
            created: BTreeSet::new(),
            lost: false,
            lost_at: None,
            lost_wait: LOST_EVERY,
        };
        let lose = |b: &mut Batcher, since: Option<Duration>| {
            b.lost = true;
            b.lost_at = since.and_then(|s| Instant::now().checked_sub(s));
            b.report();
            (b.lost, b.lost_wait)
        };
        assert_eq!(lose(&mut b, None), (false, LOST_EVERY), "at once");
        assert_eq!(lose(&mut b, Some(LOST_EVERY / 2)), (true, LOST_EVERY), "not before its time");
        assert_eq!(lose(&mut b, Some(LOST_EVERY)), (false, 2 * LOST_EVERY));
        assert_eq!(lose(&mut b, Some(2 * LOST_EVERY)), (false, LOST_SELDOM));
        assert_eq!(lose(&mut b, Some(LOST_SELDOM)), (false, LOST_SELDOM));
        assert_eq!(lose(&mut b, Some(LOST_SELDOM * 4)), (false, LOST_EVERY), "after a while as at first");
    }

    /// A project opened through a link (on macOS every temporary folder is one: `/var` leads to
    /// `/private/var`) is heard of by the folder the link leads to.
    #[cfg(unix)]
    #[test]
    fn a_folder_opened_through_a_link_is_heard_of() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let root = init_repo(&git, &tmp.path().join("proj"));
        let linked = tmp.path().join("by-link");
        std::os::unix::fs::symlink(&root, &linked).unwrap();
        let (heard, sink) = Heard::new();
        let watch = RepoWatch::start(Some(&linked), vec![target(&git, "root", &linked)], quiet(), sink).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        std::fs::write(linked.join("README.md"), "changed\n").unwrap();
        heard.wait("a change of the work tree", |h| h.what("root").contains(&Changed::WorkTree));
        git_ok(&git, &linked, &["add", "-A"]);
        heard.wait("the index", |h| h.what("root").contains(&Changed::Index));
        heard.clear();
        let inner = linked.join("inner");
        std::fs::create_dir_all(&inner).unwrap();
        git_ok(&git, &inner, &["init", "-q"]);
        heard.wait("a new repository", |h| h.0.lock().unwrap().contains(&News::Repositories));
        drop(watch);
    }

    #[test]
    fn a_folder_that_cannot_be_watched_is_lost() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let root = init_repo(&git, &tmp.path().join("proj"));
        let mut gone = target(&git, "gone", &root);
        let nowhere = tmp.path().join("nowhere");
        gone.roots = RepoRoots { top_level: nowhere.clone(), git_dir: nowhere.join(".git"), common_dir: nowhere };
        let (heard, sink) = Heard::new();
        let _watch = RepoWatch::start(None, vec![target(&git, "here", &root), gone], quiet(), sink).unwrap();
        heard.wait("lost", |h| h.0.lock().unwrap().contains(&News::Lost { id: "gone".into() }));
        assert!(!heard.0.lock().unwrap().contains(&News::Lost { id: "here".into() }));
        // The folder itself.
        for (folder, seen) in [(tmp.path().join("nowhere"), false), (root, true)] {
            let (heard, sink) = Heard::new();
            let watch = RepoWatch::start(Some(&folder), Vec::new(), quiet(), sink).unwrap();
            assert_eq!(watch.watches_folder(), seen);
            assert_eq!(heard.0.lock().unwrap().contains(&News::FolderLost), !seen);
        }
        let (_, sink) = Heard::new();
        assert!(!RepoWatch::start(None, Vec::new(), quiet(), sink).unwrap().watches_folder());
    }
}
