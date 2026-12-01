//! The user's git and what runs with it: found
//! once per run, with the choices the user made per folder; who writes where; the operations of
//! this run with their output; and git's housekeeping afterwards.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError, RwLock};
use std::time::{Duration, Instant, SystemTime};

use monolith_adapter_claude::session::now;
use monolith_git::undo::Head;
use monolith_git::{
    CancelToken, FolderRules, Git, GitError, IdentityRefusal, Listener, NoIdentities, ProcessIdentities,
    ProcessIdentity, ProcessUse, RepoRoots, WriteRun, locks, text,
};
use monolith_store::{GitFolder, GitFolderOptions, path_key};

use super::launcher::launcher;
use super::views::{GitOp, OpAnswer, OpId, OpNeed};
use super::{git_error, lock};
use crate::runtime::{CommandError, Runtime};
use crate::store::StoreHandle;

/// What an operation holds. A second one that needs the same is refused (`gitBusy`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Class {
    /// The index and the work tree of a checkout.
    Index,
    /// The way to a remote, of a checkout.
    Net,
    /// Branches, tags, stashes and remotes of a repository.
    Refs,
    /// The settings of a repository.
    Config,
}

/// Kept of an operation's output, and how many outputs.
const MAX_OUTPUT: usize = 16 << 10;
const OUTPUTS: usize = 50;
/// Git's housekeeping runs at most this often per repository, and a little after the operation:
/// the views read first.
const UPKEEP_EVERY: Duration = Duration::from_secs(60 * 60);
const UPKEEP_AFTER: Duration = Duration::from_secs(5);
/// How long a question waits for its answer.
const NEED_LIFE: Duration = Duration::from_secs(10 * 60);

/// A question an operation asked; only its answer is taken.
#[derive(Clone)]
pub struct OpenNeed {
    pub op: GitOp,
    pub need: OpNeed,
    /// What the user answered to the questions the operation asked before this one: the next run
    /// takes them along with the new answer (which parent of a merge stays, and then whether the
    /// changes in the way come along).
    pub answers: Vec<OpAnswer>,
    at: Instant,
}

/// The same operation: Remove of a worktree carries the checks the user ticked in its dialog,
/// which the question listed only.
fn same_operation(asked: &GitOp, answered: &GitOp) -> bool {
    match (asked, answered) {
        (GitOp::WorktreeRemove { path: a, .. }, GitOp::WorktreeRemove { path: b, .. }) => a == b,
        _ => asked == answered,
    }
}

/// A merge, rebase, pick or revert this app began, that stopped and waits: what it began at.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Begun {
    pub kind: &'static str,
    pub before: Head,
    pub label: String,
}

/// Hooks the housekeeping may run. Nobody accepted them, so it stays off where one is, and where
/// the repository's settings name a program for it.
const UPKEEP_HOOKS: &[&str] = &["pre-auto-gc", "reference-transaction"];

/// What is held right now.
#[derive(Default)]
pub struct Held(Mutex<HashSet<(Class, String)>>);

impl Held {
    /// Takes `classes` in the checkout, all or none.
    pub fn take(self: &Arc<Self>, roots: &RepoRoots, classes: &[Class]) -> Option<Busy> {
        let keys: Vec<(Class, String)> = classes
            .iter()
            .map(|class| match class {
                Class::Index | Class::Net => (*class, path_key(&roots.git_dir)),
                Class::Refs | Class::Config => (*class, path_key(&roots.common_dir)),
            })
            .collect();
        let mut held = lock(&self.0);
        if keys.iter().any(|key| held.contains(key)) {
            return None;
        }
        held.extend(keys.iter().cloned());
        Some(Busy { held: Arc::clone(self), keys })
    }
}

/// The user's git and what runs with it.
pub struct GitState {
    git: Mutex<Option<Arc<Git>>>,
    /// Who the app's own git acts as.
    identities: RwLock<Arc<dyn ProcessIdentities>>,
    held: Arc<Held>,
    ops: Ops,
    /// When the housekeeping of a repository last began.
    kept_up: Mutex<HashMap<String, Instant>>,
    /// The questions that wait, by repository.
    needs: Mutex<HashMap<String, OpenNeed>>,
    /// What stopped and waits, by checkout.
    begun: Mutex<HashMap<String, Begun>>,
    /// What SSH asks the user for an operation.
    prompts: super::prompts::Prompts,
    /// The open pull requests the hosts listed.
    prs: super::prs::PrCache,
    /// What the hosts listed for Add a remote.
    hosted: super::hosted::HostedCache,
    /// What the background fetch knows.
    fetcher: super::fetcher::Fetcher,
}

impl Default for GitState {
    /// Git's own identity everywhere.
    fn default() -> GitState {
        GitState {
            git: Mutex::default(),
            identities: RwLock::new(Arc::new(NoIdentities)),
            held: Arc::default(),
            ops: Ops::default(),
            kept_up: Mutex::default(),
            needs: Mutex::default(),
            begun: Mutex::default(),
            prompts: super::prompts::Prompts::default(),
            prs: super::prs::PrCache::default(),
            hosted: super::hosted::HostedCache::default(),
            fetcher: super::fetcher::Fetcher::default(),
        }
    }
}

/// What a write is.
#[derive(Clone, Copy)]
pub struct Op<'a> {
    pub name: &'static str,
    /// The repository's id, for the log.
    pub repo: &'a str,
    pub roots: &'a RepoRoots,
    /// It holds the locks it takes until it is done ([`locks`]).
    pub own_locks: bool,
}

/// Lets the classes go when dropped.
pub struct Busy {
    held: Arc<Held>,
    keys: Vec<(Class, String)>,
}

impl Drop for Busy {
    fn drop(&mut self) {
        let mut held = lock(&self.held.0);
        for key in &self.keys {
            held.remove(key);
        }
    }
}

/// What the stored choices add to git's command line.
fn rules(store: &StoreHandle) -> FolderRules {
    let folders = store.git_folders().unwrap_or_else(|e| {
        tracing::warn!(error = %e, "the choices per git folder cannot be read");
        Vec::new()
    });
    FolderRules {
        safe: folders.iter().filter_map(|f| f.safe.clone().map(|value| (f.path.clone(), value))).collect(),
        long_paths: folders.iter().filter(|f| f.options.long_paths).map(|f| f.path.clone()).collect(),
        programs: folders.iter().filter_map(|f| f.programs.clone().map(|p| (f.path.clone(), p))).collect(),
    }
}

impl GitState {
    /// The user's git: found once and kept; a failure is tried again next time.
    pub fn find(&self, rt: &Runtime) -> Result<Arc<Git>, GitError> {
        let mut known = lock(&self.git);
        if let Some(git) = known.as_ref() {
            return Ok(Arc::clone(git));
        }
        let mut env = rt.adapter.base_env().map_err(|e| GitError::Spawn(e.to_string()))?;
        rt.git_identities.prepare_env(&mut env);
        let git = Arc::new(Git::discover_with(env, launcher())?);
        git.set_folder_rules(rules(&rt.store));
        tracing::info!(exe = %git.exe().display(), version = %git.version(), "git found");
        *known = Some(Arc::clone(&git));
        rt.git_identities.git_found(&git);
        Ok(git)
    }

    pub fn git(&self, rt: &Runtime) -> Result<Arc<Git>, CommandError> {
        self.find(rt).map_err(git_error)
    }

    /// Tests: a git with an isolated configuration.
    #[cfg(test)]
    pub fn set_git(&self, git: Git) {
        *lock(&self.git) = Some(Arc::new(git));
    }

    /// Who the app's own git acts as.
    pub fn set_identities(&self, identities: Arc<dyn ProcessIdentities>) {
        *self.identities.write().unwrap_or_else(PoisonError::into_inner) = identities;
    }

    /// What operations hold, for those who write beside them.
    pub fn held(&self) -> Arc<Held> {
        Arc::clone(&self.held)
    }

    /// Who git acts as in a repository, or why a run must not start.
    pub fn identity(&self, git: &Git, roots: &RepoRoots, use_: ProcessUse) -> Result<ProcessIdentity, CommandError> {
        let identities = Arc::clone(&self.identities.read().unwrap_or_else(PoisonError::into_inner));
        identities.process(git, roots, use_).map_err(|refusal| {
            let words = match &refusal {
                IdentityRefusal::NoIdentity => "choose a Git profile first".to_string(),
                refusal => refusal.to_string(),
            };
            CommandError::refused(refusal.code(), words)
        })
    }

    /// The choices per folder changed.
    pub fn reload_rules(&self, rt: &Runtime) {
        if let Some(git) = lock(&self.git).as_ref() {
            git.set_folder_rules(rules(&rt.store));
        }
    }

    /// Takes `classes` in the checkout, all or none.
    pub fn begin(&self, roots: &RepoRoots, classes: &[Class]) -> Result<Busy, CommandError> {
        self.held
            .take(roots, classes)
            .ok_or_else(|| CommandError::refused("gitBusy", "another git action is still running in this repository"))
    }

    pub fn ops(&self) -> &Ops {
        &self.ops
    }

    pub fn prompts(&self) -> &super::prompts::Prompts {
        &self.prompts
    }

    pub fn prs(&self) -> &super::prs::PrCache {
        &self.prs
    }

    pub fn hosted(&self) -> &super::hosted::HostedCache {
        &self.hosted
    }

    pub fn fetcher(&self) -> &super::fetcher::Fetcher {
        &self.fetcher
    }

    /// Keeps the question an operation asked in a repository, after the `answers` it was given to
    /// its questions before; an older one there is void.
    pub fn ask(&self, repo: &str, op: &GitOp, need: &OpNeed, answers: &[OpAnswer]) {
        let open = OpenNeed { op: op.clone(), need: need.clone(), answers: answers.to_vec(), at: Instant::now() };
        lock(&self.needs).insert(repo.to_string(), open);
    }

    /// The question the same operation asked in the repository a short while ago; it is answered
    /// with this.
    pub fn answered(&self, repo: &str, op: &GitOp) -> Option<OpenNeed> {
        let mut needs = lock(&self.needs);
        let open = needs.remove(repo)?;
        (same_operation(&open.op, op) && open.at.elapsed() < NEED_LIFE).then_some(open)
    }

    /// Something stopped in a checkout and waits.
    pub fn begin_wait(&self, roots: &RepoRoots, begun: Begun) {
        lock(&self.begun).insert(path_key(&roots.git_dir), begun);
    }

    /// What stopped there, and is over now (or was given up).
    pub fn end_wait(&self, roots: &RepoRoots) -> Option<Begun> {
        lock(&self.begun).remove(&path_key(&roots.git_dir))
    }

    /// Runs one write as an operation of this run, as whom the repository's identity says: it
    /// can be cancelled, its output is kept, and what a killed run locked is free again.
    pub fn write<T>(
        &self,
        git: &Git,
        op: &Op<'_>,
        use_: ProcessUse,
        run: impl FnOnce(&WriteRun<'_>) -> Result<T, GitError>,
    ) -> Result<T, CommandError> {
        let identity = self.identity(git, op.roots, use_)?;
        self.write_as(git, op, &identity, run)
    }

    /// The same as `identity`, where there is no repository yet that could have one.
    pub fn write_as<T>(
        &self,
        git: &Git,
        op: &Op<'_>,
        identity: &ProcessIdentity,
        run: impl FnOnce(&WriteRun<'_>) -> Result<T, GitError>,
    ) -> Result<T, CommandError> {
        let running = self.ops.start();
        self.step(git, op, &running, identity, None, run).map_err(git_error)
    }

    /// One step of an operation that runs: logged, and what a killed run locked is free again.
    /// What a failed step printed is kept for the operation.
    pub fn step<T>(
        &self,
        git: &Git,
        op: &Op<'_>,
        running: &RunningOp<'_>,
        identity: &ProcessIdentity,
        listener: Option<&dyn Listener>,
        run: impl FnOnce(&WriteRun<'_>) -> Result<T, GitError>,
    ) -> Result<T, GitError> {
        let Op { name, repo, roots, own_locks } = *op;
        // File times have coarse steps on some file systems.
        let since = SystemTime::now() - Duration::from_millis(50);
        let started = Instant::now();
        let out = run(&WriteRun { identity, cancel: &running.token, listener });
        let code = out.as_ref().err().map_or("ok", GitError::code);
        tracing::info!(op = name, repo, code, ms = started.elapsed().as_millis() as u64, "git operation");
        if let Err(e) = &out {
            // While something of a stopped run may go on its locks are in use, and while another
            // git runs a lock may be that one's.
            if matches!(e, GitError::Cancelled { gone: true, .. }) {
                let alone = own_locks && git.others_run() == Some(false);
                let removed = if alone { locks::sweep(roots, since) } else { Vec::new() };
                tracing::info!(op = name, repo, alone, locks = removed.len(), "git operation was stopped");
            }
            running.keep(&match e {
                GitError::Failed { stderr, .. } => stderr.clone(),
                e => e.to_string(),
            });
        }
        out
    }

    /// Git's housekeeping for a repository something was written in, in the background.
    pub fn upkeep_later(&self, git: &Arc<Git>, roots: &RepoRoots) {
        if !self.upkeep_due(roots) {
            return;
        }
        let (git, dir) = (Arc::clone(git), roots.top_level.clone());
        let spawned = std::thread::Builder::new().name("git-upkeep".into()).spawn(move || {
            std::thread::sleep(UPKEEP_AFTER);
            if let Err(e) = upkeep(&git, &dir) {
                tracing::info!(code = e.code(), "git maintenance did not finish");
            }
        });
        if let Err(e) = spawned {
            tracing::warn!(error = %e, "git maintenance could not start");
        }
    }

    /// Not in the last hour; from now on it counts as done.
    fn upkeep_due(&self, roots: &RepoRoots) -> bool {
        let key = path_key(&roots.common_dir);
        let mut kept_up = lock(&self.kept_up);
        if kept_up.get(&key).is_some_and(|at| at.elapsed() < UPKEEP_EVERY) {
            return false;
        }
        kept_up.insert(key, Instant::now());
        true
    }
}

/// Runs git's housekeeping, unless a program of the repository would run with it. True when it
/// ran.
fn upkeep(git: &Git, dir: &Path) -> Result<bool, GitError> {
    if !git.hooks(dir, UPKEEP_HOOKS)?.present.is_empty() || git.checkout(dir)?.config.names_upkeep_program() {
        return Ok(false);
    }
    git.upkeep(dir).map(|()| true)
}

/// What the user chose for a repository.
pub fn options(rt: &Runtime, roots: &RepoRoots) -> GitFolderOptions {
    match rt.store.git_folder(&path_key(&roots.common_dir)) {
        Ok(folder) => folder.map(|f| f.options).unwrap_or_default(),
        Err(e) => {
            tracing::warn!(error = %e, "the choices for a repository cannot be read");
            GitFolderOptions::default()
        }
    }
}

/// Changes what is kept for a repository.
pub fn set_options(rt: &Runtime, roots: &RepoRoots, change: impl FnOnce(&mut GitFolderOptions)) {
    let key = path_key(&roots.common_dir);
    let stored = rt.store.git_folder(&key).and_then(|known| {
        let mut folder = known.unwrap_or_else(|| GitFolder::new(key, roots.common_dir.clone(), now()));
        change(&mut folder.options);
        folder.seen_at = now();
        rt.store.put_git_folder(&folder)
    });
    if let Err(e) = stored {
        tracing::warn!(error = %e, "the choices for a repository cannot be kept");
    }
}

/// The operations of this run: the running ones can be cancelled, the last outputs are kept.
#[derive(Default)]
pub struct Ops {
    last: AtomicU64,
    running: Mutex<HashMap<OpId, CancelToken>>,
    outputs: Mutex<VecDeque<(OpId, String)>>,
}

/// A running operation; it ends when dropped.
pub struct RunningOp<'a> {
    ops: &'a Ops,
    pub id: OpId,
    pub token: CancelToken,
}

impl RunningOp<'_> {
    /// Something was kept for the Output dialog.
    pub fn has_output(&self) -> bool {
        self.ops.output(self.id).is_some()
    }

    /// Keeps what git printed, for the Output dialog.
    pub fn keep(&self, output: &str) {
        let text = text::kept(&text::redact(&text::clean(output)), MAX_OUTPUT);
        if text.trim().is_empty() {
            return;
        }
        let mut outputs = lock(&self.ops.outputs);
        outputs.push_back((self.id, text));
        while outputs.len() > OUTPUTS {
            outputs.pop_front();
        }
    }
}

impl Drop for RunningOp<'_> {
    fn drop(&mut self) {
        lock(&self.ops.running).remove(&self.id);
    }
}

impl Ops {
    pub fn start(&self) -> RunningOp<'_> {
        let id = self.last.fetch_add(1, Ordering::SeqCst) + 1;
        let token = CancelToken::new();
        lock(&self.running).insert(id, token.clone());
        RunningOp { ops: self, id, token }
    }

    /// True when the operation was running.
    pub fn cancel(&self, id: OpId) -> bool {
        let token = lock(&self.running).get(&id).cloned();
        if let Some(token) = &token {
            token.cancel();
        }
        token.is_some()
    }

    pub fn output(&self, id: OpId) -> Option<String> {
        lock(&self.outputs).iter().find(|(op, _)| *op == id).map(|(_, text)| text.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    use monolith_core::Paths;
    use monolith_store::CommitOrder;

    #[cfg(windows)]
    use crate::git::tests::with_others;
    use crate::git::tests::{isolated_env, plain_repo};

    fn roots(name: &str) -> RepoRoots {
        let top = PathBuf::from(r"C:\src\atlas");
        let common = top.join(".git");
        let git_dir = if name.is_empty() { common.clone() } else { common.join("worktrees").join(name) };
        RepoRoots { top_level: top, git_dir, common_dir: common }
    }

    #[test]
    fn a_class_is_held_per_checkout_or_per_repository() {
        let state = GitState::default();
        let (main, linked) = (roots(""), roots("x"));
        let index = state.begin(&main, &[Class::Index]).unwrap();
        assert_eq!(state.begin(&main, &[Class::Index]).err().unwrap().code.as_deref(), Some("gitBusy"));
        // Another checkout has its own index, and another class is free.
        let other = state.begin(&linked, &[Class::Index]).unwrap();
        let refs = state.begin(&main, &[Class::Refs, Class::Net]).unwrap();
        // Refs and settings belong to the repository; all or nothing.
        assert!(state.begin(&linked, &[Class::Net, Class::Refs]).is_err());
        assert!(state.begin(&linked, &[Class::Net]).is_ok(), "the refused one held nothing");
        let config = state.begin(&linked, &[Class::Config]).unwrap();
        assert!(state.begin(&main, &[Class::Config]).is_err());
        drop((index, other, refs, config));
        assert!(state.begin(&linked, &[Class::Index, Class::Net, Class::Refs]).is_ok());
        assert!(lock(&state.held.0).is_empty());
    }

    #[test]
    fn operations_can_be_cancelled_and_their_output_read_for_a_while() {
        let ops = Ops::default();
        let op = ops.start();
        assert_eq!(op.id, 1);
        assert!(ops.cancel(op.id) && op.token.is_cancelled());
        op.keep("\u{1b}[31mfatal\u{1b}[0m: https://me:s3cret@h/x");
        let id = op.id;
        drop(op);
        assert!(!ops.cancel(id), "it ended");
        let text = ops.output(id).unwrap();
        assert!(text.contains("fatal") && !text.contains("s3cret") && !text.contains('\u{1b}'), "{text}");
        let quiet = ops.start();
        quiet.keep("  \n");
        assert_eq!(ops.output(quiet.id), None, "nothing to show");
        drop(quiet);
        for n in 0..OUTPUTS {
            let op = ops.start();
            op.keep(&format!("{n} {}", "x".repeat(2 * MAX_OUTPUT)));
            assert!(ops.output(op.id).is_some_and(|t| t.len() <= MAX_OUTPUT + 64));
        }
        assert_eq!(ops.output(id), None, "the oldest went");
        assert_eq!(lock(&ops.outputs).len(), OUTPUTS);
    }

    #[test]
    fn choices_per_folder_reach_git_and_stay() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        for store in [StoreHandle::memory(false), StoreHandle::sqlite_in_memory().unwrap()] {
            let rt = Runtime::for_tests(&paths, Arc::new(store));
            let roots = roots("");
            assert_eq!(options(&rt, &roots), GitFolderOptions::default());
            set_options(&rt, &roots, |o| o.order = Some(CommitOrder::Plain));
            set_options(&rt, &roots, |o| o.long_paths = true);
            let kept = options(&rt, &roots);
            assert!(kept.long_paths && kept.order == Some(CommitOrder::Plain));
            let mut folder = GitFolder::new("x".into(), PathBuf::from(r"D:\foreign"), now());
            folder.safe = Some("D:/foreign".into());
            rt.store.put_git_folder(&folder).unwrap();
            let rules = rules(&rt.store);
            assert_eq!(rules.safe, [(PathBuf::from(r"D:\foreign"), "D:/foreign".to_string())]);
            assert_eq!(rules.long_paths, [roots.common_dir]);
        }
    }

    #[test]
    fn housekeeping_runs_once_an_hour_and_never_with_a_hook() {
        let tmp = tempfile::tempdir().unwrap();
        let Ok(git) = Git::discover_with(isolated_env(tmp.path()), launcher()) else { return };
        let repo = tmp.path().join("repo");
        plain_repo(&git, tmp.path(), &repo);
        let roots = git.checkout(&repo).unwrap().roots.clone();
        let state = GitState::default();
        assert!(state.upkeep_due(&roots));
        assert!(!state.upkeep_due(&roots));
        assert!(upkeep(&git, &repo).unwrap());
        std::fs::create_dir_all(repo.join(".git/hooks")).unwrap();
        std::fs::write(repo.join(".git/hooks/pre-auto-gc"), "#!/bin/sh\nexit 0\n").unwrap();
        assert!(!upkeep(&git, &repo).unwrap());
    }

    /// `gc.recentObjectsHook` is a command git runs, from the repository's own settings.
    #[test]
    fn housekeeping_runs_no_program_the_repository_names() {
        let tmp = tempfile::tempdir().unwrap();
        let env = isolated_env(tmp.path());
        let Ok(git) = Git::discover_with(env.clone(), launcher()) else { return };
        let repo = tmp.path().join("repo");
        plain_repo(&git, tmp.path(), &repo);
        let run = |args: &[&str]| crate::git::tests::run_git(git.exe(), &env, &repo, args);
        // Objects nothing names, and a second pack: housekeeping is due and asks the hook.
        for at in 0..3 {
            std::fs::write(repo.join("x.txt"), format!("{at}\n")).unwrap();
            for args in [&["add", "-A"][..], &["commit", "-q", "--amend", "-m", "again"], &["repack", "-q"]] {
                assert!(run(args).0, "{args:?}");
            }
        }
        std::fs::write(repo.join("loose.txt"), "loose\n").unwrap();
        assert!(run(&["add", "-A"]).0 && run(&["rm", "-q", "--cached", "loose.txt"]).0);
        let log = tmp.path().join("ran.log");
        let hook = format!("echo ran >> '{}'; true", log.display().to_string().replace('\\', "/"));
        for (key, value) in [
            ("gc.auto", "1"),
            ("gc.autoPackLimit", "1"),
            ("gc.pruneExpire", "1.seconds.ago"),
            ("gc.recentObjectsHook", hook.as_str()),
        ] {
            assert!(run(&["config", key, value]).0);
        }
        std::thread::sleep(Duration::from_secs(2));
        assert!(!upkeep(&git, &repo).unwrap());
        assert!(!log.exists(), "a program of the repository ran");
        assert!(run(&["maintenance", "run", "--auto", "--quiet"]).0);
        if !log.exists() {
            eprintln!("this git does not ask the hook here; the test shows nothing");
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_stopped_write_leaves_no_lock_of_its_own_and_keeps_another_processs() {
        use std::os::windows::fs::OpenOptionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let with = |others| Git::discover_with(isolated_env(tmp.path()), with_others(others));
        let Ok(git) = with(Some(false)) else { return };
        let repo = tmp.path().join("repo");
        plain_repo(&git, tmp.path(), &repo);
        let roots = git.checkout(&repo).unwrap().roots.clone();
        let state = GitState::default();
        // Another process's lock, held open.
        let theirs = repo.join(".git").join("packed-refs.lock");
        let held = std::fs::OpenOptions::new().create_new(true).write(true).share_mode(1 | 2).open(&theirs).unwrap();
        let mine = repo.join(".git").join("index.lock");
        let op = |own_locks: bool| Op { name: "test", repo: "r", roots: &roots, own_locks };
        let stopped = |git: &Git, own_locks: bool, gone: bool| {
            let err = state
                .write(git, &op(own_locks), ProcessUse::Write, |run| {
                    std::fs::write(&mine, "").unwrap();
                    run.cancel.cancel();
                    Err::<(), _>(GitError::Cancelled { command: "commit".into(), gone })
                })
                .unwrap_err();
            assert_eq!(err.code.as_deref(), Some("cancelled"));
        };
        stopped(&git, true, true);
        assert!(!mine.exists() && theirs.exists());
        assert!(state.ops().output(1).is_some_and(|t| t.contains("cancelled")));
        // Something of it may still run; another git does, or that is not known; or the operation
        // lets go of its locks before it is done: a lock is not touched.
        let cases =
            [(Some(false), true, false), (Some(true), true, true), (None, true, true), (Some(false), false, true)];
        for (others, own_locks, gone) in cases {
            stopped(&with(others).unwrap(), own_locks, gone);
            assert!(mine.exists(), "{others:?} {own_locks} {gone}");
        }
        drop(held);
        // A failure that is none of a stop touches no lock.
        let failed = GitError::Failed { command: "add".into(), code: "1".into(), stderr: "fatal: no".into() };
        assert!(state.write(&git, &op(true), ProcessUse::Write, |_| Err::<(), _>(failed)).is_err());
        assert!(mine.exists());
        assert_eq!(state.ops().output(6).as_deref(), Some("fatal: no"));
    }
}
