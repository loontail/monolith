//! Watching a project's repositories while a Git view shows them
//! (docs/design/redesign/git.md 5.3, 6.6). One watch per project, shared by its views; it starts
//! with the first view and ends with the last one. With nobody watching, nothing runs.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};

use monolith_core::ProjectId;
use monolith_git::watch::{Changed, News, Noise, RepoWatch, Target};
use monolith_git::{Probe, same_path};
use tauri::State;
use tauri::ipc::Channel;

use super::registry::{self, GitView};
use super::views::{GitEvent, RepoChange};
use super::{blocking, lock, project_of};
use crate::runtime::{CommandError, Runtime};

/// Takes a project's events; false when it cannot any more.
pub type Sink = Arc<dyn Fn(&GitEvent) -> bool + Send + Sync>;

#[derive(Default)]
struct ProjectWatch {
    sinks: Vec<(u64, Sink)>,
    running: Option<(Vec<Target>, RepoWatch)>,
    /// Counts the changes of `running`: of two that start at once the later one stays.
    turn: u64,
}

/// Who watches which project.
#[derive(Default)]
pub struct Watches {
    last: AtomicU64,
    projects: Mutex<HashMap<ProjectId, ProjectWatch>>,
}

fn change(what: Changed) -> RepoChange {
    match what {
        Changed::WorkTree => RepoChange::WorkTree,
        Changed::Index => RepoChange::Index,
        Changed::Head => RepoChange::Head,
        Changed::Refs => RepoChange::Refs,
        Changed::Stash => RepoChange::Stash,
        Changed::Op => RepoChange::Op,
        Changed::Config => RepoChange::Config,
        Changed::Fetch => RepoChange::Fetch,
    }
}

fn same_targets(a: &[Target], b: &[Target]) -> bool {
    a.len() == b.len()
        && a.iter().zip(b).all(|(a, b)| {
            a.id == b.id
                && a.ignore_case == b.ignore_case
                && same_path(&a.roots.top_level, &b.roots.top_level)
                && same_path(&a.roots.git_dir, &b.roots.git_dir)
                && same_path(&a.roots.common_dir, &b.roots.common_dir)
        })
}

impl Watches {
    fn add(&self, project: &ProjectId, sink: Sink) -> u64 {
        let id = self.last.fetch_add(1, Ordering::SeqCst) + 1;
        lock(&self.projects).entry(project.clone()).or_default().sinks.push((id, sink));
        id
    }

    /// Ends one view's watch; the project when it was the last one.
    fn remove(&self, id: u64) -> Option<ProjectId> {
        let mut projects = lock(&self.projects);
        let project = projects.iter().find(|(_, p)| p.sinks.iter().any(|(i, _)| *i == id))?.0.clone();
        let watch = projects.get_mut(&project)?;
        watch.sinks.retain(|(i, _)| *i != id);
        if !watch.sinks.is_empty() {
            return None;
        }
        let ended = projects.remove(&project);
        // A watch is let go of without the lock: its end waits for the system.
        drop(projects);
        drop(ended);
        Some(project)
    }

    /// Ends every watch of a project.
    pub fn forget(&self, project: &ProjectId) {
        let ended = lock(&self.projects).remove(project);
        // Let go of without the lock, as in `remove`.
        drop(ended);
    }

    /// The projects somebody watches.
    pub fn watched(&self) -> Vec<ProjectId> {
        lock(&self.projects).iter().filter(|(_, p)| !p.sinks.is_empty()).map(|(id, _)| id.clone()).collect()
    }

    /// Somebody watches the project.
    pub fn has(&self, project: &ProjectId) -> bool {
        lock(&self.projects).get(project).is_some_and(|p| !p.sinks.is_empty())
    }

    /// Hands an event to every view of the project. True when the last one is gone with that
    /// ([`GitView::tell`] ends what went on for it).
    #[must_use]
    pub fn send(&self, project: &ProjectId, event: &GitEvent) -> bool {
        let sinks: Vec<(u64, Sink)> = match lock(&self.projects).get(project) {
            Some(p) => p.sinks.clone(),
            None => return false,
        };
        let mut last = false;
        for (id, sink) in sinks {
            if !sink(event) {
                last |= self.remove(id).is_some();
            }
        }
        last
    }

    /// Watches what the project lists now. True while somebody watches it and what comes and goes
    /// in its folder is heard of.
    pub fn retarget(&self, rt: &Arc<Runtime>, view: &Arc<GitView>, project: &ProjectId) -> bool {
        if !self.has(project) {
            return false;
        }
        let Ok(row) = project_of(rt, project) else { return false };
        let folder = row.path.is_dir().then_some(row.path);
        let mut targets: Vec<Target> = Vec::new();
        if let Ok(git) = rt.git.find(rt) {
            for entry in view.entries(project) {
                if let Ok(Probe::Checkout(c)) = git.probe(&entry.path) {
                    targets.push(Target {
                        id: entry.id.clone(),
                        roots: c.roots.clone(),
                        ignore_case: c.config.bool("core.ignorecase") == Some(true),
                    });
                }
            }
        }
        let turn = {
            let mut projects = lock(&self.projects);
            let Some(p) = projects.get_mut(project) else { return false };
            if let Some((now, watch)) = &p.running
                && same_targets(now, &targets)
                && !watch.ended()
            {
                return watch.watches_folder();
            }
            p.turn += 1;
            p.turn
        };
        let noise: Noise = Arc::new(monolith_workspace::watch::is_noise);
        let started = RepoWatch::start(folder.as_deref(), targets.clone(), noise, news(rt, view, project));
        let (old, hears) = match started {
            Ok(watch) => {
                let hears = watch.watches_folder();
                let mut projects = lock(&self.projects);
                match projects.get_mut(project) {
                    Some(p) if p.turn == turn => (p.running.replace((targets, watch)), hears),
                    // Nobody watches any more, or a newer one is there.
                    _ => (Some((targets, watch)), hears),
                }
            }
            Err(e) => {
                tracing::warn!(error = %e, "a project's repositories cannot be watched");
                for repo in targets.iter().map(|t| Some(t.id.clone())).chain([None]) {
                    view.tell(project, &GitEvent::WatchLost { repo });
                }
                (None, false)
            }
        };
        drop(old);
        hears
    }
}

/// What a watch reports, as events of its project. It holds nothing alive.
fn news(rt: &Arc<Runtime>, view: &Arc<GitView>, project: &ProjectId) -> monolith_git::watch::Sink {
    let (rt, view, project): (Weak<Runtime>, Weak<GitView>, ProjectId) =
        (Arc::downgrade(rt), Arc::downgrade(view), project.clone());
    Arc::new(move |news| {
        let (Some(rt), Some(view)) = (rt.upgrade(), view.upgrade()) else { return };
        match news {
            News::Changed { id, what } => {
                let what: Vec<RepoChange> = what.into_iter().map(change).collect();
                view.tell(&project, &GitEvent::Changed { repo: id, what });
            }
            News::Repositories => registry::rescan(&rt, &view, &project),
            News::Lost { id } => view.tell(&project, &GitEvent::WatchLost { repo: Some(id) }),
            News::FolderLost => {
                view.unheard(&project);
                view.tell(&project, &GitEvent::WatchLost { repo: None });
            }
        }
    })
}

/// Starts watching a project for one view.
pub fn watch(rt: &Arc<Runtime>, view: &Arc<GitView>, project: &ProjectId, sink: Sink) -> Result<u64, CommandError> {
    project_of(rt, project)?;
    let id = view.watches.add(project, sink);
    view.watches.retarget(rt, view, project);
    Ok(id)
}

/// Ends one view's watch. With the last one the project's streams end too.
pub fn unwatch(view: &GitView, id: u64) {
    if let Some(project) = view.watches.remove(id) {
        view.unwatched(&project);
    }
}

/// The page that watched is gone (loaded again, after its process ended or in development): no
/// view of it is left to end its watches, so they all end here, and the new page starts its own.
pub fn page_gone(view: &GitView) {
    let ids: Vec<u64> = lock(&view.watches.projects).values().flat_map(|p| p.sinks.iter().map(|(id, _)| *id)).collect();
    for id in ids {
        unwatch(view, id);
    }
}

/// Watches a project's repositories: what changes in them, and the list when the folder was
/// looked through. The id goes back to `git_unwatch`.
#[tauri::command]
#[specta::specta]
pub async fn git_watch(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    project: ProjectId,
    on_event: Channel<GitEvent>,
) -> Result<u64, CommandError> {
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    let sink: Sink = Arc::new(move |event: &GitEvent| on_event.send(event.clone()).is_ok());
    blocking(move || watch(&rt, &view, &project, sink)).await
}

/// Ends a watch. An unknown id is no error.
#[tauri::command]
#[specta::specta]
pub async fn git_unwatch(view: State<'_, Arc<GitView>>, id: u64) -> Result<(), CommandError> {
    let view = Arc::clone(&view);
    blocking(move || {
        unwatch(&view, id);
        Ok(())
    })
    .await
}
