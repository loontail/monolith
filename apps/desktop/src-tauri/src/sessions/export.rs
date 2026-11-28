//! "Export as Markdown": a chat's conversation from its stored events into a file
//! the user picks in the system save dialog. Only the UI's click reaches it, and the path
//! comes from the dialog, never from the UI. Nothing reaches a CLI.
//!
//! What goes in: a header (title, project, account, Claude Code session id, the export
//! time), each user message as a quote with its attachment names, the main conversation's
//! text, one line per tool call (its name and target), the compactions, and what the user
//! answered on a card as its record keeps it: questions with their answers,
//! denials with their reasons, a plan approved or kept with its feedback. Thinking, tool
//! results, the cards themselves and subagent output stay out. No hidden characters: every character
//! of the shared hidden set (`stream::hidden`, `fixtures/unicode/hidden-chars.json`) is
//! written as a visible `⟨U+XXXX⟩` token, and line endings are LF. Caps: one text at most
//! [`MAX_TEXT_BYTES`], the whole file at most [`MAX_EXPORT_BYTES`] (a last line says where
//! it stopped).

use std::collections::HashMap;

use monolith_adapter_claude::stream;
use monolith_core::{AnswerRecord, Event, EventKind, PermissionOutcome, Session, Timestamp};
use serde_json::Value;

/// The largest file an export writes.
pub(crate) const MAX_EXPORT_BYTES: usize = 8 << 20;
/// The longest text of one message or block in an export (the store keeps at most 1 MiB).
pub(crate) const MAX_TEXT_BYTES: usize = 1 << 20;
/// The longest tool target shown.
const MAX_TARGET_CHARS: usize = 200;

/// The facts of the header.
pub(crate) struct ExportMeta<'a> {
    pub session: &'a Session,
    pub project: &'a str,
    pub account: &'a str,
    pub exported_at: Timestamp,
}

/// Who wrote the current section.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Section {
    None,
    User,
    Claude,
}

/// Builds the Markdown, event by event, within the caps.
pub(crate) struct MarkdownExport {
    out: String,
    section: Section,
    /// The tool each card of the chat asked about, by its request id (a denial names it).
    asked: HashMap<String, String>,
    /// The caps cut the export.
    pub truncated: bool,
}

/// Every [`stream::hidden`] character as a visible token, CR and CRLF as LF.
pub(crate) fn visible(text: &str) -> String {
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    if !text.chars().any(stream::hidden) {
        return text;
    }
    let mut out = String::with_capacity(text.len() + 16);
    for c in text.chars() {
        if stream::hidden(c) {
            out.push_str(&format!("⟨U+{:04X}⟩", u32::from(c)));
        } else {
            out.push(c);
        }
    }
    out
}

/// `2026-11-24 10:32 UTC`.
fn utc(ts: Timestamp) -> String {
    let secs = ts.0.div_euclid(1000);
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Howard Hinnant's `civil_from_days`.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02} UTC", rem / 3600, (rem % 3600) / 60)
}

/// Inline code that survives backticks inside it.
fn code(text: &str) -> String {
    let longest = text.split(|c| c != '`').map(str::len).max().unwrap_or(0);
    let fence = "`".repeat(longest + 1);
    let pad = if text.starts_with('`') || text.ends_with('`') { " " } else { "" };
    format!("{fence}{pad}{text}{pad}{fence}")
}

/// One line of at most `max` characters (whitespace runs become one space).
fn one_line(text: &str, max: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        return flat;
    }
    let mut cut: String = flat.chars().take(max).collect();
    cut.push('…');
    cut
}

/// What a tool call works on: the first input field that names it.
fn target(input: &Value) -> Option<String> {
    const KEYS: &[&str] =
        &["file_path", "notebook_path", "command", "pattern", "url", "query", "path", "skill", "description", "prompt"];
    KEYS.iter().find_map(|k| input.get(*k).and_then(Value::as_str)).map(|t| one_line(t, MAX_TARGET_CHARS))
}

/// LF line endings (CRLF and lone CR become LF).
fn lf(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

fn capped(text: &str) -> (&str, bool) {
    stream::truncate(text, MAX_TEXT_BYTES)
}

impl MarkdownExport {
    pub(crate) fn new(meta: &ExportMeta<'_>) -> MarkdownExport {
        let title = if meta.session.title.trim().is_empty() { "Untitled chat" } else { meta.session.title.trim() };
        let mut out = format!("# {}\n\n", one_line(title, 200));
        out.push_str(&format!("- Project: {}\n", code(&one_line(meta.project, 500))));
        out.push_str(&format!("- Account: {}\n", one_line(meta.account, 200)));
        if let Some(v) = meta.session.current_vendor_session() {
            out.push_str(&format!("- Claude Code session: {}\n", code(&v.vendor_session_id)));
        }
        out.push_str(&format!("- Exported: {}\n", utc(meta.exported_at)));
        MarkdownExport { out, section: Section::None, asked: HashMap::new(), truncated: false }
    }

    /// Whether more may be added.
    pub(crate) fn full(&self) -> bool {
        self.truncated
    }

    fn push(&mut self, text: &str) {
        if self.truncated {
            return;
        }
        if self.out.len() + text.len() > MAX_EXPORT_BYTES {
            let room = MAX_EXPORT_BYTES.saturating_sub(self.out.len());
            self.out.push_str(stream::truncate(text, room).0);
            self.truncated = true;
            return;
        }
        self.out.push_str(text);
    }

    fn section(&mut self, section: Section) {
        if self.section == section {
            return;
        }
        self.section = section;
        self.push(match section {
            Section::User => "\n## You\n\n",
            Section::Claude => "\n## Claude\n\n",
            Section::None => "\n",
        });
    }

    /// One stored event; the kinds the export does not show are skipped.
    pub(crate) fn add(&mut self, e: &Event) {
        let p = &e.payload;
        let main = p.get("parentToolUseId").is_none_or(Value::is_null);
        match &e.kind {
            EventKind::UserPrompt => {
                let text = lf(p["text"].as_str().unwrap_or(""));
                let names: Vec<String> = p["attachments"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|a| a["name"].as_str())
                    .map(|n| one_line(n, 200))
                    .collect();
                if text.trim().is_empty() && names.is_empty() {
                    return;
                }
                self.section(Section::User);
                let (text, cut) = capped(text.trim_end());
                let mut quoted: String = text.lines().map(|l| format!("> {l}\n")).collect();
                if cut {
                    quoted.push_str(">\n> _(cut)_\n");
                }
                for n in names {
                    quoted.push_str(&format!(">\n> Attached: {}\n", code(&n)));
                }
                quoted.push('\n');
                self.push(&quoted);
            }
            EventKind::AgentText if main => {
                let text = lf(p["text"].as_str().unwrap_or(""));
                if text.trim().is_empty() || p["retracted"] == true {
                    return;
                }
                self.section(Section::Claude);
                let (text, cut) = capped(text.trim_end());
                let mut block = format!("{text}\n\n");
                if cut {
                    block.push_str("_(cut)_\n\n");
                }
                self.push(&block);
            }
            EventKind::ToolCallStarted if main => {
                let name = one_line(p["name"].as_str().unwrap_or("tool"), 100);
                self.section(Section::Claude);
                let line = match target(&p["input"]) {
                    Some(t) => format!("- {name}: {}\n\n", code(&t)),
                    None => format!("- {name}\n\n"),
                };
                self.push(&line);
            }
            EventKind::InteractionOpened => {
                let request = &p["request"];
                if let Some(id) = request["id"].as_str() {
                    let tool = request["payload"]["toolName"].as_str().or_else(|| request["title"].as_str());
                    self.asked.insert(id.to_string(), one_line(tool.unwrap_or("tool"), 100));
                }
            }
            EventKind::InteractionAnswered => {
                // Older events have no record: they write nothing.
                let Ok(record) = serde_json::from_value::<AnswerRecord>(p["record"].clone()) else { return };
                let tool = p["requestId"].as_str().and_then(|id| self.asked.get(id)).cloned();
                self.record(&record, tool.as_deref());
            }
            EventKind::CompactionFinished => {
                self.section(Section::None);
                let line = if p["failed"] == true {
                    "_The conversation could not be compacted._\n"
                } else {
                    "_The conversation was compacted here._\n"
                };
                self.push(line);
            }
            _ => {}
        }
    }

    /// What the user answered: the questions with their answers, a denial with its reason, a
    /// plan approved or kept with its feedback. Other answers show in the conversation itself.
    fn record(&mut self, record: &AnswerRecord, tool: Option<&str>) {
        let block = match record {
            AnswerRecord::Question { answers, .. } => {
                let mut block = String::from("Answers:\n\n");
                for a in answers {
                    let chosen: Vec<&str> = a.chosen.iter().map(|c| c.text.as_str()).collect();
                    let answer =
                        if chosen.is_empty() { "_Skipped_".to_string() } else { one_line(&chosen.join(", "), 2000) };
                    block.push_str(&format!("- {}: {answer}\n", one_line(&a.question, 2000)));
                }
                block.push('\n');
                block
            }
            AnswerRecord::Permission { outcome: PermissionOutcome::Deny, note, .. } => {
                let what = tool.map(code).unwrap_or_else(|| "a request".to_string());
                match note {
                    Some(note) => format!("Denied {what}: {}\n\n", one_line(note, 2000)),
                    None => format!("Denied {what}\n\n"),
                }
            }
            AnswerRecord::Plan { approved: true, .. } => "Approved the plan\n\n".to_string(),
            AnswerRecord::Plan { approved: false, note: Some(note), .. } => {
                format!("Kept planning: {}\n\n", one_line(note, 2000))
            }
            AnswerRecord::Plan { approved: false, note: None, .. } => "Kept planning\n\n".to_string(),
            AnswerRecord::Permission { .. } | AnswerRecord::Elicitation { .. } => return,
        };
        self.section(Section::User);
        self.push(&block);
    }

    /// The finished Markdown, with no hidden character left.
    pub(crate) fn finish(mut self) -> String {
        if self.truncated {
            self.out.push_str(&format!(
                "\n\n_The export stops here: the chat is longer than {} MiB._\n",
                MAX_EXPORT_BYTES >> 20
            ));
        }
        visible(&self.out)
    }
}

/// A file name for the save dialog from the chat's title: [`safe_file_name`] with `.md`.
pub(crate) fn file_name(title: &str) -> String {
    safe_file_name(title, "chat", "md")
}

/// A file name for the save dialog from `title`: no characters Windows refuses, no reserved device
/// names, at most 80 characters, then `.<extension>`; `fallback` when nothing is left of it.
pub(crate) fn safe_file_name(title: &str, fallback: &str, extension: &str) -> String {
    let mut name: String = title
        .chars()
        .map(|c| if c.is_control() || stream::hidden(c) || "<>:\"/\\|?*".contains(c) { '-' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    name = name.trim_matches(|c: char| c == '.' || c == ' ' || c == '-').chars().take(80).collect();
    let name = name.trim_end_matches(['.', ' ']).to_string();
    let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit());
    match (name.is_empty(), reserved) {
        (true, _) => format!("{fallback}.{extension}"),
        (false, true) => format!("{fallback}-{name}.{extension}"),
        (false, false) => format!("{name}.{extension}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use monolith_core::{EventSource, ProfileId, ProjectId, ProviderId, SessionId, SessionStatus, VendorSessionRef};

    fn session(title: &str) -> Session {
        Session {
            id: SessionId::new("s1"),
            provider_id: ProviderId::new("claude"),
            profile_id: ProfileId::new("ab12cd34"),
            project_id: ProjectId::new("p1"),
            worktree_id: None,
            vendor_sessions: vec![VendorSessionRef {
                vendor_session_id: "0b3f6d2e-6a4b-4f2c-9c1e-2d7a8b9c0d1e".into(),
                transcript_path: None,
                started_at: Timestamp(1),
                profile_id: None,
            }],
            title: title.into(),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: None,
            fork: None,
            moves: Vec::new(),
        }
    }

    fn event(kind: EventKind, payload: Value) -> Event {
        Event::new(SessionId::new("s1"), Timestamp(1), kind, EventSource::App, payload)
    }

    fn render(title: &str, events: &[Event]) -> (String, bool) {
        let s = session(title);
        let meta = ExportMeta { session: &s, project: r"C:\src\demo", account: "Work", exported_at: Timestamp(0) };
        let mut x = MarkdownExport::new(&meta);
        for e in events {
            x.add(e);
        }
        let truncated = x.truncated;
        (x.finish(), truncated)
    }

    /// Every code point of the shared fixture (the set `stream::hidden` and the UI test).
    fn hidden_fixture() -> Vec<char> {
        let doc: Value =
            serde_json::from_str(include_str!("../../../../../fixtures/unicode/hidden-chars.json")).unwrap();
        doc["ranges"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|r| {
                let (a, b) = (r[0].as_u64().unwrap() as u32, r[1].as_u64().unwrap() as u32);
                (a..=b).filter_map(char::from_u32).collect::<Vec<_>>()
            })
            .collect()
    }

    #[test]
    fn the_conversation_becomes_markdown_with_its_header() {
        let (md, truncated) = render(
            "Fix the build",
            &[
                event(
                    EventKind::UserPrompt,
                    serde_json::json!({ "text": "Why does it fail?\nSee the log.", "attachments": [{ "kind": "image", "name": "log.png" }] }),
                ),
                event(EventKind::AgentThinking, serde_json::json!({ "text": "secret plan" })),
                event(
                    EventKind::ToolCallStarted,
                    serde_json::json!({ "name": "Bash", "input": { "command": "cargo test" } }),
                ),
                event(EventKind::ToolCallFinished, serde_json::json!({ "result": { "text": "ok, 41 tests" } })),
                event(EventKind::AgentText, serde_json::json!({ "text": "It **passes** now." })),
                event(
                    EventKind::ToolCallStarted,
                    serde_json::json!({ "name": "Read", "input": { "file_path": "a.rs" }, "parentToolUseId": "toolu_1" }),
                ),
                event(EventKind::CompactionFinished, serde_json::json!({ "trigger": "manual" })),
                event(EventKind::UserPrompt, serde_json::json!({ "text": "/recap" })),
            ],
        );
        assert!(!truncated);
        assert!(md.starts_with("# Fix the build\n\n- Project: `C:\\src\\demo`\n- Account: Work\n"), "{md}");
        assert!(md.contains("- Exported: 1970-01-01 00:00 UTC\n"), "{md}");
        assert!(md.contains("## You\n\n> Why does it fail?\n> See the log.\n>\n> Attached: `log.png`\n"), "{md}");
        assert!(md.contains("## Claude\n\n- Bash: `cargo test`\n\nIt **passes** now.\n"), "{md}");
        assert!(md.contains("_The conversation was compacted here._"));
        assert!(md.ends_with("## You\n\n> /recap\n\n"), "{md}");
        for left_out in ["secret plan", "ok, 41 tests", "a.rs"] {
            assert!(!md.contains(left_out), "{left_out}: thinking, results and subagents stay out");
        }
    }

    #[test]
    fn questions_go_with_their_answers_and_denials_with_their_reasons() {
        let opened = |id: &str, tool: &str| {
            event(
                EventKind::InteractionOpened,
                serde_json::json!({ "request": { "id": id, "title": tool, "payload": { "toolName": tool } } }),
            )
        };
        let answered = |id: &str, record: Value| {
            event(EventKind::InteractionAnswered, serde_json::json!({ "requestId": id, "record": record }))
        };
        let (md, _) = render(
            "t",
            &[
                opened("r1", "AskUserQuestion"),
                answered(
                    "r1",
                    serde_json::json!({ "kind": "question", "skipped": false, "note": null, "answers": [
                        { "question": "Which color?", "header": null, "chosen": [{ "text": "Teal", "own": true }] },
                        { "question": "Which size?", "header": null, "chosen": [] }
                    ] }),
                ),
                opened("r2", "Bash"),
                answered(
                    "r2",
                    serde_json::json!({ "kind": "permission", "outcome": "deny", "rule": null, "scope": null, "note": "Run only the unit tests" }),
                ),
                opened("r3", "Bash"),
                answered(
                    "r3",
                    serde_json::json!({ "kind": "permission", "outcome": "allowOnce", "rule": null, "scope": null, "note": null }),
                ),
                answered(
                    "r4",
                    serde_json::json!({ "kind": "plan", "approved": false, "mode": null, "note": "Split step 2." }),
                ),
                // Older events without a record write nothing.
                answered("r5", Value::Null),
            ],
        );
        assert!(md.contains("## You\n\nAnswers:\n\n- Which color?: Teal\n- Which size?: _Skipped_\n\n"), "{md}");
        assert!(md.contains("Denied `Bash`: Run only the unit tests\n\n"), "{md}");
        assert!(md.contains("Kept planning: Split step 2.\n"), "{md}");
        assert_eq!(md.matches("Denied").count(), 1, "an allowed one is no denial: {md}");
    }

    #[test]
    fn an_export_holds_no_hidden_character() {
        let hidden = hidden_fixture();
        assert!(hidden.len() > 300, "the fixture was read");
        let all: String = hidden.iter().collect();
        let (md, _) = render(
            &format!("ti\u{202e}tle{all}"),
            &[
                event(EventKind::UserPrompt, serde_json::json!({ "text": format!("a{all}b\r\nnext\rline") })),
                event(EventKind::AgentText, serde_json::json!({ "text": format!("x\u{200b}y{all}") })),
                event(
                    EventKind::ToolCallStarted,
                    serde_json::json!({ "name": "Bash", "input": { "command": "rm\u{2066} -rf" } }),
                ),
            ],
        );
        let found: Vec<char> = md.chars().filter(|c| hidden.contains(c) || stream::hidden(*c)).collect();
        assert!(found.is_empty(), "hidden characters left: {found:?}");
        assert!(!md.contains('\r'), "LF only");
        assert!(md.contains("x⟨U+200B⟩y"), "shown, not dropped");
        assert!(md.contains("rm⟨U+2066⟩ -rf"));
        assert!(md.contains("> next\n> line"));
    }

    #[test]
    fn an_export_respects_its_caps() {
        // One block over the text cap is cut and says so.
        let long = "word ".repeat(MAX_TEXT_BYTES / 5 + 10);
        let (md, truncated) = render("t", &[event(EventKind::AgentText, serde_json::json!({ "text": long }))]);
        assert!(!truncated);
        assert!(md.len() < MAX_TEXT_BYTES + 4096, "{}", md.len());
        assert!(md.contains("_(cut)_"));
        // Many blocks stop at the file cap, with a last line.
        let block = event(EventKind::AgentText, serde_json::json!({ "text": "y".repeat(MAX_TEXT_BYTES - 64) }));
        let many: Vec<Event> = (0..12).map(|_| block.clone()).collect();
        let (md, truncated) = render("t", &many);
        assert!(truncated);
        assert!(md.len() <= MAX_EXPORT_BYTES + 200, "{}", md.len());
        assert!(md.ends_with("_The export stops here: the chat is longer than 8 MiB._\n"));
    }

    #[test]
    fn file_names_are_safe_on_windows() {
        assert_eq!(file_name("Fix the build"), "Fix the build.md");
        assert_eq!(file_name(r#"a<b>c:d"e/f\g|h?i*j"#), "a-b-c-d-e-f-g-h-i-j.md");
        assert_eq!(file_name("  ...  "), "chat.md");
        assert_eq!(file_name(""), "chat.md");
        assert_eq!(file_name("con"), "chat-con.md");
        assert_eq!(file_name("COM1.txt"), "chat-COM1.txt.md");
        assert_eq!(file_name("ti\u{202e}tle"), "ti-tle.md");
        assert_eq!(file_name(&"x".repeat(300)).chars().count(), 83);
        assert_eq!(safe_file_name("login resize", "image", "png"), "login resize.png");
        assert_eq!(safe_file_name("", "image", "jpg"), "image.jpg");
        assert_eq!(safe_file_name("nul", "image", "gif"), "image-nul.gif");
        assert_eq!(code("a`b"), "``a`b``");
        assert_eq!(code("`x"), "`` `x ``");
    }
}
