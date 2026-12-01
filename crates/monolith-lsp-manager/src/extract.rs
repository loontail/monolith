//! Extraction with caps, after the download is verified:
//!
//! - every entry name is checked by [`safe_relative`]: no absolute or drive paths, no `..`,
//!   no alternate data streams, no reserved device names, no trailing dots or spaces (which
//!   Windows strips, so two names could land on one file);
//! - links (zip symlinks, tar symlinks and hard links) and special files are refused; on Unix a
//!   tar's symbolic link is made when it is relative and leads to a place inside the install
//!   without passing another link (Node.js's `bin/npm`), and refused otherwise;
//! - files are created with `create_new` inside a fresh folder, so a duplicate (or a
//!   case-only duplicate on NTFS, APFS) fails instead of overwriting;
//! - on Unix a file is executable (0755) when its entry says so, and a `raw` or `gz` program
//!   always; nothing else of an entry's mode is kept (no set-id bit, no write for others);
//! - caps on the entry count, each file's size and the total, counted on the bytes actually
//!   written (a zip's declared sizes are not trusted);
//! - afterwards the tree is walked once more: no reparse point may be inside (on Unix no link but
//!   the ones made as above).
//!
//! Each file's SHA-256 is computed while it is written (install.json).
//!
//! Nothing here marks a file as downloaded from the internet, nor does the download
//! (net.rs, over `ureq`): macOS sets its quarantine attribute only for apps that ask for it
//! (`LSFileQuarantineEnabled`) or that run sandboxed, and Monolith does neither. So
//! Gatekeeper does not assess a server when it first starts, as it would a program a browser
//! saved; what vouches for it is the catalog's hash and the publisher's checks above, and on
//! Apple silicon the kernel still runs only code that carries a signature (the publishers'
//! arm64 builds are signed by their linker at least).

use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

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

/// A relative path that stays inside the folder it is joined to, with `/` separators
/// ([`monolith_archive::safe_relative`], the rule the project's extraction shares).
pub fn safe_relative(name: &str) -> Result<String, ExtractError> {
    monolith_archive::safe_relative(name).ok_or_else(|| ExtractError::Unsafe(name.chars().take(200).collect()))
}

/// Writes one file under `dest` (create_new, capped), returning its entry. `run`: it is a
/// program, executable on Unix.
fn write_file(
    dest: &Path,
    rel: &str,
    reader: &mut dyn Read,
    run: bool,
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
    let file = inner.into_inner().map_err(|e| io_err(e.into_error()))?;
    if run {
        executable(&file)?;
    }
    file.sync_all().map_err(io_err)?;
    Ok(FileEntry { path: rel.to_string(), size, sha256: digests.sha256 })
}

/// Makes a file executable by its user and readable by everyone (Unix; elsewhere nothing).
fn executable(file: &File) -> Result<(), ExtractError> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(std::fs::Permissions::from_mode(0o755)).map_err(io_err)?;
    }
    #[cfg(not(unix))]
    let _ = file;
    Ok(())
}

/// An entry's mode says it is a program (an execute bit is set).
fn runs(mode: Option<u32>) -> bool {
    mode.is_some_and(|m| m & 0o111 != 0)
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
        let run = runs(entry.unix_mode());
        out.push(write_file(dest, &rel, &mut entry, run, caps, &mut total)?);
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

/// The most memory (KiB) an xz archive may ask for: xz's own presets go up to a 64 MiB dictionary,
/// which needs 65 MiB (zls's builds); the archive is the verified one by then.
const XZ_MEMORY_KIB: u32 = 128 << 10;

/// A tar.gz; with `npm`, the single top folder becomes that folder (`node_modules/<package>`).
fn tgz(archive: &Path, dest: &Path, caps: &Caps, npm: Option<&str>) -> Result<Vec<FileEntry>, ExtractError> {
    let file = File::open(archive).map_err(io_err)?;
    tar(flate2::read::GzDecoder::new(io::BufReader::new(file)), dest, caps, npm)
}

/// A tar.xz.
fn txz(archive: &Path, dest: &Path, caps: &Caps) -> Result<Vec<FileEntry>, ExtractError> {
    let file = File::open(archive).map_err(io_err)?;
    tar(lzma_rust2::XzReader::new_mem_limit(io::BufReader::new(file), true, XZ_MEMORY_KIB), dest, caps, None)
}

/// The entries of a tar stream; with `npm`, the single top folder becomes that folder.
fn tar(stream: impl Read, dest: &Path, caps: &Caps, npm: Option<&str>) -> Result<Vec<FileEntry>, ExtractError> {
    let mut tar = ::tar::Archive::new(stream);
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
            EntryType::Symlink if cfg!(unix) && npm.is_none() => {
                let target = entry.link_name_bytes().map(|t| String::from_utf8_lossy(&t).into_owned());
                let rel = safe_relative(raw.trim_end_matches('/'))?;
                symlink(dest, &rel, target.as_deref().ok_or_else(|| ExtractError::Link(raw.clone()))?)?;
                continue;
            }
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
        let run = runs(entry.header().mode().ok());
        out.push(write_file(dest, &rel, &mut entry, run, caps, &mut total)?);
    }
    Ok(out)
}

/// Where a link at `rel` (inside the install) that names `target` leads, relative to the install.
/// A target is some `..` and then names, nothing else (a `..` after a name would go back through
/// whatever that name is); `None` for one that is absolute, leaves the install or is the install
/// itself.
fn link_place(rel: &str, target: &str) -> Option<String> {
    if target.is_empty() || target.starts_with('/') || target.contains(['\\', '\0', ':']) {
        return None;
    }
    let mut parts: Vec<&str> = rel.split('/').collect();
    parts.pop();
    let mut named = false;
    for part in target.split('/') {
        match part {
            ".." if !named => {
                parts.pop()?;
            }
            "" | "." | ".." => return None,
            p => {
                named = true;
                parts.push(p);
            }
        }
    }
    let joined = parts.join("/");
    (named && safe_relative(&joined).ok()? == joined).then_some(joined)
}

/// Makes the symbolic link `rel` to `target`, which must stay inside `dest` (Unix).
fn symlink(dest: &Path, rel: &str, target: &str) -> Result<(), ExtractError> {
    if link_place(rel, target).is_none() {
        return Err(ExtractError::Link(rel.to_string()));
    }
    let path = dest.join(rel);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(io_err)?;
    }
    #[cfg(unix)]
    match std::os::unix::fs::symlink(target, &path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Err(ExtractError::Duplicate(rel.to_string())),
        Err(e) => Err(io_err(e)),
    }
    #[cfg(not(unix))]
    Err(ExtractError::Link(rel.to_string()))
}

/// No reparse point (symlink, junction, mount point) anywhere under `root`; on Unix no symbolic
/// link but one that leads to a file or folder inside `root` without passing another link.
pub fn assert_no_links(root: &Path) -> Result<(), ExtractError> {
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).map_err(io_err)? {
            let entry = entry.map_err(io_err)?;
            let meta = std::fs::symlink_metadata(entry.path()).map_err(io_err)?;
            if is_link(&meta) {
                if cfg!(unix) && link_stays(root, &entry.path()) {
                    continue;
                }
                return Err(ExtractError::Link(entry.file_name().to_string_lossy().into_owned()));
            }
            if meta.is_dir() {
                stack.push(entry.path());
            }
        }
    }
    Ok(())
}

/// The symbolic link at `path` leads to something that is there inside `root`, and neither the
/// folders it is in nor anything on its way is a link: what it leads to is where its text says.
fn link_stays(root: &Path, path: &Path) -> bool {
    let Ok(rel) = path.strip_prefix(root) else { return false };
    let Some(rel) = rel.to_str().map(|r| r.replace('\\', "/")) else { return false };
    let Some(target) = std::fs::read_link(path).ok().and_then(|t| t.to_str().map(str::to_string)) else {
        return false;
    };
    let Some(place) = link_place(&rel, &target) else { return false };
    // Its own folders, then where it leads: real folders, and a real file or folder at the end.
    let folders = rel.rsplit_once('/').map_or(Vec::new(), |(dir, _)| dir.split('/').collect());
    let ways = [(folders, true), (place.split('/').collect::<Vec<&str>>(), false)];
    for (parts, all_folders) in ways {
        let mut at = root.to_path_buf();
        for (i, part) in parts.iter().enumerate() {
            at.push(part);
            let Ok(meta) = std::fs::symlink_metadata(&at) else { return false };
            if meta.file_type().is_symlink() || ((all_folders || i + 1 < parts.len()) && !meta.is_dir()) {
                return false;
            }
        }
    }
    true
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

/// Extracts (or copies, for `raw`, or unpacks, for `gz`) `archive` into `dest`, which must exist
/// and be empty. `name` is the asset's file name; `folder` a package's place (`npm`), or the name
/// a `raw` or `gz` program is kept under (by default the asset's name, a `gz` one's without
/// `.gz`).
pub fn extract(
    format: Format,
    archive: &Path,
    dest: &Path,
    name: &str,
    folder: Option<&str>,
    caps: &Caps,
) -> Result<Vec<FileEntry>, ExtractError> {
    let program = |default: &str| -> Result<String, ExtractError> {
        let wanted = folder.unwrap_or(default);
        let rel = safe_relative(wanted)?;
        if rel.contains('/') {
            return Err(ExtractError::Unsafe(wanted.to_string()));
        }
        Ok(rel)
    };
    let files = match format {
        Format::Zip => zip(archive, dest, caps)?,
        Format::Tgz => tgz(archive, dest, caps, None)?,
        Format::Txz => txz(archive, dest, caps)?,
        Format::Npm => {
            let folder = folder.ok_or_else(|| ExtractError::Unsafe(name.into()))?;
            let files = tgz(archive, dest, caps, Some(folder))?;
            // One package of many: only what it brought is new.
            assert_no_links(&dest.join(folder))?;
            return Ok(files);
        }
        Format::Raw => {
            let rel = program(name)?;
            let mut f = File::open(archive).map_err(io_err)?;
            let mut total = 0;
            vec![write_file(dest, &rel, &mut f, true, caps, &mut total)?]
        }
        Format::Gz => {
            let rel = program(name.strip_suffix(".gz").unwrap_or(name))?;
            let f = File::open(archive).map_err(io_err)?;
            let mut unpacked = flate2::read::GzDecoder::new(io::BufReader::new(f));
            let mut total = 0;
            vec![write_file(dest, &rel, &mut unpacked, true, caps, &mut total)?]
        }
    };
    assert_no_links(dest)?;
    Ok(files)
}

/// The installed file a launch names: the exact relative path, else the one file whose path ends
/// with it (`bin/node` under an archive's top folder), else the one file with that name anywhere
/// in the install (archives differ in their top folders).
pub fn find_installed(files: &[FileEntry], wanted: &str) -> Option<PathBuf> {
    let wanted = wanted.replace('\\', "/");
    if let Some(f) = files.iter().find(|f| f.path.eq_ignore_ascii_case(&wanted)) {
        return Some(PathBuf::from(&f.path));
    }
    let one = |mut matches: Box<dyn Iterator<Item = &FileEntry> + '_>| match (matches.next(), matches.next()) {
        (Some(one), None) => Some(PathBuf::from(&one.path)),
        _ => None,
    };
    if wanted.contains('/') {
        let tail = format!("/{}", wanted.to_ascii_lowercase());
        let found = one(Box::new(files.iter().filter(|f| f.path.to_ascii_lowercase().ends_with(&tail))));
        if found.is_some() {
            return found;
        }
    }
    let base = wanted.rsplit('/').next().unwrap_or(&wanted);
    one(Box::new(files.iter().filter(|f| f.path.rsplit('/').next().is_some_and(|b| b.eq_ignore_ascii_case(base)))))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn unsafe_names_are_refused() {
        for bad in ["../evil.exe", r"C:\Windows\evil.exe", "a/b:stream", "bin/COM1.exe", ""] {
            assert!(safe_relative(bad).is_err(), "{bad:?} passed");
        }
        assert_eq!(safe_relative(r"bin\clangd.exe").unwrap(), "bin/clangd.exe");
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
        let node = vec![f("node-v26/bin/node"), f("node-v26/include/node/node.h"), f("node-v26/lib/x/node")];
        assert_eq!(find_installed(&node, "bin/node"), Some(PathBuf::from("node-v26/bin/node")), "by its end");
        assert_eq!(find_installed(&node, "node"), None, "ambiguous by its name alone");
    }

    #[test]
    fn a_link_stays_inside_the_install_or_is_none() {
        assert_eq!(link_place("pkg/bin/npm", "../lib/npm/cli.js").as_deref(), Some("pkg/lib/npm/cli.js"));
        assert_eq!(link_place("bin/x", "y").as_deref(), Some("bin/y"));
        for (rel, target) in [
            ("bin/npm", "../../outside"),
            ("bin/npm", "/usr/bin/env"),
            ("npm", ".."),
            ("bin/x", ""),
            ("bin/x", "C:/x"),
            ("bin/x", r"..\x"),
            ("bin/x", "../COM1"),
            ("p/q/m", "l/../.."),
            ("p/q/m", "./l"),
            ("p/q/m", "l/"),
        ] {
            assert_eq!(link_place(rel, target), None, "{rel} -> {target}");
        }
    }

    /// A tar with a link: made on Unix when it stays inside, refused otherwise (and on Windows
    /// always); the program keeps its execute bit.
    #[test]
    fn a_tars_links_and_programs() {
        fn tar_of(links: &[(&str, &str)]) -> Vec<u8> {
            let mut b = ::tar::Builder::new(Vec::new());
            let mut h = ::tar::Header::new_gnu();
            h.set_size(4);
            h.set_mode(0o755);
            h.set_entry_type(::tar::EntryType::Regular);
            b.append_data(&mut h, "pkg/bin/tool", &b"tool"[..]).unwrap();
            let mut h = ::tar::Header::new_gnu();
            h.set_size(3);
            h.set_mode(0o4777);
            b.append_data(&mut h, "pkg/lib/cli.js", &b"cli"[..]).unwrap();
            for (name, target) in links {
                let mut h = ::tar::Header::new_gnu();
                h.set_entry_type(::tar::EntryType::Symlink);
                h.set_size(0);
                b.append_link(&mut h, name, target).unwrap();
            }
            let tar = b.into_inner().unwrap();
            let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
            std::io::Write::write_all(&mut gz, &tar).unwrap();
            gz.finish().unwrap()
        }
        let tmp = tempfile::tempdir().unwrap();
        let run = |name: &str, bytes: Vec<u8>| {
            let archive = tmp.path().join(format!("{name}.tgz"));
            std::fs::write(&archive, bytes).unwrap();
            let dest = tmp.path().join(name);
            std::fs::create_dir_all(&dest).unwrap();
            (extract(Format::Tgz, &archive, &dest, "x.tgz", None, &Caps::default()), dest)
        };
        let (inside, dest) = run("inside", tar_of(&[("pkg/bin/npm", "../lib/cli.js")]));
        let out = run("out", tar_of(&[("pkg/bin/npm", "../../../etc/passwd")])).0;
        let absolute = run("absolute", tar_of(&[("pkg/bin/npm", "/etc/passwd")])).0;
        assert_eq!(out.unwrap_err().code(), "archiveLink");
        assert_eq!(absolute.unwrap_err().code(), "archiveLink");
        if cfg!(windows) {
            assert_eq!(inside.unwrap_err().code(), "archiveLink");
            return;
        }
        let files = inside.unwrap();
        assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["pkg/bin/tool", "pkg/lib/cli.js"]);
        assert_eq!(std::fs::read(dest.join("pkg/bin/npm")).unwrap(), b"cli");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &str| std::fs::metadata(dest.join(p)).unwrap().permissions().mode() & 0o7777;
            assert_eq!(mode("pkg/bin/tool"), 0o755);
            assert_eq!(mode("pkg/lib/cli.js") & 0o7022, 0, "no set-id bit, nothing written by others");
            // A link to a link, or through one, is none.
            std::os::unix::fs::symlink("npm", dest.join("pkg/bin/again")).unwrap();
            assert_eq!(assert_no_links(&dest).unwrap_err().code(), "archiveLink");
        }
    }

    /// zls's macOS builds: a tar.xz whose program keeps its execute bit.
    #[test]
    fn an_xz_tar_is_extracted() {
        use base64::Engine as _;
        // `zls` (0755, "zls") and `LICENSE` (0644, "MIT"), as xz made them.
        let xz = base64::engine::general_purpose::STANDARD
            .decode(
                "/Td6WFoAAATm1rRGAgAhAQwAAACPmEGc4Cf/AHZdAD0bCsYT1AHJaq5yRSQwXf2pDJiptaaFjnoBd7E+Xmq0yxuU/IWUJYQcS2gS6OXpZ2m//VO3NLIVt+OacL8XWw7do+BOV7JxvuKKPfA9uWGmEK7NCCkLuA9Ks0rlIK8XN05W6W+vUtoPVzVh0YEUoa5wqq+gYEMAAAD5voredPnONAABkgGAUAAArtJ+L7HEZ/sCAAAAAARZWg==",
            )
            .unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let archive = tmp.path().join("zls-aarch64-macos.tar.xz");
        std::fs::write(&archive, xz).unwrap();
        let dest = tmp.path().join("out");
        std::fs::create_dir_all(&dest).unwrap();
        let files = extract(Format::Txz, &archive, &dest, "zls-aarch64-macos.tar.xz", None, &Caps::default()).unwrap();
        assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["zls", "LICENSE"]);
        assert_eq!(std::fs::read(dest.join("zls")).unwrap(), b"zls");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &str| std::fs::metadata(dest.join(p)).unwrap().permissions().mode() & 0o777;
            assert_eq!((mode("zls"), mode("LICENSE") & 0o111), (0o755, 0));
        }
        // Cut short, it is damaged, not half extracted as if whole.
        let cut = tmp.path().join("cut.tar.xz");
        std::fs::write(&cut, &std::fs::read(&archive).unwrap()[..100]).unwrap();
        let dest = tmp.path().join("cut");
        std::fs::create_dir_all(&dest).unwrap();
        assert_eq!(
            extract(Format::Txz, &cut, &dest, "cut.tar.xz", None, &Caps::default()).unwrap_err().code(),
            "archiveDamaged"
        );
    }

    #[test]
    fn a_gzipped_program_is_kept_under_its_name_and_runs() {
        let tmp = tempfile::tempdir().unwrap();
        let archive = tmp.path().join("tool-aarch64-apple-darwin.gz");
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        std::io::Write::write_all(&mut gz, b"\xcf\xfa\xed\xfe program").unwrap();
        std::fs::write(&archive, gz.finish().unwrap()).unwrap();
        for (folder, kept) in [(None, "tool-aarch64-apple-darwin"), (Some("tool"), "tool")] {
            let dest = tmp.path().join(kept);
            std::fs::create_dir_all(&dest).unwrap();
            let name = "tool-aarch64-apple-darwin.gz";
            let files = extract(Format::Gz, &archive, &dest, name, folder, &Caps::default()).unwrap();
            assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), [kept]);
            assert_eq!(std::fs::read(dest.join(kept)).unwrap(), b"\xcf\xfa\xed\xfe program");
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                assert_eq!(std::fs::metadata(dest.join(kept)).unwrap().permissions().mode() & 0o777, 0o755);
            }
        }
        let dest = tmp.path().join("bad");
        std::fs::create_dir_all(&dest).unwrap();
        assert!(extract(Format::Gz, &archive, &dest, "x.gz", Some("../x"), &Caps::default()).is_err());
    }
}
