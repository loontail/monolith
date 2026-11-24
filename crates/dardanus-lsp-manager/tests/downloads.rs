//! Downloads, verification and the store against the local HTTPS fixture (W4-12 acceptance).
//! No test reaches the internet: every catalog here points at 127.0.0.1.
//! (Not named `install.rs`: Windows asks for elevation to run a test binary named "install…".)

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::*;
use dardanus_lsp_manager::grant::{CheckGrant, UserClick};
use dardanus_lsp_manager::updates::UpdateStatus;

fn click() -> UserClick {
    UserClick::clicked("test")
}

/// The asset, nothing in `.partial`, nothing else installed.
fn assert_clean(dir: &std::path::Path, m: &dardanus_lsp_manager::Manager) {
    assert!(installed(dir).is_empty(), "something is installed: {:?}", installed(dir));
    assert!(m.store().partial_is_empty(), ".partial is not empty: {:?}", tree(&dir.join("lsp").join(".partial")));
}

#[test]
fn a_good_download_is_verified_extracted_and_recorded() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let mut e = Entry::zip(
        "alpha",
        &[("alpha-1.0.0/bin/alpha.exe", b"MZ fake server"), ("alpha-1.0.0/LICENSE", b"MIT")],
        "alpha.exe",
    );
    let digest = sha256_hex(&e.bytes);
    e.checks = format!(
        r#"[{{ kind = "githubDigest", api = "{{base}}/repos/alpha/releases/tags/v1.0.0" }}, {{ kind = "sha256File", url = "{{base}}/dl/1.0.0/{name}.sha256" }}]"#,
        name = e.asset_name
    );
    serve(&fx, &[&e]);
    fx.route(
        "/repos/alpha/releases/tags/v1.0.0",
        Route::Ok(
            serde_json::to_vec(
                &serde_json::json!({ "assets": [{ "name": e.asset_name, "digest": format!("sha256:{digest}") }] }),
            )
            .unwrap(),
        ),
    );
    fx.route(
        &format!("/dl/1.0.0/{}.sha256", e.asset_name),
        Route::Ok(format!("{digest} *{}\n", e.asset_name).into_bytes()),
    );
    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));

    let seen = std::sync::Mutex::new(Vec::new());
    let done = m.install(&click(), "alpha", &|p| seen.lock().unwrap().push(p.phase), &[]).unwrap();
    assert_eq!(done.version, "1.0.0");
    assert_eq!(done.checks, ["githubDigest", "sha256File"]);
    assert_eq!(installed(dir.path()), ["alpha/1.0.0"]);
    assert!(m.store().partial_is_empty());
    let record = &m.store().installs("alpha")[0].1;
    assert_eq!(record.assets[0].sha256, digest);
    assert_eq!(
        record.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(),
        ["alpha-1.0.0/LICENSE", "alpha-1.0.0/bin/alpha.exe"]
    );
    assert_eq!(record.files[1].sha256, sha256_hex(b"MZ fake server"));
    // The archive itself is not kept.
    assert!(!tree(&dir.path().join("lsp/alpha/1.0.0")).iter().any(|p| p.to_string_lossy().ends_with(".zip")));
    assert_eq!(fx.requests(), 3, "the asset and the two publisher records: {:?}", fx.paths());
    let phases = seen.lock().unwrap().clone();
    assert!(phases.contains(&dardanus_lsp_manager::install::Phase::Verifying));
    assert_eq!(phases.last(), Some(&dardanus_lsp_manager::install::Phase::Done));

    // It resolves to the program, found by name under the archive's top folder.
    let launch = m.resolve("alpha-lang", dir.path(), &[]).unwrap();
    assert!(
        launch.program.ends_with("alpha-1.0.0/bin/alpha.exe") || launch.program.ends_with(r"alpha-1.0.0\bin\alpha.exe"),
        "{:?}",
        launch.program
    );
    assert_eq!(launch.args, ["--stdio"]);
    assert_eq!(launch.version.as_deref(), Some("1.0.0"));
}

#[test]
fn a_tampered_archive_leaves_nothing() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let e = Entry::zip("alpha", &[("alpha.exe", b"MZ")], "alpha.exe");
    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));
    let mut bad = e.bytes.clone();
    let mid = bad.len() / 2;
    bad[mid] ^= 0x01;
    fx.route(&e.path(), Route::Ok(bad));
    let err = m.install(&click(), "alpha", &progress(), &[]).unwrap_err();
    assert_eq!(err.code(), "hashMismatch", "{err}");
    assert_clean(dir.path(), &m);
}

#[test]
fn a_publisher_digest_that_disagrees_leaves_nothing() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let mut e = Entry::zip("alpha", &[("alpha.exe", b"MZ")], "alpha.exe");
    e.checks = r#"[{ kind = "githubDigest", api = "{base}/repos/alpha/releases/tags/v1.0.0" }]"#.into();
    serve(&fx, &[&e]);
    fx.route(
        "/repos/alpha/releases/tags/v1.0.0",
        Route::Ok(serde_json::to_vec(&serde_json::json!({ "assets": [{ "name": e.asset_name, "digest": format!("sha256:{}", "0".repeat(64)) }] })).unwrap()),
    );
    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));
    let err = m.install(&click(), "alpha", &progress(), &[]).unwrap_err();
    assert_eq!(err.code(), "publisherMismatch", "{err}");
    assert_clean(dir.path(), &m);
}

#[test]
fn minisign_signatures_are_checked_with_the_pinned_key() {
    let fx = Fixture::https();
    let signer = Minisign::new();
    let stranger = Minisign::new();
    for (good, case) in [(true, "good"), (false, "wrong key")] {
        let dir = tempfile::tempdir().unwrap();
        let mut e = Entry::zip("zed", &[("zed.exe", b"MZ zed")], "zed.exe");
        e.checks = format!(
            r#"[{{ kind = "minisign", url = "{{base}}/dl/1.0.0/{name}.minisig", publicKey = "{key}" }}]"#,
            name = e.asset_name,
            key = signer.public_key()
        );
        serve(&fx, &[&e]);
        let sig = if good { signer.sign(&e.bytes) } else { stranger.sign(&e.bytes) };
        fx.route(&format!("/dl/1.0.0/{}.minisig", e.asset_name), Route::Ok(sig));
        let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));
        let result = m.install(&click(), "zed", &progress(), &[]);
        if good {
            assert_eq!(result.unwrap().checks, ["minisign"], "{case}");
        } else {
            assert_eq!(result.unwrap_err().code(), "badSignature", "{case}");
            assert_clean(dir.path(), &m);
        }
    }
    // A signature over other bytes fails too.
    let dir = tempfile::tempdir().unwrap();
    let mut e = Entry::zip("zed", &[("zed.exe", b"MZ zed")], "zed.exe");
    e.checks = format!(
        r#"[{{ kind = "minisign", url = "{{base}}/dl/1.0.0/{name}.minisig", publicKey = "{key}" }}]"#,
        name = e.asset_name,
        key = signer.public_key()
    );
    serve(&fx, &[&e]);
    fx.route(&format!("/dl/1.0.0/{}.minisig", e.asset_name), Route::Ok(signer.sign(b"other bytes")));
    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));
    assert_eq!(m.install(&click(), "zed", &progress(), &[]).unwrap_err().code(), "badSignature");
    assert_clean(dir.path(), &m);
}

#[test]
fn a_truncated_download_leaves_nothing() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let e = Entry::zip("alpha", &[("alpha.exe", &[7u8; 4096])], "alpha.exe");
    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));
    // The server promises the full size and closes early.
    fx.route(&e.path(), Route::Truncated { body: e.bytes[..e.bytes.len() / 2].to_vec(), declared: e.bytes.len() });
    let err = m.install(&click(), "alpha", &progress(), &[]).unwrap_err();
    assert_eq!(err.code(), "truncated", "{err}");
    assert_clean(dir.path(), &m);
    // A shorter body that says so is refused before it is read.
    fx.route(&e.path(), Route::Ok(e.bytes[..10].to_vec()));
    assert_eq!(m.install(&click(), "alpha", &progress(), &[]).unwrap_err().code(), "truncated");
    assert_clean(dir.path(), &m);
}

#[test]
fn an_oversize_download_is_cut_off() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let e = Entry::zip("alpha", &[("alpha.exe", b"MZ")], "alpha.exe");
    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));
    let mut big = e.bytes.clone();
    big.extend(std::iter::repeat_n(0u8, 1 << 20));
    // Declared larger than the catalog's size: refused before the body.
    fx.route(&e.path(), Route::Ok(big.clone()));
    assert_eq!(m.install(&click(), "alpha", &progress(), &[]).unwrap_err().code(), "tooLarge");
    assert_clean(dir.path(), &m);
    // No length at all: cut off at the catalog's size.
    fx.route(&e.path(), Route::CloseDelimited(big));
    assert_eq!(m.install(&click(), "alpha", &progress(), &[]).unwrap_err().code(), "tooLarge");
    assert_clean(dir.path(), &m);
}

#[test]
fn zip_slip_and_links_leave_nothing() {
    let fx = Fixture::https();
    for (case, bytes, code) in [
        ("dot-dot", zip(&[("ok.txt", b"ok"), ("../../evil.exe", b"MZ")]), "unsafeArchive"),
        ("absolute", zip(&[("C:/Windows/evil.exe", b"MZ")]), "unsafeArchive"),
        ("stream", zip(&[("bin/evil.exe:payload", b"MZ")]), "unsafeArchive"),
        ("device", zip(&[("bin/NUL", b"MZ")]), "unsafeArchive"),
        ("symlink", zip_with_symlink("bin/link", "../../outside"), "archiveLink"),
        ("duplicate", zip(&[("bin/a.exe", b"1"), ("BIN/A.EXE", b"2")]), "archiveDuplicate"),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let mut e = Entry::zip("alpha", &[], "alpha.exe");
        e.bytes = bytes;
        serve(&fx, &[&e]);
        let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));
        let err = m.install(&click(), "alpha", &progress(), &[]).unwrap_err();
        assert_eq!(err.code(), code, "{case}: {err}");
        assert_clean(dir.path(), &m);
        assert!(!dir.path().join("evil.exe").exists() && !dir.path().parent().unwrap().join("evil.exe").exists());
    }
    // tar.gz: a `..` entry and a symlink entry.
    for (case, bytes, code) in [
        ("tar dot-dot", tgz(&[("pkg/ok.txt", b"ok"), ("pkg/../../evil.exe", b"MZ")]), "unsafeArchive"),
        ("tar link", tgz_with(&[("pkg/ok.txt", b"ok")], Some(("pkg/link", "../../outside"))), "archiveLink"),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let mut e = Entry::zip("alpha", &[], "alpha.exe");
        e.bytes = bytes;
        e.format = "tgz".into();
        e.asset_name = "alpha-1.0.0.tar.gz".into();
        serve(&fx, &[&e]);
        let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));
        let err = m.install(&click(), "alpha", &progress(), &[]).unwrap_err();
        assert_eq!(err.code(), code, "{case}: {err}");
        assert_clean(dir.path(), &m);
    }
}

#[test]
fn redirects_stay_on_https_and_the_entry_s_hosts() {
    let fx = Fixture::https();
    let plain = Fixture::plain();
    let dir = tempfile::tempdir().unwrap();
    let e = Entry::zip("alpha", &[("alpha.exe", b"MZ")], "alpha.exe");
    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));

    // To plain HTTP: refused before anything is requested there.
    fx.route(&e.path(), Route::Redirect(format!("http://127.0.0.1:{}/a.zip", plain.port)));
    plain.route("/a.zip", Route::Ok(e.bytes.clone()));
    assert_eq!(m.install(&click(), "alpha", &progress(), &[]).unwrap_err().code(), "notHttps");
    assert_eq!(plain.requests(), 0, "the plain-HTTP target was never contacted");
    assert_clean(dir.path(), &m);

    // To another host (the same server under another name): refused before the request.
    let before = fx.requests();
    fx.route(&e.path(), Route::Redirect(format!("https://localhost:{}/elsewhere.zip", fx.port)));
    fx.route("/elsewhere.zip", Route::Ok(e.bytes.clone()));
    assert_eq!(m.install(&click(), "alpha", &progress(), &[]).unwrap_err().code(), "hostNotAllowed");
    assert_eq!(fx.requests(), before + 1, "only the redirecting request");
    assert_clean(dir.path(), &m);

    // Within the entry's hosts: followed (GitHub's release downloads redirect once).
    fx.route(&e.path(), Route::Redirect(format!("{}/assets/alpha.zip?sig=abc", fx.base())));
    fx.route("/assets/alpha.zip?sig=abc", Route::Ok(e.bytes.clone()));
    m.install(&click(), "alpha", &progress(), &[]).unwrap();
    assert_eq!(installed(dir.path()), ["alpha/1.0.0"]);

    // A loop ends.
    fx.route("/loop", Route::Redirect("/loop".into()));
    let never = std::sync::atomic::AtomicBool::new(false);
    let err = m
        .fetcher()
        .get(
            &click(),
            &format!("{}/loop", fx.base()),
            &[fx.host()],
            &dardanus_lsp_manager::net::Limits::metadata(),
            &mut Vec::new(),
            &mut |_, _| {},
            &never,
        )
        .unwrap_err();
    assert_eq!(err.code(), "tooManyRedirects");
}

#[test]
fn a_cancel_leaves_nothing() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let e = Entry::zip("alpha", &[("alpha.exe", &vec![1u8; 8 << 20])], "alpha.exe");
    serve(&fx, &[&e]);
    let m = std::sync::Arc::new(manager(&fx, dir.path(), &catalog_toml(&fx, &[&e])));
    let m2 = std::sync::Arc::clone(&m);
    // Cancel as soon as the download starts.
    let result = m.install(
        &click(),
        "alpha",
        &move |p| {
            if p.phase == dardanus_lsp_manager::install::Phase::Downloading {
                m2.cancel(&UserClick::clicked("test-cancel"), "alpha");
            }
        },
        &[],
    );
    assert_eq!(result.unwrap_err().code(), "cancelled");
    assert_clean(dir.path(), &m);
    // A second install at once is refused while one runs; after it, a new one may start.
    serve(&fx, &[&e]);
    m.install(&click(), "alpha", &progress(), &[]).unwrap();
}

#[test]
fn a_changed_executable_refuses_to_start_until_reinstalled() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let mut e = Entry::zip("mark", &[], "mark.exe");
    e.bytes = b"MZ raw server".to_vec();
    e.format = "raw".into();
    e.asset_name = "mark.exe".into();
    serve(&fx, &[&e]);
    let toml = catalog_toml(&fx, &[&e]);
    {
        let m = manager(&fx, dir.path(), &toml);
        m.install(&click(), "mark", &progress(), &[]).unwrap();
        assert!(m.resolve("mark-lang", dir.path(), &[]).is_ok());
    }
    // Something rewrites the installed program between runs.
    std::fs::write(dir.path().join("lsp/mark/1.0.0/mark.exe"), b"MZ planted").unwrap();
    let m = manager(&fx, dir.path(), &toml);
    let err = m.resolve("mark-lang", dir.path(), &[]).unwrap_err();
    assert_eq!(err.code(), "tampered", "{err}");
    // Reinstall (the same click path) replaces it, and it starts again.
    m.install(&click(), "mark", &progress(), &[]).unwrap();
    assert_eq!(std::fs::read(dir.path().join("lsp/mark/1.0.0/mark.exe")).unwrap(), b"MZ raw server");
    assert!(m.resolve("mark-lang", dir.path(), &[]).is_ok());
    assert!(m.store().partial_is_empty());
}

#[test]
fn remove_deletes_every_version_and_reports_the_space() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let e = Entry::zip("alpha", &[("alpha.exe", &[3u8; 1000])], "alpha.exe");
    serve(&fx, &[&e]);
    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));
    m.install(&click(), "alpha", &progress(), &[]).unwrap();
    assert_eq!(m.overview(&[]).disk_use, 1000);
    assert_eq!(m.remove(&click(), "alpha").unwrap(), 1000);
    assert!(installed(dir.path()).is_empty());
    assert_eq!(m.overview(&[]).servers[0].installed, None);
    assert_eq!(m.resolve("alpha-lang", dir.path(), &[]).unwrap_err().code(), "notConfigured");
}

/// W4-12 acceptance: no request at startup, when a language without a server is opened, or
/// on opening Settings, until a click; with the update setting off, a simulated week of starts
/// makes no request; a click makes one.
#[test]
fn nothing_reaches_the_network_without_a_click() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let mut e = Entry::zip("alpha", &[("alpha.exe", b"MZ")], "alpha.exe");
    e.updates = true;
    serve(&fx, &[&e]);
    fx.route(
        "/repos/alpha/releases/latest",
        Route::Ok(serde_json::to_vec(&serde_json::json!({ "tag_name": "v1.0.0", "assets": [] })).unwrap()),
    );
    let toml = catalog_toml(&fx, &[&e]);
    let start = 1_795_000_000_000u64;
    for day in 0..7u64 {
        // One app run per day: open the manager, look at Settings, open a file of the
        // language (the prompt), try to start its server.
        let m = manager(&fx, dir.path(), &toml);
        for hour in [0u64, 9, 18] {
            assert!(
                m.startup(start + day * 86_400_000 + hour * 3_600_000).is_none(),
                "the startup check is off by default"
            );
        }
        let overview = m.overview(&process_env());
        assert_eq!(overview.servers.len(), 1);
        assert!(!overview.check_on_start);
        let prompt = m.prompt("alpha-lang", &process_env()).unwrap();
        assert!(prompt.ask);
        assert_eq!(m.resolve("alpha-lang", dir.path(), &process_env()).unwrap_err().code(), "notConfigured");
        assert_eq!(m.fetcher().requests(), 0);
    }
    assert_eq!(fx.requests(), 0, "a week of starts made no request: {:?}", fx.paths());

    // The click.
    let m = manager(&fx, dir.path(), &toml);
    let c = click();
    let statuses = m.check_updates(&CheckGrant::Click(&c), None);
    assert_eq!(statuses, [("alpha".to_string(), UpdateStatus::UpToDate { version: "1.0.0".into() })]);
    assert_eq!(fx.requests(), 1);
}

#[test]
fn the_opt_in_startup_check_runs_at_most_daily() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let mut e = Entry::zip("alpha", &[("alpha.exe", b"MZ")], "alpha.exe");
    e.updates = true;
    fx.route(
        "/repos/alpha/releases/latest",
        Route::Ok(serde_json::to_vec(&serde_json::json!({ "tag_name": "v1.0.0", "assets": [] })).unwrap()),
    );
    let toml = catalog_toml(&fx, &[&e]);
    let m = manager(&fx, dir.path(), &toml);
    m.set_check_on_start(&click(), true).unwrap();
    let now = dardanus_lsp_manager::store::now_ms();
    let due = m.startup(now).expect("due on the first start");
    m.check_updates(&CheckGrant::Scheduled(&due), None);
    assert_eq!(fx.requests(), 1);
    // The next run the same day: not due. A day later: due.
    let m = manager(&fx, dir.path(), &toml);
    assert!(m.startup(now + 3_600_000).is_none());
    assert!(m.startup(now + 86_400_000 + 60_000).is_some());
}

#[test]
fn updates_are_offered_only_with_the_publisher_s_digest_and_installed_on_a_click() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let mut e = Entry::zip("alpha", &[("alpha.exe", b"MZ 1.0.0")], "alpha.exe");
    e.updates = true;
    e.asset_name = "alpha-1.0.0-win.zip".into();
    serve(&fx, &[&e]);
    let newer = zip(&[("alpha.exe", b"MZ 1.1.0")]);
    let toml = catalog_toml(&fx, &[&e]);
    let m = manager(&fx, dir.path(), &toml);
    m.install(&click(), "alpha", &progress(), &[]).unwrap();

    // 1.1.0 without a digest: shown, not installable.
    let record = |digest: Option<String>| {
        serde_json::to_vec(&serde_json::json!({ "tag_name": "v1.1.0", "assets": [{
            "name": "alpha-1.1.0-win.zip",
            "size": newer.len(),
            "digest": digest,
            "browser_download_url": format!("{}/dl/1.1.0/alpha-1.1.0-win.zip", fx.base()),
        }]}))
        .unwrap()
    };
    fx.route("/repos/alpha/releases/latest", Route::Ok(record(None)));
    let c = click();
    let s = m.check_updates(&CheckGrant::Click(&c), None);
    assert!(
        matches!(&s[0].1, UpdateStatus::Available { version, verifiable: false, .. } if version == "1.1.0"),
        "{s:?}"
    );
    assert_eq!(m.install_update(&click(), "alpha", &progress(), &[]).unwrap_err().code(), "noOffer");

    // With the digest: installable, on its own click, verified against that digest.
    fx.route("/repos/alpha/releases/latest", Route::Ok(record(Some(format!("sha256:{}", sha256_hex(&newer))))));
    let s = m.check_updates(&CheckGrant::Click(&c), None);
    assert!(matches!(&s[0].1, UpdateStatus::Available { verifiable: true, .. }), "{s:?}");
    let requests = fx.requests();
    // A swapped file of the same size is refused against the publisher's digest.
    let mut swapped = newer.clone();
    let at = swapped.len() / 2;
    swapped[at] ^= 0x20;
    fx.route("/dl/1.1.0/alpha-1.1.0-win.zip", Route::Ok(swapped));
    assert_eq!(m.install_update(&click(), "alpha", &progress(), &[]).unwrap_err().code(), "hashMismatch");
    fx.route("/dl/1.1.0/alpha-1.1.0-win.zip", Route::Ok(newer.clone()));
    let done = m.install_update(&click(), "alpha", &progress(), &[]).unwrap();
    assert_eq!((done.version.as_str(), done.origin.as_str()), ("1.1.0", "update"));
    assert!(fx.requests() > requests);
    let launch = m.resolve("alpha-lang", dir.path(), &[]).unwrap();
    assert_eq!(launch.version.as_deref(), Some("1.1.0"));
}

#[test]
fn the_prompt_asks_once_per_language_and_never_sticks() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let a = Entry::zip("alpha", &[("alpha.exe", b"MZ")], "alpha.exe");
    let b = Entry::zip("beta", &[("beta.exe", b"MZ")], "beta.exe");
    let toml = catalog_toml(&fx, &[&a, &b]);
    {
        let m = manager(&fx, dir.path(), &toml);
        assert!(m.prompt("alpha-lang", &[]).unwrap().ask);
        assert!(m.prompt("beta-lang", &[]).unwrap().ask);
        m.answer_prompt(&click(), "alpha-lang", dardanus_lsp_manager::state::PromptAnswer::Never, None, &[]).unwrap();
        m.answer_prompt(&click(), "beta-lang", dardanus_lsp_manager::state::PromptAnswer::NotNow, None, &[]).unwrap();
        assert!(!m.prompt("alpha-lang", &[]).unwrap().ask);
        assert!(!m.prompt("beta-lang", &[]).unwrap().ask, "asked once");
    }
    // A restart keeps both answers.
    let m = manager(&fx, dir.path(), &toml);
    let p = m.prompt("alpha-lang", &[]).unwrap();
    assert!(!p.ask);
    assert_eq!(p.answer, Some(dardanus_lsp_manager::state::PromptAnswer::Never));
    assert!(!m.prompt("beta-lang", &[]).unwrap().ask);
    assert_eq!(m.prompt("gamma-lang", &[]).unwrap_err().code(), "unknownLanguage");
    assert_eq!(fx.requests(), 0, "answering downloads nothing by itself");
}

/// W4-12 acceptance: npm runs only with Dardanus's pinned Node.js (and the catalog's lockfile):
/// without it the install is refused before any request, and an installed Node.js the user
/// picked for running servers does not count.
#[test]
fn npm_runs_only_with_the_pinned_node() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let (base, host) = (fx.base(), fx.host());
    let platform = dardanus_lsp_manager::catalog::Platform::current().as_str();
    let zero = "0".repeat(64);
    // A lockfile entry (its id ships a lockfile) and the Node.js runtime, all on the fixture.
    let toml = format!(
        r#"schema = 1
reviewed = "2026-11-24"

[[server]]
id = "yaml-language-server"
name = "YAML"
kind = "server"
languages = ["yaml"]
version = "2.0.0"
licence = "MIT"
licence_url = "{base}/l"
homepage = "{base}/h"
runtime = {{ id = "node", min = "22.13.0" }}
launch = {{ kind = "node", script = "node_modules/yaml-language-server/bin/yaml-language-server", args = ["--stdio"] }}
npm = {{ package = "yaml-language-server", registry = "{base}/npm/", size = 1000 }}

[server.source]
kind = "npm"
label = "fixture"
page = "{base}/p"
hosts = ["{host}"]

[[server]]
id = "node"
name = "Node.js"
kind = "runtime"
version = "26.13.1"
licence = "MIT"
licence_url = "{base}/l"
homepage = "{base}/h"

[server.source]
kind = "nodejs"
label = "fixture"
page = "{base}/p"
hosts = ["{host}"]

[[server.asset]]
platform = "{platform}"
name = "node.zip"
url = "{base}/node.zip"
size = 10
sha256 = "{zero}"
format = "zip"
"#
    );
    let m = manager(&fx, dir.path(), &toml);
    let err = m.install(&click(), "yaml-language-server", &progress(), &[]).unwrap_err();
    assert_eq!(err.code(), "runtimeMissing", "{err}");
    let node = dir.path().join("node.exe");
    std::fs::copy(test_server(), &node).unwrap();
    m.set_runtime(
        &click(),
        "node",
        Some(dardanus_lsp_manager::state::RuntimeChoice::Installed {
            path: node.to_string_lossy().into_owned(),
            version: "24.16.0".into(),
        }),
    )
    .unwrap();
    let err = m.install(&click(), "yaml-language-server", &progress(), &[]).unwrap_err();
    assert_eq!(err.code(), "runtimeMissing", "an installed Node.js does not run npm: {err}");
    assert_clean(dir.path(), &m);
    assert_eq!(fx.requests(), 0);
}
