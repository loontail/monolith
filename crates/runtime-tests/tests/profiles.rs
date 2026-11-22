//! Profiles end to end with fake-claude: the login terminal (the CLI's own sign-in, driven
//! by the user's keys), "Check sign-in" and the identity pin, default-login detection and
//! adoption, logout and removal (brief §5.1-§5.4).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::mpsc;
use std::time::{Duration, Instant};

use common::*;
use dardanus_adapter_claude::signin::SignInVerdict;
use dardanus_core::{EventKind, ProfileId, SessionHandle, Timestamp};
use dardanus_pty::PtyEvent;

fn collect(
    rx: &mpsc::Receiver<PtyEvent>,
    out: &mut Vec<u8>,
    until: impl Fn(&[u8], &[PtyEvent]) -> bool,
) -> Vec<PtyEvent> {
    let mut events = Vec::new();
    let deadline = Instant::now() + TIMEOUT;
    while Instant::now() < deadline {
        if until(out, &events) {
            return events;
        }
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(PtyEvent::Output(b)) => out.extend_from_slice(&b),
            Ok(e) => events.push(e),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
    assert!(until(out, &events), "timed out; output: {}", String::from_utf8_lossy(out));
    events
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_login_terminal_runs_the_cli_sign_in_and_check_sign_in_pins_the_identity() {
    let h = Harness::new(Options::default().knob("FAKE_CLAUDE_AUTH", "none")).await;
    let mut profile = h.adapter.new_profile("Work", "#4f9fd5", Timestamp(1)).unwrap();
    let config_dir = profile.home_dir.clone().unwrap();
    assert!(config_dir.is_dir());
    assert!(config_dir.join("settings.json").is_file(), "retention pin written");
    assert!(!config_dir.join(".claude.json").exists(), "never seeded");

    let other = h.adapter.new_profile("Other", "#abc", Timestamp(1)).unwrap();
    let spec = h.adapter.login_command(&profile, false).unwrap();
    // No login method is chosen for the user: only the deny rules and the generated
    // settings (review finding 20).
    let settings_at = spec.args.iter().position(|a| a == "--settings").expect("--settings");
    assert_eq!(spec.args[0], "--disallowedTools");
    assert_eq!(settings_at, spec.args.len() - 2);
    assert!(!spec.args.iter().any(|a| a.contains("login") && a.starts_with("--")), "{:?}", spec.args);
    let settings_file = std::path::PathBuf::from(&spec.args[settings_at + 1]);
    assert!(settings_file.starts_with(h.adapter.login_runtime_dir(&profile.id)));
    let settings: serde_json::Value = serde_json::from_slice(&std::fs::read(&settings_file).unwrap()).unwrap();
    assert!(settings.get("statusLine").is_none() && settings.get("enabledPlugins").is_none(), "no bridge");
    assert_eq!(settings["cleanupPeriodDays"], 3650);
    assert_eq!(settings["env"]["ANTHROPIC_API_KEY"], "");
    let deny: Vec<String> = serde_json::from_value(settings["permissions"]["deny"].clone()).unwrap();
    assert!(deny.iter().any(|r| r.contains(&format!("/profiles/{}/**", other.id))), "{deny:?}");
    assert!(!h.adapter.login_runtime_dir(&profile.id).join("plugin").exists());
    assert_eq!(spec.cwd.as_deref(), Some(h.paths.profile_root(&profile.id).join("login").as_path()));
    let get = |n: &str| spec.env.iter().find(|(k, _)| k == n).map(|(_, v)| v.clone());
    assert_eq!(get("CLAUDE_CONFIG_DIR"), Some(config_dir.display().to_string()));
    assert_eq!(get("TERM_PROGRAM").as_deref(), Some("Dardanus"));
    assert!(get("DARDANUS_BRIDGE_TOKEN").is_none(), "no bridge in the login terminal");
    assert!(!spec.env.iter().any(|(k, _)| k.starts_with("OTEL_")), "no OTEL in the login terminal");
    assert_eq!(h.adapter.login_command(&profile, true).unwrap().args, vec!["auth", "login"]);

    let (tx, rx) = mpsc::channel();
    let make_sink = move || -> dardanus_pty::EventSink {
        let tx = tx.clone();
        Box::new(move |e| {
            let _ = tx.send(e);
        })
    };
    let term = h.adapter.spawn_terminal(&spec, 100, 30, &make_sink).unwrap();
    let mut out = Vec::new();
    collect(&rx, &mut out, |o, _| String::from_utf8_lossy(o).contains("Select login method"));
    // The user leaves the sign-in screen with Ctrl+C twice (their keys, not Dardanus's).
    term.pty.write(b"\x03").unwrap();
    std::thread::sleep(Duration::from_millis(150));
    term.pty.write(b"\x03").unwrap();
    let events = collect(&rx, &mut out, |_, e| e.iter().any(|x| matches!(x, PtyEvent::Exited(_))));
    assert!(events.contains(&PtyEvent::Exited(Some(1))), "{events:?}");
    // The sign-in terminal's output is not parsed: no title, bell or status events.
    assert!(
        events.iter().all(|e| matches!(e, PtyEvent::Exited(_))),
        "only the exit is reported: {events:?}"
    );
    assert!(h.adapter.remove_login_runtime(&profile.id));
    assert!(!h.adapter.login_runtime_dir(&profile.id).exists());

    let check = h.adapter.check_sign_in(&profile).await.unwrap();
    assert_eq!(check.verdict, SignInVerdict::NotSignedIn);
    assert!(check.pin.is_none());

    let signed_in = h.with_options(Options::default());
    let check = signed_in.check_sign_in(&profile).await.unwrap();
    assert_eq!(check.verdict, SignInVerdict::SignedIn);
    let pin = check.pin.unwrap();
    assert_eq!(pin.auth_method, "claude.ai");
    assert!(dardanus_adapter_claude::auth::paths_equivalent(&pin.config_directory, &config_dir));
    assert!(check.status.expires_at.is_some(), "loginExpiresAt is read");
    profile.identity_pin = Some(pin);
    assert_eq!(signed_in.check_sign_in(&profile).await.unwrap().verdict, SignInVerdict::SignedIn);

    // An API-key login is not a subscription login.
    let api_key = h.with_options(Options::default().knob("FAKE_CLAUDE_AUTH", "api_key"));
    assert!(matches!(api_key.check_sign_in(&profile).await.unwrap().verdict, SignInVerdict::Mismatch(_)));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_default_login_is_detected_adopted_and_spawns_without_a_config_dir() {
    let h = Harness::new(Options::default()).await;
    let marker = h.home.join(".claude").join("keep.txt");
    std::fs::create_dir_all(marker.parent().unwrap()).unwrap();
    std::fs::write(&marker, b"user data").unwrap();

    let found = h.adapter.detect_default_login().await.unwrap();
    assert_eq!(found.check.verdict, SignInVerdict::SignedIn);
    assert!(found.config_dir.is_none());
    let pin = found.check.pin.clone().unwrap();
    assert!(dardanus_adapter_claude::auth::paths_equivalent(&pin.config_directory, &h.home.join(".claude")));

    let profile = h.adapter.default_profile(&found, "", "#888", Timestamp(2)).unwrap();
    assert!(profile.id.is_default());
    assert!(profile.home_dir.is_none());
    assert_eq!(profile.label, "Existing login");

    let (s, mut rec) = h.launch(&profile).await.unwrap();
    ready(&mut rec).await;
    let tui = h.log_events("start").into_iter().rev().find(|l| l["argv"][0] != "auth" && l["argv"][0] != "--version");
    let tui = tui.unwrap();
    let names: Vec<String> = serde_json::from_value(tui["env_names"].clone()).unwrap();
    assert!(
        !names.iter().any(|n| n.eq_ignore_ascii_case("CLAUDE_CONFIG_DIR")),
        "spawned with CLAUDE_CONFIG_DIR removed"
    );
    assert_eq!(
        tui["env"]["CLAUDE_CODE_TMPDIR"].as_str().map(str::to_lowercase),
        Some(h.paths.profile_tmp_dir(&ProfileId::new("default")).display().to_string().to_lowercase())
    );
    s.stop().await.unwrap();
    rec.wait_kind(EventKind::ProcessExited).await;

    // Forgetting the default profile deletes only Dardanus's own folder for it.
    assert!(h.adapter.remove_profile_files(&profile).unwrap());
    assert!(!h.paths.profile_root(&profile.id).exists());
    assert_eq!(std::fs::read(&marker).unwrap(), b"user data");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_persisted_config_dir_is_offered_as_the_existing_login() {
    let custom = std::env::temp_dir().join(format!("dardanus-rt-custom-{}", std::process::id()));
    std::fs::create_dir_all(&custom).unwrap();
    let h = Harness::new(Options {
        extra_env: vec![("CLAUDE_CONFIG_DIR".into(), custom.display().to_string())],
        ..Options::default()
    })
    .await;
    let found = h.adapter.detect_default_login().await.unwrap();
    assert_eq!(found.check.verdict, SignInVerdict::SignedIn);
    assert_eq!(found.config_dir.as_deref(), Some(custom.as_path()));
    let profile = h.adapter.default_profile(&found, "Mine", "#123456", Timestamp(3)).unwrap();
    assert_eq!(profile.home_dir.as_deref(), Some(custom.as_path()));
    let _ = std::fs::remove_dir_all(&custom);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn logout_reports_the_cli_result_and_removal_deletes_only_dardanus_folders() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    // fake-claude does not simulate `auth logout` (exit 1); the status still says signed in.
    let out = h.adapter.logout(&profile).await.unwrap();
    assert_eq!(out.exit_code, Some(1));
    assert!(!out.signed_out);
    let after = h.log_events("not_simulated");
    assert!(after.iter().any(|l| l["command"].as_str().is_some_and(|c| c.contains("logout"))), "{after:?}");

    let signed_out = h.with_options(Options::default().knob("FAKE_CLAUDE_AUTH", "none"));
    assert!(signed_out.logout(&profile).await.unwrap().signed_out);
    let root = h.paths.profile_root(&profile.id);
    assert!(root.is_dir());
    assert!(h.adapter.remove_profile_files(&profile).unwrap());
    assert!(!root.exists());
    assert!(!h.adapter.remove_profile_files(&profile).unwrap(), "idempotent");

    let mut foreign = h.adapter.new_profile("Other", "#abc", Timestamp(1)).unwrap();
    foreign.home_dir = Some(h.tmp.path().join("elsewhere"));
    let err = h.adapter.remove_profile_files(&foreign).unwrap_err();
    assert_eq!(err.code(), "refused");
    assert!(h.paths.profile_root(&foreign.id).exists());

    // Review finding 15: `auth logout` never runs without the profile's own folder in
    // CLAUDE_CONFIG_DIR (it would sign out the machine-wide login).
    let runs = h.log_events("start").len();
    assert_eq!(h.adapter.logout(&foreign).await.unwrap_err().code(), "logoutRefused");
    let found = h.adapter.detect_default_login().await.unwrap();
    let default = h.adapter.default_profile(&found, "", "#888", Timestamp(2)).unwrap();
    let runs = runs + 1; // the detection's auth status
    assert_eq!(h.adapter.logout(&default).await.unwrap_err().code(), "logoutRefused");
    let mut persisted = default.clone();
    persisted.home_dir = Some(h.tmp.path().join("persisted"));
    assert_eq!(h.adapter.logout(&persisted).await.unwrap_err().code(), "logoutRefused");
    assert_eq!(h.log_events("start").len(), runs, "no CLI ran for a refused logout");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn other_profiles_are_denied_to_a_session() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let other = h.adapter.new_profile("Other", "#abc", Timestamp(1)).unwrap();
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    ready(&mut rec).await;
    let settings = std::fs::read_to_string(h.paths.session_runtime(s.session_id()).join("settings.json")).unwrap();
    let v: serde_json::Value = serde_json::from_str(&settings).unwrap();
    let deny: Vec<String> = serde_json::from_value(v["permissions"]["deny"].clone()).unwrap();
    assert!(deny.iter().any(|r| r.contains(&format!("/profiles/{}/**", other.id))), "{deny:?}");
    assert!(!deny.iter().any(|r| r.contains(&format!("/profiles/{}/**", profile.id))));
    let argv: Vec<String> = serde_json::from_value(h.log_events("start").last().unwrap()["argv"].clone()).unwrap();
    assert!(argv.iter().any(|a| a == "--disallowedTools"), "{argv:?}");
    s.stop().await.unwrap();
    rec.wait_kind(EventKind::ProcessExited).await;
}

/// Review finding 5: once the default login is adopted, every other profile's session is
/// denied its folder and `~\.claude.json`; the default login's session is denied every
/// Dardanus profile folder.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_adopted_default_login_is_denied_to_other_sessions_and_back() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let rules_of = |s: &dardanus_adapter_claude::ClaudeSession| -> Vec<String> {
        let text = std::fs::read_to_string(h.paths.session_runtime(s.session_id()).join("settings.json")).unwrap();
        let v: serde_json::Value = serde_json::from_str(&text).unwrap();
        serde_json::from_value(v["permissions"]["deny"].clone()).unwrap()
    };
    let home = dardanus_adapter_claude::plugin::permission_path(&h.home).unwrap();

    // Not adopted yet: nothing about ~\.claude.
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    ready(&mut rec).await;
    assert!(!rules_of(&s).iter().any(|r| r.contains(&format!("{home}/.claude"))));
    s.stop().await.unwrap();
    rec.wait_kind(EventKind::ProcessExited).await;

    let found = h.adapter.detect_default_login().await.unwrap();
    let default = h.adapter.default_profile(&found, "", "#888", Timestamp(2)).unwrap();
    let (s, mut rec) = h.launch(&profile).await.unwrap();
    ready(&mut rec).await;
    let rules = rules_of(&s);
    for r in [format!("Read({home}/.claude/**)"), format!("Edit({home}/.claude/**)"), format!("Read({home}/.claude.json)")]
    {
        assert!(rules.contains(&r), "{r} missing from {rules:?}");
    }
    let argv: Vec<String> = serde_json::from_value(h.log_events("start").last().unwrap()["argv"].clone()).unwrap();
    assert!(argv.contains(&format!("Read({home}/.claude/**)")), "also on --disallowedTools");
    s.stop().await.unwrap();
    rec.wait_kind(EventKind::ProcessExited).await;

    let (s, mut rec) = h.launch(&default).await.unwrap();
    ready(&mut rec).await;
    let rules = rules_of(&s);
    assert!(rules.iter().any(|r| r.contains(&format!("/profiles/{}/**", profile.id))), "{rules:?}");
    assert!(!rules.iter().any(|r| r.ends_with("/.claude/**)")), "its own folder stays reachable");
    s.stop().await.unwrap();
    rec.wait_kind(EventKind::ProcessExited).await;
}

/// Review finding 7: without the identity salt nothing is pinned or launched (no
/// unsalted fallback); logout still works (it needs no hash).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn without_the_identity_salt_identity_operations_are_refused() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let unsalted = h.with_options(Options { no_salt: true, ..Options::default() });
    let err = unsalted.check_sign_in(&profile).await.unwrap_err();
    assert_eq!(err.code(), "identityUnavailable", "{err}");
    assert_eq!(unsalted.detect_default_login().await.unwrap_err().code(), "identityUnavailable");
    let err = h.launch_with(&unsalted, &profile, h.session(&profile), None).await.unwrap_err();
    assert_eq!(err.code(), "identityUnavailable");
    assert!(!unsalted.logout(&profile).await.unwrap().signed_out, "logout runs without the salt");
}

/// Review finding 8: an `auth status` that outlives the wait keeps the profile's CLI lock
/// until it exits: a second check (or a launch) meanwhile is refused at once without
/// starting another CLI; after the exit the next check runs again.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_auth_status_timeout_keeps_the_cli_lock_until_the_cli_exits() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let slow = h.with_options(Options {
        auth_timeout: Some(Duration::from_millis(300)),
        ..Options::default().knob("FAKE_CLAUDE_AUTH_DELAY_MS", "2500")
    });
    let auth_runs = || h.log_events("start").iter().filter(|l| l["argv"][0] == "auth").count();
    let before = auth_runs();
    let err = slow.check_sign_in(&profile).await.unwrap_err();
    assert_eq!(err.code(), "authStillRunning", "{err}");
    let err = slow.check_sign_in(&profile).await.unwrap_err();
    assert_eq!(err.code(), "authStillRunning");
    let err = h.launch_with(&slow, &profile, h.session(&profile), None).await.unwrap_err();
    assert_eq!(err.code(), "authStillRunning");
    assert_eq!(slow.locks().running(&profile.id), 0, "the refused launch holds nothing");
    let err = slow.logout(&profile).await.unwrap_err();
    assert_eq!(err.code(), "authStillRunning");
    assert_eq!(auth_runs(), before + 1, "no second CLI while the first still runs");
    // The first one answers after its delay and exits; then the lock is free again and
    // the next check starts a new CLI.
    assert!(h.wait_log("auth_status", h.log_events("auth_status").len() + 1).await);
    let deadline = Instant::now() + TIMEOUT;
    while auth_runs() == before + 1 {
        assert!(Instant::now() < deadline, "the lock was never released");
        let _ = slow.check_sign_in(&profile).await;
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(auth_runs(), before + 2);
}
