//! Parquet: the schema, and pages of rows of its flat columns. A small reader instead of the
//! `parquet` crate (and its arrow tree): the footer and page headers are Thrift, values are
//! plain, dictionary or delta encoded, pages uncompressed or compressed with Snappy, gzip,
//! zstd, Brotli or LZ4. Only the pages the asked rows are in get unpacked. Repeated columns
//! and other encodings are named as not shown.

use std::io::{Read, Seek, SeekFrom};
use std::time::{Duration, Instant};

use monolith_core::preview::{
    DataColumn, DataFormat, DataPage, DataTable, DataTableKind, DataTables, PreviewNote, PreviewNoteCode,
};
use monolith_core::workspace::FsErrorCode;

use crate::sheet::{COLUMN_CAP, PAGE_CAP, VALUE_CAP};
use crate::{Result, f64_le, text, u32_le, u64_le};

const MAGIC: &[u8; 4] = b"PAR1";
/// The footer.
const FOOTER_CAP: u64 = 16 << 20;
/// A page, packed or unpacked.
const PAGE_BYTES: usize = 32 << 20;
const DICT_VALUES: usize = 4 << 20;
/// Values in one page, rows walked in one page read.
const PAGE_VALUES: u64 = 8 << 20;
const SCHEMA_CAP: usize = 10_000;
const GROUP_CAP: usize = 100_000;
const NODE_CAP: usize = 2_000_000;
const READ_TIME: Duration = Duration::from_secs(6);

// --- Thrift compact ------------------------------------------------------------------------

enum T<'a> {
    Bool(bool),
    Int(i64),
    Bin(&'a [u8]),
    List(Vec<T<'a>>),
    Struct(Vec<(i16, T<'a>)>),
    Other,
}

impl<'a> T<'a> {
    fn get(&self, id: i16) -> Option<&T<'a>> {
        match self {
            T::Struct(f) => f.iter().find(|(i, _)| *i == id).map(|(_, v)| v),
            _ => None,
        }
    }
    fn int(&self, id: i16) -> Option<i64> {
        match self.get(id) {
            Some(T::Int(v)) => Some(*v),
            _ => None,
        }
    }
    fn bin(&self, id: i16) -> Option<&'a [u8]> {
        match self.get(id) {
            Some(T::Bin(b)) => Some(b),
            _ => None,
        }
    }
    fn list(&self, id: i16) -> &[T<'a>] {
        match self.get(id) {
            Some(T::List(v)) => v,
            _ => &[],
        }
    }
}

struct Thrift<'a> {
    b: &'a [u8],
    at: usize,
    nodes: usize,
}

impl<'a> Thrift<'a> {
    fn new(b: &'a [u8]) -> Thrift<'a> {
        Thrift { b, at: 0, nodes: 0 }
    }

    fn byte(&mut self) -> Option<u8> {
        let v = *self.b.get(self.at)?;
        self.at += 1;
        Some(v)
    }

    fn varint(&mut self) -> Option<u64> {
        let mut v = 0u64;
        for shift in (0..64).step_by(7) {
            let b = self.byte()?;
            v |= u64::from(b & 0x7F) << shift;
            if b & 0x80 == 0 {
                return Some(v);
            }
        }
        None
    }

    fn zigzag(&mut self) -> Option<i64> {
        let v = self.varint()?;
        Some((v >> 1) as i64 ^ -((v & 1) as i64))
    }

    fn value(&mut self, kind: u8, depth: usize) -> Option<T<'a>> {
        self.nodes += 1;
        if depth > 24 || self.nodes > NODE_CAP {
            return None;
        }
        Some(match kind {
            1 => T::Bool(true),
            2 => T::Bool(false),
            3 => T::Int(i64::from(self.byte()?.cast_signed())),
            4..=6 => T::Int(self.zigzag()?),
            7 => {
                self.at = self.at.checked_add(8).filter(|e| *e <= self.b.len())?;
                T::Other
            }
            8 => {
                let n = usize::try_from(self.varint()?).ok()?;
                let end = self.at.checked_add(n)?;
                let v = self.b.get(self.at..end)?;
                self.at = end;
                T::Bin(v)
            }
            9 | 10 => {
                let h = self.byte()?;
                let n = if h >> 4 == 15 { usize::try_from(self.varint()?).ok()? } else { usize::from(h >> 4) };
                let item = h & 15;
                // An item takes a byte at least.
                if n > self.b.len().saturating_sub(self.at) {
                    return None;
                }
                let mut v = Vec::new();
                for _ in 0..n {
                    v.push(if matches!(item, 1 | 2) {
                        self.nodes += 1;
                        T::Bool(self.byte()? == 1)
                    } else {
                        self.value(item, depth + 1)?
                    });
                }
                T::List(v)
            }
            11 => {
                let n = usize::try_from(self.varint()?).ok()?;
                if n > 0 {
                    let kv = self.byte()?;
                    for _ in 0..n {
                        self.value(kv >> 4, depth + 1)?;
                        self.value(kv & 15, depth + 1)?;
                    }
                }
                T::Other
            }
            12 => {
                let mut fields = Vec::new();
                let mut id = 0i16;
                loop {
                    let h = self.byte()?;
                    if h == 0 {
                        break;
                    }
                    id = if h >> 4 == 0 { self.zigzag()? as i16 } else { id.checked_add(i16::from(h >> 4))? };
                    fields.push((id, self.value(h & 15, depth + 1)?));
                }
                T::Struct(fields)
            }
            _ => return None,
        })
    }

    fn root(&mut self) -> Option<T<'a>> {
        self.value(12, 0)
    }
}

// --- The file ------------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq)]
enum Show {
    Plain,
    Utf8,
    Unsigned,
    Date,
    /// Units per second.
    Timestamp(i64),
    Time(i64),
    Decimal(u32),
    Uuid,
}

#[derive(Clone, Debug)]
struct Column {
    name: String,
    kind: i64,
    len: usize,
    show: Show,
    max_def: u32,
    repeated: bool,
    /// Its place among all leaf columns (the order of the chunks).
    leaf: usize,
}

struct Chunk {
    codec: i64,
    start: u64,
    size: u64,
}

struct Group {
    rows: u64,
    chunks: Vec<Option<Chunk>>,
}

pub struct Parquet {
    columns: Vec<Column>,
    groups: Vec<Group>,
    rows: u64,
    created_by: Option<String>,
}

fn io(_: std::io::Error) -> FsErrorCode {
    FsErrorCode::Damaged
}

fn type_name(c: &Column) -> String {
    let base = match c.kind {
        0 => "BOOLEAN",
        1 => "INT32",
        2 => "INT64",
        3 => "INT96",
        4 => "FLOAT",
        5 => "DOUBLE",
        6 => "BYTE_ARRAY",
        _ => "FIXED",
    };
    let more = match c.show {
        Show::Utf8 => " (UTF8)",
        Show::Unsigned => " (UNSIGNED)",
        Show::Date => " (DATE)",
        Show::Timestamp(_) => " (TIMESTAMP)",
        Show::Time(_) => " (TIME)",
        Show::Decimal(_) => " (DECIMAL)",
        Show::Uuid => " (UUID)",
        Show::Plain => "",
    };
    format!("{base}{more}{}", if c.repeated { " repeated" } else { "" })
}

fn show_of(e: &T<'_>) -> Show {
    let scale = || u32::try_from(e.int(7).unwrap_or(0)).unwrap_or(0).min(40);
    if let Some(l) = e.get(10) {
        let unit = |t: &T<'_>| match t.get(2) {
            Some(u) if u.get(1).is_some() => 1000,
            Some(u) if u.get(3).is_some() => 1_000_000_000,
            _ => 1_000_000,
        };
        if l.get(1).is_some() || l.get(4).is_some() || l.get(12).is_some() {
            return Show::Utf8;
        }
        if let Some(d) = l.get(5) {
            return Show::Decimal(u32::try_from(d.int(1).unwrap_or(0)).unwrap_or(0).min(40));
        }
        if l.get(6).is_some() {
            return Show::Date;
        }
        if let Some(t) = l.get(7) {
            return Show::Time(unit(t));
        }
        if let Some(t) = l.get(8) {
            return Show::Timestamp(unit(t));
        }
        if let Some(i) = l.get(10)
            && matches!(i.get(2), Some(T::Bool(false)))
        {
            return Show::Unsigned;
        }
        if l.get(14).is_some() {
            return Show::Uuid;
        }
    }
    match e.int(6) {
        Some(0 | 4 | 19) => Show::Utf8,
        Some(5) => Show::Decimal(scale()),
        Some(6) => Show::Date,
        Some(7) => Show::Time(1000),
        Some(8) => Show::Time(1_000_000),
        Some(9) => Show::Timestamp(1000),
        Some(10) => Show::Timestamp(1_000_000),
        Some(11..=14) => Show::Unsigned,
        _ => Show::Plain,
    }
}

/// The leaf columns of the schema (a depth-first list).
fn leaves(schema: &[T<'_>]) -> Result<Vec<Column>> {
    let mut out = Vec::new();
    // (children left, prefix, definition level, repeated)
    let mut stack: Vec<(i64, String, u32, bool)> = Vec::new();
    for (i, e) in schema.iter().enumerate() {
        let name = String::from_utf8_lossy(e.bin(4).unwrap_or(b"")).chars().take(200).collect::<String>();
        let children = e.int(5).unwrap_or(0);
        if i == 0 {
            stack.push((children, String::new(), 0, false));
            continue;
        }
        while stack.last().is_some_and(|s| s.0 <= 0) {
            stack.pop();
        }
        let Some(top) = stack.last_mut() else { break };
        top.0 -= 1;
        let (mut def, mut repeated) = (top.2, top.3);
        match e.int(3) {
            Some(1) => def += 1,
            Some(2) => {
                def += 1;
                repeated = true;
            }
            _ => {}
        }
        let mut full = if top.1.is_empty() { name } else { format!("{}.{name}", top.1) };
        crate::cut(&mut full, 300);
        if children > 0 {
            if stack.len() > 64 {
                return Err(FsErrorCode::TooLarge);
            }
            stack.push((children, full, def, repeated));
        } else {
            out.push(Column {
                name: full,
                kind: e.int(1).unwrap_or(6),
                len: usize::try_from(e.int(2).unwrap_or(0)).unwrap_or(0),
                show: show_of(e),
                max_def: def,
                repeated,
                leaf: out.len(),
            });
        }
    }
    Ok(out)
}

impl Parquet {
    pub fn open<R: Read + Seek>(r: &mut R) -> Result<Parquet> {
        let len = r.seek(SeekFrom::End(0)).map_err(io)?;
        if len < 12 {
            return Err(FsErrorCode::Damaged);
        }
        r.seek(SeekFrom::Start(len - 8)).map_err(io)?;
        let mut tail = [0u8; 8];
        r.read_exact(&mut tail).map_err(io)?;
        if &tail[4..] == b"PARE" {
            return Err(FsErrorCode::Encrypted);
        }
        if &tail[4..] != MAGIC {
            return Err(FsErrorCode::Damaged);
        }
        let n = u64::from(u32::from_le_bytes([tail[0], tail[1], tail[2], tail[3]]));
        if n > FOOTER_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        let at = (len - 8).checked_sub(n).ok_or(FsErrorCode::Damaged)?;
        r.seek(SeekFrom::Start(at)).map_err(io)?;
        let mut buf = Vec::new();
        r.take(n).read_to_end(&mut buf).map_err(io)?;
        let meta = Thrift::new(&buf).root().ok_or(FsErrorCode::Damaged)?;
        let schema = meta.list(2);
        let groups = meta.list(4);
        if schema.len() > SCHEMA_CAP || groups.len() > GROUP_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        let columns = leaves(schema)?;
        let groups: Vec<Group> = groups
            .iter()
            .map(|g| Group {
                rows: u64::try_from(g.int(3).unwrap_or(0)).unwrap_or(0),
                chunks: g.list(1).iter().take(columns.len()).map(|c| chunk(c, len)).collect(),
            })
            .collect();
        // The rows there are data for, whatever the footer's total says.
        let rows = groups.iter().fold(0u64, |a, g| a.saturating_add(g.rows));
        let created_by = meta.bin(6).map(|b| {
            let mut s = text::visible(&String::from_utf8_lossy(b));
            crate::cut(&mut s, 200);
            s
        });
        Ok(Parquet { columns, groups, rows, created_by })
    }

    fn shown(&self) -> impl Iterator<Item = &Column> {
        self.columns.iter().filter(|c| !c.repeated).take(COLUMN_CAP)
    }

    fn data_columns(&self) -> Vec<DataColumn> {
        self.shown()
            .map(|c| DataColumn {
                name: c.name.clone(),
                type_name: type_name(c),
                numeric: matches!(c.kind, 1 | 2 | 4 | 5) && matches!(c.show, Show::Plain | Show::Unsigned)
                    || matches!(c.show, Show::Decimal(_)),
            })
            .collect()
    }

    pub fn tables(&self) -> DataTables {
        let hidden = self.columns.len() - self.shown().count();
        let notes =
            if hidden > 0 { vec![PreviewNote::new(PreviewNoteCode::ColumnsNotShown, hidden)] } else { Vec::new() };
        DataTables {
            format: DataFormat::Parquet,
            tables: vec![DataTable {
                name: String::new(),
                kind: DataTableKind::Table,
                hidden: false,
                rows: Some(self.rows),
                columns: self.data_columns(),
            }],
            notes,
            created_by: self.created_by.clone(),
        }
    }

    /// Rows `start .. start + count` of the shown columns.
    pub fn page<R: Read + Seek>(&self, r: &mut R, start: u64, count: u64) -> Result<DataPage> {
        let start = start.min(self.rows);
        let n = count.min(PAGE_CAP).min(self.rows - start) as usize;
        let columns = self.data_columns();
        let mut rows: Vec<Vec<Option<String>>> = vec![vec![None; columns.len()]; n];
        let deadline = Instant::now() + READ_TIME;
        let mut unreadable = 0usize;
        for (ci, c) in self.shown().enumerate() {
            let mut first = 0u64;
            let mut bad = false;
            for g in &self.groups {
                let last = first.saturating_add(g.rows);
                let (from, to) = (start.max(first), (start + n as u64).min(last));
                if from < to {
                    let want = Want { from: from - first, to: to - first };
                    let place = (from - start) as usize;
                    match g.chunks.get(c.leaf).and_then(Option::as_ref) {
                        Some(chunk) => {
                            let read = column(r, c, chunk, &want, deadline, |i, v| {
                                if let Some(cell) = rows.get_mut(place + i).and_then(|row| row.get_mut(ci)) {
                                    *cell = v;
                                }
                            });
                            bad |= read.is_err();
                        }
                        None => bad = true,
                    }
                }
                first = last;
            }
            unreadable += usize::from(bad);
        }
        let notes = if unreadable > 0 {
            vec![PreviewNote::new(PreviewNoteCode::ColumnsNotShown, unreadable)]
        } else {
            Vec::new()
        };
        Ok(DataPage { columns, start, rows, total_rows: self.rows, notes })
    }
}

fn chunk(c: &T<'_>, len: u64) -> Option<Chunk> {
    // A chunk in another file is never opened.
    if c.bin(1).is_some_and(|p| !p.is_empty()) {
        return None;
    }
    let m = c.get(3)?;
    let data = u64::try_from(m.int(9)?).ok()?;
    let dict = m.int(11).and_then(|v| u64::try_from(v).ok()).filter(|d| *d > 0 && *d < data);
    let start = dict.unwrap_or(data);
    let size = u64::try_from(m.int(7)?).ok()?;
    (start.checked_add(size)? <= len).then_some(Chunk { codec: m.int(4).unwrap_or(0), start, size })
}

struct Want {
    from: u64,
    to: u64,
}

/// Values of one page before they are shown.
#[derive(Clone, Copy)]
enum V<'a> {
    Bool(bool),
    Int(i64),
    F32(f32),
    F64(f64),
    Bytes(&'a [u8]),
}

struct Dict {
    data: Vec<u8>,
    /// Byte ranges of the values.
    at: Vec<(u32, u32)>,
}

/// Reads the pages of a column chunk and gives the wanted rows to `put` by their offset from
/// `want.from`.
fn column<R: Read + Seek>(
    r: &mut R,
    c: &Column,
    chunk: &Chunk,
    want: &Want,
    deadline: Instant,
    mut put: impl FnMut(usize, Option<String>),
) -> Result<()> {
    let end = chunk.start + chunk.size;
    let mut at = chunk.start;
    let mut row = 0u64;
    let mut dict: Option<Dict> = None;
    while at < end && row < want.to {
        if Instant::now() > deadline {
            return Err(FsErrorCode::TooLarge);
        }
        let head = read_at(r, at, 64 << 10)?;
        let mut t = Thrift::new(&head);
        let h = t.root().ok_or(FsErrorCode::Damaged)?;
        let kind = h.int(1).ok_or(FsErrorCode::Damaged)?;
        let packed = usize::try_from(h.int(3).unwrap_or(-1)).map_err(|_| FsErrorCode::Damaged)?;
        let size = usize::try_from(h.int(2).unwrap_or(-1)).map_err(|_| FsErrorCode::Damaged)?;
        let body_at = at + t.at as u64;
        let next = body_at.checked_add(packed as u64).ok_or(FsErrorCode::Damaged)?;
        if next > end {
            return Err(FsErrorCode::Damaged);
        }
        at = next;
        let page = match kind {
            0 => h.get(5),
            2 => h.get(7),
            3 => h.get(8),
            _ => continue,
        }
        .ok_or(FsErrorCode::Damaged)?;
        let values = u64::try_from(page.int(1).unwrap_or(-1)).map_err(|_| FsErrorCode::Damaged)?;
        if kind != 2 && (values == 0 || row + values <= want.from) {
            row += values;
            continue;
        }
        if values > PAGE_VALUES || packed > PAGE_BYTES || size > PAGE_BYTES {
            return Err(FsErrorCode::TooLarge);
        }
        let raw = read_at(r, body_at, packed)?;
        if raw.len() < packed {
            return Err(FsErrorCode::Damaged);
        }
        match kind {
            2 => {
                let data = unpack(chunk.codec, &raw, size)?;
                dict = Some(dictionary(c, data, values as usize)?);
            }
            0 => {
                let data = unpack(chunk.codec, &raw, size)?;
                let mut d = data.as_slice();
                let def = if c.max_def > 0 {
                    let n = u32_le(d, 0).ok_or(FsErrorCode::Damaged)? as usize;
                    let levels = d.get(4..4 + n).ok_or(FsErrorCode::Damaged)?;
                    d = &d[4 + n..];
                    Some(Hybrid::new(levels, width(u64::from(c.max_def))))
                } else {
                    None
                };
                data_page(c, page.int(2).unwrap_or(-1), d, def, dict.as_ref(), values, row, want, &mut put)?;
                row += values;
            }
            _ => {
                // V2: levels stay uncompressed in front.
                let def_len = usize::try_from(page.int(5).unwrap_or(0)).map_err(|_| FsErrorCode::Damaged)?;
                let rep_len = usize::try_from(page.int(6).unwrap_or(0)).map_err(|_| FsErrorCode::Damaged)?;
                let levels = rep_len.checked_add(def_len).filter(|n| *n <= raw.len()).ok_or(FsErrorCode::Damaged)?;
                let def_bytes = raw.get(rep_len..levels).ok_or(FsErrorCode::Damaged)?;
                let rest = raw.get(levels..).ok_or(FsErrorCode::Damaged)?;
                let compressed = !matches!(page.get(7), Some(T::Bool(false)));
                let data =
                    if compressed { unpack(chunk.codec, rest, size.saturating_sub(levels))? } else { rest.to_vec() };
                let def = (c.max_def > 0).then(|| Hybrid::new(def_bytes, width(u64::from(c.max_def))));
                data_page(c, page.int(4).unwrap_or(-1), &data, def, dict.as_ref(), values, row, want, &mut put)?;
                row += values;
            }
        }
    }
    if row < want.to { Err(FsErrorCode::Damaged) } else { Ok(()) }
}

fn read_at<R: Read + Seek>(r: &mut R, at: u64, n: usize) -> Result<Vec<u8>> {
    r.seek(SeekFrom::Start(at)).map_err(io)?;
    let mut buf = Vec::new();
    r.take(n as u64).read_to_end(&mut buf).map_err(io)?;
    Ok(buf)
}

fn width(max: u64) -> u32 {
    64 - max.leading_zeros()
}

/// Unpacks a page; the declared size is a limit, not an allocation.
fn unpack(codec: i64, raw: &[u8], size: usize) -> Result<Vec<u8>> {
    let limited = |r: &mut dyn Read| -> Result<Vec<u8>> {
        let mut out = Vec::new();
        r.take(size as u64 + 1).read_to_end(&mut out).map_err(io)?;
        if out.len() > size { Err(FsErrorCode::Damaged) } else { Ok(out) }
    };
    match codec {
        0 => Ok(raw.to_vec()),
        1 => {
            if snap::raw::decompress_len(raw).map_err(|_| FsErrorCode::Damaged)? > size {
                return Err(FsErrorCode::Damaged);
            }
            snap::raw::Decoder::new().decompress_vec(raw).map_err(|_| FsErrorCode::Damaged)
        }
        2 => limited(&mut flate2::read::MultiGzDecoder::new(raw)),
        4 => limited(&mut brotli_decompressor::Decompressor::new(raw, 4096)),
        6 => limited(
            &mut ruzstd::decoding::StreamingDecoder::new_with_max_window_size(raw, PAGE_BYTES as u64)
                .map_err(|_| FsErrorCode::Damaged)?,
        ),
        7 => lz4(raw, size),
        _ => Err(FsErrorCode::Unsupported),
    }
}

/// An LZ4 block.
fn lz4(b: &[u8], size: usize) -> Result<Vec<u8>> {
    let mut out: Vec<u8> = Vec::new();
    let mut p = 0usize;
    let byte = |p: &mut usize| -> Result<usize> {
        let v = *b.get(*p).ok_or(FsErrorCode::Damaged)?;
        *p += 1;
        Ok(usize::from(v))
    };
    while p < b.len() {
        let token = byte(&mut p)?;
        let mut n = token >> 4;
        if n == 15 {
            loop {
                let v = byte(&mut p)?;
                n += v;
                if v != 255 {
                    break;
                }
            }
        }
        out.extend_from_slice(b.get(p..p + n).ok_or(FsErrorCode::Damaged)?);
        p += n;
        if out.len() > size {
            return Err(FsErrorCode::Damaged);
        }
        if p >= b.len() {
            break;
        }
        let back = byte(&mut p)? | byte(&mut p)? << 8;
        let mut m = (token & 15) + 4;
        if token & 15 == 15 {
            loop {
                let v = byte(&mut p)?;
                m += v;
                if v != 255 {
                    break;
                }
            }
        }
        if back == 0 || back > out.len() || out.len() + m > size {
            return Err(FsErrorCode::Damaged);
        }
        for _ in 0..m {
            out.push(out[out.len() - back]);
        }
    }
    Ok(out)
}

/// The RLE and bit-packing hybrid (levels, dictionary indices).
struct Hybrid<'a> {
    b: &'a [u8],
    at: usize,
    width: u32,
    /// Repeats left of `value`, or bit-packed values left from `bits`.
    run: u64,
    value: u64,
    packed: u64,
    bit: usize,
}

impl<'a> Hybrid<'a> {
    fn new(b: &'a [u8], width: u32) -> Hybrid<'a> {
        Hybrid { b, at: 0, width, run: 0, value: 0, packed: 0, bit: 0 }
    }

    fn next(&mut self) -> Option<u64> {
        if self.width == 0 {
            return Some(0);
        }
        if self.width > 32 {
            return None;
        }
        loop {
            if self.run > 0 {
                self.run -= 1;
                return Some(self.value);
            }
            if self.packed > 0 {
                self.packed -= 1;
                let v = bits(self.b, self.bit, self.width)?;
                self.bit += self.width as usize;
                if self.packed == 0 {
                    self.at = self.bit.div_ceil(8);
                }
                return Some(v);
            }
            let mut t = Thrift::new(self.b.get(self.at..)?);
            let h = t.varint()?;
            self.at += t.at;
            if h & 1 == 1 {
                self.packed = (h >> 1).checked_mul(8)?;
                self.bit = self.at * 8;
            } else {
                self.run = h >> 1;
                let n = self.width.div_ceil(8) as usize;
                let raw = self.b.get(self.at..self.at + n)?;
                self.value = raw.iter().rev().fold(0u64, |a, b| a << 8 | u64::from(*b));
                self.at += n;
            }
            if self.run == 0 && self.packed == 0 {
                return None;
            }
        }
    }
}

/// `width` bits at a bit offset, little-endian (at most 64; past the end is an error).
fn bits(b: &[u8], at: usize, width: u32) -> Option<u64> {
    let mut v = 0u64;
    let mut got = 0u32;
    let mut at = at;
    while got < width {
        let byte = u64::from(*b.get(at / 8)?);
        let off = (at % 8) as u32;
        let take = (8 - off).min(width - got);
        v |= (byte >> off & ((1u64 << take) - 1)) << got;
        got += take;
        at += take as usize;
    }
    Some(v)
}

/// The size of a plain value of a fixed-size type.
fn fixed(c: &Column) -> Option<usize> {
    match c.kind {
        1 | 4 => Some(4),
        2 | 5 => Some(8),
        3 => Some(12),
        7 if c.len > 0 => Some(c.len),
        _ => None,
    }
}

fn plain<'a>(c: &Column, b: &'a [u8]) -> Option<V<'a>> {
    Some(match c.kind {
        1 => V::Int(i64::from(u32_le(b, 0)?.cast_signed())),
        2 => V::Int(u64_le(b, 0)?.cast_signed()),
        4 => V::F32(f32::from_bits(u32_le(b, 0)?)),
        5 => V::F64(f64_le(b, 0)?),
        _ => V::Bytes(b),
    })
}

fn dictionary(c: &Column, data: Vec<u8>, values: usize) -> Result<Dict> {
    if values > DICT_VALUES {
        return Err(FsErrorCode::TooLarge);
    }
    let mut at = Vec::new();
    let mut p = 0usize;
    for _ in 0..values {
        let (from, n) = match fixed(c) {
            Some(n) => (p, n),
            None if c.kind == 6 => (p + 4, u32_le(&data, p).ok_or(FsErrorCode::Damaged)? as usize),
            None => return Err(FsErrorCode::Unsupported),
        };
        let end = from.checked_add(n).filter(|e| *e <= data.len()).ok_or(FsErrorCode::Damaged)?;
        at.push((from as u32, n as u32));
        p = end;
    }
    Ok(Dict { data, at })
}

/// The values of a page, in order.
enum Values<'a> {
    Plain { b: &'a [u8], p: usize },
    Bool { b: &'a [u8], bit: usize },
    RleBool(Hybrid<'a>),
    Dict { idx: Hybrid<'a>, dict: &'a Dict },
    Ints(std::vec::IntoIter<i64>),
    Strings { b: &'a [u8], ranges: std::vec::IntoIter<(usize, usize)> },
    Owned { data: Vec<Vec<u8>>, i: usize },
}

#[allow(clippy::too_many_arguments)]
fn data_page(
    c: &Column,
    encoding: i64,
    b: &[u8],
    mut def: Option<Hybrid<'_>>,
    dict: Option<&Dict>,
    count: u64,
    first: u64,
    want: &Want,
    put: &mut impl FnMut(usize, Option<String>),
) -> Result<()> {
    let mut values = match encoding {
        0 if c.kind == 0 => Values::Bool { b, bit: 0 },
        0 => Values::Plain { b, p: 0 },
        2 | 8 => {
            let dict = dict.ok_or(FsErrorCode::Damaged)?;
            match b.split_first() {
                Some((w, rest)) => Values::Dict { idx: Hybrid::new(rest, u32::from(*w)), dict },
                // Every value is null.
                None => Values::Plain { b: &[], p: 0 },
            }
        }
        3 if c.kind == 0 => {
            let n = u32_le(b, 0).ok_or(FsErrorCode::Damaged)? as usize;
            Values::RleBool(Hybrid::new(b.get(4..4 + n).ok_or(FsErrorCode::Damaged)?, 1))
        }
        5 if matches!(c.kind, 1 | 2) => Values::Ints(delta(b, count as usize)?.0.into_iter()),
        6 if c.kind == 6 => {
            let (lens, used) = delta(b, count as usize)?;
            let rest = b.get(used..).ok_or(FsErrorCode::Damaged)?;
            Values::Strings { b: rest, ranges: ranges(&lens, rest.len())?.into_iter() }
        }
        7 if matches!(c.kind, 6 | 7) => Values::Owned { data: delta_strings(b, count as usize)?, i: 0 },
        _ => return Err(FsErrorCode::Unsupported),
    };
    for i in 0..count {
        let row = first + i;
        if row >= want.to {
            break;
        }
        let present = match &mut def {
            Some(d) => d.next().ok_or(FsErrorCode::Damaged)? == u64::from(c.max_def),
            None => true,
        };
        let v = if present { Some(next(c, &mut values)?) } else { None };
        if row >= want.from {
            // A value is turned into text only when it is wanted.
            put((row - want.from) as usize, v.map(|v| show(c, v)));
        }
    }
    Ok(())
}

fn next<'a>(c: &Column, values: &'a mut Values<'_>) -> Result<V<'a>> {
    let bad = FsErrorCode::Damaged;
    Ok(match values {
        Values::Plain { b, p } => {
            let (from, n) = match fixed(c) {
                Some(n) => (*p, n),
                None => (*p + 4, u32_le(b, *p).ok_or(bad)? as usize),
            };
            let end = from.checked_add(n).ok_or(bad)?;
            let raw = b.get(from..end).ok_or(bad)?;
            *p = end;
            plain(c, raw).ok_or(bad)?
        }
        Values::Bool { b, bit } => {
            let v = bits(b, *bit, 1).ok_or(bad)?;
            *bit += 1;
            V::Bool(v == 1)
        }
        Values::RleBool(h) => V::Bool(h.next().ok_or(bad)? == 1),
        Values::Dict { idx, dict } => {
            let i = idx.next().ok_or(bad)? as usize;
            let (at, n) = *dict.at.get(i).ok_or(bad)?;
            plain(c, dict.data.get(at as usize..(at + n) as usize).ok_or(bad)?).ok_or(bad)?
        }
        Values::Ints(v) => V::Int(v.next().ok_or(bad)?),
        Values::Strings { b, ranges } => {
            let (a, z) = ranges.next().ok_or(bad)?;
            V::Bytes(b.get(a..z).ok_or(bad)?)
        }
        Values::Owned { data, i } => {
            let v = data.get(*i).ok_or(bad)?;
            *i += 1;
            V::Bytes(v)
        }
    })
}

/// DELTA_BINARY_PACKED: the values and the bytes used.
fn delta(b: &[u8], max: usize) -> Result<(Vec<i64>, usize)> {
    let bad = || FsErrorCode::Damaged;
    let mut t = Thrift::new(b);
    let block = t.varint().ok_or_else(bad)? as usize;
    let minis = t.varint().ok_or_else(bad)? as usize;
    let total = t.varint().ok_or_else(bad)? as usize;
    let first = t.zigzag().ok_or_else(bad)?;
    if minis == 0 || minis > 512 || block == 0 || block > 1 << 20 || !block.is_multiple_of(minis) || total > max {
        return Err(FsErrorCode::Damaged);
    }
    let per = block / minis;
    if !per.is_multiple_of(8) {
        return Err(FsErrorCode::Damaged);
    }
    let mut out = Vec::new();
    if total == 0 {
        return Ok((out, t.at));
    }
    out.push(first);
    let mut last = first;
    while out.len() < total {
        let min = t.zigzag().ok_or_else(bad)?;
        let widths: Vec<u8> = (0..minis).map(|_| t.byte()).collect::<Option<_>>().ok_or_else(bad)?;
        for w in widths {
            if out.len() >= total {
                break;
            }
            if w > 64 {
                return Err(FsErrorCode::Damaged);
            }
            let n = per / 8 * usize::from(w);
            let raw = b.get(t.at..t.at.checked_add(n).ok_or_else(bad)?).ok_or_else(bad)?;
            t.at += n;
            for i in 0..per {
                if out.len() >= total {
                    break;
                }
                let d = bits(raw, i * usize::from(w), u32::from(w)).ok_or_else(bad)?;
                last = last.wrapping_add(min).wrapping_add(d.cast_signed());
                out.push(last);
            }
        }
    }
    Ok((out, t.at))
}

fn ranges(lens: &[i64], size: usize) -> Result<Vec<(usize, usize)>> {
    let mut at = 0usize;
    lens.iter()
        .map(|n| {
            let n = usize::try_from(*n).map_err(|_| FsErrorCode::Damaged)?;
            let end = at.checked_add(n).filter(|e| *e <= size).ok_or(FsErrorCode::Damaged)?;
            let r = (at, end);
            at = end;
            Ok(r)
        })
        .collect()
}

/// DELTA_BYTE_ARRAY: shared prefixes, then suffixes.
fn delta_strings(b: &[u8], max: usize) -> Result<Vec<Vec<u8>>> {
    let (prefixes, used) = delta(b, max)?;
    let rest = b.get(used..).ok_or(FsErrorCode::Damaged)?;
    let (lens, used) = delta(rest, max)?;
    let rest = rest.get(used..).ok_or(FsErrorCode::Damaged)?;
    let spans = ranges(&lens, rest.len())?;
    let mut out: Vec<Vec<u8>> = Vec::new();
    let mut total = 0usize;
    for (p, (a, z)) in prefixes.iter().zip(spans) {
        let p = usize::try_from(*p).map_err(|_| FsErrorCode::Damaged)?;
        let mut v = out.last().map_or(&[][..], |l| l.as_slice()).get(..p).ok_or(FsErrorCode::Damaged)?.to_vec();
        v.extend_from_slice(rest.get(a..z).ok_or(FsErrorCode::Damaged)?);
        total += v.len();
        // Prefixes repeat a long value for nothing: the sum is bounded.
        if total > PAGE_BYTES * 2 {
            return Err(FsErrorCode::TooLarge);
        }
        out.push(v);
    }
    Ok(out)
}

fn decimal(v: i128, scale: u32) -> String {
    if scale == 0 {
        return v.to_string();
    }
    let s = format!("{:0>width$}", v.unsigned_abs(), width = scale as usize + 1);
    let (a, b) = s.split_at(s.len() - scale as usize);
    format!("{}{a}.{b}", if v < 0 { "-" } else { "" })
}

fn clock(v: i64, per: i64) -> Option<String> {
    (v >= 0).then(|| text::timestamp(v, per)).flatten().and_then(|s| s.split_once(' ').map(|(_, t)| t.to_string()))
}

fn show(c: &Column, v: V<'_>) -> String {
    match v {
        V::Bool(b) => if b { "true" } else { "false" }.to_string(),
        V::F32(f) => {
            // The shortest text that reads back as the same f32.
            if f.is_finite() { format!("{f}") } else { text::number(f64::from(f)) }
        }
        V::F64(f) => text::number(f),
        V::Int(i) => match c.show {
            Show::Unsigned if c.kind == 1 => (i as i32).cast_unsigned().to_string(),
            Show::Unsigned => i.cast_unsigned().to_string(),
            Show::Date => text::civil(i).map_or_else(|| i.to_string(), |(y, m, d)| format!("{y:04}-{m:02}-{d:02}")),
            Show::Timestamp(per) => text::timestamp(i, per).unwrap_or_else(|| i.to_string()),
            Show::Time(per) => clock(i, per).unwrap_or_else(|| i.to_string()),
            Show::Decimal(s) => decimal(i128::from(i), s),
            _ => i.to_string(),
        },
        V::Bytes(b) => match c.show {
            Show::Utf8 => {
                let mut s = String::from_utf8_lossy(&b[..b.len().min(VALUE_CAP * 4)]).into_owned();
                crate::cut(&mut s, VALUE_CAP);
                s
            }
            Show::Decimal(scale) if b.len() <= 16 && !b.is_empty() => {
                let sign = if b[0] & 0x80 != 0 { -1i128 } else { 0 };
                decimal(b.iter().fold(sign, |a, x| a << 8 | i128::from(*x)), scale)
            }
            Show::Uuid if b.len() == 16 => {
                let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
                format!("{}-{}-{}-{}-{}", &h[..8], &h[8..12], &h[12..16], &h[16..20], &h[20..])
            }
            // INT96: nanoseconds of the day, then the Julian day.
            _ if c.kind == 3 && b.len() == 12 => {
                let (nanos, day) = (u64_le(b, 0).unwrap_or(0), u32_le(b, 8).unwrap_or(0));
                (i64::from(day) - 2_440_588)
                    .checked_mul(86_400)
                    .and_then(|s| s.checked_add((nanos / 1_000_000_000).cast_signed()))
                    .and_then(|s| text::timestamp(s, 1))
                    .unwrap_or_default()
            }
            // Bytes that are text show as text.
            _ => match std::str::from_utf8(b) {
                Ok(s) if !s.chars().any(|c| c.is_control() && c != '\n' && c != '\t') => {
                    let mut s = s.to_string();
                    crate::cut(&mut s, VALUE_CAP);
                    s
                }
                _ => format!("‹bytes, {} B›", b.len()),
            },
        },
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::io::Cursor;

    use super::*;

    /// Written with the `parquet` crate (snappy, dictionary and plain pages; see
    /// tests/fixtures/README.md).
    const SNAPPY: &[u8] = include_bytes!("../tests/fixtures/sample.snappy.parquet");
    const ZSTD_V2: &[u8] = include_bytes!("../tests/fixtures/sample.zstd-v2.parquet");

    fn s(v: &str) -> Option<String> {
        Some(v.to_string())
    }

    #[test]
    fn reads_what_the_parquet_crate_writes() {
        for bytes in [SNAPPY, ZSTD_V2] {
            let mut c = Cursor::new(bytes);
            let p = Parquet::open(&mut c).unwrap();
            let t = p.tables();
            assert_eq!(t.tables[0].rows, Some(1000));
            let names: Vec<&str> = t.tables[0].columns.iter().map(|c| c.name.as_str()).collect();
            assert_eq!(names, ["id", "name", "score", "ok", "day", "at", "price", "big"]);
            assert_eq!(t.tables[0].columns[1].type_name, "BYTE_ARRAY (UTF8)");
            let page = p.page(&mut c, 0, 3).unwrap();
            assert!(page.notes.is_empty(), "{:?}", page.notes);
            assert_eq!(
                page.rows[0],
                [s("0"), s("name 0"), s("0"), s("true"), s("2024-03-01"), s("2023-11-14 22:13:20"), s("0.00"), s("0")]
            );
            assert_eq!(page.rows[1][1], None, "every seventh name from 1 is null");
            assert_eq!(page.rows[2][2], s("1"));
            let page = p.page(&mut c, 998, 100).unwrap();
            assert_eq!(page.rows.len(), 2);
            assert_eq!(page.rows[1][0], s("999"));
            assert_eq!(page.rows[1][6], s("9.99"));
            assert_eq!(page.rows[1][7], s("1998000"));
            // Any window gives the same rows.
            let all = p.page(&mut c, 490, 20).unwrap();
            let one = p.page(&mut c, 500, 1).unwrap();
            assert_eq!(all.rows[10], one.rows[0]);
        }
    }

    #[test]
    fn broken_files_never_panic() {
        let small = SNAPPY;
        for n in (0..small.len()).step_by(211) {
            let _ = Parquet::open(&mut Cursor::new(&small[..n]));
        }
        // The footer and the page headers are where the sizes are.
        let footer = small.len() - 8 - u32_le(small, small.len() - 8).unwrap() as usize;
        for i in (footer..small.len()).chain(0..400) {
            for v in [0u8, 0xFF, small[i] ^ 0x15] {
                let mut bad = small.to_vec();
                bad[i] = v;
                let mut c = Cursor::new(&bad[..]);
                if let Ok(p) = Parquet::open(&mut c) {
                    let _ = p.tables();
                    let _ = p.page(&mut c, 0, 2);
                }
            }
        }
        assert_eq!(Parquet::open(&mut Cursor::new(&b"PAR1PAR1"[..])).err(), Some(FsErrorCode::Damaged));
        assert_eq!(
            Parquet::open(&mut Cursor::new(&b"PAR1\x00\x00\x00\x00PARE"[..])).err(),
            Some(FsErrorCode::Encrypted)
        );
        // A footer of 4 GB.
        assert_eq!(
            Parquet::open(&mut Cursor::new(&b"PAR1\xFF\xFF\xFF\xFFPAR1"[..])).err(),
            Some(FsErrorCode::TooLarge)
        );
    }

    #[test]
    fn thrift_lists_and_depth_are_bounded() {
        // A list that claims 2^60 items.
        let b = [0x19, 0xFC, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x0F];
        assert!(Thrift::new(&b).root().is_none());
        // Structs in structs.
        assert!(Thrift::new(&[0x1C; 10_000]).root().is_none());
    }

    #[test]
    fn lz4_blocks() {
        assert_eq!(lz4(&[0x50, b'h', b'e', b'l', b'l', b'o'], 5).unwrap(), b"hello");
        // "ab" then 8 bytes back by 2.
        assert_eq!(lz4(&[0x24, b'a', b'b', 2, 0], 100).unwrap(), b"ababababab");
        assert!(lz4(&[0x24, b'a', b'b', 9, 0], 100).is_err());
        assert!(lz4(&[0x24, b'a', b'b', 2, 0], 5).is_err());
        assert!(lz4(&[0xF0], 5).is_err());
    }

    #[test]
    fn decimals() {
        assert_eq!(decimal(-5, 2), "-0.05");
        assert_eq!(decimal(12345, 2), "123.45");
        assert_eq!(decimal(7, 0), "7");
    }
}
