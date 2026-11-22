//! One Dardanus per data root (review finding: a second instance swept the first one's
//! live runtime folders and expired its cards).
//!
//! The guard is `<DARDANUS_HOME>\instance.lock`, opened for writing with read-only sharing
//! and held for the life of the process; Windows releases it when the process ends, crash
//! included. A second instance's open fails with a sharing violation before it sweeps,
//! migrates or starts anything: it reads the first one's process id from the file, brings
//! that process's main window to the front and exits. The data root is per user
//! (`%LOCALAPPDATA%`), so this also separates Windows users and covers several logon
//! sessions of one user, which a `Local\` named mutex would not.

use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

/// The lock file name inside the data root.
pub const LOCK_FILE: &str = "instance.lock";

/// Held while this process is the instance for its data root.
#[derive(Debug)]
pub struct InstanceLock {
    _file: File,
    pub path: PathBuf,
}

#[derive(Debug)]
pub enum Acquired {
    /// This process is the instance.
    First(InstanceLock),
    /// Another process holds the root; its id when the lock file names one.
    Running { pid: Option<u32> },
}

#[cfg(windows)]
const ERROR_SHARING_VIOLATION: i32 = 32;
#[cfg(windows)]
const FILE_SHARE_READ: u32 = 0x1;
#[cfg(windows)]
const FILE_SHARE_WRITE: u32 = 0x2;

/// Takes the instance lock of `root` (created if missing).
pub fn acquire(root: &Path) -> io::Result<Acquired> {
    std::fs::create_dir_all(root)?;
    let path = root.join(LOCK_FILE);
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Others may read the process id; nobody else may open it for writing.
        options.share_mode(FILE_SHARE_READ);
    }
    match options.open(&path) {
        Ok(mut file) => {
            file.set_len(0)?;
            write!(file, "{}", std::process::id())?;
            file.flush()?;
            Ok(Acquired::First(InstanceLock { _file: file, path }))
        }
        #[cfg(windows)]
        Err(e) if e.raw_os_error() == Some(ERROR_SHARING_VIOLATION) => Ok(Acquired::Running { pid: read_pid(&path) }),
        Err(e) => Err(e),
    }
}

#[cfg(windows)]
fn read_pid(path: &Path) -> Option<u32> {
    use std::os::windows::fs::OpenOptionsExt;
    let mut file = OpenOptions::new().read(true).share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE).open(path).ok()?;
    let mut text = String::new();
    file.read_to_string(&mut text).ok()?;
    text.trim().parse().ok().filter(|p| *p != 0)
}

#[cfg(not(windows))]
#[allow(dead_code)]
fn read_pid(_path: &Path) -> Option<u32> {
    None
}

/// Brings the main window of process `pid` to the front (restoring it when minimized).
/// Returns whether a window was found. The second instance was just started by the user,
/// so it may hand the foreground to the first one.
#[cfg(windows)]
pub fn focus_main_window(pid: u32, title: &str) -> bool {
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextW, GetWindowThreadProcessId, IsIconic, SW_RESTORE, SetForegroundWindow, ShowWindow,
    };
    use windows::core::BOOL;

    struct Search {
        pid: u32,
        title: Vec<u16>,
        found: Option<HWND>,
    }

    unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> BOOL {
        // SAFETY: `lparam` is the `&mut Search` passed to EnumWindows below, alive for the call.
        let search = unsafe { &mut *(lparam.0 as *mut Search) };
        let mut owner = 0u32;
        // SAFETY: plain Win32 queries on a window handle EnumWindows handed us.
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut owner)) };
        if owner != search.pid {
            return BOOL(1);
        }
        let mut buf = [0u16; 128];
        // SAFETY: as above; the buffer outlives the call.
        let n = unsafe { GetWindowTextW(hwnd, &mut buf) };
        let n = usize::try_from(n).unwrap_or(0).min(buf.len());
        if buf[..n] == search.title[..] {
            search.found = Some(hwnd);
            return BOOL(0);
        }
        BOOL(1)
    }

    let mut search = Search { pid, title: title.encode_utf16().collect(), found: None };
    // SAFETY: the callback only dereferences the pointer to `search`, which lives across
    // the call. EnumWindows reports an error when the callback stops early; ignored.
    let _ = unsafe { EnumWindows(Some(visit), LPARAM(std::ptr::from_mut(&mut search) as isize)) };
    let Some(hwnd) = search.found else { return false };
    // SAFETY: plain Win32 calls on a top-level window handle.
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        let _ = SetForegroundWindow(hwnd);
    }
    true
}

#[cfg(not(windows))]
pub fn focus_main_window(_pid: u32, _title: &str) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_acquire_of_the_same_root_is_refused_until_the_first_ends() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("home");
        let Acquired::First(first) = acquire(&root).unwrap() else { panic!("the first acquire must win") };
        assert_eq!(std::fs::read_to_string(&first.path).unwrap(), std::process::id().to_string());
        #[cfg(windows)]
        match acquire(&root).unwrap() {
            Acquired::Running { pid } => assert_eq!(pid, Some(std::process::id())),
            Acquired::First(_) => panic!("a second instance must not get the lock"),
        }
        // Another data root is another instance.
        assert!(matches!(acquire(&tmp.path().join("other")).unwrap(), Acquired::First(_)));
        drop(first);
        assert!(matches!(acquire(&root).unwrap(), Acquired::First(_)), "released with the process (here: the handle)");
    }

    #[cfg(windows)]
    #[test]
    fn focusing_a_process_without_a_window_finds_nothing() {
        assert!(!focus_main_window(std::process::id(), "Dardanus test window that does not exist"));
    }
}
