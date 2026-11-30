//! File previews: opens a file through the guard, reads it from the checked handle
//! under its format's cap, and hands the bytes to `monolith-preview`. What a preview pages
//! through (a workbook, a sheet, a database, a book) is kept for the tab, a few at a time, keyed
//! by the file's exact version, and dropped when the tab closes or its scope goes away.
//!
//! One large file is read and parsed at a time (`gate`), so several tabs restored at once do
//! not add up.
//!
//! An entry of an archive has its own address ([`entry_address`]): the archive opens through
//! the guard, the entry is unpacked into memory under the entry cap (`TooLarge` beyond) and
//! read like a file by every preview, so a workbook, a database or a book inside a zip shows in
//! its own viewer. Nothing is written.

use std::collections::VecDeque;
use std::fs::File;
use std::io::{Cursor, Read, Seek, SeekFrom};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use monolith_core::RootId;
use monolith_core::archive::split_entry_address;
use monolith_core::preview::{
    ArchiveListing, DataPage, DataTables, DocumentPreview, EntryHeader, EntryView, EpubPreview, FontPreview,
    NotebookPreview,
};
use monolith_core::workspace::FsErrorCode;
use monolith_preview::epub::Book;
use monolith_preview::package::{Package, looks_like_svg, picture_mime};
use monolith_preview::parquet::Parquet;
use monolith_preview::sheet::{Sheet, Workbook};
use monolith_preview::sqlite::Database;
use monolith_preview::{archive, docx, font, notebook, odf, pptx, tree};

use crate::{FsResult, Workspace, guard, kinds, text, version_tag, win};

/// How much of an entry's start is looked at to tell text from bytes.
const ENTRY_HEAD: usize = 64 << 10;
/// Previews kept open.
const HELD: usize = 6;

/// What a table preview pages through.
#[derive(Clone)]
enum Held {
    Workbook(Arc<Workbook>),
    Sheet(Arc<Sheet>),
    Database(Arc<Database>),
    Package(Arc<Package>),
    Book(Arc<Book>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Slot {
    File,
    Sheet(u32),
}

struct Entry {
    root: RootId,
    path: String,
    /// The file's identity and exact version.
    file: (u32, u64),
    tag: String,
    slot: Slot,
    held: Held,
}

/// The open previews, oldest first.
#[derive(Default)]
pub struct Previews {
    entries: Mutex<VecDeque<Entry>>,
    gate: Mutex<()>,
}

impl Previews {
    fn lock(&self) -> MutexGuard<'_, VecDeque<Entry>> {
        self.entries.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn get(&self, o: &Opened, slot: Slot) -> Option<Held> {
        let mut list = self.lock();
        let at = list.iter().position(|e| {
            e.root == o.root && e.path == o.path && e.slot == slot && e.file == o.file && e.tag == o.tag
        })?;
        let e = list.remove(at)?;
        let held = e.held.clone();
        list.push_back(e);
        Some(held)
    }

    fn put(&self, o: &Opened, slot: Slot, held: Held) {
        let mut list = self.lock();
        // Another version of the file goes with its sheets.
        list.retain(|e| !(e.root == o.root && e.path == o.path && (e.slot == slot || e.tag != o.tag)));
        list.push_back(Entry {
            root: o.root.clone(),
            path: o.path.clone(),
            file: o.file,
            tag: o.tag.clone(),
            slot,
            held,
        });
        while list.len() > HELD {
            list.pop_front();
        }
    }

    pub(crate) fn forget(&self, roots: &[RootId]) {
        self.lock().retain(|e| !roots.contains(&e.root));
    }

    fn release(&self, root: &RootId, path: &str) {
        self.lock().retain(|e| !(e.root == *root && e.path == path));
    }

    /// What is kept of the entries of the archive `archive`.
    fn release_entries(&self, root: &RootId, archive: &str) {
        let archive = crate::paths::fold(archive.trim_matches('/'));
        self.lock().retain(|e| {
            e.root != *root || split_entry_address(&e.path).is_none_or(|(a, _)| crate::paths::fold(a) != archive)
        });
    }

    pub(crate) fn count(&self) -> usize {
        self.lock().len()
    }
}

/// What a preview reads: a file through its checked handle, or an archive's entry in memory.
enum Source {
    File(File),
    Entry(Cursor<Vec<u8>>),
}

impl Read for Source {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self {
            Source::File(f) => f.read(buf),
            Source::Entry(c) => c.read(buf),
        }
    }
}

impl Seek for Source {
    fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
        match self {
            Source::File(f) => f.seek(pos),
            Source::Entry(c) => c.seek(pos),
        }
    }
}

/// A file opened for a preview.
struct Opened {
    root: RootId,
    path: String,
    name: String,
    file: (u32, u64),
    tag: String,
    size: u64,
    f: Source,
}

impl Opened {
    /// The whole file, refused above `cap`.
    fn bytes(&mut self, cap: u64) -> FsResult<Vec<u8>> {
        if self.size > cap {
            return Err(FsErrorCode::TooLarge);
        }
        self.rewind()?;
        let mut out = Vec::with_capacity(usize::try_from(self.size).unwrap_or(0));
        (&mut self.f).take(cap + 1).read_to_end(&mut out).map_err(|e| guard::io_code(&e))?;
        if out.len() as u64 > cap { Err(FsErrorCode::TooLarge) } else { Ok(out) }
    }

    /// Positional reads move the cursor on Windows.
    fn rewind(&mut self) -> FsResult<()> {
        self.f.seek(SeekFrom::Start(0)).map(|_| ()).map_err(|e| guard::io_code(&e))
    }

    fn ext(&self) -> String {
        kinds::extension(&self.name).unwrap_or_default()
    }

    fn head(&self, n: u64) -> FsResult<Vec<u8>> {
        match &self.f {
            Source::File(f) => crate::read_at(f, 0, n),
            Source::Entry(c) => {
                let all = c.get_ref();
                Ok(all[..all.len().min(usize::try_from(n).unwrap_or(usize::MAX))].to_vec())
            }
        }
    }
}

enum Tables {
    Workbook(Arc<Workbook>),
    Database(Arc<Database>),
    Parquet(Box<Parquet>),
}

impl Workspace {
    fn open_preview(&self, id: &RootId, rel: &str) -> FsResult<Opened> {
        if let Some((archive, index)) = split_entry_address(rel) {
            return self.open_entry(id, rel, archive, index);
        }
        let r = self.resolve(id, rel)?;
        if r.info.is_dir() {
            return Err(FsErrorCode::Invalid);
        }
        let name = match r.parts.last() {
            Some(n) => n.clone(),
            None => self.root(id).map(|i| i.name).unwrap_or_default(),
        };
        Ok(Opened {
            root: id.clone(),
            path: rel.to_string(),
            name,
            file: (r.info.volume, r.info.index),
            tag: version_tag(r.info.size, r.info.write_time),
            size: r.info.size,
            f: Source::File(win::reopen_read(&r.handle).map_err(|e| guard::io_code(&e))?),
        })
    }

    /// An archive's entry, unpacked into memory: read by the previews as if it were a file. Its
    /// version is the archive's and its place; a credential file's name is refused before
    /// anything of it is unpacked.
    fn open_entry(&self, id: &RootId, address: &str, archive: &str, index: u32) -> FsResult<Opened> {
        let mut o = self.open_preview(id, archive)?;
        let name = o.name.clone();
        let rules = self.rules();
        let allow = |entry: &str| !rules.is_protected_entry(entry);
        let secret = self.archive_secret(id, archive);
        let (entry, body, more) = monolith_preview::guarded(|| {
            archive::read(&mut o.f, &name, index, archive::ENTRY_CAP, secret.as_ref(), &allow)
        })?;
        if more {
            return Err(FsErrorCode::TooLarge);
        }
        Ok(Opened {
            root: id.clone(),
            path: address.to_string(),
            name: entry.rsplit(['/', '\\']).next().unwrap_or_default().to_string(),
            file: o.file,
            tag: format!("{}#{index}", o.tag),
            size: body.len() as u64,
            f: Source::Entry(Cursor::new(body)),
        })
    }

    fn gate(&self) -> MutexGuard<'_, ()> {
        self.previews.gate.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn tables_of(&self, o: &mut Opened) -> FsResult<Tables> {
        match self.previews.get(o, Slot::File) {
            Some(Held::Workbook(w)) => return Ok(Tables::Workbook(w)),
            Some(Held::Database(d)) => return Ok(Tables::Database(d)),
            _ => {}
        }
        // By content: an extension may lie.
        let head = o.head(16)?;
        if head.starts_with(b"PAR1") {
            return monolith_preview::guarded(|| Parquet::open(&mut o.f)).map(|p| Tables::Parquet(Box::new(p)));
        }
        let _one = self.gate();
        if head.starts_with(b"SQLite format 3\0") {
            o.rewind()?;
            let size = o.size;
            let db = Arc::new(monolith_preview::guarded(|| Database::open(&mut o.f, size))?);
            self.previews.put(o, Slot::File, Held::Database(Arc::clone(&db)));
            return Ok(Tables::Database(db));
        }
        let book = Arc::new(Workbook::open(o.bytes(monolith_preview::FILE_CAP)?)?);
        self.previews.put(o, Slot::File, Held::Workbook(Arc::clone(&book)));
        Ok(Tables::Workbook(book))
    }

    /// The tables of a spreadsheet, a SQLite database or a Parquet file, without their rows.
    pub fn preview_tables(&self, id: &RootId, rel: &str) -> FsResult<DataTables> {
        let mut o = self.open_preview(id, rel)?;
        Ok(match self.tables_of(&mut o)? {
            Tables::Workbook(w) => w.tables(),
            Tables::Database(d) => d.tables(),
            Tables::Parquet(p) => p.tables(),
        })
    }

    /// Rows of one table.
    pub fn preview_table_page(&self, id: &RootId, rel: &str, table: u32, start: u64, count: u64) -> FsResult<DataPage> {
        let mut o = self.open_preview(id, rel)?;
        match self.tables_of(&mut o)? {
            Tables::Database(d) => monolith_preview::guarded(|| d.page(table as usize, start, count)),
            Tables::Parquet(p) => monolith_preview::guarded(|| p.page(&mut o.f, start, count)),
            Tables::Workbook(w) => {
                if let Some(Held::Sheet(s)) = self.previews.get(&o, Slot::Sheet(table)) {
                    return Ok(s.page(start, count));
                }
                let _one = self.gate();
                let s = Arc::new(w.sheet(table as usize)?);
                self.previews.put(&o, Slot::Sheet(table), Held::Sheet(Arc::clone(&s)));
                Ok(s.page(start, count))
            }
        }
    }

    /// Lists an archive (never extracted). Like a folder's listing, it leaves out credential
    /// and account files by their names.
    pub fn preview_archive(&self, id: &RootId, rel: &str) -> FsResult<ArchiveListing> {
        let mut o = self.open_preview(id, rel)?;
        let name = o.name.clone();
        let secret = self.archive_secret(id, rel);
        let mut list = monolith_preview::guarded(|| archive::list(&mut o.f, &name, secret.as_ref()))?;
        let rules = self.rules();
        let before = list.entries.len();
        list.entries.retain(|e| !rules.is_protected_entry(&e.path));
        list.total = list.total.saturating_sub((before - list.entries.len()) as u32);
        Ok(list)
    }

    /// One entry of an archive, whole, as it unpacks (`TooLarge` above the entry cap), with what
    /// it looks like: text and its encoding, a picture the webview draws, or bytes.
    pub fn preview_archive_entry(&self, id: &RootId, rel: &str, index: u32) -> FsResult<(EntryHeader, Vec<u8>)> {
        let mut o = self.open_preview(id, rel)?;
        let name = o.name.clone();
        let rules = self.rules();
        let allow = |entry: &str| !rules.is_protected_entry(entry);
        let secret = self.archive_secret(id, rel);
        let (entry, body, more) = monolith_preview::guarded(|| {
            archive::read(&mut o.f, &name, index, archive::ENTRY_CAP, secret.as_ref(), &allow)
        })?;
        if more {
            return Err(FsErrorCode::TooLarge);
        }
        let size = body.len() as u64;
        let ext = kinds::extension(entry.rsplit(['/', '\\']).next().unwrap_or("")).unwrap_or_default();
        let picture = match picture_mime(&body) {
            Some(m) => Some(m),
            None if ext == "svg" && looks_like_svg(&body) => Some("image/svg+xml"),
            None => None,
        };
        if let Some(mime) = picture {
            return Ok((EntryHeader { view: EntryView::Image, mime: mime.to_string(), size, encoding: None }, body));
        }
        let head = &body[..body.len().min(ENTRY_HEAD)];
        let encoding = if body.is_empty() {
            Some("UTF-8".to_string())
        } else {
            text::detect_head(head, self.tld.as_deref()).ok().map(|(enc, _, _)| enc.name().to_string())
        };
        let view = if encoding.is_some() { EntryView::Text } else { EntryView::Hex };
        Ok((EntryHeader { view, mime: String::new(), size, encoding }, body))
    }

    /// A DOCX, PPTX, ODT or ODP as an outline.
    pub fn preview_document(&self, id: &RootId, rel: &str) -> FsResult<DocumentPreview> {
        let mut o = self.open_preview(id, rel)?;
        let _one = self.gate();
        let bytes = o.bytes(monolith_preview::FILE_CAP)?;
        match o.ext().as_str() {
            "docx" | "docm" | "dotx" | "dotm" => docx::read(bytes),
            "pptx" | "pptm" | "ppsx" | "ppsm" | "potx" | "potm" => pptx::read(bytes),
            "odt" | "ott" | "odp" | "otp" => odf::read(bytes),
            _ => Err(FsErrorCode::Unsupported),
        }
    }

    /// A picture, style sheet or font inside a document or a book, with its type.
    pub fn preview_part(&self, id: &RootId, rel: &str, part: &str) -> FsResult<(Vec<u8>, &'static str)> {
        let mut o = self.open_preview(id, rel)?;
        if o.ext() == "epub" {
            return self.book(&mut o)?.resource(part);
        }
        let package = match self.previews.get(&o, Slot::File) {
            Some(Held::Package(p)) => p,
            _ => {
                let _one = self.gate();
                let bytes = o.bytes(monolith_preview::FILE_CAP)?;
                let p = Arc::new(monolith_preview::guarded(|| Package::open(bytes))?);
                self.previews.put(&o, Slot::File, Held::Package(Arc::clone(&p)));
                p
            }
        };
        monolith_preview::guarded(|| {
            package.renew();
            package.resource(part)
        })
    }

    fn book(&self, o: &mut Opened) -> FsResult<Arc<Book>> {
        if let Some(Held::Book(b)) = self.previews.get(o, Slot::File) {
            return Ok(b);
        }
        let _one = self.gate();
        let b = Arc::new(Book::open(o.bytes(monolith_preview::FILE_CAP)?)?);
        self.previews.put(o, Slot::File, Held::Book(Arc::clone(&b)));
        Ok(b)
    }

    /// A book's metadata and reading order.
    pub fn preview_epub(&self, id: &RootId, rel: &str) -> FsResult<EpubPreview> {
        let mut o = self.open_preview(id, rel)?;
        Ok(self.book(&mut o)?.preview())
    }

    /// A chapter as HTML for the static viewer frame: nothing active, nothing remote.
    pub fn preview_epub_chapter(&self, id: &RootId, rel: &str, index: u32) -> FsResult<String> {
        let mut o = self.open_preview(id, rel)?;
        self.book(&mut o)?.chapter(index as usize)
    }

    /// A Jupyter notebook's cells and outputs.
    pub fn preview_notebook(&self, id: &RootId, rel: &str) -> FsResult<NotebookPreview> {
        let mut o = self.open_preview(id, rel)?;
        let _one = self.gate();
        notebook::read(&o.bytes(notebook::FILE_CAP)?)
    }

    /// A font's names, licence and character ranges.
    pub fn preview_font(&self, id: &RootId, rel: &str) -> FsResult<FontPreview> {
        let mut o = self.open_preview(id, rel)?;
        let _one = self.gate();
        font::read(&o.bytes(monolith_preview::FILE_CAP)?)
    }

    /// YAML, TOML or XML as a JSON text for the tree viewer.
    pub fn preview_tree(&self, id: &RootId, rel: &str) -> FsResult<String> {
        let mut o = self.open_preview(id, rel)?;
        let format = tree::format_of(&o.name).ok_or(FsErrorCode::Unsupported)?;
        let bytes = o.bytes(tree::FILE_CAP)?;
        let shown = match format {
            tree::TreeFormat::Xml => monolith_preview::xml::decode(&bytes).into_owned(),
            _ => text::decode(&bytes, None, self.tld.as_deref())?.0,
        };
        tree::to_json(format, &shown)
    }

    /// A file's extension and bytes, for handing a copy to the user's LibreOffice on a click.
    pub fn office_source(&self, id: &RootId, rel: &str, cap: u64) -> FsResult<(String, Vec<u8>)> {
        let mut o = self.open_preview(id, rel)?;
        let bytes = o.bytes(cap)?;
        Ok((o.ext(), bytes))
    }

    /// The tab of a preview closed: what it kept goes.
    pub fn preview_release(&self, id: &RootId, rel: &str) {
        self.previews.release(id, rel);
    }

    /// Lets go of the previews of an archive's entries.
    pub(crate) fn forget_entries(&self, id: &RootId, archive: &str) {
        self.previews.release_entries(id, archive);
    }

    /// Previews kept now (tests and diagnostics).
    pub fn previews_held(&self) -> usize {
        self.previews.count()
    }
}
