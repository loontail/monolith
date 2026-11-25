//! Parsers for git's porcelain formats. Pure functions over the bytes git printed.

use std::path::PathBuf;

use crate::native_path;

/// One entry of `git worktree list --porcelain -z`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct WorktreeEntry {
    pub path: PathBuf,
    pub head: Option<String>,
    /// The short branch name (`refs/heads/` dropped).
    pub branch: Option<String>,
    pub detached: bool,
    pub bare: bool,
    /// `git worktree lock`, with its reason (empty when none was given).
    pub locked: Option<String>,
    pub prunable: Option<String>,
}

/// `git worktree list --porcelain -z`: attributes end with NUL, entries with an extra NUL.
pub fn worktree_list(bytes: &[u8]) -> Vec<WorktreeEntry> {
    let mut out = Vec::new();
    let mut current: Option<WorktreeEntry> = None;
    for field in bytes.split(|b| *b == 0) {
        let text = String::from_utf8_lossy(field);
        if text.is_empty() {
            if let Some(e) = current.take() {
                out.push(e);
            }
            continue;
        }
        let (key, value) = match text.split_once(' ') {
            Some((k, v)) => (k.to_string(), Some(v.to_string())),
            None => (text.to_string(), None),
        };
        if key == "worktree" {
            if let Some(e) = current.take() {
                out.push(e);
            }
            current = Some(WorktreeEntry { path: native_path(value.as_deref().unwrap_or("")), ..Default::default() });
            continue;
        }
        let Some(e) = current.as_mut() else { continue };
        match key.as_str() {
            "HEAD" => e.head = value,
            "branch" => e.branch = value.map(|b| b.strip_prefix("refs/heads/").map(str::to_string).unwrap_or(b)),
            "detached" => e.detached = true,
            "bare" => e.bare = true,
            "locked" => e.locked = Some(value.unwrap_or_default()),
            "prunable" => e.prunable = Some(value.unwrap_or_default()),
            _ => {}
        }
    }
    if let Some(e) = current.take() {
        out.push(e);
    }
    out
}

/// A tracked file that differs from HEAD, the index or the work tree.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FileChange {
    /// The two-letter `XY` code (`.M`, `A.`, `R.`, `UU`, ...).
    pub code: String,
    /// Relative to the worktree root, with forward slashes as git prints it.
    pub path: String,
    /// The source of a rename or copy.
    pub from: Option<String>,
    /// The object HEAD and the index hold (not for an unmerged entry).
    pub head: Option<String>,
    pub index: Option<String>,
    /// The entry is a submodule.
    pub submodule: Option<SubmoduleState>,
}

/// A submodule entry of `status --porcelain=v2`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubmoduleState {
    pub path: String,
    /// Its checked-out commit differs from the recorded one.
    pub commit_changed: bool,
    /// It has tracked changes of its own.
    pub modified: bool,
    /// It has untracked files.
    pub untracked: bool,
}

impl SubmoduleState {
    /// Work inside the submodule that is not committed there.
    pub fn has_uncommitted_work(&self) -> bool {
        self.modified || self.untracked
    }
}

/// `git status --porcelain=v2 -z`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Status {
    pub changed: Vec<FileChange>,
    pub untracked: Vec<String>,
    pub submodules: Vec<SubmoduleState>,
}

impl Status {
    pub fn is_clean(&self) -> bool {
        self.changed.is_empty() && self.untracked.is_empty()
    }
}

fn submodule(field: &str, path: &str) -> Option<SubmoduleState> {
    let b = field.as_bytes();
    (b.len() == 4 && b[0] == b'S').then(|| SubmoduleState {
        path: path.to_string(),
        commit_changed: b[1] == b'C',
        modified: b[2] == b'M',
        untracked: b[3] == b'U',
    })
}

/// Parses `git status --porcelain=v2 -z [--untracked-files=all]`. Header (`#`) and
/// ignored (`!`) entries are skipped.
pub fn status_v2(bytes: &[u8]) -> Result<Status, String> {
    let mut out = Status::default();
    let mut fields = bytes.split(|b| *b == 0).map(|f| String::from_utf8_lossy(f).into_owned());
    while let Some(entry) = fields.next() {
        if entry.is_empty() {
            continue;
        }
        let kind = entry.as_bytes()[0];
        match kind {
            b'#' | b'!' => {}
            b'?' => out.untracked.push(entry.get(2..).unwrap_or("").to_string()),
            b'1' => {
                // 1 XY sub mH mI mW hH hI path
                let parts: Vec<&str> = entry.splitn(9, ' ').collect();
                if parts.len() != 9 {
                    return Err(format!("short ordinary entry: {entry}"));
                }
                let (code, sub, path) = (parts[1], parts[2], parts[8]);
                out.changed.push(change(code, path, None, sub, Some((parts[6], parts[7]))));
            }
            b'2' => {
                // 2 XY sub mH mI mW hH hI Xscore path NUL origPath
                let parts: Vec<&str> = entry.splitn(10, ' ').collect();
                if parts.len() != 10 {
                    return Err(format!("short rename entry: {entry}"));
                }
                let (code, sub, path) = (parts[1], parts[2], parts[9]);
                let from = fields.next();
                out.changed.push(change(code, path, from, sub, Some((parts[6], parts[7]))));
            }
            b'u' => {
                // u XY sub m1 m2 m3 mW h1 h2 h3 path
                let parts: Vec<&str> = entry.splitn(11, ' ').collect();
                if parts.len() != 11 {
                    return Err(format!("short unmerged entry: {entry}"));
                }
                out.changed.push(change(parts[1], parts[10], None, parts[2], None));
            }
            _ => return Err(format!("unknown status entry: {entry}")),
        }
    }
    // A submodule with only untracked files or its own changes is not listed as a changed
    // file of the superproject by every git version; keep the list and the changes apart.
    out.submodules = out.changed.iter().filter_map(|c| c.submodule.clone()).collect();
    Ok(out)
}

fn change(code: &str, path: &str, from: Option<String>, sub: &str, objects: Option<(&str, &str)>) -> FileChange {
    FileChange {
        code: code.to_string(),
        path: path.to_string(),
        from,
        head: objects.map(|(h, _)| h.to_string()),
        index: objects.map(|(_, i)| i.to_string()),
        submodule: submodule(sub, path),
    }
}

/// One local branch.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Branch {
    pub name: String,
    pub commit: String,
    pub upstream: Option<String>,
    /// HEAD of the folder the list was read in.
    pub current: bool,
}

/// The `for-each-ref` format [`branches`] parses.
pub const BRANCH_FORMAT: &str = "--format=%(refname:short)%00%(objectname)%00%(upstream:short)%00%(HEAD)";

/// `git for-each-ref` with [`BRANCH_FORMAT`] over `refs/heads`: one line per branch.
pub fn branches(bytes: &[u8]) -> Vec<Branch> {
    String::from_utf8_lossy(bytes)
        .lines()
        .filter_map(|line| {
            let mut f = line.split('\0');
            let name = f.next()?.to_string();
            let commit = f.next()?.to_string();
            let upstream = f.next().filter(|u| !u.is_empty()).map(str::to_string);
            let current = f.next().is_some_and(|h| h.trim() == "*");
            (!name.is_empty() && !commit.is_empty()).then_some(Branch { name, commit, upstream, current })
        })
        .collect()
}

/// NUL-separated paths (`ls-files -z`, `check-ignore -z`).
pub fn nul_paths(bytes: &[u8]) -> Vec<String> {
    bytes.split(|b| *b == 0).filter(|f| !f.is_empty()).map(|f| String::from_utf8_lossy(f).into_owned()).collect()
}

/// The `# branch.*` and `# stash` header of `status --porcelain=v2 --branch --show-stash`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BranchHeader {
    /// The commit HEAD names; `None` before the first commit (`(initial)`).
    pub oid: Option<String>,
    /// The branch checked out; `None` when HEAD is detached.
    pub head: Option<String>,
    pub upstream: Option<String>,
    /// Commits past the upstream and missing from it (local tracking refs only).
    pub ahead: u32,
    pub behind: u32,
    /// The upstream's ref exists (`branch.ab` was printed).
    pub tracked: bool,
    /// Entries of the stash (`--show-stash`).
    pub stashes: u32,
}

/// Reads the header lines of `status --porcelain=v2 -z --branch --show-stash`; other entries
/// are ignored ([`status_v2`] reads those).
pub fn branch_header(bytes: &[u8]) -> BranchHeader {
    let mut out = BranchHeader::default();
    for field in bytes.split(|b| *b == 0) {
        let text = String::from_utf8_lossy(field);
        if let Some(n) = text.strip_prefix("# stash ") {
            out.stashes = n.trim().parse().unwrap_or(0);
            continue;
        }
        let Some(rest) = text.strip_prefix("# branch.") else { continue };
        let (key, value) = rest.split_once(' ').unwrap_or((rest, ""));
        match key {
            "oid" if value != "(initial)" && !value.is_empty() => out.oid = Some(value.to_string()),
            "head" if value != "(detached)" && !value.is_empty() => out.head = Some(value.to_string()),
            "upstream" if !value.is_empty() => out.upstream = Some(value.to_string()),
            "ab" => {
                out.tracked = true;
                for part in value.split(' ') {
                    if let Some(n) = part.strip_prefix('+') {
                        out.ahead = n.parse().unwrap_or(0);
                    } else if let Some(n) = part.strip_prefix('-') {
                        out.behind = n.parse().unwrap_or(0);
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// One file a commit changed.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChangedFile {
    /// Relative, with forward slashes; the new path of a rename.
    pub path: String,
    /// The old path of a rename or copy.
    pub from: Option<String>,
    /// `A`, `M`, `D`, `R`, `C`, `T` (type change) or `U`.
    pub status: char,
    /// Lines added and removed; `None` for a binary file.
    pub added: Option<u32>,
    pub removed: Option<u32>,
    /// The entry is a submodule.
    pub submodule: bool,
}

/// `git diff-tree -r -z -M --raw --numstat`: the raw entries, then the numstat entries in the
/// same order.
pub fn changed_files(bytes: &[u8]) -> Result<Vec<ChangedFile>, String> {
    let mut tokens = bytes.split(|b| *b == 0).map(|f| String::from_utf8_lossy(f).into_owned());
    let mut files: Vec<ChangedFile> = Vec::new();
    let mut counts: Vec<(Option<u32>, Option<u32>)> = Vec::new();
    while let Some(token) = tokens.next() {
        if token.is_empty() {
            continue;
        }
        if let Some(raw) = token.strip_prefix(':') {
            // :old_mode new_mode old_sha new_sha STATUS[score]
            let status = raw.rsplit(' ').next().and_then(|s| s.chars().next()).ok_or("raw entry without status")?;
            let first = tokens.next().ok_or("raw entry without a path")?;
            let (path, from) = if status == 'R' || status == 'C' {
                (tokens.next().ok_or("rename without a new path")?, Some(first))
            } else {
                (first, None)
            };
            let submodule = raw.split(' ').take(2).any(|mode| mode == "160000");
            files.push(ChangedFile { path, from, status, added: None, removed: None, submodule });
        } else {
            // added TAB removed TAB path (empty for a rename: the two paths follow)
            let mut parts = token.splitn(3, '\t');
            let added = parts.next().unwrap_or("");
            let removed = parts.next().unwrap_or("");
            let path = parts.next().ok_or_else(|| format!("not a numstat entry: {token:?}"))?;
            if path.is_empty() {
                tokens.next();
                tokens.next();
            }
            counts.push((added.parse().ok(), removed.parse().ok()));
        }
    }
    for (file, (added, removed)) in files.iter_mut().zip(counts) {
        file.added = added;
        file.removed = removed;
    }
    Ok(files)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    #[test]
    fn worktree_lists_parse_with_locks_and_detached_heads() {
        let raw = b"worktree C:/src/repo\0HEAD 1111\0branch refs/heads/main\0\0\
worktree C:/dh/worktrees/abc/cedar-3f2\0HEAD 2222\0branch refs/heads/monolith/cedar-3f2\0locked\0\0\
worktree C:/src/repo/.claude/worktrees/x\0HEAD 3333\0detached\0locked moved to a USB disk\0prunable gitdir file points to non-existent location\0\0";
        let list = worktree_list(raw);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].branch.as_deref(), Some("main"));
        assert_eq!(list[1].branch.as_deref(), Some("monolith/cedar-3f2"));
        assert_eq!(list[1].locked.as_deref(), Some(""));
        assert!(list[2].detached && list[2].branch.is_none());
        assert_eq!(list[2].locked.as_deref(), Some("moved to a USB disk"));
        assert!(list[2].prunable.is_some());
        if cfg!(windows) {
            assert_eq!(list[1].path, PathBuf::from(r"C:\dh\worktrees\abc\cedar-3f2"));
        }
    }

    #[test]
    fn status_v2_separates_changes_untracked_files_and_submodule_work() {
        let raw = b"1 .M N... 100644 100644 100644 aaaa aaaa src/main.rs\0\
1 A. N... 000000 100644 100644 0000 bbbb new file.txt\0\
2 R. N... 100644 100644 100644 cccc cccc R100 renamed.rs\0old.rs\0\
1 .M S.MU 160000 160000 160000 dddd dddd vendor/lib\0\
1 .. S..U 160000 160000 160000 eeee eeee vendor/clean\0\
u UU N... 100644 100644 100644 100644 ffff ffff ffff conflict.txt\0\
? notes/todo.md\0! target/\0";
        let s = status_v2(raw).unwrap();
        let paths: Vec<&str> = s.changed.iter().map(|c| c.path.as_str()).collect();
        assert_eq!(paths, ["src/main.rs", "new file.txt", "renamed.rs", "vendor/lib", "vendor/clean", "conflict.txt"]);
        assert_eq!(s.changed[2].from.as_deref(), Some("old.rs"));
        assert_eq!((s.changed[1].head.as_deref(), s.changed[1].index.as_deref()), (Some("0000"), Some("bbbb")));
        assert!(s.changed[3].submodule.is_some() && s.changed[5].head.is_none());
        assert_eq!(s.untracked, ["notes/todo.md"]);
        assert_eq!(s.submodules.len(), 2);
        assert!(s.submodules[0].modified && s.submodules[0].untracked);
        assert!(s.submodules[1].has_uncommitted_work() && !s.submodules[1].modified);
        assert!(!s.is_clean());
        assert!(status_v2(b"").unwrap().is_clean());
        assert!(status_v2(b"1 .M short\0").is_err());
    }

    #[test]
    fn branches_parse_from_nul_separated_fields() {
        let raw = b"main\x001111\0origin/main\0*\nfeature/x\x002222\0\0 \n";
        let list = branches(raw);
        assert_eq!(list.len(), 2);
        assert!(list[0].current && list[0].upstream.as_deref() == Some("origin/main"));
        assert!(!list[1].current && list[1].upstream.is_none());
        assert_eq!(nul_paths(b"a\0b c\0\0"), ["a", "b c"]);
    }

    #[test]
    fn branch_headers_parse_with_and_without_an_upstream() {
        let raw = b"# branch.oid 1111\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +2 -3\0\
1 .M N... 100644 100644 100644 aaaa aaaa src/main.rs\0";
        let h = branch_header(raw);
        assert_eq!(h.oid.as_deref(), Some("1111"));
        assert_eq!(h.head.as_deref(), Some("main"));
        assert_eq!(h.upstream.as_deref(), Some("origin/main"));
        assert_eq!((h.ahead, h.behind, h.tracked, h.stashes), (2, 3, true, 0));
        let gone = branch_header(b"# branch.oid 1\0# branch.head x\0# branch.upstream origin/x\0# stash 4\0");
        assert_eq!((gone.tracked, gone.stashes), (false, 4), "an upstream without a ref has no ab line");
        // The status entries still parse around the header.
        assert_eq!(status_v2(raw).unwrap().changed.len(), 1);
        let h = branch_header(b"# branch.oid (initial)\0# branch.head (detached)\0");
        assert_eq!(h, BranchHeader::default());
    }

    #[test]
    fn changed_files_pair_raw_entries_with_their_counts() {
        let raw = b":100644 100644 aaaa bbbb M\0src/a.rs\0:000000 100644 0000 cccc A\0new.txt\0\
:100644 100644 dddd eeee R087\0old name.rs\0new name.rs\0:100644 000000 ffff 0000 D\0gone.bin\0\
3\t1\tsrc/a.rs\x002\t0\tnew.txt\x001\t1\t\0old name.rs\0new name.rs\0-\t-\tgone.bin\0";
        let files = changed_files(raw).unwrap();
        assert_eq!(files.len(), 4);
        assert_eq!((files[0].status, files[0].added, files[0].removed), ('M', Some(3), Some(1)));
        assert_eq!(files[1].status, 'A');
        assert_eq!(files[2].path, "new name.rs");
        assert_eq!(files[2].from.as_deref(), Some("old name.rs"));
        assert_eq!((files[2].added, files[2].removed), (Some(1), Some(1)));
        assert_eq!((files[3].status, files[3].added), ('D', None), "binary: no counts");
        assert!(files.iter().all(|f| !f.submodule));
        let sub = changed_files(b":160000 160000 1111 2222 M\0lib\x001\t1\tlib\0").unwrap();
        assert!(sub[0].submodule);
        assert!(changed_files(b"").unwrap().is_empty());
    }
}
