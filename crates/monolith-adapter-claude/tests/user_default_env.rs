//! Appendix B.1 with the real base: a poisoned Monolith process environment never reaches
//! a child built from the user's default block (`BaseEnv::UserDefault`). Its own test
//! binary, because it changes this process's environment.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use monolith_adapter_claude::adapter::{AdapterConfig, BaseEnv, ClaudeAdapter};
use monolith_core::{Paths, Profile, ProfileId, ProviderId, Timestamp};

const POISON: &[(&str, &str)] = &[
    ("CLAUDECODE", "1"),
    ("CLAUDE_CODE_ENTRYPOINT", "cli"),
    ("CLAUDE_CODE_CHILD_SESSION", "1"),
    ("CLAUDE_CODE_SESSION_ID", "poison-parent-session"),
    ("CLAUDE_CODE_OAUTH_TOKEN", "sk-ant-oat01-poison-value"),
    ("ANTHROPIC_API_KEY", "sk-ant-api03-poison-value"),
    ("ANTHROPIC_BASE_URL", "http://127.0.0.1:9/poison"),
    ("ANTHROPIC_CUSTOM_HEADERS", "x-poison: 1"),
    ("CLAUDE_CODE_USE_BEDROCK", "1"),
    ("OTEL_LOG_USER_PROMPTS", "1"),
    ("TERM_PROGRAM", "vscode"),
    ("VSCODE_PID", "4242"),
    ("WT_SESSION", "poison-wt"),
    ("MONOLITH_BRIDGE_TOKEN", "poison-bridge-token"),
    ("MONOLITH_POISON_MARKER", "poison-marker-value"),
    ("DISABLE_AUTOUPDATER", "1"),
];

#[test]
fn a_poisoned_process_environment_never_reaches_a_child_built_from_the_user_default() {
    for (k, v) in POISON {
        // SAFETY: the only test of this binary; set before any thread reads the environment.
        unsafe { std::env::set_var(k, v) };
    }
    let tmp = tempfile::tempdir().unwrap();
    let paths = Paths { root: tmp.path().join("dh") };
    let mut config = AdapterConfig::new(paths.clone(), "0.1.0-test", "salt".into());
    config.base_env = BaseEnv::UserDefault;
    let adapter = ClaudeAdapter::new(config, Err("no bridge".into()));
    let profile = Profile {
        id: ProfileId::new("ab12cd34"),
        provider_id: ProviderId::new("claude"),
        label: "P".into(),
        color: "#abc".into(),
        home_dir: Some(paths.profile_config_dir(&ProfileId::new("ab12cd34"))),
        identity_pin: None,
        created_at: Timestamp(1),
    };
    for env in [adapter.neutral_env().unwrap(), adapter.profile_env(&profile).unwrap()] {
        for (k, v) in env.pairs() {
            for (bad, value) in POISON {
                if k.eq_ignore_ascii_case("TERM_PROGRAM") {
                    assert_eq!(v, "Monolith");
                    continue;
                }
                assert!(!k.eq_ignore_ascii_case(bad), "{bad} reached the child");
                assert!(value.len() < 8 || !v.contains(value), "the value of {bad} reached the child as {k}");
            }
        }
        // Windows' block names the system folder; a login shell's environment (or launchd's)
        // the home folder.
        let base_name = if cfg!(windows) { "SystemRoot" } else { "HOME" };
        assert!(env.pairs().iter().any(|(k, _)| k.eq_ignore_ascii_case(base_name)), "the user's default is the base");
        env.assert_clean().unwrap();
    }
}
