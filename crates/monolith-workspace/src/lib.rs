//! monolith-workspace: the one service that touches project files for previews and the IDE.
//!
//! - **Roots** are built only here, from paths the shell takes from its store or a native
//!   dialog ([`Workspace::add_root`]); each has a `RootId` and a random URL token per run.
//! - **The guard** (`guard.rs`) runs on every operation: input checks, the final path of
//!   the opened handle inside the roots of the scope, UNC refusal, the deny list
//!   (`deny.rs`: Monolith's data root, profile config folders, the vendor's `%APPDATA%`
//!   folder, credential names anywhere) and the hard-link check. Reads use the checked
//!   handle.
//! - **Reads**: text with its encoding, byte ranges, batched stat, ignore-aware listings,
//!   file kinds, CSV pages, a line index for large text, capability URLs and the files the
//!   `monolith-fs` protocol serves, thumbnails.
//! - **Watching**: one watcher per root, filtered and throttled (`watch.rs`).
//! - **Writes**: saving text with its encoding and a version check (`write.rs`), and
//!   New, Rename and move, Duplicate and Delete to the Recycle Bin (`ops.rs`), and archive
//!   extraction, adding, compressing, changes inside an archive (`archive_edit.rs` plans them)
//!   and its password, with their Undo (`archive.rs`). Writes never follow a link, the root's
//!   own folders included.
//! - **Held files** (`held.rs`): the same held folders for one file outside the roots, for the
//!   settings writer of the adapter.
//! - **Quick open and find in files**: a file index per folder kept current by the
//!   watcher and ranked by frizbee (`index.rs`), and search and replace with ripgrep's crates
//!   over the same parallel walk (`walk.rs`, `search.rs`).
//! - **Previews**: spreadsheets, databases, documents, notebooks, archives and fonts,
//!   read from the checked handle and parsed by `monolith-preview` (`preview.rs`).
//!
//! Nothing here logs a path or file contents: errors are [`FsErrorCode`]s, and
//! the few log lines carry root ids and counts.
//!
//! Windows only for now: the file operations exist only in Windows builds.

#[cfg(windows)]
pub mod archive;
pub mod archive_edit;
pub mod deny;
mod gitignore;
pub mod guard;
pub mod held;
#[cfg(windows)]
mod index;
pub mod kinds;
mod lines;
#[cfg(windows)]
pub mod ops;
pub mod paths;
#[cfg(windows)]
pub mod preview;
pub mod roots;
#[cfg(windows)]
pub mod search;
mod table;
pub mod text;
pub mod thumb;
#[cfg(windows)]
mod walk;
pub mod watch;
#[cfg(windows)]
mod win;
#[cfg(windows)]
mod win_write;
#[cfg(windows)]
pub mod write;

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::File;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64};
use std::sync::{Arc, Mutex, RwLock};

use monolith_core::RootId;
use monolith_core::workspace::{
    FileKind, FileVersion, FsEntry, FsErrorCode, FsListing, FsStat, LineIndexInfo, LinkKind, RootInfo, RootKind,
    RootPath, RootRefusal, TablePage, TextFile, TextLines,
};

pub use deny::{ConfigEntryProtected, DenyRules, DenyRulesSpec};
pub use roots::{Below, FS_ORIGIN, RootSpec};
pub use watch::{Sink, WatchId};

use crate::roots::Root;

/// Log filter directives the shell adds after its own (and after `RUST_LOG`): the
/// libraries under this crate log event paths and patterns at debug and trace level
/// (notify logs every event path), and usvg logs `<image href>` values at warn level,
/// which stay out of logs.
/// grep-regex logs the search pattern at debug and trace level.
pub const LOG_DIRECTIVES: &[&str] = &[
    "notify=info",
    "ignore=info",
    "globset=info",
    "grep_regex=info",
    "grep_searcher=info",
    "grep_matcher=info",
    "usvg=off",
    "resvg=off",
    // The preview readers: calamine logs cell styles and formulas at debug level.
    "calamine=off",
    "exr=off",
    "tiff=off",
    "image=off",
];

/// This thread is inside a preview reader: a panic's message may quote the file.
pub fn reading_a_preview() -> bool {
    monolith_preview::reading()
}

/// Results of this crate.
pub type FsResult<T> = Result<T, FsErrorCode>;

/// What takes deleted files in place of the Recycle Bin.
#[cfg(windows)]
type Bin = Box<dyn Fn(&[String]) -> FsResult<()> + Send + Sync>;

/// Entries one listing returns at most.
pub const LIST_CAP: usize = 20_000;
/// Paths one stat or resolve call takes at most.
pub const STAT_CAP: usize = 512;
/// The largest file `read_text` decodes (larger text goes through the line index).
pub const TEXT_CAP: u64 = 64 << 20;
/// The largest range `read_range` returns.
pub const RANGE_CAP: u64 = 4 << 20;
/// Live capability URLs; the oldest goes when a new one would pass this.
pub const CAPABILITY_CAP: usize = 4096;
/// Indexes kept in memory (line indexes and table indexes each).
const INDEX_CACHE: usize = 8;

/// FILETIME of 1970-01-01, in 100 ns units since 1601.
const UNIX_EPOCH_FILETIME: u64 = 116_444_736_000_000_000;

/// Milliseconds since 1970 from a FILETIME value.
pub fn filetime_ms(ft: u64) -> i64 {
    i64::try_from(ft.saturating_sub(UNIX_EPOCH_FILETIME) / 10_000).unwrap_or(i64::MAX)
}

/// The exact version tag of a file (size and last-write FILETIME); the protocol's ETag.
pub fn version_tag(size: u64, write_time: u64) -> String {
    format!("{size:x}-{write_time:x}")
}

/// A file opened for serving (protocol `/r/`, `/t/` and `/c/`).
pub struct Served {
    pub file: File,
    pub size: u64,
    pub tag: String,
    /// The requested file name (its extension picks the content type).
    pub name: String,
    pub mime: &'static str,
}

/// A recently used index, keyed by root and path.
struct Cache<T> {
    entries: VecDeque<((RootId, String), Arc<T>)>,
}

impl<T> Default for Cache<T> {
    fn default() -> Self {
        Cache { entries: VecDeque::new() }
    }
}

impl<T> Cache<T> {
    fn get(&self, key: &(RootId, String)) -> Option<Arc<T>> {
        self.entries.iter().find(|(k, _)| k == key).map(|(_, v)| Arc::clone(v))
    }

    fn put(&mut self, key: (RootId, String), value: Arc<T>) {
        self.entries.retain(|(k, _)| *k != key);
        self.entries.push_back((key, value));
        while self.entries.len() > INDEX_CACHE {
            self.entries.pop_front();
        }
    }
}

#[derive(Default)]
struct Capabilities {
    map: HashMap<String, (RootId, String)>,
    order: VecDeque<String>,
}

/// The workspace service. Every method blocks on file IO: call it off the UI thread.
pub struct Workspace {
    rules: RwLock<Arc<DenyRules>>,
    roots: Mutex<Vec<Arc<Root>>>,
    caps: Mutex<Capabilities>,
    lines: Mutex<Cache<lines::LineIndex>>,
    tables: Mutex<Cache<table::TableIndex>>,
    watchers: watch::Watchers,
    /// The subscriptions callers asked for with [`Workspace::watch`] (the indexes' own are not
    /// among them), which [`Workspace::unwatch_all`] ends.
    asked: Mutex<HashSet<WatchId>>,
    /// What open previews page through.
    #[cfg(windows)]
    previews: preview::Previews,
    /// The file indexes for quick open.
    #[cfg(windows)]
    indexes: index::Indexes,
    /// Running searches' cancel flags.
    searches: Mutex<HashMap<u64, Arc<AtomicBool>>>,
    /// The undo entries of replaces in files (in memory only).
    #[cfg(windows)]
    undos: Mutex<search::Undos>,
    next_search: AtomicU64,
    /// The user's locale as a hint for the encoding guess.
    tld: Option<Vec<u8>>,
    /// Takes deleted files in place of the Recycle Bin.
    #[cfg(windows)]
    bin: std::sync::OnceLock<Bin>,
    /// Running archive operations and their Undo.
    #[cfg(windows)]
    archives: archive::Ops,
}

impl Workspace {
    pub fn new(spec: &DenyRulesSpec) -> Workspace {
        #[cfg(windows)]
        let tld = win::locale_tld();
        #[cfg(not(windows))]
        let tld = None;
        Workspace {
            rules: RwLock::new(Arc::new(DenyRules::resolve(spec))),
            roots: Mutex::new(Vec::new()),
            caps: Mutex::new(Capabilities::default()),
            lines: Mutex::new(Cache::default()),
            tables: Mutex::new(Cache::default()),
            watchers: watch::Watchers::default(),
            asked: Mutex::new(HashSet::new()),
            #[cfg(windows)]
            previews: preview::Previews::default(),
            #[cfg(windows)]
            indexes: index::Indexes::default(),
            searches: Mutex::new(HashMap::new()),
            #[cfg(windows)]
            undos: Mutex::new(search::Undos::default()),
            next_search: AtomicU64::new(0),
            tld,
            #[cfg(windows)]
            bin: std::sync::OnceLock::new(),
            #[cfg(windows)]
            archives: archive::Ops::default(),
        }
    }

    /// Replaces the deny rules (a profile was added or removed). Running watchers keep the
    /// rules they started with; the file indexes are dropped when a protected place changed.
    pub fn set_rules(&self, spec: &DenyRulesSpec) {
        let fresh = Arc::new(DenyRules::resolve(spec));
        let changed = match self.rules.write() {
            Ok(mut r) => {
                let changed = !r.same_places(&fresh);
                *r = fresh;
                changed
            }
            Err(_) => false,
        };
        #[cfg(windows)]
        if changed {
            self.indexes.clear(self);
        }
        #[cfg(not(windows))]
        let _ = changed;
    }

    fn rules(&self) -> Arc<DenyRules> {
        match self.rules.read() {
            Ok(r) => Arc::clone(&r),
            Err(p) => Arc::clone(&p.into_inner()),
        }
    }

    /// Registers a root, or returns the one already registered for the same kind, folder
    /// and scope. Refused (`denied`) inside Monolith's data root (except an attachments
    /// root), in a protected place, or on a device path.
    pub fn add_root(&self, spec: RootSpec) -> FsResult<RootInfo> {
        let rules = self.rules();
        let (verbatim, is_file) = roots::check_root(&rules, &spec)?;
        let comps = paths::comps(&verbatim);
        let mut list = self.roots.lock().map_err(|_| FsErrorCode::Unavailable)?;
        if let Some(r) = list.iter().find(|r| r.kind == spec.kind && r.comps == comps && r.scope == spec.scope) {
            return Ok(r.info());
        }
        let read_only = spec.read_only || matches!(spec.kind, RootKind::Attachments | RootKind::Pick);
        let root = Arc::new(Root {
            id: RootId::new(format!("r{}", roots::random_hex(8)?)),
            kind: spec.kind,
            scope: spec.scope,
            read_only,
            is_file,
            token: roots::random_hex(16)?,
            name: roots::root_name(&verbatim),
            verbatim,
            comps,
        });
        let info = root.info();
        list.push(root);
        Ok(info)
    }

    /// Why [`Workspace::add_root`] refuses `spec`, or `None` when it does not. Registers
    /// nothing.
    pub fn refusal(&self, spec: &RootSpec) -> Option<RootRefusal> {
        roots::refusal(&self.rules(), spec)
    }

    /// [`Workspace::refusal`] for a folder that is to be read without becoming a root (a
    /// repository, its git folders).
    pub fn folder_refusal(&self, path: &Path) -> Option<RootRefusal> {
        self.refusal(&RootSpec { kind: RootKind::Project, path: path.into(), scope: String::new(), read_only: true })
    }

    /// The deny rules below `top`.
    pub fn below(&self, top: &Path) -> Below {
        Below::new(self.rules(), top)
    }

    /// The roots of a scope, in the order they were added.
    pub fn roots(&self, scope: &str) -> Vec<RootInfo> {
        self.roots.lock().map(|l| l.iter().filter(|r| r.scope == scope).map(|r| r.info()).collect()).unwrap_or_default()
    }

    pub fn root(&self, id: &RootId) -> Option<RootInfo> {
        self.find(id).ok().map(|(r, _)| r.info())
    }

    /// Decodes parts of the text `sample` is taken from, with the user's locale as a hint.
    pub fn decoder(&self, sample: &[u8]) -> text::Decoder {
        text::Decoder::for_sample(sample, self.tld.as_deref())
    }

    /// Forgets a scope's roots (a chat or project was removed): their tokens, capability
    /// URLs, indexes and watchers go too.
    pub fn forget_scope(&self, scope: &str) {
        let gone: Vec<RootId> = match self.roots.lock() {
            Ok(mut l) => {
                let ids = l.iter().filter(|r| r.scope == scope).map(|r| r.id.clone()).collect();
                l.retain(|r| r.scope != scope);
                ids
            }
            Err(_) => return,
        };
        if let Ok(mut c) = self.caps.lock() {
            c.map.retain(|_, (root, _)| !gone.contains(root));
            let map = std::mem::take(&mut c.map);
            c.order.retain(|k| map.contains_key(k));
            c.map = map;
        }
        if let Ok(mut l) = self.lines.lock() {
            l.entries.retain(|((r, _), _)| !gone.contains(r));
        }
        if let Ok(mut t) = self.tables.lock() {
            t.entries.retain(|((r, _), _)| !gone.contains(r));
        }
        #[cfg(windows)]
        self.previews.forget(&gone);
        #[cfg(windows)]
        self.archives.forget(&gone);
        #[cfg(windows)]
        self.indexes.forget(&gone, self);
        let ended = self.watchers.forget(&gone);
        if let Ok(mut asked) = self.asked.lock() {
            for watch in &ended {
                asked.remove(watch);
            }
        }
    }

    /// The root and the other roots of its scope.
    fn find(&self, id: &RootId) -> FsResult<(Arc<Root>, Vec<Arc<Root>>)> {
        let list = self.roots.lock().map_err(|_| FsErrorCode::Unavailable)?;
        let root = list.iter().find(|r| r.id == *id).cloned().ok_or(FsErrorCode::Invalid)?;
        let siblings = list.iter().filter(|r| r.scope == root.scope && r.id != root.id).cloned().collect();
        Ok((root, siblings))
    }

    fn find_by_token(&self, token: &str) -> FsResult<(Arc<Root>, Vec<Arc<Root>>)> {
        if !roots::is_token(token) {
            return Err(FsErrorCode::NotFound);
        }
        let id = {
            let list = self.roots.lock().map_err(|_| FsErrorCode::Unavailable)?;
            list.iter().find(|r| r.token == token).map(|r| r.id.clone()).ok_or(FsErrorCode::NotFound)?
        };
        self.find(&id)
    }

    fn resolve(&self, id: &RootId, rel: &str) -> FsResult<guard::Resolved> {
        let (root, siblings) = self.find(id)?;
        guard::resolve(&self.rules(), &root, &siblings, rel)
    }

    fn exempt_of(root: &Root, siblings: &[Arc<Root>]) -> Vec<Vec<String>> {
        std::iter::once(root)
            .chain(siblings.iter().map(Arc::as_ref))
            .filter(|r| r.kind == RootKind::Attachments)
            .map(|r| r.comps.clone())
            .collect()
    }
}

#[cfg(windows)]
impl Workspace {
    /// A small file read whole through the guard (`.gitignore`), or `None`.
    fn read_small(&self, root: &Arc<Root>, siblings: &[Arc<Root>], rel: &str, cap: u64) -> Option<String> {
        walk::read_small(&self.rules(), root, siblings, rel, cap)
    }

    /// Quick open: the best `limit` paths of the root's index for `query` (folders
    /// too when `dirs`, for the composer's `@` picker). The first call starts the index; until
    /// its first walk is done the answer covers what it found so far (`complete: false`).
    pub fn quick_open(
        &self,
        id: &RootId,
        query: &str,
        limit: usize,
        dirs: bool,
    ) -> FsResult<monolith_core::search::QuickOpenResult> {
        let (root, siblings) = self.find(id)?;
        let rules = self.rules();
        let source = index::Source { rules: Arc::clone(&rules), root: Arc::clone(&root), siblings };
        let ix = self.indexes.get(source, self)?;
        index::query(&ix, &rules, &root, query, limit, dirs)
    }

    /// Everything a root's index holds now (folders marked) and whether its first walk is
    /// done; starts the index like a query. For tests.
    #[doc(hidden)]
    pub fn index_entries(&self, id: &RootId) -> FsResult<(Vec<(String, bool)>, bool)> {
        let (root, siblings) = self.find(id)?;
        let source = index::Source { rules: self.rules(), root, siblings };
        let ix = self.indexes.get(source, self)?;
        Ok(index::entries(&ix))
    }

    /// Roots with a file index (tests and diagnostics).
    pub fn indexed_roots(&self) -> usize {
        self.indexes.count()
    }

    /// Lists a folder (lazily, one level). Protected entries are left out; links are
    /// badged and not followed; `.gitignore` matches are marked.
    pub fn list(&self, id: &RootId, rel: &str) -> FsResult<FsListing> {
        let (root, siblings) = self.find(id)?;
        let rules = self.rules();
        let r = guard::resolve(&rules, &root, &siblings, rel)?;
        if !r.info.is_dir() {
            return Err(FsErrorCode::Invalid);
        }
        let dir = win::open_dir(&r.handle, &r.final_path).map_err(|e| guard::io_code(&e))?;
        let (raw, truncated) = win::list_dir(&dir, LIST_CAP).map_err(|e| guard::io_code(&e))?;
        drop(dir);
        let parts: Vec<&str> = r.parts.iter().map(String::as_str).collect();
        let chain = gitignore::Chain::load(&parts, |p| self.read_small(&root, &siblings, p, gitignore::FILE_CAP));
        let exempt = Self::exempt_of(&root, &siblings);
        let ex: Vec<&[String]> = exempt.iter().map(Vec::as_slice).collect();
        let base = paths::comps(&r.final_path);
        let mut entries = Vec::with_capacity(raw.len());
        for e in raw {
            if rules.is_protected_name(&e.name) {
                continue;
            }
            let mut child = base.clone();
            child.push(paths::fold(&e.name));
            if rules.is_denied(&child, &ex) {
                continue;
            }
            let is_dir = e.is_dir();
            let link = match e.reparse_tag {
                Some(win::TAG_MOUNT_POINT) => Some(LinkKind::Junction),
                Some(win::TAG_SYMLINK) => Some(LinkKind::Symlink),
                _ => None,
            };
            let mut rel_parts = parts.clone();
            rel_parts.push(&e.name);
            let ignored =
                (parts.is_empty() && e.name.eq_ignore_ascii_case(".git")) || chain.is_ignored(&rel_parts, is_dir);
            entries.push(FsEntry {
                kind: if is_dir {
                    FileKind::Binary
                } else {
                    kinds::kind_from_name(&e.name).unwrap_or(FileKind::Binary)
                },
                size: if is_dir { 0 } else { e.size },
                mtime_ms: filetime_ms(e.write_time),
                hidden: e.is_hidden(),
                is_dir,
                link,
                ignored,
                name: e.name,
            });
        }
        entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        Ok(FsListing { entries, truncated })
    }

    fn stat_one(&self, root: &Arc<Root>, siblings: &[Arc<Root>], rel: &str) -> FsResult<FsStat> {
        let r = guard::resolve(&self.rules(), root, siblings, rel)?;
        let name = r.parts.last().cloned().unwrap_or_else(|| root.name.clone());
        let is_dir = r.info.is_dir();
        let mut head = None;
        let kind = if is_dir {
            FileKind::Binary
        } else {
            match kinds::kind_from_name(&name) {
                Some(k) => k,
                None => {
                    let h = read_head(&r.handle, 4096)?;
                    let k = kinds::kind_from_bytes(&h);
                    head = Some(h);
                    k
                }
            }
        };
        let mime = if is_dir { "" } else { kinds::serve_mime(&name, head.as_deref()) };
        let link = if r.redirected {
            let requested = paths::join(&root.verbatim, &r.parts.iter().map(String::as_str).collect::<Vec<_>>());
            win::open_meta(&requested, true).ok().and_then(|h| win::reparse_tag(&h).ok().flatten()).and_then(
                |t| match t {
                    win::TAG_MOUNT_POINT => Some(LinkKind::Junction),
                    win::TAG_SYMLINK => Some(LinkKind::Symlink),
                    _ => None,
                },
            )
        } else {
            None
        };
        let size = if is_dir { 0 } else { r.info.size };
        Ok(FsStat {
            name,
            is_dir,
            size,
            mtime_ms: filetime_ms(r.info.write_time),
            kind,
            mime: mime.to_string(),
            link,
            read_only: r.info.is_read_only(),
            version: FileVersion {
                size,
                mtime_ms: filetime_ms(r.info.write_time),
                tag: version_tag(size, r.info.write_time),
                sha256: None,
            },
        })
    }

    /// Stats up to [`STAT_CAP`] paths of one root; each answer is a stat or a code.
    pub fn stat(&self, id: &RootId, rels: &[String]) -> FsResult<Vec<Result<FsStat, FsErrorCode>>> {
        let (root, siblings) = self.find(id)?;
        if rels.len() > STAT_CAP {
            return Err(FsErrorCode::Invalid);
        }
        Ok(rels.iter().map(|rel| self.stat_one(&root, &siblings, rel)).collect())
    }

    /// Maps paths from tool output into the scope's roots: absolute paths lexically by the
    /// longest root that contains them, relative ones against the scope's working folder
    /// (its chat-cwd root, else its worktree, else its project). Each is then checked by
    /// the guard. Paths outside the roots (UNC ones included) are never opened.
    pub fn resolve_paths(&self, scope: &str, input: &[String]) -> FsResult<Vec<Option<RootPath>>> {
        if input.len() > STAT_CAP {
            return Err(FsErrorCode::Invalid);
        }
        let list: Vec<Arc<Root>> = self
            .roots
            .lock()
            .map_err(|_| FsErrorCode::Unavailable)?
            .iter()
            .filter(|r| r.scope == scope)
            .cloned()
            .collect();
        let base = [RootKind::ChatCwd, RootKind::Worktree, RootKind::Project]
            .iter()
            .find_map(|k| list.iter().find(|r| r.kind == *k))
            .cloned();
        let rules = self.rules();
        let out = input
            .iter()
            .map(|raw| {
                let (root, rel) = map_path(&list, base.as_ref(), raw)?;
                let siblings: Vec<Arc<Root>> = list.iter().filter(|r| r.id != root.id).cloned().collect();
                let r = guard::resolve(&rules, &root, &siblings, &rel).ok()?;
                Some(RootPath { root: root.id.clone(), path: rel, is_dir: r.info.is_dir() })
            })
            .collect();
        Ok(out)
    }

    /// Reads and decodes a text file of up to [`TEXT_CAP`] bytes. `encoding` forces one (a
    /// WHATWG label).
    pub fn read_text(&self, id: &RootId, rel: &str, encoding: Option<&str>) -> FsResult<TextFile> {
        use std::io::Read;
        let requested = match encoding {
            Some(label) => Some(text::encoding_for_label(label).ok_or(FsErrorCode::Invalid)?),
            None => None,
        };
        let r = self.resolve(id, rel)?;
        if r.info.is_dir() {
            return Err(FsErrorCode::Invalid);
        }
        if r.info.size > TEXT_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        let mut f = win::reopen_read(&r.handle).map_err(|e| guard::io_code(&e))?;
        let mut bytes = Vec::with_capacity(usize::try_from(r.info.size).unwrap_or(0));
        f.by_ref().take(TEXT_CAP + 1).read_to_end(&mut bytes).map_err(|e| guard::io_code(&e))?;
        if bytes.len() as u64 > TEXT_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        let sha = sha256_hex(&bytes);
        let (text, meta) = text::decode(&bytes, requested, self.tld.as_deref())?;
        let size = bytes.len() as u64;
        Ok(TextFile {
            text,
            meta,
            version: FileVersion {
                size,
                mtime_ms: filetime_ms(r.info.write_time),
                tag: version_tag(r.info.size, r.info.write_time),
                sha256: Some(sha),
            },
        })
    }

    /// Up to [`RANGE_CAP`] bytes from `offset` (fewer at the end of the file).
    pub fn read_range(&self, id: &RootId, rel: &str, offset: u64, len: u64) -> FsResult<Vec<u8>> {
        if len > RANGE_CAP {
            return Err(FsErrorCode::Invalid);
        }
        let r = self.resolve(id, rel)?;
        if r.info.is_dir() {
            return Err(FsErrorCode::Invalid);
        }
        let f = win::reopen_read(&r.handle).map_err(|e| guard::io_code(&e))?;
        read_at(&f, offset, len)
    }

    /// Indexes the lines of a (large) text file, continuing an earlier index of the same
    /// file when it grew.
    pub fn line_index(&self, id: &RootId, rel: &str) -> FsResult<LineIndexInfo> {
        let (ix, r) = self.line_index_of(id, rel)?;
        Ok(LineIndexInfo {
            lines: ix.lines(),
            bytes: ix.len,
            longest_line: ix.longest,
            encoding: ix.encoding.name().to_string(),
            version: FileVersion {
                size: r.info.size,
                mtime_ms: filetime_ms(r.info.write_time),
                tag: version_tag(r.info.size, r.info.write_time),
                sha256: None,
            },
        })
    }

    fn line_index_of(&self, id: &RootId, rel: &str) -> FsResult<(Arc<lines::LineIndex>, guard::Resolved)> {
        let r = self.resolve(id, rel)?;
        if r.info.is_dir() {
            return Err(FsErrorCode::Invalid);
        }
        let key = (id.clone(), rel.to_string());
        let file = (r.info.volume, r.info.index);
        let prior = self.lines.lock().map_err(|_| FsErrorCode::Unavailable)?.get(&key);
        if let Some(p) = &prior
            && p.file == file
            && p.len == r.info.size
        {
            return Ok((Arc::clone(p), r));
        }
        let mut f = win::reopen_read(&r.handle).map_err(|e| guard::io_code(&e))?;
        let ix = lines::build(&mut f, file, r.info.size, prior.as_deref(), self.tld.as_deref())
            .map_err(|e| guard::io_code(&e))?;
        let ix = Arc::new(ix);
        self.lines.lock().map_err(|_| FsErrorCode::Unavailable)?.put(key, Arc::clone(&ix));
        Ok((ix, r))
    }

    /// Lines `start .. start + count` of an indexed text (indexing it first if needed).
    pub fn read_lines(&self, id: &RootId, rel: &str, start: u64, count: u64) -> FsResult<TextLines> {
        let (ix, r) = self.line_index_of(id, rel)?;
        let mut f = win::reopen_read(&r.handle).map_err(|e| guard::io_code(&e))?;
        let lines = lines::read_lines(&mut f, &ix, start, count).map_err(|e| guard::io_code(&e))?;
        Ok(TextLines { start, lines, total: ix.lines() })
    }

    /// One page of a CSV or TSV file.
    pub fn table_page(&self, id: &RootId, rel: &str, start: u64, count: u64) -> FsResult<TablePage> {
        let r = self.resolve(id, rel)?;
        if r.info.is_dir() {
            return Err(FsErrorCode::Invalid);
        }
        let key = (id.clone(), rel.to_string());
        let file = (r.info.volume, r.info.index);
        let tag = version_tag(r.info.size, r.info.write_time);
        let mut f = win::reopen_read(&r.handle).map_err(|e| guard::io_code(&e))?;
        let cached = self.tables.lock().map_err(|_| FsErrorCode::Unavailable)?.get(&key);
        let ix = match cached {
            Some(ix) if ix.file == file && ix.tag == tag => ix,
            _ => {
                let name = r.parts.last().cloned().unwrap_or_default();
                let ext = kinds::extension(&name);
                let ix = Arc::new(table::build(&mut f, file, r.info.size, tag, ext.as_deref(), self.tld.as_deref())?);
                self.tables.lock().map_err(|_| FsErrorCode::Unavailable)?.put(key, Arc::clone(&ix));
                ix
            }
        };
        let (rows, truncated) = table::page(&mut f, &ix, start, count)?;
        Ok(TablePage {
            delimiter: char::from(ix.delimiter).to_string(),
            header: ix.header.clone(),
            start,
            rows,
            total_rows: ix.rows,
            truncated,
            encoding: ix.encoding.name().to_string(),
        })
    }

    /// Mints a capability for one file: a token the protocol's `/c/` route serves that file
    /// for, until revoked (the tab closes) or pushed out by newer ones.
    pub fn capability(&self, id: &RootId, rel: &str) -> FsResult<String> {
        let r = self.resolve(id, rel)?;
        if r.info.is_dir() {
            return Err(FsErrorCode::Invalid);
        }
        let token = roots::random_hex(16)?;
        let mut caps = self.caps.lock().map_err(|_| FsErrorCode::Unavailable)?;
        caps.map.insert(token.clone(), (id.clone(), rel.to_string()));
        caps.order.push_back(token.clone());
        while caps.order.len() > CAPABILITY_CAP {
            if let Some(old) = caps.order.pop_front() {
                caps.map.remove(&old);
            }
        }
        Ok(token)
    }

    pub fn revoke_capability(&self, token: &str) {
        if let Ok(mut caps) = self.caps.lock() {
            caps.map.remove(token);
            caps.order.retain(|t| t != token);
        }
    }

    fn served(r: &guard::Resolved) -> FsResult<Served> {
        if r.info.is_dir() {
            return Err(FsErrorCode::NotFound);
        }
        let name = r.parts.last().cloned().unwrap_or_else(|| r.name());
        let head = if kinds::kind_from_name(&name).is_none() { Some(read_head(&r.handle, 64)?) } else { None };
        let mime = kinds::serve_mime(&name, head.as_deref());
        let file = win::reopen_read(&r.handle).map_err(|e| guard::io_code(&e))?;
        Ok(Served { file, size: r.info.size, tag: version_tag(r.info.size, r.info.write_time), name, mime })
    }

    /// The file a `/r/<token>/<path>` or `/t/<token>/<path>` URL names.
    pub fn open_token(&self, token: &str, rel: &str) -> FsResult<Served> {
        let (root, siblings) = self.find_by_token(token)?;
        let r = guard::resolve(&self.rules(), &root, &siblings, rel)?;
        Self::served(&r)
    }

    /// A file of a root, by the root's id (a local page's files).
    pub fn open_root(&self, id: &RootId, rel: &str) -> FsResult<Served> {
        let r = self.resolve(id, rel)?;
        Self::served(&r)
    }

    /// The file a `/c/<capability>` URL names (checked again by the guard).
    pub fn open_capability(&self, token: &str) -> FsResult<Served> {
        if !roots::is_token(token) {
            return Err(FsErrorCode::NotFound);
        }
        let (id, rel) = self
            .caps
            .lock()
            .map_err(|_| FsErrorCode::Unavailable)?
            .map
            .get(token)
            .cloned()
            .ok_or(FsErrorCode::NotFound)?;
        let r = self.resolve(&id, &rel)?;
        Self::served(&r)
    }

    /// The final path of a file or folder in a root, as Windows shows it, for Show in Explorer
    /// (the user's click) and for Git.
    pub fn external_target(&self, id: &RootId, rel: &str) -> FsResult<(std::path::PathBuf, bool)> {
        let r = self.resolve(id, rel)?;
        Ok((std::path::PathBuf::from(paths::display(&r.final_path)), r.info.is_dir()))
    }

    /// Subscribes `sink` to a root's change batches.
    pub fn watch(&self, id: &RootId, sink: Sink) -> FsResult<WatchId> {
        let watch = self.subscribe_root(id, sink)?;
        if let Ok(mut asked) = self.asked.lock() {
            asked.insert(watch);
        }
        Ok(watch)
    }

    pub fn unwatch(&self, watch: WatchId) {
        if let Ok(mut asked) = self.asked.lock() {
            asked.remove(&watch);
        }
        self.watchers.unwatch(watch);
    }

    /// Ends every watch callers asked for: the page that asked for them is gone (reloaded, or its
    /// process ended), and the next page asks for its own. The file indexes keep theirs, so quick
    /// open stays current.
    pub fn unwatch_all(&self) {
        let ended: Vec<WatchId> = match self.asked.lock() {
            Ok(mut asked) => asked.drain().collect(),
            Err(_) => return,
        };
        for watch in ended {
            self.watchers.unwatch(watch);
        }
    }

    /// A subscription of the service itself or of a caller.
    fn subscribe_root(&self, id: &RootId, sink: Sink) -> FsResult<WatchId> {
        let (root, siblings) = self.find(id)?;
        let exempt = Self::exempt_of(&root, &siblings);
        self.watchers.watch(self.rules(), root, exempt, sink)
    }

    /// Roots with a running watcher (for tests and diagnostics).
    pub fn watched_roots(&self) -> usize {
        self.watchers.watched()
    }
}

#[cfg(windows)]
impl index::Host for Workspace {
    fn subscribe(
        &self,
        root: &RootId,
        tx: std::sync::mpsc::Sender<monolith_core::workspace::FsChangeBatch>,
    ) -> Option<WatchId> {
        let sink: Sink = Arc::new(move |batch| {
            let _ = tx.send(batch);
        });
        self.subscribe_root(root, sink).ok()
    }

    fn unsubscribe(&self, watch: WatchId) {
        self.watchers.unwatch(watch);
    }
}

/// Maps one path from tool output to a root of the list and a relative path.
fn map_path(list: &[Arc<Root>], base: Option<&Arc<Root>>, raw: &str) -> Option<(Arc<Root>, String)> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > 4096 || raw.chars().any(char::is_control) {
        return None;
    }
    let p = std::path::Path::new(raw);
    let absolute = p.is_absolute() || raw.starts_with(r"\\") || raw.starts_with("//");
    if absolute {
        let v = paths::verbatim(p)?;
        let comps = paths::comps(&v);
        let root = list.iter().filter(|r| r.contains(&comps)).max_by_key(|r| r.comps.len())?;
        let rel = paths::relative_original(&v, root.comps.len());
        return Some((Arc::clone(root), rel));
    }
    // Relative: `./a/b`, `a\b`; `..` is refused by the guard's input check.
    let root = base?;
    if root.is_file {
        return None;
    }
    let rel: Vec<&str> = raw.split(['/', '\\']).filter(|c| !c.is_empty() && *c != ".").collect();
    Some((Arc::clone(root), rel.join("/")))
}

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::Digest;
    sha2::Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// The first `n` bytes of a checked file (for sniffing a type).
#[cfg(windows)]
fn read_head(h: &win::Handle, n: u64) -> FsResult<Vec<u8>> {
    let f = win::reopen_read(h).map_err(|e| guard::io_code(&e))?;
    read_at(&f, 0, n)
}

/// Up to `len` bytes at `offset` (positional reads; the file cursor is not used).
pub fn read_at(f: &File, offset: u64, len: u64) -> FsResult<Vec<u8>> {
    #[cfg(windows)]
    use std::os::windows::fs::FileExt;
    let mut buf = vec![0u8; usize::try_from(len).map_err(|_| FsErrorCode::Invalid)?];
    let mut got = 0usize;
    while got < buf.len() {
        #[cfg(windows)]
        let n = f.seek_read(&mut buf[got..], offset + got as u64).map_err(|e| guard::io_code(&e))?;
        #[cfg(not(windows))]
        let n = {
            let _ = (f, offset);
            0
        };
        if n == 0 {
            break;
        }
        got += n;
    }
    buf.truncate(got);
    Ok(buf)
}
