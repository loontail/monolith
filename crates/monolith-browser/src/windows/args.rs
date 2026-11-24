//! The browser arguments of an identity's environment: fixed in code, never from a setting, a
//! page or an agent (ADR 0003 T20). No debugging switch exists here, and the started process's
//! command line is checked for one (`super::process`).

use crate::engine::EngineChoices;
use crate::guard;
use crate::identity::Identity;
use crate::policy::UrlPolicy;

/// The arguments for `identity`'s environment. `web` are the hosts of a local page with web
/// access.
pub fn browser_arguments(policy: &UrlPolicy, identity: &Identity, choices: EngineChoices, web: &[String]) -> String {
    let mut args = vec![format!("--host-resolver-rules=\"{}\"", guard::resolver_rules(policy, identity, web))];
    if !choices.smart_screen || identity.is_local() {
        // D4: off unless the user turned it on (wry's main webview has it off too). A local
        // page's addresses are never sent anywhere.
        args.push("--disable-features=msSmartScreenProtection".to_string());
    }
    if !choices.runtime_services || identity.is_local() {
        args.push("--disable-component-update".to_string());
        args.push("--disable-background-networking".to_string());
    }
    args.join(" ")
}

/// Switches that must not be on the browser process's command line: something other than this
/// module put them there.
pub fn foreign_switch(command_line: &str) -> Option<&'static str> {
    const FOREIGN: [&str; 7] = [
        "--remote-debugging-port",
        "--remote-debugging-pipe",
        "--remote-debugging-address",
        "--remote-debugging-io-pipes",
        "--remote-allow-origins",
        "--disable-web-security",
        "--wait-for-debugger",
    ];
    let lower = command_line.to_ascii_lowercase();
    FOREIGN.into_iter().find(|s| lower.contains(s))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::collections::BTreeSet;

    use monolith_core::ProfileId;

    use super::*;

    #[test]
    fn the_arguments_are_fixed_and_carry_no_debugging_switch() {
        let policy = UrlPolicy { app_ports: BTreeSet::from([50123]), ..UrlPolicy::default() };
        let account = Identity::Account(ProfileId::new("ab12cd34"));
        let web = ["cdn.example".to_string()];
        for identity in [&account, &Identity::Clean, &Identity::LocalPages, &Identity::LocalWeb(2)] {
            for (smart_screen, runtime_services) in [(false, true), (true, true), (false, false)] {
                let choices = EngineChoices { smart_screen, runtime_services, do_not_track: true };
                let args = browser_arguments(&policy, identity, choices, &web);
                let local = identity.is_local();
                assert_eq!(foreign_switch(&args), None);
                assert_eq!(args.contains("msSmartScreenProtection"), !smart_screen || local);
                assert_eq!(args.contains("--disable-component-update"), !runtime_services || local);
                assert_eq!(args.contains("MAP cdn.example:443"), *identity == Identity::LocalWeb(2));
                assert_eq!(args.matches("--host-resolver-rules=").count(), 1);
                assert_eq!(args.matches('"').count(), 2, "one quoted value");
                assert!(!args.contains("ab12cd34"), "no account id on a command line");
            }
        }
        let of = |identity: &Identity| browser_arguments(&policy, identity, EngineChoices::default(), &web);
        assert!(of(&account).contains("MAP *:50123 ~NOTFOUND"));
        assert!(!of(&account).contains("--disable-component-update"), "on by default (the lead's default)");
        assert!(of(&Identity::LocalPages).starts_with("--host-resolver-rules=\"MAP * ~NOTFOUND\""));
    }

    #[test]
    fn foreign_switches_are_found_in_any_case() {
        for line in [
            r#""C:\x\msedgewebview2.exe" --embedded-browser-webview=1 --remote-debugging-port=9222"#,
            "x --Remote-Debugging-Pipe",
            "x --disable-web-security",
        ] {
            assert!(foreign_switch(line).is_some(), "{line}");
        }
        assert_eq!(foreign_switch(r#"x --user-data-dir="C:\b\acct-ab12cd34" --lang=en-US"#), None);
    }
}
