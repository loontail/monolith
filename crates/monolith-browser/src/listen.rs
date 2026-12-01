//! What listens on this machine, for the list of local servers. It says who listens; which of them
//! are a project's is the host's to say. Nothing here connects to anything. Platforms other than
//! Windows and macOS refuse.

use std::path::PathBuf;

use crate::engine::EngineResult;

/// A process that listens on a TCP port of this machine's own address (or of every one).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Listener {
    pub port: u16,
    pub pid: u32,
}

/// What can be read of a process of the same user.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProcessFacts {
    /// When it started, in the system's own count: with the number it tells processes apart.
    pub started: u64,
    /// The program's file.
    pub image: PathBuf,
    pub command_line: String,
}

/// What listens now.
pub fn listeners() -> EngineResult<Vec<Listener>> {
    #[cfg(windows)]
    return crate::windows::listen::listeners();
    #[cfg(target_os = "macos")]
    return crate::macos::listen::listeners();
    #[cfg(not(any(windows, target_os = "macos")))]
    return Err(crate::engine::EngineError::Unsupported);
}

/// The facts of a process; `None` when it is gone, another user's, or one of the engine's own.
pub fn process_facts(pid: u32) -> EngineResult<Option<ProcessFacts>> {
    #[cfg(windows)]
    return Ok(crate::windows::listen::process_facts(pid));
    #[cfg(target_os = "macos")]
    return Ok(crate::macos::listen::process_facts(pid));
    #[cfg(not(any(windows, target_os = "macos")))]
    return Err(unsupported(pid));
}

/// When a process started, as [`ProcessFacts::started`]; `None` when it is gone or another user's.
pub fn process_started(pid: u32) -> EngineResult<Option<u64>> {
    #[cfg(windows)]
    return Ok(crate::windows::listen::process_started(pid));
    #[cfg(target_os = "macos")]
    return Ok(crate::macos::listen::process_started(pid));
    #[cfg(not(any(windows, target_os = "macos")))]
    return Err(unsupported(pid));
}

#[cfg(not(any(windows, target_os = "macos")))]
fn unsupported(_pid: u32) -> crate::engine::EngineError {
    crate::engine::EngineError::Unsupported
}
