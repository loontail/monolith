//! One Monolith per data root (review finding: a second instance swept the first one's
//! live runtime folders and expired its cards).
//!
//! The guard is `<MONOLITH_HOME>\instance.lock`, opened for writing with read-only sharing
//! and held for the life of the process; Windows releases it when the process ends, crash
//! included. A second instance's open fails with a sharing violation before it sweeps,
//! opens or starts anything: it reads the first one's process id from the file, asks
//! that process to show its window and exits. The data root is per user
//! (`%LOCALAPPDATA%`), so this also separates Windows users and covers several logon
//! sessions of one user, which a `Local\` named mutex would not.
//!
//! **Showing the window** is the first process's own work: hidden in the tray, the window would
//! not be found by its title, and showing it from outside would leave tao's own visible flag wrong.
//! So the first instance waits on a named event ([`ShowEvent`], one per data root) and the second
//! signals it ([`ask_to_show`]). The event carries nothing: whoever signals it can only show the
//! window, and take the foreground only with a right Windows gave it (hard constraint 11). Where it
//! does not exist (another logon session) the window is still looked for by its title
//! ([`focus_main_window`]).
//!
//! **On macOS and Linux** the lock is an exclusive `flock` on the same file, which the system also
//! drops when the process ends; the event is a FIFO, `show.fifo`, in the data root, which only its
//! user can open (the root is 0700). Writing a byte to it is the request; it carries nothing. On
//! macOS a start through Finder or the Dock reaches the running app as a reopen instead
//! (lib.rs), and the title search becomes "activate that process" ([`focus_main_window`]).
//!
//! **An instance that ends** takes some seconds (the chats get their grace, then shells, browser and
//! language servers go) and has no window to show any more. It says so in the lock file
//! ([`InstanceLock::mark_ending`]), and a second start then waits for the end and takes its place
//! ([`second_start`]): what the user starts is there in the end, whoever was first.

use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

/// The lock file name inside the data root.
pub const LOCK_FILE: &str = "instance.lock";
/// What stands behind the process id in the lock file once the process is ending.
const ENDING: &str = "ending";

/// Held while this process is the instance for its data root.
#[derive(Debug)]
pub struct InstanceLock {
    file: File,
    pub path: PathBuf,
}

impl InstanceLock {
    /// Says that this process is ending: other starts wait for the end instead of asking for its
    /// window.
    pub fn mark_ending(&self) -> io::Result<()> {
        let mut file = &self.file;
        write!(file, " {ENDING}")?;
        file.flush()
    }
}

/// What the lock file says of the process that holds the root.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Holder {
    /// Its id, when the file names one.
    pub pid: Option<u32>,
    /// It is ending ([`InstanceLock::mark_ending`]).
    pub ending: bool,
}

impl Holder {
    fn parse(text: &str) -> Holder {
        let mut words = text.split_whitespace();
        let pid = words.next().and_then(|w| w.parse().ok()).filter(|p| *p != 0);
        Holder { pid, ending: words.any(|w| w == ENDING) }
    }
}

#[derive(Debug)]
pub enum Acquired {
    /// This process is the instance.
    First(InstanceLock),
    /// Another process holds the root.
    Running(Holder),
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
            #[cfg(unix)]
            if !lock_exclusive(&file)? {
                return Ok(Acquired::Running(read_holder(&path)));
            }
            file.set_len(0)?;
            write!(file, "{}", std::process::id())?;
            file.flush()?;
            Ok(Acquired::First(InstanceLock { file, path }))
        }
        #[cfg(windows)]
        Err(e) if e.raw_os_error() == Some(ERROR_SHARING_VIOLATION) => Ok(Acquired::Running(read_holder(&path))),
        Err(e) => Err(e),
    }
}

/// An exclusive `flock` on the open lock file, without waiting. False when another open file
/// holds it (another process, or another open of this one). Kept until the file closes.
#[cfg(unix)]
fn lock_exclusive(file: &File) -> io::Result<bool> {
    use std::os::fd::AsRawFd;
    // SAFETY: a plain call on a descriptor this function borrows.
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
        return Ok(true);
    }
    let e = io::Error::last_os_error();
    if e.raw_os_error() == Some(libc::EWOULDBLOCK) { Ok(false) } else { Err(e) }
}

#[cfg(unix)]
fn read_holder(path: &Path) -> Holder {
    std::fs::read_to_string(path).map(|text| Holder::parse(&text)).unwrap_or_default()
}

#[cfg(windows)]
fn read_holder(path: &Path) -> Holder {
    use std::io::Read;
    use std::os::windows::fs::OpenOptionsExt;
    let read = || -> io::Result<String> {
        let mut file = OpenOptions::new().read(true).share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE).open(path)?;
        let mut text = String::new();
        file.read_to_string(&mut text)?;
        Ok(text)
    };
    read().map(|text| Holder::parse(&text)).unwrap_or_default()
}

/// How long a second start waits for an ending instance: longer than the chats' grace and all that
/// the exit cleans up after it (some seconds).
const ENDS_WITHIN: Duration = Duration::from_secs(20);
/// How long an instance that was asked for its window may still say that it is ending: the request
/// and the user's quit can cross.
const CROSSED_WITHIN: Duration = Duration::from_millis(600);
/// How often a second start looks at the lock meanwhile.
const LOOK_EVERY: Duration = Duration::from_millis(50);

/// What a second start became.
#[derive(Debug)]
pub enum SecondStart {
    /// The first instance is gone: this process is the instance now.
    TookOver(InstanceLock),
    /// The first instance goes on; what it was asked.
    Left(&'static str),
}

/// A second start (`first` holds `root`): asks the first instance for its window, or, when that one
/// is ending, waits until it is gone and takes its place. Blocking.
pub fn second_start(root: &Path, first: Holder, title: &str) -> io::Result<SecondStart> {
    second_start_within(root, first, title, ENDS_WITHIN)
}

fn second_start_within(root: &Path, first: Holder, title: &str, ends_within: Duration) -> io::Result<SecondStart> {
    let mut holder = first;
    let mut asked = false;
    let mut wait = ends_within;
    if !holder.ending {
        asked = ask_to_show(root, holder.pid).unwrap_or(false);
        wait = CROSSED_WITHIN;
    }
    let mut until = Instant::now() + wait;
    while Instant::now() < until {
        std::thread::sleep(LOOK_EVERY);
        match acquire(root)? {
            Acquired::First(lock) => return Ok(SecondStart::TookOver(lock)),
            Acquired::Running(now) if now.ending && !holder.ending => {
                holder = now;
                until = Instant::now() + ends_within;
            }
            // Another start was faster: it is the first one now.
            Acquired::Running(now) if holder.ending && !now.ending && now.pid.is_some() => {
                return second_start_within(root, now, title, ends_within);
            }
            Acquired::Running(_) => {}
        }
    }
    Ok(SecondStart::Left(if holder.ending {
        "it is ending, and did not end in time"
    } else if asked {
        "asked it to show its window"
    } else if holder.pid.is_some_and(|pid| focus_main_window(pid, title)) {
        "brought its window to the front"
    } else {
        "its window was not found"
    }))
}

/// At most this often a request shows the window, whoever signals.
const SHOW_EVERY: std::time::Duration = std::time::Duration::from_millis(250);

/// The name of a data root's event (a kernel object of the logon session, not a file). The root is
/// hashed: names are public to every process of the session, and one spelling is one name.
#[cfg_attr(not(windows), allow(dead_code))]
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

/// The FIFO of a data root's requests.
#[cfg(unix)]
pub const SHOW_FIFO: &str = "show.fifo";

/// The FIFO that asks this process, the first instance, to show its window. Opened for reading
/// and writing, so it never reads an end of file while nobody writes.
#[cfg(unix)]
#[derive(Debug)]
pub struct ShowEvent(File);

#[cfg(unix)]
impl ShowEvent {
    /// Makes the FIFO of `root` (only its user may open it), replacing one a crashed instance
    /// left. A request that comes before anyone waits is kept.
    pub fn create(root: &Path) -> io::Result<ShowEvent> {
        use std::os::unix::ffi::OsStrExt;
        use std::os::unix::fs::{FileTypeExt, OpenOptionsExt};
        let path = root.join(SHOW_FIFO);
        match std::fs::symlink_metadata(&path) {
            // This process holds the root: a FIFO there is a crashed instance's.
            Ok(meta) if meta.file_type().is_fifo() => std::fs::remove_file(&path)?,
            Ok(_) => return Err(io::Error::new(io::ErrorKind::AlreadyExists, "something else is named show.fifo")),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        let name = std::ffi::CString::new(path.as_os_str().as_bytes())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "a NUL in the data root"))?;
        // SAFETY: `name` is NUL-terminated and outlives the call.
        if unsafe { libc::mkfifo(name.as_ptr(), 0o600) } != 0 {
            return Err(io::Error::last_os_error());
        }
        let file = OpenOptions::new().read(true).write(true).custom_flags(libc::O_NOFOLLOW).open(&path)?;
        Ok(ShowEvent(file))
    }

    /// Waits for the next request, at most `for_ms` (`u32::MAX`: for ever), and takes every byte
    /// that came meanwhile: requests that crowd in are one. Returns whether one came.
    fn wait(&self, for_ms: u32) -> io::Result<bool> {
        use std::os::fd::AsRawFd;
        let fd = self.0.as_raw_fd();
        let timeout = if for_ms == u32::MAX { -1 } else { i32::try_from(for_ms).unwrap_or(i32::MAX) };
        let mut poll = libc::pollfd { fd, events: libc::POLLIN, revents: 0 };
        // SAFETY: one pollfd that outlives the call.
        let ready = unsafe { libc::poll(&mut poll, 1, timeout) };
        if ready < 0 {
            let e = io::Error::last_os_error();
            return if e.kind() == io::ErrorKind::Interrupted { Ok(false) } else { Err(e) };
        }
        if ready == 0 {
            return Ok(false);
        }
        let mut buf = [0u8; 64];
        loop {
            let mut taken = libc::pollfd { fd, events: libc::POLLIN, revents: 0 };
            // SAFETY: the buffer outlives the call and is as long as said.
            let n = unsafe { libc::read(fd, buf.as_mut_ptr().cast(), buf.len()) };
            if n <= 0 {
                break;
            }
            // SAFETY: as above; a zero timeout only asks whether more is there.
            if unsafe { libc::poll(&mut taken, 1, 0) } <= 0 {
                break;
            }
        }
        Ok(true)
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

/// Asks the instance that holds `root` to show its window: one byte into its FIFO, never blocking.
/// `false` when that instance listens for nothing (no FIFO, or nobody reads it).
#[cfg(unix)]
pub fn ask_to_show(root: &Path, _pid: Option<u32>) -> io::Result<bool> {
    use std::os::unix::fs::OpenOptionsExt;
    let open = OpenOptions::new()
        .write(true)
        .custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW)
        .open(root.join(SHOW_FIFO));
    let mut fifo = match open {
        Ok(fifo) => fifo,
        Err(e) if e.kind() == io::ErrorKind::NotFound || e.raw_os_error() == Some(libc::ENXIO) => return Ok(false),
        Err(e) => return Err(e),
    };
    if !fifo.metadata().is_ok_and(|m| std::os::unix::fs::FileTypeExt::is_fifo(&m.file_type())) {
        return Ok(false);
    }
    match fifo.write(b"!") {
        Ok(_) => Ok(true),
        // Full: requests are waiting already.
        Err(e) if e.kind() == io::ErrorKind::WouldBlock => Ok(true),
        Err(e) => Err(e),
    }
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

/// Activates process `pid`, the app that holds the data root: the user just started this process,
/// so it may hand the front over. Returns whether the system took the request.
#[cfg(target_os = "macos")]
pub fn focus_main_window(pid: u32, _title: &str) -> bool {
    use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication};
    let Ok(pid) = i32::try_from(pid) else { return false };
    NSRunningApplication::runningApplicationWithProcessIdentifier(pid)
        .is_some_and(|app| app.activateWithOptions(NSApplicationActivationOptions::ActivateAllWindows))
}

#[cfg(not(any(windows, target_os = "macos")))]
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
        {
            let held = |root: &Path| match acquire(root).unwrap() {
                Acquired::Running(holder) => holder,
                Acquired::First(_) => panic!("a second instance must not get the lock"),
            };
            let pid = Some(std::process::id());
            assert_eq!(held(&root), Holder { pid, ending: false });
            // Once it is ending it says so, and still holds the root.
            first.mark_ending().unwrap();
            assert_eq!(held(&root), Holder { pid, ending: true });
            first.mark_ending().unwrap();
            assert_eq!(held(&root), Holder { pid, ending: true });
        }
        // Another data root is another instance.
        assert!(matches!(acquire(&tmp.path().join("other")).unwrap(), Acquired::First(_)));
        drop(first);
        let Acquired::First(next) = acquire(&root).unwrap() else {
            panic!("released with the process (here: the handle)")
        };
        // The next one starts from its own id.
        assert_eq!(std::fs::read_to_string(&next.path).unwrap(), std::process::id().to_string());
    }

    #[test]
    fn the_lock_file_names_its_process_and_its_end() {
        let of = |pid: Option<u32>, ending: bool| Holder { pid, ending };
        for (text, want) in [
            ("", of(None, false)),
            ("4242", of(Some(4242), false)),
            ("4242\n", of(Some(4242), false)),
            ("4242 ending", of(Some(4242), true)),
            ("4242 ending ending", of(Some(4242), true)),
            // Being written, or not ours.
            ("0", of(None, false)),
            ("x", of(None, false)),
            ("-1 ending", of(None, true)),
        ] {
            assert_eq!(Holder::parse(text), want, "{text:?}");
        }
    }

    /// A running first instance is asked for its window; nothing else happens to either.
    #[test]
    fn a_second_start_asks_a_running_instance_and_leaves() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("home");
        let Acquired::First(first) = acquire(&root).unwrap() else { panic!() };
        let event = ShowEvent::create(&root).unwrap();
        let Acquired::Running(holder) = acquire(&root).unwrap() else { panic!() };
        let second = second_start(&root, holder, "Monolith test window that does not exist").unwrap();
        assert!(matches!(second, SecondStart::Left("asked it to show its window")), "{second:?}");
        assert!(event.wait(0).unwrap(), "the request came");
        assert!(!event.wait(0).unwrap(), "once");
        // Without its event (another logon session) the window is looked for by its title.
        #[cfg(unix)]
        std::fs::remove_file(root.join(SHOW_FIFO)).unwrap();
        drop(event);
        let second = second_start(&root, holder, "Monolith test window that does not exist").unwrap();
        // macOS activates the process itself, which may be this test's.
        let found = cfg!(target_os = "macos") && matches!(second, SecondStart::Left("brought its window to the front"));
        assert!(found || matches!(second, SecondStart::Left("its window was not found")), "{second:?}");
        drop(first);
    }

    /// The user quit and starts again at once: the start waits for the end and is the instance then.
    #[test]
    fn a_second_start_takes_the_place_of_an_instance_that_ends() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("home");
        let Acquired::First(first) = acquire(&root).unwrap() else { panic!() };
        let event = ShowEvent::create(&root).unwrap();
        first.mark_ending().unwrap();
        let Acquired::Running(holder) = acquire(&root).unwrap() else { panic!() };
        assert!(holder.ending);
        let waits = std::thread::spawn({
            let root = root.clone();
            move || second_start(&root, holder, "x").unwrap()
        });
        std::thread::sleep(Duration::from_millis(400));
        assert!(!waits.is_finished(), "the first one is still there");
        assert!(!event.wait(0).unwrap(), "an ending instance is asked for nothing");
        drop(first);
        let SecondStart::TookOver(lock) = waits.join().unwrap() else { panic!("the start is lost") };
        assert!(matches!(acquire(&root).unwrap(), Acquired::Running(h) if !h.ending));
        drop(lock);
    }

    /// The request and the quit cross: asked just before the instance says that it is ending.
    #[test]
    fn a_request_that_crosses_the_quit_is_not_lost() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("home");
        let Acquired::First(first) = acquire(&root).unwrap() else { panic!() };
        let event = ShowEvent::create(&root).unwrap();
        let Acquired::Running(holder) = acquire(&root).unwrap() else { panic!() };
        let waits = std::thread::spawn({
            let root = root.clone();
            move || second_start(&root, holder, "x").unwrap()
        });
        assert!(event.wait(5_000).unwrap(), "it asked");
        first.mark_ending().unwrap();
        std::thread::sleep(CROSSED_WITHIN + Duration::from_millis(200));
        assert!(!waits.is_finished(), "it waits for the end now");
        drop(first);
        assert!(matches!(waits.join().unwrap(), SecondStart::TookOver(_)));
    }

    /// An instance that hangs while it ends keeps the root; the start gives up and says why.
    #[test]
    fn a_second_start_does_not_wait_for_ever() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("home");
        let Acquired::First(first) = acquire(&root).unwrap() else { panic!() };
        first.mark_ending().unwrap();
        let Acquired::Running(holder) = acquire(&root).unwrap() else { panic!() };
        let second = second_start_within(&root, holder, "x", Duration::from_millis(200)).unwrap();
        assert!(matches!(second, SecondStart::Left("it is ending, and did not end in time")), "{second:?}");
        drop(first);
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
