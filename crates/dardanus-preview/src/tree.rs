//! YAML, TOML and XML as a JSON text for the JSON tree viewer, in the file's own order. Depth
//! and node counts are capped, YAML aliases stay as their name (no alias bomb), and XML has no
//! DTD (`xml.rs`).

use std::fmt::Write;

use dardanus_core::workspace::FsErrorCode;
use saphyr_parser::{Event, Parser, ScalarStyle};

use crate::Result;
use crate::xml::{Tok, Xml};

/// The largest text turned into a tree.
pub const FILE_CAP: u64 = 8 << 20;
const DEPTH_CAP: usize = 100;
const NODE_CAP: usize = 400_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TreeFormat {
    Yaml,
    Toml,
    Xml,
}

/// The format by the file's name.
pub fn format_of(name: &str) -> Option<TreeFormat> {
    match name.rsplit_once('.')?.1.to_ascii_lowercase().as_str() {
        "yaml" | "yml" => Some(TreeFormat::Yaml),
        "toml" => Some(TreeFormat::Toml),
        "xml" | "xsd" | "xsl" | "xslt" | "plist" | "csproj" | "fsproj" | "vbproj" | "props" | "targets" | "rss"
        | "atom" | "wsdl" | "xaml" | "resx" | "nuspec" => Some(TreeFormat::Xml),
        _ => None,
    }
}

/// A value on its way to JSON text.
enum Node {
    /// Already JSON (a number, true, null).
    Raw(String),
    Text(String),
    List(Vec<Node>),
    Map(Vec<(String, Node)>),
}

struct Budget(usize);

impl Budget {
    fn one(&mut self) -> Result<()> {
        self.0 = self.0.checked_sub(1).ok_or(FsErrorCode::TooLarge)?;
        Ok(())
    }
}

/// The text as JSON.
pub fn to_json(format: TreeFormat, text: &str) -> Result<String> {
    crate::guarded(|| {
        if text.len() as u64 > FILE_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        let node = match format {
            TreeFormat::Yaml => yaml(text)?,
            TreeFormat::Toml => toml_tree(text)?,
            TreeFormat::Xml => xml(text)?,
        };
        let mut out = String::new();
        write_json(&node, &mut out);
        Ok(out)
    })
}

fn quote(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn write_json(n: &Node, out: &mut String) {
    match n {
        Node::Raw(s) => out.push_str(s),
        Node::Text(s) => quote(s, out),
        Node::List(v) => {
            out.push('[');
            for (i, x) in v.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_json(x, out);
            }
            out.push(']');
        }
        Node::Map(v) => {
            out.push('{');
            for (i, (k, x)) in v.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                quote(k, out);
                out.push(':');
                write_json(x, out);
            }
            out.push('}');
        }
    }
}

// --- YAML ----------------------------------------------------------------------------------

enum Frame {
    Seq(Vec<Node>),
    Map(Vec<(String, Node)>, Option<String>),
}

fn scalar(s: &str) -> Node {
    match s {
        "" | "~" | "null" | "Null" | "NULL" => return Node::Raw("null".into()),
        "true" | "True" | "TRUE" => return Node::Raw("true".into()),
        "false" | "False" | "FALSE" => return Node::Raw("false".into()),
        _ => {}
    }
    // A number JSON can write the same way; anything else (octal, infinity) stays text.
    let digits = s.strip_prefix('-').unwrap_or(s);
    let plain = !digits.is_empty()
        && digits.bytes().all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'e' | b'E' | b'+' | b'-'))
        && serde_json::from_str::<serde_json::Number>(s).is_ok();
    if plain { Node::Raw(s.to_string()) } else { Node::Text(s.to_string()) }
}

fn key_text(n: Node) -> String {
    match n {
        Node::Raw(s) | Node::Text(s) => s,
        other => {
            let mut s = String::new();
            write_json(&other, &mut s);
            s
        }
    }
}

fn yaml(text: &str) -> Result<Node> {
    let mut budget = Budget(NODE_CAP);
    let mut stack: Vec<Frame> = Vec::new();
    let mut docs: Vec<Node> = Vec::new();
    let mut parser = Parser::new_from_str(text);
    while let Some(event) = parser.next_event() {
        let (event, _) = event.map_err(|_| FsErrorCode::Damaged)?;
        let value = match event {
            Event::StreamEnd => break,
            Event::Nothing | Event::StreamStart | Event::DocumentStart(_) | Event::DocumentEnd => continue,
            Event::Scalar(t, style, _, tag) => {
                let is_str = tag.as_ref().is_some_and(|t| t.suffix == "str");
                if style == ScalarStyle::Plain && !is_str { scalar(&t) } else { Node::Text(t.into()) }
            }
            Event::Alias(id) => Node::Text(format!("*{id}")),
            Event::SequenceStart(..) | Event::MappingStart(..) => {
                budget.one()?;
                if stack.len() >= DEPTH_CAP {
                    return Err(FsErrorCode::TooLarge);
                }
                stack.push(if matches!(event, Event::SequenceStart(..)) {
                    Frame::Seq(Vec::new())
                } else {
                    Frame::Map(Vec::new(), None)
                });
                continue;
            }
            Event::SequenceEnd => match stack.pop() {
                Some(Frame::Seq(v)) => Node::List(v),
                _ => return Err(FsErrorCode::Damaged),
            },
            Event::MappingEnd => match stack.pop() {
                Some(Frame::Map(v, None)) => Node::Map(v),
                _ => return Err(FsErrorCode::Damaged),
            },
        };
        budget.one()?;
        match stack.last_mut() {
            None => docs.push(value),
            Some(Frame::Seq(v)) => v.push(value),
            Some(Frame::Map(v, key)) => match key.take() {
                None => *key = Some(key_text(value)),
                Some(k) => v.push((k, value)),
            },
        }
    }
    Ok(match docs.len() {
        0 => Node::Raw("null".into()),
        1 => docs.remove(0),
        _ => Node::List(docs),
    })
}

// --- TOML ----------------------------------------------------------------------------------

fn toml_tree(text: &str) -> Result<Node> {
    // The parser stops at its own depth limit.
    let table: toml::Table = text.parse().map_err(|_| FsErrorCode::Damaged)?;
    let mut budget = Budget(NODE_CAP);
    toml_node(toml::Value::Table(table), &mut budget, 0)
}

fn toml_node(v: toml::Value, budget: &mut Budget, depth: usize) -> Result<Node> {
    budget.one()?;
    if depth > 4 * DEPTH_CAP {
        return Err(FsErrorCode::TooLarge);
    }
    Ok(match v {
        toml::Value::String(s) => Node::Text(s),
        toml::Value::Integer(i) => Node::Raw(i.to_string()),
        toml::Value::Float(f) if f.is_finite() => {
            Node::Raw(serde_json::Number::from_f64(f).map_or_else(|| "null".to_string(), |n| n.to_string()))
        }
        toml::Value::Float(f) => Node::Text(f.to_string()),
        toml::Value::Boolean(b) => Node::Raw(b.to_string()),
        toml::Value::Datetime(d) => Node::Text(d.to_string()),
        toml::Value::Array(a) => {
            Node::List(a.into_iter().map(|x| toml_node(x, budget, depth + 1)).collect::<Result<_>>()?)
        }
        toml::Value::Table(t) => {
            Node::Map(t.into_iter().map(|(k, x)| Ok((k, toml_node(x, budget, depth + 1)?))).collect::<Result<_>>()?)
        }
    })
}

// --- XML -----------------------------------------------------------------------------------

struct Element {
    name: String,
    fields: Vec<(String, Node)>,
    text: String,
}

impl Element {
    /// Children of one name become a list; text alone becomes the value itself.
    fn finish(self) -> (String, Node) {
        let text = self.text.trim().to_string();
        if self.fields.is_empty() {
            return (self.name, Node::Text(text));
        }
        let mut out: Vec<(String, Node)> = Vec::new();
        let mut place: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
        for (k, v) in self.fields {
            match place.get(&k) {
                None => {
                    place.insert(k.clone(), out.len());
                    out.push((k, v));
                }
                Some(&i) => match &mut out[i].1 {
                    Node::List(l) => l.push(v),
                    first => {
                        let prev = std::mem::replace(first, Node::Raw("null".into()));
                        *first = Node::List(vec![prev, v]);
                    }
                },
            }
        }
        if !text.is_empty() {
            out.push(("#text".to_string(), Node::Text(text)));
        }
        (self.name, Node::Map(out))
    }
}

fn xml(text: &str) -> Result<Node> {
    let mut budget = Budget(NODE_CAP);
    let mut x = Xml::new(text);
    let mut stack: Vec<Element> = Vec::new();
    let mut root: Vec<(String, Node)> = Vec::new();
    while let Some(t) = x.next()? {
        match t {
            Tok::Start(tag) => {
                budget.one()?;
                if stack.len() >= DEPTH_CAP {
                    return Err(FsErrorCode::TooLarge);
                }
                let mut fields = Vec::new();
                for (k, v) in tag.attrs() {
                    budget.one()?;
                    fields.push((format!("@{k}"), Node::Text(v)));
                }
                stack.push(Element { name: tag.name().to_string(), fields, text: String::new() });
            }
            Tok::End(_) => {
                let Some(done) = stack.pop() else { return Err(FsErrorCode::Damaged) };
                let (name, node) = done.finish();
                match stack.last_mut() {
                    Some(parent) => parent.fields.push((name, node)),
                    None => root.push((name, node)),
                }
            }
            Tok::Text(t) => {
                if let Some(e) = stack.last_mut() {
                    e.text.push_str(&t);
                }
            }
        }
    }
    if !stack.is_empty() || root.is_empty() {
        return Err(FsErrorCode::Damaged);
    }
    Ok(Node::Map(root))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn yaml_keeps_order_and_types() {
        let j = to_json(TreeFormat::Yaml, "b: 1\na: [true, ~, 'x', 1e3, 0o7]\nn:\n  - k: \"q\\\"\"\n").unwrap();
        assert_eq!(j, r#"{"b":1,"a":[true,null,"x",1e3,"0o7"],"n":[{"k":"q\""}]}"#);
        assert_eq!(to_json(TreeFormat::Yaml, "a: 1\n---\nb: 2\n").unwrap(), r#"[{"a":1},{"b":2}]"#);
        assert_eq!(to_json(TreeFormat::Yaml, "").unwrap(), "null");
        assert_eq!(to_json(TreeFormat::Yaml, "a: [1").err(), Some(FsErrorCode::Damaged));
    }

    #[test]
    fn an_alias_bomb_stays_small() {
        let mut y = String::from("a0: &a0 [x,x,x,x,x,x,x,x,x,x]\n");
        for i in 1..12 {
            let refs = vec![format!("*a{}", i - 1); 10].join(",");
            y.push_str(&format!("a{i}: &a{i} [{refs}]\n"));
        }
        assert!(to_json(TreeFormat::Yaml, &y).unwrap().len() < 4000);
    }

    #[test]
    fn toml_and_xml() {
        let j = to_json(TreeFormat::Toml, "a = 1\n[t]\nd = 1979-05-27T07:32:00Z\nf = 1.5\nl = [\"x\"]\n").unwrap();
        assert_eq!(j, r#"{"a":1,"t":{"d":"1979-05-27T07:32:00Z","f":1.5,"l":["x"]}}"#);
        assert_eq!(to_json(TreeFormat::Toml, "a = ").err(), Some(FsErrorCode::Damaged));
        let j = to_json(TreeFormat::Xml, r#"<r a="1"><i>x</i><i>y</i><b/>tail</r>"#).unwrap();
        assert_eq!(j, r##"{"r":{"@a":"1","i":["x","y"],"b":"","#text":"tail"}}"##);
        let xxe = r#"<!DOCTYPE r [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]><r>&x;</r>"#;
        assert_eq!(to_json(TreeFormat::Xml, xxe).unwrap(), r#"{"r":"&x;"}"#);
        assert_eq!(to_json(TreeFormat::Xml, "<a><b></a>").err(), Some(FsErrorCode::Damaged));
        assert_eq!(to_json(TreeFormat::Xml, "plain").err(), Some(FsErrorCode::Damaged));
    }

    #[test]
    fn deep_and_large_inputs_are_errors_not_crashes() {
        for (f, s) in [
            (TreeFormat::Yaml, "[".repeat(50_000)),
            (TreeFormat::Yaml, "- ".repeat(50_000)),
            (TreeFormat::Yaml, "{a: ".repeat(50_000)),
            (TreeFormat::Toml, format!("a = {}", "[".repeat(50_000))),
            (TreeFormat::Toml, format!("{}b = 1", "a.".repeat(50_000))),
            (TreeFormat::Toml, format!("[{}b]", "a.".repeat(50_000))),
            (TreeFormat::Xml, "<a>".repeat(50_000)),
            (TreeFormat::Xml, "<a/>".repeat(500_000)),
            (TreeFormat::Yaml, "x".repeat(FILE_CAP as usize + 1)),
        ] {
            assert!(to_json(f, &s).is_err(), "{f:?}");
        }
    }

    #[test]
    fn formats_by_name() {
        assert_eq!(format_of("a.YML"), Some(TreeFormat::Yaml));
        assert_eq!(format_of("Cargo.toml"), Some(TreeFormat::Toml));
        assert_eq!(format_of("a.csproj"), Some(TreeFormat::Xml));
        assert_eq!(format_of("a.json"), None);
    }
}
