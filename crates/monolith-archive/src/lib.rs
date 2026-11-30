//! monolith-archive: writing archives, and the entry-name rules every extraction shares.
//! Streams in, streams out: no file system and no network. `monolith-workspace` reads and
//! writes the files through its guard; `monolith-lsp-manager` checks its downloads' names here;
//! reading an archive for a preview stays in `monolith-preview`.
//!
//! | module | what |
//! |---|---|
//! | [`names`] | [`safe_relative`] (what a stored name may become on disk), [`unique_name`] (`a (1).zip`) |
//! | [`write`] | zip, tar, tar.gz, tar.zst and 7z writers; copying an archive's entries into a new one, under new names, or unpacked and packed again under a new password ([`Lock`]) |
//!
//! Every input is hostile: an old archive's entries are copied without being unpacked (zip, a 7z's
//! blocks) or byte for byte with their headers (tar), under an entry cap; nothing is allocated
//! from a size the archive declares beyond the caps here.

pub mod names;
mod seven;
pub mod write;

pub use names::{safe_relative, unique_name};
pub use write::{Keep, Kind, Lock, Old, Sink, write};

/// Why writing an archive failed.
#[derive(Debug)]
pub enum ArchiveError {
    /// Reading a source or writing the archive failed.
    Io(std::io::Error),
    /// The old archive is not what its format says.
    Damaged,
    /// Past a cap (entries, a record's size).
    TooLarge,
    /// The old archive holds something not rewritten here (a sparse tar entry, a second zstd
    /// frame).
    Unsupported,
    /// The old archive is encrypted (a 7z) and no password, or a wrong one, was given.
    Encrypted,
    /// A file grew or shrank while it was read.
    Changed,
    /// The stop flag was set.
    Stopped,
}

/// Results of this crate.
pub type Result<T> = std::result::Result<T, ArchiveError>;
