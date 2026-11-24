//! `previews` (W3-06b): the calls the chat's rich cards and links show, each with the
//! documented `tool_use_result`. A Read of lines 3-22 of the project's `src/main.rs` (or
//! its README) with the CLI's own line numbers; an Edit of the README with its
//! `structuredPatch` and `gitDiff` counts; a Write of a new `notes/plan.md` (the fake writes
//! nothing: the result only says so); a Bash `git commit` and `git push` whose result
//! carries `gitOperation` and whose output names a path and a web address. The closing
//! reply has code spans naming files, a local and a remote Markdown image, formulas and a
//! hostile one, and the cwd's files a preview shows (by their endings) as code spans.
//!
//! Also the `@` picker's `file_suggestions` answer (`suggestions`): the cwd's files and
//! folders (four levels, `node_modules`, `target` and `.git` left out) whose path holds the
//! query's characters in order, shortest first, at most 20.

use std::path::Path;

use serde_json::{Value, json};

use crate::chat::turn::Acc;
use crate::chat::{Chat, Stop};

/// The fake's `file_suggestions` reply for `query` in `cwd`.
// shape: sdk.d.ts:4247 names the request only; `{ suggestions: [{ path, type }] }` is the
// fake's own guess until V2 records the CLI's reply.
pub(in crate::chat) fn file_suggestions(cwd: &Path, query: &str) -> Value {
    let mut found: Vec<(String, bool)> = Vec::new();
    walk(cwd, "", 0, &mut found);
    let want: Vec<char> = query.to_lowercase().replace('\\', "/").chars().collect();
    let mut hits: Vec<&(String, bool)> = found.iter().filter(|(p, _)| in_order(&p.to_lowercase(), &want)).collect();
    hits.sort_by_key(|(p, _)| (p.len(), p.clone()));
    let rows: Vec<Value> = hits
        .into_iter()
        .take(20)
        .map(|(p, dir)| json!({ "path": if *dir { format!("{p}/") } else { p.clone() }, "type": if *dir { "directory" } else { "file" } }))
        .collect();
    json!({ "suggestions": rows })
}

fn in_order(path: &str, want: &[char]) -> bool {
    let mut it = path.chars();
    want.iter().all(|c| it.any(|p| p == *c))
}

fn walk(dir: &Path, rel: &str, depth: usize, out: &mut Vec<(String, bool)>) {
    if depth > 3 || out.len() >= 2000 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(std::fs::DirEntry::file_name);
    for e in entries {
        let name = e.file_name().to_string_lossy().into_owned();
        if matches!(name.as_str(), "node_modules" | "target" | ".git") {
            continue;
        }
        let path = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
        let is_dir = e.file_type().is_ok_and(|t| t.is_dir());
        out.push((path.clone(), is_dir));
        if is_dir {
            walk(&e.path(), &path, depth + 1, out);
        }
    }
}

const PLAN: &str = "# Plan\n\n1. Read the entry point.\n2. Tidy the README.\n";

/// Endings of the files the closing reply names (one per preview kind).
const PREVIEW_EXT: &[&str] = &[
    ".png", ".svg", ".md", ".json", ".csv", ".log", ".bin", ".webm", ".mp4", ".wav", ".mp3", ".pdf", ".html", ".glb",
    ".gltf", ".obj", ".stl", ".ply", ".fbx", ".3mf", ".step", ".igs",
];

impl Chat {
    pub(super) fn previews(&mut self, acc: &mut Acc, notes: &mut Vec<String>) -> Result<(), Stop> {
        let cwd = self.s.cwd.clone();
        // A Read of lines 3-22, with the CLI's own numbering.
        let source = ["src/main.rs", "README.md"].into_iter().find(|p| cwd.join(p).is_file()).unwrap_or("README.md");
        let path = cwd.join(source).to_string_lossy().into_owned();
        let text = std::fs::read_to_string(cwd.join(source)).unwrap_or_else(|_| "# Fake project\n".into());
        let all: Vec<&str> = text.lines().collect();
        let from = if all.len() > 3 { 3 } else { 1 };
        let shown: Vec<&str> = all.iter().skip(from - 1).take(20).copied().collect();
        let content: String = shown.iter().enumerate().map(|(i, l)| format!("{:>6}\t{l}\n", from + i)).collect();
        let id = self.tool_id();
        let input = json!({ "file_path": path, "offset": from, "limit": 20 });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Read", "input": input })],
            "tool_use",
            1,
        )?;
        self.tool_started(&id, "Read");
        self.pause(self.delay)?;
        // shape: TS:4316-4328 (`FileReadOutput`, `type: "text"`).
        let structured = json!({ "type": "text", "file": { "filePath": path, "content": shown.join("\n"), "numLines": shown.len(),
                                 "startLine": from, "totalLines": all.len() } });
        self.tool_result(&id, json!(content), false, None, structured);

        // An Edit of the README with the CLI's own patch.
        let readme = cwd.join("README.md").to_string_lossy().into_owned();
        let id = self.tool_id();
        let input = json!({ "file_path": readme, "old_string": "Placeholder.", "new_string": "A scratch project for previews.\nIt has images, data and logs." });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Edit", "input": input })],
            "tool_use",
            1,
        )?;
        self.tool_started(&id, "Edit");
        self.pause(self.delay)?;
        // shape: TS:4283-4306 (`FileEditOutput`).
        let structured = json!({
            "filePath": readme, "oldString": "Placeholder.", "newString": "A scratch project for previews.",
            "originalFile": "", "userModified": false, "replaceAll": false,
            "structuredPatch": [{ "oldStart": 1, "oldLines": 3, "newStart": 1, "newLines": 4,
                                  "lines": [" # Previews", " ", "-Placeholder.", "+A scratch project for previews.", "+It has images, data and logs."] }],
            "gitDiff": { "filename": "README.md", "status": "modified", "additions": 2, "deletions": 1, "changes": 3, "patch": "" }
        });
        self.tool_result(&id, json!("The file README.md has been updated."), false, None, structured);

        // A Write of a new file (nothing is written: the fake only reports it).
        let plan = cwd.join("notes").join("plan.md").to_string_lossy().into_owned();
        let id = self.tool_id();
        let input = json!({ "file_path": plan, "content": PLAN });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Write", "input": input })],
            "tool_use",
            1,
        )?;
        self.tool_started(&id, "Write");
        self.pause(self.delay)?;
        let lines: Vec<String> = PLAN.lines().map(|l| format!("+{l}")).collect();
        // shape: TS:4392-4421 (`FileWriteOutput`, `type: "create"`).
        let structured = json!({ "type": "create", "filePath": plan, "content": PLAN, "originalFile": null,
            "structuredPatch": [{ "oldStart": 0, "oldLines": 0, "newStart": 1, "newLines": lines.len(), "lines": lines }] });
        self.tool_result(&id, json!(format!("File created successfully at: {plan}")), false, None, structured);

        // A commit and a push: the result's `gitOperation` and an output with links.
        let id = self.tool_id();
        let input =
            json!({ "command": "git commit -am \"Tidy the README\" && git push", "description": "Commit and push" });
        self.model_call(
            acc,
            vec![json!({ "type": "tool_use", "id": id, "name": "Bash", "input": input })],
            "tool_use",
            1,
        )?;
        self.tool_started(&id, "Bash");
        self.pause(self.delay)?;
        let stdout = format!(
            "[main 3f9c2ab] Tidy the README\n 1 file changed, 2 insertions(+), 1 deletion(-)\n{source}:{from}: fn main() is unchanged\nTo https://example.com/fake/previews.git\n   1a2b3c4..3f9c2ab  main -> main\n"
        );
        // shape: TS:4218-4262 (`BashOutput`, `gitOperation` TS:4237-4246).
        let structured = json!({ "stdout": stdout, "stderr": "", "interrupted": false,
            "gitOperation": { "commit": { "sha": "3f9c2ab5d41e7f0a", "kind": "committed", "branch": "main" }, "push": { "branch": "main" } } });
        self.tool_result(&id, json!(stdout), false, None, structured);

        // The cwd's files a preview shows, as code spans (each opens its viewer).
        let mut found: Vec<(String, bool)> = Vec::new();
        walk(&cwd, "", 0, &mut found);
        let shown: Vec<String> = found
            .iter()
            .filter(|(p, dir)| !dir && PREVIEW_EXT.iter().any(|e| p.to_lowercase().ends_with(e)))
            .take(48)
            .map(|(p, _)| format!("`{p}`"))
            .collect();
        if !shown.is_empty() {
            notes.push(format!("\n\nFiles to look at: {}.", shown.join(", ")));
        }
        notes.push(format!(
            "\n\nI read `{source}` and tidied `README.md`; the plan is in `notes/plan.md`.\n\n\
             The chart: ![chart](docs/chart.png)\n\n\
             A remote picture stays text: ![remote](https://example.com/chart.png)\n\n\
             The energy is $E = mc^2$, and\n\n$$\\int_0^1 x^2\\,dx = \\frac{{1}}{{3}}$$\n\n\
             A formula that tries a link stays text: $\\href{{javascript:alert(1)}}{{click}}$\n"
        ));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn suggestions_match_in_order_shortest_first() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(tmp.path().join("src")).unwrap();
        std::fs::create_dir_all(tmp.path().join("node_modules/x")).unwrap();
        std::fs::write(tmp.path().join("src/main.rs"), "").unwrap();
        std::fs::write(tmp.path().join("README.md"), "").unwrap();
        let v = file_suggestions(tmp.path(), "srma");
        assert_eq!(v["suggestions"], json!([{ "path": "src/main.rs", "type": "file" }]));
        let all = file_suggestions(tmp.path(), "");
        let paths: Vec<&str> =
            all["suggestions"].as_array().unwrap().iter().map(|r| r["path"].as_str().unwrap()).collect();
        assert_eq!(paths, ["src/", "README.md", "src/main.rs"]);
    }
}
