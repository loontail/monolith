//! The main webview may only show the app itself (brief 9.2): the bundled assets, and in
//! development builds (`cfg(dev)`, i.e. `tauri dev`) the Vite dev server. Everything
//! else, including links the UI forgot to route through the confirm dialog, is refused.

use tauri::Url;

/// `dev_url`: the configured dev server, passed only in development builds.
pub fn is_allowed(url: &Url, dev_url: Option<&Url>) -> bool {
    match url.scheme() {
        // macOS and Linux serve the app as tauri://localhost.
        "tauri" => url.host_str() == Some("localhost"),
        // Windows serves it as http(s)://tauri.localhost.
        "http" | "https" => {
            let app_origin = url.host_str() == Some("tauri.localhost") && url.port().is_none();
            app_origin || dev_url.is_some_and(|dev| dev.origin() == url.origin())
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn allows_only_the_app_origin() {
        assert!(is_allowed(&url("http://tauri.localhost/"), None));
        assert!(is_allowed(&url("https://tauri.localhost/settings"), None));
        assert!(is_allowed(&url("tauri://localhost/index.html"), None));
        assert!(!is_allowed(&url("http://tauri.localhost:8080/"), None));
        assert!(!is_allowed(&url("https://example.com/"), None));
        assert!(!is_allowed(&url("http://localhost:1420/"), None), "no dev server outside dev builds");
        assert!(!is_allowed(&url("file:///C:/Windows/"), None));
        assert!(!is_allowed(&url("javascript:alert(1)"), None));
        assert!(!is_allowed(&url("data:text/html,x"), None));
        assert!(!is_allowed(&url("about:blank"), None));
        assert!(!is_allowed(&url("http://ipc.localhost/"), None));
        assert!(!is_allowed(&url("http://asset.localhost/"), None));
    }

    #[test]
    fn allows_the_dev_server_when_given() {
        let dev = url("http://localhost:1420");
        assert!(is_allowed(&url("http://localhost:1420/"), Some(&dev)));
        assert!(is_allowed(&url("http://localhost:1420/src/app.html"), Some(&dev)));
        assert!(!is_allowed(&url("http://localhost:1421/"), Some(&dev)));
        assert!(!is_allowed(&url("https://localhost:1420/"), Some(&dev)));
        assert!(!is_allowed(&url("http://evil.example/"), Some(&dev)));
    }
}
