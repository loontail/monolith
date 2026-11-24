//! A copy of W3-00's guard rules (`apps/desktop/src-tauri/src/webview_env.rs`
//! `check_secondary_environment`), so the spike can show what it refuses on this machine.
//! The product guard stays the only one W4-08a calls.

use windows::Win32::Foundation::ERROR_FILE_NOT_FOUND;
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, RRF_RT_ANY, RegCloseKey, RegGetValueW, RegOpenKeyExW,
};
use windows::core::HSTRING;

pub const OVERRIDES: [&str; 8] = [
    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
    "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
    "WEBVIEW2_USER_DATA_FOLDER",
    "WEBVIEW2_RELEASE_CHANNEL_PREFERENCE",
    "WEBVIEW2_CHANNEL_SEARCH_KIND",
    "WEBVIEW2_RELEASE_CHANNELS",
    "WEBVIEW2_WAIT_FOR_SCRIPT_DEBUGGER",
    "WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER",
];

const POLICIES: [(&str, bool); 3] =
    [("AdditionalBrowserArguments", true), ("BrowserExecutableFolder", true), ("UserDataFolder", false)];

fn value_exists(root: HKEY, sub: &str, name: &str) -> Result<bool, String> {
    unsafe {
        let mut key = HKEY::default();
        let r = RegOpenKeyExW(root, &HSTRING::from(sub), Some(0), KEY_READ, &mut key);
        if r == ERROR_FILE_NOT_FOUND {
            return Ok(false);
        }
        if r.is_err() {
            return Err(format!("open {sub}: {r:?}"));
        }
        let q = RegGetValueW(key, None, &HSTRING::from(name), RRF_RT_ANY, None, None, None);
        let _ = RegCloseKey(key);
        if q == ERROR_FILE_NOT_FOUND {
            Ok(false)
        } else if q.is_ok() {
            Ok(true)
        } else {
            Err(format!("query {name}: {q:?}"))
        }
    }
}

/// Every reason the guard would refuse a secondary environment now (empty: cleared).
pub fn refusals() -> Vec<String> {
    let mut out = Vec::new();
    if std::env::var_os("MONOLITH_DEV_CDP").is_some() {
        out.push("DevCdp".to_string());
    }
    for v in OVERRIDES {
        if std::env::var_os(v).is_some() {
            out.push(format!("Variable({v})"));
        }
    }
    let exe = std::env::current_exe().ok().and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()));
    for (root, rname) in [(HKEY_LOCAL_MACHINE, "HKLM"), (HKEY_CURRENT_USER, "HKCU")] {
        for (policy, wildcard) in POLICIES {
            let sub = format!(r"SOFTWARE\Policies\Microsoft\Edge\WebView2\{policy}");
            for name in exe.iter().map(String::as_str).chain(wildcard.then_some("*")) {
                match value_exists(root, &sub, name) {
                    Ok(false) => {}
                    Ok(true) => out.push(format!("Policy({rname}\\{policy}, {name})")),
                    Err(e) => out.push(format!("PolicyUnreadable({rname}\\{policy}: {e})")),
                }
            }
        }
    }
    out
}
