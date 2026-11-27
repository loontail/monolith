//! Quick open and find in files on a large tree (W4-05 Accept: quick open under 300 ms on a
//! synthetic 200k-file tree; files-editor.md 6.1: the first results under 60 ms and a cancel
//! under 20 ms, with two lines of context), and on any folder named by
//! `MONOLITH_SEARCH_BENCH_ROOT` (the report's numbers for this repository). Ignored by default: run with
//! `cargo test --release -p monolith-workspace --test search_perf -- --ignored --nocapture`.

#![cfg(windows)]
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant};

use monolith_core::search::{SearchEvent, SearchOptions};
use monolith_core::workspace::RootKind;
use monolith_workspace::{RootSpec, Workspace};

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

/// Quick open's first non-empty answer after the root's first query, and the full walk.
fn quick_open(ws: &Workspace, root: &monolith_core::RootId, query: &str) -> (Duration, Duration, u32) {
    let start = Instant::now();
    let mut first = None;
    loop {
        let r = ws.quick_open(root, query, 50, false).unwrap();
        if first.is_none() && !r.items.is_empty() {
            first = Some(start.elapsed());
        }
        if r.complete {
            let warm = Instant::now();
            let again = ws.quick_open(root, query, 50, false).unwrap();
            assert!(!again.items.is_empty(), "nothing for {query}");
            eprintln!("  warm query {query:?}: {:.1} ms", ms(warm.elapsed()));
            return (first.unwrap_or_else(|| start.elapsed()), start.elapsed(), r.indexed);
        }
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// Searches once and prints it; returns when the first results arrived.
fn search(ws: &Workspace, root: &monolith_core::RootId, pattern: &str, regex: bool) -> Option<Duration> {
    let opts = SearchOptions { pattern: pattern.into(), regex, context: 2, ..Default::default() };
    let start = Instant::now();
    let mut first = None;
    let s = ws
        .search(root, &opts, &[], &AtomicBool::new(false), &mut |e| {
            if first.is_none() && matches!(e, SearchEvent::Files { .. }) {
                first = Some(start.elapsed());
            }
        })
        .unwrap();
    eprintln!(
        "  search {pattern:?}: first {:.0} ms, all {:.0} ms; {} files, {} lines, {} matches; {} searched, {} skipped",
        first.map_or(f64::NAN, ms),
        ms(start.elapsed()),
        s.files,
        s.lines,
        s.matches,
        s.searched,
        s.skipped_large
    );
    first
}

/// From the cancel after the first batch to the search's end.
fn cancel_latency(ws: &Workspace, root: &monolith_core::RootId) -> Duration {
    let opts = SearchOptions { pattern: "file".into(), context: 2, ..Default::default() };
    let cancel = AtomicBool::new(false);
    let mut at = None;
    let s = ws
        .search(root, &opts, &[], &cancel, &mut |e| {
            if at.is_none() && matches!(e, SearchEvent::Files { .. }) {
                at = Some(Instant::now());
                cancel.store(true, std::sync::atomic::Ordering::Relaxed);
            }
        })
        .unwrap();
    assert!(s.cancelled, "{s:?}");
    at.map_or(Duration::ZERO, |t| t.elapsed())
}

fn root_of(ws: &Workspace, path: &Path) -> monolith_core::RootId {
    ws.add_root(RootSpec { kind: RootKind::Project, path: path.to_path_buf(), scope: "bench".into(), read_only: false })
        .unwrap()
        .id
}

#[test]
#[ignore = "builds a 200k-file tree"]
fn first_results_on_a_200k_file_tree() {
    let tmp = tempfile::tempdir().unwrap();
    let base = tmp.path().join("tree");
    let made = Instant::now();
    std::thread::scope(|s| {
        for t in 0..8 {
            let base = &base;
            s.spawn(move || {
                for d in (t..2000).step_by(8) {
                    let dir = base.join(format!("pkg{:02}", d % 50)).join(format!("mod{d:04}"));
                    std::fs::create_dir_all(&dir).unwrap();
                    for f in 0..100 {
                        let body = if f == 7 { format!("needle {d}\n") } else { format!("file {d} {f}\n") };
                        std::fs::write(dir.join(format!("item_{d:04}_{f:03}.rs")), body).unwrap();
                    }
                }
            });
        }
    });
    eprintln!("made 200000 files in {:.1} s", made.elapsed().as_secs_f64());
    let ws = Workspace::new(&common::spec(tmp.path()));
    let root = root_of(&ws, &base);
    let (first, all, n) = quick_open(&ws, &root, "item_1234_056");
    eprintln!("  quick open: first answer {:.0} ms, index complete {:.0} ms, {n} entries", ms(first), ms(all));
    // The first search reads the tree cold; the timed ones find it in the system's cache, as
    // a search typed after the tree showed does.
    search(&ws, &root, "needle", false);
    let literal = search(&ws, &root, "needle", false);
    let regex = search(&ws, &root, r"needle \d+", true);
    let cancel = cancel_latency(&ws, &root);
    eprintln!("  cancel: {:.1} ms", ms(cancel));
    assert!(first < Duration::from_millis(300), "quick open: {first:?}");
    let limit = Duration::from_millis(60);
    assert!(literal.is_some_and(|f| f < limit), "search: {literal:?}");
    assert!(regex.is_some_and(|f| f < limit), "regex search: {regex:?}");
    assert!(cancel < Duration::from_millis(20), "cancel: {cancel:?}");
}

#[test]
#[ignore = "needs MONOLITH_SEARCH_BENCH_ROOT"]
fn numbers_for_a_real_folder() {
    let Some(path) = std::env::var_os("MONOLITH_SEARCH_BENCH_ROOT") else { return };
    let tmp = tempfile::tempdir().unwrap();
    let ws = Workspace::new(&common::spec(tmp.path()));
    let root = root_of(&ws, Path::new(&path));
    let (first, all, n) = quick_open(&ws, &root, "main.rs");
    eprintln!("  quick open: first answer {:.0} ms, index complete {:.0} ms, {n} entries", ms(first), ms(all));
    for q in ["keys", "SearchPanel", "srcwsidx"] {
        let t = Instant::now();
        let r = ws.quick_open(&root, q, 50, false).unwrap();
        eprintln!("  query {q:?}: {:.1} ms, best {:?}", ms(t.elapsed()), r.items.first().map(|i| &i.path));
    }
    // The first search reads every file (cold when nothing read them before); the same
    // search again, then others, find them in the system's cache.
    search(&ws, &root, "fn ", false);
    search(&ws, &root, "fn ", false);
    search(&ws, &root, "the", false);
    search(&ws, &root, "zq-never-there-7f3a", false);
    search(&ws, &root, r"impl\s+\w+\s+for", true);
}
