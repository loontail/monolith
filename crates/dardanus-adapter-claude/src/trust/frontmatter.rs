//! The YAML frontmatter of skill, command and agent files, for the trust gate (W2-08;
//! extensions §4.6 rule 9).
//!
//! A file's header is the text between a first line `---` and the next line `---` (or
//! `...`). It is read only up to [`MAX_FRONTMATTER_BYTES`]; a longer one is
//! [`Frontmatter::TooLarge`] and the dialog says it could not be inspected. The YAML is
//! read with an event parser and loaded here with a node budget ([`MAX_NODES`]) and a depth
//! limit, so aliases cannot expand a small header into a large value.
//!
//! The body's injected commands (`` !`cmd` `` and fenced ```` ```! ```` blocks run while a
//! skill or command renders, without a prompt) are listed by [`injected_commands`].

use std::collections::HashMap;

use saphyr_parser::{Event, Parser, ScalarStyle};
use serde_json::{Map, Number, Value};

/// Headers longer than this are not parsed.
pub const MAX_FRONTMATTER_BYTES: usize = 64 << 10;
/// Nodes a header may load (aliases count with the size of what they repeat).
pub const MAX_NODES: usize = 20_000;
/// Nesting a header may have.
pub const MAX_DEPTH: usize = 64;
/// Injected commands listed per file.
pub const MAX_INJECTED: usize = 50;

/// A file's frontmatter.
#[derive(Clone, Debug, PartialEq)]
pub enum Frontmatter {
    /// The file has no header.
    Absent,
    /// The header as JSON (a mapping; an empty header is an empty one).
    Parsed(Map<String, Value>),
    /// The header is longer than [`MAX_FRONTMATTER_BYTES`].
    TooLarge,
    /// The header is not YAML Dardanus reads (a syntax error, not a mapping, over the node
    /// budget or too deep).
    Invalid,
}

/// Splits `text` into its frontmatter and its body.
pub fn split(text: &str) -> (Frontmatter, &str) {
    let text = text.trim_start_matches('\u{feff}');
    let Some(rest) = strip_delimiter(text, "---") else { return (Frontmatter::Absent, text) };
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        let bare = line.trim_end_matches(['\r', '\n']).trim_end();
        if bare == "---" || bare == "..." {
            let header = &rest[..offset];
            let body = &rest[offset + line.len()..];
            if header.len() > MAX_FRONTMATTER_BYTES {
                return (Frontmatter::TooLarge, body);
            }
            return (parse(header), body);
        }
        offset += line.len();
    }
    // An unclosed header: no frontmatter (the whole file is the body), unless it is longer
    // than the cap, where Dardanus cannot tell.
    if rest.len() > MAX_FRONTMATTER_BYTES { (Frontmatter::TooLarge, text) } else { (Frontmatter::Absent, text) }
}

/// The text after a first line that is exactly `delimiter` (trailing blanks allowed).
fn strip_delimiter<'a>(text: &'a str, delimiter: &str) -> Option<&'a str> {
    let rest = text.strip_prefix(delimiter)?;
    let end = rest.find('\n')?;
    rest[..end].trim().is_empty().then(|| &rest[end + 1..])
}

/// Parses a header (YAML) into a JSON mapping.
pub fn parse(header: &str) -> Frontmatter {
    if header.len() > MAX_FRONTMATTER_BYTES {
        return Frontmatter::TooLarge;
    }
    match load(header) {
        Ok(None | Some(Value::Null)) => Frontmatter::Parsed(Map::new()),
        Ok(Some(Value::Object(m))) => Frontmatter::Parsed(m),
        Ok(Some(_)) | Err(()) => Frontmatter::Invalid,
    }
}

enum Frame {
    Seq(Vec<Value>, usize),
    Map(Map<String, Value>, Option<String>, usize),
}

struct Loader {
    stack: Vec<Frame>,
    anchors: HashMap<usize, Value>,
    nodes: usize,
    root: Option<Value>,
}

impl Loader {
    fn count(&mut self, n: usize) -> Result<(), ()> {
        self.nodes = self.nodes.saturating_add(n);
        if self.nodes > MAX_NODES { Err(()) } else { Ok(()) }
    }

    fn value(&mut self, v: Value, anchor: usize) {
        if anchor > 0 {
            self.anchors.insert(anchor, v.clone());
        }
        match self.stack.last_mut() {
            None => {
                if self.root.is_none() {
                    self.root = Some(v);
                }
            }
            Some(Frame::Seq(items, _)) => items.push(v),
            Some(Frame::Map(map, key, _)) => match key.take() {
                None => *key = Some(key_text(&v)),
                Some(k) => {
                    map.insert(k, v);
                }
            },
        }
    }

    fn open(&mut self, frame: Frame) -> Result<(), ()> {
        self.count(1)?;
        if self.stack.len() >= MAX_DEPTH {
            return Err(());
        }
        self.stack.push(frame);
        Ok(())
    }
}

/// The first document of `text`, or `None` for an empty stream.
fn load(text: &str) -> Result<Option<Value>, ()> {
    let mut parser = Parser::new_from_str(text);
    let mut l = Loader { stack: Vec::new(), anchors: HashMap::new(), nodes: 0, root: None };
    while let Some(event) = parser.next_event() {
        let (event, _) = event.map_err(|_| ())?;
        match event {
            Event::StreamEnd | Event::DocumentEnd => break,
            Event::Nothing | Event::StreamStart | Event::DocumentStart(_) => {}
            Event::Scalar(text, style, anchor, tag) => {
                l.count(1)?;
                let is_str = tag.as_ref().is_some_and(|t| t.suffix == "str");
                let v = if style == ScalarStyle::Plain && !is_str { plain(&text) } else { Value::String(text.into()) };
                l.value(v, anchor);
            }
            Event::Alias(id) => {
                let v = l.anchors.get(&id).cloned().ok_or(())?;
                l.count(size(&v))?;
                l.value(v, 0);
            }
            Event::SequenceStart(anchor, _) => l.open(Frame::Seq(Vec::new(), anchor))?,
            Event::MappingStart(anchor, _) => l.open(Frame::Map(Map::new(), None, anchor))?,
            Event::SequenceEnd => match l.stack.pop() {
                Some(Frame::Seq(items, anchor)) => l.value(Value::Array(items), anchor),
                _ => return Err(()),
            },
            Event::MappingEnd => match l.stack.pop() {
                Some(Frame::Map(map, None, anchor)) => l.value(Value::Object(map), anchor),
                _ => return Err(()),
            },
        }
        if l.root.is_some() && l.stack.is_empty() {
            break;
        }
    }
    Ok(l.root)
}

/// Nodes in `v` (for the alias budget).
fn size(v: &Value) -> usize {
    match v {
        Value::Array(a) => 1 + a.iter().map(size).sum::<usize>(),
        Value::Object(m) => 1 + m.values().map(|x| 1 + size(x)).sum::<usize>(),
        _ => 1,
    }
}

/// A mapping key as text (YAML allows any node; the CLI's parser reads strings).
fn key_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => "null".into(),
        other => other.to_string(),
    }
}

/// A plain scalar under the YAML 1.2 core schema.
fn plain(s: &str) -> Value {
    match s {
        "" | "~" | "null" | "Null" | "NULL" => return Value::Null,
        "true" | "True" | "TRUE" => return Value::Bool(true),
        "false" | "False" | "FALSE" => return Value::Bool(false),
        _ => {}
    }
    let digits = s.strip_prefix(['-', '+']).unwrap_or(s);
    if !digits.is_empty()
        && digits.bytes().all(|b| b.is_ascii_digit())
        && let Ok(n) = s.parse::<i64>()
    {
        return Value::Number(n.into());
    }
    if let Some(hex) = s.strip_prefix("0x")
        && let Ok(n) = i64::from_str_radix(hex, 16)
    {
        return Value::Number(n.into());
    }
    if let Some(oct) = s.strip_prefix("0o")
        && let Ok(n) = i64::from_str_radix(oct, 8)
    {
        return Value::Number(n.into());
    }
    let looks_numeric = digits.bytes().next().is_some_and(|b| b.is_ascii_digit() || b == b'.')
        && digits.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'e' | b'E' | b'-' | b'+'));
    if looks_numeric
        && let Ok(f) = s.parse::<f64>()
        && let Some(n) = Number::from_f64(f)
    {
        return Value::Number(n);
    }
    Value::String(s.into())
}

/// The commands a skill or command body runs while it renders: each `` !`cmd` `` and each
/// fenced block opened with ```` ```! ````, at most [`MAX_INJECTED`].
pub fn injected_commands(body: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut fence: Option<Vec<&str>> = None;
    for line in body.lines() {
        if let Some(lines) = fence.as_mut() {
            if line.trim_start().starts_with("```") {
                out.push(lines.join("\n"));
                fence = None;
            } else {
                lines.push(line);
            }
            continue;
        }
        if line.trim_start().starts_with("```!") {
            fence = Some(Vec::new());
            continue;
        }
        let mut rest = line;
        while let Some(at) = rest.find("!`") {
            let after = &rest[at + 2..];
            let Some(end) = after.find('`') else { break };
            let cmd = &after[..end];
            if !cmd.trim().is_empty() {
                out.push(cmd.to_string());
            }
            rest = &after[end + 1..];
        }
        if out.len() >= MAX_INJECTED {
            break;
        }
    }
    if let Some(lines) = fence {
        out.push(lines.join("\n"));
    }
    out.truncate(MAX_INJECTED);
    out
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use serde_json::json;

    use super::*;

    fn parsed(text: &str) -> Map<String, Value> {
        match split(text).0 {
            Frontmatter::Parsed(m) => m,
            other => panic!("not parsed: {other:?}"),
        }
    }

    #[test]
    fn a_header_is_split_from_the_body_and_read_as_yaml() {
        let text = "\u{feff}---\r\nname: deploy\r\nallowed-tools: Bash(git *), Read\r\ndisable-model-invocation: true\r\n\
                    hooks:\r\n  PreToolUse:\r\n    - matcher: Bash\r\n      hooks:\r\n        - type: command\r\n          command: \"./check.sh\"\r\n\
                    ---\r\nBody text\r\n";
        let (fm, body) = split(text);
        assert_eq!(body, "Body text\r\n");
        let Frontmatter::Parsed(m) = fm else { panic!("{fm:?}") };
        assert_eq!(m["name"], json!("deploy"));
        assert_eq!(m["allowed-tools"], json!("Bash(git *), Read"));
        assert_eq!(m["disable-model-invocation"], json!(true));
        assert_eq!(m["hooks"]["PreToolUse"][0]["hooks"][0]["command"], json!("./check.sh"));
    }

    #[test]
    fn scalars_follow_the_core_schema() {
        let m = parsed("---\na: 12\nb: '12'\nc: ~\nd: 1.5\ne: no\nf: [x, \"y\"]\ng: !!str true\n---\n");
        assert_eq!(m["a"], json!(12));
        assert_eq!(m["b"], json!("12"));
        assert_eq!(m["c"], Value::Null);
        assert_eq!(m["d"], json!(1.5));
        assert_eq!(m["e"], json!("no"), "YAML 1.2: no is a string");
        assert_eq!(m["f"], json!(["x", "y"]));
        assert_eq!(m["g"], json!("true"));
    }

    #[test]
    fn no_header_an_empty_header_and_an_unclosed_one() {
        assert_eq!(split("# Title\n---\n"), (Frontmatter::Absent, "# Title\n---\n"));
        assert_eq!(split("---\n---"), (Frontmatter::Parsed(Map::new()), ""));
        assert_eq!(split("---\n---\nx"), (Frontmatter::Parsed(Map::new()), "x"));
        assert_eq!(split("---"), (Frontmatter::Absent, "---"), "a lone delimiter line");
        assert_eq!(split("---\nname: x\nno end").0, Frontmatter::Absent);
        assert_eq!(split("--- \nname: x\n...\nbody").0, Frontmatter::Parsed(parsed("---\nname: x\n---\n")));
    }

    #[test]
    fn invalid_and_non_mapping_headers_are_invalid() {
        assert_eq!(split("---\n- a\n- b\n---\n").0, Frontmatter::Invalid);
        assert_eq!(split("---\na: [unclosed\n---\n").0, Frontmatter::Invalid);
        assert_eq!(split("---\na: *nothing\n---\n").0, Frontmatter::Invalid);
    }

    #[test]
    fn a_header_over_the_cap_is_too_large() {
        let big = format!("---\ndescription: {}\n---\nbody", "x".repeat(MAX_FRONTMATTER_BYTES + 1));
        let (fm, body) = split(&big);
        assert_eq!(fm, Frontmatter::TooLarge);
        assert_eq!(body, "body");
        let unclosed = format!("---\ndescription: {}\n", "x".repeat(MAX_FRONTMATTER_BYTES + 1));
        assert_eq!(split(&unclosed).0, Frontmatter::TooLarge);
    }

    #[test]
    fn aliases_cannot_expand_past_the_budget() {
        // A "billion laughs" header: each level repeats the one before ten times.
        let mut y = String::from("---\na0: &a0 [x, x, x, x, x, x, x, x, x, x]\n");
        for i in 1..9 {
            let prev = format!("*a{}", i - 1);
            y.push_str(&format!("a{i}: &a{i} [{}]\n", vec![prev; 10].join(", ")));
        }
        y.push_str("---\n");
        assert_eq!(split(&y).0, Frontmatter::Invalid);
        // A small alias is fine.
        let m = parsed("---\nbase: &b {type: command, command: x}\nagain: *b\n---\n");
        assert_eq!(m["again"]["command"], json!("x"));
    }

    #[test]
    fn deep_nesting_is_refused() {
        let deep = format!("---\na: {}{}\n---\n", "[".repeat(MAX_DEPTH + 1), "]".repeat(MAX_DEPTH + 1));
        assert_eq!(split(&deep).0, Frontmatter::Invalid);
    }

    #[test]
    fn injected_commands_inline_and_fenced() {
        let body = "Status: !`git status --short`\nNot this: `plain code` or ! `spaced`\n\
                    Two: !`a` and !`b`\n```!\nnpm test\nnpm run lint\n```\n```bash\n!`inside a block`\n```\n";
        assert_eq!(
            injected_commands(body),
            vec!["git status --short", "a", "b", "npm test\nnpm run lint", "inside a block"]
        );
        assert!(injected_commands("no commands here, just !important").is_empty());
    }
}
