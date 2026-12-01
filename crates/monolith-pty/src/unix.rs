//! Unix pieces shared by the pseudo-terminal host (`unix_pty.rs`) and the pipe host
//! (`process.rs`): the spawn, the child and its exit status, the session that stands in for a
//! Job Object, and the process list.
//!
//! - **Spawn** (macOS; other Unix systems get a typed error): `posix_spawn` of the absolute
//!   program (no PATH search; `argv[0]` is that path) with the complete, explicit environment
//!   (nothing is inherited from this process), the working folder (`addchdir_np`) and exactly
//!   three descriptors as stdin, stdout and stderr. `POSIX_SPAWN_CLOEXEC_DEFAULT` closes every
//!   other descriptor of this process in the child, whatever its close-on-exec flag, as the
//!   handle list does on Windows. Every signal starts at its default action with an empty
//!   mask, so what this process ignores (SIGPIPE) or blocks is not passed on.
//! - **Own session.** The child leads a new session and process group, both with its pid as
//!   id. A pipe child (`POSIX_SPAWN_SETSID`) has no controlling terminal, so nothing it starts
//!   can open `/dev/tty` (where Windows keeps a console away with `CREATE_NO_WINDOW`); a
//!   pseudo-terminal child takes its terminal as the controlling one (see [`spawn`]).
//! - **The child stays unreaped.** Its exit status is read with `waitid(WNOWAIT)`, which leaves
//!   the exited child a zombie until the last owner of its [`Leader`] drops it. While the zombie
//!   exists, its pid, and so the session and process-group id, cannot be given to another
//!   process: a signal sent by pid, group or session never reaches a stranger.
//! - **The job is the session.** Unix has no kill-on-close container. A [`Job`] is every process
//!   whose session id is the child's pid (the process groups job control makes, and processes
//!   reparented to launchd, included) and, unless `breakaway_ok`, every descendant of those by
//!   parent link (one that started a session of its own while its parent runs). Dropping the
//!   job sends SIGHUP and SIGCONT to all of them and SIGKILL to whatever is left after
//!   [`GRACE`]; [`Job::kill`] sends SIGKILL at once. The lists come from libproc
//!   (`proc_listallpids`, `proc_pidinfo`) and `getsid`.
//! - **What escapes**, compared with a Job Object: a descendant that starts its own session
//!   (`setsid`) and whose parent ended before the job looks, as a double-forking daemon does,
//!   is found by neither link (the job lists before it signals, and its SIGKILL rounds also
//!   reach every process it found the first time, known by pid and start time); processes that launchd or another broker starts on the child's behalf (`open`, XPC
//!   services, `launchctl`) were never in it, as WMI or Task Scheduler children are not in a
//!   job; a process of another user (sudo) is listed but cannot be signalled; a process forked
//!   in the instant between a list and its signal is caught by the next SIGKILL round only; and
//!   when this process dies without dropping the job, nothing ends the session (a Job Object
//!   closes with its last handle): a pseudo terminal's hangup and a pipe child's closed pipes
//!   end it then. With `breakaway_ok` a descendant that starts its own session leaves the job
//!   (Unix cannot forbid `setsid`, which `CREATE_BREAKAWAY_FROM_JOB` without permission is on
//!   Windows, so without it such a descendant is ended as long as its parent runs). With
//!   `silent_breakaway` the job is the child alone.

use std::collections::HashSet;
use std::ffi::{CStr, CString, c_int};
use std::io;
use std::os::fd::{AsRawFd, BorrowedFd};
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use crate::process::RunningProcess;
use crate::{PtyError, Result};

/// How long the processes of a dropped job have between SIGHUP and SIGKILL.
pub(crate) const GRACE: Duration = Duration::from_millis(500);

/// A child that a signal ended exits with `128 + signal`, as shells report it.
const SIGNAL_BASE: u32 = 128;

/// The longest pause between two looks at a child that a timed wait waits for.
const MAX_POLL: Duration = Duration::from_millis(20);

/// The pause between two SIGKILL rounds, and how long the rounds of a dropped job go on.
const KILL_ROUND: Duration = Duration::from_millis(5);
const KILL_ROUNDS_FOR: Duration = Duration::from_secs(5);

/// The stack of a thread that only reaps a child.
const REAPER_STACK: usize = 128 * 1024;

/// The nice value of a below-normal child.
#[cfg(target_os = "macos")]
const BELOW_NORMAL_NICE: c_int = 10;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// The error of a function this Unix system has no implementation of yet.
#[cfg(not(target_os = "macos"))]
pub(crate) fn unsupported(what: &str) -> PtyError {
    PtyError::Spawn(format!("monolith-pty: {what} is implemented on macOS only among Unix systems"))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Exit {
    Running,
    Exited(u32),
    /// Something else reaped the child: its status is unknown and its pid may be another's.
    Lost,
}

/// The child: its pid and exit status. It is reaped only when the last owner drops it.
pub(crate) struct Leader {
    pid: libc::pid_t,
    exit: Mutex<Exit>,
    exited: Condvar,
}

impl Leader {
    fn new(pid: libc::pid_t) -> Arc<Leader> {
        Arc::new(Leader { pid, exit: Mutex::new(Exit::Running), exited: Condvar::new() })
    }

    pub(crate) fn pid(&self) -> u32 {
        self.pid.cast_unsigned()
    }

    /// Whether the child ended (looks without waiting).
    pub(crate) fn ended(&self) -> bool {
        self.check() != Exit::Running
    }

    fn check(&self) -> Exit {
        // Copied out first: `wait_id` takes the lock again.
        let now = *lock(&self.exit);
        match now {
            Exit::Running => self.wait_id(libc::WNOHANG),
            done => done,
        }
    }

    /// `waitid` that leaves the child unreaped; `Running` only with `WNOHANG` while it runs.
    fn wait_id(&self, flags: c_int) -> Exit {
        loop {
            // SAFETY: all-zero is a valid siginfo_t, and `si_pid` stays 0 when nothing is reported.
            let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
            // SAFETY: `info` is a valid out-pointer; WNOWAIT leaves the child a zombie (module docs).
            let r = unsafe {
                libc::waitid(
                    libc::P_PID,
                    self.pid.cast_unsigned(),
                    &raw mut info,
                    libc::WEXITED | libc::WNOWAIT | flags,
                )
            };
            if r == -1 {
                let e = io::Error::last_os_error();
                if e.kind() == io::ErrorKind::Interrupted {
                    continue;
                }
                tracing::warn!(pid = self.pid, error = %e, "process: the child's exit status is gone");
                return self.record(Exit::Lost);
            }
            // SAFETY: waitid filled `info` for an exited child, or left it zeroed.
            let (pid, status) = unsafe { (info.si_pid(), info.si_status()) };
            if pid == 0 {
                return Exit::Running;
            }
            let code = match info.si_code {
                libc::CLD_KILLED | libc::CLD_DUMPED => SIGNAL_BASE.saturating_add(status.cast_unsigned()),
                _ => status.cast_unsigned(),
            };
            return self.record(Exit::Exited(code));
        }
    }

    fn record(&self, exit: Exit) -> Exit {
        let mut now = lock(&self.exit);
        if *now == Exit::Running {
            *now = exit;
        }
        self.exited.notify_all();
        *now
    }

    /// Waits up to `timeout` (`None`: forever); returns the exit code if the child exited.
    /// Any number of threads may wait at once: nothing here reaps the child.
    pub(crate) fn wait(&self, timeout: Option<Duration>) -> Option<u32> {
        let code = |exit: Exit| match exit {
            Exit::Exited(code) => Some(code),
            _ => None,
        };
        match self.check() {
            Exit::Running => {}
            done => return code(done),
        }
        let Some(deadline) = timeout.and_then(|t| Instant::now().checked_add(t)) else {
            return code(self.wait_id(0));
        };
        let mut step = Duration::from_millis(1);
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return None;
            }
            // A thread blocked in `wait(None)` announces the exit at once; without one, look
            // again a little later each time.
            let guard = lock(&self.exit);
            let now = if *guard == Exit::Running {
                *self.exited.wait_timeout(guard, step.min(left)).map_or_else(|p| p.into_inner().0, |(g, _)| g)
            } else {
                *guard
            };
            match now {
                Exit::Running => {}
                done => return code(done),
            }
            match self.wait_id(libc::WNOHANG) {
                Exit::Running => {}
                done => return code(done),
            }
            step = (step * 2).min(MAX_POLL);
        }
    }

    /// Sends `signal` to the child (running or a zombie: either way the pid is still its own).
    pub(crate) fn signal(&self, signal: c_int) {
        if *lock(&self.exit) == Exit::Lost {
            return;
        }
        // SAFETY: kill(2) with the pid of our unreaped child.
        unsafe { libc::kill(self.pid, signal) };
    }

    /// Sends `signal` to the child's process group (its id is the child's pid).
    fn signal_group(&self, signal: c_int) {
        if *lock(&self.exit) == Exit::Lost {
            return;
        }
        // SAFETY: killpg(2); no other group can have this id while the child is unreaped.
        unsafe { libc::killpg(self.pid, signal) };
    }
}

impl Drop for Leader {
    /// Reaps the child: now when it ended, else on a thread once it ends (its job is ending it).
    fn drop(&mut self) {
        let pid = self.pid;
        match self.check() {
            Exit::Lost => {}
            Exit::Exited(_) => reap(pid, libc::WNOHANG),
            Exit::Running => {
                let spawned = thread::Builder::new()
                    .name(format!("process-reap-{pid}"))
                    .stack_size(REAPER_STACK)
                    .spawn(move || reap(pid, 0));
                if let Err(e) = spawned {
                    tracing::warn!(pid, error = %e, "process: no thread to reap the child; it stays a zombie");
                }
            }
        }
    }
}

fn reap(pid: libc::pid_t, flags: c_int) {
    let mut status = 0;
    // SAFETY: waitpid(2) on our own child, which nothing else reaps.
    while unsafe { libc::waitpid(pid, &raw mut status, flags) } == -1
        && io::Error::last_os_error().kind() == io::ErrorKind::Interrupted
    {}
}

/// The child, for waiting and, without a job, for ending it.
pub(crate) struct Process(pub(crate) Arc<Leader>);

impl Process {
    /// Waits up to `timeout` (`None`: forever); returns the exit code if the process ended.
    pub(crate) fn wait(&self, timeout: Option<Duration>) -> Option<u32> {
        self.0.wait(timeout)
    }

    /// Ends the child itself with SIGKILL (used only when it runs without a job).
    pub(crate) fn kill(&self) {
        if !self.0.ended() {
            self.0.signal(libc::SIGKILL);
        }
    }
}

/// Which processes a [`Job`] holds.
#[derive(Clone, Copy, Debug)]
pub(crate) enum Reach {
    /// The child's session and, unless `breakaway_ok`, the descendants that left it.
    Session { breakaway_ok: bool },
    /// The child alone (`silent_breakaway`): what it starts is outside the job.
    Child,
}

/// The kill-on-close stand-in (module docs): dropping it ends every process it holds.
pub(crate) struct Job {
    leader: Arc<Leader>,
    reach: Reach,
    armed: bool,
}

impl Job {
    pub(crate) fn new(leader: Arc<Leader>, reach: Reach) -> Job {
        Job { leader, reach, armed: true }
    }

    /// The processes in the job now, the child included while it runs.
    pub(crate) fn pids(&self) -> Result<Vec<u32>> {
        Ok(members(&self.leader, self.reach)?.iter().map(|m| m.pid.cast_unsigned()).collect())
    }

    /// How many processes are in the job; `None` when the system does not say.
    pub(crate) fn active(&self) -> Option<u32> {
        members(&self.leader, self.reach).ok().map(|m| u32::try_from(m.len()).unwrap_or(u32::MAX))
    }

    /// SIGHUP and SIGCONT to every process of the job now, SIGKILL to whatever is left after
    /// [`GRACE`]. Never waits: the SIGKILL comes from a thread. The processes found now are
    /// ended even if they cannot be found again by then (a descendant in a session of its own
    /// whose parent the SIGHUP ended).
    pub(crate) fn terminate(&self) {
        let found = signal_all(&self.leader, self.reach, libc::SIGHUP);
        if found.is_empty() {
            return;
        }
        resume(&found);
        let seen: Vec<Seen> = found.into_iter().filter(|pid| *pid != self.leader.pid).filter_map(Seen::new).collect();
        let (leader, reach) = (Arc::clone(&self.leader), self.reach);
        let pid = leader.pid;
        let spawned = thread::Builder::new().name(format!("job-end-{pid}")).spawn(move || {
            thread::sleep(GRACE);
            kill_all(&leader, reach, &seen, Instant::now() + KILL_ROUNDS_FOR);
        });
        if let Err(e) = spawned {
            tracing::warn!(pid, error = %e, "process: no thread for the grace period; the job ends at once");
            signal_all(&self.leader, self.reach, libc::SIGKILL);
        }
    }

    /// SIGKILL to every process of the job, repeated until none is left; false when some still
    /// run after `timeout`.
    pub(crate) fn kill(&self, timeout: Duration) -> bool {
        kill_all(&self.leader, self.reach, &[], Instant::now() + timeout)
    }

    /// Lets the job go without ending what is in it.
    pub(crate) fn release(mut self) {
        self.armed = false;
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        if self.armed {
            self.terminate();
        }
    }
}

/// The hangup of a closed terminal: SIGHUP and SIGCONT to every process of the child's
/// session, the processes attached to the terminal (a closed pseudo console signals all of
/// its processes too). Those that left the session are left alone.
pub(crate) fn hang_up(leader: &Leader) {
    resume(&signal_all(leader, Reach::Session { breakaway_ok: true }, libc::SIGHUP));
}

/// SIGCONT to processes just sent SIGHUP: a stopped process would not act on it. Sent to the
/// same list, since the SIGHUP may already have ended a parent through which one was found.
fn resume(pids: &[libc::pid_t]) {
    for pid in pids {
        // SAFETY: kill(2) of a process listed a moment ago.
        unsafe { libc::kill(*pid, libc::SIGCONT) };
    }
}

/// Sends `signal` to every process of the job; returns their pids.
fn signal_all(leader: &Leader, reach: Reach, signal: c_int) -> Vec<libc::pid_t> {
    if let Reach::Child = reach {
        if leader.ended() {
            return Vec::new();
        }
        leader.signal(signal);
        return vec![leader.pid];
    }
    // The list comes first: a signal could end a parent, and a descendant in a session of its
    // own is found only through its parent.
    let found = members(leader, reach);
    // The child's own group in one call, which also reaches what it forks meanwhile.
    leader.signal_group(signal);
    match found {
        Ok(found) => {
            for m in found.iter().filter(|m| m.pgid != leader.pid) {
                // SAFETY: kill(2) of a process listed a moment ago as a member.
                unsafe { libc::kill(m.pid, signal) };
            }
            found.iter().map(|m| m.pid).collect()
        }
        Err(e) => {
            tracing::warn!(pid = leader.pid, error = %e, "process: the job's processes cannot be listed");
            if leader.ended() { Vec::new() } else { vec![leader.pid] }
        }
    }
}

/// SIGKILL rounds to the job and to `seen` until none of them is left or `deadline` passed.
fn kill_all(leader: &Leader, reach: Reach, seen: &[Seen], deadline: Instant) -> bool {
    loop {
        let mut left = signal_all(leader, reach, libc::SIGKILL).len();
        for s in seen.iter().filter(|s| s.runs()) {
            // SAFETY: kill(2) of the very process seen before (same pid, same start time).
            unsafe { libc::kill(s.pid, libc::SIGKILL) };
            left += 1;
        }
        if left == 0 {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(KILL_ROUND);
    }
}

/// A process found once, known again by its pid and start time: a pid can go to another
/// process, the pair cannot.
#[derive(Clone, Copy, Debug)]
struct Seen {
    pid: libc::pid_t,
    started: (u64, u64),
}

impl Seen {
    fn new(pid: libc::pid_t) -> Option<Seen> {
        started(pid).map(|started| Seen { pid, started })
    }

    fn runs(&self) -> bool {
        started(self.pid) == Some(self.started)
    }
}

/// When a process started; `None` once it ended (a zombie included) or when it is another
/// user's.
#[cfg(target_os = "macos")]
fn started(pid: libc::pid_t) -> Option<(u64, u64)> {
    macos::bsd_info(pid).map(|i| (i.pbi_start_tvsec, i.pbi_start_tvusec))
}

#[cfg(not(target_os = "macos"))]
fn started(_pid: libc::pid_t) -> Option<(u64, u64)> {
    None
}

/// A process that runs (zombies are never listed).
#[derive(Clone, Copy, Debug)]
struct Member {
    pid: libc::pid_t,
    ppid: libc::pid_t,
    pgid: libc::pid_t,
}

/// The processes of the job now (module docs).
#[cfg(target_os = "macos")]
fn members(leader: &Leader, reach: Reach) -> io::Result<Vec<Member>> {
    let me = leader.pid;
    let Reach::Session { breakaway_ok } = reach else {
        return Ok(macos::info(me).map(|i| macos::member(me, &i)).into_iter().collect());
    };
    let all: Vec<Member> =
        macos::pids()?.into_iter().filter_map(|pid| macos::info(pid).map(|i| macos::member(pid, &i))).collect();
    // SAFETY: getsid(2) only reads; a process that ended meanwhile gives -1.
    let mut inside: HashSet<libc::pid_t> =
        all.iter().filter(|m| unsafe { libc::getsid(m.pid) } == me).map(|m| m.pid).collect();
    if !breakaway_ok {
        loop {
            let before = inside.len();
            for m in &all {
                if inside.contains(&m.ppid) {
                    inside.insert(m.pid);
                }
            }
            if inside.len() == before {
                break;
            }
        }
    }
    Ok(all.into_iter().filter(|m| inside.contains(&m.pid)).collect())
}

#[cfg(not(target_os = "macos"))]
fn members(_leader: &Leader, _reach: Reach) -> io::Result<Vec<Member>> {
    Err(io::Error::new(io::ErrorKind::Unsupported, "listing a session's processes is implemented on macOS only"))
}

/// The processes that run now.
#[cfg(target_os = "macos")]
pub(crate) fn running_processes() -> Result<Vec<RunningProcess>> {
    Ok(macos::pids()?
        .into_iter()
        .filter_map(|pid| {
            let info = macos::info(pid)?;
            Some(RunningProcess { pid: pid.cast_unsigned(), parent: info.pbsi_ppid, name: macos::name(pid, &info) })
        })
        .collect())
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn running_processes() -> Result<Vec<RunningProcess>> {
    Err(unsupported("the process list"))
}

/// libproc, which lists processes without reading `/proc` or running `ps`.
#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::{CStr, c_int};
    use std::io;
    use std::mem::size_of;
    use std::path::Path;

    use super::Member;

    /// Processes listed at most.
    const MAX_PIDS: usize = 1 << 16;

    /// Every pid now.
    pub(super) fn pids() -> io::Result<Vec<libc::pid_t>> {
        // SAFETY: a size query with no buffer.
        let estimate = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
        let mut room = usize::try_from(estimate).unwrap_or(0).max(256) + 64;
        loop {
            let mut buf: Vec<libc::pid_t> = vec![0; room];
            let bytes = c_int::try_from(room * size_of::<libc::pid_t>()).unwrap_or(c_int::MAX);
            // SAFETY: `buf` holds `bytes` bytes; the call returns how many pids it wrote.
            let n = unsafe { libc::proc_listallpids(buf.as_mut_ptr().cast(), bytes) };
            let Ok(n) = usize::try_from(n) else { return Err(io::Error::last_os_error()) };
            if n < room || room >= MAX_PIDS {
                buf.truncate(n.min(room));
                buf.retain(|pid| *pid > 0);
                return Ok(buf);
            }
            room = (room * 2).min(MAX_PIDS);
        }
    }

    /// The parent, group, state and short name of a process; `None` once it ended (a zombie
    /// included).
    pub(super) fn info(pid: libc::pid_t) -> Option<libc::proc_bsdshortinfo> {
        // SAFETY: all-zero is a valid proc_bsdshortinfo.
        let mut info: libc::proc_bsdshortinfo = unsafe { std::mem::zeroed() };
        let size = c_int::try_from(size_of::<libc::proc_bsdshortinfo>()).ok()?;
        // SAFETY: `info` is `size` bytes long; the flavour needs no permission on the process.
        let n = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDT_SHORTBSDINFO, 0, (&raw mut info).cast(), size) };
        (n == size && info.pbsi_status != libc::SZOMB).then_some(info)
    }

    /// The full BSD record of a process of this user (with its start time); `None` once it
    /// ended (a zombie included) or for another user's process.
    pub(super) fn bsd_info(pid: libc::pid_t) -> Option<libc::proc_bsdinfo> {
        // SAFETY: all-zero is a valid proc_bsdinfo.
        let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
        let size = c_int::try_from(size_of::<libc::proc_bsdinfo>()).ok()?;
        // SAFETY: `info` is `size` bytes long.
        let n = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, (&raw mut info).cast(), size) };
        (n == size && info.pbi_status != libc::SZOMB).then_some(info)
    }

    pub(super) fn member(pid: libc::pid_t, info: &libc::proc_bsdshortinfo) -> Member {
        Member { pid, ppid: info.pbsi_ppid.cast_signed(), pgid: info.pbsi_pgid.cast_signed() }
    }

    /// The executable's file name: the kernel's short name, or the path's last part when the
    /// short name may be cut off.
    pub(super) fn name(pid: libc::pid_t, info: &libc::proc_bsdshortinfo) -> String {
        let comm: Vec<u8> = info.pbsi_comm.iter().map(|c| c.cast_unsigned()).take_while(|c| *c != 0).collect();
        if comm.len() + 1 >= libc::MAXCOMLEN
            && let Some(full) = path_name(pid)
        {
            return full;
        }
        String::from_utf8_lossy(&comm).into_owned()
    }

    fn path_name(pid: libc::pid_t) -> Option<String> {
        let mut buf = vec![0u8; usize::try_from(libc::PROC_PIDPATHINFO_MAXSIZE).ok()?];
        let size = u32::try_from(buf.len()).ok()?;
        // SAFETY: `buf` holds `size` bytes; the path comes back NUL-terminated.
        let n = unsafe { libc::proc_pidpath(pid, buf.as_mut_ptr().cast(), size) };
        if n <= 0 {
            return None;
        }
        let path = CStr::from_bytes_until_nul(&buf).ok()?.to_string_lossy().into_owned();
        Path::new(&path).file_name().map(|n| n.to_string_lossy().into_owned())
    }
}

/// The child's standard streams.
pub(crate) enum Stdio<'a> {
    /// This terminal (the slave) as stdin, stdout and stderr, and as the controlling terminal
    /// of the child's new session.
    Terminal(BorrowedFd<'a>),
    /// These descriptors as stdin, stdout and stderr.
    Fds([BorrowedFd<'a>; 3]),
}

/// What [`spawn`] starts (validated by the caller).
pub(crate) struct Spawn<'a> {
    pub program: &'a Path,
    pub args: &'a [String],
    pub env: &'a [(String, String)],
    pub cwd: &'a Path,
    pub stdio: Stdio<'a>,
    /// Nice value 10, set right after the spawn (the child runs at the normal one until then).
    pub below_normal: bool,
}

fn c_string(bytes: &[u8], what: &str) -> Result<CString> {
    CString::new(bytes).map_err(|_| PtyError::Config(format!("{what} contains a NUL character")))
}

fn spawn_check(r: c_int, what: &str) -> Result<()> {
    if r == 0 { Ok(()) } else { Err(PtyError::Spawn(format!("{what} failed: {}", io::Error::from_raw_os_error(r)))) }
}

/// An initialized `posix_spawnattr_t`, destroyed on drop.
#[cfg(target_os = "macos")]
struct Attr(libc::posix_spawnattr_t);

#[cfg(target_os = "macos")]
impl Attr {
    /// `flags` plus close-every-other-descriptor, default signal actions and an empty mask.
    fn new(flags: c_int) -> Result<Attr> {
        let mut raw: libc::posix_spawnattr_t = std::ptr::null_mut();
        // SAFETY: an out-pointer; the object is owned by the guard only once initialized.
        spawn_check(unsafe { libc::posix_spawnattr_init(&raw mut raw) }, "posix_spawnattr_init")?;
        let mut attr = Attr(raw);
        let flags =
            flags | libc::POSIX_SPAWN_CLOEXEC_DEFAULT | libc::POSIX_SPAWN_SETSIGDEF | libc::POSIX_SPAWN_SETSIGMASK;
        let flags = libc::c_short::try_from(flags).map_err(|_| PtyError::Spawn("spawn flags out of range".into()))?;
        // SAFETY: an initialized attribute object; the signal sets are plain locals it copies.
        unsafe {
            spawn_check(libc::posix_spawnattr_setflags(&raw mut attr.0, flags), "posix_spawnattr_setflags")?;
            let mut defaults: libc::sigset_t = std::mem::zeroed();
            libc::sigfillset(&raw mut defaults);
            libc::sigdelset(&raw mut defaults, libc::SIGKILL);
            libc::sigdelset(&raw mut defaults, libc::SIGSTOP);
            spawn_check(libc::posix_spawnattr_setsigdefault(&raw mut attr.0, &raw const defaults), "setsigdefault")?;
            let mut mask: libc::sigset_t = std::mem::zeroed();
            libc::sigemptyset(&raw mut mask);
            spawn_check(libc::posix_spawnattr_setsigmask(&raw mut attr.0, &raw const mask), "setsigmask")?;
        }
        Ok(attr)
    }
}

#[cfg(target_os = "macos")]
impl Drop for Attr {
    fn drop(&mut self) {
        // SAFETY: initialized by posix_spawnattr_init, destroyed once.
        unsafe { libc::posix_spawnattr_destroy(&raw mut self.0) };
    }
}

/// Initialized `posix_spawn_file_actions_t`, destroyed on drop.
#[cfg(target_os = "macos")]
struct Actions(libc::posix_spawn_file_actions_t);

#[cfg(target_os = "macos")]
impl Actions {
    /// `stdio` as descriptors 0, 1 and 2, then the working folder.
    fn new(stdio: [libc::c_int; 3], cwd: &CStr) -> Result<Actions> {
        let mut raw: libc::posix_spawn_file_actions_t = std::ptr::null_mut();
        // SAFETY: an out-pointer; the object is owned by the guard only once initialized.
        spawn_check(unsafe { libc::posix_spawn_file_actions_init(&raw mut raw) }, "posix_spawn_file_actions_init")?;
        let mut actions = Actions(raw);
        for (target, fd) in (0..).zip(stdio) {
            // SAFETY: an initialized object; the descriptor stays open until the spawn.
            spawn_check(unsafe { libc::posix_spawn_file_actions_adddup2(&raw mut actions.0, fd, target) }, "adddup2")?;
        }
        // SAFETY: an initialized object; `cwd` outlives the spawn.
        spawn_check(
            unsafe { libc::posix_spawn_file_actions_addchdir_np(&raw mut actions.0, cwd.as_ptr()) },
            "addchdir",
        )?;
        Ok(actions)
    }
}

#[cfg(target_os = "macos")]
impl Drop for Actions {
    fn drop(&mut self) {
        // SAFETY: initialized by posix_spawn_file_actions_init, destroyed once.
        unsafe { libc::posix_spawn_file_actions_destroy(&raw mut self.0) };
    }
}

/// Starts the program (module docs). Callers hold [`crate::spawn_lock`].
///
/// A pipe child is one `posix_spawn` with `POSIX_SPAWN_SETSID`. A terminal child needs
/// `TIOCSCTTY`, which only the new session's leader can call and macOS does not do on its own
/// when the spawn opens the terminal, so this process forks; the fork calls `setsid`,
/// `TIOCSCTTY` and then `posix_spawn` with `POSIX_SPAWN_SETEXEC`, which becomes the program
/// with the same attributes and descriptors as a pipe child's spawn.
#[cfg(target_os = "macos")]
pub(crate) fn spawn(s: &Spawn<'_>) -> Result<Arc<Leader>> {
    use std::os::unix::ffi::OsStrExt;

    /// Not in the libc crate: `<spawn.h>`.
    const POSIX_SPAWN_SETSID: c_int = 0x0400;
    const POSIX_SPAWN_SETEXEC: c_int = 0x0040;

    let program = c_string(s.program.as_os_str().as_bytes(), "the program path")?;
    let cwd = c_string(s.cwd.as_os_str().as_bytes(), "the working directory")?;
    let mut argv = vec![program.clone()];
    for arg in s.args {
        argv.push(c_string(arg.as_bytes(), "an argument")?);
    }
    let mut envp = Vec::with_capacity(s.env.len());
    for (i, (name, value)) in s.env.iter().enumerate() {
        envp.push(c_string(format!("{name}={value}").as_bytes(), &format!("environment entry {i}"))?);
    }
    let nul_terminated = |v: &[CString]| -> Vec<*mut libc::c_char> {
        v.iter().map(|c| c.as_ptr().cast_mut()).chain(std::iter::once(std::ptr::null_mut())).collect()
    };
    let (argv, envp) = (nul_terminated(&argv), nul_terminated(&envp));

    let fds = match &s.stdio {
        Stdio::Terminal(tty) => [*tty; 3],
        Stdio::Fds(fds) => *fds,
    };
    // Copies at 3 or above of descriptors that are 0..=2 here, which the first dup2s would
    // overwrite (try_clone_to_owned duplicates to 3 or above).
    let mut raised = Vec::new();
    let mut stdio = [0; 3];
    for (slot, fd) in stdio.iter_mut().zip(fds) {
        *slot = fd.as_raw_fd();
        if *slot <= 2 {
            let copy = fd.try_clone_to_owned()?;
            *slot = copy.as_raw_fd();
            raised.push(copy);
        }
    }
    let actions = Actions::new(stdio, &cwd)?;

    let pid = if let Stdio::Terminal(_) = s.stdio {
        let attr = Attr::new(POSIX_SPAWN_SETEXEC)?;
        fork_into_session(stdio[0], &program, &actions, &attr, &argv, &envp)
            .map_err(|e| PtyError::Spawn(format!("starting {} on the terminal: {e}", s.program.display())))?
    } else {
        let attr = Attr::new(POSIX_SPAWN_SETSID)?;
        let mut pid: libc::pid_t = 0;
        // SAFETY: every pointer is valid for the call: NUL-terminated strings, NULL-terminated
        // argument and environment arrays, initialized attribute and action objects.
        let r = unsafe {
            libc::posix_spawn(
                &raw mut pid,
                program.as_ptr(),
                &raw const actions.0,
                &raw const attr.0,
                argv.as_ptr(),
                envp.as_ptr(),
            )
        };
        if r != 0 {
            return Err(PtyError::Spawn(format!(
                "posix_spawn({}) failed: {}",
                s.program.display(),
                io::Error::from_raw_os_error(r)
            )));
        }
        pid
    };
    drop(raised);
    let leader = Leader::new(pid);
    // SAFETY: setpriority(2) on our own child.
    if s.below_normal && unsafe { libc::setpriority(libc::PRIO_PROCESS, pid.cast_unsigned(), BELOW_NORMAL_NICE) } == -1
    {
        tracing::debug!(pid, error = %io::Error::last_os_error(), "process: below-normal priority not set");
    }
    Ok(leader)
}

/// What the fork reports on its status pipe before it gives up: the step and the error.
#[cfg(target_os = "macos")]
const FORK_STEPS: [&str; 4] = ["setsid", "ioctl(TIOCSCTTY)", "fcntl", "posix_spawn"];

/// Forks a child that leads a new session with `tty` as its controlling terminal and becomes
/// the program. Its errors before the program starts come back on a close-on-exec pipe,
/// which simply closes once the program runs. A failure the kernel meets after it already
/// closed the child's other descriptors shows as the child exiting with 127.
#[cfg(target_os = "macos")]
fn fork_into_session(
    tty: libc::c_int,
    program: &CStr,
    actions: &Actions,
    attr: &Attr,
    argv: &[*mut libc::c_char],
    envp: &[*mut libc::c_char],
) -> io::Result<libc::pid_t> {
    use std::io::Read;

    let (mut status_r, status_w) = std::io::pipe()?;
    let status = status_w.as_raw_fd();
    // Every signal is blocked across the fork, so no handler of this process runs in the
    // child; the program starts with an empty mask and default actions (the attributes).
    // SAFETY: plain signal-mask calls on locals.
    let mut old: libc::sigset_t = unsafe { std::mem::zeroed() };
    // SAFETY: as above.
    unsafe {
        let mut all: libc::sigset_t = std::mem::zeroed();
        libc::sigfillset(&raw mut all);
        libc::pthread_sigmask(libc::SIG_SETMASK, &raw const all, &raw mut old);
    }
    // SAFETY: the child calls only async-signal-safe functions (child_exec) and never returns.
    let pid = unsafe { libc::fork() };
    if pid == 0 {
        // SAFETY: every pointer stays valid in the child, which owns a copy of this memory.
        unsafe { child_exec(tty, status, program.as_ptr(), &actions.0, &attr.0, argv.as_ptr(), envp.as_ptr()) }
    }
    let fork_error = io::Error::last_os_error();
    // SAFETY: restores this thread's mask.
    unsafe { libc::pthread_sigmask(libc::SIG_SETMASK, &raw const old, std::ptr::null_mut()) };
    if pid == -1 {
        return Err(fork_error);
    }
    drop(status_w);
    let mut report = Vec::new();
    status_r.read_to_end(&mut report)?;
    if report.is_empty() {
        return Ok(pid);
    }
    reap(pid, 0);
    let word = |i: usize| report.get(i * 4..i * 4 + 4).and_then(|b| b.try_into().ok()).map(c_int::from_ne_bytes);
    let step = word(0).and_then(|s| usize::try_from(s).ok()).and_then(|s| FORK_STEPS.get(s)).unwrap_or(&"the child");
    let error = word(1).map_or_else(|| io::Error::other("no error code"), io::Error::from_raw_os_error);
    Err(io::Error::new(error.kind(), format!("{step} failed: {error}")))
}

/// The forked child: becomes the session leader, takes the terminal and becomes the program.
///
/// # Safety
/// Called only in the child of `fork`, with valid pointers. Only async-signal-safe functions
/// run here; nothing allocates or takes a lock.
#[cfg(target_os = "macos")]
unsafe fn child_exec(
    tty: libc::c_int,
    status: libc::c_int,
    program: *const libc::c_char,
    actions: *const libc::posix_spawn_file_actions_t,
    attr: *const libc::posix_spawnattr_t,
    argv: *const *mut libc::c_char,
    envp: *const *mut libc::c_char,
) -> ! {
    // SAFETY: async-signal-safe calls with valid arguments (see above).
    unsafe {
        let fail = |step: c_int, code: c_int| -> ! {
            let report = [step.to_ne_bytes(), code.to_ne_bytes()];
            libc::write(status, report.as_ptr().cast(), size_of_val(&report));
            libc::_exit(127)
        };
        if libc::setsid() == -1 {
            fail(0, *libc::__error());
        }
        if libc::ioctl(tty, libc::c_ulong::from(libc::TIOCSCTTY), 0) == -1 {
            fail(1, *libc::__error());
        }
        // POSIX_SPAWN_SETEXEC drops close-on-exec descriptors before its dup2s run.
        if libc::fcntl(tty, libc::F_SETFD, 0) == -1 {
            fail(2, *libc::__error());
        }
        let r = libc::posix_spawn(std::ptr::null_mut(), program, actions, attr, argv, envp);
        fail(3, r)
    }
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn spawn(s: &Spawn<'_>) -> Result<Arc<Leader>> {
    let _ = (s.program, s.args, s.env, s.cwd, &s.stdio, s.below_normal);
    let _ = (c_string, spawn_check);
    Err(unsupported("spawning a process"))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    #[test]
    fn exit_codes_and_signals_are_reported_without_reaping() {
        use std::os::fd::AsFd;

        let dir = tempfile::tempdir().unwrap();
        let (r, w) = std::io::pipe().unwrap();
        let sh = Path::new("/bin/sh");
        let start = |script: &str| {
            let args = vec!["-c".to_string(), script.to_string()];
            let _lock = crate::spawn_lock();
            spawn(&Spawn {
                program: sh,
                args: &args,
                env: &[],
                cwd: dir.path(),
                stdio: Stdio::Fds([r.as_fd(), w.as_fd(), w.as_fd()]),
                below_normal: false,
            })
            .unwrap()
        };
        let leader = start("exit 42");
        assert_eq!(leader.wait(None), Some(42));
        assert_eq!(leader.wait(Some(Duration::ZERO)), Some(42), "a second look sees the same status");
        assert!(leader.ended());

        let leader = start("sleep 30");
        assert_eq!(leader.wait(Some(Duration::from_millis(50))), None);
        let waiter = {
            let leader = Arc::clone(&leader);
            thread::spawn(move || leader.wait(None))
        };
        leader.signal(libc::SIGKILL);
        assert_eq!(leader.wait(Some(Duration::from_secs(10))), Some(128 + 9));
        assert_eq!(waiter.join().unwrap(), Some(128 + 9));
    }

    #[test]
    fn this_process_is_among_those_that_run() {
        let all = running_processes().unwrap();
        let me = all.iter().find(|p| p.pid == std::process::id()).unwrap();
        assert!(!me.name.is_empty() && me.parent != 0, "{me:?}");
    }
}
