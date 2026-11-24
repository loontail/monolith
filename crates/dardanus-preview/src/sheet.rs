//! Spreadsheets: sheet names, and one sheet's cached values at a time, kept sparse. XLSX, XLSM
//! and XLSB come through calamine's streaming cell readers (its dense ranges are never built),
//! after every part was measured; XLS through `xls.rs`, ODS through `odf.rs`. Formulas are not
//! evaluated and a value that looks like one is text.

use std::io::Cursor;
use std::sync::Mutex;

use calamine::{DataRef, Reader, SheetType, SheetVisible, Xlsb, XlsbError, Xlsx, XlsxError};
use dardanus_core::preview::{
    DataColumn, DataFormat, DataPage, DataTable, DataTableKind, DataTables, PreviewNote, PreviewNoteCode,
};
use dardanus_core::workspace::FsErrorCode;

use crate::package::Package;
use crate::{FILE_CAP, Result, odf, text, xls};

/// Cells of one sheet.
pub const CELL_CAP: usize = 2_000_000;
/// Text of one sheet (or of a workbook's shared strings).
pub const TEXT_CAP: usize = 64 << 20;
/// Columns shown, characters per cell, rows per page.
pub const COLUMN_CAP: usize = 512;
pub const VALUE_CAP: usize = 4096;
pub const PAGE_CAP: u64 = 1000;
/// Sheets listed.
pub const SHEET_CAP: usize = 512;
/// The last row a sheet has room for.
pub const ROW_CAP: u32 = 1_048_576;

/// What calamine reads without a cap of its own, per part.
const PART_LIMITS: &[(&str, u64)] = &[
    ("sharedstrings.xml", 64 << 20),
    ("sharedstrings.bin", 64 << 20),
    ("styles.xml", 4 << 20),
    ("styles.bin", 4 << 20),
    ("workbook.xml", 4 << 20),
    ("workbook.bin", 4 << 20),
    (".rels", 4 << 20),
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SheetMeta {
    pub name: String,
    pub hidden: bool,
}

enum Inner {
    Xlsx(Mutex<Box<Xlsx<Cursor<Vec<u8>>>>>),
    Xlsb(Mutex<Box<Xlsb<Cursor<Vec<u8>>>>>),
    Xls(Box<xls::Book>),
    Ods(String),
}

pub struct Workbook {
    format: DataFormat,
    sheets: Vec<SheetMeta>,
    macros: bool,
    inner: Inner,
}

impl Workbook {
    /// Opens a workbook by its content (the extension may lie).
    pub fn open(bytes: Vec<u8>) -> Result<Workbook> {
        crate::guarded(|| Workbook::open_inner(bytes))
    }

    fn open_inner(bytes: Vec<u8>) -> Result<Workbook> {
        if bytes.len() as u64 > FILE_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        if bytes.starts_with(&crate::cfb::MAGIC) {
            let book = xls::Book::open(&bytes)?;
            let sheets = book.sheets();
            return Ok(Workbook {
                format: DataFormat::Xls,
                sheets,
                macros: book.macros,
                inner: Inner::Xls(Box::new(book)),
            });
        }
        let p = Package::open(bytes)?;
        if p.has("content.xml") {
            if odf::encrypted(&p)? {
                return Err(FsErrorCode::Encrypted);
            }
            let content = p.xml("content.xml")?.ok_or(FsErrorCode::Damaged)?;
            let sheets = odf::sheet_names(&content)?;
            let macros =
                p.names().any(|n| n.starts_with("Basic/") && n.ends_with(".xml") && !n.ends_with("script-lc.xml"));
            return Ok(Workbook { format: DataFormat::Ods, sheets, macros, inner: Inner::Ods(content) });
        }
        p.check_sizes(PART_LIMITS)?;
        let macros = p.names().any(|n| n.to_ascii_lowercase().ends_with("vbaproject.bin"));
        let binary = p.has("xl/workbook.bin");
        let data = Cursor::new(p.bytes().to_vec());
        drop(p);
        if binary {
            let book = Xlsb::new(data).map_err(|e| match e {
                XlsbError::Password => FsErrorCode::Encrypted,
                _ => FsErrorCode::Damaged,
            })?;
            let sheets = metas(book.sheets_metadata());
            return Ok(Workbook {
                format: DataFormat::Xlsb,
                sheets,
                macros,
                inner: Inner::Xlsb(Mutex::new(Box::new(book))),
            });
        }
        let book = Xlsx::new(data).map_err(|e| match e {
            XlsxError::Password => FsErrorCode::Encrypted,
            _ => FsErrorCode::Damaged,
        })?;
        let sheets = metas(book.sheets_metadata());
        Ok(Workbook { format: DataFormat::Xlsx, sheets, macros, inner: Inner::Xlsx(Mutex::new(Box::new(book))) })
    }

    pub fn tables(&self) -> DataTables {
        let mut notes = vec![PreviewNote::new(PreviewNoteCode::CachedValues, 0)];
        if self.macros {
            notes.push(PreviewNote::new(PreviewNoteCode::Macros, 0));
        }
        DataTables {
            format: self.format,
            tables: self
                .sheets
                .iter()
                .map(|s| DataTable {
                    name: s.name.clone(),
                    kind: DataTableKind::Sheet,
                    hidden: s.hidden,
                    rows: None,
                    columns: Vec::new(),
                })
                .collect(),
            notes,
            created_by: None,
        }
    }

    /// Reads one sheet.
    pub fn sheet(&self, index: usize) -> Result<Sheet> {
        crate::guarded(|| {
            let mut b = SheetBuilder::default();
            let name = &self.sheets.get(index).ok_or(FsErrorCode::NotFound)?.name;
            match &self.inner {
                Inner::Xls(book) => book.read(index, &mut b)?,
                Inner::Ods(content) => odf::read_sheet(content, index, &mut b)?,
                Inner::Xlsx(book) => {
                    let mut book = book.lock().map_err(|_| FsErrorCode::Damaged)?;
                    let mut cells = book.worksheet_cells_reader(name).map_err(|_| FsErrorCode::Damaged)?;
                    while !b.full() {
                        match cells.next_cell() {
                            Ok(Some(c)) => push(&mut b, c.get_position(), c.get_value()),
                            Ok(None) => break,
                            Err(_) => return broken(b),
                        }
                    }
                }
                Inner::Xlsb(book) => {
                    let mut book = book.lock().map_err(|_| FsErrorCode::Damaged)?;
                    let mut cells = book.worksheet_cells_reader(name).map_err(|_| FsErrorCode::Damaged)?;
                    while !b.full() {
                        match cells.next_cell() {
                            Ok(Some(c)) => push(&mut b, c.get_position(), c.get_value()),
                            Ok(None) => break,
                            Err(_) => return broken(b),
                        }
                    }
                }
            }
            Ok(b.finish())
        })
    }
}

/// A sheet that breaks off shows what came before.
fn broken(mut b: SheetBuilder) -> Result<Sheet> {
    if b.cells.is_empty() {
        return Err(FsErrorCode::Damaged);
    }
    b.truncated = true;
    Ok(b.finish())
}

fn metas(sheets: &[calamine::Sheet]) -> Vec<SheetMeta> {
    sheets
        .iter()
        .filter(|s| s.typ == SheetType::WorkSheet)
        .take(SHEET_CAP)
        .map(|s| SheetMeta { name: s.name.clone(), hidden: s.visible != SheetVisible::Visible })
        .collect()
}

fn push(b: &mut SheetBuilder, (row, col): (u32, u32), v: &DataRef<'_>) {
    match v {
        DataRef::Empty => {}
        DataRef::Int(i) => b.push(row, col, &i.to_string(), true),
        DataRef::Float(f) => b.push(row, col, &text::number(*f), true),
        DataRef::String(s) => b.push(row, col, s, false),
        DataRef::SharedString(s) => b.push(row, col, s, false),
        DataRef::Bool(v) => b.push(row, col, if *v { "TRUE" } else { "FALSE" }, false),
        DataRef::DateTime(d) => {
            let s = if d.is_duration() {
                text::duration(d.as_f64())
            } else {
                let (y, mo, da, h, mi, s, _) = d.to_ymd_hms_milli();
                let clock = format!("{h:02}:{mi:02}:{s:02}");
                let v = d.as_f64();
                if (0.0..1.0).contains(&v) {
                    clock
                } else if v.fract() == 0.0 {
                    format!("{y:04}-{mo:02}-{da:02}")
                } else {
                    format!("{y:04}-{mo:02}-{da:02} {clock}")
                }
            };
            b.push(row, col, &s, false);
        }
        DataRef::DateTimeIso(s) | DataRef::DurationIso(s) => b.push(row, col, s, false),
        DataRef::Error(e) => b.push(row, col, &e.to_string(), false),
    }
}

struct Cell {
    row: u32,
    col: u16,
    numeric: bool,
    at: u32,
    len: u32,
}

/// Collects a sheet's cells under the caps.
#[derive(Default)]
pub struct SheetBuilder {
    cells: Vec<Cell>,
    text: String,
    truncated: bool,
    full: bool,
}

impl SheetBuilder {
    pub fn push(&mut self, row: u32, col: u32, value: &str, numeric: bool) {
        if value.is_empty() || self.full {
            return;
        }
        if row >= ROW_CAP || col as usize >= COLUMN_CAP {
            self.truncated = true;
            return;
        }
        if self.cells.len() >= CELL_CAP || self.text.len() + value.len().min(VALUE_CAP * 4) > TEXT_CAP {
            self.truncated = true;
            self.full = true;
            return;
        }
        let at = self.text.len();
        if value.len() > VALUE_CAP {
            let end = value.char_indices().nth(VALUE_CAP).map_or(value.len(), |(i, _)| i);
            self.truncated |= end < value.len();
            self.text.push_str(&value[..end]);
        } else {
            self.text.push_str(value);
        }
        self.cells.push(Cell { row, col: col as u16, numeric, at: at as u32, len: (self.text.len() - at) as u32 });
    }

    /// Something was left out on purpose (a repeat past the caps).
    pub fn cut(&mut self) {
        self.truncated = true;
    }

    pub fn full(&self) -> bool {
        self.full
    }

    pub fn finish(mut self) -> Sheet {
        self.cells.sort_by_key(|c| (c.row, c.col));
        let rows = self.cells.last().map_or(0, |c| c.row + 1);
        let width = self.cells.iter().map(|c| usize::from(c.col) + 1).max().unwrap_or(0);
        let mut counts = vec![(0u32, 0u32); width];
        for c in self.cells.iter().take(50_000) {
            let n = &mut counts[usize::from(c.col)];
            n.0 += 1;
            n.1 += u32::from(c.numeric);
        }
        let columns = counts
            .iter()
            .enumerate()
            .map(|(i, (all, numeric))| DataColumn {
                name: text::column_name(i),
                type_name: String::new(),
                numeric: *all > 0 && numeric * 2 > *all,
            })
            .collect();
        Sheet { cells: self.cells, text: self.text, rows, columns, truncated: self.truncated }
    }
}

/// One sheet's cells, sorted by row.
pub struct Sheet {
    cells: Vec<Cell>,
    text: String,
    rows: u32,
    columns: Vec<DataColumn>,
    truncated: bool,
}

impl Sheet {
    /// Bytes it holds, for the cache.
    pub fn weight(&self) -> usize {
        self.text.len() + self.cells.len() * size_of::<Cell>()
    }

    pub fn page(&self, start: u64, count: u64) -> DataPage {
        let count = count.min(PAGE_CAP);
        let first = u32::try_from(start).unwrap_or(u32::MAX).min(self.rows);
        let last = first.saturating_add(count as u32).min(self.rows);
        let mut rows: Vec<Vec<Option<String>>> = (first..last).map(|_| vec![None; self.columns.len()]).collect();
        let from = self.cells.partition_point(|c| c.row < first);
        for c in self.cells[from..].iter().take_while(|c| c.row < last) {
            if let Some(cell) = rows.get_mut((c.row - first) as usize).and_then(|r| r.get_mut(usize::from(c.col))) {
                *cell = self.text.get(c.at as usize..(c.at + c.len) as usize).map(str::to_string);
            }
        }
        let mut notes = Vec::new();
        if self.truncated {
            notes.push(PreviewNote::new(PreviewNoteCode::Truncated, 0));
        }
        DataPage {
            columns: self.columns.clone(),
            start: u64::from(first),
            rows,
            total_rows: u64::from(self.rows),
            notes,
        }
    }
}

#[cfg(test)]
pub(crate) mod fixture {
    use crate::zip::fixture::{Part, build};

    /// A small XLSX: one visible and one hidden sheet.
    pub fn xlsx(sheet: &str, strings: &str, extra: &[Part]) -> Vec<u8> {
        let mut parts = vec![
            Part::new(
                "[Content_Types].xml",
                r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>"#,
            ),
            Part::new(
                "_rels/.rels",
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#,
            ),
            Part::new(
                "xl/workbook.xml",
                r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/><sheet name="Secret" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>"#,
            ),
            Part::new(
                "xl/_rels/workbook.xml.rels",
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>"#,
            ),
            Part::new(
                "xl/styles.xml",
                r#"<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>"#,
            ),
            Part::new("xl/sharedStrings.xml", strings.as_bytes()),
            Part::new("xl/worksheets/sheet1.xml", sheet.as_bytes()),
            Part::new(
                "xl/worksheets/sheet2.xml",
                r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>"#,
            ),
        ];
        parts.extend_from_slice(extra);
        build(&parts)
    }

    fn rec(kind: u16, data: &[u8]) -> Vec<u8> {
        let mut out = if kind < 128 { vec![kind as u8] } else { vec![(kind & 0x7F) as u8 | 0x80, (kind >> 7) as u8] };
        let mut n = data.len();
        loop {
            let b = (n & 0x7F) as u8;
            n >>= 7;
            out.push(if n > 0 { b | 0x80 } else { b });
            if n == 0 {
                break;
            }
        }
        out.extend_from_slice(data);
        out
    }

    fn wide(s: &str) -> Vec<u8> {
        let units: Vec<u16> = s.encode_utf16().collect();
        (units.len() as u32).to_le_bytes().into_iter().chain(units.into_iter().flat_map(u16::to_le_bytes)).collect()
    }

    /// A small XLSB: a shared string, an inline string, a number and a boolean.
    pub fn xlsb() -> Vec<u8> {
        let cell = |col: u32, rest: &[u8]| [&col.to_le_bytes()[..], &[0, 0, 0, 0], rest].concat();
        let sheet = [
            rec(0x0081, &[]),
            rec(0x0094, &[0; 16]),
            rec(0x0091, &[]),
            rec(0x0000, &[0; 25]),
            rec(0x0007, &cell(0, &0u32.to_le_bytes())),
            rec(0x0006, &cell(1, &wide("=2+2"))),
            rec(0x0000, &[&2u32.to_le_bytes()[..], &[0; 21]].concat()),
            rec(0x0005, &cell(0, &2.5f64.to_le_bytes())),
            rec(0x0004, &cell(2, &[1])),
            rec(0x0092, &[]),
            rec(0x0082, &[]),
        ]
        .concat();
        let bundle = [&0u32.to_le_bytes()[..], &1u32.to_le_bytes(), &wide("rId1"), &wide("Лист")].concat();
        let strings = [
            rec(0x009F, &[1, 0, 0, 0, 1, 0, 0, 0]),
            rec(0x0013, &[&[0u8][..], &wide("общая")].concat()),
            rec(0x00A0, &[]),
        ]
        .concat();
        build(&[
            Part::new(
                "xl/workbook.bin",
                [rec(0x0083, &[]), rec(0x008F, &[]), rec(0x009C, &bundle), rec(0x0090, &[]), rec(0x0084, &[])].concat(),
            ),
            Part::new(
                "xl/_rels/workbook.bin.rels",
                r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.bin"/></Relationships>"#,
            ),
            Part::new("xl/worksheets/sheet1.bin", sheet),
            Part::new("xl/sharedStrings.bin", strings),
        ])
    }

    pub const STRINGS: &str = r#"<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Item</t></si><si><r><t>Ри</t></r><r><t>ч</t></r></si><si><t>=cmd|' /C calc'!A0</t></si></sst>"#;

    pub const SHEET: &str = r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:XFD1048576"/><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><f>SUM(A1:A9)</f><v>12.5</v></c><c r="C2" s="1"><v>45352</v></c></row><row r="4"><c r="A4" t="b"><v>1</v></c><c r="B4" t="e"><v>#REF!</v></c><c r="C4" t="inlineStr"><is><t>inline</t></is></c></row></sheetData></worksheet>"#;
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::fixture::{SHEET, STRINGS, xlsb, xlsx};
    use super::*;
    use crate::zip::fixture::Part;

    fn s(v: &str) -> Option<String> {
        Some(v.to_string())
    }

    #[test]
    fn xlsx_values_are_cached_values_and_formula_text_is_text() {
        let w = Workbook::open(xlsx(SHEET, STRINGS, &[])).unwrap();
        let t = w.tables();
        assert_eq!(t.format, DataFormat::Xlsx);
        assert_eq!(
            t.tables.iter().map(|t| (t.name.as_str(), t.hidden)).collect::<Vec<_>>(),
            [("Budget", false), ("Secret", true)]
        );
        let p = w.sheet(0).unwrap().page(0, 100);
        assert_eq!(p.total_rows, 4);
        assert_eq!(p.columns.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["A", "B", "C"]);
        assert_eq!(p.rows[0], [s("Item"), s("Рич"), None]);
        // The injection is text, exactly as stored; the formula shows its cached result.
        assert_eq!(p.rows[1], [s("=cmd|' /C calc'!A0"), s("12.5"), s("2024-03-01")]);
        assert_eq!(p.rows[2], [None, None, None]);
        assert_eq!(p.rows[3], [s("TRUE"), s("#REF!"), s("inline")]);
        assert_eq!(w.sheet(1).unwrap().page(0, 10).total_rows, 0);
        assert_eq!(w.sheet(2).err(), Some(FsErrorCode::NotFound));
        assert!(t.notes.iter().any(|n| n.code == PreviewNoteCode::CachedValues));
    }

    #[test]
    fn xlsb_values() {
        let w = Workbook::open(xlsb()).unwrap();
        assert_eq!((w.tables().format, w.tables().tables[0].name.as_str()), (DataFormat::Xlsb, "Лист"));
        let p = w.sheet(0).unwrap().page(0, 10);
        assert_eq!(
            p.rows,
            [vec![s("общая"), s("=2+2"), None], vec![None, None, None], vec![s("2.5"), None, s("TRUE")]]
        );
        let base = xlsb();
        for i in (0..base.len()).step_by(2) {
            let mut bad = base.clone();
            bad[i] ^= 0x33;
            let _ = Workbook::open(bad).and_then(|w| w.sheet(0)).map(|s| s.page(0, 5));
        }
        // Records that claim 256 MB.
        let z = crate::zip::fixture::build(&[Part::new("xl/workbook.bin", vec![0x9C, 0x01, 0xFF, 0xFF, 0xFF, 0x7F])]);
        assert_eq!(Workbook::open(z).err(), Some(FsErrorCode::Damaged));
    }

    #[test]
    fn macros_are_named_and_not_read() {
        let w = Workbook::open(xlsx(SHEET, STRINGS, &[Part::new("xl/vbaProject.bin", b"junk".to_vec())])).unwrap();
        assert!(w.tables().notes.iter().any(|n| n.code == PreviewNoteCode::Macros));
    }

    #[test]
    fn a_corner_cell_and_a_huge_dimension_stay_sparse() {
        let sheet = r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:XFD1048576"/><sheetData><row r="1048576"><c r="A1048576"><v>1</v></c><c r="XFD1048576"><v>2</v></c></row></sheetData></worksheet>"#;
        let sh = Workbook::open(xlsx(sheet, STRINGS, &[])).unwrap().sheet(0).unwrap();
        assert!(sh.weight() < 1000);
        let p = sh.page(1_048_575, 10);
        assert_eq!((p.total_rows, p.rows.len()), (1_048_576, 1));
        // XFD is past the columns shown, and the note says so.
        assert!(p.notes.iter().any(|n| n.code == PreviewNoteCode::Truncated));
        assert_eq!(sh.page(u64::MAX, u64::MAX).rows.len(), 0);
    }

    #[test]
    fn xlsx_bombs_are_refused_before_calamine_sees_them() {
        // Shared strings that unpack to 80 MB (the part's own cap is 64 MB).
        let z = xlsx(SHEET, &" ".repeat(80 << 20), &[]);
        assert!(z.len() < 1 << 20);
        assert_eq!(Workbook::open(z).err(), Some(FsErrorCode::TooLarge));
        // A styles part of 6 MB.
        let z = crate::zip::fixture::build(&[
            Part::new("xl/workbook.xml", "<workbook/>"),
            Part::new("xl/styles.xml", vec![b' '; 6 << 20]),
        ]);
        assert_eq!(Workbook::open(z).err(), Some(FsErrorCode::TooLarge));
        // 300 MB over several sheets.
        let parts: Vec<Part> =
            (0..6).map(|i| Part::new(&format!("xl/worksheets/s{i}.xml"), vec![b' '; 50 << 20])).collect();
        assert_eq!(Workbook::open(crate::zip::fixture::build(&parts)).err(), Some(FsErrorCode::TooLarge));
    }

    #[test]
    fn xml_with_a_dtd_reads_no_file() {
        let sst = r#"<!DOCTYPE sst [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]><sst><si><t>&x;</t></si></sst>"#;
        match Workbook::open(xlsx(SHEET, sst, &[])).and_then(|w| w.sheet(0)) {
            Ok(sh) => {
                let all = format!("{:?}", sh.page(0, 10).rows);
                assert!(!all.contains("fonts") && !all.contains("extensions"), "{all}");
            }
            Err(e) => assert_eq!(e, FsErrorCode::Damaged),
        }
    }

    #[test]
    fn broken_workbooks_never_panic_out() {
        let z = xlsx(SHEET, STRINGS, &[]);
        for i in (0..z.len()).step_by(3) {
            let mut bad = z.clone();
            bad[i] ^= 0x5A;
            if let Ok(w) = Workbook::open(bad) {
                for k in 0..2 {
                    let _ = w.sheet(k).map(|s| s.page(0, 20));
                }
            }
        }
        for (a, b) in [
            ("<v>0</v>", "<v>99999999999</v>"),
            ("r=\"A1\"", "r=\"ZZZZZZ99999999999\""),
            ("<sheetData>", "<sheetData"),
            ("t=\"s\"", "t=\"\u{FF}\""),
        ] {
            let w = Workbook::open(xlsx(&SHEET.replace(a, b), STRINGS, &[]));
            let _ = w.and_then(|w| w.sheet(0)).map(|s| s.page(0, 20));
        }
        assert_eq!(Workbook::open(b"PK\x03\x04nope".to_vec()).err(), Some(FsErrorCode::Damaged));
        assert_eq!(Workbook::open(Vec::new()).err(), Some(FsErrorCode::Damaged));
    }
}
