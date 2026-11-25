//! One line of what a program said, with its credentials masked ([`mask_line`]; `hooks.rs`).
//! What is masked:
//! - what the log redaction masks (`monolith_core::redact`);
//! - the value after a secret's name ([`secret_name`]): `password: …`, `API_KEY = …`,
//!   `{"api_key": "…"}`, `--token …`, the rest of an `Authorization:` or `Cookie:` line;
//! - what follows `Basic`, `Bearer`, `Token`, `password` or `GITHUB_TOKEN` and is no plain word;
//! - a word, or a part of one, that has the shape of a credential ([`secret_shape`]).
//!
//! A doubtful value is masked: the line is a hint for the user, not a record.

use monolith_core::mcp_library::{MASK, secret_name, secret_shape};
use monolith_core::redact::{MASK as REDACTED, quoted, redact};

/// What an authorization value may start with; the credential is the word after it.
const SCHEMES: &[&str] = &["basic", "bearer", "token"];
/// Words whose next word may be the secret itself.
const BEFORE_SECRET: &[&str] = &["basic", "bearer", "token", "password", "passwd", "passphrase", "pwd", "secret"];
/// Names whose value is the rest of the line.
const WHOLE_LINE: &[&str] = &["authorization", "cookie", "passphrase"];
/// The longest plain word.
const MAX_PLAIN: usize = 20;
/// What separates the parts of a word that [`mask_word`] looks at.
const PART_ENDS: &[char] = &['"', '\'', '`', '=', ':', ',', ';', '(', ')', '[', ']', '{', '}', '<', '>', '|', '&', '?'];
/// What may stand after a value without being part of it.
const CLOSERS: &[char] = &['"', '\'', '`', '\\', ':', ',', ';', '.', ')', ']', '}', '>'];
const QUOTES: &[char] = &['"', '\'', '`'];

/// `line` with its credentials masked.
pub(super) fn mask_line(line: &str) -> String {
    // One mask: what the log redaction hides reads the same.
    let line = mask_named(&redact(line).replace(REDACTED, MASK));
    let words: Vec<String> = line.split(' ').map(mask_word).collect();
    words.join(" ")
}

/// Masks the values that something before them says are secrets.
fn mask_named(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let (mut at, mut copied) = (0, 0);
    while let Some(c) = line[at..].chars().next() {
        let value = match c {
            ':' | '=' => named_value(line, at),
            c if c.is_whitespace() => next_word_value(line, at),
            _ => None,
        };
        at += c.len_utf8();
        if let Some((start, end)) = value {
            out.push_str(&line[copied..start]);
            out.push_str(MASK);
            // A masked value may be the name of the next one (`credentials: password: …`), so
            // names are looked for in the whole line.
            (at, copied) = (end, end);
        }
    }
    out.push_str(&line[copied..]);
    out
}

/// Where the value after the separator at `at` lies, when a secret's name stands before it.
fn named_value(line: &str, at: usize) -> Option<(usize, usize)> {
    let (before, rest) = (line[..at].trim_end(), &line[at + 1..]);
    let colon = line[at..].starts_with(':');
    // `auth::token`: the parts of a path.
    if colon && rest.starts_with(':') {
        return None;
    }
    let unquoted = before.trim_end_matches(|c| c == '\\' || QUOTES.contains(&c));
    let start = unquoted.trim_end_matches(is_name_char).len();
    let name = &unquoted[start..];
    // `KeyError: …` names an error.
    if !secret_name(name) || (colon && is_error(name)) {
        return None;
    }
    // `=>`, `==` and `:=` are separators too.
    let from = line.len() - rest.trim_start_matches(['=', '>']).trim_start().len();
    // A string that starts with the name ends after the value (`"Authorization: …"`).
    let end = if unquoted.len() == before.len() { string_end(line, start) } else { None };
    let text = &line[from..end.filter(|e| *e >= from).unwrap_or(line.len())];
    let (value, end) = value_in(text, Some(name))?;
    Some((from + value, from + end))
}

/// Where the next word's value lies, when the word before the space at `at` says it is a
/// secret: an option of a command line (`--token …`), or before what is no plain word one of
/// [`BEFORE_SECRET`] or a variable's name (`GITHUB_TOKEN …`).
fn next_word_value(line: &str, at: usize) -> Option<(usize, usize)> {
    let word = line[..at].rsplit(char::is_whitespace).next()?.trim_start_matches(|c| QUOTES.contains(&c));
    if !word.chars().all(is_name_char) {
        return None;
    }
    let option = word.starts_with('-') && secret_name(word);
    let named = BEFORE_SECRET.iter().any(|w| word.eq_ignore_ascii_case(w)) || (word.contains('_') && secret_name(word));
    if !option && !named {
        return None;
    }
    let from = next_word(line, at);
    let rest = &line[from..];
    // `password = …` is the separator's.
    if rest.starts_with([':', '=']) {
        return None;
    }
    let (start, end) = value_in(rest, None)?;
    let value = &rest[start..end];
    let shown = if option { value.starts_with('-') } else { is_plain(value) };
    (!shown).then_some((from + start, from + end))
}

/// The end of the string whose first character is at `start`.
fn string_end(line: &str, start: usize) -> Option<usize> {
    let before = &line[..start];
    let open = before.strip_suffix(['"', '\''])?.trim_end_matches('\\').len();
    let (first, len) = quoted(&line[open..])?;
    Some(open + first + len)
}

/// Where the value lies that `text` starts with: the string in quotes, else the word up to what
/// closes around it, else (a list, an object, a name of [`WHOLE_LINE`]) all of `text`.
fn value_in(text: &str, name: Option<&str>) -> Option<(usize, usize)> {
    if let Some((start, len)) = quoted(text) {
        return (len > 0).then_some((start, start + len));
    }
    let word = word_len(text);
    let next = next_word(text, word);
    let scheme = SCHEMES.iter().any(|s| text[..word].eq_ignore_ascii_case(s));
    let (start, end) = if name.is_some() && scheme && next < text.len() && !text[next..].starts_with([':', '=']) {
        (next, next + word_len(&text[next..]))
    } else if text.starts_with(['[', '{']) || name.is_some_and(is_whole_line) {
        return (!text.is_empty()).then_some((0, text.len()));
    } else {
        (0, word_value_end(text, word))
    };
    let value = text[start..end].trim_end_matches(CLOSERS);
    (!value.is_empty()).then_some((start, start + value.len()))
}

/// Where the value ends that starts with `text`'s first word (`len` bytes): before the next
/// field (`1,"n":2`, `…;Server=x`), and behind more words when the first is a name with its
/// separator (`credentials: user: …`).
fn word_value_end(text: &str, len: usize) -> usize {
    let is_field = |sign: &str, rest: &str| {
        let (name, separator) = if sign == "," { (rest.strip_prefix('"'), "\":") } else { (Some(rest), "=") };
        name.is_some_and(|n| n.trim_start_matches(is_name_char).starts_with(separator))
    };
    let word = &text[..len];
    if let Some((at, _)) = word.match_indices([',', ';']).find(|(at, sign)| is_field(sign, &word[at + 1..])) {
        return at;
    }
    let mut end = len;
    while text[..end].ends_with(':') {
        let next = next_word(text, end);
        if next == text.len() {
            break;
        }
        end = next + word_len(&text[next..]);
    }
    end
}

/// A word with its credential-shaped parts masked: each part on its own (`"ghp_…",`), and the
/// whole word when it is one only as a whole.
fn mask_word(word: &str) -> String {
    let mut out = String::with_capacity(word.len());
    for piece in word.split_inclusive(PART_ENDS) {
        let part = piece.strip_suffix(PART_ENDS).unwrap_or(piece);
        out.push_str(if secret_shape(part) { MASK } else { part });
        out.push_str(&piece[part.len()..]);
    }
    if secret_shape(&out) { MASK.to_string() } else { out }
}

fn word_len(text: &str) -> usize {
    text.find(char::is_whitespace).unwrap_or(text.len())
}

/// Where the word after `at` starts (the text's end when there is none).
fn next_word(text: &str, at: usize) -> usize {
    text.len() - text[at..].trim_start().len()
}

fn is_name_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '-')
}

/// The name of a kind of error, not of a value.
fn is_error(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name.ends_with("error") || name.ends_with("exception")
}

fn is_whole_line(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    WHOLE_LINE.iter().any(|w| name.contains(w))
}

/// A word of a language (`expired`, `EOF`, `read-only`), the punctuation around it left out:
/// letters only, of one case after the first, not too long.
fn is_plain(word: &str) -> bool {
    word.trim_matches(|c: char| !c.is_alphanumeric()).split(['-', '\'']).all(|part| {
        part.chars().count() <= MAX_PLAIN
            && part.chars().all(char::is_alphabetic)
            && (!part.chars().skip(1).any(char::is_uppercase) || !part.chars().any(char::is_lowercase))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Assembled here, so the sources hold nothing that looks like a credential.
    fn token() -> String {
        format!("ghp_{}", "a1B2c3D4e5F6".repeat(3))
    }

    fn check(rows: &[(&str, &str)]) {
        for (said, shown) in rows {
            assert_eq!(&mask_line(said), shown, "{said}");
        }
    }

    #[test]
    fn a_credentials_shape_is_masked() {
        let token = token();
        for (said, shown) in [
            (format!("push refused for {token}"), "push refused for •••"),
            (format!("GITHUB_TOKEN=\"{token}\","), "GITHUB_TOKEN=\"•••\","),
            (format!("{{\"id\":\"{token}\"}}"), "{\"id\":\"•••\"}"),
            (format!("GITHUB_TOKEN={token} refused"), "GITHUB_TOKEN=••• refused"),
            (format!("'{token}','x'"), "'•••','x'"),
            ("cannot reach https://bot:hunter2@git.example/x".into(), "cannot reach https://•••@git.example/x"),
        ] {
            assert_eq!(mask_line(&said), shown, "{said}");
        }
    }

    #[test]
    fn the_value_after_a_secrets_name_is_masked() {
        let aws = format!("wJalrXUtnFEMI/K7MDENG/{}", "bPxRfiCYEXAMPLE");
        for separator in [":", ": ", "=", " = ", " : ", " := ", " => ", "=="] {
            let said = format!("AWS_SECRET_ACCESS_KEY{separator}{aws} was refused");
            assert_eq!(mask_line(&said), format!("AWS_SECRET_ACCESS_KEY{separator}••• was refused"));
        }
        check(&[
            ("password: hunter2", "password: •••"),
            ("password=hunter2 rejected", "password=••• rejected"),
            ("db_password='hunter2' rejected", "db_password='•••' rejected"),
            ("db password : \"correct horse battery\" rejected", "db password : \"•••\" rejected"),
            ("$env:API_KEY = 'a b'", "$env:API_KEY = '•••'"),
            ("a key=value pair of a token", "a key=••• pair of a token"),
            ("spring.datasource.password=p@ss,w0rd!", "spring.datasource.password=•••"),
            ("(password: hunter2), then", "(password: •••), then"),
            ("Server=db;Password=hunter2;Timeout=3", "Server=db;Password=•••;Timeout=3"),
            ("api_key=abc&page=2 refused", "api_key=••• refused"),
            ("SharedAccessSignature=sv=2&sig=abc,def;x", "SharedAccessSignature=•••"),
            ("bad credentials: password: hunter2 rejected", "bad credentials: ••• rejected"),
            ("bad credentials: user: bob, password = hunter2", "bad credentials: •••, password = •••"),
            ("password = token = hunter2", "password = ••• = •••"),
            ("X-Api-Key:abc", "X-Api-Key:•••"),
            ("password:", "password:"),
            ("password: \"\"", "password: \"\""),
            ("password: 'unclosed and more", "password: '•••"),
            ("пароль password: hünter", "пароль password: •••"),
        ]);
    }

    #[test]
    fn a_json_keys_value_is_masked() {
        check(&[
            (r#"{"password":"hunter2"}"#, r#"{"password":"•••"}"#),
            (r#"{"api_key": "hunter2hunter2"}"#, r#"{"api_key": "•••"}"#),
            (r#"{"password" : "two words", "n": 1}"#, r#"{"password" : "•••", "n": 1}"#),
            (r#"{"pin":1,"secret":1234,"why":"no tests"}"#, r#"{"pin":1,"secret":•••,"why":"no tests"}"#),
            ("{'password': 'hunter2'}", "{'password': '•••'}"),
            (r#"{"tokens": ["ab", "cd"]}"#, r#"{"tokens": •••"#),
            (r#"{"auth": {"user": "bob", "pw": "x"}, "n": 1}"#, r#"{"auth": •••"#),
            (r#""{\"password\": \"hunter2\", \"n\": 1}""#, r#""{\"password\": \"•••\", \"n\": 1}""#),
            (r#"{"reason":"password: hunter2 is wrong"}"#, r#"{"reason":"password: ••• is wrong"}"#),
            (r#"{"reason":"no tests"}"#, r#"{"reason":"no tests"}"#),
        ]);
    }

    #[test]
    fn an_authorization_is_masked() {
        check(&[
            ("Authorization: Basic YWRtaW46cHc=", "Authorization: Basic •••"),
            ("Authorization: Basic YWRtaW46cHc= was refused", "Authorization: Basic ••• was refused"),
            ("Authorization: Token abc123def", "Authorization: Token •••"),
            ("authorization: token plainword", "authorization: token •••"),
            ("Authorization: Bearer abcdef", "Authorization: Bearer •••"),
            ("Authorization: hunter two", "Authorization: •••"),
            (r#"Authorization: Digest username="bob", response="ab""#, "Authorization: •••"),
            (r#"{"Authorization": "Basic YWRtaW46cHc="}"#, r#"{"Authorization": "•••"}"#),
            ("curl -H 'Authorization: Basic YWRt' https://h/p", "curl -H 'Authorization: Basic •••' https://h/p"),
            (r#"["-H", "Cookie: a=b; s=\"c\" d", "x"]"#, r#"["-H", "Cookie: •••", "x"]"#),
            ("Set-Cookie: theme=dark; session=abcdef", "Set-Cookie: •••"),
            ("refused: Basic YWRtaW46cHc=", "refused: Basic •••"),
            ("refused: token abc123def, again", "refused: token •••, again"),
            ("refused: 'Token abc123def'", "refused: 'Token •••'"),
        ]);
    }

    #[test]
    fn a_command_lines_secret_is_masked() {
        check(&[
            ("blocked: cli --token abc --verbose", "blocked: cli --token ••• --verbose"),
            ("blocked: cli --password \"two words\" x", "blocked: cli --password \"•••\" x"),
            ("blocked: cli --api-key=abc x", "blocked: cli --api-key=••• x"),
            ("blocked: cli --password --verbose", "blocked: cli --password --verbose"),
            ("setx GITHUB_TOKEN abc123", "setx GITHUB_TOKEN •••"),
            ("machine h login bob password hunter2", "machine h login bob password •••"),
            ("wrong password 'hunter2' for bob", "wrong password '•••' for bob"),
        ]);
    }

    #[test]
    fn plain_words_stay() {
        for text in [
            "check-path.ps1: C:\\work\\atlas is outside, exit 1",
            "GitHub token expired, sign in again",
            "Token EOF is unexpected",
            "Unexpected token < in JSON at position 0",
            "SyntaxError: Unexpected token 'export'",
            "Basic checks failed",
            "the password is read-only",
            "a secret isn't set",
            "GITHUB_TOKEN is not set",
            "KeyError: 'tool_input'",
            "src/auth.rs:12:5: error: unused import",
            "src/lib/token.ts(3,5): error TS2304",
            "error in std::auth::token::parse",
            "the compass: north",
            "https://h/p: not found",
            "{\"decision\":\"block\",\"reason\":\"Run the tests first\"}",
        ] {
            assert_eq!(mask_line(text), text);
        }
    }

    /// Whatever stands in a line, nothing panics and the masks stay whole.
    #[test]
    fn odd_lines_are_masked_too() {
        for piece in ["password:", "\"", "\\\"", "token=", "é", "{", "'", " ", "Basic ", "•••", ":=", ",a:"] {
            for other in ["password", "\\", "\"token\":\"", "ü ", "=", "--key ", "}", "''"] {
                let line = format!("{piece}{other}").repeat(40);
                let _ = mask_line(&line);
                let _ = mask_line(&format!("{line}{other}{piece}é"));
            }
        }
    }
}
