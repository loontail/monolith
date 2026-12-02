//! Structured tool results: bounded projections of a `user` message's `tool_use_result`,
//! stored as `toolCallFinished.structured`.
//!
//! - **Version-tagged.** Every projection is `{ v: STRUCTURED_VERSION, kind, tool, ... }`.
//!   `v` names this projection schema, not the CLI version; a reader that sees a newer `v`
//!   ignores the field.
//! - **Tolerant.** A field of the wrong type is left out; a shape whose discriminator this
//!   version does not know (a new `type` or `status`, a missing required key, a non-object)
//!   is dropped without an error, and the row keeps its text result.
//! - **Bounded.** Strings are cleaned ([`clean_text`]) and cut ([`MAX_STRING`],
//!   [`MAX_LIST_STRING`]); lists are capped ([`MAX_LIST`], MCP links at
//!   [`MAX_RESOURCE_LINKS`]); an edit's `structuredPatch` keeps at most [`MAX_PATCH_BYTES`]
//!   of line text and says so (`patchTruncated`); a projection larger than
//!   [`MAX_STRUCTURED_BYTES`] is dropped.
//! - **Never** kept: file contents (`content`, `originalFile`, `oldString`/`newString`,
//!   notebook files), base64 data (images are stored by hash, `crate::attachments`), prompts
//!   (Agent, Cron), `transcriptDir`, `outputDir`, stdout (it is the text result already).
//!
//! No captured fixtures exist yet; each shape names its source
//! in a `// shape:` comment: TS is the cached `pages/agent-sdk__typescript.md` of 2026-11-22,
//! with line numbers.

use serde_json::{Map, Value, json};

use super::{clean_text, has_hidden, truncate};

/// The projection schema (`structured.v`).
pub const STRUCTURED_VERSION: u64 = 1;
/// Line text of an edit's `structuredPatch` kept per call.
pub const MAX_PATCH_BYTES: usize = 256 << 10;
/// A serialized projection larger than this is dropped.
pub const MAX_STRUCTURED_BYTES: usize = 320 << 10;
/// Paths, ids, summaries, messages.
pub const MAX_STRING: usize = 4 << 10;
/// Strings inside lists (jobs, tasks, links).
pub const MAX_LIST_STRING: usize = 512;
/// Rows of a list (cron jobs, tasks, `updatedFields`, models used).
pub const MAX_LIST: usize = 100;
/// MCP `resourceLinks` kept (the CLI keeps at most 50 itself, TS:1833).
pub const MAX_RESOURCE_LINKS: usize = 50;

/// One projection under construction.
struct Out(Map<String, Value>);

fn string(v: &Value, key: &str, max: usize) -> Option<Value> {
    let s = v.get(key)?.as_str()?;
    Some(Value::String(clean_text(truncate(s, max).0)))
}

fn number(v: &Value, key: &str) -> Option<Value> {
    let n = v.get(key)?;
    if n.as_u64().is_some() || n.as_i64().is_some() || n.as_f64().is_some_and(f64::is_finite) {
        Some(n.clone())
    } else {
        None
    }
}

fn count(v: &Value, key: &str) -> Option<u64> {
    v.get(key)?.as_u64()
}

fn boolean(v: &Value, key: &str) -> Option<Value> {
    v.get(key)?.as_bool().map(Value::Bool)
}

fn obj<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    v.get(key).filter(|o| o.is_object())
}

impl Out {
    fn new(kind: &str, tool: &str) -> Out {
        let mut m = Map::new();
        m.insert("v".into(), json!(STRUCTURED_VERSION));
        m.insert("kind".into(), json!(kind));
        m.insert("tool".into(), Value::String(clean_text(truncate(tool, MAX_LIST_STRING).0)));
        Out(m)
    }

    fn set(&mut self, key: &str, v: Option<Value>) -> &mut Out {
        if let Some(v) = v {
            self.0.insert(key.into(), v);
        }
        self
    }

    /// Copies string `from` of `r` as `to`.
    fn str_as(&mut self, r: &Value, from: &str, to: &str) -> &mut Out {
        self.set(to, string(r, from, MAX_STRING))
    }

    fn strs(&mut self, r: &Value, keys: &[&str]) -> &mut Out {
        for k in keys {
            self.str_as(r, k, k);
        }
        self
    }

    fn nums(&mut self, r: &Value, keys: &[&str]) -> &mut Out {
        for k in keys {
            self.set(k, number(r, k));
        }
        self
    }

    fn bools(&mut self, r: &Value, keys: &[&str]) -> &mut Out {
        for k in keys {
            self.set(k, boolean(r, k));
        }
        self
    }

    fn done(self) -> Value {
        Value::Object(self.0)
    }
}

/// A list of strings, each cut, at most [`MAX_LIST`].
fn string_list(v: Option<&Value>) -> Option<Value> {
    let a = v?.as_array()?;
    Some(Value::Array(
        a.iter()
            .filter_map(Value::as_str)
            .take(MAX_LIST)
            .map(|s| Value::String(clean_text(truncate(s, MAX_LIST_STRING).0)))
            .collect(),
    ))
}

/// The bounded projection of one tool's `tool_use_result`, or `None` for a shape this
/// version does not know (dropped without an error). `tool` is the name of the call's
/// `tool_use` block ("" when the call is not known).
pub fn project(tool: &str, r: &Value) -> Option<Value> {
    if !r.is_object() {
        return None;
    }
    let v = match tool {
        "Read" => read(tool, r),
        "Edit" | "MultiEdit" => edit(tool, r),
        "Write" => write(tool, r),
        "NotebookEdit" => notebook_edit(tool, r),
        "Bash" | "PowerShell" => shell(tool, r),
        "Agent" | "Task" => agent(tool, r),
        "Monitor" => monitor(tool, r),
        "Workflow" => workflow(tool, r),
        "CronCreate" | "CronDelete" | "CronList" => cron(tool, r),
        "ScheduleWakeup" => wakeup(tool, r),
        "TaskCreate" | "TaskUpdate" | "TaskList" | "TaskStop" => task(tool, r),
        "WebFetch" | "WebSearch" => web(tool, r),
        "ToolSearch" => tool_search(tool, r),
        t if t.starts_with("mcp__") => mcp(tool, r),
        _ => None,
    }?;
    let size = serde_json::to_vec(&v).map(|b| b.len()).unwrap_or(usize::MAX);
    (size <= MAX_STRUCTURED_BYTES).then_some(v)
}

/// The image data of a Read of an image file: `(media type, base64)`.
// shape: TS:4329-4342 (`FileReadOutput` `type: "image"`, `file.base64`, `file.type`).
pub fn read_image(r: &Value) -> Option<(&str, &str)> {
    if r.get("type")?.as_str()? != "image" {
        return None;
    }
    let file = obj(r, "file")?;
    Some((file.get("type")?.as_str()?, file.get("base64")?.as_str()?))
}

// shape: TS:4316-4383 (`FileReadOutput`, discriminated on `type`).
fn read(tool: &str, r: &Value) -> Option<Value> {
    let kind = r.get("type")?.as_str()?;
    let file = obj(r, "file")?;
    let mut o = Out::new("read", tool);
    match kind {
        "text" => {
            o.set("type", Some(json!("text")));
            o.strs(file, &["filePath"]).nums(file, &["startLine", "numLines", "totalLines"]);
            o.bools(file, &["truncatedByTokenCap"]);
        }
        "image" => {
            o.set("type", Some(json!("image")));
            o.str_as(file, "type", "mediaType").nums(file, &["originalSize"]);
            if let Some(d) = obj(file, "dimensions") {
                let mut dims = Out(Map::new());
                dims.nums(d, &["originalWidth", "originalHeight", "displayWidth", "displayHeight"]);
                o.set("dimensions", Some(dims.done()));
            }
        }
        "notebook" => {
            o.set("type", Some(json!("notebook")));
            o.strs(file, &["filePath"]);
            o.set("cells", file.get("cells").and_then(Value::as_array).map(|c| json!(c.len())));
        }
        "pdf" => {
            o.set("type", Some(json!("pdf")));
            o.strs(file, &["filePath"]).nums(file, &["originalSize"]);
        }
        "parts" => {
            // `outputDir` is the CLI's own extraction folder: not kept.
            o.set("type", Some(json!("parts")));
            o.strs(file, &["filePath"]).nums(file, &["originalSize", "count"]);
            o.nums(r, &["firstPage"]);
        }
        "file_unchanged" => {
            o.set("type", Some(json!("unchanged")));
            o.strs(file, &["filePath"]);
            o.set("source", string(r, "source", MAX_LIST_STRING));
        }
        _ => return None,
    }
    Some(o.done())
}

/// `structuredPatch` within [`MAX_PATCH_BYTES`] of line text: whole hunks while they fit,
/// the hunk that crosses the cap cut at a line, nothing after it. Returns the hunks,
/// whether anything was cut, the line bytes of the whole patch and whether a line holds a
/// hidden character.
// shape: TS:4288-4294 (`structuredPatch: { oldStart, oldLines, newStart, newLines, lines }[]`).
fn patch(v: &Value) -> Option<(Vec<Value>, bool, usize, bool)> {
    let hunks = v.as_array()?;
    let mut out = Vec::new();
    let mut used = 0usize;
    let mut total = 0usize;
    let mut cut = false;
    let mut hidden = false;
    for h in hunks {
        let (Some(lines), Some(old_start), Some(new_start)) =
            (h.get("lines").and_then(Value::as_array), count(h, "oldStart"), count(h, "newStart"))
        else {
            continue;
        };
        let lines: Vec<&str> = lines.iter().filter_map(Value::as_str).collect();
        total += lines.iter().map(|l| l.len() + 1).sum::<usize>();
        if cut {
            continue;
        }
        let mut kept = Vec::new();
        for l in &lines {
            if used + l.len() + 1 > MAX_PATCH_BYTES {
                cut = true;
                break;
            }
            used += l.len() + 1;
            let line = Value::String((*l).to_string());
            hidden |= has_hidden(&line);
            kept.push(line);
        }
        if kept.is_empty() && cut {
            continue;
        }
        out.push(json!({
            "oldStart": old_start,
            "oldLines": count(h, "oldLines").unwrap_or(0),
            "newStart": new_start,
            "newLines": count(h, "newLines").unwrap_or(0),
            "lines": kept,
        }));
    }
    Some((out, cut, total, hidden))
}

/// The patch and the `gitDiff` counts of an Edit or a Write.
fn patch_fields(o: &mut Out, r: &Value) {
    if let Some((hunks, cut, total, hidden)) = r.get("structuredPatch").and_then(patch) {
        o.set("patch", Some(Value::Array(hunks)));
        o.set("patchBytes", Some(json!(total)));
        if cut {
            o.set("patchTruncated", Some(Value::Bool(true)));
        }
        if hidden {
            o.set("hiddenCharacters", Some(Value::Bool(true)));
        }
    }
    // shape: TS:4297-4305 (`gitDiff`): the counts, never its `patch` text.
    if let Some(g) = obj(r, "gitDiff") {
        let mut d = Out(Map::new());
        d.set("status", string(g, "status", MAX_LIST_STRING));
        d.nums(g, &["additions", "deletions", "changes"]);
        o.set("gitDiff", Some(d.done()));
    }
}

// shape: TS:4283-4306 (`FileEditOutput`). MultiEdit is not in the 2.1.330 typings
// (TS:4061-4102 lists no MultiEditOutput); its result is read as the same shape.
fn edit(tool: &str, r: &Value) -> Option<Value> {
    r.get("filePath")?.as_str()?;
    r.get("structuredPatch")?.as_array()?;
    let mut o = Out::new("edit", tool);
    o.strs(r, &["filePath"]).bools(r, &["userModified", "replaceAll"]);
    o.set("edits", r.get("edits").and_then(Value::as_array).map(|e| json!(e.len())));
    patch_fields(&mut o, r);
    Some(o.done())
}

// shape: TS:4392-4421 (`FileWriteOutput`; `type` "create" | "update").
fn write(tool: &str, r: &Value) -> Option<Value> {
    let kind = r.get("type")?.as_str()?;
    if !matches!(kind, "create" | "update") {
        return None;
    }
    r.get("filePath")?.as_str()?;
    let mut o = Out::new("write", tool);
    o.set("type", Some(json!(kind)));
    o.strs(r, &["filePath"]).bools(r, &["userModified"]);
    patch_fields(&mut o, r);
    Some(o.done())
}

// shape: TS:4486-4497 (`NotebookEditOutput`): no `original_file`/`updated_file`; the
// cell sources are cut like any text.
fn notebook_edit(tool: &str, r: &Value) -> Option<Value> {
    r.get("notebook_path")?.as_str()?;
    let mut o = Out::new("notebookEdit", tool);
    o.str_as(r, "notebook_path", "notebookPath")
        .str_as(r, "cell_id", "cellId")
        .str_as(r, "cell_type", "cellType")
        .str_as(r, "edit_mode", "editMode")
        .strs(r, &["language", "error"]);
    for (from, to) in [("new_source", "newSource"), ("old_source", "oldSource")] {
        if let Some(s) = r.get(from).and_then(Value::as_str) {
            let (kept, cut) = truncate(s, MAX_STRING * 4);
            o.set(to, Some(Value::String(clean_text(kept))));
            if cut {
                o.set(&format!("{to}Truncated"), Some(Value::Bool(true)));
            }
        }
    }
    Some(o.done())
}

// shape: TS:4237-4246 (`BashOutput.gitOperation`).
fn git_operation(g: &Value) -> Value {
    let mut o = Out(Map::new());
    if let Some(c) = obj(g, "commit") {
        let mut x = Out(Map::new());
        x.set("sha", string(c, "sha", MAX_LIST_STRING))
            .set("kind", string(c, "kind", MAX_LIST_STRING))
            .set("branch", string(c, "branch", MAX_LIST_STRING));
        o.set("commit", Some(x.done()));
    }
    if let Some(p) = obj(g, "push") {
        let mut x = Out(Map::new());
        x.set("branch", string(p, "branch", MAX_LIST_STRING));
        o.set("push", Some(x.done()));
    }
    if let Some(b) = obj(g, "branch") {
        let mut x = Out(Map::new());
        x.set("ref", string(b, "ref", MAX_LIST_STRING)).set("action", string(b, "action", MAX_LIST_STRING));
        o.set("branch", Some(x.done()));
    }
    if let Some(p) = obj(g, "pr") {
        let mut x = Out(Map::new());
        x.nums(p, &["number"]);
        x.set("url", string(p, "url", MAX_LIST_STRING)).set("action", string(p, "action", MAX_LIST_STRING));
        o.set("pr", Some(x.done()));
    }
    o.done()
}

// shape: TS:4218-4262 (`BashOutput`). PowerShell has no output type of its own in the
// typings; tools-reference.md:472 says it has "the same fields as the Bash tool", so its
// result is read as the same shape. `persistedOutputPath` is kept as text for the row and
// never opened by Monolith.
fn shell(tool: &str, r: &Value) -> Option<Value> {
    if r.get("interrupted").and_then(Value::as_bool).is_none() && r.get("stdout").and_then(Value::as_str).is_none() {
        return None;
    }
    let mut o = Out::new("shell", tool);
    o.bools(
        r,
        &["interrupted", "backgroundedByUser", "noOutputExpected", "isImage", "backgroundEndsWithFinalResponse"],
    )
    .strs(r, &["backgroundTaskId", "returnCodeInterpretation", "persistedOutputPath", "backgroundCwdHint"])
    .nums(r, &["timedOutAfterMs", "persistedOutputSize"]);
    // The tool's own notices (TS:4255), not the command's stderr.
    if let Some(e) = r.get("stderr").and_then(Value::as_str).filter(|e| !e.is_empty()) {
        o.set("stderr", Some(Value::String(clean_text(truncate(e, MAX_STRING).0))));
    }
    o.set("gitOperation", obj(r, "gitOperation").map(git_operation));
    Some(o.done())
}

// shape: TS:4110-4190 (`AgentOutput`, discriminated on `status`); `prompt` and the
// report `content` are not kept (the report is the text result).
fn agent(tool: &str, r: &Value) -> Option<Value> {
    let status = r.get("status")?.as_str()?;
    let mut o = Out::new("agent", tool);
    o.set("status", Some(json!(status)));
    match status {
        "completed" => {
            r.get("agentId")?.as_str()?;
            o.strs(r, &["agentId", "agentType", "resolvedModel", "worktreePath", "worktreeBranch"])
                .nums(r, &["totalToolUseCount", "totalDurationMs", "totalTokens"]);
            o.set("modelsUsed", string_list(r.get("modelsUsed")));
            if let Some(u) = obj(r, "usage") {
                let mut x = Out(Map::new());
                x.set("input", number(u, "input_tokens"))
                    .set("output", number(u, "output_tokens"))
                    .set("cacheRead", number(u, "cache_read_input_tokens"))
                    .set("cacheWrite", number(u, "cache_creation_input_tokens"))
                    .set("thinking", u.get("output_tokens_details").and_then(|d| number(d, "thinking_tokens")));
                o.set("usage", Some(x.done()));
            }
            if let Some(t) = obj(r, "toolStats") {
                let mut x = Out(Map::new());
                x.nums(
                    t,
                    &[
                        "readCount",
                        "searchCount",
                        "bashCount",
                        "editFileCount",
                        "linesAdded",
                        "linesRemoved",
                        "otherToolCount",
                        "frameCount",
                    ],
                );
                o.set("toolStats", Some(x.done()));
            }
        }
        "async_launched" => {
            r.get("agentId")?.as_str()?;
            o.strs(r, &["agentId", "description", "resolvedModel"]);
            o.set("modelsUsed", string_list(r.get("modelsUsed")));
        }
        "remote_launched" => {
            r.get("taskId")?.as_str()?;
            o.strs(r, &["taskId", "sessionUrl", "description"]);
        }
        _ => return None,
    }
    Some(o.done())
}

// shape: TS:4269-4273 (`MonitorOutput`).
fn monitor(tool: &str, r: &Value) -> Option<Value> {
    r.get("taskId")?.as_str()?;
    let mut o = Out::new("monitor", tool);
    o.strs(r, &["taskId"]).nums(r, &["timeoutMs"]).bools(r, &["persistent"]);
    Some(o.done())
}

// shape: TS:4552-4581 (`WorkflowOutput`): everything but `transcriptDir`.
fn workflow(tool: &str, r: &Value) -> Option<Value> {
    let status = r.get("status")?.as_str()?;
    if !matches!(status, "async_launched" | "remote_launched") {
        return None;
    }
    r.get("taskId")?.as_str()?;
    let mut o = Out::new("workflow", tool);
    o.set("status", Some(json!(status)));
    o.strs(
        r,
        &["taskId", "taskType", "workflowName", "runId", "summary", "scriptPath", "sessionUrl", "warning", "error"],
    );
    Some(o.done())
}

// shape: TS:4793-4837 (`CronCreateOutput`, `CronDeleteOutput`, `CronListOutput`):
// everything but a job's `prompt`.
fn cron(tool: &str, r: &Value) -> Option<Value> {
    let mut o = Out::new("cron", tool);
    match tool {
        "CronCreate" => {
            r.get("id")?.as_str()?;
            o.strs(r, &["id", "humanSchedule"])
                .bools(r, &["recurring", "durable"])
                .nums(r, &["nextFireAt", "maxAgeMs"]);
        }
        "CronDelete" => {
            r.get("id")?.as_str()?;
            o.strs(r, &["id"]);
        }
        _ => {
            let jobs = r.get("jobs")?.as_array()?;
            let rows: Vec<Value> = jobs
                .iter()
                .filter(|j| j.get("id").and_then(Value::as_str).is_some())
                .take(MAX_LIST)
                .map(|j| {
                    let mut x = Out(Map::new());
                    for k in ["id", "cron", "humanSchedule"] {
                        x.set(k, string(j, k, MAX_LIST_STRING));
                    }
                    x.bools(j, &["recurring", "durable"]).nums(j, &["nextFireAt"]);
                    x.done()
                })
                .collect();
            o.set("total", Some(json!(jobs.len())));
            o.set("jobs", Some(Value::Array(rows)));
        }
    }
    Some(o.done())
}

// shape: TS:4844-4853 (`ScheduleWakeupOutput`; it carries no prompt).
fn wakeup(tool: &str, r: &Value) -> Option<Value> {
    number(r, "scheduledFor")?;
    let mut o = Out::new("wakeup", tool);
    o.nums(r, &["scheduledFor", "clampedDelaySeconds", "cancelledWakeups"]).bools(r, &["wasClamped", "stopped"]);
    Some(o.done())
}

// shape: TS:4625-4689 (`TaskCreateOutput`, `TaskUpdateOutput`, `TaskListOutput`) and
// TS:4471-4476 (`TaskStopOutput`).
fn task(tool: &str, r: &Value) -> Option<Value> {
    let mut o = Out::new("task", tool);
    match tool {
        "TaskCreate" => {
            let t = obj(r, "task")?;
            t.get("id")?.as_str()?;
            let mut x = Out(Map::new());
            x.set("id", string(t, "id", MAX_LIST_STRING)).set("subject", string(t, "subject", MAX_STRING));
            o.set("task", Some(x.done()));
        }
        "TaskUpdate" => {
            r.get("taskId")?.as_str()?;
            o.strs(r, &["taskId", "error"]).bools(r, &["success"]);
            o.set("updatedFields", string_list(r.get("updatedFields")));
            if let Some(c) = obj(r, "statusChange") {
                let mut x = Out(Map::new());
                x.set("from", string(c, "from", MAX_LIST_STRING)).set("to", string(c, "to", MAX_LIST_STRING));
                o.set("statusChange", Some(x.done()));
            }
        }
        "TaskList" => {
            let tasks = r.get("tasks")?.as_array()?;
            let rows: Vec<Value> = tasks
                .iter()
                .filter(|t| t.get("id").and_then(Value::as_str).is_some())
                .take(MAX_LIST)
                .map(|t| {
                    let mut x = Out(Map::new());
                    for k in ["id", "subject", "status", "owner"] {
                        x.set(k, string(t, k, MAX_LIST_STRING));
                    }
                    x.set("blockedBy", string_list(t.get("blockedBy")));
                    x.done()
                })
                .collect();
            o.set("total", Some(json!(tasks.len())));
            o.set("tasks", Some(Value::Array(rows)));
        }
        _ => {
            r.get("task_id")?.as_str()?;
            o.str_as(r, "task_id", "taskId").str_as(r, "task_type", "taskType").strs(r, &["message", "command"]);
        }
    }
    Some(o.done())
}

// shape: TS:1832 (`{ detachedToolCall: true }`: moved to the background, no second
// result follows), TS:4507-4519 (`WebFetchOutput`), TS:4531-4542 (`WebSearchOutput`).
fn web(tool: &str, r: &Value) -> Option<Value> {
    let mut o = Out::new("web", tool);
    if r.get("detachedToolCall").and_then(Value::as_bool) == Some(true) {
        o.set("detached", Some(Value::Bool(true)));
        return Some(o.done());
    }
    if tool == "WebFetch" {
        r.get("url")?.as_str()?;
        o.strs(r, &["url", "codeText"]).nums(r, &["code", "bytes", "durationMs"]);
    } else {
        r.get("query")?.as_str()?;
        o.strs(r, &["query"]).nums(r, &["durationSeconds", "searchCount"]);
        o.set("results", r.get("results").and_then(Value::as_array).map(|a| json!(a.len())));
    }
    Some(o.done())
}

// shape: 2.1.331, b2-resume and c4-enterworktree (`{ matches: string[], query,
// total_deferred_tools }`): the deferred tools it loaded, by name, whether it was asked for them
// by name (`select:`) or by words.
fn tool_search(tool: &str, r: &Value) -> Option<Value> {
    let matches = string_list(r.get("matches"))?;
    let mut o = Out::new("toolSearch", tool);
    o.set("matches", Some(matches)).strs(r, &["query"]);
    Some(o.done())
}

// shape: TS:1833-1835 (`resourceLinks`, `structuredContent`, `structuredContentOmitted`)
// and TS:5457-5468 (`SDKMcpResourceLink`). The links' `annotations` and the
// `structuredContent` object itself are not kept.
fn mcp(tool: &str, r: &Value) -> Option<Value> {
    let links = r.get("resourceLinks").and_then(Value::as_array);
    let omitted = r.get("structuredContentOmitted").and_then(Value::as_bool);
    let has_structured = r.get("structuredContent").is_some_and(Value::is_object);
    if links.is_none() && omitted.is_none() && !has_structured {
        return None;
    }
    let mut o = Out::new("mcp", tool);
    if let Some(links) = links {
        let rows: Vec<Value> = links
            .iter()
            .filter(|l| {
                l.get("uri").and_then(Value::as_str).is_some() && l.get("name").and_then(Value::as_str).is_some()
            })
            .take(MAX_RESOURCE_LINKS)
            .map(|l| {
                let mut x = Out(Map::new());
                for k in ["uri", "name", "title", "description", "mimeType"] {
                    x.set(k, string(l, k, MAX_LIST_STRING));
                }
                x.nums(l, &["size"]);
                x.done()
            })
            .collect();
        o.set("resourceLinks", Some(Value::Array(rows)));
    }
    o.set("structuredContentOmitted", omitted.map(Value::Bool));
    if has_structured {
        o.set("structuredContent", Some(Value::Bool(true)));
    }
    Some(o.done())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// The fixture shapes: each one built from the typings named in its `// shape:`
    /// comment above (no capture exists yet).
    fn fixture(name: &str) -> Value {
        match name {
            "read_text" => json!({ "type": "text", "file": {
                "filePath": "C:\\p\\src\\main.rs", "content": "fn main() {}\n", "numLines": 1, "startLine": 1,
                "totalLines": 120, "truncatedByTokenCap": false } }),
            "read_image" => json!({ "type": "image", "file": {
                "base64": "iVBORw0KGgo=", "type": "image/png", "originalSize": 48213,
                "dimensions": { "originalWidth": 1920, "originalHeight": 1080, "displayWidth": 1568, "displayHeight": 882 } } }),
            "read_notebook" => {
                json!({ "type": "notebook", "file": { "filePath": "C:\\p\\a.ipynb", "cells": [{}, {}, {}] } })
            }
            "read_pdf" => {
                json!({ "type": "pdf", "file": { "filePath": "C:\\p\\spec.pdf", "base64": "JVBERi0=", "originalSize": 90210 } })
            }
            "read_parts" => {
                json!({ "type": "parts", "file": { "filePath": "C:\\p\\spec.pdf", "originalSize": 90210, "count": 4,
                "outputDir": "C:\\Users\\<user>\\AppData\\Local\\Temp\\claude\\parts" }, "firstPage": 3 })
            }
            "read_unchanged" => {
                json!({ "type": "file_unchanged", "file": { "filePath": "C:\\p\\CLAUDE.md" }, "source": "seeded" })
            }
            "edit" => json!({ "filePath": "C:\\p\\a.rs", "oldString": "a", "newString": "b", "originalFile": "a\n",
                "structuredPatch": [{ "oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 1, "lines": ["-a", "+b"] }],
                "userModified": false, "replaceAll": false,
                "gitDiff": { "filename": "a.rs", "status": "modified", "additions": 1, "deletions": 1, "changes": 2, "patch": "@@ -1 +1 @@\n-a\n+b\n" } }),
            "multi_edit" => json!({ "filePath": "C:\\p\\a.rs", "edits": [{}, {}], "originalFileContents": "a\nb\n",
                "structuredPatch": [{ "oldStart": 1, "oldLines": 2, "newStart": 1, "newLines": 2, "lines": ["-a", "-b", "+c", "+d"] }],
                "userModified": true }),
            "write_create" => {
                json!({ "type": "create", "filePath": "C:\\p\\new.rs", "content": "x", "structuredPatch": [], "originalFile": null })
            }
            "write_update" => {
                json!({ "type": "update", "filePath": "C:\\p\\a.rs", "content": "y\n", "originalFile": "x\n",
                "structuredPatch": [{ "oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 1, "lines": ["-x", "+y"] }],
                "gitDiff": { "filename": "a.rs", "status": "modified", "additions": 1, "deletions": 1, "changes": 2, "patch": "..." },
                "userModified": false })
            }
            "notebook_edit" => {
                json!({ "new_source": "print(1)", "old_source": "print(0)", "cell_id": "c1", "cell_type": "code",
                "language": "python", "edit_mode": "replace", "notebook_path": "C:\\p\\a.ipynb",
                "original_file": "{...}", "updated_file": "{...}" })
            }
            "bash" => json!({ "stdout": "ok\n", "stderr": "Shell cwd was reset to C:\\p", "interrupted": false,
                "backgroundTaskId": "b1", "backgroundedByUser": true, "timedOutAfterMs": 120000,
                "returnCodeInterpretation": "No matches found", "persistedOutputPath": "C:\\Users\\<user>\\.claude\\tool-results\\x.txt",
                "persistedOutputSize": 400000,
                "gitOperation": { "commit": { "sha": "abc1234", "kind": "committed", "branch": "main" }, "push": { "branch": "main" },
                    "pr": { "number": 12, "url": "https://github.com/o/r/pull/12", "action": "created" } } }),
            "agent_completed" => json!({ "status": "completed", "agentId": "a1", "agentType": "Explore",
                "content": [{ "type": "text", "text": "report" }], "resolvedModel": "claude-haiku-5-5", "modelsUsed": ["m1", "m2"],
                "totalToolUseCount": 7, "totalDurationMs": 5400, "totalTokens": 9100,
                "usage": { "input_tokens": 9000, "output_tokens": 100, "cache_creation_input_tokens": null, "cache_read_input_tokens": 50,
                    "server_tool_use": null, "service_tier": "standard", "cache_creation": null, "output_tokens_details": { "thinking_tokens": 40 } },
                "toolStats": { "readCount": 3, "searchCount": 2, "bashCount": 1, "editFileCount": 1, "linesAdded": 10, "linesRemoved": 2, "otherToolCount": 0 },
                "prompt": "Find the README", "worktreePath": "C:\\p\\.claude\\worktrees\\a1", "worktreeBranch": "agent-a1" }),
            "agent_async" => {
                json!({ "status": "async_launched", "isAsync": true, "agentId": "a2", "description": "Map the crates",
                "resolvedModel": "claude-haiku-5-5", "prompt": "secret prompt", "outputFile": "C:\\t\\a2.output", "canReadOutputFile": true })
            }
            "agent_remote" => {
                json!({ "status": "remote_launched", "taskId": "t9", "sessionUrl": "https://claude.ai/code/session_1",
                "description": "Cloud run", "prompt": "secret prompt", "outputFile": "C:\\t\\t9.output" })
            }
            "monitor" => json!({ "taskId": "m1", "timeoutMs": 600000, "persistent": true }),
            "workflow" => {
                json!({ "status": "async_launched", "taskId": "w1", "taskType": "local_workflow", "workflowName": "review",
                "runId": "r1", "summary": "Reviews the diff", "transcriptDir": "C:\\Users\\<user>\\.claude\\wf", "scriptPath": "C:\\p\\wf.js",
                "warning": "local git state diverges" })
            }
            "cron_create" => {
                json!({ "id": "c1", "humanSchedule": "every 5 minutes", "recurring": true, "durable": false,
                "nextFireAt": 1795000000000_u64, "maxAgeMs": 2592000000_u64 })
            }
            "cron_delete" => json!({ "id": "c1" }),
            "cron_list" => json!({ "jobs": [{ "id": "c1", "cron": "*/5 * * * *", "humanSchedule": "every 5 minutes",
                "prompt": "secret prompt", "recurring": true, "durable": false, "nextFireAt": 1795000000000_u64 }] }),
            "wakeup" => {
                json!({ "scheduledFor": 1795000000000_u64, "clampedDelaySeconds": 60, "wasClamped": true, "stopped": false, "cancelledWakeups": 0 })
            }
            "task_create" => json!({ "task": { "id": "1", "subject": "Fix the bug" } }),
            "task_update" => {
                json!({ "success": true, "taskId": "1", "updatedFields": ["status"], "statusChange": { "from": "pending", "to": "in_progress" } })
            }
            "task_list" => {
                json!({ "tasks": [{ "id": "1", "subject": "Fix the bug", "status": "in_progress", "owner": "main", "blockedBy": ["2"] }] })
            }
            "task_stop" => {
                json!({ "message": "Stopped", "task_id": "b1", "task_type": "local_bash", "command": "npm run dev" })
            }
            "web_fetch" => {
                json!({ "bytes": 5120, "code": 200, "codeText": "OK", "result": "page text", "durationMs": 830, "url": "https://example.com/" })
            }
            "web_search" => {
                json!({ "query": "rust image crate", "results": [{ "tool_use_id": "s1", "content": [] }, "text"], "durationSeconds": 1.5, "searchCount": 1 })
            }
            "detached" => json!({ "detachedToolCall": true }),
            "tool_search" => {
                json!({ "matches": ["NotebookEdit", "NotebookRead"], "query": "notebook jupyter", "total_deferred_tools": 118 })
            }
            "mcp" => json!({ "content": [{ "type": "text", "text": "done" }],
                "resourceLinks": [{ "uri": "file:///p/out.png", "name": "out.png", "mimeType": "image/png", "size": 2048, "annotations": { "x": 1 } }, { "name": "no uri" }],
                "structuredContentOmitted": true }),
            other => panic!("no fixture {other}"),
        }
    }

    fn p(tool: &str, name: &str) -> Value {
        let v = project(tool, &fixture(name)).unwrap_or_else(|| panic!("{tool} {name} was dropped"));
        assert_eq!(v["v"], STRUCTURED_VERSION);
        assert_eq!(v["tool"], tool);
        v
    }

    #[test]
    fn read_projections_keep_metadata_only() {
        let t = p("Read", "read_text");
        assert_eq!(
            t,
            json!({ "v": 1, "kind": "read", "tool": "Read", "type": "text", "filePath": "C:\\p\\src\\main.rs",
                "startLine": 1, "numLines": 1, "totalLines": 120, "truncatedByTokenCap": false })
        );
        let i = p("Read", "read_image");
        assert_eq!(i["type"], "image");
        assert_eq!(i["mediaType"], "image/png");
        assert_eq!(i["originalSize"], 48213);
        assert_eq!(i["dimensions"]["displayWidth"], 1568);
        assert!(i.get("base64").is_none() && !i.to_string().contains("iVBOR"), "no image data");
        assert_eq!(read_image(&fixture("read_image")), Some(("image/png", "iVBORw0KGgo=")));
        assert_eq!(read_image(&fixture("read_text")), None);
        assert_eq!(p("Read", "read_notebook")["cells"], 3);
        let pdf = p("Read", "read_pdf");
        assert_eq!((pdf["type"].as_str(), pdf["originalSize"].as_u64()), (Some("pdf"), Some(90210)));
        assert!(!pdf.to_string().contains("JVBER"), "no PDF data");
        let parts = p("Read", "read_parts");
        assert_eq!((parts["count"].as_u64(), parts["firstPage"].as_u64()), (Some(4), Some(3)));
        assert!(parts.get("outputDir").is_none());
        let u = p("Read", "read_unchanged");
        assert_eq!((u["type"].as_str(), u["source"].as_str()), (Some("unchanged"), Some("seeded")));
    }

    #[test]
    fn edit_and_write_projections_keep_the_patch_and_counts() {
        let e = p("Edit", "edit");
        assert_eq!(e["kind"], "edit");
        assert_eq!(
            e["patch"],
            json!([{ "oldStart": 1, "oldLines": 1, "newStart": 1, "newLines": 1, "lines": ["-a", "+b"] }])
        );
        assert_eq!(e["patchBytes"], 6);
        assert_eq!(e["gitDiff"], json!({ "status": "modified", "additions": 1, "deletions": 1, "changes": 2 }));
        assert_eq!((e["userModified"].as_bool(), e["replaceAll"].as_bool()), (Some(false), Some(false)));
        assert!(e.get("patchTruncated").is_none());
        for gone in ["oldString", "newString", "originalFile"] {
            assert!(e.get(gone).is_none(), "{gone}");
        }
        let m = p("MultiEdit", "multi_edit");
        assert_eq!((m["edits"].as_u64(), m["userModified"].as_bool()), (Some(2), Some(true)));
        assert_eq!(m["patch"][0]["lines"].as_array().unwrap().len(), 4);
        let c = p("Write", "write_create");
        assert_eq!((c["type"].as_str(), c["patch"].as_array().map(Vec::len)), (Some("create"), Some(0)));
        let u = p("Write", "write_update");
        assert_eq!(u["type"], "update");
        assert_eq!(u["gitDiff"]["additions"], 1);
        assert!(u.get("content").is_none());
    }

    #[test]
    fn an_oversize_patch_is_cut_and_flagged() {
        let line = format!("+{}", "x".repeat(1023));
        let hunk = |start: u64| json!({ "oldStart": start, "oldLines": 0, "newStart": start, "newLines": 200, "lines": vec![line.clone(); 200] });
        let r = json!({ "filePath": "C:\\p\\big.txt", "structuredPatch": [hunk(1), hunk(201)], "userModified": false });
        let e = project("Edit", &r).unwrap();
        assert_eq!(e["patchTruncated"], true);
        assert_eq!(e["patchBytes"], 400 * 1025);
        let kept: usize = e["patch"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|h| h["lines"].as_array().unwrap())
            .map(|l| l.as_str().unwrap().len() + 1)
            .sum();
        assert!(kept <= MAX_PATCH_BYTES, "{kept}");
        assert_eq!(kept, MAX_PATCH_BYTES / 1025 * 1025, "cut at a line");
        assert_eq!(e["patch"].as_array().unwrap().len(), 2, "the second hunk is cut, not dropped");
        assert!(serde_json::to_vec(&e).unwrap().len() <= MAX_STRUCTURED_BYTES);
        // Hidden characters in a patch line are kept and flagged.
        let r =
            json!({ "filePath": "a", "structuredPatch": [{ "oldStart": 1, "newStart": 1, "lines": ["+a\u{202e}b"] }] });
        assert_eq!(project("Edit", &r).unwrap()["hiddenCharacters"], true);
    }

    #[test]
    fn notebook_and_shell_projections() {
        let n = p("NotebookEdit", "notebook_edit");
        assert_eq!(
            n,
            json!({ "v": 1, "kind": "notebookEdit", "tool": "NotebookEdit", "notebookPath": "C:\\p\\a.ipynb",
                "cellId": "c1", "cellType": "code", "editMode": "replace", "language": "python",
                "newSource": "print(1)", "oldSource": "print(0)" })
        );
        let b = p("Bash", "bash");
        assert_eq!(b["kind"], "shell");
        assert_eq!(b["backgroundTaskId"], "b1");
        assert_eq!(b["backgroundedByUser"], true);
        assert_eq!(b["timedOutAfterMs"], 120000);
        assert_eq!(b["interrupted"], false);
        assert_eq!(b["returnCodeInterpretation"], "No matches found");
        assert_eq!(b["persistedOutputPath"], "C:\\Users\\<user>\\.claude\\tool-results\\x.txt");
        assert_eq!(b["gitOperation"]["commit"], json!({ "sha": "abc1234", "kind": "committed", "branch": "main" }));
        assert_eq!(b["gitOperation"]["pr"]["number"], 12);
        assert!(b.get("stdout").is_none(), "stdout is the text result");
        let ps = project("PowerShell", &fixture("bash")).unwrap();
        assert_eq!((ps["kind"].as_str(), ps["tool"].as_str()), (Some("shell"), Some("PowerShell")));
    }

    #[test]
    fn agent_projections_by_status() {
        let c = p("Agent", "agent_completed");
        assert_eq!(c["status"], "completed");
        assert_eq!(c["agentId"], "a1");
        assert_eq!(c["totalTokens"], 9100);
        assert_eq!(c["usage"], json!({ "input": 9000, "output": 100, "cacheRead": 50, "thinking": 40 }));
        assert_eq!(c["toolStats"]["linesAdded"], 10);
        assert_eq!(c["resolvedModel"], "claude-haiku-5-5");
        assert_eq!(c["worktreePath"], "C:\\p\\.claude\\worktrees\\a1");
        assert_eq!(c["modelsUsed"], json!(["m1", "m2"]));
        for gone in ["prompt", "content"] {
            assert!(c.get(gone).is_none(), "{gone}");
        }
        let a = p("Agent", "agent_async");
        assert_eq!((a["status"].as_str(), a["agentId"].as_str()), (Some("async_launched"), Some("a2")));
        assert!(!a.to_string().contains("secret prompt"));
        let r = p("Task", "agent_remote");
        assert_eq!(r["status"], "remote_launched");
        assert_eq!(r["sessionUrl"], "https://claude.ai/code/session_1");
        assert!(!r.to_string().contains("secret prompt"));
    }

    #[test]
    fn background_work_projections() {
        assert_eq!(
            p("Monitor", "monitor"),
            json!({ "v": 1, "kind": "monitor", "tool": "Monitor", "taskId": "m1", "timeoutMs": 600000, "persistent": true })
        );
        let w = p("Workflow", "workflow");
        assert_eq!(w["workflowName"], "review");
        assert_eq!(w["runId"], "r1");
        assert!(w.get("transcriptDir").is_none());
        let cc = p("CronCreate", "cron_create");
        assert_eq!(
            (cc["humanSchedule"].as_str(), cc["maxAgeMs"].as_u64()),
            (Some("every 5 minutes"), Some(2_592_000_000))
        );
        assert_eq!(p("CronDelete", "cron_delete")["id"], "c1");
        let cl = p("CronList", "cron_list");
        assert_eq!(cl["jobs"][0]["cron"], "*/5 * * * *");
        assert_eq!(cl["total"], 1);
        assert!(!cl.to_string().contains("secret prompt"), "no prompt");
        let wk = p("ScheduleWakeup", "wakeup");
        assert_eq!((wk["wasClamped"].as_bool(), wk["clampedDelaySeconds"].as_u64()), (Some(true), Some(60)));
    }

    #[test]
    fn task_web_and_mcp_projections() {
        assert_eq!(p("TaskCreate", "task_create")["task"], json!({ "id": "1", "subject": "Fix the bug" }));
        let u = p("TaskUpdate", "task_update");
        assert_eq!(u["statusChange"], json!({ "from": "pending", "to": "in_progress" }));
        assert_eq!(u["updatedFields"], json!(["status"]));
        let l = p("TaskList", "task_list");
        assert_eq!(
            l["tasks"][0],
            json!({ "id": "1", "subject": "Fix the bug", "status": "in_progress", "owner": "main", "blockedBy": ["2"] })
        );
        let s = p("TaskStop", "task_stop");
        assert_eq!((s["taskId"].as_str(), s["taskType"].as_str()), (Some("b1"), Some("local_bash")));
        let f = p("WebFetch", "web_fetch");
        assert_eq!((f["code"].as_u64(), f["url"].as_str()), (Some(200), Some("https://example.com/")));
        assert!(f.get("result").is_none(), "the page text is the text result");
        assert_eq!(p("WebSearch", "web_search")["results"], 2);
        let ts = p("ToolSearch", "tool_search");
        assert_eq!(
            ts,
            json!({ "v": 1, "kind": "toolSearch", "tool": "ToolSearch", "matches": ["NotebookEdit", "NotebookRead"],
                "query": "notebook jupyter" })
        );
        for tool in ["WebFetch", "WebSearch"] {
            assert_eq!(project(tool, &fixture("detached")).unwrap()["detached"], true, "{tool}");
        }
        let m = p("mcp__browser__screenshot", "mcp");
        assert_eq!(
            m["resourceLinks"],
            json!([{ "uri": "file:///p/out.png", "name": "out.png", "mimeType": "image/png", "size": 2048 }]),
            "a link without a uri is dropped, annotations are not kept"
        );
        assert_eq!(m["structuredContentOmitted"], true);
        let many: Vec<Value> =
            (0..80).map(|i| json!({ "uri": format!("file:///{i}"), "name": format!("{i}") })).collect();
        let m = project("mcp__x__y", &json!({ "resourceLinks": many })).unwrap();
        assert_eq!(m["resourceLinks"].as_array().unwrap().len(), MAX_RESOURCE_LINKS);
    }

    #[test]
    fn unknown_shapes_are_dropped_without_an_error() {
        for (tool, v) in [
            ("Read", json!({ "type": "hologram", "file": {} })),
            ("Read", json!({ "type": "text" })),
            ("Edit", json!({ "filePath": 3 })),
            ("Write", json!({ "type": "append", "filePath": "a" })),
            ("Agent", json!({ "status": "teleported" })),
            ("Agent", json!({ "status": "completed" })),
            ("Workflow", json!({ "status": "done", "taskId": "x" })),
            ("Bash", json!({ "exit": 0 })),
            ("WebFetch", json!({ "detachedToolCall": false })),
            ("ToolSearch", json!({ "query": "select:Read" })),
            ("mcp__a__b", json!({ "content": "text only" })),
            ("FutureTool", json!({ "anything": true })),
            ("", json!({ "detachedToolCall": true })),
            ("Read", json!("Error: file not found")),
            ("Read", json!([1, 2])),
            ("Read", Value::Null),
        ] {
            assert_eq!(project(tool, &v), None, "{tool} {v}");
        }
        // Wrong field types are left out, the rest is kept.
        let r = json!({ "type": "text", "file": { "filePath": 7, "numLines": "ten", "startLine": 3 } });
        assert_eq!(
            project("Read", &r).unwrap(),
            json!({ "v": 1, "kind": "read", "tool": "Read", "type": "text", "startLine": 3 })
        );
    }

    #[test]
    fn strings_are_cleaned_and_cut_and_large_projections_dropped() {
        let r = json!({ "taskId": format!("a\u{202e}{}", "z".repeat(10_000)), "timeoutMs": 1 });
        let m = project("Monitor", &r).unwrap();
        let id = m["taskId"].as_str().unwrap();
        assert!(!id.contains('\u{202e}'));
        assert!(id.len() <= MAX_STRING);
        let jobs: Vec<Value> =
            (0..500).map(|i| json!({ "id": format!("{i}"), "humanSchedule": "x".repeat(2000) })).collect();
        let l = project("CronList", &json!({ "jobs": jobs })).unwrap();
        assert_eq!(l["jobs"].as_array().unwrap().len(), MAX_LIST);
        assert_eq!(l["total"], 500);
        assert!(serde_json::to_vec(&l).unwrap().len() <= MAX_STRUCTURED_BYTES);
    }
}
