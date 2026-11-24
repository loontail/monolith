//! The composer's `@` file picker (roadmap W3-06b; cli-features D3; decision D1 (a)): the
//! CLI's own matches for what the user types after `@` (`file_suggestions {query}`). It is
//! asked only while the picker the user opened by typing `@` shows (a [`ViewOpen`] grant
//! from the desktop's command), debounced by the UI (150 ms) and bounded here (at most every
//! 100 ms, [`ControlSubtype::min_interval`]). Nothing goes out without a ready process:
//! typing never starts or resumes a chat.
//!
//! The reply is read tolerantly (its shape is checked in V2): a list under `suggestions`,
//! `files` or `results`, or the reply itself; each item a string or an object with a path
//! in `path`, `displayText`, `name`, `value` or `id`. At most [`MAX_SUGGESTIONS`] paths are
//! kept, each cleaned and cut; anything that does not look like a path (an address, an MCP
//! resource, a name with wildcards or quotes) is dropped.

use super::*;

/// Paths kept from one reply.
pub const MAX_SUGGESTIONS: usize = 50;
/// The longest query sent (characters).
pub const MAX_QUERY: usize = 200;
/// The longest path kept (bytes).
pub const MAX_SUGGESTION_PATH: usize = 1024;

/// One match of the `@` picker.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FileSuggestion {
    /// As the CLI wrote it (relative to the chat's folder, `/` or `\`).
    pub path: String,
    pub is_dir: bool,
}

fn path_like(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= MAX_SUGGESTION_PATH
        && !s.contains("://")
        && !s.chars().any(|c| c.is_control() || matches!(c, '<' | '>' | '|' | '?' | '*' | '"'))
        && !s.starts_with("\\\\")
        && !s.starts_with("//")
}

/// The paths of a `file_suggestions` reply ([module docs](self)).
// shape: sdk.d.ts:4247 names only the request; the reply's fields are a guess until V2.
pub fn parse_suggestions(reply: &Value) -> Vec<FileSuggestion> {
    let list = ["suggestions", "files", "results"]
        .iter()
        .find_map(|k| reply.get(k).and_then(Value::as_array))
        .or_else(|| reply.as_array());
    let Some(list) = list else { return Vec::new() };
    let mut out: Vec<FileSuggestion> = Vec::new();
    for item in list {
        let (raw, typed_dir) = match item {
            Value::String(s) => (s.as_str(), false),
            Value::Object(o) => {
                let Some(p) = ["path", "displayText", "name", "value", "id"]
                    .iter()
                    .find_map(|k| o.get(*k).and_then(Value::as_str))
                else {
                    continue;
                };
                let kind = o.get("type").or_else(|| o.get("kind")).and_then(Value::as_str).unwrap_or("");
                let dir = matches!(kind, "directory" | "dir" | "folder")
                    || o.get("isDirectory").and_then(Value::as_bool) == Some(true);
                (p, dir)
            }
            _ => continue,
        };
        if !path_like(raw) {
            continue;
        }
        let path = stream::clean_text(raw.trim().trim_start_matches('@'));
        if !path_like(&path) {
            continue;
        }
        let is_dir = typed_dir || path.ends_with('/') || path.ends_with('\\');
        if out.iter().any(|s| s.path == path) {
            continue;
        }
        out.push(FileSuggestion { path, is_dir });
        if out.len() >= MAX_SUGGESTIONS {
            break;
        }
    }
    out
}

impl ChatSession {
    /// The CLI's `@` matches for `query`, while the picker shows (`by`). Refused without a
    /// write: `invalidQuery` (too long, control characters), `notRunning` (no ready
    /// process; the picker then lists the folder itself), `tooSoon` (under 100 ms since
    /// the last one).
    pub async fn file_suggestions(&self, by: &ViewOpen, query: &str) -> Result<Vec<FileSuggestion>, CoreError> {
        if query.chars().count() > MAX_QUERY || query.chars().any(char::is_control) {
            return Err(policy("invalidQuery", "this text cannot be looked up"));
        }
        let Some(proc) = self.ready_proc() else {
            return Err(policy("notRunning", "the chat's Claude Code is not running"));
        };
        tracing::debug!(session = %self.id, view = by.view(), "file suggestions for the @ picker");
        let request = ReadRequest::FileSuggestions { query: query.to_string() };
        let timeout = self.shared.options.chat_control_timeout;
        match self.shared.client(&proc).read(ReadGrant::from(by), request, timeout).await {
            Ok(reply) => Ok(parse_suggestions(&reply)),
            Err(ControlError::TooSoon) => Err(policy("tooSoon", "asked again too soon")),
            Err(e) => Err(self.refusal(ControlSubtype::FileSuggestions, e)),
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn replies_of_several_shapes_give_their_paths() {
        let a = parse_suggestions(&json!({ "suggestions": [
            { "path": "src/main.rs", "type": "file" },
            { "displayText": "src/", "type": "directory" },
            "README.md",
        ]}));
        assert_eq!(
            a,
            [
                FileSuggestion { path: "src/main.rs".into(), is_dir: false },
                FileSuggestion { path: "src/".into(), is_dir: true },
                FileSuggestion { path: "README.md".into(), is_dir: false },
            ]
        );
        assert_eq!(parse_suggestions(&json!(["@docs/a.md"]))[0].path, "docs/a.md");
        assert_eq!(parse_suggestions(&json!({ "files": [{ "name": "b.ts", "isDirectory": false }] }))[0].path, "b.ts");
        assert!(parse_suggestions(&json!({ "other": 1 })).is_empty());
        assert!(parse_suggestions(&json!("text")).is_empty());
    }

    #[test]
    fn what_is_not_a_path_is_dropped_and_the_list_is_bounded() {
        let hostile = parse_suggestions(&json!([
            "https://example.com/a.md",
            "\\\\server\\share\\x.txt",
            "//server/share",
            "a*b.rs",
            "a\u{0007}b.rs",
            "srv:\"quoted\"",
            { "uri": "mcp://x" },
            42,
            "ok.rs",
            "ok.rs",
        ]));
        assert_eq!(hostile, [FileSuggestion { path: "ok.rs".into(), is_dir: false }]);
        let many: Vec<String> = (0..200).map(|i| format!("f{i}.rs")).collect();
        assert_eq!(parse_suggestions(&json!(many)).len(), MAX_SUGGESTIONS);
        let long = "a/".repeat(600) + "x.rs";
        assert!(parse_suggestions(&json!([long])).is_empty());
    }

    #[test]
    fn the_request_is_read_only_and_bounded() {
        let r = ReadRequest::FileSuggestions { query: "src/ma".into() };
        assert_eq!(r.subtype().class(), ControlClass::ReadOnly);
        assert_eq!(r.body(), json!({ "subtype": "file_suggestions", "query": "src/ma" }));
        assert_eq!(ControlSubtype::FileSuggestions.min_interval(), Some(Duration::from_millis(100)));
    }
}
