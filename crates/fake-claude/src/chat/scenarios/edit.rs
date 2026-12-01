//! `editfile [<path>]`: an Edit of a project file that really changes it on disk, for
//! the editor (autosave waits while the edit is in flight; a clean tab reloads after
//! it). The target is the token right after the word when it is a plain relative path (no
//! `..`, no drive, no leading slash), else `README.md`, under the session's cwd; a missing
//! file is created with one line first. The Edit replaces the first line with itself, the
//! file's own line break and a marker line (`<line comment> fake-claude edit <n>`, `n`
//! counted per process). `editcard` is the same Edit behind a permission card; otherwise
//! it asks only when an ask rule of `--settings` matches. Between `tool_started` and the
//! result it waits `FAKE_CLAUDE_EDIT_MS` (the edit is in flight), then writes the file.
//!
//! shape: the input is `{file_path, old_string, new_string}` and the `tool_use_result` the
//! CLI's `FileEditOutput` (`filePath`, `oldString`, `newString`, `originalFile`,
//! `structuredPatch: [{oldStart, oldLines, newStart, newLines, lines}]`, `userModified`,
//! `replaceAll`; TS:4280-4294); the result text and the card's wording are the fake's.

use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use serde_json::{Value, json};

use crate::chat::control::{Ask, Decision};
use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};
use crate::knobs::{Knob, knob};
use crate::log::log;

#[rustfmt::skip]
pub(super) const KNOBS: &[Knob] = &[
    knob("FAKE_CLAUDE_EDIT_MS", "<ms> (at most 60000)", "1500", "structured mode: how long an `editfile` Edit stays in flight (between tool_started and the write)"),
];

/// Edits made by this process, for the marker line.
static EDITS: AtomicU32 = AtomicU32::new(0);

fn edit_delay() -> Duration {
    let v = std::env::var("FAKE_CLAUDE_EDIT_MS").unwrap_or_default();
    match v.trim().parse::<u64>() {
        Ok(ms) if ms <= 60_000 => Duration::from_millis(ms),
        _ => {
            if !v.trim().is_empty() {
                log("knob_ignored", json!({ "knob": "FAKE_CLAUDE_EDIT_MS", "value": v }));
            }
            Duration::from_millis(1500)
        }
    }
}

/// The relative path named after `editfile` or `editcard` in the prompt (original case).
pub(super) fn target_of(prompt: &str) -> String {
    let words: Vec<&str> = prompt.split_whitespace().collect();
    let after = words
        .iter()
        .position(|w| {
            let w = w.to_lowercase();
            w.contains("editfile") || w.contains("editcard")
        })
        .and_then(|i| words.get(i + 1));
    after.and_then(|w| plain_relative(w)).unwrap_or_else(|| "README.md".into())
}

/// A prompt word as a plain relative path (no `..`, no drive, no leading slash), with the
/// system's separator (`\` on Windows).
pub(super) fn plain_relative(word: &str) -> Option<String> {
    let p = word.trim_matches(|c: char| matches!(c, '`' | '"' | '\'' | ',' | ';'));
    (!p.is_empty()
        && !p.contains(':')
        && !p.starts_with(['/', '\\'])
        && p.split(['/', '\\']).all(|c| !c.is_empty() && c != "." && c != ".."))
    .then(|| p.replace(['/', '\\'], std::path::MAIN_SEPARATOR_STR))
}

/// The marker line's comment for a file name.
fn marker(name: &str, n: u32) -> String {
    let ext = Path::new(name).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "rs" | "ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "c" | "h" | "cc" | "cpp" | "hpp" | "cs" | "java"
        | "kt" | "go" | "swift" | "scala" | "dart" | "svelte" | "css" | "scss" | "less" | "jsonc" => {
            format!("// fake-claude edit {n}")
        }
        "md" | "html" | "htm" | "xml" | "svg" | "vue" => format!("<!-- fake-claude edit {n} -->"),
        _ => format!("# fake-claude edit {n}"),
    }
}

/// The first line of `content` (without its break) and the file's line break.
fn first_line(content: &str) -> (&str, &'static str) {
    match content.find('\n') {
        Some(i) if i > 0 && content.as_bytes()[i - 1] == b'\r' => (&content[..i - 1], "\r\n"),
        Some(i) => (&content[..i], "\n"),
        None => (content, "\n"),
    }
}

impl Chat {
    pub(super) fn edit_file(
        &mut self,
        prompt: &str,
        lower: &str,
        acc: &mut Acc,
        notes: &mut Vec<String>,
    ) -> Result<(), Stop> {
        let rel = target_of(prompt);
        let path = self.s.cwd.join(&rel);
        let shown = path.to_string_lossy().into_owned();
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| rel.clone());
        if !path.exists() {
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(&path, format!("{}\n", marker(&name, 0).replace("edit 0", "file")));
        }
        let Ok(original) = std::fs::read_to_string(&path) else {
            notes.push(format!("{name} could not be read, so it was not edited."));
            return Ok(());
        };
        let (first, eol) = first_line(&original);
        let n = EDITS.fetch_add(1, Ordering::Relaxed) + 1;
        let mark = marker(&name, n);
        let old_string = first.to_string();
        let new_string = format!("{first}{eol}{mark}");
        let id = self.tool_id();
        let input = json!({ "file_path": shown, "old_string": old_string, "new_string": new_string });
        self.model_call(
            acc,
            vec![
                json!({ "type": "text", "text": format!("I'll add a line to {name}.") }),
                json!({ "type": "tool_use", "id": id, "name": "Edit", "input": input }),
            ],
            "tool_use",
            2,
        )?;
        let asks = if lower.contains("editcard") {
            Some(Ask {
                decision_reason: Some("This edit requires approval".into()),
                decision_reason_type: Some("other"),
                ..Ask::default()
            })
        } else {
            self.rule_ask("Edit", &shown)
        };
        let decision = match asks {
            Some(mut ask) => {
                ask.blocked_path = Some(shown.clone());
                self.permission("Edit", &input, json!([]), &id, ask)?
            }
            None => Decision::Allow { input: input.clone(), permissions: vec![] },
        };
        match decision {
            Decision::Allow { .. } => {
                self.tool_started(&id, "Edit");
                self.pause(edit_delay())?;
                let rest = &original[first.len()..];
                let updated = format!("{new_string}{rest}");
                if std::fs::write(&path, &updated).is_err() {
                    let message = format!("Failed to write {shown}");
                    self.tool_result(&id, json!(message.clone()), true, None, Value::Null);
                    notes.push(message);
                    return Ok(());
                }
                let patch = json!([{
                    "oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 2,
                    "lines": [format!(" {first}"), format!("+{mark}")]
                }]);
                self.tool_result(
                    &id,
                    json!(format!("The file {shown} has been updated successfully.")),
                    false,
                    None,
                    json!({
                        "filePath": shown, "oldString": old_string, "newString": new_string,
                        "originalFile": original, "structuredPatch": patch,
                        "userModified": false, "replaceAll": false
                    }),
                );
                notes.push(format!("{name} has a new line: `{mark}`."));
            }
            Decision::Deny(message) => {
                acc.denials.push(json!({ "tool_name": "Edit", "tool_use_id": id, "tool_input": input }));
                self.tool_result(&id, json!(message.clone()), true, None, Value::Null);
                notes.push(format!("The Edit was denied: {message}"));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn targets_are_plain_relative_paths() {
        assert_eq!(target_of("editfile"), "README.md");
        let src_main = Path::new("src").join("main.rs");
        assert_eq!(target_of("please editfile src/main.rs now"), src_main.to_string_lossy());
        assert_eq!(target_of(r"please editfile src\main.rs now"), src_main.to_string_lossy());
        assert_eq!(target_of("editcard `notes.txt`"), "notes.txt");
        for bad in ["editfile ../x", "editfile C:\\x", "editfile /etc/x", "editfile a//b", "editfile ./a"] {
            assert_eq!(target_of(bad), "README.md", "{bad}");
        }
    }

    #[test]
    fn markers_and_first_lines() {
        assert_eq!(marker("main.rs", 2), "// fake-claude edit 2");
        assert_eq!(marker("README.md", 1), "<!-- fake-claude edit 1 -->");
        assert_eq!(marker("x.py", 1), "# fake-claude edit 1");
        assert_eq!(first_line("a\r\nb"), ("a", "\r\n"));
        assert_eq!(first_line("a\nb"), ("a", "\n"));
        assert_eq!(first_line("only"), ("only", "\n"));
        assert_eq!(first_line("\nx"), ("", "\n"));
    }
}
