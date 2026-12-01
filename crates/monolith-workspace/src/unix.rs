//! The Unix calls the guard and the reads need, behind the same interface as `win.rs`: open a
//! path without following a link on any component (`O_NOFOLLOW_ANY` on macOS, one `openat`
//! per component elsewhere) or with links followed, the final path of an open file
//! (`F_GETPATH` on macOS, `/proc/self/fd` on Linux), file information, a symbolic link's
//! target, listing a folder from its descriptor, and the locale. Errors are plain
//! `io::Error`s with the OS code; callers map them to codes and never log them with a path.
//!
//! Where Unix cannot do what Windows does, the closest check that holds is made:
//!
//! - **No attributes-only open.** macOS has no `O_PATH`: a file is opened for reading to be
//!   checked, so one the user may not read is refused, as Windows refuses a file it may not
//!   open. Special files (FIFOs, sockets, devices) are never opened: they are listed, and
//!   refused (access denied) when asked for. Every open has `O_NONBLOCK` and `O_NOCTTY`, so
//!   one swapped in meanwhile is checked and closed without waiting or side effects.
//! - **A handle to a link** is the folder the link is in (opened without following anything)
//!   and the link's name and target: Unix opens no link itself.
//! - **Hard links.** The other names of a file cannot be listed ([`link_names`]), so the guard's
//!   rule for a file whose names cannot be listed applies to every file with a second name.
//! - **Final paths** are at most 1024 bytes on macOS (`MAXPATHLEN`): a deeper file is refused.

use std::fs::File;
use std::io::{self, Seek};
use std::os::fd::OwnedFd;

use monolith_core::workspace::{FsErrorCode, LinkKind};
use rustix::fs::{self as rfs, AtFlags, FileType, Mode, OFlags, Stat};
use rustix::io::Errno;

/// Flags of every open here: read only, closed on exec, no wait on a FIFO and no controlling
/// terminal from a device that was swapped in.
pub(crate) const BASE: OFlags = OFlags::RDONLY.union(OFlags::CLOEXEC).union(OFlags::NONBLOCK).union(OFlags::NOCTTY);

/// macOS's "not on this computer" flag (`SF_DATALESS`): an iCloud file whose data was evicted;
/// reading it downloads it.
#[cfg(target_os = "macos")]
const SF_DATALESS: u32 = 0x4000_0000;

/// An open file or folder, or a symbolic link named by its folder; closed on drop.
pub struct Handle {
    /// The object itself; `None` for a symbolic link.
    fd: Option<OwnedFd>,
    link: Option<Link>,
    /// What the object was when it was opened (a link's own `lstat`).
    stat: Stat,
}

/// A symbolic link: the folder it is in, its name there and its target as stored.
struct Link {
    dir: OwnedFd,
    name: String,
    target: Vec<u8>,
}

/// Access denied: what the guard answers for anything it will not open.
pub(crate) fn refused() -> io::Error {
    Errno::ACCESS.into()
}

/// A number of any integer type as `i64` (the `stat` fields differ in type between systems).
fn int<T: TryInto<i64>>(v: T) -> i64 {
    v.try_into().unwrap_or(0)
}

/// A number of any integer type as `u64`.
fn uint<T: TryInto<u64>>(v: T) -> u64 {
    v.try_into().unwrap_or(0)
}

fn kind(st: &Stat) -> FileType {
    FileType::from_raw_mode(st.st_mode)
}

/// A regular file or a folder: the only objects opened here.
fn plain(st: &Stat) -> bool {
    matches!(kind(st), FileType::RegularFile | FileType::Directory)
}

/// Opens the folder at the absolute path `path` without following a link on any component.
#[cfg(target_os = "macos")]
fn open_dir_nofollow_any(path: &str) -> io::Result<OwnedFd> {
    if !path.starts_with('/') || path.split('/').any(|c| c == "." || c == "..") {
        return Err(refused());
    }
    Ok(rfs::open(path, BASE | OFlags::DIRECTORY | OFlags::NOFOLLOW_ANY, Mode::empty())?)
}

/// Opens the folder at the absolute path `path` without following a link on any component:
/// one component at a time from `/`, each relative to the one before.
#[cfg(not(target_os = "macos"))]
fn open_dir_nofollow_any(path: &str) -> io::Result<OwnedFd> {
    let rest = path.strip_prefix('/').ok_or_else(refused)?;
    let mut fd = rfs::open("/", BASE | OFlags::DIRECTORY, Mode::empty())?;
    for c in rest.split('/').filter(|c| !c.is_empty()) {
        if c == "." || c == ".." {
            return Err(refused());
        }
        fd = rfs::openat(&fd, c, BASE | OFlags::DIRECTORY | OFlags::NOFOLLOW, Mode::empty())?;
    }
    Ok(fd)
}

/// The folder of an absolute path, opened without following a link on any component, and the
/// path's last name ("" for `/`).
pub(crate) fn parent_of(path: &str) -> io::Result<(OwnedFd, &str)> {
    if !path.starts_with('/') {
        return Err(refused());
    }
    let trimmed = path.trim_end_matches('/');
    if trimmed.is_empty() {
        return Ok((open_dir_nofollow_any("/")?, ""));
    }
    let (dir, name) = trimmed.rsplit_once('/').ok_or_else(refused)?;
    if name == "." || name == ".." {
        return Err(refused());
    }
    Ok((open_dir_nofollow_any(if dir.is_empty() { "/" } else { dir })?, name))
}

/// What lies at `path`, the last component not followed and no link followed on the way.
fn open_here(path: &str) -> io::Result<Handle> {
    let (dir, name) = parent_of(path)?;
    if name.is_empty() {
        let stat = rfs::fstat(&dir)?;
        return Ok(Handle { fd: Some(dir), link: None, stat });
    }
    let st = rfs::statat(&dir, name, AtFlags::SYMLINK_NOFOLLOW)?;
    match kind(&st) {
        FileType::Symlink => {
            let target = rfs::readlinkat(&dir, name, Vec::new())?.into_bytes();
            Ok(Handle { fd: None, link: Some(Link { dir, name: name.to_string(), target }), stat: st })
        }
        FileType::RegularFile | FileType::Directory => {
            // A link swapped in since the stat fails here (ELOOP); anything else is told apart
            // by its identity.
            let fd = rfs::openat(&dir, name, BASE | OFlags::NOFOLLOW, Mode::empty())?;
            let now = rfs::fstat(&fd)?;
            if (now.st_dev, now.st_ino) != (st.st_dev, st.st_ino) || !plain(&now) {
                return Err(refused());
            }
            Ok(Handle { fd: Some(fd), link: None, stat: now })
        }
        _ => Err(refused()),
    }
}

/// What `path` leads to, every link followed by the system.
fn open_followed(path: &str) -> io::Result<Handle> {
    if !plain(&rfs::stat(path)?) {
        return Err(refused());
    }
    let fd = rfs::open(path, BASE, Mode::empty())?;
    let stat = rfs::fstat(&fd)?;
    if !plain(&stat) {
        return Err(refused());
    }
    Ok(Handle { fd: Some(fd), link: None, stat })
}

/// Opens `path` (absolute) to check it: a link at the last component itself when `no_follow`
/// (and then no link on the way is followed either), else what the system finds by following
/// every link. Regular files and folders only.
pub fn open_meta(path: &str, no_follow: bool) -> io::Result<Handle> {
    if no_follow { open_here(path) } else { open_followed(path) }
}

/// The guard's last open: `resolved` is the request with every link on the way replaced by
/// where it leads (the guard's walk read and checked each one), so it is opened with no link
/// followed at all, and a link swapped in since the walk is refused. (`requested` is what
/// Windows opens; Unix never follows a link by path here.)
pub fn open_checked(_requested: &str, resolved: &str) -> io::Result<Handle> {
    let h = open_here(resolved)?;
    if h.link.is_some() {
        return Err(Errno::LOOP.into());
    }
    Ok(h)
}

/// The path of an open descriptor, as the system names the file now.
#[cfg(target_os = "macos")]
fn fd_path(fd: &OwnedFd) -> io::Result<String> {
    rfs::getpath(fd)?.into_string().map_err(|_| io::Error::other("the path is not valid UTF-8"))
}

/// The path of an open descriptor, as the system names the file now.
#[cfg(any(target_os = "linux", target_os = "android"))]
fn fd_path(fd: &OwnedFd) -> io::Result<String> {
    use std::os::fd::AsRawFd;
    let p = std::fs::read_link(format!("/proc/self/fd/{}", fd.as_raw_fd()))?;
    let s = p.into_os_string().into_string().map_err(|_| io::Error::other("the path is not valid UTF-8"))?;
    // A file removed since it was opened reads "<path> (deleted)".
    if !s.starts_with('/') || s.ends_with(" (deleted)") {
        return Err(io::ErrorKind::NotFound.into());
    }
    Ok(s)
}

/// No way to name the file behind a descriptor here: nothing passes the guard.
#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "android")))]
fn fd_path(_fd: &OwnedFd) -> io::Result<String> {
    Err(io::Error::new(io::ErrorKind::Unsupported, "the final path of a file is not known on this system"))
}

/// The handle's path as the system names it now: links resolved, each name in the case it has
/// on disk (macOS), as `/…`.
pub fn final_path(h: &Handle) -> io::Result<String> {
    match (&h.fd, &h.link) {
        (Some(fd), _) => fd_path(fd),
        (None, Some(l)) => Ok(crate::paths::join(&fd_path(&l.dir)?, &[&l.name])),
        (None, None) => Err(refused()),
    }
}

/// What `stat` says about a file.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Info {
    mode: u32,
    /// `st_flags` (macOS: the Finder's hidden and locked flags, iCloud's dataless one).
    flags: u32,
    pub size: u64,
    /// Last write in 100 ns units since 1601 (FILETIME), as on Windows.
    pub write_time: u64,
    pub links: u32,
    pub volume: u64,
    pub index: u64,
}

impl Info {
    pub fn is_dir(&self) -> bool {
        u64::from(self.mode) & 0o170_000 == 0o040_000
    }

    /// The Finder's hidden flag (`chflags hidden`), which is what the Windows attribute is; a
    /// leading dot is a name, not this flag.
    pub fn is_hidden(&self) -> bool {
        #[cfg(target_os = "macos")]
        return self.flags & libc::UF_HIDDEN != 0;
        #[cfg(not(target_os = "macos"))]
        false
    }

    /// The owner may not write it, or it is locked (the Finder's "Locked", `uchg`).
    pub fn is_read_only(&self) -> bool {
        #[cfg(target_os = "macos")]
        let locked = self.flags & (libc::UF_IMMUTABLE | libc::SF_IMMUTABLE) != 0;
        #[cfg(not(target_os = "macos"))]
        let locked = false;
        self.mode & 0o200 == 0 || locked
    }

    /// An iCloud file whose data is not on this computer (reading it would download it).
    pub fn not_local(&self) -> bool {
        #[cfg(target_os = "macos")]
        return self.flags & SF_DATALESS != 0;
        #[cfg(not(target_os = "macos"))]
        false
    }

    /// The file's identity: its volume and inode.
    pub fn file_id(&self) -> (u64, u64) {
        (self.volume, self.index)
    }
}

/// FILETIME units from seconds and nanoseconds since 1970 (1601 is 11 644 473 600 s earlier).
fn filetime(secs: i64, nanos: i64) -> u64 {
    let units = (i128::from(secs) + 11_644_473_600) * 10_000_000 + i128::from(nanos) / 100;
    u64::try_from(units).unwrap_or(0)
}

/// The permission and type bits of a `stat` (`mode_t` is 16 bits on macOS, 32 on Linux).
pub(crate) fn mode_of(st: &Stat) -> u32 {
    u32::try_from(uint(st.st_mode)).unwrap_or(0)
}

pub(crate) fn info_of(st: &Stat) -> Info {
    #[cfg(target_os = "macos")]
    let flags = st.st_flags;
    #[cfg(not(target_os = "macos"))]
    let flags = 0;
    let dir = kind(st) == FileType::Directory;
    Info {
        mode: mode_of(st),
        flags,
        size: if dir { 0 } else { uint(st.st_size) },
        write_time: filetime(int(st.st_mtime), int(st.st_mtime_nsec)),
        links: u32::try_from(uint(st.st_nlink)).unwrap_or(u32::MAX),
        volume: uint(st.st_dev),
        index: uint(st.st_ino),
    }
}

/// The file's information now (a link's own, as it was found).
pub fn info(h: &Handle) -> io::Result<Info> {
    match &h.fd {
        Some(fd) => Ok(info_of(&rfs::fstat(fd)?)),
        None => Ok(info_of(&h.stat)),
    }
}

/// Where a symbolic link points, as stored.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LinkTarget {
    pub target: String,
}

/// The target of a symbolic link (a handle opened without following), or `None` for anything
/// else. A target that is not UTF-8 is refused.
pub fn link_target(h: &Handle) -> io::Result<Option<LinkTarget>> {
    let Some(l) = &h.link else { return Ok(None) };
    let target = String::from_utf8(l.target.clone()).map_err(|_| refused())?;
    Ok(Some(LinkTarget { target }))
}

/// The handle names a symbolic link itself.
pub fn is_link(h: &Handle) -> bool {
    h.link.is_some()
}

/// The badge of a handle opened without following: a symbolic link, or none.
pub fn link_kind(h: &Handle) -> Option<LinkKind> {
    h.link.is_some().then_some(LinkKind::Symlink)
}

/// Where a link leads: the folder its components start from (`/` for an absolute target, the
/// link's own folder `parent` for a relative one) and the components, `.` and `..` among them
/// as stored. The guard walks them as the system does, `..` going to the real parent of the
/// folder reached so far. `None` for an empty target.
pub fn link_destination(parent: &str, t: &LinkTarget) -> Option<(String, Vec<String>)> {
    let target = t.target.as_str();
    if target.is_empty() {
        return None;
    }
    let start = if target.starts_with('/') { "/".to_string() } else { parent.to_string() };
    Some((start, target.split('/').filter(|c| !c.is_empty()).map(str::to_string).collect()))
}

/// Whether the guard may look a link's target up in the folder `dir` (a real path): only on a
/// local file system, never on a network volume or an automounter's folder, where a lookup
/// asks another machine (and an autofs map mounts one).
pub fn may_look_in(dir: &str) -> bool {
    let Ok(fd) = open_dir_nofollow_any(dir) else { return false };
    rfs::fstatfs(&fd).is_ok_and(|fs| local_fs(&fs))
}

#[cfg(target_os = "macos")]
fn local_fs(fs: &rfs::StatFs) -> bool {
    let name: Vec<u8> = fs.f_fstypename.iter().take_while(|c| **c != 0).map(|c| c.to_ne_bytes()[0]).collect();
    fs.f_flags & u32::try_from(libc::MNT_LOCAL).unwrap_or(0) != 0 && name != b"autofs"
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn local_fs(fs: &rfs::StatFs) -> bool {
    // NFS, SMB, CIFS, SMB2, autofs, Coda, AFS, kAFS, NCP, 9P, Ceph, FUSE (sshfs and the like).
    const REMOTE: [i64; 12] = [
        0x6969,
        0x517B,
        0xFF53_4D42,
        0xFE53_4D42,
        0x0187,
        0x7375_7245,
        0x5346_414F,
        0x6B41_4653,
        0x564C,
        0x0102_1997,
        0x00C3_6400,
        0x6573_5546,
    ];
    !REMOTE.contains(&int(fs.f_type))
}

/// No way to tell a local file system from a network one here: no link is followed.
#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "android")))]
fn local_fs(_fs: &rfs::StatFs) -> bool {
    false
}

/// The same folder as `checked`, opened again for listing through its own descriptor (no path
/// is opened).
pub fn open_dir(checked: &Handle, _final_path: &str) -> io::Result<File> {
    let fd = checked.fd.as_ref().ok_or_else(refused)?;
    if kind(&checked.stat) != FileType::Directory {
        return Err(refused());
    }
    Ok(File::from(rfs::openat(fd, ".", BASE | OFlags::DIRECTORY, Mode::empty())?))
}

/// A folder a walk found in a checked folder's listing, opened for listing by its path with no
/// link followed on any component: refused when it is a link after all (swapped for one since
/// the listing) or no longer a folder.
pub fn open_dir_nofollow(path: &str) -> io::Result<File> {
    Ok(File::from(open_dir_nofollow_any(path)?))
}

/// The same open file again, for reading its data, so nothing is opened by path between the
/// checks and the read. The copy shares the handle's position, which starts at the start each
/// time; every reader here reads from the start or by offset. Files only.
pub fn reopen_read(h: &Handle) -> io::Result<File> {
    let fd = h.fd.as_ref().ok_or_else(refused)?;
    if kind(&h.stat) != FileType::RegularFile {
        return Err(refused());
    }
    let mut f = File::from(fd.try_clone()?);
    f.rewind()?;
    Ok(f)
}

/// One folder entry as the file system lists it.
#[derive(Clone, Debug)]
pub struct RawEntry {
    pub name: String,
    pub size: u64,
    pub write_time: u64,
    info: Info,
    /// A folder, or a link to one (as the Finder shows it).
    dir: bool,
    link: bool,
}

impl RawEntry {
    pub fn is_dir(&self) -> bool {
        self.dir
    }
    pub fn is_hidden(&self) -> bool {
        self.info.is_hidden()
    }
    /// The entry's badge: a symbolic link, or none.
    pub fn link_kind(&self) -> Option<LinkKind> {
        self.link.then_some(LinkKind::Symlink)
    }
    /// A symbolic link: a walk lists it and never enters it.
    pub fn is_link(&self) -> bool {
        self.link
    }
    /// Anything but a plain file or folder that a scan should not enter: a link.
    pub fn is_reparse(&self) -> bool {
        self.link
    }
    pub fn not_local(&self) -> bool {
        self.info.not_local()
    }
}

/// Lists the folder `dir` names (from [`open_dir`] or [`open_dir_nofollow`]), up to `cap`
/// entries (`.` and `..` left out). Returns whether entries were left out. A link's kind is
/// its target's, read with `stat`, which looks the target up as the Finder does; the entry is
/// still never entered. An entry gone between the listing and its `stat` is left out.
pub fn list_dir(dir: &File, cap: usize) -> io::Result<(Vec<RawEntry>, bool)> {
    let mut entries = rfs::Dir::read_from(dir)?;
    let mut out = Vec::new();
    while let Some(entry) = entries.read() {
        let entry = entry?;
        let raw = entry.file_name();
        if raw.to_bytes() == b"." || raw.to_bytes() == b".." {
            continue;
        }
        if out.len() >= cap {
            return Ok((out, true));
        }
        let Ok(st) = rfs::statat(dir, raw, AtFlags::SYMLINK_NOFOLLOW) else { continue };
        let link = kind(&st) == FileType::Symlink;
        let is_dir = if link {
            rfs::statat(dir, raw, AtFlags::empty()).is_ok_and(|t| kind(&t) == FileType::Directory)
        } else {
            kind(&st) == FileType::Directory
        };
        let info = info_of(&st);
        out.push(RawEntry {
            name: String::from_utf8_lossy(raw.to_bytes()).into_owned(),
            size: if is_dir || link { 0 } else { info.size },
            write_time: info.write_time,
            info,
            dir: is_dir,
            link,
        });
    }
    Ok((out, false))
}

/// The other names of a file with hard links cannot be listed on Unix: the guard refuses such
/// a file, as it refuses one whose names cannot be listed on Windows.
pub fn link_names(_final_path: &str) -> io::Result<Vec<String>> {
    Err(io::Error::new(io::ErrorKind::Unsupported, "the names of a file's hard links cannot be listed here"))
}

/// An OS error as a code, where the code is the OS's own; `None` leaves it to the error's kind.
pub fn error_code(e: &io::Error) -> Option<FsErrorCode> {
    let errno = Errno::from_raw_os_error(e.raw_os_error()?);
    Some(match errno {
        // A file where a folder was expected counts as not found, as on Windows.
        Errno::NOENT | Errno::NOTDIR => FsErrorCode::NotFound,
        // ELOOP: a link where none may be (O_NOFOLLOW, O_NOFOLLOW_ANY) or a link loop.
        Errno::ACCESS | Errno::PERM | Errno::LOOP | Errno::NAMETOOLONG => FsErrorCode::Denied,
        Errno::BUSY | Errno::TXTBSY => FsErrorCode::InUse,
        _ => return None,
    })
}

/// Unix has no sharing violations: another program holding a file stops no rename or replace.
pub fn transient(_e: &io::Error) -> bool {
    false
}

/// The file or volume is busy.
pub fn in_use(e: &io::Error) -> bool {
    e.raw_os_error().is_some_and(|c| matches!(Errno::from_raw_os_error(c), Errno::BUSY | Errno::TXTBSY))
}

/// A write's chain starts at `/`: a root on any volume is the user's own choice.
pub fn chain_start_ok(_start: &str) -> bool {
    true
}

/// No link may stand in a root's own chain: on Unix a mounted volume is not a link.
pub fn own_chain_link_ok(_target: &LinkTarget) -> bool {
    false
}

/// The user's region as a country-code hint for the encoding guess ("ru_RU" → "ru").
#[cfg(target_os = "macos")]
pub fn locale_tld() -> Option<Vec<u8>> {
    use objc2_foundation::NSLocale;
    let region = objc2::rc::autoreleasepool(|_| NSLocale::currentLocale().regionCode().map(|r| r.to_string()))?;
    tld(&region)
}

/// The user's region as a country-code hint for the encoding guess, from `LC_ALL`, `LC_CTYPE`
/// or `LANG` ("ru_RU.UTF-8" → "ru").
#[cfg(not(target_os = "macos"))]
pub fn locale_tld() -> Option<Vec<u8>> {
    let name = ["LC_ALL", "LC_CTYPE", "LANG"].iter().find_map(|v| std::env::var(v).ok().filter(|s| !s.is_empty()))?;
    let base = name.split(['.', '@']).next()?;
    let (_, region) = base.rsplit_once(['_', '-'])?;
    tld(region)
}

fn tld(region: &str) -> Option<Vec<u8>> {
    (region.len() == 2 && region.chars().all(|c| c.is_ascii_alphabetic()))
        .then(|| region.to_ascii_lowercase().into_bytes())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn real(p: &std::path::Path) -> String {
        std::fs::canonicalize(p).unwrap().to_str().unwrap().to_string()
    }

    #[test]
    fn filetime_matches_the_windows_epoch() {
        assert_eq!(filetime(0, 0), 116_444_736_000_000_000);
        assert_eq!(crate::filetime_ms(filetime(1, 500_000_000)), 1500);
        assert_eq!(filetime(-20_000_000_000, 0), 0);
    }

    #[test]
    fn links_are_named_by_their_folder_and_never_followed_on_the_way() {
        let tmp = tempfile::tempdir().unwrap();
        let base = real(tmp.path());
        std::fs::create_dir(tmp.path().join("real")).unwrap();
        std::fs::write(tmp.path().join("real").join("f.txt"), "x").unwrap();
        std::os::unix::fs::symlink("real", tmp.path().join("link")).unwrap();

        let h = open_meta(&format!("{base}/link"), true).unwrap();
        assert!(is_link(&h));
        assert_eq!(link_target(&h).unwrap(), Some(LinkTarget { target: "real".into() }));
        assert_eq!(final_path(&h).unwrap(), format!("{base}/link"));
        assert!(reopen_read(&h).is_err());

        // A link on the way is never followed by a no-follow open, and is by a followed one.
        let err = open_meta(&format!("{base}/link/f.txt"), true).err().unwrap();
        assert_eq!(error_code(&err), Some(FsErrorCode::Denied));
        let followed = open_meta(&format!("{base}/link/f.txt"), false).unwrap();
        assert_eq!(final_path(&followed).unwrap(), format!("{base}/real/f.txt"));
        assert!(open_checked("", &format!("{base}/link")).is_err());

        let file = open_meta(&format!("{base}/real/f.txt"), true).unwrap();
        let i = info(&file).unwrap();
        assert!(!i.is_dir() && i.size == 1 && i.links == 1 && !i.is_hidden());
        let mut s = String::new();
        std::io::Read::read_to_string(&mut reopen_read(&file).unwrap(), &mut s).unwrap();
        assert_eq!(s, "x");
    }

    #[test]
    fn special_files_are_never_opened() {
        let tmp = tempfile::tempdir().unwrap();
        let base = real(tmp.path());
        let fifo = tmp.path().join("fifo");
        assert!(std::process::Command::new("mkfifo").arg(&fifo).status().unwrap().success());
        for no_follow in [true, false] {
            let err = open_meta(&format!("{base}/fifo"), no_follow).err().unwrap();
            assert_eq!(error_code(&err), Some(FsErrorCode::Denied));
        }
        let dir = File::open(tmp.path()).unwrap();
        let (entries, more) = list_dir(&dir, 10).unwrap();
        assert!(!more);
        assert_eq!(entries.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(), ["fifo"]);
    }

    #[test]
    fn listings_badge_links_and_cap() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir(tmp.path().join("d")).unwrap();
        std::fs::write(tmp.path().join("f"), "abc").unwrap();
        std::os::unix::fs::symlink("d", tmp.path().join("ld")).unwrap();
        std::os::unix::fs::symlink("f", tmp.path().join("lf")).unwrap();
        std::os::unix::fs::symlink("nowhere", tmp.path().join("ln")).unwrap();
        let dir = File::open(tmp.path()).unwrap();
        let (mut entries, more) = list_dir(&dir, 100).unwrap();
        assert!(!more);
        entries.sort_by(|a, b| a.name.cmp(&b.name));
        let shape: Vec<(&str, bool, bool, u64)> =
            entries.iter().map(|e| (e.name.as_str(), e.is_dir(), e.is_link(), e.size)).collect();
        assert_eq!(
            shape,
            [
                ("d", true, false, 0),
                ("f", false, false, 3),
                ("ld", true, true, 0),
                ("lf", false, true, 0),
                ("ln", false, true, 0)
            ]
        );
        let (two, more) = list_dir(&File::open(tmp.path()).unwrap(), 2).unwrap();
        assert!(more && two.len() == 2);
    }

    #[test]
    fn link_destinations_keep_dots_for_the_walk() {
        let t = |s: &str| LinkTarget { target: s.into() };
        assert_eq!(
            link_destination("/a/b", &t("../c/./d")),
            Some(("/a/b".into(), vec!["..".into(), "c".into(), ".".into(), "d".into()]))
        );
        assert_eq!(link_destination("/a/b", &t("/x//y/")), Some(("/".into(), vec!["x".into(), "y".into()])));
        assert_eq!(link_destination("/a", &t("")), None);
    }

    #[test]
    fn the_temp_volume_is_local() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(may_look_in(&real(tmp.path())));
        assert!(may_look_in("/"));
        assert!(!may_look_in("/no-such-folder-here"));
    }

    #[test]
    fn regions_become_country_codes() {
        assert_eq!(tld("RU").as_deref(), Some(b"ru".as_slice()));
        assert_eq!(tld("419"), None);
        assert_eq!(tld("R"), None);
    }
}
