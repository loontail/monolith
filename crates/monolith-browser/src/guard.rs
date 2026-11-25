//! The request guard (docs/design/browser.md "Request guard"): the parts an engine arms for
//! every tab, in one place and without any platform call.
//!
//! Two layers refuse what [`UrlPolicy`] refuses:
//!
//! 1. **The request filter.** [`filter_patterns`] picks the requests the engine hands to the
//!    host before they leave; each one is judged by [`UrlPolicy::check`] and answered with
//!    [`REFUSED_STATUS`]. An ordinary tab's patterns name only what may be refused, so normal
//!    browsing is not slowed; a local page's pattern is `*`.
//! 2. **The resolver rules.** [`resolver_rules`] makes the same hosts and ports unresolvable in
//!    the identity's whole environment. It covers what no request event sees: WebSockets,
//!    redirects inside a subresource, preconnect and prefetch, workers.

use crate::identity::Identity;
use crate::policy::{APP_HOSTS, LOCAL_PAGE_DOMAIN, UrlPolicy, VENDOR_HOSTS};

/// The status a refused request gets (no body, no CORS headers, nothing leaves).
pub const REFUSED_STATUS: u16 = 403;

/// Whether a tab loads the web or one local page.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FilterScope {
    Web,
    Local,
}

/// URL patterns (`*` any text) of the requests to ask the policy about. They over-match on
/// purpose: the policy decides exactly.
pub fn filter_patterns(policy: &UrlPolicy, scope: FilterScope) -> Vec<String> {
    if scope == FilterScope::Local {
        return vec!["*".to_string()];
    }
    let mut out: Vec<String> = VENDOR_HOSTS.iter().map(|h| format!("*{h}*")).collect();
    out.extend(APP_HOSTS.iter().map(|h| format!("*://*{h}*")));
    out.push("*://*monolith*.localhost*".to_string());
    out.push(format!("*{LOCAL_PAGE_DOMAIN}*"));
    out.extend(policy.app_ports.iter().map(|p| format!("*:{p}/*")));
    // Credentials in an address.
    out.push("*://*@*".to_string());
    out
}

/// Chromium's `--host-resolver-rules` value for an identity's environment (the first rule that
/// matches `host` or `host:port` counts): nothing resolves for local pages, for one with web
/// access only its named hosts (`web`) on the encrypted port; for the others, not the vendor
/// hosts, the app's hosts and the app's ports.
pub fn resolver_rules(policy: &UrlPolicy, identity: &Identity, web: &[String]) -> String {
    const NO: &str = "~NOTFOUND";
    if identity.is_local() {
        let named =
            web.iter().filter(|h| matches!(identity, Identity::LocalWeb(_)) && policy.allows_local_web(h).is_ok());
        let mut rules: Vec<String> = named.map(|h| format!("MAP {h}:443 {h}:443")).collect();
        rules.push(format!("MAP * {NO}"));
        return rules.join(", ");
    }
    let mut rules = Vec::new();
    for host in VENDOR_HOSTS.iter().chain(APP_HOSTS) {
        for pattern in [(*host).to_string(), format!("*.{host}"), format!("{host}."), format!("*.{host}.")] {
            rules.push(format!("MAP {pattern} {NO}"));
        }
    }
    for pattern in ["monolith.localhost", "*.monolith.localhost", "monolith-*.localhost", "*.monolith-*.localhost"] {
        rules.push(format!("MAP {pattern} {NO}"));
    }
    rules.push(format!("MAP *.{LOCAL_PAGE_DOMAIN} {NO}"));
    rules.extend(policy.app_ports.iter().map(|p| format!("MAP *:{p} {NO}")));
    rules.join(", ")
}

/// [`filter_patterns`]'s `*` matching, as WebView2 documents it (tests and other engines).
pub fn matches(pattern: &str, uri: &str) -> bool {
    let mut parts = pattern.split('*');
    let Some(first) = parts.next() else { return false };
    let Some(mut rest) = uri.strip_prefix(first) else { return false };
    let parts: Vec<&str> = parts.collect();
    let Some((last, middle)) = parts.split_last() else { return rest.is_empty() };
    for part in middle {
        match rest.find(part) {
            Some(at) => rest = &rest[at + part.len()..],
            None => return false,
        }
    }
    rest.ends_with(last)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::collections::BTreeSet;

    use monolith_core::BrowserProfileId;

    use super::*;
    use crate::policy::{RequestKind, TabScope};

    fn policy() -> UrlPolicy {
        UrlPolicy { app_ports: BTreeSet::from([1420, 50123]), ..UrlPolicy::default() }
    }

    fn asked(policy: &UrlPolicy, uri: &str) -> bool {
        filter_patterns(policy, FilterScope::Web).iter().any(|p| matches(p, uri))
    }

    /// Every web address the policy refuses as a resource is one the filter asks about.
    #[test]
    fn the_filter_asks_about_everything_the_policy_refuses() {
        let p = policy();
        for uri in [
            "https://claude.ai/",
            "https://claude.ai./",
            "https://console.anthropic.com/x?y",
            "https://cdn.oaistatic.com/a.js",
            "https://chatgpt.com/",
            "http://tauri.localhost/",
            "http://tauri.localhost:8080/x",
            "http://a.ipc.localhost/app_info",
            "http://asset.localhost./x",
            "http://monolith-fs.localhost/r/x",
            "http://monolith-view.localhost/",
            "http://monolith-other.localhost/",
            "http://monolith.localhost/",
            "https://0123.monolith.test/",
            "http://127.0.0.1:1420/",
            "http://localhost:50123/hooks/Stop",
            "http://[::1]:1420/@vite/client",
            "http://rebind.example:50123/x",
            "http://user:pw@localhost:3000/",
            "https://user@example.com/",
        ] {
            assert!(p.check(uri, RequestKind::Resource, TabScope::Web).is_err(), "{uri}: the policy refuses it");
            assert!(asked(&p, uri), "{uri}: the filter asks");
        }
    }

    #[test]
    fn ordinary_requests_are_not_asked_about() {
        let p = policy();
        for uri in [
            "http://localhost:3000/",
            "http://127.0.0.1:5173/src/main.ts",
            "https://example.com/a/b.js",
            "https://fonts.example/css2?family=x",
            "http://mysite.localhost/x",
        ] {
            assert!(!asked(&p, uri), "{uri}");
        }
        // Local pages: everything.
        assert_eq!(filter_patterns(&p, FilterScope::Local), ["*"]);
        assert!(matches("*", "wss://anything/"));
    }

    #[test]
    fn resolver_rules_cover_hosts_subdomains_and_ports() {
        let rules =
            resolver_rules(&policy(), &Identity::Profile(BrowserProfileId::new("ab12cd34")), &["x.example".into()]);
        for rule in [
            "MAP claude.ai ~NOTFOUND",
            "MAP *.claude.ai ~NOTFOUND",
            "MAP *.claude.ai. ~NOTFOUND",
            "MAP *.openai.com ~NOTFOUND",
            "MAP tauri.localhost ~NOTFOUND",
            "MAP *.ipc.localhost ~NOTFOUND",
            "MAP monolith-*.localhost ~NOTFOUND",
            "MAP *.monolith.test ~NOTFOUND",
            "MAP *:1420 ~NOTFOUND",
            "MAP *:50123 ~NOTFOUND",
        ] {
            assert!(rules.split(", ").any(|r| r == rule), "{rule}");
        }
        // One switch value: no quotes, no new switch, no way to name a replacement host.
        assert!(!rules.contains('"') && !rules.contains("--"));
        assert!(rules.split(", ").all(|r| r.starts_with("MAP ") && r.ends_with(" ~NOTFOUND")));
        assert_eq!(resolver_rules(&policy(), &Identity::LocalPages, &["x.example".into()]), "MAP * ~NOTFOUND");
        // With web access: the named hosts on the encrypted port, in front of "nothing".
        let web: Vec<String> =
            ["cdn.example", "claude.ai", "localhost", "127.0.0.1", "a b.example", "x.example, MAP * 127.0.0.1"]
                .map(String::from)
                .to_vec();
        assert_eq!(
            resolver_rules(&policy(), &Identity::LocalWeb(1), &web),
            "MAP cdn.example:443 cdn.example:443, MAP * ~NOTFOUND"
        );
    }

    #[test]
    fn patterns_match_like_globs() {
        assert!(matches("*claude.ai*", "https://claude.ai/x"));
        assert!(matches("*:1420/*", "http://h:1420/x"));
        assert!(!matches("*:1420/*", "http://h:14200/x"));
        assert!(matches("a*b", "ab") && matches("a*b", "axxb") && !matches("a*b", "axx"));
        assert!(matches("plain", "plain") && !matches("plain", "plainer"));
    }
}
