//! File previews: the plain models the
//! UI renders for spreadsheets, databases, documents, notebooks, archives and fonts. The
//! readers are in `monolith-preview` (bytes in, models out) and reach files through
//! `monolith-workspace`'s guard; no IO here.
//!
//! Everything in these models is text and numbers from an untrusted file. The UI shows it as
//! text nodes and never as markup; a formula is never evaluated, a link never followed by
//! itself, a script never run.

use serde::{Deserialize, Serialize};

/// Something a preview left out or wants the user to know, for the UI to word.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PreviewNote {
    pub code: PreviewNoteCode,
    /// How many, where the code counts something (0 otherwise).
    pub count: u32,
}

impl PreviewNote {
    pub fn new(code: PreviewNoteCode, count: usize) -> PreviewNote {
        PreviewNote { code, count: u32::try_from(count).unwrap_or(u32::MAX) }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum PreviewNoteCode {
    /// The preview stops at its caps: the rest of the file is not shown.
    Truncated,
    /// Parts (sheets, tables, columns, chapters) that could not be read.
    Unreadable,
    /// Remote images or resources, never loaded.
    RemoteBlocked,
    /// Scripts, widgets and other active content, never run.
    ActiveBlocked,
    /// The file carries macros; they are not read or run.
    Macros,
    /// Pictures in a format not shown here.
    ImagesNotShown,
    /// Deleted (tracked) text left out.
    DeletedText,
    /// Archive entries with a path that would leave the folder it is unpacked to.
    UnsafePaths,
    /// Archive entries that unpack to far more than they take up.
    HighRatio,
    /// The database has changes in its write-ahead log, which is not read.
    WalNotRead,
    /// Only cached values are shown: formulas are not evaluated.
    CachedValues,
    /// Columns whose encoding or type is not read here.
    ColumnsNotShown,
    /// A font collection: the preview text uses the first face only.
    FirstFaceOnly,
    /// Comments left out.
    CommentsNotShown,
}

// --- Tables: spreadsheets, SQLite, Parquet -------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum DataFormat {
    Xlsx,
    Xlsb,
    Xls,
    Ods,
    Sqlite,
    Parquet,
}

/// A file made of tables, without their rows.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DataTables {
    pub format: DataFormat,
    pub tables: Vec<DataTable>,
    pub notes: Vec<PreviewNote>,
    /// The program that wrote it, when the file says (Parquet).
    pub created_by: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum DataTableKind {
    Sheet,
    Table,
    View,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DataTable {
    pub name: String,
    pub kind: DataTableKind,
    /// A hidden sheet.
    pub hidden: bool,
    /// Rows, when the file says without reading them all.
    pub rows: Option<u64>,
    /// Known columns (empty for a sheet).
    pub columns: Vec<DataColumn>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DataColumn {
    pub name: String,
    /// The declared type ("INTEGER", "BYTE_ARRAY (UTF8)"), or "".
    pub type_name: String,
    /// Values are numbers (the UI aligns them right).
    pub numeric: bool,
}

/// Rows of one table. A null cell is `None`; a blob is described, never sent.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DataPage {
    pub columns: Vec<DataColumn>,
    /// The first row's number (0-based).
    pub start: u64,
    pub rows: Vec<Vec<Option<String>>>,
    /// Rows the table has here (after the caps).
    pub total_rows: u64,
    pub notes: Vec<PreviewNote>,
}

// --- Archives ------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ArchiveFormat {
    Zip,
    Tar,
    TarGz,
    TarXz,
    TarZst,
    SevenZ,
    /// One compressed file.
    Gz,
    Xz,
    Zst,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ArchiveListing {
    pub format: ArchiveFormat,
    /// At most the listing cap, in the archive's order.
    pub entries: Vec<ArchiveEntry>,
    /// Entries in the archive (as far as it was read).
    pub total: u32,
    /// The sizes the entries declare, summed.
    pub unpacked: u64,
    pub notes: Vec<PreviewNote>,
    /// Whether files can be added to it.
    pub write: ArchiveWrite,
    /// A password protects it: some of its entries (a zip's, a 7z's), or a 7z's header.
    pub encrypted: bool,
    /// Its names need the password too (a 7z's encrypted header).
    pub names_encrypted: bool,
}

/// Whether an archive takes new entries.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ArchiveWrite {
    /// A zip, a plain tar or a 7z: entries are added and replaced cheaply (a 7z's packed blocks
    /// are copied as they are; only a solid block that loses a replaced entry is packed again).
    InPlace,
    /// A compressed tar: a change writes all of it again.
    Rewrite,
    /// A signed or checksummed package (jar, apk, vsix, whl, nupkg, crate): writing would break
    /// it, so it is only extracted from.
    Signed,
    /// One compressed file, not a container.
    Single,
    /// A format not written here (tar.xz, a self-extracting zip).
    ReadOnly,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ArchiveEntry {
    /// The entry's place in the listing; `preview_archive_entry` names it by this.
    pub index: u32,
    /// The name as the archive stores it, with control and bidi characters escaped and `/`
    /// separators. Shown only; nothing is ever written under it.
    pub path: String,
    pub is_dir: bool,
    /// The size the archive declares.
    pub size: u64,
    /// Bytes in the archive (0 when the format does not say).
    pub packed: u64,
    pub mtime_ms: Option<i64>,
    /// The path is absolute, has a drive, or climbs out with `..` (a "zip slip").
    pub unsafe_path: bool,
    pub encrypted: bool,
    /// A link's target, shown only.
    pub link: Option<String>,
    /// It can be previewed (a file, not encrypted, a known compression).
    pub previewable: bool,
}

/// What an archive entry's bytes look like.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum EntryView {
    /// Text in `encoding`.
    Text,
    /// A picture the webview draws through `<img>` (`mime` says which).
    Image,
    /// Bytes.
    Hex,
}

/// The header of `preview_archive_entry`'s body, which is the entry's bytes as they unpack.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct EntryHeader {
    pub view: EntryView,
    /// The image type ("" otherwise).
    pub mime: String,
    /// Bytes the entry unpacked to.
    pub size: u64,
    /// The text's encoding, as WHATWG names it (a text entry only).
    pub encoding: Option<String>,
}

// --- Documents -----------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum DocumentFormat {
    Docx,
    Pptx,
    Odt,
    Odp,
}

/// A document as an outline: text, lists, tables and pictures, without its page layout.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DocumentPreview {
    pub format: DocumentFormat,
    pub title: Option<String>,
    pub author: Option<String>,
    /// One section for a text document, one per slide for a presentation.
    pub sections: Vec<DocSection>,
    pub notes: Vec<PreviewNote>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DocSection {
    /// The slide's title.
    pub title: Option<String>,
    pub hidden: bool,
    pub blocks: Vec<DocBlock>,
    /// The speaker's notes, or a text document's footnotes.
    pub footnotes: Vec<DocBlock>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum DocAlign {
    #[default]
    Start,
    Center,
    End,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "t", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum DocBlock {
    Heading {
        level: u8,
        runs: Vec<DocRun>,
    },
    Paragraph {
        align: DocAlign,
        runs: Vec<DocRun>,
    },
    ListItem {
        /// Nesting, from 0.
        level: u8,
        /// "1." for an ordered list, "" for a bullet.
        marker: String,
        runs: Vec<DocRun>,
    },
    Table {
        rows: Vec<Vec<DocCell>>,
    },
    /// A picture inside the file: `preview_part` reads `part`.
    Image {
        part: String,
        alt: String,
        /// CSS pixels, 0 when unknown.
        width: u32,
        height: u32,
    },
    /// A picture elsewhere, never loaded.
    RemoteImage {
        address: String,
    },
    PageBreak,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DocCell {
    pub blocks: Vec<DocBlock>,
    pub colspan: u32,
    pub rowspan: u32,
}

/// Text of one look.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct DocRun {
    pub text: String,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    pub mono: bool,
    /// The address of a link, shown; a click opens the app's link dialog.
    pub href: Option<String>,
}

// --- EPUB ----------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct EpubPreview {
    pub title: Option<String>,
    pub authors: Vec<String>,
    pub language: Option<String>,
    pub publisher: Option<String>,
    /// The reading order. `preview_epub_chapter` names one by its index.
    pub chapters: Vec<EpubChapter>,
    pub notes: Vec<PreviewNote>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct EpubChapter {
    /// The part inside the book.
    pub part: String,
    /// From the table of contents, when it names this part.
    pub title: Option<String>,
    /// Nesting in the table of contents, from 0.
    pub depth: u8,
}

// --- Notebooks -----------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NotebookPreview {
    /// The code cells' language ("python"), or "".
    pub language: String,
    pub kernel: Option<String>,
    pub cells: Vec<NotebookCell>,
    pub notes: Vec<PreviewNote>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum NotebookCellKind {
    Markdown,
    Code,
    Raw,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NotebookCell {
    pub kind: NotebookCellKind,
    pub source: String,
    pub execution_count: Option<u32>,
    pub outputs: Vec<NotebookOutput>,
    /// Pictures a Markdown cell carries (`attachment:<name>`).
    pub attachments: Vec<NotebookImage>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct NotebookImage {
    pub name: String,
    /// "image/png", "image/jpeg", "image/gif" or "image/webp".
    pub mime: String,
    /// Base64 without line breaks.
    pub data: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "t", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum NotebookOutput {
    Stream {
        /// stderr.
        error: bool,
        text: String,
    },
    Error {
        name: String,
        value: String,
        /// With ANSI colours.
        traceback: String,
    },
    /// A result or a displayed object, in the forms the notebook kept.
    Data {
        execution_count: Option<u32>,
        text: Option<String>,
        markdown: Option<String>,
        latex: Option<String>,
        image: Option<NotebookImage>,
        /// SVG source, drawn only through `<img>`.
        svg: Option<String>,
        /// HTML source, shown only in a viewer frame without scripts, on a click.
        html: Option<String>,
        json: Option<String>,
        /// Forms that would run code (JavaScript, widgets): named, never run.
        blocked: Vec<String>,
    },
}

// --- Fonts ---------------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FontPreview {
    /// "TrueType", "OpenType", "WOFF", "WOFF2" or "Collection".
    pub format: String,
    pub faces: Vec<FontFacePreview>,
    pub notes: Vec<PreviewNote>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FontFacePreview {
    pub family: Option<String>,
    pub subfamily: Option<String>,
    pub full_name: Option<String>,
    pub postscript_name: Option<String>,
    pub version: Option<String>,
    pub copyright: Option<String>,
    pub trademark: Option<String>,
    pub manufacturer: Option<String>,
    pub designer: Option<String>,
    pub license: Option<String>,
    pub license_url: Option<String>,
    pub glyphs: u32,
    pub units_per_em: u32,
    /// 100 to 900.
    pub weight: u32,
    pub italic: bool,
    pub monospaced: bool,
    /// A variable font's axes.
    pub axes: Vec<FontAxis>,
    /// Characters the font maps.
    pub characters: u32,
    /// The mapped characters as ranges (the first ones, at the cap).
    pub ranges: Vec<FontRange>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FontAxis {
    pub tag: String,
    pub min: f32,
    pub default: f32,
    pub max: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct FontRange {
    pub first: u32,
    pub last: u32,
}
