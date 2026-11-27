//! Win32 ConPTY host (ported from spikes/pty-probe/src/conpty.rs; ADR 0002).
//!
//! - `conpty.dll` is loaded by absolute path with `LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR |
//!   LOAD_LIBRARY_SEARCH_SYSTEM32`, so neither it nor its imports come from the DLL search
//!   order (ADR 0003 T13). The inbox ConPTY comes from System32's kernel32.dll.
//! - With the bundled ConPTY, `OpenConsole.exe` must exist next to `conpty.dll` or in its
//!   `<native arch>\` folder (the two places conpty.dll looks, by `IsWow64Process2`);
//!   otherwise spawning fails instead of conpty.dll silently falling back to conhost.exe.
//! - The program is started by absolute path through `lpApplicationName` (no PATH or
//!   current-directory search) with an explicit, sorted UTF-16 environment block: nothing is
//!   inherited from this process (brief Appendix B, hard constraint 3).
//! - `CreatePseudoConsole` gets no flags: only `PSEUDOCONSOLE_INHERIT_CURSOR` (0x1) means
//!   the same in both sources, and it makes ConPTY wait for a cursor report at startup.
//! - The child joins a kill-on-close Job Object atomically at creation
//!   (`PROC_THREAD_ATTRIBUTE_JOB_LIST`), so every CreateProcess descendant is in the job from
//!   its first instruction (no assign-after-spawn race). The job's real boundary: processes
//!   created on the child's behalf by brokers (WMI `Win32_Process.Create`, Task Scheduler,
//!   COM servers, elevation, services) are not in the job, and with `breakaway_ok` children
//!   created with `CREATE_BREAKAWAY_FROM_JOB` leave it. The console host (`OpenConsole.exe`
//!   or `conhost.exe`) is not in the job either; it exits when the pseudo console closes.
//! - Every handle (pipe ends, HPCON, job, process, thread, attribute list) is owned by a
//!   guard, so error paths leak nothing.
//! - Spawning holds [`crate::spawn_lock`]: conpty.dll creates the console host with
//!   inheritable handle duplicates, which a concurrent CreateProcess with
//!   `bInheritHandles = TRUE` on another thread could otherwise pick up.

use std::ffi::{OsStr, c_void};
use std::fs::File;
use std::mem::size_of;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use windows::Win32::Foundation::{HANDLE, HMODULE, INVALID_HANDLE_VALUE};
use windows::Win32::System::Console::{COORD, HPCON};
use windows::Win32::System::LibraryLoader::{
    GetProcAddress, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR, LOAD_LIBRARY_SEARCH_SYSTEM32, LoadLibraryExW,
};
use windows::Win32::System::Pipes::CreatePipe;
use windows::Win32::System::SystemInformation::{
    IMAGE_FILE_MACHINE, IMAGE_FILE_MACHINE_AMD64, IMAGE_FILE_MACHINE_ARM64, IMAGE_FILE_MACHINE_I386,
};
use windows::Win32::System::Threading::{
    CREATE_UNICODE_ENVIRONMENT, CreateProcessW, EXTENDED_STARTUPINFO_PRESENT, GetCurrentProcess, IsWow64Process2,
    PROC_THREAD_ATTRIBUTE_JOB_LIST, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, PROCESS_INFORMATION, STARTF_USESTDHANDLES,
    STARTUPINFOEXW,
};
use windows::core::{HRESULT, PCSTR, PCWSTR, PWSTR};

use crate::win::{AttrList, command_line, create_job, environment_block, handle, owned, wide, win_err};
pub(crate) use crate::win::{Job, Process};
use crate::{ConptySource, PtyConfig, PtyError, Result};

type CreateFn = unsafe extern "system" fn(COORD, HANDLE, HANDLE, u32, *mut HPCON) -> HRESULT;
type ResizeFn = unsafe extern "system" fn(HPCON, COORD) -> HRESULT;
type CloseFn = unsafe extern "system" fn(HPCON);
type AnyFn = unsafe extern "system" fn() -> isize;

#[derive(Clone, Copy)]
struct Funcs {
    create: CreateFn,
    resize: ResizeFn,
    close: CloseFn,
}

/// Loaded ConPTY implementations; modules are never unloaded (live consoles use them).
static LOADED: Mutex<Vec<(ConptySource, Funcs)>> = Mutex::new(Vec::new());

/// What [`spawn`] returns: every part owns its handle.
pub(crate) struct Spawned {
    pub console: Console,
    /// Our end of the pseudo console's input pipe.
    pub input: File,
    /// Our end of the pseudo console's output pipe.
    pub output: File,
    pub process: Process,
    pub pid: u32,
    pub job: Option<Job>,
    /// Which ConPTY and console host serve the session (for logs).
    pub host: String,
}

/// A pseudo console; dropping it calls `ClosePseudoConsole`.
pub(crate) struct Console {
    hpc: HPCON,
    funcs: Funcs,
}

impl Console {
    pub(crate) fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        // SAFETY: `hpc` is a live pseudo console from `funcs.create`; it is closed only in Drop.
        let hr = unsafe { (self.funcs.resize)(self.hpc, coord(cols, rows)) };
        if hr.is_err() {
            return Err(PtyError::Conpty(format!("ResizePseudoConsole failed: {hr:?}")));
        }
        Ok(())
    }
}

impl Drop for Console {
    fn drop(&mut self) {
        // SAFETY: `hpc` came from `funcs.create` and is closed exactly once, here.
        unsafe { (self.funcs.close)(self.hpc) };
    }
}

/// Callers validated `cols, rows` to 1..=i16::MAX.
fn coord(cols: u16, rows: u16) -> COORD {
    COORD { X: i16::try_from(cols).unwrap_or(i16::MAX), Y: i16::try_from(rows).unwrap_or(i16::MAX) }
}

/// The native architecture folder conpty.dll looks in (`x64`, `arm64`, `x86`).
fn native_arch_dir() -> Option<&'static str> {
    let mut process = IMAGE_FILE_MACHINE::default();
    let mut native = IMAGE_FILE_MACHINE::default();
    // SAFETY: plain out-parameters; the pseudo handle needs no closing.
    unsafe { IsWow64Process2(GetCurrentProcess(), &raw mut process, Some(&raw mut native)) }.ok()?;
    match native {
        IMAGE_FILE_MACHINE_AMD64 => Some("x64"),
        IMAGE_FILE_MACHINE_ARM64 => Some("arm64"),
        IMAGE_FILE_MACHINE_I386 => Some("x86"),
        _ => None,
    }
}

/// Finds the `OpenConsole.exe` the bundled `conpty.dll` will start.
fn bundled_host(dll: &Path) -> Result<PathBuf> {
    if !dll.is_absolute() {
        return Err(PtyError::Config(format!("conpty.dll path must be absolute: {}", dll.display())));
    }
    if !dll.is_file() {
        return Err(PtyError::Conpty(format!("conpty.dll not found: {}", dll.display())));
    }
    let dir = dll.parent().ok_or_else(|| PtyError::Conpty(format!("{} has no folder", dll.display())))?;
    let arch = native_arch_dir();
    let mut candidates = vec![dir.join("OpenConsole.exe")];
    if let Some(arch) = arch {
        candidates.push(dir.join(arch).join("OpenConsole.exe"));
    }
    candidates.into_iter().find(|p| p.is_file()).ok_or_else(|| {
        PtyError::Conpty(format!(
            "OpenConsole.exe not found next to {} or in its {} folder",
            dll.display(),
            arch.unwrap_or("<unknown architecture>")
        ))
    })
}

fn load(source: &ConptySource) -> Result<Funcs> {
    let mut cache = LOADED.lock().unwrap_or_else(|p| p.into_inner());
    if let Some((_, funcs)) = cache.iter().find(|(s, _)| s == source) {
        return Ok(*funcs);
    }
    let funcs = load_uncached(source)?;
    cache.push((source.clone(), funcs));
    Ok(funcs)
}

fn load_uncached(source: &ConptySource) -> Result<Funcs> {
    let (module, prefix): (HMODULE, &str) = match source {
        ConptySource::Inbox => {
            let name = wide(OsStr::new("kernel32.dll"));
            // SAFETY: a NUL-terminated name; System32 only.
            let m = unsafe { LoadLibraryExW(PCWSTR(name.as_ptr()), None, LOAD_LIBRARY_SEARCH_SYSTEM32) }
                .map_err(|e| PtyError::Conpty(win_err("LoadLibraryExW(kernel32.dll)", &e)))?;
            (m, "")
        }
        ConptySource::Bundled(path) => {
            let name = wide(path.as_os_str());
            // SAFETY: a NUL-terminated absolute path; its imports resolve from its own folder
            // and System32 only.
            let m = unsafe {
                LoadLibraryExW(
                    PCWSTR(name.as_ptr()),
                    None,
                    LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
                )
            }
            .map_err(|e| PtyError::Conpty(win_err(&format!("LoadLibraryExW({})", path.display()), &e)))?;
            (m, "Conpty")
        }
    };
    let get = |name: &str| -> Result<AnyFn> {
        let full = format!("{prefix}{name}\0");
        // SAFETY: `module` is loaded (never freed) and `full` is NUL-terminated.
        unsafe { GetProcAddress(module, PCSTR(full.as_ptr())) }
            .ok_or_else(|| PtyError::Conpty(format!("missing export {prefix}{name}")))
    };
    // SAFETY: the exports have these documented signatures (consoleapi.h, conpty.h 1.25).
    unsafe {
        Ok(Funcs {
            create: std::mem::transmute::<AnyFn, CreateFn>(get("CreatePseudoConsole")?),
            resize: std::mem::transmute::<AnyFn, ResizeFn>(get("ResizePseudoConsole")?),
            close: std::mem::transmute::<AnyFn, CloseFn>(get("ClosePseudoConsole")?),
        })
    }
}

/// Creates the pipes, the pseudo console, the job and the process (config already validated).
pub(crate) fn spawn(config: &PtyConfig) -> Result<Spawned> {
    let host = match &config.conpty {
        ConptySource::Bundled(dll) => format!("bundled {} (host {})", dll.display(), bundled_host(dll)?.display()),
        ConptySource::Inbox => "inbox (kernel32.dll, conhost.exe)".to_string(),
    };
    let funcs = load(&config.conpty)?;
    let env_block = environment_block(&config.env);
    let mut cmdline = command_line(&config.program, &config.args, config.raw_tail.as_deref())?;
    let program_w = wide(config.program.as_os_str());
    let cwd_w = wide(config.cwd.as_os_str());

    let _lock = crate::spawn_lock();

    // Pipes: we write `in_write`, the pseudo console reads `in_read`; the pseudo console
    // writes `out_write`, we read `out_read`. None of them is inheritable.
    let (mut r, mut w) = (HANDLE::default(), HANDLE::default());
    // SAFETY: plain out-parameters.
    unsafe { CreatePipe(&mut r, &mut w, None, 0) }.map_err(|e| PtyError::Spawn(win_err("CreatePipe(input)", &e)))?;
    let (in_read, in_write) = (owned(r), owned(w));
    // SAFETY: plain out-parameters.
    unsafe { CreatePipe(&mut r, &mut w, None, 0) }.map_err(|e| PtyError::Spawn(win_err("CreatePipe(output)", &e)))?;
    let (out_read, out_write) = (owned(r), owned(w));

    let mut hpc = HPCON::default();
    // SAFETY: live pipe handles and an out-parameter; flags 0 (see the module docs).
    let hr =
        unsafe { (funcs.create)(coord(config.cols, config.rows), handle(&in_read), handle(&out_write), 0, &mut hpc) };
    // The pseudo console holds its own duplicates; ours must close so the output pipe ends
    // when the console host exits.
    drop(in_read);
    drop(out_write);
    if hr.is_err() {
        return Err(PtyError::Conpty(format!("CreatePseudoConsole failed: {hr:?}")));
    }
    let console = Console { hpc, funcs };

    let job = if config.job { Some(create_job(config.breakaway_ok, false)?) } else { None };

    let count = if job.is_some() { 2 } else { 1 };
    let mut attrs = AttrList::new(count)?;
    // PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE takes the HPCON value itself as lpValue.
    let hpc_value = console.hpc.0 as *const c_void;
    // SAFETY: the console outlives CreateProcessW.
    unsafe { attrs.set(PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE as usize, hpc_value, size_of::<HPCON>(), "PSEUDOCONSOLE") }?;
    // The job handle array must stay alive until CreateProcessW returns.
    let job_list: [HANDLE; 1] = [job.as_ref().map(|j| handle(&j.0)).unwrap_or_default()];
    if job.is_some() {
        // SAFETY: `job_list` outlives CreateProcessW.
        unsafe {
            attrs.set(
                PROC_THREAD_ATTRIBUTE_JOB_LIST as usize,
                job_list.as_ptr().cast::<c_void>(),
                size_of::<HANDLE>(),
                "JOB_LIST",
            )
        }?;
    }

    let mut si = STARTUPINFOEXW::default();
    si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
    // Do not hand the child this process's (possibly redirected) stdio; it gets the pseudo
    // console's handles instead.
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    si.StartupInfo.hStdInput = INVALID_HANDLE_VALUE;
    si.StartupInfo.hStdOutput = INVALID_HANDLE_VALUE;
    si.StartupInfo.hStdError = INVALID_HANDLE_VALUE;
    si.lpAttributeList = attrs.ptr();

    let mut pi = PROCESS_INFORMATION::default();
    // SAFETY: every pointer is NUL-terminated or sized and outlives the call; no handles are
    // inherited.
    unsafe {
        CreateProcessW(
            PCWSTR(program_w.as_ptr()),
            Some(PWSTR(cmdline.as_mut_ptr())),
            None,
            None,
            false,
            EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
            Some(env_block.as_ptr().cast::<c_void>()),
            PCWSTR(cwd_w.as_ptr()),
            &si.StartupInfo,
            &mut pi,
        )
    }
    .map_err(|e| PtyError::Spawn(win_err(&format!("CreateProcessW({})", config.program.display()), &e)))?;
    let process = Process(owned(pi.hProcess));
    drop(owned(pi.hThread));
    drop(attrs);

    Ok(Spawned {
        console,
        input: File::from(in_write),
        output: File::from(out_read),
        process,
        pid: pi.dwProcessId,
        job,
        host,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn native_arch_is_known() {
        assert!(native_arch_dir().is_some());
    }

    #[test]
    fn bundled_host_needs_open_console() {
        let dir = tempfile::tempdir().unwrap();
        let dll = dir.path().join("conpty.dll");
        assert!(matches!(bundled_host(&dll), Err(PtyError::Conpty(_))));
        std::fs::write(&dll, b"").unwrap();
        let err = bundled_host(&dll).unwrap_err().to_string();
        assert!(err.contains("OpenConsole.exe not found"), "{err}");
        let arch = native_arch_dir().unwrap();
        std::fs::create_dir(dir.path().join(arch)).unwrap();
        std::fs::write(dir.path().join(arch).join("OpenConsole.exe"), b"").unwrap();
        assert_eq!(bundled_host(&dll).unwrap(), dir.path().join(arch).join("OpenConsole.exe"));
        std::fs::write(dir.path().join("OpenConsole.exe"), b"").unwrap();
        assert_eq!(bundled_host(&dll).unwrap(), dir.path().join("OpenConsole.exe"));
        assert!(matches!(bundled_host(Path::new("conpty.dll")), Err(PtyError::Config(_))));
    }
}
