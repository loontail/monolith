//! File operations: New File, New Folder, Rename and move inside one
//! root, Duplicate, and Delete to the Recycle Bin (the Trash on macOS). Each holds its chains as the write path
//! does (`write.rs`: no link is followed, the root's own folders included), refuses
//! protected and view-only names on both ends, and refuses to move or remove a folder that
//! carries something Monolith must not touch:
//!
//! - a folder named `.claude`, or one that holds `.mcp.json` or a `.claude` folder right
//!   inside it (a Claude project's own settings);
//! - a folder that is or holds the data root, a config folder, a denied or view-only tree;
//! - a folder in which a scan (no link followed, at most [`SCAN_CAP`] entries, `TooLarge`
//!   beyond) finds a protected name.
//!
//! A move never leaves its root: the call names one root, and a target reached through a
//! junction into another root is refused because writes never pass links. A link itself
//! may be renamed but is not deleted from here (Explorer shows where it points). Delete always
//! goes to the Recycle Bin (one shell operation, so Explorer's Undo brings the items back) or,
//! on macOS, the Trash (item by item, each one checked again as it goes; Put Back brings it
//! back); a volume without one, and Linux, refuse it, so nothing is ever deleted for good from
//! here.

use std::io::Write;

use monolith_core::RootId;
use monolith_core::workspace::FsErrorCode;

use crate::deny::DenyRules;
use crate::write::{self, Chain, check_place, hold_chain, target_parts};
use crate::{FsResult, Workspace, guard, os, os_write as ww, paths};

/// Entries the folder scan before a move or a delete looks at, at most.
pub const SCAN_CAP: usize = 20_000;
/// Paths one trash call takes at most.
pub const TRASH_CAP: usize = 512;

/// Refuses a folder that carries a protected place, a Claude project's settings or a
/// protected name (see the module docs).
fn folder_movable(rules: &DenyRules, verbatim: &str, name: &str) -> FsResult<()> {
    if paths::fold(name) == ".CLAUDE" || rules.holds_protected_place(&paths::comps(verbatim)) {
        return Err(FsErrorCode::Denied);
    }
    let mut seen = 0usize;
    let mut stack = vec![(verbatim.to_string(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let f = ww::open_list(&dir).map_err(|e| guard::io_code(&e))?;
        let (entries, truncated) = os::list_dir(&f, SCAN_CAP + 1 - seen).map_err(|e| guard::io_code(&e))?;
        drop(f);
        seen += entries.len();
        if truncated || seen > SCAN_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        for e in entries {
            let up = paths::fold(&e.name);
            if rules.is_protected_name(&e.name)
                || (depth == 0 && (up == ".MCP.JSON" || (up == ".CLAUDE" && e.is_dir())))
            {
                return Err(FsErrorCode::Denied);
            }
            if e.is_dir() && !e.is_reparse() {
                stack.push((paths::join(&dir, &[&e.name]), depth + 1));
            }
        }
    }
    Ok(())
}

/// What a move, a copy or a delete takes from: the entry at `verbatim`, checked. Folders
/// (not links to them) must pass [`folder_movable`].
fn source(rules: &DenyRules, verbatim: &str, name: &str) -> FsResult<write::Existing> {
    let found = write::existing(rules, verbatim)?.ok_or(FsErrorCode::NotFound)?;
    if found.info.is_dir() && !found.link {
        folder_movable(rules, verbatim, name)?;
    }
    Ok(found)
}

fn split<'a>(parts: &[&'a str]) -> (Vec<&'a str>, &'a str) {
    let (dir, name) = parts.split_at(parts.len() - 1);
    (dir.to_vec(), name[0])
}

impl Workspace {
    /// Creates an empty file or a folder at `rel` (New File, New Folder); `Exists` when the
    /// name is taken.
    pub fn create(&self, id: &RootId, rel: &str, is_dir: bool) -> FsResult<()> {
        let (root, siblings) = self.find(id)?;
        let rules = self.rules();
        let parts = target_parts(&rules, &root, rel)?;
        let (dir, name) = split(&parts);
        let chain = hold_chain(&root, &dir)?;
        let target = chain.child(name);
        check_place(&rules, &root, &siblings, &target)?;
        let made = if is_dir { ww::create_dir(&target) } else { ww::create_new(&target).map(drop) };
        made.map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => FsErrorCode::Exists,
            _ => guard::io_code(&e),
        })?;
        tracing::debug!(root = %root.id, is_dir, "an entry was created");
        Ok(())
    }

    /// Renames or moves `from` to `to` inside one root (no replace: `Exists`). A folder
    /// never moves into itself (`Invalid`).
    pub fn rename(&self, id: &RootId, from: &str, to: &str) -> FsResult<()> {
        let (root, siblings) = self.find(id)?;
        let rules = self.rules();
        let from_parts = target_parts(&rules, &root, from)?;
        let to_parts = target_parts(&rules, &root, to)?;
        if from == to {
            return Ok(());
        }
        let (fold_from, fold_to): (Vec<String>, Vec<String>) =
            (from_parts.iter().map(|p| paths::fold(p)).collect(), to_parts.iter().map(|p| paths::fold(p)).collect());
        if fold_to.len() > fold_from.len() && fold_to[..fold_from.len()] == fold_from[..] {
            return Err(FsErrorCode::Invalid);
        }
        let (from_dir, from_name) = split(&from_parts);
        let (to_dir, to_name) = split(&to_parts);
        let from_chain = hold_chain(&root, &from_dir)?;
        let to_chain = hold_chain(&root, &to_dir)?;
        let (src, dst) = (from_chain.child(from_name), to_chain.child(to_name));
        check_place(&rules, &root, &siblings, &src)?;
        check_place(&rules, &root, &siblings, &dst)?;
        drop(source(&rules, &src, from_name)?);
        ww::move_new(&src, &dst, false).map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => FsErrorCode::Exists,
            _ => guard::io_code(&e),
        })?;
        tracing::debug!(root = %root.id, "an entry was renamed");
        Ok(())
    }

    /// Duplicates the file `from` as `to` (folders: `Invalid`; a taken name: `Exists`). The
    /// source is read from the guard's checked handle.
    pub fn copy(&self, id: &RootId, from: &str, to: &str) -> FsResult<()> {
        let (root, siblings) = self.find(id)?;
        let rules = self.rules();
        let to_parts = target_parts(&rules, &root, to)?;
        let (to_dir, to_name) = split(&to_parts);
        // The target's chain first: it holds the root's own folders, so the source is
        // resolved below a root that is checked and cannot be swapped meanwhile.
        let chain: Chain = hold_chain(&root, &to_dir)?;
        let dst = chain.child(to_name);
        check_place(&rules, &root, &siblings, &dst)?;
        let r = guard::resolve(&rules, &root, &siblings, from)?;
        if r.info.is_dir() {
            return Err(FsErrorCode::Invalid);
        }
        let mut src = os::reopen_read(&r.handle).map_err(|e| guard::io_code(&e))?;
        let (file, tmp) = write::write_temp(&chain, to_name, |f| std::io::copy(&mut src, f).and_then(|_| f.flush()))?;
        drop(file);
        if let Err(e) = ww::move_new(&tmp, &dst, true) {
            let _ = ww::delete_file(&tmp);
            return Err(match e.kind() {
                std::io::ErrorKind::AlreadyExists => FsErrorCode::Exists,
                _ => guard::io_code(&e),
            });
        }
        tracing::debug!(root = %root.id, "a file was duplicated");
        Ok(())
    }

    /// Hands what would go to the Recycle Bin to `bin` instead, for the rest of the run: tests do
    /// not fill the user's.
    pub fn use_bin(&self, bin: impl Fn(&[String]) -> FsResult<()> + Send + Sync + 'static) {
        let _ = self.bin.set(Box::new(bin));
    }

    /// The folders `rel` is in, made where they are missing.
    pub fn create_parents(&self, id: &RootId, rel: &str) -> FsResult<()> {
        let parts = guard::check_relative(rel)?;
        for n in 1..parts.len() {
            match self.create(id, &parts[..n].join("/"), true) {
                Ok(()) | Err(FsErrorCode::Exists) => {}
                Err(code) => return Err(code),
            }
        }
        Ok(())
    }

    /// Removes the folders a move emptied (Files' merge: a dropped folder whose contents all went
    /// into the folder of its name there), deepest first: each must be one of `moved` (the paths
    /// that were dropped) or lie below one, never a root or a link, and goes only while it is
    /// empty (`remove_dir` refuses a folder that holds anything, which then stays). Nothing goes to
    /// the Recycle Bin: an empty folder holds nothing to bring back. How many went.
    pub fn remove_emptied(&self, id: &RootId, moved: &[String], folders: &[String]) -> FsResult<u32> {
        if folders.len() > TRASH_CAP {
            return Err(FsErrorCode::Invalid);
        }
        let (root, siblings) = self.find(id)?;
        let rules = self.rules();
        let tops: Vec<String> =
            moved.iter().map(|m| paths::fold(m.trim_matches('/'))).filter(|m| !m.is_empty()).collect();
        let mut order: Vec<&String> = folders.iter().collect();
        order.sort_by_key(|f| std::cmp::Reverse(f.len()));
        let mut gone = 0u32;
        for rel in order {
            let folded = paths::fold(rel.trim_matches('/'));
            if !tops.iter().any(|t| folded == *t || folded.starts_with(&format!("{t}/"))) {
                return Err(FsErrorCode::Invalid);
            }
            let parts = target_parts(&rules, &root, rel)?;
            let (dir, name) = split(&parts);
            let chain = hold_chain(&root, &dir)?;
            let target = chain.child(name);
            check_place(&rules, &root, &siblings, &target)?;
            let Some(found) = write::existing(&rules, &target)? else { continue };
            if found.link || !found.info.is_dir() {
                return Err(FsErrorCode::Invalid);
            }
            match ww::remove_dir(&target) {
                Ok(()) => gone += 1,
                // Not empty: something stayed in it, so it stays too.
                Err(e) if e.kind() == std::io::ErrorKind::DirectoryNotEmpty => {}
                Err(e) => return Err(guard::io_code(&e)),
            }
        }
        if gone > 0 {
            tracing::debug!(root = %root.id, count = gone, "emptied folders were removed");
        }
        Ok(gone)
    }

    /// Moves files and folders to the Recycle Bin in one shell operation (to the Trash on
    /// macOS), after checking every one of them; `owner` is the window the shell's own dialogs
    /// belong to (0: none; unused on macOS). `Unavailable` where the volume has none, and on
    /// Linux.
    pub fn trash(&self, id: &RootId, rels: &[String], owner: isize) -> FsResult<()> {
        if rels.len() > TRASH_CAP {
            return Err(FsErrorCode::Invalid);
        }
        if rels.is_empty() {
            return Ok(());
        }
        let (root, siblings) = self.find(id)?;
        let rules = self.rules();
        let mut chains = Vec::with_capacity(rels.len());
        let mut targets = Vec::with_capacity(rels.len());
        for rel in rels {
            let parts = target_parts(&rules, &root, rel)?;
            let (dir, name) = split(&parts);
            let chain = hold_chain(&root, &dir)?;
            let target = chain.child(name);
            check_place(&rules, &root, &siblings, &target)?;
            // A link goes in Explorer, where its target is plain to see; never from here.
            if source(&rules, &target, name)?.link {
                return Err(FsErrorCode::Denied);
            }
            targets.push(paths::display(&target));
            chains.push(chain);
        }
        if let Some(bin) = self.bin.get() {
            return bin(&targets);
        }
        if !ww::recycle_bin_available(&root.verbatim) {
            return Err(FsErrorCode::Unavailable);
        }
        ww::recycle(&targets, owner)
            .map_err(|e| if os::in_use(&e) { FsErrorCode::InUse } else { FsErrorCode::Unavailable })?;
        drop(chains);
        tracing::debug!(root = %root.id, count = targets.len(), "entries went to the Recycle Bin");
        Ok(())
    }
}
