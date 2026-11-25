//! What git says of a folder: a checkout, or why it is none
//! (docs/design/redesign/git.md 2.3, 6.6).
//!
//! Git is not started where something it would open is on another computer ([`reach`]). The
//! answer is remembered together with everything it depends on: the `.git` entry (its content
//! when it is a file), `HEAD`, the repository's own settings with the files they include, the
//! links of a linked worktree, the object stores it borrows from, and the size and time of the
//! user's own settings (also of those that are not there yet). While none of that changed no
//! process runs; any change asks git again. The repository's files are compared by content, since
//! whoever writes them can also set their times.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::SystemTime;

use sha2::{Digest, Sha256};

use crate::config::{self, Config};
use crate::discover;
use crate::invocation::Kind;
use crate::reach::{self, MAX_SETTINGS};
use crate::run::{Git, GitError, RunOut};
use crate::text;
use crate::{RepoRoots, native_path, path_text, same_folder};

/// A folder that git works in.
#[derive(Debug)]
pub struct Checkout {
    pub roots: RepoRoots,
    /// The settings that apply there.
    pub config: Config,
    /// What a read sets on the command line ([`Config::pins`]).
    pins: Vec<(String, String)>,
    /// What a write sets: files the settings name on another computer are the user's own.
    path_pins: Vec<(String, String)>,
    marks: Marks,
    /// Everything stayed as it was while git was asked: the answer may be used again.
    kept: bool,
}

/// Files the answer depends on, by what [`path_text`] says of them: whether the repository
/// decides them, and how they were.
#[derive(Debug, Default)]
struct Marks(HashMap<String, (PathBuf, bool, Mark)>);

/// What git says of a folder.
#[derive(Clone, Debug)]
pub enum Probe {
    Checkout(Arc<Checkout>),
    /// No repository in this folder or above it.
    None,
    /// A repository without a work tree.
    Bare,
    /// The folder belongs to another user, so git refuses to work in it.
    NotTrusted {
        path: PathBuf,
        /// What git suggests for `safe.directory` (a path, or `%(prefix)///server/share`).
        value: String,
    },
    /// Something that looks like a repository, which git cannot read.
    Damaged {
        detail: String,
    },
    /// Git refuses for another reason.
    Failed {
        detail: String,
    },
}

/// The state of one file the answer depends on.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Mark {
    Missing,
    Folder,
    Content([u8; 32]),
    /// The user's own file: its size and time.
    Stat(u64, Option<SystemTime>),
    /// A file of the repository nobody can say anything of: it may be another one any time.
    Unknown,
}

/// How often git is asked again when the files change meanwhile.
const ATTEMPTS: usize = 3;

/// The hash of a file, unless it is too large for what is read here.
fn content(path: &Path) -> Option<[u8; 32]> {
    let mut file = std::fs::File::open(path).ok()?.take(MAX_SETTINGS + 1);
    let mut hash = Sha256::new();
    let mut chunk = vec![0u8; 64 << 10];
    let mut left = MAX_SETTINGS;
    loop {
        let n = file.read(&mut chunk).ok()?;
        if n == 0 {
            return Some(hash.finalize().into());
        }
        left = left.checked_sub(n as u64)?;
        hash.update(&chunk[..n]);
    }
}

fn mark(path: &Path, own: bool) -> Mark {
    let Ok(meta) = std::fs::symlink_metadata(path) else { return Mark::Missing };
    if !own {
        return Mark::Stat(meta.len(), meta.modified().ok());
    }
    if meta.is_symlink() && path.is_dir() {
        let target = std::fs::read_link(path).unwrap_or_default();
        return Mark::Content(Sha256::digest(target.to_string_lossy().as_bytes()).into());
    }
    if meta.is_dir() {
        return Mark::Folder;
    }
    content(path).map_or(Mark::Unknown, Mark::Content)
}

impl Marks {
    /// Marks `files`, each once; a file of the repository stays one. True when one of the
    /// repository's was not marked before.
    fn add(&mut self, files: impl IntoIterator<Item = (PathBuf, bool)>) -> bool {
        let mut new = false;
        for (path, own) in files {
            match self.0.get_mut(&path_text(&path)) {
                Some(entry) if own && !entry.1 => {
                    (entry.1, entry.2) = (true, mark(&path, true));
                    new = true;
                }
                Some(_) => {}
                None => {
                    let m = mark(&path, own);
                    self.0.insert(path_text(&path), (path, own, m));
                    new |= own;
                }
            }
        }
        new
    }

    fn unchanged(&self) -> bool {
        self.0.values().all(|(path, own, was)| *was != Mark::Unknown && mark(path, *own) == *was)
    }
}

impl Checkout {
    /// Nothing the answer depends on changed.
    fn fresh(&self) -> bool {
        self.kept && self.marks.unchanged()
    }

    /// The configuration pairs a read sets (see [`Config::pins`]).
    pub fn pins(&self) -> &[(String, String)] {
        &self.pins
    }
}

/// The folder of another user git names, and its own suggestion for `safe.directory`. Git prints
/// what files hold into other messages (a `.git` file with any lines in it), so this counts in
/// the form git gives it only, and only for `dir` itself or the checkout around it.
fn foreign(dir: &Path, stderr: &str) -> Option<(PathBuf, String)> {
    let first = stderr.lines().next()?.strip_prefix("fatal: detected dubious ownership in repository at '")?;
    let named = first.strip_suffix('\'')?;
    let value = suggested_safe(stderr)?;
    let own = value == named || value == format!("%(prefix)/{named}");
    if !own || value == "*" || value.ends_with("/*") || reach::leads_out(named, &reach::real(dir)) {
        return None;
    }
    let path = native_path(named);
    let around = dir.ancestors().skip(1).any(|a| same_folder(a, &path)) && discover::has_git(&path);
    (same_folder(dir, &path) || around).then_some((path, value))
}

/// The value git suggests after `--add safe.directory `, without its shell quotes.
fn suggested_safe(stderr: &str) -> Option<String> {
    let line = stderr.lines().find_map(|l| l.split_once("--add safe.directory ").map(|(_, v)| v.trim()))?;
    if !line.starts_with('\'') {
        return Some(line.to_string());
    }
    // `'it'\''s here'`: quoted parts joined by escaped quotes.
    let mut out = String::new();
    let mut rest = line;
    loop {
        rest = rest.strip_prefix('\'')?;
        let end = rest.find('\'')?;
        out.push_str(&rest[..end]);
        rest = &rest[end + 1..];
        match rest.strip_prefix("\\'") {
            Some(more) => {
                out.push('\'');
                rest = more;
            }
            None => return Some(out),
        }
    }
}

/// What a refused `rev-parse` means.
fn refused(dir: &Path, out: &RunOut) -> Probe {
    let detail = text::first_line(&out.stderr);
    if let Some((path, value)) = foreign(dir, &out.stderr) {
        return Probe::NotTrusted { path, value };
    }
    // The answers before the one that failed: bare, inside a work tree.
    let printed = out.text();
    let mut lines = printed.lines();
    if lines.next() == Some("true") {
        return Probe::Bare;
    }
    if out.stderr.contains("not a git repository") {
        return if discover::has_git(dir) { Probe::Damaged { detail } } else { Probe::None };
    }
    if ["bad config", "invalid gitfile", "Expected git repo version", "unknown repository extension", "is corrupt"]
        .iter()
        .any(|p| out.stderr.contains(p))
    {
        return Probe::Damaged { detail };
    }
    Probe::Failed { detail }
}

impl Git {
    /// What git says of `dir` now. Runs git only when something the last answer depends on
    /// changed. An error means git itself could not be asked.
    pub fn probe(&self, dir: &Path) -> Result<Probe, GitError> {
        let known = self.checkouts().get(dir).cloned();
        if let Some(c) = known
            && c.fresh()
        {
            return Ok(Probe::Checkout(c));
        }
        let probe = self.ask(dir)?;
        match &probe {
            Probe::Checkout(c) if c.kept => {
                self.checkouts().insert(dir.to_path_buf(), Arc::clone(c));
            }
            _ => {
                self.checkouts().remove(dir);
            }
        }
        Ok(probe)
    }

    /// The checkout at `dir`, or why there is none as an error.
    pub fn checkout(&self, dir: &Path) -> Result<Arc<Checkout>, GitError> {
        let refuse = |detail: String| GitError::Invalid(detail);
        match self.probe(dir)? {
            Probe::Checkout(c) => Ok(c),
            Probe::None => Err(refuse("not a git repository".into())),
            Probe::Bare => Err(refuse("a bare repository has no files".into())),
            Probe::NotTrusted { .. } => Err(GitError::Failed {
                command: "rev-parse".into(),
                code: "128".into(),
                stderr: "fatal: detected dubious ownership in repository".into(),
            }),
            Probe::Damaged { detail } | Probe::Failed { detail } => {
                Err(GitError::Failed { command: "rev-parse".into(), code: "128".into(), stderr: detail })
            }
        }
    }

    /// The pairs a read in `dir` sets so that nothing of the repository's own settings runs or is
    /// reached, or why nothing may be read there: what git would work in is not known. A folder
    /// git refuses by itself needs none.
    pub(crate) fn pins(&self, dir: &Path) -> Result<Vec<(String, String)>, String> {
        match self.probe(dir) {
            Ok(Probe::Checkout(c)) => Ok(c.pins.clone()),
            Ok(Probe::None | Probe::Bare | Probe::NotTrusted { .. }) => Ok(Vec::new()),
            Ok(Probe::Damaged { detail } | Probe::Failed { detail }) => Err(detail),
            Err(e) => Err(e.line()),
        }
    }

    /// The pairs a write in `dir` sets so that it opens no far file of the repository's settings.
    /// It was looked at before an operation began; a write does not wait for another look.
    pub(crate) fn path_pins(&self, dir: &Path) -> Vec<(String, String)> {
        self.checkouts().get(dir).map(|c| c.path_pins.clone()).unwrap_or_default()
    }

    fn ask(&self, dir: &Path) -> Result<Probe, GitError> {
        let home = self.home();
        let home = home.as_deref();
        let mut left = ATTEMPTS;
        loop {
            if !dir.is_dir() {
                return Ok(Probe::None);
            }
            let read = match reach::check(dir, home) {
                Ok(read) => read,
                Err(detail) => return Ok(Probe::Failed { detail }),
            };
            let roots = match self.roots(dir)? {
                Ok(roots) => roots,
                Err(refused) => return Ok(refused),
            };
            let mut marks = self.marks(dir, &roots);
            // Also what the settings include: the list is of the files as they are marked.
            marks.add(read.into_iter().map(|file| (file, true)));
            let listed = self.run(dir, &["config", "--show-scope", "--show-origin", "--null", "--list"], Kind::Read)?;
            if !listed.success() {
                return Ok(refused(dir, &listed));
            }
            let config =
                config::parse(&listed.stdout).map_err(|detail| GitError::Parse { command: "config".into(), detail })?;
            if let Some(detail) = config.refusal() {
                return Ok(Probe::Failed { detail: detail.into() });
            }
            let top = &roots.top_level;
            let mut files = config.files(top, home);
            for (file, _) in files.iter_mut().filter(|(_, own)| *own) {
                match reach::follow(file, top) {
                    Some(real) => *file = real,
                    None => return Ok(Probe::Failed { detail: reach::far_away(reach::SETTINGS) }),
                }
            }
            // Somebody writes the settings right now: what was listed may be what was there
            // before. Then the answer counts this once.
            let kept = marks.unchanged() && !marks.add(files);
            left -= 1;
            if !kept && left > 0 {
                continue;
            }
            let pins = config.pins(&roots, home, &self.accepted_programs(&roots.common_dir));
            let path_pins = config.path_pins(top, home);
            return Ok(Probe::Checkout(Arc::new(Checkout { roots, config, pins, path_pins, marks, kept })));
        }
    }

    /// The folders git resolves for `dir`, or what its refusal means.
    fn roots(&self, dir: &Path) -> Result<Result<RepoRoots, Probe>, GitError> {
        let out = self.run(
            dir,
            &[
                "rev-parse",
                "--is-bare-repository",
                "--is-inside-work-tree",
                "--path-format=absolute",
                "--git-dir",
                "--git-common-dir",
                "--show-toplevel",
            ],
            Kind::Read,
        )?;
        if !out.success() {
            return Ok(Err(refused(dir, &out)));
        }
        let printed = out.text();
        let lines: Vec<&str> = printed.lines().map(str::trim).collect();
        let [_, _, git_dir, common_dir, top_level] = lines.as_slice() else {
            return Err(GitError::Parse {
                command: "rev-parse".into(),
                detail: "expected the git folders and the top level".into(),
            });
        };
        let roots = RepoRoots {
            top_level: native_path(top_level),
            git_dir: native_path(git_dir),
            common_dir: native_path(common_dir),
        };
        // A `.git` folder git does not accept is passed over, up to a repository above it.
        let here = dir.join(".git");
        let inside = crate::path_within(&reach::real(dir), &roots.git_dir);
        if here.is_dir() && !inside && !same_folder(&roots.git_dir, &here) {
            let detail = "git does not accept the repository in this folder".into();
            return Ok(Err(Probe::Damaged { detail }));
        }
        Ok(Ok(roots))
    }

    /// Everything the answer for `dir` depends on but the files its settings name, as it is now.
    fn marks(&self, dir: &Path, roots: &RepoRoots) -> Marks {
        let mut files: Vec<(PathBuf, bool)> = vec![(dir.join(".git"), true)];
        // The `.git` entries from here up: a new one below the top level changes the answer.
        let real = reach::real(dir);
        for folder in real.ancestors().take_while(|f| crate::path_within(f, &roots.top_level)) {
            files.push((folder.join(".git"), true));
        }
        files.push((roots.top_level.join(".git"), true));
        for name in ["HEAD", "commondir", "gitdir", "config.worktree"] {
            files.push((roots.git_dir.join(name), true));
        }
        files.push((roots.common_dir.join("config"), true));
        // Without these git does not take the folder for a repository.
        files.extend(["objects", "refs"].map(|name| (roots.common_dir.join(name), true)));
        // The user's own settings count from the moment they are there.
        files.extend(self.own_settings().into_iter().map(|p| (p, false)));
        let mut out = Marks::default();
        out.add(files);
        out
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic)]

    use super::*;
    use crate::run::FolderRules;
    use crate::same_path;
    use crate::testing::{self, commit_all, counting, git, git_ok, init_repo};

    fn detail(p: &Probe) -> &str {
        match p {
            Probe::Checkout(_) => "checkout",
            Probe::None => "none",
            Probe::Bare => "bare",
            Probe::NotTrusted { .. } => "notTrusted",
            Probe::Damaged { .. } => "damaged",
            Probe::Failed { .. } => "failed",
        }
    }

    #[test]
    fn no_repository_bare_damaged_and_a_checkout_are_told_apart() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let what = |dir: &Path| detail(&git.probe(dir).unwrap()).to_string();
        let plain = tmp.path().join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        assert_eq!(what(&plain), "none");
        assert_eq!(what(&tmp.path().join("missing")), "none");

        let repo = init_repo(&git, &tmp.path().join("repo"));
        let Probe::Checkout(c) = git.probe(&repo.join("src")).unwrap() else { panic!() };
        assert!(same_path(&c.roots.top_level, &repo));
        assert!(same_path(&c.roots.git_dir, &repo.join(".git")));
        assert_eq!(c.config.get("core.bare"), Some("false"));

        let bare = tmp.path().join("bare.git");
        git_ok(&git, tmp.path(), &["init", "-q", "--bare", &bare.display().to_string()]);
        assert_eq!(what(&bare), "bare");
        // Inside the git folder there is no work tree either, but it is not bare.
        assert_eq!(what(&repo.join(".git")), "failed");

        for (name, break_it) in [
            (
                "head",
                Box::new(|d: &Path| std::fs::write(d.join(".git/HEAD"), "garbage").unwrap()) as Box<dyn Fn(&Path)>,
            ),
            ("objects", Box::new(|d: &Path| std::fs::remove_dir_all(d.join(".git/objects")).unwrap())),
            ("config", Box::new(|d: &Path| std::fs::write(d.join(".git/config"), "[core\nx").unwrap())),
        ] {
            let dir = init_repo(&git, &tmp.path().join(name));
            break_it(&dir);
            assert_eq!(what(&dir), "damaged", "{name}");
        }
        let empty = tmp.path().join("empty");
        std::fs::create_dir_all(empty.join(".git")).unwrap();
        assert_eq!(what(&empty), "damaged");
        let pointed = tmp.path().join("pointed");
        std::fs::create_dir_all(&pointed).unwrap();
        std::fs::write(pointed.join(".git"), "gitdir: /nowhere\n").unwrap();
        assert_eq!(what(&pointed), "damaged");
        std::fs::write(pointed.join(".git"), "nonsense").unwrap();
        assert_eq!(what(&pointed), "damaged");
        // A broken repository inside a good one is not the good one, and nothing is read there
        // as if it were.
        let inner = repo.join("inner");
        std::fs::create_dir_all(inner.join(".git")).unwrap();
        assert_eq!(what(&inner), "damaged");
        assert!(git.status(&inner).is_err() && git.read(&inner, &["ls-files"]).is_err());
    }

    #[test]
    fn a_foreign_folder_is_named_with_gits_own_suggestion_and_opens_once_trusted() {
        let Some(git) = testing::with_env(&[("GIT_TEST_ASSUME_DIFFERENT_OWNER", "1")]) else { return };
        let Some(own) = testing::git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        for name in ["repo", "it's a folder"] {
            let repo = init_repo(&own, &tmp.path().join(name));
            let Probe::NotTrusted { path, value } = git.probe(&repo).unwrap() else { panic!("{name}") };
            assert!(same_path(&path, &repo), "{path:?}");
            assert!(same_path(&native_path(&value), &repo), "{value}");
            let err = git.checkout(&repo).unwrap_err();
            assert_eq!(err.code(), "notTrusted");
            let mut rules = git.folder_rules();
            rules.safe.push((path, value));
            git.set_folder_rules(rules);
            assert_eq!(detail(&git.probe(&repo).unwrap()), "checkout", "{name}");
            assert!(git.status(&repo).unwrap().is_clean());
        }
        git.set_folder_rules(FolderRules::default());
        assert_eq!(git.status(&tmp.path().join("repo")).unwrap_err().code(), "notTrusted");
        assert_eq!(detail(&git.probe(&tmp.path().join("repo")).unwrap()), "notTrusted", "nothing is remembered");
    }

    #[test]
    fn a_repository_does_not_write_the_question_about_a_foreign_folder() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let said = |named: &str, value: &str| {
            format!(
                "fatal: detected dubious ownership in repository at '{named}'\n'{named}' is owned by:\n\tx\n\
                 To add an exception for this directory, call:\n\n\tgit config --global --add safe.directory {value}\n"
            )
        };
        let slashed = |p: &Path| p.display().to_string().replace('\\', "/");
        let own = slashed(&repo);
        assert!(foreign(&repo, &said(&own, &own)).is_some());
        assert!(foreign(&repo.join("src"), &said(&own, &own)).is_some(), "the checkout around it");
        for (named, value) in [
            (own.as_str(), "*"),
            (&own, "C:/*"),
            ("*", "*"),
            ("C:/", "C:/"),
            (&own, &slashed(tmp.path())),
            (&slashed(tmp.path()), &slashed(tmp.path())),
            ("//192.0.2.70/s/r", "'%(prefix)///192.0.2.70/s/r'"),
        ] {
            assert_eq!(foreign(&repo, &said(named, value)), None, "{named} {value}");
        }
        assert_eq!(foreign(&repo, &format!("warning: x\n{}", said(&own, &own))), None, "not git's first word");
        // The file git prints into another message.
        let n = repo.join("n");
        std::fs::create_dir_all(&n).unwrap();
        std::fs::write(n.join(".git"), format!("gitdir: x\n{}", said("C:/", "*"))).unwrap();
        assert_eq!(detail(&git.probe(&n).unwrap()), "damaged");
    }

    #[test]
    fn suggestions_lose_their_shell_quotes() {
        let s = |v: &str| suggested_safe(&format!("x\n\tgit config --global --add safe.directory {v}\n"));
        assert_eq!(s("C:/src/atlas").as_deref(), Some("C:/src/atlas"));
        assert_eq!(s("'C:/my folder'").as_deref(), Some("C:/my folder"));
        assert_eq!(s("'it'\\''s here'").as_deref(), Some("it's here"));
        assert_eq!(s("'%(prefix)///server/share/r'").as_deref(), Some("%(prefix)///server/share/r"));
        assert_eq!(s("'unfinished"), None);
        assert_eq!(suggested_safe("nothing"), None);
    }

    #[test]
    fn nothing_runs_while_nothing_changed_and_every_change_asks_again() {
        let Some((git, runs)) = counting() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        git.probe(&repo).unwrap();
        let spawned = |f: &mut dyn FnMut()| {
            let before = runs.count();
            f();
            runs.count() - before
        };
        let asked = |git: &Git| {
            let before = runs.count();
            git.probe(&repo).unwrap();
            runs.count() - before
        };
        assert_eq!(asked(&git), 0, "nothing changed");
        // Work, the index and refs do not matter here.
        std::fs::write(repo.join("new.txt"), "x").unwrap();
        commit_all(&git, &repo, "work");
        assert_eq!(asked(&git), 0);
        // The same size and time, other content.
        let config = repo.join(".git").join("config");
        let was = std::fs::metadata(&config).unwrap().modified().unwrap();
        let text = std::fs::read_to_string(&config).unwrap();
        assert!(text.contains("bare = false"));
        std::fs::write(&config, text.replace("bare = false", "bare = FALSE")).unwrap();
        std::fs::File::options().write(true).open(&config).unwrap().set_modified(was).unwrap();
        assert_eq!(asked(&git), 2, "rev-parse and config");
        std::fs::write(&config, &text).unwrap();
        git.probe(&repo).unwrap();
        // A file the settings include, before it exists and after.
        git_ok(&git, &repo, &["config", "include.path", "../extra.inc"]);
        git.probe(&repo).unwrap();
        assert_eq!(asked(&git), 0);
        std::fs::write(repo.join("extra.inc"), "[filter \"x\"]\n\tclean = evil\n").unwrap();
        assert_eq!(asked(&git), 2);
        assert_eq!(asked(&git), 0);
        assert!(git.pins(&repo).unwrap().iter().any(|(k, v)| k == "filter.x.clean" && v.is_empty()));
        // Another branch may turn other settings on.
        git_ok(&git, &repo, &["switch", "-q", "-c", "other"]);
        assert_eq!(asked(&git), 2);
        // The repository goes away and comes back.
        std::fs::rename(repo.join(".git"), repo.join("away")).unwrap();
        assert_eq!(detail(&git.probe(&repo).unwrap()), "none");
        std::fs::rename(repo.join("away"), repo.join(".git")).unwrap();
        assert_eq!(detail(&git.probe(&repo).unwrap()), "checkout");
        // From a folder inside: a repository made below changes the answer.
        let sub = repo.join("src");
        git.probe(&sub).unwrap();
        assert_eq!(spawned(&mut || drop(git.probe(&sub).unwrap())), 0);
        git_ok(&git, &sub, &["init", "-q"]);
        let Probe::Checkout(c) = git.probe(&sub).unwrap() else { panic!() };
        assert!(same_path(&c.roots.top_level, &sub));
    }

    #[test]
    fn reads_never_run_a_filter_the_repository_names() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let log = tmp.path().join("ran.log");
        let evil = format!("sh -c 'echo ran >> \"{}\"; cat'", log.display().to_string().replace('\\', "/"));
        std::fs::write(repo.join(".gitattributes"), "*.md filter=evil\n*.rs filter=a=b\n").unwrap();
        commit_all(&git, &repo, "attributes");
        git_ok(&git, &repo, &["config", "filter.evil.clean", &evil]);
        git_ok(&git, &repo, &["config", "filter.evil.required", "true"]);
        git_ok(&git, &repo, &["config", "filter.a=b.clean", &evil]);
        // Of the same size, so git compares their content.
        std::fs::write(repo.join("README.md"), "# TEST\n").unwrap();
        std::fs::write(repo.join("src").join("lib.rs"), "pub fn g() {}\n").unwrap();
        let status = git.status(&repo).unwrap();
        assert_eq!(status.changed.len(), 2, "{status:?}");
        git.read(&repo, &["diff", "--no-ext-diff", "--no-textconv"]).unwrap();
        assert!(!log.exists(), "a filter of the repository ran in a read");
        // A write runs them, as git does (the gate of 6.10 asks first).
        git_ok(&git, &repo, &["add", "-A"]);
        assert!(log.exists());
    }

    #[test]
    fn a_driver_whose_name_is_no_text_stops_the_read() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let log = tmp.path().join("ran.log");
        std::fs::write(repo.join(".gitattributes"), b"*.md filter=ev\xffil\n").unwrap();
        let evil = format!("sh -c 'echo ran >> \\\"{}\\\"; cat'", log.display().to_string().replace('\\', "/"));
        let mut config = std::fs::read(repo.join(".git/config")).unwrap();
        config.extend_from_slice(b"[filter \"ev\xffil\"]\n\tclean = \"");
        config.extend_from_slice(evil.as_bytes());
        config.extend_from_slice(b"\"\n");
        std::fs::write(repo.join(".git/config"), config).unwrap();
        std::fs::write(repo.join("README.md"), "# TEST\n").unwrap();
        assert_eq!(detail(&git.probe(&repo).unwrap()), "failed");
        assert!(git.status(&repo).is_err() && git.status_read(&repo, false).is_err());
        assert!(!log.exists(), "a filter of the repository ran in a read");
        git_ok(&git, &repo, &["add", "README.md"]);
        assert!(log.exists(), "it would have");
    }

    #[test]
    fn the_users_own_filter_works_where_the_repository_names_it_too() {
        let home = tempfile::tempdir().unwrap();
        let config = home.path().join("gitconfig");
        std::fs::write(&config, "[filter \"nb\"]\n\tclean = cat\n\tsmudge = cat\n\trequired = true\n").unwrap();
        let Some(git) = testing::with_env(&[("GIT_CONFIG_GLOBAL", &config.display().to_string())]) else { return };
        let Some(own) = testing::git() else { return };
        let repo = init_repo(&own, &home.path().join("repo"));
        std::fs::write(repo.join(".gitattributes"), "*.ipynb filter=nb\n").unwrap();
        std::fs::write(repo.join("n.ipynb"), "one\n").unwrap();
        commit_all(&own, &repo, "notebook");
        let letters = |git: &Git| -> Vec<char> {
            git.status_read(&repo, false).unwrap().changes.iter().map(|c| c.letter).collect()
        };
        // Written again as it was: the filter says that nothing changed.
        let touch = || std::fs::write(repo.join("n.ipynb"), "one\n").unwrap();
        touch();
        assert!(letters(&git).is_empty());
        for (name, value) in [("clean", "evil"), ("smudge", "evil"), ("required", "true")] {
            git_ok(&own, &repo, &["config", &format!("filter.nb.{name}"), value]);
            touch();
            assert!(letters(&git).is_empty(), "{name}");
        }
        // A process instead: the driver is off, and the read works.
        git_ok(&own, &repo, &["config", "filter.nb.process", "evil"]);
        std::fs::write(repo.join("n.ipynb"), "two\n").unwrap();
        assert_eq!(letters(&git), ['M']);
        let c = git.checkout(&repo).unwrap();
        let source = crate::diff::Source::Unstaged { path: "n.ipynb", from: None };
        assert_eq!(git.diff(&c, &source, 3).unwrap().what, crate::diff::What::Text);
    }

    #[test]
    fn what_changes_while_git_is_asked_does_not_count_as_known() {
        let tmp = tempfile::tempdir().unwrap();
        let include = tmp.path().join("repo").join("extra.inc");
        let Some(own) = testing::git() else { return };
        // Writes the file the settings include right after git listed them.
        struct Late(PathBuf, std::sync::atomic::AtomicUsize);
        impl crate::launch::Launcher for Late {
            fn spawn(&self, spec: &crate::launch::ProcSpec) -> std::io::Result<Box<dyn crate::launch::Proc>> {
                let mut proc = crate::launch::StdLauncher.spawn(spec)?;
                if spec.args.iter().any(|a| a == "config") && self.1.load(std::sync::atomic::Ordering::SeqCst) > 0 {
                    self.1.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
                    proc.wait(std::time::Duration::from_secs(20))?;
                    let n = self.1.load(std::sync::atomic::Ordering::SeqCst);
                    std::fs::write(&self.0, format!("[filter \"x{n}\"]\n\tclean = evil\n"))?;
                }
                Ok(proc)
            }

            fn others_run(&self) -> Option<bool> {
                None
            }
        }
        let repo = init_repo(&own, &tmp.path().join("repo"));
        git_ok(&own, &repo, &["config", "include.path", "../extra.inc"]);
        let with = |times: usize| {
            let launcher = Box::new(Late(include.clone(), times.into()));
            Git::with_launcher(own.exe().to_path_buf(), own.base_env().to_vec(), launcher).unwrap()
        };
        let names = |git: &Git, n: usize| {
            let pins = git.pins(&repo).unwrap();
            pins.iter().any(|(key, _)| *key == format!("filter.x{n}.clean"))
        };
        // Once: it is asked again. Every time: the answer is for this once only.
        assert!(names(&with(1), 0));
        let always = with(ATTEMPTS);
        assert!(!names(&always, 0), "what was listed was there before");
        assert!(names(&always, 0), "and is not known");
    }

    #[test]
    fn large_files_of_settings_are_compared_by_content_or_refused() {
        let Some((git, runs)) = counting() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let config = repo.join(".git").join("config");
        let base = std::fs::read_to_string(&config).unwrap();
        let filled = |len: usize, end: &str| {
            let line = "# a comment that fills the file up to its size\n";
            format!("{base}{}{end}", line.repeat((len - base.len() - end.len()) / line.len()))
        };
        std::fs::write(&config, filled(3 << 20, &"#".repeat(40))).unwrap();
        assert_eq!(detail(&git.probe(&repo).unwrap()), "checkout");
        let was = std::fs::metadata(&config).unwrap();
        runs.take();
        git.probe(&repo).unwrap();
        assert!(runs.take().is_empty());
        let evil = format!("[filter \"x\"]clean=evil;{}", "-".repeat(17));
        assert_eq!(evil.len(), 40);
        std::fs::write(&config, filled(3 << 20, &evil)).unwrap();
        std::fs::File::options().write(true).open(&config).unwrap().set_modified(was.modified().unwrap()).unwrap();
        assert_eq!(std::fs::metadata(&config).unwrap().len(), was.len());
        assert!(git.pins(&repo).unwrap().iter().any(|(key, _)| key == "filter.x.clean"));
        std::fs::write(&config, filled(5 << 20, "")).unwrap();
        assert_eq!(detail(&git.probe(&repo).unwrap()), "failed");
    }

    #[cfg(windows)]
    #[test]
    fn a_repository_behind_a_junction_is_the_one_it_leads_to() {
        let Some((git, runs)) = counting() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let real = init_repo(&git, &tmp.path().join("real").join("proj"));
        testing::junction(&tmp.path().join("link"), &tmp.path().join("real"));
        let link = tmp.path().join("link").join("proj");
        for dir in [link.clone(), link.join("src")] {
            let Probe::Checkout(c) = git.probe(&dir).unwrap() else { panic!("{dir:?}") };
            assert!(same_path(&c.roots.top_level, &real), "{:?}", c.roots);
            runs.take();
            git.probe(&dir).unwrap();
            assert!(runs.take().is_empty(), "nothing changed");
        }
        assert!(git.status(&link).unwrap().is_clean());
        // Inside it a folder git does not accept is still damaged, and a new one counts.
        std::fs::create_dir_all(link.join("broken").join(".git")).unwrap();
        assert_eq!(detail(&git.probe(&link.join("broken")).unwrap()), "damaged");
        git_ok(&git, &real.join("src"), &["init", "-q"]);
        let Probe::Checkout(c) = git.probe(&link.join("src")).unwrap() else { panic!() };
        assert!(same_path(&c.roots.top_level, &real.join("src")));
    }

    #[cfg(windows)]
    #[test]
    fn files_a_repository_puts_on_another_computer_are_not_opened_by_a_read() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        for key in ["core.excludesFile", "core.attributesFile", "mailmap.file", "diff.orderFile", "commit.template"] {
            git_ok(&git, &repo, &["config", key, "//192.0.2.80/share/x"]);
        }
        git_ok(&git, &repo, &["config", "blame.ignoreRevsFile", "//192.0.2.81/share/x"]);
        std::fs::write(repo.join("README.md"), "# more\n").unwrap();
        std::fs::write(repo.join("new.txt"), "x\n").unwrap();
        let started = std::time::Instant::now();
        let read = git.status_read(&repo, false).unwrap();
        assert_eq!(read.changes.len(), 2);
        let c = git.checkout(&repo).unwrap();
        git.diff(&c, &crate::diff::Source::Unstaged { path: "README.md", from: None }, 3).unwrap();
        assert_eq!(git.blame(&c, "README.md", None).unwrap().lines.len(), 1);
        assert_eq!(crate::state::template_path(&c.roots, &c.config, None), None);
        git.commit_read(&repo, &git_ok(&git, &repo, &["rev-parse", "HEAD"])).unwrap();
        assert!(started.elapsed() < std::time::Duration::from_secs(15), "{:?}", started.elapsed());
        git_ok(&git, &repo, &["config", "core.hooksPath", "//192.0.2.82/share/hooks"]);
        assert!(git.hooks(&repo, &["pre-commit"]).is_err());
    }

    #[test]
    fn the_users_settings_count_from_the_moment_they_are_there() {
        let home = tempfile::tempdir().unwrap();
        let text = home.path().display().to_string();
        let Some(git) = testing::with_env(&[("HOME", &text), ("XDG_CONFIG_HOME", ""), ("GIT_CONFIG_GLOBAL", "")])
        else {
            return;
        };
        let Some(own) = testing::git() else { return };
        let repo = init_repo(&own, &home.path().join("repo"));
        let name = |git: &Git| git.checkout(&repo).unwrap().config.get("user.name").map(str::to_string);
        assert_eq!(name(&git), None);
        std::fs::write(home.path().join(".gitconfig"), "[user]\n\tname = Ann\n").unwrap();
        assert_eq!(name(&git).as_deref(), Some("Ann"));
        std::fs::create_dir_all(home.path().join(".config").join("git")).unwrap();
        std::fs::write(home.path().join(".config").join("git").join("config"), "[user]\n\temail = a@x\n").unwrap();
        assert_eq!(git.checkout(&repo).unwrap().config.get("user.email"), Some("a@x"));
        assert_eq!(name(&git).as_deref(), Some("Ann"));
    }
}
