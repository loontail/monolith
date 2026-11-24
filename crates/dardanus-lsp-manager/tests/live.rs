//! The one live download (W4-12): OFF unless `DARDANUS_LSP_LIVE=1` is set. It installs ZLS from
//! the real catalog (GitHub releases, about 5 MB, checked with the pinned SHA-256, GitHub's
//! digest and the publisher's minisign signature) into a temporary store, then resolves its
//! launch, which shows the real archive layout. Never set the variable in the gate or CI: the
//! gate must not touch the internet.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use dardanus_lsp_manager::catalog::Catalog;
use dardanus_lsp_manager::grant::UserClick;
use dardanus_lsp_manager::state::Choice;
use dardanus_lsp_manager::{Fetcher, Manager};

#[test]
fn a_real_download_when_opted_in() {
    if std::env::var("DARDANUS_LSP_LIVE").ok().as_deref() != Some("1") {
        eprintln!("skipped: set DARDANUS_LSP_LIVE=1 to download ZLS from GitHub (real network)");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let m = Manager::new(dir.path().join("lsp"), Catalog::embedded().unwrap(), Fetcher::new("0.0.0-live-test"));
    let click = UserClick::clicked("live-test");
    let done = m.install(&click, "zls", &|_| {}, &[]).unwrap();
    assert!(done.checks.contains(&"githubDigest".to_string()) && done.checks.contains(&"minisign".to_string()));
    m.set_choice(&click, "zig", Some(Choice::Managed { server: "zls".into() }), &[]).unwrap();
    let launch = m.resolve("zig", dir.path(), &[]).unwrap();
    assert!(launch.program.ends_with("zls.exe"), "{:?}", launch.program);
    eprintln!("installed {} into {}", done.version, done.path);
}
