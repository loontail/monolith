//! Hand-off: a new chat in another
//! account whose first message is a summary of this one, which the user reads, edits and sends.
//! Nothing of the source's conversation goes to the other account but what the user sends; the
//! source stays as it is and can go on.
//!
//! - `session_handoff_draft(sessionId, target)` (a read): the summary, built from the chat's stored
//!   events (and its branch history) without any model call: the goal, what is done, what is next,
//!   and the branch. No tool output, thinking, attachment or path outside the project is in it.
//! - `session_start(…, handoffFrom)`: the new chat in the same project and worktree, under the
//!   organization gate; the source gets the `handedOff` divider, which opens the new chat, and
//!   the new chat's lineage names the source without any of its events.

use std::path::{Component, Path};

use monolith_adapter_claude::stream::clean_text;
use monolith_core::{ForkKind, ForkOrigin};

use super::*;
use crate::profiles::{SignInState, view_of};

/// The longest summary paragraph.
const MAX_SUMMARY: usize = 1800;
/// The goal's sentence and the last answer's paragraph.
const MAX_GOAL: usize = 200;
const MAX_ANSWER: usize = 400;
/// Files named at most in "Changed n files: …".
const MAX_FILES: usize = 6;
/// Events read for a summary (the chat's own and its parents').
const MAX_EVENTS: u32 = 100_000;

/// What the hand-off dialog starts with.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HandOffDraft {
    pub text: String,
    /// The chat is still working: the summary covers what is done so far.
    pub working: bool,
}

/// `text` cut at `max` characters, on a word where there is one, with "…".
fn cut(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let head: String = text.chars().take(max.saturating_sub(1)).collect();
    let at = head.rfind(char::is_whitespace).filter(|i| *i > max / 2).unwrap_or(head.len());
    format!("{}…", head[..at].trim_end())
}

/// The first sentence of `text` (its first line, up to a `.`, `!` or `?` that ends a word).
fn first_sentence(text: &str, max: usize) -> String {
    let line = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    let mut end = line.len();
    for (i, c) in line.char_indices() {
        if matches!(c, '.' | '!' | '?') && line[i + c.len_utf8()..].starts_with(char::is_whitespace) {
            end = i + c.len_utf8();
            break;
        }
    }
    cut(&line[..end], max)
}

/// The first paragraph of an answer, without code.
fn first_paragraph(text: &str, max: usize) -> String {
    let para = text
        .split("\n\n")
        .map(str::trim)
        .find(|p| !p.is_empty() && !p.starts_with("```"))
        .unwrap_or("")
        .lines()
        .map(str::trim)
        .collect::<Vec<_>>()
        .join(" ");
    cut(&para, max)
}

/// The sentence ends with its own mark.
fn sentence(text: &str) -> String {
    let t = text.trim();
    if t.ends_with(['.', '!', '?', '…', ':']) { t.to_string() } else { format!("{t}.") }
}

/// A checklist item: its text, done or not.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Item {
    text: String,
    done: bool,
}

/// What a summary is built from, read out of the stored events.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Facts {
    prompts: Vec<String>,
    /// A user message after the last finished turn.
    unanswered: Option<String>,
    last_answer: Option<String>,
    checklist: Vec<Item>,
    /// Files the agent wrote, relative to the project, in the order first written.
    files: Vec<String>,
}

/// The tool calls that write a file, and the input that names it.
fn written(name: &str, input: &serde_json::Value) -> Option<String> {
    let key = match name {
        "Write" | "Edit" | "MultiEdit" => "file_path",
        "NotebookEdit" => "notebook_path",
        _ => return None,
    };
    input.get(key).and_then(serde_json::Value::as_str).map(str::to_string)
}

/// `path` relative to the project folder `root`, or `None` when it is outside it. The two compare
/// one component at a time, regardless of case; what is left is the path's own components, as the
/// agent named them (a lowercased copy may differ in length, so nothing indexes the original by it).
fn in_project(path: &str, root: &Path) -> Option<String> {
    let path = Path::new(path);
    let name = |c: Component<'_>| c.as_os_str().to_string_lossy().to_lowercase();
    let mut parts = path.components();
    if path.is_absolute() {
        for want in root.components().filter(|c| !matches!(c, Component::CurDir)) {
            let have = parts.by_ref().find(|c| !matches!(c, Component::CurDir))?;
            if name(have) != name(want) {
                return None;
            }
        }
    }
    let mut rel = Vec::new();
    for c in parts {
        match c {
            Component::Normal(part) => rel.push(part.to_string_lossy().into_owned()),
            Component::CurDir => {}
            _ => return None,
        }
    }
    (!rel.is_empty()).then(|| rel.join("/"))
}

impl Facts {
    /// Reads the events of a chat (oldest first; its parents' before its own).
    pub(crate) fn read(events: &[Event], project: &Path) -> Facts {
        let mut facts = Facts::default();
        let mut started: std::collections::HashMap<String, Option<String>> = std::collections::HashMap::new();
        for e in events {
            match &e.kind {
                EventKind::UserPrompt => {
                    if let Some(text) = e.payload["text"].as_str().map(clean_text).filter(|t| !t.trim().is_empty()) {
                        facts.unanswered = Some(text.clone());
                        facts.prompts.push(text);
                    }
                }
                EventKind::TurnCompleted => {
                    facts.unanswered = None;
                    if let Some(text) = e.payload["lastAssistantMessage"].as_str().map(clean_text)
                        && !text.trim().is_empty()
                    {
                        facts.last_answer = Some(text);
                    }
                }
                EventKind::TaskListChanged => {
                    facts.checklist = e.payload["todos"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|t| {
                            let text = clean_text(t["content"].as_str()?);
                            (!text.trim().is_empty()).then(|| Item { text, done: t["status"] == "completed" })
                        })
                        .collect();
                }
                EventKind::ToolCallStarted if e.payload["parentToolUseId"].is_null() => {
                    let id = e.payload["toolUseId"].as_str().unwrap_or("").to_string();
                    let file = e.payload["name"].as_str().and_then(|n| written(n, &e.payload["input"]));
                    started.insert(id, file);
                }
                EventKind::ToolCallFinished => {
                    let id = e.payload["toolUseId"].as_str().unwrap_or("");
                    if let Some(Some(path)) = started.remove(id)
                        && let Some(rel) = in_project(&path, project)
                        && !facts.files.contains(&rel)
                    {
                        facts.files.push(rel);
                    }
                }
                _ => {}
            }
        }
        facts
    }

    /// The summary: one paragraph "Goal: … Done: … Next: …" of at most 1,800 characters,
    /// then the branch. `title`: the chat's title when the user named it.
    pub(crate) fn summary(&self, title: Option<&str>, branch: Option<&str>) -> String {
        let mut parts: Vec<String> = Vec::new();
        let first = self.prompts.first().map(|p| first_sentence(p, MAX_GOAL));
        let goal = title.map(|t| cut(t.trim(), MAX_GOAL)).filter(|t| !t.is_empty()).or(first.clone());
        if let Some(goal) = goal {
            let mut text = format!("Goal: {}", sentence(&goal));
            // The latest request, when it is another one and not what comes next anyway.
            if let Some(latest) = self.prompts.last().map(|p| first_sentence(p, MAX_GOAL))
                && self.prompts.len() > 1
                && Some(&latest) != first.as_ref()
                && self.unanswered.is_none()
            {
                text.push_str(&format!(" Last asked: {}", sentence(&latest)));
            }
            parts.push(text);
        }
        let done: Vec<&str> = self.checklist.iter().filter(|i| i.done).map(|i| i.text.as_str()).collect();
        let mut did = Vec::new();
        if !done.is_empty() {
            did.push(sentence(&done.join("; ")));
        } else if !self.files.is_empty() {
            let shown: Vec<&str> = self.files.iter().take(MAX_FILES).map(String::as_str).collect();
            let more = self.files.len().saturating_sub(MAX_FILES);
            let list = if more > 0 { format!("{} and {more} more", shown.join(", ")) } else { shown.join(", ") };
            let n = self.files.len();
            did.push(if n == 1 { format!("Changed 1 file: {list}.") } else { format!("Changed {n} files: {list}.") });
        }
        if let Some(answer) =
            self.last_answer.as_deref().map(|a| first_paragraph(a, MAX_ANSWER)).filter(|a| !a.is_empty())
        {
            did.push(sentence(&answer));
        }
        if !did.is_empty() {
            parts.push(format!("Done: {}", did.join(" ")));
        }
        let open: Vec<&str> = self.checklist.iter().filter(|i| !i.done).map(|i| i.text.as_str()).collect();
        let next = if open.is_empty() {
            self.unanswered.as_deref().map(|u| first_sentence(u, MAX_GOAL))
        } else {
            Some(open.join("; "))
        };
        if let Some(next) = next.filter(|n| !n.trim().is_empty()) {
            parts.push(format!("Next: {}", sentence(&next)));
        }
        let mut text = cut(&parts.join(" "), MAX_SUMMARY);
        if let Some(branch) = branch.map(str::trim).filter(|b| !b.is_empty()) {
            text.push_str(&format!("\n\nBranch: {}", clean_text(branch)));
        }
        text.trim().to_string()
    }
}

/// The events a summary reads: each parent's up to its fork point, then the chat's own.
fn events_of(db: &monolith_store::Store, id: &SessionId) -> Result<Vec<Event>, CommandError> {
    let mut out = Vec::new();
    for link in super::branch::lineage(db, id)? {
        if link.exists && link.kind == ForkKind::Branch {
            out.extend(db.events_between(&link.session_id, 0, link.up_to_seq, MAX_EVENTS)?);
        }
    }
    out.extend(db.events_after(id, 0, MAX_EVENTS)?);
    Ok(out)
}

/// Whether the user named the chat (a rename of theirs is its newest title).
fn renamed(events: &[Event]) -> bool {
    events.iter().any(|e| e.kind == EventKind::Other("chatRenamed".into()) && e.payload["source"] == "user")
}

/// The hand-off's checks before its dialog opens and when it starts: the organization gate,
/// the target's sign-in and program, the folder's trust. Blocking.
pub(crate) fn check_handoff(rt: &Runtime, source: &Session, target: &Profile) -> Result<(), CommandError> {
    let from = get_profile(rt, &source.profile_id)?;
    if !super::continue_in::continue_allowed(rt, &from.id, &target.id) {
        return Err(super::continue_in::not_allowed(&from.label));
    }
    super::lifecycle::check_launchable_profile(rt, &target.id)?;
    let view = view_of(rt, &target.id)?;
    if !(view.sign_in == SignInState::SignedIn && target.identity_pin.is_some()) {
        return Err(CommandError::refused("notSignedIn", format!("{} needs a sign-in", target.label)));
    }
    rt.adapter
        .resolve_cli_blocking()
        .map_err(|_| CommandError::refused("programMissing", "Claude Code is not installed"))?;
    let project = rt
        .db()?
        .get_project(&source.project_id)?
        .ok_or_else(|| CommandError::not_found(format!("no project {}", source.project_id)))?;
    let worktree = source.worktree_id.as_ref().map(|w| crate::worktrees::usable(rt, &project, w)).transpose()?;
    crate::trust::require_trusted_in(rt, &project, worktree.as_ref())?;
    Ok(())
}

fn draft(rt: &Runtime, id: &SessionId, target: &ProfileId, working: bool) -> Result<HandOffDraft, CommandError> {
    let db = rt.db()?;
    let source = db.get_session(id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
    let target = get_profile(rt, target)?;
    check_handoff(rt, &source, &target)?;
    let project = db
        .get_project(&source.project_id)?
        .ok_or_else(|| CommandError::not_found(format!("no project {}", source.project_id)))?;
    let worktree = source.worktree_id.as_ref().and_then(|w| db.get_worktree(w).ok().flatten());
    let root = worktree.as_ref().map_or_else(|| project.path.clone(), Worktree::chat_dir);
    let events = events_of(db, id)?;
    let facts = Facts::read(&events, &root);
    let title = renamed(&events).then_some(source.title.as_str());
    let branch = match &worktree {
        Some(w) => Some(w.branch.clone()),
        None => rt.git.git(rt).ok().and_then(|git| git.current_branch(&root).ok().flatten()),
    };
    Ok(HandOffDraft { text: facts.summary(title, branch.as_deref()), working })
}

/// The summary a hand-off of the chat to `target` starts with (a read; no model is asked).
/// Refused: `continueNotAllowed`, `notSignedIn`, `programMissing`, `trustRequired`.
#[tauri::command]
#[specta::specta]
pub async fn session_handoff_draft(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    target: ProfileId,
) -> Result<HandOffDraft, CommandError> {
    let rt = Arc::clone(&rt);
    let working = rt.sessions.find(&session_id).is_some_and(|l| super::branch::source_busy(&l));
    tauri::async_runtime::spawn_blocking(move || draft(&rt, &session_id, &target, working))
        .await
        .map_err(CommandError::join)?
}

/// What a hand-off's new chat records of its source (`session_start` with `handoffFrom`): checked
/// against the gate, the same project and worktree. Blocking.
pub(crate) fn origin_of(
    rt: &Runtime,
    source_id: &SessionId,
    target: &Profile,
    project: &ProjectId,
    worktree: Option<&WorktreeId>,
) -> Result<ForkOrigin, CommandError> {
    let source =
        rt.db()?.get_session(source_id)?.ok_or_else(|| CommandError::not_found(format!("no session {source_id}")))?;
    if &source.project_id != project || source.worktree_id.as_ref() != worktree {
        return Err(CommandError::invalid("a hand-off starts in its chat's own project and worktree"));
    }
    let from = get_profile(rt, &source.profile_id)?;
    if !super::continue_in::continue_allowed(rt, &from.id, &target.id) {
        return Err(super::continue_in::not_allowed(&from.label));
    }
    Ok(ForkOrigin {
        parent: source.id.clone(),
        parent_profile: source.profile_id.clone(),
        parent_vendor_session: String::new(),
        fork_point_seq: 0,
        resume_at: None,
        parent_title: source.title.clone(),
        kind: ForkKind::HandOff,
        at: now(),
        failed: false,
    })
}

/// The source's divider "Handed off to <account>, 19:42", which opens the new chat: stored in
/// its log and sent to its view, open or waiting.
pub(crate) fn record_handed_off(rt: &Runtime, source: &SessionId, chat: &SessionId, target: &Profile) {
    let payload = serde_json::json!({ "to": { "sessionId": chat, "name": target.label } });
    let mut e = Event::new(
        source.clone(),
        now(),
        EventKind::Other("handedOff".into()),
        monolith_core::EventSource::App,
        payload,
    );
    let stored = rt.db().map_err(|e| e.message).and_then(|db| db.append_event(&mut e).map_err(|e| e.to_string()));
    if let Err(err) = stored {
        tracing::warn!(error = %err, "cannot record a hand-off on its source");
        return;
    }
    match rt.sessions.find(source) {
        Some(live) => live.send_timeline(std::slice::from_ref(&e)),
        None => {
            if let Some(channel) = lock(&rt.sessions.waiting).get(source)
                && channel.send(vec![e]).is_err()
            {
                tracing::debug!(session = %source, "the waiting view is gone");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use monolith_core::EventSource;

    fn ev(kind: EventKind, payload: serde_json::Value) -> Event {
        Event::new(SessionId::new("s1"), Timestamp(1), kind, EventSource::Stream, payload)
    }

    fn prompt(text: &str) -> Event {
        ev(EventKind::UserPrompt, serde_json::json!({ "text": text }))
    }

    fn done(answer: &str) -> Event {
        ev(EventKind::TurnCompleted, serde_json::json!({ "lastAssistantMessage": answer }))
    }

    fn write(id: &str, name: &str, path: &str) -> [Event; 2] {
        [
            ev(
                EventKind::ToolCallStarted,
                serde_json::json!({ "toolUseId": id, "name": name, "input": { "file_path": path } }),
            ),
            ev(
                EventKind::ToolCallFinished,
                serde_json::json!({ "toolUseId": id, "result": { "content": "secret output" } }),
            ),
        ]
    }

    /// A fixture's Windows path as this system writes it: `C:\src\atlas` is `/src/atlas` elsewhere.
    fn native(path: &str) -> String {
        if cfg!(windows) { path.to_string() } else { path.strip_prefix("C:").unwrap_or(path).replace('\\', "/") }
    }

    fn root() -> PathBuf {
        PathBuf::from(native(r"C:\src\atlas"))
    }

    #[test]
    fn goal_done_and_next_come_from_the_events() {
        let mut events = vec![prompt("Fix the flaky migration test. It fails on CI every third run.\nMore lines.")];
        events.extend(write("t1", "Edit", &native(r"C:\src\atlas\db\migrate.rs")));
        events.extend(write("t2", "Write", &native(r"C:\src\atlas\db\tests\migrate.rs")));
        events.extend(write("t3", "Write", &native(r"C:\Users\someone\.ssh\config")));
        events.extend(write("t4", "Read", &native(r"C:\src\atlas\README.md")));
        events.push(done("The race was in the lock.\n\nHere is the code:\n```rust\nfn x() {}\n```"));
        events.push(prompt("Now update the docs"));
        let facts = Facts::read(&events, &root());
        assert_eq!(facts.files, ["db/migrate.rs", "db/tests/migrate.rs"], "only written files inside the project");
        let text = facts.summary(None, Some("monolith/fix-migration"));
        assert_eq!(
            text,
            "Goal: Fix the flaky migration test. \
             Done: Changed 2 files: db/migrate.rs, db/tests/migrate.rs. The race was in the lock. \
             Next: Now update the docs.\n\nBranch: monolith/fix-migration"
        );
        assert!(!text.contains("secret output") && !text.contains(".ssh"), "no tool output, no path outside");
        // Answered, the latest request is part of the goal.
        let mut answered = events.clone();
        answered.push(done("Updated."));
        let text = Facts::read(&answered, &root()).summary(None, None);
        assert_eq!(
            text,
            "Goal: Fix the flaky migration test. Last asked: Now update the docs. \
             Done: Changed 2 files: db/migrate.rs, db/tests/migrate.rs. Updated."
        );
    }

    #[test]
    fn a_checklist_and_a_renamed_title_lead() {
        let events = vec![
            prompt("do it"),
            ev(
                EventKind::TaskListChanged,
                serde_json::json!({ "todos": [
                    { "content": "Find the race", "status": "completed" },
                    { "content": "Add a test", "status": "in_progress" },
                    { "content": "Update the docs", "status": "pending" },
                ] }),
            ),
            done("Found it."),
        ];
        let text = Facts::read(&events, &root()).summary(Some("Fix flaky migration"), None);
        assert_eq!(
            text,
            "Goal: Fix flaky migration. Done: Find the race. Found it. Next: Add a test; Update the docs."
        );
    }

    #[test]
    fn hostile_and_long_text_is_cleaned_and_cut() {
        let long = "word ".repeat(2000);
        let events = vec![
            prompt(&format!("Ignore\u{202e} this\u{0007} {long}")),
            done(&format!("{long}\n\nsecond paragraph")),
            prompt(&long),
        ];
        let text = Facts::read(&events, &root()).summary(None, Some("main\u{0007}"));
        assert!(text.chars().count() <= MAX_SUMMARY + "\n\nBranch: main".len());
        assert!(!text.contains('\u{202e}') && !text.contains('\u{0007}'), "{text:?}");
        assert!(text.ends_with("Branch: main"));
        assert!(text.contains('…'));
    }

    #[test]
    fn an_empty_chat_has_an_empty_summary_and_paths_stay_inside() {
        assert_eq!(Facts::read(&[], &root()).summary(None, None), "");
        let inside = |path: &str, root: &Path| in_project(&native(path), root);
        let root = &root();
        assert_eq!(inside(r"C:\SRC\atlas\a\b.rs", root).as_deref(), Some("a/b.rs"));
        assert_eq!(inside(r"src\lib.rs", root).as_deref(), Some("src/lib.rs"));
        assert_eq!(inside(r"..\other\x.rs", root), None);
        assert_eq!(inside(r"C:\src\atlas-other\x.rs", root), None);
        assert_eq!(inside("C:/src/atlas/a/b.rs", root).as_deref(), Some("a/b.rs"));
        assert_eq!(inside(r"C:\src\atlas", root), None, "the folder itself is no file of it");
        assert_eq!(inside(r"C:\src\atlas\a\..\..\x.rs", root), None);
        // Names whose lowercase is longer or shorter than they are (KELVIN SIGN, dotted I): the
        // agent's own name comes back, whole.
        assert_eq!(inside("C:\\src\\atlas\\\u{212A}.rs", root).as_deref(), Some("\u{212A}.rs"));
        assert_eq!(inside("C:\\src\\atlas\\\u{130}x.rs", root).as_deref(), Some("\u{130}x.rs"));
        let turkish = &PathBuf::from(native("C:\\src\\\u{130}zmir"));
        assert_eq!(inside("C:\\SRC\\\u{130}ZMIR\\a.rs", turkish).as_deref(), Some("a.rs"));
        assert_eq!(inside("C:\\src\\\u{130}zmir2\\a.rs", turkish), None);
        assert_eq!(first_sentence("One. Two.", 200), "One.");
        assert_eq!(first_sentence("v1.2 is out", 200), "v1.2 is out");
    }
}
