//! Finding the repositories in a project's folder,
//! with no network and no git process: a walk of the folder for `.git` entries.
//!
//! - Up to [`MAX_DEPTH`] levels below the folder, every folder with a `.git` (a directory,
//!   or a file for worktrees and submodules) is a repository.
//! - The walk skips hidden folders, the heavy ones ([`SKIPPED`]) and what `.gitignore`,
//!   `.git/info/exclude` and the parents' ignore files exclude. It never follows links, never to
//!   another computer ([`reach`]), and stops after [`MAX_VISITS`] folders.
//! - A repository listed in its parent's `.gitmodules` is a submodule; any other is nested.
//!
//! The repository the folder itself is in (`.git` above it) comes from `git rev-parse`
//! ([`crate::Git::repo_roots`]), by the caller.

use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use ignore::gitignore::{Gitignore, GitignoreBuilder};

use crate::reach;

/// Levels below the project folder searched.
pub const MAX_DEPTH: usize = 4;
/// Folders visited at most (a huge tree stops early; the list says so).
pub const MAX_VISITS: usize = 20_000;
/// A look for repositories on other computers: levels, folders visited at most, and how many it
/// names.
const FAR_DEPTH: usize = 16;
const FAR_VISITS: usize = 5_000;
const MAX_FAR: usize = 100;
/// Folders never entered, at any depth.
pub const SKIPPED: &[&str] = &["node_modules", "target", ".venv", "venv", "__pycache__", "bower_components"];

/// The largest `.git` file read.
const MAX_GITFILE: u64 = 4 << 10;
/// The most of `packed-refs` read for a detached HEAD's tag.
const MAX_PACKED: u64 = 8 << 20;
/// Entries of `refs/tags` looked at for a detached HEAD's tag.
const MAX_TAG_FILES: usize = 2_000;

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

/// What the HEAD of the checkout at `dir` names, as its files say (git is not asked): the branch,
/// else the tag a detached HEAD is exactly at ([`tag_at`]), else the first digits of its commit;
/// `None` where it says neither (a repository that keeps its names elsewhere).
pub fn head_name(dir: &Path) -> Option<String> {
    use std::io::Read as _;
    let mut text = String::new();
    std::fs::File::open(git_dir(dir)?.join("HEAD")).ok()?.take(MAX_GITFILE).read_to_string(&mut text).ok()?;
    let head = text.trim();
    match head.strip_prefix("ref: refs/heads/") {
        Some(".invalid") => None,
        Some(branch) => Some(branch.to_string()),
        None if crate::checks::is_commit_id(head) => {
            Some(tag_at(dir, head).unwrap_or_else(|| crate::state::short(head)))
        }
        None => None,
    }
}

/// The tag at the commit `oid` in the repository of the checkout at `dir`, as its files keep it
/// (git is not asked): a line of `packed-refs`, an annotated tag's by the commit under it, or a
/// tag's own file that names the commit (its own file wins over its packed line, as in git). An
/// annotated tag in a file of its own names its tag object, which is not read: it is not found.
/// Of several, the first by name.
pub fn tag_at(dir: &Path, oid: &str) -> Option<String> {
    use std::collections::BTreeMap;
    use std::io::Read as _;
    let common = common_dir(dir)?;
    // Each tag's name, and whether it is at the commit.
    let mut tags: BTreeMap<String, bool> = BTreeMap::new();
    let mut packed = String::new();
    if let Ok(file) = std::fs::File::open(common.join("packed-refs")) {
        // What could not be read is no tag.
        let _ = file.take(MAX_PACKED).read_to_string(&mut packed);
    }
    let mut last: Option<String> = None;
    for line in packed.lines() {
        if let Some(peeled) = line.strip_prefix('^') {
            // The commit the annotated tag of the line before is at.
            if let Some(name) = last.take() {
                tags.insert(name, peeled.trim().eq_ignore_ascii_case(oid));
            }
            continue;
        }
        last = None;
        let Some((id, name)) = line.split_once(' ') else { continue };
        let Some(name) = name.trim().strip_prefix("refs/tags/") else { continue };
        tags.insert(name.to_string(), id.eq_ignore_ascii_case(oid));
        last = Some(name.to_string());
    }
    let mut folders = vec![(common.join("refs").join("tags"), String::new())];
    let mut seen = 0;
    while let Some((folder, prefix)) = folders.pop() {
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            seen += 1;
            if seen > MAX_TAG_FILES {
                break;
            }
            let Ok(meta) = std::fs::symlink_metadata(entry.path()) else { continue };
            let name = format!("{prefix}{}", entry.file_name().to_string_lossy());
            if meta.is_dir() {
                folders.push((entry.path(), format!("{name}/")));
            } else if meta.is_file() && meta.len() <= MAX_GITFILE {
                let text = std::fs::read_to_string(entry.path()).unwrap_or_default();
                tags.insert(name, text.trim().eq_ignore_ascii_case(oid));
            }
        }
    }
    tags.into_iter().find_map(|(name, at)| at.then_some(name))
}

/// The git folder the checkout at `dir` shares with the other worktrees of its repository, as its
/// own `.git` says, when it is on this computer. Git is not asked.
pub fn common_dir(dir: &Path) -> Option<PathBuf> {
    let near = reach::real(dir);
    let git_dir = reach::follow(&git_dir(dir)?, &near)?;
    match crate::state::small(&git_dir.join("commondir")) {
        Some(text) => reach::follow(&git_dir.join(crate::native_path(text.trim())), &near),
        None => Some(git_dir),
    }
}

/// What `info/exclude` of the repository at `dir` ignores, when its git folder is on this computer.
fn excludes(dir: &Path) -> Option<Gitignore> {
    let mut builder = GitignoreBuilder::new(dir);
    builder.add(reach::follow(&common_dir(dir)?.join("info").join("exclude"), &reach::real(dir))?);
    builder.build().ok().filter(|rules| !rules.is_empty())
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

/// A walk of the folders below one, without those the repositories around and in it ignore.
struct Walk {
    walk: ignore::Walk,
    /// The walker itself would follow a `.git` file wherever it leads: what `info/exclude` says is
    /// looked up here.
    excluded: Arc<Mutex<Vec<Gitignore>>>,
}

impl Walk {
    /// `enter` says which folders; hidden ones only with `hidden`.
    fn new(folder: &Path, depth: usize, hidden: bool, enter: impl Fn(&Path) -> bool + Send + Sync + 'static) -> Walk {
        let excluded: Arc<Mutex<Vec<Gitignore>>> =
            Arc::new(Mutex::new(nearest(folder).and_then(excludes).into_iter().collect()));
        let rules = Arc::clone(&excluded);
        let is_excluded = move |dir: &Path| {
            lock(&rules).iter().any(|r| dir.starts_with(r.path()) && r.matched(dir, true).is_ignore())
        };
        let mut walker = ignore::WalkBuilder::new(folder);
        walker
            .max_depth(Some(depth))
            .hidden(!hidden)
            .ignore(false)
            .git_global(false)
            .git_ignore(true)
            .git_exclude(false)
            .require_git(false)
            .parents(true)
            .follow_links(false)
            .filter_entry(move |e| {
                e.file_type().is_some_and(|t| t.is_dir()) && enter(e.path()) && !is_excluded(e.path())
            });
        Walk { walk: walker.build(), excluded }
    }
}

impl Iterator for Walk {
    type Item = PathBuf;

    /// The next folder; what its repository ignores is left out from then on.
    fn next(&mut self) -> Option<PathBuf> {
        let entry = self.walk.by_ref().flatten().find(|e| e.depth() > 0)?;
        if has_git(entry.path()) {
            lock(&self.excluded).extend(excludes(entry.path()));
        }
        Some(entry.into_path())
    }
}

fn is_named(dir: &Path, names: &[&str]) -> bool {
    dir.file_name().is_some_and(|name| names.iter().any(|n| name.to_string_lossy().eq_ignore_ascii_case(n)))
}

/// The folders in the checkout at `top` whose repository is on another computer (relative, forward
/// slashes), as far as a quick look finds them: submodules, and what is not ignored. Git would look
/// there when it lists changes.
pub fn far_repos(top: &Path) -> Vec<String> {
    let far = |dir: &Path| std::fs::symlink_metadata(dir.join(".git")).is_ok() && reach::check(dir, None).is_err();
    let mut out: BTreeSet<String> =
        submodule_paths(top).into_iter().filter(|p| far(&top.join(crate::native_path(p)))).collect();
    for dir in Walk::new(top, FAR_DEPTH, true, |dir| !is_named(dir, &[".git"])).take(FAR_VISITS) {
        if far(&dir)
            && let Ok(rel) = dir.strip_prefix(top)
        {
            let parts: Vec<_> = rel.components().map(|c| c.as_os_str().to_string_lossy()).collect();
            out.insert(parts.join("/"));
        }
    }
    out.into_iter().take(MAX_FAR).collect()
}

/// [`find_repos`] without the folders `skip` names: they are not entered or listed.
pub fn find_repos_except(folder: &Path, skip: impl Fn(&Path) -> bool + Send + Sync + 'static) -> Found {
    let walk = Walk::new(folder, MAX_DEPTH, false, move |dir| !is_named(dir, SKIPPED) && !skip(dir));
    let mut found = Found::default();
    let mut visits = 0usize;
    // Submodule paths of each repository seen so far (absolute, lowercased on Windows).
    let mut submodules: Vec<String> = submodule_paths(folder)
        .into_iter()
        .map(|p| key(&folder.join(p.replace('/', std::path::MAIN_SEPARATOR_STR))))
        .collect();
    for dir in walk {
        visits += 1;
        if visits > MAX_VISITS {
            found.partial = true;
            break;
        }
        if !has_git(&dir) {
            continue;
        }
        let kind = if submodules.contains(&key(&dir)) { FoundKind::Submodule } else { FoundKind::Nested };
        submodules.extend(
            submodule_paths(&dir).into_iter().map(|p| key(&dir.join(p.replace('/', std::path::MAIN_SEPARATOR_STR)))),
        );
        found.repos.push(FoundRepo { path: dir, kind });
    }
    found
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn key(path: &Path) -> String {
    let s = path.to_string_lossy().replace('/', "\\");
    let s = s.trim_end_matches('\\');
    if crate::FOLDS_CASE { s.to_lowercase() } else { s.to_string() }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    fn repo(dir: &Path) {
        std::fs::create_dir_all(dir.join(".git")).unwrap();
    }

    #[test]
    fn heads_name_their_branch_or_commit_without_git() {
        let tmp = crate::testing::tempdir();
        let (plain, linked) = (tmp.path().join("plain"), tmp.path().join("linked"));
        repo(&plain);
        let head = |text: &str| std::fs::write(plain.join(".git").join("HEAD"), text).unwrap();
        head("ref: refs/heads/development\n");
        assert_eq!(head_name(&plain).as_deref(), Some("development"));
        head(&format!("{}\n", "ab12".repeat(10)));
        assert_eq!(head_name(&plain).as_deref(), Some("ab12ab1"));
        // At a tag it is named by the tag.
        let tags = plain.join(".git").join("refs").join("tags").join("release");
        std::fs::create_dir_all(&tags).unwrap();
        std::fs::write(tags.join("v2"), format!("{}\n", "ab12".repeat(10))).unwrap();
        assert_eq!(head_name(&plain).as_deref(), Some("release/v2"));
        head("ref: refs/heads/.invalid\n");
        assert_eq!(head_name(&plain), None);
        // A worktree's own HEAD, through its `.git` file.
        let admin = plain.join(".git").join("worktrees").join("linked");
        std::fs::create_dir_all(&admin).unwrap();
        std::fs::write(admin.join("HEAD"), "ref: refs/heads/task/x\n").unwrap();
        std::fs::create_dir_all(&linked).unwrap();
        std::fs::write(linked.join(".git"), format!("gitdir: {}\n", admin.display())).unwrap();
        assert_eq!(head_name(&linked).as_deref(), Some("task/x"));
        assert_eq!(head_name(tmp.path()), None);
    }

    #[test]
    fn a_tag_at_a_commit_is_found_in_its_files_packed_or_its_own() {
        let tmp = crate::testing::tempdir();
        let dir = tmp.path().join("repo");
        repo(&dir);
        let (at, other, object) = ("c0ffee".repeat(7)[..40].to_string(), "1".repeat(40), "2".repeat(40));
        assert_eq!(tag_at(&dir, &at), None);
        // A light tag of another commit; an annotated one at it, by the line under it.
        let packed = format!(
            "# pack-refs with: peeled fully-peeled sorted\n{other} refs/tags/v1\n{object} refs/tags/v2\n^{at}\n{at} refs/heads/main\n"
        );
        std::fs::write(dir.join(".git").join("packed-refs"), packed).unwrap();
        assert_eq!(tag_at(&dir, &at).as_deref(), Some("v2"));
        assert_eq!(tag_at(&dir, &other).as_deref(), Some("v1"));
        assert_eq!(tag_at(&dir, &object), None);
        // Its own file moved v2 elsewhere; a light tag of its own names the commit.
        let tags = dir.join(".git").join("refs").join("tags");
        std::fs::create_dir_all(&tags).unwrap();
        std::fs::write(tags.join("v2"), format!("{other}\n")).unwrap();
        std::fs::write(tags.join("v3"), format!("{}\n", at.to_uppercase())).unwrap();
        assert_eq!(tag_at(&dir, &at).as_deref(), Some("v3"));
        assert_eq!(tag_at(&dir, &other).as_deref(), Some("v1"));
    }

    #[test]
    fn finds_nested_repositories_and_submodules_and_skips_heavy_and_ignored_folders() {
        let tmp = crate::testing::tempdir();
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
        // What a repository's own list leaves out, at any level.
        std::fs::create_dir_all(root.join(".git").join("info")).unwrap();
        std::fs::write(root.join(".git").join("info").join("exclude"), "/left-out/\n").unwrap();
        repo(&root.join("left-out").join("x"));
        let helper = root.join("tools").join("helper");
        std::fs::create_dir_all(helper.join(".git").join("info")).unwrap();
        std::fs::write(helper.join(".git").join("info").join("exclude"), "gen\n").unwrap();
        repo(&helper.join("gen"));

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
        let tmp = crate::testing::tempdir();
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

    /// Git itself would look there for half a minute, and sign in as the user.
    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn a_folder_that_leads_to_another_computer_is_left_out_of_the_changes() {
        use crate::testing::far;
        let Some(git) = crate::testing::git() else { return };
        let tmp = crate::testing::tempdir();
        let repo = crate::testing::init_repo(&git, &tmp.path().join("repo"));
        std::fs::write(repo.join(".gitmodules"), "[submodule \"s\"]\n\tpath = a/b/c/d/e/sub\n").unwrap();
        crate::testing::commit_all(&git, &repo, "submodules");
        let lead = |rel: &str, file: &str, text: &str| {
            let dir = repo.join(crate::native_path(rel));
            std::fs::create_dir_all(dir.join(file).parent().unwrap()).unwrap();
            std::fs::write(dir.join("x.txt"), "x\n").unwrap();
            std::fs::write(dir.join(file), text).unwrap();
        };
        lead("near", "y.txt", "y\n");
        let gitdir = |n: u8| format!("gitdir: {}\n", far(n, "share/x"));
        lead("[n]", ".git", &gitdir(120));
        lead(".hid/den", ".git", &gitdir(121));
        lead("common", ".git/commondir", &format!("{}\n", far(122, "share/x")));
        lead("de/e/e/e/e/e/ep", ".git", &gitdir(125));
        lead("a/b/c/d/e/sub", ".git", &gitdir(123));
        // Ignored: git does not look there either.
        lead("target/n", ".git", &gitdir(124));
        assert_eq!(far_repos(&repo), [".hid/den", "[n]", "a/b/c/d/e/sub", "common", "de/e/e/e/e/e/ep"]);
        let started = std::time::Instant::now();
        assert!(["[n]", ".hid/den", "common"].iter().all(|rel| common_dir(&repo.join(rel)).is_none()));
        let paths = |changes: Vec<String>| changes.into_iter().filter(|p| !p.starts_with("near/")).collect::<Vec<_>>();
        for coarse in [false, true] {
            let read = git.status_read(&repo, coarse).unwrap();
            assert!(paths(read.changes.into_iter().map(|c| c.path).collect()).is_empty(), "{coarse}");
        }
        assert!(paths(git.status(&repo).unwrap().untracked).is_empty());
        let mut read = git.status_read(&repo, false).unwrap();
        git.count_changes(&repo, &mut read.changes, &crate::status::LineCache::default(), &|_| false).unwrap();
        assert!(started.elapsed() < std::time::Duration::from_secs(15), "{:?}", started.elapsed());
    }

    #[test]
    fn a_folder_without_repositories_finds_none() {
        let tmp = crate::testing::tempdir();
        std::fs::create_dir_all(tmp.path().join("x").join("y")).unwrap();
        assert_eq!(find_repos(tmp.path()), Found::default());
    }
}
