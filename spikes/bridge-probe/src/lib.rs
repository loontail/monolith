//! Shared pieces of the S2 bridge spike (docs/brief.md §10.2 "S2 Bridge").
//!
//! The library holds only what both binaries need: the environment variable names of
//! the bridge (brief §9.3, Appendix B.3) and a tiny std-only HTTP/1.1 client. The relay
//! binary links nothing else, so it stays small and starts fast (it runs as an exec-form
//! `SessionStart` hook and as the statusline command).

pub mod http1;

/// Per-run bearer token for hooks, relay and mod traffic. Lives only in the child
/// environment (brief §9.3): never in URLs, command lines, generated files or logs.
pub const ENV_BRIDGE_TOKEN: &str = "MONOLITH_BRIDGE_TOKEN";
/// Port of the loopback server (not secret).
pub const ENV_BRIDGE_PORT: &str = "MONOLITH_BRIDGE_PORT";

/// Tokens are 256-bit values written as 64 lowercase hex characters (B2 OTEL-18: an
/// alphabet that needs no escaping inside `OTEL_EXPORTER_OTLP_HEADERS`).
pub const TOKEN_HEX_LEN: usize = 64;

/// True when `s` looks like a bridge token (64 lowercase hex characters).
pub fn is_token_shaped(s: &str) -> bool {
    s.len() == TOKEN_HEX_LEN
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// True for names the server and the relay accept as a path segment: ASCII letters
/// only, 1 to 64 characters (hook event names such as `SessionStart`, and `statusline`).
pub fn is_event_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphabetic())
}
