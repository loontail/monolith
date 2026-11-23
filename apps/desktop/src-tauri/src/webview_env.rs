//! WebView2 environment variables, settled before any thread or webview exists.
//!
//! WebView2 reads `WEBVIEW2_*` overrides from the process environment. An inherited value
//! could open the privileged UI webview to remote debugging, swap its browser binary or
//! move its data folder, so they are removed. The one exception is the dev loop (brief
//! 12.7): a debug build started with `DARDANUS_DEV_CDP=1` exposes the main webview over
//! CDP on 127.0.0.1 for `scripts/ui-snapshot.mjs`, on port 9222 or on the port in
//! `DARDANUS_DEV_CDP_PORT` (a second app beside the user's, roadmap 2.1). A port value that
//! is not a port leaves CDP off rather than falling back to the user app's 9222. Never in
//! release builds.

const OVERRIDES: [&str; 4] = [
    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
    "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
    "WEBVIEW2_USER_DATA_FOLDER",
    "WEBVIEW2_RELEASE_CHANNEL_PREFERENCE",
];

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

/// wry's default arguments, kept because the variable replaces them, plus the debug port
/// (Chromium binds it to 127.0.0.1).
#[cfg(any(debug_assertions, test))]
fn cdp_arguments(port: u16) -> String {
    format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}")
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
    if std::env::var_os("DARDANUS_DEV_CDP").is_some_and(|v| v == "1") {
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

#[cfg(test)]
mod tests {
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

    #[test]
    fn only_on_is_on() {
        assert!(Cdp::On(9241).is_on());
        assert!(!Cdp::Off.is_on());
        assert!(!Cdp::BadPort("x".into()).is_on());
    }
}
