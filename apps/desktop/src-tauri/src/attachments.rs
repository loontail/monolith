//! Chat attachments in the shell:
//! the index of the images each chat stored, the per-chat cap, the thumbnail command, and
//! the delete paths. The files are written by the chat itself
//! (`monolith_adapter_claude::attachments`) before the events that reference them go out.
//!
//! - **Index.** `persist` hands every stored `userPrompt` and `toolCallFinished` here: each
//!   reference marked `stored` becomes a row (`monolith_store::AttachmentRow`), then the
//!   chat's cap is checked and files are evicted in order (tool-result originals first).
//! - **Thumbnail.** `attachment_thumbnail(sessionId, hash)` returns the bytes raw (an
//!   `ArrayBuffer` in the UI, no base64 in JSON). The hash is checked before any path is
//!   built; the chat's profile comes from the store, never from the caller.
//! - **Save as.** `attachment_save_as(sessionId, hash, name)`: the system save dialog picks a file
//!   (the name the UI suggests, the extension of the image's sniffed type), then the kept original is
//!   copied there; "Show in Explorer" on its notice is `session_export_show`. Only an original the
//!   chat kept, never its thumbnail; the user's click only.
//! - **Lifetime.** A deleted chat's folder goes with its row ([`delete_chat`]); a deleted
//!   profile's folder with the profile ([`remove_profile`]). Nothing purges by age: the
//!   retention pass is not built.

use std::collections::HashMap;
use std::sync::Arc;

use monolith_adapter_claude::attachments::{self as files, Entry, Origin, Part, SESSION_CAP_BYTES};
use monolith_core::{Event, EventKind, Paths, ProfileId, SessionId};
use monolith_store::{AttachmentOrigin, AttachmentRow, Store, StoreError};
use serde_json::Value;
use tauri::State;
use tauri::ipc::{InvokeResponseBody, IpcResponse};

use crate::runtime::{CommandError, Runtime};

/// Raw bytes for the UI (`ArrayBuffer`): Tauri sends them as the IPC body, not as JSON.
pub struct AttachmentBytes(pub Vec<u8>);

impl IpcResponse for AttachmentBytes {
    fn body(self) -> tauri::Result<InvokeResponseBody> {
        Ok(InvokeResponseBody::Raw(self.0))
    }
}

impl specta::Type for AttachmentBytes {
    fn definition(_: &mut specta::Types) -> specta::datatype::DataType {
        specta::datatype::DataType::Reference(specta_typescript::define("ArrayBuffer"))
    }
}

fn num(v: &Value, key: &str) -> Option<u64> {
    v.get(key).and_then(Value::as_u64)
}

/// The stored references of an event, with their origin.
fn references(e: &Event) -> Vec<(&Value, AttachmentOrigin)> {
    let (list, origin) = match e.kind {
        EventKind::UserPrompt => (e.payload.get("attachments"), AttachmentOrigin::User),
        EventKind::ToolCallFinished => {
            (e.payload.get("result").and_then(|r| r.get("attachments")), AttachmentOrigin::Tool)
        }
        _ => return Vec::new(),
    };
    list.and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|r| r.get("stored") == Some(&Value::Bool(true)))
        .map(|r| (r, origin))
        .collect()
}

/// Indexes the images `e` references (a stored event), then holds the chat's cap.
pub(crate) fn index_event(paths: &Paths, db: &Store, profile: &ProfileId, e: &Event) -> Result<(), StoreError> {
    let refs = references(e);
    if refs.is_empty() {
        return Ok(());
    }
    for (r, origin) in refs {
        let Some(hash) = r.get("hash").and_then(Value::as_str).filter(|h| files::is_hash(h)) else { continue };
        db.put_attachment(&AttachmentRow {
            session_id: e.session_id.clone(),
            hash: hash.to_string(),
            origin,
            media_type: r.get("mediaType").and_then(Value::as_str).unwrap_or("").chars().take(64).collect(),
            bytes: num(r, "bytes").unwrap_or(0),
            original_bytes: num(r, "originalBytes"),
            thumb_bytes: num(r, "thumbBytes"),
            width: num(r, "width").and_then(|w| u32::try_from(w).ok()),
            height: num(r, "height").and_then(|h| u32::try_from(h).ok()),
            created_at: e.ts,
        })?;
    }
    enforce_cap(paths, db, profile, &e.session_id, SESSION_CAP_BYTES)
}

/// Deletes files of the chat until it fits in `cap` ([`files::eviction_plan`]) and
/// records what is left.
pub(crate) fn enforce_cap(
    paths: &Paths,
    db: &Store,
    profile: &ProfileId,
    session: &SessionId,
    cap: u64,
) -> Result<(), StoreError> {
    let rows = db.attachments(session)?;
    let entries: Vec<Entry> = rows
        .iter()
        .map(|r| Entry {
            hash: r.hash.clone(),
            origin: match r.origin {
                AttachmentOrigin::User => Origin::User,
                AttachmentOrigin::Tool => Origin::Tool,
            },
            original_bytes: r.original_bytes,
            thumb_bytes: r.thumb_bytes,
            created_at: r.created_at.0,
        })
        .collect();
    let plan = files::eviction_plan(&entries, cap);
    if plan.is_empty() {
        return Ok(());
    }
    let Ok(dir) = files::session_dir(paths, profile, session) else { return Ok(()) };
    let mut left: HashMap<&str, (Option<u64>, Option<u64>)> =
        rows.iter().map(|r| (r.hash.as_str(), (r.original_bytes, r.thumb_bytes))).collect();
    for (hash, part) in &plan {
        if let Err(e) = files::remove(&dir, hash, *part) {
            tracing::warn!(error = %e, "cannot evict an attachment");
            continue;
        }
        if let Some(sizes) = left.get_mut(hash.as_str()) {
            match part {
                Part::Original => sizes.0 = None,
                Part::Thumbnail => sizes.1 = None,
            }
        }
    }
    for (hash, _) in &plan {
        if let Some((original, thumb)) = left.get(hash.as_str()) {
            db.set_attachment_files(session, hash, *original, *thumb)?;
        }
    }
    tracing::info!(session = %session, evicted = plan.len(), "attachment cap: files evicted");
    Ok(())
}

/// Deletes a chat: its attachment folder, then its row (events, interactions, search and
/// attachment rows go by cascade).
pub(crate) fn delete_chat(
    paths: &Paths,
    db: &Store,
    profile: &ProfileId,
    session: &SessionId,
) -> Result<(), StoreError> {
    if let Err(e) = files::remove_session(paths, profile, session) {
        tracing::warn!(error = %e, "cannot delete a chat's attachments");
    }
    db.delete_session(session)
}

/// A deleted profile's attachments (its chats are gone).
pub(crate) fn remove_profile(paths: &Paths, profile: &ProfileId) {
    if let Err(e) = files::remove_profile(paths, profile) {
        tracing::warn!(error = %e, "cannot delete a profile's attachments");
    }
}

/// The bytes [`attachment_thumbnail`] returns (blocking): the chat's profile comes from
/// the store, the hash is checked before a path is built.
pub(crate) fn thumbnail_bytes(rt: &Runtime, session_id: &SessionId, hash: &str) -> Result<Vec<u8>, CommandError> {
    if !files::is_hash(hash) {
        return Err(CommandError::invalid("not an attachment hash"));
    }
    let session =
        rt.db()?.get_session(session_id)?.ok_or_else(|| CommandError::not_found(format!("no session {session_id}")))?;
    let dir = files::session_dir(&rt.adapter.config().paths, &session.profile_id, &session.id)
        .map_err(|e| CommandError::invalid(e.to_string()))?;
    match files::thumbnail(&dir, hash) {
        Ok(bytes) => Ok(bytes),
        Err(files::AttachmentError::NotFound) => Err(CommandError::not_found("the image is not stored")),
        Err(files::AttachmentError::BadHash | files::AttachmentError::BadId) => {
            Err(CommandError::invalid("not an attachment"))
        }
        Err(e) => {
            tracing::warn!(error = %e, "cannot read an attachment");
            Err(CommandError::not_found("the image cannot be read"))
        }
    }
}

/// The thumbnail of an image a chat stored (its thumbnail file, else the original), as
/// raw bytes. Refused for a hash that is not 64 lowercase hex digits; `notFound` when the
/// chat or the file does not exist (evicted, purged, never stored). A read only.
#[tauri::command]
#[specta::specta]
pub async fn attachment_thumbnail(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    hash: String,
) -> Result<AttachmentBytes, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || thumbnail_bytes(&rt, &session_id, &hash).map(AttachmentBytes))
        .await
        .map_err(CommandError::join)?
}

/// The save dialog's file type and extension for image bytes; None for anything but the four types
/// a chat stores.
fn save_type(bytes: &[u8]) -> Option<(&'static str, &'static str, &'static str)> {
    Some(match files::sniff(bytes)? {
        "image/png" => ("PNG image", "*.png", "png"),
        "image/jpeg" => ("JPEG image", "*.jpg;*.jpeg", "jpg"),
        "image/gif" => ("GIF image", "*.gif", "gif"),
        _ => ("WebP image", "*.webp", "webp"),
    })
}

/// The name the save dialog suggests: `name` without its extension (the image's own type gives
/// one), safe on Windows, `image` when nothing is left of it.
fn suggested_name(name: &str, extension: &str) -> String {
    let stem = std::path::Path::new(name.trim()).file_stem().and_then(|s| s.to_str()).unwrap_or("");
    crate::sessions::export::safe_file_name(stem, "image", extension)
}

/// The original bytes of an image a chat stored (blocking): the chat's profile comes from the
/// store, the hash is checked before a path is built.
pub(crate) fn original_bytes(rt: &Runtime, session_id: &SessionId, hash: &str) -> Result<Vec<u8>, CommandError> {
    if !files::is_hash(hash) {
        return Err(CommandError::invalid("not an attachment hash"));
    }
    let session =
        rt.db()?.get_session(session_id)?.ok_or_else(|| CommandError::not_found(format!("no session {session_id}")))?;
    let dir = files::session_dir(&rt.adapter.config().paths, &session.profile_id, &session.id)
        .map_err(|e| CommandError::invalid(e.to_string()))?;
    match files::original(&dir, hash) {
        Ok(bytes) => Ok(bytes),
        Err(files::AttachmentError::NotFound) => Err(CommandError::not_found("the original is not kept")),
        Err(files::AttachmentError::BadHash | files::AttachmentError::BadId) => {
            Err(CommandError::invalid("not an attachment"))
        }
        Err(e) => {
            tracing::warn!(error = %e, "cannot read an attachment");
            Err(CommandError::not_found("the image cannot be read"))
        }
    }
}

/// Save as for an image a chat stored (a tool's screenshot, a pasted image), on the user's click:
/// the system save dialog picks the file, suggesting `name` with the extension of the image's
/// type, then its kept original is written there. Returns the path, or null when the user
/// cancelled (or another picker is open). `notFound` when only its thumbnail is kept.
#[tauri::command]
#[specta::specta]
pub async fn attachment_save_as(
    window: tauri::WebviewWindow,
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    hash: String,
    name: String,
) -> Result<Option<String>, CommandError> {
    let rt = Arc::clone(&rt);
    let bytes = tauri::async_runtime::spawn_blocking(move || original_bytes(&rt, &session_id, &hash))
        .await
        .map_err(CommandError::join)??;
    let Some((type_name, pattern, extension)) = save_type(&bytes) else {
        return Err(CommandError::invalid("not an image"));
    };
    let Some(slot) = crate::ipc::folders::PickerSlot::take() else { return Ok(None) };
    let owner = crate::ipc::folders::window_handle(&window);
    let suggested = suggested_name(&name, extension);
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let _slot = slot;
        crate::platform::pick_save_file(owner, "Save image", &suggested, (type_name, pattern), extension)
    })
    .await
    .map_err(CommandError::join)?
    .map_err(|e| {
        tracing::error!(error = %e, "the save dialog failed");
        CommandError::new(crate::runtime::CommandErrorKind::Platform, None, e.to_string())
    })?;
    let Some(path) = picked else { return Ok(None) };
    let written = path.clone();
    tauri::async_runtime::spawn_blocking(move || std::fs::write(&written, bytes))
        .await
        .map_err(CommandError::join)?
        .map_err(|e| {
            tracing::warn!(error = %e, "cannot write a saved image");
            CommandError::new(crate::runtime::CommandErrorKind::Platform, None, format!("cannot write the file: {e}"))
        })?;
    tracing::info!("image saved");
    crate::sessions::manage::remember_written(&path);
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use monolith_adapter_claude::attachments::{NewAttachment, keep_blocking};
    use monolith_core::*;
    use serde_json::json;

    use super::*;

    fn png(w: u32, h: u32, shade: u8) -> Vec<u8> {
        // An RGB PNG with one stored (uncompressed) deflate block; this crate has no image
        // encoder of its own.
        fn crc(data: &[u8]) -> u32 {
            let mut c = 0xffff_ffffu32;
            for b in data {
                c ^= u32::from(*b);
                for _ in 0..8 {
                    c = if c & 1 != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
                }
            }
            !c
        }
        fn chunk(out: &mut Vec<u8>, kind: &[u8], data: &[u8]) {
            out.extend((data.len() as u32).to_be_bytes());
            let mut body = kind.to_vec();
            body.extend(data);
            out.extend(&body);
            out.extend(crc(&body).to_be_bytes());
        }
        let row: Vec<u8> = std::iter::once(0).chain((0..w).flat_map(|_| [shade, 64, 128])).collect();
        let raw: Vec<u8> = (0..h).flat_map(|_| row.iter().copied()).collect();
        let (mut a, mut b) = (1u32, 0u32);
        for x in &raw {
            a = (a + u32::from(*x)) % 65521;
            b = (b + a) % 65521;
        }
        let mut z = vec![0x78, 0x01, 1];
        z.extend((raw.len() as u16).to_le_bytes());
        z.extend((!(raw.len() as u16)).to_le_bytes());
        z.extend(&raw);
        z.extend(((b << 16) | a).to_be_bytes());
        let mut ihdr = Vec::new();
        ihdr.extend(w.to_be_bytes());
        ihdr.extend(h.to_be_bytes());
        ihdr.extend([8, 2, 0, 0, 0]);
        let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
        chunk(&mut out, b"IHDR", &ihdr);
        chunk(&mut out, b"IDAT", &z);
        chunk(&mut out, b"IEND", &[]);
        out
    }

    fn setup() -> (tempfile::TempDir, Paths, Store, ProfileId, SessionId) {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        let db = Store::open_in_memory().unwrap();
        let profile = Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "P".into(),
            color: "#fff".into(),
            home_dir: None,
            identity_pin: None,
            created_at: Timestamp(1),
        };
        db.upsert_profile(&profile).unwrap();
        let project = Project { id: ProjectId::new("p"), name: "p".into(), path: PathBuf::from(r"C:\p"), repo: None };
        db.upsert_project(&project).unwrap();
        let session = Session {
            id: SessionId::new("s1"),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id.clone(),
            project_id: project.id.clone(),
            worktree_id: None,
            vendor_sessions: vec![],
            title: String::new(),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: None,
            fork: None,
            moves: Vec::new(),
        };
        db.upsert_session(&session).unwrap();
        (tmp, paths, db, profile.id, session.id)
    }

    /// Stores `images` as the chat does and returns the annotated event.
    fn stored_event(
        paths: &Paths,
        p: &ProfileId,
        s: &SessionId,
        kind: EventKind,
        ts: i64,
        images: &[NewAttachment],
    ) -> Event {
        let dir = files::session_dir(paths, p, s).unwrap();
        let stored = keep_blocking(&dir, images);
        let refs: Vec<Value> = images.iter().map(NewAttachment::reference).collect();
        let payload = match kind {
            EventKind::UserPrompt => json!({ "text": "x", "attachments": refs }),
            _ => json!({ "toolUseId": "t", "result": { "text": "", "attachments": refs } }),
        };
        let mut e = Event::new(s.clone(), Timestamp(ts), kind, EventSource::Stream, payload);
        files::annotate(std::slice::from_mut(&mut e), &stored);
        e
    }

    #[test]
    fn stored_references_are_indexed_once_per_hash() {
        let (_tmp, paths, db, p, s) = setup();
        let img = NewAttachment::new(png(8, 8, 10), files::Origin::User).unwrap();
        let tool = NewAttachment { origin: files::Origin::Tool, ..img.clone() };
        index_event(
            &paths,
            &db,
            &p,
            &stored_event(&paths, &p, &s, EventKind::UserPrompt, 10, std::slice::from_ref(&img)),
        )
        .unwrap();
        index_event(&paths, &db, &p, &stored_event(&paths, &p, &s, EventKind::ToolCallFinished, 20, &[tool])).unwrap();
        let rows = db.attachments(&s).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!((rows[0].origin, rows[0].created_at), (AttachmentOrigin::User, Timestamp(10)));
        assert_eq!((rows[0].width, rows[0].height), (Some(8), Some(8)));
        assert!(rows[0].original_bytes.is_some() && rows[0].thumb_bytes.is_some());
        // A reference that was not stored is not indexed.
        let mut lost = stored_event(&paths, &p, &s, EventKind::ToolCallFinished, 30, &[]);
        lost.payload["result"]["attachments"] = json!([{ "hash": files::sha256_hex(b"x"), "stored": false }]);
        index_event(&paths, &db, &p, &lost).unwrap();
        assert_eq!(db.attachments(&s).unwrap().len(), 1);
    }

    #[test]
    fn the_cap_evicts_tool_originals_first() {
        let (_tmp, paths, db, p, s) = setup();
        let user = NewAttachment::new(png(30, 30, 1), files::Origin::User).unwrap();
        let tool_old = NewAttachment::new(png(30, 30, 2), files::Origin::Tool).unwrap();
        let tool_new = NewAttachment::new(png(30, 30, 3), files::Origin::Tool).unwrap();
        for (i, (kind, a)) in [
            (EventKind::UserPrompt, &user),
            (EventKind::ToolCallFinished, &tool_old),
            (EventKind::ToolCallFinished, &tool_new),
        ]
        .into_iter()
        .enumerate()
        {
            let e = stored_event(&paths, &p, &s, kind, 10 * (i as i64 + 1), std::slice::from_ref(a));
            index_event(&paths, &db, &p, &e).unwrap();
        }
        let size = user.data.len() as u64;
        // Room for everything but one original.
        enforce_cap(&paths, &db, &p, &s, 6 * size - 1).unwrap();
        let dir = files::session_dir(&paths, &p, &s).unwrap();
        let row = |a: &NewAttachment| db.attachment(&s, &a.hash).unwrap().unwrap();
        assert_eq!(row(&tool_old).original_bytes, None, "the oldest tool original goes first");
        assert!(!dir.join(&tool_old.hash).exists());
        assert!(row(&tool_new).original_bytes.is_some() && row(&user).original_bytes.is_some());
        // Room for the thumbnails only: both tool originals, then the user's.
        enforce_cap(&paths, &db, &p, &s, 3 * size).unwrap();
        for a in [&user, &tool_old, &tool_new] {
            assert_eq!(row(a).original_bytes, None);
            assert!(row(a).thumb_bytes.is_some(), "thumbnails stay");
            assert!(files::thumbnail(&dir, &a.hash).is_ok());
        }
    }

    #[test]
    fn a_deleted_chat_takes_its_attachments_and_a_removed_profile_its_folder() {
        let (_tmp, paths, db, p, s) = setup();
        let old = NewAttachment::new(png(9, 9, 1), files::Origin::Tool).unwrap();
        let new = NewAttachment::new(png(9, 9, 2), files::Origin::User).unwrap();
        index_event(
            &paths,
            &db,
            &p,
            &stored_event(&paths, &p, &s, EventKind::ToolCallFinished, 100, std::slice::from_ref(&old)),
        )
        .unwrap();
        index_event(
            &paths,
            &db,
            &p,
            &stored_event(&paths, &p, &s, EventKind::UserPrompt, 900, std::slice::from_ref(&new)),
        )
        .unwrap();
        let dir = files::session_dir(&paths, &p, &s).unwrap();
        assert!(files::thumbnail(&dir, &old.hash).is_ok() && files::thumbnail(&dir, &new.hash).is_ok());
        delete_chat(&paths, &db, &p, &s).unwrap();
        assert!(!dir.exists());
        assert!(db.get_session(&s).unwrap().is_none());
        assert!(db.attachments(&s).unwrap().is_empty());
        remove_profile(&paths, &p);
        assert!(!paths.attachments().join(p.as_str()).exists());
    }

    #[test]
    fn the_thumbnail_command_reads_only_valid_hashes_of_stored_chats() {
        use crate::runtime::CommandErrorKind;
        use crate::store::StoreHandle;
        let (_tmp, paths, db, p, s) = setup();
        let rt = Runtime::for_tests(&paths, Arc::new(StoreHandle::sqlite_in_memory().unwrap()));
        let store = rt.db().unwrap();
        // The same rows in the runtime's own store.
        store.upsert_profile(&db.get_profile(&p).unwrap().unwrap()).unwrap();
        store.upsert_project(&db.get_project(&ProjectId::new("p")).unwrap().unwrap()).unwrap();
        store.upsert_session(&db.get_session(&s).unwrap().unwrap()).unwrap();
        let img = NewAttachment::new(png(12, 7, 9), files::Origin::User).unwrap();
        let e = stored_event(&paths, &p, &s, EventKind::UserPrompt, 10, std::slice::from_ref(&img));
        index_event(&paths, store, &p, &e).unwrap();
        assert_eq!(thumbnail_bytes(&rt, &s, &img.hash).unwrap(), img.data);
        for bad in ["..\\x", "../x", &img.hash.to_uppercase(), ""] {
            assert_eq!(thumbnail_bytes(&rt, &s, bad).unwrap_err().kind, CommandErrorKind::InvalidValue, "{bad}");
        }
        let other = files::sha256_hex(b"other");
        assert_eq!(thumbnail_bytes(&rt, &s, &other).unwrap_err().kind, CommandErrorKind::NotFound);
        assert_eq!(
            thumbnail_bytes(&rt, &SessionId::new("nope"), &img.hash).unwrap_err().kind,
            CommandErrorKind::NotFound
        );
        delete_chat(&paths, store, &p, &s).unwrap();
        assert_eq!(thumbnail_bytes(&rt, &s, &img.hash).unwrap_err().kind, CommandErrorKind::NotFound);
    }

    /// Save as copies the original the chat kept, never its thumbnail, under a name of the image's
    /// own type.
    #[test]
    fn save_as_reads_only_a_kept_original_and_names_it_by_its_type() {
        use crate::runtime::CommandErrorKind;
        use crate::store::StoreHandle;
        let (_tmp, paths, db, p, s) = setup();
        let rt = Runtime::for_tests(&paths, Arc::new(StoreHandle::sqlite_in_memory().unwrap()));
        let store = rt.db().unwrap();
        store.upsert_profile(&db.get_profile(&p).unwrap().unwrap()).unwrap();
        store.upsert_project(&db.get_project(&ProjectId::new("p")).unwrap().unwrap()).unwrap();
        store.upsert_session(&db.get_session(&s).unwrap().unwrap()).unwrap();
        let img = NewAttachment::new(png(12, 7, 9), files::Origin::Tool).unwrap();
        let e = stored_event(&paths, &p, &s, EventKind::ToolCallFinished, 10, std::slice::from_ref(&img));
        index_event(&paths, store, &p, &e).unwrap();
        assert_eq!(original_bytes(&rt, &s, &img.hash).unwrap(), img.data);
        for bad in ["..\\x", "../x", &img.hash.to_uppercase(), ""] {
            assert_eq!(original_bytes(&rt, &s, bad).unwrap_err().kind, CommandErrorKind::InvalidValue, "{bad}");
        }
        assert_eq!(original_bytes(&rt, &s, &files::sha256_hex(b"x")).unwrap_err().kind, CommandErrorKind::NotFound);
        // Evicted: its thumbnail still shows, but there is nothing to save.
        let dir = files::session_dir(&paths, &p, &s).unwrap();
        files::remove(&dir, &img.hash, files::Part::Original).unwrap();
        assert!(thumbnail_bytes(&rt, &s, &img.hash).is_ok());
        assert_eq!(original_bytes(&rt, &s, &img.hash).unwrap_err().kind, CommandErrorKind::NotFound);

        assert_eq!(save_type(&img.data), Some(("PNG image", "*.png", "png")));
        assert_eq!(save_type(b"not an image"), None);
        assert_eq!(suggested_name("login-resize.png", "png"), "login-resize.png");
        assert_eq!(suggested_name("shot.webp", "jpg"), "shot.jpg", "the type the bytes are");
        assert_eq!(suggested_name("", "gif"), "image.gif");
        assert_eq!(suggested_name("../../evil.exe", "png"), "evil.png");
        assert_eq!(suggested_name("con.png", "png"), "image-con.png");
    }
}
