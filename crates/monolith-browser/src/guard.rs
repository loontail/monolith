//! The request guard: the parts an engine arms for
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
//!
//! WebKit has neither a filter that sees every request nor resolver rules. Its engine arms
//! [`content_rules`] instead: compiled block rules that WebKit matches against every load of a
//! tab before it leaves (documents, frames, subresources, fetches, sockets, pings, each hop of a
//! redirect), next to its own navigation policy for pages and frames.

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

/// What a tab's [`content_rules`] let through.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RuleScope<'a> {
    /// An ordinary tab: everything but what the policy refuses on every host.
    Web,
    /// One local page, served by the engine itself at `scheme://host/`, and the web hosts the
    /// user named for it (each over `https` and `wss` on the default port).
    Local { scheme: &'a str, host: &'a str, web: &'a [String] },
}

/// The start of an address with an authority: `scheme://`.
const AUTHORITY: &str = "^[^:/]+://";

/// A host or any of its subdomains (with or without the trailing dot), after an optional user
/// name, up to the port or the path. An address WebKit loads is in the WHATWG form: host in
/// lowercase ASCII, percent-decoded, and a path that begins with `/`.
fn host_and_below(host_pattern: &str) -> String {
    format!(r"{AUTHORITY}([^/]*@)?([^/]*\.)?{host_pattern}\.?[:/]")
}

/// A name as a pattern that matches it and nothing else.
fn literal(name: &str) -> String {
    let mut out = String::with_capacity(name.len() * 2);
    for c in name.chars() {
        if !c.is_ascii_alphanumeric() && c != '-' && c != '_' {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// The patterns of the addresses the policy refuses for every tab and on every host: vendor
/// hosts, the app's own hosts and ports, user names and passwords, files. `local_domain`: also
/// the local pages' domain (an ordinary tab; a local page's own host is in it).
fn refused_everywhere(policy: &UrlPolicy, local_domain: bool) -> Vec<String> {
    let mut out: Vec<String> = VENDOR_HOSTS.iter().chain(APP_HOSTS).map(|h| host_and_below(&literal(h))).collect();
    // `monolith.localhost` and every `monolith-*.localhost`.
    out.push(host_and_below(r"monolith(-[^/.:]*)?\.localhost"));
    if local_domain {
        out.push(host_and_below(&literal(LOCAL_PAGE_DOMAIN)));
    }
    for port in &policy.app_ports {
        out.push(format!("{AUTHORITY}[^/]*:{port}/"));
        // A scheme's own port is not written in the address.
        let schemes: &[&str] = match port {
            80 => &["http", "ws"],
            443 => &["https", "wss"],
            _ => &[],
        };
        for scheme in schemes {
            out.push(format!(r"^{scheme}://([^/]*@)?[^/:@\[]*/"));
            out.push(format!(r"^{scheme}://([^/]*@)?\[[^/\]]*\]/"));
        }
    }
    out.push(format!("{AUTHORITY}[^/]*@"));
    out.push("^file:".to_string());
    out
}

/// WebKit's content rules (the JSON of a `WKContentRuleList`) for a tab, in the subset of
/// regular expressions WebKit compiles (no alternation, no counted repetition).
///
/// - [`RuleScope::Web`]: what [`UrlPolicy`] refuses on every host and for every kind of load.
///   What depends on where a load comes from (a page or a frame, the managed policy) is the
///   navigation policy's, which asks [`UrlPolicy::check`].
/// - [`RuleScope::Local`]: everything is refused but the page's own host, `data:` and its own
///   `blob:` addresses, and the named web hosts; then the vendor hosts, the app's hosts and ports
///   and user names again, so that no name for a web host lets them through.
pub fn content_rules(policy: &UrlPolicy, scope: RuleScope<'_>) -> String {
    let block =
        |filter: String| serde_json::json!({ "trigger": { "url-filter": filter }, "action": { "type": "block" } });
    let allow = |filter: String| serde_json::json!({ "trigger": { "url-filter": filter }, "action": { "type": "ignore-previous-rules" } });
    let mut rules = Vec::new();
    let local_domain = match scope {
        RuleScope::Web => true,
        RuleScope::Local { scheme, host, web } => {
            rules.push(block(".*".to_string()));
            let own = format!("{}://{}/", literal(scheme), literal(host));
            rules.push(allow(format!("^{own}")));
            rules.push(allow(format!("^blob:{own}")));
            rules.push(allow("^data:".to_string()));
            for host in web.iter().filter(|h| policy.allows_local_web(h).is_ok()) {
                rules.push(allow(format!("^https://{}/", literal(host))));
                rules.push(allow(format!("^wss://{}/", literal(host))));
            }
            false
        }
    };
    rules.extend(refused_everywhere(policy, local_domain).into_iter().map(block));
    serde_json::Value::Array(rules).to_string()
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

    /// Whether WebKit blocks `uri` under `rules`: the last `block` that matches counts unless an
    /// `ignore-previous-rules` that matches comes after it. Addresses are taken in the WHATWG form
    /// WebKit matches against.
    fn blocked(rules: &str, uri: &str) -> bool {
        let uri = url::Url::parse(uri).map(|u| u.to_string()).unwrap_or_else(|_| uri.to_string());
        let rules: serde_json::Value = serde_json::from_str(rules).unwrap();
        let mut blocked = false;
        for rule in rules.as_array().unwrap() {
            let filter = rule["trigger"]["url-filter"].as_str().unwrap();
            // WebKit matches without regard to case unless a rule asks for it.
            let re = regex::RegexBuilder::new(filter).case_insensitive(true).build().unwrap();
            if re.is_match(&uri) {
                match rule["action"]["type"].as_str().unwrap() {
                    "block" => blocked = true,
                    "ignore-previous-rules" => blocked = false,
                    other => panic!("{other}"),
                }
            }
        }
        blocked
    }

    #[test]
    fn content_rules_use_only_what_webkit_compiles() {
        let web = ["cdn.example".to_string()];
        for scope in
            [RuleScope::Web, RuleScope::Local { scheme: "monolith-local", host: "0a1b.monolith.test", web: &web }]
        {
            let rules: serde_json::Value = serde_json::from_str(&content_rules(&policy(), scope)).unwrap();
            for rule in rules.as_array().unwrap() {
                let filter = rule["trigger"]["url-filter"].as_str().unwrap();
                // No alternation, no counted repetition, no class shorthand, no lookaround.
                assert!(!filter.contains('|') && !filter.contains('{') && !filter.contains("(?"), "{filter}");
                assert!(!filter.contains("\\d") && !filter.contains("\\w") && !filter.contains("\\s"), "{filter}");
                // Anchored, or the one rule that takes everything.
                assert!(filter.starts_with('^') || filter == ".*", "{filter}");
                assert_eq!(rule.as_object().unwrap().len(), 2);
            }
        }
    }

    /// Every web address the policy refuses on every host is blocked for every kind of load.
    #[test]
    fn content_rules_block_what_the_policy_refuses_everywhere() {
        let p = policy();
        let rules = content_rules(&p, RuleScope::Web);
        for uri in [
            "https://claude.ai/",
            "https://claude.ai./",
            "https://CLAUDE.AI/x",
            "https://%63laude.ai/",
            "https://\u{ff43}\u{ff4c}\u{ff41}\u{ff55}\u{ff44}\u{ff45}.ai/",
            "https://console.anthropic.com/x?y",
            "https://cdn.oaistatic.com/a.js",
            "https://chatgpt.com/",
            "wss://chatgpt.com/socket",
            "http://claude.ai:80/",
            "https://platform.openai.com:8443/",
            "https://user@claude.ai/",
            "http://tauri.localhost/",
            "http://tauri.localhost:8080/x",
            "http://a.ipc.localhost/app_info",
            "http://asset.localhost./x",
            "http://monolith-fs.localhost/r/x",
            "http://monolith-view.localhost/",
            "http://monolith-other.localhost/",
            "http://x.monolith-.localhost/",
            "http://monolith.localhost/",
            "https://0123.monolith.test/",
            "https://monolith.test/",
            "http://127.0.0.1:1420/",
            "http://localhost:50123/hooks/Stop",
            "ws://localhost:50123/x",
            "http://[::1]:1420/@vite/client",
            "http://rebind.example:50123/x",
            "http://user:pw@localhost:3000/",
            "https://user@example.com/",
            "file:///etc/passwd",
        ] {
            assert!(p.check(uri, RequestKind::Resource, TabScope::Web).is_err(), "{uri}: the policy refuses it");
            assert!(blocked(&rules, uri), "{uri}: blocked");
        }
    }

    #[test]
    fn content_rules_let_ordinary_addresses_through() {
        let rules = content_rules(&policy(), RuleScope::Web);
        for uri in [
            "http://localhost:3000/",
            "http://127.0.0.1:5173/src/main.ts",
            "http://127.0.0.1:14200/",
            "http://localhost:142/",
            "https://example.com/a/b.js",
            "https://example.com/claude.ai/",
            "https://example.com/?next=https://claude.ai/",
            "https://example.com/#claude.ai/",
            "https://notclaude.ai/",
            "https://claude.ai.example.com/",
            "https://claude.aix/",
            "https://xmonolith.localhost/",
            "http://mysite.localhost/x",
            "https://monolith.testing.example/",
            "https://example.com/a@b",
            "https://[2001:db8::1]/",
            "http://example.com:1421/",
            "data:text/plain,x",
            "blob:https://example.com/0a1b",
            "about:blank",
        ] {
            assert!(!blocked(&rules, uri), "{uri}");
        }
    }

    #[test]
    fn a_scheme_own_port_of_the_app_is_blocked_without_being_written() {
        let p = UrlPolicy { app_ports: BTreeSet::from([80, 443]), ..UrlPolicy::default() };
        let rules = content_rules(&p, RuleScope::Web);
        for uri in
            ["http://localhost/", "http://[::1]/x", "ws://127.0.0.1/", "https://example.com/", "wss://x.example/"]
        {
            assert!(p.check(uri, RequestKind::Resource, TabScope::Web).is_err(), "{uri}");
            assert!(blocked(&rules, uri), "{uri}");
        }
        assert!(!blocked(&rules, "http://localhost:8080/") && !blocked(&rules, "https://example.com:8443/"));
    }

    #[test]
    fn a_local_page_loads_its_own_host_and_the_named_web_hosts_only() {
        let p = policy();
        let web: Vec<String> = ["cdn.example", "claude.ai", "localhost"].map(String::from).to_vec();
        let host = "0a1b2c.monolith.test";
        let rules = content_rules(&p, RuleScope::Local { scheme: "monolith-local", host, web: &web });
        for uri in [
            "monolith-local://0a1b2c.monolith.test/index.html",
            "monolith-local://0a1b2c.monolith.test/a/b.js?x",
            "blob:monolith-local://0a1b2c.monolith.test/1234",
            "data:image/png;base64,AA",
            "https://cdn.example/lib.js",
            "wss://cdn.example/live",
        ] {
            assert!(!blocked(&rules, uri), "{uri}");
        }
        for uri in [
            "monolith-local://other.monolith.test/index.html",
            "monolith-local://0a1b2c.monolith.test.evil/x",
            "https://0a1b2c.monolith.test/",
            "http://cdn.example/lib.js",
            "https://cdn.example:8443/lib.js",
            "https://cdn.example.evil.com/lib.js",
            "https://x.cdn.example/lib.js",
            "https://user@cdn.example/lib.js",
            "https://claude.ai/",
            "http://localhost/",
            "http://localhost:1420/",
            "https://example.com/",
            "ws://cdn.example/live",
            "blob:https://example.com/1234",
            "file:///etc/passwd",
        ] {
            assert!(blocked(&rules, uri), "{uri}");
        }
        // Offline: nothing but its own.
        let offline = content_rules(&p, RuleScope::Local { scheme: "monolith-local", host, web: &[] });
        assert!(blocked(&offline, "https://cdn.example/lib.js"));
        assert!(!blocked(&offline, "monolith-local://0a1b2c.monolith.test/"));
    }
}
