//! Conversions between domain values and SQLite columns.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value};

use crate::{Result, StoreError};

/// The serde name of a unit-only enum value (e.g. `EventSource::Hook` -> "hook").
pub(crate) fn enum_text<T: Serialize>(value: &T) -> Result<String> {
    match serde_json::to_value(value)? {
        Value::String(text) => Ok(text),
        other => Err(StoreError::Invalid(format!("expected a string-valued enum, got {other}"))),
    }
}

pub(crate) fn enum_from_text<T: DeserializeOwned>(text: &str) -> Result<T> {
    Ok(serde_json::from_value(Value::String(text.to_owned()))?)
}

/// Splits an adjacently tagged enum (`{"<tag>": "...", "<content>": ...}`) into its tag
/// and its content as JSON text.
pub(crate) fn split_tagged<T: Serialize>(value: &T, tag: &str, content: &str) -> Result<(String, Option<String>)> {
    let Value::Object(mut map) = serde_json::to_value(value)? else {
        return Err(StoreError::Invalid(format!("expected an object with a {tag:?} tag")));
    };
    let Some(Value::String(tag_value)) = map.remove(tag) else {
        return Err(StoreError::Invalid(format!("missing {tag:?} tag")));
    };
    let content_json = map.remove(content).map(|v| serde_json::to_string(&v)).transpose()?;
    Ok((tag_value, content_json))
}

pub(crate) fn join_tagged<T: DeserializeOwned>(
    tag: &str,
    content: &str,
    tag_value: &str,
    content_json: Option<&str>,
) -> Result<T> {
    let mut map = Map::new();
    map.insert(tag.to_owned(), Value::String(tag_value.to_owned()));
    if let Some(json) = content_json {
        map.insert(content.to_owned(), serde_json::from_str(json)?);
    }
    Ok(serde_json::from_value(Value::Object(map))?)
}

pub(crate) fn to_i64(value: u64, what: &str) -> Result<i64> {
    i64::try_from(value).map_err(|_| StoreError::Invalid(format!("{what} {value} is out of range")))
}

pub(crate) fn to_u64(value: i64, what: &str) -> Result<u64> {
    u64::try_from(value).map_err(|_| StoreError::Invalid(format!("{what} {value} is negative")))
}

pub(crate) fn path_text(path: &Path) -> Result<&str> {
    path.to_str().ok_or_else(|| StoreError::Invalid(format!("path is not valid Unicode: {}", path.display())))
}

/// The comparison key of a project folder. On Windows paths compare case-insensitively:
/// `/` becomes `\`, a `\\?\` prefix and trailing separators are dropped, and the result
/// is lowercased. Elsewhere only trailing separators are dropped. No file system access:
/// callers pass absolute, canonical-enough paths.
pub(crate) fn path_key(path: &Path) -> String {
    let raw = path.to_string_lossy();
    if cfg!(windows) {
        let slashed = raw.replace('/', "\\");
        let mut key = if let Some(rest) = slashed.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{rest}")
        } else if let Some(rest) = slashed.strip_prefix(r"\\?\") {
            rest.to_owned()
        } else {
            slashed
        };
        trim_trailing(&mut key, '\\');
        key.to_lowercase()
    } else {
        let mut key = raw.into_owned();
        trim_trailing(&mut key, '/');
        key
    }
}

/// Drops trailing separators, keeping a root such as `\`, `/` or `C:\`.
fn trim_trailing(path: &mut String, separator: char) {
    while path.len() > 1 && path.ends_with(separator) {
        let without = &path[..path.len() - separator.len_utf8()];
        if without.ends_with(':') {
            break;
        }
        path.pop();
    }
}

/// Wall-clock milliseconds since the Unix epoch; the store's own bookkeeping only.
pub(crate) fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX)).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;
    use crate::InteractionState;

    #[test]
    fn enum_text_matches_serde_names() -> Result<()> {
        assert_eq!(enum_text(&InteractionState::Open)?, "open");
        assert_eq!(enum_text(&InteractionState::HandedBack)?, "handedBack");
        assert_eq!(enum_from_text::<InteractionState>("expired")?, InteractionState::Expired);
        Ok(())
    }

    #[test]
    fn tagged_enums_round_trip() -> Result<()> {
        use monolith_core::{BlockKind, EventKind, SessionStatus};
        let (tag, content) = split_tagged(&EventKind::Other("x.y".into()), "type", "value")?;
        assert_eq!((tag.as_str(), content.as_deref()), ("other", Some("\"x.y\"")));
        let back: EventKind = join_tagged("type", "value", &tag, content.as_deref())?;
        assert_eq!(back, EventKind::Other("x.y".into()));

        let (tag, content) = split_tagged(&SessionStatus::Blocked(BlockKind::Permission), "state", "kind")?;
        assert_eq!(tag, "blocked");
        let back: SessionStatus = join_tagged("state", "kind", &tag, content.as_deref())?;
        assert_eq!(back, SessionStatus::Blocked(BlockKind::Permission));

        let (tag, content) = split_tagged(&SessionStatus::Idle, "state", "kind")?;
        assert_eq!((tag.as_str(), content), ("idle", None));
        Ok(())
    }

    #[cfg(windows)]
    #[test]
    fn windows_path_keys_ignore_case_separators_and_trailing_slash() {
        let key = path_key(Path::new(r"C:\Work\Repo"));
        assert_eq!(key, r"c:\work\repo");
        assert_eq!(path_key(Path::new(r"c:\work\repo\")), key);
        assert_eq!(path_key(Path::new("C:/WORK/Repo/")), key);
        assert_eq!(path_key(Path::new(r"\\?\C:\Work\Repo")), key);
        assert_eq!(path_key(Path::new(r"\\?\UNC\Server\Share\X")), r"\\server\share\x");
        assert_eq!(path_key(Path::new(r"C:\")), r"c:\");
        assert_eq!(path_key(Path::new(r"D:\Проект\Код")), r"d:\проект\код");
    }

    #[cfg(not(windows))]
    #[test]
    fn unix_path_keys_keep_case() {
        assert_eq!(path_key(Path::new("/work/Repo/")), "/work/Repo");
        assert_eq!(path_key(Path::new("/")), "/");
    }
}
