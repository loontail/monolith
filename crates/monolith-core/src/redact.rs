//! Log redaction (brief 9.5): tokens, keys, passwords in addresses and URL query strings never
//! reach a log line. The tracing layer in the shell runs every formatted message through
//! `redact`; what git and a Git host's tools print passes through it before it is shown.

use std::borrow::Cow;

const MASK: &str = "[redacted]";

/// What the access tokens of Git hosts start with.
const HOST_TOKENS: &[&str] = &[
    "ghp_",
    "gho_",
    "ghu_",
    "ghs_",
    "ghr_",
    "github_pat_",
    "glpat-",
    "gldt-",
    "glrt-",
    "gloas-",
    "glcbt-",
    "glptt-",
    "ATBB",
    "ATCTT",
    "ATATT",
];
/// What follows them at least, so that a word is not taken for one.
const HOST_TOKEN_REST: usize = 12;
/// The least a `Basic` credential has: shorter words are words.
const BASIC_LEAST: usize = 12;

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~' | '+' | '/' | '=')
}

fn token_len(text: &str) -> usize {
    text.find(|c: char| !is_token_char(c)).unwrap_or(text.len())
}

/// Masks `Bearer <token>`, `Basic <credential>`, `sk-ant-...` keys, the tokens of Git hosts,
/// `MONOLITH_BRIDGE_TOKEN=...` assignments, the user and password of an address
/// (`https://user:secret@host`) and the query string of http(s) URLs.
pub fn redact(input: &str) -> Cow<'_, str> {
    if !needs_redaction(input) {
        return Cow::Borrowed(input);
    }
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while !rest.is_empty() {
        let starts_word = out.chars().next_back().is_none_or(|c| !c.is_ascii_alphanumeric());
        if let Some(len) = starts_with_ci(rest, "bearer ") {
            out.push_str(&rest[..len]);
            rest = &rest[len..];
            let token_len = token_len(rest);
            if token_len > 0 {
                out.push_str(MASK);
                rest = &rest[token_len..];
            }
            continue;
        }
        if starts_word && let Some(len) = starts_with_ci(rest, "basic ") {
            out.push_str(&rest[..len]);
            rest = &rest[len..];
            let credential = &rest[..token_len(rest)];
            if is_basic(credential) {
                out.push_str(MASK);
                rest = &rest[credential.len()..];
            }
            continue;
        }
        if rest.starts_with("sk-ant-") {
            let len = token_len(rest);
            out.push_str("sk-ant-");
            out.push_str(MASK);
            rest = &rest[len..];
            continue;
        }
        if starts_word && let Some(prefix) = HOST_TOKENS.iter().find(|p| rest.starts_with(**p)) {
            let len = rest.find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))).unwrap_or(rest.len());
            if len >= prefix.len() + HOST_TOKEN_REST {
                out.push_str(prefix);
                out.push_str(MASK);
                rest = &rest[len..];
                continue;
            }
        }
        if let Some(len) = starts_with_ci(rest, "token=") {
            out.push_str(&rest[..len]);
            rest = &rest[len..];
            let token_len = token_len(rest);
            if token_len > 0 {
                out.push_str(MASK);
                rest = &rest[token_len..];
            }
            continue;
        }
        if rest.starts_with("://") {
            let end = authority_end(&rest[3..]) + 3;
            let authority = &rest[3..end];
            let http = out.ends_with("http") || out.ends_with("https");
            out.push_str("://");
            match authority.rsplit_once('@') {
                // A lone user is kept where it is none of a secret (`ssh://git@host`).
                Some((user, host)) if http || user.contains(':') => {
                    out.push_str(MASK);
                    out.push('@');
                    out.push_str(host);
                }
                _ => out.push_str(authority),
            }
            rest = &rest[end..];
            if http {
                let end =
                    rest.find(|c: char| c.is_whitespace() || c == '"' || c == '\'' || c == '>').unwrap_or(rest.len());
                let path = &rest[..end];
                match path.find('?') {
                    Some(q) => {
                        out.push_str(&path[..q]);
                        out.push('?');
                        out.push_str(MASK);
                    }
                    None => out.push_str(path),
                }
                rest = &rest[end..];
            }
            continue;
        }
        let ch = rest.chars().next().unwrap_or(' ');
        out.push(ch);
        rest = &rest[ch.len_utf8()..];
    }
    Cow::Owned(out)
}

/// Where the authority of an address ends.
fn authority_end(text: &str) -> usize {
    text.find(|c: char| c.is_whitespace() || matches!(c, '/' | '?' | '#' | '\'' | '"' | '<' | '>' | '\\'))
        .unwrap_or(text.len())
}

/// Base64 of something, not a word.
fn is_basic(text: &str) -> bool {
    text.len() >= BASIC_LEAST
        && text.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=' | '-' | '_'))
        && text.chars().any(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '=')
}

fn needs_redaction(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    lower.contains("bearer ")
        || lower.contains("basic ")
        || s.contains("sk-ant-")
        || lower.contains("token=")
        || (s.contains("://") && s.contains(['?', '@']))
        || HOST_TOKENS.iter().any(|p| s.contains(p))
}

fn starts_with_ci(s: &str, prefix: &str) -> Option<usize> {
    if s.len() >= prefix.len() && s.is_char_boundary(prefix.len()) && s[..prefix.len()].eq_ignore_ascii_case(prefix) {
        Some(prefix.len())
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_secrets_and_queries() {
        assert_eq!(redact("Authorization: Bearer abc.def-123 ok"), "Authorization: Bearer [redacted] ok");
        assert_eq!(redact("key sk-ant-api03-xyz end"), "key sk-ant-[redacted] end");
        assert_eq!(redact("MONOLITH_BRIDGE_TOKEN=deadbeef next"), "MONOLITH_BRIDGE_TOKEN=[redacted] next");
        assert_eq!(redact("GET https://h/p?code=1&state=2 done"), "GET https://h/p?[redacted] done");
        assert_eq!(redact("GET https://h?code=1"), "GET https://h?[redacted]");
        assert_eq!(redact("plain text"), "plain text");
        assert!(matches!(redact("plain text"), Cow::Borrowed(_)));
        assert_eq!(redact("\u{fc}n\u{ef}code bearer x"), "\u{fc}n\u{ef}code bearer [redacted]");
    }

    #[test]
    fn masks_what_git_hosts_and_their_tools_print() {
        assert_eq!(redact("authorization: basic dXNlcjpwYXNzd29yZA=="), "authorization: basic [redacted]");
        assert_eq!(redact("> Authorization: Basic eDpzM2NyZXRzM2Ny\r\n"), "> Authorization: Basic [redacted]\r\n");
        for word in ["the basic checks passed", "Basic authentication required", "visual-basic x"] {
            assert_eq!(redact(word), word);
        }
        for (text, shown) in [
            ("fatal: 'https://me:s3cret@h.example/o/r.git/'", "fatal: 'https://[redacted]@h.example/o/r.git/'"),
            ("https://abc@h/x then http://u:p@h", "https://[redacted]@h/x then http://[redacted]@h"),
            ("ssh://git@host:22/x", "ssh://git@host:22/x"),
            ("ssh://git:pw@host/x", "ssh://[redacted]@host/x"),
            ("https://a@b:c@host/x?y=1", "https://[redacted]@host/x?[redacted]"),
            ("https://host/path@v1", "https://host/path@v1"),
            ("ftp://u:p@h", "ftp://[redacted]@h"),
        ] {
            assert_eq!(redact(text), shown, "{text}");
        }
        for prefix in HOST_TOKENS {
            let token = format!("{prefix}{}", "a1B2c3D4e5F6");
            assert_eq!(redact(&format!("x {token}, y")), format!("x {prefix}[redacted], y"), "{prefix}");
        }
        // Words are words.
        for word in ["ghp_short", "ATBBASH x", "xghp_0123456789abcdef", "glpat-"] {
            assert_eq!(redact(word), word);
        }
    }
}
