//! Archive operations through the guard: extraction makes every name safe or leaves it out,
//! asks before it replaces, writes nothing when stopped and is undone; adding writes the
//! archive again with its old entries and refuses signed packages; compressing leaves out
//! protected names and links; an entry's address opens it in the previews.

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::io::{Cursor, Read, Write};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use common::{Corpus, SECRET, corpus, write};
use monolith_core::archive::{
    ArchiveDone, ArchiveEdit, ArchiveEvent, ArchiveRun, Clash, CreateFormat, SkipReason, UndoKind, entry_address,
};
use monolith_core::preview::{ArchiveFormat, ArchiveWrite};
use monolith_core::workspace::FsErrorCode;
use monolith_workspace::archive::{AddRequest, ExtractRequest};

fn zip(parts: &[(&str, &[u8])]) -> Vec<u8> {
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, body) in parts {
        if name.ends_with('/') {
            z.add_directory(name.trim_end_matches('/'), zip::write::SimpleFileOptions::default()).unwrap();
            continue;
        }
        z.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(body).unwrap();
    }
    z.finish().unwrap().into_inner()
}

/// A 7z: folders as entries of their own, the files in one solid block.
fn seven(parts: &[(&str, &[u8])]) -> Vec<u8> {
    use sevenz_rust2::{ArchiveEntry, ArchiveWriter, SourceReader};
    let mut w = ArchiveWriter::new(Cursor::new(Vec::new())).unwrap();
    let (mut files, mut readers) = (Vec::new(), Vec::new());
    for (name, body) in parts {
        match name.strip_suffix('/') {
            Some(dir) => {
                w.push_archive_entry::<&[u8]>(ArchiveEntry::new_directory(dir), None).unwrap();
            }
            None => {
                files.push(ArchiveEntry::new_file(name));
                readers.push(SourceReader::new(*body));
            }
        }
    }
    w.push_archive_entries(files, readers).unwrap();
    w.finish().unwrap().into_inner()
}

fn put(c: &Corpus, name: &str, bytes: &[u8]) {
    std::fs::write(c.proj.join(name), bytes).unwrap();
}

/// A Recycle Bin that takes the files away and remembers them.
fn bin(c: &Corpus) -> Arc<Mutex<Vec<String>>> {
    let taken = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&taken);
    c.ws.use_bin(move |paths| {
        for p in paths {
            let path = std::path::Path::new(p);
            if path.is_dir() {
                std::fs::remove_dir_all(path).unwrap();
            } else {
                std::fs::remove_file(path).unwrap();
            }
            seen.lock().unwrap().push(p.clone());
        }
        Ok(())
    });
    taken
}

fn extract(c: &Corpus, archive: &str, entries: &[u32], strip: &str, into: &str, clash: Clash) -> FsResultRun {
    keeping(c, archive, entries, strip, into, clash, &[])
}

/// [`extract`], with files the window holds with unsaved edits.
fn keeping(
    c: &Corpus,
    archive: &str,
    entries: &[u32],
    strip: &str,
    into: &str,
    clash: Clash,
    keep: &[String],
) -> FsResultRun {
    let stop = AtomicBool::new(false);
    let req = ExtractRequest { archive, entries, strip, to: &c.root.id, into, fresh: false, clash, large: false, keep };
    let (op, _) = c.ws.begin_archive_op();
    c.ws.archive_extract(&c.root.id, &req, op, &stop, &|_| {})
}

type FsResultRun = Result<ArchiveRun, FsErrorCode>;

fn done(r: FsResultRun) -> ArchiveDone {
    match r.unwrap() {
        ArchiveRun::Done { done } => done,
        ArchiveRun::Ask { plan } => panic!("asked: {plan:?}"),
    }
}

fn read(c: &Corpus, rel: &str) -> String {
    std::fs::read_to_string(c.proj.join(rel)).unwrap()
}

/// No temp file anywhere in the project.
fn no_temps(c: &Corpus) {
    fn walk(dir: &std::path::Path) {
        for e in std::fs::read_dir(dir).unwrap() {
            let e = e.unwrap();
            let name = e.file_name().to_string_lossy().to_string();
            assert!(!name.ends_with(".monolith-tmp"), "{name}");
            if e.file_type().unwrap().is_dir() {
                walk(&e.path());
            }
        }
    }
    walk(&c.proj);
}

fn sample() -> Vec<u8> {
    zip(&[
        ("src/", b""),
        ("src/main.rs", b"fn main() {}\n"),
        ("src/lib/x.rs", b"pub fn x() {}\n"),
        ("README.md", b"# sample\n"),
        ("../evil.txt", b"evil"),
        ("CON.txt", b"device"),
        ("home/.credentials.json", SECRET.as_bytes()),
        (".mcp.json", b"{}"),
    ])
}

#[test]
fn everything_safe_is_extracted_and_the_rest_is_named() {
    let c = corpus();
    put(&c, "s.zip", &sample());
    let d = done(extract(&c, "s.zip", &[], "", "out", Clash::Ask));
    assert_eq!(read(&c, "out/src/main.rs"), "fn main() {}\n");
    assert_eq!(read(&c, "out/src/lib/x.rs"), "pub fn x() {}\n");
    assert_eq!(read(&c, "out/README.md"), "# sample\n");
    assert_eq!(d.files, 3);
    assert!(!c.base.join("evil.txt").exists() && !c.proj.join("evil.txt").exists());
    assert!(!c.proj.join("out/home").exists() && !c.proj.join("out/.mcp.json").exists());
    let why: Vec<(&str, SkipReason)> = d.skipped.iter().map(|s| (s.path.as_str(), s.why)).collect();
    assert_eq!(
        why,
        [
            ("../evil.txt", SkipReason::UnsafePath),
            ("CON.txt", SkipReason::UnsafePath),
            ("home/.credentials.json", SkipReason::Protected),
            (".mcp.json", SkipReason::Protected),
        ]
    );
    assert_eq!(d.top, ["out/src", "out/README.md"]);
    assert!(d.complete);
    no_temps(&c);
}

#[test]
fn a_7z_is_extracted_by_the_same_rules() {
    let c = corpus();
    put(
        &c,
        "s.7z",
        &seven(&[
            ("src/", b""),
            ("src/main.rs", b"fn main() {}\n"),
            ("src/lib/x.rs", b"pub fn x() {}\n"),
            ("README.md", b"# sample\n"),
            ("../evil.txt", b"evil"),
            ("home/.credentials.json", SECRET.as_bytes()),
        ]),
    );
    let l = c.ws.preview_archive(&c.root.id, "s.7z").unwrap();
    assert_eq!((l.format, l.write), (ArchiveFormat::SevenZ, ArchiveWrite::InPlace));
    let d = done(extract(&c, "s.7z", &[], "", "out", Clash::Ask));
    assert_eq!(read(&c, "out/src/main.rs"), "fn main() {}\n");
    assert_eq!(read(&c, "out/src/lib/x.rs"), "pub fn x() {}\n");
    assert_eq!(read(&c, "out/README.md"), "# sample\n");
    assert_eq!(d.files, 3);
    assert!(!c.base.join("evil.txt").exists() && !c.proj.join("out/home").exists());
    let why: Vec<(&str, SkipReason)> = d.skipped.iter().map(|s| (s.path.as_str(), s.why)).collect();
    assert_eq!(why, [("../evil.txt", SkipReason::UnsafePath), ("home/.credentials.json", SkipReason::Protected)]);
    assert!(d.complete);
    // One entry of the solid block, dragged out of its folder; its address opens in the previews.
    let x = l.entries.iter().find(|e| e.path == "src/lib/x.rs").unwrap().index;
    done(extract(&c, "s.7z", &[x], "src/lib", "one", Clash::Ask));
    assert_eq!(read(&c, "one/x.rs"), "pub fn x() {}\n");
    assert_eq!(c.ws.preview_archive_entry(&c.root.id, "s.7z", x).unwrap().1, b"pub fn x() {}\n");
    // The credential file is not listed, and its place does not open it.
    assert!(!l.entries.iter().any(|e| e.path.contains(".credentials")));
    assert_eq!(c.ws.preview_archive_entry(&c.root.id, "s.7z", 5).err(), Some(FsErrorCode::Denied));
    no_temps(&c);
}

#[test]
fn a_dragged_folder_lands_under_its_own_name() {
    let c = corpus();
    put(&c, "s.zip", &sample());
    // `src/lib` dragged onto `dest`: its folder part `src` is left off.
    let d = done(extract(&c, "s.zip", &[2], "src", "dest", Clash::Ask));
    assert_eq!((d.files, read(&c, "dest/lib/x.rs").as_str()), (1, "pub fn x() {}\n"));
    // A tar.gz the same way.
    let mut tar = tar::Builder::new(Vec::new());
    let mut h = tar::Header::new_gnu();
    h.set_size(5);
    h.set_mode(0o644);
    tar.append_data(&mut h, "pkg/a.txt", &b"hello"[..]).unwrap();
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    gz.write_all(&tar.into_inner().unwrap()).unwrap();
    put(&c, "p.tar.gz", &gz.finish().unwrap());
    done(extract(&c, "p.tar.gz", &[], "pkg", "", Clash::Ask));
    assert_eq!(read(&c, "a.txt"), "hello");
}

#[test]
fn a_taken_name_is_asked_about_then_replaced_and_undone() {
    let c = corpus();
    let binned = bin(&c);
    put(&c, "s.zip", &sample());
    write(&c.proj.join("out/README.md"), "mine\n");
    write(&c.proj.join("out/src/other.rs"), "other\n");
    // `.mcp.json` is there too: protected, it stays as it is and the plan says so.
    write(&c.proj.join("out/.mcp.json"), "{}");
    let Ok(ArchiveRun::Ask { plan }) = extract(&c, "s.zip", &[], "", "out", Clash::Ask) else { panic!() };
    assert_eq!((plan.clash_count, plan.clashes.as_slice(), plan.files), (1, &["out/README.md".to_string()][..], 3));
    assert_eq!(plan.kept, ["out/.mcp.json"]);
    assert!(!c.proj.join("out/src/main.rs").exists(), "nothing is written while it asks");
    // A folder in a file's place is never replaced: the file goes beside it.
    std::fs::create_dir_all(c.proj.join("f/README.md")).unwrap();
    let d = done(extract(&c, "s.zip", &[3], "", "f", Clash::Ask));
    assert_eq!((d.renamed, read(&c, "f/README (1).md").as_str()), (1, "# sample\n"));
    assert!(c.proj.join("f/README.md").is_dir());
    // A file open with unsaved edits stays as it is, and its entry is left out.
    let edited = ["out/readme.MD".to_string()];
    let d = done(keeping(&c, "s.zip", &[], "", "out", Clash::Ask, &edited));
    assert_eq!((d.files, d.replaced, read(&c, "out/README.md").as_str()), (2, 0, "mine\n"));
    assert!(d.skipped.iter().any(|s| s.path == "out/README.md" && s.why == SkipReason::Unsaved));
    // Replace: the old copy goes to the bin, Undo brings it back and takes the new files away.
    // The folder that was there takes the new files beside its own.
    std::fs::remove_file(c.proj.join("out/src/main.rs")).unwrap();
    std::fs::remove_dir_all(c.proj.join("out/src/lib")).unwrap();
    let d = done(extract(&c, "s.zip", &[], "", "out", Clash::Replace));
    assert_eq!(read(&c, "out/src/other.rs"), "other\n");
    assert_eq!((d.replaced, d.undo), (1, UndoKind::Full));
    assert_eq!(read(&c, "out/README.md"), "# sample\n");
    assert!(binned.lock().unwrap().iter().any(|p| p.ends_with("README.md")));
    let u = c.ws.archive_undo(d.op, 0).unwrap();
    assert_eq!((u.restored, u.removed, u.kept), (1, 2, 0), "{u:?}");
    assert_eq!(read(&c, "out/README.md"), "mine\n");
    assert!(!c.proj.join("out/src/lib").exists(), "the folders it made went with their files");
    assert_eq!(read(&c, "out/src/other.rs"), "other\n");
    assert_eq!(c.ws.archive_undo(d.op, 0), Err(FsErrorCode::NotFound));
}

#[test]
fn undo_keeps_what_changed_since() {
    let c = corpus();
    bin(&c);
    put(&c, "s.zip", &sample());
    let d = done(extract(&c, "s.zip", &[1, 3], "", "x", Clash::Ask));
    write(&c.proj.join("x/README.md"), "edited\n");
    let u = c.ws.archive_undo(d.op, 0).unwrap();
    assert_eq!((u.removed, u.kept), (1, 1));
    assert_eq!(read(&c, "x/README.md"), "edited\n");
    assert!(!c.proj.join("x/src").exists());
}

#[test]
fn a_stopped_extraction_leaves_nothing() {
    let c = corpus();
    put(&c, "s.zip", &sample());
    let stop = AtomicBool::new(true);
    let req = ExtractRequest {
        archive: "s.zip",
        entries: &[],
        strip: "",
        to: &c.root.id,
        into: "out",
        fresh: false,
        clash: Clash::Ask,
        large: false,
        keep: &[],
    };
    assert_eq!(c.ws.archive_extract(&c.root.id, &req, 1, &stop, &|_| {}), Err(FsErrorCode::Stopped));
    assert!(!c.proj.join("out").exists());
    no_temps(&c);
}

#[test]
fn extract_all_takes_a_fresh_folder_and_bombs_are_asked_about() {
    let c = corpus();
    put(&c, "s.zip", &zip(&[("a.txt", b"a"), ("zeros.bin", &vec![0u8; 12 << 20])]));
    std::fs::create_dir(c.proj.join("s")).unwrap();
    let stop = AtomicBool::new(false);
    let events = Mutex::new(Vec::new());
    let on = |e: ArchiveEvent| events.lock().unwrap().push(e);
    let mut req = ExtractRequest {
        archive: "s.zip",
        entries: &[],
        strip: "",
        to: &c.root.id,
        into: "s",
        fresh: true,
        clash: Clash::Ask,
        large: false,
        keep: &[],
    };
    let Ok(ArchiveRun::Ask { plan }) = c.ws.archive_extract(&c.root.id, &req, 1, &stop, &on) else { panic!() };
    assert_eq!(plan.large, ["zeros.bin"]);
    req.clash = Clash::Replace;
    let d = done(c.ws.archive_extract(&c.root.id, &req, 2, &stop, &on));
    assert_eq!(d.top, ["s (1)/a.txt"]);
    assert_eq!(d.skipped.iter().map(|s| s.why).collect::<Vec<_>>(), [SkipReason::Large]);
    req.large = true;
    let d = done(c.ws.archive_extract(&c.root.id, &req, 3, &stop, &on));
    assert_eq!((d.files, std::fs::metadata(c.proj.join("s (2)/zeros.bin")).unwrap().len()), (2, 12 << 20));
    assert!(events.lock().unwrap().iter().any(|e| matches!(e, ArchiveEvent::Progress { total: 2, .. })));
}

/// The entries of a zip in the project, by name.
fn zip_names(c: &Corpus, rel: &str) -> Vec<String> {
    let mut a = zip::ZipArchive::new(std::fs::File::open(c.proj.join(rel)).unwrap()).unwrap();
    (0..a.len()).map(|i| a.by_index(i).unwrap().name().unwrap().to_string()).collect()
}

fn add(c: &Corpus, archive: &str, sources: &[&str], into: &str, clash: Clash) -> FsResultRun {
    let sources: Vec<String> = sources.iter().map(|s| s.to_string()).collect();
    let req = AddRequest { archive, from: &c.root.id, sources: &sources, into, clash };
    let stop = AtomicBool::new(false);
    let (op, _) = c.ws.begin_archive_op();
    c.ws.archive_add(&c.root.id, &req, op, &stop, &|_| {})
}

#[test]
fn files_are_added_to_a_zip_and_undone() {
    let c = corpus();
    put(&c, "a.zip", &zip(&[("docs/", b""), ("docs/ok.txt", b"old"), ("keep.txt", b"k")]));
    let before = std::fs::read(c.proj.join("a.zip")).unwrap();
    let Ok(ArchiveRun::Ask { plan }) = add(&c, "a.zip", &["ok.txt", "src"], "docs", Clash::Ask) else { panic!() };
    assert_eq!((plan.clashes.as_slice(), plan.rewrite), (&["docs/ok.txt".to_string()][..], None));
    let d = done(add(&c, "a.zip", &["ok.txt", "src"], "docs", Clash::Replace));
    assert_eq!((d.files, d.replaced, d.undo), (2, 1, UndoKind::Full));
    assert_eq!(zip_names(&c, "a.zip"), ["docs/", "keep.txt", "docs/ok.txt", "docs/src/", "docs/src/main.rs"]);
    let mut a = zip::ZipArchive::new(std::fs::File::open(c.proj.join("a.zip")).unwrap()).unwrap();
    let mut body = String::new();
    a.by_name("docs/ok.txt").unwrap().read_to_string(&mut body).unwrap();
    assert_eq!(body, "hello\n");
    drop(a);
    assert_eq!(c.ws.archive_undo(d.op, 0).unwrap().restored, 1);
    assert_eq!(std::fs::read(c.proj.join("a.zip")).unwrap(), before);
    // A folder the archive holds takes what goes into it (its own entries stay); a file where
    // it has a folder cannot go in.
    write(&c.proj.join("docs/new.txt"), "new\n");
    write(&c.proj.join("x/docs"), "a file\n");
    let d = done(add(&c, "a.zip", &["docs", "x/docs"], "", Clash::Ask));
    assert_eq!((d.files, d.replaced), (1, 0));
    assert_eq!(
        d.skipped.iter().map(|s| (s.path.as_str(), s.why)).collect::<Vec<_>>(),
        [("x/docs", SkipReason::Failed)]
    );
    assert_eq!(zip_names(&c, "a.zip"), ["docs/", "docs/ok.txt", "keep.txt", "docs/new.txt"]);
    no_temps(&c);
}

/// The entries of an archive in the project as the previews list them, with their bodies.
fn listed(c: &Corpus, rel: &str) -> Vec<(String, Vec<u8>)> {
    let l = c.ws.preview_archive(&c.root.id, rel).unwrap();
    let mut out: Vec<(String, Vec<u8>)> = l
        .entries
        .iter()
        .map(|e| {
            let body =
                if e.is_dir { Vec::new() } else { c.ws.preview_archive_entry(&c.root.id, rel, e.index).unwrap().1 };
            (e.path.clone(), body)
        })
        .collect();
    out.sort();
    out
}

#[test]
fn a_7z_is_made_added_to_and_undone() {
    let c = corpus();
    write(&c.proj.join("sub/b.txt"), "b\n");
    write(&c.proj.join("sub/deep/c.txt"), "c\n");
    let stop = AtomicBool::new(false);
    let (op, _) = c.ws.begin_archive_op();
    let made =
        c.ws.archive_create(&c.root.id, &["sub".to_string()], CreateFormat::SevenZ, None, op, &stop, &|_| {}).unwrap();
    assert_eq!(made.top, ["sub.7z"]);
    let l = c.ws.preview_archive(&c.root.id, "sub.7z").unwrap();
    assert_eq!((l.format, l.write), (ArchiveFormat::SevenZ, ArchiveWrite::InPlace));
    let names: Vec<String> = listed(&c, "sub.7z").into_iter().map(|(n, _)| n).collect();
    assert!(names.contains(&"sub/b.txt".to_string()) && names.contains(&"sub/deep/c.txt".to_string()), "{names:?}");
    assert!(!names.iter().any(|n| n.contains(".claude.json") || n.contains("oauth")), "{names:?}");
    // A name it holds is asked about; Replace takes the file out of its solid block.
    let before = std::fs::read(c.proj.join("sub.7z")).unwrap();
    write(&c.proj.join("b.txt"), "new b\n");
    let Ok(ArchiveRun::Ask { plan }) = add(&c, "sub.7z", &["b.txt", "ok.txt"], "sub", Clash::Ask) else { panic!() };
    assert_eq!((plan.clashes.as_slice(), plan.rewrite), (&["sub/b.txt".to_string()][..], None));
    let d = done(add(&c, "sub.7z", &["b.txt", "ok.txt"], "sub", Clash::Replace));
    assert_eq!((d.files, d.replaced, d.undo), (2, 1, UndoKind::Full));
    let got = listed(&c, "sub.7z");
    let body = |name: &str| got.iter().find(|(n, _)| n == name).map(|(_, b)| String::from_utf8_lossy(b).into_owned());
    assert_eq!(body("sub/b.txt").as_deref(), Some("new b\n"));
    assert_eq!(body("sub/deep/c.txt").as_deref(), Some("c\n"));
    assert_eq!(body("sub/ok.txt").as_deref(), Some("hello\n"));
    assert_eq!(got.iter().filter(|(n, _)| n == "sub/b.txt").count(), 1);
    // Undo puts the archive back as it was.
    assert_eq!(c.ws.archive_undo(d.op, 0).unwrap().restored, 1);
    assert_eq!(std::fs::read(c.proj.join("sub.7z")).unwrap(), before);
    no_temps(&c);
}

/// A 7z of `parts` in one solid block, encrypted with `password` (its header too with `sealed`).
fn locked_7z(parts: &[(&str, &[u8])], password: &str, sealed: bool) -> Vec<u8> {
    use sevenz_rust2::encoder_options::AesEncoderOptions;
    use sevenz_rust2::{ArchiveEntry, ArchiveWriter, EncoderMethod, SourceReader};
    let mut w = ArchiveWriter::new(Cursor::new(Vec::new())).unwrap();
    w.set_content_methods(vec![AesEncoderOptions::new(password.into()).into(), EncoderMethod::LZMA2.into()]);
    w.set_encrypt_header(sealed);
    let files = parts.iter().map(|(n, _)| ArchiveEntry::new_file(n)).collect();
    let readers = parts.iter().map(|(_, b)| SourceReader::new(*b)).collect();
    w.push_archive_entries(files, readers).unwrap();
    w.finish().unwrap().into_inner()
}

#[test]
fn an_encrypted_7z_opens_with_the_password_kept_until_its_tab_closes() {
    let c = corpus();
    let r = &c.root.id;
    for (sealed, rel) in [(true, "sealed.7z"), (false, "entries.7z")] {
        put(&c, rel, &locked_7z(&[("a.txt", b"alpha\n"), ("b.txt", b"beta\n")], "пароль", sealed));
        // Without the password: a sealed header is not listed; encrypted entries are listed, not
        // read, not extracted, and nothing is added.
        if sealed {
            assert_eq!(c.ws.preview_archive(r, rel).err(), Some(FsErrorCode::Encrypted));
        } else {
            let l = c.ws.preview_archive(r, rel).unwrap();
            assert!(l.entries.iter().all(|e| e.encrypted && !e.previewable));
            assert_eq!(c.ws.preview_archive_entry(r, rel, 0).err(), Some(FsErrorCode::Encrypted));
        }
        assert_eq!(extract(&c, rel, &[], "", "x", Clash::Ask).err(), Some(FsErrorCode::Encrypted));
        assert_eq!(add(&c, rel, &["ok.txt"], "", Clash::Ask).err(), Some(FsErrorCode::Encrypted));
        // A wrong one is refused and not kept.
        assert_eq!(c.ws.archive_unlock(r, rel, "parol".into()), Ok(false));
        assert_eq!(c.ws.archive_unlock(r, rel, String::new()), Ok(false));
        assert_eq!(c.ws.preview_archive_entry(r, rel, 0).err(), Some(FsErrorCode::Encrypted));
        // The right one opens everything.
        assert_eq!(c.ws.archive_unlock(r, rel, "пароль".into()), Ok(true));
        let l = c.ws.preview_archive(r, rel).unwrap();
        assert!(l.entries.iter().all(|e| e.encrypted && e.previewable), "{rel}");
        assert_eq!(c.ws.preview_archive_entry(r, rel, 1).unwrap().1, b"beta\n");
        let into = format!("{rel}-out");
        let d = done(extract(&c, rel, &[], "", &into, Clash::Ask));
        assert_eq!((d.files, read(&c, &format!("{into}/a.txt")).as_str()), (2, "alpha\n"));
        // Added files are encrypted with it, the header too where it was.
        let d = done(add(&c, rel, &["ok.txt"], "", Clash::Ask));
        assert_eq!(d.files, 1);
        let bytes = std::fs::read(c.proj.join(rel)).unwrap();
        let open = sevenz_rust2::Archive::read(&mut Cursor::new(&bytes), &sevenz_rust2::Password::empty());
        assert_eq!(matches!(open, Err(sevenz_rust2::Error::PasswordRequired)), sealed, "{rel}");
        let h = sevenz_rust2::Archive::read(&mut Cursor::new(&bytes), &"пароль".into()).unwrap();
        assert!((0..h.files.len()).all(|i| h.is_file_encrypted(i)), "{rel}");
        let ok = listed(&c, rel).into_iter().find(|(n, _)| n == "ok.txt").unwrap();
        assert_eq!(ok.1, b"hello\n");
        // Closed: forgotten.
        c.ws.archive_lock(r, rel);
        assert_eq!(c.ws.preview_archive_entry(r, rel, 0).err(), Some(FsErrorCode::Encrypted));
    }
    // A tar's are none.
    let mut t = tar::Builder::new(Vec::new());
    let mut h = tar::Header::new_gnu();
    h.set_size(1);
    h.set_cksum();
    t.append_data(&mut h, "a", &b"x"[..]).unwrap();
    put(&c, "a.tar", &t.into_inner().unwrap());
    assert_eq!(c.ws.archive_unlock(r, "a.tar", "x".into()), Err(FsErrorCode::Unsupported));
    no_temps(&c);
}

/// A zip of `parts` whose files are encrypted with `password`: ZipCrypto, or WinZip AES-256.
fn locked_zip(parts: &[(&str, &[u8])], password: &str, aes: bool) -> Vec<u8> {
    use zip::unstable::write::FileOptionsExt;
    let plain = zip::write::SimpleFileOptions::default();
    let secret = if aes {
        plain.with_aes_encryption(zip::AesMode::Aes256, password)
    } else {
        plain.with_deprecated_encryption(password.as_bytes()).unwrap()
    };
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, body) in parts {
        if let Some(dir) = name.strip_suffix('/') {
            z.add_directory(dir, plain).unwrap();
            continue;
        }
        z.start_file(*name, secret).unwrap();
        z.write_all(body).unwrap();
    }
    z.finish().unwrap().into_inner()
}

/// A zip's entries with their bodies (`password` opens the encrypted ones), in its order.
fn zip_bodies(c: &Corpus, rel: &str, password: Option<&str>) -> Vec<(String, Vec<u8>, bool)> {
    let mut a = zip::ZipArchive::new(std::fs::File::open(c.proj.join(rel)).unwrap()).unwrap();
    (0..a.len())
        .map(|i| {
            let encrypted = a.by_index_raw(i).unwrap().encrypted();
            let mut f = match password {
                Some(p) if encrypted => a.by_index_decrypt(i, p.as_bytes()).unwrap(),
                _ => a.by_index(i).unwrap(),
            };
            let mut body = Vec::new();
            f.read_to_end(&mut body).unwrap();
            (f.name().unwrap().to_string(), body, encrypted)
        })
        .collect()
}

#[test]
fn an_encrypted_zip_opens_with_its_password_and_files_added_to_it_are_encrypted() {
    let c = corpus();
    let r = &c.root.id;
    for (aes, rel) in [(false, "crypto.zip"), (true, "aes.zip")] {
        put(&c, rel, &locked_zip(&[("d/", b""), ("d/a.txt", b"alpha\n"), ("b.txt", b"beta\n")], "пароль", aes));
        let l = c.ws.preview_archive(r, rel).unwrap();
        assert!(l.encrypted && !l.names_encrypted, "{rel}");
        assert_eq!(c.ws.preview_archive_entry(r, rel, 1).err(), Some(FsErrorCode::Encrypted));
        assert_eq!(extract(&c, rel, &[], "", "x", Clash::Ask).err(), Some(FsErrorCode::Encrypted));
        assert_eq!(add(&c, rel, &["ok.txt"], "", Clash::Ask).err(), Some(FsErrorCode::Encrypted));
        assert_eq!(c.ws.archive_unlock(r, rel, "parol".into()), Ok(false), "{rel}");
        assert_eq!(c.ws.archive_unlock(r, rel, "пароль".into()), Ok(true), "{rel}");
        assert_eq!(c.ws.preview_archive_entry(r, rel, 1).unwrap().1, b"alpha\n");
        let into = format!("{rel}-out");
        let d = done(extract(&c, rel, &[], "", &into, Clash::Ask));
        assert_eq!((d.files, read(&c, &format!("{into}/d/a.txt")).as_str()), (2, "alpha\n"));
        // Added: AES-256 with the same password.
        done(add(&c, rel, &["ok.txt"], "d", Clash::Ask));
        let got = zip_bodies(&c, rel, Some("пароль"));
        let ok = got.iter().find(|(n, _, _)| n == "d/ok.txt").unwrap();
        assert_eq!((ok.1.as_slice(), ok.2), (&b"hello\n"[..], true));
        c.ws.archive_lock(r, rel);
    }
    no_temps(&c);
}

#[test]
fn a_new_archive_gets_a_password_and_an_archive_changes_and_loses_it() {
    let c = corpus();
    let r = &c.root.id;
    write(&c.proj.join("sub/b.txt"), "b\n");
    let stop = AtomicBool::new(false);
    let secret = |s: &str| monolith_preview::archive::Secret::new(s.to_string());
    for (format, rel) in [(CreateFormat::Zip, "sub.zip"), (CreateFormat::SevenZ, "sub.7z")] {
        let (op, _) = c.ws.begin_archive_op();
        let one = secret("one");
        let made =
            c.ws.archive_create(r, &["sub".to_string()], format, Some((&one, true)), op, &stop, &|_| {}).unwrap();
        assert_eq!(made.top, [rel]);
        // Its names are encrypted too (a 7z), its files always: opened only with it.
        match format {
            CreateFormat::SevenZ => assert_eq!(c.ws.preview_archive(r, rel).err(), Some(FsErrorCode::Encrypted)),
            _ => assert!(c.ws.preview_archive(r, rel).unwrap().encrypted),
        }
        assert_eq!(c.ws.archive_unlock(r, rel, "one".into()), Ok(true));
        let names: Vec<String> = listed(&c, rel).into_iter().map(|(n, _)| n).collect();
        assert!(names.contains(&"sub/b.txt".to_string()), "{names:?}");
        // Changed: the old one no longer opens it; the new one is kept for it.
        let (op, _) = c.ws.begin_archive_op();
        let d = c.ws.archive_password(r, rel, Some(secret("two")), false, op, &stop, &|_| {}).unwrap();
        assert_eq!(d.undo, UndoKind::Full);
        assert!(!c.ws.preview_archive(r, rel).unwrap().names_encrypted);
        let body = listed(&c, rel).into_iter().find(|(n, _)| n == "sub/b.txt").unwrap().1;
        assert_eq!(body, b"b\n");
        c.ws.archive_lock(r, rel);
        assert_eq!(c.ws.archive_unlock(r, rel, "one".into()), Ok(false));
        assert_eq!(c.ws.archive_unlock(r, rel, "two".into()), Ok(true));
        // Undo brings the old one back and forgets the new.
        c.ws.archive_undo(d.op, 0).unwrap();
        assert_eq!(c.ws.archive_unlock(r, rel, "one".into()), Ok(true));
        // Without its password nothing changes.
        c.ws.archive_lock(r, rel);
        let (op, _) = c.ws.begin_archive_op();
        let r2 = c.ws.archive_password(r, rel, None, false, op, &stop, &|_| {});
        assert_eq!(r2.err(), Some(FsErrorCode::Encrypted));
        // Removed.
        assert_eq!(c.ws.archive_unlock(r, rel, "one".into()), Ok(true));
        let (op, _) = c.ws.begin_archive_op();
        c.ws.archive_password(r, rel, None, false, op, &stop, &|_| {}).unwrap();
        c.ws.archive_lock(r, rel);
        let l = c.ws.preview_archive(r, rel).unwrap();
        assert!(!l.encrypted && l.entries.iter().all(|e| e.is_dir || e.previewable), "{rel}");
    }
    // A tar holds no password.
    let (op, _) = c.ws.begin_archive_op();
    let p = secret("x");
    let tgz = c.ws.archive_create(r, &["sub".to_string()], CreateFormat::TarGz, Some((&p, false)), op, &stop, &|_| {});
    assert_eq!(tgz.err(), Some(FsErrorCode::Unsupported));
    no_temps(&c);
}

fn edit(c: &Corpus, rel: &str, edits: &[ArchiveEdit], clash: Clash) -> FsResultRun {
    let stop = AtomicBool::new(false);
    let (op, _) = c.ws.begin_archive_op();
    c.ws.archive_edit(&c.root.id, rel, edits, clash, op, &stop, &|_| {})
}

fn mv(paths: &[&str], into: &str) -> ArchiveEdit {
    ArchiveEdit::Move { paths: paths.iter().map(|p| p.to_string()).collect(), into: into.to_string() }
}

#[test]
fn entries_move_rename_and_go_inside_an_archive_in_one_rewrite() {
    let c = corpus();
    let parts: &[(&str, &[u8])] = &[
        ("a/", b""),
        ("a/x/", b""),
        ("a/x/1.txt", b"one"),
        ("a/x/2.txt", b"two"),
        ("b/", b""),
        ("b/x/", b""),
        ("b/x/1.txt", b"old"),
        ("top.txt", b"top"),
    ];
    put(&c, "e.zip", &zip(parts));
    put(&c, "e.7z", &seven(parts));
    let mut tar = tar::Builder::new(Vec::new());
    for (name, body) in parts {
        let mut h = tar::Header::new_gnu();
        h.set_size(body.len() as u64);
        h.set_entry_type(if name.ends_with('/') { tar::EntryType::Directory } else { tar::EntryType::Regular });
        h.set_cksum();
        tar.append_data(&mut h, name, *body).unwrap();
    }
    let tar = tar.into_inner().unwrap();
    put(&c, "e.tar", &tar);
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    gz.write_all(&tar).unwrap();
    put(&c, "e.tar.gz", &gz.finish().unwrap());
    for rel in ["e.zip", "e.7z", "e.tar", "e.tar.gz"] {
        let before = std::fs::read(c.proj.join(rel)).unwrap();
        let batch = [
            mv(&["a/x"], "b"),
            ArchiveEdit::Rename { path: "top.txt".into(), name: "renamed.txt".into() },
            ArchiveEdit::NewFolder { path: "new".into() },
            mv(&["renamed.txt"], "new"),
        ];
        // The merge replaces b/x/1.txt: asked first.
        let Ok(ArchiveRun::Ask { plan }) = edit(&c, rel, &batch, Clash::Ask) else { panic!("{rel}") };
        assert_eq!(plan.clashes, ["b/x/1.txt"], "{rel}");
        assert_eq!(plan.rewrite.is_some(), rel == "e.tar.gz");
        assert_eq!(std::fs::read(c.proj.join(rel)).unwrap(), before);
        let d = done(edit(&c, rel, &batch, Clash::Replace));
        assert_eq!((d.replaced, d.undo), (1, UndoKind::Full), "{rel}");
        let files: Vec<(String, Vec<u8>)> = listed(&c, rel).into_iter().filter(|(_, b)| !b.is_empty()).collect();
        assert_eq!(
            files,
            [
                ("b/x/1.txt".to_string(), b"one".to_vec()),
                ("b/x/2.txt".to_string(), b"two".to_vec()),
                ("new/renamed.txt".to_string(), b"top".to_vec()),
            ],
            "{rel}"
        );
        // The merged folder went; `a` stays, emptied; `new` is there.
        let folders = |c: &Corpus| -> Vec<String> {
            let l = c.ws.preview_archive(&c.root.id, rel).unwrap();
            let mut f: Vec<String> =
                l.entries.iter().filter(|e| e.is_dir).map(|e| e.path.trim_end_matches('/').to_string()).collect();
            f.sort();
            f
        };
        assert_eq!(folders(&c), ["a", "b", "b/x", "new"], "{rel}");
        // Deleted with what it holds.
        done(edit(&c, rel, &[ArchiveEdit::Delete { paths: vec!["b".into()] }], Clash::Ask));
        assert_eq!(folders(&c), ["a", "new"], "{rel}");
        assert_eq!(listed(&c, rel).into_iter().filter(|(_, b)| !b.is_empty()).count(), 1, "{rel}");
        // Undo of the first change brings the archive back as it was.
        assert_eq!(c.ws.archive_undo(d.op, 0).unwrap().kept, 1, "{rel}: changed since");
    }
    // A folder onto a file of its name stays where it is: the question says so, and where something
    // else moves, the answer moves only that.
    put(&c, "k.zip", &zip(&[("f/", b""), ("f/in.txt", b"in"), ("to/f", b"file"), ("x.txt", b"x")]));
    let kept_only = [mv(&["f"], "to")];
    let Ok(ArchiveRun::Ask { plan }) = edit(&c, "k.zip", &kept_only, Clash::Ask) else { panic!("asked") };
    assert_eq!((plan.files, plan.clash_count, plan.kept.as_slice()), (0, 0, &["f".to_string()][..]));
    let both = [mv(&["f", "x.txt"], "to")];
    let Ok(ArchiveRun::Ask { plan }) = edit(&c, "k.zip", &both, Clash::Ask) else { panic!("asked") };
    assert_eq!((plan.files, plan.kept.as_slice()), (1, &["f".to_string()][..]));
    done(edit(&c, "k.zip", &both, Clash::Replace));
    assert_eq!(zip_names(&c, "k.zip"), ["f/", "f/in.txt", "to/f", "to/x.txt"]);
    // A taken name is refused; a signed package is never changed.
    let r = edit(&c, "e.zip", &[ArchiveEdit::Rename { path: "a".into(), name: "new".into() }], Clash::Ask);
    assert_eq!(r.err(), Some(FsErrorCode::Exists));
    put(&c, "app.jar", &zip(&[("a.txt", b"x")]));
    let r = edit(&c, "app.jar", &[ArchiveEdit::Delete { paths: vec!["a.txt".into()] }], Clash::Ask);
    assert_eq!(r.err(), Some(FsErrorCode::Unsupported));
    no_temps(&c);
}

#[test]
fn an_encrypted_archive_stays_encrypted_when_it_changes() {
    let c = corpus();
    let r = &c.root.id;
    put(&c, "l.zip", &locked_zip(&[("d/", b""), ("d/a.txt", b"alpha\n")], "pw", true));
    // A zip's entries move without the password, still encrypted.
    done(edit(&c, "l.zip", &[mv(&["d/a.txt"], "")], Clash::Ask));
    let got = zip_bodies(&c, "l.zip", Some("pw"));
    assert!(got.iter().any(|(n, b, e)| n == "a.txt" && b == b"alpha\n" && *e), "{got:?}");
    // A 7z's need it (its blocks may be packed again), and stay encrypted with it.
    put(&c, "l.7z", &locked_7z(&[("a.txt", b"alpha\n"), ("b.txt", b"beta\n")], "pw", true));
    let gone = [ArchiveEdit::Delete { paths: vec!["a.txt".into()] }];
    assert_eq!(edit(&c, "l.7z", &gone, Clash::Ask).err(), Some(FsErrorCode::Encrypted));
    assert_eq!(c.ws.archive_unlock(r, "l.7z", "pw".into()), Ok(true));
    done(edit(&c, "l.7z", &gone, Clash::Ask));
    c.ws.archive_lock(r, "l.7z");
    assert_eq!(c.ws.preview_archive(r, "l.7z").err(), Some(FsErrorCode::Encrypted));
    assert_eq!(c.ws.archive_unlock(r, "l.7z", "pw".into()), Ok(true));
    assert_eq!(listed(&c, "l.7z"), [("b.txt".to_string(), b"beta\n".to_vec())]);
    no_temps(&c);
}

#[test]
fn compressed_tars_are_written_again_and_packages_never() {
    let c = corpus();
    let stop = AtomicBool::new(false);
    let (op, _) = c.ws.begin_archive_op();
    let made =
        c.ws.archive_create(&c.root.id, &["src".to_string()], CreateFormat::TarGz, None, op, &stop, &|_| {}).unwrap();
    assert_eq!(made.top, ["src.tar.gz"]);
    write(&c.proj.join("src/main.rs"), "changed\n");
    let Ok(ArchiveRun::Ask { plan }) = add(&c, "src.tar.gz", &["src/main.rs"], "src", Clash::Ask) else { panic!() };
    assert!(plan.rewrite.is_some_and(|n| n > 0));
    done(add(&c, "src.tar.gz", &["src/main.rs"], "src", Clash::Replace));
    let l = c.ws.preview_archive(&c.root.id, "src.tar.gz").unwrap();
    assert_eq!((l.format, l.write), (ArchiveFormat::TarGz, ArchiveWrite::Rewrite));
    assert_eq!(l.entries.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(), ["src/", "src/main.rs"]);
    let i = l.entries[1].index;
    assert_eq!(c.ws.preview_archive_entry(&c.root.id, "src.tar.gz", i).unwrap().1, b"changed\n");
    put(&c, "app.apk", &zip(&[("a", b"x")]));
    assert_eq!(add(&c, "app.apk", &["ok.txt"], "", Clash::Ask).err(), Some(FsErrorCode::Unsupported));
}

#[test]
fn compressing_names_the_archive_and_leaves_out_protected_files() {
    let c = corpus();
    write(&c.proj.join("sub/b.txt"), "b\n");
    let stop = AtomicBool::new(false);
    for (format, name) in
        [(CreateFormat::Zip, "sub.zip"), (CreateFormat::TarZst, "sub.tar.zst"), (CreateFormat::Zip, "sub (1).zip")]
    {
        let (op, _) = c.ws.begin_archive_op();
        let d = c.ws.archive_create(&c.root.id, &["sub".to_string()], format, None, op, &stop, &|_| {}).unwrap();
        assert_eq!(d.top, [name]);
        let l = c.ws.preview_archive(&c.root.id, name).unwrap();
        let names: Vec<&str> = l.entries.iter().map(|e| e.path.as_str()).collect();
        assert!(names.contains(&"sub/b.txt"), "{names:?}");
        assert!(!names.iter().any(|n| n.contains(".claude.json") || n.contains("oauth")), "{names:?}");
    }
    // A file keeps its stem; several are named after their folder.
    let (op, _) = c.ws.begin_archive_op();
    let d =
        c.ws.archive_create(&c.root.id, &["ok.txt".to_string()], CreateFormat::Zip, None, op, &stop, &|_| {}).unwrap();
    assert_eq!(d.top, ["ok.zip"]);
    let (op, _) = c.ws.begin_archive_op();
    let two = ["src/main.rs".to_string(), "ok.txt".to_string()];
    let d = c.ws.archive_create(&c.root.id, &two, CreateFormat::Zip, None, op, &stop, &|_| {}).unwrap();
    assert_eq!(d.top, ["src/src.zip"]);
    assert_eq!(zip_names(&c, "src/src.zip"), ["main.rs", "ok.txt"]);
    // Undo takes the new archive away.
    bin(&c);
    assert_eq!(c.ws.archive_undo(d.op, 0).unwrap().removed, 1);
    assert!(!c.proj.join("src/src.zip").exists());
    // A protected name is never a source.
    let (op, _) = c.ws.begin_archive_op();
    assert!(
        c.ws.archive_create(
            &c.root.id,
            &[".credentials.json".to_string()],
            CreateFormat::Zip,
            None,
            op,
            &stop,
            &|_| {}
        )
        .is_err()
    );
}

#[test]
fn compressing_takes_ignored_files_git_and_generated_folders() {
    let c = corpus();
    let w = c.proj.join("w");
    write(&w.join(".gitignore"), "*.log\nbuild/\n");
    write(&w.join(".git").join("HEAD"), "ref: refs/heads/main\n");
    write(&w.join("node_modules").join("p").join("index.js"), "module.exports = 1;\n");
    write(&w.join("build").join("out.o"), "obj");
    write(&w.join("target").join("t.o"), "obj");
    write(&w.join("x.log"), "log\n");
    write(&w.join("src").join("a.rs"), "fn a() {}\n");
    write(&w.join(".credentials.json"), SECRET);
    // Another program holds one file without sharing it: it is left out and named. (Unix has
    // no such hold.)
    #[cfg(windows)]
    let held = {
        use std::os::windows::fs::OpenOptionsExt;
        write(&w.join("held.txt"), "held\n");
        std::fs::OpenOptions::new().read(true).share_mode(0).open(w.join("held.txt")).unwrap()
    };
    let stop = AtomicBool::new(false);
    let (op, _) = c.ws.begin_archive_op();
    let d = c.ws.archive_create(&c.root.id, &["w".to_string()], CreateFormat::Zip, None, op, &stop, &|_| {}).unwrap();
    #[cfg(windows)]
    drop(held);
    let mut names = zip_names(&c, "w.zip");
    names.sort();
    assert_eq!(
        names,
        [
            "w/",
            "w/.git/",
            "w/.git/HEAD",
            "w/.gitignore",
            "w/build/",
            "w/build/out.o",
            "w/node_modules/",
            "w/node_modules/p/",
            "w/node_modules/p/index.js",
            "w/src/",
            "w/src/a.rs",
            "w/target/",
            "w/target/t.o",
            "w/x.log",
        ]
    );
    let why: Vec<(&str, SkipReason)> = d.skipped.iter().map(|s| (s.path.as_str(), s.why)).collect();
    #[cfg(windows)]
    assert_eq!(why, [("w/held.txt", SkipReason::Failed)]);
    #[cfg(unix)]
    assert_eq!(why, []);
    assert_eq!(d.files, 7);
}

#[test]
fn an_entry_address_opens_in_the_previews() {
    let c = corpus();
    let mut db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE t(a); INSERT INTO t VALUES (1);").unwrap();
    let sqlite = db.serialize("main").unwrap().to_vec();
    drop(db);
    put(
        &c,
        "a.zip",
        &zip(&[
            ("data/x.db", &sqlite),
            ("n.ipynb", br#"{"nbformat":4,"cells":[{"cell_type":"markdown","source":"x"}]}"#),
            ("home/.credentials.json", SECRET.as_bytes()),
            ("big.bin", &vec![0u8; (16 << 20) + 1]),
        ]),
    );
    let r = &c.root.id;
    assert_eq!(c.ws.preview_tables(r, &entry_address("a.zip", 0)).unwrap().tables[0].name, "t");
    assert_eq!(c.ws.preview_table_page(r, &entry_address("a.zip", 0), 0, 0, 10).unwrap().rows.len(), 1);
    assert_eq!(c.ws.preview_notebook(r, &entry_address("a.zip", 1)).unwrap().cells.len(), 1);
    assert_eq!(c.ws.preview_notebook(r, &entry_address("a.zip", 2)).err(), Some(FsErrorCode::Denied));
    assert_eq!(c.ws.preview_notebook(r, &entry_address("a.zip", 9)).err(), Some(FsErrorCode::NotFound));
    assert_eq!(c.ws.preview_archive_entry(r, "a.zip", 3).err(), Some(FsErrorCode::TooLarge));
    assert_eq!(c.ws.preview_tables(r, &entry_address("a.zip", 3)).err(), Some(FsErrorCode::TooLarge));
    // The address is not a path: reads and writes refuse it.
    assert!(c.ws.read_text(r, "a.zip|1", None).is_err());
}
