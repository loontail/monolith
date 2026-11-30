//! A seeded fuzz run over every reader through the public functions: real small files,
//! bytes flipped, spans copied, cut and repeated, lengths set to their extremes. Nothing may
//! panic out, hang, or take more than its caps. The seed is fixed, so a failure repeats;
//! `MONOLITH_FUZZ_ROUNDS` runs more.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::Cursor;
use std::time::{Duration, Instant};

use monolith_preview::parquet::Parquet;
use monolith_preview::sheet::Workbook;
use monolith_preview::sqlite::Database;
use monolith_preview::{archive, docx, epub, font, guarded, notebook, odf, picture, pptx, tree};

/// SplitMix64.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n.max(1) as u64) as usize
    }
}

fn mutate(base: &[u8], rng: &mut Rng) -> Vec<u8> {
    let mut b = base.to_vec();
    for _ in 0..=rng.below(4) {
        if b.is_empty() {
            break;
        }
        let at = rng.below(b.len());
        match rng.below(7) {
            0 => b[at] = rng.next() as u8,
            1 => b[at] ^= 1 << rng.below(8),
            2 => {
                let v = [0u32, 1, 0x7FFF_FFFF, 0x8000_0000, 0xFFFF_FFFF, 0x1000][rng.below(6)];
                for (i, x) in v.to_le_bytes().iter().enumerate() {
                    if let Some(p) = b.get_mut(at + i) {
                        *p = *x;
                    }
                }
            }
            3 => b.truncate(at),
            4 => {
                let end = (at + rng.below(64)).min(b.len());
                let span = b[at..end].to_vec();
                let to = rng.below(b.len());
                b.splice(to..to, span);
            }
            5 => {
                let end = (at + rng.below(64)).min(b.len());
                b.drain(at..end);
            }
            _ => {
                let v = rng.next() as u8;
                let end = (at + rng.below(16)).min(b.len());
                b[at..end].fill(v);
            }
        }
    }
    b
}

/// A sample: a file, or the parts of a package. A package's parts are mutated before they are
/// zipped (with the right checksums), so the damage reaches the parser behind the zip; the zip
/// itself is mutated too.
enum Sample {
    File(Vec<u8>),
    Parts(Vec<(&'static str, &'static str)>),
}

impl Sample {
    fn whole(&self) -> Vec<u8> {
        match self {
            Sample::File(b) => b.clone(),
            Sample::Parts(p) => stored(&p.iter().map(|(n, b)| (*n, b.as_bytes().to_vec())).collect::<Vec<_>>()),
        }
    }

    fn damaged(&self, rng: &mut Rng) -> Vec<u8> {
        match self {
            Sample::Parts(p) if rng.below(4) > 0 => {
                let hit = rng.below(p.len());
                let parts: Vec<(&str, Vec<u8>)> = p
                    .iter()
                    .enumerate()
                    .map(|(i, (n, b))| (*n, if i == hit { mutate(b.as_bytes(), rng) } else { b.as_bytes().to_vec() }))
                    .collect();
                stored(&parts)
            }
            _ => mutate(&self.whole(), rng),
        }
    }
}

fn crc(data: &[u8]) -> [u8; 4] {
    let mut c = flate2::Crc::new();
    c.update(data);
    c.sum().to_le_bytes()
}

/// A stored (not deflated) zip.
fn stored(parts: &[(&str, Vec<u8>)]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut dir = Vec::new();
    for (name, body) in parts {
        let at = out.len() as u32;
        let crc = crc(body);
        let sizes = [(body.len() as u32).to_le_bytes(), (body.len() as u32).to_le_bytes()].concat();
        out.extend_from_slice(b"PK\x03\x04\x14\0\0\x08\0\0\0\0\x21\x5A");
        out.extend_from_slice(&crc);
        out.extend_from_slice(&sizes);
        out.extend_from_slice(&(name.len() as u16).to_le_bytes());
        out.extend_from_slice(&[0, 0]);
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(body);
        dir.extend_from_slice(b"PK\x01\x02\x14\x03\x14\0\0\x08\0\0\0\0\x21\x5A");
        dir.extend_from_slice(&crc);
        dir.extend_from_slice(&sizes);
        dir.extend_from_slice(&(name.len() as u16).to_le_bytes());
        dir.extend_from_slice(&[0; 12]);
        dir.extend_from_slice(&at.to_le_bytes());
        dir.extend_from_slice(name.as_bytes());
    }
    let at = out.len() as u32;
    out.extend_from_slice(&dir);
    out.extend_from_slice(b"PK\x05\x06\0\0\0\0");
    out.extend_from_slice(&(parts.len() as u16).to_le_bytes());
    out.extend_from_slice(&(parts.len() as u16).to_le_bytes());
    out.extend_from_slice(&(dir.len() as u32).to_le_bytes());
    out.extend_from_slice(&at.to_le_bytes());
    out.extend_from_slice(&[0, 0]);
    out
}

fn samples() -> Vec<(&'static str, Sample)> {
    let docx = Sample::Parts(vec![
        (
            "word/document.xml",
            r#"<w:document><w:body><w:p><w:pPr><w:pStyle w:val="H"/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>text</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/><w:vMerge/></w:tcPr><w:p/></w:tc></w:tr></w:tbl><w:p><w:r><w:drawing><a:blip r:embed="i"/></w:drawing></w:r></w:p></w:body></w:document>"#,
        ),
        ("word/_rels/document.xml.rels", r#"<R><Relationship Id="i" Type="x/image" Target="media/a.png"/></R>"#),
        (
            "word/numbering.xml",
            r#"<n><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="1"><w:numFmt w:val="lowerRoman"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></n>"#,
        ),
    ]);
    let pptx = Sample::Parts(vec![
        ("ppt/presentation.xml", r#"<p><p:sldId r:id="a"/></p>"#),
        ("ppt/_rels/presentation.xml.rels", r#"<R><Relationship Id="a" Type="x/slide" Target="slides/s.xml"/></R>"#),
        (
            "ppt/slides/s.xml",
            r#"<p:sld><p:sp><p:ph type="title"/><a:p><a:r><a:t>t</a:t></a:r></a:p></p:sp><a:tbl><a:tr><a:tc gridSpan="3"><a:p/></a:tc></a:tr></a:tbl></p:sld>"#,
        ),
    ]);
    let odt = Sample::Parts(vec![(
        "content.xml",
        r#"<o><style:style style:name="B"><style:text-properties fo:font-weight="bold"/></style:style><text:h text:outline-level="1">h</text:h><text:list text:style-name="L"><text:list-item><text:p text:style-name="B">x<text:s text:c="9"/></text:p></text:list-item></text:list><table:table table:name="t"><table:table-row><table:table-cell table:number-columns-spanned="2"><text:p/></table:table-cell></table:table-row></table:table></o>"#,
    )]);
    let ods = Sample::Parts(vec![(
        "content.xml",
        r#"<office:spreadsheet><table:table table:name="S"><table:table-row table:number-rows-repeated="2"><table:table-cell table:number-columns-repeated="3" office:value-type="float" office:value="1"><text:p>1</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet>"#,
    )]);
    let xlsx = Sample::Parts(vec![
        (
            "_rels/.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#,
        ),
        (
            "xl/workbook.xml",
            r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="S" sheetId="1" r:id="r1"/></sheets></workbook>"#,
        ),
        (
            "xl/_rels/workbook.xml.rels",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/s.xml"/><Relationship Id="r2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>"#,
        ),
        ("xl/sharedStrings.xml", r#"<sst><si><t>a</t></si><si><r><t>b</t></r></si></sst>"#),
        ("xl/styles.xml", r#"<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>"#),
        (
            "xl/worksheets/s.xml",
            r#"<worksheet><dimension ref="A1:C9"/><sheetData><row r="1"><c r="A1" t="s"><v>1</v></c><c r="B1" s="1"><v>45352.5</v></c><c r="C1" t="inlineStr"><is><t>x</t></is></c></row></sheetData></worksheet>"#,
        ),
    ]);
    let epub = Sample::Parts(vec![
        ("META-INF/container.xml", r#"<c><rootfile full-path="b.opf"/></c>"#),
        (
            "b.opf",
            r#"<p><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="n" href="n.xhtml" properties="nav"/><spine><itemref idref="a"/></spine></p>"#,
        ),
        ("n.xhtml", r#"<nav epub:type="toc"><ol><li><a href="a.xhtml">One</a></li></ol></nav>"#),
        (
            "a.xhtml",
            r#"<html><head><style>p{}</style></head><body onload="x"><p style="a">t<br/></p><img src="a.png"/><script>x</script></body></html>"#,
        ),
    ]);
    let nb = br#"{"nbformat":4,"cells":[{"cell_type":"code","source":["a"],"outputs":[{"output_type":"display_data","data":{"text/html":"<b>","application/javascript":"x"}},{"output_type":"error","traceback":["\u001b[31mx"]}]}]}"#;
    let mut tar = vec![0u8; 512];
    tar[..5].copy_from_slice(b"a.txt");
    tar[100..108].copy_from_slice(b"0000644\0");
    tar[124..136].copy_from_slice(b"00000000005\0");
    tar[136..148].copy_from_slice(b"14000000000\0");
    tar[156] = b'0';
    tar[257..263].copy_from_slice(b"ustar\0");
    tar[148..156].copy_from_slice(b"        ");
    let sum: u32 = tar.iter().map(|b| u32::from(*b)).sum();
    tar[148..156].copy_from_slice(format!("{sum:06o}\0 ").as_bytes());
    tar.extend_from_slice(b"hello");
    tar.resize(2048, 0);
    // A 7z: one solid block of two files, a folder, and a file of its own.
    let seven = {
        use sevenz_rust2::{ArchiveEntry, ArchiveWriter, SourceReader};
        let mut w = ArchiveWriter::new(Cursor::new(Vec::new())).unwrap();
        w.push_archive_entry::<&[u8]>(ArchiveEntry::new_directory("src"), None).unwrap();
        w.push_archive_entries(
            vec![ArchiveEntry::new_file("src/a.txt"), ArchiveEntry::new_file("src/b.txt")],
            vec![SourceReader::new(&b"hello hello hello"[..]), SourceReader::new(&b"bye"[..])],
        )
        .unwrap();
        w.push_archive_entry(ArchiveEntry::new_file("c.txt"), Some(&b"more text"[..])).unwrap();
        w.finish().unwrap().into_inner()
    };
    let mut db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch(
        "CREATE TABLE t(a,b); INSERT INTO t VALUES(1,'x'),(2,zeroblob(900)); CREATE VIEW v AS SELECT a FROM t;",
    )
    .unwrap();
    let tga = {
        let mut b = vec![0u8; 18];
        b[2] = 10;
        b[12] = 4;
        b[14] = 4;
        b[16] = 24;
        b.extend_from_slice(&[0x8F, 1, 2, 3]);
        b
    };
    vec![
        ("docx", docx),
        ("pptx", pptx),
        ("odt", odt),
        ("ods", ods),
        ("xlsx", xlsx),
        ("epub", epub),
        ("ipynb", Sample::File(nb.to_vec())),
        ("tar", Sample::File(tar)),
        ("7z", Sample::File(seven)),
        ("sqlite", Sample::File(db.serialize("main").unwrap().to_vec())),
        ("tga", Sample::File(tga)),
        ("parquet", Sample::File(include_bytes!("fixtures/sample.snappy.parquet").to_vec())),
        ("parquet", Sample::File(include_bytes!("fixtures/sample.zstd-v2.parquet").to_vec())),
        ("yaml", Sample::File(b"a: &x [1, {b: *x}]\nc: |\n  text\n".to_vec())),
        ("toml", Sample::File(b"a = 1\n[b.c]\nd = [1, {e = 2020-01-01}]\n".to_vec())),
        ("xml", Sample::File(br#"<a b="1"><c>x</c><c/>&amp;</a>"#.to_vec())),
        (
            "psd",
            Sample::File(
                b"8BPS\0\x01\0\0\0\0\0\0\0\x03\0\0\0\x01\0\0\0\x02\0\x08\0\x03\0\0\0\0\0\0\0\0\0\0\0\0\0\0abcdef"
                    .to_vec(),
            ),
        ),
    ]
}

/// Every reader that could be pointed at a file of this name; whether its own reader took it.
fn run(kind: &str, b: &[u8]) -> bool {
    let took = match kind {
        "docx" => docx::read(b.to_vec()).is_ok(),
        "pptx" => pptx::read(b.to_vec()).is_ok(),
        "odt" => odf::read(b.to_vec()).is_ok(),
        "ods" | "xlsx" => Workbook::open(b.to_vec()).is_ok_and(|w| {
            let n = w.tables().tables.len().min(2);
            n > 0 && (0..n).all(|i| w.sheet(i).map(|s| s.page(0, 20)).is_ok())
        }),
        "epub" => epub::Book::open(b.to_vec()).is_ok_and(|book| book.chapter(0).is_ok()),
        "ipynb" => notebook::read(b).is_ok(),
        "sqlite" => guarded(|| {
            let db = Database::open(&mut &b[..], b.len() as u64)?;
            for i in 0..db.tables().tables.len().min(3) {
                db.page(i, 0, 20)?;
            }
            Ok(())
        })
        .is_ok(),
        "tga" | "psd" => picture::to_png(&format!("a.{kind}"), b, 64).is_ok(),
        "parquet" => guarded(|| {
            let mut c = Cursor::new(b);
            let p = Parquet::open(&mut c)?;
            p.page(&mut c, 0, 3).map(|_| ())
        })
        .is_ok(),
        "yaml" => tree::to_json(tree::TreeFormat::Yaml, &String::from_utf8_lossy(b)).is_ok(),
        "toml" => tree::to_json(tree::TreeFormat::Toml, &String::from_utf8_lossy(b)).is_ok(),
        "xml" => tree::to_json(tree::TreeFormat::Xml, &String::from_utf8_lossy(b)).is_ok(),
        "tar" => archive::list(&mut Cursor::new(b), "x", None).is_ok(),
        // Its header and every entry are checked against their CRCs: damage in the packed bytes
        // still lists, and the entries it reaches fail to read.
        "7z" => guarded(|| {
            let l = archive::list(&mut Cursor::new(b), "a.7z", None)?;
            for e in l.entries.iter().filter(|e| !e.is_dir) {
                let _ = archive::read(&mut Cursor::new(b), "a.7z", e.index, 4096, None, &|_| true);
            }
            Ok(())
        })
        .is_ok(),
        _ => false,
    };
    // Anything may be asked for as an archive or a font.
    let _ = guarded(|| {
        let l = archive::list(&mut Cursor::new(b), "x", None)?;
        for e in l.entries.iter().take(3) {
            let _ = archive::read(&mut Cursor::new(b), "x", e.index, 4096, None, &|_| true);
        }
        Ok(())
    });
    let _ = font::read(b);
    took
}

#[test]
fn mutated_files_never_panic_out_or_hang() {
    let rounds: usize = std::env::var("MONOLITH_FUZZ_ROUNDS").ok().and_then(|v| v.parse().ok()).unwrap_or(150);
    // A reader's panic is caught and counted as damage: its message is not a test failure.
    std::panic::set_hook(Box::new(|info| {
        if !monolith_preview::reading() {
            eprintln!("{info}");
        }
    }));
    let mut rng = Rng(0x0DA2_DA25);
    let mut slowest = (Duration::ZERO, "");
    for (kind, base) in samples() {
        assert!(run(kind, &base.whole()), "{kind}: the sample itself is read");
        let mut taken = 0;
        for _ in 0..rounds {
            let b = base.damaged(&mut rng);
            let t0 = Instant::now();
            taken += usize::from(run(kind, &b));
            let took = t0.elapsed();
            if took > slowest.0 {
                slowest = (took, kind);
            }
        }
        // Some damage is survived and some is not: both paths ran.
        assert!(taken > 0 && taken < rounds, "{kind}: {taken} of {rounds}");
        eprintln!("{kind}: {taken} of {rounds} damaged files were read");
    }
    let _ = std::panic::take_hook();
    assert!(slowest.0 < Duration::from_secs(10), "{slowest:?}");
}
