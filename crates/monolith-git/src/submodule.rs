//! Submodules that stayed behind (docs/design/redesign/git.md 2.9): the repository's last move
//! changed the commit it records for them, and they still stand at the one before.

use std::collections::HashMap;

use crate::checkout::{Checkout, Probe};
use crate::checks::is_commit_id;
use crate::invocation::Kind;
use crate::native_path;
use crate::run::{Git, GitError};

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
    use crate::testing::{commit_all, git, git_ok, head, init_repo};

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
