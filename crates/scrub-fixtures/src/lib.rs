//! Sanitizes recorded payloads (hook bodies, stream-json lines, OTLP dumps, ANSI
//! captures) before they are committed as fixtures.
//!
//! Order of work: secrets first, then the recording machine's own user and host names in
//! every spelling Claude Code produces (raw, sanitized project-folder form, percent- and
//! JSON-encoded), then generic user paths, UUIDs, long hex and e-mail addresses.
//! Replacements are deterministic within one [`Scrubber`]: the same UUID or e-mail
//! address always maps to the same placeholder, so session ids still correlate across
//! the files of one recording. `findings` reports leftovers, also in a decoded view of
//! the text (percent-encoding and JSON escapes).
//!
//! Beside the scrubber: [`normalize`] (a dev capture as a fixture: relative times, renumbered
//! ids, no base64, consistent MCP names), and what the tests that read the fixtures share:
//! [`fixtures`] (the newest version folder), [`shapes`] (paths, types and words of JSON values)
//! and [`scenarios`] (what each recording shows and how to record it).

pub mod fixtures;
pub mod normalize;
pub mod scenarios;
pub mod shapes;

use std::collections::HashMap;

use regex::{Captures, Regex};

/// Words that must never be treated as identity names: they are placeholders or common
/// JSON vocabulary ("role": "user"), and a Windows account may well be called "User".
const GENERIC_WORDS: &[&str] = &[
    "user",
    "users",
    "admin",
    "administrator",
    "owner",
    "dev",
    "test",
    "home",
    "root",
    "guest",
    "default",
    "public",
    "desktop",
    "pc",
    "localhost",
    "host",
    "token",
    "hex",
    "jwt",
    "all",
];

/// Identity strings of the recording machine that must never appear in a fixture.
#[derive(Clone, Debug, Default)]
pub struct Identity {
    /// Windows user names, profile folder names, display names.
    pub users: Vec<String>,
    /// Computer names and DNS host names.
    pub hosts: Vec<String>,
}

impl Identity {
    /// Reads USERNAME, the USERPROFILE folder name, COMPUTERNAME and the DNS host name
    /// (from `hostname`, which prints the full name, not the 15-character NetBIOS one).
    pub fn from_env() -> Identity {
        let mut id = Identity::default();
        if let Ok(u) = std::env::var("USERNAME") {
            id.users.push(u);
        }
        if let Ok(p) = std::env::var("USERPROFILE")
            && let Some(leaf) = std::path::Path::new(&p).file_name()
        {
            id.users.push(leaf.to_string_lossy().into_owned());
        }
        if let Ok(h) = std::env::var("COMPUTERNAME") {
            id.hosts.push(h);
        }
        if let Ok(out) = std::process::Command::new("hostname").output()
            && out.status.success()
        {
            let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if let Some(first) = name.split('.').next() {
                id.hosts.push(first.to_string());
            }
            id.hosts.push(name);
        }
        id.normalize();
        id
    }

    fn normalize(&mut self) {
        for list in [&mut self.users, &mut self.hosts] {
            list.retain(|s| s.chars().count() >= 3 && !GENERIC_WORDS.contains(&s.to_ascii_lowercase().as_str()));
            list.sort_by_key(|s| std::cmp::Reverse(s.len()));
            list.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
        }
    }
}

/// Claude Code's project-folder sanitizing: every non-alphanumeric character becomes '-'.
fn sanitized(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

/// Spellings of one identity string that recordings contain.
fn variants(s: &str) -> Vec<String> {
    let mut v = vec![s.to_string(), sanitized(s), s.replace(' ', "%20"), s.replace(' ', "_")];
    v.sort_by_key(|x| std::cmp::Reverse(x.len()));
    v.dedup();
    v
}

/// Percent-decoding and JSON unescaping, for the leftover check.
fn decoded_view(text: &str) -> String {
    let pct = Regex::new(r"%([0-9A-Fa-f]{2})").unwrap();
    let s = pct.replace_all(text, |c: &Captures| {
        let b = u8::from_str_radix(&c[1], 16).unwrap_or(b'?');
        if b.is_ascii() { (b as char).to_string() } else { c[0].to_string() }
    });
    let uni = Regex::new(r"\\u([0-9A-Fa-f]{4})").unwrap();
    let s = uni.replace_all(&s, |c: &Captures| {
        u32::from_str_radix(&c[1], 16).ok().and_then(char::from_u32).map(|ch| ch.to_string()).unwrap_or_default()
    });
    s.replace("\\/", "/").replace("\\\\", "\\")
}

/// True when the match `[start, end)` is the inside of a `<...>` placeholder.
fn inside_placeholder(text: &str, start: usize, end: usize) -> bool {
    start > 0 && text.as_bytes().get(start - 1) == Some(&b'<') && text.as_bytes().get(end) == Some(&b'>')
}

pub struct Scrubber {
    identity: Identity,
    uuids: HashMap<String, String>,
    emails: HashMap<String, String>,
    secrets: Vec<(&'static str, Regex, &'static str)>,
    user_path: Regex,
    sanitized_path: Regex,
    long_hex: Regex,
    uuid: Regex,
    email: Regex,
    identity_res: Vec<(Regex, &'static str)>,
}

/// Rule names reported by [`Scrubber::findings`].
pub const RULE_NAMES: &[&str] = &[
    "anthropic-key",
    "github-token",
    "openai-key",
    "npm-token",
    "slack-token",
    "aws-key",
    "google-key",
    "bearer",
    "jwt",
    "user-path",
    "sanitized-user-path",
    "long-hex",
    "email",
    "uuid",
    "identity",
];

impl Scrubber {
    pub fn new(identity: Identity) -> Scrubber {
        let mut identity = identity;
        identity.normalize();
        let secrets = vec![
            ("anthropic-key", Regex::new(r"sk-ant-[A-Za-z0-9_\-]{8,}").unwrap(), "sk-ant-REDACTED"),
            (
                "github-token",
                Regex::new(r"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})").unwrap(),
                "<token>",
            ),
            ("openai-key", Regex::new(r"\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_\-]{20,}").unwrap(), "<token>"),
            ("npm-token", Regex::new(r"\bnpm_[A-Za-z0-9]{30,}").unwrap(), "<token>"),
            ("slack-token", Regex::new(r"\bxox[abposr]-[A-Za-z0-9\-]{10,}").unwrap(), "<token>"),
            ("aws-key", Regex::new(r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b").unwrap(), "<token>"),
            ("google-key", Regex::new(r"\bAIza[A-Za-z0-9_\-]{35}").unwrap(), "<token>"),
            ("bearer", Regex::new(r"(?i)\b(bearer)\s+[A-Za-z0-9._~+/=\-]{12,}").unwrap(), "$1 <token>"),
            ("jwt", Regex::new(r"\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}").unwrap(), "<jwt>"),
        ];
        let identity_res = identity
            .users
            .iter()
            .flat_map(|u| variants(u).into_iter().map(|v| (word_re(&v), "<user>")))
            .chain(identity.hosts.iter().flat_map(|h| variants(h).into_iter().map(|v| (word_re(&v), "<host>"))))
            .collect();
        Scrubber {
            identity,
            uuids: HashMap::new(),
            emails: HashMap::new(),
            secrets,
            // Profile paths in every spelling: C:\Users\x, C:\\Users\\x (JSON), C:/Users/x,
            // /c/Users/x, /Users/x and percent-encoded separators. The user segment may
            // contain spaces and dots; it ends at a separator or a JSON/text delimiter.
            user_path: Regex::new(
                r#"(?i)((?:\b[a-z](?::|%3a)|/[a-z]|/)(?:\\{1,4}|/|%5c|%2f))(users)((?:\\{1,4}|/|%5c|%2f))([^\\/:*?"'<>|,;\]\}\r\n`%]+)"#,
            )
            .unwrap(),
            // Claude Code's sanitized project folder names: C--Users-name-project.
            sanitized_path: Regex::new(r"(?i)\b([a-z]--users-)([A-Za-z0-9]+)").unwrap(),
            long_hex: Regex::new(r"\b[0-9a-fA-F]{32,}\b").unwrap(),
            uuid: Regex::new(r"(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b").unwrap(),
            email: Regex::new(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}").unwrap(),
            identity_res,
        }
    }

    pub fn identity(&self) -> &Identity {
        &self.identity
    }

    fn allowed_segment(seg: &str) -> bool {
        let s = seg.trim().to_ascii_lowercase();
        s == "public" || s == "default" || s == "all users" || s == "default user"
    }

    fn reserved_email(addr: &str) -> bool {
        let l = addr.to_ascii_lowercase();
        let domain = l.rsplit('@').next().unwrap_or("");
        ["example.com", "example.org", "example.net"].iter().any(|d| domain == *d || domain.ends_with(&format!(".{d}")))
    }

    /// Returns the scrubbed text.
    pub fn scrub(&mut self, input: &str) -> String {
        let mut s = input.to_string();
        for (_, re, replacement) in &self.secrets {
            s = re.replace_all(&s, *replacement).into_owned();
        }
        // Known names first, before path rules can cut a name with spaces or dots apart.
        for (re, placeholder) in &self.identity_res {
            let text = s.clone();
            s = re
                .replace_all(&text, |c: &Captures| {
                    let m = c.get(0).unwrap();
                    if inside_placeholder(&text, m.start(), m.end()) {
                        m.as_str().to_string()
                    } else {
                        (*placeholder).to_string()
                    }
                })
                .into_owned();
        }
        s = self
            .user_path
            .replace_all(&s, |c: &Captures| {
                let seg = &c[4];
                if seg.starts_with("<user>") || Self::allowed_segment(seg) {
                    c[0].to_string()
                } else {
                    format!("{}{}{}<user>", &c[1], &c[2], &c[3])
                }
            })
            .into_owned();
        s = self
            .sanitized_path
            .replace_all(&s, |c: &Captures| {
                if c[2].eq_ignore_ascii_case("user") { c[0].to_string() } else { format!("{}-user-", &c[1]) }
            })
            .into_owned();
        // UUIDs (session ids, account/org/user ids): stable per run.
        let uuid_re = self.uuid.clone();
        let uuids = &mut self.uuids;
        s = uuid_re
            .replace_all(&s, |c: &Captures| {
                let key = c[0].to_ascii_lowercase();
                let n = uuids.len() + 1;
                uuids.entry(key).or_insert_with(|| format!("00000000-0000-4000-8000-{n:012}")).clone()
            })
            .into_owned();
        s = self.long_hex.replace_all(&s, "<hex>").into_owned();
        let email_re = self.email.clone();
        let emails = &mut self.emails;
        s = email_re
            .replace_all(&s, |c: &Captures| {
                let addr = c[0].to_string();
                if Self::reserved_email(&addr) {
                    return addr;
                }
                let n = emails.len() + 1;
                emails.entry(addr.to_ascii_lowercase()).or_insert_with(|| format!("user{n}@example.com")).clone()
            })
            .into_owned();
        s
    }

    /// Rule names that still match `text` or its decoded view (for `check`).
    pub fn findings(&self, text: &str) -> Vec<&'static str> {
        let mut out: Vec<&'static str> = Vec::new();
        let decoded = decoded_view(text);
        for view in [text, decoded.as_str()] {
            for (name, re, replacement) in &self.secrets {
                let ok = |m: &str| m == "sk-ant-REDACTED" || m.ends_with("<token>") || *replacement == m;
                if re.find_iter(view).any(|m| !ok(m.as_str())) {
                    out.push(name);
                }
            }
            if self.user_path.captures_iter(view).any(|c| !c[4].starts_with("<user>") && !Self::allowed_segment(&c[4]))
            {
                out.push("user-path");
            }
            if self.sanitized_path.captures_iter(view).any(|c| !c[2].eq_ignore_ascii_case("user")) {
                out.push("sanitized-user-path");
            }
            if self.long_hex.is_match(view) {
                out.push("long-hex");
            }
            if self.email.find_iter(view).any(|m| !Self::reserved_email(m.as_str())) {
                out.push("email");
            }
            if self.uuid.find_iter(view).any(|m| !m.as_str().starts_with("00000000-0000-4000-8000-")) {
                out.push("uuid");
            }
            if self
                .identity_res
                .iter()
                .any(|(re, _)| re.find_iter(view).any(|m| !inside_placeholder(view, m.start(), m.end())))
            {
                out.push("identity");
            }
        }
        out.sort();
        out.dedup();
        out
    }
}

fn word_re(word: &str) -> Regex {
    Regex::new(&format!(r"(?i)(?:^|\b){}(?:\b|$)", regex::escape(word))).unwrap()
}

/// Decodes a recorded file: UTF-8 (with or without BOM) or UTF-16 (BOM, or BOM-less by
/// NUL parity). Returns `None` for other binary content.
pub fn decode_text(bytes: &[u8]) -> Option<String> {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8(bytes[3..].to_vec()).ok();
    }
    let utf16 = |le: bool, data: &[u8]| -> Option<String> {
        let units: Vec<u16> = data
            .as_chunks::<2>()
            .0
            .iter()
            .map(|p| if le { u16::from_le_bytes([p[0], p[1]]) } else { u16::from_be_bytes([p[0], p[1]]) })
            .collect();
        String::from_utf16(&units).ok()
    };
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return utf16(true, &bytes[2..]);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return utf16(false, &bytes[2..]);
    }
    let probe = &bytes[..bytes.len().min(8192)];
    let (even, odd) = probe
        .iter()
        .enumerate()
        .filter(|(_, b)| **b == 0)
        .fold((0, 0), |(e, o), (i, _)| if i % 2 == 0 { (e + 1, o) } else { (e, o + 1) });
    let zeros = even + odd;
    if zeros == 0 {
        return String::from_utf8(bytes.to_vec()).ok();
    }
    if zeros >= 2 && odd * 10 >= zeros * 9 {
        return utf16(true, bytes);
    }
    if zeros >= 2 && even * 10 >= zeros * 9 {
        return utf16(false, bytes);
    }
    None
}

/// A path-safe version of a scrubbed file-name component (Windows rejects `<>:"|?*`).
pub fn safe_file_name(scrubbed: &str) -> String {
    let s = scrubbed
        .replace("<user>", "_user_")
        .replace("<host>", "_host_")
        .replace("<hex>", "_hex_")
        .replace("<jwt>", "_jwt_")
        .replace("<token>", "_token_");
    let s: String = s.chars().map(|c| if "<>:\"|?*".contains(c) || c.is_control() { '_' } else { c }).collect();
    s.trim_end_matches(['.', ' ']).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scrubber() -> Scrubber {
        Scrubber::new(Identity {
            users: vec!["jdoe".into(), "John Smith".into()],
            hosts: vec!["DESKTOP-ABC123".into()],
        })
    }

    #[test]
    fn user_paths_in_every_spelling() {
        let mut s = scrubber();
        let input = r#"C:\Users\jdoe\x  "C:\\Users\\jdoe\\y"  C:/Users/jdoe/z  /c/Users/jdoe/w  C:\Users\Public\ok C:\Users\other.person\q C%3A%5CUsers%5Cmary%5Cf"#;
        let out = s.scrub(input);
        assert!(!out.contains("jdoe") && !out.contains("other.person") && !out.contains("mary"), "{out}");
        assert!(out.contains(r"C:\Users\<user>\x"));
        assert!(out.contains(r#""C:\\Users\\<user>\\y""#));
        assert!(out.contains("C:/Users/<user>/z"));
        assert!(out.contains("/c/Users/<user>/w"));
        assert!(out.contains(r"C:\Users\Public\ok"));
        assert!(s.findings(&out).is_empty(), "{:?}", s.findings(&out));
    }

    #[test]
    fn names_with_spaces_dots_and_hyphens() {
        let mut s = scrubber();
        let out = s.scrub(
            r#"{"cwd":"C:\\Users\\John Smith\\src","p":"projects/C--Users-John-Smith-src/1.jsonl","u":"John%20Smith"}"#,
        );
        assert!(!out.contains("Smith") && !out.contains("John"), "{out}");
        assert!(out.contains(r#""cwd":"C:\\Users\\<user>\\src""#), "{out}");
        assert!(s.findings(&out).is_empty(), "{:?}", s.findings(&out));
    }

    #[test]
    fn sanitized_project_folders() {
        let mut s = scrubber();
        let out = s.scrub("projects/C--Users-jdoe-src-app/1.jsonl and C--Users-zoe-x");
        assert!(!out.contains("jdoe") && !out.contains("zoe"), "{out}");
        assert!(s.findings(&out).is_empty(), "{:?}", s.findings(&out));
    }

    #[test]
    fn uuids_are_stable_and_emails_mapped() {
        let mut s = scrubber();
        let a = "3f2c0d6e-9a41-4b7e-8c11-2d9e5f7a1b23";
        let out = s.scrub(&format!(
            "{a} {a} 11111111-2222-4333-8444-555555555555 mail me@corp.io and me@corp.io, ok@sub.example.org"
        ));
        let parts: Vec<&str> = out.split(' ').collect();
        assert_eq!(parts[0], parts[1]);
        assert_ne!(parts[0], parts[2]);
        assert!(out.contains("user1@example.com and user1@example.com"));
        assert!(out.contains("ok@sub.example.org"));
        assert!(s.findings(&out).is_empty(), "{:?}", s.findings(&out));
    }

    #[test]
    fn secrets_and_identity() {
        let mut s = scrubber();
        let input = "key sk-ant-api03-abcdefghijklmnop Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345 \
                     jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXZhbHVl \
                     gh ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa aws AKIAABCDEFGHIJKLMNOP \
                     hex 0123456789abcdef0123456789abcdef01234567 host DESKTOP-ABC123 user jdoe";
        let out = s.scrub(input);
        for bad in [
            "api03",
            "abcdefghijklmnopqrstuvwxyz",
            "eyJhbGci",
            "ghp_aaaa",
            "AKIAABCD",
            "0123456789abcdef0123",
            "DESKTOP-ABC123",
            "jdoe",
        ] {
            assert!(!out.contains(bad), "{bad} left in {out}");
        }
        assert!(s.findings(&out).is_empty(), "{:?}", s.findings(&out));
    }

    #[test]
    fn generic_account_name_is_not_an_identity() {
        let mut s = Scrubber::new(Identity { users: vec!["User".into()], hosts: vec![] });
        let out = s.scrub(r#"{"role":"user","p":"C:\\Users\\User\\x"}"#);
        assert!(out.contains(r#""role":"user""#), "{out}");
        assert!(out.contains(r"\\Users\\<user>\\x"), "{out}");
        assert!(s.findings(&out).is_empty(), "{:?}", s.findings(&out));
    }

    #[test]
    fn check_reports_unscrubbed_and_encoded_text() {
        let s = scrubber();
        let f = s.findings(r"C:\Users\jdoe\x sk-ant-api03-zzzzzzzzzz someone@corp.io");
        assert!(
            f.contains(&"user-path") && f.contains(&"anthropic-key") && f.contains(&"email") && f.contains(&"identity"),
            "{f:?}"
        );
        let g = s.findings(r"someone\u0040corp.io C%3A%5CUsers%5Czed%5Cx");
        assert!(g.contains(&"email") && g.contains(&"user-path"), "{g:?}");
    }

    #[test]
    fn utf16_and_file_names() {
        let le: Vec<u8> = "C:\\Users\\jdoe".encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
        assert_eq!(decode_text(&le).as_deref(), Some("C:\\Users\\jdoe"));
        assert_eq!(safe_file_name("C--Users-<user>-src"), "C--Users-_user_-src");
    }
}
