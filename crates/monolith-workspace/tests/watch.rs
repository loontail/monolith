//! One watcher per root (spike-ide 21-25): changes arrive at once, later ones at most every
//! 100 ms, noise folders and protected names never, git metadata as a flag, large bursts
//! as folders.

#![cfg(windows)]
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use common::{corpus, write};
use monolith_core::workspace::{FsChangeBatch, FsChangeKind};

#[derive(Default)]
struct Seen {
    batches: Mutex<Vec<(Instant, FsChangeBatch)>>,
    cv: Condvar,
}

impl Seen {
    fn sink(self: &Arc<Self>) -> monolith_workspace::Sink {
        let me = Arc::clone(self);
        Arc::new(move |b| {
            me.batches.lock().unwrap().push((Instant::now(), b));
            me.cv.notify_all();
        })
    }

    /// Waits until `pred` holds for the batches so far (or the timeout).
    fn wait(&self, timeout: Duration, pred: impl Fn(&[(Instant, FsChangeBatch)]) -> bool) -> bool {
        let deadline = Instant::now() + timeout;
        let mut g = self.batches.lock().unwrap();
        while !pred(&g) {
            let now = Instant::now();
            if now >= deadline {
                return false;
            }
            g = self.cv.wait_timeout(g, deadline - now).unwrap().0;
        }
        true
    }

    fn paths(&self) -> Vec<String> {
        self.batches.lock().unwrap().iter().flat_map(|(_, b)| b.changes.iter().map(|c| c.path.clone())).collect()
    }
}

#[test]
fn changes_arrive_filtered_with_git_as_a_flag() {
    let c = corpus();
    std::fs::create_dir_all(c.proj.join(".git").join("objects").join("ab")).unwrap();
    std::fs::create_dir_all(c.proj.join("node_modules").join("pkg")).unwrap();
    let seen = Arc::new(Seen::default());
    let id = c.ws.watch(&c.root.id, seen.sink()).unwrap();
    // The first change goes out at once (leading edge).
    let t0 = Instant::now();
    write(&c.proj.join("new.txt"), "x");
    assert!(seen.wait(Duration::from_secs(5), |b| !b.is_empty()), "no batch");
    let first = seen.batches.lock().unwrap()[0].clone();
    assert!(first.0 - t0 < Duration::from_millis(500), "first batch after {:?}", first.0 - t0);
    assert!(first.1.changes.iter().any(|ch| ch.path == "new.txt" && ch.kind == FsChangeKind::Created), "{:?}", first.1);
    assert_eq!(first.1.root, c.root.id);
    // Noise, protected names and git metadata.
    write(&c.proj.join("node_modules").join("pkg").join("index.js"), "x");
    write(&c.proj.join("target").join("debug").join("a.o"), "x");
    write(&c.proj.join(".git").join("objects").join("ab").join("cdef"), "x");
    write(&c.proj.join(".credentials.json"), "changed");
    write(&c.proj.join("sub").join(".claude.json"), "changed");
    write(&c.proj.join(".git").join("HEAD"), "ref: refs/heads/main\n");
    write(&c.proj.join("src").join("lib.rs"), "pub fn x() {}\n");
    assert!(seen.wait(Duration::from_secs(5), |b| b.iter().any(|(_, x)| x.git)), "no git flag");
    assert!(
        seen.wait(Duration::from_secs(5), |b| b
            .iter()
            .any(|(_, x)| x.changes.iter().any(|ch| ch.path == "src/lib.rs")))
    );
    std::thread::sleep(Duration::from_millis(300));
    let paths = seen.paths();
    for bad in ["node_modules", "target", ".git", "credentials", "claude.json"] {
        assert!(!paths.iter().any(|p| p.to_lowercase().contains(bad)), "{bad} leaked: {paths:?}");
    }
    c.ws.unwatch(id);
    assert_eq!(c.ws.watched_roots(), 0);
}

#[test]
fn batches_are_throttled_and_bursts_collapse_to_folders() {
    let c = corpus();
    std::fs::create_dir_all(c.proj.join("burst")).unwrap();
    let seen = Arc::new(Seen::default());
    let a = c.ws.watch(&c.root.id, seen.sink()).unwrap();
    // A second subscriber shares the watcher.
    let other = Arc::new(Seen::default());
    let b = c.ws.watch(&c.root.id, other.sink()).unwrap();
    assert_eq!(c.ws.watched_roots(), 1);
    for i in 0..3000 {
        std::fs::write(c.proj.join("burst").join(format!("f{i}.txt")), "x").unwrap();
    }
    let collapsed =
        seen.wait(Duration::from_secs(10), |b| b.iter().any(|(_, x)| x.folders.iter().any(|f| f == "burst")));
    let sizes: Vec<(usize, usize, bool)> =
        seen.batches.lock().unwrap().iter().map(|(_, x)| (x.changes.len(), x.folders.len(), x.rescan)).collect();
    assert!(collapsed, "no collapsed batch: {sizes:?}");
    std::thread::sleep(Duration::from_millis(400));
    let batches = seen.batches.lock().unwrap().clone();
    for w in batches.windows(2) {
        let gap = w[1].0 - w[0].0;
        assert!(gap >= Duration::from_millis(90), "batches {gap:?} apart");
    }
    for (_, x) in &batches {
        assert!(x.changes.len() <= 256);
    }
    assert!(!other.batches.lock().unwrap().is_empty());
    c.ws.unwatch(a);
    assert_eq!(c.ws.watched_roots(), 1);
    c.ws.unwatch(b);
    assert_eq!(c.ws.watched_roots(), 0);
}

#[test]
fn every_watch_ends_with_the_page_that_asked_for_it() {
    let c = corpus();
    let seen = Arc::new(Seen::default());
    let _a = c.ws.watch(&c.root.id, seen.sink()).unwrap();
    let _b = c.ws.watch(&c.root.id, seen.sink()).unwrap();
    assert_eq!(c.ws.watched_roots(), 1);
    c.ws.unwatch_all();
    assert_eq!(c.ws.watched_roots(), 0);
    // Nothing is told any more, and the next page watches anew.
    write(&c.proj.join("after.txt"), "x");
    assert!(!seen.wait(Duration::from_millis(600), |b| !b.is_empty()), "a gone page was told");
    let again = Arc::new(Seen::default());
    let id = c.ws.watch(&c.root.id, again.sink()).unwrap();
    write(&c.proj.join("again.txt"), "x");
    assert!(again.wait(Duration::from_secs(5), |b| !b.is_empty()), "the new watch hears nothing");
    c.ws.unwatch(id);
}

#[test]
fn a_picked_file_reports_only_itself() {
    let c = corpus();
    let pick =
        c.ws.add_root(monolith_workspace::RootSpec {
            kind: monolith_core::workspace::RootKind::Pick,
            path: c.proj.join("ok.txt"),
            scope: "pick".into(),
            read_only: true,
        })
        .unwrap();
    let seen = Arc::new(Seen::default());
    let id = c.ws.watch(&pick.id, seen.sink()).unwrap();
    write(&c.proj.join("other.txt"), "x");
    write(&c.proj.join("ok.txt"), "changed\n");
    assert!(seen.wait(Duration::from_secs(5), |b| !b.is_empty()));
    std::thread::sleep(Duration::from_millis(300));
    assert!(seen.paths().iter().all(String::is_empty), "{:?}", seen.paths());
    c.ws.unwatch(id);
}
