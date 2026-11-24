//! Archives: a listing, and one entry read into memory under a cap (ide I16). Nothing is
//! extracted, so a path that climbs out of its folder has nowhere to go: it is listed and
//! marked. Compressed tars are walked under a byte limit and a deadline, so a bomb ends as a
//! listing with a note.

use std::io::{BufReader, Read, Seek, SeekFrom};
use std::time::{Duration, Instant};

use monolith_core::preview::{ArchiveEntry, ArchiveFormat, ArchiveListing, PreviewNote, PreviewNoteCode};
use monolith_core::workspace::FsErrorCode;

use crate::tar::{self, End, Step, TarKind};
use crate::text::visible;
use crate::{Result, zip};

/// Entries a listing returns.
pub const LIST_CAP: usize = 20_000;
/// Bytes of an unpacked stream a listing or a read walks.
pub const SCAN_CAP: u64 = 1 << 30;
/// How long a walk takes at most.
pub const SCAN_TIME: Duration = Duration::from_secs(8);
/// The most an entry preview unpacks.
pub const ENTRY_CAP: u64 = 16 << 20;
/// Dictionaries and windows of xz and zstd.
const WINDOW_CAP: u64 = 64 << 20;
/// "Unpacks to far more than it takes up".
const RATIO: u64 = 200;
const RATIO_MIN: u64 = 10 << 20;
const NAME_CAP: usize = 1024;

/// The container, by its first bytes.
pub fn detect<R: Read + Seek>(r: &mut R) -> Result<ArchiveFormat> {
    let head = head(r, 512)?;
    if head.starts_with(b"PK\x03\x04") || head.starts_with(b"PK\x05\x06") || head.starts_with(b"MZ") {
        return Ok(ArchiveFormat::Zip);
    }
    if tar::is_header(&head) {
        return Ok(ArchiveFormat::Tar);
    }
    let single = if head.starts_with(&[0x1F, 0x8B]) {
        ArchiveFormat::Gz
    } else if head.starts_with(&[0xFD, b'7', b'z', b'X', b'Z', 0]) {
        ArchiveFormat::Xz
    } else if head.starts_with(&[0x28, 0xB5, 0x2F, 0xFD]) {
        ArchiveFormat::Zst
    } else {
        // 7z, RAR, bzip2, CAB, ISO: not read here.
        return Err(FsErrorCode::Unsupported);
    };
    // A tar inside?
    r.seek(SeekFrom::Start(0)).map_err(|_| FsErrorCode::Damaged)?;
    let mut inner = Vec::new();
    {
        let mut s = unpack(r, single)?;
        let _ = (&mut *s).take(512).read_to_end(&mut inner);
    }
    Ok(match (tar::is_header(&inner), single) {
        (true, ArchiveFormat::Gz) => ArchiveFormat::TarGz,
        (true, ArchiveFormat::Xz) => ArchiveFormat::TarXz,
        (true, ArchiveFormat::Zst) => ArchiveFormat::TarZst,
        (_, f) => f,
    })
}

fn head<R: Read + Seek>(r: &mut R, n: u64) -> Result<Vec<u8>> {
    r.seek(SeekFrom::Start(0)).map_err(|_| FsErrorCode::Damaged)?;
    let mut out = Vec::new();
    r.take(n).read_to_end(&mut out).map_err(|_| FsErrorCode::Damaged)?;
    Ok(out)
}

/// The unpacked stream of a (compressed) file, from its start.
fn unpack<'a, R: Read + Seek>(r: &'a mut R, f: ArchiveFormat) -> Result<Box<dyn Read + 'a>> {
    r.seek(SeekFrom::Start(0)).map_err(|_| FsErrorCode::Damaged)?;
    let b = BufReader::with_capacity(64 << 10, r);
    Ok(match f {
        ArchiveFormat::Gz | ArchiveFormat::TarGz => Box::new(flate2::bufread::MultiGzDecoder::new(b)),
        ArchiveFormat::Xz | ArchiveFormat::TarXz => {
            Box::new(lzma_rust2::XzReader::new_mem_limit(b, true, (WINDOW_CAP >> 10) as u32))
        }
        ArchiveFormat::Zst | ArchiveFormat::TarZst => Box::new(
            ruzstd::decoding::StreamingDecoder::new_with_max_window_size(b, WINDOW_CAP)
                .map_err(|_| FsErrorCode::Damaged)?,
        ),
        ArchiveFormat::Tar | ArchiveFormat::Zip => Box::new(b),
    })
}

/// A path that would leave the folder an archive is unpacked to, or name something else than
/// a file in it on Windows.
pub fn is_unsafe_path(name: &str) -> bool {
    let n = name.replace('\\', "/");
    n.starts_with('/')
        || n.contains(':')
        || n.chars().any(|c| c.is_control())
        || n.split('/').any(|s| s == ".." || (s.ends_with([' ', '.']) && s != "." && !s.is_empty()))
}

fn shown(name: &str) -> String {
    let mut s = visible(&name.replace('\\', "/"));
    crate::cut(&mut s, NAME_CAP);
    s
}

fn notes(entries: &[ArchiveEntry], truncated: bool) -> Vec<PreviewNote> {
    let mut out = Vec::new();
    if truncated {
        out.push(PreviewNote::new(PreviewNoteCode::Truncated, 0));
    }
    let bad = entries.iter().filter(|e| e.unsafe_path).count();
    if bad > 0 {
        out.push(PreviewNote::new(PreviewNoteCode::UnsafePaths, bad));
    }
    let bombs = entries.iter().filter(|e| e.packed > 0 && e.size > RATIO_MIN && e.size / e.packed > RATIO).count();
    if bombs > 0 {
        out.push(PreviewNote::new(PreviewNoteCode::HighRatio, bombs));
    }
    out
}

/// Lists an archive. `name` is the file's own name (a single compressed file is listed as it
/// without its last extension).
pub fn list<R: Read + Seek>(r: &mut R, name: &str) -> Result<ArchiveListing> {
    let format = detect(r)?;
    let (entries, total, truncated) = match format {
        ArchiveFormat::Zip => {
            let dir = zip::read_dir(r, LIST_CAP)?;
            let list: Vec<ArchiveEntry> = dir
                .entries
                .iter()
                .enumerate()
                .map(|(i, e)| ArchiveEntry {
                    index: i as u32,
                    path: shown(&e.name),
                    is_dir: e.is_dir(),
                    size: e.size,
                    packed: e.packed,
                    mtime_ms: e.mtime_ms,
                    unsafe_path: is_unsafe_path(&e.name),
                    encrypted: e.encrypted(),
                    link: e.link.then(String::new),
                    previewable: !e.is_dir() && !e.link && e.readable(),
                })
                .collect();
            let total = dir.declared.max(list.len() as u64);
            (list, total, dir.truncated)
        }
        ArchiveFormat::Tar | ArchiveFormat::TarGz | ArchiveFormat::TarXz | ArchiveFormat::TarZst => {
            let mut list = Vec::new();
            let mut s = unpack(r, format)?;
            let end = tar::walk(&mut *s, &limits(LIST_CAP), |i, e, _| {
                list.push(ArchiveEntry {
                    index: i as u32,
                    path: shown(&e.name),
                    is_dir: e.kind == TarKind::Dir,
                    size: e.size,
                    packed: 0,
                    mtime_ms: e.mtime_ms,
                    unsafe_path: is_unsafe_path(&e.name) || e.link.as_deref().is_some_and(is_unsafe_path),
                    encrypted: false,
                    link: e.link.as_deref().map(shown),
                    previewable: e.kind == TarKind::File,
                });
                Ok(Step::Next)
            })?;
            let total = list.len() as u64;
            (list, total, end != End::Done)
        }
        ArchiveFormat::Gz | ArchiveFormat::Xz | ArchiveFormat::Zst => {
            let len = r.seek(SeekFrom::End(0)).map_err(|_| FsErrorCode::Damaged)?;
            let inner = inner_name(r, format, name)?;
            let entry = ArchiveEntry {
                index: 0,
                path: shown(&inner),
                is_dir: false,
                // Not known without unpacking it.
                size: 0,
                packed: len,
                mtime_ms: None,
                unsafe_path: is_unsafe_path(&inner),
                encrypted: false,
                link: None,
                previewable: true,
            };
            (vec![entry], 1, false)
        }
    };
    let unpacked = entries.iter().fold(0u64, |a, e| a.saturating_add(e.size));
    Ok(ArchiveListing {
        format,
        notes: notes(&entries, truncated),
        entries,
        total: u32::try_from(total).unwrap_or(u32::MAX),
        unpacked,
    })
}

fn limits(entries: usize) -> tar::Limits {
    tar::Limits { bytes: SCAN_CAP, entries, deadline: Instant::now() + SCAN_TIME }
}

/// A gzip file's stored name, else the file's name without its last extension.
fn inner_name<R: Read + Seek>(r: &mut R, f: ArchiveFormat, name: &str) -> Result<String> {
    if f == ArchiveFormat::Gz {
        let h = head(r, 1024)?;
        if h.get(3).is_some_and(|flags| flags & 8 != 0) && h[3] & 4 == 0 {
            let rest = h.get(10..).unwrap_or(&[]);
            if let Some(end) = rest.iter().position(|b| *b == 0) {
                let s: String = rest[..end].iter().map(|b| char::from(*b)).collect();
                if !s.is_empty() {
                    return Ok(s);
                }
            }
        }
    }
    Ok(match name.rsplit_once('.') {
        Some((stem, _)) if !stem.is_empty() => stem.to_string(),
        _ => name.to_string(),
    })
}

/// One entry's name and bytes, at most `cap`, and whether there was more. `allow` sees the
/// entry's stored name before anything of it is unpacked (a credential file's name is refused).
pub fn read<R: Read + Seek>(
    r: &mut R,
    name: &str,
    index: u32,
    cap: u64,
    allow: &dyn Fn(&str) -> bool,
) -> Result<(String, Vec<u8>, bool)> {
    let cap = cap.min(ENTRY_CAP);
    let check = |n: &str| if allow(n) { Ok(()) } else { Err(FsErrorCode::Denied) };
    let format = detect(r)?;
    match format {
        ArchiveFormat::Zip => {
            let dir = zip::read_dir(r, LIST_CAP)?;
            let e = dir.entries.get(index as usize).ok_or(FsErrorCode::NotFound)?;
            if e.is_dir() || e.link {
                return Err(FsErrorCode::Invalid);
            }
            check(&e.name)?;
            let (body, more) = zip::read_entry(r, &dir, e, cap)?;
            Ok((e.name.clone(), body, more))
        }
        ArchiveFormat::Tar | ArchiveFormat::TarGz | ArchiveFormat::TarXz | ArchiveFormat::TarZst => {
            let mut found: Option<(String, Vec<u8>, bool)> = None;
            let mut s = unpack(r, format)?;
            tar::walk(&mut *s, &limits(LIST_CAP), |i, e, data| {
                if i != index as usize {
                    return Ok(Step::Next);
                }
                if e.kind != TarKind::File {
                    return Err(FsErrorCode::Invalid);
                }
                check(&e.name)?;
                let mut body = Vec::new();
                data.take(cap).read_to_end(&mut body).map_err(|_| FsErrorCode::Damaged)?;
                found = Some((e.name.clone(), body, e.size > cap));
                Ok(Step::Stop)
            })?;
            found.ok_or(FsErrorCode::NotFound)
        }
        ArchiveFormat::Gz | ArchiveFormat::Xz | ArchiveFormat::Zst => {
            if index != 0 {
                return Err(FsErrorCode::NotFound);
            }
            let inner = inner_name(r, format, name)?;
            check(&inner)?;
            let mut s = unpack(r, format)?;
            let mut body = Vec::new();
            (&mut *s).take(cap).read_to_end(&mut body).map_err(|_| FsErrorCode::Damaged)?;
            let mut one = [0u8; 1];
            let more = body.len() as u64 == cap && s.read(&mut one).is_ok_and(|n| n > 0);
            Ok((inner, body, more))
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::io::{Cursor, Write};

    use super::*;
    use crate::tar::fixture as tars;
    use crate::zip::fixture::{Part, build};

    /// Any name.
    fn read<R: Read + Seek>(r: &mut R, name: &str, index: u32, cap: u64) -> Result<(String, Vec<u8>, bool)> {
        super::read(r, name, index, cap, &|_| true)
    }

    fn gz(data: &[u8]) -> Vec<u8> {
        let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        e.write_all(data).unwrap();
        e.finish().unwrap()
    }

    fn codes(l: &ArchiveListing) -> Vec<(PreviewNoteCode, u32)> {
        l.notes.iter().map(|n| (n.code, n.count)).collect()
    }

    #[test]
    fn zip_slip_names_are_marked_and_only_shown() {
        let names = [
            "../evil.txt",
            "..\\evil.txt",
            "/abs.txt",
            "C:\\win.txt",
            "a/../../b",
            "ok/a.txt",
            "x:y",
            "dir/..",
            "nul\u{0}x",
        ];
        let z = build(&names.iter().map(|n| Part::new(n, "x")).collect::<Vec<_>>());
        let l = list(&mut Cursor::new(&z), "a.zip").unwrap();
        let bad: Vec<bool> = l.entries.iter().map(|e| e.unsafe_path).collect();
        assert_eq!(bad, [true, true, true, true, true, false, true, true, true]);
        assert_eq!(codes(&l), [(PreviewNoteCode::UnsafePaths, 8)]);
        // Reading one gives its bytes and writes nothing.
        let (name, body, more) = read(&mut Cursor::new(&z), "a.zip", 0, 100).unwrap();
        assert_eq!((name.as_str(), body.as_slice(), more), ("../evil.txt", &b"x"[..], false));
    }

    #[test]
    fn a_zip_bomb_is_listed_and_its_entries_stop_at_the_cap() {
        let mut parts = vec![Part::new("bomb.txt", vec![0u8; 40 << 20])];
        for i in 0..30 {
            let mut p = Part::new(&format!("same{i}"), Vec::new());
            p.same_as = Some(0);
            p.claim = Some(u32::MAX - 1);
            parts.push(p);
        }
        let z = build(&parts);
        assert!(z.len() < 1 << 20);
        let l = list(&mut Cursor::new(&z), "bomb.zip").unwrap();
        assert_eq!(l.entries.len(), 31);
        assert!(codes(&l).contains(&(PreviewNoteCode::HighRatio, 31)));
        let (_, body, more) = read(&mut Cursor::new(&z), "bomb.zip", 3, u64::MAX).unwrap();
        assert_eq!((body.len() as u64, more), (ENTRY_CAP, true));
    }

    #[test]
    fn tars_plain_and_compressed() {
        let t = tars::archive(&[
            tars::entry("src/", b'5', b"", None),
            tars::entry("src/a.txt", b'0', b"hello", None),
            tars::entry("../up.txt", b'0', b"x", None),
        ]);
        for (bytes, format) in [(t.clone(), ArchiveFormat::Tar), (gz(&t), ArchiveFormat::TarGz)] {
            let l = list(&mut Cursor::new(&bytes), "a.tar").unwrap();
            assert_eq!(l.format, format);
            assert_eq!(
                l.entries.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(),
                ["src/", "src/a.txt", "../up.txt"]
            );
            assert!(l.entries[2].unsafe_path);
            assert_eq!(read(&mut Cursor::new(&bytes), "a.tar", 1, 100).unwrap().1, b"hello");
            assert_eq!(read(&mut Cursor::new(&bytes), "a.tar", 0, 100), Err(FsErrorCode::Invalid));
            assert_eq!(read(&mut Cursor::new(&bytes), "a.tar", 9, 100), Err(FsErrorCode::NotFound));
        }
    }

    #[test]
    fn single_compressed_files() {
        let g = gz(b"one,two\n1,2\n");
        let l = list(&mut Cursor::new(&g), "data.csv.gz").unwrap();
        assert_eq!((l.format, l.entries[0].path.as_str()), (ArchiveFormat::Gz, "data.csv"));
        assert_eq!(read(&mut Cursor::new(&g), "data.csv.gz", 0, 7).unwrap().1, b"one,two");
        // 64 MB of zeros in a few KB stop at the cap.
        let bomb = gz(&vec![0u8; 64 << 20]);
        let (_, body, more) = read(&mut Cursor::new(&bomb), "x.gz", 0, u64::MAX).unwrap();
        assert_eq!((body.len() as u64, more), (ENTRY_CAP, true));
        // xz (by liblzma) and zstd.
        let x = list(&mut Cursor::new(&XZ[..]), "a.txt.xz").unwrap();
        assert_eq!(x.format, ArchiveFormat::Xz);
        assert_eq!(read(&mut Cursor::new(&XZ[..]), "a.txt.xz", 0, 100).unwrap().1, b"hello preview\n");
        let z = list(&mut Cursor::new(&ZST[..]), "a.txt.zst").unwrap();
        assert_eq!(z.format, ArchiveFormat::Zst);
        assert_eq!(read(&mut Cursor::new(&ZST[..]), "a.txt.zst", 0, 100).unwrap().1, b"hello preview\n");
    }

    const XZ: [u8; 72] = [
        0xFD, 0x37, 0x7A, 0x58, 0x5A, 0x00, 0x00, 0x04, 0xE6, 0xD6, 0xB4, 0x46, 0x02, 0x00, 0x21, 0x01, 0x16, 0x00,
        0x00, 0x00, 0x74, 0x2F, 0xE5, 0xA3, 0x01, 0x00, 0x0D, 0x68, 0x65, 0x6C, 0x6C, 0x6F, 0x20, 0x70, 0x72, 0x65,
        0x76, 0x69, 0x65, 0x77, 0x0A, 0x00, 0x00, 0x00, 0x5A, 0xBF, 0x45, 0x59, 0x98, 0xE4, 0x17, 0x7C, 0x00, 0x01,
        0x26, 0x0E, 0x08, 0x1B, 0xE0, 0x04, 0x1F, 0xB6, 0xF3, 0x7D, 0x01, 0x00, 0x00, 0x00, 0x00, 0x04, 0x59, 0x5A,
    ];

    /// A zstd frame with one raw block.
    const ZST: [u8; 23] = [
        0x28, 0xB5, 0x2F, 0xFD, 0x20, 14, 0x71, 0, 0, b'h', b'e', b'l', b'l', b'o', b' ', b'p', b'r', b'e', b'v', b'i',
        b'e', b'w', b'\n',
    ];

    #[test]
    fn a_window_past_the_cap_is_refused_before_it_is_allocated() {
        // A zstd frame that asks for a 2 GiB window.
        let frame = [0x28, 0xB5, 0x2F, 0xFD, 0x00, 0xA8, 0x01, 0, 0];
        assert!(list(&mut Cursor::new(&frame[..]), "x.zst").is_err());
    }

    #[test]
    fn a_refused_name_is_never_unpacked() {
        let no = |n: &str| !n.contains("secret");
        let z = build(&[Part::new("a/secret.json", "x")]);
        assert_eq!(super::read(&mut Cursor::new(&z), "a.zip", 0, 10, &no), Err(FsErrorCode::Denied));
        let t = tars::archive(&[tars::entry("secret", b'0', b"x", None)]);
        assert_eq!(super::read(&mut Cursor::new(&t), "a.tar", 0, 10, &no), Err(FsErrorCode::Denied));
        assert_eq!(super::read(&mut Cursor::new(&gz(b"x")), "secret.gz", 0, 10, &no), Err(FsErrorCode::Denied));
    }

    #[test]
    fn other_containers_are_unsupported() {
        for b in [&b"7z\xBC\xAF\x27\x1C0000"[..], b"Rar!\x1A\x07\x00", b"BZh91AY&SY", b"MSCF\0\0\0\0", b""] {
            assert_eq!(list(&mut Cursor::new(b), "x"), Err(FsErrorCode::Unsupported));
        }
    }

    #[test]
    fn bidi_and_control_characters_in_names_are_escaped() {
        let z = build(&[Part::new("invoice\u{202E}fdp.exe", "x")]);
        let l = list(&mut Cursor::new(&z), "a.zip").unwrap();
        assert_eq!(l.entries[0].path, "invoice\\u{202e}fdp.exe");
    }

    #[test]
    fn broken_archives_never_panic() {
        let t = tars::archive(&[tars::entry("a", b'0', b"hello", None)]);
        for base in [build(&[Part::new("a", "hello"), Part::new("b/", "")]), gz(&t), ZST.to_vec(), XZ.to_vec()] {
            for i in 0..base.len() {
                for v in [0u8, 0xFF, base[i] ^ 0x40] {
                    let mut bad = base.clone();
                    bad[i] = v;
                    if let Ok(l) = list(&mut Cursor::new(&bad), "x") {
                        for e in &l.entries {
                            let _ = read(&mut Cursor::new(&bad), "x", e.index, 1000);
                        }
                    }
                }
            }
        }
    }
}
