//! Extraction with caps (ADR 0014), after the download is verified:
//!
//! - every entry name is checked by [`safe_relative`]: no absolute or drive paths, no `..`,
//!   no alternate data streams, no reserved device names, no trailing dots or spaces (which
//!   Windows strips, so two names could land on one file);
//! - links (zip symlinks, tar symlinks and hard links) and special files are refused;
//! - files are created with `create_new` inside a fresh folder, so a duplicate (or a
//!   case-only duplicate on NTFS) fails instead of overwriting;
//! - caps on the entry count, each file's size and the total, counted on the bytes actually
//!   written (a zip's declared sizes are not trusted);
//! - afterwards the tree is walked once more: no reparse point may be inside.
//!
//! Each file's SHA-256 is computed while it is written (install.json).

use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

use crate::catalog::Format;
use crate::verify::HashingWriter;

/// Caps of one extraction.
#[derive(Clone, Copy, Debug)]
pub struct Caps {
    pub max_entries: usize,
    pub max_file: u64,
    pub max_total: u64,
}

impl Default for Caps {
    fn default() -> Caps {
        Caps { max_entries: 50_000, max_file: 512 << 20, max_total: 2 << 30 }
    }
}

/// One extracted file (install.json).
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct FileEntry {
    /// Relative, with `/` separators.
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum ExtractError {
    #[error("the archive has an unsafe entry: {0}")]
    Unsafe(String),
    #[error("the archive has a link or special file: {0}")]
    Link(String),
    #[error("the archive lists {0} twice")]
    Duplicate(String),
    #[error("the archive is larger than allowed")]
    TooLarge,
    #[error("the archive has too many entries")]
    TooManyEntries,
    #[error("the archive is damaged: {0}")]
    Damaged(String),
    #[error("cannot write the files: {0}")]
    Io(String),
}

impl ExtractError {
    pub fn code(&self) -> &'static str {
        match self {
            ExtractError::Unsafe(_) => "unsafeArchive",
            ExtractError::Link(_) => "archiveLink",
            ExtractError::Duplicate(_) => "archiveDuplicate",
            ExtractError::TooLarge => "archiveTooLarge",
            ExtractError::TooManyEntries => "archiveTooManyEntries",
            ExtractError::Damaged(_) => "archiveDamaged",
            ExtractError::Io(_) => "io",
        }
    }
}

fn io_err(e: io::Error) -> ExtractError {
    ExtractError::Io(e.to_string())
}

const RESERVED: &[&str] = &["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"];

fn reserved(component: &str) -> bool {
    let stem = component.split('.').next().unwrap_or(component).trim_end().to_ascii_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        return true;
    }
    let b = stem.as_bytes();
    b.len() == 4
        && (stem.starts_with("COM") || stem.starts_with("LPT"))
        && (b[3].is_ascii_digit() || matches!(stem.chars().nth(3), Some('¹' | '²' | '³')))
}

/// A relative path that stays inside the folder it is joined to, with `/` separators.
pub fn safe_relative(name: &str) -> Result<String, ExtractError> {
    let unsafe_ = || ExtractError::Unsafe(name.chars().take(200).collect());
    let normalized = name.replace('\\', "/");
    if normalized.is_empty() || normalized.starts_with('/') || normalized.contains('\0') {
        return Err(unsafe_());
    }
    let mut parts = Vec::new();
    for part in normalized.split('/') {
        match part {
            "" | "." => continue,
            ".." => return Err(unsafe_()),
            p => {
                if p.chars().any(|c| c.is_control() || matches!(c, ':' | '<' | '>' | '"' | '|' | '?' | '*'))
                    || p.ends_with('.')
                    || p.ends_with(' ')
                    || reserved(p)
                {
                    return Err(unsafe_());
                }
                parts.push(p);
            }
        }
    }
    if parts.is_empty() {
        return Err(unsafe_());
    }
    let joined = parts.join("/");
    // Belt and braces: what std makes of it must be plain normal components.
    if !Path::new(&joined).components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(unsafe_());
    }
    Ok(joined)
}

/// Writes one file under `dest` (create_new, capped), returning its entry.
fn write_file(
    dest: &Path,
    rel: &str,
    reader: &mut dyn Read,
    caps: &Caps,
    total: &mut u64,
) -> Result<FileEntry, ExtractError> {
    let path = dest.join(rel);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(io_err)?;
    }
    let file = match OpenOptions::new().write(true).create_new(true).open(&path) {
        Ok(f) => f,
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => return Err(ExtractError::Duplicate(rel.to_string())),
        Err(e) => return Err(io_err(e)),
    };
    let mut writer = HashingWriter::new(io::BufWriter::new(file));
    let mut limited = reader.take(caps.max_file + 1);
    let mut buf = vec![0u8; 64 << 10];
    let mut size: u64 = 0;
    loop {
        let n = limited.read(&mut buf).map_err(|e| ExtractError::Damaged(e.to_string()))?;
        if n == 0 {
            break;
        }
        size += n as u64;
        *total += n as u64;
        if size > caps.max_file || *total > caps.max_total {
            return Err(ExtractError::TooLarge);
        }
        writer.write_all(&buf[..n]).map_err(io_err)?;
    }
    let (inner, digests) = writer.finish();
    inner.into_inner().map_err(|e| io_err(e.into_error()))?.sync_all().map_err(io_err)?;
    Ok(FileEntry { path: rel.to_string(), size, sha256: digests.sha256 })
}

fn zip(archive: &Path, dest: &Path, caps: &Caps) -> Result<Vec<FileEntry>, ExtractError> {
    let file = File::open(archive).map_err(io_err)?;
    let mut zip = ::zip::ZipArchive::new(io::BufReader::new(file)).map_err(|e| ExtractError::Damaged(e.to_string()))?;
    if zip.len() > caps.max_entries {
        return Err(ExtractError::TooManyEntries);
    }
    let mut out = Vec::new();
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| ExtractError::Damaged(e.to_string()))?;
        let raw = String::from_utf8_lossy(entry.name_raw()).into_owned();
        if entry.is_symlink() {
            return Err(ExtractError::Link(raw));
        }
        if entry.enclosed_name().is_none() {
            return Err(ExtractError::Unsafe(raw));
        }
        if entry.is_dir() {
            let rel = safe_relative(raw.trim_end_matches(['/', '\\']))?;
            std::fs::create_dir_all(dest.join(&rel)).map_err(io_err)?;
            continue;
        }
        let rel = safe_relative(&raw)?;
        if entry.size() > caps.max_file {
            return Err(ExtractError::TooLarge);
        }
        out.push(write_file(dest, &rel, &mut entry, caps, &mut total)?);
    }
    Ok(out)
}

/// `folder` as a package's place: names under `node_modules/`, one or scoped, as deep as they nest.
fn npm_folder(folder: &str) -> Result<String, ExtractError> {
    let rel = safe_relative(folder)?;
    let mut parts = rel.split('/').peekable();
    while let Some(part) = parts.next() {
        let name = if part == "node_modules" { parts.next() } else { None };
        let scoped = name.is_some_and(|n| n.starts_with('@'));
        let whole = match name {
            Some("node_modules") | None => false,
            Some(_) => !scoped || parts.next().is_some_and(|n| n != "node_modules"),
        };
        if !whole {
            return Err(ExtractError::Unsafe(folder.to_string()));
        }
    }
    Ok(rel)
}

/// A tar.gz; with `npm`, the single top folder becomes that folder (`node_modules/<package>`).
fn tgz(archive: &Path, dest: &Path, caps: &Caps, npm: Option<&str>) -> Result<Vec<FileEntry>, ExtractError> {
    let file = File::open(archive).map_err(io_err)?;
    let mut tar = ::tar::Archive::new(flate2::read::GzDecoder::new(io::BufReader::new(file)));
    let mut out = Vec::new();
    let mut total = 0u64;
    let mut count = 0usize;
    let mut top: Option<String> = None;
    let target_root = npm.map(npm_folder).transpose()?;
    for entry in tar.entries().map_err(|e| ExtractError::Damaged(e.to_string()))? {
        let mut entry = entry.map_err(|e| ExtractError::Damaged(e.to_string()))?;
        count += 1;
        if count > caps.max_entries {
            return Err(ExtractError::TooManyEntries);
        }
        let raw = String::from_utf8_lossy(&entry.path_bytes()).into_owned();
        let kind = entry.header().entry_type();
        use ::tar::EntryType;
        let is_file = match kind {
            EntryType::Regular | EntryType::Continuous => true,
            EntryType::Directory => false,
            // Metadata records the tar reader already applied.
            EntryType::XGlobalHeader | EntryType::XHeader | EntryType::GNULongName => continue,
            _ => return Err(ExtractError::Link(raw)),
        };
        let mut rel = safe_relative(raw.trim_end_matches('/'))?;
        if let Some(root) = &target_root {
            let (first, rest) = rel.split_once('/').map_or((rel.as_str(), ""), |(a, b)| (a, b));
            match &top {
                None => top = Some(first.to_string()),
                Some(t) if t == first => {}
                Some(_) => return Err(ExtractError::Unsafe(raw)),
            }
            if rest.is_empty() {
                if is_file {
                    return Err(ExtractError::Unsafe(raw));
                }
                continue;
            }
            rel = format!("{root}/{rest}");
        }
        if !is_file {
            std::fs::create_dir_all(dest.join(&rel)).map_err(io_err)?;
            continue;
        }
        if entry.header().size().unwrap_or(0) > caps.max_file {
            return Err(ExtractError::TooLarge);
        }
        out.push(write_file(dest, &rel, &mut entry, caps, &mut total)?);
    }
    Ok(out)
}

/// No reparse point (symlink, junction, mount point) anywhere under `root`.
pub fn assert_no_links(root: &Path) -> Result<(), ExtractError> {
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).map_err(io_err)? {
            let entry = entry.map_err(io_err)?;
            let meta = std::fs::symlink_metadata(entry.path()).map_err(io_err)?;
            if is_link(&meta) {
                return Err(ExtractError::Link(entry.file_name().to_string_lossy().into_owned()));
            }
            if meta.is_dir() {
                stack.push(entry.path());
            }
        }
    }
    Ok(())
}

#[cfg(windows)]
fn is_link(meta: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    meta.file_type().is_symlink() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

#[cfg(not(windows))]
fn is_link(meta: &std::fs::Metadata) -> bool {
    meta.file_type().is_symlink()
}

/// Extracts (or copies, for `raw`) `archive` into `dest`, which must exist and be empty.
/// `name` is the asset's file name (`raw`), `folder` a package's place (`npm`).
pub fn extract(
    format: Format,
    archive: &Path,
    dest: &Path,
    name: &str,
    folder: Option<&str>,
    caps: &Caps,
) -> Result<Vec<FileEntry>, ExtractError> {
    let files = match format {
        Format::Zip => zip(archive, dest, caps)?,
        Format::Tgz => tgz(archive, dest, caps, None)?,
        Format::Npm => {
            let folder = folder.ok_or_else(|| ExtractError::Unsafe(name.into()))?;
            let files = tgz(archive, dest, caps, Some(folder))?;
            // One package of many: only what it brought is new.
            assert_no_links(&dest.join(folder))?;
            return Ok(files);
        }
        Format::Raw => {
            let rel = safe_relative(name)?;
            if rel.contains('/') {
                return Err(ExtractError::Unsafe(name.to_string()));
            }
            let mut f = File::open(archive).map_err(io_err)?;
            let mut total = 0;
            vec![write_file(dest, &rel, &mut f, caps, &mut total)?]
        }
    };
    assert_no_links(dest)?;
    Ok(files)
}

/// The installed file a launch names: the exact relative path, else the one file with that
/// name anywhere in the install (archives differ in their top folders).
pub fn find_installed(files: &[FileEntry], wanted: &str) -> Option<PathBuf> {
    let wanted = wanted.replace('\\', "/");
    if let Some(f) = files.iter().find(|f| f.path.eq_ignore_ascii_case(&wanted)) {
        return Some(PathBuf::from(&f.path));
    }
    let base = wanted.rsplit('/').next().unwrap_or(&wanted);
    let mut matches = files.iter().filter(|f| f.path.rsplit('/').next().is_some_and(|b| b.eq_ignore_ascii_case(base)));
    match (matches.next(), matches.next()) {
        (Some(one), None) => Some(PathBuf::from(&one.path)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn unsafe_names_are_refused() {
        for bad in [
            "../evil.exe",
            "a/../../evil.exe",
            "/abs/path",
            "\\abs\\path",
            "C:\\Windows\\evil.exe",
            "C:evil.exe",
            "a/b:stream",
            "nul",
            "NUL.txt",
            "bin/COM1.exe",
            "lpt9",
            "trailing./x",
            "space /x",
            "a\0b",
            "",
            ".",
            "./",
            "a/<b>",
        ] {
            assert!(safe_relative(bad).is_err(), "{bad:?} passed");
        }
        assert_eq!(safe_relative("bin/clangd.exe").unwrap(), "bin/clangd.exe");
        assert_eq!(safe_relative("bin\\clangd.exe").unwrap(), "bin/clangd.exe");
        assert_eq!(safe_relative("./a//b/").unwrap(), "a/b");
        assert_eq!(safe_relative("console.log.js").unwrap(), "console.log.js");
        assert_eq!(safe_relative("company.txt").unwrap(), "company.txt");
    }

    #[test]
    fn a_package_stays_in_its_folder() {
        for good in [
            "node_modules/svelte",
            "node_modules/@vscode/emmet-helper",
            "node_modules/a/node_modules/b",
            "node_modules/@s/a/node_modules/@t/b",
        ] {
            assert_eq!(npm_folder(good).as_deref(), Ok(good));
        }
        for bad in [
            "svelte",
            "node_modules",
            "node_modules/a/b",
            "node_modules/@scope",
            "node_modules/@scope/node_modules",
            "node_modules/a/node_modules",
            "node_modules/node_modules/a",
            "node_modules/../a",
            "C:/node_modules/a",
        ] {
            assert!(npm_folder(bad).is_err(), "{bad} passed");
        }
    }

    #[test]
    fn launch_paths_are_found_by_path_or_unique_name() {
        let f = |p: &str| FileEntry { path: p.into(), size: 1, sha256: String::new() };
        let files = vec![f("clangd_23.1.0/bin/clangd.exe"), f("clangd_23.1.0/LICENSE.TXT"), f("a/x.dll"), f("b/x.dll")];
        assert_eq!(find_installed(&files, "clangd.exe"), Some(PathBuf::from("clangd_23.1.0/bin/clangd.exe")));
        assert_eq!(
            find_installed(&files, "clangd_23.1.0/bin/clangd.exe"),
            Some(PathBuf::from("clangd_23.1.0/bin/clangd.exe"))
        );
        assert_eq!(find_installed(&files, "x.dll"), None, "ambiguous");
        assert_eq!(find_installed(&files, "missing.exe"), None);
    }
}
