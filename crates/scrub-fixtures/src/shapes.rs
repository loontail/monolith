//! The shape of JSON values: per path, how often it appears, its value types and, while they
//! look like an enum, the words it holds. Real recordings and the doubles (fake-claude, the
//! UI's dev mocks) are reduced to the same shape and compared, so a field one side has and the
//! other lacks, or a type or word only one side uses, shows up as a difference.
//!
//! Paths: object keys joined with `.`, a list's items as `[]` (`todos[].status`). A key that
//! is not a plain name (a path, a question, a model id, a tool use id) is `*`, so maps keyed by
//! data share one path. Types: `null`, `bool`, `number`, `string`, `list`, `object`. Words: the
//! strings of a field while every one is a short word of letters, `_` and `-` (no digits, so no
//! ids) and there are at most [`MAX_WORDS`]; a field with any other string is free text and
//! keeps no words.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Map, Value, json};

/// More distinct words than this and a field is not an enum.
pub const MAX_WORDS: usize = 24;

/// One path of a [`Shape`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Field {
    /// How often the path appeared (each list item once).
    pub count: u64,
    pub types: BTreeSet<String>,
    /// The words seen, or None for free text.
    pub words: Option<BTreeSet<String>>,
}

impl Default for Field {
    fn default() -> Field {
        Field { count: 0, types: BTreeSet::new(), words: Some(BTreeSet::new()) }
    }
}

/// The shape of a set of values (the payloads of one event kind, the frames of one key).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Shape {
    /// How many values were added.
    pub count: u64,
    pub fields: BTreeMap<String, Field>,
}

/// Shapes by name (event kind, frame key).
pub type Shapes = BTreeMap<String, Shape>;

/// A JSON value's type name.
pub fn type_name(v: &Value) -> &'static str {
    match v {
        Value::Null => "null",
        Value::Bool(_) => "bool",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "list",
        Value::Object(_) => "object",
    }
}

/// An object key as a path segment: itself when it is a plain name, else `*`.
pub fn key(k: &str) -> String {
    let plain = !k.is_empty()
        && k.len() <= 48
        && k.chars().next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$')
        && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$');
    let id = ["toolu_", "srvtoolu_", "msg_", "req_", "call_"].iter().any(|p| k.starts_with(p));
    if plain && !id { k.to_string() } else { "*".to_string() }
}

/// Whether a string is a word an enum may hold.
pub fn is_word(s: &str) -> bool {
    s.len() <= 40
        && s.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
        && s.chars().all(|c| c.is_ascii_alphabetic() || c == '_' || c == '-')
}

fn join(prefix: &str, segment: &str) -> String {
    if prefix.is_empty() { segment.to_string() } else { format!("{prefix}.{segment}") }
}

impl Field {
    fn note(&mut self, v: &Value) {
        self.count += 1;
        self.types.insert(type_name(v).to_string());
        if let Value::String(s) = v {
            let open = match &mut self.words {
                Some(words) if is_word(s) => {
                    words.insert(s.clone());
                    words.len() > MAX_WORDS
                }
                Some(_) => true,
                None => false,
            };
            if open {
                self.words = None;
            }
        }
    }

    /// The words, when the field holds strings and all of them are words.
    pub fn enum_words(&self) -> Option<&BTreeSet<String>> {
        self.words.as_ref().filter(|w| !w.is_empty())
    }
}

impl Shape {
    /// Adds one value (an object: its fields are the paths).
    pub fn add(&mut self, v: &Value) {
        self.count += 1;
        walk(v, "", &mut self.fields);
    }

    /// `{count, fields: {path: {count, types, values?}}}`.
    pub fn to_json(&self) -> Value {
        let fields: Map<String, Value> = self
            .fields
            .iter()
            .map(|(path, f)| {
                let mut o = json!({ "count": f.count, "types": f.types });
                if let Some(words) = f.enum_words() {
                    o["values"] = json!(words);
                }
                (path.clone(), o)
            })
            .collect();
        json!({ "count": self.count, "fields": fields })
    }

    /// The inverse of [`Shape::to_json`] (a field without `values` is free text when it holds
    /// strings).
    pub fn from_json(v: &Value) -> Shape {
        let strings = |v: &Value| -> BTreeSet<String> {
            v.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect()
        };
        let fields = v["fields"]
            .as_object()
            .into_iter()
            .flatten()
            .map(|(path, f)| {
                let types = strings(&f["types"]);
                let words = match f.get("values") {
                    Some(values) => Some(strings(values)),
                    None if types.contains("string") => None,
                    None => Some(BTreeSet::new()),
                };
                (path.clone(), Field { count: f["count"].as_u64().unwrap_or(0), types, words })
            })
            .collect();
        Shape { count: v["count"].as_u64().unwrap_or(0), fields }
    }
}

fn walk(v: &Value, prefix: &str, out: &mut BTreeMap<String, Field>) {
    match v {
        Value::Object(map) => {
            for (k, child) in map {
                let path = join(prefix, &key(k));
                out.entry(path.clone()).or_default().note(child);
                walk(child, &path, out);
            }
        }
        Value::Array(items) => {
            let path = format!("{prefix}[]");
            for child in items {
                out.entry(path.clone()).or_default().note(child);
                walk(child, &path, out);
            }
        }
        _ => {}
    }
}

/// How one path differs between a reference (the real CLI) and another side (a double).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Difference {
    /// Only the reference has the path.
    OnlyReal,
    /// Only the other side has the path.
    OnlyOther,
    /// Types only the other side uses there.
    Types(Vec<String>),
    /// Words the other side uses where the reference holds an enum without them.
    Words(Vec<String>),
}

impl std::fmt::Display for Difference {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Difference::OnlyReal => write!(f, "only real"),
            Difference::OnlyOther => write!(f, "only the double"),
            Difference::Types(t) => write!(f, "types only the double uses: {}", t.join(",")),
            Difference::Words(w) => write!(f, "words only the double uses: {}", w.join(",")),
        }
    }
}

/// The differences of the shapes both sides have, path by path (`(name, path, difference)`).
/// Names only one side has are left to the caller. Words count only where the reference's
/// field is an enum seen at least `min_enum` times.
pub fn compare(real: &Shapes, other: &Shapes, min_enum: u64) -> Vec<(String, String, Difference)> {
    let mut out = Vec::new();
    for (name, r) in real {
        let Some(o) = other.get(name) else { continue };
        let paths: BTreeSet<&String> = r.fields.keys().chain(o.fields.keys()).collect();
        for path in paths {
            let d = match (r.fields.get(path), o.fields.get(path)) {
                (Some(_), None) => Some(Difference::OnlyReal),
                (None, Some(_)) => Some(Difference::OnlyOther),
                (Some(rf), Some(of)) => {
                    let types: Vec<String> = of.types.difference(&rf.types).cloned().collect();
                    let words: Vec<String> = match (rf.enum_words(), &of.words) {
                        (Some(rw), Some(ow)) if rf.count >= min_enum => ow.difference(rw).cloned().collect(),
                        _ => Vec::new(),
                    };
                    if !types.is_empty() {
                        Some(Difference::Types(types))
                    } else if !words.is_empty() {
                        Some(Difference::Words(words))
                    } else {
                        None
                    }
                }
                (None, None) => None,
            };
            if let Some(d) = d {
                out.push((name.clone(), path.clone(), d));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_types_and_words() {
        let mut s = Shape::default();
        s.add(&json!({ "state": "idle", "todos": [{ "status": "pending" }], "answers": { "Which one?": "A" } }));
        s.add(&json!({ "state": "requires_action", "todos": [], "id": "toolu_01ABC", "n": null }));
        assert_eq!(s.count, 2);
        let f = |p: &str| s.fields.get(p).unwrap_or_else(|| panic!("{p}: {:?}", s.fields.keys()));
        assert_eq!(f("state").enum_words().unwrap().iter().collect::<Vec<_>>(), ["idle", "requires_action"]);
        assert_eq!(f("todos").types.iter().collect::<Vec<_>>(), ["list"]);
        assert_eq!(f("todos[].status").count, 1);
        assert!(s.fields.contains_key("answers.*"), "a question is no name");
        assert_eq!(f("id").enum_words(), None, "ids are no words");
        assert_eq!(f("n").types.iter().collect::<Vec<_>>(), ["null"]);
        assert_eq!(Shape::from_json(&s.to_json()), s);
    }

    #[test]
    fn many_words_are_free_text() {
        let mut s = Shape::default();
        for i in 0..=MAX_WORDS {
            let word: String = std::iter::repeat_n('a', i + 1).collect();
            s.add(&json!({ "w": word }));
        }
        assert_eq!(s.fields["w"].words, None);
        assert_eq!(key("claude-opus-5-5"), "*");
        assert_eq!(key("cache_creation_input_tokens"), "cache_creation_input_tokens");
    }

    #[test]
    fn differences_by_path() {
        let shape = |v: Value| {
            let mut s = Shape::default();
            s.add(&v);
            s
        };
        let real: Shapes = [("k".to_string(), shape(json!({ "a": 1, "b": "x", "state": "idle" })))].into();
        let mut other: Shapes = [("k".to_string(), shape(json!({ "a": "1", "c": true, "state": "busy" })))].into();
        other.insert("only".into(), Shape::default());
        let d = compare(&real, &other, 1);
        assert_eq!(
            d,
            [
                ("k".into(), "a".into(), Difference::Types(vec!["string".into()])),
                ("k".into(), "b".into(), Difference::OnlyReal),
                ("k".into(), "c".into(), Difference::OnlyOther),
                ("k".into(), "state".into(), Difference::Words(vec!["busy".into()])),
            ]
        );
        assert!(compare(&real, &other, 2).iter().all(|(_, p, _)| p != "state"), "one sample is no enum");
    }
}
