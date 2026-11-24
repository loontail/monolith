//! Idle CPU with three watched roots is about 0 (roadmap W3-06a; spike-ide 4.8, 26). Its
//! own test binary, so no other test runs in the process while it measures.

#![cfg(windows)]
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::Arc;
use std::time::{Duration, Instant};

use dardanus_core::workspace::RootKind;
use dardanus_workspace::{RootSpec, Workspace};

/// Kernel plus user time of this process, in 100 ns units.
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
    // GetProcessTimes ticks at 15.6 ms; allow two ticks.
    assert!(cpu_ms <= 31.3, "{cpu_ms} ms of CPU while idle");
    for id in ids {
        ws.unwatch(id);
    }
}
