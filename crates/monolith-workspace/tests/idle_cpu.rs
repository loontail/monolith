//! Idle CPU with three watched roots is about 0. Its
//! own test binary, so no other test runs in the process while it measures. Windows and macOS
//! (where the process times come from).

#![cfg(any(windows, target_os = "macos"))]
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::Arc;
use std::time::{Duration, Instant};

use monolith_core::workspace::RootKind;
use monolith_workspace::{RootSpec, Workspace};

/// Kernel plus user time of this process, in 100 ns units.
#[cfg(windows)]
fn cpu_time() -> u64 {
    use windows::Win32::Foundation::FILETIME;
    use windows::Win32::System::Threading::{GetCurrentProcess, GetProcessTimes};
    let (mut a, mut b, mut k, mut u) =
        (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    // SAFETY: valid out pointers; the pseudo handle needs no closing.
    unsafe { GetProcessTimes(GetCurrentProcess(), &mut a, &mut b, &mut k, &mut u) }.unwrap();
    let t = |f: FILETIME| (u64::from(f.dwHighDateTime) << 32) | u64::from(f.dwLowDateTime);
    t(k) + t(u)
}

/// Kernel plus user time of this process, in 100 ns units.
#[cfg(target_os = "macos")]
fn cpu_time() -> u64 {
    // SAFETY: an all-zero rusage is valid, and the call fills it.
    let mut r: libc::rusage = unsafe { std::mem::zeroed() };
    // SAFETY: a valid out pointer.
    assert_eq!(unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut r) }, 0);
    let t = |v: libc::timeval| u64::try_from(v.tv_sec).unwrap() * 10_000_000 + u64::try_from(v.tv_usec).unwrap() * 10;
    t(r.ru_utime) + t(r.ru_stime)
}

#[test]
fn three_watched_roots_cost_about_nothing_while_idle() {
    let tmp = tempfile::tempdir().unwrap();
    let ws = Workspace::new(&common::spec(tmp.path()));
    let mut ids = Vec::new();
    for i in 0..3 {
        let dir = tmp.path().join(format!("root{i}"));
        for j in 0..50 {
            common::write(&dir.join(format!("d{}", j % 5)).join(format!("f{j}.txt")), "x");
        }
        let root = ws
            .add_root(RootSpec { kind: RootKind::Project, path: dir, scope: format!("s{i}"), read_only: false })
            .unwrap();
        ids.push(ws.watch(&root.id, Arc::new(|_| {})).unwrap());
    }
    assert_eq!(ws.watched_roots(), 3);
    std::thread::sleep(Duration::from_millis(500));
    let (c0, t0) = (cpu_time(), Instant::now());
    std::thread::sleep(Duration::from_secs(5));
    let (c1, wall) = (cpu_time(), t0.elapsed());
    let cpu_ms = (c1 - c0) as f64 / 10_000.0;
    let share = cpu_ms / wall.as_secs_f64() / 10.0;
    eprintln!(
        "idle with 3 watched roots: {cpu_ms:.1} ms of CPU in {:.1} s ({share:.3} % of one core)",
        wall.as_secs_f64()
    );
    // GetProcessTimes ticks at 15.6 ms; allow two ticks (getrusage is finer).
    assert!(cpu_ms <= 31.3, "{cpu_ms} ms of CPU while idle");
    for id in ids {
        ws.unwatch(id);
    }
}
