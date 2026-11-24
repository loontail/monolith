//! The attachment index (roadmap W2-09; migration `0002_w2-09_attachments.sql`): which
//! images each chat carried and what of them is still on disk. The files themselves are
//! written and removed by `dardanus_adapter_claude::attachments`; this index drives the
//! per-chat cap (the eviction order needs origin, age and sizes) and retention.

use dardanus_core::{ProfileId, SessionId, Timestamp};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::codec::{to_i64, to_u64};
use crate::{Result, Store, StoreError};

/// Who brought the image into the chat; a user attachment that a tool also returned
/// stays `user`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AttachmentOrigin {
    User,
    Tool,
}

impl AttachmentOrigin {
    fn text(self) -> &'static str {
        match self {
            AttachmentOrigin::User => "user",
            AttachmentOrigin::Tool => "tool",
        }
    }

    fn from_text(t: &str) -> Result<AttachmentOrigin> {
        match t {
            "user" => Ok(AttachmentOrigin::User),
            "tool" => Ok(AttachmentOrigin::Tool),
            other => Err(StoreError::Invalid(format!("attachment origin {other:?}"))),
        }
    }
}

/// One image of a chat.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentRow {
    pub session_id: SessionId,
    /// Lowercase hex SHA-256 of the original bytes.
    pub hash: String,
    pub origin: AttachmentOrigin,
    pub media_type: String,
    /// Size of the original image.
    pub bytes: u64,
    /// Size of the original on disk; `None` when it was not kept or was evicted.
    pub original_bytes: Option<u64>,
    /// Size of the thumbnail on disk; `None` when there is none or it was evicted.
    pub thumb_bytes: Option<u64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// When the chat first carried it.
    pub created_at: Timestamp,
}

fn is_hash(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn opt_i64(v: Option<u64>, what: &str) -> Result<Option<i64>> {
    v.map(|n| to_i64(n, what)).transpose()
}

fn opt_u64(v: Option<i64>, what: &str) -> Result<Option<u64>> {
    v.map(|n| to_u64(n, what)).transpose()
}

const COLUMNS: &str =
    "session_id, hash, origin, media_type, bytes, original_bytes, thumb_bytes, width, height, created_at";

type Raw = (String, String, String, String, i64, Option<i64>, Option<i64>, Option<i64>, Option<i64>, i64);

fn raw(row: &rusqlite::Row<'_>) -> rusqlite::Result<Raw> {
    Ok((
        row.get(0)?,
        row.get(1)?,
        row.get(2)?,
        row.get(3)?,
        row.get(4)?,
        row.get(5)?,
        row.get(6)?,
        row.get(7)?,
        row.get(8)?,
        row.get(9)?,
    ))
}

fn decode(r: Raw) -> Result<AttachmentRow> {
    let (session, hash, origin, media_type, bytes, original, thumb, width, height, created) = r;
    let dim = |v: Option<i64>| v.and_then(|n| u32::try_from(n).ok());
    Ok(AttachmentRow {
        session_id: SessionId(session),
        hash,
        origin: AttachmentOrigin::from_text(&origin)?,
        media_type,
        bytes: to_u64(bytes, "attachment bytes")?,
        original_bytes: opt_u64(original, "attachment original bytes")?,
        thumb_bytes: opt_u64(thumb, "attachment thumbnail bytes")?,
        width: dim(width),
        height: dim(height),
        created_at: Timestamp(created),
    })
}

impl Store {
    /// Records an image of a chat. A hash the chat has already keeps its first
    /// `created_at`, becomes `user` when either record is, and takes the sizes this record
    /// reports as kept (a file stored again after an eviction). The session must exist
    /// (`NotFound`); a hash that is not 64 lowercase hex digits is `Invalid`.
    pub fn put_attachment(&self, row: &AttachmentRow) -> Result<()> {
        if !is_hash(&row.hash) {
            return Err(StoreError::Invalid(format!("attachment hash {:?}", row.hash)));
        }
        let bytes = to_i64(row.bytes, "attachment bytes")?;
        let original = opt_i64(row.original_bytes, "attachment original bytes")?;
        let thumb = opt_i64(row.thumb_bytes, "attachment thumbnail bytes")?;
        self.write(|conn| {
            let exists: Option<i64> = conn
                .query_row("SELECT 1 FROM sessions WHERE id = ?1", [row.session_id.as_str()], |r| r.get(0))
                .optional()?;
            if exists.is_none() {
                return Err(StoreError::NotFound(format!("session {}", row.session_id)));
            }
            conn.prepare_cached(&format!(
                "INSERT INTO attachments ({COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT (session_id, hash) DO UPDATE SET
                     origin = CASE WHEN attachments.origin = 'user' OR excluded.origin = 'user' THEN 'user' ELSE 'tool' END,
                     original_bytes = coalesce(excluded.original_bytes, attachments.original_bytes),
                     thumb_bytes = coalesce(excluded.thumb_bytes, attachments.thumb_bytes),
                     width = coalesce(attachments.width, excluded.width),
                     height = coalesce(attachments.height, excluded.height)"
            ))?
            .execute(params![
                row.session_id.as_str(),
                row.hash,
                row.origin.text(),
                row.media_type,
                bytes,
                original,
                thumb,
                row.width,
                row.height,
                row.created_at.0
            ])?;
            Ok(())
        })
    }

    /// A chat's images, oldest first.
    pub fn attachments(&self, session: &SessionId) -> Result<Vec<AttachmentRow>> {
        let conn = self.lock();
        let mut stmt = conn.prepare_cached(&format!(
            "SELECT {COLUMNS} FROM attachments WHERE session_id = ?1 ORDER BY created_at, hash"
        ))?;
        let rows = stmt.query_map([session.as_str()], raw)?.collect::<rusqlite::Result<Vec<_>>>()?;
        rows.into_iter().map(decode).collect()
    }

    pub fn attachment(&self, session: &SessionId, hash: &str) -> Result<Option<AttachmentRow>> {
        let conn = self.lock();
        let row = conn
            .prepare_cached(&format!("SELECT {COLUMNS} FROM attachments WHERE session_id = ?1 AND hash = ?2"))?
            .query_row(params![session.as_str(), hash], raw)
            .optional()?;
        row.map(decode).transpose()
    }

    /// What is on disk for a hash after an eviction (`None`: that file is gone). A row
    /// with neither file stays, so a later record of the same image keeps its age.
    pub fn set_attachment_files(
        &self,
        session: &SessionId,
        hash: &str,
        original_bytes: Option<u64>,
        thumb_bytes: Option<u64>,
    ) -> Result<()> {
        let original = opt_i64(original_bytes, "attachment original bytes")?;
        let thumb = opt_i64(thumb_bytes, "attachment thumbnail bytes")?;
        self.write(|conn| {
            let changed = conn
                .prepare_cached(
                    "UPDATE attachments SET original_bytes = ?3, thumb_bytes = ?4 WHERE session_id = ?1 AND hash = ?2",
                )?
                .execute(params![session.as_str(), hash, original, thumb])?;
            if changed == 0 {
                return Err(StoreError::NotFound(format!("attachment {hash} of session {session}")));
            }
            Ok(())
        })
    }

    /// Retention (brief §5.6): removes the index rows of `profile`'s chats whose image
    /// was first carried before `before`, and returns them so the caller deletes their
    /// files. Pairs with [`Store::purge_older_than`] for the events.
    pub fn purge_attachments_older_than(
        &self,
        profile: &ProfileId,
        before: Timestamp,
    ) -> Result<Vec<(SessionId, String)>> {
        self.write(|conn| {
            let gone = conn
                .prepare_cached(
                    "DELETE FROM attachments
                     WHERE created_at < ?2 AND session_id IN (SELECT id FROM sessions WHERE profile_id = ?1)
                     RETURNING session_id, hash",
                )?
                .query_map(params![profile.as_str(), before.0], |r| Ok((SessionId(r.get(0)?), r.get(1)?)))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(gone)
        })
    }
}
