//! Planning changes inside an archive: what each entry is called after a batch of moves, renames,
//! deletes and new folders, which entries go, which folders are written, and which files are
//! replaced. Plain data in and out; `archive.rs` writes the archive again by the plan.
//!
//! Archives name their folders two ways: by an entry of their own (`src/`) or only as the path
//! of what they hold. Both count as a folder here. A folder that a move or a delete empties stays
//! (it gets an entry of its own), as a folder on disk would; one whose contents all went into a
//! folder of the same name (a merge) goes. Names compare exactly, as archives store them.
//!
//! As in the Files tree, a file and a folder of one name are never merged or replaced by a move:
//! what would land on the other kind stays where it is (in a merge, only that part), and the plan
//! names it (`kept`) for the question.
//!
//! A move or a rename writes new names, so it is refused (`Invalid`) for an entry whose stored
//! name would not come back as it is shown: one that climbs out of its folder, or holds control or
//! direction characters. Such an entry can still be deleted. New names pass the guard's rules for a
//! path (`Invalid` otherwise), so what is written can be extracted.

use monolith_core::archive::ArchiveEdit;
use monolith_core::workspace::FsErrorCode;

use crate::{FsResult, guard};

/// An entry of the archive as the writer sees it: its stored name and whether it is a folder.
#[derive(Clone, Debug)]
pub struct Named {
    pub name: String,
    pub dir: bool,
}

/// What a batch of edits does.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct EditPlan {
    /// Per entry, by its place: the stored name it keeps (a folder's with `/`), or none.
    pub names: Vec<Option<String>>,
    /// Folders written as entries of their own (without `/`): new ones, and those an edit emptied.
    pub folders: Vec<String>,
    /// Files whose places moved files take.
    pub replaced: Vec<String>,
    /// What a move left where it is: a file or a folder where the other kind has its name.
    pub kept: Vec<String>,
    /// Entries that move or go.
    pub changed: u32,
}

/// One entry while the edits apply.
struct Node {
    /// The path the archive shows (`/` separators, without a folder's `/`).
    shown: String,
    /// Its path now; none once it goes.
    now: Option<String>,
    dir: bool,
    /// Its stored name would come back as it is shown.
    clean: bool,
}

fn join(dir: &str, name: &str) -> String {
    if dir.is_empty() { name.to_string() } else { format!("{dir}/{name}") }
}

fn parent_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(p, _)| p)
}

fn name_of(path: &str) -> &str {
    path.rsplit_once('/').map_or(path, |(_, n)| n)
}

/// `path` is `top` or below it.
fn within(path: &str, top: &str) -> bool {
    path == top || path.strip_prefix(top).is_some_and(|r| r.starts_with('/'))
}

/// `path` with `from` (itself or a folder above it) put as `to`.
fn moved(path: &str, from: &str, to: &str) -> String {
    format!("{to}{}", &path[from.len()..])
}

/// A path the guard takes (what the edit writes can be extracted).
fn valid(path: &str) -> FsResult<()> {
    let parts = guard::check_relative(path).map_err(|_| FsErrorCode::Invalid)?;
    if parts.is_empty() { Err(FsErrorCode::Invalid) } else { Ok(()) }
}

struct Plan {
    nodes: Vec<Node>,
    /// Folders made, by their path now.
    made: Vec<String>,
    replaced: Vec<String>,
    kept: Vec<String>,
}

impl Plan {
    fn live(&self) -> impl Iterator<Item = (usize, &str, bool)> {
        self.nodes.iter().enumerate().filter_map(|(i, n)| n.now.as_deref().map(|p| (i, p, n.dir)))
    }

    fn is_file(&self, path: &str) -> bool {
        self.live().any(|(_, p, dir)| !dir && p == path)
    }

    fn is_dir(&self, path: &str) -> bool {
        if path.is_empty() {
            return true;
        }
        let below = |p: &str| p.strip_prefix(path).is_some_and(|r| r.starts_with('/'));
        self.live().any(|(_, p, dir)| (dir && p == path) || below(p)) || self.made.iter().any(|m| m == path || below(m))
    }

    fn exists(&self, path: &str) -> bool {
        self.is_file(path) || self.is_dir(path)
    }

    /// The entries at or below `path`.
    fn under(&self, path: &str) -> Vec<usize> {
        self.live().filter(|(_, p, _)| within(p, path)).map(|(i, _, _)| i).collect()
    }

    /// The live entry the listing shows as `path`, or the folder its path names.
    fn found(&self, path: &str) -> FsResult<()> {
        if self.exists(path) { Ok(()) } else { Err(FsErrorCode::NotFound) }
    }

    /// A folder something left keeps a place of its own.
    fn keep(&mut self, folder: &str) {
        if !folder.is_empty() && valid(folder).is_ok() && !self.is_dir(folder) {
            self.made.push(folder.to_string());
        }
    }

    /// Entries `ids` from `from` to `to`, folders made under `from` with them.
    fn shift(&mut self, ids: &[usize], from: &str, to: &str) -> FsResult<()> {
        if ids.iter().any(|i| !self.nodes[*i].clean) {
            return Err(FsErrorCode::Invalid);
        }
        for i in ids {
            if let Some(p) = self.nodes[*i].now.as_deref() {
                self.nodes[*i].now = Some(moved(p, from, to));
            }
        }
        for m in &mut self.made {
            if within(m, from) {
                *m = moved(m, from, to);
            }
        }
        Ok(())
    }

    /// The files at `path` go: what moves in takes their place.
    fn replace(&mut self, path: &str) {
        for n in &mut self.nodes {
            if !n.dir && n.now.as_deref() == Some(path) {
                n.now = None;
            }
        }
        if !self.replaced.iter().any(|r| r == path) {
            self.replaced.push(path.to_string());
        }
    }

    fn delete(&mut self, path: &str) -> FsResult<()> {
        self.found(path)?;
        for i in self.under(path) {
            self.nodes[i].now = None;
        }
        self.made.retain(|m| !within(m, path));
        self.keep(parent_of(path));
        Ok(())
    }

    fn new_folder(&mut self, path: &str) -> FsResult<()> {
        valid(path)?;
        if self.exists(path) {
            return Err(FsErrorCode::Exists);
        }
        if self.is_file(parent_of(path)) || self.has_file_above(path) {
            return Err(FsErrorCode::Exists);
        }
        self.made.push(path.to_string());
        Ok(())
    }

    /// A file is where a folder above `path` would be.
    fn has_file_above(&self, path: &str) -> bool {
        let mut at = parent_of(path);
        while !at.is_empty() {
            if self.is_file(at) {
                return true;
            }
            at = parent_of(at);
        }
        false
    }

    fn rename(&mut self, path: &str, name: &str) -> FsResult<()> {
        if name.is_empty() || name.contains('/') {
            return Err(FsErrorCode::Invalid);
        }
        self.found(path)?;
        if path.is_empty() {
            return Err(FsErrorCode::Invalid);
        }
        let to = join(parent_of(path), name);
        valid(&to)?;
        if to == path {
            return Ok(());
        }
        if self.exists(&to) {
            return Err(FsErrorCode::Exists);
        }
        let ids = self.under(path);
        self.shift(&ids, path, &to)
    }

    fn move_into(&mut self, paths: &[String], into: &str) -> FsResult<()> {
        if !into.is_empty() {
            valid(into)?;
            if !self.is_dir(into) {
                return Err(FsErrorCode::NotFound);
            }
        }
        for path in paths {
            let path = path.trim_matches('/');
            if path.is_empty() {
                return Err(FsErrorCode::Invalid);
            }
            self.found(path)?;
            if within(into, path) {
                return Err(FsErrorCode::Invalid);
            }
            if parent_of(path) == into {
                continue;
            }
            let to = join(into, name_of(path));
            if self.is_file(path) {
                self.move_file(path, &to)?;
            } else {
                self.move_folder(path, &to)?;
            }
            self.keep(parent_of(path));
        }
        Ok(())
    }

    /// What stays where it is, named once.
    fn stays(&mut self, path: &str) {
        if !self.kept.iter().any(|k| k == path) {
            self.kept.push(path.to_string());
        }
    }

    fn move_file(&mut self, from: &str, to: &str) -> FsResult<()> {
        // A folder has its name there: the file stays.
        if self.is_dir(to) {
            self.stays(from);
            return Ok(());
        }
        let ids: Vec<usize> = self.live().filter(|(_, p, dir)| !dir && *p == from).map(|(i, _, _)| i).collect();
        if self.is_file(to) {
            if ids.iter().any(|i| !self.nodes[*i].clean) {
                return Err(FsErrorCode::Invalid);
            }
            self.replace(to);
        }
        self.shift(&ids, from, to)
    }

    /// A folder to `to`: renamed where the name is free, merged into the folder there otherwise
    /// (its files replacing those of their names; its own folder entries going where the folder
    /// there has the same). A file of its name there keeps it where it is; in a merge, a part that
    /// meets the other kind there stays, with the folders that hold it.
    fn move_folder(&mut self, from: &str, to: &str) -> FsResult<()> {
        if self.is_file(to) {
            self.stays(from);
            return Ok(());
        }
        let ids = self.under(from);
        if !self.is_dir(to) {
            return self.shift(&ids, from, to);
        }
        if ids.iter().any(|i| !self.nodes[*i].clean) {
            return Err(FsErrorCode::Invalid);
        }
        // Where each lands, checked against what is there and not moving.
        let mut landing: Vec<(usize, String, bool, bool)> = Vec::new();
        for i in &ids {
            let Some(p) = self.nodes[*i].now.as_deref() else { continue };
            let new = moved(p, from, to);
            let file_there = self.live().any(|(j, q, d)| !d && q == new && !ids.contains(&j));
            let dir_there =
                self.live().any(|(j, q, d)| !ids.contains(&j) && ((d && q == new) || (within(q, &new) && q != new)))
                    || self.made.iter().any(|m| within(m, &new));
            landing.push((*i, new, file_there, dir_there));
        }
        // The parts that meet the other kind there, by their path now: they stay, with what they hold.
        let mut staying: Vec<String> = Vec::new();
        for (i, _, file_there, dir_there) in &landing {
            let dir = self.nodes[*i].dir;
            if (dir && *file_there) || (!dir && *dir_there) {
                let at = self.nodes[*i].now.clone().unwrap_or_default();
                if !staying.iter().any(|s| within(&at, s)) {
                    staying.retain(|s| !within(s, &at));
                    staying.push(at);
                }
            }
        }
        // A folder entry that holds something that stays stays too.
        let holds = |p: &str| staying.iter().any(|s| within(s, p));
        for (i, new, file_there, _) in &landing {
            let Some(at) = self.nodes[*i].now.clone() else { continue };
            if staying.iter().any(|s| within(&at, s)) || (self.nodes[*i].dir && holds(&at)) {
                continue;
            }
            if self.nodes[*i].dir {
                // A folder entry the folder there already has goes with the merge.
                let there = self.live().any(|(j, q, d)| d && q == new && !ids.contains(&j));
                self.nodes[*i].now = if there { None } else { Some(new.clone()) };
            } else {
                if *file_there {
                    self.replace(new);
                }
                self.nodes[*i].now = Some(new.clone());
            }
        }
        for s in &staying {
            let at = s.clone();
            self.stays(&at);
        }
        for m in &mut self.made {
            if within(m, from) && !staying.iter().any(|s| within(m, s)) {
                *m = moved(m, from, to);
            }
        }
        Ok(())
    }
}

/// Applies `edits` in order to the archive's entries.
pub fn plan(entries: &[Named], edits: &[ArchiveEdit]) -> FsResult<EditPlan> {
    let nodes = entries
        .iter()
        .map(|e| {
            let shown = monolith_preview::text::visible(&e.name.replace('\\', "/"));
            let shown = shown.trim_end_matches('/').to_string();
            let clean = !monolith_preview::archive::is_unsafe_path(&e.name)
                && shown == e.name.replace('\\', "/").trim_end_matches('/')
                && valid(&shown).is_ok();
            Node { now: Some(shown.clone()), shown, dir: e.dir, clean }
        })
        .collect();
    let mut p = Plan { nodes, made: Vec::new(), replaced: Vec::new(), kept: Vec::new() };
    for edit in edits {
        match edit {
            ArchiveEdit::Move { paths, into } => p.move_into(paths, into.trim_matches('/'))?,
            ArchiveEdit::Rename { path, name } => p.rename(path.trim_matches('/'), name)?,
            ArchiveEdit::Delete { paths } => {
                for path in paths {
                    let path = path.trim_matches('/');
                    if path.is_empty() {
                        return Err(FsErrorCode::Invalid);
                    }
                    p.delete(path)?;
                }
            }
            ArchiveEdit::NewFolder { path } => p.new_folder(path.trim_matches('/'))?,
        }
    }
    let mut changed = 0u32;
    let names: Vec<Option<String>> = p
        .nodes
        .iter()
        .zip(entries)
        .map(|(n, e)| match n.now.as_deref() {
            Some(now) if now == n.shown => Some(e.name.clone()),
            Some(now) => {
                changed += 1;
                Some(if n.dir { format!("{now}/") } else { now.to_string() })
            }
            None => {
                changed += 1;
                None
            }
        })
        .collect();
    // Folders that have an entry of their own after all are not written twice.
    let mut folders: Vec<String> = Vec::new();
    for m in &p.made {
        let own = p.live().any(|(_, q, d)| d && q == m);
        if !own && !folders.contains(m) {
            folders.push(m.clone());
        }
    }
    Ok(EditPlan { names, folders, replaced: p.replaced, kept: p.kept, changed })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn named(list: &[&str]) -> Vec<Named> {
        list.iter().map(|n| Named { name: n.to_string(), dir: n.ends_with('/') }).collect()
    }

    fn mv(paths: &[&str], into: &str) -> ArchiveEdit {
        ArchiveEdit::Move { paths: paths.iter().map(|p| p.to_string()).collect(), into: into.into() }
    }

    fn names(p: &EditPlan) -> Vec<Option<&str>> {
        p.names.iter().map(|n| n.as_deref()).collect()
    }

    #[test]
    fn a_file_and_a_folder_move_into_another_folder() {
        let e = named(&["src/", "src/a.rs", "src/lib/b.rs", "docs/", "README.md"]);
        let p = plan(&e, &[mv(&["src", "README.md"], "docs")]).unwrap();
        assert_eq!(
            names(&p),
            [
                Some("docs/src/"),
                Some("docs/src/a.rs"),
                Some("docs/src/lib/b.rs"),
                Some("docs/"),
                Some("docs/README.md")
            ]
        );
        assert_eq!((p.changed, p.folders.len(), p.replaced.len()), (4, 0, 0));
        // Where it already is: nothing changes.
        let p = plan(&e, &[mv(&["src/a.rs"], "src")]).unwrap();
        assert_eq!(p.changed, 0);
        // Never into itself.
        assert_eq!(plan(&e, &[mv(&["src"], "src/lib")]), Err(FsErrorCode::Invalid));
        assert_eq!(plan(&e, &[mv(&["nope"], "docs")]), Err(FsErrorCode::NotFound));
        assert_eq!(plan(&e, &[mv(&["src"], "nowhere")]), Err(FsErrorCode::NotFound));
    }

    #[test]
    fn a_folder_merges_and_its_files_replace_those_of_their_names() {
        let e = named(&["a/", "a/x/", "a/x/1.txt", "a/x/2.txt", "b/", "b/x/", "b/x/1.txt", "b/x/3.txt"]);
        let p = plan(&e, &[mv(&["a/x"], "b")]).unwrap();
        assert_eq!(
            names(&p),
            [Some("a/"), None, Some("b/x/1.txt"), Some("b/x/2.txt"), Some("b/"), Some("b/x/"), None, Some("b/x/3.txt")]
        );
        assert_eq!(p.replaced, ["b/x/1.txt"]);
        // A folder of the name only by what it holds merges the same way.
        let e = named(&["a/x/1.txt", "b/x/1.txt"]);
        let p = plan(&e, &[mv(&["a/x"], "b")]).unwrap();
        assert_eq!(names(&p), [Some("b/x/1.txt"), None]);
        // `a` stays, as a folder on disk would.
        assert_eq!(p.folders, ["a"]);
        // A file where a folder of its name is, or the other way round, stays where it is, named.
        let e = named(&["a/x", "b/x/1.txt", "c/x/1.txt", "d/x"]);
        let p = plan(&e, &[mv(&["a/x"], "b"), mv(&["c/x"], "d")]).unwrap();
        assert_eq!((p.changed, p.kept.clone()), (0, vec!["a/x".to_string(), "c/x".to_string()]));
        assert_eq!(names(&p), [Some("a/x"), Some("b/x/1.txt"), Some("c/x/1.txt"), Some("d/x")]);
    }

    #[test]
    fn in_a_merge_only_what_meets_the_other_kind_stays() {
        // `a/x/sub` meets a file `b/x/sub`; `a/x/f` meets a folder `b/x/f`; the rest merges.
        let e = named(&[
            "a/",
            "a/x/",
            "a/x/sub/",
            "a/x/sub/1.txt",
            "a/x/f",
            "a/x/ok.txt",
            "b/x/",
            "b/x/sub",
            "b/x/f/2.txt",
        ]);
        let p = plan(&e, &[mv(&["a/x"], "b")]).unwrap();
        assert_eq!(
            names(&p),
            [
                Some("a/"),
                // The folder entry holds what stays: it stays too.
                Some("a/x/"),
                Some("a/x/sub/"),
                Some("a/x/sub/1.txt"),
                Some("a/x/f"),
                Some("b/x/ok.txt"),
                Some("b/x/"),
                Some("b/x/sub"),
                Some("b/x/f/2.txt"),
            ]
        );
        assert_eq!(p.kept, ["a/x/sub", "a/x/f"]);
        assert_eq!((p.changed, p.replaced.len()), (1, 0));
    }

    #[test]
    fn renames_deletes_and_new_folders() {
        let e = named(&["src/", "src/a.rs", "src/b.rs", "x.txt"]);
        let p = plan(&e, &[ArchiveEdit::Rename { path: "src".into(), name: "lib".into() }]).unwrap();
        assert_eq!(names(&p), [Some("lib/"), Some("lib/a.rs"), Some("lib/b.rs"), Some("x.txt")]);
        let taken = ArchiveEdit::Rename { path: "src/a.rs".into(), name: "b.rs".into() };
        assert_eq!(plan(&e, &[taken]), Err(FsErrorCode::Exists));
        for bad in ["", "a/b", "con", "x:y", "dot."] {
            let r = plan(&e, &[ArchiveEdit::Rename { path: "x.txt".into(), name: bad.into() }]);
            assert_eq!(r, Err(FsErrorCode::Invalid), "{bad:?}");
        }
        // Deleting the last file of a folder keeps the folder.
        let e = named(&["only/one.txt", "two.txt"]);
        let p = plan(&e, &[ArchiveEdit::Delete { paths: vec!["only/one.txt".into()] }]).unwrap();
        assert_eq!((names(&p), p.folders.clone()), (vec![None, Some("two.txt")], vec!["only".to_string()]));
        let p = plan(&e, &[ArchiveEdit::Delete { paths: vec!["only".into()] }]).unwrap();
        assert_eq!((names(&p), p.folders.len()), (vec![None, Some("two.txt")], 0));
        // New folders, then something moved into one, in one batch.
        let p = plan(
            &e,
            &[
                ArchiveEdit::NewFolder { path: "new".into() },
                mv(&["two.txt"], "new"),
                ArchiveEdit::NewFolder { path: "new/deeper".into() },
            ],
        )
        .unwrap();
        assert_eq!(names(&p), [Some("only/one.txt"), Some("new/two.txt")]);
        assert_eq!(p.folders, ["new", "new/deeper"]);
        assert_eq!(plan(&e, &[ArchiveEdit::NewFolder { path: "only".into() }]), Err(FsErrorCode::Exists));
        assert_eq!(plan(&e, &[ArchiveEdit::NewFolder { path: "two.txt/x".into() }]), Err(FsErrorCode::Exists));
    }

    #[test]
    fn names_that_do_not_come_back_as_shown_are_never_rewritten() {
        let e = named(&["../evil.txt", "dir/\u{202E}txt.exe", "dir/ok.txt", "win\\style.txt", "to/"]);
        assert_eq!(plan(&e, &[mv(&["dir"], "to")]), Err(FsErrorCode::Invalid));
        // A backslash name moves under its shown name.
        let p = plan(&e, &[mv(&["win/style.txt"], "to")]).unwrap();
        assert_eq!(p.names[3].as_deref(), Some("to/style.txt"));
        // Deleting them is fine.
        let p = plan(&e, &[ArchiveEdit::Delete { paths: vec!["dir".into(), "../evil.txt".into()] }]).unwrap();
        assert_eq!(names(&p), [None, None, None, Some("win\\style.txt"), Some("to/")]);
    }
}
