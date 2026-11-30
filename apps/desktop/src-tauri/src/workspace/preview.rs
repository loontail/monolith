//! The preview commands: plain models of spreadsheets, databases, documents, books,
//! notebooks, archives and fonts. Each takes a root id and a relative path, or an archive
//! entry's address (`monolith_core::archive::entry_address`: the entry is unpacked into memory
//! and read like a file); the workspace guard opens the file, `monolith-preview` parses it
//! under its caps. Nothing here takes SQL, writes a file or opens another one.

use std::sync::Arc;

use monolith_core::RootId;
use monolith_core::preview::{
    ArchiveListing, DataPage, DataTables, DocumentPreview, EpubPreview, FontPreview, NotebookPreview,
};
use monolith_core::workspace::FsErrorCode;
use monolith_workspace::Workspace;
use tauri::State;

use super::fs::FsBytes;
use super::{blocking, fs_error};
use crate::runtime::CommandError;

type Ws<'a> = State<'a, Arc<Workspace>>;

/// The tables of a spreadsheet (XLSX, XLSM, XLSB, XLS, ODS), a SQLite database or a Parquet
/// file, without their rows.
#[tauri::command]
#[specta::specta]
pub async fn preview_tables(ws: Ws<'_>, root: RootId, path: String) -> Result<DataTables, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.preview_tables(&root, &path).map_err(fs_error)).await
}

/// Up to 1000 rows of one table from row `start`. Formulas are not evaluated; a database is
/// read with one fixed `SELECT`.
#[tauri::command]
#[specta::specta]
pub async fn preview_table_page(
    ws: Ws<'_>,
    root: RootId,
    path: String,
    table: u32,
    start: u64,
    count: u64,
) -> Result<DataPage, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.preview_table_page(&root, &path, table, start, count).map_err(fs_error)).await
}

/// An archive's entries. Nothing is extracted.
#[tauri::command]
#[specta::specta]
pub async fn preview_archive(ws: Ws<'_>, root: RootId, path: String) -> Result<ArchiveListing, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.preview_archive(&root, &path).map_err(fs_error)).await
}

/// One entry of an archive, whole (`tooLarge` above the entry cap): a little-endian `u32`
/// length, that many bytes of JSON (`EntryHeader`: text and its encoding, a picture, or bytes),
/// then the entry's bytes as they unpack.
#[tauri::command]
#[specta::specta]
pub async fn preview_archive_entry(
    ws: Ws<'_>,
    root: RootId,
    path: String,
    index: u32,
) -> Result<FsBytes, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || {
        let (header, body) = ws.preview_archive_entry(&root, &path, index).map_err(fs_error)?;
        let header = serde_json::to_vec(&header).map_err(|_| fs_error(FsErrorCode::Unavailable))?;
        framed(&header, &body)
    })
    .await
}

/// A DOCX, PPTX, ODT or ODP as an outline.
#[tauri::command]
#[specta::specta]
pub async fn preview_document(ws: Ws<'_>, root: RootId, path: String) -> Result<DocumentPreview, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.preview_document(&root, &path).map_err(fs_error)).await
}

/// A picture, style sheet or font inside a document or a book: a little-endian `u32` length,
/// that many bytes of its type, then its bytes. The type comes from the content.
#[tauri::command]
#[specta::specta]
pub async fn preview_part(ws: Ws<'_>, root: RootId, path: String, part: String) -> Result<FsBytes, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || {
        let (body, mime) = ws.preview_part(&root, &path, &part).map_err(fs_error)?;
        framed(mime.as_bytes(), &body)
    })
    .await
}

/// A book's metadata and reading order.
#[tauri::command]
#[specta::specta]
pub async fn preview_epub(ws: Ws<'_>, root: RootId, path: String) -> Result<EpubPreview, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.preview_epub(&root, &path).map_err(fs_error)).await
}

/// A chapter as HTML (UTF-8) for the static viewer frame: no scripts, nothing remote.
#[tauri::command]
#[specta::specta]
pub async fn preview_epub_chapter(ws: Ws<'_>, root: RootId, path: String, index: u32) -> Result<FsBytes, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.preview_epub_chapter(&root, &path, index).map(|h| FsBytes(h.into_bytes())).map_err(fs_error))
        .await
}

/// A Jupyter notebook's cells and the outputs it kept. Nothing runs.
#[tauri::command]
#[specta::specta]
pub async fn preview_notebook(ws: Ws<'_>, root: RootId, path: String) -> Result<NotebookPreview, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.preview_notebook(&root, &path).map_err(fs_error)).await
}

/// A font's names, licence and character ranges.
#[tauri::command]
#[specta::specta]
pub async fn preview_font(ws: Ws<'_>, root: RootId, path: String) -> Result<FontPreview, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.preview_font(&root, &path).map_err(fs_error)).await
}

/// A YAML, TOML or XML file as a JSON text for the tree viewer.
#[tauri::command]
#[specta::specta]
pub async fn preview_tree(ws: Ws<'_>, root: RootId, path: String) -> Result<String, CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || ws.preview_tree(&root, &path).map_err(fs_error)).await
}

/// The preview's tab closed: what the core kept for paging goes.
#[tauri::command]
#[specta::specta]
pub async fn preview_release(ws: Ws<'_>, root: RootId, path: String) -> Result<(), CommandError> {
    let ws = Arc::clone(&ws);
    blocking(move || {
        ws.preview_release(&root, &path);
        Ok(())
    })
    .await
}

fn framed(header: &[u8], body: &[u8]) -> Result<FsBytes, CommandError> {
    let len = u32::try_from(header.len()).map_err(|_| fs_error(FsErrorCode::Unavailable))?;
    let mut out = Vec::with_capacity(4 + header.len() + body.len());
    out.extend_from_slice(&len.to_le_bytes());
    out.extend_from_slice(header);
    out.extend_from_slice(body);
    Ok(FsBytes(out))
}
