//! Windows helpers: the protected DACL of Monolith's data folders (brief §9.4), the
//! `CREATE_UNICODE_ENVIRONMENT` block and argument quoting (ported from
//! spikes/pty-probe/src/conpty.rs), and a file opened as itself (no link followed, one name only).
//!
//! The DACL rule (ported from scripts/lib/MonolithDev.psm1 Initialize-ProtectedDirectory):
//! exactly two allow entries, the current user's SID and SYSTEM, each with full control,
//! inherited by subfolders and files, and the DACL protected (no inheritance from the
//! parent). Files created below such a folder inherit both entries.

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
    /// True when this is exactly the protected DACL for `user_sid` (brief §9.4).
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

/// True when `path` carries exactly the protected DACL for the current user.
pub fn is_protected_directory(path: &Path) -> io::Result<bool> {
    let user = current_user_sid()?;
    Ok(read_dacl(path)?.is_protected_for(&user))
}

/// The current process token's user SID as a string.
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
/// never followed, and what the open handle says decides (so nothing can swap the name between a
/// look and the read). A regular file with more than one name counts as a link: a hard link has
/// no reparse attribute, yet its bytes may be a credential file's.
pub fn open_plain_file(path: &Path) -> io::Result<OpenedFile> {
    imp::open_plain_file(path)
}

/// Where an open file really is: the full path of what the handle reached, links and folder
/// junctions resolved (the form [`std::fs::canonicalize`] gives). A name checked before the
/// open may have been swapped since; this cannot.
pub fn final_path(file: &std::fs::File) -> io::Result<std::path::PathBuf> {
    imp::final_path(file)
}

/// Quotes one argument for CommandLineToArgvW / the MSVC runtime.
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

    use super::{DaclEntry, DaclInfo, OpenedFile};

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

    pub fn open_plain_file(path: &Path) -> io::Result<OpenedFile> {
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
            return Ok(OpenedFile::Link);
        }
        if info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY.0 != 0 {
            return Ok(OpenedFile::NotFile);
        }
        if info.nNumberOfLinks != 1 {
            return Ok(OpenedFile::HardLinked);
        }
        let len = (u64::from(info.nFileSizeHigh) << 32) | u64::from(info.nFileSizeLow);
        Ok(OpenedFile::Plain { file, len })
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

#[cfg(not(windows))]
mod imp {
    use std::io;
    use std::path::Path;

    use super::{DaclInfo, OpenedFile};

    fn unsupported() -> io::Error {
        io::Error::new(io::ErrorKind::Unsupported, "Windows only")
    }

    pub fn current_user_sid() -> io::Result<String> {
        Err(unsupported())
    }
    pub fn read_dacl(_: &Path) -> io::Result<DaclInfo> {
        Err(unsupported())
    }
    pub fn protect_directory(_: &Path) -> io::Result<()> {
        Err(unsupported())
    }

    /// A look at the name, then the open, then the same file by device and inode (a name swapped
    /// for a link between the two is refused as a link).
    #[cfg(unix)]
    pub fn open_plain_file(path: &Path) -> io::Result<OpenedFile> {
        use std::os::unix::fs::MetadataExt;

        let named = std::fs::symlink_metadata(path)?;
        if named.file_type().is_symlink() {
            return Ok(OpenedFile::Link);
        }
        if !named.is_file() {
            return Ok(OpenedFile::NotFile);
        }
        let file = std::fs::File::open(path)?;
        let opened = file.metadata()?;
        if opened.dev() != named.dev() || opened.ino() != named.ino() {
            return Ok(OpenedFile::Link);
        }
        if opened.nlink() != 1 {
            return Ok(OpenedFile::HardLinked);
        }
        Ok(OpenedFile::Plain { len: opened.len(), file })
    }

    #[cfg(not(unix))]
    pub fn open_plain_file(_: &Path) -> io::Result<OpenedFile> {
        Err(unsupported())
    }

    /// The kernel's own name of the descriptor.
    #[cfg(target_os = "linux")]
    pub fn final_path(file: &std::fs::File) -> io::Result<std::path::PathBuf> {
        use std::os::unix::io::AsRawFd;

        std::fs::read_link(format!("/proc/self/fd/{}", file.as_raw_fd()))
    }

    #[cfg(not(target_os = "linux"))]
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
