//! Win32 pieces shared by the pseudo-console host (`conpty.rs`) and the pipe host
//! (`process.rs`): the kill-on-close Job Object, the process handle, the attribute list,
//! the explicit UTF-16 environment block and the quoted command line (brief §6.5,
//! Appendix B; ADR 0002).
//!
//! Every handle is owned by a guard, so error paths leak nothing.

use std::ffi::{OsStr, c_void};
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::Path;
use std::time::Duration;

use windows::Win32::Foundation::{ERROR_MORE_DATA, HANDLE, WAIT_OBJECT_0};
use windows::Win32::System::JobObjects::{
    CreateJobObjectW, JOB_OBJECT_LIMIT, JOB_OBJECT_LIMIT_BREAKAWAY_OK, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectBasicAccountingInformation, JobObjectBasicProcessIdList, JobObjectExtendedLimitInformation,
    QueryInformationJobObject, SetInformationJobObject, TerminateJobObject,
};
use windows::Win32::System::Threading::{
    DeleteProcThreadAttributeList, GetExitCodeProcess, INFINITE, InitializeProcThreadAttributeList,
    LPPROC_THREAD_ATTRIBUTE_LIST, TerminateProcess, UpdateProcThreadAttribute, WaitForSingleObject,
};
use windows::core::PCWSTR;

use crate::{PtyError, Result};

/// CreateProcessW's limit for `lpCommandLine`, including the terminating NUL.
pub(crate) const MAX_COMMAND_LINE: usize = 32_767;

/// Exit code given to processes still in the job when it is terminated.
pub(crate) const JOB_KILL_EXIT_CODE: u32 = 1;

/// Processes of a job that are listed at once, at first and at most.
const FIRST_PIDS: usize = 64;
const MAX_PIDS: usize = 4096;

/// The child process handle.
pub(crate) struct Process(pub(crate) OwnedHandle);

impl Process {
    /// Waits up to `timeout` (`None`: forever); returns the exit code if the process ended.
    pub(crate) fn wait(&self, timeout: Option<Duration>) -> Option<u32> {
        let ms = match timeout {
            None => INFINITE,
            Some(t) => u32::try_from(t.as_millis()).unwrap_or(INFINITE - 1).min(INFINITE - 1),
        };
        let h = handle(&self.0);
        // SAFETY: `h` is a live process handle owned by `self`.
        unsafe {
            if WaitForSingleObject(h, ms) != WAIT_OBJECT_0 {
                return None;
            }
            let mut code = 0u32;
            GetExitCodeProcess(h, &mut code).ok().map(|()| code)
        }
    }

    /// Ends the process itself (used only when it runs without a job).
    pub(crate) fn kill(&self) {
        // SAFETY: a live process handle owned by `self`; failure (already exited) is fine.
        unsafe {
            let _ = TerminateProcess(handle(&self.0), JOB_KILL_EXIT_CODE);
        }
    }
}

/// A kill-on-close Job Object; dropping it terminates every process still in it.
pub(crate) struct Job(pub(crate) OwnedHandle);

impl Job {
    /// Terminates every process in the job now (the handle stays open).
    pub(crate) fn terminate(&self) {
        // SAFETY: a live job handle owned by `self`.
        unsafe {
            let _ = TerminateJobObject(handle(&self.0), JOB_KILL_EXIT_CODE);
        }
    }

    /// The processes in the job now, those of jobs inside it included (at most [`MAX_PIDS`]).
    pub(crate) fn pids(&self) -> Result<Vec<u32>> {
        self.pids_from(FIRST_PIDS)
    }

    fn pids_from(&self, first: usize) -> Result<Vec<u32>> {
        // `JOBOBJECT_BASIC_PROCESS_ID_LIST`: two 32-bit numbers (how many there are, how many are
        // in the list), then the list, whose entries are as wide as a pointer.
        const HEADER: usize = 2 * size_of::<u32>() / size_of::<usize>();
        let mut room = first;
        loop {
            let mut buf = vec![0usize; HEADER + room];
            let size = u32::try_from(size_of_val(buf.as_slice())).unwrap_or(u32::MAX);
            // SAFETY: a live job handle; the buffer is `size` bytes long and aligned for the list.
            let read = unsafe {
                QueryInformationJobObject(
                    Some(handle(&self.0)),
                    JobObjectBasicProcessIdList,
                    buf.as_mut_ptr().cast::<c_void>(),
                    size,
                    None,
                )
            };
            let more = read.as_ref().is_err_and(|e| e.code() == ERROR_MORE_DATA.to_hresult());
            if more && room < MAX_PIDS {
                room = (room * 4).min(MAX_PIDS);
                continue;
            }
            if let Err(e) = read
                && !more
            {
                return Err(PtyError::Io(std::io::Error::other(win_err("QueryInformationJobObject", &e))));
            }
            // SAFETY: the header's second number, inside the buffer.
            let listed = unsafe { *buf.as_ptr().cast::<u32>().add(1) } as usize;
            let pids = buf[HEADER..].iter().take(listed);
            return Ok(pids.filter_map(|p| u32::try_from(*p).ok()).collect());
        }
    }

    /// How many processes are in the job; `None` when the system does not say.
    pub(crate) fn active(&self) -> Option<u32> {
        let mut info = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
        // SAFETY: `info` is the structure the information class names, with its size.
        unsafe {
            QueryInformationJobObject(
                Some(handle(&self.0)),
                JobObjectBasicAccountingInformation,
                (&raw mut info).cast::<c_void>(),
                size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                None,
            )
        }
        .ok()
        .map(|()| info.ActiveProcesses)
    }

    /// Closes the job without ending what is in it: the kill-on-close limit goes first. When
    /// it cannot be lifted, the job ends like a dropped one.
    pub(crate) fn release(self) -> Result<()> {
        set_limits(&self, JOB_OBJECT_LIMIT::default())?;
        let this = std::mem::ManuallyDrop::new(self);
        // SAFETY: `this` is never dropped, so the handle read out of it has one owner.
        drop(unsafe { std::ptr::read(&this.0) });
        Ok(())
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        // Closing the handle afterwards (OwnedHandle) would kill the tree too
        // (KILL_ON_JOB_CLOSE); terminating first makes it explicit.
        self.terminate();
    }
}

/// Frees an initialized attribute list on drop.
pub(crate) struct AttrList {
    buf: Vec<u8>,
    initialized: bool,
}

impl AttrList {
    /// An initialized list with room for `count` attributes.
    pub(crate) fn new(count: u32) -> Result<AttrList> {
        let mut attr_size = 0usize;
        // SAFETY: the size query; it fails with ERROR_INSUFFICIENT_BUFFER by design.
        let _ = unsafe { InitializeProcThreadAttributeList(None, count, None, &mut attr_size) };
        let mut attrs = AttrList { buf: vec![0u8; attr_size], initialized: false };
        // SAFETY: `attrs.buf` has the size the system asked for.
        unsafe { InitializeProcThreadAttributeList(Some(attrs.ptr()), count, None, &mut attr_size) }
            .map_err(|e| PtyError::Spawn(win_err("InitializeProcThreadAttributeList", &e)))?;
        attrs.initialized = true;
        Ok(attrs)
    }

    pub(crate) fn ptr(&mut self) -> LPPROC_THREAD_ATTRIBUTE_LIST {
        LPPROC_THREAD_ATTRIBUTE_LIST(self.buf.as_mut_ptr().cast::<c_void>())
    }

    /// Sets one attribute.
    ///
    /// # Safety
    /// `value` must point to `size` readable bytes that stay alive until `CreateProcessW`
    /// returns.
    pub(crate) unsafe fn set(&mut self, attribute: usize, value: *const c_void, size: usize, what: &str) -> Result<()> {
        // SAFETY: an initialized list; the caller keeps `value` alive (see above).
        unsafe { UpdateProcThreadAttribute(self.ptr(), 0, attribute, Some(value), size, None, None) }
            .map_err(|e| PtyError::Spawn(win_err(&format!("UpdateProcThreadAttribute({what})"), &e)))
    }
}

impl Drop for AttrList {
    fn drop(&mut self) {
        if self.initialized {
            // SAFETY: the list was initialized by InitializeProcThreadAttributeList.
            unsafe { DeleteProcThreadAttributeList(self.ptr()) };
        }
    }
}

pub(crate) fn wide(s: &OsStr) -> Vec<u16> {
    s.encode_wide().chain(std::iter::once(0)).collect()
}

pub(crate) fn owned(h: HANDLE) -> OwnedHandle {
    // SAFETY: called only with fresh handles returned to us by the system, owned by nobody else.
    unsafe { OwnedHandle::from_raw_handle(h.0) }
}

pub(crate) fn handle(h: &OwnedHandle) -> HANDLE {
    HANDLE(h.as_raw_handle())
}

pub(crate) fn win_err(what: &str, e: &windows::core::Error) -> String {
    format!("{what} failed: {e} ({:#010x})", e.code().0)
}

/// Quotes one argument for CommandLineToArgvW and the MSVC runtime.
pub(crate) fn quote_arg(arg: &str) -> String {
    if !arg.is_empty() && !arg.contains([' ', '\t', '\n', '\x0b', '"']) {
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

/// The NUL-terminated command line: the quoted program path, the quoted arguments, then `raw_tail`
/// as it is.
pub(crate) fn command_line(program: &Path, args: &[String], raw_tail: Option<&str>) -> Result<Vec<u16>> {
    let line = std::iter::once(quote_arg(&program.to_string_lossy()))
        .chain(args.iter().map(|a| quote_arg(a)))
        .chain(raw_tail.map(str::to_string))
        .collect::<Vec<_>>()
        .join(" ");
    let wide: Vec<u16> = line.encode_utf16().chain(std::iter::once(0)).collect();
    if wide.len() > MAX_COMMAND_LINE {
        return Err(PtyError::Config(format!("command line is too long ({} UTF-16 units)", wide.len() - 1)));
    }
    Ok(wide)
}

/// A CREATE_UNICODE_ENVIRONMENT block: entries sorted case-insensitively, each
/// `NAME=VALUE\0`, then a terminating `\0`. Names and values were validated by the caller.
pub(crate) fn environment_block(env: &[(String, String)]) -> Vec<u16> {
    let mut entries: Vec<(Vec<u16>, &(String, String))> =
        env.iter().map(|e| (e.0.encode_utf16().map(upcase_ascii).collect(), e)).collect();
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    let mut block = Vec::new();
    for (_, (k, v)) in entries {
        block.extend(k.encode_utf16());
        block.push(u16::from(b'='));
        block.extend(v.encode_utf16());
        block.push(0);
    }
    if block.is_empty() {
        block.push(0);
    }
    block.push(0);
    block
}

fn upcase_ascii(unit: u16) -> u16 {
    if (u16::from(b'a')..=u16::from(b'z')).contains(&unit) { unit - 32 } else { unit }
}

/// A new anonymous, non-inheritable kill-on-close job. `breakaway_ok`: a child may leave
/// it with `CREATE_BREAKAWAY_FROM_JOB`. `silent_breakaway`: every process the job's
/// processes create is outside it (only the first process is in the job).
pub(crate) fn create_job(breakaway_ok: bool, silent_breakaway: bool) -> Result<Job> {
    // SAFETY: an anonymous, non-inheritable job.
    let job = Job(owned(
        unsafe { CreateJobObjectW(None, PCWSTR::null()) }
            .map_err(|e| PtyError::Spawn(win_err("CreateJobObjectW", &e)))?,
    ));
    let mut limits = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if breakaway_ok {
        limits |= JOB_OBJECT_LIMIT_BREAKAWAY_OK;
    }
    if silent_breakaway {
        limits |= JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK;
    }
    set_limits(&job, limits)?;
    Ok(job)
}

fn set_limits(job: &Job, limits: JOB_OBJECT_LIMIT) -> Result<()> {
    let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    info.BasicLimitInformation.LimitFlags = limits;
    // SAFETY: `info` is the structure the information class names, with its size.
    unsafe {
        SetInformationJobObject(
            handle(&job.0),
            JobObjectExtendedLimitInformation,
            (&raw const info).cast::<c_void>(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
    }
    .map_err(|e| PtyError::Spawn(win_err("SetInformationJobObject", &e)))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    /// The list of a job grows with it, and holds what is in a job inside it.
    #[test]
    fn a_job_lists_its_processes() {
        use windows::Win32::System::JobObjects::AssignProcessToJobObject;
        let (outer, inner) = (create_job(false, false).unwrap(), create_job(false, false).unwrap());
        assert_eq!(outer.pids().unwrap(), Vec::<u32>::new());
        let mut children: Vec<std::process::Child> = (0..5)
            .map(|_| {
                std::process::Command::new("ping")
                    .args(["-n", "60", "127.0.0.1"])
                    .stdout(std::process::Stdio::null())
                    .spawn()
                    .unwrap()
            })
            .collect();
        let join = |job: &Job, child: &std::process::Child| {
            // SAFETY: two live handles.
            unsafe { AssignProcessToJobObject(handle(&job.0), HANDLE(child.as_raw_handle())) }.unwrap();
        };
        for child in &children {
            join(&outer, child);
        }
        // Nested.
        for child in &children[3..] {
            join(&inner, child);
        }
        let sorted = |mut pids: Vec<u32>| {
            pids.sort_unstable();
            pids
        };
        let all = sorted(children.iter().map(std::process::Child::id).collect());
        for first in [1, 2, 64] {
            assert_eq!(sorted(outer.pids_from(first).unwrap()), all, "from {first}");
        }
        assert_eq!(sorted(inner.pids().unwrap()), sorted(children[3..].iter().map(std::process::Child::id).collect()));
        drop(inner);
        for child in &mut children[3..] {
            child.wait().unwrap();
        }
        assert_eq!(outer.pids().unwrap().len(), 3);
        drop(outer);
        for child in &mut children[..3] {
            child.wait().unwrap();
        }
    }

    #[test]
    fn environment_block_is_sorted_case_insensitively_and_terminated() {
        let env = [("b".to_string(), "2".to_string()), ("A".to_string(), "1".to_string()), ("_x".into(), "".into())];
        let text = String::from_utf16(&environment_block(&env)).unwrap();
        assert_eq!(text, "A=1\0b=2\0_x=\0\0");
        assert_eq!(environment_block(&[]), vec![0, 0]);
    }

    #[test]
    fn quoting_follows_argv_rules() {
        assert_eq!(quote_arg("plain"), "plain");
        assert_eq!(quote_arg("a b"), "\"a b\"");
        assert_eq!(quote_arg("x\"y"), "\"x\\\"y\"");
        assert_eq!(quote_arg("c:\\dir\\"), "c:\\dir\\");
        assert_eq!(quote_arg("c:\\my dir\\"), "\"c:\\my dir\\\\\"");
        assert_eq!(quote_arg("a\\\\\"b c"), "\"a\\\\\\\\\\\"b c\"");
        assert_eq!(quote_arg(""), "\"\"");
        assert_eq!(quote_arg("tab\there"), "\"tab\there\"");
    }

    #[test]
    fn command_line_quotes_program_and_args_and_is_bounded() {
        let line = command_line(Path::new(r"C:\Program Files\x.exe"), &["a b".into(), "c".into()], None).unwrap();
        assert_eq!(String::from_utf16(&line).unwrap(), "\"C:\\Program Files\\x.exe\" \"a b\" c\0");
        let long = vec!["x".repeat(MAX_COMMAND_LINE)];
        assert!(matches!(command_line(Path::new(r"C:\x.exe"), &long, None), Err(PtyError::Config(_))));
        let tail = "x".repeat(MAX_COMMAND_LINE);
        assert!(matches!(command_line(Path::new(r"C:\x.exe"), &[], Some(&tail)), Err(PtyError::Config(_))));
    }

    #[test]
    fn a_raw_tail_follows_the_arguments_as_it_is() {
        let cmd = Path::new(r"C:\Windows\System32\cmd.exe");
        let line = command_line(cmd, &["/d".into()], Some(r#"/s /k "echo "a b" && dir""#)).unwrap();
        assert_eq!(
            String::from_utf16(&line).unwrap(),
            "C:\\Windows\\System32\\cmd.exe /d /s /k \"echo \"a b\" && dir\"\0"
        );
    }
}
