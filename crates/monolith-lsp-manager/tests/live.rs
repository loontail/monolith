//! The one live download (W4-12; W4-10's layout check): OFF unless `MONOLITH_LSP_LIVE=1` is
//! set. It installs one server from the real catalog (ZLS by default: GitHub releases, about
//! 5 MB, checked with the pinned SHA-256, GitHub's digest and the publisher's minisign
//! signature), then resolves its launch, which shows the real archive layout, and prints every
//! installed file.
//!
//! - `MONOLITH_LSP_LIVE_SERVER=<id>` picks another catalog server (W4-10 ran `rust-analyzer`).
//! - `MONOLITH_LSP_LIVE_DIR=<lsp folder>` installs into that store instead of a temporary one
//!   (a dev data root's `lsp` folder, so a dev app uses the install; never the user's own).
//!
//! Never set the variables in the gate or CI: the gate must not touch the internet.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use monolith_lsp_manager::catalog::Catalog;
use monolith_lsp_manager::grant::UserClick;
use monolith_lsp_manager::state::Choice;
use monolith_lsp_manager::{Fetcher, Manager};

#[test]
fn a_real_download_when_opted_in() {
    if std::env::var("MONOLITH_LSP_LIVE").ok().as_deref() != Some("1") {
        eprintln!("skipped: set MONOLITH_LSP_LIVE=1 to download a server from its official source (real network)");
        return;
    }
    let id = std::env::var("MONOLITH_LSP_LIVE_SERVER").unwrap_or_else(|_| "zls".into());
    let temp = tempfile::tempdir().unwrap();
    let store = std::env::var("MONOLITH_LSP_LIVE_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| temp.path().join("lsp"));
    let catalog = Catalog::embedded().unwrap();
    let entry = catalog.servers.iter().find(|s| s.id == id).expect("a catalog server").clone();
    let language = entry.languages.first().cloned().expect("a language");
    let m = Manager::new(store.clone(), catalog, Fetcher::new("0.0.0-live-test"));
    let click = UserClick::clicked("live-test");
    let done = m.install(&click, &id, &|_| {}, &[]).unwrap();
    assert!(!done.checks.is_empty(), "a publisher check passed");
    m.set_choice(&click, &language, Some(Choice::Managed { server: id.clone() }), &[]).unwrap();
    let launch = m.resolve(&language, temp.path(), &[]).unwrap();
    assert!(launch.program.is_file(), "{:?}", launch.program);
    let base = std::path::Path::new(&done.path);
    eprintln!("installed {id} {} into {} ({} bytes on disk)", done.version, done.path, done.disk_size);
    eprintln!("checks passed: {}", done.checks.join(", "));
    for asset in &entry.assets {
        eprintln!("asset {} {} bytes sha256 {}", asset.name, asset.size, asset.sha256.as_deref().unwrap_or("-"));
    }
    eprintln!("launch: {} {:?}", launch.program.strip_prefix(base).unwrap_or(&launch.program).display(), launch.args);
    let mut stack = vec![base.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for e in std::fs::read_dir(&dir).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else {
                eprintln!("  {}", p.strip_prefix(base).unwrap().display());
            }
        }
    }
}
