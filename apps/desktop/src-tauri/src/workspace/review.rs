//! The review queue's writes (W4-03; docs/design/ide-program.md W4-03, ADR 0018): reverting
//! a change an agent made, on the user's click in a review view or an editor's change.
//!
//! - **Only files the chat edited.** The file must be named by one of the chat's own finished
//!   edit tool calls (Edit, Write, MultiEdit, NotebookEdit) in its stored events; another
//!   chat's edits, a branch's parent included, do not count. Any other path is refused
//!   (`notEdited`) and nothing is read or written.
//! - **Through the guard.** The path is mapped into the chat's own roots (`resolve_paths`,
//!   the chat scope); a path outside them is refused. The write is the editor's save path:
//!   no links followed, protected and view-only names refused, the file's encoding and BOM.
//! - **Version-checked.** `expected` is the version the review read; another file on disk is
//!   `conflict` and nothing is written. A revert never creates a file.
//! - **A created file** goes to the Recycle Bin (`review_trash`), only when the chat's own Write
//!   reported creating it and the disk still has the version the review read.
//!
//! The text itself is computed in the UI (`lib/workspace/review.ts`) from the CLI's own patch
//! and the file the review read; nothing here sends anything to a chat (C4) and nothing that
//! arrives on a bridge endpoint reaches these commands (C11).

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use monolith_core::workspace::{FileVersion, RootPath, SaveEncoding};
use monolith_core::{Event, EventKind, SessionId};
use monolith_store::Store;
use monolith_workspace::Workspace;
use serde_json::Value;
use tauri::State;

use super::{WsScope, blocking, build_roots, fs_error};
use crate::ipc::AppState;
use crate::runtime::{CommandError, Runtime};

/// The tools that write a file (ide §4.5; `lib/workspace/agents.ts` `EDIT_TOOLS`).
pub const EDIT_TOOLS: &[&str] = &["Edit", "Write", "MultiEdit", "NotebookEdit"];
/// Events read per page while looking for the chat's edits.
const PAGE: u32 = 2000;

/// A path as compared here: backslashes, lower case (as Windows compares), no trailing slash.
pub fn norm_path(path: &str) -> String {
    path.trim().replace('/', "\\").trim_end_matches('\\').to_lowercase()
}

fn str_of<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str).filter(|s| !s.trim().is_empty())
}

/// The file a write tool's input names (`file_path`, or `notebook_path` for NotebookEdit).
fn input_target(input: &Value) -> Option<&str> {
    str_of(input, "file_path").or_else(|| str_of(input, "notebook_path"))
}

/// The tool name and input of a tool event, from the structured stream (`name`, `input`) or
/// a hook (`toolName`, `toolInput`).
fn tool_of(p: &Value) -> (Option<&str>, Option<&Value>) {
    let name = str_of(p, "name").or_else(|| str_of(p, "toolName"));
    let input = p.get("input").or_else(|| p.get("toolInput"));
    (name, input)
}

/// The files the finished edit tool calls among `events` named, normalized ([`norm_path`]).
/// A call counts once its `toolCallFinished` arrived: started, failed or denied calls wrote
/// nothing. The path comes from the call's input, or from the structured result's
/// `filePath` (an input over the store's cap keeps only its size).
pub fn edited_files<'a>(events: impl IntoIterator<Item = &'a Event>) -> HashSet<String> {
    let mut started: HashMap<&'a str, String> = HashMap::new();
    let mut out = HashSet::new();
    for e in events {
        let p = &e.payload;
        let Some(id) = str_of(p, "toolUseId") else { continue };
        let (name, input) = tool_of(p);
        let is_edit = name.is_some_and(|n| EDIT_TOOLS.contains(&n));
        match e.kind {
            EventKind::ToolCallStarted if is_edit => {
                if let Some(path) = input.and_then(input_target) {
                    started.insert(id, norm_path(path));
                }
            }
            EventKind::ToolCallFinished => {
                if let Some(path) = started.remove(id) {
                    out.insert(path);
                }
                // A hook's PostToolUse carries the call's name and input itself.
                if is_edit && let Some(path) = input.and_then(input_target) {
                    out.insert(norm_path(path));
                }
                if let Some(s) = p.get("structured")
                    && matches!(str_of(s, "kind"), Some("edit" | "write"))
                    && let Some(path) = str_of(s, "filePath")
                {
                    out.insert(norm_path(path));
                }
            }
            _ => {}
        }
    }
    out
}

/// The files the finished Writes among `events` reported creating, normalized.
pub fn created_files<'a>(events: impl IntoIterator<Item = &'a Event>) -> HashSet<String> {
    events
        .into_iter()
        .filter(|e| e.kind == EventKind::ToolCallFinished)
        .filter_map(|e| e.payload.get("structured"))
        .filter(|s| str_of(s, "kind") == Some("write") && str_of(s, "type") == Some("create"))
        .filter_map(|s| str_of(s, "filePath"))
        .map(norm_path)
        .collect()
}

/// Whether `file` is one the chat's own finished edit tool calls named. A branch's parent does
/// not count: the review queue of a chat holds its own edits only.
pub fn chat_edited(db: &Store, chat: &SessionId, file: &str) -> Result<bool, CommandError> {
    Ok(edited_files(&tool_events(db, chat)?).contains(&norm_path(file)))
}

/// The chat's tool events.
fn tool_events(db: &Store, chat: &SessionId) -> Result<Vec<Event>, CommandError> {
    // A call's started and finished events can fall on two pages: keep the tool events together.
    let mut events = Vec::new();
    let mut after = 0;
    loop {
        let page = db.events_after(chat, after, PAGE)?;
        let Some(last) = page.last() else { break };
        after = last.seq;
        let full = page.len() == PAGE as usize;
        events.extend(
            page.into_iter().filter(|e| matches!(e.kind, EventKind::ToolCallStarted | EventKind::ToolCallFinished)),
        );
        if !full {
            break;
        }
    }
    Ok(events)
}

/// The chat's own root and relative path of `file`, once its edits name it.
fn target(db: &Store, ws: &Workspace, chat: &SessionId, file: &str) -> Result<RootPath, CommandError> {
    if !chat_edited(db, chat, file)? {
        return Err(CommandError::refused("notEdited", "this chat did not edit that file"));
    }
    let scope = WsScope::Chat(chat.clone()).key();
    let found = ws.resolve_paths(&scope, &[file.to_string()]).map_err(fs_error)?;
    match found.into_iter().next().flatten() {
        Some(rp) if !rp.is_dir => Ok(rp),
        _ => Err(CommandError::refused("outside", "that file is not in this chat's folders")),
    }
}

/// Writes the reverted text (the chat's roots must be registered: `build_roots`).
pub fn write_reverted(
    db: &Store,
    ws: &Workspace,
    chat: &SessionId,
    file: &str,
    text: &str,
    encoding: &SaveEncoding,
    expected: &FileVersion,
) -> Result<FileVersion, CommandError> {
    let rp = target(db, ws, chat, file)?;
    ws.write_text(&rp.root, &rp.path, text, encoding, Some(expected), false).map_err(fs_error)
}

/// Checks a created file before it goes to the Recycle Bin: the chat created it, and the disk
/// still has the version the review read. Returns where it is.
pub fn trash_target(
    db: &Store,
    ws: &Workspace,
    chat: &SessionId,
    file: &str,
    expected: &FileVersion,
) -> Result<RootPath, CommandError> {
    if !created_files(&tool_events(db, chat)?).contains(&norm_path(file)) {
        return Err(CommandError::refused("notCreated", "this chat did not create that file"));
    }
    let rp = target(db, ws, chat, file)?;
    let stat = ws.stat(&rp.root, std::slice::from_ref(&rp.path)).map_err(fs_error)?;
    match stat.into_iter().next() {
        Some(Ok(s)) if s.version.size == expected.size && s.version.tag == expected.tag => Ok(rp),
        Some(Ok(_)) => Err(fs_error(monolith_core::workspace::FsErrorCode::Conflict)),
        Some(Err(code)) => Err(fs_error(code)),
        None => Err(fs_error(monolith_core::workspace::FsErrorCode::NotFound)),
    }
}

/// Reverts an agent's change to `file` (W4-03): writes `text` with the file's encoding and
/// BOM over `expected`, the version the review read. Only for a file one of the chat's own
/// finished edit tool calls named, inside the chat's folders; only from the user's click in a
/// review view. Returns the version now on disk.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)] // the State handles, then the request
pub async fn review_write(
    rt: State<'_, Arc<Runtime>>,
    ws: State<'_, Arc<Workspace>>,
    state: State<'_, AppState>,
    chat: SessionId,
    file: String,
    text: String,
    encoding: SaveEncoding,
    expected: FileVersion,
) -> Result<FileVersion, CommandError> {
    let (rt, ws, paths) = (Arc::clone(&rt), Arc::clone(&ws), state.paths.clone());
    blocking(move || {
        build_roots(&rt, &ws, &paths, &WsScope::Chat(chat.clone()))?;
        write_reverted(rt.db()?, &ws, &chat, &file, &text, &encoding, &expected)
    })
    .await
}

/// Reverts a file an agent created (W4-03): moves it to the Recycle Bin, only while the disk
/// has `expected`, the version the review read, and only for a file the chat's own Write
/// named. Only from the user's click in a review view.
#[tauri::command]
#[specta::specta]
pub async fn review_trash(
    window: tauri::WebviewWindow,
    rt: State<'_, Arc<Runtime>>,
    ws: State<'_, Arc<Workspace>>,
    state: State<'_, AppState>,
    chat: SessionId,
    file: String,
    expected: FileVersion,
) -> Result<(), CommandError> {
    #[cfg(windows)]
    let owner = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(windows))]
    let owner = {
        let _ = &window;
        0
    };
    let (rt, ws, paths) = (Arc::clone(&rt), Arc::clone(&ws), state.paths.clone());
    blocking(move || {
        build_roots(&rt, &ws, &paths, &WsScope::Chat(chat.clone()))?;
        let rp = trash_target(rt.db()?, &ws, &chat, &file, &expected)?;
        ws.trash(&rp.root, &[rp.path], owner).map_err(fs_error)
    })
    .await
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::path::{Path, PathBuf};

    use monolith_core::workspace::{FsErrorCode, RootKind};
    use monolith_core::{
        EventSource, Paths, PolicyFlags, Profile, ProfileId, Project, ProjectId, ProviderId, Session, SessionStatus,
        Timestamp, TransportKind,
    };
    use monolith_workspace::RootSpec;
    use serde_json::json;

    use super::*;

    fn ev(kind: EventKind, payload: Value) -> Event {
        Event::new(SessionId::new("s"), Timestamp(1), kind, EventSource::Stream, payload)
    }
    fn started(id: &str, name: &str, input: Value) -> Event {
        ev(EventKind::ToolCallStarted, json!({ "toolUseId": id, "name": name, "kind": "edit", "input": input }))
    }
    fn finished(id: &str) -> Event {
        ev(EventKind::ToolCallFinished, json!({ "toolUseId": id, "result": { "text": "ok" } }))
    }

    #[test]
    fn only_finished_edit_calls_count() {
        let events = vec![
            started("a", "Edit", json!({ "file_path": r"C:\P\src\Main.rs", "old_string": "a", "new_string": "b" })),
            finished("a"),
            // Started, never finished: it wrote nothing.
            started("b", "Write", json!({ "file_path": r"C:\p\pending.rs", "content": "x" })),
            // Failed.
            started("c", "Edit", json!({ "file_path": r"C:\p\failed.rs" })),
            ev(EventKind::ToolCallFailed, json!({ "toolUseId": "c", "error": "no" })),
            // A read names a file, but does not edit it.
            started("d", "Read", json!({ "file_path": r"C:\p\read.rs" })),
            finished("d"),
            // A notebook.
            started("e", "NotebookEdit", json!({ "notebook_path": "C:/p/n.ipynb", "new_source": "x" })),
            finished("e"),
        ];
        let got = edited_files(&events);
        let mut got: Vec<_> = got.into_iter().collect();
        got.sort();
        assert_eq!(got, vec![r"c:\p\n.ipynb".to_string(), r"c:\p\src\main.rs".to_string()]);
    }

    #[test]
    fn hooks_and_structured_paths_count_too() {
        let events = vec![
            // A hook's PostToolUse names the call itself.
            ev(
                EventKind::ToolCallFinished,
                json!({ "toolUseId": "h", "toolName": "MultiEdit", "toolInput": { "file_path": r"C:\p\hook.rs" } }),
            ),
            // An input over the store's cap keeps only its size; the result names the file.
            started("big", "Write", json!({ "bytes": 900_000 })),
            ev(
                EventKind::ToolCallFinished,
                json!({ "toolUseId": "big", "structured": { "v": 1, "kind": "write", "tool": "Write", "type": "update", "filePath": r"C:\p\big.txt" } }),
            ),
            // A hook's PostToolUse of a read does not count.
            ev(
                EventKind::ToolCallFinished,
                json!({ "toolUseId": "r", "toolName": "Read", "toolInput": { "file_path": r"C:\p\r.rs" } }),
            ),
        ];
        let got = edited_files(&events);
        assert!(got.contains(r"c:\p\hook.rs"));
        assert!(got.contains(r"c:\p\big.txt"));
        assert!(!got.contains(r"c:\p\r.rs"));
        assert_eq!(norm_path("C:/P/x/"), r"c:\p\x");
    }

    struct Fixture {
        _tmp: tempfile::TempDir,
        db: Store,
        ws: Arc<Workspace>,
        chat: SessionId,
        proj: PathBuf,
    }

    fn fixture() -> Fixture {
        let tmp = tempfile::tempdir().unwrap();
        let proj = tmp.path().join("proj");
        std::fs::create_dir_all(proj.join("src")).unwrap();
        let db = Store::open_in_memory().unwrap();
        let profile = Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "P".into(),
            color: "#fff".into(),
            home_dir: None,
            env_allowlist: vec![],
            identity_pin: None,
            policy_flags: PolicyFlags::default(),
            created_at: Timestamp(1),
        };
        db.upsert_profile(&profile).unwrap();
        let project = Project { id: ProjectId::new("p"), name: "p".into(), path: proj.clone(), repo: None };
        db.upsert_project(&project).unwrap();
        let chat = SessionId::new("s1");
        db.upsert_session(&Session {
            id: chat.clone(),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id.clone(),
            project_id: project.id.clone(),
            worktree_id: None,
            transport: TransportKind::StreamJson,
            vendor_sessions: vec![],
            title: String::new(),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: None,
            fork: None,
        })
        .unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let ws = super::super::create(&paths, &[]);
        ws.add_root(RootSpec {
            kind: RootKind::Project,
            path: proj.clone(),
            scope: WsScope::Chat(chat.clone()).key(),
            read_only: false,
        })
        .unwrap();
        Fixture { _tmp: tmp, db, ws, chat, proj }
    }

    fn record(db: &Store, chat: &SessionId, mut e: Event) {
        e.session_id = chat.clone();
        db.append_event(&mut e).unwrap();
    }

    fn version_of(ws: &Workspace, chat: &SessionId, file: &Path) -> (RootPath, FileVersion) {
        let scope = WsScope::Chat(chat.clone()).key();
        let rp = ws.resolve_paths(&scope, &[file.display().to_string()]).unwrap().remove(0).unwrap();
        let text = ws.read_text(&rp.root, &rp.path, None).unwrap();
        (rp, text.version)
    }

    const UTF8: fn() -> SaveEncoding = || SaveEncoding { encoding: "UTF-8".into(), bom: false };

    #[test]
    fn a_revert_writes_only_a_file_the_chat_edited_over_the_version_it_read() {
        let f = fixture();
        let edited = f.proj.join("src").join("main.rs");
        let other = f.proj.join("src").join("lib.rs");
        std::fs::write(&edited, "fn main() {}\n// claude\n").unwrap();
        std::fs::write(&other, "pub fn x() {}\n").unwrap();
        record(&f.db, &f.chat, started("t1", "Edit", json!({ "file_path": edited.display().to_string() })));
        record(&f.db, &f.chat, finished("t1"));

        // A file the chat never edited: refused, untouched.
        let (_, v_other) = version_of(&f.ws, &f.chat, &other);
        let r = write_reverted(&f.db, &f.ws, &f.chat, &other.display().to_string(), "x", &UTF8(), &v_other);
        assert_eq!(r.unwrap_err().code.as_deref(), Some("notEdited"));
        assert_eq!(std::fs::read_to_string(&other).unwrap(), "pub fn x() {}\n");

        // The edited file, over the version read: written.
        let (_, v) = version_of(&f.ws, &f.chat, &edited);
        let file = edited.display().to_string().to_uppercase();
        let now = write_reverted(&f.db, &f.ws, &f.chat, &file, "fn main() {}\n", &UTF8(), &v).unwrap();
        assert_eq!(std::fs::read_to_string(&edited).unwrap(), "fn main() {}\n");

        // Again over the old version: the disk changed since, so a conflict, nothing written.
        let r = write_reverted(&f.db, &f.ws, &f.chat, &file, "other", &UTF8(), &v);
        assert_eq!(r.unwrap_err().code.as_deref(), Some(FsErrorCode::Conflict.as_str()));
        assert_eq!(std::fs::read_to_string(&edited).unwrap(), "fn main() {}\n");
        assert_eq!(now.size, 13);
    }

    #[test]
    fn a_revert_never_leaves_the_chats_folders_nor_follows_another_chats_edits() {
        let f = fixture();
        // The chat's Edit named a file outside its folders.
        let outside = f._tmp.path().join("outside.txt");
        std::fs::write(&outside, "keep\n").unwrap();
        record(&f.db, &f.chat, started("o", "Write", json!({ "file_path": outside.display().to_string() })));
        record(&f.db, &f.chat, finished("o"));
        let v = FileVersion { size: 5, mtime_ms: 0, tag: String::new(), sha256: None };
        let r = write_reverted(&f.db, &f.ws, &f.chat, &outside.display().to_string(), "x", &UTF8(), &v);
        assert_eq!(r.unwrap_err().code.as_deref(), Some("outside"));
        assert_eq!(std::fs::read_to_string(&outside).unwrap(), "keep\n");

        // Another chat's edit does not count for this one.
        let edited = f.proj.join("a.txt");
        std::fs::write(&edited, "a\n").unwrap();
        let other = SessionId::new("s2");
        let mut s2 = f.db.get_session(&f.chat).unwrap().unwrap();
        s2.id = other.clone();
        f.db.upsert_session(&s2).unwrap();
        record(&f.db, &other, started("x", "Edit", json!({ "file_path": edited.display().to_string() })));
        record(&f.db, &other, finished("x"));
        let (_, v) = version_of(&f.ws, &f.chat, &edited);
        let r = write_reverted(&f.db, &f.ws, &f.chat, &edited.display().to_string(), "b\n", &UTF8(), &v);
        assert_eq!(r.unwrap_err().code.as_deref(), Some("notEdited"));
        assert_eq!(std::fs::read_to_string(&edited).unwrap(), "a\n");
    }

    #[test]
    fn a_created_file_goes_only_while_the_disk_has_the_version_read() {
        let f = fixture();
        let created = f.proj.join("new.rs");
        std::fs::write(&created, "// new\n").unwrap();
        let file = created.display().to_string();
        record(&f.db, &f.chat, started("w", "Write", json!({ "file_path": file })));
        record(
            &f.db,
            &f.chat,
            ev(
                EventKind::ToolCallFinished,
                json!({ "toolUseId": "w", "structured": { "v": 1, "kind": "write", "tool": "Write", "type": "create", "filePath": file } }),
            ),
        );
        let (rp, v) = version_of(&f.ws, &f.chat, &created);
        assert_eq!(trash_target(&f.db, &f.ws, &f.chat, &file, &v).unwrap().path, rp.path);
        // The file changed after the review read it: refused.
        std::fs::write(&created, "// new, and the user's line\n").unwrap();
        let r = trash_target(&f.db, &f.ws, &f.chat, &file, &v);
        assert_eq!(r.unwrap_err().code.as_deref(), Some(FsErrorCode::Conflict.as_str()));
        // A file this chat did not create: refused.
        let mine = f.proj.join("mine.rs");
        std::fs::write(&mine, "x").unwrap();
        let (_, v) = version_of(&f.ws, &f.chat, &mine);
        let r = trash_target(&f.db, &f.ws, &f.chat, &mine.display().to_string(), &v);
        assert_eq!(r.unwrap_err().code.as_deref(), Some("notCreated"));
        // Nor is one it only edited: the user's own file never goes to the Recycle Bin.
        record(&f.db, &f.chat, started("e", "Edit", json!({ "file_path": mine.display().to_string() })));
        record(&f.db, &f.chat, finished("e"));
        assert!(chat_edited(&f.db, &f.chat, &mine.display().to_string()).unwrap());
        let r = trash_target(&f.db, &f.ws, &f.chat, &mine.display().to_string(), &v);
        assert_eq!(r.unwrap_err().code.as_deref(), Some("notCreated"));
    }
}
