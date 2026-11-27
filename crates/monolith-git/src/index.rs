//! Writes to the index and to files it knows (docs/design/redesign/git.md 6.4): stage, unstage,
//! restore, and entries as they were.
//!
//! Paths go to git on stdin, as literal pathspecs; a folder's name would take everything in it
//! along, so callers name files.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::checks::{is_commit_id, plain_path};
use crate::invocation::Kind;
use crate::locks;
use crate::native_path;
use crate::run::{Git, GitError, LONG_READ_TIMEOUT, RunOut, WriteRun};

/// Paths named on one command line, and their bytes (the whole index is listed otherwise).
const NAMED_PATHS: usize = 300;
const NAMED_BYTES: usize = 24 << 10;

/// An entry of the index.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexEntry {
    pub path: String,
    /// `100644`, `100755`, `120000`, `160000`.
    pub mode: String,
    pub oid: String,
    /// 0, or 1 to 3 of a path in conflict.
    pub stage: u8,
}

/// A path the index and a tree hold something else of.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Difference {
    pub path: String,
    pub tree: Option<IndexEntry>,
    pub index: Option<IndexEntry>,
}

/// Names for `--pathspec-from-file=- --pathspec-file-nul`.
pub(crate) fn nul_list<S: AsRef<str>>(paths: &[S]) -> Vec<u8> {
    paths.iter().flat_map(|p| p.as_ref().bytes().chain(std::iter::once(0))).collect()
}

/// The paths are ones of the repository.
pub(crate) fn check_paths(paths: &[String]) -> Result<(), GitError> {
    if paths.is_empty() {
        return Err(GitError::Invalid("no files given".into()));
    }
    if let Some(bad) = paths.iter().find(|p| !plain_path(p)) {
        return Err(GitError::Invalid(format!("not a file of the repository: {bad:?}")));
    }
    Ok(())
}

const FROM_STDIN: [&str; 2] = ["--pathspec-from-file=-", "--pathspec-file-nul"];

/// Git's own lines of an `add` that left out a path too long for Windows and went on (it ends with
/// 0): `<path>: Filename too long` of a file, `warning: could not open directory '<folder>/':
/// Filename too long` of what is in a folder. Only the lines about one of `paths` (or what is in or
/// around one of them) count: a hook's own git says the same of other files, and a warning that
/// quotes a name holding the words says nothing of what was left out.
fn left_out(said: &str, paths: &[String]) -> bool {
    let under = |inner: &str, outer: &str| inner.strip_prefix(outer).is_some_and(|rest| rest.starts_with('/'));
    let about = |named: &str, folder: bool| {
        let named = named.trim_end_matches('/');
        paths.iter().map(|p| p.trim_end_matches('/')).any(|p| {
            // A folder git could not open makes every path in it too long as well.
            named == p || under(named, p) || folder && under(p, named)
        })
    };
    said.lines().filter_map(|l| l.trim_end_matches('\r').strip_suffix(": Filename too long")).any(|named| {
        match named.strip_prefix("warning: could not open directory '") {
            Some(folder) => folder.strip_suffix('\'').is_some_and(|f| about(f, true)),
            None => about(named, false),
        }
    })
}

/// `ls-files --stage -z`.
fn entries(bytes: &[u8]) -> Vec<IndexEntry> {
    let entry = |record: &[u8]| {
        let text = String::from_utf8_lossy(record);
        let (facts, path) = text.split_once('\t')?;
        let mut facts = facts.split(' ');
        let (mode, oid, stage) = (facts.next()?, facts.next()?, facts.next()?);
        Some(IndexEntry {
            path: path.to_string(),
            mode: mode.to_string(),
            oid: oid.to_string(),
            stage: stage.parse().ok()?,
        })
    };
    bytes.split(|b| *b == 0).filter_map(entry).collect()
}

/// `update-index -z --index-info`: each path first goes, then comes back as listed.
fn index_info<'a>(
    paths: impl Iterator<Item = &'a str>,
    entries: impl Iterator<Item = &'a IndexEntry>,
    hex: usize,
) -> Vec<u8> {
    let mut out = String::new();
    for path in paths {
        out.push_str(&format!("0 {}\t{path}\0", "0".repeat(hex)));
    }
    for e in entries {
        out.push_str(&format!("{} {} {}\t{}\0", e.mode, e.oid, e.stage, e.path));
    }
    out.into_bytes()
}

impl Git {
    /// A command that takes `paths` on stdin.
    fn with_paths(&self, dir: &Path, args: &[&str], paths: &[String], run: &WriteRun<'_>) -> Result<(), GitError> {
        self.run_with_paths(dir, args, paths, run).map(drop)
    }

    /// [`Git::with_paths`] with what git said.
    fn run_with_paths(
        &self,
        dir: &Path,
        args: &[&str],
        paths: &[String],
        run: &WriteRun<'_>,
    ) -> Result<RunOut, GitError> {
        check_paths(paths)?;
        let args: Vec<&str> =
            ["--literal-pathspecs"].into_iter().chain(args.iter().copied()).chain(FROM_STDIN).collect();
        self.write_locked(dir, &args, Some(&nul_list(paths)), run)
    }

    /// Stages files (a deleted one as deleted). A file `add` left out because its path is too long
    /// for Windows is the failure `longPath` (git only warns of it): the user allows long paths, and
    /// stages again.
    pub fn stage(&self, dir: &Path, paths: &[String], run: &WriteRun<'_>) -> Result<(), GitError> {
        let out = self.run_with_paths(dir, &["add", "-A"], paths, run)?;
        if !self.long_paths(dir) && left_out(&out.stderr, paths) {
            return Err(out.refusal());
        }
        self.stage_clashing(dir, paths, run)
    }

    /// A repository made where case counts can track names that differ only in case (`README.md`
    /// and `readme.md`), and a folder that ignores case holds one file for both. Git that ignores
    /// case too (`core.ignorecase`) takes such a name for the other one and stages nothing, with
    /// exit 0: each of `paths` among them takes what the file holds, by its own name.
    fn stage_clashing(&self, dir: &Path, paths: &[String], run: &WriteRun<'_>) -> Result<(), GitError> {
        if self.checkout(dir)?.config.bool("core.ignorecase") != Some(true) {
            return Ok(());
        }
        let args = ["ls-files", "--stage", "-z"];
        let all = entries(&self.execute(self.read_spec(dir, &args).limit(LONG_READ_TIMEOUT))?.ok()?.stdout);
        let mut names: HashMap<String, usize> = HashMap::new();
        for e in all.iter().filter(|e| e.stage == 0) {
            *names.entry(e.path.to_lowercase()).or_default() += 1;
        }
        let asked: HashSet<&str> = paths.iter().map(String::as_str).collect();
        let there: Vec<&IndexEntry> = all
            .iter()
            .filter(|e| e.stage == 0 && names.get(&e.path.to_lowercase()).is_some_and(|n| *n > 1))
            // A file's content: a link or a submodule is no file to hash.
            .filter(|e| matches!(e.mode.as_str(), "100644" | "100755"))
            .filter(|e| asked.contains(e.path.as_str()) && dir.join(native_path(&e.path)).is_file())
            .collect();
        if there.is_empty() {
            return Ok(());
        }
        // One path per line: a name of the repository has no line break.
        let list: String = there.iter().map(|e| format!("{}\n", e.path)).collect();
        let out = self.write(dir, &["hash-object", "-w", "--stdin-paths"], Some(list.as_bytes()), run)?;
        let text = out.text();
        let oids: Vec<&str> = text.lines().collect();
        if oids.len() != there.len() || !oids.iter().all(|o| is_commit_id(o)) {
            return Err(GitError::Parse { command: "hash-object".into(), detail: "expected an id per file".into() });
        }
        let change: Vec<(String, Option<IndexEntry>)> = there
            .into_iter()
            .zip(oids)
            .map(|(e, oid)| (e.path.clone(), Some(IndexEntry { oid: oid.to_string(), ..e.clone() })))
            .collect();
        self.put_index(dir, &change, run)
    }

    /// Stages the removal of files whose names are folders now (`add` would take what is in the
    /// folders).
    pub fn stage_removed(&self, dir: &Path, paths: &[String], run: &WriteRun<'_>) -> Result<(), GitError> {
        check_paths(paths)?;
        let args = ["update-index", "--force-remove", "-z", "--stdin"];
        self.write_locked(dir, &args, Some(&nul_list(paths)), run).map(drop)
    }

    /// Unstages files: the index takes HEAD's version back, or forgets them before the first
    /// commit. The work tree is never touched.
    pub fn unstage(&self, dir: &Path, paths: &[String], run: &WriteRun<'_>) -> Result<(), GitError> {
        match self.born(dir)? {
            true => self.with_paths(dir, &["restore", "--staged"], paths, run),
            false => self.forget(dir, paths, run),
        }
    }

    /// The index forgets files; they stay on the disk.
    pub fn forget(&self, dir: &Path, paths: &[String], run: &WriteRun<'_>) -> Result<(), GitError> {
        self.with_paths(dir, &["rm", "--cached", "-r", "-q", "--ignore-unmatch"], paths, run)
    }

    /// Files take the index's version. What they held is gone: the caller kept it.
    pub fn restore_files(&self, dir: &Path, paths: &[String], run: &WriteRun<'_>) -> Result<(), GitError> {
        self.with_paths(dir, &["restore", "--worktree"], paths, run)
    }

    /// Index and files take HEAD's version. What they held is gone: the caller kept it.
    pub fn restore_both(&self, dir: &Path, paths: &[String], run: &WriteRun<'_>) -> Result<(), GitError> {
        self.with_paths(dir, &["restore", "--source=HEAD", "--staged", "--worktree"], paths, run)
    }

    /// A file takes a commit's version; the index keeps its own.
    pub fn restore_from(&self, dir: &Path, commit: &str, path: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        if !is_commit_id(commit) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        let source = format!("--source={commit}");
        self.with_paths(dir, &["restore", &source, "--worktree"], &[path.to_string()], run)
    }

    /// Marks an untracked file as one to come, so that git compares it.
    pub fn intend_to_add(&self, dir: &Path, path: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        self.with_paths(dir, &["add", "-N"], &[path.to_string()], run)
    }

    /// The index's entries of `paths`.
    pub fn index_entries(&self, dir: &Path, paths: &[String]) -> Result<Vec<IndexEntry>, GitError> {
        if paths.is_empty() {
            return Ok(Vec::new());
        }
        check_paths(paths)?;
        let named = paths.len() <= NAMED_PATHS && paths.iter().map(|p| p.len() + 1).sum::<usize>() <= NAMED_BYTES;
        let mut args = vec!["--literal-pathspecs", "ls-files", "--stage", "-z", "--"];
        if named {
            args.extend(paths.iter().map(String::as_str));
        }
        let out = self.execute(self.read_spec(dir, &args).limit(LONG_READ_TIMEOUT))?.ok()?.stdout;
        let asked: HashSet<&str> = paths.iter().map(String::as_str).collect();
        let mut found = entries(&out);
        found.retain(|e| asked.contains(e.path.as_str()));
        Ok(found)
    }

    /// The index holds exactly `entries` of `paths` afterwards.
    pub fn put_index_entries(
        &self,
        dir: &Path,
        paths: &[String],
        entries: &[IndexEntry],
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        if paths.is_empty() {
            return Ok(());
        }
        check_paths(paths)?;
        let plain = |e: &IndexEntry| {
            is_commit_id(&e.oid) && e.stage < 4 && e.mode.bytes().all(|b| b.is_ascii_digit()) && paths.contains(&e.path)
        };
        if !entries.iter().all(plain) {
            return Err(GitError::Invalid("not entries of these files".into()));
        }
        let input = index_info(paths.iter().map(String::as_str), entries.iter(), self.hex(dir)?);
        self.write_locked(dir, &["update-index", "-z", "--index-info"], Some(&input), run)?;
        self.refresh_index(dir, run)
    }

    /// What the index holds, as a tree; `None` while it holds a conflict.
    pub fn index_tree(&self, dir: &Path, run: &WriteRun<'_>) -> Result<Option<String>, GitError> {
        let out = locks::retry(run.cancel, || {
            let out = self.act(dir, &["write-tree"], None, run)?;
            let refused = out.refusal();
            if !out.success() && locks::is_locked(&refused) { Err(refused) } else { Ok(out) }
        })?;
        Ok(out.success().then(|| out.text()).filter(|id| is_commit_id(id)))
    }

    /// The index holds exactly what `tree` (or a commit) does.
    pub fn index_is(&self, dir: &Path, tree: &str) -> Result<bool, GitError> {
        Ok(self.index_differences(dir, tree)?.is_empty())
    }

    /// Where the index differs from a tree (or a commit); a conflict counts.
    pub(crate) fn index_differences(&self, dir: &Path, tree: &str) -> Result<Vec<Difference>, GitError> {
        if !is_commit_id(tree) {
            return Err(GitError::Invalid("not a tree".into()));
        }
        let args = [
            "diff-index",
            "--cached",
            "--raw",
            "-z",
            "--no-renames",
            "--full-index",
            "--ita-invisible-in-index",
            "--ignore-submodules=none",
            tree,
            "--",
        ];
        let out = self.execute(self.read_spec(dir, &args).limit(LONG_READ_TIMEOUT))?.ok()?.stdout;
        let mut fields = out.split(|b| *b == 0).map(|f| String::from_utf8_lossy(f).into_owned());
        let mut found: Vec<Difference> = Vec::new();
        // `:<old mode> <new mode> <old id> <new id> <letter>`, then the path.
        while let (Some(facts), Some(path)) = (fields.next(), fields.next()) {
            let Some(facts) = facts.strip_prefix(':') else { continue };
            let facts: Vec<&str> = facts.split(' ').collect();
            let [old_mode, new_mode, old, new, _] = facts.as_slice() else { continue };
            let entry = |mode: &str, oid: &str| {
                let there = mode.bytes().any(|b| b != b'0');
                let (path, mode, oid) = (path.clone(), mode.to_string(), oid.to_string());
                there.then_some(IndexEntry { path, mode, oid, stage: 0 })
            };
            if found.last().is_none_or(|last| last.path != path) {
                found.push(Difference { tree: entry(old_mode, old), index: entry(new_mode, new), path });
            }
        }
        Ok(found)
    }

    /// The index holds what `tree` does afterwards; entries that are the same stay as they are.
    pub fn put_index_tree(&self, dir: &Path, tree: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        let change: Vec<_> = self.index_differences(dir, tree)?.into_iter().map(|d| (d.path, d.tree)).collect();
        self.put_index(dir, &change, run)
    }

    /// Entries the index takes; `None` where it forgets the path.
    pub(crate) fn put_index(
        &self,
        dir: &Path,
        change: &[(String, Option<IndexEntry>)],
        run: &WriteRun<'_>,
    ) -> Result<(), GitError> {
        if change.is_empty() {
            return Ok(());
        }
        let paths = change.iter().map(|(path, _)| path.as_str());
        let input = index_info(paths, change.iter().filter_map(|(_, e)| e.as_ref()), self.hex(dir)?);
        self.write_locked(dir, &["update-index", "-z", "--index-info"], Some(&input), run)?;
        self.refresh_index(dir, run)
    }

    /// Looks again at files the index has no times of. That some of them differ is no failure.
    pub(crate) fn refresh_index(&self, dir: &Path, run: &WriteRun<'_>) -> Result<(), GitError> {
        self.act(dir, &["update-index", "-q", "--ignore-submodules", "--refresh"], None, run).map(drop)
    }

    /// The digits of an object id here.
    pub(crate) fn hex(&self, dir: &Path) -> Result<usize, GitError> {
        let checkout = self.checkout(dir)?;
        let sha256 = checkout.config.get("extensions.objectformat").is_some_and(|f| f.eq_ignore_ascii_case("sha256"));
        Ok(if sha256 { 64 } else { 40 })
    }

    /// The files git does not know in an untracked folder, each by its path (a repository inside
    /// is left out).
    pub fn untracked_in(&self, dir: &Path, folder: &str) -> Result<Vec<String>, GitError> {
        let folder = folder.trim_end_matches('/');
        check_paths(&[folder.to_string()])?;
        let spec = format!("{folder}/");
        let args = ["--literal-pathspecs", "ls-files", "-z", "--others", "--exclude-standard", "--", &spec];
        let out = self.execute(self.read_spec(dir, &args).limit(LONG_READ_TIMEOUT))?.ok()?.stdout;
        let found = out.split(|b| *b == 0).filter(|p| !p.is_empty() && !p.ends_with(b"/"));
        Ok(found.map(|p| String::from_utf8_lossy(p).into_owned()).collect())
    }

    /// Whether a commit holds `path`.
    pub fn in_tree(&self, dir: &Path, rev: &str, path: &str) -> Result<bool, GitError> {
        if !plain_path(path) || !crate::checks::plain_rev(rev) {
            return Err(GitError::Invalid("not a file of a commit".into()));
        }
        let object = format!("{rev}:{path}");
        let out = self.run(dir, &["cat-file", "-e", "--end-of-options", &object], Kind::Read)?;
        Ok(out.success())
    }

    /// Which of `paths` a commit holds, in one read however many they are.
    pub fn in_tree_all(&self, dir: &Path, commit: &str, paths: &[String]) -> Result<HashSet<String>, GitError> {
        if paths.is_empty() {
            return Ok(HashSet::new());
        }
        if !is_commit_id(commit) {
            return Err(GitError::Invalid("not a commit id".into()));
        }
        check_paths(paths)?;
        // One name per line: a path has no line break.
        let names: String = paths.iter().map(|p| format!("{commit}:{p}\n")).collect();
        let spec = self
            .read_spec(dir, &["cat-file", "--batch-check=%(objecttype)"])
            .stdin(names.into_bytes())
            .limit(LONG_READ_TIMEOUT);
        let out = self.execute(spec)?.ok()?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let answers: Vec<&str> = text.lines().collect();
        if answers.len() != paths.len() {
            return Err(GitError::Parse { command: "cat-file".into(), detail: "expected a line per file".into() });
        }
        Ok(paths.iter().zip(answers).filter(|(_, a)| !a.ends_with(" missing")).map(|(p, _)| p.clone()).collect())
    }

    /// HEAD names a commit.
    pub(crate) fn born(&self, dir: &Path) -> Result<bool, GitError> {
        Ok(self.run(dir, &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], Kind::Read)?.success())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::testing::{commit_all, conflict, git, git_ok, git_try, go, head, init_repo};

    fn code(git: &Git, repo: &Path, path: &str) -> Option<String> {
        git.status(repo).unwrap().changed.into_iter().find(|c| c.path == path).map(|c| c.code)
    }

    #[test]
    fn what_a_commit_holds_is_one_read_for_any_number_of_files() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("a b missing"), "x\n").unwrap();
        commit_all(&git, &repo, "odd name");
        let at = head(&git, &repo);
        let mut paths: Vec<String> = ["README.md", "src", "src/lib.rs", "nope.txt", "a b missing", "src/nope"]
            .into_iter()
            .map(String::from)
            .collect();
        paths.extend((0..2000).map(|n| format!("many/{n}.txt")));
        let held = git.in_tree_all(&repo, &at, &paths).unwrap();
        let mut held: Vec<&str> = held.iter().map(String::as_str).collect();
        held.sort_unstable();
        assert_eq!(held, ["README.md", "a b missing", "src", "src/lib.rs"]);
        assert!(git.in_tree_all(&repo, &at, &[]).unwrap().is_empty());
        assert!(git.in_tree_all(&repo, "HEAD", &paths).is_err(), "an id only");
        assert!(git.in_tree_all(&repo, &at, &["../x".to_string()]).is_err());
    }

    #[test]
    fn stage_and_unstage_touch_only_what_was_asked() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("src").join("lib.rs"), "pub fn g() {}\n").unwrap();
        std::fs::write(repo.join("new [file].txt"), "n\n").unwrap();
        std::fs::remove_file(repo.join("README.md")).unwrap();
        git.stage(&repo, &["new [file].txt".into(), "README.md".into()], &go().run()).unwrap();
        assert_eq!(code(&git, &repo, "new [file].txt").as_deref(), Some("A."), "a name is no pattern");
        assert_eq!(code(&git, &repo, "README.md").as_deref(), Some("D."), "a deleted file stages as deleted");
        assert_eq!(code(&git, &repo, "src/lib.rs").as_deref(), Some(".M"));

        git.unstage(&repo, &["README.md".into()], &go().run()).unwrap();
        assert_eq!(code(&git, &repo, "README.md").as_deref(), Some(".D"));
        assert!(!repo.join("README.md").exists(), "unstaging never touches the work tree");
        for bad in [&[][..], &["../outside".to_string()], &["C:/x".to_string()]] {
            assert_eq!(git.stage(&repo, bad, &go().run()).unwrap_err().code(), "invalid");
            assert_eq!(git.unstage(&repo, bad, &go().run()).unwrap_err().code(), "invalid");
        }
        let gone = git.stage(&repo, &["nowhere.txt".into()], &go().run()).unwrap_err();
        assert_eq!(gone.code(), "gone", "{gone}");
    }

    #[test]
    fn unstage_works_before_the_first_commit() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("fresh");
        std::fs::create_dir_all(&repo).unwrap();
        git_ok(&git, &repo, &["init", "-q", "-b", "main"]);
        std::fs::write(repo.join("a.txt"), "a\n").unwrap();
        git.stage(&repo, &["a.txt".into()], &go().run()).unwrap();
        git.unstage(&repo, &["a.txt".into()], &go().run()).unwrap();
        assert_eq!(git.status(&repo).unwrap().untracked, ["a.txt"]);
        assert!(repo.join("a.txt").is_file());
    }

    #[test]
    fn thousands_of_names_fit_into_one_run() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let names: Vec<String> = (0..1500).map(|n| format!("many/a-rather-long-name-of-a-file-{n:05}.txt")).collect();
        std::fs::create_dir_all(repo.join("many")).unwrap();
        for n in &names {
            std::fs::write(repo.join(n), n).unwrap();
        }
        git.stage(&repo, &names, &go().run()).unwrap();
        let entries = git.index_entries(&repo, &names).unwrap();
        assert_eq!(entries.len(), names.len());
        git.unstage(&repo, &names, &go().run()).unwrap();
        assert!(git.index_entries(&repo, &names).unwrap().is_empty());
        git.put_index_entries(&repo, &names, &entries, &go().run()).unwrap();
        assert_eq!(git.index_entries(&repo, &names).unwrap(), entries);
    }

    #[test]
    fn entries_come_back_as_they_were_also_those_of_a_conflict() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = conflict(&git, &tmp.path().join("repo"));
        assert!(!git_try(&git, &repo, &["merge", "side"]));
        let path = ["f.txt".to_string()];
        let before = git.index_entries(&repo, &path).unwrap();
        assert_eq!(before.iter().map(|e| e.stage).collect::<Vec<_>>(), [1, 2, 3]);
        assert_eq!(git.index_tree(&repo, &go().run()).unwrap(), None, "a conflict has no tree");
        git_ok(&git, &repo, &["add", "f.txt"]);
        git.put_index_entries(&repo, &path, &before, &go().run()).unwrap();
        assert_eq!(git.index_entries(&repo, &path).unwrap(), before);
        // A path that was not there goes.
        git.put_index_entries(&repo, &path, &[], &go().run()).unwrap();
        assert!(git.index_entries(&repo, &path).unwrap().is_empty());
        let other = IndexEntry { path: "README.md".into(), ..before[0].clone() };
        assert!(git.put_index_entries(&repo, &path, &[other], &go().run()).is_err());
    }

    #[test]
    fn the_index_takes_a_tree_back_and_nothing_else_moves() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("src/lib.rs"), "staged\n").unwrap();
        std::fs::write(repo.join("added.txt"), "added\n").unwrap();
        git_ok(&git, &repo, &["add", "-A"]);
        git_ok(&git, &repo, &["rm", "-q", "--cached", "README.md"]);
        std::fs::write(repo.join("src/lib.rs"), "work\n").unwrap();
        let tree = git.index_tree(&repo, &go().run()).unwrap().unwrap();
        assert!(git.index_is(&repo, &tree).unwrap() && !git.index_is(&repo, &head(&git, &repo)).unwrap());
        git_ok(&git, &repo, &["reset", "-q"]);
        assert!(!git.index_is(&repo, &tree).unwrap() && git.index_is(&repo, &head(&git, &repo)).unwrap());
        git.put_index_tree(&repo, &tree, &go().run()).unwrap();
        assert!(git.index_is(&repo, &tree).unwrap());
        assert_eq!(code(&git, &repo, "src/lib.rs").as_deref(), Some("MM"));
        assert_eq!(code(&git, &repo, "README.md").as_deref(), Some("D."));
        assert_eq!(std::fs::read_to_string(repo.join("src/lib.rs")).unwrap(), "work\n");
        assert!(git.index_is(&repo, "HEAD").is_err(), "an id only");
    }

    #[test]
    fn what_is_in_an_untracked_folder_and_in_a_commit() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::create_dir_all(repo.join("new/deep")).unwrap();
        std::fs::write(repo.join("new/a.txt"), "a").unwrap();
        std::fs::write(repo.join("new/deep/b.txt"), "b").unwrap();
        std::fs::write(repo.join("new/x.local"), "ignored").unwrap();
        init_repo(&git, &repo.join("new/inner"));
        let mut found = git.untracked_in(&repo, "new/").unwrap();
        found.sort();
        assert_eq!(found, ["new/a.txt", "new/deep/b.txt"]);
        assert!(git.untracked_in(&repo, "../x").is_err());
        assert!(git.in_tree(&repo, "HEAD", "src/lib.rs").unwrap());
        assert!(!git.in_tree(&repo, "HEAD", "new/a.txt").unwrap());
        assert!(git.in_tree(&repo, "-x", "a").is_err());
    }

    #[test]
    fn files_take_the_indexs_heads_or_a_commits_version() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let first = head(&git, &repo);
        let file = repo.join("src").join("lib.rs");
        std::fs::write(&file, "second\n").unwrap();
        commit_all(&git, &repo, "second");
        std::fs::write(&file, "staged\n").unwrap();
        git_ok(&git, &repo, &["add", "-A"]);
        std::fs::write(&file, "work\n").unwrap();
        let path = ["src/lib.rs".to_string()];
        let read = || std::fs::read_to_string(&file).unwrap();
        git.restore_files(&repo, &path, &go().run()).unwrap();
        assert_eq!((read().as_str(), code(&git, &repo, &path[0]).as_deref()), ("staged\n", Some("M.")));
        git.restore_both(&repo, &path, &go().run()).unwrap();
        assert_eq!((read().as_str(), code(&git, &repo, &path[0])), ("second\n", None));
        git.restore_from(&repo, &first, &path[0], &go().run()).unwrap();
        assert_eq!((read().as_str(), code(&git, &repo, &path[0]).as_deref()), ("pub fn f() {}\n", Some(".M")));
        assert!(git.restore_from(&repo, "HEAD", &path[0], &go().run()).is_err());
    }

    #[test]
    fn a_held_index_is_waited_for_and_then_said() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join("x.txt"), "x\n").unwrap();
        let lock = repo.join(".git").join("index.lock");
        std::fs::write(&lock, "").unwrap();
        let path = ["x.txt".to_string()];
        let err = git.stage(&repo, &path, &go().run()).unwrap_err();
        assert!(locks::is_locked(&err), "{err}");
        // Gone in time, nobody sees it.
        let held = lock.clone();
        let freed = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(300));
            std::fs::remove_file(held).unwrap();
        });
        git.stage(&repo, &path, &go().run()).unwrap();
        freed.join().unwrap();
        assert_eq!(code(&git, &repo, "x.txt").as_deref(), Some("A."));
    }

    #[test]
    fn only_gits_own_words_of_a_path_it_left_out_fail_a_stage() {
        let tracked = "deep/folder/f.txt: Filename too long";
        let folder = "warning: could not open directory 'deep/folder/': Filename too long";
        let cases: &[(&str, &[&str], bool)] = &[
            (tracked, &["deep/folder/f.txt"], true),
            ("deep/folder/f.txt: Filename too long\r", &["deep/"], true),
            (folder, &["deep"], true),
            (folder, &["deep/folder"], true),
            (folder, &["deep/folder/new/u.txt"], true),
            ("Filename too long.txt: Filename too long", &["Filename too long.txt"], true),
            // Of other files: a hook's own git says the same.
            (tracked, &["short.txt"], false),
            (tracked, &["deep/folder/f"], false),
            (folder, &["deeper.txt", "dee", "deep/folder2/x.txt"], false),
            ("warning: unable to access 'deep/.gitignore': Filename too long", &["deep"], false),
            ("echo deep/folder/f.txt: Filename too long!", &["deep"], false),
            // A name that holds the words.
            (
                concat!(
                    "warning: in the working copy of 'Filename too long.txt', ",
                    "LF will be replaced by CRLF the next time Git touches it"
                ),
                &["Filename too long.txt"],
                false,
            ),
        ];
        for (said, paths, expected) in cases {
            let paths: Vec<String> = paths.iter().map(|p| (*p).to_string()).collect();
            assert_eq!(left_out(said, &paths), *expected, "{said} of {paths:?}");
        }
    }

    #[test]
    fn a_file_whose_name_holds_the_words_of_a_long_path_stages() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        // Git for Windows' own default: it warns of the line ends it will change, by the name.
        git_ok(&git, &repo, &["config", "core.autocrlf", "true"]);
        let name = "Filename too long.txt".to_string();
        std::fs::write(repo.join(&name), "one\n").unwrap();
        git.stage(&repo, std::slice::from_ref(&name), &go().run()).unwrap();
        assert_eq!(code(&git, &repo, &name).as_deref(), Some("A."));
    }

    /// A repository with a file whose path is over 260 characters in its last commit: the file,
    /// and the folders to it.
    #[cfg(windows)]
    fn deep_repo(git: &Git, repo: &Path) -> (String, Vec<String>) {
        init_repo(git, repo);
        git_ok(git, repo, &["config", "core.fscache", "true"]);
        let deep: Vec<String> = (1..=12).map(|n| format!("a-very-long-folder-name-number-{n}")).collect();
        let file = format!("{}/f.txt", deep.join("/"));
        std::fs::create_dir_all(repo.join(deep.join("/"))).unwrap();
        std::fs::write(repo.join(&file), "one\n").unwrap();
        git_ok(git, repo, &["-c", "core.longpaths=true", "add", "-A"]);
        git_ok(git, repo, &["-c", "core.longpaths=true", "commit", "-q", "-m", "deep"]);
        (file, deep)
    }

    /// Git for Windows' file system cache takes a path over 260 characters for a missing file
    /// unless long paths are on: it would show as deleted, and staging it would delete it.
    #[cfg(windows)]
    #[test]
    fn a_path_too_long_for_windows_is_never_taken_for_a_deleted_one() {
        use crate::FailureCode;
        use crate::run::FolderRules;
        use crate::status::Group;
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("repo");
        let (file, _) = deep_repo(&git, &repo);
        let changes = |git: &Git| -> Vec<(String, char, Group)> {
            git.status_read(&repo, false).unwrap().changes.into_iter().map(|c| (c.path, c.letter, c.group)).collect()
        };
        let tracked =
            |git: &Git| !git_ok(git, &repo, &["-c", "core.longpaths=true", "ls-files", "--", &file]).is_empty();
        assert_eq!(changes(&git), [], "it is there and unchanged");
        // Changed: seen as changed, and too long to stage until long paths are allowed.
        std::fs::write(repo.join(&file), "two\n").unwrap();
        assert_eq!(changes(&git), [(file.clone(), 'M', Group::Unstaged)]);
        let refused = git.stage(&repo, std::slice::from_ref(&file), &go().run()).unwrap_err();
        assert_eq!(refused.cause(), Some(FailureCode::LongPath), "{refused}");
        assert!(tracked(&git), "staging it did not delete it");
        assert_eq!(changes(&git), [(file.clone(), 'M', Group::Unstaged)]);
        let common = git.checkout(&repo).unwrap().roots.common_dir.clone();
        git.set_folder_rules(FolderRules { long_paths: vec![common], ..FolderRules::default() });
        git.checkout(&repo).unwrap();
        git.stage(&repo, std::slice::from_ref(&file), &go().run()).unwrap();
        assert_eq!(changes(&git), [(file.clone(), 'M', Group::Staged)]);
    }

    /// What `add` leaves out of a folder is the failure too; a file beside such a path stages.
    #[cfg(windows)]
    #[test]
    fn a_folder_that_holds_a_path_too_long_for_windows_is_not_staged_in_part() {
        use crate::FailureCode;
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path().join("repo");
        let (_, deep) = deep_repo(&git, &repo);
        let new = repo.join(deep.join("/")).join("new");
        std::fs::create_dir_all(&new).unwrap();
        std::fs::write(new.join("u.txt"), "u\n").unwrap();
        std::fs::write(repo.join("README.md"), "# changed\n").unwrap();
        git.stage(&repo, &["README.md".to_string()], &go().run()).unwrap();
        assert_eq!(code(&git, &repo, "README.md").as_deref(), Some("M."));
        // A folder is named without its `/`, as the Changes list has it.
        let refused = git.stage(&repo, &deep[..1], &go().run()).unwrap_err();
        assert_eq!(refused.cause(), Some(FailureCode::LongPath), "{refused}");
    }
}
