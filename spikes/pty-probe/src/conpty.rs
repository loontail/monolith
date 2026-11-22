//! Minimal ConPTY host written against the Win32 API (spike S1).
//!
//! Differences from portable-pty 0.9 that this spike evaluates:
//! - conpty.dll is loaded by absolute path (no DLL search-order lookup);
//! - the child joins a Job Object atomically at creation
//!   (PROC_THREAD_ATTRIBUTE_JOB_LIST), so no grandchild escapes the job;
//! - CreatePseudoConsole flags are chosen by the caller.

use std::ffi::c_void;
use std::fs::File;
use std::io::{Read, Write};
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::FromRawHandle;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, anyhow, bail};
use windows::Win32::Foundation::{CloseHandle, HANDLE, HMODULE, WAIT_OBJECT_0};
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
    CreateProcessW, DeleteProcThreadAttributeList, EXTENDED_STARTUPINFO_PRESENT,
    CREATE_UNICODE_ENVIRONMENT, GetExitCodeProcess, InitializeProcThreadAttributeList,
    LPPROC_THREAD_ATTRIBUTE_LIST, PROC_THREAD_ATTRIBUTE_JOB_LIST,
    PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, PROCESS_INFORMATION, STARTF_USESTDHANDLES,
    STARTUPINFOEXW, UpdateProcThreadAttribute, WaitForSingleObject,
};
use windows::core::{HRESULT, PCSTR, PCWSTR, PWSTR};

pub const PSEUDOCONSOLE_INHERIT_CURSOR: u32 = 0x1;
pub const PSEUDOCONSOLE_RESIZE_QUIRK: u32 = 0x2;
pub const PSEUDOCONSOLE_WIN32_INPUT_MODE: u32 = 0x4;
pub const PSEUDOCONSOLE_PASSTHROUGH_MODE: u32 = 0x8;

type CreateFn = unsafe extern "system" fn(COORD, HANDLE, HANDLE, u32, *mut HPCON) -> HRESULT;
type ResizeFn = unsafe extern "system" fn(HPCON, COORD) -> HRESULT;
type CloseFn = unsafe extern "system" fn(HPCON);

#[derive(Clone, Debug)]
pub enum Source {
    /// kernel32.dll from System32 (the inbox ConPTY and conhost.exe).
    Inbox,
    /// A sideloaded conpty.dll at this absolute path (OpenConsole.exe in `<dir>\x64\`).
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

fn load(source: &Source) -> Result<(Funcs, String)> {
    unsafe {
        let (module, prefix, label): (HMODULE, &str, String) = match source {
            Source::Inbox => {
                let name = wide(std::ffi::OsStr::new("kernel32.dll"));
                let m = LoadLibraryExW(PCWSTR(name.as_ptr()), None, LOAD_LIBRARY_SEARCH_SYSTEM32)
                    .context("LoadLibraryExW(kernel32.dll)")?;
                (m, "", "inbox (kernel32.dll)".to_string())
            }
            Source::Bundled(path) => {
                if !path.is_absolute() {
                    bail!("conpty.dll path must be absolute: {}", path.display());
                }
                let name = wide(path.as_os_str());
                let m = LoadLibraryExW(PCWSTR(name.as_ptr()), None, LOAD_WITH_ALTERED_SEARCH_PATH)
                    .with_context(|| format!("LoadLibraryExW({})", path.display()))?;
                (m, "Conpty", format!("bundled ({})", path.display()))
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

pub struct Spawn<'a> {
    pub source: Source,
    pub flags: u32,
    pub cols: u16,
    pub rows: u16,
    /// Full command line (program and arguments), already quoted.
    pub command_line: String,
    pub cwd: Option<&'a Path>,
    /// Put the child into a new kill-on-close Job Object at creation.
    pub job: bool,
    /// Allow the job's processes to break away (CREATE_BREAKAWAY_FROM_JOB).
    pub breakaway_ok: bool,
}

pub struct Pty {
    funcs: Funcs,
    hpc: HPCON,
    input: File,
    output: Option<File>,
    process: HANDLE,
    pub pid: u32,
    job: Option<HANDLE>,
    pub label: String,
}

unsafe impl Send for Pty {}

impl Pty {
    pub fn spawn(spec: &Spawn<'_>) -> Result<Pty> {
        let (funcs, label) = load(&spec.source)?;
        unsafe {
            // Pipes: we write to in_write, the pseudo console reads in_read;
            // the pseudo console writes out_write, we read out_read.
            let (mut in_read, mut in_write) = (HANDLE::default(), HANDLE::default());
            let (mut out_read, mut out_write) = (HANDLE::default(), HANDLE::default());
            CreatePipe(&mut in_read, &mut in_write, None, 0).context("CreatePipe(input)")?;
            CreatePipe(&mut out_read, &mut out_write, None, 0).context("CreatePipe(output)")?;

            let mut hpc = HPCON::default();
            let size = COORD { X: spec.cols as i16, Y: spec.rows as i16 };
            let hr = (funcs.create)(size, in_read, out_write, spec.flags, &mut hpc);
            // The pseudo console holds its own duplicates of these ends.
            let _ = CloseHandle(in_read);
            let _ = CloseHandle(out_write);
            if hr.is_err() {
                bail!("CreatePseudoConsole failed: {hr:?}");
            }

            let job = if spec.job {
                let job = CreateJobObjectW(None, PCWSTR::null()).context("CreateJobObjectW")?;
                let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                if spec.breakaway_ok {
                    info.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_BREAKAWAY_OK;
                }
                SetInformationJobObject(
                    job,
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
            let mut attr_buf = vec![0u8; attr_size];
            let attrs = LPPROC_THREAD_ATTRIBUTE_LIST(attr_buf.as_mut_ptr() as *mut c_void);
            InitializeProcThreadAttributeList(Some(attrs), count, None, &mut attr_size)
                .context("InitializeProcThreadAttributeList")?;
            UpdateProcThreadAttribute(
                attrs,
                0,
                PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize,
                Some(hpc.0 as *const c_void),
                size_of::<HPCON>(),
                None,
                None,
            )
            .context("UpdateProcThreadAttribute(PSEUDOCONSOLE)")?;
            let job_list: [HANDLE; 1] = [job.unwrap_or_default()];
            if job.is_some() {
                UpdateProcThreadAttribute(
                    attrs,
                    0,
                    PROC_THREAD_ATTRIBUTE_JOB_LIST as usize,
                    Some(job_list.as_ptr() as *const c_void),
                    size_of::<HANDLE>(),
                    None,
                    None,
                )
                .context("UpdateProcThreadAttribute(JOB_LIST)")?;
            }

            let mut si = STARTUPINFOEXW::default();
            si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
            // Do not let the child inherit this process's (possibly redirected) stdio.
            si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
            si.StartupInfo.hStdInput = HANDLE(-1isize as *mut c_void);
            si.StartupInfo.hStdOutput = HANDLE(-1isize as *mut c_void);
            si.StartupInfo.hStdError = HANDLE(-1isize as *mut c_void);
            si.lpAttributeList = attrs;

            let mut cmdline: Vec<u16> = spec.command_line.encode_utf16().chain(std::iter::once(0)).collect();
            let cwd_w = spec.cwd.map(|c| wide(c.as_os_str()));
            let mut pi = PROCESS_INFORMATION::default();
            let created = CreateProcessW(
                PCWSTR::null(),
                Some(PWSTR(cmdline.as_mut_ptr())),
                None,
                None,
                false,
                EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
                None,
                cwd_w.as_ref().map(|w| PCWSTR(w.as_ptr())).unwrap_or(PCWSTR::null()),
                &si.StartupInfo,
                &mut pi,
            );
            DeleteProcThreadAttributeList(attrs);
            drop(attr_buf);
            if let Err(e) = created {
                (funcs.close)(hpc);
                if let Some(j) = job {
                    let _ = CloseHandle(j);
                }
                let _ = CloseHandle(in_write);
                let _ = CloseHandle(out_read);
                return Err(anyhow!("CreateProcessW({}) failed: {e}", spec.command_line));
            }
            let _ = CloseHandle(pi.hThread);

            Ok(Pty {
                funcs,
                hpc,
                input: File::from_raw_handle(in_write.0),
                output: Some(File::from_raw_handle(out_read.0)),
                process: pi.hProcess,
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
        let hr = unsafe { (self.funcs.resize)(self.hpc, COORD { X: cols as i16, Y: rows as i16 }) };
        if hr.is_err() {
            bail!("ResizePseudoConsole failed: {hr:?}");
        }
        Ok(())
    }

    /// Waits up to `ms` for the child; returns its exit code if it exited.
    pub fn wait(&self, ms: u32) -> Option<u32> {
        unsafe {
            if WaitForSingleObject(self.process, ms) == WAIT_OBJECT_0 {
                let mut code = 0u32;
                if GetExitCodeProcess(self.process, &mut code).is_ok() {
                    return Some(code);
                }
            }
            None
        }
    }

    /// Closes the pseudo console (the console host then ends the session).
    pub fn close_console(&mut self) {
        if !self.hpc.is_invalid() && self.hpc.0 != 0 {
            unsafe { (self.funcs.close)(self.hpc) };
            self.hpc = HPCON::default();
        }
    }

    pub fn has_job(&self) -> bool {
        self.job.is_some()
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        self.close_console();
        unsafe {
            let _ = CloseHandle(self.process);
            if let Some(j) = self.job.take() {
                let _ = CloseHandle(j);
            }
        }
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
