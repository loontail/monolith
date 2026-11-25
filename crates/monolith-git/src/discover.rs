//! Finding the repositories in a project's folder (W4-04; docs/design/ide-layout.md §6.1),
//! with no network and no git process: a walk of the folder for `.git` entries.
//!
//! - Up to [`MAX_DEPTH`] levels below the folder, every folder with a `.git` (a directory,
//!   or a file for worktrees and submodules) is a repository.
//! - The walk skips hidden folders, the heavy ones ([`SKIPPED`]) and what `.gitignore`,
//!   `.git/info/exclude` and the parents' ignore files exclude. It never follows links,
//!   never opens a file but `.gitmodules`, and stops after [`MAX_VISITS`] folders.
//! - A repository listed in its parent's `.gitmodules` is a submodule; any other is nested.
//!
//! The repository the folder itself is in (`.git` above it) comes from `git rev-parse`
//! ([`crate::Git::repo_roots`]), by the caller.

use std::path::{Component, Path, PathBuf};

/// Levels below the project folder searched.
pub const MAX_DEPTH: usize = 4;
/// Folders visited at most (a huge tree stops early; the list says so).
pub const MAX_VISITS: usize = 20_000;
/// Folders never entered, at any depth.
pub const SKIPPED: &[&str] = &["node_modules", "target", ".venv", "venv", "__pycache__", "bower_components"];

/// The largest `.git` file read.
const MAX_GITFILE: u64 = 4 << 10;

/// How a found repository sits in its folder.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FoundKind {
    /// Listed in its parent repository's `.gitmodules`.
    Submodule,
    /// Any other repository below the folder.
    Nested,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FoundRepo {
    /// The repository's folder (its work tree).
    pub path: PathBuf,
    pub kind: FoundKind,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Found {
    /// In walk order (shallow first).
    pub repos: Vec<FoundRepo>,
    /// The walk stopped at [`MAX_VISITS`] before seeing everything.
    pub partial: bool,
}

/// True when `dir` holds a `.git` folder or file (never followed).
pub fn has_git(dir: &Path) -> bool {
    std::fs::symlink_metadata(dir.join(".git")).is_ok_and(|m| m.is_dir() || m.is_file())
}

/// The git folder that `dir`'s own `.git` names (a folder, or a file with `gitdir:`), as git
/// prints it. Git is not asked, so this says nothing about whether it accepts the folder.
pub fn git_dir(dir: &Path) -> Option<PathBuf> {
    let dot = dir.join(".git");
    let meta = std::fs::symlink_metadata(&dot).ok()?;
    if meta.is_dir() {
        return Some(dot);
    }
    if !meta.is_file() || meta.len() > MAX_GITFILE {
        return None;
    }
    let text = std::fs::read_to_string(&dot).ok()?;
    let named = crate::native_path(text.strip_prefix("gitdir:")?.trim());
    let mut out = PathBuf::new();
    for part in dir.join(named).components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            part => out.push(part),
        }
    }
    Some(out)
}

/// The git folder the checkout at `dir` shares with the other worktrees of its repository, as its
/// own `.git` says. Git is not asked.
pub fn common_dir(dir: &Path) -> Option<PathBuf> {
    let git_dir = git_dir(dir)?;
    let Ok(named) = std::fs::read_to_string(git_dir.join("commondir")) else { return Some(git_dir) };
    let mut out = PathBuf::new();
    for part in git_dir.join(crate::native_path(named.trim())).components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            part => out.push(part),
        }
    }
    Some(out)
}

/// The nearest folder from `dir` up that holds a `.git`.
pub fn nearest(dir: &Path) -> Option<&Path> {
    dir.ancestors().find(|d| has_git(d))
}

/// The submodule paths `.gitmodules` of `repo` lists (relative, forward slashes). A path that
/// leads out of the repository is none.
pub fn submodule_paths(repo: &Path) -> Vec<String> {
    let file = repo.join(".gitmodules");
    let Ok(meta) = std::fs::symlink_metadata(&file) else { return Vec::new() };
    if !meta.is_file() || meta.len() > 256 << 10 {
        return Vec::new();
    }
    let text = std::fs::read_to_string(&file).unwrap_or_default();
    text.lines()
        .filter_map(|line| {
            let (key, value) = line.trim().split_once('=')?;
            (key.trim() == "path").then(|| value.trim().trim_matches('"').replace('\\', "/"))
        })
        .map(|p| p.trim_end_matches('/').to_string())
        .filter(|p| !p.contains(':') && p.split('/').all(|part| !matches!(part, "" | "." | "..")))
        .collect()
}

/// The repositories below `folder` (not `folder` itself), up to [`MAX_DEPTH`] levels deep.
pub fn find_repos(folder: &Path) -> Found {
    find_repos_except(folder, |_| false)
}

/// [`find_repos`] without the folders `skip` names: they are not entered or listed.
pub fn find_repos_except(folder: &Path, skip: impl Fn(&Path) -> bool + Send + Sync + 'static) -> Found {
    let mut walker = ignore::WalkBuilder::new(folder);
    walker
        .max_depth(Some(MAX_DEPTH))
        .hidden(true)
        .ignore(false)
        .git_global(false)
        .git_ignore(true)
        .git_exclude(true)
        .require_git(false)
        .parents(true)
        .follow_links(false)
        .filter_entry(move |e| {
            e.file_type().is_some_and(|t| t.is_dir())
                && !SKIPPED.iter().any(|s| e.file_name().to_string_lossy().eq_ignore_ascii_case(s))
                && !skip(e.path())
        });
    let mut found = Found::default();
    let mut visits = 0usize;
    // Submodule paths of each repository seen so far (absolute, lowercased on Windows).
    let mut submodules: Vec<String> = submodule_paths(folder)
        .into_iter()
        .map(|p| key(&folder.join(p.replace('/', std::path::MAIN_SEPARATOR_STR))))
        .collect();
    for entry in walker.build() {
        let Ok(entry) = entry else { continue };
        if entry.depth() == 0 {
            continue;
        }
        visits += 1;
        if visits > MAX_VISITS {
            found.partial = true;
            break;
        }
        let dir = entry.path();
        if !has_git(dir) {
            continue;
        }
        let kind = if submodules.contains(&key(dir)) { FoundKind::Submodule } else { FoundKind::Nested };
        submodules.extend(
            submodule_paths(dir).into_iter().map(|p| key(&dir.join(p.replace('/', std::path::MAIN_SEPARATOR_STR)))),
        );
        found.repos.push(FoundRepo { path: dir.to_path_buf(), kind });
    }
    found
}

fn key(path: &Path) -> String {
    let s = path.to_string_lossy().replace('/', "\\");
    let s = s.trim_end_matches('\\');
    if cfg!(windows) { s.to_lowercase() } else { s.to_string() }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    fn repo(dir: &Path) {
        std::fs::create_dir_all(dir.join(".git")).unwrap();
    }

    #[test]
    fn finds_nested_repositories_and_submodules_and_skips_heavy_and_ignored_folders() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("proj");
        repo(&root);
        std::fs::write(root.join(".gitignore"), "build/\n").unwrap();
        std::fs::write(root.join(".gitmodules"), "[submodule \"lib\"]\n\tpath = vendor/lib\n\turl = ../lib\n").unwrap();
        // A submodule's .git is a file.
        std::fs::create_dir_all(root.join("vendor").join("lib")).unwrap();
        std::fs::write(root.join("vendor").join("lib").join(".git"), "gitdir: ../../.git/modules/lib\n").unwrap();
        repo(&root.join("tools").join("helper"));
        repo(&root.join("a").join("b").join("c").join("deep"));
        repo(&root.join("a").join("b").join("c").join("d").join("too-deep"));
        repo(&root.join("node_modules").join("pkg"));
        repo(&root.join("crates").join("x").join("target").join("y"));
        repo(&root.join("build").join("gen"));
        repo(&root.join(".cache").join("hidden"));

        let skip = root.join("tools");
        let without = find_repos_except(&root, move |dir| dir == skip);
        assert!(!without.repos.is_empty() && without.repos.iter().all(|r| !r.path.ends_with("helper")));

        let found = find_repos(&root);
        let mut names: Vec<(String, FoundKind)> = found
            .repos
            .iter()
            .map(|r| (r.path.strip_prefix(&root).unwrap().to_string_lossy().replace('\\', "/"), r.kind))
            .collect();
        names.sort_by(|a, b| a.0.cmp(&b.0));
        assert_eq!(
            names,
            [
                ("a/b/c/deep".to_string(), FoundKind::Nested),
                ("tools/helper".to_string(), FoundKind::Nested),
                ("vendor/lib".to_string(), FoundKind::Submodule),
            ]
        );
        assert!(!found.partial);
        assert_eq!(submodule_paths(&root), ["vendor/lib"]);
        assert!(has_git(&root) && !has_git(&root.join("tools")));
        let listed = ["../out", "/abs", "C:/x", "a/../../b", ".", "ok/", "-x"];
        let text: String = listed.iter().map(|p| format!("[submodule \"{p}\"]\n\tpath = {p}\n")).collect();
        std::fs::write(root.join(".gitmodules"), text).unwrap();
        assert_eq!(submodule_paths(&root), ["ok", "-x"]);
    }

    #[test]
    fn the_git_folder_a_checkout_names_is_the_one_git_prints() {
        let Some(git) = crate::testing::git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = crate::testing::init_repo(&git, &tmp.path().join("repo"));
        let linked = tmp.path().join("linked");
        crate::testing::git_ok(&git, &repo, &["worktree", "add", "-q", "-b", "x", &linked.display().to_string()]);
        let asked = |dir: &Path| git.checkout(dir).unwrap().roots.git_dir.clone();
        for dir in [&repo, &linked] {
            assert!(crate::same_path(&git_dir(dir).unwrap(), &asked(dir)), "{dir:?}");
            let common = git.checkout(dir).unwrap().roots.common_dir.clone();
            assert!(crate::same_path(&common_dir(dir).unwrap(), &common), "{dir:?}");
        }
        // Relative, as a submodule's is.
        let sub = repo.join("vendor").join("lib");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join(".git"), "gitdir: ../.././.git/modules/lib\n").unwrap();
        assert_eq!(git_dir(&sub).unwrap(), repo.join(".git").join("modules").join("lib"));
        assert_eq!(git_dir(&repo.join("src")), None);
        std::fs::write(sub.join(".git"), "nothing").unwrap();
        assert_eq!(git_dir(&sub), None);
        assert_eq!(nearest(&sub.join("deeper")), Some(sub.as_path()));
        assert_eq!(nearest(&repo.join("src")), Some(repo.as_path()));
        assert_eq!(nearest(tmp.path()), nearest(tmp.path().parent().unwrap()));
    }

    #[test]
    fn a_folder_without_repositories_finds_none() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(tmp.path().join("x").join("y")).unwrap();
        assert_eq!(find_repos(tmp.path()), Found::default());
    }
}
