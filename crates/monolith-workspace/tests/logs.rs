//! No paths or file contents in logs (brief §9.2, §9.4, §9.5; ide I15): every operation of
//! the service runs, allowed and denied, with a capturing subscriber at TRACE for every
//! target, and the capture may not hold a path, a file name, a byte of content or a token.
//! Its own test binary, so the global subscriber sees the watcher threads too.

#![cfg(windows)]
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use common::{SECRET, corpus, mklink_j, write};
use monolith_core::search::{ReplaceFile, SearchEvent, SearchOptions, SearchOverlay};
use monolith_core::workspace::{RootKind, SaveEncoding};
use monolith_workspace::RootSpec;

#[derive(Clone, Default)]
struct Capture(Arc<Mutex<Vec<u8>>>);

impl Write for Capture {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[test]
fn no_path_name_content_or_token_is_logged() {
    let capture = Capture::default();
    let writer = capture.clone();
    // TRACE for everything, with the directives the shell adds (as logging.rs does).
    let mut filter = tracing_subscriber::EnvFilter::new("trace");
    for d in monolith_workspace::LOG_DIRECTIVES {
        filter = filter.add_directive(d.parse().unwrap());
    }
    tracing_subscriber::fmt().with_env_filter(filter).with_ansi(false).with_writer(move || writer.clone()).init();
    tracing::info!("capture works");

    let c = corpus();
    let r = &c.root.id;
    let name = "zq-secret-name-91c2";
    write(&c.proj.join(format!("{name}.txt")), &format!("{SECRET}\nline two\n"));
    write(&c.proj.join(format!("{name}.csv")), &format!("a,b\n{SECRET},2\n"));
    write(
        &c.proj.join(format!("{name}.svg")),
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>"#,
    );
    mklink_j(&c.proj.join(format!("{name}-out")), &c.outside);
    let file = format!("{name}.txt");

    let seen = Arc::new(Mutex::new(0usize));
    let counter = Arc::clone(&seen);
    let watch = c.ws.watch(r, Arc::new(move |_| *counter.lock().unwrap() += 1)).unwrap();
    let _ = c.ws.list(r, "");
    let _ = c.ws.list(r, &format!("{name}-out"));
    let _ = c
        .ws
        .stat(r, &[file.clone(), ".credentials.json".into(), "missing.txt".into(), format!("{name}-out/secret.txt")]);
    let _ = c.ws.read_text(r, &file, None);
    let _ = c.ws.read_text(r, &file, Some("windows-1251"));
    let _ = c.ws.read_text(r, &file, Some("no-such-label"));
    let _ = c.ws.read_text(r, ".credentials.json", None);
    let _ = c.ws.read_text(r, "CON.txt", None);
    let _ = c.ws.read_range(r, &file, 0, 8);
    let _ = c.ws.line_index(r, &file);
    let _ = c.ws.read_lines(r, &file, 0, 2);
    let _ = c.ws.table_page(r, &format!("{name}.csv"), 0, 5);
    let _ =
        c.ws.resolve_paths(&c.scope, &[c.proj.join(&file).to_string_lossy().into_owned(), r"\\host\share\x".into()]);
    let cap = c.ws.capability(r, &file).unwrap();
    let mut served = c.ws.open_capability(&cap).unwrap();
    let _ = std::io::Read::read_to_end(&mut served.file, &mut Vec::new());
    c.ws.revoke_capability(&cap);
    let token = c.root.file_base.split('/').nth(4).unwrap().to_string();
    let mut svg = c.ws.open_token(&token, &format!("{name}.svg")).unwrap();
    let _ = monolith_workspace::thumb::render(&svg.name.clone(), &mut svg.file, svg.size, 64);
    let _ = c.ws.open_token(&token, ".credentials.json");
    let _ =
        c.ws.add_root(RootSpec { kind: RootKind::Project, path: c.home.clone(), scope: "x".into(), read_only: false });
    let _ = c.ws.add_root(RootSpec {
        kind: RootKind::Project,
        path: c.base.join("missing"),
        scope: "x".into(),
        read_only: false,
    });
    // W3-14's writes, allowed and refused (nothing here reaches the Recycle Bin).
    let read = c.ws.read_text(r, &file, None).unwrap();
    let enc = SaveEncoding { encoding: read.meta.encoding.clone(), bom: read.meta.bom };
    let _ = c.ws.access(r, &file);
    let _ = c.ws.access(r, ".credentials.json");
    let _ = c.ws.access(r, &format!("{name}-out/secret.txt"));
    let _ = c.ws.write_text(r, &file, &format!("{SECRET}\nsaved\n"), &enc, Some(&read.version), false);
    let _ = c.ws.write_text(r, &file, "stale", &enc, Some(&read.version), false);
    let _ = c.ws.write_text(
        r,
        &file,
        &format!("{SECRET} 日本"),
        &SaveEncoding { encoding: "windows-1251".into(), bom: false },
        None,
        false,
    );
    let _ = c.ws.write_text(r, ".mcp.json", SECRET, &enc, None, false);
    let _ = c.ws.write_text(r, &format!("{name}-out/secret.txt"), SECRET, &enc, None, false);
    let _ = c.ws.create(r, &format!("{name}-dir"), true);
    let _ = c.ws.create(r, &format!("{name}-dir/{name}-new.txt"), false);
    let _ = c.ws.create(r, &format!("{name}-dir/{name}-new.txt"), false);
    let _ = c.ws.create(r, ".credentials.json", false);
    let _ = c.ws.rename(r, &format!("{name}-dir/{name}-new.txt"), &format!("{name}-dir/{name}-moved.txt"));
    let _ = c.ws.rename(r, &format!("{name}-dir"), &format!("{name}-out/{name}-dir"));
    let _ = c.ws.copy(r, &file, &format!("{name}-copy.txt"));
    let _ = c.ws.copy(r, &file, ".claude.json");
    let _ = c.ws.trash(r, &[".mcp.json".into(), format!("{name}-out/secret.txt")], 0);
    let _ = c.ws.trash(r, &["sub".into()], 0);
    // W4-05's quick open, search and replace, allowed and refused.
    let _ = c.ws.quick_open(r, name, 10, true);
    let cancel = std::sync::atomic::AtomicBool::new(false);
    let opts = SearchOptions { pattern: SECRET.into(), include_ignored: true, ..Default::default() };
    let mut found = Vec::new();
    // An editor's unsaved text, of a file in the root and of one outside it.
    let overlays = [
        SearchOverlay { path: format!("{name}-copy.txt"), text: format!("{SECRET} unsaved\n") },
        SearchOverlay { path: format!("{name}-out/secret.txt"), text: format!("{SECRET}\n") },
        SearchOverlay { path: format!("../{name}.txt"), text: format!("{SECRET}\n") },
    ];
    let context = SearchOptions { context: 2, ..opts.clone() };
    let _ = c.ws.search(r, &context, &overlays, &cancel, &mut |e| {
        if let SearchEvent::Files { files } = e {
            found.extend(files);
        }
    });
    assert!(found.iter().any(|f| f.path == file), "the search found the file");
    assert!(found.iter().any(|f| f.overlay), "the search took the overlay");
    let only = SearchOptions { only: Some(vec![file.clone(), format!("{name}-out/secret.txt")]), ..opts.clone() };
    let _ = c.ws.search(r, &only, &[], &cancel, &mut |_| {});
    let _ = c.ws.search(r, &SearchOptions { regex: true, ..opts.clone() }, &[], &cancel, &mut |_| {});
    let _ = c.ws.search(
        r,
        &SearchOptions { regex: true, pattern: format!("({SECRET}"), ..opts.clone() },
        &[],
        &cancel,
        &mut |_| {},
    );
    // The reasons of a bad pattern and glob, as the command would answer them.
    for bad in [
        SearchOptions { regex: true, pattern: format!("({SECRET}"), ..opts.clone() },
        SearchOptions { pattern: format!("{SECRET}\n"), ..opts.clone() },
        SearchOptions { include: vec![format!("{SECRET}[")], ..opts.clone() },
    ] {
        if let Err(p) = monolith_workspace::search::compile(&bad) {
            tracing::info!(code = p.code(), reason = p.reason(), "a search was refused");
        }
    }
    let replace: Vec<ReplaceFile> = found
        .iter()
        .filter_map(|f| Some(ReplaceFile { path: f.path.clone(), version: f.version.clone()?, lines: vec![1] }))
        .chain([ReplaceFile { path: ".credentials.json".into(), version: read.version.clone(), lines: vec![1] }])
        .collect();
    let with = format!("{name}-replacement");
    let done = c.ws.replace(r, &opts, &with, true, &replace).unwrap();
    assert!(done.undo.is_some(), "the replace wrote and kept its undo");
    let _ = c.ws.replace_undo(done.undo.unwrap_or_default());
    let _ = c.ws.replace_undo(u64::MAX);
    let _ = monolith_workspace::search::replace_in_text(&opts, &with, true, &format!("{SECRET}\n"), &[1]);
    let _ = monolith_workspace::search::replace_in_text(&opts, &with, false, "nothing\n", &[1]);
    // W5-05's previews, readable and broken.
    for (ext, body) in [
        ("ipynb", format!(r#"{{"cells":[{{"cell_type":"code","source":"{SECRET}"}}]}}"#)),
        ("yaml", format!("{SECRET}: 1\n")),
        ("xml", format!("<a>{SECRET}</b>")),
        ("zip", format!("PK\u{5}\u{6}{SECRET}")),
        ("docx", SECRET.to_string()),
        ("xlsx", SECRET.to_string()),
        ("ttf", SECRET.to_string()),
        ("epub", SECRET.to_string()),
        ("tiff", format!("II*\0{SECRET}")),
    ] {
        let f = format!("{name}-p.{ext}");
        write(&c.proj.join(&f), &body);
        let _ = c.ws.preview_tables(r, &f);
        let _ = c.ws.preview_table_page(r, &f, 0, 0, 10);
        let _ = c.ws.preview_archive(r, &f);
        let _ = c.ws.preview_archive_entry(r, &f, 0);
        let _ = c.ws.preview_document(r, &f);
        let _ = c.ws.preview_part(r, &f, &format!("{name}.png"));
        let _ = c.ws.preview_epub(r, &f);
        let _ = c.ws.preview_notebook(r, &f);
        let _ = c.ws.preview_font(r, &f);
        let _ = c.ws.preview_tree(r, &f);
        let mut served = c.ws.open_token(&token, &f).unwrap();
        let _ = monolith_workspace::thumb::render(&served.name.clone(), &mut served.file, served.size, 4096);
        c.ws.preview_release(r, &f);
    }
    write(&c.proj.join(format!("{name}-2.txt")), SECRET);
    write(&c.proj.join(".git").join("HEAD"), "ref: x\n");
    std::thread::sleep(Duration::from_millis(400));
    c.ws.unwatch(watch);
    c.ws.forget_scope(&c.scope);
    std::thread::sleep(Duration::from_millis(100));

    let text = String::from_utf8_lossy(&capture.0.lock().unwrap()).into_owned();
    assert!(text.contains("capture works"), "the capture is not wired: {text}");
    assert!(*seen.lock().unwrap() > 0, "the watcher ran");
    let base = c.base.to_string_lossy().into_owned();
    let user = std::env::var("USERNAME").unwrap_or_default();
    for needle in [
        base.as_str(),
        &base.replace('\\', "/"),
        name,
        SECRET,
        "line two",
        &token,
        &cap,
        ".credentials.json",
        "proj",
        "outside",
    ] {
        assert!(!text.contains(needle), "the log holds {needle:?}:\n{text}");
    }
    if user.len() > 3 {
        assert!(!text.to_lowercase().contains(&user.to_lowercase()), "the log holds the user name:\n{text}");
    }
    eprintln!("captured log ({} lines):\n{text}", text.lines().count());
}
