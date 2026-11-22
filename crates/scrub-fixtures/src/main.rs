//! scrub-fixtures: copy recorded payloads from a raw folder into a fixture folder with
//! personal data replaced, or check a folder for leftovers.
//!
//! Usage:
//!   scrub-fixtures scrub <raw-dir> <fixture-dir> [--user <name>]... [--host <name>]...
//!   scrub-fixtures check <dir> [--user <name>]... [--host <name>]...
//!
//! The recording machine's user, profile folder and computer names are always added.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result, bail};
use scrub_fixtures::{Identity, Scrubber};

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
    let mode = args.next().context("usage: scrub-fixtures scrub <raw> <out> | check <dir>")?;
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
            let mut count = 0;
            for path in list {
                let rel = path.strip_prefix(raw)?;
                let bytes = std::fs::read(&path)?;
                let Ok(text) = String::from_utf8(bytes) else {
                    eprintln!("skipped (not UTF-8): {}", rel.display());
                    continue;
                };
                let clean = scrubber.scrub(&text);
                let rel_clean = PathBuf::from(scrubber.scrub(&rel.to_string_lossy()));
                let dest = out.join(rel_clean);
                if let Some(parent) = dest.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                std::fs::write(&dest, clean)?;
                count += 1;
            }
            println!("scrubbed {count} files into {}", out.display());
            Ok(0)
        }
        "check" => {
            let [dir] = positional.as_slice() else { bail!("check needs <dir>") };
            let mut list = Vec::new();
            files(dir, &mut list)?;
            let mut bad = 0;
            for path in list {
                let text = String::from_utf8_lossy(&std::fs::read(&path)?).into_owned();
                let name_hits = scrubber.findings(&path.to_string_lossy());
                let hits = scrubber.findings(&text);
                if !hits.is_empty() || !name_hits.is_empty() {
                    bad += 1;
                    println!("{}: {:?} {:?}", path.display(), hits, name_hits);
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
