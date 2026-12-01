//! The line index for large text (logs and huge text): one pass over the file,
//! counting line breaks with memchr and keeping the offset of every 1024th line, so a
//! viewer reads any line range with one seek and a short scan. Growing files (logs) are
//! indexed incrementally from where the last pass stopped.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};

use encoding_rs::{Encoding, UTF_8};

use crate::text::{self, Unit};

/// Lines between two checkpoints.
pub const STRIDE: u64 = 1024;
/// A line longer than this is cut when read.
pub const LINE_CAP: usize = 64 * 1024;
/// What one `read_lines` call returns at most.
pub const READ_CAP_BYTES: usize = 4 * 1024 * 1024;
pub const READ_CAP_LINES: u64 = 10_000;

const CHUNK: usize = 4 * 1024 * 1024;

/// An index of one file at one size.
#[derive(Clone, Debug)]
pub struct LineIndex {
    /// The file's volume serial and index: an incremental pass continues only on the same
    /// file.
    pub file: (u64, u64),
    /// Bytes indexed.
    pub len: u64,
    /// Line breaks seen.
    pub breaks: u64,
    pub longest: u64,
    /// The start offset of line `k * STRIDE`.
    pub checkpoints: Vec<u64>,
    /// Where the line after the last break starts.
    pub cur_start: u64,
    pub encoding: &'static Encoding,
    pub unit: Unit,
}

impl LineIndex {
    /// Lines, counting a last line without a break.
    pub fn lines(&self) -> u64 {
        self.breaks + u64::from(self.cur_start < self.len)
    }
}

/// Fills `buf` from `f` until it is full or the file ends; returns the bytes read.
fn fill(f: &mut File, buf: &mut [u8]) -> io::Result<usize> {
    let mut n = 0;
    while n < buf.len() {
        match f.read(&mut buf[n..]) {
            Ok(0) => break,
            Ok(k) => n += k,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
    Ok(n)
}

/// Indexes `f` (whose size is `size`), continuing `prior` when it indexed the same file
/// at a size up to `size`.
pub fn build(
    f: &mut File,
    file: (u64, u64),
    size: u64,
    prior: Option<&LineIndex>,
    tld: Option<&[u8]>,
) -> io::Result<LineIndex> {
    let mut ix = match prior {
        Some(p) if p.file == file && p.len <= size => p.clone(),
        _ => {
            let mut head = vec![0u8; 64 * 1024];
            f.seek(SeekFrom::Start(0))?;
            let n = fill(f, &mut head)?;
            head.truncate(n);
            let (encoding, bom) = match Encoding::for_bom(&head) {
                Some((enc, bom)) => (enc, bom as u64),
                None if valid_utf8_prefix(&head) => (UTF_8, 0),
                None if !text::looks_like_text(&head) => (UTF_8, 0),
                None => (text::guess(&head, tld), 0),
            };
            LineIndex {
                file,
                len: bom,
                breaks: 0,
                longest: 0,
                checkpoints: vec![bom],
                cur_start: bom,
                encoding,
                unit: text::unit_of(encoding),
            }
        }
    };
    f.seek(SeekFrom::Start(ix.len))?;
    let mut buf = vec![0u8; CHUNK];
    // UTF-16: a code unit split across reads is carried over.
    let mut carry: Option<u8> = None;
    loop {
        let start = usize::from(carry.is_some());
        if let Some(b) = carry.take() {
            buf[0] = b;
        }
        let n = fill(f, &mut buf[start..])? + start;
        if n == start {
            break;
        }
        // The file offset of buf[0] (a carried byte sits at `ix.len`).
        let base = ix.len;
        let mut usable = n;
        if ix.unit != Unit::Byte && n % 2 == 1 {
            usable = n - 1;
            carry = Some(buf[n - 1]);
        }
        scan(&mut ix, &buf[..usable], base);
        ix.len = base + usable as u64;
        if ix.len >= size && carry.is_none() {
            // Bytes appended while this pass ran wait for the next one.
            break;
        }
    }
    let tail = ix.len.saturating_sub(ix.cur_start);
    ix.longest = ix.longest.max(tail);
    Ok(ix)
}

/// True when `b` is UTF-8 except perhaps for a sequence cut at the end.
fn valid_utf8_prefix(b: &[u8]) -> bool {
    match std::str::from_utf8(b) {
        Ok(_) => true,
        Err(e) => e.error_len().is_none(),
    }
}

/// Counts the line breaks in `chunk` (at file offset `base`).
fn scan(ix: &mut LineIndex, chunk: &[u8], base: u64) {
    let on_break = |ix: &mut LineIndex, at: u64, width: u64| {
        ix.longest = ix.longest.max(at.saturating_sub(ix.cur_start));
        ix.breaks += 1;
        ix.cur_start = at + width;
        if ix.breaks.is_multiple_of(STRIDE) {
            ix.checkpoints.push(ix.cur_start);
        }
    };
    match ix.unit {
        Unit::Byte => {
            for pos in memchr::memchr_iter(b'\n', chunk) {
                on_break(ix, base + pos as u64, 1);
            }
        }
        Unit::Utf16Le | Unit::Utf16Be => {
            let le = ix.unit == Unit::Utf16Le;
            for pos in memchr::memchr_iter(b'\n', chunk) {
                let abs = base + pos as u64;
                // LE: 0x0A at an even offset, 0x00 after it; BE: 0x00 then 0x0A at an odd one.
                let (unit_at, other) = if le { (abs, pos + 1) } else { (abs.wrapping_sub(1), pos.wrapping_sub(1)) };
                if unit_at % 2 == 0 && chunk.get(other) == Some(&0) {
                    on_break(ix, unit_at, 2);
                }
            }
        }
    }
}

/// Reads `count` lines from line `start` (0-based), without their line breaks.
pub fn read_lines(f: &mut File, ix: &LineIndex, start: u64, count: u64) -> io::Result<Vec<String>> {
    let count = count.min(READ_CAP_LINES);
    if count == 0 || start >= ix.lines() {
        return Ok(Vec::new());
    }
    let cp = usize::try_from(start / STRIDE).unwrap_or(usize::MAX).min(ix.checkpoints.len().saturating_sub(1));
    let mut skip = start - cp as u64 * STRIDE;
    let offset = ix.checkpoints[cp];
    f.seek(SeekFrom::Start(offset))?;
    let width: usize = if ix.unit == Unit::Byte { 1 } else { 2 };
    let mut out = Vec::new();
    let mut total = 0usize;
    let mut line: Vec<u8> = Vec::new();
    let mut buf = vec![0u8; 1024 * 1024];
    let mut carry: Vec<u8> = Vec::new();
    'outer: loop {
        let pre = carry.len();
        buf[..pre].copy_from_slice(&carry);
        carry.clear();
        let n = fill(f, &mut buf[pre..])? + pre;
        if n == pre {
            break;
        }
        let usable = if width == 2 && n % 2 == 1 {
            carry.push(buf[n - 1]);
            n - 1
        } else {
            n
        };
        let mut i = 0;
        while i < usable {
            let brk = next_break(&buf[i..usable], ix.unit).map(|p| i + p);
            let end = brk.unwrap_or(usable);
            if skip == 0 {
                let room = LINE_CAP.saturating_sub(line.len());
                let take = (end - i).min(room);
                line.extend_from_slice(&buf[i..i + take]);
            }
            match brk {
                Some(b) => {
                    if skip > 0 {
                        skip -= 1;
                    } else {
                        total += line.len();
                        out.push(finish(&mut line, ix.encoding, ix.unit));
                        if out.len() as u64 >= count || total >= READ_CAP_BYTES {
                            break 'outer;
                        }
                    }
                    i = b + width;
                }
                None => i = usable,
            }
        }
    }
    if skip == 0 && !line.is_empty() && (out.len() as u64) < count {
        out.push(finish(&mut line, ix.encoding, ix.unit));
    }
    Ok(out)
}

fn next_break(b: &[u8], unit: Unit) -> Option<usize> {
    match unit {
        Unit::Byte => memchr::memchr(b'\n', b),
        Unit::Utf16Le => b.as_chunks::<2>().0.iter().position(|u| *u == [b'\n', 0]).map(|k| k * 2),
        Unit::Utf16Be => b.as_chunks::<2>().0.iter().position(|u| *u == [0, b'\n']).map(|k| k * 2),
    }
}

fn finish(line: &mut Vec<u8>, enc: &'static Encoding, unit: Unit) -> String {
    // A CR before the LF belongs to the line break.
    match unit {
        Unit::Byte if line.last() == Some(&b'\r') => {
            line.pop();
        }
        Unit::Utf16Le if line.ends_with(&[b'\r', 0]) => line.truncate(line.len() - 2),
        Unit::Utf16Be if line.ends_with(&[0, b'\r']) => line.truncate(line.len() - 2),
        _ => {}
    }
    let (s, _) = enc.decode_without_bom_handling(line);
    let s = s.into_owned();
    line.clear();
    s
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::io::Write;

    use super::*;

    fn file_with(bytes: &[u8]) -> (tempfile::TempDir, File) {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("f.log");
        std::fs::write(&p, bytes).unwrap();
        let f = File::open(&p).unwrap();
        (dir, f)
    }

    #[test]
    fn counts_and_reads_lines_across_checkpoints() {
        let mut s = String::new();
        for i in 0..5000 {
            s.push_str(&format!("line {i}\r\n"));
        }
        s.push_str("tail without break");
        let (_d, mut f) = file_with(s.as_bytes());
        let ix = build(&mut f, (1, 1), s.len() as u64, None, None).unwrap();
        assert_eq!(ix.lines(), 5001);
        assert_eq!(ix.checkpoints.len(), 1 + 5000 / STRIDE as usize);
        assert_eq!(read_lines(&mut f, &ix, 0, 2).unwrap(), ["line 0", "line 1"]);
        assert_eq!(read_lines(&mut f, &ix, 1023, 3).unwrap(), ["line 1023", "line 1024", "line 1025"]);
        assert_eq!(read_lines(&mut f, &ix, 4999, 5).unwrap(), ["line 4999", "tail without break"]);
        assert!(read_lines(&mut f, &ix, 6000, 5).unwrap().is_empty());
        assert_eq!(ix.longest, "tail without break".len() as u64);
    }

    #[test]
    fn grows_incrementally() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("g.log");
        std::fs::write(&p, "a\nb\npartial").unwrap();
        let mut f = File::open(&p).unwrap();
        let first = build(&mut f, (1, 7), 11, None, None).unwrap();
        assert_eq!(first.lines(), 3);
        let mut w = std::fs::OpenOptions::new().append(true).open(&p).unwrap();
        w.write_all(b" done\nc\n").unwrap();
        drop(w);
        let len = std::fs::metadata(&p).unwrap().len();
        let mut f = File::open(&p).unwrap();
        let next = build(&mut f, (1, 7), len, Some(&first), None).unwrap();
        assert_eq!(next.lines(), 4);
        assert_eq!(read_lines(&mut f, &next, 2, 10).unwrap(), ["partial done", "c"]);
        // Another file id starts over.
        let other = build(&mut f, (1, 8), len, Some(&first), None).unwrap();
        assert_eq!(other.lines(), 4);
    }

    #[test]
    fn utf16_and_legacy_encodings() {
        let text = "первая\r\nвторая\r\nтретья";
        let mut le = vec![0xFF, 0xFE];
        le.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
        let (_d, mut f) = file_with(&le);
        let ix = build(&mut f, (1, 2), le.len() as u64, None, None).unwrap();
        assert_eq!(ix.lines(), 3);
        assert_eq!(read_lines(&mut f, &ix, 0, 3).unwrap(), ["первая", "вторая", "третья"]);
        let mut be = vec![0xFE, 0xFF];
        be.extend(text.encode_utf16().flat_map(u16::to_be_bytes));
        let (_d2, mut f) = file_with(&be);
        let ix = build(&mut f, (1, 3), be.len() as u64, None, None).unwrap();
        assert_eq!(read_lines(&mut f, &ix, 1, 1).unwrap(), ["вторая"]);
        let (cp, _, _) = encoding_rs::WINDOWS_1251.encode("Съешь же ещё этих мягких французских булок\nда выпей чаю\n");
        let (_d3, mut f) = file_with(&cp);
        let ix = build(&mut f, (1, 4), cp.len() as u64, None, None).unwrap();
        assert_eq!(ix.encoding.name(), "windows-1251");
        assert_eq!(read_lines(&mut f, &ix, 1, 1).unwrap(), ["да выпей чаю"]);
    }

    #[test]
    fn long_lines_are_cut() {
        let mut s = "x".repeat(LINE_CAP + 10);
        s.push_str("\nshort\n");
        let (_d, mut f) = file_with(s.as_bytes());
        let ix = build(&mut f, (1, 5), s.len() as u64, None, None).unwrap();
        let lines = read_lines(&mut f, &ix, 0, 2).unwrap();
        assert_eq!(lines[0].len(), LINE_CAP);
        assert_eq!(lines[1], "short");
        assert_eq!(ix.longest, (LINE_CAP + 10) as u64);
    }
}
