//! Win32 glue: the protected DACL of brief 9.4, the LocalAppData known folder, opening
//! an http(s) URL with the user's default handler, the native folder picker and save
//! dialog, opening a folder in Explorer, and the read-only registry and AppUserModelID lookups of the
//! WebView2 guard (webview_env.rs).

use std::ffi::{OsString, c_void};
use std::io;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::ptr::null_mut;

use windows::Win32::Foundation::{
    CloseHandle, ERROR_CANCELLED, ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, ERROR_SUCCESS, HANDLE, HLOCAL, HWND,
    LocalFree, RPC_E_CHANGED_MODE,
};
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
use windows::Win32::Storage::FileSystem::FILE_ALL_ACCESS;
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoCreateInstance, CoInitializeEx,
    CoTaskMemFree, CoUninitialize,
};
use windows::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_NOEXPAND, RRF_RT_ANY, RegGetValueW};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
use windows::Win32::UI::Shell::{
    FOLDERID_LocalAppData, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_OVERWRITEPROMPT, FOS_PATHMUSTEXIST,
    FOS_PICKFOLDERS, FileOpenDialog, FileSaveDialog, GetCurrentProcessExplicitAppUserModelID, IFileOpenDialog,
    IFileSaveDialog, KF_FLAG_DEFAULT, SEE_MASK_CLASSNAME, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW,
    SHGetKnownFolderPath, SIGDN_FILESYSPATH, ShellExecuteExW, ShellExecuteW,
};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::{HSTRING, PCWSTR, PWSTR, w};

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
/// everything below it, and turns inheritance from the parent off (brief 9.4).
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
    let target: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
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
/// swapped for a program after the check is never run (brief 9.2; docs/design/ui-v2.md
/// 2.3). Blocking: call it off the UI thread.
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

/// The AppUserModelID this process set for itself, if any (Dardanus sets none today; a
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

    #[test]
    fn finds_local_app_data() {
        let path = local_app_data().unwrap();
        assert!(path.is_absolute());
    }
}
