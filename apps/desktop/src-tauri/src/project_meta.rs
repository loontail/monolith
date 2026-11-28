//! What the side bar keeps about a project besides its name and folder, under one per-object key
//! (`project.meta.<id>`), never in the project's folder:
//!
//! - **Look**: the sign or letters and the colour the user chose for the project's tile (a
//!   rounded square, where an AI account is a circle). Without one the UI makes it from the
//!   project's name and folder.
//! - **Pin**: its place among the projects pinned to the top of the side bar's rail.
//! - **Pinned chats**: the project's chats pinned to the top of its list, in their order.
//!
//! The project's removal deletes the key with every other `project.*.<id>` (project_settings.rs).

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use monolith_core::{ProjectId, SessionId};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::ipc::{AppState, IpcError, join_error};
use crate::store::StoreHandle;

/// The signs a project's tile can show, in the order the choice offers them; `initial` is its
/// letters. Plain things, never a product's mark; the UI draws them (`PROJECT_GLYPHS` of
/// src/lib/projects/look.ts: the same names in the same order).
pub const GLYPHS: [&str; 25] = [
    "initial", "map", "box", "layers", "database", "server", "globe", "terminal", "code", "rocket", "leaf", "flask",
    "cpu", "puzzle", "book", "wrench", "palette", "mountain", "tree", "gem", "hammer", "building", "feather", "flame",
    "zap",
];

/// The letters: what a project shows until the user chose a sign.
pub const INITIAL: &str = GLYPHS[0];

/// The colours of project tiles: the UI's `PROJECT_COLORS`, which only shows them.
pub const COLORS: [&str; 9] =
    ["#3d4450", "#4a7193", "#2f6fd0", "#5a5fd0", "#9c3f6f", "#b4552d", "#6b7230", "#3f7f3a", "#2f7d6b"];

/// The most letters a tile shows.
pub const MAX_LETTERS: usize = 2;

/// The most chats a project keeps pinned.
pub const MAX_PINNED_CHATS: usize = 50;

fn meta_key(id: &ProjectId) -> String {
    format!("project.meta.{id}")
}

/// How a project's tile looks, as the user chose it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectLook {
    /// One of [`GLYPHS`]; `initial`: its letters.
    pub glyph: String,
    /// One or two letters or digits the user typed; `None`: the ones made from its name.
    pub letters: Option<String>,
    /// One of [`COLORS`]; `None`: no colour.
    pub color: Option<String>,
}

/// What is kept of a project for the side bar.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectMeta {
    /// `None`: the look made from its name and folder.
    pub look: Option<ProjectLook>,
    /// Its place among the pinned projects, from 0; `None`: not pinned.
    pub pin: Option<u32>,
    /// Its chats pinned to the top of its list, in their order.
    pub chats: Vec<SessionId>,
}

impl ProjectMeta {
    /// A meta without look, pin or chats is no row.
    fn is_empty(&self) -> bool {
        self.look.is_none() && self.pin.is_none() && self.chats.is_empty()
    }
}

fn invalid(what: &str) -> IpcError {
    IpcError::InvalidValue(what.to_string())
}

impl ProjectLook {
    /// The look as it is kept: a sign and a colour there are, letters of one or two letters or digits
    /// (upper case) for the letters only.
    fn checked(&self) -> Result<ProjectLook, IpcError> {
        let glyph = GLYPHS.into_iter().find(|g| *g == self.glyph).ok_or_else(|| invalid("no sign of a project"))?;
        let color = match &self.color {
            None => None,
            Some(c) => Some(
                COLORS
                    .into_iter()
                    .find(|known| known.eq_ignore_ascii_case(c))
                    .ok_or_else(|| invalid("no colour of a project"))?,
            ),
        };
        let letters = match (&self.letters, glyph == INITIAL) {
            (Some(text), true) => {
                let text = text.trim();
                let count = text.chars().count();
                if count == 0 || count > MAX_LETTERS || !text.chars().all(char::is_alphanumeric) {
                    return Err(invalid("the letters of a project are one or two letters or digits"));
                }
                Some(text.to_uppercase())
            }
            _ => None,
        };
        Ok(ProjectLook { glyph: glyph.to_string(), letters, color: color.map(str::to_string) })
    }
}

pub(crate) fn load(store: &StoreHandle, id: &ProjectId) -> ProjectMeta {
    let stored = store.setting_get(&meta_key(id)).ok().flatten();
    stored.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

fn save(store: &StoreHandle, id: &ProjectId, meta: &ProjectMeta) -> Result<(), IpcError> {
    if meta.is_empty() {
        store.setting_delete(&meta_key(id))?;
        return Ok(());
    }
    let v = serde_json::to_value(meta).map_err(|e| IpcError::InvalidValue(e.to_string()))?;
    store.setting_set(&meta_key(id), &v)?;
    Ok(())
}

/// One change of the metas after the other: a pin and a look given at the same moment both stay.
static TURN: Mutex<()> = Mutex::new(());

fn turn() -> MutexGuard<'static, ()> {
    TURN.lock().unwrap_or_else(PoisonError::into_inner)
}

fn known_project(store: &StoreHandle, id: &ProjectId) -> Result<(), IpcError> {
    match store.get_project(id)? {
        Some(_) => Ok(()),
        None => Err(IpcError::NotFound(format!("project {id}"))),
    }
}

/// Every project's meta that has one.
fn all(store: &StoreHandle) -> Result<HashMap<ProjectId, ProjectMeta>, IpcError> {
    let mut out = HashMap::new();
    for project in store.list_projects()? {
        let meta = load(store, &project.id);
        if !meta.is_empty() {
            out.insert(project.id, meta);
        }
    }
    Ok(out)
}

fn set_look(store: &StoreHandle, id: &ProjectId, look: Option<&ProjectLook>) -> Result<ProjectMeta, IpcError> {
    let look = look.map(ProjectLook::checked).transpose()?;
    known_project(store, id)?;
    let _turn = turn();
    let mut meta = load(store, id);
    meta.look = look;
    save(store, id, &meta)?;
    Ok(meta)
}

/// The pinned projects become `ids`, in that order; every other project loses its pin.
fn set_pins(store: &StoreHandle, ids: &[ProjectId]) -> Result<HashMap<ProjectId, ProjectMeta>, IpcError> {
    let projects = store.list_projects()?;
    if let Some(stranger) = ids.iter().find(|id| !projects.iter().any(|p| &p.id == *id)) {
        return Err(IpcError::NotFound(format!("project {stranger}")));
    }
    {
        let _turn = turn();
        for project in &projects {
            let at = ids.iter().position(|id| id == &project.id).and_then(|at| u32::try_from(at).ok());
            let mut meta = load(store, &project.id);
            if meta.pin != at {
                meta.pin = at;
                save(store, &project.id, &meta)?;
            }
        }
    }
    all(store)
}

/// The pinned chats of a project become `chats`, in that order: each one of its own, at most
/// [`MAX_PINNED_CHATS`], each once. A chat that is no longer there is left out (a list kept before
/// it was deleted still changes); a chat of another project is refused.
fn set_chats(store: &StoreHandle, id: &ProjectId, chats: &[SessionId]) -> Result<ProjectMeta, IpcError> {
    known_project(store, id)?;
    if chats.len() > MAX_PINNED_CHATS {
        return Err(IpcError::InvalidValue(format!("at most {MAX_PINNED_CHATS} pinned chats")));
    }
    let mut kept: Vec<SessionId> = Vec::with_capacity(chats.len());
    if !chats.is_empty() {
        let db = store.database()?;
        for chat in chats {
            if kept.contains(chat) {
                continue;
            }
            match db.get_session(chat)? {
                Some(session) if &session.project_id == id => kept.push(chat.clone()),
                None => {}
                Some(_) => return Err(IpcError::NotFound(format!("chat {chat} in project {id}"))),
            }
        }
    }
    let _turn = turn();
    let mut meta = load(store, id);
    meta.chats = kept;
    save(store, id, &meta)?;
    Ok(meta)
}

/// A deleted chat leaves its project's pinned chats.
pub(crate) fn forget_chat(store: &StoreHandle, project: &ProjectId, chat: &SessionId) -> Result<(), IpcError> {
    let _turn = turn();
    let mut meta = load(store, project);
    if !meta.chats.contains(chat) {
        return Ok(());
    }
    meta.chats.retain(|c| c != chat);
    save(store, project, &meta)
}

// ---------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------

/// What is kept of each project for the side bar (a read; a project without anything is not in it).
#[tauri::command]
#[specta::specta]
pub async fn project_metas(state: State<'_, AppState>) -> Result<HashMap<ProjectId, ProjectMeta>, IpcError> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || all(&store)).await.map_err(join_error)?
}

/// How a project's tile looks; `None`: as it is made from its name and folder.
#[tauri::command]
#[specta::specta]
pub async fn project_set_look(
    state: State<'_, AppState>,
    project_id: ProjectId,
    look: Option<ProjectLook>,
) -> Result<ProjectMeta, IpcError> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || set_look(&store, &project_id, look.as_ref()))
        .await
        .map_err(join_error)?
}

/// The projects pinned to the top of the rail, in their order; returns every meta.
#[tauri::command]
#[specta::specta]
pub async fn project_set_pins(
    state: State<'_, AppState>,
    project_ids: Vec<ProjectId>,
) -> Result<HashMap<ProjectId, ProjectMeta>, IpcError> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || set_pins(&store, &project_ids)).await.map_err(join_error)?
}

/// A project's chats pinned to the top of its list, in their order.
#[tauri::command]
#[specta::specta]
pub async fn project_pin_chats(
    state: State<'_, AppState>,
    project_id: ProjectId,
    session_ids: Vec<SessionId>,
) -> Result<ProjectMeta, IpcError> {
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || set_chats(&store, &project_id, &session_ids))
        .await
        .map_err(join_error)?
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]
    use super::*;
    use monolith_core::{Profile, ProfileId, Project, ProviderId, Session, SessionStatus, Timestamp, VendorSessionRef};

    fn store() -> StoreHandle {
        StoreHandle::sqlite_in_memory().unwrap()
    }

    fn project(store: &StoreHandle, id: &str) -> ProjectId {
        let p = Project { id: ProjectId::new(id), name: id.into(), path: format!(r"C:\src\{id}").into(), repo: None };
        store.upsert_project(&p).unwrap();
        p.id
    }

    fn chat(store: &StoreHandle, id: &str, project: &ProjectId) -> SessionId {
        let db = store.database().unwrap();
        let profile = Profile {
            id: ProfileId::new("ab12cd34"),
            provider_id: ProviderId::new("claude"),
            label: "Work".into(),
            color: "#4f8cff".into(),
            home_dir: None,
            identity_pin: None,
            created_at: Timestamp(1),
        };
        db.upsert_profile(&profile).unwrap();
        let session = Session {
            id: SessionId::new(id),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id,
            project_id: project.clone(),
            worktree_id: None,
            vendor_sessions: vec![VendorSessionRef {
                vendor_session_id: "0b5c6c8e-7f4e-4c55-9a3b-3d1f2b9c7a10".into(),
                transcript_path: None,
                started_at: Timestamp(1),
                profile_id: None,
            }],
            title: format!("Chat {id}"),
            status: SessionStatus::Idle,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            started_identity: None,
            fork: None,
            moves: Vec::new(),
        };
        db.upsert_session(&session).unwrap();
        session.id
    }

    fn look(glyph: &str, letters: Option<&str>, color: Option<&str>) -> ProjectLook {
        ProjectLook { glyph: glyph.into(), letters: letters.map(Into::into), color: color.map(Into::into) }
    }

    #[test]
    fn a_look_is_kept_as_the_list_has_it_and_goes_back_to_the_made_one() {
        let s = store();
        let p = project(&s, "p1");
        let kept = set_look(&s, &p, Some(&look("rocket", Some("xx"), Some("#B4552D")))).unwrap();
        // Letters belong to the letters only; the colour as the list writes it.
        assert_eq!(kept.look, Some(look("rocket", None, Some("#b4552d"))));
        assert_eq!(load(&s, &p), kept);
        let kept = set_look(&s, &p, Some(&look("initial", Some(" ab "), None))).unwrap();
        assert_eq!(kept.look, Some(look("initial", Some("AB"), None)));
        assert_eq!(all(&s).unwrap().get(&p), Some(&kept));
        // "Use generated": nothing is kept, not even the row.
        set_look(&s, &p, None).unwrap();
        assert!(s.setting_get("project.meta.p1").unwrap().is_none());
        assert!(all(&s).unwrap().is_empty());
    }

    #[test]
    fn a_look_there_is_not_is_refused() {
        let s = store();
        let p = project(&s, "p1");
        for bad in [
            look("logo", None, None),
            look("Rocket", None, None),
            look("map", None, Some("#ff0000")),
            look("initial", Some(""), None),
            look("initial", Some("abc"), None),
            look("initial", Some("a!"), None),
        ] {
            assert!(matches!(set_look(&s, &p, Some(&bad)), Err(IpcError::InvalidValue(_))), "{bad:?}");
        }
        assert!(matches!(set_look(&s, &ProjectId::new("gone"), None), Err(IpcError::NotFound(_))));
        assert!(all(&s).unwrap().is_empty());
    }

    #[test]
    fn pins_follow_the_order_given_and_keep_the_look() {
        let s = store();
        let (a, b, c) = (project(&s, "a"), project(&s, "b"), project(&s, "c"));
        set_look(&s, &b, Some(&look("map", None, None))).unwrap();
        let metas = set_pins(&s, &[c.clone(), b.clone()]).unwrap();
        assert_eq!(metas.get(&c).and_then(|m| m.pin), Some(0));
        assert_eq!(metas.get(&b).map(|m| (m.pin, m.look.is_some())), Some((Some(1), true)));
        assert!(!metas.contains_key(&a));
        let metas = set_pins(&s, std::slice::from_ref(&b)).unwrap();
        assert_eq!(metas.get(&b).and_then(|m| m.pin), Some(0));
        assert!(!metas.contains_key(&c), "unpinned and nothing else kept: no row");
        assert!(set_pins(&s, &[ProjectId::new("gone")]).is_err());
        assert_eq!(all(&s).unwrap().get(&b).and_then(|m| m.pin), Some(0), "a refusal changes nothing");
    }

    #[test]
    fn pinned_chats_are_the_projects_own_each_once() {
        let s = store();
        let (p, q) = (project(&s, "p1"), project(&s, "p2"));
        let (s1, s2, other) = (chat(&s, "s1", &p), chat(&s, "s2", &p), chat(&s, "s3", &q));
        let kept = set_chats(&s, &p, &[s2.clone(), s1.clone(), s2.clone()]).unwrap();
        assert_eq!(kept.chats, [s2.clone(), s1.clone()]);
        assert!(set_chats(&s, &p, std::slice::from_ref(&other)).is_err());
        assert_eq!(load(&s, &p).chats, [s2.clone(), s1.clone()], "a refusal changes nothing");
        let many: Vec<SessionId> = (0..=MAX_PINNED_CHATS).map(|_| s1.clone()).collect();
        assert!(set_chats(&s, &p, &many).is_err());
        assert_eq!(load(&s, &p).chats, [s2, s1]);
        set_chats(&s, &p, &[]).unwrap();
        assert!(all(&s).unwrap().is_empty());
    }

    #[test]
    fn a_deleted_chat_leaves_the_pinned_ones_and_a_list_that_still_has_it_changes() {
        let s = store();
        let p = project(&s, "p1");
        let (s1, s2, s3) = (chat(&s, "s1", &p), chat(&s, "s2", &p), chat(&s, "s3", &p));
        set_chats(&s, &p, &[s1.clone(), s2.clone()]).unwrap();
        s.database().unwrap().delete_session(&s1).unwrap();
        // The UI's list still has the deleted chat: the change is made without it.
        let kept = set_chats(&s, &p, &[s1.clone(), s2.clone(), s3.clone()]).unwrap();
        assert_eq!(kept.chats, [s2.clone(), s3.clone()]);
        forget_chat(&s, &p, &s2).unwrap();
        assert_eq!(load(&s, &p).chats, std::slice::from_ref(&s3));
        forget_chat(&s, &p, &SessionId::new("never")).unwrap();
        forget_chat(&s, &p, &s3).unwrap();
        assert!(s.setting_get("project.meta.p1").unwrap().is_none(), "nothing left: no row");
    }

    #[test]
    fn what_cannot_be_read_is_nothing_kept() {
        let s = store();
        let p = project(&s, "p1");
        s.setting_set("project.meta.p1", &serde_json::json!("not a meta")).unwrap();
        assert_eq!(load(&s, &p), ProjectMeta::default());
        set_look(&s, &p, Some(&look("gem", None, Some("#3f7f3a")))).unwrap();
        assert_eq!(load(&s, &p).look, Some(look("gem", None, Some("#3f7f3a"))));
    }
}
