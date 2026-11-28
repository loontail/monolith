//! scrub-fixtures: copy recorded payloads from a raw folder into a fixture folder with
//! personal data replaced, or check a folder for leftovers.
//!
//! Usage:
//!   scrub-fixtures scrub <raw-dir> <fixture-dir> [--user <name>]... [--host <name>]...
//!   scrub-fixtures check <dir> [--user <name>]... [--host <name>]...
//!   scrub-fixtures normalize <capture.ndjson> <fixtures/claude/<version>/stream/<scenario>.ndjson>
//!   scrub-fixtures scenarios
//!
//! `normalize` turns a dev capture (`<MONOLITH_HOME>\captures\<session>.ndjson`) into a
//! recording (`scrub_fixtures::normalize`), scrubs it and writes it; it refuses a file name that
//! is no capture scenario. `scenarios` lists the scenarios and which the newest folder lacks.
//!
//! The recording machine's user, profile folder, computer and DNS host names are always
//! added. Files are read as UTF-8 or UTF-16 and written as UTF-8; other binary files are
//! refused (scrub) or reported (check). `scrub` plans every destination first and writes
//! nothing if any file cannot be processed.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use scrub_fixtures::{Identity, Scrubber, decode_text, safe_file_name};

fn files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
    for entry in std::fs::read_dir(dir).with_context(|| format!("reading {}", dir.display()))? {
        let path = entry?.path();
        if path.is_dir() {
            files(&path, out)?;
        } else {
            out.push(path);
        }
    }
    Ok(())
}

fn run() -> Result<i32> {
    let mut args = std::env::args().skip(1);
    let mode = args.next().context(
        "usage: scrub-fixtures scrub <raw> <out> | check <dir> | normalize <capture> <recording> | scenarios",
    )?;
    let mut positional = Vec::new();
    let mut identity = Identity::from_env();
    while let Some(a) = args.next() {
        match a.as_str() {
            "--user" => identity.users.push(args.next().context("--user value")?),
            "--host" => identity.hosts.push(args.next().context("--host value")?),
            _ => positional.push(PathBuf::from(a)),
        }
    }
    let mut scrubber = Scrubber::new(identity);
    match mode.as_str() {
        "scrub" => {
            let [raw, out] = positional.as_slice() else { bail!("scrub needs <raw-dir> <fixture-dir>") };
            let mut list = Vec::new();
            files(raw, &mut list)?;
            list.sort();
            // Phase 1: plan and scrub everything in memory.
            let mut planned: Vec<(PathBuf, String)> = Vec::new();
            for path in &list {
                let rel = path.strip_prefix(raw)?;
                let bytes = std::fs::read(path)?;
                let Some(text) = decode_text(&bytes) else {
                    bail!("not text (UTF-8 or UTF-16): {}; nothing written", rel.display());
                };
                let clean = scrubber.scrub(&text);
                let mut dest = out.clone();
                for comp in rel.components() {
                    let name = comp.as_os_str().to_string_lossy();
                    dest.push(safe_file_name(&scrubber.scrub(&name)));
                }
                planned.push((dest, clean));
            }
            // Phase 2: write.
            for (dest, clean) in &planned {
                if let Some(parent) = dest.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                std::fs::write(dest, clean)?;
            }
            println!("scrubbed {} files into {}", planned.len(), out.display());
            Ok(0)
        }
        "check" => {
            let [dir] = positional.as_slice() else { bail!("check needs <dir>") };
            let mut list = Vec::new();
            files(dir, &mut list)?;
            let mut bad = 0;
            for path in list {
                let rel = path.strip_prefix(dir).unwrap_or(&path).to_string_lossy().into_owned();
                let name_hits = scrubber.findings(&rel);
                let bytes = std::fs::read(&path)?;
                let hits = match decode_text(&bytes) {
                    Some(text) => scrubber.findings(&text),
                    None => vec!["binary (cannot be checked)"],
                };
                if !hits.is_empty() || !name_hits.is_empty() {
                    bad += 1;
                    println!("{rel}: content {hits:?}, name {name_hits:?}");
                }
            }
            if bad > 0 {
                println!("check: {bad} file(s) still contain personal data");
                Ok(1)
            } else {
                println!("check: OK");
                Ok(0)
            }
        }
        "normalize" => {
            let [capture, out] = positional.as_slice() else { bail!("normalize needs <capture> <recording>") };
            let name = out.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            if scrub_fixtures::scenarios::scenario(&name).is_none() {
                bail!("{name} is no capture scenario (scrub-fixtures scenarios lists them)");
            }
            let bytes = std::fs::read(capture).with_context(|| format!("reading {}", capture.display()))?;
            let text = decode_text(&bytes).context("the capture is not text")?;
            let normalized = scrub_fixtures::normalize::normalize(&text).map_err(anyhow::Error::msg)?;
            let clean = scrubber.scrub(&normalized);
            let left = scrubber.findings(&clean);
            if !left.is_empty() {
                bail!("still personal after scrubbing ({left:?}); nothing written");
            }
            if let Some(parent) = out.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(out, clean)?;
            println!("normalized {} into {}", capture.display(), out.display());
            Ok(0)
        }
        "scenarios" => {
            let (version, dir) = scrub_fixtures::fixtures::newest();
            let have: Vec<String> = scrub_fixtures::fixtures::recordings(&dir).into_iter().map(|(n, _)| n).collect();
            for s in scrub_fixtures::scenarios::SCENARIOS {
                let mark = if have.iter().any(|n| n == s.name) { "recorded" } else { "MISSING" };
                println!("{} ({mark} in {version}): {}\n  frames: {}", s.name, s.does, s.frames.join(", "));
            }
            Ok(0)
        }
        other => bail!("unknown mode {other}"),
    }
}

fn main() {
    match run() {
        Ok(code) => std::process::exit(code),
        Err(e) => {
            eprintln!("scrub-fixtures: {e:#}");
            std::process::exit(2);
        }
    }
}
