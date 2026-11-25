//! The state of a checkout: its branch and its changes in three groups, with their line counts
//! (docs/design/redesign/git.md 6.5).

use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use crate::porcelain::{self, BranchHeader, FileChange, Status};
use crate::run::{Git, GitError, LONG_READ_TIMEOUT};
use crate::submodule::SubmoduleWork;

/// Where a change stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Group {
    Conflict,
    /// In the index, not in HEAD.
    Staged,
    /// In the work tree, not in the index.
    Unstaged,
}

/// How the two sides of a merge disagree about a file.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ConflictKind {
    BothChanged,
    BothAdded,
    BothDeleted,
    DeletedByUs,
    DeletedByThem,
    AddedByUs,
    AddedByThem,
}

impl ConflictKind {
    /// From the two letters of an unmerged entry.
    pub fn parse(code: &str) -> Option<ConflictKind> {
        Some(match code {
            "UU" => ConflictKind::BothChanged,
            "AA" => ConflictKind::BothAdded,
            "DD" => ConflictKind::BothDeleted,
            "DU" => ConflictKind::DeletedByUs,
            "UD" => ConflictKind::DeletedByThem,
            "AU" => ConflictKind::AddedByUs,
            "UA" => ConflictKind::AddedByThem,
            _ => return None,
        })
    }
}

/// A submodule entry: the commits it moved between, as far as they are known.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubmoduleChange {
    pub from: Option<String>,
    pub to: Option<String>,
    /// Work inside it that is not committed there ([`mark_submodules`]).
    pub dirty: bool,
}

impl SubmoduleChange {
    /// It stands at another commit than the recorded one: that can be staged, its own work
    /// cannot.
    pub fn moved(&self) -> bool {
        self.from != self.to
    }
}

/// One change. A file changed on both sides is two.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Change {
    /// Relative to the top level, with forward slashes; a folder ends with one.
    pub path: String,
    /// The old path of a rename or copy.
    pub from: Option<String>,
    pub group: Group,
    /// `M`, `T`, `A`, `D`, `R`, `C`, or `!` for a conflict. An untracked file is `A`.
    pub letter: char,
    pub untracked: bool,
    /// A folder git does not look into (an untracked one, when files are not listed singly).
    pub folder: bool,
    /// Lines; `None` for a binary file, or when they were not counted.
    pub added: Option<u32>,
    pub removed: Option<u32>,
    pub binary: bool,
    pub submodule: Option<SubmoduleChange>,
    pub conflict: Option<ConflictKind>,
    /// Git LFS keeps its content, so git has no lines of it.
    pub lfs: bool,
}

/// A checkout's branch and changes.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct StatusRead {
    pub header: BranchHeader,
    /// Conflicts, staged, unstaged; each by path.
    pub changes: Vec<Change>,
    /// Untracked folders are not listed file by file: that took too long here.
    pub coarse: bool,
}

/// A status that lists every untracked file may take this long and print this much.
pub const FINE_LIMIT: Duration = Duration::from_secs(5);
pub const FINE_OUTPUT: usize = 8 << 20;

/// Untracked files counted up to this size each, and in all.
const COUNT_FILE: u64 = 1 << 20;
const COUNT_TOTAL: u64 = 64 << 20;
/// Paths named to git per run, and the runs one side is split into at most (the whole tree is
/// compared otherwise).
const NAMED_PATHS: usize = 300;
const NAMED_BYTES: usize = 24 << 10;
const NAMED_RUNS: usize = 4;
/// Untracked files looked at side by side.
const COUNTERS: usize = 4;

fn plain(path: String, group: Group, letter: char) -> Change {
    Change {
        path,
        from: None,
        group,
        letter,
        untracked: false,
        folder: false,
        added: None,
        removed: None,
        binary: false,
        submodule: None,
        conflict: None,
        lfs: false,
    }
}

/// An object id, unless it is git's "there is none".
fn object(id: Option<&String>) -> Option<String> {
    id.filter(|o| o.bytes().any(|b| b != b'0')).cloned()
}

fn changes_of(file: FileChange, out: &mut Vec<Change>) {
    if let Some(kind) = ConflictKind::parse(&file.code) {
        out.push(Change { conflict: Some(kind), ..plain(file.path, Group::Conflict, '!') });
        return;
    }
    let mut letters = file.code.chars();
    let (x, y) = (letters.next().unwrap_or('.'), letters.next().unwrap_or('.'));
    let renamed = |l: char| matches!(l, 'R' | 'C');
    let plain = |path: String, group: Group, letter: char| Change {
        lfs: file.lfs,
        binary: file.lfs,
        ..plain(path, group, letter)
    };
    if x != '.' {
        let submodule = file.submodule.as_ref().map(|_| SubmoduleChange {
            from: object(file.head.as_ref()),
            to: object(file.index.as_ref()),
            dirty: false,
        });
        let from = file.from.clone().filter(|_| renamed(x));
        out.push(Change { from, submodule, ..plain(file.path.clone(), Group::Staged, x) });
    }
    if y != '.' {
        let submodule = file.submodule.as_ref().map(|_| SubmoduleChange {
            from: object(file.index.as_ref()),
            to: None,
            dirty: false,
        });
        let from = file.from.filter(|_| renamed(y));
        out.push(Change { from, submodule, ..plain(file.path, Group::Unstaged, y) });
    }
}

fn sort(changes: &mut [Change]) {
    changes.sort_by(|a, b| a.group.cmp(&b.group).then_with(|| a.path.cmp(&b.path)));
}

/// Adds what submodules hold: where each is now, and the work in it that is not committed there,
/// as an entry of its own when git has none.
pub fn mark_submodules(changes: &mut Vec<Change>, works: Vec<(String, SubmoduleWork)>) {
    for (path, work) in works {
        let known = changes.iter_mut().find(|c| c.group == Group::Unstaged && c.path == path);
        match known.map(|c| &mut c.submodule) {
            Some(Some(state)) => {
                state.to = work.head.clone();
                state.dirty = work.any();
            }
            Some(None) => {}
            None if work.any() => {
                let state = SubmoduleChange { from: work.head.clone(), to: work.head, dirty: true };
                changes.push(Change { submodule: Some(state), ..plain(path, Group::Unstaged, 'M') });
            }
            None => {}
        }
    }
    sort(changes);
}

/// The changes of a status, in the order they are shown.
pub fn changes(status: Status) -> Vec<Change> {
    let mut changes = Vec::new();
    for file in status.changed {
        changes_of(file, &mut changes);
    }
    for path in status.untracked {
        let folder = path.ends_with('/');
        changes.push(Change { untracked: true, folder, ..plain(path, Group::Unstaged, 'A') });
    }
    sort(&mut changes);
    changes
}

/// Lines added and removed of one file; both `None` for a binary one.
type Counts = (Option<u32>, Option<u32>);

/// `diff --numstat -z`, by (new) path. An unmerged path is printed more than once: the first
/// entry counts.
fn numstat(bytes: &[u8]) -> HashMap<String, Counts> {
    let mut out = HashMap::new();
    let mut tokens = bytes.split(|b| *b == 0).map(|t| String::from_utf8_lossy(t).into_owned());
    while let Some(token) = tokens.next() {
        let mut parts = token.splitn(3, '\t');
        let (Some(added), Some(removed), Some(path)) = (parts.next(), parts.next(), parts.next()) else { continue };
        let path = if path.is_empty() {
            // A rename: the old path, then the new one.
            tokens.next();
            match tokens.next() {
                Some(new) => new,
                None => break,
            }
        } else {
            path.to_string()
        };
        out.entry(path).or_insert((added.parse().ok(), removed.parse().ok()));
    }
    out
}

/// A counted untracked file, as it was then.
#[derive(Clone, Copy, Debug)]
struct Counted {
    len: u64,
    time: SystemTime,
    lines: Option<u32>,
    binary: bool,
}

/// Counted untracked files, kept while their size and time stay.
#[derive(Debug, Default)]
pub struct LineCache(Mutex<HashMap<String, Counted>>);

/// The lines of an untracked file and whether it is binary; `None` lines over the cap.
fn count_lines(file: &Path) -> Option<(Option<u32>, bool)> {
    let mut bytes = Vec::new();
    std::fs::File::open(file).ok()?.take(COUNT_FILE + 1).read_to_end(&mut bytes).ok()?;
    if bytes.contains(&0) {
        return Some((None, true));
    }
    if bytes.len() as u64 > COUNT_FILE {
        return Some((None, false));
    }
    let mut lines = bytes.iter().filter(|b| **b == b'\n').count();
    if bytes.last().is_some_and(|b| *b != b'\n') {
        lines += 1;
    }
    Some((u32::try_from(lines).ok(), false))
}

impl Git {
    /// The branch header and every change of the checkout at `dir`. `coarse` starts with
    /// untracked folders as one entry each (as after an earlier [`StatusRead::coarse`]). Work in
    /// submodules is not among them ([`mark_submodules`]).
    pub fn status_read(&self, dir: &Path, coarse: bool) -> Result<StatusRead, GitError> {
        let far = self.far_inside(dir)?;
        let run = |untracked: &str, fine: bool| {
            let untracked = format!("--untracked-files={untracked}");
            let mut args = vec![
                "status",
                "--porcelain=v2",
                "-z",
                "--branch",
                "--show-stash",
                "--ahead-behind",
                "--find-renames",
                "--ignore-submodules=dirty",
                &untracked,
            ];
            args.extend(far.iter().map(String::as_str));
            let mut spec = self.read_spec(dir, &args);
            spec = if fine { spec.limit(FINE_LIMIT).max_stdout(FINE_OUTPUT) } else { spec.limit(LONG_READ_TIMEOUT) };
            self.execute(spec)?.ok()
        };
        let (out, coarse) = if coarse {
            (run("normal", false)?, true)
        } else {
            match run("all", true) {
                Ok(out) => (out, false),
                Err(GitError::Timeout(_) | GitError::TooMuchOutput(_)) => (run("normal", false)?, true),
                Err(e) => return Err(e),
            }
        };
        let mut status =
            porcelain::status_v2(&out.stdout).map_err(|detail| GitError::Parse { command: "status".into(), detail })?;
        self.settle_lfs(dir, &mut status)?;
        Ok(StatusRead { header: porcelain::branch_header(&out.stdout), changes: changes(status), coarse })
    }

    /// Fills in the line counts of `changes`. `hidden` names files that are never opened.
    pub fn count_changes(
        &self,
        dir: &Path,
        changes: &mut [Change],
        cache: &LineCache,
        hidden: &(dyn Fn(&str) -> bool + Sync),
    ) -> Result<(), GitError> {
        let counted = |c: &Change| !c.untracked && c.submodule.is_none() && !c.lfs && c.group != Group::Conflict;
        let of = |group: Group| changes.iter().filter(move |c| c.group == group && counted(c));
        let mut runs: Vec<(Group, Vec<&str>)> = Vec::new();
        for group in [Group::Staged, Group::Unstaged] {
            runs.extend(parts(of(group)).into_iter().map(|paths| (group, paths)));
        }
        let whole = self.far_inside(dir)?;
        let read = |(group, paths): &(Group, Vec<&str>)| -> Result<HashMap<String, Counts>, GitError> {
            let mut args = vec!["diff"];
            if *group == Group::Staged {
                args.push("--cached");
            }
            args.extend(["--numstat", "-z", "-M", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all"]);
            if paths.is_empty() {
                args.extend(whole.iter().map(String::as_str));
            } else {
                args.insert(0, "--literal-pathspecs");
                args.push("--");
                args.extend(paths);
            }
            let spec = self.read_spec(dir, &args).limit(LONG_READ_TIMEOUT);
            Ok(numstat(&self.execute(spec)?.ok()?.stdout))
        };
        let mut counts: HashMap<(Group, String), Counts> = HashMap::new();
        std::thread::scope(|s| {
            let (first, rest) = match runs.split_first() {
                Some((first, rest)) => (Some(first), rest),
                None => (None, &[][..]),
            };
            let others: Vec<_> = rest.iter().map(|run| (run.0, s.spawn(|| read(run)))).collect();
            let mut done: Vec<_> = first.map(|run| (run.0, read(run))).into_iter().collect();
            done.extend(others.into_iter().map(|(group, h)| {
                (group, h.join().unwrap_or_else(|_| Err(GitError::Invalid("a count failed".into()))))
            }));
            for (group, read) in done {
                counts.extend(read?.into_iter().map(|(path, c)| ((group, path), c)));
            }
            Ok::<(), GitError>(())
        })?;
        for c in changes.iter_mut().filter(|c| counted(c)) {
            if let Some((added, removed)) = counts.get(&(c.group, c.path.clone())) {
                (c.added, c.removed) = (*added, *removed);
                c.binary = added.is_none();
            }
        }
        count_untracked(dir, changes, cache, hidden);
        Ok(())
    }
}

/// The paths of `changes` (a rename has two) in parts that fit on a command line; one part
/// without paths when there are too many.
fn parts<'a>(changes: impl Iterator<Item = &'a Change>) -> Vec<Vec<&'a str>> {
    let mut parts: Vec<Vec<&str>> = Vec::new();
    let mut bytes = 0;
    for c in changes {
        let own: Vec<&str> = std::iter::once(c.path.as_str()).chain(c.from.as_deref()).collect();
        let size: usize = own.iter().map(|p| p.len() + 1).sum();
        let fits = |part: &Vec<&str>| part.len() + own.len() <= NAMED_PATHS && bytes + size <= NAMED_BYTES;
        if !parts.last().is_some_and(fits) {
            if parts.len() == NAMED_RUNS {
                return vec![Vec::new()];
            }
            parts.push(Vec::new());
            bytes = 0;
        }
        bytes += size;
        if let Some(part) = parts.last_mut() {
            part.extend(own);
        }
    }
    parts
}

/// A file to look at: its place in the changes, its size and its time.
struct Uncounted {
    at: usize,
    file: std::path::PathBuf,
    len: u64,
    time: SystemTime,
}

fn count_untracked(dir: &Path, changes: &mut [Change], cache: &LineCache, hidden: &(dyn Fn(&str) -> bool + Sync)) {
    let mut known = cache.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut kept: HashMap<String, Counted> = HashMap::new();
    let mut open: Vec<Uncounted> = Vec::new();
    let mut budget = COUNT_TOTAL;
    for (at, c) in changes.iter().enumerate().filter(|(_, c)| c.untracked && !c.folder) {
        let file = dir.join(crate::native_path(&c.path));
        let Ok(meta) = std::fs::symlink_metadata(&file) else { continue };
        if !meta.is_file() {
            continue;
        }
        let (len, time) = (meta.len(), meta.modified().unwrap_or(SystemTime::UNIX_EPOCH));
        match known.remove(&c.path) {
            Some(was) if was.len == len && was.time == time => {
                kept.insert(c.path.clone(), was);
            }
            _ if len.min(COUNT_FILE) > budget => {}
            _ => {
                budget -= len.min(COUNT_FILE);
                open.push(Uncounted { at, file, len, time });
            }
        }
    }
    // Whether a file may be opened takes the system longer to say than its lines to count.
    let count = |u: &Uncounted| {
        let path = &changes[u.at].path;
        if hidden(path) {
            return None;
        }
        let (lines, binary) = count_lines(&u.file)?;
        Some((path.clone(), Counted { len: u.len, time: u.time, lines, binary }))
    };
    let per = open.len().div_ceil(COUNTERS).max(1);
    std::thread::scope(|s| {
        let counters: Vec<_> =
            open.chunks(per).map(|part| s.spawn(|| part.iter().filter_map(count).collect::<Vec<_>>())).collect();
        for counter in counters {
            kept.extend(counter.join().unwrap_or_default());
        }
    });
    for c in changes.iter_mut().filter(|c| c.untracked && !c.folder) {
        let Some(counted) = kept.get(&c.path) else { continue };
        c.added = counted.lines;
        c.binary = counted.binary;
        if !counted.binary && counted.lines.is_some() {
            c.removed = Some(0);
        }
    }
    *known = kept;
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{commit_all, conflict, counting, git, git_ok, git_try, init_repo, snapshot};

    fn line(c: &Change) -> String {
        let mark = match c.group {
            Group::Conflict => 'c',
            Group::Staged => 's',
            Group::Unstaged => 'u',
        };
        format!("{mark} {} {}", c.letter, c.path)
    }

    #[test]
    fn changes_are_grouped_by_side_and_sorted_by_path() {
        let raw = b"# branch.oid 1111\0# branch.head main\0# stash 2\0\
1 MM N... 100644 100644 100644 aaaa bbbb src/both.rs\0\
1 .M N... 100644 100644 100644 cccc cccc a.rs\0\
1 .A N... 000000 000000 100644 0000 0000 intent.rs\0\
2 R. N... 100644 100644 100644 dddd dddd R100 new.rs\0old.rs\0\
1 .T N... 100644 100644 120000 eeee eeee link\0\
1 M. SC.. 160000 160000 160000 1234 5678 vendor/staged\0\
1 .M SCMU 160000 160000 160000 1234 1234 vendor/work\0\
u UD N... 100644 100644 000000 100644 f1 f2 f3 gone.rs\0\
? notes/todo.md\0? empty/\0";
        let header = porcelain::branch_header(raw);
        let changes = changes(porcelain::status_v2(raw).unwrap());
        assert_eq!((header.head.as_deref(), header.stashes), (Some("main"), 2));
        let lines: Vec<String> = changes.iter().map(line).collect();
        assert_eq!(
            lines,
            [
                "c ! gone.rs",
                "s R new.rs",
                "s M src/both.rs",
                "s M vendor/staged",
                "u M a.rs",
                "u A empty/",
                "u A intent.rs",
                "u T link",
                "u A notes/todo.md",
                "u M src/both.rs",
                "u M vendor/work",
            ]
        );
        let by = |l: &str| changes.iter().find(|c| line(c) == l).unwrap();
        assert_eq!(by("c ! gone.rs").conflict, Some(ConflictKind::DeletedByThem));
        assert_eq!(by("s R new.rs").from.as_deref(), Some("old.rs"));
        assert!(by("u A empty/").folder && by("u A empty/").untracked && !by("u A intent.rs").untracked);
        let staged = by("s M vendor/staged").submodule.clone().unwrap();
        assert_eq!((staged.from.as_deref(), staged.to.as_deref(), staged.dirty), (Some("1234"), Some("5678"), false));
        let work = by("u M vendor/work").submodule.clone().unwrap();
        assert_eq!((work.from.as_deref(), work.to.clone(), work.dirty), (Some("1234"), None, false));
        assert!(work.moved());
    }

    #[test]
    fn numstat_reads_renames_binaries_and_repeated_paths() {
        let raw = b"3\t1\tsrc/a.rs\0-\t-\tpic.png\x001\t2\t\0old name.rs\0new name.rs\0\
0\t0\tf.txt\x004\t0\tf.txt\0";
        let n = numstat(raw);
        assert_eq!(n["src/a.rs"], (Some(3), Some(1)));
        assert_eq!(n["pic.png"], (None, None));
        assert_eq!(n["new name.rs"], (Some(1), Some(2)));
        assert_eq!(n["f.txt"], (Some(0), Some(0)));
        assert!(numstat(b"").is_empty());
    }

    #[test]
    fn counts_of_staged_unstaged_untracked_renamed_and_binary_files() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("pic.bin"), [0u8, 1, 2]).unwrap();
        commit_all(&git, &repo, "more");
        // Both sides of one file, a rename with a change, a binary, untracked ones.
        std::fs::write(repo.join("src/lib.rs"), "pub fn f() {}\npub fn g() {}\n").unwrap();
        git_ok(&git, &repo, &["add", "src/lib.rs"]);
        std::fs::write(repo.join("src/lib.rs"), "pub fn f() {}\npub fn g() {}\npub fn h() {}\n").unwrap();
        git_ok(&git, &repo, &["mv", "README.md", "READ ME.md"]);
        std::fs::write(repo.join("pic.bin"), [0u8, 9, 9, 9]).unwrap();
        std::fs::write(repo.join("new.txt"), "one\ntwo").unwrap();
        std::fs::write(repo.join("new.bin"), [1u8, 0, 1]).unwrap();
        std::fs::write(repo.join("hidden.txt"), "x\n").unwrap();
        let mut read = git.status_read(&repo, false).unwrap();
        assert!(!read.coarse);
        let cache = LineCache::default();
        let before = snapshot(&repo.join(".git"));
        let count = |changes: &mut Vec<Change>| {
            git.count_changes(&repo, changes, &cache, &|p| p == "hidden.txt").unwrap();
        };
        count(&mut read.changes);
        let get = |l: &str| read.changes.iter().find(|c| line(c) == l).unwrap_or_else(|| panic!("{l}"));
        assert_eq!((get("s M src/lib.rs").added, get("s M src/lib.rs").removed), (Some(1), Some(0)));
        assert_eq!((get("u M src/lib.rs").added, get("u M src/lib.rs").removed), (Some(1), Some(0)));
        assert_eq!((get("s R READ ME.md").added, get("s R READ ME.md").from.as_deref()), (Some(0), Some("README.md")));
        assert!(get("u M pic.bin").binary && get("u M pic.bin").added.is_none());
        assert_eq!((get("u A new.txt").added, get("u A new.txt").removed), (Some(2), Some(0)));
        assert!(get("u A new.bin").binary);
        assert_eq!(get("u A hidden.txt").added, None, "a hidden file is not opened");
        // Again from the cache; a changed file is counted again.
        std::fs::write(repo.join("new.txt"), "one\ntwo\nthree\n").unwrap();
        let mut again = git.status_read(&repo, false).unwrap();
        count(&mut again.changes);
        assert_eq!(again.changes.iter().find(|c| c.path == "new.txt").unwrap().added, Some(3));
        assert_eq!(snapshot(&repo.join(".git")), before, "a read touched the git folder");
    }

    #[test]
    fn git_is_asked_only_for_the_sides_and_files_that_changed() {
        let Some((git, runs)) = counting() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("new.txt"), "x\n").unwrap();
        let counted = |git: &Git| {
            let mut read = git.status_read(&repo, false).unwrap();
            runs.take();
            git.count_changes(&repo, &mut read.changes, &LineCache::default(), &|_| false).unwrap();
            runs.take()
        };
        assert!(counted(&git).is_empty(), "untracked files are counted without git");
        std::fs::write(repo.join("README.md"), "# more\n").unwrap();
        let one = counted(&git);
        assert_eq!(one.len(), 1, "{one:?}");
        assert!(one[0].ends_with("-- README.md") && !one[0].contains("--cached"), "{one:?}");
        git_ok(&git, &repo, &["add", "README.md"]);
        std::fs::write(repo.join("src/lib.rs"), "// x\n").unwrap();
        assert_eq!(counted(&git).len(), 2);
        // More than fit on one command line, in parts; a rename stays in one.
        git_ok(&git, &repo, &["mv", "src/lib.rs", "src/moved.rs"]);
        for i in 0..NAMED_PATHS {
            std::fs::write(repo.join(format!("many{i}.txt")), "x\n").unwrap();
        }
        git_ok(&git, &repo, &["add", "-A"]);
        let mut read = git.status_read(&repo, false).unwrap();
        runs.take();
        git.count_changes(&repo, &mut read.changes, &LineCache::default(), &|_| false).unwrap();
        let split = runs.take();
        assert_eq!(split.len(), 2, "{split:?}");
        assert!(split.iter().all(|r| r.contains(" -- ")));
        assert!(split.iter().any(|r| r.contains("src/moved.rs") && r.contains("src/lib.rs")), "{split:?}");
        assert!(read.changes.iter().all(|c| c.added.is_some()), "every file has its counts");
        // Too many to name: the whole tree is compared, in one run per side.
        for i in 0..NAMED_PATHS * NAMED_RUNS {
            std::fs::write(repo.join(format!("more{i}.txt")), "x\n").unwrap();
        }
        git_ok(&git, &repo, &["add", "-A"]);
        let many = counted(&git);
        assert!(many.len() == 1 && !many[0].contains(" -- "), "{many:?}");
    }

    #[test]
    fn an_untracked_file_is_looked_at_once_while_it_stays_the_same() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        for i in 0..20 {
            std::fs::write(repo.join(format!("new{i}.txt")), "x\n".repeat(i)).unwrap();
        }
        let (cache, looked) = (LineCache::default(), std::sync::atomic::AtomicUsize::new(0));
        let count = |hide: &str| {
            let mut read = git.status_read(&repo, false).unwrap();
            let before = looked.load(std::sync::atomic::Ordering::SeqCst);
            let hidden = |p: &str| {
                looked.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                p == hide
            };
            git.count_changes(&repo, &mut read.changes, &cache, &hidden).unwrap();
            let asked = looked.load(std::sync::atomic::Ordering::SeqCst) - before;
            let lines: Vec<Option<u32>> =
                (0..20).map(|i| read.changes.iter().find(|c| c.path == format!("new{i}.txt")).unwrap().added).collect();
            (asked, lines)
        };
        let all: Vec<Option<u32>> = (0..20).map(Some).collect();
        let mut first = all.clone();
        first[7] = None;
        assert_eq!(count("new7.txt"), (20, first));
        assert_eq!(count(""), (1, all.clone()), "what could not be counted is asked again");
        assert_eq!(count(""), (0, all));
    }

    #[test]
    fn conflicts_have_their_kind_and_no_counts() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = conflict(&git, &tmp.path().join("repo"));
        assert!(!git_try(&git, &repo, &["merge", "side"]));
        let mut read = git.status_read(&repo, false).unwrap();
        git.count_changes(&repo, &mut read.changes, &LineCache::default(), &|_| false).unwrap();
        assert_eq!(read.changes.len(), 1);
        let c = &read.changes[0];
        assert_eq!((line(c).as_str(), c.conflict), ("c ! f.txt", Some(ConflictKind::BothChanged)));
        assert_eq!((c.added, c.removed, c.binary), (None, None, false));
    }

    #[test]
    fn a_coarse_status_lists_untracked_folders_as_one() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::create_dir_all(repo.join("new")).unwrap();
        std::fs::write(repo.join("new/a.txt"), "a\n").unwrap();
        let fine = git.status_read(&repo, false).unwrap();
        assert_eq!(fine.changes.iter().map(line).collect::<Vec<_>>(), ["u A new/a.txt"]);
        let coarse = git.status_read(&repo, true).unwrap();
        assert!(coarse.coarse && coarse.changes[0].folder);
        assert_eq!(coarse.changes.iter().map(line).collect::<Vec<_>>(), ["u A new/"]);
    }
}
