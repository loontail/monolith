//! Reading zip files: the central directory and single entries, from any `Read + Seek`, so an
//! archive of gigabytes is listed by reading its end only. Written here instead of taken from
//! the `zip` crate because every count and size has to be capped before anything is allocated
//! (that crate reads a whole central directory and unpacks an entry to whatever it holds).
//! Stored, deflated and zstd entries, encrypted ones with the user's password (ZipCrypto and
//! WinZip AES, `zipcrypt.rs`); nothing is ever written.

use std::io::{Read, Seek, SeekFrom};
use std::time::Instant;

use monolith_core::workspace::FsErrorCode;

use crate::archive::{SCAN_TIME, Secret};
use crate::zipcrypt::{self, Checked};
use crate::{Result, u16_le, u32_le, u64_le};

/// Bytes of a central directory read at most.
const DIRECTORY_CAP: u64 = 64 << 20;
/// The end-of-directory record with the longest comment.
const EOCD_MAX: u64 = 22 + 65_535;
/// The largest zstd window an entry may ask for.
const ZSTD_WINDOW: u64 = 32 << 20;
/// The method of a WinZip AES entry (the real one is in its extra field).
const AES_METHOD: u16 = 99;

/// A WinZip AES entry's extra field.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WinZipAes {
    /// 1 (AE-1: the CRC is kept) or 2 (AE-2: it is not).
    pub version: u16,
    /// 1, 2 or 3: 128, 192 or 256 bits.
    pub strength: u8,
    /// How the data is packed under the encryption.
    pub method: u16,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ZipEntry {
    pub name: String,
    pub flags: u16,
    pub method: u16,
    pub packed: u64,
    /// What the directory says it unpacks to (a claim).
    pub size: u64,
    pub mtime_ms: Option<i64>,
    /// A symbolic link (its content is the target).
    pub link: bool,
    pub crc: u32,
    /// The DOS time as stored (ZipCrypto checks its high byte with a data descriptor).
    pub dos_time: u16,
    pub aes: Option<WinZipAes>,
    offset: u64,
}

impl ZipEntry {
    pub fn is_dir(&self) -> bool {
        self.name.ends_with('/') || self.name.ends_with('\\')
    }

    pub fn encrypted(&self) -> bool {
        self.flags & 0x0041 != 0
    }

    /// How its bytes are packed: under WinZip AES, the method its extra field names.
    fn packing(&self) -> u16 {
        match self.aes {
            Some(a) if self.method == AES_METHOD => a.method,
            _ => self.method,
        }
    }

    /// Stored, deflated or zstd, and not encrypted, or encrypted the way a password opens here
    /// (ZipCrypto, WinZip AES; not PKWARE's strong encryption).
    pub fn known(&self) -> bool {
        let scheme = !self.encrypted()
            || (self.flags & 0x0040 == 0 && (self.method != AES_METHOD || self.aes.is_some_and(|a| a.strength <= 3)));
        matches!(self.packing(), 0 | 8 | 93) && scheme
    }

    /// Its bytes unpack here without a password.
    pub fn readable(&self) -> bool {
        self.known() && !self.encrypted()
    }
}

#[derive(Clone, Debug, Default)]
pub struct ZipDir {
    pub entries: Vec<ZipEntry>,
    /// Entries the end record declares.
    pub declared: u64,
    /// Not every entry is in `entries`.
    pub truncated: bool,
    /// Bytes before the archive (a self-extracting stub).
    base: u64,
}

impl ZipDir {
    /// Bytes come before the archive (a self-extracting program).
    pub fn has_stub(&self) -> bool {
        self.base > 0
    }
}

fn io(_: std::io::Error) -> FsErrorCode {
    FsErrorCode::Damaged
}

fn read_at<R: Read + Seek>(r: &mut R, at: u64, len: usize) -> Result<Vec<u8>> {
    r.seek(SeekFrom::Start(at)).map_err(io)?;
    let mut buf = Vec::new();
    r.take(len as u64).read_to_end(&mut buf).map_err(io)?;
    Ok(buf)
}

/// Reads the central directory: at most `max` entries.
pub fn read_dir<R: Read + Seek>(r: &mut R, max: usize) -> Result<ZipDir> {
    let len = r.seek(SeekFrom::End(0)).map_err(io)?;
    let tail_at = len.saturating_sub(EOCD_MAX);
    let tail = read_at(r, tail_at, EOCD_MAX as usize)?;
    // The last record whose comment fits in what is left.
    let at = (0..tail.len().saturating_sub(21))
        .rev()
        .find(|&i| {
            tail[i..].starts_with(b"PK\x05\x06")
                && u16_le(&tail, i + 20).is_some_and(|c| i + 22 + c as usize <= tail.len())
        })
        .ok_or(FsErrorCode::Damaged)?;
    let eocd_at = tail_at + at as u64;
    let field16 = |o: usize| u16_le(&tail, at + o).map(u64::from).ok_or(FsErrorCode::Damaged);
    let field32 = |o: usize| u32_le(&tail, at + o).map(u64::from).ok_or(FsErrorCode::Damaged);
    let (mut count, mut size, mut offset) = (field16(10)?, field32(12)?, field32(16)?);
    let mut end_at = eocd_at;
    // Zip64: the locator sits right before.
    if (count == 0xFFFF || size == 0xFFFF_FFFF || offset == 0xFFFF_FFFF) && eocd_at >= 20 {
        let loc = read_at(r, eocd_at - 20, 20)?;
        if loc.starts_with(b"PK\x06\x07") {
            let rec_at = u64_le(&loc, 8).ok_or(FsErrorCode::Damaged)?;
            let rec = read_at(r, rec_at, 56)?;
            if rec.len() == 56 && rec.starts_with(b"PK\x06\x06") {
                count = u64_le(&rec, 32).ok_or(FsErrorCode::Damaged)?;
                size = u64_le(&rec, 40).ok_or(FsErrorCode::Damaged)?;
                offset = u64_le(&rec, 48).ok_or(FsErrorCode::Damaged)?;
                end_at = rec_at;
            }
        }
    }
    // A stub before the archive moves everything by the same distance.
    let base = end_at.checked_sub(size).and_then(|start| start.checked_sub(offset)).ok_or(FsErrorCode::Damaged)?;
    let dir_at = base.checked_add(offset).ok_or(FsErrorCode::Damaged)?;
    let buf = read_at(r, dir_at, size.min(DIRECTORY_CAP) as usize)?;
    let mut entries = Vec::new();
    let mut p = 0usize;
    while entries.len() < max {
        let Some(h) = buf.get(p..p + 46) else { break };
        if !h.starts_with(b"PK\x01\x02") {
            break;
        }
        let n = u16_le(h, 28).unwrap_or(0) as usize;
        let x = u16_le(h, 30).unwrap_or(0) as usize;
        let c = u16_le(h, 32).unwrap_or(0) as usize;
        let (Some(name), Some(extra)) = (buf.get(p + 46..p + 46 + n), buf.get(p + 46 + n..p + 46 + n + x)) else {
            break;
        };
        entries.push(entry(h, name, extra));
        p += 46 + n + x + c;
    }
    if entries.is_empty() && count > 0 {
        return Err(FsErrorCode::Damaged);
    }
    let truncated = (entries.len() as u64) < count || size > DIRECTORY_CAP;
    Ok(ZipDir { entries, declared: count, truncated, base })
}

fn entry(h: &[u8], name: &[u8], extra: &[u8]) -> ZipEntry {
    let flags = u16_le(h, 8).unwrap_or(0);
    let mut packed = u64::from(u32_le(h, 20).unwrap_or(0));
    let mut size = u64::from(u32_le(h, 24).unwrap_or(0));
    let mut offset = u64::from(u32_le(h, 42).unwrap_or(0));
    let mut mtime_ms = dos_time(u16_le(h, 14).unwrap_or(0), u16_le(h, 12).unwrap_or(0));
    let mut aes = None;
    let mut e = 0usize;
    while let (Some(id), Some(len)) = (u16_le(extra, e), u16_le(extra, e + 2)) {
        let Some(body) = extra.get(e + 4..e + 4 + len as usize) else { break };
        match id {
            // Zip64: the fields the header marks as 0xFFFFFFFF, in this order.
            0x0001 => {
                let mut q = 0usize;
                for f in [&mut size, &mut packed, &mut offset] {
                    if *f == 0xFFFF_FFFF
                        && let Some(v) = u64_le(body, q)
                    {
                        *f = v;
                        q += 8;
                    }
                }
            }
            // The extended timestamp: UTC seconds.
            0x5455 if body.first().is_some_and(|b| b & 1 != 0) => {
                if let Some(t) = u32_le(body, 1) {
                    mtime_ms = Some(i64::from(t.cast_signed()) * 1000);
                }
            }
            // WinZip AES: version, "AE", strength, the method under it.
            0x9901 if body.len() >= 7 && &body[2..4] == b"AE" => {
                if let (Some(version), Some(method)) = (u16_le(body, 0), u16_le(body, 5)) {
                    aes = Some(WinZipAes { version, strength: body[4], method });
                }
            }
            _ => {}
        }
        e += 4 + len as usize;
    }
    let made_by = u16_le(h, 4).unwrap_or(0) >> 8;
    let external = u32_le(h, 38).unwrap_or(0);
    ZipEntry {
        name: decode_name(name, flags),
        flags,
        method: u16_le(h, 10).unwrap_or(0xFFFF),
        packed,
        size,
        mtime_ms,
        link: matches!(made_by, 3 | 19) && (external >> 16) & 0o170_000 == 0o120_000,
        crc: u32_le(h, 16).unwrap_or(0),
        dos_time: u16_le(h, 12).unwrap_or(0),
        aes,
        offset,
    }
}

/// UTF-8 by its flag or when it is valid; else the DOS code page that keeps Cyrillic (866;
/// its box drawing matches 437).
fn decode_name(raw: &[u8], flags: u16) -> String {
    match std::str::from_utf8(raw) {
        Ok(s) => s.to_string(),
        Err(_) if flags & 0x0800 != 0 => String::from_utf8_lossy(raw).into_owned(),
        Err(_) => encoding_rs::IBM866.decode_without_bom_handling(raw).0.into_owned(),
    }
}

/// Days since 1970-01-01 of a civil date.
pub(crate) fn days(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    era * 146_097 + (yoe * 365 + yoe / 4 - yoe / 100 + doy) - 719_468
}

/// The DOS date and time as if it were UTC (the archive does not say its time zone).
fn dos_time(date: u16, time: u16) -> Option<i64> {
    let (y, m, d) = (1980 + i64::from(date >> 9), i64::from(date >> 5 & 15), i64::from(date & 31));
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let secs = i64::from(time >> 11) * 3600 + i64::from(time >> 5 & 63) * 60 + i64::from(time & 31) * 2;
    Some((days(y, m, d) * 86_400 + secs) * 1000)
}

/// A read error as this crate tells it: bytes a password does not open are `Encrypted`.
pub fn read_error(e: &std::io::Error) -> FsErrorCode {
    if zipcrypt::is_bad_key(e) { FsErrorCode::Encrypted } else { FsErrorCode::Damaged }
}

/// The unpacked bytes of an entry, at most `cap`, and whether there was more; `password` opens an
/// encrypted one.
pub fn read_entry<R: Read + Seek>(
    r: &mut R,
    dir: &ZipDir,
    e: &ZipEntry,
    cap: u64,
    password: Option<&Secret>,
) -> Result<(Vec<u8>, bool)> {
    let mut out = Vec::new();
    let more = with_entry(r, dir, e, password, |data| {
        data.take(cap).read_to_end(&mut out).map_err(|e| read_error(&e))?;
        if (out.len() as u64) < cap {
            return Ok(false);
        }
        let mut one = [0u8; 1];
        Ok(data.read(&mut one).map_err(|e| read_error(&e))? > 0)
    })?;
    Ok((out, more))
}

/// Unpacks an entry without keeping it: how many bytes it really holds, up to `cap`.
/// `TooLarge` beyond.
pub fn measure<R: Read + Seek>(r: &mut R, dir: &ZipDir, e: &ZipEntry, cap: u64) -> Result<u64> {
    with_entry(r, dir, e, None, |data| {
        let n = std::io::copy(&mut data.take(cap + 1), &mut std::io::sink()).map_err(io)?;
        if n > cap { Err(FsErrorCode::TooLarge) } else { Ok(n) }
    })
}

/// Unpacks an entry as a stream: `f` reads as much of it as it wants (an extraction caps what
/// it writes itself); `password` opens an encrypted one.
pub fn stream_entry<R: Read + Seek, T>(
    r: &mut R,
    dir: &ZipDir,
    e: &ZipEntry,
    password: Option<&Secret>,
    f: impl FnOnce(&mut dyn Read) -> Result<T>,
) -> Result<T> {
    with_entry(r, dir, e, password, f)
}

/// Unpacked at most to tell a password right from wrong (its entry's CRC or code is checked at its
/// end; beyond, only the check bytes before its data tell).
const CHECK_CAP: u64 = 64 << 20;

/// Whether `password` opens the encrypted entries of a zip: the one quickest to read whole is read
/// (to [`CHECK_CAP`]) and checked. True when none is encrypted; `Unsupported` when those that are
/// use an encryption not read here.
pub fn check_password<R: Read + Seek>(r: &mut R, dir: &ZipDir, password: &Secret) -> Result<bool> {
    let locked = || dir.entries.iter().filter(|e| e.encrypted() && !e.is_dir());
    let Some(e) = locked().filter(|e| e.known() && !e.link).min_by_key(|e| e.packed) else {
        return if locked().next().is_some() { Err(FsErrorCode::Unsupported) } else { Ok(true) };
    };
    let deadline = Instant::now() + SCAN_TIME;
    let read = with_entry(r, dir, e, Some(password), |data| {
        let mut buf = vec![0u8; 64 << 10];
        let mut left = CHECK_CAP;
        while left > 0 && Instant::now() < deadline {
            let want = buf.len().min(usize::try_from(left).unwrap_or(usize::MAX));
            match data.read(&mut buf[..want]) {
                Ok(0) => break,
                Ok(n) => left -= n as u64,
                Err(e) => return Err(read_error(&e)),
            }
        }
        Ok(())
    });
    match read {
        Ok(()) => Ok(true),
        Err(FsErrorCode::Encrypted) => Ok(false),
        Err(e) => Err(e),
    }
}

fn with_entry<R: Read + Seek, T>(
    r: &mut R,
    dir: &ZipDir,
    e: &ZipEntry,
    password: Option<&Secret>,
    f: impl FnOnce(&mut dyn Read) -> Result<T>,
) -> Result<T> {
    if e.encrypted() && !e.known() {
        return Err(FsErrorCode::Unsupported);
    }
    let password = match password {
        Some(p) if !p.is_empty() => Some(p),
        _ if e.encrypted() => return Err(FsErrorCode::Encrypted),
        _ => None,
    };
    let at = dir.base.checked_add(e.offset).ok_or(FsErrorCode::Damaged)?;
    let h = read_at(r, at, 30)?;
    if h.len() < 30 || !h.starts_with(b"PK\x03\x04") {
        return Err(FsErrorCode::Damaged);
    }
    let skip = u64::from(u16_le(&h, 26).unwrap_or(0)) + u64::from(u16_le(&h, 28).unwrap_or(0));
    r.seek(SeekFrom::Start(at + 30 + skip)).map_err(io)?;
    let raw = r.take(e.packed);
    let Some(password) = password.filter(|_| e.encrypted()) else { return unpack(e.packing(), raw, false, f) };
    match e.aes.filter(|_| e.method == AES_METHOD) {
        Some(aes) => {
            let data = zipcrypt::winzip_aes(raw, password, aes.strength, e.packed)
                .map_err(|_| FsErrorCode::Damaged)?
                .ok_or(FsErrorCode::Encrypted)?;
            // AE-2 keeps no CRC: its code says it all.
            let crc = (aes.version != 2).then_some(e.crc);
            unpack(aes.method, data, true, |inner| f(&mut Checked::new(inner, crc)))
        }
        None => {
            // The check byte: the CRC's high byte, or the time's where a data descriptor follows
            // (some writers use the CRC's even then).
            let mut checks = vec![(e.crc >> 24) as u8];
            if e.flags & 0x0008 != 0 {
                checks.push((e.dos_time >> 8) as u8);
            }
            let data = zipcrypt::zip_crypto(raw, password, &checks)
                .map_err(|_| FsErrorCode::Damaged)?
                .ok_or(FsErrorCode::Encrypted)?;
            unpack(e.method, data, true, |inner| f(&mut Checked::new(inner, Some(e.crc))))
        }
    }
}

/// `raw` unpacked by `method`, handed to `f`; `decrypted`: bytes that make no sense were read
/// with a wrong password.
fn unpack<T>(method: u16, raw: impl Read, decrypted: bool, f: impl FnOnce(&mut dyn Read) -> Result<T>) -> Result<T> {
    let mut raw = std::io::BufReader::new(raw);
    match method {
        0 => f(&mut raw),
        8 => f(&mut flate2::bufread::DeflateDecoder::new(raw)),
        93 => {
            let failed = if decrypted { FsErrorCode::Encrypted } else { FsErrorCode::Damaged };
            let mut z =
                ruzstd::decoding::StreamingDecoder::new_with_max_window_size(raw, ZSTD_WINDOW).map_err(|_| failed)?;
            f(&mut z)
        }
        _ => Err(FsErrorCode::Unsupported),
    }
}

#[cfg(test)]
pub(crate) mod fixture {
    //! A small zip writer for tests: any name, any method, lying sizes.

    use std::io::Write;

    #[derive(Clone)]
    pub struct Part {
        pub name: Vec<u8>,
        pub data: Vec<u8>,
        pub deflate: bool,
        /// Declared instead of the real size.
        pub claim: Option<u32>,
        pub flags: u16,
        /// Reuses the data of an earlier part (overlapping entries).
        pub same_as: Option<usize>,
    }

    impl Part {
        pub fn new(name: &str, data: impl Into<Vec<u8>>) -> Part {
            Part {
                name: name.as_bytes().to_vec(),
                data: data.into(),
                deflate: true,
                claim: None,
                flags: 0x0800,
                same_as: None,
            }
        }
    }

    pub fn deflate(data: &[u8]) -> Vec<u8> {
        let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        e.write_all(data).unwrap_or_default();
        e.finish().unwrap_or_default()
    }

    fn crc(data: &[u8]) -> [u8; 4] {
        let mut c = flate2::Crc::new();
        c.update(data);
        c.sum().to_le_bytes()
    }

    pub fn build(parts: &[Part]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut central = Vec::new();
        let mut offsets: Vec<(u32, u32)> = Vec::new();
        for p in parts {
            let (offset, packed) = match p.same_as {
                Some(i) => offsets[i],
                None => {
                    let offset = out.len() as u32;
                    let body = if p.deflate { deflate(&p.data) } else { p.data.clone() };
                    let size = p.claim.unwrap_or(p.data.len() as u32);
                    out.extend_from_slice(b"PK\x03\x04\x14\x00");
                    out.extend_from_slice(&p.flags.to_le_bytes());
                    out.extend_from_slice(&(if p.deflate { 8u16 } else { 0 }).to_le_bytes());
                    out.extend_from_slice(&[0, 0, 0x21, 0x5A]);
                    out.extend_from_slice(&crc(&p.data));
                    out.extend_from_slice(&(body.len() as u32).to_le_bytes());
                    out.extend_from_slice(&size.to_le_bytes());
                    out.extend_from_slice(&(p.name.len() as u16).to_le_bytes());
                    out.extend_from_slice(&0u16.to_le_bytes());
                    out.extend_from_slice(&p.name);
                    out.extend_from_slice(&body);
                    (offset, body.len() as u32)
                }
            };
            offsets.push((offset, packed));
            let size = p.claim.unwrap_or(p.data.len() as u32);
            central.extend_from_slice(b"PK\x01\x02\x14\x03\x14\x00");
            central.extend_from_slice(&p.flags.to_le_bytes());
            central.extend_from_slice(&(if p.deflate { 8u16 } else { 0 }).to_le_bytes());
            central.extend_from_slice(&[0, 0, 0x21, 0x5A]);
            central.extend_from_slice(&crc(p.same_as.map_or(&p.data, |i| &parts[i].data)));
            central.extend_from_slice(&packed.to_le_bytes());
            central.extend_from_slice(&size.to_le_bytes());
            central.extend_from_slice(&(p.name.len() as u16).to_le_bytes());
            central.extend_from_slice(&[0; 12]);
            central.extend_from_slice(&offset.to_le_bytes());
            central.extend_from_slice(&p.name);
        }
        let dir_at = out.len() as u32;
        out.extend_from_slice(&central);
        out.extend_from_slice(b"PK\x05\x06\x00\x00\x00\x00");
        out.extend_from_slice(&(parts.len() as u16).to_le_bytes());
        out.extend_from_slice(&(parts.len() as u16).to_le_bytes());
        out.extend_from_slice(&(central.len() as u32).to_le_bytes());
        out.extend_from_slice(&dir_at.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }

    /// A package from text parts.
    pub fn package(parts: &[(&str, &str)]) -> Vec<u8> {
        build(&parts.iter().map(|(n, d)| Part::new(n, d.as_bytes())).collect::<Vec<_>>())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::io::Cursor;

    use super::fixture::{Part, build};
    use super::*;

    fn open(bytes: &[u8]) -> (Cursor<&[u8]>, ZipDir) {
        let mut c = Cursor::new(bytes);
        let d = read_dir(&mut c, 1000).unwrap();
        (c, d)
    }

    #[test]
    fn lists_and_reads_stored_and_deflated_entries() {
        let mut stored = Part::new("a/plain.txt", "hello");
        stored.deflate = false;
        let z = build(&[stored, Part::new("a/", ""), Part::new("b.txt", "x".repeat(5000))]);
        let (mut c, d) = open(&z);
        assert_eq!(d.entries.len(), 3);
        assert!(!d.truncated);
        assert!(d.entries[1].is_dir());
        assert_eq!(read_entry(&mut c, &d, &d.entries[0], 100, None).unwrap(), (b"hello".to_vec(), false));
        let (body, more) = read_entry(&mut c, &d, &d.entries[2], 4999, None).unwrap();
        assert_eq!((body.len(), more), (4999, true));
        assert!(!read_entry(&mut c, &d, &d.entries[2], 5000, None).unwrap().1);
        assert_eq!(d.entries[0].mtime_ms, dos_time(0x5A21, 0));
    }

    #[test]
    fn a_stub_before_the_archive_and_a_comment_after_it_are_fine() {
        let mut z = b"MZ this is a stub".to_vec();
        z.extend(build(&[Part::new("x", "1")]));
        let n = z.len();
        z[n - 2..].copy_from_slice(&5u16.to_le_bytes());
        z.extend_from_slice(b"PK\x05\x06!");
        let (mut c, d) = open(&z);
        assert_eq!(read_entry(&mut c, &d, &d.entries[0], 10, None).unwrap().0, b"1");
    }

    #[test]
    fn lying_sizes_do_not_matter() {
        // 20 MB that claim to be 4 bytes: reading stops at the cap, not at the claim.
        let mut p = Part::new("bomb", vec![0u8; 20 << 20]);
        p.claim = Some(4);
        let z = build(&[p]);
        assert!(z.len() < 64 << 10);
        let (mut c, d) = open(&z);
        let (body, more) = read_entry(&mut c, &d, &d.entries[0], 1 << 20, None).unwrap();
        assert_eq!((body.len(), more), (1 << 20, true));
        assert_eq!(measure(&mut c, &d, &d.entries[0], 1 << 20), Err(FsErrorCode::TooLarge));
        assert_eq!(measure(&mut c, &d, &d.entries[0], 32 << 20), Ok(20 << 20));
        // A claim of 4 GB for two bytes allocates nothing.
        let mut p = Part::new("small", "ab");
        p.claim = Some(u32::MAX - 1);
        let z = build(&[p]);
        let (mut c, d) = open(&z);
        assert_eq!(read_entry(&mut c, &d, &d.entries[0], 1 << 40, None).unwrap().0, b"ab");
    }

    #[test]
    fn the_listing_stops_at_its_cap() {
        let parts: Vec<Part> = (0..50).map(|i| Part::new(&format!("f{i}"), "")).collect();
        let z = build(&parts);
        let d = read_dir(&mut Cursor::new(&z), 10).unwrap();
        assert_eq!((d.entries.len(), d.declared, d.truncated), (10, 50, true));
    }

    #[test]
    fn encrypted_and_unknown_methods_are_refused() {
        let mut p = Part::new("secret", "x");
        p.flags |= 1;
        let z = build(&[p]);
        let (mut c, d) = open(&z);
        assert!(d.entries[0].encrypted() && !d.entries[0].readable());
        assert_eq!(read_entry(&mut c, &d, &d.entries[0], 10, None), Err(FsErrorCode::Encrypted));
        let mut z = build(&[Part::new("x", "1")]);
        let at = z.windows(4).position(|w| w == b"PK\x01\x02").unwrap();
        z[at + 10] = 14;
        let (mut c, d) = open(&z);
        assert_eq!(read_entry(&mut c, &d, &d.entries[0], 10, None), Err(FsErrorCode::Unsupported));
    }

    #[test]
    fn broken_files_never_panic() {
        assert!(read_dir(&mut Cursor::new(&b""[..]), 10).is_err());
        assert!(read_dir(&mut Cursor::new(&b"not a zip"[..]), 10).is_err());
        let z = build(&[Part::new("a", "hello world"), Part::new("b", "x".repeat(300))]);
        for cutoff in 0..z.len() {
            let _ = read_dir(&mut Cursor::new(&z[..cutoff]), 10);
        }
        for i in 0..z.len() {
            for v in [0u8, 0xFF, z[i] ^ 0x55] {
                let mut bad = z.clone();
                bad[i] = v;
                let mut c = Cursor::new(&bad[..]);
                if let Ok(d) = read_dir(&mut c, 10) {
                    for e in &d.entries {
                        let _ = read_entry(&mut c, &d, e, 1000, None);
                    }
                }
            }
        }
    }

    #[test]
    fn names_that_are_not_utf8_decode_as_866() {
        let mut p = Part::new("x", "1");
        p.name = vec![0x8F, 0xE0, 0xA8];
        p.flags = 0;
        let z = build(&[p]);
        assert_eq!(open(&z).1.entries[0].name, "При");
    }
}
