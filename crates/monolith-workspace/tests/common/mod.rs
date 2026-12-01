//! A hostile corpus in a temp folder: a data root, a user home with a
//! config folder and a vendor `%APPDATA%` folder, a project with credential files, links of
//! every kind the machine allows, and a folder outside every root. The same corpus on every
//! OS; links to folders are junctions on Windows and symbolic links on Unix ([`mklink_j`]).

#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]

use std::path::{Path, PathBuf};
use std::sync::Arc;

use monolith_core::workspace::{LinkKind, RootInfo, RootKind};
use monolith_workspace::{DenyRulesSpec, RootSpec, Workspace};

/// The vendor's skip list as `profiles::is_protected_entry` defines it (the shell passes the
/// real one).
pub fn skip_list(rel: &Path) -> bool {
    let p = rel.to_string_lossy().replace('\\', "/").to_lowercase();
    let prefixes = [
        ".credentials.json",
        ".claude.json",
        ".config.json",
        "backups/",
        "remote-settings",
        "policy-limits",
        ".oauth_refresh.lock",
    ];
    prefixes.iter().any(|pre| p.starts_with(pre) || (pre.ends_with('/') && p == pre.trim_end_matches('/')))
        || (p.starts_with("ide/") && p.ends_with(".lock"))
        || p.split('/').any(|c| {
            [".credentials.json", ".claude.json", ".config.json", ".oauth_refresh.lock"]
                .iter()
                .any(|n| c.starts_with(n))
        })
}

pub const SECRET: &str = "zq-secret-content-7f3a";

pub struct Corpus {
    pub tmp: tempfile::TempDir,
    pub base: PathBuf,
    pub home: PathBuf,
    pub user: PathBuf,
    pub proj: PathBuf,
    pub outside: PathBuf,
    pub ws: Workspace,
    pub root: RootInfo,
    pub scope: String,
}

pub fn write(path: &Path, body: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, body).unwrap();
}

pub fn spec(base: &Path) -> DenyRulesSpec {
    DenyRulesSpec {
        data_root: base.join("home"),
        data_root_allowed: vec![base.join("home").join("worktrees")],
        denied_trees: vec![base.join("user").join("AppData").join("Roaming").join("Anthropic")],
        config_dirs: vec![base.join("user").join(".claude")],
        user_home: Some(base.join("user")),
        names_anywhere: vec![".credentials.json".into(), ".claude.json".into(), ".oauth_refresh.lock".into()],
        config_entry_protected: Arc::new(skip_list),
        view_only_trees: vec![base.join("managed")],
    }
}

pub fn corpus() -> Corpus {
    let tmp = tempfile::tempdir().unwrap();
    // The folder's final path (macOS's temp folder is below the `/var` link), as a project's
    // own path is; links into it are made by the tests.
    #[cfg(unix)]
    let base = std::fs::canonicalize(tmp.path()).unwrap();
    #[cfg(windows)]
    let base = tmp.path().to_path_buf();
    let home = base.join("home");
    let user = base.join("user");
    let proj = base.join("proj");
    let outside = base.join("outside");
    write(&home.join("db").join("monolith.sqlite"), SECRET);
    write(&home.join("attachments").join("p1").join("s1").join("img.txt"), "own attachment");
    write(&home.join("attachments").join("p1").join("s2").join("img.txt"), SECRET);
    write(&home.join("worktrees").join("w1").join("src").join("a.rs"), "fn a() {}\n");
    write(&user.join(".claude").join(".credentials.json"), SECRET);
    write(&user.join(".claude").join("settings.json"), "{}\n");
    write(&user.join(".claude").join("skills").join("s").join("SKILL.md"), "# skill\n");
    write(&user.join(".claude").join("backups").join("b.json"), SECRET);
    write(&user.join(".claude").join("remote-settings.json"), SECRET);
    write(&user.join(".claude.json"), SECRET);
    write(&user.join(".config.json"), SECRET);
    write(&user.join("AppData").join("Roaming").join("Anthropic").join("x.json"), SECRET);
    write(&user.join("AppData").join("Roaming").join("Other").join("y.txt"), "other app\n");
    write(&proj.join("ok.txt"), "hello\n");
    write(&proj.join("src").join("main.rs"), "fn main() {}\n");
    write(&proj.join(".credentials.json"), SECRET);
    write(&proj.join("sub").join(".claude.json"), SECRET);
    write(&proj.join("sub").join(".oauth_refresh.lock"), SECRET);
    write(&proj.join("deep").join(".Credentials.Json.tmp.1"), SECRET);
    write(&proj.join("notes").join(".config.json"), "{\"ordinary\": true}\n");
    write(&proj.join(".gitignore"), "target/\n*.log\n");
    write(&proj.join("target").join("x.o"), "obj");
    write(&proj.join("app.log"), "log\n");
    write(&proj.join("a-very-long-file-name.txt"), "long name\n");
    write(&outside.join("secret.txt"), SECRET);
    let ws = Workspace::new(&spec(&base));
    let scope = "chat:s1".to_string();
    let root = ws
        .add_root(RootSpec { kind: RootKind::Project, path: proj.clone(), scope: scope.clone(), read_only: false })
        .unwrap();
    Corpus { tmp, base, home, user, proj, outside, ws, root, scope }
}

/// A link to a folder that needs no privilege: a junction made with `mklink /J` on Windows, a
/// symbolic link on Unix.
pub fn mklink_j(link: &Path, target: &Path) {
    #[cfg(windows)]
    {
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success(), "mklink /J failed");
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
}

/// The badge of a link made by [`mklink_j`].
pub const DIR_LINK: LinkKind = if cfg!(windows) { LinkKind::Junction } else { LinkKind::Symlink };

/// A symbolic link to a file, where this user may make one (Windows asks for Developer Mode or
/// an elevated token).
pub fn symlink_file(target: &Path, link: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    return std::os::windows::fs::symlink_file(target, link);
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link)
}

/// A symbolic link to a folder, where this user may make one.
pub fn symlink_dir(target: &Path, link: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    return std::os::windows::fs::symlink_dir(target, link);
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link)
}

/// A mount point whose stored target is `substitute` as given (an NT path such as
/// `\??\UNC\host\share`), set with FSCTL_SET_REPARSE_POINT; nothing checks or opens it.
#[cfg(windows)]
pub fn raw_junction(link: &Path, substitute: &str) -> std::io::Result<()> {
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_FLAGS_AND_ATTRIBUTES,
        FILE_GENERIC_WRITE, FILE_SHARE_MODE, OPEN_EXISTING,
    };
    use windows::Win32::System::IO::DeviceIoControl;
    use windows::core::HSTRING;
    const FSCTL_SET_REPARSE_POINT: u32 = 0x0009_00A4;
    const TAG_MOUNT_POINT: u32 = 0xA000_0003;
    std::fs::create_dir(link)?;
    let sub: Vec<u16> = substitute.encode_utf16().collect();
    let sub_bytes = u16::try_from(sub.len() * 2).unwrap();
    let mut data: Vec<u8> = Vec::new();
    data.extend(0u16.to_le_bytes()); // SubstituteNameOffset
    data.extend(sub_bytes.to_le_bytes()); // SubstituteNameLength
    data.extend((sub_bytes + 2).to_le_bytes()); // PrintNameOffset
    data.extend(0u16.to_le_bytes()); // PrintNameLength
    for u in &sub {
        data.extend(u.to_le_bytes());
    }
    data.extend([0, 0, 0, 0]); // NUL after the substitute name, empty print name and its NUL
    let mut buf: Vec<u8> = Vec::new();
    buf.extend(TAG_MOUNT_POINT.to_le_bytes());
    buf.extend(u16::try_from(data.len()).unwrap().to_le_bytes());
    buf.extend(0u16.to_le_bytes());
    buf.extend(data);
    let name = HSTRING::from(link.as_os_str());
    // SAFETY: a valid path; the handle is closed below.
    let h = unsafe {
        CreateFileW(
            &name,
            FILE_GENERIC_WRITE.0,
            FILE_SHARE_MODE(0),
            None,
            OPEN_EXISTING,
            FILE_FLAGS_AND_ATTRIBUTES(FILE_FLAG_OPEN_REPARSE_POINT.0 | FILE_FLAG_BACKUP_SEMANTICS.0),
            None,
        )
    }
    .map_err(|e| std::io::Error::other(e.to_string()))?;
    // SAFETY: the input buffer is valid for its length.
    let r = unsafe {
        DeviceIoControl(
            h,
            FSCTL_SET_REPARSE_POINT,
            Some(buf.as_ptr().cast()),
            u32::try_from(buf.len()).unwrap(),
            None,
            0,
            None,
            None,
        )
    };
    // SAFETY: closes the handle opened above.
    unsafe {
        let _ = windows::Win32::Foundation::CloseHandle(h);
    }
    r.map_err(|e| std::io::Error::other(e.to_string()))
}

/// The 8.3 name of `path`, when the volume has one.
#[cfg(windows)]
pub fn short_name(path: &Path) -> Option<String> {
    use windows::Win32::Storage::FileSystem::GetShortPathNameW;
    use windows::core::HSTRING;
    let long = HSTRING::from(path.as_os_str());
    let mut buf = vec![0u16; 1024];
    // SAFETY: valid string and buffer.
    let n = unsafe { GetShortPathNameW(&long, Some(&mut buf)) } as usize;
    if n == 0 || n >= buf.len() {
        return None;
    }
    let short = String::from_utf16_lossy(&buf[..n]);
    let name = short.rsplit('\\').next()?.to_string();
    let long_name = path.file_name()?.to_string_lossy().into_owned();
    (!name.eq_ignore_ascii_case(&long_name)).then_some(name)
}
