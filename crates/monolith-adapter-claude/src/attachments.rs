//! The attachment store: the images a
//! chat carried (the user's image attachments and the image blocks of tool results), kept
//! by content hash so history shows them after a restart.
//!
//! - **Where.** `<MONOLITH_HOME>\attachments\<profile>\<session>\<sha256>` holds the
//!   original (exactly one file per hash, at most [`MAX_ORIGINAL_BYTES`]) and
//!   `...\<session>\thumbs\<sha256>` a thumbnail of at most [`THUMB_MAX_PX`] on its longer
//!   side (PNG when the image has alpha, else JPEG; a small web image is copied as it is).
//!   The `attachments` root has the protected DACL; folders below inherit it.
//! - **From bytes only.** Everything stored comes from bytes in the stream or in the
//!   user's message: never a path, never a URL. The bytes must sniff as PNG,
//!   JPEG, GIF or WebP; anything else is refused. Decoding runs with [`image::Limits`].
//! - **Hashes.** Lowercase hex SHA-256 of the original bytes; [`is_hash`] refuses
//!   anything else (path characters included) before a path is built.
//! - **Caps.** [`SESSION_CAP_BYTES`] per session, enforced by the desktop's index after
//!   each new attachment with [`eviction_plan`]: tool-result originals first, then the
//!   user's originals, then thumbnails, oldest first in each group.
//! - **Lifetime.** A chat's folder goes with the chat ([`remove_session`]); a profile's
//!   with the profile ([`remove_profile`]). Nothing purges by age.
//!
//! The stream mapper only hashes ([`NewAttachment`]); the chat stores a batch with [`keep`]
//! before it publishes the events that reference it, and [`annotate`]s their references.

use std::collections::HashMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use monolith_core::{Event, Paths, ProfileId, SessionId};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

/// The largest original kept; a larger image keeps only its thumbnail.
pub const MAX_ORIGINAL_BYTES: usize = 10 << 20;
/// A thumbnail's longer side.
pub const THUMB_MAX_PX: u32 = 1024;
/// Originals and thumbnails of one chat together.
pub const SESSION_CAP_BYTES: u64 = 200 << 20;
/// Images taken from one tool result.
pub const MAX_IMAGES_PER_RESULT: usize = 20;
/// The media types Claude Code takes as image blocks.
pub const IMAGE_TYPES: &[&str] = &["image/png", "image/jpeg", "image/gif", "image/webp"];
/// A web image this small and within [`THUMB_MAX_PX`] is its own thumbnail (copied).
const THUMB_COPY_MAX_BYTES: usize = 1 << 20;
const JPEG_QUALITY: u8 = 82;
const MAX_DECODE_PX: u32 = 16_384;
const MAX_DECODE_ALLOC: u64 = 256 << 20;
const THUMBS: &str = "thumbs";

#[derive(Debug, thiserror::Error)]
pub enum AttachmentError {
    #[error("not an attachment hash")]
    BadHash,
    #[error("not a valid profile or chat id")]
    BadId,
    #[error("not a PNG, JPEG, GIF or WebP image")]
    NotAnImage,
    #[error("the attachment is not stored")]
    NotFound,
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
}

/// Who brought the image into the chat (the eviction order).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Origin {
    /// The user attached it to a message.
    User,
    /// A tool result carried it (a Read of an image, a screenshot).
    Tool,
}

impl Origin {
    pub fn as_str(self) -> &'static str {
        match self {
            Origin::User => "user",
            Origin::Tool => "tool",
        }
    }
}

/// An image to store: hashed and sniffed, not written yet.
#[derive(Clone, PartialEq, Eq)]
pub struct NewAttachment {
    pub hash: String,
    /// From the bytes, not from what the sender claimed.
    pub media_type: &'static str,
    pub data: Vec<u8>,
    pub origin: Origin,
}

impl std::fmt::Debug for NewAttachment {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("NewAttachment")
            .field("hash", &self.hash)
            .field("media_type", &self.media_type)
            .field("bytes", &self.data.len())
            .field("origin", &self.origin)
            .finish()
    }
}

/// The media type of image bytes, sniffed; `None` for anything but the four types.
pub fn sniff(data: &[u8]) -> Option<&'static str> {
    match image::guess_format(data).ok()? {
        image::ImageFormat::Png => Some("image/png"),
        image::ImageFormat::Jpeg => Some("image/jpeg"),
        image::ImageFormat::Gif => Some("image/gif"),
        image::ImageFormat::WebP => Some("image/webp"),
        _ => None,
    }
}

impl NewAttachment {
    /// `None` unless the bytes are a PNG, JPEG, GIF or WebP image.
    pub fn new(data: Vec<u8>, origin: Origin) -> Option<NewAttachment> {
        let media_type = sniff(&data)?;
        Some(NewAttachment { hash: sha256_hex(&data), media_type, data, origin })
    }

    /// From an image block's base64 data (as the stream and the composer carry it).
    pub fn from_base64(data: &str, origin: Origin) -> Option<NewAttachment> {
        NewAttachment::new(crate::structured::decode_base64(data.trim())?, origin)
    }

    /// The reference an event carries: `{hash, mediaType, bytes}` (never the data).
    pub fn reference(&self) -> Value {
        json!({ "hash": self.hash, "mediaType": self.media_type, "bytes": self.data.len() })
    }
}

pub fn sha256_hex(data: &[u8]) -> String {
    let digest = Sha256::digest(data);
    let mut s = String::with_capacity(64);
    for b in digest {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

/// A stored attachment's name: exactly 64 lowercase hex digits (no path characters).
pub fn is_hash(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `attachments\<profile>\<session>\`, for valid ids only.
pub fn session_dir(paths: &Paths, profile: &ProfileId, session: &SessionId) -> Result<PathBuf, AttachmentError> {
    if !profile.is_valid() || !crate::plugin::is_safe_id(session.as_str()) {
        return Err(AttachmentError::BadId);
    }
    Ok(paths.session_attachments(profile, session))
}

fn checked(hash: &str) -> Result<&str, AttachmentError> {
    if is_hash(hash) { Ok(hash) } else { Err(AttachmentError::BadHash) }
}

fn original_path(dir: &Path, hash: &str) -> PathBuf {
    dir.join(hash)
}

fn thumb_path(dir: &Path, hash: &str) -> PathBuf {
    dir.join(THUMBS).join(hash)
}

/// What [`put`] left on disk for one hash.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Stored {
    pub hash: String,
    /// Size of `<hash>`, when the original is kept.
    pub original_bytes: Option<u64>,
    /// Size of `thumbs\<hash>`, when the image decoded.
    pub thumb_bytes: Option<u64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

impl Stored {
    /// Something the chat can show is on disk.
    pub fn is_stored(&self) -> bool {
        self.original_bytes.is_some() || self.thumb_bytes.is_some()
    }
}

static TMP: AtomicU64 = AtomicU64::new(0);

/// Writes `bytes` to `path` unless a file is there already (content-addressed, so the same
/// bytes): through a temporary file and a rename, so a reader never sees half a file.
fn write_once(path: &Path, bytes: &[u8]) -> std::io::Result<u64> {
    if let Ok(m) = std::fs::symlink_metadata(path)
        && m.is_file()
    {
        return Ok(m.len());
    }
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let tmp =
        path.with_file_name(format!(".{name}.{}.{}.tmp", std::process::id(), TMP.fetch_add(1, Ordering::Relaxed)));
    std::fs::write(&tmp, bytes)?;
    match std::fs::rename(&tmp, path) {
        Ok(()) => Ok(bytes.len() as u64),
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            // Another writer of the same hash won the race.
            match std::fs::symlink_metadata(path) {
                Ok(m) if m.is_file() => Ok(m.len()),
                _ => Err(e),
            }
        }
    }
}

/// The thumbnail bytes and the image's size: the image itself when it is small, else a
/// downscaled PNG (alpha) or JPEG. `None` when it does not decode within the limits.
fn make_thumbnail(a: &NewAttachment) -> Option<(Vec<u8>, u32, u32)> {
    let mut reader = image::ImageReader::new(Cursor::new(&a.data)).with_guessed_format().ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(MAX_DECODE_PX);
    limits.max_image_height = Some(MAX_DECODE_PX);
    limits.max_alloc = Some(MAX_DECODE_ALLOC);
    reader.limits(limits);
    let img = reader.decode().ok()?;
    let (w, h) = (img.width(), img.height());
    if w.max(h) <= THUMB_MAX_PX && a.data.len() <= THUMB_COPY_MAX_BYTES {
        return Some((a.data.clone(), w, h));
    }
    let small = img.thumbnail(THUMB_MAX_PX, THUMB_MAX_PX);
    let mut out = Vec::new();
    let encoded = if small.color().has_alpha() {
        small.to_rgba8().write_with_encoder(image::codecs::png::PngEncoder::new(&mut out))
    } else {
        small.to_rgb8().write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY))
    };
    encoded.ok()?;
    Some((out, w, h))
}

/// Stores one image in a chat's folder: the original (up to [`MAX_ORIGINAL_BYTES`]) and
/// its thumbnail. Idempotent: a hash already on disk is not written again.
pub fn put(dir: &Path, a: &NewAttachment) -> Result<Stored, AttachmentError> {
    let hash = checked(&a.hash)?;
    if sha256_hex(&a.data) != hash || sniff(&a.data).is_none() {
        return Err(AttachmentError::NotAnImage);
    }
    std::fs::create_dir_all(dir.join(THUMBS))?;
    let mut stored = Stored { hash: hash.to_string(), ..Stored::default() };
    if a.data.len() <= MAX_ORIGINAL_BYTES {
        stored.original_bytes = Some(write_once(&original_path(dir, hash), &a.data)?);
    }
    let thumb = thumb_path(dir, hash);
    match std::fs::symlink_metadata(&thumb) {
        Ok(m) if m.is_file() => {
            stored.thumb_bytes = Some(m.len());
            let reader = image::ImageReader::new(Cursor::new(&a.data)).with_guessed_format();
            if let Ok(Ok((w, h))) = reader.map(image::ImageReader::into_dimensions) {
                (stored.width, stored.height) = (Some(w), Some(h));
            }
        }
        _ => {
            if let Some((bytes, w, h)) = make_thumbnail(a) {
                stored.thumb_bytes = Some(write_once(&thumb, &bytes)?);
                (stored.width, stored.height) = (Some(w), Some(h));
            }
        }
    }
    if !stored.is_stored() {
        return Err(AttachmentError::NotAnImage);
    }
    Ok(stored)
}

fn read_capped(path: &Path) -> Result<Option<Vec<u8>>, AttachmentError> {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.is_file() && m.len() <= MAX_ORIGINAL_BYTES as u64 => Ok(Some(std::fs::read(path)?)),
        Ok(_) => Ok(None),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// The bytes to show for `hash`: its thumbnail, else the original (an image that did not
/// decode here may still show in the webview).
pub fn thumbnail(dir: &Path, hash: &str) -> Result<Vec<u8>, AttachmentError> {
    let hash = checked(hash)?;
    if let Some(bytes) = read_capped(&thumb_path(dir, hash))? {
        return Ok(bytes);
    }
    read_capped(&original_path(dir, hash))?.ok_or(AttachmentError::NotFound)
}

/// The original of `hash`, as it came; `NotFound` when only its thumbnail is kept (too large, or
/// evicted) or nothing is.
pub fn original(dir: &Path, hash: &str) -> Result<Vec<u8>, AttachmentError> {
    read_capped(&original_path(dir, checked(hash)?))?.ok_or(AttachmentError::NotFound)
}

/// One of the two files of a hash.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Part {
    Original,
    Thumbnail,
}

/// Deletes one file of `hash` (missing is fine).
pub fn remove(dir: &Path, hash: &str, part: Part) -> Result<(), AttachmentError> {
    let hash = checked(hash)?;
    let path = match part {
        Part::Original => original_path(dir, hash),
        Part::Thumbnail => thumb_path(dir, hash),
    };
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.into()),
    }
}

fn remove_tree(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_dir_all(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    }
}

/// Deletes a chat's attachments (the chat is deleted).
pub fn remove_session(paths: &Paths, profile: &ProfileId, session: &SessionId) -> Result<(), AttachmentError> {
    Ok(remove_tree(&session_dir(paths, profile, session)?)?)
}

/// Deletes every attachment of a profile (the profile and its chats are deleted).
pub fn remove_profile(paths: &Paths, profile: &ProfileId) -> Result<(), AttachmentError> {
    if !profile.is_valid() {
        return Err(AttachmentError::BadId);
    }
    Ok(remove_tree(&paths.attachments().join(profile.as_str()))?)
}

/// One hash of a chat as the index has it (for [`eviction_plan`]).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    pub hash: String,
    pub origin: Origin,
    pub original_bytes: Option<u64>,
    pub thumb_bytes: Option<u64>,
    /// When the chat first carried it (ms).
    pub created_at: i64,
}

/// What to delete so a chat's files fit in `cap`: tool-result originals first, then the
/// user's originals, then tool thumbnails, then the user's, oldest first in each group;
/// nothing when they fit.
pub fn eviction_plan(entries: &[Entry], cap: u64) -> Vec<(String, Part)> {
    let mut total: u64 = entries.iter().map(|e| e.original_bytes.unwrap_or(0) + e.thumb_bytes.unwrap_or(0)).sum();
    let mut plan = Vec::new();
    if total <= cap {
        return plan;
    }
    let mut oldest: Vec<&Entry> = entries.iter().collect();
    oldest.sort_by(|a, b| a.created_at.cmp(&b.created_at).then_with(|| a.hash.cmp(&b.hash)));
    for (origin, part) in [
        (Origin::Tool, Part::Original),
        (Origin::User, Part::Original),
        (Origin::Tool, Part::Thumbnail),
        (Origin::User, Part::Thumbnail),
    ] {
        for e in oldest.iter().filter(|e| e.origin == origin) {
            let size = match part {
                Part::Original => e.original_bytes,
                Part::Thumbnail => e.thumb_bytes,
            };
            if let Some(size) = size {
                plan.push((e.hash.clone(), part));
                total = total.saturating_sub(size);
                if total <= cap {
                    return plan;
                }
            }
        }
    }
    plan
}

/// Stores a batch (blocking) and returns what is on disk per hash; a failure is logged
/// and leaves that hash out.
pub fn keep_blocking(dir: &Path, items: &[NewAttachment]) -> HashMap<String, Stored> {
    let mut out = HashMap::new();
    for a in items {
        if out.contains_key(&a.hash) {
            continue;
        }
        match put(dir, a) {
            Ok(s) => {
                out.insert(a.hash.clone(), s);
            }
            Err(e) => tracing::warn!(error = %e, bytes = a.data.len(), "cannot store an attachment"),
        }
    }
    out
}

/// Where an event keeps references: `userPrompt.attachments[]` and
/// `toolCallFinished.result.attachments[]`.
fn reference_lists(payload: &mut Value) -> [Option<&mut Vec<Value>>; 2] {
    let Value::Object(m) = payload else { return [None, None] };
    let mut own = None;
    let mut result = None;
    for (k, v) in m.iter_mut() {
        match (k.as_str(), v) {
            ("attachments", Value::Array(a)) => own = Some(a),
            ("result", Value::Object(r)) => {
                if let Some(Value::Array(a)) = r.get_mut("attachments") {
                    result = Some(a);
                }
            }
            _ => {}
        }
    }
    [own, result]
}

/// Marks each reference with what was stored for its hash: `stored`, and when stored
/// `original` (the original is kept), `originalBytes`, `thumbBytes`, `width`, `height`.
pub fn annotate(events: &mut [Event], stored: &HashMap<String, Stored>) {
    for e in events.iter_mut() {
        for list in reference_lists(&mut e.payload).into_iter().flatten() {
            for r in list.iter_mut() {
                let Some(hash) = r.get("hash").and_then(Value::as_str).map(str::to_string) else { continue };
                match stored.get(&hash) {
                    Some(s) if s.is_stored() => {
                        r["stored"] = Value::Bool(true);
                        r["original"] = Value::Bool(s.original_bytes.is_some());
                        r["originalBytes"] = json!(s.original_bytes);
                        r["thumbBytes"] = json!(s.thumb_bytes);
                        r["width"] = json!(s.width);
                        r["height"] = json!(s.height);
                    }
                    _ => r["stored"] = Value::Bool(false),
                }
            }
        }
    }
}

/// Stores `items` in the chat's folder off the async runtime, then [`annotate`]s `events`.
pub async fn keep(
    paths: &Paths,
    profile: &ProfileId,
    session: &SessionId,
    items: Vec<NewAttachment>,
    events: &mut [Event],
) {
    if items.is_empty() {
        return;
    }
    let stored = match session_dir(paths, profile, session) {
        Ok(dir) => tokio::task::spawn_blocking(move || keep_blocking(&dir, &items)).await.unwrap_or_default(),
        Err(e) => {
            tracing::warn!(error = %e, "cannot store attachments");
            HashMap::new()
        }
    };
    annotate(events, &stored);
}

#[cfg(test)]
pub(crate) mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// A PNG of `w` x `h` (a gradient), encoded with the image crate.
    pub(crate) fn png(w: u32, h: u32, alpha: bool) -> Vec<u8> {
        let mut out = Vec::new();
        if alpha {
            let img = image::RgbaImage::from_fn(w, h, |x, y| image::Rgba([(x % 256) as u8, (y % 256) as u8, 90, 200]));
            img.write_with_encoder(image::codecs::png::PngEncoder::new(&mut out)).unwrap();
        } else {
            let img = image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x % 256) as u8, (y % 256) as u8, 90]));
            img.write_with_encoder(image::codecs::png::PngEncoder::new(&mut out)).unwrap();
        }
        out
    }

    /// Standard base64 with padding (what the stream carries).
    pub(crate) fn b64(data: &[u8]) -> String {
        const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::new();
        for c in data.chunks(3) {
            let n = (u32::from(c[0]) << 16)
                | (u32::from(*c.get(1).unwrap_or(&0)) << 8)
                | u32::from(*c.get(2).unwrap_or(&0));
            for i in 0..4 {
                if i <= c.len() {
                    out.push(A[((n >> (18 - 6 * i)) & 63) as usize] as char);
                } else {
                    out.push('=');
                }
            }
        }
        out
    }

    fn files(dir: &Path) -> Vec<String> {
        let mut out: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap())
            .filter(|e| e.file_type().unwrap().is_file())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        out.sort();
        out
    }

    #[test]
    fn hashes_are_lowercase_hex_only() {
        let h = sha256_hex(b"abc");
        assert_eq!(h, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert!(is_hash(&h));
        for bad in [
            "",
            "abc",
            &h.to_uppercase(),
            &format!("{}..", &h[..62]),
            &format!("..\\{}", &h[..61]),
            &format!("{}/x", &h[..62]),
            &format!("{}:", &h[..63]),
            &format!("{h}0"),
            "../../../../Windows/System32/drivers/etc/hosts",
        ] {
            assert!(!is_hash(bad), "{bad}");
        }
    }

    #[test]
    fn a_hash_with_path_characters_is_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("s");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(tmp.path().join("secret"), b"x").unwrap();
        for bad in ["..\\secret", "../secret", "C:\\Windows\\win.ini", "thumbs\\..\\..\\secret", "%2e%2e"] {
            assert!(matches!(thumbnail(&dir, bad), Err(AttachmentError::BadHash)), "{bad}");
            assert!(matches!(original(&dir, bad), Err(AttachmentError::BadHash)), "{bad}");
            assert!(matches!(remove(&dir, bad, Part::Original), Err(AttachmentError::BadHash)), "{bad}");
        }
        assert!(tmp.path().join("secret").exists());
        let mut a = NewAttachment::new(png(4, 4, false), Origin::User).unwrap();
        a.hash = "..\\..\\x".into();
        assert!(matches!(put(&dir, &a), Err(AttachmentError::BadHash)));
        // Ids are checked before a folder is named.
        let paths = Paths { root: tmp.path().into() };
        let bad_session = SessionId::new("..\\other");
        assert!(matches!(session_dir(&paths, &ProfileId::new("ab12cd34"), &bad_session), Err(AttachmentError::BadId)));
        assert!(matches!(
            session_dir(&paths, &ProfileId::new("../x"), &SessionId::new("s1")),
            Err(AttachmentError::BadId)
        ));
    }

    #[test]
    fn one_stored_file_per_hash() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("s");
        let data = png(32, 16, false);
        let user = NewAttachment::new(data.clone(), Origin::User).unwrap();
        let tool = NewAttachment::new(data, Origin::Tool).unwrap();
        assert_eq!(user.hash, tool.hash);
        assert_eq!(user.media_type, "image/png");
        let a = put(&dir, &user).unwrap();
        let b = put(&dir, &tool).unwrap();
        assert_eq!(a, b);
        assert_eq!((a.width, a.height), (Some(32), Some(16)));
        assert_eq!(files(&dir), vec![user.hash.clone()], "one original, no temporary file");
        assert_eq!(files(&dir.join(THUMBS)), vec![user.hash.clone()]);
        let stored = keep_blocking(&dir, &[user.clone(), tool, user.clone()]);
        assert_eq!(stored.len(), 1);
        assert_eq!(files(&dir).len(), 1);
        assert_eq!(thumbnail(&dir, &user.hash).unwrap(), user.data, "a small image is its own thumbnail");
        assert_eq!(original(&dir, &user.hash).unwrap(), user.data);
    }

    #[test]
    fn large_images_get_a_bounded_thumbnail_and_huge_ones_only_that() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("s");
        let a = NewAttachment::new(png(2400, 1200, false), Origin::Tool).unwrap();
        let s = put(&dir, &a).unwrap();
        assert_eq!((s.width, s.height), (Some(2400), Some(1200)));
        let thumb = thumbnail(&dir, &a.hash).unwrap();
        assert_eq!(sniff(&thumb), Some("image/jpeg"), "no alpha: JPEG");
        let t = image::load_from_memory(&thumb).unwrap();
        assert_eq!((t.width(), t.height()), (1024, 512));
        let alpha = NewAttachment::new(png(1500, 300, true), Origin::Tool).unwrap();
        put(&dir, &alpha).unwrap();
        let t = thumbnail(&dir, &alpha.hash).unwrap();
        assert_eq!(sniff(&t), Some("image/png"), "alpha: PNG");
        assert_eq!(image::load_from_memory(&t).unwrap().width(), 1024);
        // Over 10 MiB: only the thumbnail stays.
        let mut big = png(64, 64, false);
        big.resize(MAX_ORIGINAL_BYTES + 1, 0);
        let huge = NewAttachment::new(big, Origin::Tool).unwrap();
        let s = put(&dir, &huge).unwrap();
        assert_eq!(s.original_bytes, None);
        assert!(s.thumb_bytes.is_some());
        assert!(!dir.join(&huge.hash).exists());
        assert!(matches!(original(&dir, &huge.hash), Err(AttachmentError::NotFound)), "only its thumbnail");
        assert_eq!(original(&dir, &a.hash).unwrap(), a.data);
    }

    #[test]
    fn only_images_are_taken() {
        assert!(NewAttachment::new(b"<html><script>x</script>".to_vec(), Origin::Tool).is_none());
        assert!(NewAttachment::new(b"%PDF-1.7".to_vec(), Origin::User).is_none());
        assert!(NewAttachment::new(Vec::new(), Origin::User).is_none());
        assert!(NewAttachment::from_base64("not base64!", Origin::Tool).is_none());
        // A truncated PNG sniffs as PNG but does not decode: the original is kept for the
        // webview, with no thumbnail.
        let tmp = tempfile::tempdir().unwrap();
        let mut cut = png(40, 40, false);
        cut.truncate(60);
        let a = NewAttachment::new(cut.clone(), Origin::Tool).unwrap();
        let s = put(tmp.path(), &a).unwrap();
        assert_eq!((s.original_bytes, s.thumb_bytes), (Some(60), None));
        assert_eq!(thumbnail(tmp.path(), &a.hash).unwrap(), cut);
        assert!(matches!(thumbnail(tmp.path(), &sha256_hex(b"other")), Err(AttachmentError::NotFound)));
        // Data that does not match its hash is refused.
        let mut forged = NewAttachment::new(png(4, 4, false), Origin::Tool).unwrap();
        forged.hash = sha256_hex(b"other");
        assert!(matches!(put(tmp.path(), &forged), Err(AttachmentError::NotAnImage)));
    }

    fn entry(hash: &str, origin: Origin, original: u64, thumb: u64, at: i64) -> Entry {
        Entry { hash: hash.into(), origin, original_bytes: Some(original), thumb_bytes: Some(thumb), created_at: at }
    }

    #[test]
    fn the_eviction_order_holds() {
        let entries = vec![
            entry("u_old", Origin::User, 50, 5, 1),
            entry("t_new", Origin::Tool, 50, 5, 4),
            entry("t_old", Origin::Tool, 50, 5, 2),
            entry("u_new", Origin::User, 50, 5, 3),
        ];
        assert!(eviction_plan(&entries, 220).is_empty(), "220 bytes fit");
        assert_eq!(eviction_plan(&entries, 200), vec![("t_old".into(), Part::Original)]);
        assert_eq!(
            eviction_plan(&entries, 100),
            vec![("t_old".into(), Part::Original), ("t_new".into(), Part::Original), ("u_old".into(), Part::Original)],
            "tool originals first, then the user's, oldest first"
        );
        assert_eq!(
            eviction_plan(&entries, 12),
            vec![
                ("t_old".into(), Part::Original),
                ("t_new".into(), Part::Original),
                ("u_old".into(), Part::Original),
                ("u_new".into(), Part::Original),
                ("t_old".into(), Part::Thumbnail),
                ("t_new".into(), Part::Thumbnail),
            ],
            "then thumbnails, tool ones first"
        );
        // Already evicted parts count for nothing and are not planned again.
        let mut e = entries.clone();
        e[2].original_bytes = None;
        assert_eq!(eviction_plan(&e, 160), vec![("t_new".into(), Part::Original)]);
    }

    #[test]
    fn references_are_annotated_with_what_was_stored() {
        let tmp = tempfile::tempdir().unwrap();
        let a = NewAttachment::new(png(8, 8, false), Origin::User).unwrap();
        let stored = keep_blocking(tmp.path(), std::slice::from_ref(&a));
        let session = SessionId::new("s1");
        let mut events = vec![
            Event::new(
                session.clone(),
                monolith_core::Timestamp(1),
                monolith_core::EventKind::UserPrompt,
                monolith_core::EventSource::App,
                json!({ "text": "x", "attachments": [a.reference(), { "kind": "file", "name": "n.txt" }] }),
            ),
            Event::new(
                session,
                monolith_core::Timestamp(2),
                monolith_core::EventKind::ToolCallFinished,
                monolith_core::EventSource::Stream,
                json!({ "result": { "attachments": [{ "hash": sha256_hex(b"lost"), "mediaType": "image/png", "bytes": 4 }] } }),
            ),
        ];
        annotate(&mut events, &stored);
        let r = &events[0].payload["attachments"][0];
        assert_eq!(r["stored"], true);
        assert_eq!(r["original"], true);
        assert_eq!((r["width"].as_u64(), r["height"].as_u64()), (Some(8), Some(8)));
        assert!(events[0].payload["attachments"][1].get("stored").is_none(), "a file reference is not an image");
        assert_eq!(events[1].payload["result"]["attachments"][0]["stored"], false);
    }

    #[test]
    fn chat_and_profile_folders_are_removed() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().into() };
        let (p, s) = (ProfileId::new("ab12cd34"), SessionId::new("s1"));
        let dir = session_dir(&paths, &p, &s).unwrap();
        put(&dir, &NewAttachment::new(png(4, 4, false), Origin::User).unwrap()).unwrap();
        let other = session_dir(&paths, &p, &SessionId::new("s2")).unwrap();
        put(&other, &NewAttachment::new(png(5, 4, false), Origin::User).unwrap()).unwrap();
        remove_session(&paths, &p, &s).unwrap();
        assert!(!dir.exists());
        assert!(other.exists(), "other chats keep theirs");
        remove_session(&paths, &p, &s).unwrap();
        remove_profile(&paths, &p).unwrap();
        assert!(!paths.attachments().join("ab12cd34").exists());
    }
}
