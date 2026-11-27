//! Previews through the guard (W5-05): one file per family opens by its content, protected
//! files stay closed inside archives too, what a preview keeps goes with its tab or scope, and
//! hostile files are codes.

#![cfg(windows)]
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::io::{Cursor, Write};

use common::{Corpus, SECRET, corpus, mklink_j};
use monolith_core::preview::{DataFormat, DocumentFormat, EntryView, PreviewNoteCode};
use monolith_core::workspace::FsErrorCode;

fn put(c: &Corpus, name: &str, bytes: &[u8]) {
    std::fs::write(c.proj.join(name), bytes).unwrap();
}

fn zip(parts: &[(&str, &[u8])]) -> Vec<u8> {
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, body) in parts {
        z.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(body).unwrap();
    }
    z.finish().unwrap().into_inner()
}

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

fn docx() -> Vec<u8> {
    zip(&[
        (
            "word/document.xml",
            br#"<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p><w:p><w:r><w:drawing><a:blip r:embed="i"/><a:blip r:link="o"/></w:drawing></w:r></w:p></w:body></w:document>"#,
        ),
        (
            "word/_rels/document.xml.rels",
            br#"<Relationships><Relationship Id="i" Type="x/image" Target="media/a.png"/><Relationship Id="o" Type="x/image" Target="http://track.example/a.png" TargetMode="External"/></Relationships>"#,
        ),
        ("word/media/a.png", PNG),
    ])
}

fn xlsx() -> Vec<u8> {
    zip(&[
        (
            "_rels/.rels",
            br#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#,
        ),
        (
            "xl/workbook.xml",
            br#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="r1"/></sheets></workbook>"#,
        ),
        (
            "xl/_rels/workbook.xml.rels",
            br#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/s.xml"/></Relationships>"#,
        ),
        (
            "xl/worksheets/s.xml",
            br#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>=1+1</t></is></c><c r="B1"><v>2</v></c></row></sheetData></worksheet>"#,
        ),
    ])
}

fn sqlite() -> Vec<u8> {
    let mut db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE t(a, b); INSERT INTO t VALUES (1, 'x'), (2, NULL);").unwrap();
    db.serialize("main").unwrap().to_vec()
}

#[test]
fn one_of_each_family() {
    let c = corpus();
    let (ws, r) = (&c.ws, &c.root.id);
    // Tables, by content whatever the extension says.
    put(&c, "a.xlsx", &xlsx());
    put(&c, "a.unknown", &sqlite());
    let t = ws.preview_tables(r, "a.xlsx").unwrap();
    assert_eq!((t.format, t.tables[0].name.as_str()), (DataFormat::Xlsx, "S"));
    let p = ws.preview_table_page(r, "a.xlsx", 0, 0, 10).unwrap();
    assert_eq!(p.rows, [vec![Some("=1+1".to_string()), Some("2".to_string())]]);
    assert_eq!(ws.preview_tables(r, "a.unknown").unwrap().format, DataFormat::Sqlite);
    assert_eq!(ws.preview_table_page(r, "a.unknown", 0, 1, 10).unwrap().rows[0], [Some("2".to_string()), None]);
    // Documents and their parts.
    put(&c, "a.docx", &docx());
    let d = ws.preview_document(r, "a.docx").unwrap();
    assert_eq!(d.format, DocumentFormat::Docx);
    assert_eq!(d.notes.iter().map(|n| n.code).collect::<Vec<_>>(), [PreviewNoteCode::RemoteBlocked]);
    assert_eq!(ws.preview_part(r, "a.docx", "word/media/a.png").unwrap(), (PNG.to_vec(), "image/png"));
    for bad in ["word/document.xml", "http://track.example/a.png", "../../ok.txt", ""] {
        assert!(ws.preview_part(r, "a.docx", bad).is_err(), "{bad}");
    }
    // Archives, notebooks, fonts, trees, books.
    put(&c, "a.zip", &zip(&[("dir/readme.md", "# Привет\n".as_bytes()), ("p.png", PNG), ("b.bin", &[0, 1, 2, 0])]));
    let l = ws.preview_archive(r, "a.zip").unwrap();
    assert_eq!(l.entries.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(), ["dir/readme.md", "p.png", "b.bin"]);
    let (h, body) = ws.preview_archive_entry(r, "a.zip", 0).unwrap();
    assert_eq!((h.view, String::from_utf8(body).unwrap().as_str()), (EntryView::Text, "# Привет\n"));
    assert_eq!(ws.preview_archive_entry(r, "a.zip", 1).unwrap().0.mime, "image/png");
    assert_eq!(ws.preview_archive_entry(r, "a.zip", 2).unwrap().0.view, EntryView::Hex);
    put(&c, "a.ipynb", br#"{"nbformat":4,"cells":[{"cell_type":"markdown","source":"x"}]}"#);
    assert_eq!(ws.preview_notebook(r, "a.ipynb").unwrap().cells.len(), 1);
    put(&c, "a.yaml", b"a: [1]\n");
    assert_eq!(ws.preview_tree(r, "a.yaml").unwrap(), r#"{"a":[1]}"#);
    assert_eq!(ws.preview_tree(r, "ok.txt"), Err(FsErrorCode::Unsupported));
    let epub = zip(&[
        ("META-INF/container.xml", br#"<c><rootfile full-path="b.opf"/></c>"#),
        ("b.opf", br#"<p><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><spine><itemref idref="a"/></spine></p>"#),
        ("a.xhtml", b"<html><body><script>x</script><p>text</p></body></html>"),
    ]);
    put(&c, "a.epub", &epub);
    assert_eq!(ws.preview_epub(r, "a.epub").unwrap().chapters.len(), 1);
    let html = ws.preview_epub_chapter(r, "a.epub", 0).unwrap();
    assert!(html.contains("<p>text</p>") && !html.contains("script"), "{html}");
}

#[test]
fn protected_files_stay_closed() {
    let c = corpus();
    let (ws, r) = (&c.ws, &c.root.id);
    for path in [".credentials.json", "sub/.claude.json", "../outside/secret.txt", "CON", "ok.txt:stream"] {
        assert_eq!(ws.preview_notebook(r, path).err(), Some(FsErrorCode::Denied), "{path}");
        assert_eq!(ws.preview_archive(r, path).err(), Some(FsErrorCode::Denied), "{path}");
        assert_eq!(ws.preview_tables(r, path).err(), Some(FsErrorCode::Denied), "{path}");
        assert!(ws.office_source(r, path, 1 << 20).is_err(), "{path}");
    }
    // A junction out of the roots.
    std::fs::write(c.outside.join("a.zip"), zip(&[("x.txt", b"x")])).unwrap();
    mklink_j(&c.proj.join("link"), &c.outside);
    assert_eq!(ws.preview_archive(r, "link/a.zip").err(), Some(FsErrorCode::Denied));
    // Credential files inside an archive are neither listed nor read.
    let names = ["a.txt", "home/.credentials.json", "x/.Claude.JSON.backup", ".oauth_refresh.lock"];
    let parts: Vec<(&str, &[u8])> = names.iter().map(|n| (*n, SECRET.as_bytes())).collect();
    put(&c, "backup.zip", &zip(&parts));
    let l = ws.preview_archive(r, "backup.zip").unwrap();
    assert_eq!(l.entries.iter().map(|e| (e.index, e.path.as_str())).collect::<Vec<_>>(), [(0, "a.txt")]);
    assert_eq!(l.total, 1);
    assert_eq!(ws.preview_archive_entry(r, "backup.zip", 0).unwrap().1, SECRET.as_bytes());
    for i in 1..4 {
        assert_eq!(ws.preview_archive_entry(r, "backup.zip", i).err(), Some(FsErrorCode::Denied));
    }
    assert_eq!(ws.preview_archive(r, "sub").err(), Some(FsErrorCode::Invalid));
}

#[test]
fn what_a_preview_keeps_goes_away() {
    let c = corpus();
    let (ws, r) = (&c.ws, &c.root.id);
    put(&c, "a.xlsx", &xlsx());
    put(&c, "a.db", &sqlite());
    ws.preview_table_page(r, "a.xlsx", 0, 0, 1).unwrap();
    ws.preview_tables(r, "a.db").unwrap();
    assert_eq!(ws.previews_held(), 3, "the workbook, its sheet and the database");
    ws.preview_release(r, "a.xlsx");
    assert_eq!(ws.previews_held(), 1);
    // The file changed: the old version's copy is not used again.
    let mut db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE other(a);").unwrap();
    put(&c, "a.db", &db.serialize("main").unwrap());
    assert_eq!(ws.preview_tables(r, "a.db").unwrap().tables[0].name, "other");
    assert_eq!(ws.previews_held(), 1);
    // The database is only read: no journal appears beside it, and it can be deleted while
    // its preview is open.
    std::fs::remove_file(c.proj.join("a.db")).unwrap();
    let beside: Vec<String> = std::fs::read_dir(&c.proj)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with("a.db"))
        .collect();
    assert!(beside.is_empty(), "{beside:?}");
    ws.forget_scope(&c.scope);
    assert_eq!(ws.previews_held(), 0);
    assert!(ws.preview_tables(r, "a.xlsx").is_err());
}

#[test]
fn hostile_files_are_codes() {
    let c = corpus();
    let (ws, r) = (&c.ws, &c.root.id);
    for (name, body) in [
        ("a.xlsx", &b"not a zip"[..]),
        ("a.docx", b"PK\x05\x06"),
        ("a.ipynb", b"{"),
        ("a.ttf", b"nope"),
        ("a.epub", b""),
        ("a.db", b"SQLite format 3\0"),
        ("a.parquet", b"PAR1\0\0\0\0PAR1"),
    ] {
        put(&c, name, body);
    }
    assert_eq!(ws.preview_tables(r, "a.xlsx").err(), Some(FsErrorCode::Damaged));
    assert_eq!(ws.preview_tables(r, "a.db").err(), Some(FsErrorCode::Damaged));
    assert_eq!(ws.preview_tables(r, "a.parquet").err(), Some(FsErrorCode::Damaged));
    assert_eq!(ws.preview_document(r, "a.docx").err(), Some(FsErrorCode::Damaged));
    assert_eq!(ws.preview_notebook(r, "a.ipynb").err(), Some(FsErrorCode::Damaged));
    assert_eq!(ws.preview_font(r, "a.ttf").err(), Some(FsErrorCode::Damaged));
    assert_eq!(ws.preview_epub(r, "a.epub").err(), Some(FsErrorCode::Damaged));
    // Above a cap: said so before anything is read.
    let big = std::fs::File::create(c.proj.join("big.xlsx")).unwrap();
    big.set_len(monolith_preview::FILE_CAP + 1).unwrap();
    for e in [
        ws.preview_tables(r, "big.xlsx").err(),
        ws.preview_notebook(r, "big.xlsx").err(),
        ws.preview_font(r, "big.xlsx").err(),
    ] {
        assert_eq!(e, Some(FsErrorCode::TooLarge));
    }
    // A password-protected office file is a compound file.
    let mut ole = vec![0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    ole.resize(4096, 0);
    put(&c, "locked.docx", &ole);
    assert_eq!(ws.preview_document(r, "locked.docx").err(), Some(FsErrorCode::Encrypted));
}
