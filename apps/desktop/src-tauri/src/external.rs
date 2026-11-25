//! Handing a workspace file to another program, only on the user's click (ide §5.6, I9,
//! I14; roadmap W3-06a `open_external`), and the one-file open dialog for `pick` roots.
//!
//! - **Editors** (VS Code, Cursor, Zed) through their URL handlers
//!   (`vscode://file/<path>:<line>:<column>`) with `ShellExecuteExW`, never `code.cmd` or
//!   `cmd.exe` (argument injection, BatBadBut). The path is percent-encoded, so no quote or
//!   space reaches the handler's command line. A handler that is not registered is
//!   `notInstalled`, without a dialog.
//! - **Show in Explorer** selects the item in its folder (`SHOpenFolderAndSelectItems`).
//! - **FreeCAD**, the user's own, for STEP, IGES and BREP only ([`freecad`]): the program found
//!   in the standard folders, started with the file as its one quoted argument.
//! - **The default app** for documents and media only: executable and script types (the
//!   ide §5.6 list, script interpreters, and whatever `AssocIsDangerous` names) are refused
//!   with `executable`, and the UI offers Show in Explorer instead. Folders go to Explorer.
//!
//! The path comes from the workspace guard (inside the chat's roots, not protected); the
//! webview never names one.

use std::path::Path;
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

pub mod freecad;

/// Where to open a file.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ExternalTarget {
    Vscode,
    Cursor,
    Zed,
    Explorer,
    Default,
    /// The user's FreeCAD, for CAD files (W5-04).
    Freecad,
}

impl ExternalTarget {
    /// The URL scheme of an editor's handler.
    pub fn scheme(self) -> Option<&'static str> {
        match self {
            ExternalTarget::Vscode => Some("vscode"),
            ExternalTarget::Cursor => Some("cursor"),
            ExternalTarget::Zed => Some("zed"),
            ExternalTarget::Explorer | ExternalTarget::Default | ExternalTarget::Freecad => None,
        }
    }
}

/// An editor a file can be handed to, and whether this computer has it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExternalApp {
    pub target: ExternalTarget,
    pub installed: bool,
}

/// The editors, looked for once per run (the registry is read, nothing starts).
pub fn apps() -> Result<Vec<ExternalApp>, ExternalError> {
    static FOUND: OnceLock<Vec<ExternalApp>> = OnceLock::new();
    if let Some(found) = FOUND.get() {
        return Ok(found.clone());
    }
    let mut out = Vec::new();
    for target in [ExternalTarget::Vscode, ExternalTarget::Cursor, ExternalTarget::Zed] {
        if let Some(scheme) = target.scheme() {
            out.push(ExternalApp { target, installed: handler_registered(scheme)? });
        }
    }
    Ok(FOUND.get_or_init(|| out).clone())
}

fn handler_registered(scheme: &str) -> Result<bool, ExternalError> {
    platform::url_handler_registered(scheme).map_err(|e| match e.kind() {
        std::io::ErrorKind::Unsupported => ExternalError::Unsupported,
        _ => ExternalError::System(e.to_string()),
    })
}

/// Never opened with the default app (ide §5.6, plus script interpreters): a cloned
/// repository's files carry no Mark of the Web.
pub const BLOCKED_EXTENSIONS: &[&str] = &[
    "exe",
    "com",
    "bat",
    "cmd",
    "ps1",
    "psm1",
    "psd1",
    "ps1xml",
    "psc1",
    "vbs",
    "vbe",
    "vb",
    "js",
    "jse",
    "mjs",
    "cjs",
    "wsf",
    "wsh",
    "ws",
    "wsc",
    "msi",
    "msp",
    "mst",
    "msc",
    "lnk",
    "url",
    "website",
    "scr",
    "pif",
    "hta",
    "cpl",
    "reg",
    "inf",
    "ins",
    "isp",
    "jar",
    "application",
    "appref-ms",
    "settingcontent-ms",
    "library-ms",
    "search-ms",
    "searchconnector-ms",
    "chm",
    "scf",
    "sct",
    "shb",
    "shs",
    "gadget",
    "appx",
    "appxbundle",
    "msix",
    "msixbundle",
    "diagcab",
    "xbap",
    "xll",
    "py",
    "pyw",
    "pyz",
    "pyzw",
    "pyc",
    "pyo",
    "rb",
    "rbw",
    "pl",
    "php",
    "sh",
    "bash",
    "zsh",
    "fish",
    "lua",
    "tcl",
    "ahk",
    "au3",
    "sys",
    "dll",
    "ocx",
    "drv",
    "efi",
    "mof",
    "job",
    "theme",
    "themepack",
    "desktopthemepack",
    "deskthemepack",
    "iqy",
    "slk",
    "elf",
    // Remote sessions, installers, sandboxes, Java Web Start.
    "rdp",
    "appinstaller",
    "wsb",
    "jnlp",
    // Disk images mount and their files lose the Mark of the Web.
    "iso",
    "img",
    "vhd",
    "vhdx",
    // Office files with macros: a cloned file has no Mark of the Web, so Office would run them.
    "docm",
    "dotm",
    "xlsm",
    "xltm",
    "xlam",
    "pptm",
    "potm",
    "ppam",
    "ppsm",
    "sldm",
    "one",
    "mht",
    "mhtml",
];

/// Why a target was refused.
#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum ExternalError {
    #[error("this file type can run code: it is not opened with its default app")]
    Executable,
    #[error("that program is not installed")]
    NotInstalled,
    #[error("FreeCAD is offered for STEP, IGES and BREP files only")]
    NotCad,
    /// Only other platforms say it (portability rule: an error, never an empty answer).
    #[error("not ported to this platform yet")]
    Unsupported,
    #[error("a folder opens in Explorer")]
    Folder,
    #[error("the system refused: {0}")]
    System(String),
}

/// The editor URL for a path: `<scheme>://file/C:/dir/file.txt:12:3`, every byte outside
/// letters, digits and `-._~/:` percent-encoded.
pub fn editor_url(scheme: &str, path: &Path, line: Option<u32>, column: Option<u32>) -> String {
    let p = path.to_string_lossy().replace('\\', "/");
    let mut out = format!("{scheme}://file/");
    for b in p.trim_start_matches('/').bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~' | b'/' | b':') {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    if let Some(l) = line {
        out.push_str(&format!(":{}", l.max(1)));
        if let Some(c) = column {
            out.push_str(&format!(":{}", c.max(1)));
        }
    }
    out
}

/// The default app may open this name (by its extension; no extension is fine: Windows
/// asks the user).
pub fn default_app_allowed(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    // `a.txt.` and `a.txt ` open as `a.txt` would; the guard refuses such names anyway.
    let trimmed = lower.trim_end_matches(['.', ' ']);
    match trimmed.rsplit_once('.') {
        Some((_, ext)) => !BLOCKED_EXTENSIONS.contains(&ext) && !platform::assoc_is_dangerous(ext),
        None => true,
    }
}

/// Opens `path` (a final path from the guard) with `target`. Blocking: call it off the UI
/// thread.
pub fn open(
    target: ExternalTarget,
    path: &Path,
    is_dir: bool,
    line: Option<u32>,
    column: Option<u32>,
) -> Result<(), ExternalError> {
    match target {
        ExternalTarget::Explorer => platform::show_in_explorer(path).map_err(|e| ExternalError::System(e.to_string())),
        ExternalTarget::Default => {
            if is_dir {
                return Err(ExternalError::Folder);
            }
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if !default_app_allowed(&name) {
                return Err(ExternalError::Executable);
            }
            platform::open_default(path).map_err(|e| ExternalError::System(e.to_string()))
        }
        ExternalTarget::Freecad => {
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if is_dir || !freecad::is_cad(&name) {
                return Err(ExternalError::NotCad);
            }
            let found = freecad::detect()?.ok_or(ExternalError::NotInstalled)?;
            platform::open_with(&found.program, path).map_err(|e| ExternalError::System(e.to_string()))
        }
        editor => {
            let scheme = editor.scheme().unwrap_or("vscode");
            if !handler_registered(scheme)? {
                return Err(ExternalError::NotInstalled);
            }
            let (line, column) = if is_dir { (None, None) } else { (line, column) };
            platform::open_url_handler(&editor_url(scheme, path, line, column))
                .map_err(|e| ExternalError::System(e.to_string()))
        }
    }
}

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
        AssocIsDangerous, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_OVERWRITEPROMPT,
        FOS_PATHMUSTEXIST, FileOpenDialog, FileSaveDialog, IFileOpenDialog, IFileSaveDialog, ILCreateFromPathW, ILFree,
        IShellItem, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHCreateItemFromParsingName, SHELLEXECUTEINFOW,
        SHOpenFolderAndSelectItems, SIGDN_FILESYSPATH, ShellExecuteExW,
    };
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::{HSTRING, PCWSTR, w};

    use crate::platform::{Hive, registry_value_exists};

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

    /// Whether `<scheme>:` has a handler (`HKCU` or `HKLM` `Software\Classes\<scheme>` with
    /// a `URL Protocol` value). Read only.
    pub fn url_handler_registered(scheme: &str) -> io::Result<bool> {
        let key = format!(r"Software\Classes\{scheme}");
        // A hive that cannot be read does not hide what the other one holds.
        Ok([Hive::CurrentUser, Hive::LocalMachine]
            .into_iter()
            .any(|h| registry_value_exists(h, &key, "URL Protocol").unwrap_or(false)))
    }

    /// `AssocIsDangerous(".<ext>")`.
    pub fn assoc_is_dangerous(ext: &str) -> bool {
        let assoc = HSTRING::from(format!(".{ext}"));
        // SAFETY: a valid NUL-terminated string.
        unsafe { AssocIsDangerous(&assoc) }.as_bool()
    }

    fn shell_execute(file: &[u16], no_ui: bool) -> io::Result<()> {
        let _com = Com::enter()?;
        let mut mask = SEE_MASK_NOASYNC;
        if no_ui {
            mask |= SEE_MASK_FLAG_NO_UI;
        }
        let mut info = SHELLEXECUTEINFOW {
            cbSize: u32::try_from(size_of::<SHELLEXECUTEINFOW>()).map_err(io::Error::other)?,
            fMask: mask,
            lpVerb: w!("open"),
            lpFile: PCWSTR(file.as_ptr()),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        // SAFETY: `info` and the strings it points to outlive the call.
        unsafe { ShellExecuteExW(&mut info) }.map_err(|e| io::Error::other(e.message()))
    }

    /// An editor URL, to its registered handler; no dialog if there is none.
    pub fn open_url_handler(url: &str) -> io::Result<()> {
        let w: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
        shell_execute(&w, true)
    }

    /// A document with the app Windows associates with it (Windows may ask which).
    pub fn open_default(path: &Path) -> io::Result<()> {
        if std::fs::metadata(path)?.is_dir() {
            return Err(io::Error::other("a folder"));
        }
        shell_execute(&wide(path), false)
    }

    /// Starts `program` (absolute) with `file` as its one argument, in the program's own
    /// folder (not the file's: a project could plant a DLL there).
    pub fn open_with(program: &Path, file: &Path) -> io::Result<()> {
        let parameters = quoted(file)?;
        let dir = program.parent().ok_or_else(|| io::Error::other("a program without a folder"))?;
        let (program, dir) = (wide(program), wide(dir));
        let _com = Com::enter()?;
        let mut info = SHELLEXECUTEINFOW {
            cbSize: u32::try_from(size_of::<SHELLEXECUTEINFOW>()).map_err(io::Error::other)?,
            fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
            lpVerb: w!("open"),
            lpFile: PCWSTR(program.as_ptr()),
            lpParameters: PCWSTR(parameters.as_ptr()),
            lpDirectory: PCWSTR(dir.as_ptr()),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        // SAFETY: `info` and the strings it points to outlive the call.
        unsafe { ShellExecuteExW(&mut info) }.map_err(|e| io::Error::other(e.message()))
    }

    /// One command-line argument: an absolute file path in quotes. Windows file names hold no
    /// quotes and a file's path ends with no backslash, so nothing else needs escaping; a path
    /// that breaks either rule is refused.
    pub(super) fn quoted(file: &Path) -> io::Result<Vec<u16>> {
        let w: Vec<u16> = file.as_os_str().encode_wide().collect();
        let bad = |c: &u16| *c == u16::from(b'"') || *c == 0;
        if !file.is_absolute() || w.iter().any(bad) || w.last() == Some(&u16::from(b'\\')) {
            return Err(io::Error::other("a path that cannot be an argument"));
        }
        let q = u16::from(b'"');
        Ok([q].into_iter().chain(w).chain([q, 0]).collect())
    }

    /// Opens Explorer on the item's folder with the item selected.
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

    /// The system's open dialog for one existing file, modal to `owner` (an HWND as an
    /// integer, 0 for none). Blocking with its own message loop: call it on a blocking-pool
    /// thread.
    pub fn pick_file(owner: isize, title: &str) -> io::Result<Option<PathBuf>> {
        let _com = Com::enter()?;
        // SAFETY: COM is initialized on this thread for the guard's lifetime; every
        // interface is released before it.
        unsafe {
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
            let options = dialog.GetOptions()?;
            dialog.SetOptions(options | FOS_FILEMUSTEXIST | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR)?;
            dialog.SetTitle(&HSTRING::from(title))?;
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

#[cfg(not(windows))]
pub mod platform {
    use std::io;
    use std::path::{Path, PathBuf};

    fn unsupported() -> io::Error {
        io::Error::new(io::ErrorKind::Unsupported, "not ported to this platform yet")
    }
    pub fn url_handler_registered(_scheme: &str) -> io::Result<bool> {
        Err(unsupported())
    }
    pub fn assoc_is_dangerous(_ext: &str) -> bool {
        true
    }
    pub fn open_url_handler(_url: &str) -> io::Result<()> {
        Err(unsupported())
    }
    pub fn open_default(_path: &Path) -> io::Result<()> {
        Err(unsupported())
    }
    pub fn open_with(_program: &Path, _file: &Path) -> io::Result<()> {
        Err(unsupported())
    }
    pub fn show_in_explorer(_path: &Path) -> io::Result<()> {
        Err(unsupported())
    }
    pub fn pick_file(_owner: isize, _title: &str) -> io::Result<Option<PathBuf>> {
        Err(unsupported())
    }
    pub fn save_file(_owner: isize, _folder: &Path, _name: &str) -> io::Result<Option<PathBuf>> {
        Err(unsupported())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::path::PathBuf;

    use super::*;

    #[test]
    fn editor_urls_are_percent_encoded() {
        let p = PathBuf::from(r#"C:\Users\u\My Proj\a "b"&c%.rs"#);
        let url = editor_url("vscode", &p, Some(12), Some(3));
        assert_eq!(url, "vscode://file/C:/Users/u/My%20Proj/a%20%22b%22%26c%25.rs:12:3");
        assert!(!url.contains('"') && !url.contains(' '));
        assert_eq!(editor_url("zed", &PathBuf::from(r"D:\x"), None, Some(4)), "zed://file/D:/x");
        assert_eq!(editor_url("cursor", &PathBuf::from(r"D:\x"), Some(0), None), "cursor://file/D:/x:1");
        let unicode = editor_url("vscode", &PathBuf::from(r"C:\п.txt"), None, None);
        assert_eq!(unicode, "vscode://file/C:/%D0%BF.txt");
    }

    #[test]
    fn executables_and_scripts_never_open_with_the_default_app() {
        for name in [
            "setup.exe",
            "RUN.BAT",
            "x.cmd",
            "a.ps1",
            "a.js",
            "a.vbs",
            "a.lnk",
            "a.url",
            "a.msi",
            "a.py",
            "a.hta",
            "a.scr",
            "a.cpl",
            "a.reg",
            "a.jar",
            "a.exe.",
            "a.ps1 ",
        ] {
            assert!(!default_app_allowed(name), "{name}");
        }
        for name in ["report.pdf", "photo.JPG", "clip.mp4", "notes.txt", "doc.docx", "README"] {
            assert!(default_app_allowed(name), "{name}");
        }
    }

    #[test]
    fn folders_and_blocked_types_are_refused_before_anything_runs() {
        let p = PathBuf::from(r"C:\nowhere\tool.exe");
        assert_eq!(open(ExternalTarget::Default, &p, false, None, None), Err(ExternalError::Executable));
        assert_eq!(
            open(ExternalTarget::Default, &PathBuf::from(r"C:\nowhere"), true, None, None),
            Err(ExternalError::Folder)
        );
        assert_eq!(ExternalTarget::Vscode.scheme(), Some("vscode"));
        assert_eq!(ExternalTarget::Explorer.scheme(), None);
    }

    #[cfg(windows)]
    #[test]
    fn the_editors_are_listed_once_each_and_the_answer_stays() {
        let found = apps().unwrap();
        let targets: Vec<_> = found.iter().map(|a| a.target).collect();
        assert_eq!(targets, [ExternalTarget::Vscode, ExternalTarget::Cursor, ExternalTarget::Zed]);
        assert_eq!(apps().unwrap(), found);
        for app in found {
            let there = platform::url_handler_registered(app.target.scheme().unwrap()).unwrap();
            assert_eq!(app.installed, there, "{:?}", app.target);
        }
        assert!(!platform::url_handler_registered("monolith-no-such-handler").unwrap());
    }

    #[cfg(not(windows))]
    #[test]
    fn the_editors_are_not_looked_for_where_it_is_not_ported() {
        assert_eq!(apps(), Err(ExternalError::Unsupported));
    }

    #[test]
    fn freecad_gets_cad_files_only() {
        for name in ["part.py", "macro.FCMacro", "doc.FCStd", "a.stl", "a.step.exe"] {
            let p = PathBuf::from(r"C:\nowhere").join(name);
            assert_eq!(open(ExternalTarget::Freecad, &p, false, None, None), Err(ExternalError::NotCad), "{name}");
        }
        let folder = PathBuf::from(r"C:\nowhere\a.step");
        assert_eq!(open(ExternalTarget::Freecad, &folder, true, None, None), Err(ExternalError::NotCad));
    }

    #[cfg(windows)]
    #[test]
    fn the_file_is_one_quoted_argument() {
        let text =
            |p: &str| platform::quoted(&PathBuf::from(p)).map(|w| String::from_utf16(&w[..w.len() - 1]).unwrap());
        assert_eq!(text(r"C:\My Parts\a & b %x%.step").unwrap(), r#""C:\My Parts\a & b %x%.step""#);
        assert_eq!(text(r"C:\-c.step").unwrap(), r#""C:\-c.step""#, "an absolute path never reads as an option");
        for bad in [r#"C:\a" --run "b.step"#, r"a.step", r"C:\dir\"] {
            assert!(text(bad).is_err(), "{bad}");
        }
    }
}
