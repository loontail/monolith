//! 7z: the header (names, sizes, times, which entries need a password or a coder not read here)
//! read under a memory cap, and entries unpacked block by block for a preview or an extraction.
//! The decoders are sevenz-rust2's; each entry is held to the size the header declares and
//! checked against its CRC as it is read to its end. A solid block unpacks from its start, so a
//! block no entry is wanted from is never unpacked, and one that is stops after the last entry
//! wanted. Nothing is written here.

use std::io::{Read, Seek};
use std::time::Instant;

use monolith_core::workspace::FsErrorCode;
use sevenz_rust2::{Archive, ArchiveEntry, BlockDecoder, EncoderMethod, Error, Password};

use crate::Result;
use crate::archive::{Caps, Item, ItemKind, SCAN_CAP, SCAN_TIME, Visitor, Want};

/// What a 7z starts with.
pub const SIGNATURE: [u8; 6] = [b'7', b'z', 0xBC, 0xAF, 0x27, 0x1C];
/// The header as it unpacks, and the dictionary it is packed with, KiB: some 80 000 entries of
/// ordinary names, and the 8 MiB dictionary sevenz-rust2 packs its headers with (7-Zip's is 1
/// MiB). Every entry the header declares is held in memory, so this caps them too.
const HEADER_KB: usize = 12 << 10;
/// One decoder's dictionary or model, KiB: 7-Zip's Ultra (64 MiB) and what the decoder needs
/// besides.
const DECODER_KB: usize = 80 << 10;
/// `FILE_ATTRIBUTE_REPARSE_POINT`: a link made on Windows.
const REPARSE_POINT: u32 = 0x400;
/// p7zip's mark that the high 16 bits of the attributes hold a Unix mode.
const UNIX_EXTENSION: u32 = 0x8000;
/// 1601-01-01 to 1970-01-01 in 100 ns ticks.
const EPOCH_TICKS: i128 = 116_444_736_000_000_000;

/// The coders unpacked here.
const READ: &[&[u8]] = &[
    EncoderMethod::ID_COPY,
    EncoderMethod::ID_LZMA,
    EncoderMethod::ID_LZMA2,
    EncoderMethod::ID_PPMD,
    EncoderMethod::ID_BCJ_X86,
    EncoderMethod::ID_BCJ2,
    EncoderMethod::ID_BCJ_PPC,
    EncoderMethod::ID_BCJ_IA64,
    EncoderMethod::ID_BCJ_ARM,
    EncoderMethod::ID_BCJ_ARM64,
    EncoderMethod::ID_BCJ_ARM_THUMB,
    EncoderMethod::ID_BCJ_SPARC,
    EncoderMethod::ID_BCJ_RISCV,
    EncoderMethod::ID_DELTA,
];

/// What a 7z's error means here.
pub fn code(e: Error) -> FsErrorCode {
    match e {
        Error::PasswordRequired | Error::MaybeBadPassword(_) => FsErrorCode::Encrypted,
        Error::UnsupportedCompressionMethod(m) if m == EncoderMethod::AES256_SHA256.name() => FsErrorCode::Encrypted,
        Error::UnsupportedCompressionMethod(_)
        | Error::Unsupported(_)
        | Error::UnsupportedVersion { .. }
        | Error::ExternalUnsupported => FsErrorCode::Unsupported,
        Error::MaxMemLimited { .. } | Error::EntryLimitExceeded { .. } | Error::TotalSizeLimitExceeded { .. } => {
            FsErrorCode::TooLarge
        }
        _ => FsErrorCode::Damaged,
    }
}

/// One entry's facts, from the header.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Facts {
    pub kind: ItemKind,
    pub size: u64,
    /// Its share of its block's packed bytes (a solid block's shared out by the entries' sizes).
    pub packed: u64,
    pub mtime_ms: Option<i64>,
    pub encrypted: bool,
    /// A file whose bytes can be unpacked here (no password, every coder of its block known).
    pub readable: bool,
}

/// A 7z's header.
pub struct SevenZ {
    archive: Archive,
    facts: Vec<Facts>,
}

fn kind_of(e: &ArchiveEntry) -> ItemKind {
    if e.is_anti_item {
        return ItemKind::Other;
    }
    if e.has_windows_attributes {
        let a = e.windows_attributes;
        if a & REPARSE_POINT != 0 {
            return ItemKind::Link;
        }
        if a & UNIX_EXTENSION != 0 {
            match (a >> 16) & 0o170_000 {
                0o120_000 => return ItemKind::Link,
                0o040_000 => return ItemKind::Dir,
                0 | 0o100_000 => {}
                _ => return ItemKind::Other,
            }
        }
    }
    if e.is_directory { ItemKind::Dir } else { ItemKind::File }
}

fn mtime_ms(e: &ArchiveEntry) -> Option<i64> {
    if !e.has_last_modified_date {
        return None;
    }
    let ticks = i128::from(u64::from(e.last_modified_date));
    i64::try_from((ticks - EPOCH_TICKS).div_euclid(10_000)).ok()
}

impl SevenZ {
    /// Reads the header of the 7z `r` holds.
    pub fn read<R: Read + Seek>(r: &mut R) -> Result<SevenZ> {
        let archive = Archive::read_with_memory_limit(r, &Password::empty(), HEADER_KB).map_err(code)?;
        let map = &archive.stream_map;
        if map.file_block_index.len() != archive.files.len() {
            return Err(FsErrorCode::Damaged);
        }
        // Each block: its packed bytes (held by its first entry), what it unpacks to, and whether
        // every coder of it is read here.
        let blocks: Vec<(u64, u64, bool)> = archive
            .blocks
            .iter()
            .enumerate()
            .map(|(b, block)| {
                let packed = map
                    .block_first_file_index
                    .get(b)
                    .and_then(|first| archive.files.get(*first))
                    .map_or(0, |f| f.compressed_size);
                let known = block.coders.iter().all(|c| READ.contains(&c.encoder_method_id()));
                (packed, block.get_unpack_size(), known)
            })
            .collect();
        let facts = archive
            .files
            .iter()
            .enumerate()
            .map(|(i, e)| {
                let kind = kind_of(e);
                let block = map.file_block_index[i].and_then(|b| blocks.get(b));
                let packed = match block {
                    Some((packed, unpacked, _)) if e.has_stream && *unpacked > 0 => {
                        let share = u128::from(*packed) * u128::from(e.size) / u128::from(*unpacked);
                        u64::try_from(share).unwrap_or(u64::MAX).max(1)
                    }
                    _ => 0,
                };
                let encrypted = e.has_stream && archive.is_file_encrypted(i);
                let known = block.is_none_or(|(_, _, known)| *known);
                Facts {
                    kind,
                    size: e.size,
                    packed,
                    mtime_ms: mtime_ms(e),
                    encrypted,
                    readable: kind == ItemKind::File && !encrypted && known,
                }
            })
            .collect();
        Ok(SevenZ { archive, facts })
    }

    pub fn len(&self) -> usize {
        self.archive.files.len()
    }

    pub fn is_empty(&self) -> bool {
        self.archive.files.is_empty()
    }

    /// The entry's name as the archive stores it.
    pub fn name(&self, i: usize) -> &str {
        self.archive.files.get(i).map_or("", |f| f.name.as_str())
    }

    pub fn facts(&self, i: usize) -> Option<Facts> {
        self.facts.get(i).copied()
    }

    fn item(&self, i: usize) -> Option<Item<'_>> {
        let f = self.facts.get(i)?;
        Some(Item {
            index: u32::try_from(i).ok()?,
            name: self.name(i),
            kind: f.kind,
            size: f.size,
            packed: f.packed,
            mtime_ms: f.mtime_ms,
            encrypted: f.encrypted,
            readable: f.readable,
        })
    }

    /// The entries of `block` from `start` (its first) in order: `each` gets each one's place and
    /// a reader over its bytes, and says whether to go on.
    fn decode<R: Read + Seek>(
        &self,
        r: &mut R,
        block: usize,
        start: usize,
        mut each: impl FnMut(usize, &mut dyn Read) -> Result<bool>,
    ) -> Result<()> {
        let files = &self.archive.files;
        let password = Password::empty();
        let mut at = start;
        let mut failed: Option<FsErrorCode> = None;
        let decoder = BlockDecoder::new_with_memory_limit(1, DECODER_KB, block, &self.archive, &password, r);
        let out = decoder.for_each_entries(&mut |entry: &ArchiveEntry, data: &mut dyn Read| {
            let i = at;
            at += 1;
            if !files.get(i).is_some_and(|f| std::ptr::eq(f, entry)) {
                failed = Some(FsErrorCode::Damaged);
                return Err(Error::Other("out of order".into()));
            }
            each(i, data).map_err(|e| {
                failed = Some(e);
                Error::Other("stopped".into())
            })
        });
        match (failed, out) {
            (Some(e), _) => Err(e),
            (None, Err(e)) => Err(code(e)),
            (None, Ok(_)) => Ok(()),
        }
    }

    /// One entry's name and bytes, at most `cap`, and whether there was more; `check` sees the
    /// name before anything is unpacked. The entries before it in its block are unpacked too, up
    /// to [`SCAN_CAP`] of them and for [`SCAN_TIME`].
    pub fn read_entry<R: Read + Seek>(
        &self,
        r: &mut R,
        index: u32,
        cap: u64,
        check: &dyn Fn(&str) -> Result<()>,
    ) -> Result<(String, Vec<u8>, bool)> {
        let i = index as usize;
        let f = self.facts(i).ok_or(FsErrorCode::NotFound)?;
        if f.kind != ItemKind::File {
            return Err(FsErrorCode::Invalid);
        }
        let name = self.name(i).to_string();
        check(&name)?;
        if f.encrypted {
            return Err(FsErrorCode::Encrypted);
        }
        if !f.readable {
            return Err(FsErrorCode::Unsupported);
        }
        let Some(block) = self.archive.stream_map.file_block_index[i] else { return Ok((name, Vec::new(), false)) };
        let start = *self.archive.stream_map.block_first_file_index.get(block).ok_or(FsErrorCode::Damaged)?;
        if start > i {
            return Err(FsErrorCode::Damaged);
        }
        let before = self.archive.files[start..i].iter().fold(0u64, |a, e| a.saturating_add(e.size));
        if before > SCAN_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        let deadline = Instant::now() + SCAN_TIME;
        let mut found: Option<(Vec<u8>, bool)> = None;
        self.decode(r, block, start, |j, data| {
            if Instant::now() > deadline {
                return Err(FsErrorCode::TooLarge);
            }
            if j < i {
                return Ok(true);
            }
            let mut body = Vec::new();
            data.take(cap).read_to_end(&mut body).map_err(|_| FsErrorCode::Damaged)?;
            found = Some((body, f.size > cap));
            Ok(false)
        })?;
        found.map(|(body, more)| (name, body, more)).ok_or(FsErrorCode::NotFound)
    }

    /// [`crate::archive::each`] for a 7z: the entries in their order. The visitor is asked about
    /// all of a block's entries before any of their bytes is read, and a block none is taken from
    /// is not unpacked; `caps.bytes` counts what the unpacked blocks unpack to.
    pub fn each<R: Read + Seek>(&self, r: &mut R, caps: Caps, visitor: &mut dyn Visitor) -> Result<bool> {
        let map = &self.archive.stream_map;
        let all = self.len();
        let n = all.min(caps.entries);
        let mut walked = 0u64;
        let mut i = 0usize;
        while i < n {
            let Some(block) = map.file_block_index[i] else {
                // An entry without bytes of its own.
                let item = self.item(i).ok_or(FsErrorCode::Damaged)?;
                match visitor.wants(&item) {
                    Want::Skip => {}
                    Want::Stop => return Ok(true),
                    Want::Take if item.readable => visitor.take(&item, &mut std::io::empty())?,
                    Want::Take => return Err(FsErrorCode::Unsupported),
                }
                i += 1;
                continue;
            };
            let start = i;
            let mut end = i;
            while end < all && map.file_block_index[end] == Some(block) {
                end += 1;
            }
            let mut takes: Vec<bool> = Vec::new();
            let mut stopped = false;
            for j in start..end.min(n) {
                let item = self.item(j).ok_or(FsErrorCode::Damaged)?;
                match visitor.wants(&item) {
                    Want::Skip => takes.push(false),
                    Want::Take if item.readable => takes.push(true),
                    Want::Take => return Err(FsErrorCode::Unsupported),
                    Want::Stop => {
                        stopped = true;
                        break;
                    }
                }
            }
            if let Some(last) = takes.iter().rposition(|t| *t) {
                let last = start + last;
                let need = self.archive.files[start..=last].iter().fold(0u64, |a, e| a.saturating_add(e.size));
                if walked.saturating_add(need) > caps.bytes {
                    return Ok(false);
                }
                walked += need;
                self.decode(r, block, start, |j, data| {
                    if takes.get(j - start).copied().unwrap_or(false) {
                        let item = self.item(j).ok_or(FsErrorCode::Damaged)?;
                        visitor.take(&item, data)?;
                    }
                    Ok(j < last)
                })?;
            }
            if stopped {
                return Ok(true);
            }
            i = end;
        }
        Ok(n == all)
    }
}

/// 7z archives for tests, written by sevenz-rust2.
#[cfg(test)]
pub(crate) mod fixture {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::io::Cursor;

    use sevenz_rust2::{ArchiveEntry, ArchiveWriter, SourceReader};

    /// `(name, body)`; a name ending in `/` is a folder. `solid`: the files in one block.
    pub fn build(parts: &[(&str, &[u8])], solid: bool) -> Vec<u8> {
        let mut w = ArchiveWriter::new(Cursor::new(Vec::new())).unwrap();
        let mut files = Vec::new();
        let mut readers = Vec::new();
        for (name, body) in parts {
            if let Some(dir) = name.strip_suffix('/') {
                w.push_archive_entry::<&[u8]>(ArchiveEntry::new_directory(dir), None).unwrap();
            } else if solid {
                files.push(ArchiveEntry::new_file(name));
                readers.push(SourceReader::new(*body));
            } else {
                w.push_archive_entry(ArchiveEntry::new_file(name), Some(*body)).unwrap();
            }
        }
        if !files.is_empty() {
            w.push_archive_entries(files, readers).unwrap();
        }
        w.finish().unwrap().into_inner()
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::io::Cursor;

    use monolith_core::preview::{ArchiveFormat, ArchiveWrite};
    use sevenz_rust2::{ArchiveEntry, ArchiveWriter};

    use super::fixture::build;
    use super::*;
    use crate::archive::{self, each, list};

    fn read(bytes: &[u8], index: u32, cap: u64) -> Result<(String, Vec<u8>, bool)> {
        archive::read(&mut Cursor::new(bytes), "a.7z", index, cap, &|_| true)
    }

    const PARTS: &[(&str, &[u8])] =
        &[("src/", b""), ("src/a.txt", b"hello"), ("src/empty.txt", b""), ("b.txt", b"bye bye")];

    #[test]
    fn solid_and_plain_7z_list_and_read() {
        for solid in [false, true] {
            let z = build(PARTS, solid);
            let l = list(&mut Cursor::new(&z), "a.7z").unwrap();
            assert_eq!((l.format, l.write), (ArchiveFormat::SevenZ, ArchiveWrite::ReadOnly));
            let mut names: Vec<(&str, bool, u64)> =
                l.entries.iter().map(|e| (e.path.as_str(), e.is_dir, e.size)).collect();
            names.sort_unstable();
            assert_eq!(
                names,
                [("b.txt", false, 7), ("src", true, 0), ("src/a.txt", false, 5), ("src/empty.txt", false, 0)],
                "solid {solid}"
            );
            assert_eq!((l.total, l.unpacked), (4, 12));
            for e in &l.entries {
                assert_eq!(e.previewable, !e.is_dir, "{}", e.path);
                let got = read(&z, e.index, 100);
                if e.is_dir {
                    assert_eq!(got, Err(FsErrorCode::Invalid));
                    continue;
                }
                let (name, body, more) = got.unwrap();
                let want: &[u8] = PARTS.iter().find(|p| p.0 == name).unwrap().1;
                assert_eq!((body.as_slice(), more), (want, false), "{name}");
            }
            // A cap cuts an entry short and says so.
            let b = l.entries.iter().find(|e| e.path == "b.txt").unwrap();
            assert_eq!(read(&z, b.index, 3).unwrap().1, b"bye");
            assert!(read(&z, b.index, 3).unwrap().2);
            assert_eq!(read(&z, 99, 3), Err(FsErrorCode::NotFound));
        }
    }

    /// Takes the readable entries whose names pass `pick`.
    struct Collect<F: Fn(&str) -> bool> {
        pick: F,
        seen: Vec<(u32, ItemKind)>,
        taken: Vec<(String, Vec<u8>)>,
    }

    impl<F: Fn(&str) -> bool> Visitor for Collect<F> {
        fn wants(&mut self, item: &Item<'_>) -> Want {
            self.seen.push((item.index, item.kind));
            if item.readable && (self.pick)(item.name) { Want::Take } else { Want::Skip }
        }

        fn take(&mut self, item: &Item<'_>, data: &mut dyn Read) -> Result<()> {
            let mut body = Vec::new();
            data.read_to_end(&mut body).map_err(|_| FsErrorCode::Damaged)?;
            self.taken.push((item.name.to_string(), body));
            Ok(())
        }
    }

    fn collect(pick: fn(&str) -> bool) -> Collect<fn(&str) -> bool> {
        Collect { pick, seen: vec![], taken: vec![] }
    }

    #[test]
    fn each_takes_what_it_is_asked_for_in_order() {
        let caps = Caps { entries: 100, bytes: 1 << 20 };
        for solid in [false, true] {
            let z = build(PARTS, solid);
            let mut v = collect(|n| n.ends_with(".txt"));
            assert!(each(&mut Cursor::new(&z), "a.7z", caps, &mut v).unwrap());
            assert_eq!(v.seen.iter().map(|s| s.0).collect::<Vec<_>>(), [0, 1, 2, 3], "solid {solid}");
            v.taken.sort();
            assert_eq!(
                v.taken,
                [
                    ("b.txt".to_string(), b"bye bye".to_vec()),
                    ("src/a.txt".to_string(), b"hello".to_vec()),
                    ("src/empty.txt".to_string(), vec![]),
                ],
                "solid {solid}"
            );
            // Only the last of a solid block: those before it are unpacked, not taken.
            let mut v = collect(|n| n == "b.txt");
            assert!(each(&mut Cursor::new(&z), "a.7z", caps, &mut v).unwrap());
            assert_eq!(v.taken, [("b.txt".to_string(), b"bye bye".to_vec())]);
            // The caps end the walk short.
            let mut v = collect(|_| true);
            assert!(!each(&mut Cursor::new(&z), "a.7z", Caps { entries: 2, bytes: 1 << 20 }, &mut v).unwrap());
            assert_eq!(v.seen.len(), 2);
            let mut v = collect(|_| true);
            assert!(!each(&mut Cursor::new(&z), "a.7z", Caps { entries: 100, bytes: 4 }, &mut v).unwrap());
            assert!(v.taken.iter().all(|(_, b)| b.is_empty()));
        }
    }

    #[test]
    fn links_and_other_unix_entries_are_never_read() {
        let mut w = ArchiveWriter::new(Cursor::new(Vec::new())).unwrap();
        let mut entry = |name: &str, attributes: u32, body: &[u8]| {
            let mut e = ArchiveEntry::new_file(name);
            e.has_windows_attributes = true;
            e.windows_attributes = attributes;
            w.push_archive_entry(e, Some(body)).unwrap();
        };
        entry("ln", 0x8000 | (0o120_777 << 16), b"../../etc/passwd");
        entry("fifo", 0x8000 | (0o010_644 << 16), b"x");
        entry("junction", 0x400, b"x");
        entry("plain.txt", 0x20 | 0x8000 | (0o100_644 << 16), b"ok");
        let z = w.finish().unwrap().into_inner();
        let l = list(&mut Cursor::new(&z), "a.7z").unwrap();
        let shown: Vec<(&str, bool, bool)> =
            l.entries.iter().map(|e| (e.path.as_str(), e.link.is_some(), e.previewable)).collect();
        assert_eq!(
            shown,
            [("ln", true, false), ("fifo", false, false), ("junction", true, false), ("plain.txt", false, true)]
        );
        assert_eq!(read(&z, 0, 100), Err(FsErrorCode::Invalid));
        let mut v = collect(|_| true);
        assert!(each(&mut Cursor::new(&z), "a.7z", Caps { entries: 10, bytes: 1 << 20 }, &mut v).unwrap());
        assert_eq!(
            v.seen.iter().map(|s| s.1).collect::<Vec<_>>(),
            [ItemKind::Link, ItemKind::Other, ItemKind::Link, ItemKind::File]
        );
        assert_eq!(v.taken, [("plain.txt".to_string(), b"ok".to_vec())]);
    }

    #[test]
    fn a_refused_name_is_never_unpacked() {
        let z = build(&[("a/secret.json", b"x")], false);
        let no = |n: &str| !n.contains("secret");
        assert_eq!(archive::read(&mut Cursor::new(&z), "a.7z", 0, 10, &no), Err(FsErrorCode::Denied));
    }

    #[test]
    fn errors_say_what_they_mean() {
        assert_eq!(code(Error::UnsupportedCompressionMethod("AES256_SHA256".into())), FsErrorCode::Encrypted);
        assert_eq!(code(Error::UnsupportedCompressionMethod("BZIP2".into())), FsErrorCode::Unsupported);
        assert_eq!(code(Error::MaxMemLimited { max_kb: 1, actaul_kb: 2 }), FsErrorCode::TooLarge);
        assert_eq!(code(Error::ChecksumVerificationFailed), FsErrorCode::Damaged);
    }

    #[test]
    fn broken_7z_never_panic() {
        for solid in [false, true] {
            let base = build(PARTS, solid);
            for i in 0..base.len() {
                for v in [0u8, 0xFF, base[i] ^ 0x40] {
                    let mut bad = base.clone();
                    bad[i] = v;
                    let r = crate::guarded(|| {
                        if let Ok(l) = list(&mut Cursor::new(&bad), "a.7z") {
                            for e in &l.entries {
                                let _ = read(&bad, e.index, 1000);
                            }
                            let mut c = collect(|_| true);
                            let _ = each(&mut Cursor::new(&bad), "a.7z", Caps { entries: 10, bytes: 1 << 20 }, &mut c);
                        }
                        Ok(())
                    });
                    assert_eq!(r, Ok(()), "byte {i} set to {v} panicked (solid {solid})");
                }
            }
        }
    }
}
