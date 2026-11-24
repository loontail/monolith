//! Quick open and find in files (W4-05) on the hostile corpus: protected files are never
//! indexed, listed or searched; ignored and generated files stay out unless asked; the index
//! follows the watcher; search options, encodings, caps and cancel; replace only over the
//! version the search showed.

#![cfg(windows)]
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use common::{SECRET, corpus, mklink_j, write};
use dardanus_core::RootId;
use dardanus_core::search::{ReplaceFile, SearchEvent, SearchFile, SearchOptions, SearchSummary};
use dardanus_core::workspace::{FsErrorCode, RootKind};
use dardanus_workspace::{RootSpec, Workspace};

/// The index once its first walk is done.
fn index(ws: &Workspace, root: &RootId) -> Vec<(String, bool)> {
    let start = Instant::now();
    loop {
        let (list, complete) = ws.index_entries(root).unwrap();
        if complete {
            return list;
        }
        assert!(start.elapsed() < Duration::from_secs(20), "the index never completed");
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Waits until the index (after the watcher's news) satisfies `ok`.
fn eventually(ws: &Workspace, root: &RootId, what: &str, ok: impl Fn(&[(String, bool)]) -> bool) {
    let start = Instant::now();
    loop {
        let list = index(ws, root);
        if ok(&list) {
            return;
        }
        assert!(start.elapsed() < Duration::from_secs(5), "{what}: {list:?}");
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn has(list: &[(String, bool)], path: &str) -> bool {
    list.iter().any(|(p, _)| p == path)
}

fn search(ws: &Workspace, root: &RootId, opts: &SearchOptions) -> (Vec<SearchFile>, SearchSummary) {
    let cancel = AtomicBool::new(false);
    let mut files = Vec::new();
    let mut done = None;
    let summary = ws
        .search(root, opts, &cancel, &mut |e| match e {
            SearchEvent::Files { files: f } => files.extend(f),
            SearchEvent::Done { summary } => done = Some(summary),
        })
        .unwrap();
    assert_eq!(done.as_ref(), Some(&summary), "the summary goes out once, last");
    files.sort_by(|a, b| a.path.cmp(&b.path));
    (files, summary)
}

fn find(pattern: &str) -> SearchOptions {
    SearchOptions { pattern: pattern.into(), ..Default::default() }
}

fn paths(files: &[SearchFile]) -> Vec<&str> {
    files.iter().map(|f| f.path.as_str()).collect()
}

/// A component that names a credential or account file, in any case.
fn protected(path: &str) -> bool {
    path.split('/').any(|c| {
        let c = c.to_lowercase();
        [".credentials.json", ".claude.json", ".oauth_refresh.lock"].iter().any(|n| c.starts_with(n))
    })
}

#[test]
fn protected_files_are_never_indexed_listed_or_searched() {
    let c = corpus();
    // An innocent name for a credential file, and junctions into the data root and the
    // user's folder: listed as links at most, never read, never entered.
    std::fs::hard_link(c.user.join(".claude").join(".credentials.json"), c.proj.join("notes-link.txt")).unwrap();
    mklink_j(&c.proj.join("jhome"), &c.home);
    mklink_j(&c.proj.join("juser"), &c.user);
    let user =
        c.ws.add_root(RootSpec {
            kind: RootKind::Project,
            path: c.user.clone(),
            scope: "project:u".into(),
            read_only: false,
        })
        .unwrap();

    let proj = index(&c.ws, &c.root.id);
    assert!(has(&proj, "src/main.rs") && has(&proj, "ok.txt") && has(&proj, "notes/.config.json"), "{proj:?}");
    assert!(has(&proj, "jhome") && has(&proj, "juser"), "links are listed");
    for (p, _) in &proj {
        assert!(!protected(p), "{p}");
        assert!(!p.starts_with("jhome/") && !p.starts_with("juser/"), "a link was entered: {p}");
    }

    let home = index(&c.ws, &user.id);
    for ok in [".claude/skills/s/SKILL.md", ".claude/settings.json", "AppData/Roaming/Other/y.txt"] {
        assert!(has(&home, ok), "{ok}: {home:?}");
    }
    for (p, _) in &home {
        let low = p.to_lowercase();
        assert!(!protected(p), "{p}");
        assert!(
            !low.starts_with(".claude/backups")
                && !low.starts_with(".claude/remote-settings")
                && !low.starts_with("appdata/roaming/anthropic")
                && low != ".config.json",
            "{p}"
        );
    }

    // Quick open never answers with them either, whatever is typed.
    for root in [&c.root.id, &user.id] {
        for q in ["credentials", ".claude.json", "oauth", "backups", "remote", "anthropic", "sqlite", "notes"] {
            for item in c.ws.quick_open(root, q, 200, true).unwrap().items {
                assert!(!protected(&item.path), "{q}: {}", item.path);
                assert!(!item.path.to_lowercase().contains("anthropic"), "{q}: {}", item.path);
                assert!(!item.path.to_lowercase().contains("backups"), "{q}: {}", item.path);
            }
        }
    }

    // Their contents are never searched, ignored files and generated folders included.
    for root in [&c.root.id, &user.id] {
        let (files, summary) = search(&c.ws, root, &SearchOptions { include_ignored: true, ..find(SECRET) });
        assert!(files.is_empty(), "{:?}", paths(&files));
        assert!(summary.searched > 0);
    }
}

#[test]
fn ignored_and_generated_files_stay_out_unless_asked() {
    let c = corpus();
    write(&c.proj.join("src").join("lib").join("keep.rs"), "needle\n");
    // `target/` in the corpus's .gitignore matches at any depth.
    write(&c.proj.join("src").join("target").join("deep.rs"), "needle\n");
    write(&c.proj.join("node_modules").join("pkg").join("index.js"), "needle\n");
    write(&c.proj.join(".git").join("config"), "needle\n");
    write(&c.proj.join("app.log"), "needle\n");
    write(&c.proj.join("target").join("out.txt"), "needle\n");
    let list = index(&c.ws, &c.root.id);
    assert!(has(&list, "src/lib/keep.rs"));
    for gone in [
        "app.log",
        "target",
        "target/x.o",
        "src/target",
        "node_modules",
        "node_modules/pkg/index.js",
        ".git",
        ".git/config",
    ] {
        assert!(!has(&list, gone), "{gone}");
    }
    let (files, _) = search(&c.ws, &c.root.id, &find("needle"));
    assert_eq!(paths(&files), ["src/lib/keep.rs"]);
    let (files, _) = search(&c.ws, &c.root.id, &SearchOptions { include_ignored: true, ..find("needle") });
    assert_eq!(
        paths(&files),
        ["app.log", "node_modules/pkg/index.js", "src/lib/keep.rs", "src/target/deep.rs", "target/out.txt"]
    );
}

#[test]
fn the_index_follows_the_watcher() {
    let c = corpus();
    let r = &c.root.id;
    index(&c.ws, r);
    write(&c.proj.join("src").join("fresh_file.rs"), "x\n");
    eventually(&c.ws, r, "a new file", |l| has(l, "src/fresh_file.rs"));
    let found = c.ws.quick_open(r, "fresh_file", 10, false).unwrap();
    assert_eq!(found.items.first().map(|i| i.path.as_str()), Some("src/fresh_file.rs"));
    std::fs::remove_file(c.proj.join("src").join("fresh_file.rs")).unwrap();
    eventually(&c.ws, r, "a removed file", |l| !has(l, "src/fresh_file.rs"));

    write(&c.proj.join("fresh").join("a").join("b.txt"), "x\n");
    write(&c.proj.join("fresh").join(".credentials.json"), SECRET);
    write(&c.proj.join("fresh").join("x.log"), "ignored\n");
    eventually(&c.ws, r, "a new folder", |l| has(l, "fresh/a/b.txt") && has(l, "fresh/a"));
    std::fs::rename(c.proj.join("fresh"), c.proj.join("moved")).unwrap();
    eventually(&c.ws, r, "a moved folder", |l| {
        has(l, "moved/a/b.txt") && !l.iter().any(|(p, _)| p.starts_with("fresh"))
    });
    let list = index(&c.ws, r);
    assert!(!list.iter().any(|(p, _)| protected(p)), "{list:?}");
    assert!(!has(&list, "moved/x.log"));

    // A changed .gitignore rebuilds the index.
    write(&c.proj.join(".gitignore"), "target/\n*.log\n*.rs\n");
    eventually(&c.ws, r, "a new ignore rule", |l| !has(l, "src/main.rs") && has(l, "ok.txt"));
}

#[test]
fn search_options_encodings_and_caps() {
    let c = corpus();
    let r = &c.root.id;
    write(&c.proj.join("src").join("a.rs"), "fn needle() {}\nlet x = 1;\n    let y = needle;\n");
    write(&c.proj.join("docs").join("b.md"), "A Needle here\n");
    std::fs::write(c.proj.join("bin.dat"), b"needle\0\x01\x02").unwrap();
    let big = std::fs::File::create(c.proj.join("big.txt")).unwrap();
    big.set_len(17 << 20).unwrap();
    drop(big);
    let (cp, _, _) = encoding_rs::WINDOWS_1251.encode("Привет, needle\r\n");
    std::fs::write(c.proj.join("cp1251.txt"), &cp).unwrap();
    let mut utf16 = vec![0xFF, 0xFE];
    utf16.extend("утф needle\n".encode_utf16().flat_map(u16::to_le_bytes));
    std::fs::write(c.proj.join("utf16.txt"), &utf16).unwrap();
    write(&c.proj.join(".mcp.json"), "{\"needle\": 1}\n");

    let (files, summary) = search(&c.ws, r, &find("needle"));
    assert_eq!(paths(&files), [".mcp.json", "cp1251.txt", "docs/b.md", "src/a.rs", "utf16.txt"]);
    assert_eq!(summary.skipped_large, 1, "big.txt");
    assert_eq!((summary.files, summary.lines, summary.matches), (5, 6, 6));
    assert!(!summary.limit_hit && !summary.cancelled);
    let a = files.iter().find(|f| f.path == "src/a.rs").unwrap();
    assert_eq!(a.lines.iter().map(|l| l.line).collect::<Vec<_>>(), [1, 3]);
    assert_eq!((a.lines[1].preview.as_str(), a.lines[1].preview_start), ("let y = needle;", 4));
    assert_eq!(a.version.size, 46);
    assert!(a.version.sha256.is_some());
    assert!(files.iter().find(|f| f.path == ".mcp.json").unwrap().view_only);
    assert!(!a.view_only);

    let (files, _) = search(&c.ws, r, &SearchOptions { case_sensitive: true, ..find("Needle") });
    assert_eq!(paths(&files), ["docs/b.md"]);
    let (files, _) = search(&c.ws, r, &find("Привет"));
    assert_eq!(paths(&files), ["cp1251.txt"], "decoded as the editor decodes it");
    let (files, _) = search(&c.ws, r, &find("утф"));
    assert_eq!(paths(&files), ["utf16.txt"]);
    let (files, _) = search(&c.ws, r, &SearchOptions { include: vec!["*.rs".into()], ..find("needle") });
    assert_eq!(paths(&files), ["src/a.rs"]);
    let (files, _) =
        search(&c.ws, r, &SearchOptions { exclude: vec!["docs".into(), "*.txt".into()], ..find("needle") });
    assert_eq!(paths(&files), [".mcp.json", "src/a.rs"]);
    let (files, _) = search(&c.ws, r, &SearchOptions { regex: true, ..find(r"needle\(\)") });
    assert_eq!(paths(&files), ["src/a.rs"]);
    assert_eq!(
        c.ws.search(r, &SearchOptions { regex: true, ..find("(") }, &AtomicBool::new(false), &mut |_| {}).err(),
        Some(FsErrorCode::Invalid)
    );

    // The line cap stops the search.
    let many: String = (0..25_000).map(|i| format!("hit {i}\n")).collect();
    write(&c.proj.join("many.txt"), &many);
    let (_, summary) = search(&c.ws, r, &find("hit"));
    assert!(summary.limit_hit);
    assert_eq!(summary.lines, 20_000);
}

#[test]
fn cancel_stops_a_search_within_100_ms() {
    let c = corpus();
    let big = c.base.join("big");
    let line = "abcdefghij0123456789 the quick brown fox jumps over the lazy dog
";
    let body: String = line.repeat(64 * 1024 / line.len());
    let hit = format!(
        "{body}abcdefghijklm123q
"
    );
    for d in 0..40 {
        let dir = big.join(format!("d{d}"));
        std::fs::create_dir_all(&dir).unwrap();
        for f in 0..50 {
            std::fs::write(dir.join(format!("f{f}.txt")), if f == 25 { &hit } else { &body }).unwrap();
        }
    }
    let root =
        c.ws.add_root(RootSpec { kind: RootKind::Project, path: big, scope: "project:big".into(), read_only: false })
            .unwrap();
    // No literal to skip ahead with: the regex engine reads every byte.
    let opts = SearchOptions { regex: true, ..find(r"[a-z]{12}\d{3}q") };
    let cancel = AtomicBool::new(false);
    let mut cancelled_at = None;
    let summary =
        c.ws.search(&root.id, &opts, &cancel, &mut |e| {
            if cancelled_at.is_none() && matches!(e, SearchEvent::Files { .. }) {
                cancelled_at = Some(Instant::now());
                cancel.store(true, Ordering::Relaxed);
            }
        })
        .unwrap();
    let ended = Instant::now();
    let latency = ended.saturating_duration_since(cancelled_at.expect("a result arrived first"));
    assert!(summary.cancelled, "the search ended before the cancel: {summary:?}");
    assert!(summary.searched < 2000, "{summary:?}");
    assert!(latency < Duration::from_millis(100), "{latency:?}");
    eprintln!("cancel latency {latency:?} after {} of 2000 files searched", summary.searched);
}

#[test]
fn replace_writes_only_the_kept_lines_of_the_version_the_search_showed() {
    let c = corpus();
    let r = &c.root.id;
    std::fs::write(c.proj.join("a.txt"), "old one\r\nold two\r\nkeep old\r\n").unwrap();
    let (cp, _, _) = encoding_rs::WINDOWS_1251.encode("старый old\n");
    std::fs::write(c.proj.join("cp.txt"), &cp).unwrap();
    std::fs::write(c.proj.join("b.txt"), "old\n").unwrap();
    std::fs::write(c.proj.join(".mcp.json"), "{\"old\": 1}\n").unwrap();
    let opts = find("old");
    let (files, _) = search(&c.ws, r, &opts);
    let pick = |path: &str, lines: &[u32]| {
        let f = files.iter().find(|f| f.path == path).unwrap();
        ReplaceFile { path: path.into(), version: f.version.clone(), lines: lines.to_vec() }
    };

    // b.txt changes on disk after the search: refused, left as it is.
    std::fs::write(c.proj.join("b.txt"), "old, edited elsewhere\n").unwrap();
    let out =
        c.ws.replace(
            r,
            &opts,
            "new",
            &[pick("a.txt", &[1, 2]), pick("cp.txt", &[1]), pick("b.txt", &[1]), pick(".mcp.json", &[1])],
        )
        .unwrap();
    assert_eq!((out[0].replaced, out[0].error), (2, None));
    assert!(out[0].version.is_some());
    assert_eq!((out[1].replaced, out[1].error), (1, None));
    assert_eq!(out[2].error, Some(FsErrorCode::Conflict));
    assert_eq!(out[3].error, Some(FsErrorCode::Denied), "view-only");
    assert_eq!(std::fs::read(c.proj.join("a.txt")).unwrap(), b"new one\r\nnew two\r\nkeep old\r\n");
    assert_eq!(std::fs::read(c.proj.join("cp.txt")).unwrap(), &*encoding_rs::WINDOWS_1251.encode("старый new\n").0);
    assert_eq!(std::fs::read(c.proj.join("b.txt")).unwrap(), b"old, edited elsewhere\n");
    assert_eq!(std::fs::read(c.proj.join(".mcp.json")).unwrap(), b"{\"old\": 1}\n");

    // The same request again: a.txt is no longer that version.
    let again = c.ws.replace(r, &opts, "new", &[pick("a.txt", &[3])]).unwrap();
    assert_eq!(again[0].error, Some(FsErrorCode::Conflict));

    // Protected and outside paths are refused before anything is read.
    let fake = ReplaceFile { path: ".credentials.json".into(), version: files[0].version.clone(), lines: vec![1] };
    let out = c.ws.replace(r, &opts, "x", &[fake]).unwrap();
    assert_eq!(out[0].error, Some(FsErrorCode::Denied));
    assert_eq!(std::fs::read_to_string(c.proj.join(".credentials.json")).unwrap(), SECRET);

    // A regex with groups, on a fresh search.
    std::fs::write(c.proj.join("r.txt"), "a=1\nb=22\n").unwrap();
    let opts = SearchOptions { regex: true, ..find(r"(\w)=(\d+)") };
    let (files, _) = search(&c.ws, r, &opts);
    let f = files.iter().find(|f| f.path == "r.txt").unwrap();
    let out = c
        .ws
        .replace(r, &opts, "$2:$1", &[ReplaceFile { path: f.path.clone(), version: f.version.clone(), lines: vec![2] }])
        .unwrap();
    assert_eq!(out[0].replaced, 1);
    assert_eq!(std::fs::read_to_string(c.proj.join("r.txt")).unwrap(), "a=1\n22:b\n");
}
