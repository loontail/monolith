//! Log redaction (brief 9.5): tokens, keys and URL query strings never reach a log line.
//! The tracing layer in the shell runs every formatted message through `redact`.

use std::borrow::Cow;

/// What [`redact`] puts in a secret's place.
pub const MASK: &str = "[redacted]";

/// The shortest value of a `code=` or `state=` that is masked: an exit code or a chat's state
/// is shorter, what an authorization page answers is longer.
const MIN_OAUTH_VALUE: usize = 16;
/// The shortest key after `sk-` or `sess-` that is masked (with a digit in it, or twice as
/// long without one), so words with dashes stay.
const MIN_KEY: usize = 20;

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~' | '+' | '/' | '=')
}

fn is_key_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_')
}

/// Masks, in any text: `Bearer <token>`, `sk-…` and `sess-…` keys, JSON Web Tokens, the values
/// of `token=` (so `access_token=`, `refresh_token=`, `id_token=` and `MONOLITH_BRIDGE_TOKEN=`
/// too) and of a JSON `…token` key, long `code=` and `state=` values, and the query string of
/// http(s) URLs.
pub fn redact(input: &str) -> Cow<'_, str> {
    if !needs_redaction(input) {
        return Cow::Borrowed(input);
    }
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    let mut prev: Option<char> = None;
    while !rest.is_empty() {
        if let Some((shown, hidden)) = secret_at(rest, prev) {
            out.push_str(&rest[..shown]);
            if hidden > 0 {
                out.push_str(MASK);
            }
            let end = shown + hidden;
            prev = rest[..end].chars().next_back();
            rest = &rest[end..];
            continue;
        }
        let ch = rest.chars().next().unwrap_or(' ');
        out.push(ch);
        prev = Some(ch);
        rest = &rest[ch.len_utf8()..];
    }
    Cow::Owned(out)
}

fn needs_redaction(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    ["bearer ", "sk-", "sess-", "token", "code=", "state=", "eyj"].iter().any(|n| lower.contains(n))
        || (s.contains("://") && s.contains('?'))
}

/// What `rest` starts with, when it is something to mask or to pass whole: how many bytes are
/// shown and how many after them are masked. `prev` is the character before it.
fn secret_at(rest: &str, prev: Option<char>) -> Option<(usize, usize)> {
    let run = |from: usize, ok: fn(char) -> bool| rest[from..].find(|c: char| !ok(c)).unwrap_or(rest.len() - from);
    // Inside a word nothing starts: `task-1` holds no `sk-` key.
    let word_start = !prev.is_some_and(|c| c.is_alphanumeric() || matches!(c, '-' | '_'));
    if let Some(len) = starts_with_ci(rest, "bearer ") {
        return Some((len, run(len, is_token_char)));
    }
    if rest.starts_with("sk-ant-") {
        // The mask shows even for a bare prefix.
        return Some(("sk-ant-".len(), run("sk-ant-".len(), is_token_char)));
    }
    if word_start {
        for prefix in ["sk-", "sess-"] {
            if rest.starts_with(prefix) {
                let len = run(prefix.len(), is_key_char);
                let key = &rest[prefix.len()..prefix.len() + len];
                let long = len >= MIN_KEY && (key.bytes().any(|b| b.is_ascii_digit()) || len >= 2 * MIN_KEY);
                if long {
                    return Some((prefix.len(), len));
                }
            }
        }
        if rest.starts_with("eyJ") && is_jwt(rest) {
            return Some(("eyJ".len(), run("eyJ".len(), |c| is_key_char(c) || c == '.')));
        }
        for prefix in ["code=", "state="] {
            if let Some(len) = starts_with_ci(rest, prefix) {
                let value = run(len, |c| is_token_char(c) || c == '%');
                if value >= MIN_OAUTH_VALUE {
                    return Some((len, value));
                }
            }
        }
    }
    if let Some(len) = starts_with_ci(rest, "token=") {
        return Some((len, run(len, is_token_char)));
    }
    if let Some(len) = starts_with_ci(rest, "token")
        && let Some((value, end)) = json_string(&rest[len..])
    {
        let shown = rest.len() - value.len();
        return Some((shown, value.find(end).unwrap_or(value.len())));
    }
    if rest.starts_with("http://") || rest.starts_with("https://") {
        let end = rest.find(|c: char| c.is_whitespace() || c == '"' || c == '\'' || c == '>').unwrap_or(rest.len());
        return Some(match rest[..end].find('?') {
            Some(q) => (q + 1, end - q - 1),
            None => (end, 0),
        });
    }
    None
}

/// After a JSON key's name: its string value from the first character on, and the character
/// that ends it. The quotes may be escaped (JSON inside a string).
fn json_string(tail: &str) -> Option<(&str, char)> {
    fn quote(t: &str) -> Option<&str> {
        t.strip_prefix('\\').unwrap_or(t).strip_prefix('"')
    }
    let value = quote(tail)?.trim_start().strip_prefix(':')?.trim_start();
    let end = if value.starts_with('\\') { '\\' } else { '"' };
    Some((quote(value)?, end))
}

/// `eyJ…` followed by a second dotted part: a JSON Web Token.
fn is_jwt(text: &str) -> bool {
    let mut parts = text.split('.');
    let part = |p: Option<&str>| p.map_or(0, |p| p.find(|c: char| !is_key_char(c)).unwrap_or(p.len()));
    part(parts.next()) >= 10 && part(parts.next()) >= 4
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
        assert_eq!(redact("see https://h/p and http://h"), "see https://h/p and http://h");
    }

    /// Bug 9.2: keys, JSON Web Tokens and authorization codes of every vendor. The samples are
    /// put together here, so no scanner takes them for real ones.
    #[test]
    fn masks_keys_tokens_and_codes() {
        let key = format!("proj{}", "-a1b2c3".repeat(5));
        assert_eq!(redact(&format!("KEY=sk-{key}, next")), "KEY=sk-[redacted], next");
        assert_eq!(redact(&format!("(sess-{key})")), "(sess-[redacted])");
        let token = ["eyJhbGciOiJub25lIn0", "eyJzdWIiOiJ1In0", "c2lnbmF0dXJl"].join(".");
        assert_eq!(redact(&format!("id {token}, next")), "id eyJ[redacted], next");
        let code = "ab1".repeat(8);
        assert_eq!(redact(&format!("code=ac_{code}&state={code}")), "code=[redacted]&state=[redacted]");
        assert_eq!(
            redact("access_token=abc refresh_token=d id_token=e"),
            "access_token=[redacted] refresh_token=[redacted] id_token=[redacted]"
        );
        assert_eq!(
            redact(r#"{"access_token": "rt_1.x/y", "refresh_token":"z", "n": 1}"#),
            r#"{"access_token": "[redacted]", "refresh_token":"[redacted]", "n": 1}"#
        );
        assert_eq!(redact(r#"{"token":"unclosed"#), r#"{"token":"[redacted]"#);
        assert_eq!(
            redact(r#""{\"access_token\": \"rt_1.x/y\", \"n\": 1}""#),
            r#""{\"access_token\": \"[redacted]\", \"n\": 1}""#,
            "JSON inside a string"
        );
    }

    #[test]
    fn ordinary_words_stay() {
        for text in [
            "task-20260101-abcdef0123456789",
            "risk-free disk-usage-of-the-whole-drive-2",
            "sk-learn",
            "a sk-learn-based-classifier-model",
            "exit code=1 state=working",
            "error_code=not-a-secret-value-0123456789",
            "the session state= something",
            "eyJust a word",
            "tokens: 12, token count 3",
            "Token\" quoted",
            "https://example.com/path",
        ] {
            assert_eq!(redact(text), text);
        }
    }
}
