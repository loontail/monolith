//! Profiles end to end with fake-claude: the login terminal (the CLI's own sign-in, driven
//! by the user's keys), the sign-in without a console, "Check sign-in" with the identity pin and
//! the plan, logout and removal (brief §5.1-§5.4).

#![allow(clippy::unwrap_used, clippy::expect_used)]

mod common;

use std::sync::mpsc;
use std::time::{Duration, Instant};

use common::chat::*;
use common::*;
use monolith_adapter_claude::ClaudeAdapter;
use monolith_adapter_claude::adapter::error_code;
use monolith_adapter_claude::signin::{LINK_MARKER, LeftLink, SignInVerdict};
use monolith_core::{Profile, ProfileId, Timestamp};
use monolith_pty::PtyEvent;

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

/// The code a trusted chat of `adapter` refuses to launch with.
async fn launch_code(h: &Harness, adapter: &std::sync::Arc<ClaudeAdapter>, profile: &Profile) -> String {
    let (chat, _rec) = h.open_chat(adapter, profile, None, Some(h.trusted()));
    error_code(&chat.launch().await.unwrap_err()).unwrap_or_default().to_string()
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
    assert_eq!(get("TERM_PROGRAM").as_deref(), Some("Monolith"));
    assert!(get("MONOLITH_BRIDGE_TOKEN").is_none(), "no bridge in the login terminal");
    assert!(!spec.env.iter().any(|(k, _)| k.starts_with("OTEL_")), "no OTEL in the login terminal");
    assert_eq!(h.adapter.login_command(&profile, true).unwrap().args, vec!["auth", "login"]);

    let (tx, rx) = mpsc::channel();
    let make_sink = move || -> monolith_pty::EventSink {
        let tx = tx.clone();
        Box::new(move |e| {
            let _ = tx.send(e);
        })
    };
    let term = h.adapter.spawn_terminal(&spec, 100, 30, &make_sink).unwrap();
    let mut out = Vec::new();
    collect(&rx, &mut out, |o, _| String::from_utf8_lossy(o).contains("Select login method"));
    // The user leaves the sign-in screen with Ctrl+C twice (their keys, not Monolith's).
    term.pty.write(b"\x03").unwrap();
    std::thread::sleep(Duration::from_millis(150));
    term.pty.write(b"\x03").unwrap();
    let events = collect(&rx, &mut out, |_, e| e.iter().any(|x| matches!(x, PtyEvent::Exited(_))));
    assert!(events.contains(&PtyEvent::Exited(Some(1))), "{events:?}");
    assert!(events.iter().all(|e| matches!(e, PtyEvent::Exited(_))), "only the exit is reported: {events:?}");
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
    assert!(monolith_adapter_claude::auth::paths_equivalent(&pin.config_directory, &config_dir));
    assert!(check.status.expires_at.is_some(), "loginExpiresAt is read");
    profile.identity_pin = Some(pin);
    assert_eq!(signed_in.check_sign_in(&profile).await.unwrap().verdict, SignInVerdict::SignedIn);

    // An API-key login is not a subscription login.
    let api_key = h.with_options(Options::default().knob("FAKE_CLAUDE_AUTH", "api_key"));
    assert!(matches!(api_key.check_sign_in(&profile).await.unwrap().verdict, SignInVerdict::Mismatch(_)));
}

/// The login of the user's own terminal spawns without a config dir; forgetting it deletes only
/// Monolith's own folder for it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_terminals_login_spawns_without_a_config_dir() {
    let h = Harness::new(Options::default()).await;
    let marker = h.home.join(".claude").join("keep.txt");
    std::fs::create_dir_all(marker.parent().unwrap()).unwrap();
    std::fs::write(&marker, b"user data").unwrap();
    let profile = h.default_profile().await;
    assert!(profile.id.is_default());

    let (chat, mut rec) = h.started_chat(&profile).await;
    let start = h.chat_starts().pop().unwrap();
    let names: Vec<String> = serde_json::from_value(start["env_names"].clone()).unwrap();
    assert!(
        !names.iter().any(|n| n.eq_ignore_ascii_case("CLAUDE_CONFIG_DIR")),
        "spawned with CLAUDE_CONFIG_DIR removed"
    );
    assert_eq!(
        start["env"]["CLAUDE_CODE_TMPDIR"].as_str().map(str::to_lowercase),
        Some(h.paths.profile_tmp_dir(&ProfileId::new("default")).display().to_string().to_lowercase())
    );
    stop_and_check(&h, &chat, &mut rec).await;

    assert!(h.adapter.remove_profile_files(&profile).unwrap());
    assert!(!h.paths.profile_root(&profile.id).exists());
    assert_eq!(std::fs::read(&marker).unwrap(), b"user data");
}

/// Linking, the adapter's part: the folder has its marker from the first moment, the CLI's own
/// sign-in runs for it without a console, the check says the plan; signing out and removing leave
/// nothing (accounts-settings.md 6.4).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_new_profile_is_a_link_until_it_is_stored() {
    let knobs = || Options::default().knob("FAKE_CLAUDE_AUTH", "folder").knob("FAKE_CLAUDE_PLAN", "team");
    let h = Harness::new(knobs()).await;
    let profile = h.adapter.new_profile("  Claude Work ", "#8457c9", Timestamp(5)).unwrap();
    let marker = h.paths.profile_root(&profile.id).join(LINK_MARKER);
    let text = std::fs::read_to_string(&marker).unwrap();
    let kept: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(
        kept,
        serde_json::json!({
            "provider": "claude", "label": "Claude Work", "color": "#8457c9", "createdAt": 5, "cancelled": false
        })
    );
    let left = |profile: &Profile, cancelled: bool| vec![LeftLink { profile: profile.clone(), cancelled }];
    assert_eq!(h.adapter.pending_links(), left(&profile, false));
    assert_eq!(h.adapter.check_sign_in(&profile).await.unwrap().verdict, SignInVerdict::NotSignedIn);

    let login = h.adapter.login_process(&profile).unwrap();
    assert_eq!(login.wait(Some(TIMEOUT)), Some(0));
    let check = h.adapter.check_sign_in(&profile).await.unwrap();
    assert_eq!(check.verdict, SignInVerdict::SignedIn);
    assert_eq!(check.status.plan.as_deref(), Some("team"), "the plan is known before any chat");
    // Another folder's sign-in is its own.
    let other = h.adapter.new_profile("Claude Side", "#2f6fd0", Timestamp(6)).unwrap();
    assert_eq!(h.adapter.check_sign_in(&other).await.unwrap().verdict, SignInVerdict::NotSignedIn);

    // Stored: no link any more. Idempotent.
    h.adapter.clear_link_marker(&profile.id).unwrap();
    h.adapter.clear_link_marker(&profile.id).unwrap();
    assert_eq!(h.adapter.pending_links(), left(&other, false));
    assert!(h.adapter.mark_link_cancelled(&profile.id).is_err(), "no link: nothing to cancel");

    // A cancel is kept in the marker, which keeps the rest.
    h.adapter.mark_link_cancelled(&other.id).unwrap();
    assert_eq!(h.adapter.pending_links(), left(&other, true));
    let root = h.paths.profile_root(&other.id);
    let names: Vec<_> = std::fs::read_dir(&root).unwrap().map(|e| e.unwrap().file_name()).collect();
    assert!(!names.iter().any(|n| n.to_string_lossy().ends_with(".next")), "{names:?}");

    // An API key is no subscription; the folder is signed out and goes.
    let key = h.with_options(knobs().knob("FAKE_CLAUDE_LOGIN_AS", "api_key"));
    assert_eq!(key.login_process(&other).unwrap().wait(Some(TIMEOUT)), Some(0));
    assert!(key.check_sign_in(&other).await.unwrap().verdict.wrong_method());
    assert!(h.adapter.logout(&other).await.unwrap().signed_out);
    assert!(h.adapter.remove_profile_files(&other).unwrap());
    assert!(h.adapter.pending_links().is_empty());
    assert!(!h.paths.profile_root(&other.id).exists());

    for bad in ["", "a\nb"] {
        assert_eq!(h.adapter.new_profile(bad, "#8457c9", Timestamp(7)).unwrap_err().code(), "invalid");
    }
    assert!(h.adapter.pending_links().is_empty(), "a refused name makes no folder");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn logout_reports_the_cli_result_and_removal_deletes_only_monolith_folders() {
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
    let default = h.default_profile().await;
    let runs = runs + 1; // its auth status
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
    let (chat, mut rec) = h.started_chat(&profile).await;
    let start = h.chat_starts().pop().unwrap();
    let v = launch_settings(&start);
    let deny: Vec<String> = serde_json::from_value(v["permissions"]["deny"].clone()).unwrap();
    assert!(deny.iter().any(|r| r.contains(&format!("/profiles/{}/**", other.id))), "{deny:?}");
    assert!(!deny.iter().any(|r| r.contains(&format!("/profiles/{}/**", profile.id))));
    let argv: Vec<String> = serde_json::from_value(start["argv"].clone()).unwrap();
    assert!(argv.iter().any(|a| a == "--disallowedTools"), "{argv:?}");
    stop_and_check(&h, &chat, &mut rec).await;
}

/// Review finding 5: once the terminal's login is an account, every other profile's session is
/// denied its folder and `~\.claude.json`; the default login's session is denied every
/// Monolith profile folder.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_terminals_login_is_denied_to_other_sessions_and_back() {
    let h = Harness::new(Options::default()).await;
    let profile = h.signed_in_profile().await;
    let rules_of = |start: &serde_json::Value| -> Vec<String> {
        serde_json::from_value(launch_settings(start)["permissions"]["deny"].clone()).unwrap()
    };
    let last_start = || h.chat_starts().pop().unwrap();
    let home = monolith_adapter_claude::plugin::permission_path(&h.home).unwrap();

    // Not an account: nothing about ~\.claude.
    let (chat, mut rec) = h.started_chat(&profile).await;
    assert!(!rules_of(&last_start()).iter().any(|r| r.contains(&format!("{home}/.claude"))));
    stop_and_check(&h, &chat, &mut rec).await;

    let default = h.default_profile().await;
    let (chat, mut rec) = h.started_chat(&profile).await;
    let start = last_start();
    let rules = rules_of(&start);
    for r in
        [format!("Read({home}/.claude/**)"), format!("Edit({home}/.claude/**)"), format!("Read({home}/.claude.json)")]
    {
        assert!(rules.contains(&r), "{r} missing from {rules:?}");
    }
    let argv: Vec<String> = serde_json::from_value(start["argv"].clone()).unwrap();
    assert!(argv.contains(&format!("Read({home}/.claude/**)")), "also on --disallowedTools");
    stop_and_check(&h, &chat, &mut rec).await;

    let (chat, mut rec) = h.started_chat(&default).await;
    let rules = rules_of(&last_start());
    assert!(rules.iter().any(|r| r.contains(&format!("/profiles/{}/**", profile.id))), "{rules:?}");
    assert!(!rules.iter().any(|r| r.ends_with("/.claude/**)")), "its own folder stays reachable");
    stop_and_check(&h, &chat, &mut rec).await;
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
    assert_eq!(launch_code(&h, &unsalted, &profile).await, "identityUnavailable");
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
    // On a busy machine the wait ends before the CLI logs its start.
    let deadline = Instant::now() + TIMEOUT;
    while auth_runs() == before {
        assert!(Instant::now() < deadline, "the CLI never started");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let err = slow.check_sign_in(&profile).await.unwrap_err();
    assert_eq!(err.code(), "authStillRunning");
    assert_eq!(launch_code(&h, &slow, &profile).await, "authStillRunning");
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
