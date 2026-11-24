//! Office files shown as PDF through the user's own LibreOffice (W5-05; ide-program §2.6):
//! old formats the previews do not read (DOC, PPT, RTF), and the real page layout of the
//! others. Nothing is bundled.
//!
//! - **Only on a click.** `office_convert` is called by a button and by nothing else (C4);
//!   `office_status` looks for the program's file and starts nothing.
//! - **A copy.** The guard reads the file; LibreOffice gets a copy named `document.<ext>` in a
//!   folder of its own under the temp folder, so no text of the file's name or path reaches a
//!   command line, and the original is never opened by it.
//! - **A throwaway profile** (`-env:UserInstallation`) with macros off, active content off,
//!   links in documents never updated and a proxy that answers nothing, so the user's
//!   LibreOffice settings are neither read nor changed and a document cannot load a remote
//!   picture.
//! - **Bounded.** One conversion at a time, 90 seconds, in a kill-on-close job, with the user's
//!   default environment minus Claude's and Monolith's names.
//! - The PDF becomes a read-only root of its own for the PDF viewer frame (ADR 0022) and is
//!   deleted when the tab closes.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, SystemTime};

use monolith_core::RootId;
use monolith_core::workspace::{FsErrorCode, RootInfo, RootKind};
use monolith_lsp_manager::launch::server_env;
use monolith_pty::process::{PipeChild, PipeConfig};
use monolith_workspace::{RootSpec, Workspace};
use serde::Serialize;
use tauri::State;

use crate::runtime::{CommandError, CommandErrorKind};
use crate::workspace::{blocking, fs_error};

/// The largest file converted, and the largest PDF taken back.
const INPUT_CAP: u64 = 64 << 20;
const OUTPUT_CAP: u64 = 256 << 20;
const TIME: Duration = Duration::from_secs(90);
/// Folders a run that ended badly left are removed after this.
const STALE: Duration = Duration::from_secs(24 * 60 * 60);
const PREFIX: &str = "monolith-office-";

/// What LibreOffice is asked to convert.
const EXTENSIONS: &[&str] = &[
    "doc", "dot", "docx", "docm", "dotx", "dotm", "odt", "ott", "rtf", "ppt", "pps", "pot", "pptx", "pptm", "ppsx",
    "potx", "odp", "otp",
];

/// Settings of the throwaway profile: macros and active content off, links never updated,
/// nothing reported, no wizard, and a dead proxy.
const SETTINGS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>2</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>2</value></prop></item>
<item oor:path="/org.openoffice.Inet/Settings"><prop oor:name="ooInetProxyType" oor:op="fuse"><value>2</value></prop></item>
<item oor:path="/org.openoffice.Inet/Settings"><prop oor:name="ooInetHTTPProxyName" oor:op="fuse"><value>127.0.0.1</value></prop></item>
<item oor:path="/org.openoffice.Inet/Settings"><prop oor:name="ooInetHTTPProxyPort" oor:op="fuse"><value>9</value></prop></item>
<item oor:path="/org.openoffice.Inet/Settings"><prop oor:name="ooInetHTTPSProxyName" oor:op="fuse"><value>127.0.0.1</value></prop></item>
<item oor:path="/org.openoffice.Inet/Settings"><prop oor:name="ooInetHTTPSProxyPort" oor:op="fuse"><value>9</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="CollectUsageInformation" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="CrashReport" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Setup/Office"><prop oor:name="ooSetupInstCompleted" oor:op="fuse"><value>true</value></prop></item>
</oor:items>
"#;

/// Whether the user's LibreOffice is there.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OfficeStatus {
    pub installed: bool,
}

/// A program and the arguments before LibreOffice's own (tests start a stand-in).
#[derive(Clone, Debug)]
struct Program {
    exe: PathBuf,
    lead: Vec<String>,
}

pub struct Office {
    find: Box<dyn Fn() -> Option<Program> + Send + Sync>,
    env: Box<dyn Fn() -> Vec<(String, String)> + Send + Sync>,
    temp: PathBuf,
    time: Duration,
    stale: Duration,
    /// One conversion at a time.
    busy: Mutex<()>,
    /// The folder of each PDF root.
    made: Mutex<HashMap<RootId, (String, PathBuf)>>,
    /// Processes started.
    spawned: AtomicU32,
}

/// Where LibreOffice installs itself.
fn candidates(env: &[(String, String)]) -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"]
            .iter()
            .filter_map(|n| env.iter().find(|(k, _)| k.eq_ignore_ascii_case(n)))
            .flat_map(|(_, v)| {
                let dir = Path::new(v).join("LibreOffice").join("program");
                // The console launcher waits for the conversion.
                [dir.join("soffice.com"), dir.join("soffice.exe")]
            })
            .collect()
    }
    #[cfg(not(windows))]
    {
        let _ = env;
        vec![
            PathBuf::from("/Applications/LibreOffice.app/Contents/MacOS/soffice"),
            PathBuf::from("/usr/bin/soffice"),
            PathBuf::from("/usr/local/bin/soffice"),
        ]
    }
}

fn base_env() -> Vec<(String, String)> {
    let base = monolith_adapter_claude::env::user_default_environment().unwrap_or_else(|_| {
        std::env::vars_os().map(|(k, v)| (k.to_string_lossy().into_owned(), v.to_string_lossy().into_owned())).collect()
    });
    // Without Claude's, Anthropic's and Monolith's names, as for language servers.
    server_env(&base, &[])
}

/// `file:///C:/…` of a path, percent-encoded.
fn file_url(p: &Path) -> String {
    let mut out = String::from("file://");
    let s = p.to_string_lossy().replace('\\', "/");
    if !s.starts_with('/') {
        out.push('/');
    }
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'/' | b':' | b'.' | b'-' | b'_' | b'~') {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn failed(message: &'static str, code: &'static str) -> CommandError {
    CommandError::refused(code, message)
}

impl Office {
    pub fn new() -> Office {
        Office {
            find: Box::new(|| {
                // A file, not a link to one.
                let plain = |p: &PathBuf| std::fs::symlink_metadata(p).is_ok_and(|m| m.is_file());
                let exe = candidates(&base_env()).into_iter().find(plain)?;
                Some(Program { exe, lead: Vec::new() })
            }),
            env: Box::new(base_env),
            temp: std::env::temp_dir(),
            time: TIME,
            stale: STALE,
            busy: Mutex::new(()),
            made: Mutex::new(HashMap::new()),
            spawned: AtomicU32::new(0),
        }
    }

    /// Removes folders an earlier run left.
    pub fn sweep(&self) {
        let Ok(list) = std::fs::read_dir(&self.temp) else { return };
        for e in list.flatten() {
            let ours = e.file_name().to_string_lossy().starts_with(PREFIX);
            let real_dir = e.file_type().is_ok_and(|t| t.is_dir());
            let old = e
                .metadata()
                .and_then(|m| m.modified())
                .is_ok_and(|t| SystemTime::now().duration_since(t).is_ok_and(|d| d > self.stale));
            if ours && real_dir && old {
                let _ = std::fs::remove_dir_all(e.path());
            }
        }
    }

    fn status(&self) -> OfficeStatus {
        OfficeStatus { installed: (self.find)().is_some() }
    }

    /// Converts a copy of the file; the PDF's read-only root.
    fn convert(&self, ws: &Workspace, root: &RootId, path: &str) -> Result<RootInfo, CommandError> {
        let program = (self.find)().ok_or_else(|| failed("LibreOffice is not installed", "notInstalled"))?;
        let Ok(_one) = self.busy.try_lock() else {
            return Err(failed("another file is being converted", "busy"));
        };
        let (ext, bytes) = ws.office_source(root, path, INPUT_CAP).map_err(fs_error)?;
        if !EXTENSIONS.contains(&ext.as_str()) {
            return Err(fs_error(FsErrorCode::Unsupported));
        }
        let dir = self.folder()?;
        let result = self.run(&program, &dir, &ext, &bytes).and_then(|pdf| {
            let scope = format!("office:{}", dir.file_name().unwrap_or_default().to_string_lossy());
            let info = ws
                .add_root(RootSpec { kind: RootKind::Pick, path: pdf, scope: scope.clone(), read_only: true })
                .map_err(fs_error)?;
            let mut made = self.made.lock().unwrap_or_else(PoisonError::into_inner);
            made.insert(info.id.clone(), (scope, dir.clone()));
            Ok(info)
        });
        if result.is_err() {
            let _ = std::fs::remove_dir_all(&dir);
        }
        result
    }

    /// A new folder under the temp folder.
    fn folder(&self) -> Result<PathBuf, CommandError> {
        let platform = |_: std::io::Error| {
            CommandError::new(CommandErrorKind::Platform, None, "the temp folder cannot be written")
        };
        let dir = self.temp.join(format!("{PREFIX}{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir(&dir).map_err(platform)?;
        Ok(dir)
    }

    fn run(&self, program: &Program, dir: &Path, ext: &str, bytes: &[u8]) -> Result<PathBuf, CommandError> {
        let platform = |_: std::io::Error| {
            CommandError::new(CommandErrorKind::Platform, None, "the temp folder cannot be written")
        };
        let (user, out) = (dir.join("profile").join("user"), dir.join("out"));
        std::fs::create_dir_all(&user).map_err(platform)?;
        std::fs::create_dir(&out).map_err(platform)?;
        std::fs::write(user.join("registrymodifications.xcu"), SETTINGS).map_err(platform)?;
        let input = dir.join(format!("document.{ext}"));
        std::fs::File::create_new(&input).and_then(|mut f| f.write_all(bytes)).map_err(platform)?;
        let mut args = program.lead.clone();
        args.push(format!("-env:UserInstallation={}", file_url(&dir.join("profile"))));
        args.extend(
            [
                "--headless",
                "--invisible",
                "--norestore",
                "--nolockcheck",
                "--nodefault",
                "--nologo",
                "--nofirststartwizard",
            ]
            .map(String::from),
        );
        args.extend(["--convert-to".into(), "pdf".into(), "--outdir".into()]);
        args.push(out.to_string_lossy().into_owned());
        args.push(input.to_string_lossy().into_owned());
        let config = PipeConfig::new(program.exe.clone(), args, (self.env)(), dir.to_path_buf());
        let child = PipeChild::spawn(&config).map_err(|_| {
            tracing::warn!("office: LibreOffice did not start");
            failed("LibreOffice did not start", "notStarted")
        })?;
        self.spawned.fetch_add(1, Ordering::Relaxed);
        drop(child.take_stdin());
        // What it prints names files: read so it cannot block, and dropped.
        for mut pipe in [child.take_stdout(), child.take_stderr()].into_iter().flatten() {
            std::thread::spawn(move || {
                let mut buf = [0u8; 4096];
                while pipe.read(&mut buf).is_ok_and(|n| n > 0) {}
            });
        }
        let code = child.wait(Some(self.time));
        child.terminate();
        let pdf = out.join("document.pdf");
        let size = std::fs::metadata(&pdf).map(|m| m.len()).unwrap_or(0);
        match code {
            None => Err(failed("LibreOffice took too long", "timedOut")),
            Some(_) if size == 0 => {
                tracing::warn!(code, "office: no PDF came out");
                Err(failed("LibreOffice could not convert the file", "failed"))
            }
            Some(_) if size > OUTPUT_CAP => Err(fs_error(FsErrorCode::TooLarge)),
            Some(_) => {
                let _ = std::fs::remove_file(&input);
                let _ = std::fs::remove_dir_all(dir.join("profile"));
                Ok(pdf)
            }
        }
    }

    /// The tab closed: the PDF goes.
    fn discard(&self, ws: &Workspace, root: &RootId) {
        let gone = self.made.lock().unwrap_or_else(PoisonError::into_inner).remove(root);
        if let Some((scope, dir)) = gone {
            ws.forget_scope(&scope);
            let _ = std::fs::remove_dir_all(dir);
        }
    }

    /// Deletes every PDF (the app ends).
    pub fn close(&self) {
        for (_, (_, dir)) in self.made.lock().unwrap_or_else(PoisonError::into_inner).drain() {
            let _ = std::fs::remove_dir_all(dir);
        }
    }
}

/// Whether LibreOffice is installed; starts nothing.
#[tauri::command]
#[specta::specta]
pub async fn office_status(office: State<'_, Arc<Office>>) -> Result<OfficeStatus, CommandError> {
    let office = Arc::clone(&office);
    blocking(move || Ok(office.status())).await
}

/// "Show pages" (a click): the file as PDF, as a read-only root of one file.
#[tauri::command]
#[specta::specta]
pub async fn office_convert(
    ws: State<'_, Arc<Workspace>>,
    office: State<'_, Arc<Office>>,
    root: RootId,
    path: String,
) -> Result<RootInfo, CommandError> {
    let (ws, office) = (Arc::clone(&ws), Arc::clone(&office));
    blocking(move || office.convert(&ws, &root, &path)).await
}

/// The tab with the PDF closed.
#[tauri::command]
#[specta::specta]
pub async fn office_discard(
    ws: State<'_, Arc<Workspace>>,
    office: State<'_, Arc<Office>>,
    root: RootId,
) -> Result<(), CommandError> {
    let (ws, office) = (Arc::clone(&ws), Arc::clone(&office));
    blocking(move || {
        office.discard(&ws, &root);
        Ok(())
    })
    .await
}

#[cfg(all(test, windows))]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use monolith_workspace::DenyRulesSpec;

    use super::*;

    /// A stand-in for LibreOffice: appends its arguments to `calls.txt` and writes the PDF (or
    /// does not, by the input's first bytes).
    const FAKE: &str = r#"
$line = $args -join '|'
Add-Content -LiteralPath (Join-Path $PSScriptRoot 'calls.txt') -Value $line
$names = (Get-ChildItem env: | ForEach-Object { $_.Name }) -join '|'
Set-Content -LiteralPath (Join-Path $PSScriptRoot 'env.txt') -Value $names
$out = $args[[array]::IndexOf($args, '--outdir') + 1]
$in = $args[$args.Count - 1]
$text = Get-Content -LiteralPath $in -Raw
if ($text -like 'slow*') { Start-Sleep -Seconds 30 }
if ($text -like 'good*') { Set-Content -LiteralPath (Join-Path $out 'document.pdf') -Value '%PDF-1.4 fake' }
"#;

    struct Rig {
        dir: tempfile::TempDir,
        ws: Workspace,
        root: RootId,
        office: Office,
    }

    fn rig(installed: bool) -> Rig {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("project");
        let temp = dir.path().join("temp");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::create_dir_all(&temp).unwrap();
        let fake = dir.path().join("fake.ps1");
        std::fs::write(&fake, FAKE).unwrap();
        for (name, body) in [("a.doc", "good"), ("bad & name;.rtf", "bad"), ("slow.ppt", "slow"), ("x.exe", "good")] {
            std::fs::write(project.join(name), body).unwrap();
        }
        let ws = Workspace::new(&DenyRulesSpec {
            data_root: dir.path().join("data"),
            data_root_allowed: Vec::new(),
            denied_trees: Vec::new(),
            config_dirs: Vec::new(),
            user_home: None,
            names_anywhere: Vec::new(),
            config_entry_protected: Arc::new(|_| false),
            view_only_trees: Vec::new(),
        });
        let root = ws
            .add_root(RootSpec { kind: RootKind::Project, path: project, scope: "project:p".into(), read_only: false })
            .unwrap()
            .id;
        let mut office = Office::new();
        let exe = PathBuf::from(std::env::var_os("SystemRoot").unwrap())
            .join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        let lead: Vec<String> =
            ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", &fake.to_string_lossy()].map(String::from).to_vec();
        office.find = Box::new(move || installed.then(|| Program { exe: exe.clone(), lead: lead.clone() }));
        office.temp = temp;
        Rig { dir, ws, root, office }
    }

    fn code(e: &CommandError) -> String {
        serde_json::to_value(e).unwrap()["code"].as_str().unwrap_or_default().to_string()
    }

    fn left(r: &Rig) -> usize {
        std::fs::read_dir(&r.office.temp).unwrap().count()
    }

    #[test]
    fn it_starts_only_when_asked_and_installed() {
        let r = rig(false);
        assert!(!r.office.status().installed);
        assert_eq!(code(&r.office.convert(&r.ws, &r.root, "a.doc").unwrap_err()), "notInstalled");
        let r = rig(true);
        assert!(r.office.status().installed);
        assert_eq!(r.office.spawned.load(Ordering::Relaxed), 0, "asking for the status starts nothing");
        assert!(!r.dir.path().join("calls.txt").exists());
        // Not an office file, outside the root, missing: nothing starts.
        for bad in ["x.exe", "../a.doc", "none.doc"] {
            assert!(r.office.convert(&r.ws, &r.root, bad).is_err());
        }
        assert_eq!(r.office.spawned.load(Ordering::Relaxed), 0);
        assert_eq!(left(&r), 0);
    }

    #[test]
    fn a_copy_is_converted_and_the_pdf_is_a_root_until_it_is_discarded() {
        let r = rig(true);
        let info = r.office.convert(&r.ws, &r.root, "a.doc").unwrap();
        assert_eq!(r.office.spawned.load(Ordering::Relaxed), 1);
        assert!(info.read_only && info.is_file);
        let body = r.ws.read_range(&info.id, "", 0, 100).unwrap();
        assert!(body.starts_with(b"%PDF"));
        let calls = std::fs::read_to_string(r.dir.path().join("calls.txt")).unwrap();
        assert!(calls.contains("--headless|") && calls.contains("--convert-to|pdf|--outdir|"), "{calls}");
        // (PowerShell splits `-env:…` at its colon.)
        assert!(calls.contains("UserInstallation=file:///"), "{calls}");
        assert!(!calls.contains("a.doc") && calls.trim_end().ends_with("document.doc"), "{calls}");
        let env = std::fs::read_to_string(r.dir.path().join("env.txt")).unwrap().to_ascii_uppercase();
        for bad in ["CLAUDE", "ANTHROPIC", "MONOLITH"] {
            assert!(!env.split('|').any(|n| n.starts_with(bad)), "{bad} in {env}");
        }
        // The copy and the profile are gone, the PDF is there until the tab closes.
        assert_eq!(left(&r), 1);
        r.office.discard(&r.ws, &info.id);
        assert_eq!(left(&r), 0);
        assert!(r.ws.read_range(&info.id, "", 0, 10).is_err());
        assert_eq!(r.office.spawned.load(Ordering::Relaxed), 1, "discarding starts nothing");
    }

    #[test]
    fn a_failed_or_slow_conversion_leaves_nothing() {
        let mut r = rig(true);
        assert_eq!(code(&r.office.convert(&r.ws, &r.root, "bad & name;.rtf").unwrap_err()), "failed");
        let calls = std::fs::read_to_string(r.dir.path().join("calls.txt")).unwrap();
        assert!(!calls.contains("bad & name"), "{calls}");
        assert_eq!(left(&r), 0);
        r.office.time = Duration::from_secs(4);
        assert_eq!(code(&r.office.convert(&r.ws, &r.root, "slow.ppt").unwrap_err()), "timedOut");
        assert_eq!(r.office.spawned.load(Ordering::Relaxed), 2);
    }

    #[test]
    fn old_folders_are_swept_and_others_kept() {
        let mut r = rig(true);
        for n in ["monolith-office-new", "other"] {
            std::fs::create_dir(r.office.temp.join(n)).unwrap();
        }
        let old = r.office.temp.join("monolith-office-old");
        std::fs::create_dir(&old).unwrap();
        r.office.sweep();
        // Fresh folders may belong to a conversion that runs now.
        assert!(old.exists() && r.office.temp.join("other").exists());
        r.office.stale = Duration::ZERO;
        r.office.sweep();
        assert!(!old.exists() && r.office.temp.join("other").exists());
        r.office.close();
    }

    #[test]
    fn the_profile_turns_macros_and_links_off() {
        for on in ["DisableMacrosExecution", "DisableActiveContent", "BlockUntrustedRefererLinks"] {
            assert!(SETTINGS.contains(&format!("\"{on}\" oor:op=\"fuse\"><value>true<")), "{on}");
        }
        assert!(SETTINGS.contains("\"MacroSecurityLevel\" oor:op=\"fuse\"><value>3<"));
        assert_eq!(file_url(Path::new(r"C:\a b\ы")), "file:///C:/a%20b/%D1%8B");
    }
}
