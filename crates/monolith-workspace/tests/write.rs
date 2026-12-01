//! The write path and file operations against the hostile corpus: byte-exact round
//! trips in every encoding the reads detect, line breaks as the text carries them, lossy
//! encodes refused, version conflicts, the read-only attribute, view-only files, protected
//! names, links (out of the root, inside it, into a sibling root), the root or its parent
//! replaced by a link to a share after registration (the gap reads leave open; on Unix by any
//! link), and Delete to the Recycle Bin (the Trash on macOS).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

#[cfg(windows)]
use std::path::Path;

#[cfg(windows)]
use common::raw_junction;
use common::{SECRET, corpus, mklink_j, spec, symlink_file, write};
use monolith_core::RootId;
use monolith_core::workspace::{FileAccess, FileVersion, FsErrorCode, RootKind, SaveEncoding, TextFile};
use monolith_workspace::{RootSpec, Workspace};

const RU: &str =
    "Съешь же ещё этих мягких французских булок, да выпей чаю.\r\nПривет, мир! Это проверка кодировки.\r\n";
/// A share nobody serves: a request to it would answer `notFound` after asking the network.
#[cfg(windows)]
const SHARE: &str = r"\??\UNC\127.0.0.1\monolith-no-such-share\x";

fn read(ws: &Workspace, r: &RootId, rel: &str) -> TextFile {
    ws.read_text(r, rel, None).unwrap()
}

fn enc_of(f: &TextFile) -> SaveEncoding {
    SaveEncoding { encoding: f.meta.encoding.clone(), bom: f.meta.bom }
}

fn save(ws: &Workspace, r: &RootId, rel: &str, text: &str, from: &TextFile) -> Result<FileVersion, FsErrorCode> {
    ws.write_text(r, rel, text, &enc_of(from), Some(&from.version), false)
}

fn utf8() -> SaveEncoding {
    SaveEncoding { encoding: "UTF-8".into(), bom: false }
}

#[test]
fn every_encoding_round_trips_byte_for_byte() {
    let c = corpus();
    let r = &c.root.id;
    let mut le = vec![0xFF, 0xFE];
    le.extend(RU.encode_utf16().flat_map(u16::to_le_bytes));
    let mut be = vec![0xFE, 0xFF];
    be.extend(RU.encode_utf16().flat_map(u16::to_be_bytes));
    let mut bom8 = vec![0xEF, 0xBB, 0xBF];
    bom8.extend_from_slice(RU.as_bytes());
    let cases: Vec<(&str, Vec<u8>, &str)> = vec![
        ("cp1251.txt", encoding_rs::WINDOWS_1251.encode(RU).0.into_owned(), "windows-1251"),
        ("cp866.txt", encoding_rs::IBM866.encode(RU).0.into_owned(), "IBM866"),
        ("le.txt", le, "UTF-16LE"),
        ("be.txt", be, "UTF-16BE"),
        ("bom8.txt", bom8, "UTF-8"),
        ("plain8.txt", RU.as_bytes().to_vec(), "UTF-8"),
    ];
    for (name, bytes, encoding) in cases {
        std::fs::write(c.proj.join(name), &bytes).unwrap();
        let f = read(&c.ws, r, name);
        assert_eq!((f.text.as_str(), f.meta.encoding.as_str(), f.meta.lossy), (RU, encoding, false), "{name}");
        let v = save(&c.ws, r, name, &f.text, &f).unwrap();
        assert_eq!(std::fs::read(c.proj.join(name)).unwrap(), bytes, "{name}");
        assert_eq!(v.size, bytes.len() as u64, "{name}");
        // The returned version is what a read sees next (the next save checks against it).
        let again = read(&c.ws, r, name);
        assert_eq!((again.version.tag, again.version.sha256), (v.tag, v.sha256), "{name}");
    }
}

#[test]
fn line_breaks_are_written_as_the_text_carries_them() {
    let c = corpus();
    let r = &c.root.id;
    let original = b"one\r\ntwo\nthree\rfour\r\nfive";
    std::fs::write(c.proj.join("mixed.txt"), original).unwrap();
    let f = read(&c.ws, r, "mixed.txt");
    save(&c.ws, r, "mixed.txt", &f.text, &f).unwrap();
    assert_eq!(std::fs::read(c.proj.join("mixed.txt")).unwrap(), original);
    // One line edited: only its bytes differ.
    let f = read(&c.ws, r, "mixed.txt");
    save(&c.ws, r, "mixed.txt", &f.text.replace("three", "THREE!"), &f).unwrap();
    assert_eq!(std::fs::read(c.proj.join("mixed.txt")).unwrap(), b"one\r\ntwo\nTHREE!\rfour\r\nfive");
}

#[test]
fn a_lossy_save_is_refused_and_writes_nothing() {
    let c = corpus();
    let r = &c.root.id;
    let bytes = encoding_rs::WINDOWS_1251.encode(RU).0.into_owned();
    std::fs::write(c.proj.join("ru.txt"), &bytes).unwrap();
    let f = read(&c.ws, r, "ru.txt");
    assert_eq!(save(&c.ws, r, "ru.txt", &format!("{RU}日本"), &f), Err(FsErrorCode::Lossy));
    assert_eq!(std::fs::read(c.proj.join("ru.txt")).unwrap(), bytes);
    let leftovers: Vec<_> = std::fs::read_dir(&c.proj)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().ends_with(".monolith-tmp"))
        .collect();
    assert!(leftovers.is_empty(), "no temp file is left behind");
}

#[test]
fn a_save_after_an_outside_change_is_a_conflict_until_keep_mine() {
    let c = corpus();
    let r = &c.root.id;
    let f = read(&c.ws, r, "ok.txt");
    std::fs::write(c.proj.join("ok.txt"), "changed by claude\n").unwrap();
    assert_eq!(save(&c.ws, r, "ok.txt", "mine\n", &f), Err(FsErrorCode::Conflict));
    assert_eq!(std::fs::read_to_string(c.proj.join("ok.txt")).unwrap(), "changed by claude\n");
    // Same size, other bytes: the hash tells them apart.
    let f = read(&c.ws, r, "ok.txt");
    std::fs::write(c.proj.join("ok.txt"), "CHANGED BY CLAUDE\n").unwrap();
    assert_eq!(save(&c.ws, r, "ok.txt", "mine\n", &f), Err(FsErrorCode::Conflict));
    // A new file where one exists, and an expected file that is gone.
    assert_eq!(c.ws.write_text(r, "ok.txt", "mine\n", &utf8(), None, false), Err(FsErrorCode::Conflict));
    std::fs::write(c.proj.join("gone.txt"), "x").unwrap();
    let g = read(&c.ws, r, "gone.txt");
    std::fs::remove_file(c.proj.join("gone.txt")).unwrap();
    assert_eq!(save(&c.ws, r, "gone.txt", "y", &g), Err(FsErrorCode::Conflict));
    assert!(!c.proj.join("gone.txt").exists());
    // Keep mine: the click writes over the version the banner saw.
    let disk = read(&c.ws, r, "ok.txt");
    save(&c.ws, r, "ok.txt", "mine\n", &disk).unwrap();
    assert_eq!(std::fs::read_to_string(c.proj.join("ok.txt")).unwrap(), "mine\n");
    // A new file is created when nothing is there.
    c.ws.write_text(r, "src/new.rs", "fn new() {}\n", &utf8(), None, false).unwrap();
    assert_eq!(std::fs::read_to_string(c.proj.join("src").join("new.rs")).unwrap(), "fn new() {}\n");
}

#[test]
fn a_read_only_file_asks_first() {
    let c = corpus();
    let r = &c.root.id;
    let path = c.proj.join("ro.txt");
    std::fs::write(&path, "locked\n").unwrap();
    let mut perms = std::fs::metadata(&path).unwrap().permissions();
    perms.set_readonly(true);
    std::fs::set_permissions(&path, perms).unwrap();
    assert_eq!(c.ws.access(r, "ro.txt"), Ok(FileAccess::ReadOnlyAttribute));
    let f = read(&c.ws, r, "ro.txt");
    assert_eq!(save(&c.ws, r, "ro.txt", "mine\n", &f), Err(FsErrorCode::ReadOnly));
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "locked\n");
    c.ws.write_text(r, "ro.txt", "mine\n", &enc_of(&f), Some(&f.version), true).unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "mine\n");
    assert!(!std::fs::metadata(&path).unwrap().permissions().readonly());
    assert_eq!(c.ws.access(r, "ok.txt"), Ok(FileAccess::Writable));
}

#[test]
fn view_only_files_refuse_every_write_in_rust() {
    let c = corpus();
    let r = &c.root.id;
    for (rel, body, access) in [
        (".mcp.json", "{}", FileAccess::Guarded),
        (".claude/settings.json", "{}", FileAccess::Guarded),
        (".claude/settings.local.json", "{}", FileAccess::Guarded),
        ("pkg/.mcp.json", "{}", FileAccess::Guarded),
        ("managed-settings.json", "{}", FileAccess::ViewOnly),
    ] {
        write(&c.proj.join(rel), body);
        assert_eq!(c.ws.access(r, rel), Ok(access), "{rel}");
        let f = read(&c.ws, r, rel);
        assert_eq!(save(&c.ws, r, rel, "{\"x\":1}", &f), Err(FsErrorCode::Denied), "{rel}");
        assert_eq!(std::fs::read_to_string(c.proj.join(rel)).unwrap(), body, "{rel}");
        assert_eq!(c.ws.rename(r, rel, "moved.json"), Err(FsErrorCode::Denied), "{rel}");
        assert_eq!(c.ws.trash(r, &[rel.to_string()], 0), Err(FsErrorCode::Denied), "{rel}");
    }
    assert_eq!(c.ws.create(r, "sub/.mcp.json", false), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.write_text(r, "x/.claude/settings.json", "{}", &utf8(), None, false), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.rename(r, "ok.txt", ".mcp.json"), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.copy(r, "ok.txt", ".claude/settings.local.json"), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.create(r, "managed-settings.d/10.json", false), Err(FsErrorCode::Denied));
    // Folders that carry a Claude project's settings stay where they are.
    assert_eq!(c.ws.rename(r, ".claude", "old-claude"), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.trash(r, &[".claude".into()], 0), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.rename(r, "pkg", "pkg2"), Err(FsErrorCode::Denied));
    write(&c.proj.join("nested").join(".claude").join("commands").join("x.md"), "# x\n");
    assert_eq!(c.ws.trash(r, &["nested".into()], 0), Err(FsErrorCode::Denied));
    // Commands and skills stay editable.
    let cmd = read(&c.ws, r, "nested/.claude/commands/x.md");
    save(&c.ws, r, "nested/.claude/commands/x.md", "# y\n", &cmd).unwrap();
    // A view-only tree (the managed-settings folder) is read but never written.
    write(&c.base.join("managed").join("policy.json"), "{}");
    let managed =
        c.ws.add_root(RootSpec {
            kind: RootKind::AddedDir,
            path: c.base.join("managed"),
            scope: c.scope.clone(),
            read_only: false,
        })
        .unwrap();
    assert_eq!(c.ws.access(&managed.id, "policy.json"), Ok(FileAccess::ViewOnly));
    let p = read(&c.ws, &managed.id, "policy.json");
    assert_eq!(save(&c.ws, &managed.id, "policy.json", "{\"a\":1}", &p), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.create(&managed.id, "new.json", false), Err(FsErrorCode::Denied));
}

/// The user's own save of a guarded file (`guarded_ok`): over the version that was read, and
/// nothing more. Managed settings stay closed to it.
fn own(
    c: &common::Corpus,
    r: &RootId,
    rel: &str,
    text: &str,
    from: Option<&FileVersion>,
) -> Result<FileVersion, FsErrorCode> {
    c.ws.save_text(r, rel, text, &utf8(), from, false, true)
}

#[test]
fn a_guarded_file_changes_only_by_the_users_own_save() {
    let c = corpus();
    let r = &c.root.id;
    for rel in [".mcp.json", ".claude/settings.json", ".claude/settings.local.json", "pkg/.mcp.json"] {
        write(&c.proj.join(rel), "{}");
        let f = read(&c.ws, r, rel);
        // Autosave, replace in files and a language server's edit: not without the flag.
        assert_eq!(
            c.ws.save_text(r, rel, "{\"a\":1}", &utf8(), Some(&f.version), false, false),
            Err(FsErrorCode::Denied)
        );
        let v = own(&c, r, rel, "{\"a\":1}", Some(&f.version)).unwrap();
        assert_eq!(std::fs::read_to_string(c.proj.join(rel)).unwrap(), "{\"a\":1}", "{rel}");
        // Still version-checked: a change on disk is a conflict.
        assert_eq!(own(&c, r, rel, "{\"b\":2}", Some(&f.version)), Err(FsErrorCode::Conflict), "{rel}");
        own(&c, r, rel, "{\"b\":2}", Some(&v)).unwrap();
        assert_eq!(c.ws.access(r, rel), Ok(FileAccess::Guarded), "{rel}");
    }
    // Never created, moved to, copied over or deleted, flag or not.
    assert_eq!(own(&c, r, "new/.mcp.json", "{}", None), Err(FsErrorCode::Denied));
    assert!(!c.proj.join("new").join(".mcp.json").exists());
    let gone = read(&c.ws, r, ".mcp.json");
    std::fs::remove_file(c.proj.join(".mcp.json")).unwrap();
    assert_eq!(own(&c, r, ".mcp.json", "{}", Some(&gone.version)), Err(FsErrorCode::Conflict));
    assert!(!c.proj.join(".mcp.json").exists(), "a guarded file that went is not made again");
    assert_eq!(c.ws.copy(r, "ok.txt", ".claude/settings.json"), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.trash(r, &[".claude/settings.local.json".into()], 0), Err(FsErrorCode::Denied));
    // Managed settings, by name or by folder, never.
    write(&c.proj.join("managed-settings.json"), "{}");
    let m = read(&c.ws, r, "managed-settings.json");
    assert_eq!(own(&c, r, "managed-settings.json", "{\"x\":1}", Some(&m.version)), Err(FsErrorCode::Denied));
    write(&c.base.join("managed").join(".mcp.json"), "{}");
    let tree =
        c.ws.add_root(RootSpec {
            kind: RootKind::AddedDir,
            path: c.base.join("managed"),
            scope: c.scope.clone(),
            read_only: false,
        })
        .unwrap();
    assert_eq!(c.ws.access(&tree.id, ".mcp.json"), Ok(FileAccess::ViewOnly));
    let t = read(&c.ws, &tree.id, ".mcp.json");
    assert_eq!(own(&c, &tree.id, ".mcp.json", "{\"x\":1}", Some(&t.version)), Err(FsErrorCode::Denied));
    assert_eq!(std::fs::read_to_string(c.base.join("managed").join(".mcp.json")).unwrap(), "{}");
}

#[test]
fn save_as_writes_only_into_a_writable_folder_of_the_scope() {
    let c = corpus();
    let enc = utf8();
    // A new file, in a folder the dialog's place names.
    let (root, rel, v) = c.ws.save_as(&c.scope, &c.proj.join("src").join("new.rs"), "fn n() {}\n", &enc).unwrap();
    assert_eq!((root.id.clone(), rel.as_str()), (c.root.id.clone(), "src/new.rs"));
    assert_eq!(std::fs::read_to_string(c.proj.join("src").join("new.rs")).unwrap(), "fn n() {}\n");
    assert_eq!(read(&c.ws, &root.id, "src/new.rs").version.tag, v.tag);
    // Over an existing file: the dialog asked; it is replaced.
    c.ws.save_as(&c.scope, &c.proj.join("ok.txt"), "replaced\n", &enc).unwrap();
    assert_eq!(std::fs::read_to_string(c.proj.join("ok.txt")).unwrap(), "replaced\n");
    // Outside every root, in another scope's root, in the data root: `outside`, nothing written.
    for place in [c.outside.join("x.txt"), c.home.join("drafts").join("x.json"), c.proj.clone()] {
        assert_eq!(
            c.ws.save_as(&c.scope, &place, "x", &enc).map(|_| ()),
            Err(FsErrorCode::Outside),
            "{}",
            place.display()
        );
    }
    assert_eq!(c.ws.save_as("chat:other", &c.proj.join("other.txt"), "x", &enc).map(|_| ()), Err(FsErrorCode::Outside));
    assert!(!c.outside.join("x.txt").exists() && !c.proj.join("other.txt").exists());
    // A read-only root of the scope is no place either.
    let ro = c.base.join("ro");
    std::fs::create_dir_all(&ro).unwrap();
    c.ws.add_root(RootSpec { kind: RootKind::AddedDir, path: ro.clone(), scope: c.scope.clone(), read_only: true })
        .unwrap();
    assert_eq!(c.ws.save_as(&c.scope, &ro.join("x.txt"), "x", &enc).map(|_| ()), Err(FsErrorCode::Outside));
    // Onto a guarded or protected name, into a link: refused as any save.
    for rel in [".mcp.json", ".claude/settings.json", ".credentials.json"] {
        assert_eq!(
            c.ws.save_as(&c.scope, &c.proj.join(rel), "{}", &enc).map(|_| ()),
            Err(FsErrorCode::Denied),
            "{rel}"
        );
    }
    assert!(!c.proj.join(".mcp.json").exists());
    assert_eq!(std::fs::read_to_string(c.proj.join(".credentials.json")).unwrap(), SECRET);
    mklink_j(&c.proj.join("jout"), &c.outside);
    assert_eq!(
        c.ws.save_as(&c.scope, &c.proj.join("jout").join("y.txt"), "x", &enc).map(|_| ()),
        Err(FsErrorCode::Denied)
    );
    assert!(!c.outside.join("y.txt").exists());
    // A folder of that name, and a folder that is not there.
    assert_eq!(c.ws.save_as(&c.scope, &c.proj.join("src"), "x", &enc).map(|_| ()), Err(FsErrorCode::Invalid));
    assert!(c.ws.save_as(&c.scope, &c.proj.join("nope").join("x.txt"), "x", &enc).is_err());
    // The deepest root that holds the place is the one it is saved in.
    let nested =
        c.ws.add_root(RootSpec {
            kind: RootKind::ChatCwd,
            path: c.proj.join("src"),
            scope: c.scope.clone(),
            read_only: false,
        })
        .unwrap();
    let (root, rel, _) = c.ws.save_as(&c.scope, &c.proj.join("src").join("deep.rs"), "x", &enc).unwrap();
    assert_eq!((root.id, rel.as_str()), (nested.id, "deep.rs"));
}

#[test]
fn protected_names_are_never_created_renamed_to_or_copied_to() {
    let c = corpus();
    let r = &c.root.id;
    for name in
        [".credentials.json", ".claude.json", ".oauth_refresh.lock", ".Credentials.Json.tmp.1", "x/.CLAUDE.JSON"]
    {
        assert_eq!(c.ws.create(r, name, false), Err(FsErrorCode::Denied), "{name}");
        assert_eq!(c.ws.create(r, name, true), Err(FsErrorCode::Denied), "{name}");
        assert_eq!(c.ws.rename(r, "ok.txt", name), Err(FsErrorCode::Denied), "{name}");
        assert_eq!(c.ws.copy(r, "ok.txt", name), Err(FsErrorCode::Denied), "{name}");
        assert_eq!(c.ws.write_text(r, name, "x", &utf8(), None, false), Err(FsErrorCode::Denied), "{name}");
    }
    assert_eq!(std::fs::read_to_string(c.proj.join(".credentials.json")).unwrap(), SECRET);
    // Folders holding one (at any depth) neither move nor go to the Recycle Bin.
    for folder in ["sub", "deep"] {
        assert_eq!(c.ws.trash(r, &[folder.into()], 0), Err(FsErrorCode::Denied), "{folder}");
        assert_eq!(c.ws.rename(r, folder, &format!("{folder}-2")), Err(FsErrorCode::Denied), "{folder}");
    }
    write(&c.proj.join("a").join("b").join("c").join(".oauth_refresh.lock"), SECRET);
    assert_eq!(c.ws.rename(r, "a", "a2"), Err(FsErrorCode::Denied));
    assert!(c.proj.join("a").join("b").join("c").join(".oauth_refresh.lock").exists());
}

#[test]
fn ordinary_file_operations_work() {
    let c = corpus();
    let r = &c.root.id;
    c.ws.create(r, "new", true).unwrap();
    c.ws.create(r, "new/file.txt", false).unwrap();
    assert_eq!(c.ws.create(r, "new/file.txt", false), Err(FsErrorCode::Exists));
    assert_eq!(c.ws.create(r, "new", true), Err(FsErrorCode::Exists));
    assert_eq!(std::fs::read(c.proj.join("new").join("file.txt")).unwrap(), b"");
    c.ws.rename(r, "new/file.txt", "new/renamed.txt").unwrap();
    c.ws.rename(r, "new/renamed.txt", "src/moved.txt").unwrap();
    assert!(c.proj.join("src").join("moved.txt").exists() && !c.proj.join("new").join("renamed.txt").exists());
    assert_eq!(c.ws.rename(r, "src/moved.txt", "ok.txt"), Err(FsErrorCode::Exists));
    // A case-only rename.
    c.ws.rename(r, "src/moved.txt", "src/Moved.txt").unwrap();
    let names: Vec<String> = std::fs::read_dir(c.proj.join("src"))
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into())
        .collect();
    assert!(names.contains(&"Moved.txt".to_string()), "{names:?}");
    // A folder moves with its contents, but never into itself.
    c.ws.rename(r, "new", "src/new").unwrap();
    assert!(c.proj.join("src").join("new").is_dir());
    assert_eq!(c.ws.rename(r, "src", "src/new/src"), Err(FsErrorCode::Invalid));
    // Duplicate.
    c.ws.copy(r, "ok.txt", "ok copy.txt").unwrap();
    assert_eq!(std::fs::read_to_string(c.proj.join("ok copy.txt")).unwrap(), "hello\n");
    assert_eq!(c.ws.copy(r, "ok.txt", "ok copy.txt"), Err(FsErrorCode::Exists));
    assert_eq!(c.ws.copy(r, "src", "src2"), Err(FsErrorCode::Invalid));
    assert_eq!(c.ws.rename(r, "missing.txt", "x.txt"), Err(FsErrorCode::NotFound));
    // The root itself is never renamed, removed or written.
    assert_eq!(c.ws.trash(r, &[String::new()], 0), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.rename(r, "", "x"), Err(FsErrorCode::Denied));
}

#[test]
fn links_refuse_writes_out_of_the_root_inside_it_and_into_a_sibling_root() {
    let c = corpus();
    let r = &c.root.id;
    mklink_j(&c.proj.join("jout"), &c.outside);
    assert_eq!(c.ws.write_text(r, "jout/secret.txt", "x", &utf8(), None, false), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.create(r, "jout/new.txt", false), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.rename(r, "ok.txt", "jout/ok.txt"), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.copy(r, "ok.txt", "jout/copy.txt"), Err(FsErrorCode::Denied));
    assert_eq!(c.ws.trash(r, &["jout/secret.txt".into()], 0), Err(FsErrorCode::Denied));
    // The link itself is not deleted from here either.
    assert_eq!(c.ws.trash(r, &["jout".into()], 0), Err(FsErrorCode::Denied));
    assert!(c.proj.join("jout").exists());
    assert_eq!(std::fs::read_to_string(c.outside.join("secret.txt")).unwrap(), SECRET);
    assert!(!c.outside.join("new.txt").exists() && !c.outside.join("ok.txt").exists());
    // A junction inside the root: reads pass it, writes never do.
    mklink_j(&c.proj.join("jin"), &c.proj.join("src"));
    assert_eq!(c.ws.read_text(r, "jin/main.rs", None).unwrap().text, "fn main() {}\n");
    assert_eq!(c.ws.access(r, "jin/main.rs"), Ok(FileAccess::Linked));
    let f = read(&c.ws, r, "jin/main.rs");
    assert_eq!(save(&c.ws, r, "jin/main.rs", "fn x() {}\n", &f), Err(FsErrorCode::Denied));
    assert_eq!(std::fs::read_to_string(c.proj.join("src").join("main.rs")).unwrap(), "fn main() {}\n");
    // A symbolic link file, where the account may create one.
    if symlink_file(&c.proj.join("ok.txt"), &c.proj.join("sin.txt")).is_ok() {
        assert_eq!(c.ws.access(r, "sin.txt"), Ok(FileAccess::Linked));
        let s = read(&c.ws, r, "sin.txt");
        assert_eq!(save(&c.ws, r, "sin.txt", "x", &s), Err(FsErrorCode::Denied));
    }
    // A move into another root of the scope, through a junction: refused.
    let sibling =
        c.ws.add_root(RootSpec {
            kind: RootKind::AddedDir,
            path: c.outside.clone(),
            scope: c.scope.clone(),
            read_only: false,
        })
        .unwrap();
    mklink_j(&c.proj.join("jsib"), &c.outside);
    assert_eq!(c.ws.rename(r, "ok.txt", "jsib/ok.txt"), Err(FsErrorCode::Denied));
    assert!(c.proj.join("ok.txt").exists());
    // The sibling root itself is writable on its own.
    c.ws.create(&sibling.id, "own.txt", false).unwrap();
}

/// Registers `<base>/parent/proj` as a root, then replaces `victim` (the root or its
/// parent) with a mount point whose target is a share (on Unix, a symbolic link to where the
/// folder went).
fn replaced(victim_is_parent: bool) -> (tempfile::TempDir, Workspace, RootId) {
    let tmp = tempfile::tempdir().unwrap();
    #[cfg(unix)]
    let base = std::fs::canonicalize(tmp.path()).unwrap();
    #[cfg(windows)]
    let base = tmp.path().to_path_buf();
    let parent = base.join("parent");
    let proj = parent.join("proj");
    write(&proj.join("a.txt"), "hello\n");
    std::fs::create_dir_all(proj.join("dir")).unwrap();
    let ws = Workspace::new(&spec(&base));
    let root = ws
        .add_root(RootSpec { kind: RootKind::Project, path: proj.clone(), scope: "s".into(), read_only: false })
        .unwrap();
    let victim = if victim_is_parent { parent } else { proj };
    std::fs::rename(&victim, victim.with_extension("old")).unwrap();
    #[cfg(windows)]
    raw_junction(&victim, SHARE).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(victim.with_extension("old"), &victim).unwrap();
    (tmp, ws, root.id)
}

/// On Unix the reads refuse it too: no link is followed on the root's own path.
#[cfg(unix)]
#[test]
fn a_root_replaced_by_a_link_is_refused_for_reads_too() {
    for parent in [false, true] {
        let (_tmp, ws, r) = replaced(parent);
        assert_eq!(ws.read_text(&r, "a.txt", None).err(), Some(FsErrorCode::Denied), "{parent}");
        assert_eq!(ws.list(&r, "").err(), Some(FsErrorCode::Denied), "{parent}");
    }
}

#[test]
fn a_root_replaced_by_a_link_to_a_share_is_refused_before_anything_follows_it() {
    for parent in [false, true] {
        let (_tmp, ws, r) = replaced(parent);
        let enc = utf8();
        let v = FileVersion { size: 6, mtime_ms: 0, tag: String::new(), sha256: None };
        assert_eq!(ws.write_text(&r, "a.txt", "x", &enc, Some(&v), false), Err(FsErrorCode::Denied), "{parent}");
        assert_eq!(ws.write_text(&r, "b.txt", "x", &enc, None, false), Err(FsErrorCode::Denied), "{parent}");
        assert_eq!(ws.create(&r, "c.txt", false), Err(FsErrorCode::Denied), "{parent}");
        assert_eq!(ws.create(&r, "d", true), Err(FsErrorCode::Denied), "{parent}");
        assert_eq!(ws.rename(&r, "a.txt", "e.txt"), Err(FsErrorCode::Denied), "{parent}");
        assert_eq!(ws.copy(&r, "a.txt", "f.txt"), Err(FsErrorCode::Denied), "{parent}");
        assert_eq!(ws.trash(&r, &["a.txt".into()], 0), Err(FsErrorCode::Denied), "{parent}");
        assert_eq!(ws.access(&r, "a.txt"), Err(FsErrorCode::Denied), "{parent}");
        assert_eq!(ws.access(&r, "dir/a.txt"), Err(FsErrorCode::Denied), "{parent}");
    }
}

/// The current user's SID (`whoami /user`), for the Recycle Bin's folder.
#[cfg(windows)]
fn user_sid() -> Option<String> {
    let out = std::process::Command::new("whoami").args(["/user", "/fo", "csv", "/nh"]).output().ok()?;
    let line = String::from_utf8_lossy(&out.stdout).into_owned();
    line.trim().rsplit(',').next().map(|s| s.trim_matches('"').to_string()).filter(|s| s.starts_with("S-1-"))
}

#[test]
fn bytes_are_written_as_they_are_and_their_folders_made() {
    let c = corpus();
    let r = &c.root.id;
    let bytes = [0u8, 255, 13, 10, 7];
    c.ws.create_parents(r, "made/for/it.bin").unwrap();
    c.ws.create_parents(r, "made/for/another.bin").unwrap();
    let version = c.ws.write_bytes(r, "made/for/it.bin", &bytes, None, false).unwrap();
    assert_eq!(std::fs::read(c.proj.join("made").join("for").join("it.bin")).unwrap(), bytes);
    assert_eq!(c.ws.write_bytes(r, "made/for/it.bin", b"x", None, false), Err(FsErrorCode::Conflict));
    let next = c.ws.write_bytes(r, "made/for/it.bin", b"x", Some(&version), false).unwrap();
    assert_eq!(c.ws.write_bytes(r, "made/for/it.bin", b"y", Some(&version), false), Err(FsErrorCode::Conflict));
    assert_eq!(next.size, 1);
    // A file where a folder would be, a place that is protected, a way out.
    assert!(c.ws.create_parents(r, "made/for/it.bin/below/x").is_err());
    for rel in ["../out/x", ".mcp.json", ""] {
        assert!(c.ws.write_bytes(r, rel, b"x", None, false).is_err(), "{rel}");
    }
}

#[test]
fn a_folder_a_merge_emptied_is_removed_only_while_empty_and_only_inside_what_moved() {
    let c = corpus();
    let r = &c.root.id;
    // Nothing goes to the bin here.
    c.ws.use_bin(|_| panic!("the Recycle Bin was used"));
    std::fs::create_dir_all(c.proj.join("drop/inner/deep")).unwrap();
    write(&c.proj.join("drop/kept/still.txt"), "still\n");
    std::fs::create_dir_all(c.proj.join("other")).unwrap();
    let moved = ["drop".to_string()];
    let folders =
        ["drop".to_string(), "drop/inner".to_string(), "drop/inner/deep".to_string(), "drop/kept".to_string()];
    // Deepest first: `deep`, then `inner` (empty once `deep` went); `kept` holds a file, so it and
    // `drop` stay.
    assert_eq!(c.ws.remove_emptied(r, &moved, &folders), Ok(2));
    assert!(!c.proj.join("drop/inner").exists());
    assert_eq!(std::fs::read_to_string(c.proj.join("drop/kept/still.txt")).unwrap(), "still\n");
    // Outside what moved, or the root itself: refused, nothing removed.
    assert_eq!(c.ws.remove_emptied(r, &moved, &["other".to_string()]), Err(FsErrorCode::Invalid));
    assert_eq!(c.ws.remove_emptied(r, &[String::new()], &[String::new()]), Err(FsErrorCode::Invalid));
    assert_eq!(c.ws.remove_emptied(r, &["other".to_string()], &["other".to_string()]), Ok(1));
    assert!(!c.proj.join("other").exists());
    // A file is not a folder; a link is never removed.
    assert_eq!(c.ws.remove_emptied(r, &["ok.txt".to_string()], &["ok.txt".to_string()]), Err(FsErrorCode::Invalid));
    std::fs::create_dir_all(c.proj.join("target-dir")).unwrap();
    mklink_j(&c.proj.join("junction"), &c.proj.join("target-dir"));
    assert_eq!(c.ws.remove_emptied(r, &["junction".to_string()], &["junction".to_string()]), Err(FsErrorCode::Invalid));
    assert!(c.proj.join("junction").exists() && c.proj.join("target-dir").is_dir());
}

#[test]
fn a_bin_of_the_callers_takes_what_passed_every_check() {
    let c = corpus();
    let r = &c.root.id;
    let taken = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let seen = std::sync::Arc::clone(&taken);
    c.ws.use_bin(move |paths| {
        seen.lock().unwrap().extend(paths.iter().cloned());
        Ok(())
    });
    write(&c.proj.join("gone.txt"), "x");
    c.ws.trash(r, &["gone.txt".into()], 0).unwrap();
    assert_eq!(c.ws.trash(r, &[".mcp.json".into()], 0), Err(FsErrorCode::Denied));
    let taken = taken.lock().unwrap();
    assert!(taken.len() == 1 && taken[0].ends_with("gone.txt"), "{taken:?}");
}

#[cfg(windows)]
#[test]
fn delete_goes_to_the_recycle_bin() {
    let c = corpus();
    let r = &c.root.id;
    let marker = format!("monolith-trash-test-{}", std::process::id());
    write(&c.proj.join("trash-me.txt"), &marker);
    write(&c.proj.join("trash-dir").join("inner.txt"), "inner\n");
    match c.ws.trash(r, &["trash-me.txt".into(), "trash-dir".into()], 0) {
        Err(FsErrorCode::Unavailable) => {
            eprintln!("the temp volume has no Recycle Bin: skipped");
            return;
        }
        other => other.unwrap(),
    }
    assert!(!c.proj.join("trash-me.txt").exists() && !c.proj.join("trash-dir").exists());
    let Some(sid) = user_sid() else {
        eprintln!("no SID from whoami: the bin was not inspected");
        return;
    };
    let drive: String = c.proj.to_string_lossy().chars().take(2).collect();
    let bin = Path::new(&format!(r"{drive}\")).join("$Recycle.Bin").join(&sid);
    let mut found = false;
    for e in std::fs::read_dir(&bin).unwrap().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !name.starts_with("$R") || !e.path().is_file() {
            continue;
        }
        if std::fs::read_to_string(e.path()).is_ok_and(|s| s == marker) {
            found = true;
            let _ = std::fs::remove_file(e.path());
            let _ = std::fs::remove_file(bin.join(name.replacen("$R", "$I", 1)));
        }
    }
    // The folder went the same way; clear what the test put there.
    for e in std::fs::read_dir(&bin).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() && std::fs::read_to_string(p.join("inner.txt")).is_ok_and(|s| s == "inner\n") {
            let name = e.file_name().to_string_lossy().into_owned();
            let _ = std::fs::remove_dir_all(&p);
            let _ = std::fs::remove_file(bin.join(name.replacen("$R", "$I", 1)));
        }
    }
    assert!(found, "the file is in the Recycle Bin");
}

/// Delete puts the items in the Trash of the temp folder's volume, which a test cannot clean up
/// after itself (the Trash is private to the Finder). Run by hand with `--ignored` and `TMPDIR`
/// on a scratch volume (`hdiutil create -size 20m -fs APFS -volname t t.dmg`, `hdiutil attach`),
/// whose `.Trashes` then holds the two `monolith-trash-test` items, and detach it.
#[cfg(target_os = "macos")]
#[test]
#[ignore = "puts two items in the user's Trash"]
fn delete_goes_to_the_trash() {
    let c = corpus();
    let r = &c.root.id;
    let name = format!("monolith-trash-test-{}.txt", std::process::id());
    write(&c.proj.join(&name), "x");
    write(&c.proj.join("monolith-trash-test-dir").join("inner.txt"), "inner\n");
    c.ws.trash(r, &[name.clone(), "monolith-trash-test-dir".into()], 0).unwrap();
    assert!(!c.proj.join(&name).exists() && !c.proj.join("monolith-trash-test-dir").exists());
}

/// Linux has no Trash here yet: Delete is refused and nothing is deleted.
#[cfg(all(unix, not(target_os = "macos")))]
#[test]
fn delete_is_unavailable_without_a_trash() {
    let c = corpus();
    assert_eq!(c.ws.trash(&c.root.id, &["ok.txt".into()], 0), Err(FsErrorCode::Unavailable));
    assert!(c.proj.join("ok.txt").exists());
}
