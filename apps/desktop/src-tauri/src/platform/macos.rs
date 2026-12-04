//! macOS helpers behind the same surface as `windows.rs`: owner-only folders, the data folder,
//! links and folders through NSWorkspace, the system's open and save panels and its alert, the
//! window brought to the front, Monolith's own entries in the login keychain (the tokens of its
//! browser sign-in to Git hosts); the
//! user's login shell and the list of shells for the terminal panel; the updated app started
//! again; the side bar's material under the main window and the system's "Reduce transparency".
//! AppKit wants the main
//! thread: the panels and the alert are run there and waited for, so call them from a thread of
//! their own (a blocking-pool thread), as on Windows.
//!
//! What has no macOS counterpart answers with a typed error (`Unsupported`): the registry, WSL,
//! the place a maximized window goes back to, and the sweep of a removed Git profile's entries by
//! prefix (the keychain finds items by exact attributes only, and listing every item to filter the
//! names would read the vendor's entries too, hard constraint 2).

use std::io;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};

use dispatch2::DispatchQueue;
use objc2::MainThreadMarker;
use objc2::rc::Retained;
use objc2_app_kit::{
    NSAlert, NSAlertFirstButtonReturn, NSApplication, NSModalResponseOK, NSOpenPanel, NSSavePanel, NSWindow,
    NSWorkspace,
};
use objc2_foundation::{NSArray, NSString, NSURL};

use super::{SettingsPage, StartupKey};

fn unsupported<T>(what: &str) -> io::Result<T> {
    Err(io::Error::new(io::ErrorKind::Unsupported, format!("{what} has no macOS counterpart")))
}

/// Runs `work` on the main thread and waits for it; inline when this already is the main thread.
fn on_main<T: Send>(work: impl FnOnce(MainThreadMarker) -> T + Send) -> T {
    if let Some(mtm) = MainThreadMarker::new() {
        return work(mtm);
    }
    let mut out = None;
    DispatchQueue::main().exec_sync(|| {
        // SAFETY: the main queue's blocks run on the main thread.
        let mtm = unsafe { MainThreadMarker::new_unchecked() };
        out = Some(work(mtm));
    });
    // exec_sync returns after the block ran, so `out` is set.
    out.unwrap_or_else(|| unreachable!("the main queue ran the block"))
}

/// Owner-only permissions (0700) stand in for the Windows DACL of "current user + SYSTEM".
pub fn protect_dir(dir: &Path) -> io::Result<()> {
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
}

/// True when `dir` belongs to this user and nobody else may read, write or enter it.
pub fn is_protected(dir: &Path) -> io::Result<bool> {
    let meta = std::fs::metadata(dir)?;
    // SAFETY: getuid has no preconditions.
    let me = unsafe { libc::getuid() };
    Ok(meta.uid() == me && meta.permissions().mode() & 0o077 == 0)
}

/// A regular file that is no link.
pub fn is_plain_file(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file())
}

/// `~/Library/Application Support`, the per-user folder for an app's own data (what
/// LocalAppData is on Windows). The home folder comes from the user database, not `$HOME`, so a
/// parent that set another HOME does not move the data.
pub fn local_app_data() -> Option<PathBuf> {
    home_dir().map(|home| home.join("Library").join("Application Support"))
}

fn home_dir() -> Option<PathBuf> {
    // SAFETY: getpwuid returns a pointer into static storage or null; it is read at once, on this
    // thread, before any other passwd call.
    let dir = unsafe {
        let pw = libc::getpwuid(libc::getuid());
        if pw.is_null() || (*pw).pw_dir.is_null() {
            return std::env::var_os("HOME").filter(|h| !h.is_empty()).map(PathBuf::from);
        }
        std::ffi::CStr::from_ptr((*pw).pw_dir).to_bytes().to_vec()
    };
    use std::os::unix::ffi::OsStringExt;
    Some(PathBuf::from(std::ffi::OsString::from_vec(dir)))
}

/// The user's login shell as the user database has it (`pw_shell`, what System Settings' Users &
/// Groups and `chsh` set), not `$SHELL`, which a parent process may have set to anything. Read with
/// `getpwuid_r`, so another thread's passwd call cannot change it under the read.
pub fn login_shell() -> io::Result<PathBuf> {
    use std::os::unix::ffi::OsStringExt;
    // SAFETY: getuid has no preconditions.
    let uid = unsafe { libc::getuid() };
    let mut size = 4096;
    loop {
        let mut buf: Vec<libc::c_char> = vec![0; size];
        // SAFETY: an all-zero passwd (null pointers, zero numbers) is a valid value to be filled.
        let mut pwd: libc::passwd = unsafe { std::mem::zeroed() };
        let mut found: *mut libc::passwd = std::ptr::null_mut();
        // SAFETY: `pwd`, `buf` and `found` outlive the call; `buf.len()` is the buffer's size.
        let rc = unsafe { libc::getpwuid_r(uid, &mut pwd, buf.as_mut_ptr(), buf.len(), &mut found) };
        if rc == libc::ERANGE && size < 1 << 20 {
            size *= 4;
            continue;
        }
        if rc != 0 {
            return Err(io::Error::from_raw_os_error(rc));
        }
        if found.is_null() || pwd.pw_shell.is_null() {
            return Err(io::Error::new(io::ErrorKind::NotFound, "the user database names no login shell"));
        }
        // SAFETY: on success `pw_shell` is a NUL-terminated string inside `buf`, alive here.
        let shell = unsafe { std::ffi::CStr::from_ptr(pwd.pw_shell) }.to_bytes().to_vec();
        if shell.is_empty() {
            return Err(io::Error::new(io::ErrorKind::NotFound, "the user database names no login shell"));
        }
        return Ok(PathBuf::from(std::ffi::OsString::from_vec(shell)));
    }
}

/// The system's list of shells, `/etc/shells`, as text (the terminal panel offers the ones it
/// knows by name).
pub fn etc_shells() -> io::Result<String> {
    std::fs::read_to_string("/etc/shells")
}

/// Hands an already validated http(s) URL to the user's default handler (the system browser).
pub fn open_url(url: &str) -> io::Result<()> {
    open_address(url)
}

/// Opens a pane of System Settings: one of the fixed addresses, never a given one.
pub fn open_settings_page(page: SettingsPage) -> io::Result<()> {
    open_address(match page {
        SettingsPage::Notifications => "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
        SettingsPage::StartupApps => "x-apple.systempreferences:com.apple.LoginItems-Settings.extension",
    })
}

fn open_address(address: &str) -> io::Result<()> {
    let url = NSURL::URLWithString(&NSString::from_str(address))
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "not an address"))?;
    if NSWorkspace::sharedWorkspace().openURL(&url) {
        Ok(())
    } else {
        Err(io::Error::other("NSWorkspace could not open the address"))
    }
}

/// Shows the system's folder panel, modal to the app. Returns the chosen folder, or None when
/// the user cancels. Blocking: the panel runs on the main thread while this thread waits.
pub fn pick_folder(_owner: isize, title: &str) -> io::Result<Option<PathBuf>> {
    let title = title.to_owned();
    on_main(move |mtm| {
        let panel = NSOpenPanel::openPanel(mtm);
        panel.setCanChooseFiles(false);
        panel.setCanChooseDirectories(true);
        panel.setAllowsMultipleSelection(false);
        panel.setCanCreateDirectories(true);
        panel.setResolvesAliases(true);
        panel.setMessage(Some(&NSString::from_str(&title)));
        NSApplication::sharedApplication(mtm).activate();
        if panel.runModal() != NSModalResponseOK {
            return Ok(None);
        }
        Ok(panel.URL().and_then(|url| file_path(&url)))
    })
}

/// Shows the system's save panel, modal to the app: `default_name` in the panel's own folder,
/// `extension` the one file type (added when the user types none), and the system's own
/// question before replacing a file. `types` names the type on Windows; the panel shows the
/// extension's own name instead.
pub fn pick_save_file(
    _owner: isize,
    title: &str,
    default_name: &str,
    _types: (&str, &str),
    extension: &str,
) -> io::Result<Option<PathBuf>> {
    let (title, default_name, extension) = (title.to_owned(), default_name.to_owned(), extension.to_owned());
    on_main(move |mtm| {
        let panel = NSSavePanel::savePanel(mtm);
        panel.setMessage(Some(&NSString::from_str(&title)));
        panel.setNameFieldStringValue(&NSString::from_str(&default_name));
        panel.setCanCreateDirectories(true);
        panel.setExtensionHidden(false);
        let types = NSArray::from_retained_slice(&[NSString::from_str(extension.trim_start_matches('.'))]);
        // allowedContentTypes wants a UTType; the extension list says the same for one type.
        #[allow(deprecated)]
        panel.setAllowedFileTypes(Some(&types));
        NSApplication::sharedApplication(mtm).activate();
        if panel.runModal() != NSModalResponseOK {
            return Ok(None);
        }
        Ok(panel.URL().and_then(|url| file_path(&url)))
    })
}

/// Opens a Finder window on the item's folder with the item selected (Show in Finder).
pub fn reveal(path: &Path) -> io::Result<()> {
    std::fs::symlink_metadata(path)?;
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
    NSWorkspace::sharedWorkspace().activateFileViewerSelectingURLs(&NSArray::from_retained_slice(&[url]));
    Ok(())
}

/// The system's save panel opened in `folder` with `name` suggested, any file type; it asks
/// before it names a file that exists. Blocking, as [`pick_save_file`].
pub fn save_file_in(_owner: isize, folder: &Path, name: &str) -> io::Result<Option<PathBuf>> {
    let (folder, name) = (folder.to_string_lossy().into_owned(), name.to_owned());
    on_main(move |mtm| {
        let panel = NSSavePanel::savePanel(mtm);
        panel.setCanCreateDirectories(true);
        // A folder that is not there leaves the panel where the system would open it.
        if std::path::Path::new(&folder).is_dir() {
            panel.setDirectoryURL(Some(&NSURL::fileURLWithPath_isDirectory(&NSString::from_str(&folder), true)));
        }
        if !name.is_empty() {
            panel.setNameFieldStringValue(&NSString::from_str(&name));
        }
        NSApplication::sharedApplication(mtm).activate();
        if panel.runModal() != NSModalResponseOK {
            return Ok(None);
        }
        Ok(panel.URL().and_then(|url| file_path(&url)))
    })
}

fn file_path(url: &NSURL) -> Option<PathBuf> {
    if !url.isFileURL() {
        return None;
    }
    url.path().map(|path| PathBuf::from(path.to_string()))
}

/// Opens a Finder window on an existing folder. Finder is told to show the folder, not to open
/// it, so even a path swapped for an app bundle after the check is never started.
pub fn open_folder(dir: &Path) -> io::Result<()> {
    if !std::fs::metadata(dir)?.is_dir() {
        return Err(io::Error::other("not a folder"));
    }
    let root = NSString::from_str(&dir.to_string_lossy());
    if NSWorkspace::sharedWorkspace().selectFile_inFileViewerRootedAtPath(None, &root) {
        Ok(())
    } else {
        Err(io::Error::other("Finder could not show the folder"))
    }
}

/// Starts the app bundle at `bundle` as a new instance through LaunchServices (`open -n`), in
/// front, with nothing of this process: the app's update, once this one has ended (updates.rs).
pub fn relaunch(bundle: &Path) -> io::Result<()> {
    let status = std::process::Command::new("/usr/bin/open")
        .arg("-n")
        .arg(bundle)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()?;
    if status.success() { Ok(()) } else { Err(io::Error::other(format!("open exited with {status}"))) }
}

/// The app's own login item ("Open at login"), as System Settings › General › Login Items has it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LoginItem {
    On,
    Off,
    /// Registered, but the user turned it off in System Settings.
    TurnedOff,
}

/// The app's login item now. Unsupported for a build that is no app bundle (a development run):
/// the system has no item for it.
pub fn login_item() -> io::Result<LoginItem> {
    use objc2_service_management::{SMAppService, SMAppServiceStatus};
    // SAFETY: SMAppService exists from macOS 13 on, and the app needs 14.
    let status = unsafe { SMAppService::mainAppService().status() };
    match status {
        SMAppServiceStatus::Enabled => Ok(LoginItem::On),
        SMAppServiceStatus::RequiresApproval => Ok(LoginItem::TurnedOff),
        SMAppServiceStatus::NotRegistered => Ok(LoginItem::Off),
        _ => unsupported("a login item for a build that is no app bundle"),
    }
}

/// Registers or removes the app's login item, and reads it again: the answer is what the system
/// has, not what was asked.
pub fn set_login_item(on: bool) -> io::Result<LoginItem> {
    use objc2_service_management::SMAppService;
    if login_item()? == LoginItem::On && on {
        return Ok(LoginItem::On);
    }
    // SAFETY: as in `login_item`.
    let service = unsafe { SMAppService::mainAppService() };
    // SAFETY: as above; the calls report failures as an NSError.
    let result = unsafe { if on { service.registerAndReturnError() } else { service.unregisterAndReturnError() } };
    if let Err(e) = result {
        return Err(io::Error::other(e.localizedDescription().to_string()));
    }
    login_item()
}

/// There is no registry; every question about one is refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hive {
    LocalMachine,
    CurrentUser,
}

pub fn registry_value_exists(_hive: Hive, _key: &str, _name: &str) -> io::Result<bool> {
    unsupported("the registry")
}

/// Windows' taskbar identity; macOS identifies the app by its bundle.
pub fn explicit_app_user_model_id() -> Option<String> {
    None
}

pub fn wsl_distribution() -> io::Result<Option<String>> {
    unsupported("WSL")
}

#[allow(dead_code)]
pub fn registry_string(_key: StartupKey, _name: &str) -> io::Result<Option<String>> {
    unsupported("the registry")
}

#[allow(dead_code)]
pub fn registry_binary(_key: StartupKey, _name: &str) -> io::Result<Option<Vec<u8>>> {
    unsupported("the registry")
}

#[allow(dead_code)]
pub fn set_registry_string(_key: StartupKey, _name: &str, _value: &str) -> io::Result<()> {
    unsupported("the registry")
}

#[allow(dead_code)]
pub fn delete_registry_value(_key: StartupKey, _name: &str) -> io::Result<()> {
    unsupported("the registry")
}

/// The window (an NSWindow pointer as an integer, 0 for none) comes to the front with the app.
/// True when it is the key window afterwards.
pub fn to_front(window: isize) -> io::Result<bool> {
    if window == 0 {
        return Ok(false);
    }
    on_main(move |mtm| {
        let Some(window) = ns_window(window, mtm) else { return Ok(false) };
        NSApplication::sharedApplication(mtm).activate();
        window.makeKeyAndOrderFront(None);
        Ok(window.isKeyWindow())
    })
}

/// Makes `view` (an NSView pointer as an integer: the app's own webview) the first responder of
/// its window, so the keyboard leaves whatever view had it (a page of the browser pane).
pub fn focus_view(view: isize) -> io::Result<()> {
    if view == 0 {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "no view"));
    }
    on_main(move |_mtm| {
        let ptr = view as *mut objc2_app_kit::NSView;
        // SAFETY: the pointer is the app's own webview, which lives as long as its window; it is
        // retained for the call, on the main thread.
        let Some(view) = (unsafe { Retained::retain(ptr) }) else { return Err(io::Error::other("no view")) };
        let Some(window) = view.window() else { return Err(io::Error::other("the view has no window")) };
        if window.makeFirstResponder(Some(&view)) {
            Ok(())
        } else {
            Err(io::Error::other("the view refused the keyboard"))
        }
    })
}

/// The app is the active one and this window its key window.
pub fn in_front(window: isize) -> io::Result<bool> {
    if window == 0 {
        return Ok(false);
    }
    on_main(move |mtm| {
        let Some(window) = ns_window(window, mtm) else { return Ok(false) };
        Ok(NSApplication::sharedApplication(mtm).isActive() && window.isKeyWindow())
    })
}

/// The NSWindow behind `handle`, a pointer Tauri gave (`ns_window`) for a window that lives as
/// long as the app; retained for the call.
fn ns_window(handle: isize, _mtm: MainThreadMarker) -> Option<Retained<NSWindow>> {
    let ptr = handle as *mut NSWindow;
    // SAFETY: the handle is the NSWindow pointer of one of the app's own windows, which Tauri keeps
    // alive until the app ends; retaining it on the main thread is sound.
    unsafe { Retained::retain(ptr) }
}

/// Windows keeps a separate place for a maximized window; macOS has no such thing (a zoomed
/// window remembers its own frame).
pub fn set_restored_place(_window: isize, _x: i32, _y: i32, _width: u32, _height: u32) -> io::Result<()> {
    unsupported("the place a maximized window goes back to")
}

/// The system's alert over the app: `question` with Yes and No. True for Yes.
pub fn ask_yes_no(_owner: isize, title: &str, question: &str) -> io::Result<bool> {
    let (title, question) = (title.to_owned(), question.to_owned());
    on_main(move |mtm| {
        let alert = NSAlert::new(mtm);
        alert.setMessageText(&NSString::from_str(&title));
        alert.setInformativeText(&NSString::from_str(&question));
        alert.addButtonWithTitle(&NSString::from_str("Yes"));
        alert.addButtonWithTitle(&NSString::from_str("No"));
        NSApplication::sharedApplication(mtm).activate();
        Ok(alert.runModal() == NSAlertFirstButtonReturn)
    })
}

/// A removed Git profile's entries by prefix: refused (see the module header). Each of the
/// profile's hosts is signed out through Git Credential Manager's own `erase` first.
pub fn delete_credentials(_prefix: &str) -> io::Result<usize> {
    unsupported("removing keychain entries by the start of their names")
}

/// The service of Monolith's own entries in the login keychain; each is named by its account.
const OWN_SERVICE: &str = "Monolith Git sign-in";
/// errSecItemNotFound.
const NOT_FOUND: i32 = -25300;

/// A name of Monolith's own entries: plain, short, never empty.
fn own_entry(name: &str) -> io::Result<&str> {
    let plain =
        !name.is_empty() && name.len() <= 128 && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.:".contains(c));
    if plain { Ok(name) } else { Err(io::Error::new(io::ErrorKind::InvalidInput, "not a name of Monolith's entries")) }
}

/// What Monolith's own entry `name` holds in the login keychain (a generic password of the
/// service [`OWN_SERVICE`]); `None` when there is none. No other item is read.
pub fn keychain_read(name: &str) -> io::Result<Option<Vec<u8>>> {
    use security_framework::passwords::{PasswordOptions, generic_password};
    match generic_password(PasswordOptions::new_generic_password(OWN_SERVICE, own_entry(name)?)) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.code() == NOT_FOUND => Ok(None),
        Err(e) => Err(io::Error::other(format!("the keychain refused: {e}"))),
    }
}

/// Keeps `value` as Monolith's own entry `name`, in place of what it held.
pub fn keychain_write(name: &str, value: &[u8]) -> io::Result<()> {
    security_framework::passwords::set_generic_password(OWN_SERVICE, own_entry(name)?, value)
        .map_err(|e| io::Error::other(format!("the keychain refused: {e}")))
}

/// Deletes Monolith's own entry `name`; `false` when there was none.
pub fn keychain_delete(name: &str) -> io::Result<bool> {
    match security_framework::passwords::delete_generic_password(OWN_SERVICE, own_entry(name)?) {
        Ok(()) => Ok(true),
        Err(e) if e.code() == NOT_FOUND => Ok(false),
        Err(e) => Err(io::Error::other(format!("the keychain refused: {e}"))),
    }
}

/// Whether macOS has a material for the main window: the side bar's, on every version Monolith runs on.
pub fn has_material() -> bool {
    true
}

/// Puts the system's material under the main window once its page has drawn itself (`page_drawn`),
/// and takes it away while there is none (built, or loaded anew): the side bar's
/// (`NSVisualEffectView`, blended with what lies behind the window), as every Mac app's side bar has
/// it, active while the window is and dimmed while it is not, light or dark as the window's
/// appearance. One view under the whole webview: the page tints it where it wants the frame and
/// covers it with the islands. The view stands over the window's own ground, which the webview,
/// drawing no background of its own, lets show until the page draws: so it is there only while a
/// page is, and the window never opens on the bare material. Not Liquid Glass: that is the floating
/// glass of Apple's own controls, and an HTML page over it is not one.
pub fn material_under_page(window: &tauri::WebviewWindow, page_drawn: bool) -> io::Result<()> {
    use window_vibrancy::{NSVisualEffectMaterial, NSVisualEffectState, apply_vibrancy, clear_vibrancy};
    let failed = |e: window_vibrancy::Error| io::Error::new(io::ErrorKind::Unsupported, e.to_string());
    on_main(|_mtm| {
        // Every apply adds a view: the one there goes first.
        clear_vibrancy(window).map_err(failed)?;
        if page_drawn {
            let state = Some(NSVisualEffectState::FollowsWindowActiveState);
            apply_vibrancy(window, NSVisualEffectMaterial::Sidebar, state, None).map_err(failed)?;
        }
        Ok(())
    })
}

/// Whether the user asked for less transparency (System Settings, Accessibility, Display, "Reduce
/// transparency"; Increase contrast turns it on too). WebKit gives the page no
/// `prefers-reduced-transparency`, so it is read here; the material dims itself, the page's tints
/// need the answer.
pub fn reduces_transparency() -> io::Result<bool> {
    Ok(on_main(|_mtm| NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceTransparency()))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn own_entries_have_plain_names() {
        // Refused before the keychain is asked: no test reaches the real one.
        for bad in ["", "a b", "a/b", "é", &"x".repeat(129)] {
            assert_eq!(keychain_read(bad).unwrap_err().kind(), io::ErrorKind::InvalidInput, "{bad}");
            assert!(keychain_write(bad, b"x").is_err() && keychain_delete(bad).is_err());
        }
        assert!(own_entry("host:ab12cd34ef").is_ok());
    }

    #[test]
    fn folders_are_protected_for_their_owner_only() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("p");
        std::fs::create_dir(&target).unwrap();
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(!is_protected(&target).unwrap());
        protect_dir(&target).unwrap();
        assert!(is_protected(&target).unwrap());
    }

    #[test]
    fn plain_files_are_no_links() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("f");
        std::fs::write(&file, b"x").unwrap();
        let link = dir.path().join("l");
        std::os::unix::fs::symlink(&file, &link).unwrap();
        assert!(is_plain_file(&file));
        assert!(!is_plain_file(&link));
        assert!(!is_plain_file(dir.path()));
    }

    #[test]
    fn the_login_shell_and_the_list_of_shells_come_from_the_system() {
        let shell = login_shell().unwrap();
        assert!(shell.is_absolute(), "{}", shell.display());
        assert!(etc_shells().unwrap().lines().any(|l| l.trim() == "/bin/zsh"));
    }

    #[test]
    fn the_data_folder_is_application_support() {
        let dir = local_app_data().unwrap();
        assert!(dir.ends_with("Library/Application Support"), "{}", dir.display());
        assert!(dir.is_absolute());
    }

    #[test]
    fn only_folders_open_in_finder() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("f");
        std::fs::write(&file, b"x").unwrap();
        assert!(open_folder(&file).is_err());
        assert!(open_folder(&dir.path().join("missing")).is_err());
    }

    #[test]
    fn what_has_no_counterpart_says_so() {
        assert_eq!(wsl_distribution().unwrap_err().kind(), io::ErrorKind::Unsupported);
        assert_eq!(registry_value_exists(Hive::CurrentUser, "x", "y").unwrap_err().kind(), io::ErrorKind::Unsupported);
        assert_eq!(delete_credentials("monolith-ab12:").unwrap_err().kind(), io::ErrorKind::Unsupported);
        assert!(!to_front(0).unwrap());
        assert!(!in_front(0).unwrap());
    }
}
