//! Search in what was written in the chats (docs/design/redesign/shell.md 2.9, 6.1): the prompts and
//! the final answers, in every chat, archived ones too. It reads the index the store keeps of them
//! and nothing else; what is typed and what is found are not logged.

use std::sync::Arc;

use monolith_core::{EventKind, ItemId, SessionId, Timestamp};
use monolith_store::{ChatHit as Found, SNIPPET_MATCH_END, SNIPPET_MATCH_START};
use serde::Serialize;
use tauri::State;

use crate::ipc::{AppState, IpcError, join_error};

/// Chats in one answer at most.
const MAX_CHATS: u32 = 50;

/// Who wrote the text that matches.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HitFrom {
    User,
    Answer,
}

/// A piece of the text around a match, in its order.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HitPart {
    pub text: String,
    /// It matches what was searched for.
    pub hit: bool,
}

/// The best text of one chat.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChatHit {
    pub session_id: SessionId,
    /// Of the stored event: a prompt, or the end of the turn the answer ended.
    pub seq: u64,
    pub item_id: Option<ItemId>,
    pub from: HitFrom,
    pub ts: Timestamp,
    pub parts: Vec<HitPart>,
}

impl ChatHit {
    /// None for an event of another kind: nothing else is indexed.
    fn from_found(found: Found) -> Option<ChatHit> {
        let from = match found.kind {
            EventKind::UserPrompt => HitFrom::User,
            EventKind::TurnCompleted => HitFrom::Answer,
            _ => return None,
        };
        Some(ChatHit {
            session_id: found.session_id,
            seq: found.event_seq,
            item_id: found.item_id,
            from,
            ts: found.ts,
            parts: parts(&found.snippet),
        })
    }
}

/// The snippet at its match markers.
fn parts(snippet: &str) -> Vec<HitPart> {
    let mut out: Vec<HitPart> = Vec::new();
    let mut add = |text: &str, hit: bool| {
        if text.is_empty() {
            return;
        }
        match out.last_mut() {
            Some(last) if last.hit == hit => last.text.push_str(text),
            _ => out.push(HitPart { text: text.to_string(), hit }),
        }
    };
    for (n, piece) in snippet.split(SNIPPET_MATCH_START).enumerate() {
        match piece.split_once(SNIPPET_MATCH_END) {
            Some((hit, rest)) if n > 0 => {
                add(hit, true);
                add(rest, false);
            }
            _ => add(piece, false),
        }
    }
    out
}

/// The chats in which every word of `query` occurs in one text (as the start of a word), best first,
/// each once. `limit` is 1 to 50; a long query is cut.
#[tauri::command]
#[specta::specta]
pub async fn chats_search(state: State<'_, AppState>, query: String, limit: u32) -> Result<Vec<ChatHit>, IpcError> {
    let store = Arc::clone(&state.store);
    let limit = limit.clamp(1, MAX_CHATS);
    let found =
        tauri::async_runtime::spawn_blocking(move || store.search_chats(&query, limit)).await.map_err(join_error)??;
    tracing::debug!(chats = found.len(), "searched the chats");
    Ok(found.into_iter().filter_map(ChatHit::from_found).collect())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    fn found(kind: EventKind, snippet: &str) -> Found {
        Found {
            session_id: SessionId::new("s1"),
            event_seq: 7,
            item_id: Some(ItemId::new("m1")),
            kind,
            ts: Timestamp(9),
            snippet: snippet.to_string(),
        }
    }

    fn part(text: &str, hit: bool) -> HitPart {
        HitPart { text: text.to_string(), hit }
    }

    #[test]
    fn a_snippet_is_parted_at_its_markers() {
        assert_eq!(
            parts("…resize the \u{2}terminal\u{3} and the \u{2}terminal\u{3}\u{2}s\u{3}"),
            [part("…resize the ", false), part("terminal", true), part(" and the ", false), part("terminals", true)]
        );
        assert_eq!(parts("no match"), [part("no match", false)]);
        assert_eq!(parts(""), []);
        // Not what the store writes: still all of the text, none of the markers.
        assert_eq!(parts("a\u{3}b"), [part("a\u{3}b", false)]);
        assert_eq!(parts("a\u{2}b"), [part("ab", false)]);
    }

    #[test]
    fn a_hit_says_who_wrote_it() {
        let hit = ChatHit::from_found(found(EventKind::UserPrompt, "\u{2}a\u{3} b")).unwrap();
        assert_eq!((hit.from, hit.seq, hit.ts.0), (HitFrom::User, 7, 9));
        assert_eq!((hit.session_id, hit.item_id), (SessionId::new("s1"), Some(ItemId::new("m1"))));
        assert_eq!(hit.parts, [part("a", true), part(" b", false)]);
        assert_eq!(ChatHit::from_found(found(EventKind::TurnCompleted, "a")).unwrap().from, HitFrom::Answer);
        assert_eq!(ChatHit::from_found(found(EventKind::AgentText, "a")), None);
    }
}
