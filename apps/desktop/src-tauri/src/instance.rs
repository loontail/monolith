//! One Monolith per data root (review finding: a second instance swept the first one's
//! live runtime folders and expired its cards).
//!
//! The guard is `<MONOLITH_HOME>\instance.lock`, opened for writing with read-only sharing
//! and held for the life of the process; Windows releases it when the process ends, crash
//! included. A second instance's open fails with a sharing violation before it sweeps,
//! migrates or starts anything: it reads the first one's process id from the file, asks
//! that process to show its window and exits. The data root is per user
//! (`%LOCALAPPDATA%`), so this also separates Windows users and covers several logon
//! sessions of one user, which a `Local\` named mutex would not.
//!
//! **Showing the window** is the first process's own work: hidden in the tray, the window would
//! not be found by its title, and showing it from outside would leave tao's own visible flag wrong.
//! So the first instance waits on a named event ([`ShowEvent`], one per data root) and the second
//! signals it ([`ask_to_show`]). The event carries nothing: whoever signals it can only show the
//! window, and take the foreground only with a right Windows gave it (hard constraint 11). Where it does not exist (another logon session, an older
//! build) the window is still looked for by its title ([`focus_main_window`]).

use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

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

/// At most this often a request shows the window, whoever signals.
#[cfg(windows)]
const SHOW_EVERY: std::time::Duration = std::time::Duration::from_millis(250);

/// The name of a data root's event (a kernel object of the logon session, not a file). The root is
/// hashed: names are public to every process of the session, and one spelling is one name.
pub fn show_event_name(root: &Path) -> String {
    let root = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let digest = Sha256::digest(root.to_string_lossy().to_lowercase().as_bytes());
    let hash: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();
    format!(r"Local\monolith-show-{hash}")
}

/// The event that asks this process, the first instance, to show its window.
#[cfg(windows)]
#[derive(Debug)]
pub struct ShowEvent(std::os::windows::io::OwnedHandle);

#[cfg(windows)]
impl ShowEvent {
    /// Makes the event of `root` (auto-reset). A request that comes before anyone waits is kept.
    pub fn create(root: &Path) -> io::Result<ShowEvent> {
        use std::os::windows::io::FromRawHandle;
        use windows::Win32::System::Threading::CreateEventW;
        use windows::core::HSTRING;
        // SAFETY: the name outlives the call; the handle is new and owned from here on.
        unsafe {
            let handle = CreateEventW(None, false, false, &HSTRING::from(show_event_name(root)))?;
            Ok(ShowEvent(std::os::windows::io::OwnedHandle::from_raw_handle(handle.0)))
        }
    }

    /// Waits for the next request, at most `for_ms` (`u32::MAX`: for ever). Returns whether one came.
    fn wait(&self, for_ms: u32) -> io::Result<bool> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::{HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT};
        use windows::Win32::System::Threading::WaitForSingleObject;
        // SAFETY: the handle lives as long as `self`.
        match unsafe { WaitForSingleObject(HANDLE(self.0.as_raw_handle()), for_ms) } {
            WAIT_OBJECT_0 => Ok(true),
            WAIT_TIMEOUT => Ok(false),
            _ => Err(io::Error::last_os_error()),
        }
    }

    /// Calls `show` for every request, on a thread of its own that ends with the process.
    pub fn listen(self, show: impl Fn() + Send + 'static) -> io::Result<()> {
        std::thread::Builder::new()
            .name("show-event".into())
            .spawn(move || {
                loop {
                    match self.wait(u32::MAX) {
                        Ok(true) => {
                            show();
                            std::thread::sleep(SHOW_EVERY);
                        }
                        Ok(false) => {}
                        Err(e) => {
                            tracing::warn!(error = %e, "a second start cannot show the window any more");
                            return;
                        }
                    }
                }
            })
            .map(drop)
    }
}

/// Asks the instance that holds `root` (process `pid`) to show its window, and lets it take the
/// foreground: the user just started this process. `false` when that instance has no event.
#[cfg(windows)]
pub fn ask_to_show(root: &Path, pid: Option<u32>) -> io::Result<bool> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, HANDLE};
    use windows::Win32::System::Threading::{EVENT_MODIFY_STATE, OpenEventW, SetEvent};
    use windows::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow;
    use windows::core::HSTRING;
    // SAFETY: the name outlives the call; the handle is new and owned from here on.
    let event = unsafe {
        match OpenEventW(EVENT_MODIFY_STATE, false, &HSTRING::from(show_event_name(root))) {
            Ok(handle) => OwnedHandle::from_raw_handle(handle.0),
            Err(e) if e.code() == ERROR_FILE_NOT_FOUND.to_hresult() => return Ok(false),
            Err(e) => return Err(e.into()),
        }
    };
    if let Some(pid) = pid {
        // SAFETY: a plain call; without the right the other window only flashes on the taskbar.
        let _ = unsafe { AllowSetForegroundWindow(pid) };
    }
    // SAFETY: the handle is open for changing the state.
    unsafe { SetEvent(HANDLE(event.as_raw_handle())) }?;
    Ok(true)
}

/// Not ported yet (ADR 0019).
#[cfg(not(windows))]
#[derive(Debug)]
pub struct ShowEvent(());

#[cfg(not(windows))]
impl ShowEvent {
    pub fn create(_root: &Path) -> io::Result<ShowEvent> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "the second instance's request is not ported yet"))
    }

    pub fn listen(self, _show: impl Fn() + Send + 'static) -> io::Result<()> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "the second instance's request is not ported yet"))
    }
}

#[cfg(not(windows))]
pub fn ask_to_show(_root: &Path, _pid: Option<u32>) -> io::Result<bool> {
    Err(io::Error::new(io::ErrorKind::Unsupported, "the second instance's request is not ported yet"))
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

    #[test]
    fn the_show_event_has_a_name_per_data_root() {
        let tmp = tempfile::tempdir().unwrap();
        let (a, b) = (tmp.path().join("a"), tmp.path().join("b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        let name = show_event_name(&a);
        assert!(name.starts_with(r"Local\monolith-show-"), "{name}");
        assert_eq!(name.len(), r"Local\monolith-show-".len() + 16);
        assert_ne!(name, show_event_name(&b), "another data root is another instance");
        // One root has one name, however it is spelled; no path is in it.
        assert_eq!(name, show_event_name(&a.join(".").join("..").join("a")));
        assert!(!name.contains(&*tmp.path().file_name().unwrap().to_string_lossy()));
    }

    #[cfg(windows)]
    #[test]
    fn a_second_start_signals_the_first() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("home");
        std::fs::create_dir_all(&root).unwrap();
        assert!(!ask_to_show(&root, None).unwrap(), "no first instance, no event");
        let event = ShowEvent::create(&root).unwrap();
        assert!(!event.wait(0).unwrap(), "nobody asked");
        // A request before anyone waits is kept, and taken once.
        assert!(ask_to_show(&root, Some(std::process::id())).unwrap());
        assert!(event.wait(5_000).unwrap());
        assert!(!event.wait(0).unwrap());
        // The listener hears every request; another root's event is not this one's.
        assert!(!ask_to_show(&tmp.path().join("other"), None).unwrap());
        let (tx, rx) = std::sync::mpsc::channel();
        event
            .listen(move || {
                let _ = tx.send(());
            })
            .unwrap();
        for _ in 0..2 {
            assert!(ask_to_show(&root, None).unwrap());
            rx.recv_timeout(std::time::Duration::from_secs(5)).unwrap();
        }
        assert!(rx.try_recv().is_err());
    }

    #[cfg(windows)]
    #[test]
    fn focusing_a_process_without_a_window_finds_nothing() {
        assert!(!focus_main_window(std::process::id(), "Monolith test window that does not exist"));
    }
}
