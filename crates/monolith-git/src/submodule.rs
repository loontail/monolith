//! Submodules: the work in them that is not committed there, and those that stayed behind
//! (docs/design/redesign/git.md 2.9, 6.5) because the repository's last move changed the commit
//! it records for them.
//!
//! A read of a repository never lets git look into its submodules (`--ignore-submodules=dirty`):
//! git would start itself there with the settings of a repository nobody checked, and run the
//! filters those name. Each submodule is asked as the checkout it is.

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use crate::checkout::{Checkout, Probe};
use crate::checks::is_commit_id;
use crate::config::{self, Config};
use crate::invocation::Kind;
use crate::run::{Git, GitError, LONG_READ_TIMEOUT};
use crate::{RepoRoots, native_path, same_folder};
use crate::{discover, porcelain, reach};

/// Submodules of a repository that are asked, and how deep.
const MAX_SUBMODULES: usize = 100;
const MAX_DEPTH: usize = 4;
/// The paths named to one git, in bytes.
const NAMED_BYTES: usize = 24 << 10;

/// Submodules looked through before a write.
const MAX_INNER: usize = 1_000;
/// The mode of a commit, as an index keeps it.
const GITLINK: [u8; 4] = [0, 0, 0xe0, 0];

/// The index may record commits: their mode is in its bytes. No process.
fn may_hold_submodules(roots: &RepoRoots) -> bool {
    let holds = |file: &Path| match std::fs::read(file) {
        Ok(bytes) => bytes.windows(GITLINK.len()).any(|w| w == GITLINK),
        Err(e) => e.kind() != std::io::ErrorKind::NotFound,
    };
    // A split index keeps most of its entries in another file.
    let shared = std::fs::read_dir(&roots.git_dir).into_iter().flatten().flatten().map(|e| e.path());
    let shared = shared.filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("sharedindex.")));
    std::iter::once(roots.git_dir.join("index")).chain(shared).any(|file| holds(&file))
}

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

/// A repository a submodule update goes into that is there already: a submodule's checkout, or
/// the git folder a superproject keeps for one that is not checked out (the update takes it up
/// again, with everything in it). A submodule that is cloned anew brings nothing along.
#[derive(Clone, Debug)]
pub struct Inner {
    /// Where it is below the superproject (`vendor/lib`, `vendor/lib/deep`); one without a
    /// checkout by its name below the one that keeps it.
    pub path: String,
    /// Where git is asked about it: the checkout, else the git folder.
    pub dir: PathBuf,
    /// It is a git folder without a checkout.
    pub kept: bool,
    pub roots: RepoRoots,
    /// Its settings, as git reads them there.
    pub config: Config,
}

/// A folder git takes as a repository's own folder.
fn is_git_folder(dir: &Path) -> bool {
    dir.join("HEAD").is_file() && dir.join("config").is_file() && dir.join("objects").is_dir()
}

/// The names `.gitmodules` gives the submodules, by path: their git folders are kept by name.
fn names(top: &Path) -> HashMap<String, String> {
    let file = top.join(".gitmodules");
    let text = match std::fs::symlink_metadata(&file) {
        Ok(meta) if meta.is_file() && meta.len() <= 256 << 10 => std::fs::read_to_string(&file).unwrap_or_default(),
        _ => return HashMap::new(),
    };
    let mut out = HashMap::new();
    let mut name: Option<String> = None;
    for line in text.lines().map(str::trim) {
        if let Some(head) = line.strip_prefix('[') {
            name = head.strip_prefix("submodule").and_then(|rest| {
                let quoted = rest.trim().strip_suffix(']')?.trim();
                Some(quoted.strip_prefix('"')?.strip_suffix('"')?.to_string())
            });
            continue;
        }
        let (Some(of), Some((key, value))) = (&name, line.split_once('=')) else { continue };
        if key.trim() == "path" {
            let path = value.trim().trim_matches('"').replace('\\', "/");
            out.insert(path.trim_end_matches('/').to_string(), of.clone());
        }
    }
    out
}

/// A submodule's name as a path below `modules`: as git takes it, never out of there.
fn plain_name(name: &str) -> bool {
    !name.is_empty()
        && !name.contains([':', '\\'])
        && !name.chars().any(char::is_control)
        && name.split('/').all(|part| !matches!(part, "" | "." | ".."))
}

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

fn too_deep() -> GitError {
    GitError::Invalid("the repository's submodules are nested too deeply".into())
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

    /// What a write sets so that git, where it looks into submodules on its own (a stash does),
    /// runs no filter their settings name: those the repository itself has are its own, all others
    /// are off. An error when git would start where nobody can look.
    pub fn inner_pins(&self, checkout: &Checkout) -> Result<Vec<(String, String)>, GitError> {
        let mut drivers: BTreeSet<String> = BTreeSet::new();
        if may_hold_submodules(&checkout.roots) {
            self.inner_drivers(checkout, 0, &mut drivers)?;
        }
        let mut pins = Vec::new();
        for driver in drivers {
            for (name, blank) in [("clean", ""), ("smudge", ""), ("process", ""), ("required", "false")] {
                let key = format!("filter.{driver}.{name}");
                let value = checkout.config.get(&key).unwrap_or(blank).to_string();
                pins.push((key, value));
            }
        }
        Ok(pins)
    }

    fn inner_drivers(&self, checkout: &Checkout, depth: usize, drivers: &mut BTreeSet<String>) -> Result<(), GitError> {
        let top = &checkout.roots.top_level;
        let paths = self.gitlinks(top)?;
        if paths.len() > MAX_INNER {
            return Err(GitError::Invalid("the repository has too many submodules".into()));
        }
        for path in paths {
            let dir = top.join(native_path(&path));
            if !discover::has_git(&dir) {
                continue;
            }
            let inner = match self.probe(&dir)? {
                Probe::Checkout(c) => c,
                // Git refuses these by itself.
                Probe::None | Probe::Bare | Probe::NotTrusted { .. } => continue,
                Probe::Damaged { detail } | Probe::Failed { detail } => {
                    return Err(GitError::Invalid(format!("the submodule {path}: {detail}")));
                }
            };
            drivers.extend(inner.config.own_filters());
            if same_folder(&inner.roots.top_level, &dir) && may_hold_submodules(&inner.roots) {
                if depth == MAX_DEPTH {
                    return Err(too_deep());
                }
                self.inner_drivers(&inner, depth + 1, drivers)?;
            }
        }
        Ok(())
    }

    /// The repositories an update of `paths` (`--recursive`) goes into that are there already,
    /// each once. An error when one of them cannot be looked at.
    pub fn update_reaches(&self, checkout: &Checkout, paths: &[String]) -> Result<Vec<Inner>, GitError> {
        let mut out = Vec::new();
        self.reaches(&checkout.roots, paths, "", 0, &mut out)?;
        Ok(out)
    }

    /// Those of `paths` in the checkout of `roots`, and theirs below.
    fn reaches(
        &self,
        roots: &RepoRoots,
        paths: &[String],
        prefix: &str,
        depth: usize,
        out: &mut Vec<Inner>,
    ) -> Result<(), GitError> {
        let top = &roots.top_level;
        let named = names(top);
        for path in paths {
            let shown = format!("{prefix}{path}");
            let work = top.join(native_path(path));
            if discover::has_git(&work) {
                match self.probe(&work)? {
                    Probe::Checkout(c) if same_folder(&c.roots.top_level, &work) => {
                        if !self.known_inner(out, &c.roots.common_dir)? {
                            if depth == MAX_DEPTH {
                                return Err(too_deep());
                            }
                            let (roots, config) = (c.roots.clone(), c.config.clone());
                            out.push(Inner { path: shown.clone(), dir: work.clone(), kept: false, roots, config });
                            let inner = discover::submodule_paths(&c.roots.top_level);
                            self.reaches(&c.roots, &inner, &format!("{shown}/"), depth + 1, out)?;
                            self.kept_below(&c.roots.common_dir, &shown, depth + 1, out)?;
                        }
                        continue;
                    }
                    // Git refuses these by itself, or the folder is no submodule's own.
                    Probe::Checkout(_) | Probe::None | Probe::Bare | Probe::NotTrusted { .. } => {}
                    Probe::Damaged { detail } | Probe::Failed { detail } => {
                        return Err(GitError::Invalid(format!("the submodule {shown}: {detail}")));
                    }
                }
            }
            let name = named.get(path).filter(|n| plain_name(n)).unwrap_or(path);
            let kept = roots.common_dir.join("modules").join(native_path(name));
            if is_git_folder(&kept) {
                self.kept_folder(out, &shown, &kept, depth)?;
            }
        }
        Ok(())
    }

    /// A git folder kept for a submodule that is not checked out, and those it keeps itself.
    fn kept_folder(&self, out: &mut Vec<Inner>, shown: &str, dir: &Path, depth: usize) -> Result<(), GitError> {
        if self.known_inner(out, dir)? {
            return Ok(());
        }
        if let Err(detail) = reach::check(dir, self.home().as_deref()) {
            return Err(GitError::Invalid(format!("the submodule {shown}: {detail}")));
        }
        // Its files are not there: git is kept from looking for them.
        let folder = dir.to_string_lossy();
        let (git_dir, work_tree) = (format!("--git-dir={folder}"), format!("--work-tree={folder}"));
        let args = [git_dir.as_str(), &work_tree, "config", "--show-scope", "--show-origin", "--null", "--list"];
        let config = config::parse(&self.run(dir, &args, Kind::Read)?.ok()?.stdout)
            .map_err(|detail| GitError::Parse { command: "config".into(), detail })?;
        let roots =
            RepoRoots { top_level: dir.to_path_buf(), git_dir: dir.to_path_buf(), common_dir: dir.to_path_buf() };
        out.push(Inner { path: shown.to_string(), dir: dir.to_path_buf(), kept: true, roots, config });
        self.kept_below(dir, shown, depth + 1, out)
    }

    /// The git folders `common` keeps for submodules of its own: what they hold comes back with
    /// any commit that names them.
    fn kept_below(&self, common: &Path, shown: &str, depth: usize, out: &mut Vec<Inner>) -> Result<(), GitError> {
        if depth > MAX_DEPTH {
            return Err(too_deep());
        }
        // A name may have slashes: a folder that is no git folder is looked into, a few deep.
        let mut left: Vec<(PathBuf, String, usize)> = vec![(common.join("modules"), String::new(), 0)];
        while let Some((folder, name, levels)) = left.pop() {
            let Ok(entries) = std::fs::read_dir(&folder) else { continue };
            for entry in entries.flatten() {
                if !entry.file_type().is_ok_and(|t| t.is_dir()) {
                    continue;
                }
                let part = entry.file_name().to_string_lossy().into_owned();
                let name = if name.is_empty() { part } else { format!("{name}/{part}") };
                if is_git_folder(&entry.path()) {
                    self.kept_folder(out, &format!("{shown}/{name}"), &entry.path(), depth)?;
                } else if levels < MAX_DEPTH {
                    left.push((entry.path(), name, levels + 1));
                }
            }
        }
        Ok(())
    }

    /// The repository of the common git folder `common` is among them already; an error when
    /// there is no room for another.
    fn known_inner(&self, out: &[Inner], common: &Path) -> Result<bool, GitError> {
        if out.iter().any(|i| same_folder(&i.roots.common_dir, common)) {
            return Ok(true);
        }
        if out.len() == MAX_INNER {
            return Err(GitError::Invalid("the repository has too many submodules".into()));
        }
        Ok(false)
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
        let far = self.far_inside(&dir)?;
        let mut args =
            vec!["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=normal", "--ignore-submodules=dirty"];
        args.extend(far.iter().map(String::as_str));
        let out = self.execute(self.read_spec(&dir, &args).limit(LONG_READ_TIMEOUT))?.ok()?.stdout;
        let mut status =
            porcelain::status_v2(&out).map_err(|detail| GitError::Parse { command: "status".into(), detail })?;
        self.settle_lfs(&dir, &mut status)?;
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

    /// Of `paths` (submodules at another commit than the recorded one), those the last operation
    /// that moved HEAD left behind. Work inside a submodule, or a branch checked out there, is the
    /// user's own and is not "behind".
    pub fn submodules_behind(&self, checkout: &Checkout, paths: &[String]) -> Result<Vec<String>, GitError> {
        let paths = &paths[..paths.len().min(MAX_SUBMODULES)];
        let top = &checkout.roots.top_level;
        // HEAD never moved, or its past is gone: nothing was left behind.
        let Some(past) = (if paths.is_empty() { None } else { self.before_last_move(&checkout.roots)? }) else {
            return Ok(Vec::new());
        };
        let mut before = HashMap::new();
        let mut left = paths;
        while !left.is_empty() {
            let mut bytes = 0;
            let fits = |path: &&String| {
                bytes += path.len() + 1;
                bytes <= NAMED_BYTES
            };
            let (part, rest) = left.split_at(left.iter().take_while(fits).count().max(1));
            let mut args = vec!["--literal-pathspecs", "ls-tree", "-z", &past, "--"];
            args.extend(part.iter().map(String::as_str));
            match self.execute(self.read_spec(top, &args))? {
                out if out.success() => before.extend(recorded(&out.stdout)),
                _ => return Ok(Vec::new()),
            }
            left = rest;
        }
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
        let read = git.status_read(&repo, false).unwrap();
        assert!(read.changes.is_empty(), "{read:?}");
        let mut changes = read.changes;
        mark_submodules(&mut changes, vec![("vendor/lib".into(), work(&git))]);
        assert_eq!((changes.len(), changes[0].group, changes[0].letter), (1, Group::Unstaged, 'M'));
        let state = changes[0].submodule.clone().unwrap();
        assert_eq!((state.from.as_ref(), state.to.as_ref(), state.dirty), (Some(&at), Some(&at), true));
        // At another commit: one entry, with where it is now.
        std::fs::write(sub.join("a.txt"), "a\n").unwrap();
        commit_all(&git, &sub, "moved on");
        let mut changes = git.status_read(&repo, false).unwrap().changes;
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
    fn an_update_reaches_the_submodules_there_and_the_git_folders_kept_for_them() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = with_submodules(&git, tmp.path());
        let reached = |git: &Git| {
            let c = git.checkout(&repo).unwrap();
            let found = git.update_reaches(&c, &["vendor/lib".to_string()]).unwrap();
            found.into_iter().map(|i| (i.path, i.kept)).collect::<Vec<_>>()
        };
        assert_eq!(reached(&git), [("vendor/lib".to_string(), false), ("vendor/lib/deep".to_string(), false)]);
        // Not checked out: its git folder is taken up again by the update, with the one it keeps.
        git_ok(&git, &repo, &["submodule", "deinit", "-q", "-f", "vendor/lib"]);
        assert_eq!(reached(&git), [("vendor/lib".to_string(), true), ("vendor/lib/deep".to_string(), true)]);
        let c = git.checkout(&repo).unwrap();
        let kept = git.update_reaches(&c, &["vendor/lib".to_string()]).unwrap();
        assert!(kept[0].config.get("remote.origin.url").is_some(), "its own settings");
        assert!(git.update_reaches(&c, &["src".to_string()]).unwrap().is_empty(), "nothing there");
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
        let mut read = git.status_read(&repo, false).unwrap();
        git.count_changes(&repo, &mut read.changes, &crate::status::LineCache::default(), &|_| false).unwrap();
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

    #[test]
    fn a_rebase_is_one_operation_however_often_it_moves_head() {
        let Some(git) = git() else { return };
        for (name, commits, pull) in
            [("ff", 0, true), ("one", 1, true), ("two", 2, true), ("rebase-one", 1, false), ("rebase-two", 2, false)]
        {
            let tmp = tempfile::tempdir().unwrap();
            let allow = ["-c", "protocol.file.allow=always"];
            let lib = init_repo(&git, &tmp.path().join("lib"));
            let up = init_repo(&git, &tmp.path().join("up"));
            let url = lib.display().to_string();
            git_ok(&git, &up, &[&allow[..], &["submodule", "add", "-q", &url, "sub"]].concat());
            commit_all(&git, &up, "submodule");
            let repo = tmp.path().join("repo");
            let (from, to) = (up.display().to_string(), repo.display().to_string());
            git_ok(&git, tmp.path(), &[&allow[..], &["clone", "-q", "--recurse-submodules", &from, &to]].concat());
            // Upstream takes a newer commit of the submodule.
            std::fs::write(up.join("sub").join("a.txt"), "a\n").unwrap();
            commit_all(&git, &up.join("sub"), "newer");
            commit_all(&git, &up, "bump");
            let mine = |at: usize| {
                std::fs::write(repo.join(format!("mine{at}.txt")), "m\n").unwrap();
                commit_all(&git, &repo, &format!("mine {at}"));
            };
            (0..commits).for_each(mine);
            // What the move brings is recorded, and the submodule stays.
            git_ok(&git, &repo, &["config", "submodule.recurse", "false"]);
            let paths = vec!["sub".to_string()];
            let behind = |git: &Git| git.submodules_behind(&git.checkout(&repo).unwrap(), &paths).unwrap();
            if pull {
                git_ok(&git, &repo, &["pull", "-q", "--rebase=merges", "--no-recurse-submodules"]);
            } else {
                git_ok(&git, &repo, &["fetch", "-q", "--no-recurse-submodules"]);
                git_ok(&git, &repo, &["rebase", "-q", "origin/main"]);
            }
            assert_eq!(behind(&git), ["sub"], "{name}");
            // More than fit on a command line.
            let mut many: Vec<String> = (0..300).map(|i| format!("{}/{i}", "x".repeat(300))).collect();
            many.insert(0, "sub".into());
            assert_eq!(git.submodules_behind(&git.checkout(&repo).unwrap(), &many).unwrap(), ["sub"], "{name}");
            // Another commit is the last operation then.
            mine(9);
            assert!(behind(&git).is_empty(), "{name}");
        }
    }
}
