//! Win32 glue: the protected DACL, the LocalAppData known folder, plain files, opening
//! an http(s) URL with the user's default handler, two fixed pages of Windows' Settings, the native
//! folder picker and save dialog, opening a folder in Explorer, the read-only registry and
//! AppUserModelID lookups of the WebView2 guard (webview_env.rs), the two registry values that
//! start an app with Windows (autostart.rs), the only ones Monolith ever writes, the removal
//! of a removed Git profile's own entries in Windows Credential Manager (by their names only),
//! Monolith's own entries there (the tokens of its browser sign-in to Git hosts), and Mica under the
//! main window.

use std::ffi::{OsString, c_void};
use std::io;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::ptr::null_mut;

use windows::Win32::Foundation::{
    CloseHandle, ERROR_CANCELLED, ERROR_FILE_NOT_FOUND, ERROR_MORE_DATA, ERROR_PATH_NOT_FOUND, ERROR_SUCCESS,
    ERROR_UNSUPPORTED_TYPE, HANDLE, HLOCAL, HWND, LocalFree, RECT, RPC_E_CHANGED_MODE, WIN32_ERROR,
};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromRect};
use windows::Win32::Security::Authorization::{
    EXPLICIT_ACCESS_W, GetNamedSecurityInfoW, NO_MULTIPLE_TRUSTEE, SE_FILE_OBJECT, SET_ACCESS, SetEntriesInAclW,
    SetNamedSecurityInfoW, TRUSTEE_IS_SID, TRUSTEE_IS_USER, TRUSTEE_IS_WELL_KNOWN_GROUP, TRUSTEE_TYPE, TRUSTEE_W,
};
use windows::Win32::Security::{
    ACCESS_ALLOWED_ACE, ACL, ACL_SIZE_INFORMATION, AclSizeInformation, CreateWellKnownSid, DACL_SECURITY_INFORMATION,
    EqualSid, GetAce, GetAclInformation, GetSecurityDescriptorControl, GetTokenInformation,
    PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, SE_DACL_PROTECTED, SECURITY_MAX_SID_SIZE,
    SUB_CONTAINERS_AND_OBJECTS_INHERIT, TOKEN_QUERY, TOKEN_USER, TokenUser, WinLocalSystemSid,
};
use windows::Win32::Storage::FileSystem::{FILE_ALL_ACCESS, FILE_ATTRIBUTE_REPARSE_POINT};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoCreateInstance, CoInitializeEx,
    CoTaskMemFree, CoUninitialize,
};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, REG_ROUTINE_FLAGS, REG_SZ, REG_VALUE_TYPE, RRF_NOEXPAND, RRF_RT_ANY,
    RRF_RT_REG_BINARY, RRF_RT_REG_SZ, RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW,
};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
use windows::Win32::UI::Shell::{
    FOLDERID_LocalAppData, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_OVERWRITEPROMPT, FOS_PATHMUSTEXIST,
    FOS_PICKFOLDERS, FileOpenDialog, FileSaveDialog, GetCurrentProcessExplicitAppUserModelID, IFileOpenDialog,
    IFileSaveDialog, KF_FLAG_DEFAULT, SEE_MASK_CLASSNAME, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW,
    SHGetKnownFolderPath, SIGDN_FILESYSPATH, ShellExecuteExW, ShellExecuteW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GA_ROOTOWNER, GetAncestor, GetForegroundWindow, GetSystemMetrics, GetWindowPlacement, IDYES, IsIconic,
    IsWindowVisible, MB_DEFBUTTON2, MB_ICONWARNING, MB_SETFOREGROUND, MB_YESNO, MessageBoxW, SM_CXSMICON,
    SW_SHOWNORMAL, SetForegroundWindow, SetWindowPlacement, WINDOWPLACEMENT,
};
use windows::core::{HSTRING, PCWSTR, PWSTR, w};

use super::{SettingsPage, StartupKey};

/// `ACCESS_ALLOWED_ACE_TYPE` (Win32_System_SystemServices, not enabled for one constant).
const ACCESS_ALLOWED_ACE_TYPE: u8 = 0;

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
}

/// Frees a `LocalAlloc`ed pointer returned by the security APIs.
struct LocalBox(*mut c_void);

impl Drop for LocalBox {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: the pointer came from an API that documents LocalFree as its release.
            unsafe {
                let _ = LocalFree(Some(HLOCAL(self.0)));
            }
        }
    }
}

struct OwnedHandle(HANDLE);

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        // SAFETY: the handle was opened by this module and is closed exactly once.
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

/// The SID of the user this process runs as, kept in its TOKEN_USER buffer.
struct UserSid {
    // u64 storage keeps the TOKEN_USER header pointer-aligned.
    buf: Vec<u64>,
}

impl UserSid {
    fn current() -> io::Result<UserSid> {
        let mut token = HANDLE::default();
        // SAFETY: GetCurrentProcess returns a pseudo handle; `token` receives a new handle.
        unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) }?;
        let token = OwnedHandle(token);
        let mut needed = 0u32;
        // SAFETY: a size query with no buffer; it fails with ERROR_INSUFFICIENT_BUFFER by design.
        let _ = unsafe { GetTokenInformation(token.0, TokenUser, None, 0, &mut needed) };
        if needed == 0 {
            return Err(io::Error::last_os_error());
        }
        let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
        let len = u32::try_from(buf.len() * 8).map_err(io::Error::other)?;
        // SAFETY: `buf` is writable for `len` bytes.
        unsafe { GetTokenInformation(token.0, TokenUser, Some(buf.as_mut_ptr().cast()), len, &mut needed) }?;
        Ok(UserSid { buf })
    }

    fn sid(&self) -> PSID {
        // SAFETY: `buf` holds a TOKEN_USER written by GetTokenInformation; its SID points
        // into the same buffer, which lives as long as `self`.
        unsafe { (*self.buf.as_ptr().cast::<TOKEN_USER>()).User.Sid }
    }
}

/// The well-known LocalSystem SID.
struct SystemSid {
    // u32 storage matches the SID struct's alignment.
    buf: [u32; (SECURITY_MAX_SID_SIZE as usize).div_ceil(4)],
}

impl SystemSid {
    fn new() -> io::Result<SystemSid> {
        let mut sid = SystemSid { buf: [0; (SECURITY_MAX_SID_SIZE as usize).div_ceil(4)] };
        let mut size = SECURITY_MAX_SID_SIZE;
        // SAFETY: `buf` is SECURITY_MAX_SID_SIZE bytes, the documented maximum.
        unsafe { CreateWellKnownSid(WinLocalSystemSid, None, Some(PSID(sid.buf.as_mut_ptr().cast())), &mut size) }?;
        Ok(sid)
    }

    fn sid(&self) -> PSID {
        PSID(self.buf.as_ptr().cast_mut().cast())
    }
}

fn full_control(sid: PSID, trustee_type: TRUSTEE_TYPE) -> EXPLICIT_ACCESS_W {
    EXPLICIT_ACCESS_W {
        grfAccessPermissions: FILE_ALL_ACCESS.0,
        grfAccessMode: SET_ACCESS,
        grfInheritance: SUB_CONTAINERS_AND_OBJECTS_INHERIT,
        Trustee: TRUSTEE_W {
            pMultipleTrustee: null_mut(),
            MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
            TrusteeForm: TRUSTEE_IS_SID,
            TrusteeType: trustee_type,
            ptstrName: PWSTR(sid.0.cast()),
        },
    }
}

/// Replaces the DACL of `dir` with "current user + SYSTEM: full control", inherited by
/// everything below it, and turns inheritance from the parent off.
pub fn protect_dir(dir: &Path) -> io::Result<()> {
    let user = UserSid::current()?;
    let system = SystemSid::new()?;
    let entries = [full_control(user.sid(), TRUSTEE_IS_USER), full_control(system.sid(), TRUSTEE_IS_WELL_KNOWN_GROUP)];
    let mut acl: *mut ACL = null_mut();
    // SAFETY: `entries` point at SIDs that outlive the call; `acl` receives a LocalAlloc'ed ACL.
    unsafe { SetEntriesInAclW(Some(&entries), None, &mut acl) }.ok()?;
    let acl = LocalBox(acl.cast());
    let name = wide(dir);
    // SAFETY: `name` is NUL-terminated; the ACL stays alive until after the call.
    unsafe {
        SetNamedSecurityInfoW(
            PCWSTR(name.as_ptr()),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            None,
            None,
            Some(acl.0.cast_const().cast()),
            None,
        )
    }
    .ok()?;
    Ok(())
}

/// True when `dir` already has exactly the DACL `protect_dir` writes: protected, and two
/// full-control allow entries for the current user and SYSTEM.
pub fn is_protected(dir: &Path) -> io::Result<bool> {
    let name = wide(dir);
    let mut dacl: *mut ACL = null_mut();
    let mut sd = PSECURITY_DESCRIPTOR::default();
    // SAFETY: `name` is NUL-terminated; `sd` receives a LocalAlloc'ed descriptor that owns `dacl`.
    unsafe {
        GetNamedSecurityInfoW(
            PCWSTR(name.as_ptr()),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            None,
            None,
            Some(&mut dacl),
            None,
            &mut sd,
        )
    }
    .ok()?;
    let _sd = LocalBox(sd.0);
    let mut control = 0u16;
    let mut revision = 0u32;
    // SAFETY: `sd` is a valid descriptor until `_sd` drops.
    unsafe { GetSecurityDescriptorControl(sd, &mut control, &mut revision) }?;
    if control & SE_DACL_PROTECTED.0 == 0 || dacl.is_null() {
        return Ok(false);
    }
    let mut info = ACL_SIZE_INFORMATION::default();
    let info_len = u32::try_from(size_of::<ACL_SIZE_INFORMATION>()).map_err(io::Error::other)?;
    // SAFETY: `info` is writable for `info_len` bytes; `dacl` belongs to `sd`.
    unsafe { GetAclInformation(dacl, (&raw mut info).cast(), info_len, AclSizeInformation) }?;
    if info.AceCount != 2 {
        return Ok(false);
    }
    let user = UserSid::current()?;
    let system = SystemSid::new()?;
    let (mut seen_user, mut seen_system) = (false, false);
    for index in 0..info.AceCount {
        let mut ace: *mut c_void = null_mut();
        // SAFETY: `index` is below AceCount; `ace` points into `dacl`.
        unsafe { GetAce(dacl, index, &mut ace) }?;
        let ace = ace.cast::<ACCESS_ALLOWED_ACE>();
        // SAFETY: GetAce returned a valid ACE; only allow ACEs are read as ACCESS_ALLOWED_ACE.
        let (ace_type, mask) = unsafe { ((*ace).Header.AceType, (*ace).Mask) };
        if ace_type != ACCESS_ALLOWED_ACE_TYPE || mask != FILE_ALL_ACCESS.0 {
            return Ok(false);
        }
        // SAFETY: an ACCESS_ALLOWED_ACE stores its SID inline, starting at SidStart.
        let sid = PSID(unsafe { (&raw const (*ace).SidStart).cast_mut().cast() });
        // SAFETY: both SIDs are valid for the duration of the calls.
        if unsafe { EqualSid(sid, user.sid()) }.is_ok() {
            seen_user = true;
        } else if unsafe { EqualSid(sid, system.sid()) }.is_ok() {
            seen_system = true;
        } else {
            return Ok(false);
        }
    }
    Ok(seen_user && seen_system)
}

/// A regular file that is no link: not a reparse point of any kind (also not one of the Store's
/// execution aliases).
pub fn is_plain_file(path: &Path) -> bool {
    let link = |meta: &std::fs::Metadata| meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0;
    std::fs::symlink_metadata(path).is_ok_and(|meta| meta.is_file() && !link(&meta))
}

/// The user's non-roaming LocalAppData folder (FOLDERID_LocalAppData).
pub fn local_app_data() -> Option<PathBuf> {
    // SAFETY: no token (the current user); the returned buffer is freed with CoTaskMemFree.
    let raw = unsafe { SHGetKnownFolderPath(&FOLDERID_LocalAppData, KF_FLAG_DEFAULT, None) }.ok()?;
    // SAFETY: `raw` is a NUL-terminated wide string owned by us until freed below.
    let path = PathBuf::from(OsString::from_wide(unsafe { raw.as_wide() }));
    // SAFETY: frees the buffer SHGetKnownFolderPath allocated, exactly once.
    unsafe { CoTaskMemFree(Some(raw.0.cast_const().cast())) };
    Some(path)
}

/// Hands an already validated http(s) URL to the user's default handler (the system
/// browser) with ShellExecuteW. Blocking: call it off the UI thread.
pub fn open_url(url: &str) -> io::Result<()> {
    shell_open(url)
}

/// Opens a page of Windows' Settings app: one of the fixed addresses, never a given one.
/// Blocking: call it off the UI thread.
pub fn open_settings_page(page: SettingsPage) -> io::Result<()> {
    shell_open(match page {
        SettingsPage::Notifications => "ms-settings:notifications",
        SettingsPage::StartupApps => "ms-settings:startupapps",
    })
}

fn shell_open(target: &str) -> io::Result<()> {
    let target: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
    // ShellExecuteW wants COM.
    let _com = ComApartment::enter()?;
    // SAFETY: `target` is NUL-terminated and outlives the call.
    let result = unsafe {
        ShellExecuteW(None, w!("open"), PCWSTR(target.as_ptr()), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL)
    };
    // ShellExecuteW returns a value greater than 32 on success.
    let code = result.0 as isize;
    if code > 32 { Ok(()) } else { Err(io::Error::other(format!("ShellExecuteW failed with code {code}"))) }
}

/// COM on the calling thread as a single-threaded apartment with the documented flags
/// for shell calls; left again on drop. A thread that already has another apartment
/// (RPC_E_CHANGED_MODE) keeps it, and COM is usable as is.
struct ComApartment {
    entered: bool,
}

impl ComApartment {
    fn enter() -> io::Result<ComApartment> {
        // SAFETY: initializes COM on this thread; balanced in Drop on the same thread
        // (the guard is not Send).
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
        if hr.is_err() && hr != RPC_E_CHANGED_MODE {
            return Err(io::Error::other(format!("CoInitializeEx failed: {hr:?}")));
        }
        Ok(ComApartment { entered: hr.is_ok() })
    }
}

impl Drop for ComApartment {
    fn drop(&mut self) {
        if self.entered {
            // SAFETY: balances the successful CoInitializeEx of `enter` on this thread.
            unsafe { CoUninitialize() };
        }
    }
}

/// Shows the system folder picker (IFileOpenDialog with FOS_PICKFOLDERS), modal to
/// `owner` (an HWND as an integer, 0 for none). Returns the chosen file-system folder,
/// or None when the user cancels. Blocking: it runs the dialog's own message loop, so
/// call it on a thread of its own (a blocking-pool thread), never on the UI thread.
pub fn pick_folder(owner: isize, title: &str) -> io::Result<Option<PathBuf>> {
    let _com = ComApartment::enter()?;
    // SAFETY: COM is initialized on this thread for the guard's lifetime; every interface
    // below is released (dropped) before the guard.
    unsafe {
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        let options = dialog.GetOptions()?;
        dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR)?;
        dialog.SetTitle(&HSTRING::from(title))?;
        let owner = (owner != 0).then_some(HWND(owner as *mut c_void));
        if let Err(e) = dialog.Show(owner) {
            return if e.code() == ERROR_CANCELLED.to_hresult() { Ok(None) } else { Err(e.into()) };
        }
        let item = dialog.GetResult()?;
        let raw = item.GetDisplayName(SIGDN_FILESYSPATH)?;
        let path = PathBuf::from(OsString::from_wide(raw.as_wide()));
        // Frees the string GetDisplayName allocated, exactly once.
        CoTaskMemFree(Some(raw.0.cast_const().cast()));
        Ok(Some(path))
    }
}

/// Shows the system save dialog (IFileSaveDialog), modal to `owner` (an HWND as an
/// integer, 0 for none): `default_name` in the dialog's own default folder, one file type
/// (`types`: a name and a pattern such as `*.md`), `extension` added when the user types
/// none, and the overwrite prompt on. Returns the chosen file-system path, or None when the
/// user cancels. Blocking (the dialog runs its own message loop): a thread of its own.
pub fn pick_save_file(
    owner: isize,
    title: &str,
    default_name: &str,
    types: (&str, &str),
    extension: &str,
) -> io::Result<Option<PathBuf>> {
    let _com = ComApartment::enter()?;
    let (type_name, type_spec) = (HSTRING::from(types.0), HSTRING::from(types.1));
    // SAFETY: COM is initialized on this thread for the guard's lifetime; every interface
    // below is released (dropped) before the guard, and the filter strings outlive the call
    // that reads them.
    unsafe {
        let dialog: IFileSaveDialog = CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)?;
        let options = dialog.GetOptions()?;
        dialog.SetOptions(options | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_OVERWRITEPROMPT | FOS_NOCHANGEDIR)?;
        dialog.SetTitle(&HSTRING::from(title))?;
        let filter = [COMDLG_FILTERSPEC { pszName: PCWSTR(type_name.as_ptr()), pszSpec: PCWSTR(type_spec.as_ptr()) }];
        dialog.SetFileTypes(&filter)?;
        dialog.SetDefaultExtension(&HSTRING::from(extension))?;
        dialog.SetFileName(&HSTRING::from(default_name))?;
        let owner = (owner != 0).then_some(HWND(owner as *mut c_void));
        if let Err(e) = dialog.Show(owner) {
            return if e.code() == ERROR_CANCELLED.to_hresult() { Ok(None) } else { Err(e.into()) };
        }
        let item = dialog.GetResult()?;
        let raw = item.GetDisplayName(SIGDN_FILESYSPATH)?;
        let path = PathBuf::from(OsString::from_wide(raw.as_wide()));
        // Frees the string GetDisplayName allocated, exactly once.
        CoTaskMemFree(Some(raw.0.cast_const().cast()));
        Ok(Some(path))
    }
}

/// Opens Explorer on an existing folder. The folder is checked first, and the shell is
/// told to treat the path as a folder (class "Folder", verb "explore"), so even a path
/// swapped for a program after the check is never run.
/// Blocking: call it off the UI thread.
pub fn open_folder(dir: &Path) -> io::Result<()> {
    if !std::fs::metadata(dir)?.is_dir() {
        return Err(io::Error::other("not a folder"));
    }
    let file = wide(dir);
    let _com = ComApartment::enter()?;
    let mut info = SHELLEXECUTEINFOW {
        cbSize: u32::try_from(size_of::<SHELLEXECUTEINFOW>()).map_err(io::Error::other)?,
        fMask: SEE_MASK_CLASSNAME | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
        lpVerb: w!("explore"),
        lpFile: PCWSTR(file.as_ptr()),
        lpClass: w!("Folder"),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    // SAFETY: `info` and the strings it points to outlive the call.
    unsafe { ShellExecuteExW(&mut info) }?;
    Ok(())
}

/// A registry root for [`registry_value_exists`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hive {
    LocalMachine,
    CurrentUser,
}

/// Whether the value `name` exists under `<hive>\<key>` (any type), in this process's
/// registry view. Read only: the data is never read. A missing key or value is `Ok(false)`;
/// any other failure (access denied) is an error.
pub fn registry_value_exists(hive: Hive, key: &str, name: &str) -> io::Result<bool> {
    let root = match hive {
        Hive::LocalMachine => HKEY_LOCAL_MACHINE,
        Hive::CurrentUser => HKEY_CURRENT_USER,
    };
    let (key, name) = (HSTRING::from(key), HSTRING::from(name));
    // SAFETY: NUL-terminated strings that outlive the call; no type, data or size output.
    let status = unsafe { RegGetValueW(root, &key, &name, RRF_RT_ANY | RRF_NOEXPAND, None, None, None) };
    match status {
        ERROR_SUCCESS => Ok(true),
        ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => Ok(false),
        error => Err(io::Error::from_raw_os_error(error.0 as i32)),
    }
}

/// Deletes every entry of Windows Credential Manager whose name starts with `prefix` (a removed Git
/// profile's namespace, `monolith-<id>:`), and returns how many went. Only the names are looked
/// at; no entry's secret is read.
pub fn delete_credentials(prefix: &str) -> io::Result<usize> {
    let plain = prefix.len() > 10 && prefix.ends_with(':') && !prefix.contains(['*', '?', '\0']);
    if !plain {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "not a profile's namespace"));
    }
    delete_credentials_where(prefix, |name| name.starts_with(prefix))
}

/// Deletes every entry whose name starts with `prefix` and that `wanted` names.
fn delete_credentials_where(prefix: &str, wanted: impl Fn(&str) -> bool) -> io::Result<usize> {
    use windows::Win32::Foundation::ERROR_NOT_FOUND;
    use windows::Win32::Security::Credentials::{CREDENTIALW, CredDeleteW, CredEnumerateW, CredFree};
    let filter = HSTRING::from(format!("{prefix}*"));
    let mut count = 0u32;
    let mut found: *mut *mut CREDENTIALW = null_mut();
    // SAFETY: a NUL-terminated filter that outlives the call; count and the list are written by
    // the call, which allocates the list (freed below with CredFree).
    match unsafe { CredEnumerateW(&filter, None, &mut count, &mut found) } {
        Ok(()) => {}
        Err(e) if e.code() == ERROR_NOT_FOUND.to_hresult() => return Ok(0),
        Err(e) => return Err(io::Error::other(e)),
    }
    let mut targets: Vec<(Vec<u16>, windows::Win32::Security::Credentials::CRED_TYPE)> = Vec::new();
    for at in 0..count as usize {
        // SAFETY: `found` holds `count` valid pointers to entries until CredFree.
        let entry = unsafe { &**found.add(at) };
        // SAFETY: TargetName is a NUL-terminated string of the entry.
        let name = unsafe { entry.TargetName.as_wide() }.to_vec();
        // The filter's wildcard is the system's: the prefix is checked again here.
        let text = String::from_utf16_lossy(&name);
        if text.starts_with(prefix) && wanted(&text) {
            targets.push((name, entry.Type));
        }
    }
    // SAFETY: the list CredEnumerateW allocated, freed once.
    unsafe { CredFree(found as *const c_void) };
    let mut gone = 0;
    for (name, kind) in targets {
        let mut name = name;
        name.push(0);
        // SAFETY: a NUL-terminated name that outlives the call.
        if unsafe { CredDeleteW(PCWSTR(name.as_ptr()), kind, None) }.is_ok() {
            gone += 1;
        }
    }
    Ok(gone)
}

/// The start of the names of Monolith's own entries in Windows Credential Manager.
const OWN_PREFIX: &str = "Monolith Git sign-in/";

/// The name of Monolith's own entry `name`, NUL-terminated.
fn own_target(name: &str) -> io::Result<Vec<u16>> {
    let plain =
        !name.is_empty() && name.len() <= 128 && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.:".contains(c));
    if !plain {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "not a name of Monolith's entries"));
    }
    Ok(format!("{OWN_PREFIX}{name}").encode_utf16().chain(std::iter::once(0)).collect())
}

/// What Monolith's own entry `name` holds in Windows Credential Manager (a generic credential
/// named `Monolith Git sign-in/<name>`); `None` when there is none. No other entry is read.
pub fn keychain_read(name: &str) -> io::Result<Option<Vec<u8>>> {
    use windows::Win32::Foundation::ERROR_NOT_FOUND;
    use windows::Win32::Security::Credentials::{CRED_TYPE_GENERIC, CREDENTIALW, CredFree, CredReadW};
    let target = own_target(name)?;
    let mut found: *mut CREDENTIALW = null_mut();
    // SAFETY: a NUL-terminated name that outlives the call; the entry is allocated by the call
    // and freed below with CredFree.
    match unsafe { CredReadW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None, &mut found) } {
        Ok(()) => {}
        Err(e) if e.code() == ERROR_NOT_FOUND.to_hresult() => return Ok(None),
        Err(e) => return Err(io::Error::other(e)),
    }
    // SAFETY: the call succeeded: `found` points to an entry until CredFree.
    let entry = unsafe { &*found };
    let size = entry.CredentialBlobSize as usize;
    let value = if size == 0 || entry.CredentialBlob.is_null() {
        Vec::new()
    } else {
        // SAFETY: the entry's blob holds `size` bytes until CredFree.
        unsafe { std::slice::from_raw_parts(entry.CredentialBlob, size) }.to_vec()
    };
    if size > 0 && !entry.CredentialBlob.is_null() {
        // SAFETY: the same bytes, zeroed before the system frees them.
        unsafe { std::ptr::write_bytes(entry.CredentialBlob, 0, size) };
    }
    // SAFETY: the entry CredReadW allocated, freed once.
    unsafe { CredFree(found as *const c_void) };
    Ok(Some(value))
}

/// Keeps `value` as Monolith's own entry `name`, in place of what it held: a generic credential
/// of this user on this computer (it does not roam).
pub fn keychain_write(name: &str, value: &[u8]) -> io::Result<()> {
    use windows::Win32::Security::Credentials::{
        CRED_MAX_CREDENTIAL_BLOB_SIZE, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredWriteW,
    };
    let mut target = own_target(name)?;
    if value.len() > CRED_MAX_CREDENTIAL_BLOB_SIZE as usize {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "too large for Credential Manager"));
    }
    let mut user: Vec<u16> = "Monolith".encode_utf16().chain(std::iter::once(0)).collect();
    let mut blob = value.to_vec();
    let entry = CREDENTIALW {
        Type: CRED_TYPE_GENERIC,
        TargetName: PWSTR(target.as_mut_ptr()),
        CredentialBlobSize: u32::try_from(blob.len()).unwrap_or(0),
        CredentialBlob: blob.as_mut_ptr(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        UserName: PWSTR(user.as_mut_ptr()),
        ..CREDENTIALW::default()
    };
    // SAFETY: every pointer of the entry outlives the call, which copies what they point to.
    let written = unsafe { CredWriteW(&entry, 0) };
    blob.iter_mut().for_each(|b| *b = 0);
    written.map_err(io::Error::other)
}

/// Deletes Monolith's own entry `name`; `false` when there was none.
pub fn keychain_delete(name: &str) -> io::Result<bool> {
    use windows::Win32::Foundation::ERROR_NOT_FOUND;
    use windows::Win32::Security::Credentials::{CRED_TYPE_GENERIC, CredDeleteW};
    let target = own_target(name)?;
    // SAFETY: a NUL-terminated name that outlives the call.
    match unsafe { CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None) } {
        Ok(()) => Ok(true),
        Err(e) if e.code() == ERROR_NOT_FOUND.to_hresult() => Ok(false),
        Err(e) => Err(io::Error::other(e)),
    }
}

/// The registry path of a startup key, under HKEY_CURRENT_USER.
fn startup_path(key: StartupKey) -> PCWSTR {
    match key {
        StartupKey::Run => w!(r"Software\Microsoft\Windows\CurrentVersion\Run"),
        StartupKey::Approved => w!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"),
    }
}

fn registry_result(status: WIN32_ERROR) -> io::Result<()> {
    match status {
        ERROR_SUCCESS => Ok(()),
        error => Err(io::Error::from_raw_os_error(error.0 as i32)),
    }
}

/// The data of a value of the wanted type; `None` without one (or with another type). `path` is a
/// NUL-terminated string that outlives the call.
fn registry_read(root: HKEY, path: PCWSTR, name: &str, flags: REG_ROUTINE_FLAGS) -> io::Result<Option<Vec<u8>>> {
    let name = HSTRING::from(name);
    let mut size = 0u32;
    loop {
        let mut data = vec![0u8; size as usize];
        let out: Option<*mut c_void> = (size > 0).then(|| data.as_mut_ptr().cast());
        // SAFETY: NUL-terminated strings that outlive the call; `data` is writable for `size`.
        let status = unsafe { RegGetValueW(root, path, &name, flags, None, out, Some(&mut size)) };
        match status {
            ERROR_SUCCESS if out.is_some() || size == 0 => {
                data.truncate(size as usize);
                return Ok(Some(data));
            }
            // The first call asked for the size; a value that grew meanwhile is read again.
            ERROR_SUCCESS | ERROR_MORE_DATA => {}
            ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND | ERROR_UNSUPPORTED_TYPE => return Ok(None),
            error => return Err(io::Error::from_raw_os_error(error.0 as i32)),
        }
    }
}

/// A string value (REG_SZ, or REG_EXPAND_SZ expanded).
fn registry_text(root: HKEY, path: PCWSTR, name: &str) -> io::Result<Option<String>> {
    Ok(registry_read(root, path, name, RRF_RT_REG_SZ)?.map(|data| {
        let units: Vec<u16> = data.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect();
        let end = units.iter().position(|c| *c == 0).unwrap_or(units.len());
        String::from_utf16_lossy(&units[..end])
    }))
}

/// The Linux distribution WSL starts for this user, by its name; `None` without one. Read only.
pub fn wsl_distribution() -> io::Result<Option<String>> {
    const LXSS: &str = r"Software\Microsoft\Windows\CurrentVersion\Lxss";
    let of_key = |key: &str, name: &str| {
        let key = HSTRING::from(key);
        registry_text(HKEY_CURRENT_USER, PCWSTR(key.as_ptr()), name)
    };
    match of_key(LXSS, "DefaultDistribution")? {
        Some(id) if !id.contains('\\') => of_key(&format!(r"{LXSS}\{id}"), "DistributionName"),
        _ => Ok(None),
    }
}

/// The startup values under `root`: HKEY_CURRENT_USER, or a hive of the tests' own.
#[derive(Clone, Copy)]
struct StartupValues(HKEY);

impl StartupValues {
    fn string(self, key: StartupKey, name: &str) -> io::Result<Option<String>> {
        registry_text(self.0, startup_path(key), name)
    }

    fn binary(self, key: StartupKey, name: &str) -> io::Result<Option<Vec<u8>>> {
        registry_read(self.0, startup_path(key), name, RRF_RT_REG_BINARY)
    }

    fn set_string(self, key: StartupKey, name: &str, value: &str) -> io::Result<()> {
        let data: Vec<u8> = value.encode_utf16().chain(std::iter::once(0)).flat_map(u16::to_le_bytes).collect();
        self.set(key, name, REG_SZ, &data)
    }

    fn set(self, key: StartupKey, name: &str, kind: REG_VALUE_TYPE, data: &[u8]) -> io::Result<()> {
        let name = HSTRING::from(name);
        let bytes = u32::try_from(data.len()).map_err(io::Error::other)?;
        // SAFETY: NUL-terminated strings that outlive the call; `data` is `bytes` long.
        registry_result(unsafe {
            RegSetKeyValueW(self.0, startup_path(key), &name, kind.0, Some(data.as_ptr().cast::<c_void>()), bytes)
        })
    }

    fn delete(self, key: StartupKey, name: &str) -> io::Result<()> {
        let name = HSTRING::from(name);
        // SAFETY: NUL-terminated strings that outlive the call.
        match unsafe { RegDeleteKeyValueW(self.0, startup_path(key), &name) } {
            ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => Ok(()),
            status => registry_result(status),
        }
    }
}

const THIS_USER: StartupValues = StartupValues(HKEY_CURRENT_USER);

/// A string value (REG_SZ, or REG_EXPAND_SZ expanded) of a startup key.
pub fn registry_string(key: StartupKey, name: &str) -> io::Result<Option<String>> {
    THIS_USER.string(key, name)
}

/// A binary value of a startup key.
pub fn registry_binary(key: StartupKey, name: &str) -> io::Result<Option<Vec<u8>>> {
    THIS_USER.binary(key, name)
}

/// Writes a string value of a startup key (the key is made when it is missing).
pub fn set_registry_string(key: StartupKey, name: &str, value: &str) -> io::Result<()> {
    THIS_USER.set_string(key, name, value)
}

/// Deletes a value of a startup key; one that is not there is fine.
pub fn delete_registry_value(key: StartupKey, name: &str) -> io::Result<()> {
    THIS_USER.delete(key, name)
}

/// Where a window goes back to from maximized: `x`, `y`, `width` × `height` in screen pixels, its
/// invisible edges included. Its state stays as it is.
pub fn set_restored_place(window: isize, x: i32, y: i32, width: u32, height: u32) -> io::Result<()> {
    let window = HWND(window as *mut c_void);
    let (width, height) =
        (i32::try_from(width).map_err(io::Error::other)?, i32::try_from(height).map_err(io::Error::other)?);
    let rect = RECT { left: x, top: y, right: x.saturating_add(width), bottom: y.saturating_add(height) };
    // The place is in workspace coordinates: less what a taskbar at the top or left of that screen takes.
    let mut screen = MONITORINFO {
        cbSize: u32::try_from(std::mem::size_of::<MONITORINFO>()).map_err(io::Error::other)?,
        ..Default::default()
    };
    // SAFETY: plain calls with a rectangle and a structure that outlive them.
    let found = unsafe { GetMonitorInfoW(MonitorFromRect(&rect, MONITOR_DEFAULTTONEAREST), &mut screen) };
    if !found.as_bool() {
        return Err(io::Error::other("Windows gave no screen for the window's place"));
    }
    let (dx, dy) = (screen.rcWork.left - screen.rcMonitor.left, screen.rcWork.top - screen.rcMonitor.top);
    let mut placement = WINDOWPLACEMENT {
        length: u32::try_from(std::mem::size_of::<WINDOWPLACEMENT>()).map_err(io::Error::other)?,
        ..Default::default()
    };
    // SAFETY: reads and writes the placement of a window of this process; a handle that is gone is refused.
    unsafe { GetWindowPlacement(window, &mut placement) }.map_err(io::Error::other)?;
    placement.rcNormalPosition =
        RECT { left: rect.left - dx, top: rect.top - dy, right: rect.right - dx, bottom: rect.bottom - dy };
    // SAFETY: as above.
    unsafe { SetWindowPlacement(window, &placement) }.map_err(io::Error::other)
}

/// The size of the icons in the notification area, in pixels.
pub fn small_icon_size() -> io::Result<u32> {
    // SAFETY: reads a system metric (0 on failure).
    match u32::try_from(unsafe { GetSystemMetrics(SM_CXSMICON) }) {
        Ok(size) if size > 0 => Ok(size),
        _ => Err(io::Error::other("Windows gave no small icon size")),
    }
}

/// Puts a window of this process in the foreground when Windows lets it: the user just acted in this
/// process, or the one the user acted in passed that on. `false` when another window stays in front;
/// its taskbar button tells the user then.
pub fn to_front(window: isize) -> io::Result<bool> {
    // SAFETY: a plain call; a handle that is gone is refused.
    Ok(unsafe { SetForegroundWindow(HWND(window as *mut c_void)) }.as_bool())
}

/// The user is at `window`: it is on screen, and the foreground is it or something of it (the page
/// and the browser pane are child windows of other processes, a dialog is a window it owns). Asked
/// of Windows at that moment: the toolkit's own flag follows which of these has the keyboard, and
/// knows nothing before the first change.
pub fn in_front(window: isize) -> io::Result<bool> {
    let main = HWND(window as *mut c_void);
    // SAFETY: plain queries; a handle that is gone answers false.
    unsafe {
        Ok(IsWindowVisible(main).as_bool() && !IsIconic(main).as_bool() && is_part_of(GetForegroundWindow(), main))
    }
}

/// `window` is `main`, inside it, or owned by it.
fn is_part_of(window: HWND, main: HWND) -> bool {
    // SAFETY: a plain query; no window (nothing is in the foreground for a moment) has no owner.
    !main.is_invalid() && unsafe { GetAncestor(window, GA_ROOTOWNER) } == main
}

/// Asks a yes-or-no question in a dialog of Windows' own, over `owner` (an HWND as an integer, 0 for
/// none); "No" is the default. For the moments when the page cannot ask. Blocking (the dialog runs
/// its own message loop): a thread of its own.
pub fn ask_yes_no(owner: isize, title: &str, question: &str) -> io::Result<bool> {
    let owner = (owner != 0).then_some(HWND(owner as *mut c_void));
    let style = MB_YESNO | MB_DEFBUTTON2 | MB_ICONWARNING | MB_SETFOREGROUND;
    // SAFETY: the strings outlive the call; an owner that is gone is refused.
    let answer = unsafe { MessageBoxW(owner, &HSTRING::from(question), &HSTRING::from(title), style) };
    if answer.0 == 0 { Err(io::Error::last_os_error()) } else { Ok(answer == IDYES) }
}

/// Whether Windows has a material for the main window: Mica came with Windows 11 (build 22000).
/// Asked before the window is built, so its page knows from its first line.
pub fn has_material() -> bool {
    windows_version::OsVersion::current().build >= 22000
}

/// Puts the system's material under the main window: Mica, the backdrop of a long-lived window, in
/// the window's own light or dark (its theme, which the toolkit gives the window as Windows' dark
/// mode attribute, so the material follows a change of the theme by itself). Mica shows where the
/// window is transparent; Windows turns it into a solid grey of its own while the window is not
/// active, in Battery Saver and with "Transparency effects" off. It is put there when the window is
/// built and stays whether a page has drawn itself or not (`page_drawn`): until one has, the
/// webview's opaque ground covers it (look.rs), and a transparent window with nothing under it
/// would show the desktop for a moment. A backdrop's type set again is no change. Windows 11
/// only: on Windows 10 (before build 22000) an error, and the window keeps its ground.
pub fn material_under_page(window: &tauri::WebviewWindow, _page_drawn: bool) -> io::Result<()> {
    window_vibrancy::apply_mica(window, None).map_err(|e| io::Error::new(io::ErrorKind::Unsupported, e.to_string()))
}

/// Whether the system asks for less transparency. Windows' own switch ("Transparency effects") is the
/// page's `prefers-reduced-transparency` in WebView2, so nothing reads it here.
pub fn reduces_transparency() -> io::Result<bool> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "the page reads Windows' Transparency effects itself (prefers-reduced-transparency)",
    ))
}

/// The AppUserModelID this process set for itself, if any (Monolith sets none today; a
/// later version or a host could).
pub fn explicit_app_user_model_id() -> Option<String> {
    // SAFETY: on success the string belongs to us and is freed with CoTaskMemFree below.
    let raw = unsafe { GetCurrentProcessExplicitAppUserModelID() }.ok()?;
    // SAFETY: `raw` is a NUL-terminated wide string until freed below.
    let id = unsafe { raw.to_string() }.ok();
    // SAFETY: frees the buffer the call allocated, exactly once.
    unsafe { CoTaskMemFree(Some(raw.0.cast_const().cast())) };
    id.filter(|id| !id.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_entries_have_plain_names() {
        // Refused before Credential Manager is asked: no test reaches the real one.
        for bad in ["", "a b", "a/b", "*", "é"] {
            assert_eq!(keychain_read(bad).unwrap_err().kind(), io::ErrorKind::InvalidInput, "{bad}");
            assert!(keychain_write(bad, b"x").is_err() && keychain_delete(bad).is_err());
        }
        let name = String::from_utf16_lossy(&own_target("host:ab12").unwrap());
        assert_eq!(name, "Monolith Git sign-in/host:ab12\0");
    }

    #[test]
    fn protects_a_directory_and_recognizes_it() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("protected");
        std::fs::create_dir(&target).unwrap();
        assert!(!is_protected(&target).unwrap(), "a fresh temp folder inherits its parent's DACL");
        protect_dir(&target).unwrap();
        assert!(is_protected(&target).unwrap());
        // Children inherit the two entries and stay usable by the current user.
        std::fs::write(target.join("file.txt"), b"ok").unwrap();
        assert_eq!(std::fs::read(target.join("file.txt")).unwrap(), b"ok");
    }

    #[test]
    fn open_folder_refuses_files_and_missing_paths() {
        // Only the refusals are tested: a success would open an Explorer window.
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("tool.exe");
        std::fs::write(&file, b"MZ").unwrap();
        assert!(open_folder(&file).is_err());
        assert!(open_folder(&dir.path().join("missing")).is_err());
    }

    /// Reads only: no test writes the user's registry.
    #[test]
    fn a_startup_value_that_is_not_there_reads_as_none() {
        for key in [StartupKey::Run, StartupKey::Approved] {
            assert_eq!(registry_string(key, "Monolith test value that does not exist").unwrap(), None);
            assert_eq!(registry_binary(key, "Monolith test value that does not exist").unwrap(), None);
        }
    }

    /// Reads only, whatever this machine has.
    #[test]
    fn the_distribution_of_wsl_is_a_name() {
        assert!(wsl_distribution().unwrap().is_none_or(|name| !name.trim().is_empty()));
    }

    /// A registry hive of this test's own: a file nobody else sees (`RegLoadAppKeyW`), gone with it.
    struct TestHive(HKEY);

    impl TestHive {
        fn load(file: &Path) -> TestHive {
            use windows::Win32::System::Registry::{KEY_ALL_ACCESS, REG_PROCESS_APPKEY, RegLoadAppKeyW};
            let file = wide(file);
            let mut key = HKEY::default();
            // SAFETY: `file` is NUL-terminated; `key` receives a key that is closed in Drop.
            let status =
                unsafe { RegLoadAppKeyW(PCWSTR(file.as_ptr()), &mut key, KEY_ALL_ACCESS.0, REG_PROCESS_APPKEY, None) };
            registry_result(status).unwrap();
            TestHive(key)
        }
    }

    impl Drop for TestHive {
        fn drop(&mut self) {
            // SAFETY: the key was opened by `load` and is closed once (which unloads the hive).
            let _ = unsafe { windows::Win32::System::Registry::RegCloseKey(self.0) };
        }
    }

    #[test]
    fn startup_values_are_written_read_and_deleted() {
        use windows::Win32::System::Registry::{REG_BINARY, REG_DWORD, REG_EXPAND_SZ};
        let dir = tempfile::tempdir().unwrap();
        let hive = TestHive::load(&dir.path().join("hive.dat"));
        let values = StartupValues(hive.0);
        let (run, approved) = (StartupKey::Run, StartupKey::Approved);
        assert_eq!(values.string(run, "Monolith").unwrap(), None, "no key yet");
        values.delete(run, "Monolith").unwrap();
        let command = r#""C:\Users\Zoë 日本\Programs\Monolith\monolith.exe""#;
        values.set_string(run, "Monolith", command).unwrap();
        assert_eq!(values.string(run, "Monolith").unwrap().as_deref(), Some(command));
        assert_eq!(values.string(approved, "Monolith").unwrap(), None, "the other key is its own");
        // Written again, it is replaced.
        values.set_string(run, "Monolith", "x").unwrap();
        assert_eq!(values.string(run, "Monolith").unwrap().as_deref(), Some("x"));
        let mark = [3u8, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8];
        values.set(approved, "Monolith", REG_BINARY, &mark).unwrap();
        assert_eq!(values.binary(approved, "Monolith").unwrap().as_deref(), Some(mark.as_slice()));
        // Another type is not the value that is meant; an empty one is empty.
        assert_eq!(values.binary(run, "Monolith").unwrap(), None);
        assert_eq!(values.string(approved, "Monolith").unwrap(), None);
        values.set(run, "number", REG_DWORD, &[1, 0, 0, 0]).unwrap();
        assert_eq!(values.string(run, "number").unwrap(), None);
        values.set(approved, "empty", REG_BINARY, &[]).unwrap();
        assert_eq!(values.binary(approved, "empty").unwrap(), Some(vec![]));
        // Someone else's entry with variables in it reads expanded.
        let expand: Vec<u8> = "%SystemRoot%\\x.exe\0".encode_utf16().flat_map(u16::to_le_bytes).collect();
        values.set(run, "expand", REG_EXPAND_SZ, &expand).unwrap();
        let expanded = values.string(run, "expand").unwrap().unwrap();
        assert!(expanded.ends_with(r"\x.exe") && !expanded.contains('%'), "{expanded}");
        for (key, name) in [(run, "Monolith"), (approved, "Monolith")] {
            values.delete(key, name).unwrap();
            values.delete(key, name).unwrap();
        }
        assert_eq!(values.string(run, "Monolith").unwrap(), None);
        assert_eq!(values.binary(approved, "Monolith").unwrap(), None);
        // The user's own keys were never asked.
        assert_eq!(registry_string(run, "number").unwrap(), None);
    }

    #[test]
    fn a_window_that_is_gone_is_not_in_front() {
        assert!(!to_front(0).unwrap());
        assert!(!in_front(0).unwrap(), "whatever is in the foreground now");
    }

    /// The main window is where the user is, whatever part of it has the keyboard: the page (a child
    /// window), a page of the browser pane (a child of a child), a dialog it owns and what is in it.
    #[test]
    fn every_part_of_the_main_window_counts_as_it() {
        use windows::Win32::UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, WINDOW_EX_STYLE, WINDOW_STYLE, WS_CHILD, WS_POPUP,
        };
        let make = |style: WINDOW_STYLE, parent: Option<HWND>| {
            // SAFETY: a plain window of a system class, gone at the end of the test (its thread).
            unsafe {
                CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    w!("STATIC"),
                    w!("monolith test"),
                    style,
                    0,
                    0,
                    8,
                    8,
                    parent,
                    None,
                    None,
                    None,
                )
            }
            .unwrap()
        };
        let main = make(WS_POPUP, None);
        let page = make(WS_CHILD, Some(main));
        let pane = make(WS_CHILD, Some(page));
        let dialog = make(WS_POPUP, Some(main));
        let button = make(WS_CHILD, Some(dialog));
        let other = make(WS_POPUP, None);
        for (name, window) in
            [("itself", main), ("the page", page), ("the pane", pane), ("a dialog", dialog), ("in a dialog", button)]
        {
            assert!(is_part_of(window, main), "{name}");
            assert!(!is_part_of(window, other), "{name}, of another window");
        }
        assert!(!is_part_of(other, main), "another window");
        assert!(!is_part_of(HWND::default(), main), "nothing is in the foreground");
        assert!(!is_part_of(HWND::default(), HWND::default()));
        // Hidden (in the tray, or before it is shown) it is not in front, whatever Windows has there.
        assert!(!in_front(main.0 as isize).unwrap());
        for window in [main, other] {
            // SAFETY: made above, on this thread; their children and owned windows go with them.
            unsafe { DestroyWindow(window) }.unwrap();
        }
    }

    #[test]
    fn the_small_icon_size_is_known() {
        assert!((8..=256).contains(&small_icon_size().unwrap()));
    }

    #[test]
    fn finds_local_app_data() {
        let path = local_app_data().unwrap();
        assert!(path.is_absolute());
    }
}
