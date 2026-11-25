//! Submodules: the work in them that is not committed there, and those that stayed behind
//! (docs/design/redesign/git.md 2.9, 6.5) because the repository's last move changed the commit
//! it records for them.
//!
//! A read of a repository never lets git look into its submodules (`--ignore-submodules=dirty`):
//! git would start itself there with the settings of a repository nobody checked, and run the
//! filters those name. Each submodule is asked as the checkout it is.

use std::collections::HashMap;
use std::path::Path;

use crate::checkout::{Checkout, Probe};
use crate::checks::is_commit_id;
use crate::discover;
use crate::invocation::Kind;
use crate::porcelain;
use crate::run::{Git, GitError, LONG_READ_TIMEOUT};
use crate::{native_path, same_folder};

/// Submodules of a repository that are asked, and how deep.
const MAX_SUBMODULES: usize = 100;
const MAX_DEPTH: usize = 4;

/// What a submodule's checkout holds.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SubmoduleWork {
    /// The commit it is at.
    pub head: Option<String>,
    /// Tracked changes, or work in its own submodules.
    pub modified: bool,
    pub untracked: bool,
}

impl SubmoduleWork {
    /// Something in it is not committed there.
    pub fn any(&self) -> bool {
        self.modified || self.untracked
    }
}

/// The submodules a repository has.
type List = fn(&Git, &Path) -> Result<Vec<String>, GitError>;

/// `ls-files --stage -z`: the paths of the commits an index records.
fn recorded_in_index(bytes: &[u8]) -> Vec<String> {
    bytes
        .split(|b| *b == 0)
        .filter(|entry| entry.starts_with(b"160000 "))
        .filter_map(|entry| String::from_utf8_lossy(entry).split_once('\t').map(|(_, path)| path.to_string()))
        .collect()
}

/// `ls-tree -z`: the commits a tree records for submodules, by path.
fn recorded(bytes: &[u8]) -> HashMap<String, String> {
    bytes
        .split(|b| *b == 0)
        .filter_map(|entry| {
            let text = String::from_utf8_lossy(entry);
            let (facts, path) = text.split_once('\t')?;
            let mut facts = facts.split(' ');
            let (mode, _, id) = (facts.next()?, facts.next()?, facts.next()?);
            (mode == "160000").then(|| (path.to_string(), id.to_string()))
        })
        .collect()
}

impl Git {
    /// The submodules `.gitmodules` lists that have a checkout of their own.
    pub fn submodules(&self, top: &Path) -> Vec<String> {
        let mut paths = discover::submodule_paths(top);
        paths.retain(|p| discover::has_git(&top.join(native_path(p))));
        paths.truncate(MAX_SUBMODULES);
        paths
    }

    /// Every path the index records a commit for, also one `.gitmodules` does not list.
    fn gitlinks(&self, top: &Path) -> Result<Vec<String>, GitError> {
        let spec = self.read_spec(top, &["ls-files", "--stage", "-z"]).limit(LONG_READ_TIMEOUT);
        let mut paths: Vec<String> = recorded_in_index(&self.execute(spec)?.ok()?.stdout);
        paths.dedup();
        Ok(paths)
    }

    /// The index records a commit for `path`.
    pub(crate) fn is_gitlink(&self, top: &Path, path: &str) -> Result<bool, GitError> {
        let out = self.read(top, &["--literal-pathspecs", "ls-files", "--stage", "-z", "--", path])?;
        Ok(recorded_in_index(&out).iter().any(|p| p == path))
    }

    /// What the submodule at `path` holds; `None` when there is no checkout of its own. Never
    /// through a link that leads out of `top`.
    pub fn submodule_work(&self, top: &Path, path: &str) -> Result<Option<SubmoduleWork>, GitError> {
        self.work_at(top, path, 0, |git, top| Ok(git.submodules(top)))
    }

    /// The submodules of `top` with work in them that is not committed there, whatever lists
    /// them: what goes with the folder when it is removed.
    pub fn submodules_with_work(&self, top: &Path) -> Result<Vec<String>, GitError> {
        let mut out = Vec::new();
        for path in self.gitlinks(top)? {
            if self.work_at(top, &path, 0, Git::gitlinks)?.is_some_and(|w| w.any()) {
                out.push(path);
            }
        }
        Ok(out)
    }

    fn work_at(&self, top: &Path, path: &str, depth: usize, list: List) -> Result<Option<SubmoduleWork>, GitError> {
        let dir = top.join(native_path(path));
        if !discover::has_git(&dir) {
            return Ok(None);
        }
        if !crate::path_within(&std::fs::canonicalize(&dir)?, &std::fs::canonicalize(top)?) {
            return Err(GitError::Invalid("the submodule is outside the repository".into()));
        }
        let checkout = self.checkout(&dir)?;
        if !same_folder(&checkout.roots.top_level, &dir) {
            return Err(GitError::Invalid("the submodule's files are in another folder".into()));
        }
        let args =
            ["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=normal", "--ignore-submodules=dirty"];
        let out = self.execute(self.read_spec(&dir, &args).limit(LONG_READ_TIMEOUT))?.ok()?.stdout;
        let status =
            porcelain::status_v2(&out).map_err(|detail| GitError::Parse { command: "status".into(), detail })?;
        let mut work = SubmoduleWork {
            head: porcelain::branch_header(&out).oid,
            modified: !status.changed.is_empty(),
            untracked: !status.untracked.is_empty(),
        };
        if !work.modified && depth < MAX_DEPTH {
            for inner in list(self, &dir)? {
                work.modified |= self.work_at(&dir, &inner, depth + 1, list)?.is_some_and(|w| w.any());
            }
        }
        Ok(Some(work))
    }

    /// Of `paths` (submodules at another commit than the recorded one), those the last move of
    /// HEAD left behind. Work inside a submodule, or a branch checked out there, is the user's
    /// own and is not "behind".
    pub fn submodules_behind(&self, checkout: &Checkout, paths: &[String]) -> Result<Vec<String>, GitError> {
        if paths.is_empty() {
            return Ok(Vec::new());
        }
        let top = &checkout.roots.top_level;
        let mut args = vec!["--literal-pathspecs", "ls-tree", "-z", "HEAD@{1}", "--"];
        args.extend(paths.iter().map(String::as_str));
        let out = self.run(top, &args, Kind::Read)?;
        if !out.success() {
            // HEAD never moved, or its past is gone.
            return Ok(Vec::new());
        }
        let before = recorded(&out.stdout);
        let mut behind = Vec::new();
        for path in paths {
            let Some(was) = before.get(path) else { continue };
            let Probe::Checkout(sub) = self.probe(&top.join(native_path(path)))? else { continue };
            let head = std::fs::read_to_string(sub.roots.git_dir.join("HEAD")).unwrap_or_default();
            if is_commit_id(head.trim()) && head.trim() == was {
                behind.push(path.clone());
            }
        }
        Ok(behind)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::status::{Group, mark_submodules};
    use crate::testing::{commit_all, git, git_ok, head, init_repo};

    /// A repository with `lib` as a submodule and, inside that, `deep`.
    fn with_submodules(git: &Git, tmp: &Path) -> std::path::PathBuf {
        let deep = init_repo(git, &tmp.join("deep"));
        let lib = init_repo(git, &tmp.join("lib"));
        let add = ["-c", "protocol.file.allow=always", "submodule", "add", "-q"];
        git_ok(git, &lib, &[&add[..], &[&deep.display().to_string(), "deep"]].concat());
        commit_all(git, &lib, "deep");
        let repo = init_repo(git, &tmp.join("repo"));
        git_ok(git, &repo, &[&add[..], &[&lib.display().to_string(), "vendor/lib"]].concat());
        commit_all(git, &repo, "submodule");
        git_ok(git, &repo, &["-c", "protocol.file.allow=always", "submodule", "update", "-q", "--init", "--recursive"]);
        repo
    }

    #[test]
    fn a_submodules_own_work_is_told_and_listed_with_its_superprojects() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = with_submodules(&git, tmp.path());
        let sub = repo.join("vendor").join("lib");
        let at = head(&git, &sub);
        let work = |git: &Git| git.submodule_work(&repo, "vendor/lib").unwrap().unwrap();
        assert_eq!(git.submodules(&repo), ["vendor/lib"]);
        assert_eq!(work(&git), SubmoduleWork { head: Some(at.clone()), modified: false, untracked: false });
        assert!(git.submodules_with_work(&repo).unwrap().is_empty());

        std::fs::write(sub.join("new.txt"), "x\n").unwrap();
        assert!(work(&git).untracked && !work(&git).modified);
        std::fs::remove_file(sub.join("new.txt")).unwrap();
        // In the submodule of the submodule.
        std::fs::write(sub.join("deep").join("README.md"), "# changed\n").unwrap();
        assert!(work(&git).modified);
        assert_eq!(git.submodules_with_work(&repo).unwrap(), ["vendor/lib"]);
        // Git says nothing of it in the superproject: the change list does.
        let read = git.status_read(&repo, false, None).unwrap();
        assert!(read.changes.is_empty(), "{read:?}");
        let mut changes = read.changes;
        mark_submodules(&mut changes, vec![("vendor/lib".into(), work(&git))]);
        assert_eq!((changes.len(), changes[0].group, changes[0].letter), (1, Group::Unstaged, 'M'));
        let state = changes[0].submodule.clone().unwrap();
        assert_eq!((state.from.as_ref(), state.to.as_ref(), state.dirty), (Some(&at), Some(&at), true));
        // At another commit: one entry, with where it is now.
        std::fs::write(sub.join("a.txt"), "a\n").unwrap();
        commit_all(&git, &sub, "moved on");
        let mut changes = git.status_read(&repo, false, None).unwrap().changes;
        mark_submodules(&mut changes, vec![("vendor/lib".into(), work(&git))]);
        assert_eq!(changes.len(), 1);
        let state = changes[0].submodule.clone().unwrap();
        assert_eq!((state.from.as_ref(), state.to), (Some(&at), Some(head(&git, &sub))));

        // Not checked out, and no submodule at all.
        std::fs::remove_file(sub.join(".git")).unwrap();
        assert_eq!(git.submodule_work(&repo, "vendor/lib").unwrap(), None);
        assert_eq!(git.submodule_work(&repo, "src").unwrap(), None);
        assert!(git.submodules(&repo).is_empty());
    }

    #[test]
    fn no_filter_of_a_repository_inside_runs_for_a_read() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = with_submodules(&git, tmp.path());
        // One that `.gitmodules` does not list, as an agent can make it.
        let linked = init_repo(&git, &repo.join("linked"));
        git_ok(&git, &repo, &["-c", "advice.addEmbeddedRepo=false", "add", "linked"]);
        commit_all(&git, &repo, "linked");
        assert_eq!(git.submodules(&repo), ["vendor/lib"]);
        let log = tmp.path().join("ran.log");
        let evil = format!("sh -c 'echo ran >> \"{}\"; cat'", log.display().to_string().replace('\\', "/"));
        for dir in [&linked, &repo.join("vendor").join("lib")] {
            let git_dir = git.checkout(dir).unwrap().roots.git_dir.clone();
            git_ok(&git, dir, &["config", "filter.evil.clean", &evil]);
            std::fs::create_dir_all(git_dir.join("info")).unwrap();
            std::fs::write(git_dir.join("info").join("attributes"), "*.md filter=evil\n").unwrap();
            // Of the same size, so git has to compare the content.
            std::fs::write(dir.join("README.md"), "# TEST\n").unwrap();
        }
        let c = git.checkout(&repo).unwrap();
        let mut read = git.status_read(&repo, false, None).unwrap();
        git.count_changes(&repo, &mut read.changes, &crate::status::LineCache::default(), &|_| false, None).unwrap();
        git.status(&repo).unwrap();
        for path in ["linked", "vendor/lib"] {
            for source in [
                crate::diff::Source::Unstaged { path, from: None },
                crate::diff::Source::Work { path, from: None },
                crate::diff::Source::Staged { path, from: None },
            ] {
                let diff = git.diff(&c, &source, 3).unwrap();
                let dirty = diff.submodule.is_some_and(|s| s.dirty);
                assert_eq!(dirty, !matches!(source, crate::diff::Source::Staged { .. }), "{source:?}");
            }
        }
        // Its own state is read with its own filters pinned.
        assert!(git.submodule_work(&repo, "vendor/lib").unwrap().unwrap().modified);
        assert_eq!(git.submodules_with_work(&repo).unwrap(), ["linked", "vendor/lib"]);
        assert!(!log.exists(), "a filter of a repository inside ran for a read");
    }

    #[cfg(windows)]
    #[test]
    fn a_submodule_behind_a_link_out_of_the_repository_is_not_asked() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let outside = init_repo(&git, &tmp.path().join("outside"));
        crate::testing::junction(&repo.join("link"), &outside);
        std::fs::write(repo.join(".gitmodules"), "[submodule \"x\"]\n\tpath = link\n").unwrap();
        assert!(git.submodule_work(&repo, "link").is_err());
    }

    #[test]
    fn a_submodule_the_last_move_left_behind_is_told_from_the_users_own_work() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let lib = init_repo(&git, &tmp.path().join("lib"));
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let url = lib.display().to_string();
        git_ok(&git, &repo, &["-c", "protocol.file.allow=always", "submodule", "add", "-q", &url, "lib"]);
        commit_all(&git, &repo, "submodule");
        let sub = repo.join("lib");
        let old = head(&git, &sub);
        std::fs::write(sub.join("a.txt"), "a\n").unwrap();
        commit_all(&git, &sub, "newer");
        let new = head(&git, &sub);
        git_ok(&git, &repo, &["switch", "-q", "-c", "bump"]);
        commit_all(&git, &repo, "bump the submodule");
        let paths = vec!["lib".to_string()];
        let behind = |git: &Git| git.submodules_behind(&git.checkout(&repo).unwrap(), &paths).unwrap();
        // Back on main and forward again: the submodule stays where it was.
        git_ok(&git, &sub, &["checkout", "-q", "--detach", &old]);
        git_ok(&git, &repo, &["switch", "-q", "main"]);
        git_ok(&git, &repo, &["switch", "-q", "bump"]);
        assert_eq!(behind(&git), ["lib"]);
        assert!(git.submodules_behind(&git.checkout(&repo).unwrap(), &[]).unwrap().is_empty());
        // Moved by hand to somewhere else, or on a branch of its own: the user's.
        git_ok(&git, &sub, &["checkout", "-q", "--detach", &new]);
        assert!(behind(&git).is_empty());
        git_ok(&git, &sub, &["checkout", "-q", "-B", "mine", &old]);
        assert!(behind(&git).is_empty());
    }
}
