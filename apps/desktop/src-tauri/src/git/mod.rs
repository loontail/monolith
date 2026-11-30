//! Git: the commands behind the Git views. The
//! engine is `monolith-git`, which runs the user's own `git.exe`.
//!
//! - [`state`]: that git, with what the user chose per folder; who writes where; the operations
//!   of this run.
//! - [`registry`]: a project's repositories and their ids for this run. Every command takes an
//!   id, never a path, and asks the workspace guard again.
//! - [`read`]: what the views show. No read changes the git folder, reaches the network or runs
//!   a program the repository names. [`find`]: the commits a filter of the graph keeps, and the
//!   look into what commits changed.
//! - [`ops`]: operations, as data, on the user's click (hard constraint 4).
//! - [`folders`]: making a folder a repository, trusting one of another Windows user.
//! - [`prompts`]: what SSH asks the user for an operation the user started (the Prompt dialog).
//! - [`watch`]: what changes, while a view looks; [`fetcher`]: the fetch in the background the
//!   user may turn on.
//! - [`prs`]: the open pull requests on the connected host; [`avatars`]: the pictures of the
//!   graph's authors there; [`hosted`]: the repositories of the profile's hosts for Add a remote.
//!
//! Nothing here is reachable from a bridge endpoint or an agent.

pub mod avatars;
pub mod fetcher;
pub mod find;
pub mod folders;
pub mod hosted;
mod journal;
mod launcher;
mod local;
mod net;
pub mod ops;
pub(crate) mod programs;
pub mod prompts;
pub mod prs;
pub mod read;
pub mod registry;
pub mod state;
pub mod views;
pub mod watch;

use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use monolith_core::{Project, ProjectId};
use monolith_git::{GitError, locks};

pub use registry::GitView;
pub use state::GitState;

use crate::runtime::{CommandError, CommandErrorKind, Runtime};

/// Checks and reads running at once while a list is built.
const THREADS: usize = 4;

/// How long "is this commit on a remote" may take before it counts as yes. (Under test the
/// machine may be busy with the other tests.)
const PUSHED_LIMIT: Duration = if cfg!(test) { Duration::from_secs(30) } else { monolith_git::state::PUSHED_LIMIT };

pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// What git did not do, as a command's error.
pub(crate) fn git_error(e: GitError) -> CommandError {
    if locks::is_locked(&e) {
        return CommandError::refused(
            "gitBusy",
            "another git process holds this repository's index (index.lock); try again when it is done",
        );
    }
    let kind = match e {
        GitError::Invalid(_) => CommandErrorKind::InvalidValue,
        _ => CommandErrorKind::Refused,
    };
    CommandError::new(kind, Some(e.code()), e.line())
}

/// What the webview sent is nothing git may get.
pub(crate) fn invalid(what: &str) -> CommandError {
    CommandError::new(CommandErrorKind::InvalidValue, Some("invalid"), what)
}

/// A path with the name of a file that holds an AI sign-in in it (hard constraint 2).
pub(crate) fn protected(path: &str) -> bool {
    path.split(['/', '\\'])
        .any(|part| monolith_adapter_claude::profiles::CREDENTIAL_NAMES.iter().any(|n| part.eq_ignore_ascii_case(n)))
}

pub(crate) fn project_of(rt: &Runtime, id: &ProjectId) -> Result<Project, CommandError> {
    rt.store.get_project(id)?.ok_or_else(|| CommandError::not_found(format!("no project {id}")))
}

pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, CommandError> + Send + 'static,
) -> Result<T, CommandError> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(CommandError::join)?
}

/// `f` of each item, a few at a time; `None` where its thread panicked.
pub(crate) fn in_threads<T: Sync, R: Send>(items: &[T], f: impl Fn(&T) -> R + Sync) -> Vec<Option<R>> {
    let per = items.len().div_ceil(THREADS).max(1);
    let f = &f;
    std::thread::scope(|s| {
        let handles: Vec<_> = items
            .chunks(per)
            .map(|chunk| (chunk.len(), s.spawn(move || chunk.iter().map(f).collect::<Vec<R>>())))
            .collect();
        handles
            .into_iter()
            .flat_map(|(n, h)| match h.join() {
                Ok(done) => done.into_iter().map(Some).collect::<Vec<_>>(),
                Err(_) => (0..n).map(|_| None).collect(),
            })
            .collect()
    })
}

#[cfg(test)]
pub(crate) mod tests;
