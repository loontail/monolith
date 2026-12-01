//! Downloads, verification and the store against the local HTTPS fixture.
//! No test reaches the internet: every catalog here points at 127.0.0.1.
//! (Not named `install.rs`: Windows asks for elevation to run a test binary named "install…".)

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use common::*;
use monolith_lsp_manager::grant::UserClick;
use monolith_lsp_manager::install::{self, Phase, Plan, Progress};
use monolith_lsp_manager::state::Switch;
use monolith_lsp_manager::{LanguageState, Manager};

fn click() -> UserClick {
    UserClick::clicked("test")
}

/// The asset, nothing in `.partial`, nothing else installed.
fn assert_clean(dir: &std::path::Path, m: &monolith_lsp_manager::Manager) {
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
    m.install(&click(), "alpha-lang", &|p| seen.lock().unwrap().push(p.phase), &[]).unwrap();
    assert_eq!(installed(dir.path()), ["alpha/1.0.0"]);
    assert!(m.store().partial_is_empty());
    let record = &m.store().installs("alpha")[0].1;
    assert_eq!(record.version, "1.0.0");
    assert_eq!(record.assets[0].checks, ["githubDigest", "sha256File"]);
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
    assert!(phases.contains(&Phase::Verifying));
    assert_eq!(phases.iter().filter(|p| **p == Phase::Done).count(), 1);
    assert_eq!(phases.last(), Some(&Phase::Done));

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
    let err = m.install(&click(), "alpha-lang", &progress(), &[]).unwrap_err();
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
    let err = m.install(&click(), "alpha-lang", &progress(), &[]).unwrap_err();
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
        let result = m.install(&click(), "zed-lang", &progress(), &[]);
        if good {
            result.unwrap();
            assert_eq!(m.store().installs("zed")[0].1.assets[0].checks, ["minisign"], "{case}");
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
    assert_eq!(m.install(&click(), "zed-lang", &progress(), &[]).unwrap_err().code(), "badSignature");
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
    let err = m.install(&click(), "alpha-lang", &progress(), &[]).unwrap_err();
    assert_eq!(err.code(), "truncated", "{err}");
    assert_clean(dir.path(), &m);
    // A shorter body that says so is refused before it is read.
    fx.route(&e.path(), Route::Ok(e.bytes[..10].to_vec()));
    assert_eq!(m.install(&click(), "alpha-lang", &progress(), &[]).unwrap_err().code(), "truncated");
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
    assert_eq!(m.install(&click(), "alpha-lang", &progress(), &[]).unwrap_err().code(), "tooLarge");
    assert_clean(dir.path(), &m);
    // No length at all: cut off at the catalog's size.
    fx.route(&e.path(), Route::CloseDelimited(big));
    assert_eq!(m.install(&click(), "alpha-lang", &progress(), &[]).unwrap_err().code(), "tooLarge");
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
        let err = m.install(&click(), "alpha-lang", &progress(), &[]).unwrap_err();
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
        let err = m.install(&click(), "alpha-lang", &progress(), &[]).unwrap_err();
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
    assert_eq!(m.install(&click(), "alpha-lang", &progress(), &[]).unwrap_err().code(), "notHttps");
    assert_eq!(plain.requests(), 0, "the plain-HTTP target was never contacted");
    assert_clean(dir.path(), &m);

    // To another host (the same server under another name): refused before the request.
    let before = fx.requests();
    fx.route(&e.path(), Route::Redirect(format!("https://localhost:{}/elsewhere.zip", fx.port)));
    fx.route("/elsewhere.zip", Route::Ok(e.bytes.clone()));
    assert_eq!(m.install(&click(), "alpha-lang", &progress(), &[]).unwrap_err().code(), "hostNotAllowed");
    assert_eq!(fx.requests(), before + 1, "only the redirecting request");
    assert_clean(dir.path(), &m);

    // Within the entry's hosts: followed (GitHub's release downloads redirect once).
    fx.route(&e.path(), Route::Redirect(format!("{}/assets/alpha.zip?sig=abc", fx.base())));
    fx.route("/assets/alpha.zip?sig=abc", Route::Ok(e.bytes.clone()));
    m.install(&click(), "alpha-lang", &progress(), &[]).unwrap();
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
            &monolith_lsp_manager::net::Limits::metadata(),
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
        "alpha-lang",
        &move |p| {
            if p.phase == Phase::Downloading {
                m2.cancel(&UserClick::clicked("test-cancel"), "alpha-lang").unwrap();
            }
        },
        &[],
    );
    assert_eq!(result.unwrap_err().code(), "cancelled");
    assert_clean(dir.path(), &m);
    // A second install at once is refused while one runs; after it, a new one may start.
    serve(&fx, &[&e]);
    m.install(&click(), "alpha-lang", &progress(), &[]).unwrap();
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
        m.install(&click(), "mark-lang", &progress(), &[]).unwrap();
        assert!(m.resolve("mark-lang", dir.path(), &[]).is_ok());
    }
    // Something rewrites the installed program between runs.
    std::fs::write(dir.path().join("lsp/mark/1.0.0/mark.exe"), b"MZ planted").unwrap();
    let m = manager(&fx, dir.path(), &toml);
    let err = m.resolve("mark-lang", dir.path(), &[]).unwrap_err();
    assert_eq!(err.code(), "tampered", "{err}");
    // Reinstall (the same click path) replaces it, and it starts again.
    m.install(&click(), "mark-lang", &progress(), &[]).unwrap();
    assert_eq!(std::fs::read(dir.path().join("lsp/mark/1.0.0/mark.exe")).unwrap(), b"MZ raw server");
    assert!(m.resolve("mark-lang", dir.path(), &[]).is_ok());
    assert!(m.store().partial_is_empty());
}

#[test]
fn remove_deletes_every_version_and_forgets_the_switch() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let e = Entry::zip("alpha", &[("alpha.exe", &[3u8; 1000])], "alpha.exe");
    serve(&fx, &[&e]);
    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&e]));
    m.install(&click(), "alpha-lang", &progress(), &[]).unwrap();
    let there = language(&m, "alpha-lang", &[]);
    assert_eq!((there.state, there.on, there.size_on_disk), (LanguageState::Installed, true, 1000));
    m.set_on(&click(), "alpha-lang", false, &[]).unwrap();
    m.remove(&click(), "alpha-lang").unwrap();
    assert!(installed(dir.path()).is_empty());
    let gone = language(&m, "alpha-lang", &[]);
    assert_eq!((gone.state, gone.on, gone.size_on_disk), (LanguageState::NotInstalled, false, 0));
    assert_eq!(m.resolve("alpha-lang", dir.path(), &[]).unwrap_err().code(), "notInstalled");
    // Installed again it is on: the switch went with it.
    m.install(&click(), "alpha-lang", &progress(), &[]).unwrap();
    assert!(language(&m, "alpha-lang", &[]).on);
    assert_eq!(m.remove(&click(), "gamma-lang").unwrap_err().code(), "unknownLanguage");
}

/// No request at startup, when a file of a language opens, on opening Settings, when a language
/// is switched or when the installed servers are as the catalog has them, over a simulated week; a
/// click on Install makes one.
#[test]
fn opening_looking_and_switching_make_no_request() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let bin = dir.path().join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    program(&bin.join("beta.exe"), b"MZ");
    let alpha = Entry::zip("alpha", &[("alpha.exe", b"MZ")], "alpha.exe");
    let mut beta = Entry::zip("beta", &[("beta.exe", b"MZ")], "beta.exe");
    beta.detect = vec!["beta.exe".into()];
    serve(&fx, &[&alpha, &beta]);
    let toml = catalog_toml(&fx, &[&alpha, &beta]);
    let env = path_env(&bin);
    for _day in 0..7 {
        // One app run per day: open the manager, look at Settings, open files, switch a language.
        let m = manager(&fx, dir.path(), &toml);
        assert_eq!(m.overview(&env).languages.len(), 2);
        assert_eq!(m.resolve("alpha-lang", dir.path(), &env).unwrap_err().code(), "notInstalled");
        m.set_on(&click(), "beta-lang", true, &env).unwrap();
        m.resolve("beta-lang", dir.path(), &env).unwrap();
        m.set_on(&click(), "beta-lang", false, &env).unwrap();
        assert_eq!(m.set_on(&click(), "alpha-lang", true, &env).unwrap_err().code(), "notInstalled");
        assert!(!m.cancel(&click(), "alpha-lang").unwrap());
        assert!(m.update_installed(&env).is_empty(), "nothing installed, nothing to update");
        assert_eq!(m.fetcher().requests(), 0);
    }
    assert_eq!(fx.requests(), 0, "a week of starts made no request: {:?}", fx.paths());

    let m = manager(&fx, dir.path(), &toml);
    m.install(&click(), "alpha-lang", &progress(), &env).unwrap();
    assert_eq!(fx.requests(), 1);
    // As the catalog has it: the next start updates nothing.
    let m = manager(&fx, dir.path(), &toml);
    assert!(m.update_installed(&env).is_empty());
    assert_eq!(fx.requests(), 1);
}

/// A new catalog brings the servers Monolith installed to its versions without a click: only those
/// with a language that is on, never one that is not installed or was found on this PC, and the
/// switches stay as they were.
#[test]
fn installed_servers_follow_the_catalog_by_themselves() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let bin = dir.path().join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    program(&bin.join("delta.exe"), b"MZ found");
    let env = path_env(&bin);
    let old = |id: &str| {
        let mut e = Entry::zip(id, &[(&format!("{id}.exe"), b"MZ 1.0.0")], &format!("{id}.exe"));
        e.detect = vec![format!("{id}.exe")];
        e
    };
    let new = |id: &str| {
        let mut e = old(id);
        e.version = "1.1.0".into();
        e.bytes = zip(&[(&format!("{id}.exe"), b"MZ 1.1.0")]);
        e
    };
    let ids = ["alpha", "beta", "gamma", "delta"];
    let (olds, news): (Vec<Entry>, Vec<Entry>) = (ids.map(old).into(), ids.map(new).into());
    serve(&fx, &olds.iter().chain(&news).collect::<Vec<_>>());
    let before = manager(&fx, dir.path(), &catalog_toml(&fx, &olds.iter().collect::<Vec<_>>()));
    before.install(&click(), "alpha-lang", &progress(), &env).unwrap();
    before.install(&click(), "beta-lang", &progress(), &env).unwrap();
    before.set_on(&click(), "beta-lang", false, &env).unwrap();
    before.set_on(&click(), "delta-lang", true, &env).unwrap();
    let asked = fx.requests();

    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &news.iter().collect::<Vec<_>>()));
    let done = m.update_installed(&env);
    assert_eq!(done.len(), 1, "{done:?}");
    assert_eq!(done[0].0, "alpha-lang");
    assert!(done[0].1.is_ok(), "{done:?}");
    assert_eq!(fx.requests(), asked + 1, "one download: {:?}", fx.paths());
    assert_eq!(installed(dir.path()), ["alpha/1.1.0", "beta/1.0.0"]);
    let alpha = language(&m, "alpha-lang", &env);
    assert_eq!((alpha.version.as_deref(), alpha.available.as_deref(), alpha.on), (Some("1.1.0"), None, true));
    // Switched off: it waits for the user's Update, and stays off.
    let beta = language(&m, "beta-lang", &env);
    assert_eq!((beta.version.as_deref(), beta.available.as_deref(), beta.on), (Some("1.0.0"), Some("1.1.0"), false));
    // Not installed, or found on this PC: nothing comes.
    assert_eq!(language(&m, "gamma-lang", &env).state, LanguageState::NotInstalled);
    let delta = language(&m, "delta-lang", &env);
    assert_eq!((delta.state, delta.on), (LanguageState::Found, true));
    assert_eq!(m.resolve("delta-lang", dir.path(), &env).unwrap().program, bin.join("delta.exe"));
    // Done once: the next start asks nothing.
    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &news.iter().collect::<Vec<_>>()));
    assert!(m.update_installed(&env).is_empty());
    assert_eq!(fx.requests(), asked + 1);
}

/// A server Monolith installed is on until it is switched off, one found on this PC is off until it
/// is switched on, and then only at the path that was found; both survive a restart.
#[test]
fn a_switch_holds_for_what_it_was_made_for() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let (first, second) = (dir.path().join("first"), dir.path().join("second"));
    for d in [&first, &second] {
        std::fs::create_dir_all(d).unwrap();
        program(&d.join("mark.exe"), b"MZ");
    }
    let mut e = Entry::zip("mark", &[("mark.exe", b"MZ")], "mark.exe");
    e.detect = vec!["mark.exe".into()];
    serve(&fx, &[&e]);
    let toml = catalog_toml(&fx, &[&e]);
    let m = manager(&fx, dir.path(), &toml);
    let env = path_env(&first);

    let seen = language(&m, "mark-lang", &env);
    assert_eq!((seen.state, seen.on), (LanguageState::Found, false));
    assert_eq!(seen.found.as_ref().map(|f| f.path.clone()), Some(first.join("mark.exe")));
    assert_eq!(m.resolve("mark-lang", dir.path(), &env).unwrap_err().code(), "switchedOff");
    m.set_on(&click(), "mark-lang", true, &env).unwrap();
    let m = manager(&fx, dir.path(), &toml);
    assert!(language(&m, "mark-lang", &env).on);
    assert_eq!(m.resolve("mark-lang", dir.path(), &env).unwrap().program, first.join("mark.exe"));

    // Another program of that name is another one: it asks for its own click.
    let other = path_env(&second);
    assert!(!language(&m, "mark-lang", &other).on);
    assert_eq!(m.resolve("mark-lang", dir.path(), &other).unwrap_err().code(), "switchedOff");
    // One that comes before it on PATH does not take its place.
    let both = {
        let mut env = path_env(&second);
        env.retain(|(k, _)| k != "PATH");
        env.push(("PATH".into(), path_of(&[&second, &first])));
        env
    };
    assert_eq!(m.resolve("mark-lang", dir.path(), &both).unwrap().program, first.join("mark.exe"));
    // Gone: nothing runs.
    std::fs::remove_file(first.join("mark.exe")).unwrap();
    assert_eq!(m.resolve("mark-lang", dir.path(), &env).unwrap_err().code(), "notInstalled");
    assert_eq!(language(&m, "mark-lang", &env).state, LanguageState::NotInstalled);

    // Installed by Monolith: on, until it is switched off.
    m.install(&click(), "mark-lang", &progress(), &other).unwrap();
    let there = language(&m, "mark-lang", &other);
    assert_eq!((there.state, there.on, there.found), (LanguageState::Installed, true, None));
    m.set_on(&click(), "mark-lang", false, &other).unwrap();
    let m = manager(&fx, dir.path(), &toml);
    assert!(!language(&m, "mark-lang", &other).on);
    assert_eq!(m.resolve("mark-lang", dir.path(), &other).unwrap_err().code(), "switchedOff");
    // A repair is no word that it runs: it stays off until its switch is clicked.
    m.install(&click(), "mark-lang", &progress(), &other).unwrap();
    assert!(!language(&m, "mark-lang", &other).on);
    assert_eq!(
        monolith_lsp_manager::state::State::load(&m.store().state_file()).switch("mark-lang"),
        Switch { on: Some(false), found: None }
    );
    // A first install is: removed, and installed again, it is on.
    m.remove(&click(), "mark-lang").unwrap();
    m.install(&click(), "mark-lang", &progress(), &other).unwrap();
    assert!(language(&m, "mark-lang", &other).on);
    assert_eq!(
        monolith_lsp_manager::state::State::load(&m.store().state_file()).switch("mark-lang"),
        Switch { on: Some(true), found: None }
    );
}

/// A new version comes with the catalog: the installed one runs until the user updates, then goes.
#[test]
fn an_update_brings_the_catalog_s_version_and_removes_the_old_one() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let old = Entry::zip("alpha", &[("alpha.exe", b"MZ 1.0.0")], "alpha.exe");
    let mut new = Entry::zip("alpha", &[("alpha.exe", b"MZ 1.1.0")], "alpha.exe");
    new.version = "1.1.0".into();
    serve(&fx, &[&old, &new]);
    let before = manager(&fx, dir.path(), &catalog_toml(&fx, &[&old]));
    before.install(&click(), "alpha-lang", &progress(), &[]).unwrap();
    assert_eq!(language(&before, "alpha-lang", &[]).available, None);

    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&new]));
    let view = language(&m, "alpha-lang", &[]);
    assert_eq!((view.version.as_deref(), view.available.as_deref()), (Some("1.0.0"), Some("1.1.0")));
    assert_eq!(m.resolve("alpha-lang", dir.path(), &[]).unwrap().version.as_deref(), Some("1.0.0"));
    m.install(&click(), "alpha-lang", &progress(), &[]).unwrap();
    assert_eq!(installed(dir.path()), ["alpha/1.1.0"], "the old version is gone");
    assert_eq!(m.resolve("alpha-lang", dir.path(), &[]).unwrap().version.as_deref(), Some("1.1.0"));
    // Installed as it was: another click downloads nothing.
    let requests = fx.requests();
    m.install(&click(), "alpha-lang", &progress(), &[]).unwrap();
    assert_eq!(fx.requests(), requests);
}

/// An update of a language the user switched off brings the new version and leaves it off.
#[test]
fn an_update_keeps_the_switch() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let old = Entry::zip("alpha", &[("alpha.exe", b"MZ 1.0.0")], "alpha.exe");
    let mut new = Entry::zip("alpha", &[("alpha.exe", b"MZ 1.1.0")], "alpha.exe");
    new.version = "1.1.0".into();
    serve(&fx, &[&old, &new]);
    let before = manager(&fx, dir.path(), &catalog_toml(&fx, &[&old]));
    before.install(&click(), "alpha-lang", &progress(), &[]).unwrap();
    before.set_on(&click(), "alpha-lang", false, &[]).unwrap();

    let m = manager(&fx, dir.path(), &catalog_toml(&fx, &[&new]));
    m.install(&click(), "alpha-lang", &progress(), &[]).unwrap();
    assert_eq!(installed(dir.path()), ["alpha/1.1.0"]);
    let view = language(&m, "alpha-lang", &[]);
    assert_eq!((view.version.as_deref(), view.on), (Some("1.1.0"), false));
    assert_eq!(m.resolve("alpha-lang", dir.path(), &[]).unwrap_err().code(), "switchedOff");
}

// ---- Node.js ----

/// A server of npm (one tarball) and the Node.js runtime, all on the fixture.
fn node_catalog(fx: &Fixture, tarball: &[u8], node: &[u8]) -> String {
    let (base, host) = (fx.base(), fx.host());
    let platform = monolith_lsp_manager::catalog::Platform::current().as_str();
    fx.route("/py.tgz", Route::Ok(tarball.to_vec()));
    fx.route("/node.zip", Route::Ok(node.to_vec()));
    format!(
        r#"schema = 1
reviewed = "2026-11-24"

[[server]]
id = "py"
name = "py"
kind = "server"
languages = ["py-lang"]
version = "1.0.0"
licence = "MIT"
licence_url = "{base}/l"
homepage = "{base}/h"
runtime = {{ id = "node", min = "14.0.0" }}
launch = {{ kind = "node", script = "node_modules/py/server.js", args = ["--stdio"] }}
detect = {{ npm_global = {{ package = "py", script = "server.js" }} }}

[server.source]
kind = "npm"
label = "fixture"
page = "{base}/p"
hosts = ["{host}"]

[[server.asset]]
platform = "any"
name = "py.tgz"
url = "{base}/py.tgz"
size = {py_size}
integrity = "{py}"
format = "npm"
package = "py"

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
size = {node_size}
sha256 = "{node}"
format = "zip"
"#,
        py_size = tarball.len(),
        py = integrity(tarball),
        node_size = node.len(),
        node = sha256_hex(node),
    )
}

/// Node.js comes with the first server that needs it, in one install with one figure, and goes with
/// the last.
#[test]
fn node_comes_and_goes_with_the_servers_that_need_it() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let tarball = tgz(&[("package/server.js", b"// server"), ("package/package.json", b"{}")]);
    // Node.js's own layout: its program beside the top folder on Windows, in `bin` elsewhere.
    let program = if cfg!(windows) { "node-v26/node.exe" } else { "node-v26/bin/node" };
    let node = zip(&[(program, b"MZ node")]);
    let m = manager(&fx, dir.path(), &node_catalog(&fx, &tarball, &node));
    let env = path_env(&dir.path().join("nothing"));
    let offer = language(&m, "py-lang", &env).offer;
    assert_eq!(offer.node.as_deref(), Some("26.13.1"));
    assert_eq!(offer.size, (tarball.len() + node.len()) as u64);

    let seen = std::sync::Mutex::new(Vec::<Progress>::new());
    m.install(&click(), "py-lang", &|p| seen.lock().unwrap().push(p), &env).unwrap();
    let seen = seen.into_inner().unwrap();
    assert!(seen.iter().all(|p| p.total == offer.size && p.received <= p.total), "{seen:?}");
    assert_eq!(seen.iter().filter(|p| p.phase == Phase::Done).count(), 1);
    assert_eq!(seen.last().map(|p| (p.phase, p.received)), Some((Phase::Done, offer.size)));
    assert_eq!(installed(dir.path()), ["node/26.13.1", "py/1.0.0"]);
    let launch = m.resolve("py-lang", dir.path(), &env).unwrap();
    assert!(launch.program.ends_with(std::path::Path::new(program)), "{:?}", launch.program);
    let script: std::path::PathBuf = ["py", "1.0.0", "node_modules", "py", "server.js"].iter().collect();
    assert_eq!(launch.args[0], dir.path().join("lsp").join(script).to_string_lossy());
    assert_eq!(launch.args[1], "--stdio");

    // Node.js went: the row says so, and Install brings only that.
    m.store().remove("node").unwrap();
    let view = language(&m, "py-lang", &env);
    assert_eq!(view.needs.as_ref().map(|n| n.program.as_str()), Some("node"));
    assert_eq!(view.offer.size, node.len() as u64);
    assert_eq!(m.resolve("py-lang", dir.path(), &env).unwrap_err().code(), "runtimeMissing");
    let requests = fx.paths().len();
    m.install(&click(), "py-lang", &progress(), &env).unwrap();
    assert_eq!(fx.paths()[requests..], ["/node.zip"]);

    m.remove(&click(), "py-lang").unwrap();
    assert!(installed(dir.path()).is_empty(), "nothing needs Node.js any more");
}

/// A Node.js of this PC is used when it is new enough; then none is downloaded.
#[cfg(windows)]
#[test]
fn a_node_of_this_pc_is_used_when_it_is_new_enough() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let tarball = tgz(&[("package/server.js", b"// server")]);
    let node = zip(&[("node.exe", b"MZ node")]);
    let m = manager(&fx, dir.path(), &node_catalog(&fx, &tarball, &node));
    let bin = dir.path().join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    // A program that says no version of its own is not taken.
    std::fs::write(bin.join("node.exe"), b"#!/bin/sh").unwrap();
    let env = path_env(&bin);
    assert!(language(&m, "py-lang", &env).offer.node.is_some());
    // Windows' own cmd.exe carries 10.0.x: too old for Node.js.
    let windows = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    std::fs::copy(std::path::Path::new(&windows).join(r"System32\cmd.exe"), bin.join("node.exe")).unwrap();
    assert!(language(&m, "py-lang", &env).offer.node.is_some(), "10 is older than 20");

    struct New(std::path::PathBuf);
    impl monolith_lsp_manager::detect::Files for New {
        fn is_file(&self, path: &std::path::Path) -> bool {
            path == self.0
        }
        fn dirs(&self, _: &std::path::Path) -> Vec<std::path::PathBuf> {
            Vec::new()
        }
        fn text(&self, _: &std::path::Path) -> Option<String> {
            None
        }
        fn version(&self, _: &std::path::Path) -> Option<String> {
            Some("24.16.0".into())
        }
    }
    let files = New(bin.join("node.exe"));
    let offer = m.overview_with(&env, &files).languages[0].offer.clone();
    assert_eq!((offer.node, offer.size), (None, tarball.len() as u64));
    m.install_with(&click(), "py-lang", &progress(), &env, &files).unwrap();
    assert_eq!(installed(dir.path()), ["py/1.0.0"], "no Node.js was downloaded");
    let launch = m.resolve_with("py-lang", dir.path(), &env, &files).unwrap();
    assert_eq!(launch.program, bin.join("node.exe"));
}

/// The same where a Node.js says its version in its header (a Mach-O or ELF program carries none).
#[cfg(unix)]
#[test]
fn a_node_of_this_pc_is_used_when_its_header_says_it_is_new_enough() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let tarball = tgz(&[("package/server.js", b"// server")]);
    let node = zip(&[("node-v26/bin/node", b"node")]);
    let m = manager(&fx, dir.path(), &node_catalog(&fx, &tarball, &node));
    let bin = dir.path().join("node").join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    program(&bin.join("node"), b"#!/bin/sh");
    let env = path_env(&bin);
    // A program that says no version is not taken.
    assert!(language(&m, "py-lang", &env).offer.node.is_some());
    let include = dir.path().join("node").join("include").join("node");
    std::fs::create_dir_all(&include).unwrap();
    let header = |major: u32| {
        format!("#define NODE_MAJOR_VERSION {major}\n#define NODE_MINOR_VERSION 16\n#define NODE_PATCH_VERSION 0\n")
    };
    std::fs::write(include.join("node_version.h"), header(18)).unwrap();
    assert!(language(&m, "py-lang", &env).offer.node.is_some(), "18 is older than 20");
    std::fs::write(include.join("node_version.h"), header(24)).unwrap();
    let offer = language(&m, "py-lang", &env).offer;
    assert_eq!((offer.node, offer.size), (None, tarball.len() as u64));
    m.install(&click(), "py-lang", &progress(), &env).unwrap();
    assert_eq!(installed(dir.path()), ["py/1.0.0"], "no Node.js was downloaded");
    assert_eq!(m.resolve("py-lang", dir.path(), &env).unwrap().program, bin.join("node"));
}

// ---- Lockfiles ----

fn lockfile(fx: &Fixture, packages: &[(&str, &str, &[u8])]) -> String {
    let mut all = serde_json::Map::new();
    all.insert(String::new(), serde_json::json!({ "name": "x" }));
    for (path, url, bytes) in packages {
        let package = serde_json::json!({ "resolved": format!("{}{url}", fx.base()), "integrity": integrity(bytes) });
        all.insert((*path).to_string(), package);
    }
    serde_json::json!({ "lockfileVersion": 3, "packages": all }).to_string()
}

fn install_lockfile(m: &Manager, hosts: &[String], lock: &str) -> Result<Vec<String>, install::InstallError> {
    let server = m.catalog().get("py").unwrap();
    let plan = Plan::of_lockfile("1.0.0", lock, 10_000)?;
    let cancel = std::sync::atomic::AtomicBool::new(false);
    let ctx = install::Context {
        store: m.store(),
        fetcher: m.fetcher(),
        hosts,
        cancel: &cancel,
        progress: &|_| {},
        caps: monolith_lsp_manager::extract::Caps::default(),
    };
    install::run(&click(), &ctx, server, "any", &plan, None)
        .map(|(_, record)| record.files.into_iter().map(|f| f.path).collect())
}

/// The packages of a lockfile are fetched one by one, each checked, each in its own folder; npm
/// does not run, so a package's scripts are only files.
#[test]
fn a_lockfile_s_packages_are_checked_and_unpacked_where_it_says() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let m = manager(&fx, dir.path(), &node_catalog(&fx, &tgz(&[]), &zip(&[])));
    let a = tgz(&[
        ("package/package.json", br#"{ "scripts": { "postinstall": "evil.exe" } }"#),
        ("package/server.js", b"a"),
    ]);
    let b1 = tgz(&[("package/index.js", b"b 1")]);
    let b2 = tgz(&[("anything/index.js", b"b 2")]);
    let scoped = tgz(&[("package/index.js", b"s")]);
    for (url, bytes) in [("/a.tgz", &a), ("/b1.tgz", &b1), ("/b2.tgz", &b2), ("/s.tgz", &scoped)] {
        fx.route(url, Route::Ok(bytes.clone()));
    }
    let packages: &[(&str, &str, &[u8])] = &[
        ("node_modules/a", "/a.tgz", &a),
        ("node_modules/b", "/b1.tgz", &b1),
        ("node_modules/a/node_modules/b", "/b2.tgz", &b2),
        ("node_modules/@s/c", "/s.tgz", &scoped),
    ];
    let files = install_lockfile(&m, &[fx.host()], &lockfile(&fx, packages)).unwrap();
    assert_eq!(
        files,
        [
            "node_modules/@s/c/index.js",
            "node_modules/a/node_modules/b/index.js",
            "node_modules/a/package.json",
            "node_modules/a/server.js",
            "node_modules/b/index.js",
        ]
    );
    let record = &m.store().installs("py")[0].1;
    assert!(record.npm_lockfile && record.assets.len() == 4);
    m.store().remove("py").unwrap();

    // One package that is not what the lockfile says: nothing is left of the others either.
    let swapped = tgz(&[("package/index.js", b"b X")]);
    fx.route("/b2.tgz", Route::Ok(swapped.clone()));
    let err = install_lockfile(&m, &[fx.host()], &lockfile(&fx, packages)).unwrap_err();
    assert_eq!(err.code(), "hashMismatch", "{err}");
    assert_clean(dir.path(), &m);
    // One that would leave its folder.
    let escaping = tgz(&[("package/../../../evil.js", b"x")]);
    fx.route("/b2.tgz", Route::Ok(escaping.clone()));
    let bad: &[(&str, &str, &[u8])] = &[("node_modules/b", "/b2.tgz", &escaping)];
    assert_eq!(install_lockfile(&m, &[fx.host()], &lockfile(&fx, bad)).unwrap_err().code(), "unsafeArchive");
    assert_clean(dir.path(), &m);
    // One from elsewhere: refused before it is requested.
    let before = fx.requests();
    let elsewhere = lockfile(&fx, packages).replace(&fx.base(), &format!("https://localhost:{}", fx.port));
    assert_eq!(install_lockfile(&m, &[fx.host()], &elsewhere).unwrap_err().code(), "hostNotAllowed");
    assert_eq!(fx.requests(), before);
    assert_clean(dir.path(), &m);
}

// ---- Go ----

fn go_catalog(module: &str) -> String {
    format!(
        r#"schema = 1
reviewed = "2026-11-24"

[[server]]
id = "gopls"
name = "gopls"
kind = "server"
languages = ["go"]
version = "0.24.0"
licence = "BSD-3-Clause"
licence_url = "https://example.com/l"
homepage = "https://example.com/h"
runtime = {{ id = "go", min = "1.27.0" }}
launch = {{ kind = "native", program = "bin/gopls" }}
go = {{ module = "{module}" }}

[server.source]
kind = "go"
label = "fixture"
page = "https://example.com/p"
hosts = ["proxy.golang.org", "sum.golang.org"]
"#
    )
}

/// A Go on this PC (`<dir>\go\bin\go.exe`, the test server under its name) of `version`.
fn go_on_path(dir: &std::path::Path, version: &str) -> Vec<(String, String)> {
    let bin = dir.join("go").join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::copy(test_server(), bin.join(format!("go{}", std::env::consts::EXE_SUFFIX))).unwrap();
    std::fs::write(dir.join("go").join("VERSION"), format!("go{version}\ntime 2026-11-02T20:36:20Z\n")).unwrap();
    let mut env = path_env(&bin);
    env.push(("GOFLAGS".into(), "-toolexec=evil.exe".into()));
    env.push(("CLAUDE_CONFIG_DIR".into(), r"C:\x".into()));
    env.push(("TEST_GO_REPORT".into(), dir.join("report.json").to_string_lossy().into_owned()));
    env
}

#[test]
fn go_builds_gopls_when_there_is_a_go() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let toml = go_catalog("golang.org/x/tools/gopls");

    // Without a Go, or with one that is too old: the row says what it needs, and nothing starts.
    let m = manager(&fx, dir.path(), &toml);
    let nothing = path_env(&dir.path().join("nothing"));
    let view = language(&m, "go", &nothing);
    let need = view.needs.expect("a Go");
    assert_eq!((need.program.as_str(), need.min.as_str()), ("go", "1.27.0"));
    assert!(need.page.starts_with("https://go.dev/"));
    assert_eq!(m.install(&click(), "go", &progress(), &nothing).unwrap_err().code(), "runtimeMissing");
    let old = go_on_path(dir.path(), "1.26.9");
    assert!(language(&m, "go", &old).needs.is_some());
    assert_eq!(m.install(&click(), "go", &progress(), &old).unwrap_err().code(), "runtimeMissing");
    assert!(!dir.path().join("report.json").exists(), "go.exe was not started");
    assert_clean(dir.path(), &m);

    let env = go_on_path(dir.path(), "1.27.4");
    let view = language(&m, "go", &env);
    assert_eq!(view.needs, None);
    assert_eq!(view.offer.command.as_deref(), Some("go install golang.org/x/tools/gopls@v0.24.0"));
    assert_eq!(view.offer.size, 0, "what Go downloads is not known");
    m.install(&click(), "go", &progress(), &env).unwrap();
    assert_eq!(installed(dir.path()), ["gopls/0.24.0"]);
    let record = &m.store().installs("gopls")[0].1;
    let gopls = format!("bin/gopls{}", std::env::consts::EXE_SUFFIX);
    assert_eq!(record.files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), [gopls.as_str()]);

    // What it was started with: the pinned module, none of the user's settings of Go, none of ours.
    let report: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.path().join("report.json")).unwrap()).unwrap();
    assert_eq!(report["args"], serde_json::json!(["install", "-modcacherw", "golang.org/x/tools/gopls@v0.24.0"]));
    let env_of = |name: &str| report["env"].get(name).and_then(|v| v.as_str()).map(str::to_string);
    assert_eq!(env_of("GOFLAGS").unwrap_or_default(), "");
    assert_eq!(env_of("GOPROXY").as_deref(), Some("https://proxy.golang.org"));
    assert_eq!(env_of("GOTOOLCHAIN").as_deref(), Some("local"));
    assert_eq!(env_of("CLAUDE_CONFIG_DIR"), None);
    let partial = m.store().partial();
    for name in ["GOBIN", "GOPATH", "GOCACHE", "GOMODCACHE"] {
        assert!(env_of(name).is_some_and(|v| std::path::Path::new(&v).starts_with(&partial)), "{name}");
    }
    assert!(m.store().partial_is_empty(), "what Go kept meanwhile is gone");

    // It runs with a Go of any version; one that is not on PATH is put there.
    let launch = m.resolve("go", dir.path(), &env).unwrap();
    assert!(launch.program.ends_with(std::path::Path::new("bin").join(&gopls[4..])), "{:?}", launch.program);
    assert!(launch.env_additions.is_empty());
    std::fs::write(dir.path().join("go").join("VERSION"), "go1.21.0\n").unwrap();
    assert_eq!(language(&m, "go", &env).needs, None);
    // Go's own folder is named by the environment on Windows only.
    if !cfg!(windows) {
        return;
    }
    let mut elsewhere = path_env(&dir.path().join("nothing"));
    elsewhere.push(("ProgramFiles".into(), dir.path().to_string_lossy().into_owned()));
    let launch = m.resolve("go", dir.path(), &elsewhere).unwrap();
    let (name, path) = &launch.env_additions[0];
    assert_eq!(name, "PATH");
    assert!(path.starts_with(&dir.path().join("Go").join("bin").to_string_lossy().into_owned()), "{path}");
    assert!(path.ends_with("nothing"), "{path}");
}

#[test]
fn a_go_that_fails_or_is_cancelled_leaves_nothing() {
    let fx = Fixture::https();
    let dir = tempfile::tempdir().unwrap();
    let env = go_on_path(dir.path(), "1.27.4");
    let m = manager(&fx, dir.path(), &go_catalog("example.com/fail/gopls"));
    let err = m.install(&click(), "go", &progress(), &env).unwrap_err();
    assert_eq!(err.code(), "goFailed");
    assert_eq!(err.to_string(), "go install failed: go: example.com/fail/gopls@v0.24.0: not found");
    assert_clean(dir.path(), &m);
    // It ends well but makes nothing.
    let m = manager(&fx, dir.path(), &go_catalog("example.com/nothing/gopls"));
    assert_eq!(m.install(&click(), "go", &progress(), &env).unwrap_err().code(), "goFailed");
    assert_clean(dir.path(), &m);

    let m = std::sync::Arc::new(manager(&fx, dir.path(), &go_catalog("example.com/slow/gopls")));
    let m2 = std::sync::Arc::clone(&m);
    let started = std::time::Instant::now();
    let result = m.install(
        &click(),
        "go",
        &move |p| {
            if p.phase == Phase::Installing {
                assert!(m2.cancel(&UserClick::clicked("test-cancel"), "go").unwrap());
            }
        },
        &env,
    );
    assert_eq!(result.unwrap_err().code(), "cancelled");
    assert!(started.elapsed() < std::time::Duration::from_secs(20), "the build was ended");
    assert_clean(dir.path(), &m);
}
