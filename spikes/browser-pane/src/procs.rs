//! This process and its descendants (WebView2 browser, renderer, GPU and utility processes
//! are children of the host): memory counters and command lines. Only processes of our own
//! tree are opened; nothing else on the machine is queried.

use serde::Serialize;
use serde_json::{Value, json};
use windows::Wdk::System::Threading::{NtQueryInformationProcess, PROCESSINFOCLASS};
use windows::Win32::Foundation::{CloseHandle, UNICODE_STRING};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::ProcessStatus::{
    GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX,
};
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Proc {
    pub pid: u32,
    pub ppid: u32,
    pub name: String,
    pub working_set: u64,
    pub private_bytes: u64,
    pub cmdline: Option<String>,
}

impl Proc {
    /// Chromium's process type (`--type=`), or "browser" for the process without one.
    pub fn kind(&self) -> String {
        let Some(c) = &self.cmdline else { return "?".into() };
        match c.split("--type=").nth(1) {
            Some(rest) => rest.split_whitespace().next().unwrap_or("?").trim_matches('"').to_string(),
            None => "browser".into(),
        }
    }
    pub fn user_data_dir(&self) -> Option<String> {
        let c = self.cmdline.as_ref()?;
        let rest = c.split("--user-data-dir=").nth(1)?;
        let v =
            if let Some(q) = rest.strip_prefix('"') { q.split('"').next()? } else { rest.split_whitespace().next()? };
        Some(v.to_string())
    }
}

fn memory(pid: u32) -> Option<(u64, u64)> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut pmc =
            PROCESS_MEMORY_COUNTERS_EX { cb: size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32, ..Default::default() };
        let ok = GetProcessMemoryInfo(h, (&raw mut pmc).cast::<PROCESS_MEMORY_COUNTERS>(), pmc.cb).is_ok();
        let _ = CloseHandle(h);
        ok.then_some((pmc.WorkingSetSize as u64, pmc.PrivateUsage as u64))
    }
}

/// The command line through `ProcessCommandLineInformation` (60), which needs only
/// PROCESS_QUERY_LIMITED_INFORMATION.
pub fn cmdline(pid: u32) -> Option<String> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut len = 0u32;
        let _ = NtQueryInformationProcess(h, PROCESSINFOCLASS(60), std::ptr::null_mut(), 0, &mut len);
        let mut out = None;
        if len > 0 && len < 1 << 20 {
            let mut buf = vec![0u64; (len as usize).div_ceil(8)];
            let st = NtQueryInformationProcess(h, PROCESSINFOCLASS(60), buf.as_mut_ptr().cast(), len, &mut len);
            if st.0 >= 0 {
                let us = &*(buf.as_ptr() as *const UNICODE_STRING);
                if !us.Buffer.is_null() {
                    let s = std::slice::from_raw_parts(us.Buffer.0, us.Length as usize / 2);
                    out = Some(String::from_utf16_lossy(s));
                }
            }
        }
        let _ = CloseHandle(h);
        out
    }
}

pub fn tree(root: u32) -> Vec<Proc> {
    let mut all: Vec<(u32, u32, String)> = Vec::new();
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
            let (ws, pb) = memory(pid)?;
            Some(Proc { pid, ppid, name, working_set: ws, private_bytes: pb, cmdline: cmdline(pid) })
        })
        .collect()
}

/// Puts a WebView2 browser process into a kill-on-close job owned by this process, so it
/// cannot outlive the host whatever still runs in it.
pub fn tie_to_host(pid: u32) -> Result<(), String> {
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation, SetInformationJobObject,
    };
    use windows::Win32::System::Threading::{PROCESS_SET_QUOTA, PROCESS_TERMINATE};
    unsafe {
        let job = CreateJobObjectW(None, None).map_err(|e| e.to_string())?;
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            (&raw const info).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
        .map_err(|e| e.to_string())?;
        let p = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, pid).map_err(|e| e.to_string())?;
        let r = AssignProcessToJobObject(job, p).map_err(|e| e.to_string());
        let _ = CloseHandle(p);
        // The job handle stays open until this process ends.
        r
    }
}

/// The WebView2 browser process whose data folder is `udf`, and its descendants.
pub fn env_tree(all: &[Proc], udf: &str) -> Vec<Proc> {
    let norm = |s: &str| s.trim_end_matches('\\').to_ascii_lowercase();
    let Some(browser) = all
        .iter()
        .find(|p| p.kind() == "browser" && p.user_data_dir().is_some_and(|d| norm(&d).starts_with(&norm(udf))))
    else {
        return vec![];
    };
    let mut keep = vec![browser.pid];
    let mut i = 0;
    while i < keep.len() {
        let p = keep[i];
        for q in all {
            if q.ppid == p && !keep.contains(&q.pid) {
                keep.push(q.pid);
            }
        }
        i += 1;
    }
    all.iter().filter(|p| keep.contains(&p.pid)).cloned().collect()
}

/// Memory of one environment's processes, grouped by Chromium process type.
pub fn summary(procs: &[Proc]) -> Value {
    let mut by: std::collections::BTreeMap<String, (u32, u64, u64)> = Default::default();
    for p in procs {
        let e = by.entry(p.kind()).or_default();
        e.0 += 1;
        e.1 += p.private_bytes;
        e.2 += p.working_set;
    }
    let total_pb: u64 = procs.iter().map(|p| p.private_bytes).sum();
    let total_ws: u64 = procs.iter().map(|p| p.working_set).sum();
    json!({
        "processes": procs.len(),
        "privateMB": mb(total_pb),
        "workingSetMB": mb(total_ws),
        "byType": by.into_iter().map(|(k, (n, pb, ws))| (k, json!({ "n": n, "privateMB": mb(pb), "workingSetMB": mb(ws) }))).collect::<serde_json::Map<_, _>>(),
    })
}

pub fn mb(b: u64) -> f64 {
    (b as f64 / 1048576.0 * 10.0).round() / 10.0
}
