//! CSV and TSV paging (ide §6): one pass that sniffs the delimiter and a header and keeps
//! the byte offset of every 1024th record, then pages by seeking. Cells are decoded in the
//! file's encoding; UTF-16 files are transcoded in memory first (up to 64 MiB).

use std::fs::File;
use std::io::{BufReader, Cursor, Read, Seek, SeekFrom};
use std::sync::Arc;

use encoding_rs::{Encoding, UTF_8};
use monolith_core::workspace::FsErrorCode;

use crate::text::{self, Unit};

pub const STRIDE: u64 = 1024;
/// Rows per page, columns per row and characters per cell.
pub const PAGE_CAP: u64 = 1000;
pub const COLUMN_CAP: usize = 512;
pub const CELL_CAP: usize = 4096;
/// Files above this are not paged.
pub const FILE_CAP: u64 = 2 << 30;
const MEMORY_CAP: u64 = 64 << 20;

#[derive(Clone, Debug)]
enum Source {
    /// Records start at `bom` in the file.
    File { bom: u64 },
    /// UTF-16 transcoded to UTF-8.
    Memory(Arc<Vec<u8>>),
}

/// The index of one file at one version.
#[derive(Clone, Debug)]
pub struct TableIndex {
    pub file: (u32, u64),
    pub tag: String,
    pub delimiter: u8,
    pub header: Option<Vec<String>>,
    /// Data rows (records after the header).
    pub rows: u64,
    pub encoding: &'static Encoding,
    /// Offsets (relative to the source start) of record `k * STRIDE`.
    checkpoints: Vec<u64>,
    source: Source,
}

fn csv_error(e: &csv::Error) -> FsErrorCode {
    match e.kind() {
        csv::ErrorKind::Io(io) => crate::guard::io_code(io),
        _ => FsErrorCode::Invalid,
    }
}

fn reader<R: Read>(r: R, delimiter: u8) -> csv::Reader<R> {
    csv::ReaderBuilder::new().delimiter(delimiter).has_headers(false).flexible(true).from_reader(r)
}

/// The delimiter that splits the sample's lines most consistently.
pub fn sniff_delimiter(sample: &[u8]) -> u8 {
    let lines: Vec<&[u8]> = sample.split(|b| *b == b'\n').take(50).filter(|l| !l.is_empty()).collect();
    let mut best = (0usize, 0usize, b',');
    for d in [b',', b';', b'\t', b'|'] {
        let counts: Vec<usize> = lines
            .iter()
            .map(|l| {
                let mut quoted = false;
                l.iter()
                    .filter(|b| {
                        if **b == b'"' {
                            quoted = !quoted;
                        }
                        !quoted && **b == d
                    })
                    .count()
            })
            .collect();
        let Some(&first) = counts.first() else { continue };
        if first == 0 {
            continue;
        }
        let consistent = counts.iter().filter(|c| **c == first).count();
        if consistent > best.0 || (consistent == best.0 && first > best.1) {
            best = (consistent, first, d);
        }
    }
    best.2
}

fn is_numeric(s: &str) -> bool {
    let t = s.trim();
    !t.is_empty() && t.replace([',', '_', ' '], "").parse::<f64>().is_ok()
}

/// The first record is a header: every cell is text, and the next record has a number or
/// the header's cells are all different.
fn looks_like_header(first: &[String], second: Option<&[String]>) -> bool {
    let Some(second) = second else { return false };
    if first.is_empty() || first.iter().any(|c| c.trim().is_empty() || is_numeric(c)) {
        return false;
    }
    let distinct = {
        let mut seen: Vec<&str> = first.iter().map(String::as_str).collect();
        seen.sort_unstable();
        seen.dedup();
        seen.len() == first.len()
    };
    second.iter().any(|c| is_numeric(c)) || distinct
}

fn decode_cell(raw: &[u8], enc: &'static Encoding, truncated: &mut bool) -> String {
    let s = if enc == UTF_8 { String::from_utf8_lossy(raw) } else { enc.decode_without_bom_handling(raw).0 };
    if s.chars().count() > CELL_CAP {
        *truncated = true;
        s.chars().take(CELL_CAP).collect()
    } else {
        s.into_owned()
    }
}

fn decode_record(rec: &csv::ByteRecord, enc: &'static Encoding, truncated: &mut bool) -> Vec<String> {
    if rec.len() > COLUMN_CAP {
        *truncated = true;
    }
    rec.iter().take(COLUMN_CAP).map(|c| decode_cell(c, enc, truncated)).collect()
}

/// Indexes a table file. `ext` picks tab for `.tsv` and `.tab`.
pub fn build(
    f: &mut File,
    file: (u32, u64),
    size: u64,
    tag: String,
    ext: Option<&str>,
    tld: Option<&[u8]>,
) -> Result<TableIndex, FsErrorCode> {
    if size > FILE_CAP {
        return Err(FsErrorCode::TooLarge);
    }
    let mut head = vec![0u8; 64 * 1024];
    f.seek(SeekFrom::Start(0)).map_err(|e| crate::guard::io_code(&e))?;
    let n = f.read(&mut head).map_err(|e| crate::guard::io_code(&e))?;
    head.truncate(n);
    let (encoding, _source, bom) = text::detect_head(&head, tld)?;
    let source = if text::unit_of(encoding) == Unit::Byte {
        Source::File { bom: bom as u64 }
    } else {
        if size > MEMORY_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        let mut all = Vec::new();
        f.seek(SeekFrom::Start(0)).map_err(|e| crate::guard::io_code(&e))?;
        f.read_to_end(&mut all).map_err(|e| crate::guard::io_code(&e))?;
        let (s, _) = encoding.decode_without_bom_handling(&all[bom..]);
        Source::Memory(Arc::new(s.into_owned().into_bytes()))
    };
    let sample: Vec<u8> = match &source {
        Source::File { bom } => head[(*bom as usize).min(head.len())..].to_vec(),
        Source::Memory(m) => m[..m.len().min(64 * 1024)].to_vec(),
    };
    let delimiter = match ext {
        Some("tsv" | "tab") => b'\t',
        _ => sniff_delimiter(&sample),
    };
    let cell_encoding = if matches!(source, Source::Memory(_)) { UTF_8 } else { encoding };
    let scanned = match &source {
        Source::File { bom } => {
            f.seek(SeekFrom::Start(*bom)).map_err(|e| crate::guard::io_code(&e))?;
            scan_records(&mut reader(BufReader::with_capacity(1 << 20, &mut *f), delimiter), cell_encoding)?
        }
        Source::Memory(m) => scan_records(&mut reader(Cursor::new(m.as_slice()), delimiter), cell_encoding)?,
    };
    let header = scanned.first.filter(|f| looks_like_header(f, scanned.second.as_deref()));
    let rows = scanned.records - u64::from(header.is_some());
    Ok(TableIndex {
        file,
        tag,
        delimiter,
        header,
        rows,
        encoding: cell_encoding,
        checkpoints: scanned.checkpoints,
        source,
    })
}

struct Scanned {
    checkpoints: Vec<u64>,
    records: u64,
    first: Option<Vec<String>>,
    second: Option<Vec<String>>,
}

fn scan_records<R: Read>(r: &mut csv::Reader<R>, enc: &'static Encoding) -> Result<Scanned, FsErrorCode> {
    let mut out = Scanned { checkpoints: Vec::new(), records: 0, first: None, second: None };
    let mut rec = csv::ByteRecord::new();
    loop {
        let pos = r.position().byte();
        if !r.read_byte_record(&mut rec).map_err(|e| csv_error(&e))? {
            return Ok(out);
        }
        if out.records.is_multiple_of(STRIDE) {
            out.checkpoints.push(pos);
        }
        let mut cut = false;
        match out.records {
            0 => out.first = Some(decode_record(&rec, enc, &mut cut)),
            1 => out.second = Some(decode_record(&rec, enc, &mut cut)),
            _ => {}
        }
        out.records += 1;
    }
}

fn take_rows<R: Read>(
    r: &mut csv::Reader<R>,
    mut skip: u64,
    count: u64,
    enc: &'static Encoding,
) -> Result<(Vec<Vec<String>>, bool), FsErrorCode> {
    let mut truncated = false;
    let mut out = Vec::new();
    let mut rec = csv::ByteRecord::new();
    while (out.len() as u64) < count && r.read_byte_record(&mut rec).map_err(|e| csv_error(&e))? {
        if skip > 0 {
            skip -= 1;
            continue;
        }
        out.push(decode_record(&rec, enc, &mut truncated));
    }
    Ok((out, truncated))
}

/// Rows `start .. start + count` (data rows, 0-based) of an indexed file.
pub fn page(f: &mut File, ix: &TableIndex, start: u64, count: u64) -> Result<(Vec<Vec<String>>, bool), FsErrorCode> {
    let count = count.min(PAGE_CAP);
    if count == 0 || start >= ix.rows {
        return Ok((Vec::new(), false));
    }
    let record = start + u64::from(ix.header.is_some());
    let cp = usize::try_from(record / STRIDE).unwrap_or(usize::MAX).min(ix.checkpoints.len().saturating_sub(1));
    let skip = record - cp as u64 * STRIDE;
    let offset = ix.checkpoints.get(cp).copied().unwrap_or(0);
    match &ix.source {
        Source::File { bom } => {
            f.seek(SeekFrom::Start(bom + offset)).map_err(|e| crate::guard::io_code(&e))?;
            take_rows(
                &mut reader(BufReader::with_capacity(256 * 1024, &mut *f), ix.delimiter),
                skip,
                count,
                ix.encoding,
            )
        }
        Source::Memory(m) => {
            let at = usize::try_from(offset).unwrap_or(m.len()).min(m.len());
            take_rows(&mut reader(Cursor::new(&m[at..]), ix.delimiter), skip, count, ix.encoding)
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn file_with(bytes: &[u8]) -> (tempfile::TempDir, File, u64) {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("t.csv");
        std::fs::write(&p, bytes).unwrap();
        (dir, File::open(&p).unwrap(), bytes.len() as u64)
    }

    #[test]
    fn pages_through_a_csv_with_a_header_and_quoted_newlines() {
        let mut s = String::from("id,name,note\n");
        for i in 0..3000 {
            s.push_str(&format!("{i},n{i},\"multi\nline, {i}\"\n"));
        }
        let (_d, mut f, len) = file_with(s.as_bytes());
        let ix = build(&mut f, (1, 1), len, "t".into(), Some("csv"), None).unwrap();
        assert_eq!(ix.delimiter, b',');
        assert_eq!(ix.header.as_deref(), Some(&["id".to_string(), "name".into(), "note".into()][..]));
        assert_eq!(ix.rows, 3000);
        let (rows, cut) = page(&mut f, &ix, 0, 2).unwrap();
        assert_eq!(rows[0], ["0", "n0", "multi\nline, 0"]);
        assert!(!cut);
        let (rows, _) = page(&mut f, &ix, 2047, 3).unwrap();
        assert_eq!(rows.iter().map(|r| r[0].as_str()).collect::<Vec<_>>(), ["2047", "2048", "2049"]);
        assert!(page(&mut f, &ix, 3000, 5).unwrap().0.is_empty());
    }

    #[test]
    fn semicolons_tabs_and_code_pages() {
        let (cp, _, _) = encoding_rs::WINDOWS_1251.encode("Имя;Город\nИван;Москва\nПётр;Тверь\n");
        let (_d, mut f, len) = file_with(&cp);
        let ix = build(&mut f, (1, 2), len, "t".into(), Some("csv"), None).unwrap();
        assert_eq!((ix.delimiter, ix.encoding.name()), (b';', "windows-1251"));
        assert!(ix.header.is_some());
        assert_eq!(page(&mut f, &ix, 1, 1).unwrap().0, [["Пётр", "Тверь"]]);
        let mut le = vec![0xFF, 0xFE];
        le.extend("a\tb\n1\t2\n".encode_utf16().flat_map(u16::to_le_bytes));
        let (_d2, mut f, len) = file_with(&le);
        let ix = build(&mut f, (1, 3), len, "t".into(), Some("txt"), None).unwrap();
        assert_eq!(ix.delimiter, b'\t');
        assert_eq!(page(&mut f, &ix, 0, 5).unwrap().0, [["1", "2"]]);
    }

    #[test]
    fn numbers_only_have_no_header_and_wide_rows_are_cut() {
        let (_d, mut f, len) = file_with(b"1,2\n3,4\n");
        let ix = build(&mut f, (1, 4), len, "t".into(), None, None).unwrap();
        assert!(ix.header.is_none());
        assert_eq!(ix.rows, 2);
        let wide = (0..600).map(|i| i.to_string()).collect::<Vec<_>>().join(",") + "\n";
        let (_d2, mut f, len) = file_with(wide.as_bytes());
        let ix = build(&mut f, (1, 5), len, "t".into(), None, None).unwrap();
        let (rows, cut) = page(&mut f, &ix, 0, 1).unwrap();
        assert_eq!((rows[0].len(), cut), (COLUMN_CAP, true));
        assert_eq!(sniff_delimiter(b"a|b|c\n1|2|3\n"), b'|');
    }
}
