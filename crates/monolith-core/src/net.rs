//! Hosts no request of Monolith ever reaches (hard constraint 12), for every client the app has: the
//! language-server manager, the MCP registries and the Git hosts' interfaces.

/// The domains of the AI vendors: a host is one of them or below one.
const BANNED: &[&str] = &[
    "anthropic.com",
    "claude.ai",
    "claude.com",
    "claudeusercontent.com",
    "openai.com",
    "chatgpt.com",
    "oaistatic.com",
    "oaiusercontent.com",
];

/// No request goes to `host` (with or without a port, in any case), whatever a catalog, a
/// setting or a user says.
pub fn banned_host(host: &str) -> bool {
    let host = host.split(':').next().unwrap_or(host).trim_end_matches('.').to_ascii_lowercase();
    BANNED.iter().any(|b| host == *b || host.ends_with(&format!(".{b}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_vendors_and_everything_below_them_are_banned() {
        for host in
            ["api.anthropic.com", "Claude.AI", "claude.ai.", "x.claude.com:443", "chatgpt.com", "a.b.openai.com"]
        {
            assert!(banned_host(host), "{host}");
        }
        for host in ["github.com", "notanthropic.com", "claude.ai.example.com", "openai.com.example", ""] {
            assert!(!banned_host(host), "{host}");
        }
    }
}
