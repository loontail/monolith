//! "Fetch in the background" (docs/design/redesign/git.md 6.14): off unless the user turned it on
//! (`git.backgroundFetch`). Then, while the window has the focus, the checkouts a Git view watches
//! are fetched every five minutes, one at a time and at most a minute each.
//!
//! It is quiet: it asks nothing (no prompt, SSH in batch mode, the sign-in's own helpers only,
//! never interactive), shows nothing and tries nothing again. A refused sign-in gives the
//! repository its red line and keeps it out until a fetch, pull or push of the user's signs in;
//! a repository whose programs the user has not accepted is never fetched here.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use monolith_git::errors::{FailureCode, Ran, Verdict, classify};
use monolith_git::programs::Act;
use monolith_git::{GitError, ProcessUse, WriteRun, remote_url};
use monolith_store::path_key;

use super::registry::{GitView, Opened};
use super::state::Class;
use super::views::{GitEvent, RepoKind};
use super::{lock, programs};
use crate::runtime::Runtime;
use crate::settings::{SettingKey, flag};

/// How often a checkout is fetched.
const EVERY: Duration = Duration::from_secs(5 * 60);
/// How often it is looked whether one is due.
const TICK: Duration = Duration::from_secs(30);
/// The longest one fetch may take.
const LIMIT: Duration = Duration::from_secs(60);

/// What the background fetch knows of this run.
#[derive(Default)]
pub struct Fetcher {
    /// When each repository was fetched here last.
    last: std::sync::Mutex<HashMap<String, Instant>>,
    /// Repositories whose sign-in was refused here: out until the user's own run signs in.
    out: std::sync::Mutex<HashSet<String>>,
}

/// How one checkout's fetch went.
#[derive(Debug, PartialEq, Eq)]
pub enum Fetched {
    Done,
    /// Not due, nothing to fetch from, its programs are not accepted, or something else runs.
    Skipped,
    /// The sign-in was refused: it waits for the user.
    SignIn,
    Failed,
}

impl Fetcher {
    /// A run the user started signed in there: the background may fetch it again.
    pub fn signed_in(&self, o: &Opened) {
        lock(&self.out).remove(&path_key(&o.checkout.roots.common_dir));
    }

    /// Tests: the checkout waits for the user's own run to sign in.
    #[cfg(test)]
    pub fn is_out(&self, o: &Opened) -> bool {
        lock(&self.out).contains(&path_key(&o.checkout.roots.common_dir))
    }

    /// Fetches one checkout, when it is due.
    pub fn fetch(&self, rt: &Runtime, o: &Opened) -> Fetched {
        let key = path_key(&o.checkout.roots.common_dir);
        if lock(&self.out).contains(&key)
            || lock(&self.last).get(&key).is_some_and(|at| at.elapsed() < EVERY)
            || remote_url::remotes(&o.checkout.config).is_empty()
        {
            return Fetched::Skipped;
        }
        // Nothing the user did not accept runs, and nothing is asked.
        match programs::unaccepted(rt, o, Act::Fetch, false) {
            Ok(missing) if missing.is_empty() => {}
            _ => return Fetched::Skipped,
        }
        let Ok(_held) = rt.git.begin(&o.checkout.roots, &[Class::Net]) else { return Fetched::Skipped };
        let Ok(identity) = rt.git.identity(&o.git, &o.checkout.roots, ProcessUse::Background) else {
            return Fetched::Skipped;
        };
        lock(&self.last).insert(key.clone(), Instant::now());
        let running = rt.git.ops().start();
        let (stop, wait) = std::sync::mpsc::channel::<()>();
        let token = running.token.clone();
        // A minute at most: then it is stopped.
        let watchdog = std::thread::Builder::new().name("git-fetch-limit".into()).spawn(move || {
            if wait.recv_timeout(LIMIT).is_err() {
                token.cancel();
            }
        });
        let out = o.git.fetch(o.dir(), None, &WriteRun::new(&identity, &running.token));
        drop(stop);
        if let Ok(w) = watchdog {
            let _ = w.join();
        }
        let branch = monolith_git::identity::branch_of(&o.checkout.roots);
        match out {
            Ok(()) => {
                rt.git_identities.note_success(&o.git, &o.checkout, branch.as_deref());
                tracing::info!(op = "backgroundFetch", "git operation");
                Fetched::Done
            }
            Err(GitError::Failed { stderr, .. }) => match classify(&Ran { stderr: &stderr, ..Ran::default() }) {
                Verdict::Failed(f)
                    if matches!(f.code, FailureCode::AuthNeeded | FailureCode::AuthDenied | FailureCode::SshDenied) =>
                {
                    rt.git_identities.note_failure(&o.git, &o.checkout, branch.as_deref(), f.code);
                    lock(&self.out).insert(key);
                    tracing::info!(code = f.code.as_str(), "a background fetch could not sign in");
                    Fetched::SignIn
                }
                _ => {
                    tracing::info!("a background fetch failed");
                    Fetched::Failed
                }
            },
            Err(e) => {
                tracing::info!(code = e.code(), "a background fetch did not finish");
                Fetched::Failed
            }
        }
    }

    /// One round over what the Git views watch; each fetched checkout's views are told.
    pub fn round(&self, rt: &Runtime, view: &GitView) {
        for project in view.watches.watched() {
            let listed = view.known(&project).map(|l| l.repos).unwrap_or_default();
            // A submodule is fetched with its superproject's Update.
            for repo in listed.iter().filter(|r| r.kind != RepoKind::Submodule && r.problem.is_none()) {
                let Ok(o) = view.open(rt, &repo.id) else { continue };
                if self.fetch(rt, &o) == Fetched::Done {
                    view.tell(&project, &GitEvent::Fetched { repo: repo.id.clone() });
                }
            }
        }
    }
}

/// Runs the background fetch for the life of the app. `focused`: the user is at the window.
pub fn start(rt: &Arc<Runtime>, view: &Arc<GitView>, focused: Box<dyn Fn() -> bool + Send>) {
    let (rt, view) = (Arc::downgrade(rt), Arc::downgrade(view));
    let spawned = std::thread::Builder::new().name("git-background-fetch".into()).spawn(move || {
        loop {
            std::thread::sleep(TICK);
            let (Some(rt), Some(view)) = (rt.upgrade(), view.upgrade()) else { return };
            if rt.is_ending() {
                return;
            }
            if flag(&rt.store, SettingKey::GitBackgroundFetch) && focused() {
                rt.git.fetcher().round(&rt, &view);
            }
        }
    });
    if let Err(e) = spawned {
        tracing::warn!(error = %e, "the background fetch could not start");
    }
}
