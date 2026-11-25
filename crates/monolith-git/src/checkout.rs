//! What git says of a folder: a checkout, or why it is none
//! (docs/design/redesign/git.md 2.3, 6.6).
//!
//! The answer is remembered together with everything it depends on: the `.git` entry (its
//! content when it is a file), `HEAD`, the repository's own settings with the files they
//! include, the links of a linked worktree, and the size and time of the user's own settings
//! (also of those that are not there yet). While none of that changed no process runs; any
//! change asks git again. The repository's files are compared by content, since whoever writes
//! them can also set their times.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::SystemTime;

use sha2::{Digest, Sha256};

use crate::config::{self, Config};
use crate::discover;
use crate::invocation::Kind;
use crate::run::{Git, GitError, RunOut};
use crate::text;
use crate::{RepoRoots, native_path, same_path};

/// A folder that git works in.
#[derive(Debug)]
pub struct Checkout {
    pub roots: RepoRoots,
    /// The settings that apply there.
    pub config: Config,
    /// The filter drivers a read pins.
    pins: Vec<(String, String)>,
    marks: Marks,
}

/// Files the answer depends on: whether the repository decides them, and how they were.
type Marks = Vec<(PathBuf, bool, Mark)>;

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
    Stat(u64, Option<SystemTime>),
}

/// The largest file compared by content (settings and links are small).
const MAX_COMPARED: u64 = 4 << 20;
/// How often git is asked again when the files change meanwhile.
const ATTEMPTS: usize = 3;

fn mark(path: &Path, own: bool) -> Mark {
    let Ok(meta) = std::fs::symlink_metadata(path) else { return Mark::Missing };
    if meta.is_dir() {
        return Mark::Folder;
    }
    if own
        && meta.len() <= MAX_COMPARED
        && let Ok(bytes) = std::fs::read(path)
    {
        return Mark::Content(Sha256::digest(&bytes).into());
    }
    Mark::Stat(meta.len(), meta.modified().ok())
}

fn unchanged(marks: &Marks) -> bool {
    marks.iter().all(|(path, own, was)| mark(path, *own) == *was)
}

/// Marks `files`, each once; a file of the repository stays one.
fn mark_all(files: Vec<(PathBuf, bool)>, out: &mut Marks) {
    for (path, own) in files {
        match out.iter_mut().find(|(p, _, _)| *p == path) {
            Some(entry) if own && !entry.1 => {
                entry.1 = true;
                entry.2 = mark(&path, true);
            }
            Some(_) => {}
            None => {
                let m = mark(&path, own);
                out.push((path, own, m));
            }
        }
    }
}

impl Checkout {
    /// Nothing the answer depends on changed.
    fn fresh(&self) -> bool {
        unchanged(&self.marks)
    }

    /// The configuration pairs a read sets (see [`Config::filter_pins`]).
    pub fn pins(&self) -> &[(String, String)] {
        &self.pins
    }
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
    if out.stderr.contains("detected dubious ownership") {
        let named = out
            .stderr
            .lines()
            .find_map(|l| l.split_once("repository at '").and_then(|(_, r)| r.rsplit_once('\'')))
            .map(|(p, _)| native_path(p));
        return match suggested_safe(&out.stderr) {
            Some(value) => Probe::NotTrusted { path: named.unwrap_or_else(|| dir.to_path_buf()), value },
            None => Probe::Failed { detail },
        };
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
            Probe::Checkout(c) => {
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

    /// The pairs a read in `dir` sets so that no filter driver of the repository runs, or why
    /// nothing may be read there: what git would work in is not known. A folder git refuses by
    /// itself needs none.
    pub(crate) fn filter_pins(&self, dir: &Path) -> Result<Vec<(String, String)>, String> {
        match self.probe(dir) {
            Ok(Probe::Checkout(c)) => Ok(c.pins.clone()),
            Ok(Probe::None | Probe::Bare | Probe::NotTrusted { .. }) => Ok(Vec::new()),
            Ok(Probe::Damaged { detail } | Probe::Failed { detail }) => Err(detail),
            Err(e) => Err(e.line()),
        }
    }

    fn ask(&self, dir: &Path) -> Result<Probe, GitError> {
        let mut left = ATTEMPTS;
        loop {
            if !dir.is_dir() {
                return Ok(Probe::None);
            }
            let roots = match self.roots(dir)? {
                Ok(roots) => roots,
                Err(refused) => return Ok(refused),
            };
            let mut marks = self.marks(dir, &roots);
            let listed = self.run(dir, &["config", "--show-scope", "--show-origin", "--null", "--list"], Kind::Read)?;
            if !listed.success() {
                return Ok(refused(dir, &listed));
            }
            let config =
                config::parse(&listed.stdout).map_err(|detail| GitError::Parse { command: "config".into(), detail })?;
            // Somebody writes the settings right now: what was listed may be what was there before.
            left -= 1;
            if !unchanged(&marks) && left > 0 {
                continue;
            }
            mark_all(config.files(&roots.top_level, self.home().as_deref()), &mut marks);
            let pins = config.filter_pins();
            return Ok(Probe::Checkout(Arc::new(Checkout { roots, config, pins, marks })));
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
        if here.is_dir() && !same_path(&roots.git_dir, &here) && !crate::path_within(dir, &roots.git_dir) {
            let detail = "git does not accept the repository in this folder".into();
            return Ok(Err(Probe::Damaged { detail }));
        }
        Ok(Ok(roots))
    }

    /// Everything the answer for `dir` depends on but the files its settings name, as it is now.
    fn marks(&self, dir: &Path, roots: &RepoRoots) -> Marks {
        let mut files: Vec<(PathBuf, bool)> = Vec::new();
        // The `.git` entries from here up: a new one below the top level changes the answer.
        let mut at = Some(dir);
        while let Some(folder) = at {
            files.push((folder.join(".git"), true));
            if same_path(folder, &roots.top_level) {
                break;
            }
            at = folder.parent().filter(|p| crate::path_within(p, &roots.top_level));
        }
        files.push((roots.top_level.join(".git"), true));
        for name in ["HEAD", "commondir", "gitdir", "config.worktree"] {
            files.push((roots.git_dir.join(name), true));
        }
        files.push((roots.common_dir.join("config"), true));
        // The user's own settings count from the moment they are there.
        files.extend(self.own_settings().into_iter().map(|p| (p, false)));
        let mut out = Marks::new();
        mark_all(files, &mut out);
        out
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic)]

    use super::*;
    use crate::run::FolderRules;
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
        assert!(git.filter_pins(&repo).unwrap().iter().any(|(k, v)| k == "filter.x.clean" && v.is_empty()));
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
