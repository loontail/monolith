//! Walking a tar stream: ustar, GNU long names and PAX paths, with caps. Entries are visited in
//! order and skipped by reading, so a compressed tar is bounded by what it unpacks to and by
//! time, whatever its headers claim. Written here because the `tar` crate reads a GNU long name
//! of any length into memory.

use std::io::Read;
use std::time::Instant;

use monolith_core::workspace::FsErrorCode;

use crate::Result;

/// Bytes of a long name or a PAX header kept.
const META_CAP: u64 = 64 << 10;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TarEntry {
    pub name: String,
    pub size: u64,
    pub mtime_ms: Option<i64>,
    pub kind: TarKind,
    pub link: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TarKind {
    #[default]
    File,
    Dir,
    Link,
    Other,
}

/// What the visitor wants next.
pub enum Step {
    Next,
    Stop,
}

/// Limits of one walk.
pub struct Limits {
    /// Bytes read from the (unpacked) stream.
    pub bytes: u64,
    pub entries: usize,
    pub deadline: Instant,
}

/// How a walk ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum End {
    /// At the archive's end, or the visitor stopped it.
    Done,
    /// At a limit.
    Limit,
    /// The stream broke off or a header makes no sense.
    Broken,
}

/// Whether a block looks like a tar header (its checksum fits).
pub fn is_header(block: &[u8]) -> bool {
    if block.len() < 512 || block.iter().all(|b| *b == 0) {
        return false;
    }
    let Some(want) = octal(&block[148..156]) else { return false };
    let sum: u64 =
        block[..512].iter().enumerate().map(|(i, b)| if (148..156).contains(&i) { 32 } else { u64::from(*b) }).sum();
    sum == want
}

fn octal(field: &[u8]) -> Option<u64> {
    // Base 256, for sizes above 8 GiB.
    if field.first().is_some_and(|b| b & 0x80 != 0) {
        let mut v: u64 = 0;
        for (i, b) in field.iter().enumerate() {
            let b = if i == 0 { b & 0x7F } else { *b };
            v = v.checked_mul(256)?.checked_add(u64::from(b))?;
        }
        return Some(v);
    }
    let s = std::str::from_utf8(field).ok()?.trim_matches(|c: char| c == '\0' || c == ' ');
    if s.is_empty() { Some(0) } else { u64::from_str_radix(s, 8).ok() }
}

fn text(field: &[u8]) -> String {
    let end = field.iter().position(|b| *b == 0).unwrap_or(field.len());
    String::from_utf8_lossy(&field[..end]).into_owned()
}

struct Counted<'a> {
    inner: &'a mut dyn Read,
    left: u64,
    hit: bool,
}

impl Read for Counted<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.left == 0 {
            self.hit = true;
            return Ok(0);
        }
        let n = usize::try_from(self.left).unwrap_or(usize::MAX).min(buf.len());
        let got = self.inner.read(&mut buf[..n])?;
        self.left -= got as u64;
        Ok(got)
    }
}

/// Fills `buf`; false at a clean end (nothing read).
fn fill(r: &mut Counted<'_>, buf: &mut [u8]) -> std::result::Result<bool, End> {
    let mut got = 0;
    while got < buf.len() {
        match r.read(&mut buf[got..]) {
            Ok(0) if got == 0 && !r.hit => return Ok(false),
            Ok(0) => return Err(if r.hit { End::Limit } else { End::Broken }),
            Ok(n) => got += n,
            Err(_) => return Err(End::Broken),
        }
    }
    Ok(true)
}

fn skip(r: &mut Counted<'_>, mut n: u64, deadline: Instant) -> std::result::Result<(), End> {
    let mut buf = vec![0u8; 64 << 10];
    while n > 0 {
        let want = usize::try_from(n).unwrap_or(usize::MAX).min(buf.len());
        match r.read(&mut buf[..want]) {
            Ok(0) => return Err(if r.hit { End::Limit } else { End::Broken }),
            Ok(k) => n -= k as u64,
            Err(_) => return Err(End::Broken),
        }
        if Instant::now() > deadline {
            return Err(End::Limit);
        }
    }
    Ok(())
}

/// Walks the entries. `visit` gets each entry and a reader over its data (read or not).
pub fn walk(
    r: &mut dyn Read,
    limits: &Limits,
    mut visit: impl FnMut(usize, &TarEntry, &mut dyn Read) -> Result<Step>,
) -> Result<End> {
    let mut r = Counted { inner: r, left: limits.bytes, hit: false };
    let mut block = [0u8; 512];
    let mut long_name: Option<String> = None;
    let mut long_link: Option<String> = None;
    let mut pax: Vec<(String, String)> = Vec::new();
    let mut index = 0usize;
    let mut meta_run = 0usize;
    loop {
        if index >= limits.entries || Instant::now() > limits.deadline {
            return Ok(End::Limit);
        }
        match fill(&mut r, &mut block) {
            Ok(true) => {}
            Ok(false) => return Ok(End::Done),
            Err(e) => return Ok(e),
        }
        if block.iter().all(|b| *b == 0) {
            return Ok(End::Done);
        }
        if !is_header(&block) {
            return if index == 0 { Err(FsErrorCode::Damaged) } else { Ok(End::Broken) };
        }
        let Some(mut size) = octal(&block[124..136]) else { return Ok(End::Broken) };
        let flag = block[156];
        let padded = |n: u64| n.saturating_add(511) & !511;
        if matches!(flag, b'L' | b'K' | b'x' | b'g') {
            meta_run += 1;
            if meta_run > 16 {
                return Ok(End::Broken);
            }
            let mut data = Vec::new();
            let keep = size.min(META_CAP);
            if (&mut r).take(keep).read_to_end(&mut data).is_err() || (data.len() as u64) < keep {
                return Ok(if r.hit { End::Limit } else { End::Broken });
            }
            if let Err(e) = skip(&mut r, padded(size) - keep, limits.deadline) {
                return Ok(e);
            }
            match flag {
                b'L' => long_name = Some(text(&data)),
                b'K' => long_link = Some(text(&data)),
                b'x' => pax = pax_records(&data),
                _ => {}
            }
            continue;
        }
        meta_run = 0;
        let field = |k: &str| pax.iter().rev().find(|(n, _)| n == k).map(|(_, v)| v.clone());
        if let Some(v) = field("size").and_then(|v| v.parse::<u64>().ok()) {
            size = v;
        }
        let prefix = if &block[257..263] == b"ustar\0" { text(&block[345..500]) } else { String::new() };
        let plain = text(&block[0..100]);
        let name = field("path")
            .or_else(|| long_name.take())
            .unwrap_or_else(|| if prefix.is_empty() { plain.clone() } else { format!("{prefix}/{plain}") });
        let link = field("linkpath").or_else(|| long_link.take()).unwrap_or_else(|| text(&block[157..257]));
        let kind = match flag {
            b'0' | 0 | b'7' if name.ends_with('/') => TarKind::Dir,
            b'0' | 0 | b'7' => TarKind::File,
            b'5' => TarKind::Dir,
            b'1' | b'2' => TarKind::Link,
            _ => TarKind::Other,
        };
        let entry = TarEntry {
            name,
            size,
            mtime_ms: octal(&block[136..148]).and_then(|s| i64::try_from(s).ok()).and_then(|s| s.checked_mul(1000)),
            kind,
            link: (kind == TarKind::Link).then_some(link),
        };
        long_name = None;
        long_link = None;
        pax.clear();
        // Links and folders carry no data, whatever their size field says.
        let data_len = if matches!(flag, b'1' | b'2' | b'3' | b'4' | b'5' | b'6') { 0 } else { size };
        let (step, left) = {
            let mut data = (&mut r).take(data_len);
            let step = visit(index, &entry, &mut data)?;
            (step, data.limit())
        };
        if matches!(step, Step::Stop) {
            return Ok(End::Done);
        }
        if let Err(e) = skip(&mut r, left.saturating_add(padded(data_len) - data_len), limits.deadline) {
            return Ok(e);
        }
        index += 1;
    }
}

/// `"<len> key=value\n"` records.
fn pax_records(data: &[u8]) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut rest = data;
    while let Some(sp) = rest.iter().position(|b| *b == b' ') {
        let Some(len) = std::str::from_utf8(&rest[..sp]).ok().and_then(|s| s.parse::<usize>().ok()) else { break };
        let Some(rec) = rest.get(sp + 1..len) else { break };
        let rec = rec.strip_suffix(b"\n").unwrap_or(rec);
        if let Some(eq) = rec.iter().position(|b| *b == b'=') {
            out.push((
                String::from_utf8_lossy(&rec[..eq]).into_owned(),
                String::from_utf8_lossy(&rec[eq + 1..]).into_owned(),
            ));
        }
        rest = &rest[len..];
        if out.len() >= 64 {
            break;
        }
    }
    out
}

#[cfg(test)]
pub(crate) mod fixture {
    /// A ustar header and its padded data.
    pub fn entry(name: &str, flag: u8, data: &[u8], claim: Option<u64>) -> Vec<u8> {
        let mut h = [0u8; 512];
        h[..name.len().min(100)].copy_from_slice(&name.as_bytes()[..name.len().min(100)]);
        h[100..108].copy_from_slice(b"0000644\0");
        let size = claim.unwrap_or(data.len() as u64);
        h[124..136].copy_from_slice(format!("{size:011o}\0").as_bytes());
        h[136..148].copy_from_slice(b"14000000000\0");
        h[156] = flag;
        h[257..263].copy_from_slice(b"ustar\0");
        h[148..156].copy_from_slice(b"        ");
        let sum: u32 = h.iter().map(|b| u32::from(*b)).sum();
        h[148..156].copy_from_slice(format!("{sum:06o}\0 ").as_bytes());
        let mut out = h.to_vec();
        out.extend_from_slice(data);
        out.resize(out.len().div_ceil(512) * 512, 0);
        out
    }

    pub fn archive(entries: &[Vec<u8>]) -> Vec<u8> {
        let mut out: Vec<u8> = entries.concat();
        out.extend_from_slice(&[0; 1024]);
        out
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::time::Duration;

    use super::fixture::{archive, entry};
    use super::*;

    fn limits(bytes: u64) -> Limits {
        Limits { bytes, entries: 1000, deadline: Instant::now() + Duration::from_secs(20) }
    }

    fn list(bytes: &[u8]) -> (Vec<TarEntry>, Result<End>) {
        let mut out = Vec::new();
        let end = walk(&mut &bytes[..], &limits(1 << 30), |_, e, _| {
            out.push(e.clone());
            Ok(Step::Next)
        });
        (out, end)
    }

    #[test]
    fn lists_files_folders_and_links() {
        let mut link = entry("l", b'2', b"", None);
        link[157..163].copy_from_slice(b"target");
        link[148..156].copy_from_slice(b"        ");
        let sum: u32 = link[..512].iter().map(|b| u32::from(*b)).sum();
        link[148..156].copy_from_slice(format!("{sum:06o}\0 ").as_bytes());
        let t = archive(&[entry("d/", b'5', b"", None), entry("d/a.txt", b'0', b"hello", None), link]);
        let (es, end) = list(&t);
        assert_eq!(end, Ok(End::Done));
        assert_eq!(es.iter().map(|e| e.kind).collect::<Vec<_>>(), [TarKind::Dir, TarKind::File, TarKind::Link]);
        assert_eq!((es[1].name.as_str(), es[1].size), ("d/a.txt", 5));
        assert_eq!(es[2].link.as_deref(), Some("target"));
    }

    #[test]
    fn long_and_pax_names() {
        let long = format!("{}/file.txt", "x".repeat(150));
        let mut data = long.clone().into_bytes();
        data.push(0);
        let pax = "27 path=из pax/имя.txt\n";
        let pax = format!("{} {}", pax.len(), &pax[3..]);
        let t = archive(&[
            entry("././@LongLink", b'L', &data, None),
            entry("short", b'0', b"1", None),
            entry("pax", b'x', pax.as_bytes(), None),
            entry("other", b'0', b"2", None),
        ]);
        let (es, _) = list(&t);
        assert_eq!(es.len(), 2);
        assert_eq!(es[0].name, long);
        assert_eq!(es[1].name, "из pax/имя.txt");
    }

    #[test]
    fn a_huge_long_name_is_cut_and_a_claimed_size_is_not_allocated() {
        let t = archive(&[entry("././@LongLink", b'L', &vec![b'a'; 1 << 20], None), entry("s", b'0', b"1", None)]);
        let (es, _) = list(&t);
        assert_eq!(es[0].name.len() as u64, META_CAP);
        // A file that claims 1 TiB: the walk ends where the data ends.
        let t = archive(&[entry("big", b'0', b"abc", Some(1 << 32))]);
        let (es, end) = list(&t);
        assert_eq!((es.len(), end), (1, Ok(End::Broken)));
        // A chain of long-name records ends.
        let many: Vec<Vec<u8>> = (0..40).map(|_| entry("././@LongLink", b'L', b"x", None)).collect();
        assert_eq!(list(&archive(&many)).1, Ok(End::Broken));
    }

    #[test]
    fn the_walk_stops_at_its_byte_limit() {
        let t = archive(&[entry("a", b'0', &vec![1u8; 100_000], None), entry("b", b'0', b"x", None)]);
        let mut seen = 0;
        let end = walk(&mut &t[..], &limits(10_000), |_, _, _| {
            seen += 1;
            Ok(Step::Next)
        });
        assert_eq!((seen, end), (1, Ok(End::Limit)));
    }

    #[test]
    fn broken_archives_never_panic() {
        let t = archive(&[entry("a", b'0', b"hello", None), entry("pax", b'x', b"9 a=b\n\n\n", None)]);
        for i in 0..t.len().min(1600) {
            let _ = list(&t[..i]);
            for v in [0u8, 0xFF, b'9'] {
                let mut bad = t.clone();
                bad[i] = v;
                let _ = list(&bad);
            }
        }
        assert_eq!(list(b"not a tar").1, Ok(End::Broken));
        assert_eq!(list(&[7u8; 2048]).1, Err(FsErrorCode::Damaged));
    }
}
