//! A chat's bypass opt-in (in any folder since the user's
//! decision of 2026-11-24): stored per chat
//! (`chat.bypass.<sessionId>`), set only by `session_set_bypass_opt_in`, the click on
//! "Turn on" in Monolith's own confirmation dialog (or on "Turn off"), and by `session_start`
//! for a new chat whose dialog the user confirmed before its first message. It is never part of
//! `ChatOptions`, so no project or default can carry it; a chat keeps it across
//! transparent restarts until the user turns it off. The adapter decides at each launch
//! whether the opt-in may pass its flag (the policy; never for a removed worktree's chat).

use super::*;
use monolith_adapter_claude::bypass::BYPASS_MODE;
use monolith_adapter_claude::structured::BypassOptIn;

pub(super) fn bypass_key(id: &SessionId) -> String {
    format!("chat.bypass.{id}")
}

/// The stored opt-in of a chat (`false` when none was stored).
pub(crate) fn load_bypass(store: &crate::store::StoreHandle, id: &SessionId) -> bool {
    store.setting_get(&bypass_key(id)).ok().flatten().is_some_and(|v| v["optIn"] == true)
}

pub(super) fn save_bypass(rt: &Runtime, id: &SessionId, on: bool) -> Result<(), CommandError> {
    rt.store.setting_set(&bypass_key(id), &serde_json::json!({ "optIn": on, "at": now() }))?;
    Ok(())
}

/// A chat that goes on in another account starts there without the opt-in (it is
/// never carried over; the user's dialog asks again).
pub(crate) fn forget_bypass(rt: &Runtime, id: &SessionId) -> Result<(), CommandError> {
    rt.store.setting_delete(&bypass_key(id))?;
    Ok(())
}

/// The opt-in the chat had before a move that was taken back (the user's own, given there).
pub(crate) fn restore_bypass(rt: &Runtime, id: &SessionId) -> Result<(), CommandError> {
    save_bypass(rt, id, true)
}

/// Whether the sidebar shows a chat as a bypass chat: opted in, and its last pick is Bypass,
/// in any folder.
pub(crate) fn is_bypass_chat(store: &crate::store::StoreHandle, session: &Session) -> bool {
    if !load_bypass(store, &session.id) {
        return false;
    }
    store
        .setting_get(&options::options_key(&session.id))
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value::<ChatOptions>(v).ok())
        .is_some_and(|o| o.permission_mode.as_deref() == Some(BYPASS_MODE))
}

/// What `session_set_bypass_opt_in` did.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct BypassResult {
    /// The chat's opt-in now.
    pub opt_in: bool,
    /// A process runs that was launched with the other setting and a restart waits for it
    /// (approvals given in it will be asked again): turned on, once its work is done (a quiet one
    /// restarts on the click instead: then this is false); turned off, at the next message.
    pub restart_at_next_message: bool,
    /// The chat's permission mode now (turning the opt-in off leaves Bypass for Manual).
    pub permission_mode: String,
}

/// Turns the chat's bypass opt-in on or off. A user action only: "Turn on" in Monolith's
/// confirmation dialog, which the UI shows each time, or "Turn off". Any folder (the user's
/// decision of 2026-11-24). On is refused (`bypassUnavailable`, with the reason) where the
/// policy read now turns bypass off; a chat of a removed worktree is refused with
/// `worktreeRemoved` like any option change. Nothing is written to the CLI for
/// "on": a quiet process launched without the opt-in restarts on this click with its flag, one at
/// work once its work is done; "off" leaves Bypass for Manual on the same click, and a process
/// launched with the opt-in restarts at the next message.
#[tauri::command]
#[specta::specta]
pub async fn session_set_bypass_opt_in(
    rt: State<'_, Arc<Runtime>>,
    session_id: SessionId,
    on: bool,
) -> Result<BypassResult, CommandError> {
    let rt = Arc::clone(&rt);
    let live = open_or_reopen(&rt, &session_id).await?;
    let BypassOptIn { opt_in, restart_at_next_message, permission_mode } =
        live.chat.set_bypass_opt_in(on).await.map_err(CommandError::from_core)?;
    save_bypass(&rt, &session_id, opt_in)?;
    let mut o = load_options(&rt, &session_id);
    if o.permission_mode.as_deref() == Some(BYPASS_MODE) && permission_mode != BYPASS_MODE {
        o.permission_mode = Some(permission_mode.clone());
        save_options(&rt, &session_id, &o);
    }
    Ok(BypassResult { opt_in, restart_at_next_message, permission_mode })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_opt_in_is_stored_apart_from_the_chat_options() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().to_path_buf() };
        let rt = Runtime::for_tests(&paths, Arc::new(crate::store::StoreHandle::memory(false)));
        let id = SessionId::new("s1");
        assert!(!load_bypass(&rt.store, &id), "off unless turned on");
        save_bypass(&rt, &id, true).unwrap();
        assert!(load_bypass(&rt.store, &id));
        // Not in ChatOptions: a new chat's options cannot carry it.
        let o = serde_json::to_value(ChatOptions::default()).unwrap();
        assert!(o.as_object().unwrap().keys().all(|k| !k.to_lowercase().contains("bypass")), "{o}");
        // A bypass chat: opted in, whose last pick is Bypass, in a worktree or not.
        let mut session = Session {
            id: id.clone(),
            provider_id: ProviderId::new("claude"),
            profile_id: ProfileId::new("ab12cd34"),
            project_id: ProjectId::new("p"),
            worktree_id: Some(WorktreeId::new("wt1")),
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
        assert!(!is_bypass_chat(&rt.store, &session), "opted in, but Manual");
        save_options(&rt, &id, &ChatOptions { permission_mode: Some(BYPASS_MODE.into()), ..ChatOptions::default() });
        assert!(is_bypass_chat(&rt.store, &session));
        save_bypass(&rt, &id, false).unwrap();
        assert!(!is_bypass_chat(&rt.store, &session), "turned off");
        save_bypass(&rt, &id, true).unwrap();
        session.worktree_id = None;
        assert!(is_bypass_chat(&rt.store, &session), "the project's own folder too (2026-11-24)");
    }
}
