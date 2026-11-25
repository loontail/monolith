//! What a watch tells its views (docs/design/redesign/git.md 5.3, 6.6).

use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use super::*;
use crate::git::lock;
use crate::git::registry::list;
use crate::git::views::{FolderState, GitEvent, RepoChange};
use crate::git::watch::{Sink, unwatch, watch};

/// What one view was told.
#[derive(Clone, Default)]
struct Heard(Arc<Mutex<Vec<GitEvent>>>);

impl Heard {
    fn sink(&self) -> Sink {
        let heard = self.clone();
        Arc::new(move |event| {
            lock(&heard.0).push(event.clone());
            true
        })
    }

    fn take(&self) -> Vec<GitEvent> {
        std::mem::take(&mut lock(&self.0))
    }

    /// What was reported of a checkout until `what` came.
    fn until(&self, repo: &str, what: RepoChange) -> Vec<RepoChange> {
        let limit = Instant::now() + Duration::from_secs(15);
        let mut seen: Vec<RepoChange> = Vec::new();
        loop {
            for event in self.take() {
                if let GitEvent::Changed { repo: r, what } = event
                    && r == repo
                {
                    seen.extend(what);
                }
            }
            if seen.contains(&what) {
                seen.sort();
                seen.dedup();
                return seen;
            }
            assert!(Instant::now() < limit, "no {what:?} of {repo}; saw {seen:?}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// The next list.
    fn list(&self) -> RepoList {
        let limit = Instant::now() + Duration::from_secs(15);
        loop {
            let list = self.take().into_iter().rev().find_map(|e| match e {
                GitEvent::Repos { list } if !list.scanning => Some(list),
                _ => None,
            });
            if let Some(list) = list {
                return list;
            }
            assert!(Instant::now() < limit, "no list came");
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}

/// Lets everything that is still on its way arrive.
fn settle(heard: &Heard) {
    std::thread::sleep(Duration::from_millis(1200));
    heard.take();
}

fn commit_in(f: &Fixture, dir: &Path, name: &str) {
    std::fs::write(dir.join(name), "x\n").unwrap();
    f.commit(dir, name);
}

#[test]
fn every_checkout_of_a_project_is_heard_of() {
    let Some(f) = fixture() else { return };
    let nested = f.repo.join("libs").join("a");
    f.init(&nested);
    let ext = f.tmp.path().join("ext");
    f.git(&f.repo, &["worktree", "add", "-q", "-b", "side", ext.to_str().unwrap()]);
    let heard = Heard::default();
    let id = watch(&f.rt, &f.view, &f.project.id, heard.sink()).unwrap();
    assert!(list(&f.rt, &f.view, &f.project.id, false).unwrap().scanning);
    let found = heard.list();
    assert_eq!((found.folder.clone(), found.repos.len()), (FolderState::Ok, 3));
    let of = |name: &str| named(&found, name).id;
    let (root, inner, linked) = (of("proj"), of("a"), of("ext"));
    // The list is watched from now on: nothing has to be looked through again.
    assert!(!list(&f.rt, &f.view, &f.project.id, false).unwrap().scanning);
    settle(&heard);

    // A file, in each.
    f.write("a.txt", "a\n");
    assert_eq!(heard.until(&root, RepoChange::WorkTree), [RepoChange::WorkTree]);
    std::fs::write(nested.join("b.txt"), "b\n").unwrap();
    assert_eq!(heard.until(&inner, RepoChange::WorkTree), [RepoChange::WorkTree]);
    std::fs::write(ext.join("c.txt"), "c\n").unwrap();
    assert_eq!(heard.until(&linked, RepoChange::WorkTree), [RepoChange::WorkTree]);
    // The index alone moves no ref.
    f.git(&f.repo, &["add", "a.txt"]);
    let seen = heard.until(&root, RepoChange::Index);
    assert!(!seen.contains(&RepoChange::Refs) && !seen.contains(&RepoChange::Head), "{seen:?}");
    settle(&heard);
    // A commit in a linked worktree is the repository's, and that checkout's own index.
    commit_in(&f, &ext, "d.txt");
    heard.until(&linked, RepoChange::Refs);
    f.git(&f.repo, &["branch", "topic"]);
    heard.until(&root, RepoChange::Refs);
    f.git(&nested, &["switch", "-q", "-c", "other"]);
    heard.until(&inner, RepoChange::Head);
    f.git(&ext, &["switch", "-q", "-c", "other"]);
    heard.until(&linked, RepoChange::Head);
    f.git(&f.repo, &["config", "core.abbrev", "9"]);
    heard.until(&root, RepoChange::Config);
    f.write("a.txt", "more\n");
    f.git(&f.repo, &["stash", "push", "-q"]);
    heard.until(&root, RepoChange::Stash);
    settle(&heard);

    // Noise says nothing.
    f.write("node_modules/x/index.js", "x\n");
    f.write("target/debug/x", "x\n");
    std::thread::sleep(Duration::from_millis(900));
    let noise: Vec<GitEvent> = heard.take();
    assert!(noise.is_empty(), "{noise:?}");

    // Idle: no process runs.
    assert_eq!(f.runs.of(|| std::thread::sleep(Duration::from_millis(600))), 0);

    // With the last view the watch ends, and the next list is looked at again.
    unwatch(&f.view, id);
    unwatch(&f.view, id);
    f.write("late.txt", "x\n");
    std::thread::sleep(Duration::from_millis(900));
    assert!(heard.take().is_empty());
    assert!(list(&f.rt, &f.view, &f.project.id, false).unwrap().scanning);
}

#[test]
fn repositories_that_come_and_go_are_listed() {
    let Some(f) = fixture() else { return };
    let heard = Heard::default();
    let second = Heard::default();
    watch(&f.rt, &f.view, &f.project.id, heard.sink()).unwrap();
    let other = watch(&f.rt, &f.view, &f.project.id, second.sink()).unwrap();
    list(&f.rt, &f.view, &f.project.id, false).unwrap();
    assert_eq!(heard.list().repos.len(), 1);
    settle(&heard);
    // An agent makes one.
    let made = f.repo.join("libs").join("made");
    f.init(&made);
    let found = heard.list();
    let id = named(&found, "made").id;
    assert_eq!(named(&second.list(), "made").id, id, "every view of the project hears it");
    settle(&heard);
    // It is watched like the others at once.
    commit_in(&f, &made, "x.txt");
    heard.until(&id, RepoChange::Refs);
    unwatch(&f.view, other);
    settle(&heard);
    std::fs::rename(&made, f.tmp.path().join("away")).unwrap();
    assert_eq!(heard.list().repos.len(), 1);
    assert!(f.view.entry(&id).is_err());
}

#[test]
fn a_project_in_a_subfolder_hears_of_its_repository() {
    let Some(f) = fixture() else { return };
    let project = f.store_project("sub", &f.repo.join("src"));
    let heard = Heard::default();
    watch(&f.rt, &f.view, &project.id, heard.sink()).unwrap();
    list(&f.rt, &f.view, &project.id, false).unwrap();
    let id = row(&heard.list(), RepoKind::Root).id;
    settle(&heard);
    f.write("outside.txt", "above the project folder\n");
    heard.until(&id, RepoChange::WorkTree);
    f.git(&f.repo, &["add", "-A"]);
    heard.until(&id, RepoChange::Index);
    f.git(&f.repo, &["commit", "-q", "-m", "x"]);
    let seen = heard.until(&id, RepoChange::Refs);
    assert!(seen.contains(&RepoChange::Refs));
    // A merge that stops, and its end.
    f.git(&f.repo, &["switch", "-q", "-c", "side"]);
    f.write("outside.txt", "side\n");
    f.commit(&f.repo, "side");
    f.git(&f.repo, &["switch", "-q", "main"]);
    f.write("outside.txt", "main\n");
    f.commit(&f.repo, "main");
    settle(&heard);
    assert!(!f.git_try(&f.repo, &["merge", "-q", "side"]));
    heard.until(&id, RepoChange::Op);
    settle(&heard);
    f.git(&f.repo, &["merge", "--abort"]);
    heard.until(&id, RepoChange::Op);
}

#[test]
fn a_folder_that_is_made_anew_is_watched_again() {
    let Some(f) = fixture() else { return };
    let heard = Heard::default();
    watch(&f.rt, &f.view, &f.project.id, heard.sink()).unwrap();
    list(&f.rt, &f.view, &f.project.id, false).unwrap();
    let id = row(&heard.list(), RepoKind::Root).id;
    settle(&heard);
    // As `rm -rf` and a fresh clone do it.
    let limit = Instant::now() + Duration::from_secs(10);
    while std::fs::remove_dir_all(&f.repo).is_err() {
        assert!(Instant::now() < limit, "the folder cannot be deleted");
        std::thread::sleep(Duration::from_millis(50));
    }
    f.init(&f.repo);
    let again = loop {
        let list = heard.list();
        if list.folder == FolderState::Ok {
            break row(&list, RepoKind::Root).id;
        }
        // It was looked at while the folder was not there yet; nothing says that it came.
        registry::rescan(&f.rt, &f.view, &f.project.id);
    };
    assert_eq!(again, id);
    settle(&heard);
    f.write("a.txt", "a\n");
    heard.until(&id, RepoChange::WorkTree);
    f.git(&f.repo, &["add", "-A"]);
    heard.until(&id, RepoChange::Index);
}

#[test]
fn a_view_that_is_gone_is_forgotten() {
    let Some(f) = fixture() else { return };
    let dead: Sink = Arc::new(|_| false);
    watch(&f.rt, &f.view, &f.project.id, dead).unwrap();
    assert!(f.view.watches.has(&f.project.id));
    f.list();
    assert!(!f.view.watches.has(&f.project.id), "it did not take the list");
    assert!(watch(&f.rt, &f.view, &ProjectId::new("nope"), Arc::new(|_| true)).is_err());
}
