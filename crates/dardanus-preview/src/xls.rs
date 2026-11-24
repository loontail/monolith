//! Excel 97-2003 workbooks (BIFF8): sheet names and cached cell values. Written here, beside
//! calamine for the newer formats, because calamine reads every sheet of an XLS at once into
//! dense grids: a kilobyte that claims 65536 x 65536 cells, or one long string referenced by
//! many cells, would end the process. Here cells stay sparse, a shared string is stored once,
//! and one sheet is read at a time.

use dardanus_core::workspace::FsErrorCode;

use crate::cfb::Cfb;
use crate::sheet::{SheetBuilder, SheetMeta, SheetMeta as Meta};
use crate::text;
use crate::{Result, f64_le, u16_le, u32_le};

const SHEETS: usize = 512;
const STRINGS: usize = 2_000_000;

pub struct Book {
    stream: Vec<u8>,
    sheets: Vec<(Meta, usize)>,
    strings: Vec<(u32, u32)>,
    text: String,
    /// Per XF record: how a number shows.
    styles: Vec<Style>,
    is_1904: bool,
    pub macros: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Style {
    Plain,
    Date,
    Duration,
}

/// How a number format shows a number, from its code: a date or time when it uses date
/// letters outside quotes and brackets.
pub fn style_of(code: &str) -> Style {
    let mut chars = code.chars().peekable();
    let mut date = false;
    while let Some(c) = chars.next() {
        match c {
            '"' => {
                for q in chars.by_ref() {
                    if q == '"' {
                        break;
                    }
                }
            }
            '\\' | '_' | '*' => {
                chars.next();
            }
            '[' => {
                let mut inner = String::new();
                for q in chars.by_ref() {
                    if q == ']' {
                        break;
                    }
                    inner.push(q.to_ascii_lowercase());
                }
                if !inner.is_empty()
                    && (inner.chars().all(|c| c == 'h')
                        || inner.chars().all(|c| c == 'm')
                        || inner.chars().all(|c| c == 's'))
                {
                    return Style::Duration;
                }
            }
            // The first section says it.
            ';' => break,
            'y' | 'Y' | 'm' | 'M' | 'd' | 'D' | 'h' | 'H' | 's' | 'S' => date = true,
            'G' | 'g' | 'E' | 'e' | '0' | '#' | '?' if !date => return Style::Plain,
            _ => {}
        }
    }
    if date { Style::Date } else { Style::Plain }
}

/// The built-in number formats.
pub fn builtin_style(id: u16) -> Style {
    match id {
        14..=22 | 27..=36 | 45 | 47 | 50..=58 => Style::Date,
        46 => Style::Duration,
        _ => Style::Plain,
    }
}

/// One record, with its continuations.
struct Rec<'a> {
    kind: u16,
    data: &'a [u8],
    /// Offset of the next record.
    next: usize,
}

fn record(b: &[u8], at: usize) -> Option<Rec<'_>> {
    let kind = u16_le(b, at)?;
    let len = u16_le(b, at + 2)? as usize;
    Some(Rec { kind, data: b.get(at + 4..at + 4 + len)?, next: at + 4 + len })
}

impl Book {
    pub fn open(bytes: &[u8]) -> Result<Book> {
        let cfb = Cfb::open(bytes)?;
        let stream = match cfb.stream("Workbook") {
            Ok(s) => s,
            // Excel 5 and 95 kept it as "Book": not read here.
            Err(_) if cfb.has("Book") => return Err(FsErrorCode::Unsupported),
            // A password-protected OOXML file is wrapped in a compound file.
            Err(_) if cfb.has("EncryptedPackage") => return Err(FsErrorCode::Encrypted),
            Err(e) => return Err(if e == FsErrorCode::NotFound { FsErrorCode::Unsupported } else { e }),
        };
        let macros = cfb.has("_VBA_PROJECT_CUR");
        let mut book = Book {
            stream: Vec::new(),
            sheets: Vec::new(),
            strings: Vec::new(),
            text: String::new(),
            styles: Vec::new(),
            is_1904: false,
            macros,
        };
        let mut formats: Vec<(u16, Style)> = Vec::new();
        let mut xfs: Vec<u16> = Vec::new();
        let mut at = 0;
        let mut first = true;
        while let Some(r) = record(&stream, at) {
            at = r.next;
            if first {
                // BOF of a BIFF8 stream.
                if r.kind != 0x0809 || u16_le(r.data, 0) != Some(0x0600) {
                    return Err(FsErrorCode::Unsupported);
                }
                first = false;
                continue;
            }
            match r.kind {
                // FilePass: encrypted.
                0x002F => return Err(FsErrorCode::Encrypted),
                0x0022 => book.is_1904 = u16_le(r.data, 0) == Some(1),
                // BoundSheet8
                0x0085 if book.sheets.len() < SHEETS => {
                    if let Some(s) = bound_sheet(r.data) {
                        book.sheets.push(s);
                    }
                }
                // Format
                0x041E if formats.len() < 10_000 => {
                    if let Some(id) = u16_le(r.data, 0) {
                        let mut s = String::new();
                        if unicode(r.data.get(2..).unwrap_or(&[]), &mut s).is_some() {
                            formats.push((id, style_of(&s)));
                        }
                    }
                }
                // XF
                0x00E0 if xfs.len() < 100_000 => xfs.push(u16_le(r.data, 2).unwrap_or(0)),
                // SST
                0x00FC => at = book.shared_strings(&stream, &r),
                // EOF
                0x000A => break,
                _ => {}
            }
        }
        if first {
            return Err(FsErrorCode::Damaged);
        }
        book.styles = xfs
            .iter()
            .map(|id| formats.iter().rev().find(|(f, _)| f == id).map_or_else(|| builtin_style(*id), |(_, s)| *s))
            .collect();
        book.stream = stream;
        Ok(book)
    }

    pub fn sheets(&self) -> Vec<SheetMeta> {
        self.sheets.iter().map(|(m, _)| m.clone()).collect()
    }

    /// Reads the shared strings; strings may run on over CONTINUE records. Returns the offset
    /// after them.
    fn shared_strings(&mut self, stream: &[u8], r: &Rec<'_>) -> usize {
        let mut segs: Vec<&[u8]> = vec![r.data.get(8..).unwrap_or(&[])];
        let mut at = r.next;
        while let Some(c) = record(stream, at) {
            if c.kind != 0x003C {
                break;
            }
            segs.push(c.data);
            at = c.next;
        }
        let mut s = Segments { segs, seg: 0, at: 0 };
        while self.strings.len() < STRINGS && self.text.len() < crate::sheet::TEXT_CAP {
            let start = self.text.len();
            if s.string(&mut self.text).is_none() {
                self.text.truncate(start);
                break;
            }
            self.strings.push((start as u32, (self.text.len() - start) as u32));
        }
        at
    }

    fn shared(&self, i: u32) -> Option<&str> {
        let (at, len) = *self.strings.get(i as usize)?;
        self.text.get(at as usize..(at + len) as usize)
    }

    fn number(&self, v: f64, xf: u16) -> (String, bool) {
        match self.styles.get(xf as usize) {
            Some(Style::Date) => match text::serial_date(v, self.is_1904) {
                Some(s) => (s, false),
                None => (text::number(v), true),
            },
            Some(Style::Duration) => (text::duration(v), false),
            _ => (text::number(v), true),
        }
    }

    /// Reads one sheet's cells.
    pub fn read(&self, index: usize, out: &mut SheetBuilder) -> Result<()> {
        let (_, pos) = self.sheets.get(index).ok_or(FsErrorCode::NotFound)?;
        let mut at = *pos;
        let mut depth = 0usize;
        let mut seen = false;
        // The cell a formula's string result belongs to.
        let mut formula: Option<(u32, u32)> = None;
        while let Some(r) = record(&self.stream, at) {
            at = r.next;
            let d = r.data;
            if !seen && r.kind != 0x0809 {
                return Err(FsErrorCode::Damaged);
            }
            match r.kind {
                0x0809 if seen => depth += 1,
                0x0809 => seen = true,
                0x000A if depth > 0 => depth -= 1,
                0x000A => break,
                // An embedded chart's records are not cells.
                _ if depth > 0 => {}
                _ => {
                    let (Some(row), Some(col)) = (u16_le(d, 0), u16_le(d, 2)) else { continue };
                    let (row, col) = (u32::from(row), u32::from(col));
                    let xf = u16_le(d, 4).unwrap_or(0);
                    match r.kind {
                        // NUMBER
                        0x0203 => {
                            if let Some(v) = f64_le(d, 6) {
                                let (s, n) = self.number(v, xf);
                                out.push(row, col, &s, n);
                            }
                        }
                        // RK
                        0x027E => {
                            if let Some(v) = u32_le(d, 6) {
                                let (s, n) = self.number(rk(v), xf);
                                out.push(row, col, &s, n);
                            }
                        }
                        // MULRK
                        0x00BD => {
                            for (i, c) in d.get(4..d.len().saturating_sub(2)).unwrap_or(&[]).chunks_exact(6).enumerate()
                            {
                                let xf = u16::from_le_bytes([c[0], c[1]]);
                                let (s, n) = self.number(rk(u32::from_le_bytes([c[2], c[3], c[4], c[5]])), xf);
                                out.push(row, col + i as u32, &s, n);
                            }
                        }
                        // LABELSST
                        0x00FD => {
                            if let Some(s) = u32_le(d, 6).and_then(|i| self.shared(i)) {
                                out.push(row, col, s, false);
                            }
                        }
                        // LABEL, RSTRING
                        0x0204 | 0x00D6 => {
                            let mut s = String::new();
                            if unicode(d.get(6..).unwrap_or(&[]), &mut s).is_some() {
                                out.push(row, col, &s, false);
                            }
                        }
                        // BOOLERR
                        0x0205 => {
                            if let (Some(v), Some(e)) = (d.get(6), d.get(7)) {
                                out.push(row, col, bool_err(*v, *e != 0), false);
                            }
                        }
                        // FORMULA: its cached result
                        0x0006 => {
                            formula = None;
                            let Some(v) = d.get(6..14) else { continue };
                            if v[6] == 0xFF && v[7] == 0xFF {
                                match v[0] {
                                    0 => formula = Some((row, col)),
                                    1 => out.push(row, col, bool_err(v[2], false), false),
                                    2 => out.push(row, col, bool_err(v[2], true), false),
                                    _ => {}
                                }
                            } else if let Some(v) = f64_le(v, 0) {
                                let (s, n) = self.number(v, xf);
                                out.push(row, col, &s, n);
                            }
                        }
                        // STRING: a formula's text result
                        0x0207 => {
                            if let Some((row, col)) = formula.take() {
                                let mut s = String::new();
                                let _ = unicode(d, &mut s);
                                out.push(row, col, &s, false);
                            }
                        }
                        _ => {}
                    }
                }
            }
            if out.full() {
                break;
            }
        }
        if seen { Ok(()) } else { Err(FsErrorCode::Damaged) }
    }
}

fn bound_sheet(d: &[u8]) -> Option<(Meta, usize)> {
    let pos = u32_le(d, 0)? as usize;
    let (state, kind) = (*d.get(4)? & 3, *d.get(5)?);
    // Worksheets only: macro sheets, charts and modules hold no grid to show.
    if kind != 0 {
        return None;
    }
    let n = *d.get(6)? as usize;
    let mut name = String::new();
    chars(d.get(8..)?, n, d.get(7)? & 1 != 0, &mut name)?;
    Some((Meta { name, hidden: state != 0 }, pos))
}

fn bool_err(v: u8, error: bool) -> &'static str {
    match (error, v) {
        (false, 0) => "FALSE",
        (false, _) => "TRUE",
        (true, 0x00) => "#NULL!",
        (true, 0x07) => "#DIV/0!",
        (true, 0x0F) => "#VALUE!",
        (true, 0x17) => "#REF!",
        (true, 0x1D) => "#NAME?",
        (true, 0x24) => "#NUM!",
        (true, _) => "#N/A",
    }
}

fn rk(v: u32) -> f64 {
    let n = if v & 2 != 0 { f64::from(v.cast_signed() >> 2) } else { f64::from_bits(u64::from(v & !3) << 32) };
    if v & 1 != 0 { n / 100.0 } else { n }
}

/// A character count and flags, then the characters, in one record. Returns the bytes used.
fn unicode(d: &[u8], out: &mut String) -> Option<usize> {
    let n = u16_le(d, 0)? as usize;
    let wide = d.get(2)? & 1 != 0;
    chars(d.get(3..)?, n, wide, out).map(|k| k + 3)
}

fn chars(d: &[u8], n: usize, wide: bool, out: &mut String) -> Option<usize> {
    if wide {
        let raw = d.get(..n * 2)?;
        out.extend(
            char::decode_utf16(raw.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])))
                .map(|c| c.unwrap_or('\u{fffd}')),
        );
        Some(n * 2)
    } else {
        out.extend(d.get(..n)?.iter().map(|b| char::from(*b)));
        Some(n)
    }
}

/// Shared strings over several records.
struct Segments<'a> {
    segs: Vec<&'a [u8]>,
    seg: usize,
    at: usize,
}

impl Segments<'_> {
    fn rest(&self) -> &[u8] {
        self.segs.get(self.seg).and_then(|s| s.get(self.at..)).unwrap_or(&[])
    }

    fn take(&mut self, n: usize) -> Option<Vec<u8>> {
        let mut out = Vec::with_capacity(n.min(8));
        while out.len() < n {
            if self.rest().is_empty() {
                if self.seg + 1 >= self.segs.len() {
                    return None;
                }
                self.seg += 1;
                self.at = 0;
                continue;
            }
            let k = self.rest().len().min(n - out.len());
            out.extend_from_slice(&self.segs[self.seg][self.at..self.at + k]);
            self.at += k;
        }
        Some(out)
    }

    fn skip(&mut self, mut n: usize) -> Option<()> {
        while n > 0 {
            if self.rest().is_empty() {
                if self.seg + 1 >= self.segs.len() {
                    return None;
                }
                self.seg += 1;
                self.at = 0;
                continue;
            }
            let k = self.rest().len().min(n);
            self.at += k;
            n -= k;
        }
        Some(())
    }

    /// One string: its characters may continue in the next record, which starts with a new
    /// flags byte.
    fn string(&mut self, out: &mut String) -> Option<()> {
        let h = self.take(3)?;
        let n = u16::from_le_bytes([h[0], h[1]]) as usize;
        let flags = h[2];
        let runs = if flags & 8 != 0 { u16_le(&self.take(2)?, 0)? as usize } else { 0 };
        let ext = if flags & 4 != 0 { u32_le(&self.take(4)?, 0)? as usize } else { 0 };
        let mut wide = flags & 1 != 0;
        let mut left = n;
        while left > 0 {
            if self.rest().is_empty() {
                if self.seg + 1 >= self.segs.len() {
                    return None;
                }
                self.seg += 1;
                self.at = 0;
                wide = self.take(1)?[0] & 1 != 0;
                continue;
            }
            let size = if wide { 2 } else { 1 };
            let k = (self.rest().len() / size).min(left);
            if k == 0 {
                return None;
            }
            let raw = &self.segs[self.seg][self.at..self.at + k * size];
            chars(raw, k, wide, out)?;
            self.at += k * size;
            left -= k;
        }
        self.skip(runs * 4)?;
        self.skip(ext)
    }
}

#[cfg(test)]
pub(crate) mod fixture {
    //! A small BIFF8 writer.

    pub fn rec(kind: u16, data: &[u8]) -> Vec<u8> {
        let mut out = kind.to_le_bytes().to_vec();
        out.extend_from_slice(&(data.len() as u16).to_le_bytes());
        out.extend_from_slice(data);
        out
    }

    pub fn bof(kind: u16) -> Vec<u8> {
        let mut d = 0x0600u16.to_le_bytes().to_vec();
        d.extend_from_slice(&kind.to_le_bytes());
        d.extend_from_slice(&[0; 12]);
        rec(0x0809, &d)
    }

    pub fn cell(row: u16, col: u16, xf: u16, rest: &[u8]) -> Vec<u8> {
        [&row.to_le_bytes()[..], &col.to_le_bytes(), &xf.to_le_bytes(), rest].concat()
    }

    /// A workbook stream: globals (with the given extra records), then each sheet's records.
    pub fn workbook(globals: &[Vec<u8>], sheets: &[(&str, u8, Vec<Vec<u8>>)]) -> Vec<u8> {
        let mut head = bof(5);
        for g in globals {
            head.extend_from_slice(g);
        }
        let bounds: usize = sheets.iter().map(|(n, _, _)| 4 + 8 + n.len()).sum();
        let mut pos = head.len() + bounds + 4;
        let mut body = Vec::new();
        for (name, state, records) in sheets {
            let mut d = (pos as u32).to_le_bytes().to_vec();
            d.extend_from_slice(&[*state, 0, name.len() as u8, 0]);
            d.extend_from_slice(name.as_bytes());
            head.extend_from_slice(&rec(0x0085, &d));
            let mut s = bof(0x10);
            for r in records {
                s.extend_from_slice(r);
            }
            s.extend_from_slice(&rec(0x000A, &[]));
            pos += s.len();
            body.extend_from_slice(&s);
        }
        head.extend_from_slice(&rec(0x000A, &[]));
        head.extend_from_slice(&body);
        head
    }

    pub fn sst(strings: &[&str]) -> Vec<u8> {
        let mut d = Vec::new();
        d.extend_from_slice(&(strings.len() as u32).to_le_bytes());
        d.extend_from_slice(&(strings.len() as u32).to_le_bytes());
        for s in strings {
            let units: Vec<u16> = s.encode_utf16().collect();
            d.extend_from_slice(&(units.len() as u16).to_le_bytes());
            d.push(1);
            for u in units {
                d.extend_from_slice(&u.to_le_bytes());
            }
        }
        rec(0x00FC, &d)
    }

    pub fn sample() -> Vec<u8> {
        let xf = |id: u16| rec(0x00E0, &[&[0, 0][..], &id.to_le_bytes(), &[0; 16]].concat());
        let fmt = {
            let code = "yyyy\\-mm\\-dd";
            let mut d = 164u16.to_le_bytes().to_vec();
            d.extend_from_slice(&(code.len() as u16).to_le_bytes());
            d.push(0);
            d.extend_from_slice(code.as_bytes());
            rec(0x041E, &d)
        };
        let mut string = vec![3, 0, 0];
        string.extend_from_slice(b"abc");
        workbook(
            &[fmt, xf(0), xf(164), xf(46), sst(&["Имя", "=HYPERLINK(\"http://evil.example\")"])],
            &[
                (
                    "Data",
                    0,
                    vec![
                        rec(0x00FD, &cell(0, 0, 0, &0u32.to_le_bytes())),
                        rec(0x00FD, &cell(0, 1, 0, &1u32.to_le_bytes())),
                        rec(0x0203, &cell(1, 0, 0, &1.5f64.to_le_bytes())),
                        rec(0x027E, &cell(1, 1, 0, &((42u32 << 2) | 2).to_le_bytes())),
                        rec(0x0203, &cell(2, 0, 1, &45_352.0f64.to_le_bytes())),
                        rec(0x0203, &cell(2, 1, 2, &1.5f64.to_le_bytes())),
                        rec(0x0205, &cell(3, 0, 0, &[1, 0])),
                        rec(0x0205, &cell(3, 1, 0, &[7, 1])),
                        rec(0x0006, &cell(4, 0, 0, &[0, 0, 0, 0, 0, 0, 0xFF, 0xFF, 0, 0, 0, 0, 0, 0])),
                        rec(0x0207, &string),
                    ],
                ),
                ("Hidden", 1, vec![]),
            ],
        )
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::fixture::{cell, rec, sample, sst, workbook};
    use super::*;
    use crate::cfb::fixture::wrap;

    fn rows(book: &Book, i: usize) -> Vec<Vec<Option<String>>> {
        let mut b = SheetBuilder::default();
        book.read(i, &mut b).unwrap();
        b.finish().page(0, 100).rows
    }

    #[test]
    fn values_dates_and_formula_results() {
        let book = Book::open(&wrap("Workbook", &sample())).unwrap();
        assert_eq!(
            book.sheets().iter().map(|s| (s.name.as_str(), s.hidden)).collect::<Vec<_>>(),
            [("Data", false), ("Hidden", true)]
        );
        let s = |v: &str| Some(v.to_string());
        assert_eq!(
            rows(&book, 0),
            vec![
                vec![s("Имя"), s("=HYPERLINK(\"http://evil.example\")")],
                vec![s("1.5"), s("42")],
                vec![s("2024-03-01"), s("36:00:00")],
                vec![s("TRUE"), s("#DIV/0!")],
                vec![s("abc"), None],
            ]
        );
        assert!(rows(&book, 1).is_empty());
    }

    #[test]
    fn a_string_over_two_records() {
        let mut d = vec![1, 0, 0, 0, 1, 0, 0, 0, 6, 0, 0];
        d.extend_from_slice(b"abc");
        let mut cont = vec![1];
        for c in "дэф".encode_utf16() {
            cont.extend_from_slice(&c.to_le_bytes());
        }
        let stream = workbook(
            &[rec(0x00FC, &d), rec(0x003C, &cont)],
            &[("S", 0, vec![rec(0x00FD, &cell(0, 0, 0, &0u32.to_le_bytes()))])],
        );
        let book = Book::open(&wrap("Workbook", &stream)).unwrap();
        assert_eq!(rows(&book, 0)[0][0].as_deref(), Some("abcдэф"));
    }

    #[test]
    fn claimed_grids_and_repeated_strings_cost_nothing() {
        // DIMENSIONS claims 65536 x 65535; one 8000-character string in 40000 cells.
        let long = "x".repeat(8000);
        let mut records = vec![rec(0x0200, &[0, 0, 0, 0, 0xFF, 0xFF, 0, 0, 0, 0, 0xFF, 0xFF, 0, 0])];
        for i in 0..40_000u32 {
            records.push(rec(0x00FD, &cell((i % 65_000) as u16, 3, 0, &0u32.to_le_bytes())));
        }
        let stream = workbook(&[sst(&[&long])], &[("S", 0, records)]);
        let book = Book::open(&wrap("Workbook", &stream)).unwrap();
        let mut b = SheetBuilder::default();
        book.read(0, &mut b).unwrap();
        // 40000 x 4096 characters pass the text cap: the sheet stops and says so.
        assert!(b.full());
        // The corner cell alone.
        let stream = workbook(
            &[],
            &[(
                "S",
                0,
                vec![
                    rec(0x0203, &cell(65_535, 255, 0, &1f64.to_le_bytes())),
                    rec(0x0203, &cell(1, 65_535, 0, &1f64.to_le_bytes())),
                ],
            )],
        );
        let book = Book::open(&wrap("Workbook", &stream)).unwrap();
        let mut b = SheetBuilder::default();
        book.read(0, &mut b).unwrap();
        let p = b.finish().page(65_530, 100);
        assert_eq!((p.total_rows, p.rows.len()), (65_536, 6));
        // Many names for one sheet are read one at a time.
        let names: Vec<(&str, u8, Vec<Vec<u8>>)> = (0..2000).map(|_| ("S", 0, vec![])).collect();
        assert_eq!(Book::open(&wrap("Workbook", &workbook(&[], &names))).unwrap().sheets().len(), SHEETS);
    }

    #[test]
    fn encrypted_and_old_books_are_told_apart() {
        let stream = workbook(&[rec(0x002F, &[1, 0, 0, 0])], &[]);
        assert_eq!(Book::open(&wrap("Workbook", &stream)).err(), Some(FsErrorCode::Encrypted));
        assert_eq!(Book::open(&wrap("Book", &stream)).err(), Some(FsErrorCode::Unsupported));
        assert_eq!(Book::open(&wrap("EncryptedPackage", &stream)).err(), Some(FsErrorCode::Encrypted));
        assert_eq!(Book::open(&wrap("WordDocument", &stream)).err(), Some(FsErrorCode::Unsupported));
        assert_eq!(Book::open(b"no").err(), Some(FsErrorCode::Damaged));
    }

    #[test]
    fn number_formats() {
        assert_eq!(style_of("General"), Style::Plain);
        assert_eq!(style_of("0.00"), Style::Plain);
        assert_eq!(style_of("#,##0\" days\""), Style::Plain);
        assert_eq!(style_of("dd/mm/yyyy"), Style::Date);
        assert_eq!(style_of("[$-419]d mmm yy;@"), Style::Date);
        assert_eq!(style_of("[h]:mm:ss"), Style::Duration);
        assert_eq!(style_of("\"date\"0"), Style::Plain);
        assert_eq!(builtin_style(14), Style::Date);
        assert_eq!(builtin_style(2), Style::Plain);
    }

    #[test]
    fn broken_books_never_panic() {
        let stream = sample();
        for i in 0..stream.len() {
            for v in [0u8, 0xFF, stream[i] ^ 0x81] {
                let mut bad = stream.clone();
                bad[i] = v;
                if let Ok(book) = Book::open(&wrap("Workbook", &bad)) {
                    for s in 0..book.sheets.len().min(4) {
                        let mut b = SheetBuilder::default();
                        let _ = book.read(s, &mut b);
                        let _ = b.finish().page(0, 50);
                    }
                }
            }
        }
    }
}
