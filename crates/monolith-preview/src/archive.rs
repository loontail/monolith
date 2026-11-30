//! Archives: a listing, and one entry read into memory under a cap (ide I16), or the entries an
//! extraction asks for streamed to it ([`each`]). Nothing is written here, so a path that climbs
//! out of its folder is listed and marked; the extraction checks every name itself. Compressed
//! tars are listed under a byte limit and a deadline, so a bomb ends as a listing with a note; a
//! 7z is listed from its header alone ([`crate::sevenz`]).

use std::io::{BufReader, Read, Seek, SeekFrom};
use std::time::{Duration, Instant};

use monolith_core::preview::{ArchiveEntry, ArchiveFormat, ArchiveListing, ArchiveWrite, PreviewNote, PreviewNoteCode};
use monolith_core::workspace::FsErrorCode;

use crate::sevenz::{self, SevenZ};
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

/// A password the user typed for an archive (a 7z's AES, a zip's ZipCrypto or WinZip AES). It
/// stays in memory: its `Debug` shows nothing, and its bytes are wiped when it is dropped.
#[derive(Clone)]
pub struct Secret(zeroize::Zeroizing<String>);

impl Secret {
    pub fn new(text: String) -> Secret {
        Secret(zeroize::Zeroizing::new(text))
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The password itself, for the archive readers and writers only.
    pub fn text(&self) -> &str {
        self.0.as_str()
    }
}

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Secret(..)")
    }
}

/// Whether `password` opens the archive `r` holds (see [`sevenz::check_password`],
/// [`zip::check_password`]); `Unsupported` for a format whose passwords are not read here.
pub fn check_password<R: Read + Seek>(r: &mut R, password: &Secret) -> Result<bool> {
    match detect(r)? {
        ArchiveFormat::SevenZ => sevenz::check_password(r, password),
        ArchiveFormat::Zip => {
            let dir = zip::read_dir(r, LIST_CAP)?;
            zip::check_password(r, &dir, password)
        }
        _ => Err(FsErrorCode::Unsupported),
    }
}

/// The container, by its first bytes.
pub fn detect<R: Read + Seek>(r: &mut R) -> Result<ArchiveFormat> {
    let head = head(r, 512)?;
    if head.starts_with(b"PK\x03\x04") || head.starts_with(b"PK\x05\x06") || head.starts_with(b"MZ") {
        return Ok(ArchiveFormat::Zip);
    }
    if head.starts_with(&sevenz::SIGNATURE) {
        return Ok(ArchiveFormat::SevenZ);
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
        // RAR, bzip2, CAB, ISO: not read here.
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
        ArchiveFormat::Tar | ArchiveFormat::Zip | ArchiveFormat::SevenZ => Box::new(b),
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

/// Packages whose contents are signed or checksummed: changing an entry breaks them.
const SIGNED: &[&str] = &[
    "jar", "war", "ear", "aar", "apk", "aab", "xpi", "vsix", "nupkg", "snupkg", "whl", "crate", "appx", "msix", "ipa",
];

/// Whether an archive of `format` named `name` takes new entries; `stub`: a zip with a program
/// before it.
pub fn write_of(format: ArchiveFormat, name: &str, stub: bool) -> ArchiveWrite {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    if SIGNED.contains(&ext.as_str()) {
        return ArchiveWrite::Signed;
    }
    match format {
        ArchiveFormat::Zip if ext == "zip" && !stub => ArchiveWrite::InPlace,
        ArchiveFormat::Zip => ArchiveWrite::ReadOnly,
        ArchiveFormat::Tar => ArchiveWrite::InPlace,
        ArchiveFormat::TarGz | ArchiveFormat::TarZst => ArchiveWrite::Rewrite,
        ArchiveFormat::SevenZ if ext == "7z" => ArchiveWrite::InPlace,
        ArchiveFormat::TarXz | ArchiveFormat::SevenZ => ArchiveWrite::ReadOnly,
        ArchiveFormat::Gz | ArchiveFormat::Xz | ArchiveFormat::Zst => ArchiveWrite::Single,
    }
}

/// Lists an archive. `name` is the file's own name (a single compressed file is listed as it
/// without its last extension); `password` opens a 7z's encrypted header, and the encrypted
/// entries of a 7z or a zip are previewable with it.
pub fn list<R: Read + Seek>(r: &mut R, name: &str, password: Option<&Secret>) -> Result<ArchiveListing> {
    let format = detect(r)?;
    let mut stub = false;
    let given = password.is_some_and(|p| !p.is_empty());
    let mut sealed = false;
    let mut locked = false;
    let (entries, total, truncated) = match format {
        ArchiveFormat::Zip => {
            let dir = zip::read_dir(r, LIST_CAP)?;
            stub = dir.has_stub();
            locked = dir.entries.iter().any(zip::ZipEntry::encrypted);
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
                    previewable: !e.is_dir() && !e.link && e.known() && (given || !e.encrypted()),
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
        ArchiveFormat::SevenZ => {
            let z = SevenZ::read(r, password)?;
            sealed = z.sealed();
            locked = sealed || (0..z.len()).any(|i| z.facts(i).is_some_and(|f| f.encrypted));
            let list: Vec<ArchiveEntry> = (0..z.len().min(LIST_CAP))
                .filter_map(|i| {
                    let f = z.facts(i)?;
                    let name = z.name(i);
                    Some(ArchiveEntry {
                        index: i as u32,
                        path: shown(name),
                        is_dir: f.kind == ItemKind::Dir,
                        size: f.size,
                        packed: f.packed,
                        mtime_ms: f.mtime_ms,
                        unsafe_path: is_unsafe_path(name),
                        encrypted: f.encrypted,
                        link: (f.kind == ItemKind::Link).then(String::new),
                        previewable: f.readable,
                    })
                })
                .collect();
            (list, z.len() as u64, z.len() > LIST_CAP)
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
        write: write_of(format, name, stub),
        encrypted: locked,
        names_encrypted: sealed,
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
/// entry's stored name before anything of it is unpacked (a credential file's name is refused);
/// `password` opens a 7z's encrypted header and entry, and a zip's encrypted entry.
pub fn read<R: Read + Seek>(
    r: &mut R,
    name: &str,
    index: u32,
    cap: u64,
    password: Option<&Secret>,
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
            let (body, more) = zip::read_entry(r, &dir, e, cap, password)?;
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
        ArchiveFormat::SevenZ => SevenZ::read(r, password)?.read_entry(r, index, cap, &check),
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

/// What an entry is, as an extraction meets it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ItemKind {
    File,
    Dir,
    /// A symbolic or hard link: never written.
    Link,
    /// A device, a pipe, anything else: never written.
    Other,
}

/// One entry of [`each`]: its place in the listing, its name as the archive stores it (not
/// escaped, not checked: the caller makes it safe or leaves it out).
#[derive(Clone, Debug)]
pub struct Item<'a> {
    pub index: u32,
    pub name: &'a str,
    pub kind: ItemKind,
    /// The size the archive declares (a claim; what is read is what counts).
    pub size: u64,
    /// Bytes in the archive (0 when the format does not say).
    pub packed: u64,
    pub mtime_ms: Option<i64>,
    pub encrypted: bool,
    /// Encrypted where a password would open it here (a 7z's, a zip's), and none was given.
    pub locked: bool,
    /// Its bytes can be unpacked here (a file, a known method, not encrypted or opened by the
    /// password given).
    pub readable: bool,
}

/// What [`each`] does with an entry.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Want {
    Skip,
    /// Its bytes go to [`Visitor::take`].
    Take,
    /// The walk ends here.
    Stop,
}

/// The two questions [`each`] asks of every entry.
pub trait Visitor {
    fn wants(&mut self, item: &Item<'_>) -> Want;
    /// An entry that was wanted, with a reader over its unpacked bytes.
    fn take(&mut self, item: &Item<'_>, data: &mut dyn Read) -> Result<()>;
}

/// Caps of [`each`].
#[derive(Clone, Copy, Debug)]
pub struct Caps {
    pub entries: usize,
    /// Bytes of an unpacked tar stream walked.
    pub bytes: u64,
}

/// Walks every entry of an archive in order, for extraction: the visitor picks the entries
/// whose bytes it wants and reads them as a stream (nothing is held in memory here). `name` is
/// the file's own name, as for [`list`]. True when the walk reached the archive's end (or the
/// visitor stopped it); false at a cap or where the archive broke off. A 7z's visitor is asked
/// about a whole block's entries before it reads the bytes of any ([`SevenZ::each`]); `password`
/// opens its encrypted header and entries, and a zip's encrypted entries.
pub fn each<R: Read + Seek>(
    r: &mut R,
    name: &str,
    caps: Caps,
    password: Option<&Secret>,
    visitor: &mut dyn Visitor,
) -> Result<bool> {
    let format = detect(r)?;
    match format {
        ArchiveFormat::Zip => {
            let dir = zip::read_dir(r, caps.entries)?;
            let given = password.filter(|p| !p.is_empty());
            for (i, e) in dir.entries.iter().enumerate() {
                let kind = if e.link {
                    ItemKind::Link
                } else if e.is_dir() {
                    ItemKind::Dir
                } else {
                    ItemKind::File
                };
                let opens = !e.encrypted() || given.is_some();
                let item = Item {
                    index: i as u32,
                    name: &e.name,
                    kind,
                    size: e.size,
                    packed: e.packed,
                    mtime_ms: e.mtime_ms,
                    encrypted: e.encrypted(),
                    locked: e.encrypted() && e.known() && given.is_none() && kind == ItemKind::File,
                    readable: kind == ItemKind::File && e.known() && opens,
                };
                match visitor.wants(&item) {
                    Want::Skip => {}
                    Want::Stop => return Ok(true),
                    Want::Take if item.readable => {
                        zip::stream_entry(r, &dir, e, given, |data| visitor.take(&item, data))?;
                    }
                    Want::Take => return Err(FsErrorCode::Unsupported),
                }
            }
            Ok(!dir.truncated)
        }
        ArchiveFormat::Tar | ArchiveFormat::TarGz | ArchiveFormat::TarXz | ArchiveFormat::TarZst => {
            let mut s = unpack(r, format)?;
            // No deadline: an extraction takes as long as it takes; the visitor can stop it.
            let limits = tar::Limits {
                bytes: caps.bytes,
                entries: caps.entries,
                deadline: Instant::now() + Duration::from_secs(60 * 60 * 24),
            };
            let end = tar::walk(&mut *s, &limits, |i, e, data| {
                let kind = match e.kind {
                    TarKind::File => ItemKind::File,
                    TarKind::Dir => ItemKind::Dir,
                    TarKind::Link => ItemKind::Link,
                    TarKind::Other => ItemKind::Other,
                };
                let item = Item {
                    index: i as u32,
                    name: &e.name,
                    kind,
                    size: e.size,
                    packed: 0,
                    mtime_ms: e.mtime_ms,
                    encrypted: false,
                    locked: false,
                    readable: kind == ItemKind::File,
                };
                match visitor.wants(&item) {
                    Want::Skip => Ok(Step::Next),
                    Want::Stop => Ok(Step::Stop),
                    Want::Take if item.readable => visitor.take(&item, data).map(|()| Step::Next),
                    Want::Take => Err(FsErrorCode::Unsupported),
                }
            })?;
            Ok(end == End::Done)
        }
        ArchiveFormat::SevenZ => SevenZ::read(r, password)?.each(r, caps, visitor),
        ArchiveFormat::Gz | ArchiveFormat::Xz | ArchiveFormat::Zst => {
            let inner = inner_name(r, format, name)?;
            let item = Item {
                index: 0,
                name: &inner,
                kind: ItemKind::File,
                size: 0,
                packed: 0,
                mtime_ms: None,
                encrypted: false,
                locked: false,
                readable: true,
            };
            if visitor.wants(&item) == Want::Take {
                let mut s = unpack(r, format)?;
                visitor.take(&item, &mut (&mut *s).take(caps.bytes))?;
            }
            Ok(true)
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
        super::read(r, name, index, cap, None, &|_| true)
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
        let l = list(&mut Cursor::new(&z), "a.zip", None).unwrap();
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
        let l = list(&mut Cursor::new(&z), "bomb.zip", None).unwrap();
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
            let l = list(&mut Cursor::new(&bytes), "a.tar", None).unwrap();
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

    /// Takes every readable entry whose name passes `pick`, keeping what it read.
    struct Collect<F: Fn(&str) -> bool> {
        pick: F,
        seen: Vec<(u32, String, ItemKind)>,
        taken: Vec<(String, Vec<u8>)>,
    }

    impl<F: Fn(&str) -> bool> Visitor for Collect<F> {
        fn wants(&mut self, item: &Item<'_>) -> Want {
            self.seen.push((item.index, item.name.to_string(), item.kind));
            if item.readable && (self.pick)(item.name) { Want::Take } else { Want::Skip }
        }

        fn take(&mut self, item: &Item<'_>, data: &mut dyn Read) -> Result<()> {
            let mut body = Vec::new();
            data.read_to_end(&mut body).map_err(|_| FsErrorCode::Damaged)?;
            self.taken.push((item.name.to_string(), body));
            Ok(())
        }
    }

    #[test]
    fn each_streams_the_entries_it_is_asked_for() {
        let caps = Caps { entries: 100, bytes: 1 << 20 };
        let t = tars::archive(&[
            tars::entry("src/", b'5', b"", None),
            tars::entry("src/a.txt", b'0', b"hello", None),
            tars::entry("ln", b'2', b"", None),
            tars::entry("b.txt", b'0', b"bye", None),
        ]);
        let z = build(&[Part::new("src/", ""), Part::new("src/a.txt", "hello"), Part::new("b.txt", "bye")]);
        for (bytes, kinds) in [
            (t.clone(), vec![ItemKind::Dir, ItemKind::File, ItemKind::Link, ItemKind::File]),
            (gz(&t), vec![ItemKind::Dir, ItemKind::File, ItemKind::Link, ItemKind::File]),
            (z, vec![ItemKind::Dir, ItemKind::File, ItemKind::File]),
        ] {
            let mut v = Collect { pick: |n: &str| n.ends_with("a.txt"), seen: vec![], taken: vec![] };
            assert!(each(&mut Cursor::new(&bytes), "x", caps, None, &mut v).unwrap());
            assert_eq!(v.seen.iter().map(|s| s.2).collect::<Vec<_>>(), kinds);
            assert_eq!(v.seen.iter().map(|s| s.0).collect::<Vec<_>>(), (0..kinds.len() as u32).collect::<Vec<_>>());
            assert_eq!(v.taken, [("src/a.txt".to_string(), b"hello".to_vec())]);
        }
        // One compressed file is one entry named after it.
        let mut v = Collect { pick: |_: &str| true, seen: vec![], taken: vec![] };
        assert!(
            each(
                &mut Cursor::new(gz(b"a,b
")),
                "data.csv.gz",
                caps,
                None,
                &mut v
            )
            .unwrap()
        );
        assert_eq!(
            v.taken,
            [(
                "data.csv".to_string(),
                b"a,b
"
                .to_vec()
            )]
        );
        // A cap on the entries ends the walk short.
        let mut v = Collect { pick: |_: &str| false, seen: vec![], taken: vec![] };
        assert!(!each(&mut Cursor::new(&t), "x", Caps { entries: 2, bytes: 1 << 20 }, None, &mut v).unwrap());
    }

    #[test]
    fn single_compressed_files() {
        let g = gz(b"one,two\n1,2\n");
        let l = list(&mut Cursor::new(&g), "data.csv.gz", None).unwrap();
        assert_eq!((l.format, l.entries[0].path.as_str()), (ArchiveFormat::Gz, "data.csv"));
        assert_eq!(read(&mut Cursor::new(&g), "data.csv.gz", 0, 7).unwrap().1, b"one,two");
        // 64 MB of zeros in a few KB stop at the cap.
        let bomb = gz(&vec![0u8; 64 << 20]);
        let (_, body, more) = read(&mut Cursor::new(&bomb), "x.gz", 0, u64::MAX).unwrap();
        assert_eq!((body.len() as u64, more), (ENTRY_CAP, true));
        // xz (by liblzma) and zstd.
        let x = list(&mut Cursor::new(&XZ[..]), "a.txt.xz", None).unwrap();
        assert_eq!(x.format, ArchiveFormat::Xz);
        assert_eq!(read(&mut Cursor::new(&XZ[..]), "a.txt.xz", 0, 100).unwrap().1, b"hello preview\n");
        let z = list(&mut Cursor::new(&ZST[..]), "a.txt.zst", None).unwrap();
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
        assert!(list(&mut Cursor::new(&frame[..]), "x.zst", None).is_err());
    }

    #[test]
    fn a_refused_name_is_never_unpacked() {
        let no = |n: &str| !n.contains("secret");
        let z = build(&[Part::new("a/secret.json", "x")]);
        assert_eq!(super::read(&mut Cursor::new(&z), "a.zip", 0, 10, None, &no), Err(FsErrorCode::Denied));
        let t = tars::archive(&[tars::entry("secret", b'0', b"x", None)]);
        assert_eq!(super::read(&mut Cursor::new(&t), "a.tar", 0, 10, None, &no), Err(FsErrorCode::Denied));
        assert_eq!(super::read(&mut Cursor::new(&gz(b"x")), "secret.gz", 0, 10, None, &no), Err(FsErrorCode::Denied));
    }

    #[test]
    fn what_takes_new_entries() {
        use ArchiveFormat as F;
        use ArchiveWrite as W;
        for (format, name, stub, want) in [
            (F::Zip, "a.zip", false, W::InPlace),
            (F::Zip, "a.ZIP", true, W::ReadOnly),
            (F::Zip, "app.apk", false, W::Signed),
            (F::Zip, "x.whl", false, W::Signed),
            (F::Zip, "noext", false, W::ReadOnly),
            (F::Tar, "a.tar", false, W::InPlace),
            (F::TarGz, "a.tgz", false, W::Rewrite),
            (F::TarGz, "serde-1.0.0.crate", false, W::Signed),
            (F::TarZst, "a.tar.zst", false, W::Rewrite),
            (F::TarXz, "a.tar.xz", false, W::ReadOnly),
            (F::SevenZ, "a.7Z", false, W::InPlace),
            (F::SevenZ, "a.7z.001", false, W::ReadOnly),
            (F::Gz, "a.csv.gz", false, W::Single),
        ] {
            assert_eq!(write_of(format, name, stub), want, "{name}");
        }
        let z = build(&[Part::new("a", "x")]);
        assert_eq!(list(&mut Cursor::new(&z), "a.zip", None).unwrap().write, W::InPlace);
    }

    /// How a test zip's files are encrypted.
    #[derive(Clone, Copy, Debug)]
    enum Lock {
        ZipCrypto,
        Aes(::zip::AesMode),
    }

    /// A zip written by the zip crate: `src/` plain, the files encrypted with `password` by `lock`
    /// (deflated, or stored with `stored`), and `open.txt` plain.
    fn locked_zip(password: &str, lock: Lock, stored: bool) -> Vec<u8> {
        use ::zip::unstable::write::FileOptionsExt;
        use ::zip::write::SimpleFileOptions;
        let mut z = ::zip::ZipWriter::new(Cursor::new(Vec::new()));
        let method = if stored { ::zip::CompressionMethod::Stored } else { ::zip::CompressionMethod::Deflated };
        let plain = SimpleFileOptions::default().compression_method(method);
        let secret = match lock {
            Lock::ZipCrypto => plain.with_deprecated_encryption(password.as_bytes()).unwrap(),
            Lock::Aes(mode) => plain.with_aes_encryption(mode, password),
        };
        z.add_directory("src", plain).unwrap();
        z.start_file("src/a.txt", secret).unwrap();
        z.write_all(&b"hello ".repeat(400)).unwrap();
        z.start_file("b.txt", secret).unwrap();
        z.write_all(b"bye").unwrap();
        z.start_file("open.txt", plain).unwrap();
        z.write_all(b"open").unwrap();
        z.finish().unwrap().into_inner()
    }

    fn secret(s: &str) -> Secret {
        Secret::new(s.to_string())
    }

    #[test]
    fn encrypted_zip_entries_open_with_their_password_only() {
        let locks = [
            Lock::ZipCrypto,
            Lock::Aes(::zip::AesMode::Aes128),
            Lock::Aes(::zip::AesMode::Aes192),
            Lock::Aes(::zip::AesMode::Aes256),
        ];
        for lock in locks {
            for stored in [false, true] {
                let what = format!("{lock:?} stored {stored}");
                let z = locked_zip("пароль 1", lock, stored);
                let right = secret("пароль 1");
                let wrong = secret("пароль 2");
                // Without it: listed, marked, not previewable; the plain entry reads.
                let l = list(&mut Cursor::new(&z), "a.zip", None).unwrap();
                assert!(l.encrypted && !l.names_encrypted, "{what}");
                let shown: Vec<(&str, bool, bool)> =
                    l.entries.iter().map(|e| (e.path.as_str(), e.encrypted, e.previewable)).collect();
                assert_eq!(
                    shown,
                    [
                        ("src/", false, false),
                        ("src/a.txt", true, false),
                        ("b.txt", true, false),
                        ("open.txt", false, true)
                    ],
                    "{what}"
                );
                assert_eq!(read(&mut Cursor::new(&z), "a.zip", 2, 100), Err(FsErrorCode::Encrypted), "{what}");
                assert_eq!(read(&mut Cursor::new(&z), "a.zip", 3, 100).unwrap().1, b"open");
                // A wrong one reads nothing.
                let got = super::read(&mut Cursor::new(&z), "a.zip", 1, 1 << 20, Some(&wrong), &|_| true);
                assert_eq!(got.err(), Some(FsErrorCode::Encrypted), "{what}");
                assert_eq!(check_password(&mut Cursor::new(&z), &wrong), Ok(false), "{what}");
                // The right one.
                assert_eq!(check_password(&mut Cursor::new(&z), &right), Ok(true), "{what}");
                let l = list(&mut Cursor::new(&z), "a.zip", Some(&right)).unwrap();
                assert!(l.entries.iter().filter(|e| !e.is_dir).all(|e| e.previewable), "{what}");
                let got = super::read(&mut Cursor::new(&z), "a.zip", 1, 1 << 20, Some(&right), &|_| true).unwrap();
                assert_eq!(got.1, b"hello ".repeat(400), "{what}");
                let mut v = Collect { pick: |_: &str| true, seen: vec![], taken: vec![] };
                let caps = Caps { entries: 100, bytes: 1 << 20 };
                assert!(each(&mut Cursor::new(&z), "a.zip", caps, Some(&right), &mut v).unwrap());
                assert_eq!(
                    v.taken.iter().map(|(n, b)| (n.as_str(), b.len())).collect::<Vec<_>>(),
                    [("src/a.txt", 2400), ("b.txt", 3), ("open.txt", 4)],
                    "{what}"
                );
            }
        }
    }

    #[test]
    fn an_extraction_without_the_password_sees_the_entries_locked() {
        struct Seen(Vec<(bool, bool)>);
        impl Visitor for Seen {
            fn wants(&mut self, item: &Item<'_>) -> Want {
                self.0.push((item.locked, item.readable));
                Want::Skip
            }
            fn take(&mut self, _: &Item<'_>, _: &mut dyn Read) -> Result<()> {
                Ok(())
            }
        }
        let z = locked_zip("pw", Lock::Aes(::zip::AesMode::Aes256), false);
        let mut v = Seen(Vec::new());
        each(&mut Cursor::new(&z), "a.zip", Caps { entries: 100, bytes: 1 << 20 }, None, &mut v).unwrap();
        assert_eq!(v.0, [(false, false), (true, false), (true, false), (false, true)]);
    }

    #[test]
    fn a_damaged_encrypted_entry_fails_its_check() {
        for lock in [Lock::ZipCrypto, Lock::Aes(::zip::AesMode::Aes256)] {
            let mut z = locked_zip("pw", lock, true);
            // A byte in the middle of `src/a.txt`'s 2400 stored bytes.
            let at = z.windows(9).position(|w| w == b"src/a.txt").unwrap() + 9 + 1000;
            z[at] ^= 0x01;
            let got = super::read(&mut Cursor::new(&z), "a.zip", 1, 1 << 20, Some(&secret("pw")), &|_| true);
            assert_eq!(got.err(), Some(FsErrorCode::Encrypted), "{lock:?}");
        }
    }

    #[test]
    fn broken_encrypted_zips_never_panic() {
        let pw = secret("pw");
        for lock in [Lock::ZipCrypto, Lock::Aes(::zip::AesMode::Aes256)] {
            let base = locked_zip("pw", lock, false);
            for i in (0..base.len()).step_by(5) {
                let mut bad = base.clone();
                bad[i] ^= 0x5A;
                let r = crate::guarded(|| {
                    if let Ok(l) = list(&mut Cursor::new(&bad), "x.zip", Some(&pw)) {
                        for e in &l.entries {
                            let _ =
                                super::read(&mut Cursor::new(&bad), "x.zip", e.index, 1 << 20, Some(&pw), &|_| true);
                        }
                    }
                    let _ = check_password(&mut Cursor::new(&bad), &pw);
                    Ok(())
                });
                assert_eq!(r, Ok(()), "byte {i} of {lock:?}");
            }
        }
    }

    #[test]
    fn other_containers_are_unsupported() {
        for b in [&b"Rar!\x1A\x07\x00"[..], b"BZh91AY&SY", b"MSCF\0\0\0\0", b""] {
            assert_eq!(list(&mut Cursor::new(b), "x", None), Err(FsErrorCode::Unsupported));
        }
        // A 7z of a version not read here.
        assert_eq!(list(&mut Cursor::new(b"7z\xBC\xAF\x27\x1C\x01\x04"), "x", None), Err(FsErrorCode::Unsupported));
    }

    #[test]
    fn bidi_and_control_characters_in_names_are_escaped() {
        let z = build(&[Part::new("invoice\u{202E}fdp.exe", "x")]);
        let l = list(&mut Cursor::new(&z), "a.zip", None).unwrap();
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
                    if let Ok(l) = list(&mut Cursor::new(&bad), "x", None) {
                        for e in &l.entries {
                            let _ = read(&mut Cursor::new(&bad), "x", e.index, 1000);
                        }
                    }
                }
            }
        }
    }
}
