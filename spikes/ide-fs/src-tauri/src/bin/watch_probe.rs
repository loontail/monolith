//! W2-14 S-IDE-2: notify 9 event volume, rescans and CPU while builds run in a scratch
//! clone (no Tauri; shares only procmem.rs with the app).
//!
//! Raw `ReadDirectoryChangesWatcher` events are counted per bucket, per second and in
//! 10 ms bins of UI-relevant paths (for offline batch simulation). With `--debounce-ms`,
//! a `notify-debouncer-full` watcher on the same roots counts its batches; `--cache`
//! picks its file-ID cache (`fileid` = the crate's Windows default `FileIdMap`, which
//! walks every root at `watch()`; `none` = `NoCache`). `--probe-every N` writes a marker
//! file into the first root every N seconds and measures event latency.
//! Stops when `<out>/stop` exists or after `--secs`.
//!
//! Usage: watch_probe --out <dir> --root <dir> [--root <dir>]... [--debounce-ms 100]
//!        [--cache fileid|none] [--secs N] [--probe-every N] [--label name]

#[path = "../procmem.rs"]
#[allow(dead_code)]
mod procmem;

use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use notify::{Config, EventKind, EventKindMask, RecommendedWatcher, RecursiveMode, Watcher};
use notify_debouncer_full::{DebounceEventResult, FileIdCache, FileIdMap, NoCache, new_debouncer_opt};
use serde_json::json;

const BUCKETS: [&str; 7] = ["src", "target", "node_modules", "git_objects", "git_meta", "gen", "probe"];
const GEN_DIRS: [&str; 6] = [".svelte-kit", "build", "dist", "gen", ".vite", ".turbo"];
const PROBE_PREFIX: &str = ".idefs-probe-";

struct Args {
    roots: Vec<PathBuf>,
    out: PathBuf,
    debounce_ms: Option<u64>,
    cache: String,
    secs: u64,
    probe_every: u64,
    label: String,
}

fn parse_args() -> Args {
    let mut a = Args {
        roots: vec![],
        out: PathBuf::from("out"),
        debounce_ms: None,
        cache: "fileid".into(),
        secs: 24 * 3600,
        probe_every: 0,
        label: "run".into(),
    };
    let mut it = std::env::args().skip(1);
    while let Some(k) = it.next() {
        let v = it.next().unwrap_or_else(|| panic!("{k} needs a value"));
        match k.as_str() {
            "--root" => a.roots.push(PathBuf::from(v)),
            "--out" => a.out = PathBuf::from(v),
            "--debounce-ms" => a.debounce_ms = Some(v.parse().expect("ms")),
            "--cache" => a.cache = v,
            "--secs" => a.secs = v.parse().expect("secs"),
            "--probe-every" => a.probe_every = v.parse().expect("secs"),
            "--label" => a.label = v,
            _ => panic!("unknown argument {k}"),
        }
    }
    assert!(!a.roots.is_empty(), "at least one --root");
    a
}

#[derive(Default)]
struct Stats {
    sec_paths: Vec<[u64; 7]>,
    sec_events: Vec<u64>,
    sec_rescan: Vec<u64>,
    sec_errors: Vec<u64>,
    sec_deb_batches: Vec<u64>,
    sec_deb_events: Vec<u64>,
    sec_deb_src: Vec<u64>,
    sec_deb_rescan: Vec<u64>,
    /// 10 ms bins: UI-relevant raw paths (`src` bucket only) and all raw paths.
    bins_src: BTreeMap<u64, u32>,
    bins_all: BTreeMap<u64, u32>,
    kinds: BTreeMap<String, u64>,
    error_samples: Vec<String>,
    rescan_ms: Vec<u64>,
    deb_max_batch: u64,
    probe_written: BTreeMap<String, Instant>,
    probe_raw_seen: BTreeMap<String, f64>,
    probe_deb_seen: BTreeMap<String, f64>,
}

fn grow<T: Default + Clone>(v: &mut Vec<T>, i: usize) {
    if v.len() <= i {
        v.resize(i + 1, T::default());
    }
}

fn bucket(roots: &[PathBuf], p: &Path) -> usize {
    let Some(rel) = roots.iter().find_map(|r| p.strip_prefix(r).ok()) else { return 0 };
    let comps: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect();
    let first = comps.first().map(String::as_str).unwrap_or("");
    if first.starts_with(PROBE_PREFIX) {
        6
    } else if comps.iter().any(|c| c == "node_modules") {
        2
    } else if first == "target" {
        1
    } else if first == ".git" {
        if comps.get(1).map(String::as_str) == Some("objects") { 3 } else { 4 }
    } else if comps.iter().any(|c| GEN_DIRS.contains(&c.as_str())) {
        5
    } else {
        0
    }
}

fn kind_name(k: &EventKind) -> String {
    let s = format!("{k:?}");
    s.chars().take(48).collect()
}

fn probe_name(p: &Path) -> Option<String> {
    let n = p.file_name()?.to_string_lossy().into_owned();
    n.starts_with(PROBE_PREFIX).then_some(n)
}

fn start_debouncer<C: FileIdCache + Send + 'static>(
    cache: C,
    ms: u64,
    roots: &[PathBuf],
    stats: Arc<Mutex<Stats>>,
    t0: Instant,
) -> (Box<dyn std::any::Any>, f64) {
    let roots_h = roots.to_vec();
    let cfg = notify_debouncer_full::Config::default()
        .with_timeout(Duration::from_millis(ms))
        .with_notify_config(Config::default().with_event_kinds(EventKindMask::CORE));
    let mut deb = new_debouncer_opt::<_, RecommendedWatcher, C>(
        cfg,
        move |res: DebounceEventResult| {
            let sec = t0.elapsed().as_secs() as usize;
            let mut s = stats.lock().unwrap();
            grow(&mut s.sec_deb_batches, sec);
            grow(&mut s.sec_deb_events, sec);
            grow(&mut s.sec_deb_src, sec);
            grow(&mut s.sec_deb_rescan, sec);
            s.sec_deb_batches[sec] += 1;
            match res {
                Ok(events) => {
                    let n = events.len() as u64;
                    s.sec_deb_events[sec] += n;
                    s.deb_max_batch = s.deb_max_batch.max(n);
                    for e in &events {
                        if e.event.need_rescan() {
                            s.sec_deb_rescan[sec] += 1;
                        }
                        for p in &e.event.paths {
                            if bucket(&roots_h, p) == 0 {
                                s.sec_deb_src[sec] += 1;
                            }
                            if let Some(n) = probe_name(p)
                                && let Some(w) = s.probe_written.get(&n).copied()
                            {
                                s.probe_deb_seen.entry(n).or_insert(w.elapsed().as_secs_f64() * 1000.0);
                            }
                        }
                    }
                }
                Err(errs) => {
                    grow(&mut s.sec_errors, sec);
                    s.sec_errors[sec] += errs.len() as u64;
                    for e in errs.iter().take(3) {
                        if s.error_samples.len() < 20 {
                            s.error_samples.push(format!("debouncer: {e}"));
                        }
                    }
                }
            }
        },
        cache,
    )
    .expect("debouncer");
    let t = Instant::now();
    for r in roots {
        deb.watch(r, RecursiveMode::Recursive).expect("debouncer watch");
    }
    let watch_ms = t.elapsed().as_secs_f64() * 1000.0;
    (Box::new(deb), watch_ms)
}

fn main() {
    let args = parse_args();
    std::fs::create_dir_all(&args.out).expect("out dir");
    let stop_file = args.out.join("stop");
    let _ = std::fs::remove_file(&stop_file);
    let roots: Vec<PathBuf> = args.roots.iter().map(|r| r.canonicalize().expect("root exists")).collect();
    let pid = std::process::id();
    let t0 = Instant::now();
    let epoch0 = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64;
    let stats = Arc::new(Mutex::new(Stats::default()));
    let mem_start = procmem::sample(pid);

    // The raw watcher: one recursive ReadDirectoryChangesW per root.
    let raw_stats = stats.clone();
    let raw_roots = roots.clone();
    let mut raw = RecommendedWatcher::new(
        move |res: notify::Result<notify::Event>| {
            let el = t0.elapsed();
            let sec = el.as_secs() as usize;
            let bin = (el.as_millis() / 10) as u64;
            let mut s = raw_stats.lock().unwrap();
            grow(&mut s.sec_events, sec);
            grow(&mut s.sec_paths, sec);
            grow(&mut s.sec_rescan, sec);
            grow(&mut s.sec_errors, sec);
            match res {
                Ok(e) => {
                    s.sec_events[sec] += 1;
                    if e.need_rescan() {
                        s.sec_rescan[sec] += 1;
                        s.rescan_ms.push(el.as_millis() as u64);
                    }
                    *s.kinds.entry(kind_name(&e.kind)).or_default() += 1;
                    for p in &e.paths {
                        let b = bucket(&raw_roots, p);
                        s.sec_paths[sec][b] += 1;
                        *s.bins_all.entry(bin).or_default() += 1;
                        if b == 0 {
                            *s.bins_src.entry(bin).or_default() += 1;
                        }
                        if let Some(n) = probe_name(p)
                            && let Some(w) = s.probe_written.get(&n).copied()
                        {
                            s.probe_raw_seen.entry(n).or_insert(w.elapsed().as_secs_f64() * 1000.0);
                        }
                    }
                }
                Err(err) => {
                    s.sec_errors[sec] += 1;
                    if s.error_samples.len() < 20 {
                        s.error_samples.push(format!("raw: {err}"));
                    }
                }
            }
        },
        Config::default().with_event_kinds(EventKindMask::CORE),
    )
    .expect("raw watcher");
    let t_raw = Instant::now();
    for r in &roots {
        raw.watch(r, RecursiveMode::Recursive).expect("raw watch");
    }
    let raw_watch_ms = t_raw.elapsed().as_secs_f64() * 1000.0;
    let mem_after_raw = procmem::sample(pid);

    let (deb, deb_watch_ms) = match args.debounce_ms {
        Some(ms) if args.cache == "none" => {
            let (d, w) = start_debouncer(NoCache, ms, &roots, stats.clone(), t0);
            (Some(d), w)
        }
        Some(ms) => {
            let (d, w) = start_debouncer(FileIdMap::new(), ms, &roots, stats.clone(), t0);
            (Some(d), w)
        }
        None => (None, 0.0),
    };
    let mem_after_deb = procmem::sample(pid);
    eprintln!(
        "watch_probe {}: {} roots; raw watch {raw_watch_ms:.1} ms; debouncer watch {deb_watch_ms:.1} ms",
        args.label,
        roots.len()
    );

    let mut sec_cpu_ms: Vec<f64> = Vec::new();
    let mut sec_ws: Vec<u64> = Vec::new();
    let mut sec_private: Vec<u64> = Vec::new();
    let mut last_cpu = procmem::sample(pid).map_or(0.0, |s| s.2);
    let mut probe_n = 0u64;
    let mut next_tick = Duration::from_secs(1);
    loop {
        let el = t0.elapsed();
        if el < next_tick {
            std::thread::sleep(next_tick - el);
        }
        let sec = next_tick.as_secs();
        next_tick += Duration::from_secs(1);
        if let Some((ws, pb, cpu)) = procmem::sample(pid) {
            sec_cpu_ms.push(cpu - last_cpu);
            sec_ws.push(ws);
            sec_private.push(pb);
            last_cpu = cpu;
        }
        if args.probe_every > 0 && sec.is_multiple_of(args.probe_every) {
            probe_n += 1;
            let name = format!("{PROBE_PREFIX}{probe_n}.txt");
            let path = roots[0].join(&name);
            stats.lock().unwrap().probe_written.insert(name, Instant::now());
            let _ = std::fs::write(&path, b"probe");
        }
        if sec >= args.secs || stop_file.exists() {
            break;
        }
    }
    drop(deb);
    drop(raw);
    for n in 1..=probe_n {
        let _ = std::fs::remove_file(roots[0].join(format!("{PROBE_PREFIX}{n}.txt")));
    }

    let s = stats.lock().unwrap();
    let mut totals = [0u64; 7];
    for row in &s.sec_paths {
        for (i, v) in row.iter().enumerate() {
            totals[i] += v;
        }
    }
    // Keyed by marker number, so the analysis can place each one in its phase.
    let lat = |m: &BTreeMap<String, f64>| {
        m.iter()
            .filter_map(|(k, v)| {
                Some((k.trim_start_matches(PROBE_PREFIX).trim_end_matches(".txt").parse::<u64>().ok()?, *v))
            })
            .collect::<BTreeMap<u64, f64>>()
    };
    let summary = json!({
        "label": args.label,
        "notify": "9.0.0",
        "notifyDebouncerFull": "0.8.0",
        "roots": roots.len(),
        "epochStartMs": epoch0,
        "durationS": t0.elapsed().as_secs_f64(),
        "debounceMs": args.debounce_ms,
        "cache": if args.debounce_ms.is_some() { args.cache.as_str() } else { "-" },
        "rawWatchMs": raw_watch_ms,
        "debouncerWatchMs": deb_watch_ms,
        "memStart": mem_start.map(|m| json!({"ws": m.0, "private": m.1})),
        "memAfterRawWatch": mem_after_raw.map(|m| json!({"ws": m.0, "private": m.1})),
        "memAfterDebouncerWatch": mem_after_deb.map(|m| json!({"ws": m.0, "private": m.1})),
        "buckets": BUCKETS,
        "totalPaths": totals,
        "totalEvents": s.sec_events.iter().sum::<u64>(),
        "totalRescans": s.sec_rescan.iter().sum::<u64>(),
        "rescanAtMs": s.rescan_ms,
        "totalErrors": s.sec_errors.iter().sum::<u64>(),
        "errorSamples": s.error_samples,
        "kinds": s.kinds,
        "debBatches": s.sec_deb_batches.iter().sum::<u64>(),
        "debEvents": s.sec_deb_events.iter().sum::<u64>(),
        "debSrcPaths": s.sec_deb_src.iter().sum::<u64>(),
        "debRescans": s.sec_deb_rescan.iter().sum::<u64>(),
        "debMaxBatch": s.deb_max_batch,
        "probeWrites": probe_n,
        "probeRawLatencyMs": lat(&s.probe_raw_seen),
        "probeDebLatencyMs": lat(&s.probe_deb_seen),
        "perSecond": {
            "paths": s.sec_paths,
            "events": s.sec_events,
            "rescans": s.sec_rescan,
            "errors": s.sec_errors,
            "debBatches": s.sec_deb_batches,
            "debEvents": s.sec_deb_events,
            "debSrc": s.sec_deb_src,
            "cpuMs": sec_cpu_ms,
            "workingSet": sec_ws,
            "privateBytes": sec_private,
        },
        "bins10msSrc": s.bins_src.iter().map(|(k, v)| [*k, u64::from(*v)]).collect::<Vec<_>>(),
        "bins10msAll": s.bins_all.iter().map(|(k, v)| [*k, u64::from(*v)]).collect::<Vec<_>>(),
    });
    let path = args.out.join(format!("watch-{}.json", args.label));
    std::fs::write(&path, serde_json::to_vec(&summary).unwrap()).expect("write summary");
    eprintln!("watch_probe {}: wrote {}", args.label, path.display());
}
