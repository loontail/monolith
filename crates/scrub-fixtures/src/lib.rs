//! Sanitizes recorded payloads (hook bodies, stream-json lines, OTLP dumps, ANSI
//! captures) before they are committed as fixtures (docs/brief.md 12.5).
//!
//! Replacements are deterministic within one [`Scrubber`]: the same UUID or e-mail
//! address always maps to the same placeholder, so session ids still correlate across
//! the files of one recording.

use std::collections::HashMap;

use regex::{Captures, Regex};

/// Identity strings of the recording machine that must never appear in a fixture.
#[derive(Clone, Debug, Default)]
pub struct Identity {
    /// Windows user names, profile folder names, display names.
    pub users: Vec<String>,
    /// Computer names and DNS host names.
    pub hosts: Vec<String>,
}

impl Identity {
    /// Reads USERNAME, the USERPROFILE folder name, COMPUTERNAME and the DNS-ish
    /// host name from the environment of the recording process.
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
        id.normalize();
        id
    }

    fn normalize(&mut self) {
        for list in [&mut self.users, &mut self.hosts] {
            list.retain(|s| s.chars().count() >= 3);
            list.sort_by_key(|s| std::cmp::Reverse(s.len()));
            list.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
        }
    }
}

struct Rule {
    name: &'static str,
    re: Regex,
}

pub struct Scrubber {
    identity: Identity,
    uuids: HashMap<String, String>,
    emails: HashMap<String, String>,
    rules: Vec<Rule>,
    uuid_re: Regex,
    email_re: Regex,
    identity_res: Vec<(Regex, &'static str)>,
}

/// Rule names reported by [`Scrubber::findings`].
pub const RULE_NAMES: &[&str] = &[
    "anthropic-key", "bearer", "jwt", "long-hex", "user-path", "sanitized-user-path", "email", "uuid", "identity",
];

impl Scrubber {
    pub fn new(identity: Identity) -> Scrubber {
        let mut identity = identity;
        identity.normalize();
        let rules = vec![
            // Anthropic and OAuth-style secrets first, before generic patterns cut them up.
            Rule { name: "anthropic-key", re: Regex::new(r"sk-ant-[A-Za-z0-9_\-]{8,}").unwrap() },
            Rule { name: "bearer", re: Regex::new(r"(?i)\b(bearer)\s+[A-Za-z0-9._~+/=\-]{12,}").unwrap() },
            Rule { name: "jwt", re: Regex::new(r"\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}").unwrap() },
            // Windows profile paths in every spelling: C:\Users\x, C:\\Users\\x (JSON), C:/Users/x, /c/Users/x.
            Rule {
                name: "user-path",
                re: Regex::new(r"(?i)((?:\b[a-z]:|/[a-z]|/)(?:\\{1,4}|/))(users)((?:\\{1,4}|/))([^\\/\s:*?<>|]+)").unwrap(),
            },
            // Claude Code's sanitized project folder names: C--Users-name-project.
            Rule { name: "sanitized-user-path", re: Regex::new(r"(?i)\b([a-z]--users-)([A-Za-z0-9]+)").unwrap() },
            Rule { name: "long-hex", re: Regex::new(r"\b[0-9a-fA-F]{32,}\b").unwrap() },
        ];
        let identity_res = identity
            .users
            .iter()
            .map(|u| (word_re(u), "<user>"))
            .chain(identity.hosts.iter().map(|h| (word_re(h), "<host>")))
            .collect();
        Scrubber {
            identity,
            uuids: HashMap::new(),
            emails: HashMap::new(),
            rules,
            uuid_re: Regex::new(r"(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b").unwrap(),
            email_re: Regex::new(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}").unwrap(),
            identity_res,
        }
    }

    pub fn identity(&self) -> &Identity {
        &self.identity
    }

    /// Returns the scrubbed text.
    pub fn scrub(&mut self, input: &str) -> String {
        let mut s = input.to_string();
        for rule in &self.rules {
            s = match rule.name {
                "anthropic-key" => rule.re.replace_all(&s, "sk-ant-REDACTED").into_owned(),
                "bearer" => rule.re.replace_all(&s, "$1 <token>").into_owned(),
                "jwt" => rule.re.replace_all(&s, "<jwt>").into_owned(),
                "user-path" => rule
                    .re
                    .replace_all(&s, |c: &Captures| {
                        let seg = &c[4];
                        if seg == "<user>" || ["public", "default", "all users"].contains(&seg.to_ascii_lowercase().as_str()) {
                            c[0].to_string()
                        } else {
                            format!("{}{}{}<user>", &c[1], &c[2], &c[3])
                        }
                    })
                    .into_owned(),
                "sanitized-user-path" => rule.re.replace_all(&s, "${1}-user-").into_owned(),
                "long-hex" => s.clone(),
                _ => s.clone(),
            };
        }
        // UUIDs (session ids, account/org/user ids): stable per run.
        let uuid_re = self.uuid_re.clone();
        let uuids = &mut self.uuids;
        s = uuid_re
            .replace_all(&s, |c: &Captures| {
                let key = c[0].to_ascii_lowercase();
                let n = uuids.len() + 1;
                uuids.entry(key).or_insert_with(|| format!("00000000-0000-4000-8000-{n:012}")).clone()
            })
            .into_owned();
        // Long hex after UUIDs so fixed placeholders are not touched.
        s = self.rules.iter().find(|r| r.name == "long-hex").map(|r| r.re.replace_all(&s, "<hex>").into_owned()).unwrap_or(s);
        // E-mail addresses: stable per run; reserved example domains stay.
        let email_re = self.email_re.clone();
        let emails = &mut self.emails;
        s = email_re
            .replace_all(&s, |c: &Captures| {
                let addr = c[0].to_string();
                let lower = addr.to_ascii_lowercase();
                if lower.ends_with("@example.com") || lower.ends_with("@example.org") || lower.ends_with("@example.net") {
                    return addr;
                }
                let n = emails.len() + 1;
                emails.entry(lower).or_insert_with(|| format!("user{n}@example.com")).clone()
            })
            .into_owned();
        for (re, placeholder) in &self.identity_res {
            s = re.replace_all(&s, *placeholder).into_owned();
        }
        s
    }

    /// Rule names that still match `text` (for `--check`).
    pub fn findings(&self, text: &str) -> Vec<&'static str> {
        let mut out = Vec::new();
        for rule in &self.rules {
            let hit = match rule.name {
                "user-path" => rule.re.captures_iter(text).any(|c| {
                    let seg = &c[4];
                    seg != "<user>" && !["public", "default", "all users"].contains(&seg.to_ascii_lowercase().as_str())
                }),
                "sanitized-user-path" => rule.re.captures_iter(text).any(|c| !c[2].eq_ignore_ascii_case("user")),
                "anthropic-key" => rule.re.find_iter(text).any(|m| m.as_str() != "sk-ant-REDACTED"),
                "bearer" => rule.re.find_iter(text).any(|m| !m.as_str().ends_with("<token>")),
                _ => rule.re.is_match(text),
            };
            if hit {
                out.push(rule.name);
            }
        }
        if self.email_re.find_iter(text).any(|m| {
            let l = m.as_str().to_ascii_lowercase();
            !(l.ends_with("@example.com") || l.ends_with("@example.org") || l.ends_with("@example.net"))
        }) {
            out.push("email");
        }
        if self.uuid_re.find_iter(text).any(|m| !m.as_str().starts_with("00000000-0000-4000-8000-")) {
            out.push("uuid");
        }
        if self.identity_res.iter().any(|(re, _)| re.is_match(text)) {
            out.push("identity");
        }
        out
    }
}

fn word_re(word: &str) -> Regex {
    Regex::new(&format!(r"(?i)(?:^|\b){}(?:\b|$)", regex::escape(word))).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scrubber() -> Scrubber {
        Scrubber::new(Identity { users: vec!["jdoe".into()], hosts: vec!["DESKTOP-ABC123".into()] })
    }

    #[test]
    fn user_paths_in_every_spelling() {
        let mut s = scrubber();
        let input = r#"C:\Users\jdoe\x  "C:\\Users\\jdoe\\y"  C:/Users/jdoe/z  /c/Users/jdoe/w  C:\Users\Public\ok"#;
        let out = s.scrub(input);
        assert!(!out.contains("jdoe"), "{out}");
        assert!(out.contains(r"C:\Users\<user>\x"));
        assert!(out.contains(r#""C:\\Users\\<user>\\y""#));
        assert!(out.contains("C:/Users/<user>/z"));
        assert!(out.contains("/c/Users/<user>/w"));
        assert!(out.contains(r"C:\Users\Public\ok"));
        assert!(s.findings(&out).is_empty(), "{:?}", s.findings(&out));
    }

    #[test]
    fn sanitized_project_folders() {
        let mut s = scrubber();
        let out = s.scrub("projects/C--Users-jdoe-src-app/1.jsonl");
        assert_eq!(out, "projects/C--Users--user--src-app/1.jsonl");
        assert!(s.findings(&out).is_empty());
    }

    #[test]
    fn uuids_are_stable_and_emails_mapped() {
        let mut s = scrubber();
        let a = "3f2c0d6e-9a41-4b7e-8c11-2d9e5f7a1b23";
        let out = s.scrub(&format!("{a} {a} 11111111-2222-4333-8444-555555555555 mail me@corp.io and me@corp.io, ok@example.org"));
        let parts: Vec<&str> = out.split(' ').collect();
        assert_eq!(parts[0], parts[1]);
        assert_ne!(parts[0], parts[2]);
        assert!(out.contains("user1@example.com and user1@example.com"));
        assert!(out.contains("ok@example.org"));
        assert!(s.findings(&out).is_empty(), "{:?}", s.findings(&out));
    }

    #[test]
    fn secrets_and_identity() {
        let mut s = scrubber();
        let input = "key sk-ant-api03-abcdefghijklmnop Authorization: Bearer abcdefghijklmnopqrstuvwxyz012345 \
                     jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXZhbHVl \
                     hex 0123456789abcdef0123456789abcdef01234567 host DESKTOP-ABC123 user jdoe";
        let out = s.scrub(input);
        for bad in ["api03", "abcdefghijklmnopqrstuvwxyz", "eyJhbGci", "0123456789abcdef0123", "DESKTOP-ABC123", "jdoe"] {
            assert!(!out.contains(bad), "{bad} left in {out}");
        }
        assert!(s.findings(&out).is_empty(), "{:?}", s.findings(&out));
    }

    #[test]
    fn check_reports_unscrubbed_text() {
        let s = scrubber();
        let f = s.findings(r"C:\Users\jdoe\x sk-ant-api03-zzzzzzzzzz someone@corp.io");
        assert!(f.contains(&"user-path") && f.contains(&"anthropic-key") && f.contains(&"email") && f.contains(&"identity"));
    }
}
