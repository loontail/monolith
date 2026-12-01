//! The Win32 calls of the write path: chain folders held without delete sharing,
//! new files, `ReplaceFileW`, moves without replacing, folders (made, and removed when empty),
//! attributes, the folder
//! scan's listing handle and the Recycle Bin (`IFileOperation`). `unix_write.rs` offers the
//! same interface. Errors are plain `io::Error`s with the OS code; callers map them to codes
//! and never log them with a path.

use std::fs::File;
use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};

use windows::Win32::Foundation::HANDLE;
use windows::Win32::Storage::FileSystem::{
    CREATE_NEW, CreateDirectoryW, CreateFileW, DELETE, DeleteFileW, FILE_ATTRIBUTE_NORMAL, FILE_ATTRIBUTE_READONLY,
    FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_FLAGS_AND_ATTRIBUTES, FILE_GENERIC_READ,
    FILE_GENERIC_WRITE, FILE_LIST_DIRECTORY, FILE_READ_ATTRIBUTES, FILE_SHARE_MODE, FILE_SHARE_READ, FILE_SHARE_WRITE,
    FILE_TRAVERSE, MOVE_FILE_FLAGS, MOVEFILE_WRITE_THROUGH, MoveFileExW, OPEN_EXISTING,
    REPLACEFILE_IGNORE_MERGE_ERRORS, RemoveDirectoryW, ReplaceFileW, SYNCHRONIZE, SetFileAttributesW,
};
use windows::core::PCWSTR;

use crate::win::{self, Handle, Info, SHARE_ALL, os_error, wide};

/// Share modes of a held chain folder: read and write, never delete, so the folder cannot
/// be renamed, deleted or swapped for a link while a write holds it.
const SHARE_HOLD: FILE_SHARE_MODE = FILE_SHARE_MODE(FILE_SHARE_READ.0 | FILE_SHARE_WRITE.0);

/// Opens one folder of a write's chain without following it, held without delete sharing (see
/// [`SHARE_HOLD`]). It asks for `FILE_TRAVERSE`: the share modes of a handle that asks for
/// attributes alone count for nothing.
pub fn open_hold(path: &str) -> io::Result<Handle> {
    let w = wide(path);
    // SAFETY: `w` is NUL-terminated and outlives the call; the handle is owned below.
    let h = unsafe {
        CreateFileW(
            PCWSTR(w.as_ptr()),
            FILE_TRAVERSE.0 | FILE_READ_ATTRIBUTES.0 | SYNCHRONIZE.0,
            SHARE_HOLD,
            None,
            OPEN_EXISTING,
            FILE_FLAGS_AND_ATTRIBUTES(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0),
            None,
        )
    }
    .map_err(os_error)?;
    Ok(Handle(h))
}

/// Creates a new file (it must not exist) for writing, with every share mode, so a later
/// `ReplaceFileW` or `MoveFileExW` may rename it while the handle stays open.
pub fn create_new(path: &str) -> io::Result<File> {
    let w = wide(path);
    // SAFETY: `w` is NUL-terminated and outlives the call; the handle is owned below.
    let h = unsafe {
        CreateFileW(
            PCWSTR(w.as_ptr()),
            FILE_GENERIC_READ.0 | FILE_GENERIC_WRITE.0 | DELETE.0,
            SHARE_ALL,
            None,
            CREATE_NEW,
            FILE_ATTRIBUTE_NORMAL,
            None,
        )
    }
    .map_err(os_error)?;
    // SAFETY: `h` is a fresh handle that nothing else owns.
    Ok(File::from(unsafe { OwnedHandle::from_raw_handle(h.0) }))
}

/// `GetFileInformationByHandle` for an open file.
pub fn file_info(f: &File) -> io::Result<Info> {
    // The handle stays owned by `f`: the wrapper is never dropped.
    let h = std::mem::ManuallyDrop::new(Handle(HANDLE(f.as_raw_handle())));
    win::info(&h)
}

/// `ReplaceFileW`: `replacement` takes `target`'s place and keeps its ACL, attributes,
/// creation time and streams.
pub fn replace_file(target: &str, replacement: &str) -> io::Result<()> {
    let (t, r) = (wide(target), wide(replacement));
    // SAFETY: both strings are NUL-terminated and outlive the call.
    unsafe {
        ReplaceFileW(
            PCWSTR(t.as_ptr()),
            PCWSTR(r.as_ptr()),
            PCWSTR::null(),
            REPLACEFILE_IGNORE_MERGE_ERRORS,
            None,
            None,
        )
    }
    .map_err(os_error)
}

/// `MoveFileExW` without replacing (and without copying across volumes).
pub fn move_new(from: &str, to: &str, write_through: bool) -> io::Result<()> {
    let (f, t) = (wide(from), wide(to));
    let flags = if write_through { MOVEFILE_WRITE_THROUGH } else { MOVE_FILE_FLAGS(0) };
    // SAFETY: both strings are NUL-terminated and outlive the call.
    unsafe { MoveFileExW(PCWSTR(f.as_ptr()), PCWSTR(t.as_ptr()), flags) }.map_err(os_error)
}

pub fn create_dir(path: &str) -> io::Result<()> {
    let w = wide(path);
    // SAFETY: a NUL-terminated string.
    unsafe { CreateDirectoryW(PCWSTR(w.as_ptr()), None) }.map_err(os_error)
}

/// Removes an empty folder (one that holds anything stays: `ERROR_DIR_NOT_EMPTY`).
pub fn remove_dir(path: &str) -> io::Result<()> {
    let w = wide(path);
    // SAFETY: a NUL-terminated string.
    unsafe { RemoveDirectoryW(PCWSTR(w.as_ptr())) }.map_err(os_error)
}

pub fn delete_file(path: &str) -> io::Result<()> {
    let w = wide(path);
    // SAFETY: a NUL-terminated string.
    unsafe { DeleteFileW(PCWSTR(w.as_ptr())) }.map_err(os_error)
}

/// Clears the read-only attribute (the user agreed to overwrite the file).
pub fn clear_read_only(path: &str, info: &Info) -> io::Result<()> {
    let rest = info.attributes & !FILE_ATTRIBUTE_READONLY.0;
    let attrs = if rest == 0 { FILE_ATTRIBUTE_NORMAL.0 } else { rest };
    let w = wide(path);
    // SAFETY: a NUL-terminated string.
    unsafe { SetFileAttributesW(PCWSTR(w.as_ptr()), FILE_FLAGS_AND_ATTRIBUTES(attrs)) }.map_err(os_error)
}

/// Opens a folder for listing without following it (the folder scan before a move or a
/// trash: nothing is read but names).
pub fn open_list(path: &str) -> io::Result<File> {
    let w = wide(path);
    // SAFETY: `w` is NUL-terminated and outlives the call; the handle is owned below.
    let h = unsafe {
        CreateFileW(
            PCWSTR(w.as_ptr()),
            FILE_LIST_DIRECTORY.0 | FILE_READ_ATTRIBUTES.0 | SYNCHRONIZE.0,
            SHARE_ALL,
            None,
            OPEN_EXISTING,
            FILE_FLAGS_AND_ATTRIBUTES(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0),
            None,
        )
    }
    .map_err(os_error)?;
    // SAFETY: `h` is a fresh handle that nothing else owns.
    Ok(File::from(unsafe { OwnedHandle::from_raw_handle(h.0) }))
}

/// The volume `path` (verbatim) lies on has a Recycle Bin: `SHQueryRecycleBinW` answers for
/// its root.
pub fn recycle_bin_available(path: &str) -> bool {
    use windows::Win32::UI::Shell::{SHQUERYRBINFO, SHQueryRecycleBinW};
    let Ok(root) = win::volume_root(path) else { return false };
    let display = crate::paths::display(&root);
    let w = wide(&format!("{}\\", display.trim_end_matches('\\')));
    let mut info =
        SHQUERYRBINFO { cbSize: u32::try_from(size_of::<SHQUERYRBINFO>()).unwrap_or(0), ..Default::default() };
    // SAFETY: a NUL-terminated string and a valid out structure with its size set.
    unsafe { SHQueryRecycleBinW(PCWSTR(w.as_ptr()), &mut info) }.is_ok()
}

/// COM for the calling thread (apartment-threaded), balanced on drop.
struct Com(bool);

impl Com {
    fn enter() -> io::Result<Com> {
        use windows::Win32::Foundation::RPC_E_CHANGED_MODE;
        use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx};
        // SAFETY: balanced in Drop on the same thread (the guard is not Send).
        let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) };
        if hr.is_err() && hr != RPC_E_CHANGED_MODE {
            return Err(io::Error::other("COM did not start"));
        }
        Ok(Com(hr.is_ok()))
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            // SAFETY: balances the successful CoInitializeEx above.
            unsafe { windows::Win32::System::Com::CoUninitialize() };
        }
    }
}

/// Moves `paths` (display paths, `C:\…`, as the shell parses them) to the Recycle Bin in
/// one shell operation, so Undo in Explorer brings them back together. The shell warns
/// before it would delete anything for good (`FOF_WANTNUKEWARNING`); nothing else asks.
pub fn recycle(paths: &[String], owner: isize) -> io::Result<()> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
    use windows::Win32::UI::Shell::{
        FILEOPERATION_FLAGS, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING,
        FOFX_EARLYFAILURE, FOFX_RECYCLEONDELETE, FileOperation, IFileOperation, IShellItem,
        SHCreateItemFromParsingName,
    };
    let _com = Com::enter()?;
    // SAFETY: COM is initialized on this thread; the interface is released on drop.
    let op: IFileOperation =
        unsafe { CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER) }.map_err(os_error)?;
    let flags = FOF_ALLOWUNDO.0
        | FOF_NOCONFIRMATION.0
        | FOF_NOERRORUI.0
        | FOF_SILENT.0
        | FOF_WANTNUKEWARNING.0
        | FOFX_RECYCLEONDELETE.0
        | FOFX_EARLYFAILURE.0;
    // SAFETY: plain calls on a live interface.
    unsafe { op.SetOperationFlags(FILEOPERATION_FLAGS(flags)) }.map_err(os_error)?;
    if owner != 0 {
        // SAFETY: the window handle is the app's own window.
        unsafe { op.SetOwnerWindow(HWND(owner as *mut core::ffi::c_void)) }.map_err(os_error)?;
    }
    for path in paths {
        let w = wide(path);
        // SAFETY: a NUL-terminated string; the item is released on drop.
        let item: IShellItem = unsafe { SHCreateItemFromParsingName(PCWSTR(w.as_ptr()), None) }.map_err(os_error)?;
        // SAFETY: a live item; no progress sink.
        unsafe { op.DeleteItem(&item, None) }.map_err(os_error)?;
    }
    // SAFETY: plain calls on a live interface.
    unsafe { op.PerformOperations() }.map_err(os_error)?;
    // SAFETY: as above.
    if unsafe { op.GetAnyOperationsAborted() }.map_err(os_error)?.as_bool() {
        return Err(io::Error::other("the operation was cancelled"));
    }
    Ok(())
}
