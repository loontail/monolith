//! The 7z writer: LZMA2 at 7-Zip's Fast level, in chunks packed by up to [`THREADS`] threads;
//! files up to [`SOLID_FILE`] wait in memory and go into one solid block together (up to
//! [`SOLID_BLOCK`]), a larger file streams into a block of its own. Copying an old 7z copies its
//! packed blocks byte for byte; only a block that loses an entry is unpacked, and its other
//! entries are packed again. An encrypted old 7z (AES-256: its header, or any of its blocks) is
//! copied only with its password, and what is added or packed again is encrypted with it, its
//! header too where the old one's was: adding files never leaves an archive less closed.
//!
//! On 60 MB of sources and packages Fast with four threads packs some 40 MB/s to 17 %; Normal
//! packs to 15 % at a quarter of that speed, too slow for a project with its `node_modules` or
//! `target`.

use std::io::{self, Read, Seek, Write};

use sevenz_rust2::encoder_options::{AesEncoderOptions, EncoderOptions, Lzma2Options};
use sevenz_rust2::{
    Archive, ArchiveEntry, ArchiveWriter, BlockDecoder, EncoderConfiguration, EncoderMethod, NtTime, Password,
    SourceReader,
};

use crate::write::{COPY_ENTRIES, Exact, Feed, ReadSeek, Sink};
use crate::{ArchiveError, Result};

/// A file this small waits in memory for a solid block.
const SOLID_FILE: u64 = 1 << 20;
/// What one solid block holds at most.
const SOLID_BLOCK: u64 = 16 << 20;
const SOLID_ENTRIES: usize = 10_000;
/// LZMA2's level: 7-Zip's Fast (the fast match finder, a 4 MiB dictionary).
const LEVEL: u32 = 3;
/// Threads that pack the chunks of one block, and how large a chunk is (the dictionary's size,
/// so a full solid block keeps four threads busy).
const THREADS: usize = 4;
const CHUNK: u64 = 4 << 20;
/// The old archive's header as it unpacks, KiB (as the previews read it); every entry it declares
/// is held in memory.
const HEADER_KB: usize = 12 << 10;
/// One decoder's dictionary, KiB (as the previews read it).
const DECODER_KB: usize = 80 << 10;
/// 1601-01-01 to 1970-01-01 in 100 ns ticks.
const EPOCH_TICKS: i64 = 116_444_736_000_000_000;
/// The rounds of SHA-256 (as a power of two) a key is made with: 7-Zip's.
const KEY_ROUNDS: u8 = 19;

/// A 7z error as this crate tells it: a stop or a changed file inside an I/O error comes back as
/// itself.
fn seven_error(e: sevenz_rust2::Error) -> ArchiveError {
    use sevenz_rust2::Error as E;
    match e {
        E::Io(e, _) | E::FileOpen(e, _) => e.into(),
        // Bytes that fail to unpack under a password: a wrong one.
        E::MaybeBadPassword(e) => match ArchiveError::from(e) {
            ArchiveError::Io(_) => ArchiveError::Encrypted,
            ours => ours,
        },
        E::PasswordRequired => ArchiveError::Encrypted,
        E::MaxMemLimited { .. } | E::EntryLimitExceeded { .. } | E::TotalSizeLimitExceeded { .. } => {
            ArchiveError::TooLarge
        }
        E::UnsupportedCompressionMethod(_)
        | E::Unsupported(_)
        | E::UnsupportedVersion { .. }
        | E::ExternalUnsupported => ArchiveError::Unsupported,
        _ => ArchiveError::Damaged,
    }
}

/// An old 7z's header read with `password` where it needs one, and whether it did.
fn old_header<R: Read + Seek>(src: &mut R, password: &Password) -> Result<(Archive, bool)> {
    use sevenz_rust2::Error as E;
    match Archive::read_with_memory_limit(src, &Password::empty(), HEADER_KB) {
        Ok(a) => Ok((a, false)),
        Err(E::PasswordRequired) if !password.is_empty() => {
            match Archive::read_with_memory_limit(src, password, HEADER_KB) {
                Ok(a) => Ok((a, true)),
                Err(e) => Err(match seven_error(e) {
                    c @ (ArchiveError::TooLarge | ArchiveError::Unsupported | ArchiveError::Io(_)) => c,
                    _ => ArchiveError::Encrypted,
                }),
            }
        }
        Err(e) => Err(seven_error(e)),
    }
}

/// A reader that remembers whether a read of it failed.
struct Watched<'a> {
    inner: &'a mut dyn Read,
    failed: bool,
}

impl Read for Watched<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let r = self.inner.read(buf);
        self.failed |= r.is_err();
        r
    }
}

/// An entry stamped with a time in milliseconds since 1970.
fn stamped(mut e: ArchiveEntry, mtime_ms: Option<i64>) -> ArchiveEntry {
    let ticks = mtime_ms.and_then(|ms| ms.checked_mul(10_000)).and_then(|t| t.checked_add(EPOCH_TICKS));
    if let Some(ticks) = ticks.and_then(|t| u64::try_from(t).ok()) {
        e.last_modified_date = NtTime::new(ticks);
        e.has_last_modified_date = true;
    }
    e
}

pub(crate) struct SevenSink<'a, W: Write + Seek> {
    w: ArchiveWriter<W>,
    feed: Feed<'a>,
    /// How the files are packed.
    lzma: EncoderConfiguration,
    /// Entries waiting for their solid block, with their bytes.
    batch: Vec<(ArchiveEntry, Vec<u8>)>,
    batch_bytes: u64,
}

impl<'a, W: Write + Seek> SevenSink<'a, W> {
    pub(crate) fn new(out: W, feed: Feed<'a>) -> Result<Self> {
        let mut w = ArchiveWriter::new(out).map_err(seven_error)?;
        let threads = std::thread::available_parallelism().map_or(1, |n| n.get()).clamp(1, THREADS);
        let options = match u32::try_from(threads) {
            Ok(n) if n > 1 => Lzma2Options::from_level_mt(LEVEL, n, CHUNK),
            _ => Lzma2Options::from_level(LEVEL),
        };
        let lzma = EncoderConfiguration::new(EncoderMethod::LZMA2).with_options(EncoderOptions::Lzma2(options));
        w.set_content_methods(vec![lzma.clone()]);
        w.set_encrypt_header(false);
        Ok(Self { w, feed, lzma, batch: Vec::new(), batch_bytes: 0 })
    }

    /// What is packed from here on is encrypted with `password` (AES-256 over LZMA2), and the
    /// header too with `header`.
    fn encrypt(&mut self, password: Password, header: bool) {
        let mut aes = AesEncoderOptions::new(password);
        aes.num_cycles_power = KEY_ROUNDS;
        self.w.set_content_methods(vec![aes.into(), self.lzma.clone()]);
        self.w.set_encrypt_header(header);
    }

    /// The archive, complete (flushed, not synced).
    pub(crate) fn finish(mut self) -> Result<W> {
        self.flush()?;
        let mut out = self.w.finish()?;
        out.flush()?;
        Ok(out)
    }

    /// The entries waiting, as one solid block.
    fn flush(&mut self) -> Result<()> {
        if self.batch.is_empty() {
            return Ok(());
        }
        self.feed.check()?;
        let batch = std::mem::take(&mut self.batch);
        self.batch_bytes = 0;
        if batch.iter().all(|(e, _)| !e.has_stream) {
            for (e, _) in batch {
                self.w.push_archive_entry::<&[u8]>(e, None).map_err(seven_error)?;
            }
            return Ok(());
        }
        let (entries, bodies): (Vec<ArchiveEntry>, Vec<Vec<u8>>) = batch.into_iter().unzip();
        let readers = bodies.into_iter().map(|b| SourceReader::new(io::Cursor::new(b))).collect();
        self.w.push_archive_entries(entries, readers).map_err(seven_error)?;
        Ok(())
    }

    /// An entry: a folder, or a file of exactly `size` bytes read from `data`.
    fn push(&mut self, mut entry: ArchiveEntry, size: u64, data: &mut dyn Read) -> Result<()> {
        self.feed.check()?;
        if entry.is_directory || size == 0 {
            if !entry.is_directory {
                self.feed.exact(data, &mut io::sink(), 0)?;
            }
            entry.has_stream = false;
            entry.size = 0;
            return self.queue(entry, Vec::new());
        }
        entry.has_stream = true;
        if size <= SOLID_FILE {
            let mut body = Vec::with_capacity(usize::try_from(size).unwrap_or(0));
            self.feed.exact(data, &mut body, size)?;
            self.batch_bytes += size;
            return self.queue(entry, body);
        }
        self.flush()?;
        let exact = Exact { inner: data, left: size, feed: self.feed };
        self.w.push_archive_entry(entry, Some(exact)).map_err(seven_error)?;
        Ok(())
    }

    fn queue(&mut self, entry: ArchiveEntry, body: Vec<u8>) -> Result<()> {
        self.batch.push((entry, body));
        if self.batch_bytes >= SOLID_BLOCK || self.batch.len() >= SOLID_ENTRIES {
            self.flush()?;
        }
        Ok(())
    }
}

impl<W: Write + Seek> Sink for SevenSink<'_, W> {
    fn file(&mut self, name: &str, mtime_ms: Option<i64>, size: u64, data: &mut dyn Read) -> Result<()> {
        self.push(stamped(ArchiveEntry::new_file(name), mtime_ms), size, data)
    }

    fn dir(&mut self, name: &str, mtime_ms: Option<i64>) -> Result<()> {
        let entry = stamped(ArchiveEntry::new_directory(name.trim_end_matches('/')), mtime_ms);
        self.push(entry, 0, &mut io::empty())
    }

    fn copy(
        &mut self,
        old: &mut dyn ReadSeek,
        password: Option<&str>,
        keep: &mut dyn FnMut(&str) -> bool,
    ) -> Result<u32> {
        let mut src = old;
        src.rewind()?;
        let password = password.filter(|p| !p.is_empty()).map_or_else(Password::empty, Password::from);
        let (archive, sealed) = old_header(&mut src, &password)?;
        let files = &archive.files;
        let map = &archive.stream_map;
        let n = files.len();
        if n > COPY_ENTRIES {
            return Err(ArchiveError::TooLarge);
        }
        if map.file_block_index.len() != n {
            return Err(ArchiveError::Damaged);
        }
        if sealed || (0..n).any(|i| archive.is_file_encrypted(i)) {
            if password.is_empty() {
                return Err(ArchiveError::Encrypted);
            }
            self.encrypt(password.clone(), sealed);
        }
        let kept: Vec<bool> =
            files.iter().map(|f| if f.is_directory { keep(&format!("{}/", f.name)) } else { keep(&f.name) }).collect();
        let mut copied = 0u32;
        let mut i = 0usize;
        while i < n {
            let Some(block) = map.file_block_index[i] else {
                i += 1;
                continue;
            };
            let start = i;
            let mut end = i;
            while end < n && map.file_block_index[end] == Some(block) {
                end += 1;
            }
            i = end;
            self.feed.check()?;
            let data: Vec<usize> = (start..end).filter(|j| files[*j].has_stream).collect();
            let Some(last) = data.iter().rev().copied().find(|j| kept[*j]) else { continue };
            if data.iter().all(|j| kept[*j]) {
                // Every entry stays: the block as it is packed.
                self.flush()?;
                self.w.push_raw_block(&archive, block, &mut src, |e| e.name.clone()).map_err(seven_error)?;
                (self.feed.progress)(files[start].compressed_size);
                copied += data.len() as u32;
                continue;
            }
            // One goes: the block is unpacked and those that stay are packed again.
            let mut at = start;
            let mut failed: Option<ArchiveError> = None;
            let encrypted = archive.is_file_encrypted(start);
            let decoder = BlockDecoder::new_with_memory_limit(1, DECODER_KB, block, &archive, &password, &mut src);
            let out = decoder.for_each_entries(&mut |entry: &ArchiveEntry, body: &mut dyn Read| {
                let j = at;
                at += 1;
                if !files.get(j).is_some_and(|f| std::ptr::eq(f, entry)) {
                    failed = Some(ArchiveError::Damaged);
                    return Err(sevenz_rust2::Error::Other("out of order".into()));
                }
                if entry.has_stream && kept[j] {
                    let mut body = Watched { inner: body, failed: false };
                    if let Err(e) = self.push(entry.clone(), entry.size, &mut body) {
                        // An encrypted block whose bytes fail to unpack: a wrong password.
                        failed = Some(match e {
                            ArchiveError::Io(_) if encrypted && body.failed => ArchiveError::Encrypted,
                            e => e,
                        });
                        return Err(sevenz_rust2::Error::Other("stopped".into()));
                    }
                    copied += 1;
                }
                Ok(j < last)
            });
            match (failed, out) {
                (Some(e), _) => return Err(e),
                (None, Err(e)) => return Err(seven_error(e)),
                (None, Ok(_)) => {}
            }
        }
        // Folders and empty files.
        for (j, f) in files.iter().enumerate() {
            if !f.has_stream && kept[j] {
                self.push(f.clone(), 0, &mut io::empty())?;
                copied += 1;
            }
        }
        Ok(copied)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::io::Cursor;
    use std::sync::Mutex;
    use std::sync::atomic::AtomicBool;

    use sevenz_rust2::ArchiveReader;

    use super::*;
    use crate::write::{Kind, write};

    fn build(fill: impl FnOnce(&mut dyn Sink) -> Result<()>) -> Vec<u8> {
        let stop = AtomicBool::new(false);
        write(Kind::SevenZ, Cursor::new(Vec::new()), &stop, &|_| {}, fill).unwrap().into_inner()
    }

    fn header(bytes: &[u8]) -> Archive {
        Archive::read(&mut Cursor::new(bytes), &Password::empty()).unwrap()
    }

    /// Names (a folder's with `/`) and bodies, in the archive's order.
    fn entries(bytes: &[u8]) -> Vec<(String, Vec<u8>)> {
        entries_with(bytes, Password::empty())
    }

    fn entries_with(bytes: &[u8], password: Password) -> Vec<(String, Vec<u8>)> {
        let mut r = ArchiveReader::new(Cursor::new(bytes), password).unwrap();
        let files: Vec<(String, bool)> = r.archive().files.iter().map(|f| (f.name.clone(), f.is_directory)).collect();
        files
            .into_iter()
            .map(
                |(name, dir)| {
                    if dir { (format!("{name}/"), Vec::new()) } else { (name.clone(), r.read_file(&name).unwrap()) }
                },
            )
            .collect()
    }

    fn owned(list: &[(&str, &[u8])]) -> Vec<(String, Vec<u8>)> {
        list.iter().map(|(n, b)| (n.to_string(), b.to_vec())).collect()
    }

    #[test]
    fn small_files_share_a_block_and_a_large_one_has_its_own() {
        let big = vec![7u8; (SOLID_FILE + 10) as usize];
        let z = build(|s| {
            s.dir("src", Some(1_700_000_000_000))?;
            s.file("src/a.rs", Some(1_700_000_000_000), 3, &mut &b"abc"[..])?;
            s.file("src/empty", None, 0, &mut &b""[..])?;
            s.file("big.bin", None, big.len() as u64, &mut &big[..])?;
            s.file("z.txt", None, 2, &mut &b"zz"[..])
        });
        assert_eq!(
            entries(&z),
            owned(&[("src/", b""), ("src/a.rs", b"abc"), ("src/empty", b""), ("big.bin", &big), ("z.txt", b"zz")])
        );
        let h = header(&z);
        // The small files before the large one, the large one, the small one after it.
        assert_eq!(h.blocks.len(), 3);
        let a = &h.files[1];
        assert!(a.has_last_modified_date);
        assert_eq!(u64::from(a.last_modified_date), 1_700_000_000_000 * 10_000 + EPOCH_TICKS as u64);
        assert!(!h.files[2].has_stream && !h.files[2].is_directory);
    }

    #[test]
    fn a_copy_moves_whole_blocks_and_packs_again_only_one_that_loses_an_entry() {
        let big = vec![1u8; (SOLID_FILE + 1) as usize];
        let old = build(|s| {
            s.dir("d", None)?;
            s.file("d/a", None, 1, &mut &b"a"[..])?;
            s.file("d/b", None, 1, &mut &b"b"[..])?;
            s.file("big", None, big.len() as u64, &mut &big[..])
        });
        // Everything stays: the blocks are copied packed, so what is counted is their packed bytes.
        let stop = AtomicBool::new(false);
        let moved = Mutex::new(0u64);
        let mut seen = Vec::new();
        let new = write(Kind::SevenZ, Cursor::new(Vec::new()), &stop, &|n| *moved.lock().unwrap() += n, |s| {
            let n = s.copy(&mut Cursor::new(old.clone()), None, &mut |name| {
                seen.push(name.to_string());
                true
            })?;
            assert_eq!(n, 4);
            Ok(())
        })
        .unwrap()
        .into_inner();
        assert_eq!(seen, ["d/", "d/a", "d/b", "big"]);
        assert!(*moved.lock().unwrap() < 64 << 10, "{} bytes were unpacked", moved.lock().unwrap());
        let mut got = entries(&new);
        got.sort();
        assert_eq!(got, owned(&[("big", &big), ("d/", b""), ("d/a", b"a"), ("d/b", b"b")]));
        // `d/a` goes: its block is unpacked and `d/b` packed again; the large file's block is copied.
        let new = build(|s| {
            let n = s.copy(&mut Cursor::new(old.clone()), None, &mut |name| name != "d/a")?;
            assert_eq!(n, 3);
            s.file("d/a", None, 3, &mut &b"new"[..])
        });
        let mut got = entries(&new);
        got.sort();
        assert_eq!(got, owned(&[("big", &big), ("d/", b""), ("d/a", b"new"), ("d/b", b"b")]));
    }

    #[test]
    fn a_large_file_that_changes_size_fails_the_write() {
        let stop = AtomicBool::new(false);
        let data = vec![0u8; (SOLID_FILE + 5) as usize];
        let short = write(Kind::SevenZ, Cursor::new(Vec::new()), &stop, &|_| {}, |s| {
            s.file("a", None, data.len() as u64 + 1, &mut &data[..])
        });
        assert!(matches!(short, Err(ArchiveError::Changed)));
        let long = write(Kind::SevenZ, Cursor::new(Vec::new()), &stop, &|_| {}, |s| {
            s.file("a", None, SOLID_FILE + 1, &mut &data[..])
        });
        assert!(matches!(long, Err(ArchiveError::Changed)));
    }

    #[test]
    fn a_damaged_old_archive_is_not_copied() {
        let mut old = build(|s| s.file("a", None, 1, &mut &b"a"[..]));
        let at = old.len() - 3;
        old[at] ^= 0xFF;
        let stop = AtomicBool::new(false);
        let r = write(Kind::SevenZ, Cursor::new(Vec::new()), &stop, &|_| {}, |s| {
            s.copy(&mut Cursor::new(old.clone()), None, &mut |_| true).map(drop)
        });
        assert!(matches!(r, Err(ArchiveError::Damaged)), "{r:?}");
    }

    #[test]
    fn folders_and_empty_files_alone_make_an_archive_that_is_read_and_copied() {
        let old = build(|s| {
            s.dir("empty", None)?;
            s.file("empty/none.txt", None, 0, &mut &b""[..])
        });
        assert_eq!(entries(&old), owned(&[("empty/", b""), ("empty/none.txt", b"")]));
        let new = build(|s| {
            assert_eq!(s.copy(&mut Cursor::new(old.clone()), None, &mut |_| true)?, 2);
            s.file("a.txt", None, 1, &mut &b"a"[..])
        });
        let mut got = entries(&new);
        got.sort();
        assert_eq!(got, owned(&[("a.txt", b"a"), ("empty/", b""), ("empty/none.txt", b"")]));
    }

    /// A 7z of `a` and `b` in one solid block and `c` in its own, encrypted with `password` (its
    /// header too with `sealed`).
    fn locked(password: &str, sealed: bool) -> Vec<u8> {
        let mut w = ArchiveWriter::new(Cursor::new(Vec::new())).unwrap();
        w.set_content_methods(vec![AesEncoderOptions::new(password.into()).into(), EncoderMethod::LZMA2.into()]);
        w.set_encrypt_header(sealed);
        let files = vec![ArchiveEntry::new_file("a"), ArchiveEntry::new_file("b")];
        let readers = vec![SourceReader::new(&b"aaa"[..]), SourceReader::new(&b"bbb"[..])];
        w.push_archive_entries(files, readers).unwrap();
        w.push_archive_entry(ArchiveEntry::new_file("c"), Some(&b"ccc"[..])).unwrap();
        w.finish().unwrap().into_inner()
    }

    fn copied(old: &[u8], password: Option<&str>, keep: fn(&str) -> bool) -> Result<Vec<u8>> {
        let stop = AtomicBool::new(false);
        let old = old.to_vec();
        write(Kind::SevenZ, Cursor::new(Vec::new()), &stop, &|_| {}, |s| {
            s.copy(&mut Cursor::new(old), password, &mut |n| keep(n))?;
            s.file("new", None, 3, &mut &b"new"[..])
        })
        .map(Cursor::into_inner)
    }

    #[test]
    fn an_encrypted_7z_is_copied_with_its_password_and_stays_encrypted() {
        for sealed in [true, false] {
            let old = locked("pw", sealed);
            assert!(matches!(copied(&old, None, |_| true), Err(ArchiveError::Encrypted)), "sealed {sealed}");
            if sealed {
                assert!(matches!(copied(&old, Some("wrong"), |_| true), Err(ArchiveError::Encrypted)));
            }
            // `b` goes: its block is unpacked and `a` packed again, encrypted as `new` is.
            let new = copied(&old, Some("pw"), |n| n != "b").unwrap();
            let opened = Archive::read(&mut Cursor::new(&new), &Password::empty());
            assert_eq!(matches!(opened, Err(sevenz_rust2::Error::PasswordRequired)), sealed);
            let h = Archive::read(&mut Cursor::new(&new), &Password::from("pw")).unwrap();
            assert!((0..h.files.len()).all(|i| h.is_file_encrypted(i)), "sealed {sealed}");
            let mut got = entries_with(&new, Password::from("pw"));
            got.sort();
            assert_eq!(got, owned(&[("a", b"aaa"), ("c", b"ccc"), ("new", b"new")]));
        }
        // A wrong password where a block is unpacked again.
        let old = locked("pw", false);
        assert!(matches!(copied(&old, Some("wrong"), |n| n != "b"), Err(ArchiveError::Encrypted)));
    }
}
