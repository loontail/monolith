//! A 1 GB log is indexed in under a second (roadmap W3-06a acceptance). It writes 1 GiB to
//! the temp folder and deletes it again, so it is ignored by default; run it with
//! `cargo test -p dardanus-workspace --release --test big_log -- --ignored --nocapture`.

#![cfg(windows)]
#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::io::Write;
use std::time::Instant;

use dardanus_core::workspace::RootKind;
use dardanus_workspace::{RootSpec, Workspace};

const GIB: u64 = 1 << 30;

#[test]
#[ignore = "writes 1 GiB to the temp folder; run explicitly"]
fn a_one_gigabyte_log_is_indexed_in_under_a_second() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("logs");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("big.log");
    let t = Instant::now();
    {
        let mut f = std::io::BufWriter::with_capacity(8 << 20, std::fs::File::create(&path).unwrap());
        let mut n = 0u64;
        let mut written = 0u64;
        while written < GIB {
            let line = format!(
                "2026-11-24T12:00:00.{:06}Z INFO request {n} served in {} ms path=/api/v1/items/{}\n",
                n % 1_000_000,
                n % 997,
                n % 10_007
            );
            f.write_all(line.as_bytes()).unwrap();
            written += line.len() as u64;
            n += 1;
        }
        f.flush().unwrap();
    }
    let size = std::fs::metadata(&path).unwrap().len();
    eprintln!("wrote {:.2} GiB in {:.1} s", size as f64 / GIB as f64, t.elapsed().as_secs_f64());
    let ws = Workspace::new(&common::spec(tmp.path()));
    let root = ws
        .add_root(RootSpec { kind: RootKind::Project, path: dir.clone(), scope: "s".into(), read_only: false })
        .unwrap();
    let t = Instant::now();
    let info = ws.line_index(&root.id, "big.log").unwrap();
    let took = t.elapsed();
    eprintln!("indexed {} lines, {:.2} GiB, in {} ms", info.lines, info.bytes as f64 / GIB as f64, took.as_millis());
    let mid = ws.read_lines(&root.id, "big.log", info.lines / 2, 3).unwrap();
    let last = ws.read_lines(&root.id, "big.log", info.lines - 1, 5).unwrap();
    eprintln!("middle: {:?}\nlast: {:?}", mid.lines[0], last.lines);
    assert_eq!(info.bytes, size);
    assert!(mid.lines[0].contains(&format!("request {} ", info.lines / 2)));
    assert_eq!(last.lines.len(), 1);
    drop(ws);
    std::fs::remove_file(&path).unwrap();
    assert!(took.as_secs_f64() < 1.0, "indexing took {took:?}");
}
