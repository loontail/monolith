//! `--flood <MB/s>` (fake-only): ANSI-coloured lines at a steady rate (1 MB = 10^6
//! bytes) until killed, the output closes, or `FAKE_CLAUDE_FLOOD_SECONDS` elapse.
//! `--flood max` (or `0`) writes as fast as possible.

use std::io::Write;
use std::time::{Duration, Instant};

use serde_json::json;

use crate::log::log;
use crate::rng::Rng;
use crate::turn;

pub fn run(rate: &str) -> i32 {
    let mbps = if rate == "max" { 0.0 } else { rate.parse::<f64>().unwrap_or(0.0) };
    let bytes_per_sec = mbps * 1_000_000.0;
    let limit = std::env::var("FAKE_CLAUDE_FLOOD_SECONDS")
        .ok()
        .and_then(|v| v.trim().parse::<f64>().ok())
        .filter(|s| s.is_finite() && *s >= 0.0)
        .map(Duration::from_secs_f64);
    // About 50 writes per second at the target rate.
    let chunk_size =
        if bytes_per_sec > 0.0 { ((bytes_per_sec / 50.0) as usize).clamp(256, 64 * 1024) } else { 64 * 1024 };
    let (mut rng, _) = Rng::from_env();
    let mut rng = rng.fork();
    let start = Instant::now();
    let mut written: u64 = 0;
    let mut line_no: u64 = 0;
    let mut out = std::io::stdout().lock();
    loop {
        if limit.is_some_and(|l| start.elapsed() >= l) {
            break;
        }
        let mut chunk = String::with_capacity(chunk_size + 256);
        while chunk.len() < chunk_size {
            line_no += 1;
            let colour = 31 + rng.below(6);
            let style = if line_no.is_multiple_of(7) { "1;" } else { "" };
            chunk.push_str(&format!("\x1b[{style}{colour}m{line_no:08}\x1b[0m {}\r\n", turn::sentence(&mut rng)));
        }
        if out.write_all(chunk.as_bytes()).and_then(|_| out.flush()).is_err() {
            break;
        }
        written += chunk.len() as u64;
        if bytes_per_sec > 0.0 {
            let target = Duration::from_secs_f64(written as f64 / bytes_per_sec);
            let elapsed = start.elapsed();
            if target > elapsed {
                let mut nap = target - elapsed;
                if let Some(l) = limit {
                    nap = nap.min(l.saturating_sub(elapsed));
                }
                std::thread::sleep(nap);
            }
        }
    }
    log(
        "flood",
        json!({ "bytes": written, "lines": line_no, "seconds": start.elapsed().as_secs_f64(), "rate_mb_s": mbps }),
    );
    0
}
