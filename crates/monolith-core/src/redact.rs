//! Log redaction (brief 9.5): tokens, keys and URL query strings never reach a log line.
//! The tracing layer in the shell runs every formatted message through `redact`; what git and a
//! Git host's tools print passes through it before it is shown.

use std::borrow::Cow;

/// What [`redact`] puts in a secret's place.
pub const MASK: &str = "[redacted]";

/// What a URL has between its scheme and its address.
const URL: &str = "://";

/// The shortest value of a `code=` or `state=` that is masked: an exit code or a chat's state
/// is shorter, what an authorization page answers is longer.
const MIN_OAUTH_VALUE: usize = 16;
/// The shortest key after `sk-` or `sess-` that is masked (with a digit in it, or twice as
/// long without one), so words with dashes stay.
const MIN_KEY: usize = 20;
/// What the access tokens of Git hosts start with, and how much follows at least, so that a word
/// is not taken for one.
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
const MIN_HOST_TOKEN: usize = 12;
/// The shortest `Basic` credential that is masked: shorter words are words.
const MIN_BASIC: usize = 12;

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~' | '+' | '/' | '=')
}

/// Also what a form escapes.
fn is_form_char(c: char) -> bool {
    is_token_char(c) || c == '%'
}

fn is_key_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_')
}

/// Masks, in any text: `Bearer <token>`, `Basic <credential>`, `sk-…` and `sess-…` keys, the
/// access tokens of Git hosts, JSON Web Tokens, the values
/// of `token=` (so `access_token=`, `refresh_token=`, `id_token=` and `MONOLITH_BRIDGE_TOKEN=`
/// too), of `password=` (git's credential protocol) and of a JSON `…token` key, long `code=` and
/// `state=` values, and the user, query and fragment of URLs. The rest of a URL is text like any
/// other.
pub fn redact(input: &str) -> Cow<'_, str> {
    if !needs_redaction(input) {
        return Cow::Borrowed(input);
    }
    let mut out = String::with_capacity(input.len());
    let mut at = 0;
    // The end of the URL that the scan is in.
    let mut url_end = 0;
    let mut prev: Option<char> = None;
    while let Some(ch) = input[at..].chars().next() {
        let rest = &input[at..];
        let (shown, hidden) = if at < url_end && matches!(ch, '?' | '#') {
            (1, url_end - at - 1)
        } else if rest.starts_with(URL) && prev.is_some_and(is_scheme_char) {
            let address = &rest[URL.len()..];
            let address = &address[..address.find(ends_url).unwrap_or(address.len())];
            url_end = at + URL.len() + address.len();
            (URL.len(), user_len(address))
        } else {
            secret_at(rest, prev).unwrap_or((ch.len_utf8(), 0))
        };
        out.push_str(&rest[..shown]);
        if hidden > 0 {
            out.push_str(MASK);
        }
        at += shown + hidden;
        prev = input[..at].chars().next_back();
    }
    Cow::Owned(out)
}

fn needs_redaction(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    ["bearer ", "basic ", "sk-", "sess-", "token", "password=", "code=", "state=", "eyj"]
        .iter()
        .any(|n| lower.contains(n))
        || HOST_TOKENS.iter().any(|p| s.contains(p))
        || (s.contains(URL) && s.contains(['?', '#', '@']))
}

fn is_scheme_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.')
}

fn ends_url(c: char) -> bool {
    c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '`')
}

/// How long the user (and password) at the start of a URL's address is.
fn user_len(address: &str) -> usize {
    let host = &address[..address.find(['/', '?', '#']).unwrap_or(address.len())];
    host.rfind('@').unwrap_or(0)
}

/// What `rest` starts with, when it is something to mask: how many bytes are shown and how many
/// after them are masked. `prev` is the character before it.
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
        if let Some(len) = starts_with_ci(rest, "basic ") {
            let credential = run(len, is_token_char);
            if is_basic(&rest[len..len + credential]) {
                return Some((len, credential));
            }
        }
        if let Some(prefix) = HOST_TOKENS.iter().find(|p| rest.starts_with(**p)) {
            let len = run(prefix.len(), is_key_char);
            if len >= MIN_HOST_TOKEN {
                return Some((prefix.len(), len));
            }
        }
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
                let value = run(len, is_form_char);
                if value >= MIN_OAUTH_VALUE {
                    return Some((len, value));
                }
            }
        }
    }
    if let Some(len) = starts_with_ci(rest, "password=") {
        let quoted_value = quoted(&rest[len..]).map(|(start, n)| (len + start, n));
        // One pair of a list (`Server=db;Password=…;Timeout=3`, `…&password=…&page=2`) ends where
        // the list's separator comes again; the credential protocol's line ends at its end.
        let value = match prev {
            Some(';') => run(len, |c| !c.is_whitespace() && c != ';'),
            Some('&') => run(len, |c| !c.is_whitespace() && c != '&'),
            _ => run(len, |c| !c.is_whitespace()),
        };
        return Some(quoted_value.unwrap_or((len, value)));
    }
    let name = starts_with_ci(rest, "token")?;
    if let Some(value) = rest[name..].strip_prefix('=') {
        let from = name + 1;
        return Some(quoted(value).map_or_else(|| (from, run(from, is_form_char)), |(start, len)| (from + start, len)));
    }
    // A JSON key: its closing quote, a colon, the string.
    let (_, _, after) = quote(&rest[name..])?;
    let value = after.trim_start().strip_prefix(':')?.trim_start();
    let (start, len) = quoted(value)?;
    Some((rest.len() - value.len() + start, len))
}

/// The quote that `text` starts with: how many backslashes escape it (JSON inside strings), which
/// one it is, and what follows it.
fn quote(text: &str) -> Option<(usize, char, &str)> {
    let at = text.trim_start_matches('\\');
    let mark = at.chars().next().filter(|c| matches!(c, '"' | '\''))?;
    Some((text.len() - at.len(), mark, &at[1..]))
}

/// The string in quotes that `text` starts with: where it begins, and how long it is (all the
/// rest when nothing ends it). A quote that is escaped once more belongs to the string.
pub fn quoted(text: &str) -> Option<(usize, usize)> {
    let (depth, mark, string) = quote(text)?;
    let mut escapes = 0;
    for (at, c) in string.char_indices() {
        if c == '\\' {
            escapes += 1;
        } else if c == mark && (escapes < depth || (escapes - depth) % (2 * (depth + 1)) == 0) {
            // With fewer backslashes, the string around this one ends here.
            return Some((depth + 1, at - escapes.min(depth)));
        } else {
            escapes = 0;
        }
    }
    Some((depth + 1, string.len()))
}

/// `eyJ…` followed by a second dotted part: a JSON Web Token.
fn is_jwt(text: &str) -> bool {
    let mut parts = text.split('.');
    let part = |p: Option<&str>| p.map_or(0, |p| p.find(|c: char| !is_key_char(c)).unwrap_or(p.len()));
    part(parts.next()) >= 10 && part(parts.next()) >= 4
}

/// Base64 of something, not a word.
fn is_basic(text: &str) -> bool {
    text.len() >= MIN_BASIC
        && !text.contains(['.', '~'])
        && text.chars().any(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '=')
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

    /// Bug 9.2: a URL is text like any other, and its query, fragment and user are masked whole.
    #[test]
    fn masks_secrets_in_every_part_of_a_url() {
        let token = "abcdefghijklmnopqrstuvwxyz012345";
        let jwt = ["eyJhbGciOiJub25lIn0", "eyJzdWIiOiJ1In0", "c2lnbmF0dXJl"].join(".");
        let key = format!("sk-proj{}", "-a1b2c3".repeat(5));
        for (text, shown) in [
            (format!("https://h/cb#access_token={token}&state={token}"), "https://h/cb#[redacted]".to_string()),
            ("http://127.0.0.1:5555/#id_token=x.y.z next".into(), "http://127.0.0.1:5555/#[redacted] next".into()),
            (format!("https://h/cb?code=1#{token}"), "https://h/cb?[redacted]".into()),
            (format!("https://h/p/{jwt}"), "https://h/p/eyJ[redacted]".into()),
            (format!("https://h/p/{jwt}?q=1"), "https://h/p/eyJ[redacted]?[redacted]".into()),
            (format!("https://h/p/{key}/x"), "https://h/p/sk-[redacted]/x".into()),
            (format!("https://h/token={token}"), "https://h/token=[redacted]".into()),
            (format!("https://user:{key}@h/p"), "https://[redacted]@h/p".into()),
            ("https://user:pass@word@h:8080/p".into(), "https://[redacted]@h:8080/p".into()),
            ("git clone https://x@h/a.git".into(), "git clone https://[redacted]@h/a.git".into()),
            ("wss://h/s?ticket=1".into(), "wss://h/s?[redacted]".into()),
            ("<https://h/p?a=1> `https://h/p#b`".into(), "<https://h/p?[redacted]> `https://h/p#[redacted]`".into()),
            ("https://h/https://u:p@g/x?y".into(), "https://h/https://[redacted]@g/x?[redacted]".into()),
        ] {
            assert_eq!(redact(&text), shown, "{text}");
        }
    }

    #[test]
    fn masks_what_git_hosts_and_their_tools_print() {
        assert_eq!(redact("authorization: basic dXNlcjpwYXNzd29yZA=="), "authorization: basic [redacted]");
        assert_eq!(redact("> Authorization: Basic eDpzM2NyZXRzM2Ny\r\n"), "> Authorization: Basic [redacted]\r\n");
        for (text, shown) in [
            ("fatal: 'https://me:s3cret@h.example/o/r.git/'", "fatal: 'https://[redacted]@h.example/o/r.git/'"),
            ("https://abc@h/x then http://u:p@h", "https://[redacted]@h/x then http://[redacted]@h"),
            ("ssh://git:pw@host/x", "ssh://[redacted]@host/x"),
        ] {
            assert_eq!(redact(text), shown, "{text}");
        }
        for prefix in HOST_TOKENS {
            let token = format!("{prefix}{}", "a1B2c3D4e5F6");
            assert_eq!(redact(&format!("x {token}, y")), format!("x {prefix}[redacted], y"), "{prefix}");
        }
    }

    #[test]
    fn a_password_of_the_credential_protocol_is_masked() {
        assert_eq!(
            redact(
                "username=sam
password=s3cr#t!
"
            ),
            "username=sam
password=[redacted]
"
        );
        assert_eq!(redact("password=p@ss/w0rd&x next"), "password=[redacted] next");
        assert_eq!(redact(r#"password="a b" next"#), r#"password="[redacted]" next"#);
        assert_eq!(redact("the password is wrong"), "the password is wrong");
        // A pair of a connection string or a form keeps the pairs after it.
        assert_eq!(redact("Server=db;Password=a&b;Timeout=3"), "Server=db;Password=[redacted];Timeout=3");
        assert_eq!(redact("user=sam&password=a;b&page=2"), "user=sam&password=[redacted]&page=2");
    }

    #[test]
    fn a_quoted_token_is_masked_to_its_own_closing_quote() {
        for (text, shown) in [
            (r#"{"token":"a\"b-secret-tail"}"#, r#"{"token":"[redacted]"}"#),
            (r#"{"token":"ends with \\","n":"b"}"#, r#"{"token":"[redacted]","n":"b"}"#),
            (r#""{\"token\":\"a\\\"b-tail\",\"n\":1}""#, r#""{\"token\":\"[redacted]\",\"n\":1}""#),
            (
                r#""\"{\\\"token\\\":\\\"secret\\\",\\\"n\\\":1}\"""#,
                r#""\"{\\\"token\\\":\\\"[redacted]\\\",\\\"n\\\":1}\"""#,
            ),
            (r#""{\"token\":\"cut" next"#, r#""{\"token\":\"[redacted]" next"#),
            (r#"{"accessToken":"","n":1}"#, r#"{"accessToken":"","n":1}"#),
            (r#"token="a b\"c" next="d""#, r#"token="[redacted]" next="d""#),
            ("token='a b' next='d'", "token='[redacted]' next='d'"),
            ("{'token': 'a', 'n': 1}", "{'token': '[redacted]', 'n': 1}"),
            ("access_token=ab%2Fcd%3D next", "access_token=[redacted] next"),
        ] {
            assert_eq!(redact(text), shown, "{text}");
        }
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
            "the basic checks passed",
            "Basic authentication required",
            "visual-basic x",
            "ghp_short",
            "ATBBASH x",
            "xghp_0123456789abcdef",
            "glpat-",
            "tokens: 12, token count 3",
            "Token\" quoted",
            "the token's value: 'x'",
            r#"expected a token, got "}""#,
            "https://example.com/path",
            "https://example.com:8080/a/b.html, http://h and ssh://h/p",
            "mail user@example.com at noon? a #1 fix :// done",
            "Option<Url>?",
        ] {
            assert_eq!(redact(text), text);
        }
    }
}
