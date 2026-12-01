//! What the app hands to the system's shell, only on the user's click: **Show in Explorer**, which
//! opens a file's folder with the file selected (`SHOpenFolderAndSelectItems`), and the save
//! dialog of an unsaved new file. Monolith opens files itself: it hands none to another editor or
//! app.
//!
//! A path comes from the workspace guard (inside the chat's roots, not protected) or from the
//! app's own records; the webview never names one.

#[cfg(windows)]
pub mod platform {
    use std::ffi::OsString;
    use std::io;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::path::{Path, PathBuf};

    use windows::Win32::Foundation::{ERROR_CANCELLED, HWND, RPC_E_CHANGED_MODE};
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoCreateInstance, CoInitializeEx,
        CoTaskMemFree, CoUninitialize,
    };
    use windows::Win32::UI::Shell::{
        FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_OVERWRITEPROMPT, FOS_PATHMUSTEXIST, FileSaveDialog, IFileSaveDialog,
        ILCreateFromPathW, ILFree, IShellItem, SHCreateItemFromParsingName, SHOpenFolderAndSelectItems,
        SIGDN_FILESYSPATH,
    };
    use windows::core::{HSTRING, PCWSTR};

    struct Com(bool);

    impl Com {
        fn enter() -> io::Result<Com> {
            // SAFETY: balanced in Drop on the same thread (the guard is not Send).
            let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
            if hr.is_err() && hr != RPC_E_CHANGED_MODE {
                return Err(io::Error::other(format!("CoInitializeEx failed: {hr:?}")));
            }
            Ok(Com(hr.is_ok()))
        }
    }

    impl Drop for Com {
        fn drop(&mut self) {
            if self.0 {
                // SAFETY: balances the successful CoInitializeEx above.
                unsafe { CoUninitialize() };
            }
        }
    }

    fn wide(p: &Path) -> Vec<u16> {
        p.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
    }

    /// Opens Explorer on the item's folder with the item selected. Blocking: call it off the UI
    /// thread.
    pub fn show_in_explorer(path: &Path) -> io::Result<()> {
        let _com = Com::enter()?;
        let w = wide(path);
        // SAFETY: a NUL-terminated path; the returned list is freed below.
        let pidl = unsafe { ILCreateFromPathW(PCWSTR(w.as_ptr())) };
        if pidl.is_null() {
            return Err(io::Error::other("the shell cannot name this item"));
        }
        // SAFETY: `pidl` is a valid absolute item id list.
        let r = unsafe { SHOpenFolderAndSelectItems(pidl, None, 0) };
        // SAFETY: frees the list ILCreateFromPathW allocated, exactly once.
        unsafe { ILFree(Some(pidl)) };
        r.map_err(|e| io::Error::other(e.message()))
    }

    /// The system's save dialog, modal to `owner`, opened in `folder` with `name` suggested;
    /// it asks before it names a file that exists. Only file-system places are offered.
    /// Blocking with its own message loop: call it on a blocking-pool thread.
    pub fn save_file(owner: isize, folder: &Path, name: &str) -> io::Result<Option<PathBuf>> {
        let _com = Com::enter()?;
        // SAFETY: COM is initialized on this thread for the guard's lifetime; every
        // interface is released before it.
        unsafe {
            let dialog: IFileSaveDialog = CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER)?;
            let options = dialog.GetOptions()?;
            dialog.SetOptions(
                options | FOS_OVERWRITEPROMPT | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR | FOS_PATHMUSTEXIST,
            )?;
            // A folder that cannot be named leaves the dialog where Windows would open it.
            if let Ok(start) = SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from(folder.as_os_str()), None)
            {
                dialog.SetFolder(&start)?;
            }
            if !name.is_empty() {
                dialog.SetFileName(&HSTRING::from(name))?;
            }
            let owner = (owner != 0).then_some(HWND(owner as *mut std::ffi::c_void));
            if let Err(e) = dialog.Show(owner) {
                return if e.code() == ERROR_CANCELLED.to_hresult() { Ok(None) } else { Err(e.into()) };
            }
            let item = dialog.GetResult()?;
            let raw = item.GetDisplayName(SIGDN_FILESYSPATH)?;
            let path = PathBuf::from(OsString::from_wide(raw.as_wide()));
            CoTaskMemFree(Some(raw.0.cast_const().cast()));
            Ok(Some(path))
        }
    }
}

/// macOS: Finder selects the item (NSWorkspace), and the save panel is the system's
/// (platform/macos.rs runs both).
#[cfg(target_os = "macos")]
pub mod platform {
    pub use crate::platform::{reveal as show_in_explorer, save_file_in as save_file};
}

#[cfg(not(any(windows, target_os = "macos")))]
pub mod platform {
    use std::io;
    use std::path::{Path, PathBuf};

    fn unsupported() -> io::Error {
        io::Error::new(io::ErrorKind::Unsupported, "not ported to this platform yet")
    }
    pub fn show_in_explorer(_path: &Path) -> io::Result<()> {
        Err(unsupported())
    }
    pub fn save_file(_owner: isize, _folder: &Path, _name: &str) -> io::Result<Option<PathBuf>> {
        Err(unsupported())
    }
}

#[cfg(all(test, not(any(windows, target_os = "macos"))))]
mod tests {
    use std::path::Path;

    use super::platform;

    #[test]
    fn what_is_not_ported_says_so() {
        let unsupported = |r: std::io::Result<()>| r.map_err(|e| e.kind());
        assert_eq!(unsupported(platform::show_in_explorer(Path::new("/x"))), Err(std::io::ErrorKind::Unsupported));
        assert_eq!(
            platform::save_file(0, Path::new("/x"), "a").map_err(|e| e.kind()),
            Err(std::io::ErrorKind::Unsupported)
        );
    }
}
