//! The Win32 calls the guard and the reads need (ide §5.2): open with full sharing and no
//! data access, the normalized final path of a handle, file information, re-opening the
//! same file object for reading, listing a folder from its handle, and a file's hard-link
//! names. Errors are plain `io::Error`s with the OS code; callers map them to codes and
//! never log them with a path.

use std::fs::File;
use std::io;
use std::os::windows::io::{FromRawHandle, OwnedHandle};

use windows::Win32::Foundation::{CloseHandle, ERROR_HANDLE_EOF, ERROR_MORE_DATA, ERROR_NO_MORE_FILES, HANDLE};
use windows::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, CreateFileW, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_READONLY,
    FILE_ATTRIBUTE_REPARSE_POINT, FILE_ATTRIBUTE_TAG_INFO, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
    FILE_FLAGS_AND_ATTRIBUTES, FILE_FULL_DIR_INFO, FILE_GENERIC_READ, FILE_LIST_DIRECTORY, FILE_NAME_NORMALIZED,
    FILE_READ_ATTRIBUTES, FILE_SHARE_DELETE, FILE_SHARE_MODE, FILE_SHARE_READ, FILE_SHARE_WRITE, FileAttributeTagInfo,
    FileFullDirectoryInfo, FileFullDirectoryRestartInfo, FindClose, FindFirstFileNameW, FindNextFileNameW,
    GETFINALPATHNAMEBYHANDLE_FLAGS, GetFileInformationByHandle, GetFileInformationByHandleEx,
    GetFinalPathNameByHandleW, OPEN_EXISTING, ReOpenFile, SYNCHRONIZE, VOLUME_NAME_DOS,
};
use windows::core::{PCWSTR, PWSTR};

/// `IO_REPARSE_TAG_MOUNT_POINT` (junctions and volume mount points).
pub const TAG_MOUNT_POINT: u32 = 0xA000_0003;
/// `IO_REPARSE_TAG_SYMLINK`.
pub const TAG_SYMLINK: u32 = 0xA000_000C;

/// Rust's Windows default, so Monolith never blocks Claude, git or the user (ide §5.2 step 3).
pub(crate) const SHARE_ALL: FILE_SHARE_MODE =
    FILE_SHARE_MODE(FILE_SHARE_READ.0 | FILE_SHARE_WRITE.0 | FILE_SHARE_DELETE.0);

/// An owned handle, closed on drop.
pub struct Handle(pub(crate) HANDLE);

// SAFETY: a file handle may be used and closed from any thread.
unsafe impl Send for Handle {}
// SAFETY: the calls made through `&Handle` (queries) are thread-safe for file handles.
unsafe impl Sync for Handle {}

impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: the handle is owned and closed exactly once.
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

pub(crate) fn wide(path: &str) -> Vec<u16> {
    path.encode_utf16().chain(std::iter::once(0)).collect()
}

pub(crate) fn os_error(e: windows::core::Error) -> io::Error {
    // HRESULT_FROM_WIN32 keeps the Win32 code in the low word.
    let code = e.code().0;
    if (code as u32) & 0xFFFF_0000 == 0x8007_0000 {
        io::Error::from_raw_os_error(code & 0xFFFF)
    } else {
        io::Error::other("system call failed")
    }
}

/// Opens `path` (a `\\?\` path) for its attributes only: no data access, every share mode,
/// folders included. Reparse points are followed unless `no_follow`.
pub fn open_meta(path: &str, no_follow: bool) -> io::Result<Handle> {
    let w = wide(path);
    let mut flags = FILE_FLAG_BACKUP_SEMANTICS.0;
    if no_follow {
        flags |= FILE_FLAG_OPEN_REPARSE_POINT.0;
    }
    // SAFETY: `w` is NUL-terminated and outlives the call; the handle is owned below.
    let h = unsafe {
        CreateFileW(
            PCWSTR(w.as_ptr()),
            FILE_READ_ATTRIBUTES.0 | SYNCHRONIZE.0,
            SHARE_ALL,
            None,
            OPEN_EXISTING,
            FILE_FLAGS_AND_ATTRIBUTES(flags),
            None,
        )
    }
    .map_err(os_error)?;
    Ok(Handle(h))
}

/// The handle's path, normalized (8.3 names expanded) with the drive letter, as `\\?\C:\…`
/// or `\\?\UNC\server\share\…`.
pub fn final_path(h: &Handle) -> io::Result<String> {
    let mut buf = vec![0u16; 512];
    loop {
        // SAFETY: the buffer is valid for its length.
        let n = unsafe {
            GetFinalPathNameByHandleW(
                h.0,
                &mut buf,
                GETFINALPATHNAMEBYHANDLE_FLAGS(FILE_NAME_NORMALIZED.0 | VOLUME_NAME_DOS.0),
            )
        } as usize;
        if n == 0 {
            return Err(io::Error::last_os_error());
        }
        if n < buf.len() {
            return String::from_utf16(&buf[..n]).map_err(|_| io::Error::other("the path is not valid UTF-16"));
        }
        if n > 40_000 {
            return Err(io::Error::other("the path is too long"));
        }
        buf.resize(n + 1, 0);
    }
}

/// What `GetFileInformationByHandle` says about a file.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Info {
    pub attributes: u32,
    pub size: u64,
    /// Last write in 100 ns units since 1601 (FILETIME).
    pub write_time: u64,
    pub links: u32,
    pub volume: u32,
    pub index: u64,
}

impl Info {
    pub fn is_dir(&self) -> bool {
        self.attributes & FILE_ATTRIBUTE_DIRECTORY.0 != 0
    }
    pub fn is_hidden(&self) -> bool {
        self.attributes & FILE_ATTRIBUTE_HIDDEN.0 != 0
    }
    pub fn is_read_only(&self) -> bool {
        self.attributes & FILE_ATTRIBUTE_READONLY.0 != 0
    }
}

pub fn info(h: &Handle) -> io::Result<Info> {
    let mut i = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: `i` is a valid out pointer for the call.
    unsafe { GetFileInformationByHandle(h.0, &mut i) }.map_err(os_error)?;
    Ok(Info {
        attributes: i.dwFileAttributes,
        size: (u64::from(i.nFileSizeHigh) << 32) | u64::from(i.nFileSizeLow),
        write_time: (u64::from(i.ftLastWriteTime.dwHighDateTime) << 32) | u64::from(i.ftLastWriteTime.dwLowDateTime),
        links: i.nNumberOfLinks,
        volume: i.dwVolumeSerialNumber,
        index: (u64::from(i.nFileIndexHigh) << 32) | u64::from(i.nFileIndexLow),
    })
}

/// The reparse tag of the object the handle names (opened without following), or `None`
/// when it is not a reparse point.
pub fn reparse_tag(h: &Handle) -> io::Result<Option<u32>> {
    let mut t = FILE_ATTRIBUTE_TAG_INFO::default();
    // SAFETY: `t` is valid for its size.
    unsafe {
        GetFileInformationByHandleEx(
            h.0,
            FileAttributeTagInfo,
            (&raw mut t).cast(),
            u32::try_from(size_of::<FILE_ATTRIBUTE_TAG_INFO>()).unwrap_or(8),
        )
    }
    .map_err(os_error)?;
    Ok((t.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0).then_some(t.ReparseTag))
}

/// `FSCTL_GET_REPARSE_POINT` (FILE_ANY_ACCESS).
const FSCTL_GET_REPARSE_POINT: u32 = 0x0009_00A8;
/// `SYMLINK_FLAG_RELATIVE`.
const SYMLINK_FLAG_RELATIVE: u32 = 1;

/// Where a link points: its tag, its substitute name as stored (`\??\C:\…`, `\??\UNC\…`,
/// or a relative path) and whether it is relative.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LinkTarget {
    pub tag: u32,
    pub substitute: String,
    pub relative: bool,
}

/// The target of a symbolic link or mount point (a handle opened without following), or
/// `None` for anything else, reparse points of other kinds included.
pub fn link_target(h: &Handle) -> io::Result<Option<LinkTarget>> {
    use windows::Win32::System::IO::DeviceIoControl;
    let Some(tag) = reparse_tag(h)? else { return Ok(None) };
    if tag != TAG_SYMLINK && tag != TAG_MOUNT_POINT {
        return Ok(None);
    }
    // MAXIMUM_REPARSE_DATA_BUFFER_SIZE is 16 KiB.
    let mut buf = vec![0u32; 4096];
    let mut got = 0u32;
    // SAFETY: the output buffer is valid for its size; no input buffer.
    unsafe {
        DeviceIoControl(
            h.0,
            FSCTL_GET_REPARSE_POINT,
            None,
            0,
            Some(buf.as_mut_ptr().cast()),
            u32::try_from(buf.len() * 4).unwrap_or(16 * 1024),
            Some(&mut got),
            None,
        )
    }
    .map_err(os_error)?;
    let bytes: &[u8] =
        // SAFETY: `got` bytes of the u32 buffer were written; reading them as bytes is valid.
        unsafe { std::slice::from_raw_parts(buf.as_ptr().cast::<u8>(), (got as usize).min(buf.len() * 4)) };
    let u16_at = |o: usize| bytes.get(o..o + 2).map(|b| u16::from_le_bytes([b[0], b[1]]));
    let u32_at = |o: usize| bytes.get(o..o + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    let bad = || io::Error::other("malformed reparse data");
    if u32_at(0) != Some(tag) {
        return Err(bad());
    }
    // REPARSE_DATA_BUFFER: an 8-byte header, then SubstituteNameOffset, SubstituteNameLength,
    // PrintNameOffset, PrintNameLength (and Flags for symbolic links), then the path buffer.
    let (sub_off, sub_len) = (u16_at(8).ok_or_else(bad)? as usize, u16_at(10).ok_or_else(bad)? as usize);
    let (path_start, relative) =
        if tag == TAG_SYMLINK { (20, u32_at(16).ok_or_else(bad)? & SYMLINK_FLAG_RELATIVE != 0) } else { (16, false) };
    let raw = bytes.get(path_start + sub_off..path_start + sub_off + sub_len).ok_or_else(bad)?;
    let units: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    let substitute = String::from_utf16(&units).map_err(|_| bad())?;
    Ok(Some(LinkTarget { tag, substitute, relative }))
}

/// The same file object, re-opened for reading its data, so nothing is opened by path
/// again between the checks and the read (ide §5.2 step 9). Files only: `ReOpenFile`
/// refuses folders ([`open_dir`]).
pub fn reopen_read(h: &Handle) -> io::Result<File> {
    // SAFETY: `h` is a valid open handle; the new handle is owned below.
    let new =
        unsafe { ReOpenFile(h.0, FILE_GENERIC_READ.0, SHARE_ALL, FILE_FLAGS_AND_ATTRIBUTES(0)) }.map_err(os_error)?;
    // SAFETY: `new` is a fresh handle that nothing else owns.
    Ok(File::from(unsafe { OwnedHandle::from_raw_handle(new.0) }))
}

/// A checked folder, opened again by its final path for listing, without following a
/// link; refused unless it is the same folder (volume and file index) as `checked`.
pub fn open_dir(checked: &Handle, final_path: &str) -> io::Result<File> {
    let want = info(checked)?;
    let w = wide(final_path);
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
    let h = Handle(h);
    let got = info(&h)?;
    if !got.is_dir() || (got.volume, got.index) != (want.volume, want.index) {
        return Err(io::Error::from_raw_os_error(5));
    }
    let raw = h.0;
    std::mem::forget(h);
    // SAFETY: the handle is owned and handed over exactly once (`forget` above).
    Ok(File::from(unsafe { OwnedHandle::from_raw_handle(raw.0) }))
}

/// A folder a walk found in a checked folder's listing (W4-05), opened for listing by its
/// path without following it: refused (access denied) when it is a symbolic link, a mount
/// point or another name surrogate after all (swapped for one since the listing) or no
/// longer a folder. Other reparse points (cloud placeholders) are ordinary folders here.
pub fn open_dir_nofollow(path: &str) -> io::Result<File> {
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
    let h = Handle(h);
    // IsReparseTagNameSurrogate: symbolic links, mount points and the like.
    if !info(&h)?.is_dir() || reparse_tag(&h)?.is_some_and(|t| t & 0x2000_0000 != 0) {
        return Err(io::Error::from_raw_os_error(5));
    }
    let raw = h.0;
    std::mem::forget(h);
    // SAFETY: the handle is owned and handed over exactly once (`forget` above).
    Ok(File::from(unsafe { OwnedHandle::from_raw_handle(raw.0) }))
}

/// One folder entry as the file system lists it.
#[derive(Clone, Debug)]
pub struct RawEntry {
    pub name: String,
    pub attributes: u32,
    pub size: u64,
    pub write_time: u64,
    /// The reparse tag when the entry is a reparse point.
    pub reparse_tag: Option<u32>,
}

impl RawEntry {
    pub fn is_dir(&self) -> bool {
        self.attributes & FILE_ATTRIBUTE_DIRECTORY.0 != 0
    }
    pub fn is_hidden(&self) -> bool {
        self.attributes & FILE_ATTRIBUTE_HIDDEN.0 != 0
    }
}

/// Lists the folder a handle from [`reopen_read`] (`dir`) names, up to `cap` entries
/// (`.` and `..` left out). Returns whether entries were left out.
pub fn list_dir(dir: &File, cap: usize) -> io::Result<(Vec<RawEntry>, bool)> {
    use std::os::windows::io::AsRawHandle;
    let h = HANDLE(dir.as_raw_handle());
    // 64 KiB of FILE_FULL_DIR_INFO records per call; u64 alignment for the structs.
    let mut buf = vec![0u64; 8 * 1024];
    let bytes = u32::try_from(buf.len() * 8).unwrap_or(u32::MAX);
    let mut out = Vec::new();
    let mut class = FileFullDirectoryRestartInfo;
    loop {
        // SAFETY: the buffer is valid and aligned for the records the call writes.
        let r = unsafe { GetFileInformationByHandleEx(h, class, buf.as_mut_ptr().cast(), bytes) };
        class = FileFullDirectoryInfo;
        if let Err(e) = r {
            let code = e.code();
            if code == ERROR_NO_MORE_FILES.to_hresult() || code == ERROR_HANDLE_EOF.to_hresult() {
                return Ok((out, false));
            }
            return Err(os_error(e));
        }
        let base = buf.as_ptr().cast::<u8>();
        let mut offset = 0usize;
        loop {
            // SAFETY: the call wrote a chain of FILE_FULL_DIR_INFO records into the buffer;
            // `offset` follows NextEntryOffset, which stays inside it.
            let rec = unsafe { &*base.add(offset).cast::<FILE_FULL_DIR_INFO>() };
            let len = rec.FileNameLength as usize / 2;
            // SAFETY: the record's name has FileNameLength bytes inside the buffer.
            let name16 = unsafe { std::slice::from_raw_parts(rec.FileName.as_ptr(), len) };
            let name = String::from_utf16_lossy(name16);
            if name != "." && name != ".." {
                if out.len() >= cap {
                    return Ok((out, true));
                }
                let reparse = rec.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0;
                out.push(RawEntry {
                    name,
                    attributes: rec.FileAttributes,
                    size: u64::try_from(rec.EndOfFile).unwrap_or(0),
                    write_time: u64::try_from(rec.LastWriteTime).unwrap_or(0),
                    // For reparse points the EA size field holds the tag (MS-FSCC 2.4.17).
                    reparse_tag: reparse.then_some(rec.EaSize),
                });
            }
            if rec.NextEntryOffset == 0 {
                break;
            }
            offset += rec.NextEntryOffset as usize;
        }
    }
}

/// The volume root `path` lies on (`\\?\C:` or, for a volume mounted in a folder, that
/// folder), verbatim and without the trailing separator.
pub(crate) fn volume_root(path: &str) -> io::Result<String> {
    use windows::Win32::Storage::FileSystem::GetVolumePathNameW;
    let w = wide(path);
    let mut buf = vec![0u16; 1024];
    // SAFETY: `w` is NUL-terminated; the buffer is valid for its length.
    unsafe { GetVolumePathNameW(PCWSTR(w.as_ptr()), &mut buf) }.map_err(os_error)?;
    let end = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
    let root = String::from_utf16(&buf[..end]).map_err(|_| io::Error::other("the path is not valid UTF-16"))?;
    let root = root.trim_end_matches('\\');
    let root = if root.starts_with(r"\\?\") { root.to_string() } else { format!(r"\\?\{root}") };
    let c = crate::paths::comps(&root);
    if !crate::paths::is_drive(&c) {
        return Err(io::Error::other("not a drive path"));
    }
    Ok(root)
}

/// Whether a drive letter names a local volume: not a mapped share, a WebDAV drive or a
/// `subst` of a share (checked through `subst` chains). Read only.
pub fn drive_is_local(letter: char) -> bool {
    use windows::Win32::Storage::FileSystem::{GetDriveTypeW, QueryDosDeviceW};
    const DRIVE_REMOTE: u32 = 4;
    const DRIVE_NO_ROOT_DIR: u32 = 1;
    let mut letter = letter.to_ascii_uppercase();
    for _ in 0..4 {
        if !letter.is_ascii_uppercase() {
            return false;
        }
        let root = wide(&format!(r"{letter}:\"));
        // SAFETY: a NUL-terminated string.
        let kind = unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) };
        if kind == DRIVE_REMOTE || kind == DRIVE_NO_ROOT_DIR {
            return false;
        }
        let name = wide(&format!("{letter}:"));
        let mut buf = vec![0u16; 2048];
        // SAFETY: a NUL-terminated name; the buffer is valid for its length.
        let n = unsafe { QueryDosDeviceW(PCWSTR(name.as_ptr()), Some(&mut buf)) } as usize;
        if n == 0 {
            return false;
        }
        let end = buf[..n].iter().position(|c| *c == 0).unwrap_or(n);
        let target = String::from_utf16_lossy(&buf[..end]).to_ascii_lowercase();
        if target.contains("redirector") || target.contains(r"\mup") || target.contains(r"\unc\") {
            return false;
        }
        // `subst X: C:\dir` reads `\??\C:\dir`: check the drive it names.
        match target.strip_prefix(r"\??\") {
            Some(rest) if rest.as_bytes().get(1) == Some(&b':') => {
                letter = char::from(rest.as_bytes()[0]).to_ascii_uppercase()
            }
            Some(_) => return false,
            None => return true,
        }
    }
    false
}

/// Every name of a file with hard links, as verbatim paths (FindFirstFileNameW returns
/// them relative to the volume root of `final_path`).
pub fn link_names(final_path: &str) -> io::Result<Vec<String>> {
    let drive = volume_root(final_path)?;
    let w = wide(final_path);
    let mut out = Vec::new();
    let mut buf = vec![0u16; 1024];
    let mut len = u32::try_from(buf.len()).unwrap_or(1024);
    // SAFETY: `w` is NUL-terminated; `buf` is valid for `len` characters.
    let mut first = unsafe { FindFirstFileNameW(PCWSTR(w.as_ptr()), 0, &mut len, PWSTR(buf.as_mut_ptr())) };
    if let Err(e) = &first
        && e.code() == ERROR_MORE_DATA.to_hresult()
    {
        buf.resize(len as usize + 1, 0);
        len = u32::try_from(buf.len()).unwrap_or(u32::MAX);
        // SAFETY: as above, with the larger buffer.
        first = unsafe { FindFirstFileNameW(PCWSTR(w.as_ptr()), 0, &mut len, PWSTR(buf.as_mut_ptr())) };
    }
    let find = first.map_err(os_error)?;
    let push = |out: &mut Vec<String>, buf: &[u16], len: u32| {
        let n = (len as usize).min(buf.len());
        let end = buf[..n].iter().position(|c| *c == 0).unwrap_or(n);
        out.push(format!("{drive}{}", String::from_utf16_lossy(&buf[..end])));
    };
    push(&mut out, &buf, len);
    let result = loop {
        if out.len() > 4096 {
            break Err(io::Error::other("too many links"));
        }
        len = u32::try_from(buf.len()).unwrap_or(u32::MAX);
        // SAFETY: `find` is a valid find handle; `buf` is valid for `len` characters.
        match unsafe { FindNextFileNameW(find, &mut len, PWSTR(buf.as_mut_ptr())) } {
            Ok(()) => push(&mut out, &buf, len),
            Err(e) if e.code() == ERROR_HANDLE_EOF.to_hresult() => break Ok(()),
            Err(e) if e.code() == ERROR_MORE_DATA.to_hresult() => {
                buf.resize(len as usize + 1, 0);
            }
            Err(e) => break Err(os_error(e)),
        }
    };
    // SAFETY: closes the find handle exactly once.
    unsafe {
        let _ = FindClose(find);
    }
    result.map(|()| out)
}

/// The user's locale as a country-code hint for the encoding guess ("ru-RU" → "ru").
pub fn locale_tld() -> Option<Vec<u8>> {
    use windows::Win32::Globalization::GetUserDefaultLocaleName;
    let mut buf = [0u16; 85];
    // SAFETY: the buffer is valid for its length.
    let n = unsafe { GetUserDefaultLocaleName(&mut buf) };
    let n = usize::try_from(n).ok().filter(|n| *n > 1)?;
    let name = String::from_utf16_lossy(&buf[..n - 1]);
    let region = name.rsplit('-').next()?;
    (region.len() == 2 && region.chars().all(|c| c.is_ascii_alphabetic()))
        .then(|| region.to_ascii_lowercase().into_bytes())
}
