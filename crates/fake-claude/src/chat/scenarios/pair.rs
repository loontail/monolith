//! `editpair [<a> [<b>]]`: four Edits that really change two project files, two each, for
//! the review queue (hunks in two files of one turn). The targets are the plain relative
//! paths right after the word (no `..`, no drive, no leading slash), else `notes\alpha.txt`
//! and `notes\beta.txt` (with `/` outside Windows), under the session's cwd; a missing file is created with twelve lines
//! `<name> line <n>` first. In each file the first Edit appends ` (changed by fake-claude)`
//! to the third line, the second adds the line `added by fake-claude` after the
//! second-to-last line, each with the file's own line break. Each Edit's result is the CLI's
//! `FileEditOutput` with a `structuredPatch` of one hunk and three lines of context, as the
//! CLI makes them. It asks only when an ask rule of `--settings` matches; each Edit stays in
//! flight 150 ms between `tool_started` and the write.
//!
//! shape: as `editfile` (TS:4280-4294); the hunk's context follows the CLI's `structuredPatch`
//! (`diff`'s `structuredPatch` with the default three lines).

use std::path::Path;
use std::time::Duration;

use serde_json::{Value, json};

use super::edit::plain_relative;
use crate::chat::control::Decision;
use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

/// Lines of context around a hunk (the CLI's default).
const CONTEXT: usize = 3;

/// The two relative paths named after `editpair` (original case), or the defaults.
pub(super) fn targets_of(prompt: &str) -> (String, String) {
    let words: Vec<&str> = prompt.split_whitespace().collect();
    let at = words.iter().position(|w| w.to_lowercase().contains("editpair"));
    let named = |i: usize| at.and_then(|a| words.get(a + i)).and_then(|w| plain_relative(w));
    let (alpha, beta) = (default_target("alpha.txt"), default_target("beta.txt"));
    let a = named(1).unwrap_or_else(|| alpha.clone());
    let b = named(2)
        .filter(|b| !b.eq_ignore_ascii_case(&a))
        .unwrap_or_else(|| if a.eq_ignore_ascii_case(&beta) { alpha } else { beta });
    (a, b)
}

/// `notes\<name>` (`notes/<name>` outside Windows).
fn default_target(name: &str) -> String {
    Path::new("notes").join(name).to_string_lossy().into_owned()
}

/// The file's lines with their breaks (the last may have none).
fn lines_of(text: &str) -> Vec<&str> {
    text.split_inclusive('\n').collect()
}

fn strip_break(line: &str) -> &str {
    line.strip_suffix("\r\n").or_else(|| line.strip_suffix('\n')).unwrap_or(line)
}

/// One hunk with [`CONTEXT`] lines around the lines `old` and `new` do not share at either
/// end (both texts split the same way), as `structuredPatch` shows it.
pub(super) fn single_hunk(old: &str, new: &str) -> Value {
    let (a, b) = (lines_of(old), lines_of(new));
    let mut head = 0;
    while head < a.len() && head < b.len() && a[head] == b[head] {
        head += 1;
    }
    let mut tail = 0;
    while tail < a.len() - head && tail < b.len() - head && a[a.len() - 1 - tail] == b[b.len() - 1 - tail] {
        tail += 1;
    }
    let start = head.saturating_sub(CONTEXT);
    let a_end = (a.len() - tail + CONTEXT).min(a.len());
    let b_end = (b.len() - tail + CONTEXT).min(b.len());
    let mut lines = Vec::new();
    for l in &a[start..head] {
        lines.push(format!(" {}", strip_break(l)));
    }
    for l in &a[head..a.len() - tail] {
        lines.push(format!("-{}", strip_break(l)));
    }
    for l in &b[head..b.len() - tail] {
        lines.push(format!("+{}", strip_break(l)));
    }
    for l in &a[a.len() - tail..a_end] {
        lines.push(format!(" {}", strip_break(l)));
    }
    json!([{
        "oldStart": start + 1, "oldLines": a_end - start,
        "newStart": start + 1, "newLines": b_end - start,
        "lines": lines,
    }])
}

/// The file's line break (its first one; `\n` without one).
fn break_of(text: &str) -> &'static str {
    match text.find('\n') {
        Some(i) if i > 0 && text.as_bytes()[i - 1] == b'\r' => "\r\n",
        _ => "\n",
    }
}

/// The two edits of a file: `(old_string, new_string)` each, from its text.
fn edits_of(text: &str) -> Vec<(String, String)> {
    let eol = break_of(text);
    let lines: Vec<&str> = lines_of(text).into_iter().map(strip_break).collect();
    let mut out = Vec::new();
    if let Some(third) = lines.get(2).filter(|l| !l.is_empty()) {
        out.push(((*third).to_string(), format!("{third} (changed by fake-claude)")));
    }
    if lines.len() >= 6
        && let Some(late) = lines.get(lines.len() - 2).filter(|l| !l.is_empty())
    {
        out.push(((*late).to_string(), format!("{late}{eol}added by fake-claude")));
    }
    out
}

impl Chat {
    pub(super) fn edit_pair(&mut self, prompt: &str, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let (a, b) = targets_of(prompt);
        for rel in [a, b] {
            let path = self.s.cwd.join(&rel);
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| rel.clone());
            if !path.exists() {
                if let Some(dir) = path.parent() {
                    let _ = std::fs::create_dir_all(dir);
                }
                let stem = Path::new(&name).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
                let text: String = (1..=12).map(|n| format!("{stem} line {n}\n")).collect();
                let _ = std::fs::write(&path, text);
            }
            let Ok(original) = std::fs::read_to_string(&path) else {
                notes.push(format!("{name} could not be read, so it was not edited."));
                continue;
            };
            let mut count = 0;
            for (old_string, new_string) in edits_of(&original) {
                if self.pair_edit(acc, &path, &name, &old_string, &new_string, notes)? {
                    count += 1;
                }
            }
            notes.push(format!("{name}: {count} edits."));
        }
        Ok(())
    }

    /// One Edit of `path`: `old_string` (one whole line) becomes `new_string`. Returns whether
    /// it wrote the file.
    fn pair_edit(
        &mut self,
        acc: &mut Acc,
        path: &Path,
        name: &str,
        old_string: &str,
        new_string: &str,
        notes: &mut Vec<String>,
    ) -> Result<bool, Stop> {
        let shown = path.to_string_lossy().into_owned();
        let id = self.tool_id();
        let input = json!({ "file_path": shown, "old_string": old_string, "new_string": new_string });
        self.model_call(
            acc,
            vec![
                json!({ "type": "text", "text": format!("I'll edit {name}.") }),
                json!({ "type": "tool_use", "id": id, "name": "Edit", "input": input }),
            ],
            "tool_use",
            1,
        )?;
        let decision = match self.rule_ask("Edit", &shown) {
            Some(mut ask) => {
                ask.blocked_path = Some(shown.clone());
                self.permission("Edit", &input, json!([]), &id, ask)?
            }
            None => Decision::Allow { input: input.clone(), permissions: vec![] },
        };
        if let Decision::Deny(message) = decision {
            acc.denials.push(json!({ "tool_name": "Edit", "tool_use_id": id, "tool_input": input }));
            self.tool_result(&id, json!(message.clone()), true, None, Value::Null);
            notes.push(format!("The Edit was denied: {message}"));
            return Ok(false);
        }
        self.tool_started(&id, "Edit");
        self.pause(Duration::from_millis(150))?;
        // The file as it is now (the earlier Edit of this turn changed it).
        let before = std::fs::read_to_string(path).unwrap_or_default();
        let found = before.split_inclusive('\n').position(|l| strip_break(l) == old_string);
        let Some(at) = found else {
            let message = format!("String to replace not found in file.\nString: {old_string}");
            self.tool_result(&id, json!(message), true, None, Value::Null);
            return Ok(false);
        };
        let mut lines: Vec<String> = before.split_inclusive('\n').map(str::to_string).collect();
        let eol = &lines[at][strip_break(&lines[at]).len()..];
        lines[at] = format!("{new_string}{eol}");
        let updated: String = lines.concat();
        if std::fs::write(path, &updated).is_err() {
            let message = format!("Failed to write {shown}");
            self.tool_result(&id, json!(message.clone()), true, None, Value::Null);
            notes.push(message);
            return Ok(false);
        }
        self.tool_result(
            &id,
            json!(format!("The file {shown} has been updated successfully.")),
            false,
            None,
            json!({
                "filePath": shown, "oldString": old_string, "newString": new_string,
                "originalFile": before, "structuredPatch": single_hunk(&before, &updated),
                "userModified": false, "replaceAll": false
            }),
        );
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn targets_default_and_differ() {
        let path = |dir: &str, name: &str| Path::new(dir).join(name).to_string_lossy().into_owned();
        assert_eq!(targets_of("editpair"), (path("notes", "alpha.txt"), path("notes", "beta.txt")));
        assert_eq!(targets_of("editpair src/a.rs src/b.rs"), (path("src", "a.rs"), path("src", "b.rs")));
        assert_eq!(targets_of("editpair notes/beta.txt"), (path("notes", "beta.txt"), path("notes", "alpha.txt")));
        assert_eq!(targets_of("editpair a.txt ../x"), ("a.txt".into(), path("notes", "beta.txt")));
    }

    #[test]
    fn a_hunk_has_three_lines_of_context() {
        let old: String = (1..=12).map(|n| format!("l{n}\n")).collect();
        let new = old.replace("l3\n", "l3 (changed)\n");
        assert_eq!(
            single_hunk(&old, &new),
            json!([{ "oldStart": 1, "oldLines": 6, "newStart": 1, "newLines": 6,
                "lines": [" l1", " l2", "-l3", "+l3 (changed)", " l4", " l5", " l6"] }])
        );
        let added = old.replace("l11\n", "l11\nadded\n");
        let hunk = &single_hunk(&old, &added)[0];
        assert_eq!((hunk["oldStart"].as_u64(), hunk["oldLines"].as_u64()), (Some(9), Some(4)));
        assert_eq!((hunk["newStart"].as_u64(), hunk["newLines"].as_u64()), (Some(9), Some(5)));
        assert_eq!(hunk["lines"], json!([" l9", " l10", " l11", "+added", " l12"]));
        assert_eq!(edits_of("a\nb\nc\nd\ne\nf\ng\n")[1], ("f".into(), "f\nadded by fake-claude".into()));
    }
}
