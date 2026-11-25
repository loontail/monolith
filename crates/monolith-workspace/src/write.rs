//! The write path (W3-14; ide §4.5; ADR 0012 "Writes"): saving text, and the checks every
//! write shares with the file operations in `ops.rs`.
//!
//! - **The chain.** Writes never follow a link. Before anything is written, the root's own
//!   folders and the target's parent folders are opened from the volume root, one component
//!   at a time, without following reparse points, and held without delete sharing until the
//!   write is done: a held folder cannot be renamed, deleted or swapped for a link meanwhile,
//!   so the next prefix opened by path only passes folders that are held and checked. A
//!   symbolic link or junction in the root's own chain (the root, or a folder above it,
//!   replaced by a link after it was registered) is refused before anything follows it, so
//!   no request reaches a share; a mount point of a local volume is the one exception. A
//!   link below the root refuses the write too, even where the read guard lets reads
//!   through (`FileAccess::Linked`).
//! - **View-only files** (`.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json`,
//!   managed settings) change what Claude runs: Rust refuses every write to them.
//! - **The version check.** A save names the version it was edited from (size and SHA-256,
//!   or the exact tag); anything else on disk is `Conflict` and nothing is written.
//! - **The write.** The text is encoded first (a lossy encode is refused), written to a temp
//!   file in the same folder and flushed, then `ReplaceFileW` swaps it in (keeping the ACL,
//!   attributes, creation time and streams). Line breaks are written as the text carries
//!   them; Rust never converts them.
//!
//! Nothing here logs a path, a name or contents: failures are codes.

use std::fs::File;
use std::io::{Read, Write};
use std::sync::Arc;
use std::time::Duration;

use monolith_core::RootId;
use monolith_core::workspace::{FileAccess, FileVersion, FsErrorCode, SaveEncoding};

use crate::deny::DenyRules;
use crate::roots::Root;
use crate::win::{self, Handle, Info};
use crate::win_write as ww;
use crate::{FsResult, Workspace, filetime_ms, guard, paths, sha256_hex, text, version_tag};

/// How long a chain open or a replace waits out a sharing violation, in all.
const RETRIES: u32 = 6;
const RETRY_PAUSE: Duration = Duration::from_millis(45);

/// `ERROR_SHARING_VIOLATION`, `ERROR_LOCK_VIOLATION`, `ERROR_UNABLE_TO_REMOVE_REPLACED`,
/// `ERROR_UNABLE_TO_MOVE_REPLACEMENT`: another program holds the file for a moment.
fn transient(e: &std::io::Error) -> bool {
    matches!(e.raw_os_error(), Some(32 | 33 | 1175 | 1176))
}

/// Runs `f` again while it fails with a sharing violation, then answers `InUse`.
pub(crate) fn retry<T>(mut f: impl FnMut() -> std::io::Result<T>) -> FsResult<T> {
    let mut left = RETRIES;
    loop {
        match f() {
            Ok(v) => return Ok(v),
            Err(e) if transient(&e) => {
                left -= 1;
                if left == 0 {
                    return Err(FsErrorCode::InUse);
                }
                std::thread::sleep(RETRY_PAUSE);
            }
            Err(e) => return Err(guard::io_code(&e)),
        }
    }
}

/// Why a chain could not be held.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ChainError {
    /// A symbolic link or junction lies below the root: reads may pass it, writes never do.
    LinkBelowRoot,
    Code(FsErrorCode),
}

impl From<ChainError> for FsErrorCode {
    fn from(e: ChainError) -> FsErrorCode {
        match e {
            ChainError::LinkBelowRoot => FsErrorCode::Denied,
            ChainError::Code(c) => c,
        }
    }
}

impl From<FsErrorCode> for ChainError {
    fn from(c: FsErrorCode) -> ChainError {
        ChainError::Code(c)
    }
}

/// A write's folders, held open without delete sharing until it is dropped.
pub(crate) struct Chain {
    _held: Vec<Handle>,
    /// The last folder (verbatim): the root, or the target's parent.
    pub dir: String,
}

impl Chain {
    /// The verbatim path of `name` in the chain's last folder.
    pub fn child(&self, name: &str) -> String {
        paths::join(&self.dir, &[name])
    }
}

/// The volume root the chain of a folder's final path starts at, and its folders below it.
fn chain_start(v: &str) -> FsResult<(String, Vec<&str>)> {
    if let Some(rest) = v.strip_prefix(r"\\?\UNC\") {
        // A root on a share: the user put it there; the chain starts at the share.
        let mut it = rest.split('\\').filter(|c| !c.is_empty());
        let (server, share) = (it.next().ok_or(FsErrorCode::Denied)?, it.next().ok_or(FsErrorCode::Denied)?);
        return Ok((format!(r"\\?\UNC\{server}\{share}\"), it.collect()));
    }
    let rest = v.strip_prefix(r"\\?\").ok_or(FsErrorCode::Denied)?;
    let mut it = rest.split('\\').filter(|c| !c.is_empty());
    let drive = it.next().ok_or(FsErrorCode::Denied)?;
    let b = drive.as_bytes();
    if b.len() != 2 || b[1] != b':' || !b[0].is_ascii_alphabetic() {
        return Err(FsErrorCode::Denied);
    }
    // A drive letter may be a mapped share, a WebDAV drive or a `subst` of a share.
    if !win::drive_is_local(char::from(b[0])) {
        return Err(FsErrorCode::Denied);
    }
    Ok((format!(r"\\?\{drive}\"), it.collect()))
}

/// A mount point of a local volume (`\??\Volume{…}\`): how a root under a mounted folder
/// got its final path, and the one reparse point the root's own chain may hold.
fn is_volume_mount(target: &win::LinkTarget) -> bool {
    target.tag == win::TAG_MOUNT_POINT
        && target.substitute.get(..11).is_some_and(|p| p.eq_ignore_ascii_case(r"\??\Volume{"))
}

/// Holds the root's own folders from the volume root, then `parts` below it (all folders).
pub(crate) fn hold_chain(root: &Root, parts: &[&str]) -> Result<Chain, ChainError> {
    if root.is_file {
        return Err(ChainError::Code(FsErrorCode::Denied));
    }
    hold_below(&root.verbatim, parts)
}

/// [`hold_chain`] for a folder by its final path (verbatim).
pub(crate) fn hold_below(folder: &str, parts: &[&str]) -> Result<Chain, ChainError> {
    let (start, own) = chain_start(folder)?;
    let mut held = vec![retry(|| ww::open_hold(&start))?];
    let mut cur = start;
    for (i, comp) in own.iter().chain(parts.iter()).enumerate() {
        cur = paths::join(&cur, &[comp]);
        let h = retry(|| ww::open_hold(&cur))?;
        if let Some(target) = win::link_target(&h).map_err(|e| guard::io_code(&e))? {
            let own_chain = i < own.len();
            if !own_chain {
                return Err(ChainError::LinkBelowRoot);
            }
            if !is_volume_mount(&target) {
                return Err(ChainError::Code(FsErrorCode::Denied));
            }
        }
        let info = win::info(&h).map_err(|e| guard::io_code(&e))?;
        if !info.is_dir() {
            return Err(ChainError::Code(FsErrorCode::NotFound));
        }
        held.push(h);
    }
    // Without links on the way the last folder's final path names exactly the requested
    // components: a short (8.3) name or any other alias is refused.
    let last = held.last().ok_or(ChainError::Code(FsErrorCode::Denied))?;
    let real = win::final_path(last).map_err(|e| guard::io_code(&e))?;
    if paths::comps(&real) != paths::comps(&cur) {
        return Err(ChainError::Code(FsErrorCode::Denied));
    }
    Ok(Chain { _held: held, dir: cur })
}

/// A path is view-only (it changes what Claude runs): `.mcp.json` anywhere,
/// `.claude/settings.json` and `.claude/settings.local.json` anywhere, the managed-settings
/// files by name and anything in a `managed-settings.d` folder.
pub fn is_view_only(parts: &[&str]) -> bool {
    let up: Vec<String> = parts.iter().map(|p| paths::fold(p)).collect();
    let Some(last) = up.last() else { return false };
    if last == ".MCP.JSON" || last == "MANAGED-SETTINGS.JSON" || last == "MANAGED-MCP.JSON" {
        return true;
    }
    if up.len() >= 2 && up[up.len() - 2] == ".CLAUDE" && (last == "SETTINGS.JSON" || last == "SETTINGS.LOCAL.JSON") {
        return true;
    }
    up.iter().any(|c| c == "MANAGED-SETTINGS.D")
}

/// The checked components of a path a write creates, replaces, moves or removes: never the
/// root itself, never in a read-only root, never a protected or view-only name.
pub(crate) fn target_parts<'a>(rules: &DenyRules, root: &Root, rel: &'a str) -> FsResult<Vec<&'a str>> {
    if root.read_only || root.is_file {
        return Err(FsErrorCode::Denied);
    }
    let parts = guard::check_relative(rel)?;
    if parts.is_empty() || parts.iter().any(|p| rules.is_protected_name(p)) || is_view_only(&parts) {
        return Err(FsErrorCode::Denied);
    }
    Ok(parts)
}

/// The deny list and the view-only trees on a target's verbatim path (inside the root by
/// construction: the chain holds no link).
pub(crate) fn check_place(rules: &DenyRules, root: &Root, siblings: &[Arc<Root>], verbatim: &str) -> FsResult<()> {
    let comps = paths::comps(verbatim);
    let exempt = Workspace::exempt_of(root, siblings);
    let ex: Vec<&[String]> = exempt.iter().map(Vec::as_slice).collect();
    if !root.contains(&comps) || rules.is_denied(&comps, &ex) || rules.in_view_only_tree(&comps) {
        return Err(FsErrorCode::Denied);
    }
    Ok(())
}

/// An entry that exists at a write's target, opened without following it.
pub(crate) struct Existing {
    pub handle: Handle,
    pub info: Info,
    /// The entry is a symbolic link or a junction itself.
    pub link: bool,
}

/// Opens what lies at `verbatim` without following it: `None` when nothing does. Refused
/// when its real name differs from the requested one (a short-name alias) or, for a file
/// with hard links, when any of its names is denied.
pub(crate) fn existing(rules: &DenyRules, verbatim: &str) -> FsResult<Option<Existing>> {
    let handle = match win::open_meta(verbatim, true) {
        Ok(h) => h,
        Err(e) => {
            return match guard::io_code(&e) {
                FsErrorCode::NotFound => Ok(None),
                code => Err(code),
            };
        }
    };
    let link = win::link_target(&handle).map_err(|e| guard::io_code(&e))?.is_some();
    let info = win::info(&handle).map_err(|e| guard::io_code(&e))?;
    let real = win::final_path(&handle).map_err(|e| guard::io_code(&e))?;
    if paths::comps(&real) != paths::comps(verbatim) {
        return Err(FsErrorCode::Denied);
    }
    if !info.is_dir() && info.links > 1 {
        let names = win::link_names(&real).map_err(|_| FsErrorCode::Denied)?;
        if names.is_empty() || names.iter().any(|n| rules.is_denied(&paths::comps(n), &[])) {
            return Err(FsErrorCode::Denied);
        }
    }
    Ok(Some(Existing { handle, info, link }))
}

/// A temp file name beside `name` (at most 255 UTF-16 units).
pub(crate) fn temp_name(name: &str) -> FsResult<String> {
    let hex = crate::roots::random_hex(4)?;
    let long = format!(".{name}.{hex}.monolith-tmp");
    Ok(if long.encode_utf16().count() <= 255 { long } else { format!(".{hex}{hex}.monolith-tmp") })
}

/// Writes `bytes` to a new temp file beside the target and flushes it; on any failure the
/// temp file is gone again.
pub(crate) fn write_temp(
    chain: &Chain,
    name: &str,
    mut fill: impl FnMut(&mut File) -> std::io::Result<()>,
) -> FsResult<(File, String)> {
    let tmp = chain.child(&temp_name(name)?);
    let mut f = ww::create_new(&tmp).map_err(|e| guard::io_code(&e))?;
    let written = fill(&mut f).and_then(|()| f.sync_all());
    if let Err(e) = written {
        drop(f);
        let _ = ww::delete_file(&tmp);
        return Err(guard::io_code(&e));
    }
    Ok((f, tmp))
}

/// The bytes on disk are still the version the caller edited.
fn same_version(found: &Existing, expected: &FileVersion) -> FsResult<bool> {
    if found.info.size != expected.size {
        return Ok(false);
    }
    match &expected.sha256 {
        Some(want) => {
            let mut f = win::reopen_read(&found.handle).map_err(|e| guard::io_code(&e))?;
            let mut bytes = Vec::with_capacity(usize::try_from(found.info.size).unwrap_or(0));
            Read::by_ref(&mut f).take(found.info.size + 1).read_to_end(&mut bytes).map_err(|e| guard::io_code(&e))?;
            Ok(bytes.len() as u64 == expected.size && sha256_hex(&bytes).eq_ignore_ascii_case(want))
        }
        None => Ok(version_tag(found.info.size, found.info.write_time) == expected.tag),
    }
}

impl Workspace {
    /// Whether the editor may save `rel`, decided as [`Workspace::write_text`] would decide
    /// it, without writing.
    pub fn access(&self, id: &RootId, rel: &str) -> FsResult<FileAccess> {
        let (root, siblings) = self.find(id)?;
        let rules = self.rules();
        let parts = guard::check_relative(rel)?;
        if parts.is_empty() || parts.iter().any(|p| rules.is_protected_name(p)) {
            return Err(if parts.is_empty() { FsErrorCode::Invalid } else { FsErrorCode::Denied });
        }
        if root.read_only || root.is_file {
            return Ok(FileAccess::ReadOnlyRoot);
        }
        let (dir, name) = parts.split_at(parts.len() - 1);
        let chain = match hold_chain(&root, dir) {
            Ok(c) => c,
            Err(ChainError::LinkBelowRoot) => return Ok(FileAccess::Linked),
            Err(ChainError::Code(c)) => return Err(c),
        };
        let target = chain.child(name[0]);
        let comps = paths::comps(&target);
        let exempt = Self::exempt_of(&root, &siblings);
        let ex: Vec<&[String]> = exempt.iter().map(Vec::as_slice).collect();
        if rules.is_denied(&comps, &ex) {
            return Err(FsErrorCode::Denied);
        }
        let found = existing(&rules, &target)?.ok_or(FsErrorCode::NotFound)?;
        if found.link {
            return Ok(FileAccess::Linked);
        }
        if found.info.is_dir() {
            return Err(FsErrorCode::Invalid);
        }
        if is_view_only(&parts) || rules.in_view_only_tree(&comps) {
            return Ok(FileAccess::ViewOnly);
        }
        Ok(if found.info.is_read_only() { FileAccess::ReadOnlyAttribute } else { FileAccess::Writable })
    }

    /// Saves `text` to `rel` (W3-14). `expected` is the version the text was edited from
    /// (`None`: the file must not exist yet); a different file on disk is `Conflict` and
    /// nothing is written. A read-only file is `ReadOnly` until the user agrees
    /// (`overwrite_read_only`). Returns the version now on disk.
    pub fn write_text(
        &self,
        id: &RootId,
        rel: &str,
        text: &str,
        encoding: &SaveEncoding,
        expected: Option<&FileVersion>,
        overwrite_read_only: bool,
    ) -> FsResult<FileVersion> {
        target_parts(&self.rules(), self.find(id)?.0.as_ref(), rel)?;
        let bytes = text::encode(text, &encoding.encoding, encoding.bom)?;
        self.write_bytes(id, rel, &bytes, expected, overwrite_read_only)
    }

    /// Writes `bytes` to `rel`, checked as [`Workspace::write_text`] checks its text.
    pub fn write_bytes(
        &self,
        id: &RootId,
        rel: &str,
        bytes: &[u8],
        expected: Option<&FileVersion>,
        overwrite_read_only: bool,
    ) -> FsResult<FileVersion> {
        let (root, siblings) = self.find(id)?;
        let rules = self.rules();
        let parts = target_parts(&rules, &root, rel)?;
        let (dir, name) = parts.split_at(parts.len() - 1);
        let name = name[0];
        let chain = hold_chain(&root, dir)?;
        let target = chain.child(name);
        check_place(&rules, &root, &siblings, &target)?;
        let found = existing(&rules, &target)?;
        if let Some(f) = &found {
            if f.link {
                return Err(FsErrorCode::Denied);
            }
            if f.info.is_dir() {
                return Err(FsErrorCode::Invalid);
            }
        }
        match (&found, expected) {
            (Some(_), None) | (None, Some(_)) => return Err(FsErrorCode::Conflict),
            (Some(f), Some(v)) if !same_version(f, v)? => return Err(FsErrorCode::Conflict),
            _ => {}
        }
        if let Some(f) = &found
            && f.info.is_read_only()
            && !overwrite_read_only
        {
            return Err(FsErrorCode::ReadOnly);
        }
        let sha = sha256_hex(bytes);
        let (file, tmp) = write_temp(&chain, name, |f| f.write_all(bytes))?;
        let saved = match found {
            Some(f) => {
                let attributes = f.info.attributes;
                drop(f);
                // ReplaceFileW wants the replacement closed (it opens it without sharing).
                drop(file);
                let replaced = if attributes & 1 != 0 {
                    // FILE_ATTRIBUTE_READONLY: the user agreed to overwrite (checked above).
                    ww::clear_read_only(&target, attributes).map_err(|e| guard::io_code(&e))
                } else {
                    Ok(())
                }
                .and_then(|()| {
                    retry(|| ww::replace_file(&target, &tmp)).map_err(|code| match code {
                        // The file went away meanwhile: it changed on disk.
                        FsErrorCode::NotFound => FsErrorCode::Conflict,
                        c => c,
                    })
                });
                // The version of what is at the target now. A write that lands between the
                // replace and this read shows as another size or hash at the next save.
                replaced.and_then(|()| {
                    let h = win::open_meta(&target, true).map_err(|e| guard::io_code(&e))?;
                    win::info(&h).map_err(|e| guard::io_code(&e))
                })
            }
            None => ww::move_new(&tmp, &target, true)
                .map_err(|e| match e.raw_os_error() {
                    // ERROR_FILE_EXISTS, ERROR_ALREADY_EXISTS: a file appeared meanwhile.
                    Some(80 | 183) => FsErrorCode::Conflict,
                    _ => guard::io_code(&e),
                })
                // The handle names the file object now at the target.
                .and_then(|()| ww::file_info(&file).map_err(|e| guard::io_code(&e))),
        };
        let info = match saved {
            Ok(info) => info,
            Err(code) => {
                let _ = ww::delete_file(&tmp);
                return Err(code);
            }
        };
        tracing::debug!(root = %root.id, bytes = bytes.len(), "a file was saved");
        Ok(FileVersion {
            size: info.size,
            mtime_ms: filetime_ms(info.write_time),
            tag: version_tag(info.size, info.write_time),
            sha256: Some(sha),
        })
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn view_only_names() {
        for p in [
            vec![".mcp.json"],
            vec!["sub", ".MCP.JSON"],
            vec![".claude", "settings.json"],
            vec!["pkg", ".Claude", "Settings.Local.json"],
            vec!["managed-settings.json"],
            vec!["x", "managed-mcp.json"],
            vec!["managed-settings.d", "10-x.json"],
        ] {
            assert!(is_view_only(&p), "{p:?}");
        }
        for p in [
            vec!["mcp.json"],
            vec!["settings.json"],
            vec![".claude", "commands", "x.md"],
            vec![".claude", "agents", "settings.json"],
            vec![".claude"],
            vec![],
        ] {
            assert!(!is_view_only(&p), "{p:?}");
        }
    }

    #[test]
    fn temp_names_stay_short() {
        let t = temp_name("main.rs").unwrap();
        assert!(t.starts_with(".main.rs.") && t.ends_with(".monolith-tmp"));
        let long = "x".repeat(250);
        assert!(temp_name(&long).unwrap().encode_utf16().count() <= 255);
    }

    #[test]
    fn volume_mounts_are_the_one_allowed_link() {
        let vol =
            win::LinkTarget { tag: win::TAG_MOUNT_POINT, substitute: r"\??\Volume{1-2-3}\".into(), relative: false };
        assert!(is_volume_mount(&vol));
        let dir = win::LinkTarget { tag: win::TAG_MOUNT_POINT, substitute: r"\??\C:\x".into(), relative: false };
        assert!(!is_volume_mount(&dir));
        let unc = win::LinkTarget { tag: win::TAG_MOUNT_POINT, substitute: r"\??\UNC\h\s".into(), relative: false };
        assert!(!is_volume_mount(&unc));
        let sym = win::LinkTarget { tag: win::TAG_SYMLINK, substitute: r"\??\Volume{1}\".into(), relative: false };
        assert!(!is_volume_mount(&sym));
    }
}
