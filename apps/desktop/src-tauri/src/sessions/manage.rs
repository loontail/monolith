//! The chat menu's lifecycle actions (W3-08; docs/design/chat-structured.md §15): archive
//! and unarchive, delete, export as Markdown, and the queue controls of a queued message
//! (Take back, Send now). Each command runs only on the user's click. Archive, delete and
//! export reach no CLI; Take back and Send now are control requests of the chat's running
//! process ([`ChatSession::take_back`], [`ChatSession::send_now`]).
//!
//! Delete removes the chat from Dardanus: its process ends first (as Stop does), then its
//! row with its events, cards, search text and attachments, and its stored options. The
//! CLI's own transcript is not touched: it follows the profile's retention
//! (`cleanupPeriodDays`), which the dialog says. W6-01's archive copy of a transcript joins
//! this delete when it exists.

use super::*;
use crate::ipc::folders::{PickerSlot, window_handle};
use crate::platform;
use export::{ExportMeta, MarkdownExport, file_name};
use lifecycle::{SendResult, send_result};
use options::options_key;

use super::export;

/// Stored events read per page while exporting.
const EXPORT_PAGE: u32 = 2000;

/// Archive (`true`) or unarchive a chat: it leaves the project lists for the sidebar's
/// Archived section, or comes back. Its process, if one runs, is not touched.
#[tauri::command]
#[specta::specta]
pub async fn session_archive(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    archived: bool,
) -> Result<(), CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        let db = rt.db()?;
        db.get_session(&session_id)?.ok_or_else(|| CommandError::not_found(format!("no session {session_id}")))?;
        db.set_session_archived(&session_id, archived)?;
        Ok(())
    })
    .await
    .map_err(CommandError::join)?
}

/// Delete…: the chat leaves Dardanus (module docs). A running process is stopped first,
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
    if let Some(live) = rt.sessions.find(&session_id) {
        if live.chat.is_running() {
            // A Stop already under way is fine: the wait below covers it.
            if let Err(e) = live.handle.stop().await {
                tracing::debug!(error = %e, "stop before delete");
            }
        }
        live.chat.close().await;
        rt.sessions.remove(&session_id);
    }
    lock(&rt.sessions.waiting).remove(&session_id);
    let rt2 = Arc::clone(&rt);
    let id = session_id.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), CommandError> {
        let db = rt2.db()?;
        crate::attachments::delete_chat(&rt2.adapter.config().paths, db, &profile, &id)?;
        if let Err(e) = rt2.store.setting_delete(&options_key(&id)) {
            tracing::warn!(error = %e, "cannot delete a chat's options");
        }
        Ok(())
    })
    .await
    .map_err(CommandError::join)??;
    tracing::info!(session = %session_id, "chat deleted");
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
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Take back on a queued message (`itemId` of its `userPrompt`): `cancel_async_message`
/// to the chat's running CLI; the bubble goes with the `messageTakenBack` event after the
/// receipt. `notQueued` when Claude Code has read it already, `notRunning` without a
/// process.
#[tauri::command]
#[specta::specta]
pub async fn session_take_back(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    item_id: String,
) -> Result<(), CommandError> {
    let live = rt.sessions.get(&session_id)?;
    live.chat.take_back(&item_id).await.map_err(CommandError::from_core)
}

/// Send now on a queued message (one click): taken back as above, then the same message
/// again with `priority: "now"`; the result names the new message (`itemId`).
#[tauri::command]
#[specta::specta]
pub async fn session_send_now(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    item_id: String,
) -> Result<SendResult, CommandError> {
    let live = rt.sessions.get(&session_id)?;
    let sent = live.chat.send_now(&item_id).await.map_err(CommandError::from_core)?;
    Ok(send_result(sent))
}

#[cfg(test)]
mod tests {
    use super::*;
    use dardanus_core::{Paths, TransportKind};
    use dardanus_store::{AttachmentOrigin, AttachmentRow};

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
            env_allowlist: vec![],
            identity_pin: None,
            policy_flags: dardanus_core::PolicyFlags::default(),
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
            transport: TransportKind::StreamJson,
            vendor_sessions: vec![],
            title: "Demo".into(),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: ts,
            archived: false,
            started_identity: None,
        };
        db.upsert_session(&session).unwrap();
        session
    }

    #[test]
    fn the_delete_hook_removes_the_row_its_attachments_and_its_options() {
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
        assert!(rt.store.setting_get(&options_key(&s.id)).unwrap().is_some());

        crate::attachments::delete_chat(paths, db, &s.profile_id, &s.id).unwrap();
        rt.store.setting_delete(&options_key(&s.id)).unwrap();
        assert!(db.get_session(&s.id).unwrap().is_none());
        assert!(!folder.exists(), "its attachments are gone");
        assert!(rt.store.setting_get(&options_key(&s.id)).unwrap().is_none());
    }

    #[test]
    fn archived_chats_leave_the_lists_and_come_back() {
        let tmp = tempfile::tempdir().unwrap();
        let rt = runtime(tmp.path());
        let s = seed(&rt);
        let db = rt.db().unwrap();
        let visible = |all: bool| {
            db.list_sessions(&dardanus_store::SessionFilter { include_archived: all, ..Default::default() })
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
