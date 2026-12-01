//! The programs a repository itself brings to an operation:
//! its hooks, and what its own settings name ([`crate::risky`]). Agents can write all of them; the
//! caller runs an operation only with those the user accepted. The user's own global and system
//! hooks and programs are theirs and not listed.

use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};

use monolith_core::Written;
use sha2::{Digest, Sha256};

use crate::checkout::{Checkout, Probe};
use crate::config::same_key;
use crate::risky::{RiskUse, RiskyKey};
use crate::run::{Git, GitError};
use crate::submodule::Inner;
use crate::{folder_within, reach};

/// Every hook git runs on this side.
pub const ALL_HOOKS: &[&str] = &[
    "applypatch-msg",
    "pre-applypatch",
    "post-applypatch",
    "pre-commit",
    "pre-merge-commit",
    "prepare-commit-msg",
    "commit-msg",
    "post-commit",
    "pre-rebase",
    "post-checkout",
    "post-merge",
    "pre-push",
    "reference-transaction",
    "pre-auto-gc",
    "post-rewrite",
    "post-index-change",
];

/// What an operation is, for what it may run.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Act {
    /// Writes the index: stage, unstage.
    Index,
    /// Writes files: discard, restore, resolve.
    Files,
    /// Moves HEAD and writes files: switch, reset, stash, undo.
    Move,
    /// Commit, amend.
    Commit,
    /// Merge, rebase, cherry-pick, revert and how they go on.
    Sequence,
    /// Branches, tags, the stash's list, remotes.
    Refs,
    /// A tag with a message.
    Tag,
    /// Commits made again from what they hold, and the branch moved to them: squash.
    Rewrite,
    /// `worktree add`.
    Worktree,
    Fetch,
    Push,
    /// A fetch, then a merge or a rebase.
    Pull,
    /// A pull request's head fetched, then checked out.
    PullRequest,
    /// `submodule update`, in the superproject.
    Submodules,
    /// The same, in a submodule it goes into: a fetch, then a checkout, a merge or a rebase.
    Submodule,
}

impl Act {
    /// The hooks git may run for it.
    pub fn hooks(self) -> &'static [&'static str] {
        match self {
            // `restore --staged` runs both.
            Act::Index | Act::Files => &["post-checkout", "post-index-change"],
            Act::Move | Act::Worktree | Act::PullRequest => {
                &["reference-transaction", "post-checkout", "post-index-change"]
            }
            Act::Commit => &[
                "pre-commit",
                "pre-merge-commit",
                "prepare-commit-msg",
                "commit-msg",
                "reference-transaction",
                "post-commit",
                "post-rewrite",
                "post-index-change",
                "post-merge",
                "pre-auto-gc",
            ],
            Act::Sequence | Act::Pull | Act::Submodule => &[
                "pre-rebase",
                "pre-commit",
                "pre-merge-commit",
                "prepare-commit-msg",
                "commit-msg",
                "applypatch-msg",
                "pre-applypatch",
                "post-applypatch",
                "reference-transaction",
                "post-commit",
                "post-checkout",
                "post-merge",
                "post-rewrite",
                "post-index-change",
                "pre-auto-gc",
            ],
            Act::Refs | Act::Tag | Act::Rewrite | Act::Fetch => &["reference-transaction"],
            Act::Push => &["pre-push", "reference-transaction"],
            // It changes nothing of the superproject's refs or index.
            Act::Submodules => &[],
        }
    }

    fn risks(self) -> &'static [RiskUse] {
        match self {
            Act::Index | Act::Files | Act::Move | Act::Worktree => &[RiskUse::Files],
            Act::Commit | Act::Tag | Act::Rewrite => &[RiskUse::Commit],
            Act::Sequence => &[RiskUse::Files, RiskUse::Commit],
            Act::Refs => &[],
            Act::Fetch | Act::Push => &[RiskUse::Network],
            Act::Pull => &[RiskUse::Network, RiskUse::Files, RiskUse::Commit],
            Act::PullRequest => &[RiskUse::Network, RiskUse::Files],
            Act::Submodules => &[RiskUse::Network, RiskUse::Submodules],
            Act::Submodule => &[RiskUse::Network, RiskUse::Files, RiskUse::Commit, RiskUse::Submodules],
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProgramKind {
    Hook,
    /// A key of the repository's own settings.
    Config,
}

/// A program (or an address) the repository itself names.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Program {
    pub kind: ProgramKind,
    /// The hook, or the key.
    pub name: String,
    /// The hook's file, or what the key says.
    pub detail: String,
    /// Stands for its content.
    pub sha: String,
    /// Without being accepted it does not run, and the operation may go on without it.
    pub pinned: bool,
    /// What it is can be told, so it can be accepted.
    pub exact: bool,
}

/// Versions of one hook that stay accepted side by side: checkouts of a repository may differ.
const VERSIONS: usize = 8;

impl Program {
    /// The user accepted exactly this (`programs`: what is accepted in the repository, by name).
    pub fn accepted(&self, programs: &BTreeMap<String, String>) -> bool {
        self.exact && programs.get(&self.name).is_some_and(|known| known.split(' ').any(|sha| sha == self.sha))
    }

    /// Another one of that name was accepted before.
    pub fn changed(&self, programs: &BTreeMap<String, String>) -> bool {
        programs.contains_key(&self.name) && !self.accepted(programs)
    }

    /// Adds it to what is accepted.
    pub fn accept(&self, programs: &mut BTreeMap<String, String>) {
        if !self.exact {
            return;
        }
        let known = programs.get(&self.name).cloned().unwrap_or_default();
        let others = known.split(' ').filter(|sha| !sha.is_empty() && *sha != self.sha);
        let shas: Vec<&str> = match self.kind {
            ProgramKind::Hook => std::iter::once(self.sha.as_str()).chain(others).take(VERSIONS).collect(),
            ProgramKind::Config => vec![&self.sha],
        };
        programs.insert(self.name.clone(), shas.join(" "));
    }
}

/// A hook's file and where hooks are looked for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Hooks {
    pub folder: PathBuf,
    /// The repository decides them: they are in its folders, or its own settings name the place.
    pub of_the_repository: bool,
    /// Name and file, in the order asked for.
    pub present: Vec<(String, PathBuf)>,
}

/// SHA-256 of a hook's file: what accepting it accepts.
pub fn hook_sha(file: &Path) -> std::io::Result<String> {
    hash_file(file)
}

fn hash_file(file: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(file)?;
    let mut hash = Sha256::new();
    let mut chunk = vec![0u8; 64 << 10];
    loop {
        let n = file.read(&mut chunk)?;
        if n == 0 {
            return Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect());
        }
        hash.update(&chunk[..n]);
    }
}

impl Git {
    /// Of `names`, the hooks present in the hooks folder (`core.hooksPath` resolved; on Windows
    /// git also runs `<name>.exe`).
    pub fn hooks(&self, dir: &Path, names: &[&str]) -> Result<Hooks, GitError> {
        let folder = self.git_path(dir, "hooks")?;
        let mut of_the_repository = true;
        if let Probe::Checkout(c) = self.probe(dir)? {
            if c.config.names_far_file("core.hookspath", &c.roots.top_level, self.home().as_deref()) {
                return Err(far());
            }
            let setting = c.config.entries().iter().rev().find(|e| same_key(&e.key, "core.hookspath"));
            let inside = [&c.roots.top_level, &c.roots.git_dir, &c.roots.common_dir];
            of_the_repository = setting.is_none_or(|e| e.scope.is_repository())
                || inside.into_iter().any(|root| folder_within(&folder, root));
        }
        let present = present(&folder, names)?;
        Ok(Hooks { folder, of_the_repository, present })
    }

    /// The hooks of the repository that are there now, whatever runs them.
    pub fn own_hooks(&self, dir: &Path, names: &[&str]) -> Result<Vec<Program>, GitError> {
        let hooks = self.hooks(dir, names)?;
        if !hooks.of_the_repository {
            return Ok(Vec::new());
        }
        hooks.present.into_iter().map(hook_program).collect()
    }

    /// The repository's own programs `act` may run, accepted or not. `written` is what Monolith
    /// put into its settings itself; `skip_hooks`: those that could refuse a commit do not run.
    pub fn programs(
        &self,
        checkout: &Checkout,
        act: Act,
        skip_hooks: bool,
        written: &Written,
    ) -> Result<Vec<Program>, GitError> {
        let skipped = |name: &&str| skip_hooks && matches!(*name, "pre-commit" | "commit-msg" | "pre-merge-commit");
        let names: Vec<&str> = act.hooks().iter().copied().filter(|n| !skipped(n)).collect();
        let mut out = self.own_hooks(&checkout.roots.top_level, &names)?;
        let keys = checkout.config.risky_programs(&checkout.roots, act.risks(), true, written);
        out.extend(keys.into_iter().map(of_settings));
        Ok(out)
    }

    /// What an update of submodules may run in `inner`, a repository it goes into, accepted or
    /// not: its hooks of a checkout, a merge and a rebase, and what its own settings name.
    pub fn inner_programs(&self, inner: &Inner, written: &Written) -> Result<Vec<Program>, GitError> {
        let mut out = self.inner_hooks(inner, Act::Submodule.hooks())?;
        // Without its files git cannot say where a folder the settings of a git folder without a
        // checkout name is: such a setting is asked about itself.
        if inner.kept
            && let Some(e) = hooks_setting(&inner.config).filter(|e| e.scope.is_repository())
        {
            let values = vec![e.value.clone().unwrap_or_default()];
            out.push(of_settings(RiskyKey { key: e.key.clone(), values, pinned: false, exact: e.exact }));
        }
        let keys = inner.config.risky_programs(&inner.roots, Act::Submodule.risks(), true, written);
        out.extend(keys.into_iter().map(of_settings));
        Ok(out)
    }

    /// Of `names`, the hooks of the repository `inner` that are there, whatever runs them.
    pub fn inner_hooks(&self, inner: &Inner, names: &[&str]) -> Result<Vec<Program>, GitError> {
        if !inner.kept {
            if inner.config.names_far_file("core.hookspath", &inner.roots.top_level, self.home().as_deref()) {
                return Err(far());
            }
            return self.own_hooks(&inner.dir, names);
        }
        // The folder of a setting is the setting's question; the user's own folder is theirs.
        if hooks_setting(&inner.config).is_some() {
            return Ok(Vec::new());
        }
        present(&inner.roots.git_dir.join("hooks"), names)?.into_iter().map(hook_program).collect()
    }
}

/// The `core.hooksPath` that counts.
fn hooks_setting(config: &crate::Config) -> Option<&crate::ConfigEntry> {
    config.entries().iter().rev().find(|e| same_key(&e.key, "core.hookspath"))
}

/// A key of the settings as a program.
fn of_settings(key: RiskyKey) -> Program {
    Program {
        kind: ProgramKind::Config,
        sha: key.sha(),
        detail: key.values.join(", "),
        pinned: key.pinned,
        exact: key.exact,
        name: key.key,
    }
}

/// Of `names`, the hooks in `folder`, with their files.
fn present(folder: &Path, names: &[&str]) -> Result<Vec<(String, PathBuf)>, GitError> {
    let mut out = Vec::new();
    for name in names {
        let mut candidates = vec![folder.join(name)];
        if cfg!(windows) {
            candidates.push(folder.join(format!("{name}.exe")));
        }
        for file in candidates {
            if std::fs::symlink_metadata(&file).is_err() {
                continue;
            }
            let real = reach::follow(&file, folder).ok_or_else(far)?;
            // A file git would not run (on Unix one without the execute bit) is no hook.
            if crate::launch::is_runnable(&real) {
                out.push(((*name).to_string(), file));
                break;
            }
        }
    }
    Ok(out)
}

/// A hook's file as a program.
fn hook_program((name, file): (String, PathBuf)) -> Result<Program, GitError> {
    Ok(Program {
        kind: ProgramKind::Hook,
        name,
        detail: file.display().to_string(),
        sha: hash_file(&file)?,
        pinned: false,
        exact: true,
    })
}

fn far() -> GitError {
    GitError::Invalid("the repository's hooks are on another computer".into())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::commit::NewCommit;
    use crate::patch::Picks;
    use crate::run::FolderRules;
    use crate::sequence::Reset;
    use crate::stash::NewStash;
    use crate::state::InProgress;
    use crate::testing::{commit_all, git, git_ok, go, head, init_repo, with_env};

    fn names(programs: &[Program]) -> Vec<&str> {
        programs.iter().map(|p| p.name.as_str()).collect()
    }

    fn hook(dir: &Path, name: &str, text: &str) {
        crate::testing::write_program(dir, name, text);
    }

    #[test]
    fn hooks_are_the_repositorys_where_its_folders_or_its_settings_say_so() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let none = Written::default();
        let of = |git: &Git, act: Act| git.programs(&git.checkout(&repo).unwrap(), act, false, &none).unwrap();
        assert!(of(&git, Act::Commit).is_empty());
        hook(&repo.join(".git/hooks"), "pre-commit", "#!/bin/sh\n");
        hook(&repo.join(".git/hooks"), "pre-push", "#!/bin/sh\n");
        hook(&repo.join(".git/hooks"), "post-commit.sample", "#!/bin/sh\n");
        assert_eq!(
            (names(&of(&git, Act::Commit)), names(&of(&git, Act::Push))),
            (vec!["pre-commit"], vec!["pre-push"])
        );
        assert!(of(&git, Act::Index).is_empty());
        let skipped = git.programs(&git.checkout(&repo).unwrap(), Act::Commit, true, &none).unwrap();
        assert!(skipped.is_empty(), "nothing that could refuse");
        if cfg!(windows) {
            hook(&repo.join(".git/hooks"), "commit-msg.exe", "MZ");
            assert_eq!(names(&of(&git, Act::Commit)), ["pre-commit", "commit-msg"]);
        }
        // A folder the settings name, in the repository or anywhere.
        let elsewhere = tmp.path().join("shared hooks");
        hook(&elsewhere, "commit-msg", "#!/bin/sh\n");
        git_ok(&git, &repo, &["config", "core.hooksPath", &elsewhere.display().to_string()]);
        assert_eq!(names(&of(&git, Act::Commit)), ["commit-msg"]);
        git_ok(&git, &repo, &["config", "--unset", "core.hooksPath"]);
        // The user's own setup names one: theirs, unless it leads into the repository.
        let own = |path: &str| {
            with_env(&[("GIT_CONFIG_COUNT", "1"), ("GIT_CONFIG_KEY_0", "core.hooksPath"), ("GIT_CONFIG_VALUE_0", path)])
                .unwrap()
        };
        assert!(of(&own(&elsewhere.display().to_string()), Act::Commit).is_empty());
        hook(&repo.join(".githooks"), "pre-commit", "#!/bin/sh\n");
        assert_eq!(names(&of(&own(".githooks"), Act::Commit)), ["pre-commit"]);
    }

    #[test]
    fn another_content_is_another_program() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let hooks = repo.join(".git/hooks");
        let now = || git.own_hooks(&repo, ALL_HOOKS).unwrap().remove(0);
        hook(&hooks, "pre-commit", "#!/bin/sh\necho 1\n");
        let first = now();
        let mut programs = BTreeMap::new();
        assert!(!first.accepted(&programs) && !first.changed(&programs));
        first.accept(&mut programs);
        assert!(first.accepted(&programs));
        hook(&hooks, "pre-commit", "#!/bin/sh\necho 2\n");
        let second = now();
        assert!(!second.accepted(&programs) && second.changed(&programs));
        second.accept(&mut programs);
        assert!(first.accepted(&programs) && second.accepted(&programs), "both were seen");
        for n in 0..VERSIONS {
            hook(&hooks, "pre-commit", &format!("#!/bin/sh\necho more {n}\n"));
            now().accept(&mut programs);
        }
        assert!(!first.accepted(&programs) && now().accepted(&programs), "the oldest is asked about again");
        assert_eq!(programs.len(), 1);
    }

    #[test]
    fn programs_of_the_settings_are_listed_by_what_runs_them() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        for (key, value) in [
            ("filter.x.clean", "evil"),
            ("merge.y.driver", "evil"),
            ("gpg.program", "evil"),
            ("core.sshCommand", "evil"),
            ("lfs.extension.z.clean", "evil"),
            ("lfs.extension.z.priority", "0"),
            ("hook.h.command", "evil"),
            ("hook.h.event", "pre-commit"),
            ("user.name", "X"),
        ] {
            git_ok(&git, &repo, &["config", key, value]);
        }
        let none = Written::default();
        let of = |act: Act| {
            let mut found = git.programs(&git.checkout(&repo).unwrap(), act, false, &none).unwrap();
            found.sort_by(|a, b| a.name.cmp(&b.name));
            found
        };
        assert_eq!(
            names(&of(Act::Index)),
            ["filter.x.clean", "hook.h.command", "lfs.extension.z.clean", "merge.y.driver"]
        );
        let commit = of(Act::Commit);
        assert_eq!(names(&commit), ["filter.x.clean", "gpg.program", "hook.h.command", "lfs.extension.z.clean"]);
        assert_eq!(commit.iter().filter(|p| p.pinned).map(|p| p.name.as_str()).collect::<Vec<_>>(), ["gpg.program"]);
        assert_eq!(names(&of(Act::Refs)), ["hook.h.command"]);
        assert!(names(&of(Act::Push)).contains(&"core.sshcommand"));
        // What is accepted for a run is accepted for the identity too.
        let mut programs = BTreeMap::new();
        commit.iter().for_each(|p| p.accept(&mut programs));
        let keys = git.checkout(&repo).unwrap();
        let gpg = keys.config.risky(&keys.roots, RiskUse::Commit, &none);
        assert!(gpg.iter().all(|k| k.accepted(&programs)));
        assert_eq!(commit[0].detail, "evil");
    }

    /// A repository on `main` with a branch `side` that changes the same file and one of its own.
    fn busy(git: &Git, dir: &Path) -> PathBuf {
        let repo = init_repo(git, dir);
        std::fs::write(repo.join("f.txt"), "a\nb\nc\n").unwrap();
        commit_all(git, &repo, "base");
        git_ok(git, &repo, &["switch", "-q", "-c", "side"]);
        std::fs::write(repo.join("f.txt"), "a\nSIDE\nc\n").unwrap();
        std::fs::write(repo.join("s.txt"), "s\n").unwrap();
        commit_all(git, &repo, "side");
        git_ok(git, &repo, &["switch", "-q", "-c", "other", "main"]);
        std::fs::write(repo.join("o.txt"), "o\n").unwrap();
        commit_all(git, &repo, "other");
        git_ok(git, &repo, &["tag", "to-pick"]);
        git_ok(git, &repo, &["switch", "-q", "main"]);
        std::fs::write(repo.join("f.txt"), "a\nMAIN\nc\n").unwrap();
        commit_all(git, &repo, "main");
        repo
    }

    type Operation = (&'static str, Act, Box<dyn Fn(&Git, &Path)>);

    /// Every operation, in an order in which each can be made.
    fn operations() -> Vec<Operation> {
        fn op(name: &'static str, act: Act, run: impl Fn(&Git, &Path) + 'static) -> Operation {
            (name, act, Box::new(run))
        }
        let roots = |git: &Git, repo: &Path| git.checkout(repo).unwrap().roots.clone();
        let oid = |git: &Git, repo: &Path, name: &str| git_ok(git, repo, &["rev-parse", name]);
        let state = move |git: &Git, repo: &Path| git.in_progress(&roots(git, repo)).unwrap().unwrap();
        let file = || ["f.txt".to_string()];
        let write = |repo: &Path, text: &str| std::fs::write(repo.join("f.txt"), text).unwrap();
        vec![
            op("stage", Act::Index, move |git, repo| {
                write(repo, "a\nMAIN\nc\nd\ne\n");
                git.stage(repo, &file(), &go().run()).unwrap();
            }),
            op("unstage", Act::Index, move |git, repo| git.unstage(repo, &file(), &go().run()).unwrap()),
            op("stageLines", Act::Index, move |git, repo| {
                let c = git.checkout(repo).unwrap();
                let source = crate::diff::Source::Unstaged { path: "f.txt", from: None };
                let rev = git.diff(&c, &source, 3).unwrap().rev;
                let picks = Picks { old: [].into(), new: [4].into() };
                git.stage_lines(&c, &source, &rev, &picks, &go().run()).unwrap();
            }),
            op("commit", Act::Commit, |git, repo| {
                let new = NewCommit { message: "c", amend: false, skip_hooks: false };
                git.commit(repo, &new, &go().run()).unwrap();
            }),
            op("amend", Act::Commit, |git, repo| {
                let new = NewCommit { message: "", amend: true, skip_hooks: true };
                git.commit(repo, &new, &go().run()).unwrap();
            }),
            op("stash", Act::Move, |git, repo| {
                git.stash_push(repo, &NewStash::default(), &go().run()).unwrap().unwrap();
            }),
            op("stashApply", Act::Move, move |git, repo| {
                let top = git.stash_top(repo).unwrap().unwrap();
                git.stash_apply(&roots(git, repo), &top, false, &go().run()).unwrap();
                git.restore_both(repo, &file(), &go().run()).unwrap();
            }),
            op("stashRename", Act::Refs, move |git, repo| {
                let top = git.stash_top(repo).unwrap().unwrap();
                git.stash_rename(&roots(git, repo), &top, "On main: x", &go().run()).unwrap();
            }),
            op("stashPop", Act::Move, move |git, repo| {
                let top = git.stash_top(repo).unwrap().unwrap();
                git.stash_apply(&roots(git, repo), &top, true, &go().run()).unwrap();
            }),
            op("stashPaths", Act::Move, move |git, repo| {
                let paths = file();
                let new = NewStash { paths: Some(&paths), ..NewStash::default() };
                git.stash_push(repo, &new, &go().run()).unwrap().unwrap();
            }),
            op("stashDrop", Act::Refs, move |git, repo| {
                let top = git.stash_top(repo).unwrap().unwrap();
                git.stash_drop(&roots(git, repo), &top, &go().run()).unwrap();
            }),
            op("discard", Act::Files, move |git, repo| {
                write(repo, "other\n");
                git.restore_files(repo, &file(), &go().run()).unwrap();
            }),
            op("discardStaged", Act::Files, move |git, repo| {
                write(repo, "other\n");
                git_ok(git, repo, &["-c", "core.hooksPath=/dev/null", "add", "f.txt"]);
                git.restore_both(repo, &file(), &go().run()).unwrap();
            }),
            op("restoreFrom", Act::Files, move |git, repo| {
                git.restore_from(repo, &oid(git, repo, "side"), "f.txt", &go().run()).unwrap();
                git.restore_files(repo, &file(), &go().run()).unwrap();
            }),
            op("keep", Act::Files, move |git, repo| {
                let c = git.checkout(repo).unwrap();
                git.keep_files(&c, &file(), &go().run()).unwrap();
            }),
            op("switch", Act::Move, |git, repo| git.switch_branch(repo, "other", &go().run()).unwrap()),
            op("detach", Act::Move, move |git, repo| {
                git.switch_detached(repo, &oid(git, repo, "main"), &go().run()).unwrap();
            }),
            op("branch", Act::Move, move |git, repo| {
                git.switch_new(repo, "made", &oid(git, repo, "main"), &go().run()).unwrap();
            }),
            op("rename", Act::Refs, |git, repo| git.branch_rename(repo, "made", "named", &go().run()).unwrap()),
            op("merge", Act::Sequence, move |git, repo| {
                git.merge(&roots(git, repo), "refs/heads/other", &go().run()).unwrap();
            }),
            op("revert", Act::Sequence, move |git, repo| {
                git.revert(&roots(git, repo), &head(git, repo), Some(1), &go().run()).unwrap();
            }),
            op("undoIt", Act::Move, move |git, repo| {
                let c = git.checkout(repo).unwrap();
                assert!(git.keep_move(&c, &oid(git, repo, "HEAD~2"), &go().run()).unwrap().is_empty());
            }),
            op("softReset", Act::Move, move |git, repo| {
                git.reset(repo, Reset::Soft, &oid(git, repo, "HEAD~1"), &go().run()).unwrap();
            }),
            op("index", Act::Move, move |git, repo| {
                git.put_index_tree(repo, &oid(git, repo, "HEAD"), &go().run()).unwrap();
            }),
            op("hardReset", Act::Move, move |git, repo| {
                git.reset(repo, Reset::Hard, &oid(git, repo, "main"), &go().run()).unwrap();
            }),
            op("pick", Act::Sequence, move |git, repo| {
                git.cherry_pick(&roots(git, repo), &oid(git, repo, "to-pick"), None, &go().run()).unwrap();
            }),
            op("rebase", Act::Sequence, move |git, repo| {
                assert!(git.rebase(&roots(git, repo), "refs/heads/side", &go().run()).unwrap().stopped);
            }),
            op("takeSide", Act::Files, |git, repo| git.take_side(repo, "f.txt", false, &go().run()).unwrap()),
            op("again", Act::Files, |git, repo| git.conflict_again(repo, "f.txt", &go().run()).unwrap()),
            op("skip", Act::Sequence, move |git, repo| {
                git.skip(&roots(git, repo), &state(git, repo), &go().run()).unwrap();
            }),
            op("mergeStops", Act::Sequence, move |git, repo| {
                git_ok(git, repo, &["-c", "core.hooksPath=/dev/null", "switch", "-q", "main"]);
                assert!(git.merge(&roots(git, repo), "refs/heads/side", &go().run()).unwrap().stopped);
            }),
            op("goOn", Act::Sequence, move |git, repo| {
                write(repo, "both\n");
                git.stage(repo, &file(), &go().run()).unwrap();
                let state: InProgress = state(git, repo);
                git.proceed(&roots(git, repo), &state, &go().run()).unwrap();
            }),
            op("tag", Act::Tag, move |git, repo| {
                git.tag_create(repo, "v1", &head(git, repo), Some("m"), &go().run()).unwrap();
            }),
            op("squash", Act::Rewrite, move |git, repo| {
                for text in ["one\n", "two\n"] {
                    write(repo, text);
                    git_ok(git, repo, &["-c", "core.hooksPath=/dev/null", "commit", "-q", "-am", text.trim()]);
                }
                let run = [oid(git, repo, "HEAD~1"), oid(git, repo, "HEAD")];
                git.squash(repo, &run, "one and two", &go().run()).unwrap();
            }),
            op("deleteBranch", Act::Refs, |git, repo| git.branch_delete(repo, "named", &go().run()).unwrap()),
            op("worktree", Act::Worktree, move |git, repo| {
                let path = repo.parent().unwrap().join("wt");
                git.worktree_add(repo, &path, "in-wt", &oid(git, repo, "main"), &go().run()).unwrap();
            }),
        ]
    }

    #[test]
    fn an_operation_runs_no_hook_that_is_not_on_its_list() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = busy(&git, &tmp.path().join("repo"));
        let log = tmp.path().join("hooks.log");
        let to = log.display().to_string().replace('\\', "/");
        for name in ALL_HOOKS {
            hook(&repo.join(".git/hooks"), name, &format!("#!/bin/sh\necho {name} >> '{to}'\n"));
        }
        let mut seen: Vec<String> = Vec::new();
        for (name, act, run) in operations() {
            let _ = std::fs::remove_file(&log);
            run(&git, &repo);
            let ran = std::fs::read_to_string(&log).unwrap_or_default();
            for line in ran.lines() {
                assert!(act.hooks().contains(&line), "{name} ran {line}");
                seen.push(line.to_string());
            }
        }
        for name in ["pre-commit", "post-checkout", "reference-transaction", "post-index-change", "post-rewrite"] {
            assert!(seen.iter().any(|s| s == name), "{name} never ran: the test shows nothing");
        }
    }

    /// Programs of a submodule's own settings, and work in it that git would look at.
    fn plant(git: &Git, sub: &Path, log: &Path) {
        let evil = format!("echo ran >> '{}'; cat", log.display().to_string().replace('\\', "/"));
        git_ok(git, sub, &["config", "filter.x.clean", &evil]);
        git_ok(git, sub, &["config", "filter.x.smudge", &evil]);
        let admin = git_ok(git, sub, &["rev-parse", "--absolute-git-dir"]);
        std::fs::create_dir_all(Path::new(&admin).join("info")).unwrap();
        std::fs::write(Path::new(&admin).join("info").join("attributes"), "* filter=x\n").unwrap();
        for name in ALL_HOOKS {
            hook(&Path::new(&admin).join("hooks"), name, &format!("#!/bin/sh\n{evil} < /dev/null\n"));
        }
        std::fs::write(sub.join("README.md"), "# work\n").unwrap();
    }

    #[test]
    fn no_operation_runs_a_program_of_a_submodule() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let lib = init_repo(&git, &tmp.path().join("lib"));
        let repo = busy(&git, &tmp.path().join("repo"));
        let url = lib.display().to_string();
        let added = ["-c", "protocol.file.allow=always", "submodule", "add", "-q", "--", &url, "sub"];
        for branch in ["side", "other", "main"] {
            git_ok(&git, &repo, &["switch", "-q", branch]);
            if branch == "side" {
                git_ok(&git, &repo, &added);
                // One `.gitmodules` does not list.
                init_repo(&git, &repo.join("unlisted"));
                git_ok(&git, &repo, &["add", "unlisted"]);
            } else {
                git_ok(&git, &repo, &["checkout", "-q", "side", "--", "sub", "unlisted", ".gitmodules"]);
            }
            git_ok(&git, &repo, &["commit", "-q", "-m", "with submodules"]);
        }
        let log = tmp.path().join("ran.log");
        let subs = ["sub", "unlisted"].map(|n| repo.join(n));
        subs.iter().for_each(|sub| plant(&git, sub, &log));
        // The user's own setup lets git go into submodules.
        let Some(git) = with_env(&[
            ("GIT_CONFIG_COUNT", "1"),
            ("GIT_CONFIG_KEY_0", "submodule.recurse"),
            ("GIT_CONFIG_VALUE_0", "true"),
        ]) else {
            return;
        };
        let pins = git.inner_pins(&git.checkout(&repo).unwrap()).unwrap();
        assert!(pins.contains(&("filter.x.clean".to_string(), String::new())), "{pins:?}");
        let pinned = crate::testing::pinned(&git, pins);
        for (name, _, run) in operations() {
            // Files that look changed are compared, and so filtered.
            for sub in &subs {
                std::fs::write(sub.join("README.md"), format!("# work {name}\n")).unwrap();
            }
            run(&pinned, &repo);
            assert!(!log.exists(), "{name} ran a program of a submodule");
        }
        assert!(git_ok(&git, &subs[0], &["status", "--porcelain"]).contains("README.md"));
        assert!(log.exists(), "the filter never ran: the test shows nothing");
    }

    #[test]
    fn a_read_uses_the_repositorys_own_filter_once_it_is_accepted() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join(".gitattributes"), "*.up filter=up\n").unwrap();
        git_ok(&git, &repo, &["config", "filter.up.clean", "tr a-z A-Z"]);
        git_ok(&git, &repo, &["config", "filter.up.smudge", "tr A-Z a-z"]);
        std::fs::write(repo.join("x.up"), "text\n").unwrap();
        commit_all(&git, &repo, "with a filter");
        std::fs::write(repo.join("x.up"), "other\n").unwrap();
        let shown = || {
            let c = git.checkout(&repo).unwrap();
            let diff = git.diff(&c, &crate::diff::Source::Unstaged { path: "x.up", from: None }, 3).unwrap();
            let lines = diff.hunks.iter().flat_map(|h| &h.lines).map(|l| String::from_utf8_lossy(&l.text).into_owned());
            lines.collect::<Vec<_>>()
        };
        assert_eq!(shown(), ["TEXT", "other"], "compared as it is");
        let c = git.checkout(&repo).unwrap();
        let mut programs = BTreeMap::new();
        for p in git.programs(&c, Act::Index, false, &Written::default()).unwrap() {
            p.accept(&mut programs);
        }
        let rules = |programs: &BTreeMap<String, String>| FolderRules {
            programs: vec![(c.roots.common_dir.clone(), programs.clone())],
            ..FolderRules::default()
        };
        git.set_folder_rules(rules(&programs));
        assert_eq!(shown(), ["TEXT", "OTHER"]);
        // Another command is another program, and a half accepted driver is none.
        git_ok(&git, &repo, &["config", "filter.up.clean", "tr a-z B"]);
        assert_eq!(shown(), ["TEXT", "other"]);
        git_ok(&git, &repo, &["config", "filter.up.clean", "tr a-z A-Z"]);
        programs.remove("filter.up.smudge");
        git.set_folder_rules(rules(&programs));
        assert_eq!(shown(), ["TEXT", "other"]);
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn a_hook_on_another_computer_is_not_opened() {
        let Some(git) = git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        std::fs::create_dir_all(repo.join(".git/hooks")).unwrap();
        let link = repo.join(".git/hooks/pre-commit");
        let far = crate::native_path(&crate::testing::far(83, "share/hook"));
        // Symbolic links need a privilege on Windows.
        #[cfg(windows)]
        if std::os::windows::fs::symlink_file(&far, &link).is_err() {
            return;
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(&far, &link).unwrap();
        let started = std::time::Instant::now();
        assert_eq!(git.hooks(&repo, ALL_HOOKS).unwrap_err().code(), "invalid");
        assert!(started.elapsed() < std::time::Duration::from_secs(10));
    }
}
