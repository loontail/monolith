//! The browser process of an identity: tied to the app by a kill-on-close job (spike-s8 3.10: a
//! page no window owns keeps the browser alive after the app and locks the profile), waited
//! for at a stop, and its command line checked after the start.

use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment, ICoreWebView2Environment8};
use windows::Wdk::System::Threading::{NtQueryInformationProcess, PROCESSINFOCLASS};
use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, UNICODE_STRING, WAIT_OBJECT_0};
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation, SetInformationJobObject,
    TerminateJobObject,
};
use windows::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA,
    PROCESS_SYNCHRONIZE, PROCESS_TERMINATE, QueryFullProcessImageNameW, WaitForSingleObject,
};
use windows::core::{Interface, PWSTR};

use super::args::foreign_switch;
use crate::engine::{EngineError, EngineResult};

/// A kernel handle, closed when dropped.
struct Handle(HANDLE);

// SAFETY: process and job handles may be used and closed from any thread.
unsafe impl Send for Handle {}

impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: the handle is ours and closed once.
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

fn open(pid: u32) -> windows::core::Result<Handle> {
    let access = PROCESS_SET_QUOTA | PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE;
    // SAFETY: plain call; the handle is owned by the returned guard.
    unsafe { OpenProcess(access, false, pid) }.map(Handle)
}

/// A process to read a few facts of: nothing of it can be changed, and none of its memory read.
pub struct Facts(Handle);

impl Facts {
    /// `None`: it is gone, or another user's.
    pub fn of(pid: u32) -> Option<Facts> {
        // SAFETY: as in `open`.
        unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok().map(|h| Facts(Handle(h)))
    }

    /// When it started: with the number it tells processes apart.
    pub fn started(&self) -> Option<u64> {
        let [mut created, mut exited, mut kernel, mut user] = [FILETIME::default(); 4];
        // SAFETY: four out-parameters.
        unsafe { GetProcessTimes(self.0.0, &mut created, &mut exited, &mut kernel, &mut user) }.ok()?;
        Some(u64::from(created.dwHighDateTime) << 32 | u64::from(created.dwLowDateTime))
    }

    /// The program's file.
    pub fn image(&self) -> Option<PathBuf> {
        // The longest path Windows has.
        let mut buf = vec![0u16; 32_768];
        let mut len = u32::try_from(buf.len()).ok()?;
        // SAFETY: the buffer is as long as `len` says.
        unsafe {
            QueryFullProcessImageNameW(self.0.0, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).ok()?;
        }
        Some(PathBuf::from(OsString::from_wide(buf.get(..len as usize)?)))
    }

    pub fn command_line(&self) -> Option<String> {
        command_line(&self.0)
    }
}

/// A process to look at.
pub struct Watch(Handle);

impl Watch {
    /// `None` when there is no such process any more.
    pub fn of(pid: u32) -> Option<Watch> {
        open(pid).ok().map(Watch)
    }

    pub fn is_running(&self) -> bool {
        // SAFETY: a zero-time wait on an open handle.
        unsafe { WaitForSingleObject(self.0.0, 0) != WAIT_OBJECT_0 }
    }
}

/// The kill-on-close job: closing its last handle ends every process in it. Ours is never
/// inherited, so it closes with the app, a crash included.
struct Job(Handle);

impl Job {
    fn new() -> windows::core::Result<Job> {
        // SAFETY: an unnamed job with default security (not inheritable).
        let job = Job(Handle(unsafe { CreateJobObjectW(None, None) }?));
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: `info` is the structure the class names and outlives the call.
        unsafe {
            SetInformationJobObject(
                job.0.0,
                JobObjectExtendedLimitInformation,
                (&raw const info).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        }?;
        Ok(job)
    }

    fn assign(&self, process: &Handle) -> windows::core::Result<()> {
        // SAFETY: both handles are open.
        unsafe { AssignProcessToJobObject(self.0.0, process.0) }
    }
}

/// A running browser process and its job.
pub struct Running {
    pub pid: u32,
    process: Handle,
    job: Job,
}

impl Running {
    /// Ties the browser process `pid` of `env` to the app: the process and the helpers it has
    /// already started join the job; later ones inherit it.
    pub fn tie(env: &ICoreWebView2Environment, pid: u32) -> EngineResult<Running> {
        let tie = || -> windows::core::Result<Running> {
            let job = Job::new()?;
            let process = open(pid)?;
            job.assign(&process)?;
            Ok(Running { pid, process, job })
        };
        let running = tie().map_err(|e| {
            tracing::error!(error = %e, "browser: cannot tie the browser process to the app");
            EngineError::NotTied
        })?;
        for helper in helper_pids(env).into_iter().filter(|p| *p != pid) {
            // A helper that has ended meanwhile, or ends with the browser anyway.
            let _ = open(helper).and_then(|h| running.job.assign(&h));
        }
        Ok(running)
    }

    /// The browser's command line carries nothing the app did not put there.
    pub fn verify(&self) -> EngineResult<()> {
        let Some(line) = command_line(&self.process) else {
            tracing::error!("browser: the browser process's command line cannot be read");
            return Err(EngineError::Tampered("its command line cannot be read"));
        };
        match foreign_switch(&line) {
            None => Ok(()),
            Some(switch) => {
                tracing::error!(switch, "browser: the browser process started with a foreign switch");
                Err(EngineError::Tampered(switch))
            }
        }
    }

    /// Waits for the browser process to end.
    pub fn wait(&self, within: Duration) -> bool {
        let ms = u32::try_from(within.as_millis()).unwrap_or(u32::MAX - 1);
        // SAFETY: the process handle is open with SYNCHRONIZE.
        unsafe { WaitForSingleObject(self.process.0, ms) == WAIT_OBJECT_0 }
    }

    /// Ends everything in the job at once.
    pub fn kill(&self) {
        // SAFETY: the job handle is open.
        if let Err(e) = unsafe { TerminateJobObject(self.job.0.0, 1) } {
            tracing::warn!(error = %e, "browser: cannot end the browser processes");
        }
    }

    /// Gives the process `grace` to end by itself, then ends it. Returns whether it ended by
    /// itself.
    pub fn stop(self, grace: Duration) -> bool {
        let start = Instant::now();
        let clean = !grace.is_zero() && self.wait(grace);
        // Helpers that outlive the browser process end here too.
        self.kill();
        let ended = self.wait(Duration::from_secs(2));
        tracing::debug!(clean, ended, ms = start.elapsed().as_millis() as u64, "browser: process stopped");
        clean
    }
}

/// The processes of the environment, as WebView2 lists them.
fn helper_pids(env: &ICoreWebView2Environment) -> Vec<u32> {
    let mut out = Vec::new();
    // SAFETY: COM calls on the environment, on its thread.
    unsafe {
        let Ok(list) = env.cast::<ICoreWebView2Environment8>().and_then(|e| e.GetProcessInfos()) else { return out };
        let mut count = 0u32;
        if list.Count(&mut count).is_err() {
            return out;
        }
        for i in 0..count {
            let mut pid = 0i32;
            if list.GetValueAtIndex(i).and_then(|p| p.ProcessId(&mut pid)).is_ok() {
                out.extend(u32::try_from(pid).ok());
            }
        }
    }
    out
}

/// A process's command line (`ProcessCommandLineInformation`, which needs only limited query
/// rights).
fn command_line(process: &Handle) -> Option<String> {
    const COMMAND_LINE: PROCESSINFOCLASS = PROCESSINFOCLASS(60);
    let mut len = 0u32;
    // SAFETY: asks for the size only.
    unsafe {
        let _ = NtQueryInformationProcess(process.0, COMMAND_LINE, std::ptr::null_mut(), 0, &mut len);
    }
    if len == 0 || len > 1 << 20 {
        return None;
    }
    // u64 elements keep the UNICODE_STRING header aligned.
    let mut buf = vec![0u64; (len as usize).div_ceil(8)];
    // SAFETY: the buffer is at least `len` bytes.
    let status = unsafe { NtQueryInformationProcess(process.0, COMMAND_LINE, buf.as_mut_ptr().cast(), len, &mut len) };
    if status.0 < 0 {
        return None;
    }
    // SAFETY: on success the buffer starts with a UNICODE_STRING whose text lies in the buffer.
    let text = unsafe { &*buf.as_ptr().cast::<UNICODE_STRING>() };
    if text.Buffer.is_null() {
        return None;
    }
    let chars = usize::from(text.Length) / 2;
    let end = text.Buffer.0 as usize + chars * 2;
    if end > buf.as_ptr() as usize + buf.len() * 8 {
        return None;
    }
    // SAFETY: `chars` UTF-16 units lie inside the buffer (checked above).
    Some(String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(text.Buffer.0, chars) }))
}

#[cfg(test)]
pub(super) fn is_alive(pid: u32) -> bool {
    Watch::of(pid).is_some_and(|w| w.is_running())
}

/// A browser process of that number runs (Windows gives numbers out again: under load another
/// program soon has one).
#[cfg(test)]
pub(super) fn is_browser(pid: u32) -> bool {
    is_alive(pid) && command_line_of(pid).is_some_and(|line| line.contains("msedgewebview2"))
}

#[cfg(test)]
pub(super) fn command_line_of(pid: u32) -> Option<String> {
    command_line(&open(pid).ok()?)
}

#[cfg(test)]
pub(super) fn pids(env: &ICoreWebView2Environment) -> Vec<u32> {
    helper_pids(env)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn the_command_line_of_a_process_can_be_read() {
        let own = open(std::process::id()).unwrap();
        let line = command_line(&own).unwrap();
        let exe = std::env::current_exe().unwrap();
        let name = exe.file_stem().unwrap().to_string_lossy().into_owned();
        assert!(line.contains(&name), "{line}");
    }

    #[test]
    fn the_facts_of_a_process_can_be_read() {
        let own = Facts::of(std::process::id()).unwrap();
        assert_eq!(own.image().unwrap(), std::env::current_exe().unwrap());
        assert!(own.command_line().is_some());
        let started = own.started().unwrap();
        assert!(started > 0);
        assert_eq!(Facts::of(std::process::id()).unwrap().started(), Some(started));
        // The idle process.
        assert!(Facts::of(0).is_none());
    }

    #[test]
    fn closing_the_job_ends_its_processes() {
        let mut child = std::process::Command::new("ping")
            .args(["-n", "60", "127.0.0.1"])
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let job = Job::new().unwrap();
        job.assign(&open(child.id()).unwrap()).unwrap();
        assert!(is_alive(child.id()));
        let start = Instant::now();
        drop(job);
        child.wait().unwrap();
        assert!(start.elapsed() < Duration::from_secs(20), "it would have run for a minute");
    }
}
