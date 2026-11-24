//! Log redaction (brief 9.5): tokens, keys and URL query strings never reach a log line.
//! The tracing layer in the shell runs every formatted message through `redact`.

use std::borrow::Cow;

const MASK: &str = "[redacted]";

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~' | '+' | '/' | '=')
}

/// Masks `Bearer <token>`, `sk-ant-...` keys, `MONOLITH_BRIDGE_TOKEN=...` assignments and
/// the query string of http(s) URLs.
pub fn redact(input: &str) -> Cow<'_, str> {
    if !needs_redaction(input) {
        return Cow::Borrowed(input);
    }
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while !rest.is_empty() {
        if let Some(len) = starts_with_ci(rest, "bearer ") {
            out.push_str(&rest[..len]);
            rest = &rest[len..];
            let token_len = rest.find(|c: char| !is_token_char(c)).unwrap_or(rest.len());
            if token_len > 0 {
                out.push_str(MASK);
                rest = &rest[token_len..];
            }
            continue;
        }
        if rest.starts_with("sk-ant-") {
            let len = rest.find(|c: char| !is_token_char(c)).unwrap_or(rest.len());
            out.push_str("sk-ant-");
            out.push_str(MASK);
            rest = &rest[len..];
            continue;
        }
        if let Some(len) = starts_with_ci(rest, "token=") {
            out.push_str(&rest[..len]);
            rest = &rest[len..];
            let token_len = rest.find(|c: char| !is_token_char(c)).unwrap_or(rest.len());
            if token_len > 0 {
                out.push_str(MASK);
                rest = &rest[token_len..];
            }
            continue;
        }
        if rest.starts_with("http://") || rest.starts_with("https://") {
            let end = rest.find(|c: char| c.is_whitespace() || c == '"' || c == '\'' || c == '>').unwrap_or(rest.len());
            let url = &rest[..end];
            match url.find('?') {
                Some(q) => {
                    out.push_str(&url[..q]);
                    out.push('?');
                    out.push_str(MASK);
                }
                None => out.push_str(url),
            }
            rest = &rest[end..];
            continue;
        }
        let ch = rest.chars().next().unwrap_or(' ');
        out.push(ch);
        rest = &rest[ch.len_utf8()..];
    }
    Cow::Owned(out)
}

fn needs_redaction(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    lower.contains("bearer ")
        || s.contains("sk-ant-")
        || lower.contains("token=")
        || (s.contains("://") && s.contains('?'))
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
        assert_eq!(redact("plain text"), "plain text");
        assert!(matches!(redact("plain text"), Cow::Borrowed(_)));
        assert_eq!(redact("ünïcode bearer x"), "ünïcode bearer [redacted]");
    }
}
