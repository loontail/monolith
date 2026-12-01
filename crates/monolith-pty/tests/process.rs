//! The pipe host (`monolith_pty::process`) against the test child: stdin, stdout and stderr
//! round trips, the explicit environment, the exit code, terminate and the job tree (on macOS
//! the child's session).

#![cfg(any(windows, target_os = "macos"))]
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::io::{BufRead, BufReader, Write};
use std::time::{Duration, Instant};

use common::{ProcessProbe, TIMEOUT, base_env, child_exe};
use monolith_pty::process::{PipeChild, PipeConfig};

fn config(dir: &std::path::Path, args: &[&str]) -> PipeConfig {
    PipeConfig::new(child_exe(), args.iter().map(|a| a.to_string()).collect(), base_env(), dir.to_path_buf())
}

fn lines(file: std::fs::File) -> std::sync::mpsc::Receiver<String> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(file).lines() {
            let Ok(line) = line else { break };
            if tx.send(line.trim_end_matches('\r').to_string()).is_err() {
                break;
            }
        }
    });
    rx
}

#[test]
fn lines_round_trip_and_the_exit_code_arrives_after_stdin_closes() {
    let dir = tempfile::tempdir().unwrap();
    let child = PipeChild::spawn(&config(dir.path(), &["pipes"])).unwrap();
    let out = lines(child.take_stdout().unwrap());
    let err = lines(child.take_stderr().unwrap());
    assert!(child.take_stdout().is_none(), "taken once");
    assert_eq!(out.recv_timeout(TIMEOUT).unwrap(), "READY");
    let mut stdin = child.take_stdin().unwrap();
    stdin.write_all(b"{\"type\":\"user\"}\nsecond\n").unwrap();
    assert_eq!(out.recv_timeout(TIMEOUT).unwrap(), "out:{\"type\":\"user\"}");
    assert_eq!(out.recv_timeout(TIMEOUT).unwrap(), "out:second");
    assert_eq!(err.recv_timeout(TIMEOUT).unwrap(), "err:{\"type\":\"user\"}");
    assert_eq!(err.recv_timeout(TIMEOUT).unwrap(), "err:second");
    assert_eq!(child.wait(Some(Duration::from_millis(200))), None, "still running while stdin is open");
    drop(stdin);
    assert_eq!(out.recv_timeout(TIMEOUT).unwrap(), "EOF");
    assert_eq!(child.wait(Some(TIMEOUT)), Some(3));
}

#[test]
fn the_environment_is_exactly_the_given_block() {
    let dir = tempfile::tempdir().unwrap();
    // SAFETY: test-only; no other thread of this test reads it.
    unsafe { std::env::set_var("MONOLITH_PTY_PARENT_ONLY", "leak") };
    let child =
        PipeChild::spawn(&config(dir.path(), &["env", "MONOLITH_PTY_TEST", "MONOLITH_PTY_PARENT_ONLY", "PATH"]))
            .unwrap();
    let out = lines(child.take_stdout().unwrap());
    let got: Vec<String> = (0..3).map(|_| out.recv_timeout(TIMEOUT).unwrap()).collect();
    assert_eq!(got[0], "ENV MONOLITH_PTY_TEST=visible");
    assert_eq!(got[1], "ENV MONOLITH_PTY_PARENT_ONLY unset");
    assert_eq!(got[2], "ENV PATH unset");
    assert_eq!(child.wait(Some(TIMEOUT)), Some(0));
}

#[test]
fn terminate_and_drop_end_the_whole_job() {
    let dir = tempfile::tempdir().unwrap();
    let child = PipeChild::spawn(&config(dir.path(), &["grandchild"])).unwrap();
    let out = lines(child.take_stdout().unwrap());
    let line = out.recv_timeout(TIMEOUT).unwrap();
    let grandchild: u32 = line.strip_prefix("GRANDCHILD ").and_then(|p| p.trim().parse().ok()).expect(&line);
    let grand = ProcessProbe::open(grandchild);
    let me = ProcessProbe::open(child.pid());
    assert!(!grand.ended_within(Duration::ZERO));
    let started = Instant::now();
    child.terminate();
    assert!(me.ended_within(Duration::from_secs(10)), "the child survived terminate");
    assert!(grand.ended_within(Duration::from_secs(10)), "the detached grandchild survived the job");
    assert!(child.wait(Some(Duration::from_secs(1))).is_some());
    eprintln!("terminate took {:?}", started.elapsed());

    let child = PipeChild::spawn(&config(dir.path(), &["grandchild"])).unwrap();
    let out = lines(child.take_stdout().unwrap());
    let line = out.recv_timeout(TIMEOUT).unwrap();
    let grandchild: u32 = line.strip_prefix("GRANDCHILD ").and_then(|p| p.trim().parse().ok()).expect(&line);
    let grand = ProcessProbe::open(grandchild);
    drop(child);
    assert!(grand.ended_within(Duration::from_secs(10)), "drop leaves no descendant");
}

/// What an ended child left running lives on after `finish`, as after a terminal command, and
/// ends with `end_tree`.
#[test]
fn finish_leaves_what_the_child_started_and_end_tree_leaves_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let start = || {
        let child = PipeChild::spawn(&config(dir.path(), &["leave"])).unwrap();
        let out = lines(child.take_stdout().unwrap());
        let line = out.recv_timeout(TIMEOUT).unwrap();
        let pid: u32 = line.strip_prefix("GRANDCHILD ").and_then(|p| p.trim().parse().ok()).expect(&line);
        (child, ProcessProbe::open(pid))
    };
    let (child, left) = start();
    assert_eq!(child.wait(Some(TIMEOUT)), Some(0), "the child ended by itself");
    assert_eq!(child.tree_runs(), Some(true));
    child.finish();
    let survived = !left.ended_within(Duration::from_millis(500));
    left.kill();
    assert!(survived, "what the child left running ended with its job");

    let (child, left) = start();
    assert_eq!(child.wait(Some(TIMEOUT)), Some(0));
    assert!(child.end_tree(Duration::from_secs(10)), "something of the job is left");
    assert_eq!(child.tree_runs(), Some(false));
    assert!(left.ended_within(Duration::from_secs(1)));
}

#[test]
fn a_below_normal_child_runs_like_any_other() {
    let dir = tempfile::tempdir().unwrap();
    let mut c = config(dir.path(), &["exit", "5"]);
    c.below_normal = true;
    c.quiet = true;
    let child = PipeChild::spawn(&c).unwrap();
    assert_eq!(child.wait(Some(TIMEOUT)), Some(5));
}

/// While another spawn of the app holds the lock nothing starts here.
#[test]
fn a_spawn_waits_for_the_apps_spawn_lock() {
    let dir = tempfile::tempdir().unwrap();
    let config = config(dir.path(), &["exit", "5"]);
    let held = monolith_pty::spawn_lock();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || tx.send(PipeChild::spawn(&config).map(|c| c.wait(Some(TIMEOUT)))));
    assert!(rx.recv_timeout(Duration::from_millis(500)).is_err(), "it started beside the holder");
    drop(held);
    assert_eq!(rx.recv_timeout(TIMEOUT).unwrap().unwrap(), Some(5));
}

#[test]
fn the_processes_of_the_job_are_listed() {
    let dir = tempfile::tempdir().unwrap();
    let child = PipeChild::spawn(&config(dir.path(), &["grandchild"])).unwrap();
    let out = lines(child.take_stdout().unwrap());
    let line = out.recv_timeout(TIMEOUT).unwrap();
    let grandchild: u32 = line.strip_prefix("GRANDCHILD ").and_then(|p| p.trim().parse().ok()).expect(&line);
    let pids = child.process_ids().unwrap();
    assert!(pids.contains(&child.pid()) && pids.contains(&grandchild), "{pids:?}");
    assert!(!pids.contains(&std::process::id()));
    // One of another job.
    let other = PipeChild::spawn(&config(dir.path(), &["grandchild"])).unwrap();
    assert!(!child.process_ids().unwrap().contains(&other.pid()));
    child.terminate();
    assert_eq!(child.process_ids().unwrap(), Vec::<u32>::new());

    let mut c = config(dir.path(), &["grandchild"]);
    c.job = false;
    let free = PipeChild::spawn(&c).unwrap();
    assert_eq!(free.process_ids().unwrap(), Vec::<u32>::new(), "without a job nothing is known");
    let out = lines(free.take_stdout().unwrap());
    let line = out.recv_timeout(TIMEOUT).unwrap();
    let grandchild: u32 = line.strip_prefix("GRANDCHILD ").and_then(|p| p.trim().parse().ok()).expect(&line);
    let grand = ProcessProbe::open(grandchild);
    free.terminate();
    grand.kill();
}

#[test]
fn with_silent_breakaway_only_the_child_ends_with_the_job() {
    // The sign-in's job; a browser the CLI starts is a plain CreateProcess child.
    let dir = tempfile::tempdir().unwrap();
    let mut c = config(dir.path(), &["grandchild"]);
    c.silent_breakaway = true;
    let child = PipeChild::spawn(&c).unwrap();
    let out = lines(child.take_stdout().unwrap());
    let line = out.recv_timeout(TIMEOUT).unwrap();
    let grandchild: u32 = line.strip_prefix("GRANDCHILD ").and_then(|p| p.trim().parse().ok()).expect(&line);
    let grand = ProcessProbe::open(grandchild);
    let me = ProcessProbe::open(child.pid());
    child.terminate();
    assert!(me.ended_within(Duration::from_secs(10)), "the child survived terminate");
    let survived = !grand.ended_within(Duration::from_millis(500));
    grand.kill();
    assert!(survived, "a grandchild of a silent-breakaway job died with the job");
}

/// Only the three pipe ends reach the child, not even a descriptor without close-on-exec,
/// and it has no terminal to open (as `CREATE_NO_WINDOW` keeps a console away).
#[cfg(unix)]
#[test]
fn only_the_pipes_are_inherited_and_no_terminal() {
    use std::os::fd::AsRawFd;

    let dir = tempfile::tempdir().unwrap();
    let leak = std::fs::File::open(child_exe()).unwrap();
    // SAFETY: clears the close-on-exec flag of a descriptor this test owns.
    assert_ne!(unsafe { libc::fcntl(leak.as_raw_fd(), libc::F_SETFD, 0) }, -1);
    let child = PipeChild::spawn(&config(dir.path(), &["fds"])).unwrap();
    let out = lines(child.take_stdout().unwrap());
    assert_eq!(out.recv_timeout(TIMEOUT).unwrap(), "FDS none");
    assert_eq!(child.wait(Some(TIMEOUT)), Some(0));
    drop(leak);

    let child = PipeChild::spawn(&config(dir.path(), &["tty"])).unwrap();
    let out = lines(child.take_stdout().unwrap());
    assert_eq!(out.recv_timeout(TIMEOUT).unwrap(), "TTY ctty=false leader=true fg=false");
    assert_eq!(child.wait(Some(TIMEOUT)), Some(0));
}

/// The exit code of a child a signal ended is 128 + the signal, as shells report it.
#[cfg(unix)]
#[test]
fn a_killed_child_reports_the_signal() {
    let dir = tempfile::tempdir().unwrap();
    let child = PipeChild::spawn(&config(dir.path(), &["sleep"])).unwrap();
    assert!(child.end_tree(Duration::from_secs(10)));
    assert_eq!(child.wait(Some(TIMEOUT)), Some(128 + 9));
    assert_eq!(child.tree_runs(), Some(false));
}

#[test]
fn a_missing_program_fails_with_a_config_error() {
    let dir = tempfile::tempdir().unwrap();
    let mut c = config(dir.path(), &[]);
    c.program = dir.path().join("missing.exe");
    assert!(matches!(PipeChild::spawn(&c), Err(monolith_pty::PtyError::Config(_))));
}
