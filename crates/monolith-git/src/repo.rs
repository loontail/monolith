//! The git operations Monolith worktrees need (module docs in `lib.rs`).

use std::path::{Path, PathBuf};

use crate::checkout::Probe;
use crate::checks::{plain_ref_name, plain_rev};
use crate::invocation::Kind;
use crate::porcelain::{self, Branch, Status, WorktreeEntry};
use crate::run::{Git, GitError, WriteRun};
use crate::{RepoRoots, Unpushed, native_path};

fn text(bytes: Vec<u8>) -> String {
    String::from_utf8_lossy(&bytes).trim_end_matches(['\r', '\n']).to_string()
}

fn parse_err(command: &str, detail: impl Into<String>) -> GitError {
    GitError::Parse { command: command.to_string(), detail: detail.into() }
}

impl Git {
    /// The checkout `dir` is in, or `None` when git works in no work tree there
    /// ([`Git::probe`] says why).
    pub fn repo_roots(&self, dir: &Path) -> Result<Option<RepoRoots>, GitError> {
        Ok(match self.probe(dir)? {
            Probe::Checkout(c) => Some(c.roots.clone()),
            _ => None,
        })
    }

    /// The branch checked out in `dir`, `None` when HEAD is detached. Its whole name: git shortens
    /// one a tag has too to `heads/<name>`.
    pub fn current_branch(&self, dir: &Path) -> Result<Option<String>, GitError> {
        let out = self.run(dir, &["symbolic-ref", "--quiet", "HEAD"], Kind::Read)?;
        let name = out.text();
        Ok(name.strip_prefix("refs/heads/").filter(|b| out.success() && !b.is_empty()).map(str::to_string))
    }

    /// The local branches (`refs/heads`).
    pub fn branches(&self, dir: &Path) -> Result<Vec<Branch>, GitError> {
        let out = self.read(dir, &["for-each-ref", porcelain::BRANCH_FORMAT, "refs/heads"])?;
        Ok(porcelain::branches(&out))
    }

    /// The commit `rev` names, or `None` when it names none.
    pub fn commit_of(&self, dir: &Path, rev: &str) -> Result<Option<String>, GitError> {
        if !plain_rev(rev) {
            return Err(GitError::Invalid(format!("not a branch or commit name: {rev:?}")));
        }
        let spec = format!("{rev}^{{commit}}");
        let out = self.run(dir, &["rev-parse", "--verify", "--quiet", "--end-of-options", &spec], Kind::Read)?;
        Ok(out.success().then(|| text(out.stdout)).filter(|c| !c.is_empty()))
    }

    /// Whether `refs/heads/<branch>` exists.
    pub fn branch_exists(&self, dir: &Path, branch: &str) -> Result<bool, GitError> {
        let r = format!("refs/heads/{branch}");
        let out = self.run(dir, &["show-ref", "--verify", "--quiet", &r], Kind::Read)?;
        Ok(out.success())
    }

    /// Every worktree of the repository `dir` belongs to (the main one first).
    pub fn worktrees(&self, dir: &Path) -> Result<Vec<WorktreeEntry>, GitError> {
        self.worktree_list(self.checkout(dir)?.as_ref())
    }

    /// An absolute path inside the repository's git folders (`--git-path`): `hooks` honours
    /// `core.hooksPath`, `info/exclude` resolves to the common folder.
    pub fn git_path(&self, dir: &Path, name: &str) -> Result<PathBuf, GitError> {
        let out = self.read(dir, &["rev-parse", "--path-format=absolute", "--git-path", name])?;
        let p = text(out);
        if p.is_empty() {
            return Err(parse_err("rev-parse", "empty --git-path"));
        }
        Ok(native_path(&p))
    }

    /// The raw `core.hooksPath` setting, if any (shown in the create dialog).
    pub fn hooks_path_setting(&self, dir: &Path) -> Result<Option<String>, GitError> {
        let out = self.run(dir, &["config", "--get", "core.hooksPath"], Kind::Read)?;
        Ok(out.success().then(|| text(out.stdout)).filter(|v| !v.is_empty()))
    }

    /// The changed and untracked files of `dir`. Work in submodules is not among them
    /// ([`Git::submodules_with_work`]).
    pub fn status(&self, dir: &Path) -> Result<Status, GitError> {
        let far = self.far_inside(dir)?;
        let mut args = vec!["status", "--porcelain=v2", "-z", "--untracked-files=all", "--ignore-submodules=dirty"];
        args.extend(far.iter().map(String::as_str));
        let out = self.read(dir, &args)?;
        let mut status = porcelain::status_v2(&out).map_err(|d| parse_err("status", d))?;
        self.settle_lfs(dir, &mut status)?;
        Ok(status)
    }

    /// Commits reachable from `head` but not from `base`.
    pub fn count_commits(&self, dir: &Path, base: &str, head: &str) -> Result<u32, GitError> {
        if !plain_rev(base) || !plain_rev(head) {
            return Err(GitError::Invalid("not a commit range".into()));
        }
        let range = format!("{base}..{head}");
        let out = self.read(dir, &["rev-list", "--count", "--end-of-options", &range])?;
        text(out).trim().parse().map_err(|_| parse_err("rev-list", "not a count"))
    }

    /// Commits of `dir`'s HEAD that no remote has (see [`Unpushed`]); `base` bounds the
    /// count when the branch has no upstream.
    pub fn unpushed(&self, dir: &Path, base: Option<&str>) -> Result<Unpushed, GitError> {
        let remotes = text(self.read(dir, &["remote"])?);
        let no_remote = remotes.trim().is_empty();
        let up = self.run(
            dir,
            &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "--end-of-options", "@{upstream}"],
            Kind::Read,
        )?;
        let upstream = up.success().then(|| text(up.stdout)).filter(|u| !u.is_empty());
        let count = match &upstream {
            Some(_) => self.count_commits(dir, "@{upstream}", "HEAD")?,
            None => {
                let mut args = vec!["rev-list", "--count", "HEAD", "--not", "--remotes"];
                if let Some(b) = base {
                    if !plain_rev(b) {
                        return Err(GitError::Invalid("not a commit name".into()));
                    }
                    args.push(b);
                }
                text(self.read(dir, &args)?).trim().parse().map_err(|_| parse_err("rev-list", "not a count"))?
            }
        };
        Ok(Unpushed { count, upstream, no_remote })
    }

    /// Untracked files under `root` that the patterns in `patterns_file` match
    /// (`ls-files --others --ignored --exclude-from`), relative with forward slashes.
    pub fn untracked_matching(&self, root: &Path, patterns_file: &Path) -> Result<Vec<String>, GitError> {
        let arg = format!("--exclude-from={}", patterns_file.display());
        let far = self.far_inside(root)?;
        let mut args = vec!["ls-files", "-z", "--others", "--ignored", &arg];
        args.extend(far.iter().map(String::as_str));
        let out = self.read(root, &args)?;
        Ok(porcelain::nul_paths(&out))
    }

    /// Which of the untracked `paths` (relative to `root`) the repository's own ignore
    /// rules ignore (`ls-files --others --ignored --exclude-standard` over literal
    /// pathspecs).
    pub fn ignored(&self, root: &Path, paths: &[String]) -> Result<Vec<String>, GitError> {
        let mut ignored = Vec::new();
        for chunk in paths.chunks(256) {
            let mut args: Vec<&str> =
                vec!["--literal-pathspecs", "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--"];
            args.extend(chunk.iter().map(String::as_str));
            ignored.extend(porcelain::nul_paths(&self.read(root, &args)?));
        }
        Ok(ignored)
    }

    /// Commits of `dir`'s HEAD that no branch, tag or remote has: they go with the worktree.
    pub fn unnamed_commits(&self, dir: &Path) -> Result<u32, GitError> {
        let args = ["rev-list", "--count", "HEAD", "--not", "--branches", "--tags", "--remotes"];
        text(self.read(dir, &args)?).trim().parse().map_err(|_| parse_err("rev-list", "not a count"))
    }

    /// The branch a new repository in `dir` starts on: `init.defaultBranch`, else `main`.
    pub fn first_branch(&self, dir: &Path) -> Result<String, GitError> {
        Ok(self.default_branch_setting(dir)?.unwrap_or_else(|| "main".to_string()))
    }

    /// The user's `init.defaultBranch`, where it is a name a branch can have.
    pub fn default_branch_setting(&self, dir: &Path) -> Result<Option<String>, GitError> {
        let out = self.run(dir, &["config", "--get", "init.defaultBranch"], Kind::Read)?;
        let name = out.text();
        Ok((out.success() && plain_ref_name(&name)).then_some(name))
    }

    /// `git init` in `dir`, on the user's click, its first branch `branch` (without one the user's,
    /// [`Git::first_branch`]). A template's hooks are the user's own.
    pub fn init(&self, dir: &Path, branch: Option<&str>, run: &WriteRun<'_>) -> Result<(), GitError> {
        let branch = match branch {
            Some(name) if self.valid_branch_name(dir, name)? => name.to_string(),
            Some(name) => return Err(GitError::Invalid(format!("not a valid branch name: {name:?}"))),
            None => self.first_branch(dir)?,
        };
        self.write(dir, &["init", "-q", "-b", &branch], None, run).map(drop)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use crate::testing::{commit_all, git, git_ok, go, init_repo};

    #[test]
    fn reads_a_repository_and_makes_and_removes_a_worktree() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let roots = git.repo_roots(&repo.join("src")).unwrap().unwrap();
        assert!(crate::same_path(&roots.top_level, &repo), "{roots:?}");
        assert!(git.repo_roots(tmp.path()).unwrap().is_none(), "not a repository");
        assert_eq!(git.current_branch(&repo).unwrap().as_deref(), Some("main"));
        let branches = git.branches(&repo).unwrap();
        assert_eq!(branches.len(), 1);
        assert!(branches[0].current);
        let head = git.commit_of(&repo, "main").unwrap().unwrap();
        assert_eq!(head, branches[0].commit);
        assert!(git.commit_of(&repo, "nope").unwrap().is_none());
        assert!(git.commit_of(&repo, "--output=x").is_err());

        let wt = tmp.path().join("wt").join("cedar-3f2");
        git.worktree_add(&repo, &wt, "monolith/cedar-3f2", &head, &go().run()).unwrap();
        assert!(wt.join("src").join("lib.rs").is_file());
        assert!(git.branch_exists(&repo, "monolith/cedar-3f2").unwrap());
        let list = git.worktrees(&repo).unwrap();
        assert_eq!(list.len(), 2);
        assert!(crate::same_path(&list[1].path, &wt));
        assert_eq!(list[1].branch.as_deref(), Some("monolith/cedar-3f2"));
        assert!(git.status(&wt).unwrap().is_clean());
        assert_eq!(git.count_commits(&wt, &head, "HEAD").unwrap(), 0);

        // Work in the worktree: a change, an untracked file, then a commit.
        std::fs::write(wt.join("src").join("lib.rs"), "changed\n").unwrap();
        std::fs::write(wt.join("notes.md"), "n\n").unwrap();
        let s = git.status(&wt).unwrap();
        assert_eq!(s.changed.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(), ["src/lib.rs"]);
        assert_eq!(s.untracked, ["notes.md"]);
        commit_all(&git, &wt, "work");
        assert_eq!(git.count_commits(&wt, &head, "HEAD").unwrap(), 1);
        let up = git.unpushed(&wt, Some(&head)).unwrap();
        assert_eq!((up.count, up.no_remote, up.upstream), (1, true, None));

        git.worktree_remove(&repo, &wt, false, &go().run()).unwrap();
        assert!(!wt.exists());
        assert_eq!(git.worktrees(&repo).unwrap().len(), 1);
        assert!(git.branch_exists(&repo, "monolith/cedar-3f2").unwrap(), "the branch stays");
    }

    #[test]
    fn a_branch_is_called_by_its_whole_name_also_where_a_tag_has_it_too() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        git_ok(&git, &repo, &["tag", "v1"]);
        git_ok(&git, &repo, &["switch", "-q", "-c", "v1"]);
        std::fs::write(repo.join("x.txt"), "x\n").unwrap();
        commit_all(&git, &repo, "on the branch");
        git_ok(&git, &repo, &["branch", "-q", "other", "refs/heads/v1"]);
        git_ok(&git, &repo, &["config", "branch.other.remote", "."]);
        git_ok(&git, &repo, &["config", "branch.other.merge", "refs/heads/v1"]);
        assert_eq!(git.current_branch(&repo).unwrap().as_deref(), Some("v1"));
        let branches = git.branches(&repo).unwrap();
        let names: Vec<_> = branches.iter().map(|b| (b.name.as_str(), b.upstream.as_deref())).collect();
        assert_eq!(names, [("main", None), ("other", Some("v1")), ("v1", None)]);
        let refs = git.refs_read(&git.checkout(&repo).unwrap()).unwrap();
        assert!(refs.locals.iter().any(|b| b.name == "other" && b.upstream.as_deref() == Some("v1")));
        git_ok(&git, &repo, &["switch", "-q", "--detach"]);
        assert_eq!(git.current_branch(&repo).unwrap(), None);
    }

    #[test]
    fn a_new_repository_starts_on_the_users_branch() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("new");
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(git.first_branch(&dir).unwrap(), "main");
        assert_eq!(git.default_branch_setting(&dir).unwrap(), None);
        git.init(&dir, None, &go().run()).unwrap();
        assert_eq!(git.current_branch(&dir).unwrap().as_deref(), Some("main"));
        // One the user named instead; a name no branch can have makes nothing.
        let named = tmp.path().join("named");
        std::fs::create_dir_all(&named).unwrap();
        for bad in ["", "a..b", "-x", "a b"] {
            assert!(git.init(&named, Some(bad), &go().run()).is_err(), "{bad:?}");
        }
        assert!(!named.join(".git").exists());
        git.init(&named, Some("develop"), &go().run()).unwrap();
        assert_eq!(git.current_branch(&named).unwrap().as_deref(), Some("develop"));
        let other = crate::testing::with_env(&[
            ("GIT_CONFIG_COUNT", "1"),
            ("GIT_CONFIG_KEY_0", "init.defaultBranch"),
            ("GIT_CONFIG_VALUE_0", "trunk"),
        ])
        .unwrap();
        let dir = tmp.path().join("other");
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(other.default_branch_setting(&dir).unwrap().as_deref(), Some("trunk"));
        other.init(&dir, None, &go().run()).unwrap();
        assert_eq!(git.current_branch(&dir).unwrap().as_deref(), Some("trunk"));
    }
}
