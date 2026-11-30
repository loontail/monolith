//! Writing an archive: a new one from files and folders, or a copy of an existing one with
//! entries left out, renamed and others added (the only way to change a compressed tar, and the
//! safe way to change any archive: the new one is written beside the old and takes its place at
//! the end).
//!
//! - **zip**: deflate; entries of the old archive are copied as they are stored (nothing is
//!   unpacked, so a bomb inside stays packed), under a new name where they move. With a [`Lock`]
//!   files are encrypted with AES-256 (WinZip AE-2); an old encrypted zip's entries keep their own
//!   encryption, and what is added to it is encrypted with its password.
//! - **tar, tar.gz, tar.zst**: GNU headers; the old archive's headers are copied byte for byte,
//!   its long names and PAX records with the entry they belong to (a moved entry gets a header of
//!   its new name). zstd is written at ruzstd's one level ("fastest", about zstd's level 1), as
//!   one frame. A tar holds no password.
//! - **7z**: LZMA2, small files together in solid blocks (`seven.rs`); an old archive's packed
//!   blocks are copied as they are, their entries under their new names.
//!
//! Setting, changing or removing a password copies with [`Old::recode`]: every entry is unpacked
//! (with the old password) and packed again under the new lock, or none.
//!
//! Every file is read for exactly the size it was given: one that grows or shrinks meanwhile
//! fails the whole write rather than leave a broken entry. A stop flag ends it between chunks.

use std::io::{self, BufReader, Read, Seek, Write};
use std::sync::atomic::{AtomicBool, Ordering};

use tar::{EntryType, Header};
use zeroize::Zeroizing;
use zip::write::{FileOptions, SimpleFileOptions};
use zip::{AesMode, CompressionMethod, DateTime, ZipArchive, ZipWriter};

use crate::seven::SevenSink;
use crate::{ArchiveError, Result};

/// The password a new archive's files are encrypted with: the user typed it in Monolith's own
/// dialog, and nothing here keeps it past the write.
#[derive(Clone, Copy)]
pub struct Lock<'a> {
    pub password: &'a str,
    /// A 7z's header too, so its names need the password (a zip's names are never encrypted).
    pub names: bool,
}

impl std::fmt::Debug for Lock<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Lock").field("names", &self.names).finish_non_exhaustive()
    }
}

/// An archive of the same kind written again: its entries go into the new one.
pub struct Old<'a> {
    pub data: &'a mut dyn ReadSeek,
    /// What opens its encrypted entries (a 7z's header too).
    pub password: Option<&'a str>,
    /// Every entry is unpacked and packed again under the new archive's lock, or none (a password
    /// set, changed or removed). Without it entries are copied as they are packed, encrypted or
    /// not, and what is added to an encrypted archive is encrypted with its password.
    pub recode: bool,
}

/// Which entries of an old archive stay and under which name: it is asked with each entry's place
/// and stored name (a folder's with `/`), and answers the name it keeps (the same or a new one,
/// a folder's with `/`), or none for an entry that goes.
pub type Keep<'a> = &'a mut dyn FnMut(usize, &str) -> Option<String>;

/// Entries an archive that is copied may have.
pub const COPY_ENTRIES: usize = 200_000;
/// A long name or a PAX record kept while it waits for its entry.
const META_CAP: u64 = 1 << 20;
/// The zstd window an old archive may ask for.
const WINDOW_CAP: u64 = 64 << 20;
/// What may follow the end of an old tar inside its zstd frame.
const TAIL_CAP: u64 = 1 << 20;
const CHUNK: usize = 256 << 10;

/// What Monolith writes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Kind {
    Zip,
    Tar,
    TarGz,
    TarZst,
    SevenZ,
}

impl Kind {
    /// The extension a new archive of this kind gets.
    pub fn extension(self) -> &'static str {
        match self {
            Kind::Zip => "zip",
            Kind::Tar => "tar",
            Kind::TarGz => "tar.gz",
            Kind::TarZst => "tar.zst",
            Kind::SevenZ => "7z",
        }
    }

    /// Changing it means writing all of it again through a compressor.
    pub fn compressed(self) -> bool {
        matches!(self, Kind::TarGz | Kind::TarZst)
    }
}

/// Seekable input.
pub trait ReadSeek: Read + Seek {}
impl<T: Read + Seek> ReadSeek for T {}

/// What goes into an archive being written. Names are relative, with `/`, and checked by the
/// caller ([`crate::safe_relative`]).
pub trait Sink {
    /// A file of exactly `size` bytes read from `data`.
    fn file(&mut self, name: &str, mtime_ms: Option<i64>, size: u64, data: &mut dyn Read) -> Result<()>;
    /// A folder.
    fn dir(&mut self, name: &str, mtime_ms: Option<i64>) -> Result<()>;
    /// The entries of `old` that `keep` keeps, under the names it gives; how many were copied.
    fn copy(&mut self, old: Old<'_>, keep: Keep<'_>) -> Result<u32>;
}

/// How far a write is: bytes moved so far, unpacked.
pub type Progress<'a> = &'a (dyn Fn(u64) + Sync);

/// Writes an archive of `kind` into `out`: `fill` adds what goes in, its files encrypted with
/// `lock` (a zip or a 7z; a tar refuses one as `Unsupported`). Returns `out` once the archive is
/// complete (flushed, not synced).
pub fn write<W: Write + Seek + Send>(
    kind: Kind,
    out: W,
    lock: Option<Lock<'_>>,
    stop: &AtomicBool,
    progress: Progress<'_>,
    fill: impl FnOnce(&mut dyn Sink) -> Result<()>,
) -> Result<W> {
    let feed = Feed { stop, progress };
    let lock = lock.filter(|l| !l.password.is_empty());
    if lock.is_some() && !matches!(kind, Kind::Zip | Kind::SevenZ) {
        return Err(ArchiveError::Unsupported);
    }
    match kind {
        Kind::Zip => {
            let password = lock.map(|l| Zeroizing::new(l.password.to_string()));
            let mut sink = ZipSink { z: ZipWriter::new(out), feed, password, fixed: lock.is_some(), closed: false };
            fill(&mut sink)?;
            let mut out = sink.z.finish().map_err(zip_error)?;
            out.flush()?;
            Ok(out)
        }
        Kind::Tar => {
            let mut sink = TarSink { b: tar::Builder::new(io::BufWriter::new(out)), kind, feed };
            fill(&mut sink)?;
            let w = sink.b.into_inner()?;
            w.into_inner().map_err(|e| ArchiveError::Io(e.into_error()))
        }
        Kind::TarGz => {
            let gz = flate2::write::GzEncoder::new(io::BufWriter::new(out), flate2::Compression::default());
            let mut sink = TarSink { b: tar::Builder::new(gz), kind, feed };
            fill(&mut sink)?;
            let w = sink.b.into_inner()?.finish()?;
            w.into_inner().map_err(|e| ArchiveError::Io(e.into_error()))
        }
        Kind::TarZst => zst(out, |w| {
            let mut sink = TarSink { b: tar::Builder::new(io::BufWriter::with_capacity(CHUNK, w)), kind, feed };
            fill(&mut sink)?;
            sink.b.into_inner()?.flush()?;
            Ok(())
        }),
        Kind::SevenZ => {
            let mut sink = SevenSink::new(io::BufWriter::with_capacity(CHUNK, out), feed, lock)?;
            fill(&mut sink)?;
            sink.finish()?.into_inner().map_err(|e| ArchiveError::Io(e.into_error()))
        }
    }
}

/// A tar stream written into a zstd frame by a compressor thread: ruzstd compresses from a
/// reader, so the tar goes through a pipe. Its own errors are latched, never panics.
fn zst<W: Write + Send>(mut out: W, fill: impl FnOnce(io::PipeWriter) -> Result<()>) -> Result<W> {
    let (reader, writer) = io::pipe()?;
    let failed = std::thread::scope(|s| {
        let drain = &mut out;
        let compressor = s.spawn(move || {
            let mut latch = Latch { inner: drain, error: None };
            let mut source = Latch { inner: reader, error: None };
            let mut c = ruzstd::encoding::FrameCompressor::new(ruzstd::encoding::CompressionLevel::Fastest);
            c.set_source(&mut source);
            c.set_drain(&mut latch);
            c.compress();
            drop(c);
            latch.error.or(source.error)
        });
        let filled = fill(writer);
        let compressed = compressor.join().map_err(|_| ArchiveError::Io(io::Error::other("the compressor stopped")));
        match (filled, compressed) {
            (Err(e), _) => Err(e),
            (Ok(()), Err(e)) => Err(e),
            (Ok(()), Ok(Some(e))) => Err(ArchiveError::Io(e)),
            (Ok(()), Ok(None)) => Ok(()),
        }
    });
    failed?;
    out.flush()?;
    Ok(out)
}

/// Keeps the first error of the stream it wraps and answers as if nothing happened (a read
/// ends, a write is dropped), so a library that unwraps them never panics.
struct Latch<T> {
    inner: T,
    error: Option<io::Error>,
}

impl<T: Write> Write for Latch<T> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        if self.error.is_none()
            && let Err(e) = self.inner.write_all(buf)
        {
            self.error = Some(e);
        }
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        if self.error.is_none()
            && let Err(e) = self.inner.flush()
        {
            self.error = Some(e);
        }
        Ok(())
    }
}

impl<T: Read> Read for Latch<T> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.error.is_some() {
            return Ok(0);
        }
        match self.inner.read(buf) {
            Ok(n) => Ok(n),
            Err(e) => {
                self.error = Some(e);
                Ok(0)
            }
        }
    }
}

/// The stop flag and the progress of one write.
#[derive(Clone, Copy)]
pub(crate) struct Feed<'a> {
    stop: &'a AtomicBool,
    pub(crate) progress: Progress<'a>,
}

impl Feed<'_> {
    pub(crate) fn check(&self) -> Result<()> {
        if self.stop.load(Ordering::Relaxed) { Err(ArchiveError::Stopped) } else { Ok(()) }
    }

    /// Copies exactly `size` bytes of `data` into `out`.
    pub(crate) fn exact(&self, data: &mut dyn Read, out: &mut dyn Write, size: u64) -> Result<()> {
        let mut buf = vec![0u8; CHUNK];
        let mut left = size;
        while left > 0 {
            self.check()?;
            let want = usize::try_from(left).unwrap_or(usize::MAX).min(buf.len());
            let n = data.read(&mut buf[..want])?;
            if n == 0 {
                return Err(ArchiveError::Changed);
            }
            out.write_all(&buf[..n])?;
            left -= n as u64;
            (self.progress)(n as u64);
        }
        // Grown meanwhile: the entry would not hold what is there now.
        let mut one = [0u8; 1];
        if data.read(&mut one)? > 0 {
            return Err(ArchiveError::Changed);
        }
        Ok(())
    }
}

/// Exactly `left` bytes of a source, then the end; an early end is an error, so a tar entry is
/// never shorter than its header says.
pub(crate) struct Exact<'a, 'b> {
    pub(crate) inner: &'a mut dyn Read,
    pub(crate) left: u64,
    pub(crate) feed: Feed<'b>,
}

impl Read for Exact<'_, '_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.left == 0 {
            let mut one = [0u8; 1];
            return match self.inner.read(&mut one)? {
                0 => Ok(0),
                _ => Err(changed()),
            };
        }
        if self.feed.stop.load(Ordering::Relaxed) {
            return Err(io::Error::new(io::ErrorKind::Interrupted, Stop));
        }
        let want = usize::try_from(self.left).unwrap_or(usize::MAX).min(buf.len());
        let n = self.inner.read(&mut buf[..want])?;
        if n == 0 {
            return Err(changed());
        }
        self.left -= n as u64;
        (self.feed.progress)(n as u64);
        Ok(n)
    }
}

/// The marker of a stopped write inside an `io::Error`.
#[derive(Debug)]
struct Stop;

impl std::fmt::Display for Stop {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("stopped")
    }
}

impl std::error::Error for Stop {}

/// The marker of a file that changed while it was read.
#[derive(Debug)]
struct Changed;

impl std::fmt::Display for Changed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("the file changed while it was read")
    }
}

impl std::error::Error for Changed {}

fn changed() -> io::Error {
    io::Error::other(Changed)
}

impl From<io::Error> for ArchiveError {
    fn from(e: io::Error) -> ArchiveError {
        match e.get_ref() {
            Some(inner) if inner.is::<Stop>() => ArchiveError::Stopped,
            Some(inner) if inner.is::<Changed>() => ArchiveError::Changed,
            _ => ArchiveError::Io(e),
        }
    }
}

fn zip_error(e: zip::result::ZipError) -> ArchiveError {
    match e {
        zip::result::ZipError::Io(e) => e.into(),
        _ => ArchiveError::Damaged,
    }
}

/// Days since 1970-01-01 as a civil date.
fn civil(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = u32::try_from(doy - (153 * mp + 2) / 5 + 1).unwrap_or(1);
    let m = u32::try_from(if mp < 10 { mp + 3 } else { mp - 9 }).unwrap_or(1);
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// A zip time from milliseconds since 1970 (UTC, as the zip reader takes it back), clamped to
/// what DOS times hold.
fn dos_time(mtime_ms: Option<i64>) -> DateTime {
    let Some(ms) = mtime_ms else { return DateTime::default() };
    let secs = ms.div_euclid(1000);
    let (y, m, d) = civil(secs.div_euclid(86_400));
    let t = secs.rem_euclid(86_400);
    let (hh, mm, ss) = (t / 3600, t / 60 % 60, t % 60);
    let year = u16::try_from(y.clamp(1980, 2107)).unwrap_or(1980);
    let part = |v: i64| u8::try_from(v).unwrap_or(0);
    DateTime::from_date_and_time(year, part(i64::from(m)), part(i64::from(d)), part(hh), part(mm), part(ss))
        .unwrap_or_default()
}

struct ZipSink<'a, W: Write + Seek> {
    z: ZipWriter<W>,
    feed: Feed<'a>,
    /// What new files are encrypted with (AES-256).
    password: Option<Zeroizing<String>>,
    /// The password is the write's own: an old archive's never takes its place.
    fixed: bool,
    /// The old archive is encrypted and its password was not given: nothing is added to it.
    closed: bool,
}

/// A zip entry's options: deflated, AES-256 with `password`.
fn zip_options<'k>(password: Option<&'k str>, size: u64, mtime: DateTime, mode: u32) -> FileOptions<'k, 'static, ()> {
    let options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .unix_permissions(mode)
        .large_file(size >= 0xFFFF_0000)
        .last_modified_time(mtime);
    match password {
        Some(p) => options.with_aes_encryption(AesMode::Aes256, p),
        None => options,
    }
}

/// An error reading an old entry: where it was encrypted, bytes that fail to unpack or to check
/// were read with a wrong password.
fn old_entry_error(e: zip::result::ZipError, encrypted: bool) -> ArchiveError {
    use zip::result::ZipError as Z;
    match e {
        Z::InvalidPassword => ArchiveError::Encrypted,
        Z::UnsupportedArchive(_) => ArchiveError::Unsupported,
        Z::Io(e) if encrypted && e.kind() != io::ErrorKind::Interrupted => match ArchiveError::from(e) {
            ArchiveError::Io(_) => ArchiveError::Encrypted,
            ours => ours,
        },
        e => zip_error(e),
    }
}

impl<W: Write + Seek> ZipSink<'_, W> {
    /// Copies entry `i` of `archive` unpacked, under `name`, encrypted with the sink's password.
    fn recode<R: Read + Seek>(
        &mut self,
        archive: &mut ZipArchive<R>,
        i: usize,
        name: &str,
        password: Option<&str>,
    ) -> Result<()> {
        let raw = archive.by_index_raw(i).map_err(zip_error)?;
        let encrypted = raw.encrypted();
        let (is_dir, link, size) = (raw.is_dir(), raw.is_symlink(), raw.size());
        let mtime = raw.last_modified().filter(DateTime::is_valid).unwrap_or_default();
        let mode = raw.unix_mode().map_or(if is_dir { 0o755 } else { 0o644 }, |m| m & 0o777);
        if is_dir {
            drop(raw);
            let options = SimpleFileOptions::default().unix_permissions(mode).last_modified_time(mtime);
            return self.z.add_directory(name.trim_end_matches('/'), options).map_err(zip_error);
        }
        if link {
            // A link's target is metadata, never a file's bytes: it stays as it is stored.
            return self.z.raw_copy_file_rename(raw, name).map_err(zip_error);
        }
        drop(raw);
        let mut file = match (encrypted, password) {
            (true, Some(p)) => archive.by_index_decrypt(i, p.as_bytes()),
            (true, None) => return Err(ArchiveError::Encrypted),
            (false, _) => archive.by_index(i),
        }
        .map_err(|e| old_entry_error(e, encrypted))?;
        let password = self.password.as_deref().map(String::as_str);
        let options = zip_options(password, size, mtime, mode);
        self.z.start_file(name, options).map_err(zip_error)?;
        let feed = self.feed;
        let mut buf = vec![0u8; CHUNK];
        loop {
            feed.check()?;
            let n = file.read(&mut buf).map_err(|e| old_entry_error(zip::result::ZipError::Io(e), encrypted))?;
            if n == 0 {
                break;
            }
            self.z.write_all(&buf[..n])?;
            (feed.progress)(n as u64);
        }
        Ok(())
    }
}

impl<W: Write + Seek> Sink for ZipSink<'_, W> {
    fn file(&mut self, name: &str, mtime_ms: Option<i64>, size: u64, data: &mut dyn Read) -> Result<()> {
        self.feed.check()?;
        if self.closed {
            return Err(ArchiveError::Encrypted);
        }
        let password = self.password.as_deref().map(String::as_str);
        let options = zip_options(password, size, dos_time(mtime_ms), 0o644);
        self.z.start_file(name, options).map_err(zip_error)?;
        let feed = self.feed;
        feed.exact(data, &mut self.z, size)
    }

    fn dir(&mut self, name: &str, mtime_ms: Option<i64>) -> Result<()> {
        self.feed.check()?;
        let options = SimpleFileOptions::default().unix_permissions(0o755).last_modified_time(dos_time(mtime_ms));
        self.z.add_directory(name.trim_end_matches('/'), options).map_err(zip_error)
    }

    fn copy(&mut self, old: Old<'_>, keep: Keep<'_>) -> Result<u32> {
        let password = old.password.filter(|p| !p.is_empty());
        let mut archive = ZipArchive::new(BufReader::new(old.data)).map_err(zip_error)?;
        if archive.len() > COPY_ENTRIES {
            return Err(ArchiveError::TooLarge);
        }
        // Entries are named by their place in the central directory: two of one name would move
        // the places this reader gives.
        if archive.has_duplicate_names() {
            return Err(ArchiveError::Unsupported);
        }
        let encrypted = (0..archive.len()).any(|i| archive.by_index_raw(i).is_ok_and(|f| f.encrypted()));
        if encrypted && !self.fixed && !old.recode {
            // What is added is encrypted with the archive's password; without it the entries are
            // still copied (moved, left out), but no file is added.
            match password {
                Some(p) => self.password = Some(Zeroizing::new(p.to_string())),
                None => self.closed = true,
            }
        }
        let mut copied = 0u32;
        for i in 0..archive.len() {
            self.feed.check()?;
            let file = archive.by_index_raw(i).map_err(zip_error)?;
            let stored = String::from_utf8_lossy(file.name_raw()).into_owned();
            let Some(name) = keep(i, &stored) else { continue };
            if old.recode {
                drop(file);
                self.recode(&mut archive, i, &name, password)?;
                copied += 1;
                continue;
            }
            let packed = file.compressed_size();
            if name == stored {
                self.z.raw_copy_file(file).map_err(zip_error)?;
            } else {
                self.z.raw_copy_file_rename(file, &name).map_err(zip_error)?;
            }
            (self.feed.progress)(packed);
            copied += 1;
        }
        Ok(copied)
    }
}

struct TarSink<'a, W: Write> {
    b: tar::Builder<W>,
    kind: Kind,
    feed: Feed<'a>,
}

fn header(kind: EntryType, size: u64, mode: u32, mtime_ms: Option<i64>) -> Header {
    let mut h = Header::new_gnu();
    h.set_entry_type(kind);
    h.set_size(size);
    h.set_mode(mode);
    h.set_mtime(u64::try_from(mtime_ms.unwrap_or(0).div_euclid(1000)).unwrap_or(0));
    h
}

impl<W: Write> Sink for TarSink<'_, W> {
    fn file(&mut self, name: &str, mtime_ms: Option<i64>, size: u64, data: &mut dyn Read) -> Result<()> {
        self.feed.check()?;
        let mut h = header(EntryType::Regular, size, 0o644, mtime_ms);
        let mut exact = Exact { inner: data, left: size, feed: self.feed };
        self.b.append_data(&mut h, name, &mut exact)?;
        Ok(())
    }

    fn dir(&mut self, name: &str, mtime_ms: Option<i64>) -> Result<()> {
        self.feed.check()?;
        let mut h = header(EntryType::Directory, 0, 0o755, mtime_ms);
        self.b.append_data(&mut h, format!("{}/", name.trim_end_matches('/')), io::empty())?;
        Ok(())
    }

    fn copy(&mut self, old: Old<'_>, keep: Keep<'_>) -> Result<u32> {
        // A tar has no password to set, change or remove; its entries are copied as they are.
        let old = old.data;
        old.rewind()?;
        let input = BufReader::with_capacity(CHUNK, old);
        match self.kind {
            Kind::Tar => copy_tar(&mut self.b, input, keep, self.feed).map(|(n, _)| n),
            Kind::TarGz => {
                copy_tar(&mut self.b, flate2::bufread::MultiGzDecoder::new(input), keep, self.feed).map(|(n, _)| n)
            }
            Kind::TarZst => {
                let z = ruzstd::decoding::StreamingDecoder::new_with_max_window_size(input, WINDOW_CAP)
                    .map_err(|_| ArchiveError::Damaged)?;
                let (n, mut z) = copy_tar(&mut self.b, z, keep, self.feed)?;
                // The rest of the frame is the tar's padding; anything after the frame (a second
                // frame) is not read by the decoder and would be lost.
                let tail = io::copy(&mut (&mut z).take(TAIL_CAP + 1), &mut io::sink())?;
                let mut one = [0u8; 1];
                if tail > TAIL_CAP || z.get_mut().read(&mut one)? > 0 {
                    return Err(ArchiveError::Unsupported);
                }
                Ok(n)
            }
            Kind::Zip | Kind::SevenZ => Err(ArchiveError::Unsupported),
        }
    }
}

/// The path a PAX record block sets, if any.
fn pax_path(data: &[u8]) -> Option<String> {
    let mut rest = data;
    while !rest.is_empty() {
        let space = rest.iter().position(|b| *b == b' ')?;
        let len: usize = std::str::from_utf8(&rest[..space]).ok()?.parse().ok()?;
        let record = rest.get(space + 1..len)?;
        let record = record.strip_suffix(b"\n").unwrap_or(record);
        if let Some(value) = record.strip_prefix(b"path=") {
            return Some(String::from_utf8_lossy(value).into_owned());
        }
        rest = rest.get(len..)?;
    }
    None
}

/// A PAX record block without its `path` record (a moved entry's header names it), or none when
/// nothing else was in it.
fn pax_without_path(data: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut rest = data;
    while !rest.is_empty() {
        let space = rest.iter().position(|b| *b == b' ')?;
        let len: usize = std::str::from_utf8(&rest[..space]).ok()?.parse().ok()?;
        let record = rest.get(..len)?;
        if !record[space + 1..].starts_with(b"path=") {
            out.extend_from_slice(record);
        }
        rest = rest.get(len..)?;
    }
    (!out.is_empty()).then_some(out)
}

/// Copies the entries of an unpacked tar stream: each entry with the long-name and PAX records
/// before it, byte for byte, or none of them. A moved entry gets a header of its new name (and a
/// long-name record where it needs one), its other PAX records kept. Entries are counted as a
/// listing counts them: the records are not entries of their own.
fn copy_tar<W: Write, R: Read>(b: &mut tar::Builder<W>, input: R, keep: Keep<'_>, feed: Feed<'_>) -> Result<(u32, R)> {
    let mut archive = tar::Archive::new(input);
    let mut copied = 0u32;
    let mut seen = 0usize;
    let mut index = 0usize;
    {
        let entries = archive.entries().map_err(|_| ArchiveError::Damaged)?.raw(true);
        let mut pending: Vec<(Header, Vec<u8>)> = Vec::new();
        for entry in entries {
            feed.check()?;
            let mut entry = entry.map_err(|e| match ArchiveError::from(e) {
                ArchiveError::Io(_) => ArchiveError::Damaged,
                other => other,
            })?;
            seen += 1;
            if seen > COPY_ENTRIES {
                return Err(ArchiveError::TooLarge);
            }
            let h = entry.header().clone();
            match h.entry_type() {
                EntryType::GNULongName | EntryType::GNULongLink | EntryType::XHeader => {
                    let mut data = Vec::new();
                    (&mut entry).take(META_CAP + 1).read_to_end(&mut data)?;
                    if data.len() as u64 > META_CAP {
                        return Err(ArchiveError::Unsupported);
                    }
                    pending.push((h, data));
                    continue;
                }
                EntryType::XGlobalHeader => {
                    let mut data = Vec::new();
                    (&mut entry).take(META_CAP + 1).read_to_end(&mut data)?;
                    if data.len() as u64 > META_CAP {
                        return Err(ArchiveError::Unsupported);
                    }
                    b.append(&h, data.as_slice())?;
                    continue;
                }
                // Sparse files hold a map, not their bytes: not rewritten here.
                EntryType::GNUSparse => return Err(ArchiveError::Unsupported),
                _ => {}
            }
            let long = pending.iter().find(|(p, _)| p.entry_type() == EntryType::GNULongName).map(|(_, d)| {
                let end = d.iter().position(|b| *b == 0).unwrap_or(d.len());
                String::from_utf8_lossy(&d[..end]).into_owned()
            });
            let pax =
                pending.iter().filter(|(p, _)| p.entry_type() == EntryType::XHeader).find_map(|(_, d)| pax_path(d));
            let name = pax.or(long).unwrap_or_else(|| String::from_utf8_lossy(&entry.path_bytes()).into_owned());
            let at = index;
            index += 1;
            let Some(new) = keep(at, &name) else {
                pending.clear();
                continue;
            };
            let size = h.entry_size().map_err(|_| ArchiveError::Damaged)?;
            let mut exact = Exact { inner: &mut entry, left: size, feed };
            if new == name {
                for (ph, data) in pending.drain(..) {
                    b.append(&ph, data.as_slice())?;
                }
                b.append(&h, &mut exact)?;
            } else {
                for (mut ph, data) in pending.drain(..) {
                    match ph.entry_type() {
                        EntryType::GNULongName => {}
                        EntryType::XHeader => {
                            if let Some(rest) = pax_without_path(&data) {
                                ph.set_size(rest.len() as u64);
                                ph.set_cksum();
                                b.append(&ph, rest.as_slice())?;
                            }
                        }
                        _ => b.append(&ph, data.as_slice())?,
                    }
                }
                let mut h = h;
                b.append_data(&mut h, &new, &mut exact)?;
            }
            copied += 1;
        }
    }
    Ok((copied, archive.into_inner()))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::io::Cursor;

    use super::*;

    fn build(kind: Kind, fill: impl FnOnce(&mut dyn Sink) -> Result<()>) -> Vec<u8> {
        let stop = AtomicBool::new(false);
        write(kind, Cursor::new(Vec::new()), None, &stop, &|_| {}, fill).unwrap().into_inner()
    }

    fn sample(s: &mut dyn Sink) -> Result<()> {
        s.dir("src", Some(1_700_000_000_000))?;
        s.file("src/main.rs", Some(1_700_000_000_000), 12, &mut &b"fn main() {}"[..])?;
        let long = format!("deep/{}/x.txt", "n".repeat(150));
        s.file(&long, None, 2, &mut &b"hi"[..])
    }

    /// The names and bodies of a tar stream.
    fn tar_entries(r: impl Read) -> Vec<(String, Vec<u8>)> {
        let mut a = tar::Archive::new(r);
        a.entries()
            .unwrap()
            .map(|e| {
                let mut e = e.unwrap();
                let mut body = Vec::new();
                e.read_to_end(&mut body).unwrap();
                (e.path().unwrap().to_string_lossy().replace('\\', "/"), body)
            })
            .collect()
    }

    fn unzst(bytes: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        ruzstd::decoding::StreamingDecoder::new(bytes).unwrap().read_to_end(&mut out).unwrap();
        out
    }

    #[test]
    fn each_kind_writes_what_its_reader_reads_back() {
        let long = format!("deep/{}/x.txt", "n".repeat(150));
        let want = vec![
            ("src/".to_string(), vec![]),
            ("src/main.rs".to_string(), b"fn main() {}".to_vec()),
            (long, b"hi".to_vec()),
        ];
        assert_eq!(tar_entries(&build(Kind::Tar, sample)[..]), want);
        let gz = build(Kind::TarGz, sample);
        assert_eq!(tar_entries(flate2::read::GzDecoder::new(&gz[..])), want);
        let zst = build(Kind::TarZst, sample);
        assert_eq!(tar_entries(&unzst(&zst)[..]), want);
        let z = build(Kind::Zip, sample);
        let mut a = ZipArchive::new(Cursor::new(z)).unwrap();
        let mut main = String::new();
        a.by_name("src/main.rs").unwrap().read_to_string(&mut main).unwrap();
        assert_eq!(main, "fn main() {}");
        assert!(a.by_name("src/").unwrap().is_dir());
        let t = a.by_name("src/main.rs").unwrap().last_modified().unwrap();
        assert_eq!((t.year(), t.month(), t.day(), t.hour(), t.minute()), (2023, 11, 14, 22, 13));
    }

    /// An old archive's bytes, copied as they are packed.
    fn old(bytes: &mut Cursor<Vec<u8>>) -> Old<'_> {
        Old { data: bytes, password: None, recode: false }
    }

    /// Names and bodies of a zip (`password` opens its encrypted entries).
    fn zip_entries(bytes: &[u8], password: Option<&str>) -> Vec<(String, Vec<u8>)> {
        let mut a = ZipArchive::new(Cursor::new(bytes)).unwrap();
        (0..a.len())
            .map(|i| {
                let mut f = match password {
                    Some(p) if a.by_index_raw(i).unwrap().encrypted() => a.by_index_decrypt(i, p.as_bytes()).unwrap(),
                    _ => a.by_index(i).unwrap(),
                };
                let mut body = Vec::new();
                f.read_to_end(&mut body).unwrap();
                (f.name().unwrap().to_string(), body)
            })
            .collect()
    }

    /// Names and bodies of an archive of `kind` (not a 7z).
    fn entries_of(kind: Kind, new: &[u8]) -> Vec<(String, Vec<u8>)> {
        match kind {
            Kind::Zip => zip_entries(new, None),
            Kind::Tar => tar_entries(new),
            Kind::TarGz => tar_entries(flate2::read::GzDecoder::new(new)),
            Kind::TarZst => tar_entries(&unzst(new)[..]),
            // The 7z order of a copy is its own (seven.rs).
            Kind::SevenZ => unreachable!(),
        }
    }

    #[test]
    fn a_copy_keeps_entries_and_leaves_out_the_replaced() {
        for kind in [Kind::Zip, Kind::Tar, Kind::TarGz, Kind::TarZst] {
            let mut bytes = Cursor::new(build(kind, sample));
            let long = format!("deep/{}/x.txt", "n".repeat(150));
            let mut names = Vec::new();
            let new = build(kind, |s| {
                let n = s.copy(old(&mut bytes), &mut |i, name| {
                    names.push((i, name.to_string()));
                    (name != "src/main.rs").then(|| name.to_string())
                })?;
                assert_eq!(n, 2, "{kind:?}");
                s.file("src/main.rs", None, 3, &mut &b"new"[..])
            });
            let want = [(0, "src/".to_string()), (1, "src/main.rs".to_string()), (2, long.clone())];
            assert_eq!(names, want, "{kind:?}");
            assert_eq!(
                entries_of(kind, &new),
                [
                    ("src/".to_string(), vec![]),
                    (long.clone(), b"hi".to_vec()),
                    ("src/main.rs".to_string(), b"new".to_vec())
                ],
                "{kind:?}"
            );
        }
    }

    #[test]
    fn a_copy_moves_entries_to_their_new_names() {
        let long = format!("deep/{}/x.txt", "n".repeat(150));
        let longer = format!("far/{}/y.txt", "m".repeat(160));
        for kind in [Kind::Zip, Kind::Tar, Kind::TarGz, Kind::TarZst] {
            let mut bytes = Cursor::new(build(kind, sample));
            let new = build(kind, |s| {
                let n = s.copy(old(&mut bytes), &mut |_, name| {
                    Some(match name {
                        "src/" => "lib/".to_string(),
                        "src/main.rs" => "lib/main.rs".to_string(),
                        n if n == long => longer.clone(),
                        n => n.to_string(),
                    })
                })?;
                assert_eq!(n, 3, "{kind:?}");
                s.dir("empty", None)
            });
            assert_eq!(
                entries_of(kind, &new),
                [
                    ("lib/".to_string(), vec![]),
                    ("lib/main.rs".to_string(), b"fn main() {}".to_vec()),
                    (longer.clone(), b"hi".to_vec()),
                    ("empty/".to_string(), vec![]),
                ],
                "{kind:?}"
            );
        }
        // A PAX path gives way to the new name; the other records stay.
        let mut raw = Vec::new();
        {
            let mut b = tar::Builder::new(&mut raw);
            let pax = b"16 path=pax.txt\n12 uid=1000\n";
            let mut x = Header::new_ustar();
            x.set_entry_type(EntryType::XHeader);
            x.set_size(pax.len() as u64);
            x.set_cksum();
            b.append(&x, &pax[..]).unwrap();
            let mut h = Header::new_ustar();
            h.set_path("short").unwrap();
            h.set_size(2);
            h.set_cksum();
            b.append(&h, &b"ok"[..]).unwrap();
            b.finish().unwrap();
        }
        let mut bytes = Cursor::new(raw);
        let mut seen = Vec::new();
        let new = build(Kind::Tar, |s| {
            s.copy(old(&mut bytes), &mut |_, n| {
                seen.push(n.to_string());
                Some("moved/pax.txt".to_string())
            })
            .map(drop)
        });
        assert_eq!(seen, ["pax.txt"]);
        assert_eq!(tar_entries(&new[..]), [("moved/pax.txt".to_string(), b"ok".to_vec())]);
        assert!(new.windows(8).any(|w| w == b"uid=1000"));
    }

    #[test]
    fn a_zip_is_written_with_a_password_and_written_again_without() {
        let stop = AtomicBool::new(false);
        let lock = Lock { password: "пароль", names: false };
        let z = write(Kind::Zip, Cursor::new(Vec::new()), Some(lock), &stop, &|_| {}, sample).unwrap().into_inner();
        let mut a = ZipArchive::new(Cursor::new(&z)).unwrap();
        assert!(a.by_index_raw(1).unwrap().encrypted());
        assert!(!a.by_index_raw(0).unwrap().encrypted(), "a folder holds no bytes to encrypt");
        assert!(matches!(a.by_index_decrypt(1, b"wrong"), Err(zip::result::ZipError::InvalidPassword)));
        let want = zip_entries(&build(Kind::Zip, sample), None);
        assert_eq!(zip_entries(&z, Some("пароль")), want);
        // Files added to it are encrypted with its password.
        let mut bytes = Cursor::new(z.clone());
        let added = write(Kind::Zip, Cursor::new(Vec::new()), None, &stop, &|_| {}, |s| {
            s.copy(Old { data: &mut bytes, password: Some("пароль"), recode: false }, &mut |_, n| {
                Some(n.into())
            })?;
            s.file("more.txt", None, 4, &mut &b"more"[..])
        })
        .unwrap()
        .into_inner();
        let mut a = ZipArchive::new(Cursor::new(&added)).unwrap();
        assert!(a.by_name_decrypt("more.txt", b"wrong").is_err());
        let mut more = String::new();
        a.by_name_decrypt("more.txt", "пароль".as_bytes()).unwrap().read_to_string(&mut more).unwrap();
        assert_eq!(more, "more");
        // Without its password its entries still move, but nothing is added to it.
        let mut bytes = Cursor::new(z.clone());
        let moved = write(Kind::Zip, Cursor::new(Vec::new()), None, &stop, &|_| {}, |s| {
            s.copy(old(&mut bytes), &mut |_, n| Some(format!("in/{n}"))).map(drop)
        })
        .unwrap()
        .into_inner();
        let mut a = ZipArchive::new(Cursor::new(&moved)).unwrap();
        let mut main = String::new();
        a.by_name_decrypt("in/src/main.rs", "пароль".as_bytes()).unwrap().read_to_string(&mut main).unwrap();
        assert_eq!(main, "fn main() {}");
        let mut bytes = Cursor::new(z.clone());
        let r = write(Kind::Zip, Cursor::new(Vec::new()), None, &stop, &|_| {}, |s| {
            s.copy(old(&mut bytes), &mut |_, n| Some(n.into()))?;
            s.file("more.txt", None, 4, &mut &b"more"[..])
        });
        assert!(matches!(r, Err(ArchiveError::Encrypted)));
        // A new password: every file unpacked and packed again under it; none: plain again.
        for (to, wrong) in [(Some(Lock { password: "new", names: false }), "пароль"), (None, "")] {
            let mut bytes = Cursor::new(z.clone());
            let recoded = write(Kind::Zip, Cursor::new(Vec::new()), to, &stop, &|_| {}, |s| {
                s.copy(Old { data: &mut bytes, password: Some("пароль"), recode: true }, &mut |_, n| {
                    Some(n.into())
                })
                .map(drop)
            })
            .unwrap()
            .into_inner();
            let mut a = ZipArchive::new(Cursor::new(&recoded)).unwrap();
            assert_eq!(a.by_index_raw(1).unwrap().encrypted(), to.is_some());
            if to.is_some() {
                assert!(a.by_index_decrypt(1, wrong.as_bytes()).is_err());
            }
            assert_eq!(zip_entries(&recoded, to.map(|l| l.password)), want);
        }
        // A wrong old password recodes nothing.
        let mut bytes = Cursor::new(z.clone());
        let r = write(Kind::Zip, Cursor::new(Vec::new()), None, &stop, &|_| {}, |s| {
            s.copy(Old { data: &mut bytes, password: Some("wrong"), recode: true }, &mut |_, n| Some(n.into()))
                .map(drop)
        });
        assert!(matches!(r, Err(ArchiveError::Encrypted)), "{r:?}");
        // A tar holds no password.
        let r = write(Kind::TarGz, Cursor::new(Vec::new()), Some(lock), &stop, &|_| {}, sample);
        assert!(matches!(r, Err(ArchiveError::Unsupported)));
    }

    #[test]
    fn unsafe_names_of_an_old_tar_are_copied_as_they_are() {
        // The tar crate refuses to write `..`, so an old archive's zip slip is copied by its
        // header bytes, never rebuilt.
        let mut raw = Vec::new();
        {
            let mut b = tar::Builder::new(&mut raw);
            let mut h = Header::new_gnu();
            h.as_old_mut().name[..10].copy_from_slice(b"../up.txt\0");
            h.set_size(1);
            h.set_entry_type(EntryType::Regular);
            h.set_cksum();
            b.append(&h, &b"x"[..]).unwrap();
            b.finish().unwrap();
        }
        let mut bytes = Cursor::new(raw.clone());
        let new = build(Kind::Tar, |s| s.copy(old(&mut bytes), &mut |_, n| Some(n.into())).map(drop));
        assert_eq!(&new[..512], &raw[..512]);
    }

    #[test]
    fn a_file_that_changes_size_fails_the_write() {
        for kind in [Kind::Zip, Kind::Tar, Kind::SevenZ] {
            let stop = AtomicBool::new(false);
            let short =
                write(kind, Cursor::new(Vec::new()), None, &stop, &|_| {}, |s| s.file("a", None, 5, &mut &b"abc"[..]));
            assert!(matches!(short, Err(ArchiveError::Changed)), "{kind:?}");
            let long =
                write(kind, Cursor::new(Vec::new()), None, &stop, &|_| {}, |s| s.file("a", None, 2, &mut &b"abc"[..]));
            assert!(matches!(long, Err(ArchiveError::Changed)), "{kind:?}");
        }
    }

    #[test]
    fn a_stop_ends_the_write() {
        for kind in [Kind::Zip, Kind::TarGz, Kind::TarZst, Kind::SevenZ] {
            let stop = AtomicBool::new(true);
            let r =
                write(kind, Cursor::new(Vec::new()), None, &stop, &|_| {}, |s| s.file("a", None, 3, &mut &b"abc"[..]));
            assert!(matches!(r, Err(ArchiveError::Stopped)), "{kind:?}");
        }
    }

    #[test]
    fn dates_convert_both_ways() {
        assert_eq!(civil(0), (1970, 1, 1));
        assert_eq!(civil(19_675), (2023, 11, 14));
        assert_eq!(civil(-1), (1969, 12, 31));
        let t = dos_time(Some(0));
        assert_eq!((t.year(), t.month(), t.day()), (1980, 1, 1));
    }

    #[test]
    fn pax_paths_are_read() {
        assert_eq!(pax_path(b"18 path=a/b/c.txt\n").as_deref(), Some("a/b/c.txt"));
        assert_eq!(pax_path(b"12 uid=1000\n18 path=a/b/c.txt\n").as_deref(), Some("a/b/c.txt"));
        assert_eq!(pax_path(b"garbage"), None);
    }
}
