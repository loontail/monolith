//! OSC 7501 Program Status Protocol rev 0.4, host side (brief A.7,
//! docs/research/verification-2026-11-22/terminal.md TERM-34, TERM-35, TERM-37).
//!
//! - The capability probe is exactly `OSC 7501 ; ? ST` (ST is `ESC \` or BEL).
//! - The host answers it with [`PROBE_REPLY`]: fixed protocol bytes naming the states and
//!   kinds Dardanus renders. They carry no user or app content (ADR 0003 T7).
//! - A report is `OSC 7501 ; key=value(:key=value)* ST`. This module checks the syntax only:
//!   the whole report is discarded when it is not UTF-8 or holds any control character
//!   (C0, DEL, C1); each pair needs a key `[a-z]{1,16}` and a value `[A-Za-z0-9_.,+/=-]*`
//!   after trimming spaces; a malformed pair is skipped; the last repeated key wins; a
//!   report without a valid pair is ignored. Reports are untrusted input. The semantic
//!   rules of the spec (required and known `state`, `kind` only with `blocked`, `id`,
//!   `progress`, base64 `title`/`msg` limits, the record set) belong to the consumer.

use crate::StatusReport;

/// The fixed reply to the capability probe (`ESC ] 7501 ; ? : states=... : kinds=... ESC \`).
pub const PROBE_REPLY: &[u8] =
    b"\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\";

/// The OSC number this module handles.
pub(crate) const OSC_NUMBER: &[u8] = b"7501";

const MAX_KEY_LEN: usize = 16;

/// What an OSC 7501 payload (the bytes after `7501;`) is.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Osc7501 {
    Probe,
    Report(StatusReport),
    Invalid,
}

pub(crate) fn classify(body: &[u8]) -> Osc7501 {
    if body == b"?" {
        return Osc7501::Probe;
    }
    // `?...` is the query/reply form (for example an echoed reply), never a report.
    if body.starts_with(b"?") {
        return Osc7501::Invalid;
    }
    match parse_report(body) {
        Some(report) => Osc7501::Report(report),
        None => Osc7501::Invalid,
    }
}

/// Parses a report body (after `7501;`) per the rev 0.4 grammar; `None` when it is discarded.
pub(crate) fn parse_report(body: &[u8]) -> Option<StatusReport> {
    let text = std::str::from_utf8(body).ok()?;
    if text.chars().any(char::is_control) {
        return None;
    }
    let mut pairs: Vec<(String, String)> = Vec::new();
    for raw in text.split(':') {
        let Some((key, value)) = raw.split_once('=') else { continue };
        let (key, value) = (key.trim_matches(' '), value.trim_matches(' '));
        if !valid_key(key) || !valid_value(value) {
            continue;
        }
        match pairs.iter_mut().find(|(k, _)| k == key) {
            Some(slot) => slot.1 = value.to_string(),
            None => pairs.push((key.to_string(), value.to_string())),
        }
    }
    if pairs.is_empty() { None } else { Some(StatusReport { pairs }) }
}

fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= MAX_KEY_LEN && key.bytes().all(|b| b.is_ascii_lowercase())
}

fn valid_value(value: &str) -> bool {
    value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b',' | b'+' | b'/' | b'=' | b'-'))
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn pairs(report: &StatusReport) -> Vec<(&str, &str)> {
        report.pairs.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect()
    }

    #[test]
    fn probe_is_exactly_a_question_mark() {
        assert_eq!(classify(b"?"), Osc7501::Probe);
        assert_eq!(classify(b"? "), Osc7501::Invalid);
        assert_eq!(classify(b"?:states=idle"), Osc7501::Invalid);
        assert_eq!(classify(b""), Osc7501::Invalid);
    }

    #[test]
    fn reply_is_the_fixed_list_form() {
        assert!(PROBE_REPLY.starts_with(b"\x1b]7501;?:states="));
        assert!(PROBE_REPLY.ends_with(b"\x1b\\"));
        let text = std::str::from_utf8(PROBE_REPLY).unwrap();
        assert!(text.contains(":states=idle,working,done,blocked,error:kinds=permission,question,auth"));
    }

    #[test]
    fn parses_pairs_in_order() {
        let Osc7501::Report(r) = classify(b"state=blocked:kind=permission:id=a/b.1") else { panic!("not a report") };
        assert_eq!(pairs(&r), vec![("state", "blocked"), ("kind", "permission"), ("id", "a/b.1")]);
        assert_eq!(r.get("kind"), Some("permission"));
        assert_eq!(r.get("msg"), None);
    }

    #[test]
    fn values_may_hold_base64_and_be_empty() {
        let r = parse_report(b"state=working:title=ZGFyZGFudXM=:msg=").expect("discarded");
        assert_eq!(pairs(&r), vec![("state", "working"), ("title", "ZGFyZGFudXM="), ("msg", "")]);
    }

    #[test]
    fn whitespace_is_trimmed() {
        let r = parse_report(b" state = idle : progress=5 ").expect("discarded");
        assert_eq!(pairs(&r), vec![("state", "idle"), ("progress", "5")]);
    }

    #[test]
    fn last_repeated_key_wins() {
        let r = parse_report(b"state=working:state=done").expect("discarded");
        assert_eq!(pairs(&r), vec![("state", "done")]);
    }

    #[test]
    fn malformed_pairs_are_skipped() {
        let r = parse_report(b"STATE=x:state=idle:noequals:=v:k3y=1:toolongkeyabcdefgh=1:bad=a b:bad2=a!:ok=1")
            .expect("discarded");
        assert_eq!(pairs(&r), vec![("state", "idle"), ("ok", "1")]);
    }

    #[test]
    fn sixteen_byte_keys_are_allowed() {
        let r = parse_report(b"abcdefghijklmnop=1").expect("discarded");
        assert_eq!(pairs(&r), vec![("abcdefghijklmnop", "1")]);
    }

    #[test]
    fn control_characters_discard_the_whole_report() {
        assert_eq!(parse_report(b"state=working:msg=a\x01"), None);
        assert_eq!(parse_report(b"state=working\t"), None);
        assert_eq!(parse_report(b"state=working:x=\x7f"), None);
        // U+0085 (NEL, a C1 control) in UTF-8.
        assert_eq!(parse_report(b"state=working:x=\xc2\x85"), None);
    }

    #[test]
    fn non_utf8_is_discarded_and_non_ascii_pairs_are_skipped() {
        assert_eq!(parse_report(b"state=working:x=\xff"), None);
        let r = parse_report("state=idle:x=\u{e9}".as_bytes()).expect("discarded");
        assert_eq!(pairs(&r), vec![("state", "idle")]);
    }

    #[test]
    fn reports_without_a_valid_pair_are_ignored() {
        assert_eq!(parse_report(b""), None);
        assert_eq!(parse_report(b"STATE=working"), None);
        assert_eq!(parse_report(b":::"), None);
    }
}
