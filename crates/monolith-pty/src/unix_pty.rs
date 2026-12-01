//! Unix pseudo-terminal host.
//!
//! - The pseudo terminal comes from `posix_openpt` with `O_NOCTTY` (it never becomes this
//!   process's controlling terminal) and close-on-exec descriptors; the terminal gets UTF-8
//!   line editing (`IUTF8`) and the requested size before the child starts.
//! - The child is started by [`crate::unix::spawn`]: the absolute program, the explicit
//!   environment, the working folder and only the terminal as stdin, stdout and stderr, as the
//!   leader of a new session with the terminal as its controlling terminal (`TIOCSCTTY`), so
//!   job control, Ctrl+C and SIGWINCH reach the foreground process group as in any terminal.
//! - This side holds three descriptors of the master: one for resizing (`TIOCSWINSZ`, which
//!   signals SIGWINCH), one for the writer thread and one for the reader thread. The output is
//!   read unparsed. Once no process holds the terminal, the read ends with 0 or EIO (macOS
//!   answers EIO after the last close): the end of the output.
//! - Closing the session (the console's drop, also when the child exited) hangs up: SIGHUP, and
//!   SIGCONT should one be stopped, to every process of the child's session, as a closed pseudo
//!   console signals every process attached to it (a real terminal's hangup reaches the
//!   controlling process, whose exit then reaches the foreground group). The master stays open
//!   until the reader reaches the end, so no output is cut short; the job (`unix.rs`) ends what
//!   is left.
//! - `ConptySource::Bundled` names Windows files and is refused with `PtyError::Conpty`;
//!   `ConptySource::Inbox` means the system's pseudo terminals.
//! - Spawning holds [`crate::spawn_lock`] from the first descriptor to the last, like every
//!   spawn of the app (see there).

use std::ffi::{CStr, CString};
use std::fs::File;
use std::io;
use std::os::fd::{AsFd, AsRawFd, BorrowedFd, FromRawFd, OwnedFd};
use std::sync::Arc;

use crate::unix::{self, Leader, Reach, Stdio};
pub(crate) use crate::unix::{Job, Process};
use crate::{ConptySource, PtyConfig, PtyError, Result};

/// What [`spawn`] returns: every part owns its descriptor.
pub(crate) struct Spawned {
    pub console: Console,
    /// A master descriptor for the writer thread.
    pub input: File,
    /// A master descriptor for the reader thread.
    pub output: File,
    pub process: Process,
    pub pid: u32,
    pub job: Option<Job>,
    /// The terminal's device, e.g. `unix pty /dev/ttys004` (for logs).
    pub host: String,
}

/// The terminal's master for resizing; dropping it hangs up (module docs).
pub(crate) struct Console {
    master: OwnedFd,
    leader: Arc<Leader>,
}

impl Console {
    pub(crate) fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        set_size(self.master.as_fd(), cols, rows).map_err(PtyError::Io)
    }
}

impl Drop for Console {
    fn drop(&mut self) {
        unix::hang_up(&self.leader);
    }
}

fn os_err(what: &str) -> PtyError {
    PtyError::Spawn(format!("{what} failed: {}", io::Error::last_os_error()))
}

/// Callers validated `cols, rows` to 1..=i16::MAX.
fn set_size(master: BorrowedFd<'_>, cols: u16, rows: u16) -> io::Result<()> {
    let size = libc::winsize { ws_row: rows, ws_col: cols, ws_xpixel: 0, ws_ypixel: 0 };
    // SAFETY: TIOCSWINSZ reads one winsize through the pointer.
    if unsafe { libc::ioctl(master.as_raw_fd(), libc::TIOCSWINSZ, &raw const size) } == -1 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

/// A new pseudo terminal: its master and the path of its slave.
fn open_pty() -> Result<(OwnedFd, CString)> {
    // SAFETY: posix_openpt returns a new descriptor or -1.
    let fd = unsafe { libc::posix_openpt(libc::O_RDWR | libc::O_NOCTTY | libc::O_CLOEXEC) };
    if fd == -1 {
        return Err(os_err("posix_openpt"));
    }
    // SAFETY: a fresh descriptor that nothing else owns.
    let master = unsafe { OwnedFd::from_raw_fd(fd) };
    // SAFETY: plain calls on the master we own.
    unsafe {
        if libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) == -1 {
            return Err(os_err("fcntl(FD_CLOEXEC)"));
        }
        if libc::grantpt(fd) == -1 {
            return Err(os_err("grantpt"));
        }
        if libc::unlockpt(fd) == -1 {
            return Err(os_err("unlockpt"));
        }
    }
    let name = slave_name(master.as_fd())?;
    Ok((master, name))
}

#[cfg(target_os = "macos")]
fn slave_name(master: BorrowedFd<'_>) -> Result<CString> {
    let mut buf = [0u8; 128];
    // SAFETY: TIOCPTYGNAME writes the NUL-terminated name, at most 128 bytes.
    if unsafe { libc::ioctl(master.as_raw_fd(), libc::c_ulong::from(libc::TIOCPTYGNAME), buf.as_mut_ptr()) } == -1 {
        return Err(os_err("ioctl(TIOCPTYGNAME)"));
    }
    let name = CStr::from_bytes_until_nul(&buf).map_err(|_| PtyError::Spawn("the terminal has no name".into()))?;
    Ok(name.to_owned())
}

#[cfg(target_os = "linux")]
fn slave_name(master: BorrowedFd<'_>) -> Result<CString> {
    let mut buf = [0 as libc::c_char; 128];
    // SAFETY: ptsname_r writes a NUL-terminated name into the buffer of the given length.
    let r = unsafe { libc::ptsname_r(master.as_raw_fd(), buf.as_mut_ptr(), buf.len()) };
    if r != 0 {
        return Err(PtyError::Spawn(format!("ptsname_r failed: {}", io::Error::from_raw_os_error(r))));
    }
    // SAFETY: NUL-terminated inside the buffer on success.
    Ok(unsafe { CStr::from_ptr(buf.as_ptr()) }.to_owned())
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn slave_name(_master: BorrowedFd<'_>) -> Result<CString> {
    Err(unix::unsupported("naming a pseudo terminal"))
}

/// The slave, opened here only to set it up: never this process's controlling terminal.
fn open_slave(name: &CStr) -> Result<OwnedFd> {
    // SAFETY: open(2) of a NUL-terminated path.
    let fd = unsafe { libc::open(name.as_ptr(), libc::O_RDWR | libc::O_NOCTTY | libc::O_CLOEXEC) };
    if fd == -1 {
        return Err(os_err(&format!("open({})", name.to_string_lossy())));
    }
    // SAFETY: a fresh descriptor that nothing else owns.
    Ok(unsafe { OwnedFd::from_raw_fd(fd) })
}

/// UTF-8 line editing: erasing a character in a line removes all of its bytes.
fn utf8_input(slave: BorrowedFd<'_>) -> Result<()> {
    // SAFETY: all-zero is a valid termios, which tcgetattr fills.
    let mut t: libc::termios = unsafe { std::mem::zeroed() };
    // SAFETY: plain calls on the slave with a valid termios.
    unsafe {
        if libc::tcgetattr(slave.as_raw_fd(), &raw mut t) == -1 {
            return Err(os_err("tcgetattr"));
        }
        t.c_iflag |= libc::IUTF8;
        if libc::tcsetattr(slave.as_raw_fd(), libc::TCSANOW, &raw const t) == -1 {
            return Err(os_err("tcsetattr"));
        }
    }
    Ok(())
}

/// Creates the terminal, the process and its job (config already validated).
pub(crate) fn spawn(config: &PtyConfig) -> Result<Spawned> {
    if let ConptySource::Bundled(dll) = &config.conpty {
        return Err(PtyError::Conpty(format!(
            "a bundled ConPTY ({}) exists only on Windows; this system's own pseudo terminals serve here",
            dll.display()
        )));
    }
    let _lock = crate::spawn_lock();
    let (master, name) = open_pty()?;
    let slave = open_slave(&name)?;
    utf8_input(slave.as_fd())?;
    set_size(master.as_fd(), config.cols, config.rows)?;
    let leader = unix::spawn(&unix::Spawn {
        program: &config.program,
        args: &config.args,
        env: &config.env,
        cwd: &config.cwd,
        stdio: Stdio::Terminal(slave.as_fd()),
        below_normal: false,
    })?;
    // The child holds the terminal now; ours must close so the output ends with the child.
    drop(slave);
    let pid = leader.pid();
    // The job and the console first: an error below drops them, which ends the child.
    let job = config.job.then(|| Job::new(Arc::clone(&leader), Reach::Session { breakaway_ok: config.breakaway_ok }));
    let input = File::from(master.try_clone()?);
    let output = File::from(master.try_clone()?);
    let console = Console { master, leader: Arc::clone(&leader) };
    Ok(Spawned {
        console,
        input,
        output,
        process: Process(leader),
        pid,
        job,
        host: format!("unix pty {}", name.to_string_lossy()),
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn a_terminal_has_a_name_and_takes_a_size() {
        let (master, name) = open_pty().unwrap();
        assert!(name.to_string_lossy().starts_with("/dev/"), "{name:?}");
        let slave = open_slave(&name).unwrap();
        utf8_input(slave.as_fd()).unwrap();
        set_size(master.as_fd(), 132, 43).unwrap();
        let mut size = libc::winsize { ws_row: 0, ws_col: 0, ws_xpixel: 0, ws_ypixel: 0 };
        // SAFETY: TIOCGWINSZ writes one winsize through the pointer.
        assert_ne!(unsafe { libc::ioctl(slave.as_raw_fd(), libc::TIOCGWINSZ, &raw mut size) }, -1);
        assert_eq!((size.ws_col, size.ws_row), (132, 43));
    }

    #[test]
    fn a_bundled_conpty_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let mut config = PtyConfig::new(
            "/bin/sh".into(),
            vec![],
            vec![],
            dir.path().to_path_buf(),
            ConptySource::Bundled("/x/conpty.dll".into()),
        );
        config.job = false;
        assert!(matches!(spawn(&config), Err(PtyError::Conpty(_))));
    }
}
