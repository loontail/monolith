//! Memory and CPU time of a process and all its descendants (the WebView2 browser,
//! renderer, GPU and utility processes are children of the host).

use serde::Serialize;
use windows::Win32::Foundation::{CloseHandle, FILETIME};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::ProcessStatus::{
    GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX,
};
use windows::Win32::System::Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProcInfo {
    pub pid: u32,
    pub ppid: u32,
    pub name: String,
    pub working_set: u64,
    pub private_bytes: u64,
    pub cpu_ms: f64,
}

fn ft(t: FILETIME) -> u64 {
    (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime)
}

/// Kernel plus user CPU time of a process in milliseconds, and its memory counters.
pub fn sample(pid: u32) -> Option<(u64, u64, f64)> {
    // SAFETY: plain Win32 queries on a handle we open and close here.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut pmc =
            PROCESS_MEMORY_COUNTERS_EX { cb: size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32, ..Default::default() };
        let mem_ok = GetProcessMemoryInfo(h, (&raw mut pmc).cast::<PROCESS_MEMORY_COUNTERS>(), pmc.cb).is_ok();
        let (mut c, mut e, mut k, mut u) =
            (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        let cpu = if GetProcessTimes(h, &mut c, &mut e, &mut k, &mut u).is_ok() {
            (ft(k) + ft(u)) as f64 / 10_000.0
        } else {
            0.0
        };
        let _ = CloseHandle(h);
        mem_ok.then_some((pmc.WorkingSetSize as u64, pmc.PrivateUsage as u64, cpu))
    }
}

pub fn tree(root: u32) -> Vec<ProcInfo> {
    let mut all: Vec<(u32, u32, String)> = Vec::new();
    // SAFETY: a toolhelp snapshot walked and closed here.
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return vec![] };
        let mut e = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        if Process32FirstW(snap, &mut e).is_ok() {
            loop {
                let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                all.push((e.th32ProcessID, e.th32ParentProcessID, String::from_utf16_lossy(&e.szExeFile[..len])));
                if Process32NextW(snap, &mut e).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
    }
    let mut keep = vec![root];
    let mut i = 0;
    while i < keep.len() {
        let p = keep[i];
        for (pid, ppid, _) in &all {
            if *ppid == p && !keep.contains(pid) && *pid != 0 {
                keep.push(*pid);
            }
        }
        i += 1;
    }
    all.into_iter()
        .filter(|(pid, _, _)| keep.contains(pid))
        .filter_map(|(pid, ppid, name)| {
            let (ws, pb, cpu) = sample(pid)?;
            Some(ProcInfo { pid, ppid, name, working_set: ws, private_bytes: pb, cpu_ms: cpu })
        })
        .collect()
}
