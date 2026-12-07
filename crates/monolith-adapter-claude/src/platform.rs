//! OS helpers: the protected folders of Monolith's data, a file opened as itself (no link
//! followed, one name only, or with which file it is and its count of names), where an open file
//! really is and the free space of a volume; on Windows also the `CREATE_UNICODE_ENVIRONMENT`
//! block and argument quoting.
//!
//! Protected folder, Windows (the dev scripts apply it too: scripts/lib/windows.mjs
//! ensureProtectedDacl): exactly two allow entries, the current user's SID and SYSTEM, each
//! with full control, inherited by subfolders and files, and the DACL protected (no
//! inheritance from the parent). Files created below such a folder inherit both entries.
//!
//! Protected folder, elsewhere: owned by the current user with mode `0700` (nobody else may
//! list, enter or create anything in it), so whatever is created below it, whatever its own
//! mode, is reachable by its owner only. A SID or a DACL does not exist there: those calls
//! return [`io::ErrorKind::Unsupported`].

use std::io;
use std::path::Path;

/// SYSTEM's SID.
pub const SYSTEM_SID: &str = "S-1-5-18";
/// FILE_ALL_ACCESS.
pub const FULL_CONTROL: u32 = 0x001F_01FF;
const OBJECT_INHERIT: u8 = 0x1;
const CONTAINER_INHERIT: u8 = 0x2;
const INHERIT_ONLY: u8 = 0x8;
const INHERITED: u8 = 0x10;

/// One entry of a DACL as read back from the file system.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DaclEntry {
    /// String SID, e.g. "S-1-5-18"; empty for entry types this reader does not decode.
    pub sid: String,
    pub allow: bool,
    pub mask: u32,
    pub flags: u8,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DaclInfo {
    /// SE_DACL_PROTECTED: no entries are inherited from the parent.
    pub protected: bool,
    /// `None` for a NULL DACL (everyone has full access).
    pub entries: Option<Vec<DaclEntry>>,
}

impl DaclInfo {
    /// True when this is exactly the protected DACL for `user_sid`.
    pub fn is_protected_for(&self, user_sid: &str) -> bool {
        let Some(entries) = &self.entries else {
            return false;
        };
        if !self.protected || entries.len() != 2 {
            return false;
        }
        let mut sids: Vec<&str> = Vec::new();
        for e in entries {
            let inherit = OBJECT_INHERIT | CONTAINER_INHERIT;
            let ok = e.allow
                && e.mask & FULL_CONTROL == FULL_CONTROL
                && e.flags & inherit == inherit
                && e.flags & (INHERIT_ONLY | INHERITED) == 0
                && (e.sid.eq_ignore_ascii_case(user_sid) || e.sid == SYSTEM_SID);
            if !ok {
                return false;
            }
            sids.push(&e.sid);
        }
        sids.sort_unstable();
        sids.dedup();
        sids.len() == 2
    }
}

/// Creates `path` (and parents) and gives it the protected DACL unless it already has it.
pub fn protect_directory(path: &Path) -> io::Result<()> {
    std::fs::create_dir_all(path)?;
    imp::protect_directory(path)
}

/// Reads the DACL of `path` back.
pub fn read_dacl(path: &Path) -> io::Result<DaclInfo> {
    imp::read_dacl(path)
}

/// True when `path` is protected for the current user: exactly the protected DACL on Windows,
/// owned by the current user with mode `0700` elsewhere.
pub fn is_protected_directory(path: &Path) -> io::Result<bool> {
    imp::is_protected_directory(path)
}

/// The current process token's user SID as a string (Windows only).
pub fn current_user_sid() -> io::Result<String> {
    imp::current_user_sid()
}

/// What [`open_plain_file`] found at a name.
#[derive(Debug)]
pub enum OpenedFile {
    /// A regular file with one name: what it holds is its own. Opened for reading, sharing read,
    /// write and delete (a writer is not held up).
    Plain { file: std::fs::File, len: u64 },
    /// A link or another reparse point at the name.
    Link,
    /// A folder or a device.
    NotFile,
    /// A file with more than one name (a hard link): its bytes are another file's too.
    HardLinked,
}

/// Opens the file at `path` for reading as it is: a link at the name is opened as the link and
/// never followed (`FILE_FLAG_OPEN_REPARSE_POINT` on Windows, `O_NOFOLLOW` elsewhere), and what
/// the open handle says decides (so nothing can swap the name between a look and the read). A
/// regular file with more than one name counts as a link: a hard link has no reparse attribute
/// and no link mode, yet its bytes may be a credential file's.
pub fn open_plain_file(path: &Path) -> io::Result<OpenedFile> {
    Ok(match open_file_as_itself(path)? {
        OpenedAsItself::File { file, len, names: 1, .. } => OpenedFile::Plain { file, len },
        OpenedAsItself::File { .. } => OpenedFile::HardLinked,
        OpenedAsItself::Link => OpenedFile::Link,
        OpenedAsItself::NotFile => OpenedFile::NotFile,
    })
}

/// Which file a handle reached: the same for every name of one file, another for any other file
/// (the volume's serial number and the file's index on Windows, the device and inode elsewhere).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, serde::Serialize, serde::Deserialize)]
pub struct FileId {
    pub volume: u64,
    pub index: u64,
}

/// What [`open_file_as_itself`] found at a name.
#[derive(Debug)]
pub enum OpenedAsItself {
    /// A regular file, opened for reading as [`OpenedFile::Plain`] is, whatever its count of
    /// names: the caller decides what another name means.
    File { file: std::fs::File, len: u64, id: FileId, names: u64 },
    /// A link or another reparse point at the name.
    Link,
    /// A folder or a device.
    NotFile,
}

/// [`open_plain_file`] without its one-name rule: the file at `path` opened as it is, with which
/// file it is and how many names it has, all as the open handle says.
pub fn open_file_as_itself(path: &Path) -> io::Result<OpenedAsItself> {
    imp::open_file_as_itself(path)
}

/// The bytes this user may still write to the volume that holds `dir` (quotas count).
pub fn available_space(dir: &Path) -> io::Result<u64> {
    imp::available_space(dir)
}

/// Where an open file really is: the full path of what the handle reached, links and folder
/// junctions resolved (the form [`std::fs::canonicalize`] gives). A name checked before the
/// open may have been swapped since; this cannot.
pub fn final_path(file: &std::fs::File) -> io::Result<std::path::PathBuf> {
    imp::final_path(file)
}

/// Quotes one argument the way the OS's own command line reads it back: CommandLineToArgvW / the
/// MSVC runtime on Windows, a POSIX shell's single quotes elsewhere (programs there get their
/// arguments as a list, so this is for display only).
#[cfg(windows)]
pub fn quote_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '"']) {
        return arg.to_string();
    }
    let mut out = String::from("\"");
    let mut backslashes = 0;
    for ch in arg.chars() {
        match ch {
            '\\' => backslashes += 1,
            '"' => {
                out.push_str(&"\\".repeat(backslashes * 2 + 1));
                out.push('"');
                backslashes = 0;
            }
            _ => {
                out.push_str(&"\\".repeat(backslashes));
                backslashes = 0;
                out.push(ch);
            }
        }
    }
    out.push_str(&"\\".repeat(backslashes * 2));
    out.push('"');
    out
}

/// Single quotes unless every character is one a shell leaves alone; a quote inside becomes
/// `'\''`.
#[cfg(not(windows))]
pub fn quote_arg(arg: &str) -> String {
    let plain =
        |c: char| c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '_' | '-' | ',' | ':' | '=' | '@' | '+' | '%');
    if !arg.is_empty() && arg.chars().all(plain) {
        return arg.to_string();
    }
    format!("'{}'", arg.replace('\'', r"'\''"))
}

/// A command line from a program and its arguments (for display, e.g. "Continue elsewhere").
pub fn command_line(program: &Path, args: &[String]) -> String {
    let mut parts = vec![quote_arg(&program.to_string_lossy())];
    parts.extend(args.iter().map(|a| quote_arg(a)));
    parts.join(" ")
}

/// Builds a CREATE_UNICODE_ENVIRONMENT block: entries sorted case-insensitively, each
/// `NAME=VALUE\0`, terminated by an extra `\0`.
pub fn environment_block(env: &[(String, String)]) -> Result<Vec<u16>, String> {
    let mut entries: Vec<&(String, String)> = env.iter().collect();
    entries.sort_by_key(|(k, _)| k.to_uppercase());
    let mut block = Vec::new();
    for (k, v) in entries {
        if k.is_empty() || k.contains('=') || k.contains('\0') || v.contains('\0') {
            return Err(format!("invalid environment entry {k:?}"));
        }
        block.extend(k.encode_utf16());
        block.push(u16::from(b'='));
        block.extend(v.encode_utf16());
        block.push(0);
    }
    if block.is_empty() {
        block.push(0);
    }
    block.push(0);
    Ok(block)
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::io;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, HANDLE, HLOCAL, LocalFree};
    use windows::Win32::Security::Authorization::{
        ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, GetNamedSecurityInfoW,
        SDDL_REVISION_1, SE_FILE_OBJECT, SetNamedSecurityInfoW,
    };
    use windows::Win32::Security::{
        ACCESS_ALLOWED_ACE, ACE_HEADER, ACL, ACL_SIZE_INFORMATION, AclSizeInformation, DACL_SECURITY_INFORMATION,
        GetAce, GetAclInformation, GetSecurityDescriptorControl, GetSecurityDescriptorDacl, GetTokenInformation,
        PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, SE_DACL_PROTECTED, TOKEN_QUERY, TOKEN_USER,
        TokenUser,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    use windows::core::{BOOL, PCWSTR, PWSTR};

    use super::{DaclEntry, DaclInfo, FileId, OpenedAsItself};

    const ACCESS_ALLOWED_ACE_TYPE: u8 = 0;
    const ACCESS_DENIED_ACE_TYPE: u8 = 1;

    fn wide(path: &Path) -> Vec<u16> {
        path.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
    }

    fn os_err(e: windows::core::Error) -> io::Error {
        io::Error::other(e.to_string())
    }

    /// Frees a LocalAlloc'd pointer on drop.
    struct Local(*mut c_void);

    impl Drop for Local {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: the pointer came from an API documented to allocate with LocalAlloc.
                unsafe {
                    let _ = LocalFree(Some(HLOCAL(self.0)));
                }
            }
        }
    }

    fn sid_to_string(sid: PSID) -> io::Result<String> {
        let mut text = PWSTR::null();
        // SAFETY: `sid` points to a valid SID; `text` receives a LocalAlloc'd string.
        unsafe { ConvertSidToStringSidW(sid, &mut text) }.map_err(os_err)?;
        let _free = Local(text.0.cast());
        // SAFETY: `text` is a NUL-terminated UTF-16 string from the API.
        unsafe { text.to_string() }.map_err(|e| io::Error::other(e.to_string()))
    }

    pub fn current_user_sid() -> io::Result<String> {
        let mut token = HANDLE::default();
        // SAFETY: the pseudo handle needs no closing; `token` is closed below.
        unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) }.map_err(os_err)?;
        let result = (|| {
            let mut len = 0u32;
            // SAFETY: a size query with no buffer; the call fails with ERROR_INSUFFICIENT_BUFFER.
            let _ = unsafe { GetTokenInformation(token, TokenUser, None, 0, &mut len) };
            if len == 0 {
                return Err(io::Error::other("GetTokenInformation returned no size"));
            }
            // u64 storage keeps the TOKEN_USER pointer-aligned.
            let mut buf = vec![0u64; (len as usize).div_ceil(8)];
            // SAFETY: `buf` holds at least `len` bytes.
            unsafe { GetTokenInformation(token, TokenUser, Some(buf.as_mut_ptr().cast()), len, &mut len) }
                .map_err(os_err)?;
            // SAFETY: the buffer now starts with a TOKEN_USER whose SID points into it.
            let user = unsafe { &*(buf.as_ptr().cast::<TOKEN_USER>()) };
            sid_to_string(user.User.Sid)
        })();
        // SAFETY: `token` is a valid handle opened above.
        unsafe {
            let _ = CloseHandle(token);
        }
        result
    }

    pub fn read_dacl(path: &Path) -> io::Result<DaclInfo> {
        let name = wide(path);
        let mut dacl: *mut ACL = std::ptr::null_mut();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        // SAFETY: `name` is NUL-terminated; `sd` receives a LocalAlloc'd descriptor that
        // owns `dacl`.
        let err = unsafe {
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
        };
        if err != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(err.0 as i32));
        }
        let _free = Local(sd.0);
        let mut control = 0u16;
        let mut revision = 0u32;
        // SAFETY: `sd` is the valid descriptor returned above.
        unsafe { GetSecurityDescriptorControl(sd, &mut control, &mut revision) }.map_err(os_err)?;
        let protected = control & SE_DACL_PROTECTED.0 != 0;
        if dacl.is_null() {
            return Ok(DaclInfo { protected, entries: None });
        }
        let mut size = ACL_SIZE_INFORMATION::default();
        // SAFETY: `dacl` is valid while `sd` lives; `size` has the requested layout.
        unsafe {
            GetAclInformation(
                dacl,
                (&mut size as *mut ACL_SIZE_INFORMATION).cast(),
                std::mem::size_of::<ACL_SIZE_INFORMATION>() as u32,
                AclSizeInformation,
            )
        }
        .map_err(os_err)?;
        let mut entries = Vec::with_capacity(size.AceCount as usize);
        for i in 0..size.AceCount {
            let mut ace: *mut c_void = std::ptr::null_mut();
            // SAFETY: `i` is below the ACE count of a valid ACL.
            unsafe { GetAce(dacl, i, &mut ace) }.map_err(os_err)?;
            // SAFETY: every ACE starts with an ACE_HEADER.
            let header = unsafe { *(ace.cast::<ACE_HEADER>()) };
            if header.AceType == ACCESS_ALLOWED_ACE_TYPE || header.AceType == ACCESS_DENIED_ACE_TYPE {
                // SAFETY: allowed and denied ACEs share the ACCESS_ALLOWED_ACE layout, with
                // the SID starting at `SidStart`.
                let body = unsafe { &*(ace.cast::<ACCESS_ALLOWED_ACE>()) };
                let sid = PSID((&body.SidStart as *const u32).cast_mut().cast());
                entries.push(DaclEntry {
                    sid: sid_to_string(sid)?,
                    allow: header.AceType == ACCESS_ALLOWED_ACE_TYPE,
                    mask: body.Mask,
                    flags: header.AceFlags,
                });
            } else {
                entries.push(DaclEntry { sid: String::new(), allow: false, mask: 0, flags: header.AceFlags });
            }
        }
        Ok(DaclInfo { protected, entries: Some(entries) })
    }

    pub fn is_protected_directory(path: &Path) -> io::Result<bool> {
        let user = current_user_sid()?;
        Ok(read_dacl(path)?.is_protected_for(&user))
    }

    pub fn protect_directory(path: &Path) -> io::Result<()> {
        let user = current_user_sid()?;
        if read_dacl(path)?.is_protected_for(&user) {
            return Ok(());
        }
        let sddl: Vec<u16> =
            format!("D:P(A;OICI;FA;;;{user})(A;OICI;FA;;;SY)").encode_utf16().chain(std::iter::once(0)).collect();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        // SAFETY: `sddl` is NUL-terminated; `sd` receives a LocalAlloc'd descriptor.
        unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(PCWSTR(sddl.as_ptr()), SDDL_REVISION_1, &mut sd, None)
        }
        .map_err(os_err)?;
        let _free = Local(sd.0);
        let mut present = BOOL(0);
        let mut defaulted = BOOL(0);
        let mut dacl: *mut ACL = std::ptr::null_mut();
        // SAFETY: `sd` is valid; `dacl` points into it.
        unsafe { GetSecurityDescriptorDacl(sd, &mut present, &mut dacl, &mut defaulted) }.map_err(os_err)?;
        if !present.as_bool() || dacl.is_null() {
            return Err(io::Error::other("the generated security descriptor has no DACL"));
        }
        let name = wide(path);
        // SAFETY: `name` is NUL-terminated and `dacl` is valid while `sd` lives.
        let err = unsafe {
            SetNamedSecurityInfoW(
                PCWSTR(name.as_ptr()),
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
                None,
                None,
                Some(dacl.cast_const()),
                None,
            )
        };
        if err != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(err.0 as i32));
        }
        if !read_dacl(path)?.is_protected_for(&user) {
            return Err(io::Error::other(format!("could not apply the protected DACL to {}", path.display())));
        }
        Ok(())
    }

    pub fn open_file_as_itself(path: &Path) -> io::Result<OpenedAsItself> {
        use std::os::windows::fs::OpenOptionsExt;
        use std::os::windows::io::AsRawHandle;

        use windows::Win32::Storage::FileSystem::{
            BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
            FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, GetFileInformationByHandle,
        };

        // The link itself, never its target; a folder opens too, so it is told apart.
        let file = std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0 | FILE_FLAG_BACKUP_SEMANTICS.0)
            .open(path)?;
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: the handle is open for the call and `info` is a valid out pointer.
        unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }.map_err(os_err)?;
        if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
            return Ok(OpenedAsItself::Link);
        }
        if info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY.0 != 0 {
            return Ok(OpenedAsItself::NotFile);
        }
        let len = (u64::from(info.nFileSizeHigh) << 32) | u64::from(info.nFileSizeLow);
        // NTFS's index carries a sequence number too: a file made later under a freed index is
        // another one.
        let id = FileId {
            volume: u64::from(info.dwVolumeSerialNumber),
            index: (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow),
        };
        Ok(OpenedAsItself::File { file, len, id, names: u64::from(info.nNumberOfLinks) })
    }

    pub fn available_space(dir: &Path) -> io::Result<u64> {
        use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

        let name = wide(dir);
        let mut free = 0u64;
        // SAFETY: `name` is NUL-terminated and `free` is a valid out pointer for the call.
        unsafe { GetDiskFreeSpaceExW(PCWSTR(name.as_ptr()), Some(&mut free), None, None) }.map_err(os_err)?;
        Ok(free)
    }

    pub fn final_path(file: &std::fs::File) -> io::Result<std::path::PathBuf> {
        use std::os::windows::ffi::OsStringExt;
        use std::os::windows::io::AsRawHandle;

        use windows::Win32::Storage::FileSystem::{
            FILE_NAME_NORMALIZED, GETFINALPATHNAMEBYHANDLE_FLAGS, GetFinalPathNameByHandleW, VOLUME_NAME_DOS,
        };

        // A drive-letter path, normalized: what `canonicalize` gives.
        let flags = GETFINALPATHNAMEBYHANDLE_FLAGS(FILE_NAME_NORMALIZED.0 | VOLUME_NAME_DOS.0);

        let mut buf = vec![0u16; 512];
        loop {
            // SAFETY: the handle is open for the call and `buf` is a writable buffer of its length.
            let n = unsafe { GetFinalPathNameByHandleW(HANDLE(file.as_raw_handle()), &mut buf, flags) };
            let n = usize::try_from(n).unwrap_or(usize::MAX);
            if n == 0 {
                return Err(io::Error::last_os_error());
            }
            if n < buf.len() {
                buf.truncate(n);
                return Ok(std::ffi::OsString::from_wide(&buf).into());
            }
            // Too small: `n` is the size it needs, its terminating NUL included.
            if n > 1 << 16 {
                return Err(io::Error::other("the final path is too long"));
            }
            buf = vec![0u16; n];
        }
    }
}

#[cfg(unix)]
mod imp {
    use std::io;
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
    use std::path::Path;

    use super::{DaclInfo, FileId, OpenedAsItself};

    /// The mode of a protected folder: read, write and search for its owner, nothing for anyone
    /// else.
    pub const PROTECTED_MODE: u32 = 0o700;

    fn no_dacl() -> io::Error {
        io::Error::new(io::ErrorKind::Unsupported, "SIDs and DACLs are Windows only; folders here are owner-only")
    }

    fn effective_uid() -> u32 {
        // SAFETY: geteuid has no preconditions and cannot fail.
        unsafe { libc::geteuid() }
    }

    pub fn current_user_sid() -> io::Result<String> {
        Err(no_dacl())
    }

    pub fn read_dacl(_: &Path) -> io::Result<DaclInfo> {
        Err(no_dacl())
    }

    /// The folder itself (a link at the name is not followed): a folder of the current user
    /// with exactly [`PROTECTED_MODE`].
    pub fn is_protected_directory(path: &Path) -> io::Result<bool> {
        let meta = std::fs::symlink_metadata(path)?;
        Ok(meta.is_dir() && meta.uid() == effective_uid() && meta.mode() & 0o7777 == PROTECTED_MODE)
    }

    /// Sets [`PROTECTED_MODE`] on the current user's own folder. A link, a file or a folder of
    /// another user at the name is refused, never changed.
    pub fn protect_directory(path: &Path) -> io::Result<()> {
        let meta = std::fs::symlink_metadata(path)?;
        if !meta.is_dir() {
            return Err(io::Error::other(format!("{} is not a folder (a link is not followed)", path.display())));
        }
        if meta.uid() != effective_uid() {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                format!("{} belongs to another user", path.display()),
            ));
        }
        if meta.mode() & 0o7777 != PROTECTED_MODE {
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(PROTECTED_MODE))?;
        }
        if !is_protected_directory(path)? {
            return Err(io::Error::other(format!("could not make {} owner-only", path.display())));
        }
        Ok(())
    }

    /// `O_NOFOLLOW`: a symbolic link at the name fails the open (`ELOOP`) instead of being
    /// followed. `O_NONBLOCK` keeps a FIFO at the name from holding the open up; it changes
    /// nothing for a regular file. Then the open descriptor decides.
    pub fn open_file_as_itself(path: &Path) -> io::Result<OpenedAsItself> {
        let opened =
            std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK).open(path);
        let file = match opened {
            Ok(file) => file,
            Err(e) if e.raw_os_error() == Some(libc::ELOOP) => return Ok(OpenedAsItself::Link),
            Err(e) => return Err(e),
        };
        let meta = file.metadata()?;
        if !meta.file_type().is_file() {
            return Ok(OpenedAsItself::NotFile);
        }
        let id = FileId { volume: meta.dev(), index: meta.ino() };
        Ok(OpenedAsItself::File { len: meta.len(), id, names: meta.nlink(), file })
    }

    // `fsblkcnt_t` and `c_ulong` are 32 bits wide on some systems and 64 on others: the
    // conversions widen where needed and are no-ops elsewhere.
    #[allow(clippy::useless_conversion)]
    pub fn available_space(dir: &Path) -> io::Result<u64> {
        let name = std::ffi::CString::new(dir.as_os_str().as_encoded_bytes())
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "a path with a NUL byte"))?;
        // SAFETY: an all-zero `statvfs` is a valid value of the plain C struct.
        let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
        // SAFETY: `name` is NUL-terminated and `stat` is a valid out pointer for the call.
        if unsafe { libc::statvfs(name.as_ptr(), &mut stat) } != 0 {
            return Err(io::Error::last_os_error());
        }
        // The blocks an unprivileged user may still take, in fragments (the unit of f_bavail).
        Ok(u64::from(stat.f_bavail).saturating_mul(u64::from(stat.f_frsize)))
    }

    /// The kernel's own name of the descriptor (`F_GETPATH`), links resolved.
    #[cfg(target_os = "macos")]
    pub fn final_path(file: &std::fs::File) -> io::Result<std::path::PathBuf> {
        use std::os::unix::ffi::OsStringExt;
        use std::os::unix::io::AsRawFd;

        let mut buf = vec![0u8; libc::PATH_MAX as usize];
        // SAFETY: the descriptor is open for the call, and F_GETPATH writes at most MAXPATHLEN
        // (= PATH_MAX) bytes, its terminating NUL included, into `buf`.
        let rc = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, buf.as_mut_ptr()) };
        if rc == -1 {
            return Err(io::Error::last_os_error());
        }
        let len = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
        buf.truncate(len);
        Ok(std::ffi::OsString::from_vec(buf).into())
    }

    /// The kernel's own name of the descriptor.
    #[cfg(target_os = "linux")]
    pub fn final_path(file: &std::fs::File) -> io::Result<std::path::PathBuf> {
        use std::os::unix::io::AsRawFd;

        std::fs::read_link(format!("/proc/self/fd/{}", file.as_raw_fd()))
    }

    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    pub fn final_path(_: &std::fs::File) -> io::Result<std::path::PathBuf> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "the path of an open file is not known on this system"))
    }
}

#[cfg(not(any(windows, unix)))]
mod imp {
    use std::io;
    use std::path::Path;

    use super::{DaclInfo, OpenedAsItself};

    fn unsupported() -> io::Error {
        io::Error::new(io::ErrorKind::Unsupported, "not supported on this system")
    }

    pub fn current_user_sid() -> io::Result<String> {
        Err(unsupported())
    }
    pub fn read_dacl(_: &Path) -> io::Result<DaclInfo> {
        Err(unsupported())
    }
    pub fn is_protected_directory(_: &Path) -> io::Result<bool> {
        Err(unsupported())
    }
    pub fn protect_directory(_: &Path) -> io::Result<()> {
        Err(unsupported())
    }
    pub fn open_file_as_itself(_: &Path) -> io::Result<OpenedAsItself> {
        Err(unsupported())
    }
    pub fn available_space(_: &Path) -> io::Result<u64> {
        Err(unsupported())
    }
    pub fn final_path(_: &std::fs::File) -> io::Result<std::path::PathBuf> {
        Err(unsupported())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn environment_block_is_sorted_and_terminated() {
        let block = environment_block(&[("b".into(), "2".into()), ("A".into(), "1".into())]).unwrap();
        assert_eq!(String::from_utf16(&block).unwrap(), "A=1\0b=2\0\0");
        assert!(environment_block(&[("x=y".into(), "1".into())]).is_err());
        assert_eq!(environment_block(&[]).unwrap(), vec![0, 0]);
    }

    #[cfg(windows)]
    #[test]
    fn quoting_follows_argv_rules() {
        assert_eq!(quote_arg("plain"), "plain");
        assert_eq!(quote_arg("a b"), "\"a b\"");
        assert_eq!(quote_arg("x\"y"), "\"x\\\"y\"");
        assert_eq!(quote_arg("c:\\dir\\"), "c:\\dir\\");
        assert_eq!(quote_arg("c:\\my dir\\"), "\"c:\\my dir\\\\\"");
        assert_eq!(quote_arg(""), "\"\"");
        assert_eq!(
            command_line(Path::new(r"C:\Program Files\x\claude.exe"), &["--resume".into(), "abc".into()]),
            r#""C:\Program Files\x\claude.exe" --resume abc"#
        );
    }

    #[cfg(not(windows))]
    #[test]
    fn quoting_follows_shell_rules() {
        assert_eq!(quote_arg("plain-1.0/x_y"), "plain-1.0/x_y");
        assert_eq!(quote_arg("a b"), "'a b'");
        assert_eq!(quote_arg("it's"), r"'it'\''s'");
        assert_eq!(quote_arg("$HOME"), "'$HOME'");
        assert_eq!(quote_arg(""), "''");
        assert_eq!(
            command_line(Path::new("/Users/u/My Tools/claude"), &["--resume".into(), "abc".into()]),
            "'/Users/u/My Tools/claude' --resume abc"
        );
    }

    #[cfg(unix)]
    #[test]
    fn protect_directory_makes_the_folder_owner_only() {
        use std::os::unix::fs::PermissionsExt;

        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("profiles");
        protect_directory(&dir).unwrap();
        assert!(is_protected_directory(&dir).unwrap());
        let mode = std::fs::metadata(&dir).unwrap().permissions().mode();
        assert_eq!(mode & 0o7777, 0o700);
        // Idempotent, and a widened folder is narrowed again.
        protect_directory(&dir).unwrap();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(!is_protected_directory(&dir).unwrap());
        protect_directory(&dir).unwrap();
        assert!(is_protected_directory(&dir).unwrap());
        // A link at the name is neither followed nor changed.
        let link = tmp.path().join("linked");
        std::os::unix::fs::symlink(&dir, &link).unwrap();
        assert!(!is_protected_directory(&link).unwrap());
        assert!(protect_directory(&link).is_err());
        // A file at the name is refused.
        let file = tmp.path().join("file");
        std::fs::write(&file, "x").unwrap();
        assert!(protect_directory(&file).is_err());
        // There is no SID or DACL here.
        assert_eq!(current_user_sid().unwrap_err().kind(), io::ErrorKind::Unsupported);
        assert_eq!(read_dacl(&dir).unwrap_err().kind(), io::ErrorKind::Unsupported);
    }

    #[cfg(unix)]
    #[test]
    fn a_plain_file_is_opened_and_links_fifos_and_hard_links_are_not() {
        use std::io::Read;

        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("plain.txt");
        std::fs::write(&file, "hello").unwrap();
        match open_plain_file(&file).unwrap() {
            OpenedFile::Plain { mut file, len } => {
                assert_eq!(len, 5);
                let mut text = String::new();
                file.read_to_string(&mut text).unwrap();
                assert_eq!(text, "hello");
            }
            other => panic!("{other:?}"),
        }
        let link = tmp.path().join("link.txt");
        std::os::unix::fs::symlink(&file, &link).unwrap();
        assert!(matches!(open_plain_file(&link).unwrap(), OpenedFile::Link));
        assert!(matches!(open_plain_file(tmp.path()).unwrap(), OpenedFile::NotFile));
        let fifo = tmp.path().join("fifo");
        let name = std::ffi::CString::new(fifo.as_os_str().as_encoded_bytes()).unwrap();
        // SAFETY: `name` is a NUL-terminated path that lives across the call.
        assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
        assert!(matches!(open_plain_file(&fifo).unwrap(), OpenedFile::NotFile), "a FIFO never holds the open");
        let second = tmp.path().join("second.txt");
        std::fs::hard_link(&file, &second).unwrap();
        assert!(matches!(open_plain_file(&file).unwrap(), OpenedFile::HardLinked));
        assert!(open_plain_file(&tmp.path().join("missing")).is_err());
    }

    #[test]
    fn every_name_of_a_file_tells_the_same_file_and_its_count_of_names() {
        let tmp = tempfile::tempdir().unwrap();
        let first = tmp.path().join("first.txt");
        std::fs::write(&first, "hello").unwrap();
        let other = tmp.path().join("other.txt");
        std::fs::write(&other, "hello").unwrap();
        let second = tmp.path().join("second.txt");
        std::fs::hard_link(&first, &second).unwrap();
        let opened = |path: &Path| match open_file_as_itself(path).unwrap() {
            OpenedAsItself::File { len, id, names, .. } => (len, id, names),
            other => panic!("{other:?}"),
        };
        let (len, id, names) = opened(&first);
        assert_eq!((len, names), (5, 2));
        assert_eq!(opened(&second), (5, id, 2), "one file under two names");
        assert_ne!(opened(&other).1, id, "the same bytes are another file");
        assert_eq!(opened(&other).2, 1);
        assert!(matches!(open_plain_file(&first).unwrap(), OpenedFile::HardLinked));
        assert!(matches!(open_plain_file(&other).unwrap(), OpenedFile::Plain { len: 5, .. }));
        assert!(matches!(open_file_as_itself(tmp.path()).unwrap(), OpenedAsItself::NotFile));
        assert!(available_space(tmp.path()).unwrap() > 0);
        assert!(available_space(&tmp.path().join("missing")).is_err());
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn the_final_path_resolves_links_on_the_way() {
        let tmp = tempfile::tempdir().unwrap();
        let real = tmp.path().join("real");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::write(real.join("f.txt"), "x").unwrap();
        let via = tmp.path().join("via");
        std::os::unix::fs::symlink(&real, &via).unwrap();
        let OpenedFile::Plain { file, .. } = open_plain_file(&via.join("f.txt")).unwrap() else { panic!() };
        assert_eq!(final_path(&file).unwrap(), std::fs::canonicalize(real.join("f.txt")).unwrap());
    }

    #[test]
    fn protected_dacl_rule() {
        let entry = |sid: &str, flags: u8| DaclEntry { sid: sid.into(), allow: true, mask: FULL_CONTROL, flags };
        let good = DaclInfo { protected: true, entries: Some(vec![entry("S-1-5-21-1", 3), entry(SYSTEM_SID, 3)]) };
        assert!(good.is_protected_for("S-1-5-21-1"));
        assert!(!good.is_protected_for("S-1-5-21-2"));
        let mut unprotected = good.clone();
        unprotected.protected = false;
        assert!(!unprotected.is_protected_for("S-1-5-21-1"));
        let inherited =
            DaclInfo { protected: true, entries: Some(vec![entry("S-1-5-21-1", 0x13), entry(SYSTEM_SID, 3)]) };
        assert!(!inherited.is_protected_for("S-1-5-21-1"));
        let extra = DaclInfo {
            protected: true,
            entries: Some(vec![entry("S-1-5-21-1", 3), entry(SYSTEM_SID, 3), entry("S-1-5-32-544", 3)]),
        };
        assert!(!extra.is_protected_for("S-1-5-21-1"));
        assert!(!DaclInfo { protected: true, entries: None }.is_protected_for("S-1-5-21-1"));
    }

    #[cfg(windows)]
    #[test]
    fn protect_directory_applies_and_reads_back_the_dacl() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("profiles");
        protect_directory(&dir).unwrap();
        let user = current_user_sid().unwrap();
        assert!(user.starts_with("S-1-5-"));
        let info = read_dacl(&dir).unwrap();
        assert!(info.protected);
        let entries = info.entries.clone().unwrap();
        assert_eq!(entries.len(), 2);
        assert!(entries.iter().any(|e| e.sid == user));
        assert!(entries.iter().any(|e| e.sid == SYSTEM_SID));
        assert!(is_protected_directory(&dir).unwrap());
        // Idempotent.
        protect_directory(&dir).unwrap();
        // A child folder inherits both entries (marked inherited, so not "protected" itself).
        let child = dir.join("child");
        std::fs::create_dir(&child).unwrap();
        let child_info = read_dacl(&child).unwrap();
        let child_entries = child_info.entries.unwrap();
        assert!(child_entries.iter().any(|e| e.sid == user && e.flags & INHERITED != 0));
        assert!(!child_entries.iter().any(|e| e.sid != user && e.sid != SYSTEM_SID));
        // The temp folder itself is not protected.
        assert!(!is_protected_directory(tmp.path()).unwrap());
    }
}
