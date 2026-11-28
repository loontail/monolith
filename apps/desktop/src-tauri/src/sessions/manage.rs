//! The chat menu's lifecycle actions: archive and
//! unarchive, delete, export as Markdown, and Send now on a queued message. Each command runs only
//! on the user's click. Export writes nothing to a CLI; Archive ends an idle process quietly, and
//! work only after "Stop and archive?" (`stop`). Send now is a control request and a message to the
//! chat's running process ([`ChatSession::send_now`]). Take back is
//! `session_cancel_queued` (tasks.rs): both use the one `cancel_async_message` path.
//!
//! Delete removes the chat from Monolith: its process ends first (as Stop does), then its row
//! with its events, cards, search text and attachments, and its stored options. The
//! CLI's own transcript is not touched: it follows the profile's retention
//! (`cleanupPeriodDays`), which the dialog says.

use super::*;
use crate::ipc::folders::{PickerSlot, window_handle};
use crate::platform;
use export::{ExportMeta, MarkdownExport, file_name};
use lifecycle::{SendResult, send_result};
use monolith_adapter_claude::structured::UserAction;
use options::options_key;

use super::export;

/// Stored events read per page while exporting.
const EXPORT_PAGE: u32 = 2000;
/// The exports of this run that "Show in Explorer" may show, the newest last.
const EXPORTS_KEPT: usize = 32;

/// The files this run's exports and Save as wrote: the only ones [`session_export_show`] opens
/// Explorer on.
static EXPORTED: Mutex<Vec<std::path::PathBuf>> = Mutex::new(Vec::new());

/// A file the user's export or Save as just wrote: its notice may show it in Explorer.
pub(crate) fn remember_written(path: &std::path::Path) {
    let mut kept = lock(&EXPORTED);
    kept.retain(|p| p != path);
    kept.push(path.to_path_buf());
    let over = kept.len().saturating_sub(EXPORTS_KEPT);
    kept.drain(..over);
}

/// Archive (`true`) or unarchive a chat, on the user's click (only the user archives a chat): it
/// leaves the side bar and the strip, or comes back. A send under way finishes first. An idle
/// process ends quietly. Work that would stop (a turn, an open card, background tasks, a watcher, a
/// schedule) is refused with `chatWorking` unless `stop`, the answer of "Stop and archive?": then
/// it stops first, as Stop does ([`ChatSession::archive`]). An archived chat takes no message.
#[tauri::command]
#[specta::specta]
pub async fn session_archive(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    archived: bool,
    stop: bool,
) -> Result<(), CommandError> {
    let rt = Arc::clone(&rt);
    {
        let (rt, id) = (Arc::clone(&rt), session_id.clone());
        tauri::async_runtime::spawn_blocking(move || -> Result<(), CommandError> {
            rt.db()?.get_session(&id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
            Ok(())
        })
        .await
        .map_err(CommandError::join)??;
    }
    let live = rt.sessions.find(&session_id);
    if archived
        && let Some(live) = &live
        && let Err(work) = live.chat.archive(&UserAction::clicked("session_archive"), stop).await
    {
        return Err(working(&work));
    }
    let rt2 = Arc::clone(&rt);
    let id = session_id.clone();
    let stored = tauri::async_runtime::spawn_blocking(move || -> Result<(), CommandError> {
        rt2.db()?.set_session_archived(&id, archived)?;
        Ok(())
    })
    .await
    .map_err(CommandError::join)
    .and_then(|r| r);
    // The chat takes messages as the store says: an archive that was not stored is undone, an
    // unarchive comes into force once it is.
    let unarchive = if archived { stored.is_err() } else { stored.is_ok() };
    if unarchive && let Some(live) = &live {
        live.chat.unarchive();
    }
    stored?;
    tracing::info!(session = %session_id, archived, "chat archive changed");
    Ok(())
}

/// The refusal of an action that would stop work the user did not agree to stop: `chatWorking`,
/// with what runs (`turn`, `background`, `watcher`, `schedule`, `cliBusy`).
fn working(what: &[&str]) -> CommandError {
    CommandError::refused("chatWorking", format!("work runs in this chat: {}", what.join(", ")))
}

/// Delete…: the chat leaves Monolith (module docs). A running process is stopped first,
/// with Stop's graceful end (open cards are denied), then closed through the job.
#[tauri::command]
#[specta::specta]
pub async fn session_delete(rt: State<'_, Arc<Runtime>>, session_id: SessionId) -> Result<(), CommandError> {
    let rt = Arc::clone(&rt);
    let profile = {
        let rt = Arc::clone(&rt);
        let id = session_id.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<ProfileId, CommandError> {
            let session =
                rt.db()?.get_session(&id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
            Ok(session.profile_id)
        })
        .await
        .map_err(CommandError::join)??
    };
    if let Some(live) = rt.sessions.find(&session_id)
        && live.chat.is_running()
        // A Stop already under way is fine: closing waits for it.
        && let Err(e) = live.handle.stop().await
    {
        tracing::debug!(error = %e, "stop before delete");
    }
    end(&rt, &session_id).await;
    let rt2 = Arc::clone(&rt);
    let id = session_id.clone();
    tauri::async_runtime::spawn_blocking(move || forget(&rt2, &profile, &id)).await.map_err(CommandError::join)??;
    tracing::info!(session = %session_id, "chat deleted");
    Ok(())
}

/// A chat that is about to be forgotten is no longer open, and no view waits for it.
pub(crate) async fn end(rt: &Runtime, id: &SessionId) {
    if let Some(live) = rt.sessions.find(id) {
        live.chat.close().await;
        rt.sessions.remove(id);
    }
    lock(&rt.sessions.waiting).remove(id);
}

/// Removes a chat from the store with everything kept about it: its events, cards, search text and
/// attachments, its options, its bypass opt-in, the trust of its mods, its pin in its project's
/// list, and what its moves copied into other accounts' folders.
pub(crate) fn forget(rt: &Runtime, profile: &ProfileId, id: &SessionId) -> Result<(), CommandError> {
    let db = rt.db()?;
    let project = db.get_session(id)?.map(|s| s.project_id);
    super::continue_in::forget_chat(rt, id);
    crate::attachments::delete_chat(&rt.adapter.config().paths, db, profile, id)?;
    for key in [options_key(id), super::bypass::bypass_key(id), crate::trust::mods_key(id)] {
        if let Err(e) = rt.store.setting_delete(&key) {
            tracing::warn!(error = %e, "cannot delete what is kept about a chat");
        }
    }
    if let Some(project) = project
        && let Err(e) = crate::project_meta::forget_chat(&rt.store, &project, id)
    {
        tracing::warn!(error = %e, "cannot unpin a deleted chat");
    }
    Ok(())
}

/// Export as Markdown: the system save dialog picks the file (the chat's title as the
/// name), then the conversation is written there ([`export`]). Returns the path, or null
/// when the user cancelled (or another picker is open). Nothing reaches a CLI.
#[tauri::command]
#[specta::specta]
pub async fn session_export_markdown(
    window: tauri::WebviewWindow,
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
) -> Result<Option<String>, CommandError> {
    let rt = Arc::clone(&rt);
    let (session, project, account) = {
        let rt = Arc::clone(&rt);
        let id = session_id.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<_, CommandError> {
            let db = rt.db()?;
            let session = db.get_session(&id)?.ok_or_else(|| CommandError::not_found(format!("no session {id}")))?;
            let project =
                db.get_project(&session.project_id)?.map(|p| p.path.display().to_string()).unwrap_or_default();
            let account = db.get_profile(&session.profile_id)?.map(|p| p.label).unwrap_or_default();
            Ok((session, project, account))
        })
        .await
        .map_err(CommandError::join)??
    };
    let Some(slot) = PickerSlot::take() else { return Ok(None) };
    let owner = window_handle(&window);
    let name = file_name(&session.title);
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let _slot = slot;
        platform::pick_save_file(owner, "Export chat as Markdown", &name, ("Markdown", "*.md"), "md")
    })
    .await
    .map_err(CommandError::join)?
    .map_err(|e| {
        tracing::error!(error = %e, "the save dialog failed");
        CommandError::new(crate::runtime::CommandErrorKind::Platform, None, e.to_string())
    })?;
    let Some(path) = picked else { return Ok(None) };
    let written = path.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), CommandError> {
        let db = rt.db()?;
        let meta = ExportMeta { session: &session, project: &project, account: &account, exported_at: now() };
        let mut md = MarkdownExport::new(&meta);
        let mut after = 0;
        while !md.full() {
            let page = db.events_after(&session.id, after, EXPORT_PAGE)?;
            let Some(last) = page.last() else { break };
            after = last.seq;
            for e in &page {
                md.add(e);
            }
        }
        std::fs::write(&written, md.finish()).map_err(|e| {
            tracing::warn!(error = %e, "cannot write the export");
            CommandError::new(crate::runtime::CommandErrorKind::Platform, None, format!("cannot write the file: {e}"))
        })
    })
    .await
    .map_err(CommandError::join)??;
    tracing::info!(session = %session_id, "chat exported");
    remember_written(&path);
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// "Show in Explorer" on the notice of an export or a Save as (the user's click): Explorer on the
/// file's folder with it selected. Only a file one of them wrote in this run; anything else is
/// `notExported`.
#[tauri::command]
#[specta::specta]
pub async fn session_export_show(path: String) -> Result<(), CommandError> {
    let path = std::path::PathBuf::from(path);
    if !lock(&EXPORTED).contains(&path) {
        return Err(CommandError::refused("notExported", "only a file an export wrote can be shown"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        crate::external::open(crate::external::ExternalTarget::Explorer, &path, false, None, None)
    })
    .await
    .map_err(CommandError::join)?
    .map_err(|e| CommandError::new(crate::runtime::CommandErrorKind::Platform, None, e.to_string()))
}

/// Send now on a queued message (`itemId` of its `userPrompt`; one click): taken back as
/// Take back does (`cancel_async_message`, the receipt), then the same message again with
/// `priority: "now"`; the result names the new message (`itemId`). `notQueued` when it no
/// longer waits or Claude Code has read it already (nothing is written again),
/// `notRunning` without a process.
#[tauri::command]
#[specta::specta]
pub async fn session_send_now(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    item_id: String,
) -> Result<SendResult, CommandError> {
    let live = rt.sessions.get(&session_id)?;
    rt.check_not_ending()?;
    let sent = live.chat.send_now(&item_id).await.map_err(CommandError::from_core)?;
    Ok(send_result(sent))
}

#[cfg(test)]
mod tests {
    use super::*;
    use monolith_core::Paths;
    use monolith_store::{AttachmentOrigin, AttachmentRow};

    fn runtime(tmp: &std::path::Path) -> Arc<Runtime> {
        let paths = Paths { root: tmp.join("home") };
        Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::sqlite_in_memory().unwrap()))
    }

    fn seed(rt: &Runtime) -> Session {
        let db = rt.db().unwrap();
        let ts = Timestamp(1);
        let profile = Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "Work".into(),
            color: "#4f8cff".into(),
            home_dir: None,
            identity_pin: None,
            created_at: ts,
        };
        db.upsert_profile(&profile).unwrap();
        let project = Project {
            id: ProjectId::new("p1"),
            name: "demo".into(),
            path: std::path::PathBuf::from(r"C:\src\demo"),
            repo: None,
        };
        db.upsert_project(&project).unwrap();
        let session = Session {
            id: SessionId::new("s1"),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id.clone(),
            project_id: project.id.clone(),
            worktree_id: None,
            vendor_sessions: vec![],
            title: "Demo".into(),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: ts,
            archived: false,
            started_identity: None,
            fork: None,
            moves: Vec::new(),
        };
        db.upsert_session(&session).unwrap();
        session
    }

    #[test]
    fn a_forgotten_chat_leaves_neither_a_row_nor_attachments_nor_settings() {
        let tmp = tempfile::tempdir().unwrap();
        let rt = runtime(tmp.path());
        let s = seed(&rt);
        let db = rt.db().unwrap();
        let paths = &rt.adapter.config().paths;
        let folder = paths.session_attachments(&s.profile_id, &s.id);
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("a".repeat(64)), b"png").unwrap();
        db.put_attachment(&AttachmentRow {
            session_id: s.id.clone(),
            hash: "a".repeat(64),
            origin: AttachmentOrigin::User,
            media_type: "image/png".into(),
            bytes: 3,
            original_bytes: Some(3),
            thumb_bytes: None,
            width: None,
            height: None,
            created_at: Timestamp(1),
        })
        .unwrap();
        save_options(&rt, &s.id, &ChatOptions::default());
        let kept = [options_key(&s.id), super::super::bypass::bypass_key(&s.id), crate::trust::mods_key(&s.id)];
        for key in &kept[1..] {
            rt.store.setting_set(key, &serde_json::json!({})).unwrap();
        }
        assert!(kept.iter().all(|key| rt.store.setting_get(key).unwrap().is_some()));
        let meta = format!("project.meta.{}", s.project_id);
        rt.store.setting_set(&meta, &serde_json::json!({ "pin": 0, "chats": [s.id] })).unwrap();

        forget(&rt, &s.profile_id, &s.id).unwrap();
        assert!(db.get_session(&s.id).unwrap().is_none());
        assert!(!folder.exists(), "its attachments are gone");
        for key in &kept {
            assert!(rt.store.setting_get(key).unwrap().is_none(), "{key} is gone");
        }
        let meta = rt.store.setting_get(&meta).unwrap().unwrap();
        assert_eq!((&meta["pin"], &meta["chats"]), (&serde_json::json!(0), &serde_json::json!([])), "unpinned only");
    }

    #[test]
    fn explorer_shows_only_what_an_export_wrote() {
        let tmp = tempfile::tempdir().unwrap();
        let elsewhere = tmp.path().join("notes.md");
        std::fs::write(&elsewhere, "x").unwrap();
        let shown = tauri::async_runtime::block_on(session_export_show(elsewhere.display().to_string()));
        assert_eq!(shown.unwrap_err().code.as_deref(), Some("notExported"));
    }

    #[test]
    fn archived_chats_leave_the_lists_and_come_back() {
        let tmp = tempfile::tempdir().unwrap();
        let rt = runtime(tmp.path());
        let s = seed(&rt);
        let db = rt.db().unwrap();
        let visible = |all: bool| {
            db.list_sessions(&monolith_store::SessionFilter { include_archived: all, ..Default::default() })
                .unwrap()
                .len()
        };
        db.set_session_archived(&s.id, true).unwrap();
        assert_eq!((visible(false), visible(true)), (0, 1), "hidden from the lists, kept");
        assert!(db.get_session(&s.id).unwrap().unwrap().archived);
        db.set_session_archived(&s.id, false).unwrap();
        assert_eq!(visible(false), 1);
    }
}
