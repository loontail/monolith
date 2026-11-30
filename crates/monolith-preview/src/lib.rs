//! monolith-preview: bounded readers for file previews.
//! Bytes in, the plain models of `monolith_core::preview` out. No file system, no network, no
//! process: `monolith-workspace` opens files through its guard and hands the bytes over.
//!
//! Every input is hostile:
//!
//! - **Sizes.** Each reader has a cap on the input, on what it unpacks (the sum over a whole
//!   package, so a bomb made of many or overlapping entries stops too), on counts (entries,
//!   cells, blocks, events) and on one value's length. Nothing is allocated from a size the
//!   file merely declares. Running into a cap is [`FsErrorCode::TooLarge`], or a `Truncated`
//!   note when there is something to show.
//! - **Time.** Streams that must be walked (tar, a 7z's solid block before an entry) and SQLite
//!   queries stop at a deadline.
//! - **XML** (`xml.rs`) has no DTD support: a `DOCTYPE` is skipped, an entity it would declare
//!   stays as its name (no XXE, no entity expansion), and depth and event counts are capped.
//! - **Archives** are listed and one entry is read into memory, or entries are streamed to an
//!   extraction ([`archive::each`]). Nothing here can write a file: a path with `..` is marked
//!   for the user, and the extraction (`monolith-workspace`) makes each name safe or leaves it
//!   out.
//! - **Panics** in a parser become `Damaged` ([`guarded`]); no parser here recurses on the
//!   input without a depth cap, so a nested file cannot overflow the stack.
//! - Nothing is logged.

pub mod archive;
pub mod cfb;
pub mod docx;
pub mod epub;
pub mod font;
pub mod notebook;
pub mod odf;
pub mod package;
pub mod parquet;
pub mod picture;
pub mod pptx;
pub mod sevenz;
pub mod sheet;
pub mod sqlite;
pub mod tar;
pub mod text;
pub mod tree;
pub mod xls;
pub mod xml;
pub mod zip;
mod zipcrypt;

use std::cell::Cell;

pub use monolith_core::workspace::FsErrorCode;

/// Results of this crate.
pub type Result<T> = std::result::Result<T, FsErrorCode>;

/// The largest document, spreadsheet, notebook, font or picture read whole.
pub const FILE_CAP: u64 = 64 << 20;
/// What one package (an office file, an EPUB) may unpack to in all.
pub const UNPACK_CAP: u64 = 256 << 20;

thread_local! {
    static READING: Cell<u32> = const { Cell::new(0) };
}

/// This thread is inside a reader: a panic's message may quote the file, so the panic hook
/// logs its place only.
pub fn reading() -> bool {
    READING.try_with(|r| r.get() > 0).unwrap_or(false)
}

/// Runs a reader; a panic inside it is a damaged file.
pub fn guarded<T>(f: impl FnOnce() -> Result<T>) -> Result<T> {
    READING.with(|r| r.set(r.get() + 1));
    let out = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).unwrap_or(Err(FsErrorCode::Damaged));
    READING.with(|r| r.set(r.get() - 1));
    out
}

/// Cuts a string to `max` characters; true when something was cut.
pub fn cut(s: &mut String, max: usize) -> bool {
    if s.len() <= max {
        return false;
    }
    match s.char_indices().nth(max) {
        Some((at, _)) => {
            s.truncate(at);
            true
        }
        None => false,
    }
}

pub(crate) fn u16_le(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?))
}

pub(crate) fn u32_le(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

pub(crate) fn u64_le(b: &[u8], at: usize) -> Option<u64> {
    Some(u64::from_le_bytes(b.get(at..at + 8)?.try_into().ok()?))
}

pub(crate) fn f64_le(b: &[u8], at: usize) -> Option<f64> {
    Some(f64::from_le_bytes(b.get(at..at + 8)?.try_into().ok()?))
}

/// Reads at most `cap` bytes; `TooLarge` beyond.
pub(crate) fn read_capped(r: &mut dyn std::io::Read, cap: u64) -> Result<Vec<u8>> {
    use std::io::Read;
    let mut out = Vec::new();
    r.take(cap + 1).read_to_end(&mut out).map_err(|_| FsErrorCode::Damaged)?;
    if out.len() as u64 > cap { Err(FsErrorCode::TooLarge) } else { Ok(out) }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn a_panic_is_a_damaged_file() {
        let r: Result<()> = guarded(|| {
            let v: Vec<u8> = Vec::new();
            let i = v.len();
            let _ = v[i];
            Ok(())
        });
        assert_eq!(r, Err(FsErrorCode::Damaged));
        assert!(!reading());
        assert_eq!(guarded(|| Ok(reading())), Ok(true));
    }

    #[test]
    fn cuts_by_characters() {
        let mut s = "щука".to_string();
        assert!(!cut(&mut s, 4));
        assert!(cut(&mut s, 2));
        assert_eq!(s, "щу");
        let mut s = "abc".to_string();
        assert!(cut(&mut s, 1));
        assert_eq!(s, "a");
    }
}
