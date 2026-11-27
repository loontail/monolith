//! The browser process of an identity: tied to the app by a kill-on-close job (spike-s8 3.10: a
//! page no window owns keeps the browser alive after the app and locks the profile), waited
//! for at a stop, and its command line checked after the start.

use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment, ICoreWebView2Environment8};
use windows::Wdk::System::Threading::{NtQueryInformationProcess, PROCESSINFOCLASS};
use windows::Win32::Foundation::{CloseHandle, ERROR_MORE_DATA, FILETIME, HANDLE, UNICODE_STRING, WAIT_OBJECT_0};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
#[cfg(test)]
use windows::Win32::System::JobObjects::IsProcessInJob;
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectBasicAccountingInformation,
    JobObjectBasicProcessIdList, JobObjectExtendedLimitInformation, QueryInformationJobObject, SetInformationJobObject,
    TerminateJobObject,
};
use windows::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA,
    PROCESS_SYNCHRONIZE, PROCESS_TERMINATE, QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject,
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

    /// How many processes run in it, those of jobs inside it included; `None` when it cannot
    /// be asked.
    fn active(&self) -> Option<u32> {
        let mut info = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
        // SAFETY: `info` is the structure the class names, with its size.
        unsafe {
            QueryInformationJobObject(
                Some(self.0.0),
                JobObjectBasicAccountingInformation,
                (&raw mut info).cast(),
                size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                None,
            )
        }
        .ok()
        .map(|()| info.ActiveProcesses)
    }

    /// The processes in it now, those of jobs inside it included, opened to be waited for: a
    /// number is not given out again while it is held. One that has ended meanwhile is left out.
    fn members(&self) -> Vec<Handle> {
        // `JOBOBJECT_BASIC_PROCESS_ID_LIST`: two 32-bit numbers (how many there are, how many are
        // listed), then the list, whose entries are as wide as a pointer. A browser of
        // [`crate::engine::MAX_TABS`] pages has far fewer; more than fit are counted all the same
        // ([`Job::active`]).
        const HEADER: usize = 2 * size_of::<u32>() / size_of::<usize>();
        const ROOM: usize = 256;
        let mut buf = vec![0usize; HEADER + ROOM];
        let size = u32::try_from(size_of_val(buf.as_slice())).unwrap_or(u32::MAX);
        // SAFETY: a live job handle; the buffer is `size` bytes long and aligned for the list.
        let read = unsafe {
            QueryInformationJobObject(Some(self.0.0), JobObjectBasicProcessIdList, buf.as_mut_ptr().cast(), size, None)
        };
        if read.is_err_and(|e| e.code() != ERROR_MORE_DATA.to_hresult()) {
            return Vec::new();
        }
        // SAFETY: the header's second number, inside the buffer.
        let listed = unsafe { *buf.as_ptr().cast::<u32>().add(1) } as usize;
        let pids = buf.iter().skip(HEADER).take(listed.min(ROOM));
        pids.filter_map(|p| u32::try_from(*p).ok()).filter_map(|p| open(p).ok()).collect()
    }

    /// Waits until nothing runs in it any more.
    fn empty_within(&self, within: Duration) -> bool {
        let start = Instant::now();
        loop {
            match self.active() {
                Some(0) => return true,
                Some(_) if start.elapsed() < within => std::thread::sleep(Duration::from_millis(5)),
                Some(_) | None => return false,
            }
        }
    }
}

/// The processes `pid` has started that still run. A number Windows gave out again is not
/// taken for one: a child is never older than its parent.
pub(super) fn children(pid: u32) -> Vec<u32> {
    let Some(born) = Facts::of(pid).and_then(|f| f.started()) else { return Vec::new() };
    // SAFETY: a fresh snapshot, closed by the guard.
    let Ok(snapshot) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }).map(Handle) else {
        return Vec::new();
    };
    let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
    let mut out = Vec::new();
    // SAFETY: a live snapshot; `entry` has its size set.
    let mut more = unsafe { Process32FirstW(snapshot.0, &mut entry) }.is_ok();
    while more {
        let child = entry.th32ProcessID;
        if entry.th32ParentProcessID == pid
            && child != pid
            && Facts::of(child).and_then(|f| f.started()).is_some_and(|t| t >= born)
        {
            out.push(child);
        }
        // SAFETY: as above.
        more = unsafe { Process32NextW(snapshot.0, &mut entry) }.is_ok();
    }
    out
}

/// A running browser process, its job, and the helpers it had started that cannot join it.
pub struct Running {
    pub pid: u32,
    process: Handle,
    job: Job,
    /// In a job of their own already (the engine's sandbox puts its helpers in one), so ours
    /// cannot take them: they are ended one by one. With the app they end as their browser does.
    apart: Vec<(u32, Handle)>,
}

impl Running {
    /// Ties the browser process `pid` of `env` to the app: the process and the helpers it has
    /// already started join the job, or are held apart; later ones inherit the job.
    pub fn tie(env: &ICoreWebView2Environment, pid: u32) -> EngineResult<Running> {
        // Listed after it joined, so what it starts from then on is in the job. Its children
        // besides WebView2's list: the crash handler is in none, and left out it held the folder
        // for half a minute after the others had ended.
        Running::of(pid, || {
            let mut helpers = helper_pids(env);
            helpers.extend(children(pid));
            helpers
        })
        .map_err(|e| {
            tracing::error!(error = %e, "browser: cannot tie the browser process to the app");
            EngineError::NotTied
        })
    }

    fn of(pid: u32, helpers: impl FnOnce() -> Vec<u32>) -> windows::core::Result<Running> {
        let job = Job::new()?;
        let process = open(pid)?;
        job.assign(&process)?;
        let mut running = Running { pid, process, job, apart: Vec::new() };
        let mut helpers = helpers();
        helpers.sort_unstable();
        helpers.dedup();
        for helper in helpers.into_iter().filter(|p| *p != pid) {
            // One that has ended meanwhile is left out.
            let Ok(process) = open(helper) else { continue };
            if running.job.assign(&process).is_err() {
                running.apart.push((helper, process));
            }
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
        ended_within(&self.process, within)
    }

    /// Ends everything in the job and the helpers held apart, at once.
    pub fn kill(&self) {
        // SAFETY: the job handle is open.
        if let Err(e) = unsafe { TerminateJobObject(self.job.0.0, 1) } {
            tracing::warn!(error = %e, "browser: cannot end the browser processes");
        }
        self.end_apart();
    }

    fn end_apart(&self) {
        for (_, helper) in &self.apart {
            // SAFETY: opened with PROCESS_TERMINATE; one that has ended already only says so.
            let _ = unsafe { TerminateProcess(helper.0, 1) };
        }
    }

    /// Gives the process `grace` to end by itself, then ends it and waits until every one of its
    /// processes is gone, for [`END_WITHIN`] at most: the folder is free only then. Returns
    /// whether it ended by itself.
    pub fn stop(self, grace: Duration) -> bool {
        let start = Instant::now();
        let clean = !grace.is_zero() && self.wait(grace);
        let members = self.job.members();
        // Helpers that outlive the browser process end here too.
        self.kill();
        // A process leaves the job's count a moment before it is gone and its files are closed.
        let until = Instant::now() + END_WITHIN;
        let ended = self.job.empty_within(END_WITHIN)
            && (members.iter().chain(self.apart.iter().map(|(_, h)| h)).chain([&self.process]))
                .all(|h| ended_within(h, until.saturating_duration_since(Instant::now())));
        let ms = start.elapsed().as_millis() as u64;
        if ended {
            tracing::debug!(clean, ms, "browser: process stopped");
        } else {
            tracing::warn!(clean, ms, "browser: processes of a stopped browser still run; its folder may be held");
        }
        clean
    }

    /// The process is in the job, or held apart.
    #[cfg(test)]
    pub(super) fn ties(&self, pid: u32) -> bool {
        self.in_job(pid) || self.apart.iter().any(|(p, _)| *p == pid)
    }

    #[cfg(test)]
    pub(super) fn in_job(&self, pid: u32) -> bool {
        let mut inside = windows::core::BOOL(0);
        // SAFETY: both handles are open; one out-parameter.
        open(pid).is_ok_and(|p| unsafe { IsProcessInJob(p.0, Some(self.job.0.0), &mut inside) }.is_ok())
            && inside.as_bool()
    }
}

impl Drop for Running {
    /// The job ends what is in it with its handle; the helpers held apart end here.
    fn drop(&mut self) {
        self.end_apart();
    }
}

/// How long the processes of a browser that was ended may take to go: what they hold is let go
/// of only then. Usually that is well under a second, but on a machine at full load it took up
/// to 13 s, and a start on the folder before that failed with ERROR_BUSY. The bound is there only
/// for a process that never goes.
const END_WITHIN: Duration = Duration::from_secs(30);

fn ended_within(process: &Handle, within: Duration) -> bool {
    let ms = u32::try_from(within.as_millis()).unwrap_or(u32::MAX - 1);
    // SAFETY: the process handle is open with SYNCHRONIZE.
    unsafe { WaitForSingleObject(process.0, ms) == WAIT_OBJECT_0 }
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

    fn pinger() -> std::process::Child {
        std::process::Command::new("ping")
            .args(["-n", "60", "127.0.0.1"])
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap()
    }

    /// A helper in a job of its own is held apart; a stop ends it and the browser and returns
    /// only once both are gone, and a dropped one ends what it holds apart.
    #[test]
    fn a_stop_ends_what_is_held_apart_and_returns_when_all_are_gone() {
        for stopped in [true, false] {
            let (mut browser, mut helper, mut other) = (pinger(), pinger(), pinger());
            // The sandbox's job: it has a process, so ours cannot take the helper any more.
            let sandbox = Job::new().unwrap();
            sandbox.assign(&open(other.id()).unwrap()).unwrap();
            sandbox.assign(&open(helper.id()).unwrap()).unwrap();
            let running = Running::of(browser.id(), || vec![helper.id(), browser.id(), helper.id()]).unwrap();
            assert!(running.in_job(browser.id()) && !running.in_job(helper.id()));
            assert_eq!(running.apart.iter().map(|(p, _)| *p).collect::<Vec<_>>(), [helper.id()]);
            assert!(running.ties(helper.id()));
            if stopped {
                assert!(!running.stop(Duration::ZERO), "it was ended");
                assert!(browser.try_wait().unwrap().is_some() && helper.try_wait().unwrap().is_some());
            } else {
                drop(running);
                helper.wait().unwrap();
                browser.wait().unwrap();
            }
            assert!(other.try_wait().unwrap().is_none(), "the sandbox's own goes on");
            drop(sandbox);
            other.wait().unwrap();
        }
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
