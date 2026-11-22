//! WebView2 environment variables, settled before any thread or webview exists.
//!
//! WebView2 reads `WEBVIEW2_*` overrides from the process environment. An inherited value
//! could open the privileged UI webview to remote debugging, swap its browser binary or
//! move its data folder, so they are removed. The one exception is the dev loop (brief
//! 12.7): a debug build started with `DARDANUS_DEV_CDP=1` exposes the main webview over
//! CDP on 127.0.0.1:9222 for `scripts/ui-snapshot.mjs`. Never in release builds.

const OVERRIDES: [&str; 4] = [
    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
    "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
    "WEBVIEW2_USER_DATA_FOLDER",
    "WEBVIEW2_RELEASE_CHANNEL_PREFERENCE",
];

/// wry's default arguments, kept because the variable replaces them, plus the debug port
/// (Chromium binds it to 127.0.0.1).
#[cfg(debug_assertions)]
const CDP_ARGUMENTS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port=9222";

/// Returns true when remote debugging was enabled.
///
/// # Safety
///
/// Mutates the process environment: call it first thing in `run()`, while the process
/// has a single thread.
pub unsafe fn prepare() -> bool {
    for name in OVERRIDES {
        // SAFETY: single-threaded per this function's contract.
        unsafe { std::env::remove_var(name) };
    }
    #[cfg(debug_assertions)]
    if std::env::var_os("DARDANUS_DEV_CDP").is_some_and(|v| v == "1") {
        // SAFETY: single-threaded per this function's contract.
        unsafe { std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", CDP_ARGUMENTS) };
        return true;
    }
    false
}
