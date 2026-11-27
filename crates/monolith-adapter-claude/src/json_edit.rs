//! Edits of a JSON text that change the bytes of one entry and its separator and nothing else
//! (docs/adr/0032). `serde_json` keeps no order and no layout, so a settings file is never
//! written back from a parsed value: [`parse`] finds where every entry stands, and an edit is one
//! [`Splice`].
//!
//! - Strict JSON (no comments, no trailing commas), [`MAX_DEPTH`] levels, and no key twice: which
//!   of two wins is the reader's choice, so an edit could change the wrong one.
//! - What is taken out ([`Cut`]) keeps its own text and the separator that went with it, so
//!   putting it back restores the bytes.
//! - What is new is written in the file's own manner ([`Style`]).

use std::ops::Range;

use serde::{Deserialize, Serialize};

/// Levels of nesting read at most.
pub const MAX_DEPTH: usize = 64;

/// Why a text cannot be edited. Lines count from 1.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum JsonError {
    Invalid { line: u32 },
    Duplicate { line: u32 },
    TooDeep { line: u32 },
}

/// A value and where it stands.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Node {
    pub span: Range<usize>,
    pub kind: Kind,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Kind {
    Object(Vec<Member>),
    Array(Vec<Node>),
    Text(String),
    /// A number, `true`, `false` or `null`.
    Other,
}

/// A key with its value.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Member {
    pub key: String,
    /// From the key to the end of the value.
    pub span: Range<usize>,
    pub value: Node,
}

impl Node {
    pub fn members(&self) -> Option<&[Member]> {
        match &self.kind {
            Kind::Object(m) => Some(m),
            _ => None,
        }
    }

    pub fn items(&self) -> Option<&[Node]> {
        match &self.kind {
            Kind::Array(a) => Some(a),
            _ => None,
        }
    }

    pub fn text(&self) -> Option<&str> {
        match &self.kind {
            Kind::Text(t) => Some(t),
            _ => None,
        }
    }

    /// An object's member and its place.
    pub fn member(&self, key: &str) -> Option<(usize, &Member)> {
        self.members()?.iter().enumerate().find(|(_, m)| m.key == key)
    }

    pub fn get(&self, key: &str) -> Option<&Node> {
        self.member(key).map(|(_, m)| &m.value)
    }

    /// Where the entries of an object or array stand.
    fn entries(&self) -> Vec<Range<usize>> {
        match &self.kind {
            Kind::Object(m) => m.iter().map(|m| m.span.clone()).collect(),
            Kind::Array(a) => a.iter().map(|n| n.span.clone()).collect(),
            _ => Vec::new(),
        }
    }

    /// Between the brackets of an object or array.
    fn inner(&self) -> Range<usize> {
        self.span.start + 1..self.span.end - 1
    }
}

/// The line `at` is in, from 1.
pub fn line_of(text: &str, at: usize) -> u32 {
    let end = at.min(text.len());
    let lines = text.as_bytes()[..end].iter().filter(|b| **b == b'\n').count();
    u32::try_from(lines).unwrap_or(u32::MAX).saturating_add(1)
}

struct Parser<'a> {
    text: &'a str,
    at: usize,
}

impl Parser<'_> {
    fn peek(&self) -> Option<u8> {
        self.text.as_bytes().get(self.at).copied()
    }

    fn line(&self) -> u32 {
        line_of(self.text, self.at)
    }

    fn invalid<T>(&self) -> Result<T, JsonError> {
        Err(JsonError::Invalid { line: self.line() })
    }

    fn space(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\r' | b'\n')) {
            self.at += 1;
        }
    }

    fn expect(&mut self, byte: u8) -> Result<(), JsonError> {
        if self.peek() != Some(byte) {
            return self.invalid();
        }
        self.at += 1;
        Ok(())
    }

    fn value(&mut self, depth: usize) -> Result<Node, JsonError> {
        let start = self.at;
        let kind = match self.peek() {
            Some(b'{') => self.object(depth)?,
            Some(b'[') => self.array(depth)?,
            Some(b'"') => Kind::Text(self.string()?),
            Some(_) => {
                self.scalar()?;
                Kind::Other
            }
            None => return self.invalid(),
        };
        Ok(Node { span: start..self.at, kind })
    }

    fn deeper(&self, depth: usize) -> Result<usize, JsonError> {
        if depth >= MAX_DEPTH {
            return Err(JsonError::TooDeep { line: self.line() });
        }
        Ok(depth + 1)
    }

    fn object(&mut self, depth: usize) -> Result<Kind, JsonError> {
        let depth = self.deeper(depth)?;
        self.expect(b'{')?;
        let mut members: Vec<Member> = Vec::new();
        let mut keys = std::collections::HashSet::new();
        self.space();
        if self.peek() == Some(b'}') {
            self.at += 1;
            return Ok(Kind::Object(members));
        }
        loop {
            self.space();
            let start = self.at;
            let key = self.string()?;
            if !keys.insert(key.clone()) {
                return Err(JsonError::Duplicate { line: line_of(self.text, start) });
            }
            self.space();
            self.expect(b':')?;
            self.space();
            let value = self.value(depth)?;
            members.push(Member { key, span: start..value.span.end, value });
            self.space();
            match self.peek() {
                Some(b',') => self.at += 1,
                Some(b'}') => {
                    self.at += 1;
                    return Ok(Kind::Object(members));
                }
                _ => return self.invalid(),
            }
        }
    }

    fn array(&mut self, depth: usize) -> Result<Kind, JsonError> {
        let depth = self.deeper(depth)?;
        self.expect(b'[')?;
        let mut items = Vec::new();
        self.space();
        if self.peek() == Some(b']') {
            self.at += 1;
            return Ok(Kind::Array(items));
        }
        loop {
            self.space();
            items.push(self.value(depth)?);
            self.space();
            match self.peek() {
                Some(b',') => self.at += 1,
                Some(b']') => {
                    self.at += 1;
                    return Ok(Kind::Array(items));
                }
                _ => return self.invalid(),
            }
        }
    }

    fn string(&mut self) -> Result<String, JsonError> {
        let start = self.at;
        self.expect(b'"')?;
        loop {
            match self.peek() {
                Some(b'"') => {
                    self.at += 1;
                    break;
                }
                // An escape is at least two bytes; its form is checked below.
                Some(b'\\') if self.at + 1 < self.text.len() => self.at += 2,
                Some(b) if b >= 0x20 && b != b'\\' => self.at += 1,
                _ => return self.invalid(),
            }
        }
        // An escape may have jumped into a character of several bytes.
        match self.text.get(start..self.at).map(serde_json::from_str::<String>) {
            Some(Ok(s)) => Ok(s),
            _ => {
                self.at = start;
                self.invalid()
            }
        }
    }

    fn scalar(&mut self) -> Result<(), JsonError> {
        let start = self.at;
        while self.peek().is_some_and(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'+' | b'.')) {
            self.at += 1;
        }
        let token = &self.text[start..self.at];
        if token.is_empty() || serde_json::from_str::<serde_json::Value>(token).is_err() {
            self.at = start;
            return self.invalid();
        }
        Ok(())
    }
}

/// The whole text as one value.
pub fn parse(text: &str) -> Result<Node, JsonError> {
    let mut p = Parser { text, at: 0 };
    p.space();
    let root = p.value(0)?;
    p.space();
    if p.at < text.len() {
        return p.invalid();
    }
    Ok(root)
}

/// One change of a text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Splice {
    pub at: Range<usize>,
    pub with: String,
}

impl Splice {
    pub fn apply(&self, text: &str) -> String {
        let mut out = String::with_capacity(text.len() + self.with.len());
        out.push_str(&text[..self.at.start]);
        out.push_str(&self.with);
        out.push_str(&text[self.at.end..]);
        out
    }
}

/// Which of its neighbours an entry's separator went with.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CutForm {
    /// There was an entry after it: `after` is what stood between the two.
    Head,
    /// It was the last of several: `before` is what stood between it and the one before.
    Tail,
    /// It was the only one: `before` and `after` are the space around it.
    Only,
}

/// An entry that was taken out, as it stood.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cut {
    pub text: String,
    pub before: String,
    pub after: String,
    pub form: CutForm,
}

/// Takes the entry at `index` out of an object or array.
pub fn cut(text: &str, container: &Node, index: usize) -> Option<(Splice, Cut)> {
    let entries = container.entries();
    let own = entries.get(index)?.clone();
    let (at, before, after, form) = if let Some(next) = entries.get(index + 1) {
        (own.start..next.start, String::new(), text[own.end..next.start].to_string(), CutForm::Head)
    } else if let Some(prev) = index.checked_sub(1).and_then(|i| entries.get(i)) {
        (prev.end..own.end, text[prev.end..own.start].to_string(), String::new(), CutForm::Tail)
    } else {
        let inner = container.inner();
        let before = text[inner.start..own.start].to_string();
        let after = text[own.end..inner.end].to_string();
        (inner, before, after, CutForm::Only)
    };
    let cut = Cut { text: text[own].to_string(), before, after, form };
    Some((Splice { at, with: String::new() }, cut))
}

/// How a file is written: its line ends, whether it has lines at all, and one step of indent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Style {
    newline: &'static str,
    lines: bool,
    step: String,
}

impl Style {
    pub fn of(text: &str, root: &Node) -> Style {
        let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
        // A file with nothing in it gets lines: what is added would be one long one else.
        let Some(first) = root.entries().first().cloned() else {
            return Style { newline, lines: true, step: "  ".into() };
        };
        let before = &text[root.inner().start..first.start];
        let step = before.rsplit('\n').next().filter(|_| before.contains('\n')).unwrap_or_default();
        Style {
            newline,
            lines: before.contains('\n'),
            step: if step.is_empty() { "  ".into() } else { step.to_string() },
        }
    }

    /// A value in this style, its first line at `indent`.
    pub fn write(&self, value: &Json, indent: &str) -> String {
        let mut out = String::new();
        self.put(value, indent, &mut out);
        out
    }

    fn put(&self, value: &Json, indent: &str, out: &mut String) {
        let deeper = format!("{indent}{}", self.step);
        let around = |open: char, close: char, n: usize, out: &mut String, each: &mut dyn FnMut(usize, &mut String)| {
            out.push(open);
            for i in 0..n {
                if i > 0 {
                    out.push(',');
                }
                if self.lines {
                    out.push_str(self.newline);
                    out.push_str(&deeper);
                } else if i > 0 {
                    out.push(' ');
                }
                each(i, out);
            }
            if self.lines && n > 0 {
                out.push_str(self.newline);
                out.push_str(indent);
            }
            out.push(close);
        };
        match value {
            Json::Text(t) => out.push_str(&quoted(t)),
            Json::Raw(raw) => out.push_str(&self.moved(raw, indent)),
            Json::Array(items) => around('[', ']', items.len(), out, &mut |i, out| self.put(&items[i], &deeper, out)),
            Json::Object(members) => around('{', '}', members.len(), out, &mut |i, out| {
                out.push_str(&quoted(&members[i].0));
                out.push_str(": ");
                self.put(&members[i].1, &deeper, out);
            }),
        }
    }

    /// A JSON text from elsewhere, moved to a line at `indent` (no line break is inside a string:
    /// JSON writes those as escapes).
    fn moved(&self, raw: &str, indent: &str) -> String {
        let mut lines = raw.split('\n').map(|l| l.trim_end_matches('\r'));
        let first = lines.next().unwrap_or_default();
        let rest: Vec<&str> = lines.collect();
        // Its last line is its closing bracket: where it stood.
        let base = rest.last().map_or(0, |l| l.len() - l.trim_start().len());
        let mut out = first.to_string();
        for line in rest {
            let depth = line.len() - line.trim_start().len();
            out.push_str(self.newline);
            out.push_str(indent);
            out.push_str(&line[base.min(depth)..]);
        }
        out
    }
}

/// A JSON string.
pub fn quoted(text: &str) -> String {
    serde_json::Value::String(text.to_string()).to_string()
}

/// A value to write, its keys in their order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Json {
    Text(String),
    Array(Vec<Json>),
    Object(Vec<(String, Json)>),
    /// A JSON text as it is.
    Raw(String),
}

/// A parsed value as a [`Json`] to write: its keys in their order, its strings, numbers and words
/// as they stand in `text`.
pub fn shaped(text: &str, node: &Node) -> Json {
    match &node.kind {
        Kind::Object(members) => {
            Json::Object(members.iter().map(|m| (m.key.clone(), shaped(text, &m.value))).collect())
        }
        Kind::Array(items) => Json::Array(items.iter().map(|n| shaped(text, n)).collect()),
        Kind::Text(_) | Kind::Other => Json::Raw(text[node.span.clone()].to_string()),
    }
}

/// The indent of the line `at` is in.
fn indent_at(text: &str, at: usize) -> &str {
    let start = text[..at].rfind('\n').map_or(0, |i| i + 1);
    let line = &text[start..];
    &line[..line.len() - line.trim_start_matches([' ', '\t']).len()]
}

/// The comma and the space between two entries of `container`, as the file has it elsewhere in
/// it; `None` for an empty one.
fn gap_of(text: &str, container: &Node) -> Option<String> {
    let entries = container.entries();
    if let [a, b, ..] = entries.as_slice() {
        return Some(text[a.end..b.start].to_string());
    }
    let only = entries.first()?;
    let before = &text[container.inner().start..only.start];
    Some(if before.contains('\n') { format!(",{before}") } else { ", ".into() })
}

/// The entry's `key: value`, or the value alone in an array.
fn entry_text(style: &Style, key: Option<&str>, value: &Json, indent: &str) -> String {
    let value = style.write(value, indent);
    match key {
        Some(key) => format!("{}: {value}", quoted(key)),
        None => value,
    }
}

/// Puts a new entry at `index` (the end when there are fewer), with `key` into an object.
pub fn insert(text: &str, container: &Node, index: usize, key: Option<&str>, value: &Json, style: &Style) -> Splice {
    let entries = container.entries();
    let Some(gap) = gap_of(text, container) else {
        // Empty: the style of the file, in the indent of the line it stands in.
        let inner = container.inner();
        if !style.lines {
            return Splice { at: inner, with: entry_text(style, key, value, "") };
        }
        let outer = indent_at(text, container.span.start).to_string();
        let indent = format!("{outer}{}", style.step);
        let entry = entry_text(style, key, value, &indent);
        return Splice { at: inner, with: format!("{0}{indent}{entry}{0}{outer}", style.newline) };
    };
    // Inside a list of one line everything stays on it.
    let one_line = Style { lines: false, ..style.clone() };
    let (style, indent) = match gap.rsplit_once('\n') {
        Some((_, indent)) => (style, indent.to_string()),
        None => (&one_line, String::new()),
    };
    let entry = entry_text(style, key, value, &indent);
    match entries.get(index) {
        Some(next) => Splice { at: next.start..next.start, with: format!("{entry}{gap}") },
        None => {
            let end = entries.last().map_or(container.inner().start, |e| e.end);
            Splice { at: end..end, with: format!("{gap}{entry}") }
        }
    }
}

/// Puts a [`Cut`] back at `index` (the end when there are fewer): byte for byte as it was where
/// its neighbours are the same.
pub fn put_back(text: &str, container: &Node, index: usize, cut: &Cut, style: &Style) -> Splice {
    let entries = container.entries();
    if entries.is_empty() {
        let inner = container.inner();
        if cut.form == CutForm::Only {
            return Splice { at: inner, with: format!("{}{}{}", cut.before, cut.text, cut.after) };
        }
        let outer = if style.lines { indent_at(text, container.span.start).to_string() } else { String::new() };
        let indent = if style.lines { format!("{outer}{}", style.step) } else { String::new() };
        let entry = style.moved(&cut.text, &indent);
        let with = if style.lines { format!("{0}{indent}{entry}{0}{outer}", style.newline) } else { entry };
        return Splice { at: inner, with };
    }
    let gap = match cut.form {
        CutForm::Head => cut.after.clone(),
        CutForm::Tail => cut.before.clone(),
        CutForm::Only => gap_of(text, container).unwrap_or_else(|| ", ".into()),
    };
    match (entries.get(index), index.checked_sub(1).and_then(|i| entries.get(i))) {
        (Some(next), prev) if cut.form == CutForm::Head || prev.is_none() => {
            Splice { at: next.start..next.start, with: format!("{}{gap}", cut.text) }
        }
        (Some(_), Some(prev)) => Splice { at: prev.end..prev.end, with: format!("{gap}{}", cut.text) },
        _ => {
            let end = entries.last().map_or(container.inner().start, |e| e.end);
            Splice { at: end..end, with: format!("{gap}{}", cut.text) }
        }
    }
}

/// Puts another value in a value's place.
pub fn replace(text: &str, node: &Node, value: &Json, style: &Style) -> Splice {
    let indent = indent_at(text, node.span.start).to_string();
    let one_line = Style { lines: false, ..style.clone() };
    let style = if text[..node.span.end].contains('\n') || style.lines { style } else { &one_line };
    Splice { at: node.span.clone(), with: style.write(value, &indent) }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use serde_json::Value;

    use super::*;

    fn root(text: &str) -> Node {
        parse(text).unwrap()
    }

    #[test]
    fn it_reads_what_serde_reads_and_refuses_the_rest() {
        let good = [
            "{}",
            " [ ] ",
            "null",
            r#"{"a": [1, -2.5e+3, true, false, null, "x\"\\\/\b\f\n\r\tA😀"], "b": {"c": {}}}"#,
            "{\r\n\t\"a\" : 1\r\n}\r\n",
            "\"\u{7f}é\u{202e}\"",
        ];
        for text in good {
            let node = root(text);
            assert!(serde_json::from_str::<Value>(text).is_ok(), "{text}");
            assert_eq!(&text[node.span], text.trim(), "the value is the whole text");
        }
        let bad: [(&str, u32); 22] = [
            ("", 1),
            ("{", 1),
            ("[1,]", 1),
            ("{\"a\":1,}", 1),
            ("{\"a\" 1}", 1),
            ("{a:1}", 1),
            ("{'a':1}", 1),
            ("\n// no\n{}", 2),
            ("{\n  /* no */\n}", 2),
            ("{} {}", 1),
            ("[1 2]", 1),
            ("01", 1),
            ("+1", 1),
            (".5", 1),
            ("NaN", 1),
            ("tru", 1),
            ("\"a\nb\"", 1),
            ("\"\\x\"", 1),
            ("\"\\u12\"", 1),
            ("\"\\ud800\"", 1),
            ("\"\\é\"", 1),
            ("{\n\"a\": \"", 2),
        ];
        for (text, line) in bad {
            assert_eq!(parse(text), Err(JsonError::Invalid { line }), "{text}");
            assert!(serde_json::from_str::<Value>(text).is_err(), "{text}");
        }
    }

    #[test]
    fn a_key_twice_and_a_deep_text_are_refused() {
        assert_eq!(parse("{\"a\": 1,\n\"a\": 2}"), Err(JsonError::Duplicate { line: 2 }));
        // The same key, written with an escape.
        assert_eq!(parse("{\"a\": 1, \"\\u0061\": 2}"), Err(JsonError::Duplicate { line: 1 }));
        assert!(parse("[{\"a\": 1}, {\"a\": 2}]").is_ok(), "in two objects");
        let deep = |n: usize| format!("{}{}", "[".repeat(n), "]".repeat(n));
        assert!(parse(&deep(MAX_DEPTH)).is_ok());
        assert_eq!(parse(&deep(MAX_DEPTH + 1)), Err(JsonError::TooDeep { line: 1 }));
        assert_eq!(parse(&"[".repeat(1_000_000)), Err(JsonError::TooDeep { line: 1 }), "no recursion past it");
    }

    #[test]
    fn a_cut_takes_the_entry_and_one_separator() {
        let text = "{\n  \"list\": [\n    \"a\",\n    \"b\",\n    \"c\"\n  ]\n}\n";
        let list = root(text).get("list").cloned().unwrap();
        let after = |i: usize| cut(text, &list, i).unwrap().0.apply(text);
        assert_eq!(after(0), "{\n  \"list\": [\n    \"b\",\n    \"c\"\n  ]\n}\n");
        assert_eq!(after(1), "{\n  \"list\": [\n    \"a\",\n    \"c\"\n  ]\n}\n");
        assert_eq!(after(2), "{\n  \"list\": [\n    \"a\",\n    \"b\"\n  ]\n}\n");
        assert!(cut(text, &list, 3).is_none());
        let one = "{\"list\": [ \"a\" ]}";
        let (splice, taken) = cut(one, root(one).get("list").unwrap(), 0).unwrap();
        assert_eq!(splice.apply(one), "{\"list\": []}");
        assert_eq!((taken.before.as_str(), taken.after.as_str(), taken.form), (" ", " ", CutForm::Only));
        // A member of an object, with its key.
        let text = "{ \"a\": 1 , \"b\" : [2] , \"c\": 3 }";
        assert_eq!(cut(text, &root(text), 1).unwrap().0.apply(text), "{ \"a\": 1 , \"c\": 3 }");
    }

    #[test]
    fn a_cut_put_back_is_the_text_it_came_from() {
        for text in [
            "[1]",
            "[ 1 ]",
            "[\n\t1\n]",
            "[1,2,3]",
            "[1 , 2 ,\n 3]",
            "{\r\n  \"a\" : 1,\r\n  \"b\": { \"x\": [ ] },\r\n\r\n  \"c\": \"d\"\r\n}\r\n",
        ] {
            let node = root(text);
            let style = Style::of(text, &node);
            for i in 0..node.entries().len() {
                let (splice, taken) = cut(text, &node, i).unwrap();
                let less = splice.apply(text);
                let back = put_back(&less, &root(&less), i, &taken, &style).apply(&less);
                assert_eq!(back, text, "entry {i}");
            }
        }
    }

    #[test]
    fn several_cuts_put_back_in_any_order_are_the_same_value() {
        let text = "{\n  \"l\": [\n    \"a\",\n    \"b\",\n    \"c\"\n  ]\n}";
        let list = |t: &str| root(t).get("l").cloned().unwrap();
        // Takes b, then c, then a; puts c, then a, then b back.
        let style = Style::of(text, &root(text));
        let (s, b) = cut(text, &list(text), 1).unwrap();
        let t = s.apply(text);
        let (s, c) = cut(&t, &list(&t), 1).unwrap();
        let t = s.apply(&t);
        let (s, a) = cut(&t, &list(&t), 0).unwrap();
        let t = s.apply(&t);
        assert_eq!(t, "{\n  \"l\": []\n}");
        let t = put_back(&t, &list(&t), 0, &c, &style).apply(&t);
        let t = put_back(&t, &list(&t), 0, &a, &style).apply(&t);
        let t = put_back(&t, &list(&t), 1, &b, &style).apply(&t);
        assert_eq!(t, text);
    }

    #[test]
    fn what_is_new_is_written_as_the_file_is() {
        let entry = Json::Object(vec![("serverName".into(), Json::Text("x\"y".into()))]);
        let add = |text: &str, key: &str| {
            let node = root(text);
            let style = Style::of(text, &node);
            insert(text, &node, usize::MAX, Some(key), &Json::Array(vec![entry.clone()]), &style).apply(text)
        };
        assert_eq!(
            add("{\n\t\"a\": 1\n}\n", "k"),
            "{\n\t\"a\": 1,\n\t\"k\": [\n\t\t{\n\t\t\t\"serverName\": \"x\\\"y\"\n\t\t}\n\t]\n}\n"
        );
        assert_eq!(add("{\"a\":1}", "k"), "{\"a\":1, \"k\": [{\"serverName\": \"x\\\"y\"}]}");
        assert_eq!(add("{}", "k"), "{\n  \"k\": [\n    {\n      \"serverName\": \"x\\\"y\"\n    }\n  ]\n}");
        assert_eq!(
            add("{\r\n    \"a\": 1\r\n}", "k"),
            "{\r\n    \"a\": 1,\r\n    \"k\": [\r\n        {\r\n            \"serverName\": \"x\\\"y\"\r\n        }\r\n    ]\r\n}"
        );

        // Into a list: at its place, on its line or lines.
        let put = |text: &str, index: usize| {
            let node = root(text);
            let style = Style::of(text, &node);
            insert(text, node.get("l").unwrap(), index, None, &Json::Text("n".into()), &style).apply(text)
        };
        assert_eq!(put("{\n  \"l\": [\"a\",\"b\"]\n}", 1), "{\n  \"l\": [\"a\",\"n\",\"b\"]\n}");
        assert_eq!(put("{\n  \"l\": [\"a\"]\n}", 9), "{\n  \"l\": [\"a\", \"n\"]\n}");
        assert_eq!(put("{\n  \"l\": [\n    \"a\"\n  ]\n}", 0), "{\n  \"l\": [\n    \"n\",\n    \"a\"\n  ]\n}");
        assert_eq!(put("{\n  \"l\": []\n}", 0), "{\n  \"l\": [\n    \"n\"\n  ]\n}");
        assert_eq!(put("{\"l\":[]}", 0), "{\"l\":[\"n\"]}");
    }

    #[test]
    fn a_text_from_elsewhere_moves_to_its_new_indent() {
        let style = Style { newline: "\n", lines: true, step: "  ".into() };
        let raw = "{\n            \"a\": [\n              1\n            ]\n          }";
        let value = Json::Array(vec![Json::Raw(raw.into())]);
        assert_eq!(style.write(&value, ""), "[\n  {\n    \"a\": [\n      1\n    ]\n  }\n]");
        // As one value in the place of another.
        let text = "{\n  \"h\": {\n    \"x\": 1\n  }\n}";
        let node = root(text);
        let new = replace(text, node.get("h").unwrap(), &Json::Raw("{\n\"y\": 2\n}".into()), &Style::of(text, &node));
        assert_eq!(new.apply(text), "{\n  \"h\": {\n  \"y\": 2\n  }\n}");
    }

    #[test]
    fn lines_count_from_one() {
        assert_eq!(line_of("a\nb\nc", 0), 1);
        assert_eq!(line_of("a\nb\nc", 2), 2);
        assert_eq!(line_of("a\nb\nc", 99), 3);
    }
}
