//! WebView2 environment variables, settled before any thread or webview exists, and the
//! guard every later WebView2 environment must pass.
//!
//! WebView2 reads `WEBVIEW2_*` overrides from the process environment. An inherited value
//! could open the privileged UI webview to remote debugging or a script debugger, swap its
//! browser binary or move its data folder, so they are removed. The one exception is the dev
//! loop (brief 12.7): a debug build started with `DARDANUS_DEV_CDP=1` exposes the main
//! webview over CDP on 127.0.0.1 for `scripts/ui-snapshot.mjs`, on port 9222 or on the port
//! in `DARDANUS_DEV_CDP_PORT` (a second app beside the user's, roadmap 2.1). A port value that
//! is not a port leaves CDP off rather than falling back to the user app's 9222. Never in
//! release builds.
//!
//! WebView2 applies that variable, and its registry policies, to every environment the
//! process creates, not only to the main webview's (WebView2 IDL,
//! `CreateCoreWebView2EnvironmentWithOptions`). So [`check_secondary_environment`] refuses
//! any other environment (the browser pane, W4-08a) while the dev loop's CDP or an override
//! is present (browser 2.4; ADR 0003 T20, T21).
//!
//! Crash reports (C12): WebView2 sends crash data to Microsoft by itself unless the environment
//! says the app handles it (`IsCustomCrashReportingEnabled`). No environment of this process may
//! be without it: the main window's is made in window.rs, the browser pane's in the engine crate.

/// The variables WebView2 reads when it creates an environment (WebView2 IDL,
/// `CreateCoreWebView2EnvironmentWithOptions`; `RELEASE_CHANNEL_PREFERENCE` is the older name
/// of `CHANNEL_SEARCH_KIND`).
const OVERRIDES: [&str; 8] = [
    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
    "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
    "WEBVIEW2_USER_DATA_FOLDER",
    "WEBVIEW2_RELEASE_CHANNEL_PREFERENCE",
    "WEBVIEW2_CHANNEL_SEARCH_KIND",
    "WEBVIEW2_RELEASE_CHANNELS",
    "WEBVIEW2_WAIT_FOR_SCRIPT_DEBUGGER",
    "WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER",
];

/// The dev loop's switch for the main webview's CDP (see [`prepare`]).
const DEV_CDP: &str = "DARDANUS_DEV_CDP";

/// The CDP port when `DARDANUS_DEV_CDP_PORT` is not set.
#[cfg(debug_assertions)]
const DEFAULT_CDP_PORT: u16 = 9222;

/// Remote debugging of the main webview, as [`prepare`] settled it.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(not(debug_assertions), allow(dead_code))]
pub enum Cdp {
    Off,
    /// Debug builds: CDP listens on 127.0.0.1 at this port.
    On(u16),
    /// Debug builds: `DARDANUS_DEV_CDP=1` with an unusable `DARDANUS_DEV_CDP_PORT` (the raw
    /// value); CDP stays off.
    BadPort(String),
}

impl Cdp {
    pub fn is_on(&self) -> bool {
        matches!(self, Cdp::On(_))
    }
}

/// The port in `DARDANUS_DEV_CDP_PORT`: unset or empty gives the default, anything but a
/// whole number from 1024 to 65535 is refused.
#[cfg(any(debug_assertions, test))]
fn cdp_port(value: Option<&str>, default: u16) -> Option<u16> {
    match value.map(str::trim) {
        None | Some("") => Some(default),
        Some(text) => text.parse::<u16>().ok().filter(|port| *port >= 1024),
    }
}

/// wry's default `--disable-features` (no mini menu, no SmartScreen for the app's own pages).
const WRY_FEATURES: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// wry's default arguments, for the main window's own environment (window.rs): autoplay included,
/// no proxy (the app sets none).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn main_arguments() -> String {
    format!("{WRY_FEATURES} --autoplay-policy=no-user-gesture-required")
}

/// wry's default features, kept in case the variable replaces them, plus the debug port
/// (Chromium binds it to 127.0.0.1).
#[cfg(any(debug_assertions, test))]
fn cdp_arguments(port: u16) -> String {
    format!("{WRY_FEATURES} --remote-debugging-port={port}")
}

/// Removes the inherited overrides and, in debug builds with `DARDANUS_DEV_CDP=1`, opens
/// the main webview to CDP.
///
/// # Safety
///
/// Mutates the process environment: call it first thing in `run()`, while the process
/// has a single thread.
pub unsafe fn prepare() -> Cdp {
    for name in OVERRIDES {
        // SAFETY: single-threaded per this function's contract.
        unsafe { std::env::remove_var(name) };
    }
    #[cfg(debug_assertions)]
    if std::env::var_os(DEV_CDP).is_some_and(|v| v == "1") {
        let raw = std::env::var_os("DARDANUS_DEV_CDP_PORT").map(|v| v.to_string_lossy().into_owned());
        let Some(port) = cdp_port(raw.as_deref(), DEFAULT_CDP_PORT) else {
            return Cdp::BadPort(raw.unwrap_or_default());
        };
        // SAFETY: single-threaded per this function's contract.
        unsafe { std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", cdp_arguments(port)) };
        return Cdp::On(port);
    }
    Cdp::Off
}

/// Where WebView2's loader policies live, read under HKLM and then HKCU (WebView2 IDL;
/// Edge "WebView2 policies", Loader Override Settings).
const POLICY_KEY: &str = r"SOFTWARE\Policies\Microsoft\Edge\WebView2";

/// The policies that change what a WebView2 environment runs or where it keeps its data,
/// each with whether a `*` value name (every app) applies. The others (`ChannelSearchKind`,
/// `ReleaseChannels`, `ReleaseChannelPreference`, `DowngradeVersion`) only pick one of the
/// installed Microsoft runtimes: an administrator's choice to follow, not to refuse.
const REFUSED_POLICIES: [(&str, bool); 3] = [
    // Appended to the environment's arguments: `--remote-debugging-port` or anything else.
    ("AdditionalBrowserArguments", true),
    // Another browser binary.
    ("BrowserExecutableFolder", true),
    // Another data folder, with the cookies in it; WebView2 ignores `*` for this one.
    ("UserDataFolder", false),
];

/// A registry root that WebView2 reads its policies from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum PolicyRoot {
    LocalMachine,
    CurrentUser,
}

impl std::fmt::Display for PolicyRoot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            PolicyRoot::LocalMachine => "HKLM",
            PolicyRoot::CurrentUser => "HKCU",
        })
    }
}

/// Reads WebView2 policy values: the registry in the app, a fake in tests.
pub trait PolicyReader {
    /// Whether `<root>\SOFTWARE\Policies\Microsoft\Edge\WebView2\<policy>` has a value named
    /// `name` (any type). A missing key is `Ok(false)`.
    fn has_value(&self, root: PolicyRoot, policy: &str, name: &str) -> std::io::Result<bool>;
}

/// Why a WebView2 environment other than the main webview's may not be created now.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// `DARDANUS_DEV_CDP` is set (any value, any build): the dev loop's CDP is or may be on.
    DevCdp,
    /// A `WEBVIEW2_*` override is in this process's environment. `prepare` removed the
    /// inherited ones, so it was set since: the dev loop's CDP sets
    /// `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`.
    Variable(&'static str),
    /// A WebView2 policy names this app (its AppUserModelID or exe name) or every app (`*`).
    Policy { root: PolicyRoot, policy: &'static str, value_name: String },
    /// A WebView2 policy could not be read; refused rather than guessed.
    PolicyUnreadable { root: PolicyRoot, policy: &'static str, error: String },
}

impl std::fmt::Display for Refusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Refusal::DevCdp => write!(f, "{DEV_CDP} is set: the dev loop's remote debugging would reach it too"),
            Refusal::Variable(name) => write!(f, "{name} is set: WebView2 applies it to every environment"),
            Refusal::Policy { root, policy, value_name } => {
                write!(f, r"the WebView2 policy {root}\{POLICY_KEY}\{policy} is set for {value_name:?}")
            }
            Refusal::PolicyUnreadable { root, policy, error } => {
                write!(f, r"the WebView2 policy {root}\{POLICY_KEY}\{policy} cannot be read: {error}")
            }
        }
    }
}

/// What [`check_secondary_environment`] returns when nothing stands in the way. The code
/// that creates a non-main WebView2 environment takes it by value, so it cannot do so
/// unchecked: get it right before `CreateCoreWebView2EnvironmentWithOptions`, never keep it.
#[derive(Debug)]
#[must_use]
pub struct SecondaryEnvironmentCleared(());

/// The guard for every WebView2 environment other than the main webview's (W4-08a's
/// browser pane is the first). Refuses while `DARDANUS_DEV_CDP` or a `WEBVIEW2_*` variable
/// is set, or while a WebView2 policy for this app adds browser arguments, swaps the browser
/// binary or moves the data folder. Returns every reason, for the UI to say why and for the
/// log. Reads a few registry values: call it off the UI thread.
pub fn check_secondary_environment() -> Result<SecondaryEnvironmentCleared, Vec<Refusal>> {
    check(|name| std::env::var_os(name), &RegistryPolicies, &app_ids())
}

/// [`check_secondary_environment`] with the environment, the policy reader and the value
/// names WebView2 looks up for this process passed in.
pub(crate) fn check(
    env: impl Fn(&str) -> Option<std::ffi::OsString>,
    policies: &impl PolicyReader,
    app_ids: &[String],
) -> Result<SecondaryEnvironmentCleared, Vec<Refusal>> {
    let mut refusals = Vec::new();
    if env(DEV_CDP).is_some() {
        refusals.push(Refusal::DevCdp);
    }
    refusals.extend(OVERRIDES.into_iter().filter(|name| env(name).is_some()).map(Refusal::Variable));
    for root in [PolicyRoot::LocalMachine, PolicyRoot::CurrentUser] {
        for (policy, wildcard) in REFUSED_POLICIES {
            for name in app_ids.iter().map(String::as_str).chain(wildcard.then_some("*")) {
                match policies.has_value(root, policy, name) {
                    Ok(false) => {}
                    Ok(true) => refusals.push(Refusal::Policy { root, policy, value_name: name.to_owned() }),
                    Err(e) => {
                        refusals.push(Refusal::PolicyUnreadable { root, policy, error: e.to_string() });
                        break;
                    }
                }
            }
        }
    }
    if refusals.is_empty() { Ok(SecondaryEnvironmentCleared(())) } else { Err(refusals) }
}

/// The value names WebView2 looks up for this process, in its order: the explicit
/// AppUserModelID when there is one, then the exe file name (`*` comes per policy).
fn app_ids() -> Vec<String> {
    let exe = std::env::current_exe().ok().and_then(|path| path.file_name().map(|n| n.to_string_lossy().into_owned()));
    crate::platform::explicit_app_user_model_id().into_iter().chain(exe).collect()
}

/// The registry, read only.
struct RegistryPolicies;

impl PolicyReader for RegistryPolicies {
    fn has_value(&self, root: PolicyRoot, policy: &str, name: &str) -> std::io::Result<bool> {
        let hive = match root {
            PolicyRoot::LocalMachine => crate::platform::Hive::LocalMachine,
            PolicyRoot::CurrentUser => crate::platform::Hive::CurrentUser,
        };
        crate::platform::registry_value_exists(hive, &format!(r"{POLICY_KEY}\{policy}"), name)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{HashMap, HashSet};
    use std::ffi::OsString;

    use super::*;

    #[test]
    fn the_cdp_port_defaults_and_refuses_what_is_not_a_port() {
        assert_eq!(cdp_port(None, 9222), Some(9222));
        assert_eq!(cdp_port(Some(""), 9222), Some(9222));
        assert_eq!(cdp_port(Some("9241"), 9222), Some(9241));
        assert_eq!(cdp_port(Some(" 9243 "), 9222), Some(9243));
        assert_eq!(cdp_port(Some("65535"), 9222), Some(65535));
        for bad in ["abc", "0", "80", "1023", "65536", "-1", "9241x", "9.2"] {
            assert_eq!(cdp_port(Some(bad), 9222), None, "{bad}");
        }
    }

    #[test]
    fn the_cdp_arguments_keep_the_wry_defaults_and_name_the_port() {
        assert_eq!(
            cdp_arguments(9222),
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port=9222"
        );
        assert!(cdp_arguments(9241).ends_with(" --remote-debugging-port=9241"));
    }

    /// The main window's environment repeats what wry 0.57.3 gives one it makes itself
    /// (`InnerWebView::create_environment`: these arguments, the UI language, the default scroll
    /// bars, no extensions). On another wry, compare it again and change the version here.
    #[test]
    fn the_main_arguments_are_the_wry_defaults() {
        assert_eq!(
            main_arguments(),
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required"
        );
        let lock = include_str!("../../../../Cargo.lock").replace("\r\n", "\n");
        assert!(
            lock.contains("name = \"wry\"\nversion = \"0.57.3\"\n"),
            "compare window.rs with the new wry's defaults"
        );
    }

    /// C12: no WebView2 environment of this process sends crash reports. Every one is made from
    /// options that say so, in the app and in the browser pane's engine.
    #[test]
    fn every_environment_keeps_its_crash_reports() {
        /// Test modules in files of their own (their needles are not calls).
        const TESTS: [&str; 3] = ["tests.rs", "live.rs", "acl.rs"];
        fn walk(dir: &std::path::Path, out: &mut Vec<(String, String)>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let path = entry.path();
                let name = path.file_name().unwrap().to_string_lossy().into_owned();
                if path.is_dir() {
                    walk(&path, out);
                } else if name.ends_with(".rs") && !TESTS.contains(&name.as_str()) {
                    let text = std::fs::read_to_string(&path).unwrap().replace(
                        "
", "
",
                    );
                    let code = text
                        .split(
                            "#[cfg(test)]
mod tests {",
                        )
                        .next()
                        .unwrap()
                        .to_owned();
                    out.push((name, code));
                }
            }
        }
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut sources = Vec::new();
        walk(&root.join("src"), &mut sources);
        walk(&root.join("../../../crates"), &mut sources);
        let mut made = Vec::new();
        for (file, code) in &sources {
            let calls = |needle: &str| {
                code.lines().filter(|l| !l.trim_start().starts_with("//")).filter(|l| l.contains(needle)).count()
            };
            let options = calls("CoreWebView2EnvironmentOptions::default()");
            assert_eq!(options, calls(".set_is_custom_crash_reporting_enabled(true)"), "{file}");
            assert_eq!(options, calls("CreateCoreWebView2EnvironmentWithOptions("), "{file}");
            assert_eq!(calls("CreateCoreWebView2Environment("), 0, "{file}");
            assert_eq!(calls(".set_is_custom_crash_reporting_enabled(false)"), 0, "{file}");
            // A window without it would get an environment wry makes.
            let windows = calls("WebviewWindowBuilder::from_config(") + calls("WebviewWindowBuilder::new(");
            assert_eq!(windows, calls(".with_environment("), "{file}");
            if options > 0 {
                made.push(file.as_str());
            }
        }
        made.sort_unstable();
        assert_eq!(made, ["mod.rs", "window.rs"], "the engine crate's and the main window's");
    }

    #[test]
    fn only_on_is_on() {
        assert!(Cdp::On(9241).is_on());
        assert!(!Cdp::Off.is_on());
        assert!(!Cdp::BadPort("x".into()).is_on());
    }

    /// Policy values that exist, as (root, policy, value name); `unreadable` policies fail.
    #[derive(Default)]
    struct FakePolicies {
        values: HashSet<(PolicyRoot, &'static str, &'static str)>,
        unreadable: HashSet<(PolicyRoot, &'static str)>,
    }

    impl PolicyReader for FakePolicies {
        fn has_value(&self, root: PolicyRoot, policy: &str, name: &str) -> std::io::Result<bool> {
            if self.unreadable.contains(&(root, policy)) {
                return Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied));
            }
            // Registry value names are case-insensitive.
            Ok(self.values.iter().any(|(r, p, n)| *r == root && *p == policy && n.eq_ignore_ascii_case(name)))
        }
    }

    fn env(vars: &[(&str, &str)]) -> impl Fn(&str) -> Option<OsString> + use<> {
        let vars: HashMap<String, OsString> = vars.iter().map(|(k, v)| ((*k).to_owned(), OsString::from(v))).collect();
        move |name| vars.get(name).cloned()
    }

    fn ids() -> Vec<String> {
        vec!["Dardanus.Desktop".to_owned(), "dardanus-desktop.exe".to_owned()]
    }

    fn policies(values: &[(PolicyRoot, &'static str, &'static str)]) -> FakePolicies {
        FakePolicies { values: values.iter().copied().collect(), ..Default::default() }
    }

    #[test]
    fn a_clean_process_may_create_a_secondary_environment() {
        let vars = env(&[("PATH", "x"), ("DARDANUS_DEV_CDP_PORT", "9273"), ("DARDANUS_HOME", "x")]);
        assert!(check(vars, &FakePolicies::default(), &ids()).is_ok());
    }

    #[test]
    fn the_dev_loop_cdp_refuses() {
        // What `prepare` leaves in a debug build started with DARDANUS_DEV_CDP=1.
        let cdp = cdp_arguments(9273);
        let vars = env(&[("DARDANUS_DEV_CDP", "1"), ("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", &cdp)]);
        let refusals = check(vars, &FakePolicies::default(), &ids()).unwrap_err();
        assert_eq!(refusals, vec![Refusal::DevCdp, Refusal::Variable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS")]);
        // Any value: the variable alone means the dev loop may be on.
        let refusals = check(env(&[("DARDANUS_DEV_CDP", "")]), &FakePolicies::default(), &ids()).unwrap_err();
        assert_eq!(refusals, vec![Refusal::DevCdp]);
    }

    #[test]
    fn every_webview2_override_variable_refuses() {
        for name in OVERRIDES {
            let refusals = check(env(&[(name, "x")]), &FakePolicies::default(), &ids()).unwrap_err();
            assert_eq!(refusals, vec![Refusal::Variable(name)]);
        }
    }

    #[test]
    fn a_policy_for_this_app_refuses_under_either_root() {
        for root in [PolicyRoot::LocalMachine, PolicyRoot::CurrentUser] {
            for (policy, _) in REFUSED_POLICIES {
                for name in ["Dardanus.Desktop", "DARDANUS-DESKTOP.EXE"] {
                    let refusals = check(env(&[]), &policies(&[(root, policy, name)]), &ids()).unwrap_err();
                    assert!(
                        matches!(refusals.as_slice(), [Refusal::Policy { root: r, policy: p, .. }] if *r == root && *p == policy),
                        "{root} {policy} {name}: {refusals:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn a_policy_for_every_app_refuses_except_where_webview2_ignores_it() {
        for policy in ["AdditionalBrowserArguments", "BrowserExecutableFolder"] {
            let refusals = check(env(&[]), &policies(&[(PolicyRoot::LocalMachine, policy, "*")]), &ids()).unwrap_err();
            let expected = Refusal::Policy { root: PolicyRoot::LocalMachine, policy, value_name: "*".to_owned() };
            assert_eq!(refusals, vec![expected]);
        }
        assert!(check(env(&[]), &policies(&[(PolicyRoot::LocalMachine, "UserDataFolder", "*")]), &ids()).is_ok());
    }

    #[test]
    fn channel_policies_and_policies_for_other_apps_do_not_refuse() {
        let set = policies(&[
            (PolicyRoot::LocalMachine, "ChannelSearchKind", "*"),
            (PolicyRoot::LocalMachine, "ReleaseChannels", "dardanus-desktop.exe"),
            (PolicyRoot::CurrentUser, "AdditionalBrowserArguments", "other.exe"),
        ]);
        assert!(check(env(&[]), &set, &ids()).is_ok());
    }

    #[test]
    fn an_unreadable_policy_refuses() {
        let set = FakePolicies {
            unreadable: HashSet::from([(PolicyRoot::CurrentUser, "BrowserExecutableFolder")]),
            ..Default::default()
        };
        let refusals = check(env(&[]), &set, &ids()).unwrap_err();
        assert!(
            matches!(
                refusals.as_slice(),
                [Refusal::PolicyUnreadable { root: PolicyRoot::CurrentUser, policy: "BrowserExecutableFolder", .. }]
            ),
            "{refusals:?}"
        );
    }

    #[test]
    fn refusals_name_what_to_remove() {
        let policy = Refusal::Policy {
            root: PolicyRoot::CurrentUser,
            policy: "AdditionalBrowserArguments",
            value_name: "dardanus-desktop.exe".to_owned(),
        };
        assert_eq!(
            policy.to_string(),
            r#"the WebView2 policy HKCU\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments is set for "dardanus-desktop.exe""#
        );
        assert!(Refusal::DevCdp.to_string().starts_with("DARDANUS_DEV_CDP is set"));
    }

    #[test]
    fn this_process_is_looked_up_by_its_exe_name() {
        let exe = std::env::current_exe().unwrap();
        let name = exe.file_name().unwrap().to_string_lossy().into_owned();
        assert!(app_ids().contains(&name), "{:?}", app_ids());
    }

    #[cfg(windows)]
    #[test]
    fn the_registry_reader_tells_present_from_missing() {
        // Read only: every user profile has HKCU\Environment with a TEMP value.
        let hive = crate::platform::Hive::CurrentUser;
        assert!(crate::platform::registry_value_exists(hive, "Environment", "TEMP").unwrap());
        assert!(!crate::platform::registry_value_exists(hive, "Environment", "DARDANUS_NO_SUCH_VALUE").unwrap());
        assert!(!crate::platform::registry_value_exists(hive, r"SOFTWARE\Dardanus-no-such-key", "x").unwrap());
        // And the real reader answers for this machine without failing.
        for root in [PolicyRoot::LocalMachine, PolicyRoot::CurrentUser] {
            RegistryPolicies.has_value(root, "AdditionalBrowserArguments", "dardanus-desktop.exe").unwrap();
        }
    }

    #[test]
    fn the_guard_runs_with_the_real_environment_and_registry() {
        // The result depends on the machine; a refusal must carry its reasons, and a dev-loop
        // CDP in this test process must be one of them.
        match check_secondary_environment() {
            Ok(_cleared) => assert!(std::env::var_os(DEV_CDP).is_none()),
            Err(refusals) => {
                assert!(!refusals.is_empty());
                assert_eq!(std::env::var_os(DEV_CDP).is_some(), refusals.contains(&Refusal::DevCdp), "{refusals:?}");
            }
        }
    }
}
