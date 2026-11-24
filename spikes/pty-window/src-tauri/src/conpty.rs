//! Minimal ConPTY host written against the Win32 API (spike S1; the base for
//! monolith-pty per ADR 0002).
//!
//! - conpty.dll is loaded by absolute path (no DLL search-order lookup), and the bundled
//!   OpenConsole.exe it needs must be present; otherwise spawning fails instead of
//!   silently falling back to the inbox conhost.
//! - The program is started by absolute path (lpApplicationName) with an explicit,
//!   caller-built environment block: nothing is inherited from this process
//!   (docs/brief.md Appendix B.1, hard constraint 3).
//! - The child joins a kill-on-close Job Object atomically at creation
//!   (PROC_THREAD_ATTRIBUTE_JOB_LIST), so every CreateProcess descendant is in the job
//!   from its first instruction (no assign-after-spawn race). Processes created on the
//!   child's behalf by brokers (WMI Win32_Process.Create, Task Scheduler, COM servers,
//!   elevation, services) are not in the job; with `breakaway_ok`, children created with
//!   CREATE_BREAKAWAY_FROM_JOB leave it.
//! - Spawns are serialized by a process-wide lock: conpty.dll creates the console host
//!   with inheritable handle duplicates, which a concurrent CreateProcess with
//!   bInheritHandles = TRUE on another thread could otherwise pick up.

use std::ffi::c_void;
use std::fs::File;
use std::io::{Read, Write};
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, IntoRawHandle, OwnedHandle};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use anyhow::{Context, Result, anyhow, bail};
use windows::Win32::Foundation::{HANDLE, HMODULE, WAIT_OBJECT_0};
use windows::Win32::System::Console::{COORD, HPCON};
use windows::Win32::System::JobObjects::{
    CreateJobObjectW, JOB_OBJECT_LIMIT_BREAKAWAY_OK, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation, SetInformationJobObject,
};
use windows::Win32::System::LibraryLoader::{
    GetProcAddress, LOAD_LIBRARY_SEARCH_SYSTEM32, LOAD_WITH_ALTERED_SEARCH_PATH, LoadLibraryExW,
};
use windows::Win32::System::Pipes::CreatePipe;
use windows::Win32::System::Threading::{
    CREATE_UNICODE_ENVIRONMENT, CreateProcessW, DeleteProcThreadAttributeList, EXTENDED_STARTUPINFO_PRESENT,
    GetExitCodeProcess, InitializeProcThreadAttributeList, LPPROC_THREAD_ATTRIBUTE_LIST,
    PROC_THREAD_ATTRIBUTE_JOB_LIST, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, PROCESS_INFORMATION,
    STARTF_USESTDHANDLES, STARTUPINFOEXW, UpdateProcThreadAttribute, WaitForSingleObject,
};
use windows::core::{HRESULT, PCSTR, PCWSTR, PWSTR};

/// The only CreatePseudoConsole flag both the inbox (Windows 11 26100) and the bundled
/// ConPTY 1.25 honour. Other values differ between them (for example 0x8 is a glyph-width
/// mode in conpty.h 1.25), so they are not defined here.
#[allow(dead_code)]
pub const PSEUDOCONSOLE_INHERIT_CURSOR: u32 = 0x1;

type CreateFn = unsafe extern "system" fn(COORD, HANDLE, HANDLE, u32, *mut HPCON) -> HRESULT;
type ResizeFn = unsafe extern "system" fn(HPCON, COORD) -> HRESULT;
type CloseFn = unsafe extern "system" fn(HPCON);

static SPAWN_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug)]
pub enum Source {
    /// kernel32.dll from System32 (the inbox ConPTY and conhost.exe).
    Inbox,
    /// A sideloaded conpty.dll at this absolute path (OpenConsole.exe next to it or in
    /// `<dir>\<arch>\`).
    Bundled(PathBuf),
}

#[derive(Clone, Copy)]
struct Funcs {
    create: CreateFn,
    resize: ResizeFn,
    close: CloseFn,
}

fn wide(s: &std::ffi::OsStr) -> Vec<u16> {
    s.encode_wide().chain(std::iter::once(0)).collect()
}

fn native_arch_dir() -> &'static str {
    let arch = std::env::var("PROCESSOR_ARCHITEW6432").or_else(|_| std::env::var("PROCESSOR_ARCHITECTURE")).unwrap_or_default();
    if arch.eq_ignore_ascii_case("ARM64") { "arm64" } else if arch.eq_ignore_ascii_case("x86") { "x86" } else { "x64" }
}

fn load(source: &Source) -> Result<(Funcs, String)> {
    unsafe {
        let (module, prefix, label): (HMODULE, &str, String) = match source {
            Source::Inbox => {
                let name = wide(std::ffi::OsStr::new("kernel32.dll"));
                let m = LoadLibraryExW(PCWSTR(name.as_ptr()), None, LOAD_LIBRARY_SEARCH_SYSTEM32).context("LoadLibraryExW(kernel32.dll)")?;
                (m, "", "inbox (kernel32.dll, conhost.exe)".to_string())
            }
            Source::Bundled(path) => {
                if !path.is_absolute() {
                    bail!("conpty.dll path must be absolute: {}", path.display());
                }
                let dir = path.parent().context("conpty.dll has no folder")?;
                let host = [dir.join("OpenConsole.exe"), dir.join(native_arch_dir()).join("OpenConsole.exe")]
                    .into_iter()
                    .find(|p| p.is_file())
                    .ok_or_else(|| anyhow!("OpenConsole.exe not found next to {} or in its {} folder", path.display(), native_arch_dir()))?;
                let name = wide(path.as_os_str());
                let m = LoadLibraryExW(PCWSTR(name.as_ptr()), None, LOAD_WITH_ALTERED_SEARCH_PATH)
                    .with_context(|| format!("LoadLibraryExW({})", path.display()))?;
                (m, "Conpty", format!("bundled ({}, host {})", path.display(), host.display()))
            }
        };
        let get = |name: &str| -> Result<unsafe extern "system" fn() -> isize> {
            let full = format!("{prefix}{name}\0");
            GetProcAddress(module, PCSTR(full.as_ptr())).ok_or_else(|| anyhow!("missing export {prefix}{name}"))
        };
        let funcs = Funcs {
            create: std::mem::transmute::<unsafe extern "system" fn() -> isize, CreateFn>(get("CreatePseudoConsole")?),
            resize: std::mem::transmute::<unsafe extern "system" fn() -> isize, ResizeFn>(get("ResizePseudoConsole")?),
            close: std::mem::transmute::<unsafe extern "system" fn() -> isize, CloseFn>(get("ClosePseudoConsole")?),
        };
        Ok((funcs, label))
    }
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

/// Builds a CREATE_UNICODE_ENVIRONMENT block: entries sorted case-insensitively, each
/// `NAME=VALUE\0`, terminated by an extra `\0`.
pub fn environment_block(env: &[(String, String)]) -> Result<Vec<u16>> {
    let mut entries: Vec<&(String, String)> = env.iter().collect();
    entries.sort_by_key(|(k, _)| k.to_uppercase());
    let mut block = Vec::new();
    for (k, v) in entries {
        if k.is_empty() || k.contains('=') || k.contains('\0') || v.contains('\0') {
            bail!("invalid environment entry {k:?}");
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

pub struct Spawn<'a> {
    pub source: Source,
    pub flags: u32,
    pub cols: u16,
    pub rows: u16,
    /// Absolute path of the program (passed as lpApplicationName; no PATH search).
    pub program: &'a Path,
    pub args: &'a [String],
    /// The complete child environment. Nothing is inherited.
    pub env: &'a [(String, String)],
    pub cwd: Option<&'a Path>,
    /// Put the child into a new kill-on-close Job Object at creation.
    pub job: bool,
    /// Allow the job's processes to break away (CREATE_BREAKAWAY_FROM_JOB).
    pub breakaway_ok: bool,
}

/// Closes the pseudo console on drop (error paths and normal shutdown).
struct PconGuard {
    close: CloseFn,
    hpc: HPCON,
}

impl Drop for PconGuard {
    fn drop(&mut self) {
        if self.hpc.0 != 0 {
            unsafe { (self.close)(self.hpc) };
        }
    }
}

/// Frees an initialized attribute list on drop.
struct AttrList {
    buf: Vec<u8>,
    initialized: bool,
}

impl AttrList {
    fn ptr(&mut self) -> LPPROC_THREAD_ATTRIBUTE_LIST {
        LPPROC_THREAD_ATTRIBUTE_LIST(self.buf.as_mut_ptr() as *mut c_void)
    }
}

impl Drop for AttrList {
    fn drop(&mut self) {
        if self.initialized {
            unsafe { DeleteProcThreadAttributeList(LPPROC_THREAD_ATTRIBUTE_LIST(self.buf.as_mut_ptr() as *mut c_void)) };
        }
    }
}

fn owned(h: HANDLE) -> OwnedHandle {
    unsafe { OwnedHandle::from_raw_handle(h.0) }
}

fn handle(h: &OwnedHandle) -> HANDLE {
    HANDLE(h.as_raw_handle())
}

pub struct Pty {
    funcs: Funcs,
    console: Option<PconGuard>,
    input: File,
    output: Option<File>,
    process: OwnedHandle,
    pub pid: u32,
    job: Option<OwnedHandle>,
    pub label: String,
}

unsafe impl Send for Pty {}

impl Pty {
    pub fn spawn(spec: &Spawn<'_>) -> Result<Pty> {
        if !spec.program.is_absolute() || !spec.program.is_file() {
            bail!("program must be an existing absolute path: {}", spec.program.display());
        }
        let (funcs, label) = load(&spec.source)?;
        let env_block = environment_block(spec.env)?;
        let _lock = SPAWN_LOCK.lock().unwrap_or_else(|p| p.into_inner());
        unsafe {
            // Pipes: we write to in_write, the pseudo console reads in_read;
            // the pseudo console writes out_write, we read out_read.
            let (mut r, mut w) = (HANDLE::default(), HANDLE::default());
            CreatePipe(&mut r, &mut w, None, 0).context("CreatePipe(input)")?;
            let (in_read, in_write) = (owned(r), owned(w));
            CreatePipe(&mut r, &mut w, None, 0).context("CreatePipe(output)")?;
            let (out_read, out_write) = (owned(r), owned(w));

            let mut hpc = HPCON::default();
            let size = COORD { X: spec.cols as i16, Y: spec.rows as i16 };
            let hr = (funcs.create)(size, handle(&in_read), handle(&out_write), spec.flags, &mut hpc);
            // The pseudo console holds its own duplicates of these ends.
            drop(in_read);
            drop(out_write);
            if hr.is_err() {
                bail!("CreatePseudoConsole failed: {hr:?}");
            }
            let console = PconGuard { close: funcs.close, hpc };

            let job = if spec.job {
                let job = owned(CreateJobObjectW(None, PCWSTR::null()).context("CreateJobObjectW")?);
                let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                if spec.breakaway_ok {
                    info.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_BREAKAWAY_OK;
                }
                SetInformationJobObject(
                    handle(&job),
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const c_void,
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                )
                .context("SetInformationJobObject")?;
                Some(job)
            } else {
                None
            };

            let count = if job.is_some() { 2 } else { 1 };
            let mut attr_size = 0usize;
            let _ = InitializeProcThreadAttributeList(None, count, None, &mut attr_size);
            let mut attrs = AttrList { buf: vec![0u8; attr_size], initialized: false };
            InitializeProcThreadAttributeList(Some(attrs.ptr()), count, None, &mut attr_size).context("InitializeProcThreadAttributeList")?;
            attrs.initialized = true;
            UpdateProcThreadAttribute(attrs.ptr(), 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize, Some(hpc.0 as *const c_void), size_of::<HPCON>(), None, None)
                .context("UpdateProcThreadAttribute(PSEUDOCONSOLE)")?;
            // The job handle array must stay alive until CreateProcessW returns.
            let job_list: [HANDLE; 1] = [job.as_ref().map(handle).unwrap_or_default()];
            if job.is_some() {
                UpdateProcThreadAttribute(attrs.ptr(), 0, PROC_THREAD_ATTRIBUTE_JOB_LIST as usize, Some(job_list.as_ptr() as *const c_void), size_of::<HANDLE>(), None, None)
                    .context("UpdateProcThreadAttribute(JOB_LIST)")?;
            }

            let mut si = STARTUPINFOEXW::default();
            si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
            // Do not let the child inherit this process's (possibly redirected) stdio.
            si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
            si.StartupInfo.hStdInput = HANDLE(-1isize as *mut c_void);
            si.StartupInfo.hStdOutput = HANDLE(-1isize as *mut c_void);
            si.StartupInfo.hStdError = HANDLE(-1isize as *mut c_void);
            si.lpAttributeList = attrs.ptr();

            let program_w = wide(spec.program.as_os_str());
            let line = std::iter::once(quote_arg(&spec.program.to_string_lossy())).chain(spec.args.iter().map(|a| quote_arg(a))).collect::<Vec<_>>().join(" ");
            let mut cmdline: Vec<u16> = line.encode_utf16().chain(std::iter::once(0)).collect();
            let cwd_w = spec.cwd.map(|c| wide(c.as_os_str()));
            let mut pi = PROCESS_INFORMATION::default();
            CreateProcessW(
                PCWSTR(program_w.as_ptr()),
                Some(PWSTR(cmdline.as_mut_ptr())),
                None,
                None,
                false,
                EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
                Some(env_block.as_ptr() as *const c_void),
                cwd_w.as_ref().map(|w| PCWSTR(w.as_ptr())).unwrap_or(PCWSTR::null()),
                &si.StartupInfo,
                &mut pi,
            )
            .with_context(|| format!("CreateProcessW({line})"))?;
            drop(owned(pi.hThread));
            drop(attrs);

            Ok(Pty {
                funcs,
                console: Some(console),
                input: File::from_raw_handle(in_write.into_raw_handle()),
                output: Some(File::from_raw_handle(out_read.into_raw_handle())),
                process: owned(pi.hProcess),
                pid: pi.dwProcessId,
                job,
                label,
            })
        }
    }

    /// The read side; call once and read it on its own thread.
    pub fn take_reader(&mut self) -> Option<File> {
        self.output.take()
    }

    pub fn write(&mut self, bytes: &[u8]) -> Result<()> {
        self.input.write_all(bytes)?;
        self.input.flush()?;
        Ok(())
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        let Some(c) = &self.console else { bail!("pseudo console already closed") };
        let hr = unsafe { (self.funcs.resize)(c.hpc, COORD { X: cols as i16, Y: rows as i16 }) };
        if hr.is_err() {
            bail!("ResizePseudoConsole failed: {hr:?}");
        }
        Ok(())
    }

    /// Waits up to `ms` for the child; returns its exit code if it exited.
    pub fn wait(&self, ms: u32) -> Option<u32> {
        unsafe {
            if WaitForSingleObject(handle(&self.process), ms) == WAIT_OBJECT_0 {
                let mut code = 0u32;
                if GetExitCodeProcess(handle(&self.process), &mut code).is_ok() {
                    return Some(code);
                }
            }
            None
        }
    }

    /// Closes the pseudo console (the console host then ends the session). ConPTY keeps
    /// the output pipe open until this is called, even after the child has exited.
    pub fn close_console(&mut self) {
        self.console.take();
    }

    pub fn has_job(&self) -> bool {
        self.job.is_some()
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        // Close the console before the job: the job handle's close kills the tree.
        self.console.take();
        self.job.take();
    }
}

/// Reads everything from `reader` and sends chunks to `tx` until EOF or error.
pub fn pump(mut reader: File, tx: std::sync::mpsc::Sender<Vec<u8>>) {
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        match reader.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if tx.send(buf[..n].to_vec()).is_err() {
                    break;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn environment_block_is_sorted_and_terminated() {
        let block = environment_block(&[("b".into(), "2".into()), ("A".into(), "1".into())]).unwrap();
        let text = String::from_utf16(&block).unwrap();
        assert_eq!(text, "A=1\0b=2\0\0");
        assert!(environment_block(&[("x=y".into(), "1".into())]).is_err());
        assert_eq!(environment_block(&[]).unwrap(), vec![0, 0]);
    }

    #[test]
    fn quoting_round_trips_through_argv_rules() {
        assert_eq!(quote_arg("plain"), "plain");
        assert_eq!(quote_arg("a b"), "\"a b\"");
        assert_eq!(quote_arg("x\"y"), "\"x\\\"y\"");
        assert_eq!(quote_arg("c:\\dir\\"), "c:\\dir\\");
        assert_eq!(quote_arg("c:\\my dir\\"), "\"c:\\my dir\\\\\"");
        assert_eq!(quote_arg(""), "\"\"");
    }
}
