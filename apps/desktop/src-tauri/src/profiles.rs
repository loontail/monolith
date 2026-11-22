//! Profiles and in-app sign-in (brief §5.1-§5.4).
//!
//! - Add profile: a new id, folders with the protected DACL, the retention pin, stored as
//!   "needs sign-in".
//! - Sign in: a login terminal runs the CLI's own sign-in with the profile's environment;
//!   the user completes every screen there. When it ends (or on "Check sign-in"),
//!   `claude auth status` decides: claude.ai in the profile's folder records the identity
//!   pin (method, organization, salted e-mail hash; never the e-mail) and the expiry.
//! - Default login: detection reads `auth status` with `CLAUDE_CONFIG_DIR` unset; a
//!   profile is recorded only on the user's confirmation and spawns with the variable
//!   removed.
//! - Logout and remove: on the user's click. Removing a profile logs out first, then
//!   deletes the folders Dardanus created. A profile with sessions keeps its store rows
//!   (read-only history, brief §5.4) and is marked removed; one without is deleted.
//!   The default login is only forgotten: it is never logged out or deleted, because the
//!   user's terminal and editor use it too.
//!
//! The sign-in state lives next to the profile in the settings table
//! (`profile.state.<id>`); the store has no column for it yet.

use std::sync::Arc;

use dardanus_adapter_claude::identity::same_account;
use dardanus_adapter_claude::session::now;
use dardanus_adapter_claude::signin::{SignInCheck, SignInVerdict};
use dardanus_core::{Profile, ProfileId, Timestamp};
use dardanus_store::SessionFilter;
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::Channel;

use crate::runtime::{CommandError, Runtime};
use crate::terminals::{TerminalBytes, TerminalEvent};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SignInState {
    /// Created, never signed in.
    NeedsSignIn,
    SignedIn,
    /// The CLI reports no login (logged out, expired).
    SignedOut,
    /// Signed in, but not usable: another method or folder (see `message`).
    Mismatch,
    /// Signed in to another account or organization than the pin (see `message`).
    IdentityChanged,
}

/// What Dardanus last learned about a profile's sign-in (not secret).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileState {
    sign_in: Option<SignInState>,
    message: Option<String>,
    login_expires_at: Option<Timestamp>,
    checked_at: Option<Timestamp>,
    removed_at: Option<Timestamp>,
}

fn state_key(id: &ProfileId) -> String {
    format!("profile.state.{id}")
}

/// One profile as the UI shows it.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProfileView {
    pub profile: Profile,
    pub is_default: bool,
    pub sign_in: SignInState,
    /// Why the sign-in is not usable, or what changed.
    pub message: Option<String>,
    /// `loginExpiresAt` from the last check (the login can end up to ~3 days earlier,
    /// B2 CLN-13).
    pub login_expires_at: Option<Timestamp>,
    pub checked_at: Option<Timestamp>,
    /// Other profiles signed in to the same account (brief §5.3 warning).
    pub same_account_as: Vec<ProfileId>,
    /// Removed: its history stays readable, it cannot start sessions.
    pub removed: bool,
    pub running_sessions: u32,
    /// The open login terminal, if any.
    pub login_terminal: Option<String>,
}

fn load_state(rt: &Runtime, id: &ProfileId) -> ProfileState {
    rt.store.setting_get(&state_key(id)).ok().flatten().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

fn save_state(rt: &Runtime, id: &ProfileId, state: &ProfileState) -> Result<(), CommandError> {
    let v = serde_json::to_value(state).map_err(|e| CommandError::invalid(e.to_string()))?;
    rt.store.setting_set(&state_key(id), &v)?;
    Ok(())
}

fn view(rt: &Runtime, profile: Profile, all: &[Profile]) -> ProfileView {
    let st = load_state(rt, &profile.id);
    let same_account_as = match &profile.identity_pin {
        Some(pin) => all
            .iter()
            .filter(|p| p.id != profile.id)
            .filter(|p| p.identity_pin.as_ref().is_some_and(|other| same_account(pin, other)))
            .map(|p| p.id.clone())
            .collect(),
        None => Vec::new(),
    };
    let sign_in = st.sign_in.unwrap_or(if profile.identity_pin.is_some() {
        SignInState::SignedIn
    } else {
        SignInState::NeedsSignIn
    });
    ProfileView {
        is_default: profile.id.is_default(),
        sign_in,
        message: st.message,
        login_expires_at: st.login_expires_at,
        checked_at: st.checked_at,
        same_account_as,
        removed: st.removed_at.is_some(),
        running_sessions: u32::try_from(rt.adapter.locks().running(&profile.id)).unwrap_or(u32::MAX),
        login_terminal: rt.terminals.login_of(&profile.id).map(|t| t.id.clone()),
        profile,
    }
}

fn view_of(rt: &Runtime, id: &ProfileId) -> Result<ProfileView, CommandError> {
    let db = rt.db()?;
    let all = db.list_profiles()?;
    let p =
        all.iter().find(|p| &p.id == id).cloned().ok_or_else(|| CommandError::not_found(format!("no profile {id}")))?;
    Ok(view(rt, p, &all))
}

pub(crate) fn get_profile(rt: &Runtime, id: &ProfileId) -> Result<Profile, CommandError> {
    rt.db()?.get_profile(id)?.ok_or_else(|| CommandError::not_found(format!("no profile {id}")))
}

pub(crate) fn is_removed(rt: &Runtime, id: &ProfileId) -> bool {
    load_state(rt, id).removed_at.is_some()
}

/// Applies a sign-in check to the stored profile. A changed identity replaces the pin
/// only with `accept_new_identity` (the user confirmed the other account).
fn apply_check(
    rt: &Runtime,
    mut profile: Profile,
    check: &SignInCheck,
    accept_new_identity: bool,
) -> Result<(), CommandError> {
    let mut st = load_state(rt, &profile.id);
    st.checked_at = Some(now());
    st.login_expires_at = check.status.expires_at;
    st.message = check.verdict.message();
    match &check.verdict {
        SignInVerdict::SignedIn => {
            if profile.identity_pin.is_none() {
                profile.identity_pin = check.pin.clone();
            }
            st.sign_in = Some(SignInState::SignedIn);
        }
        SignInVerdict::Changed(_) if accept_new_identity => {
            profile.identity_pin = check.pin.clone();
            st.sign_in = Some(SignInState::SignedIn);
            st.message = None;
        }
        SignInVerdict::Changed(_) => st.sign_in = Some(SignInState::IdentityChanged),
        SignInVerdict::Mismatch(_) => st.sign_in = Some(SignInState::Mismatch),
        SignInVerdict::NotSignedIn => {
            st.sign_in =
                Some(if profile.identity_pin.is_some() { SignInState::SignedOut } else { SignInState::NeedsSignIn });
        }
    }
    rt.db()?.upsert_profile(&profile)?;
    save_state(rt, &profile.id, &st)?;
    tracing::info!(profile = %profile.id, verdict = check.verdict.code(), "sign-in checked");
    Ok(())
}

/// Every profile with its sign-in state (removed ones included, marked).
#[tauri::command]
#[specta::specta]
pub async fn profiles_list(rt: State<'_, Arc<Runtime>>) -> Result<Vec<ProfileView>, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        let all = rt.db()?.list_profiles()?;
        Ok(all.iter().cloned().map(|p| view(&rt, p, &all)).collect())
    })
    .await
    .map_err(CommandError::join)?
}

/// Adds a profile (brief §5.2 steps 1-2). It needs a sign-in before sessions can start.
#[tauri::command]
#[specta::specta]
pub async fn profile_create(
    rt: State<'_, Arc<Runtime>>,
    label: String,
    color: String,
) -> Result<ProfileView, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        rt.db()?;
        let profile = rt.adapter.new_profile(&label, &color, now())?;
        rt.db()?.upsert_profile(&profile)?;
        save_state(
            &rt,
            &profile.id,
            &ProfileState { sign_in: Some(SignInState::NeedsSignIn), ..ProfileState::default() },
        )?;
        tracing::info!(profile = %profile.id, "profile created");
        view_of(&rt, &profile.id)
    })
    .await
    .map_err(CommandError::join)?
}

/// Opens the login terminal: the CLI's own sign-in with the profile's environment, in a
/// Dardanus-owned folder; no bridge, no plugin. A profile that was signed in before gets
/// `claude auth login`. When the process ends, "Check sign-in" runs and its result
/// arrives as `TerminalEvent::SignIn`. The terminal is never recorded or parsed.
#[tauri::command]
#[specta::specta]
pub async fn profile_login_start(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    cols: u16,
    rows: u16,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<TerminalEvent>,
) -> Result<String, CommandError> {
    let rt = Arc::clone(&rt);
    let profile = get_profile(&rt, &profile_id)?;
    if is_removed(&rt, &profile_id) {
        return Err(CommandError::refused("profileRemoved", "the profile was removed"));
    }
    if rt.terminals.login_of(&profile_id).is_some() {
        return Err(CommandError::refused("signInRunning", "a sign-in terminal is already open for this profile"));
    }
    if rt.adapter.locks().running(&profile_id) > 0 {
        return Err(CommandError::refused("sessionsRunning", "stop this profile's sessions before signing in again"));
    }
    let relogin = profile.identity_pin.is_some();
    let adapter = Arc::clone(&rt.adapter);
    let p = profile.clone();
    let spec = tauri::async_runtime::spawn_blocking(move || adapter.login_command(&p, relogin))
        .await
        .map_err(CommandError::join)??;

    let terminal = rt.terminals.add_login(&profile_id);
    terminal.attach(on_output, Some(on_events));
    let sink_terminal = Arc::clone(&terminal);
    let sink_rt = Arc::clone(&rt);
    let sink_profile = profile_id.clone();
    let make_sink = move || -> dardanus_pty::EventSink {
        let t = Arc::clone(&sink_terminal);
        let rt = Arc::clone(&sink_rt);
        let profile = sink_profile.clone();
        Box::new(move |event| match event {
            dardanus_pty::PtyEvent::Output(bytes) => t.push_output(&bytes),
            dardanus_pty::PtyEvent::Title(title) => t.send_event(TerminalEvent::Title { title }),
            dardanus_pty::PtyEvent::Bell => t.send_event(TerminalEvent::Bell),
            dardanus_pty::PtyEvent::Exited(code) => {
                t.mark_ended(code);
                t.send_event(TerminalEvent::Exited { exit_code: code });
                let (t, rt, profile) = (Arc::clone(&t), Arc::clone(&rt), profile.clone());
                tauri::async_runtime::spawn(async move {
                    match check_sign_in(&rt, &profile, false).await {
                        Ok(v) => t.send_event(TerminalEvent::SignIn { profile: Box::new(v) }),
                        Err(e) => tracing::warn!(error = %e, "sign-in check after the login terminal failed"),
                    }
                    rt.terminals.remove(&t.id);
                });
            }
            dardanus_pty::PtyEvent::Status(_) | dardanus_pty::PtyEvent::StatusProbe => {}
        })
    };
    let adapter = Arc::clone(&rt.adapter);
    let spawned = tauri::async_runtime::spawn_blocking(move || {
        adapter.spawn_terminal(&spec, cols.max(1), rows.max(1), &make_sink)
    })
    .await
    .map_err(CommandError::join)?;
    match spawned {
        Ok(process) => {
            rt.terminals.set_login_pty(&terminal, Arc::new(process.pty));
            tracing::info!(profile = %profile_id, relogin, bundled = process.console.bundled, "login terminal started");
            Ok(terminal.id.clone())
        }
        Err(e) => {
            rt.terminals.remove(&terminal.id);
            Err(e.into())
        }
    }
}

async fn check_sign_in(
    rt: &Arc<Runtime>,
    id: &ProfileId,
    accept_new_identity: bool,
) -> Result<ProfileView, CommandError> {
    let profile = get_profile(rt, id)?;
    let check = rt.adapter.check_sign_in(&profile).await?;
    let rt2 = Arc::clone(rt);
    let id = id.clone();
    tauri::async_runtime::spawn_blocking(move || {
        apply_check(&rt2, profile, &check, accept_new_identity)?;
        view_of(&rt2, &id)
    })
    .await
    .map_err(CommandError::join)?
}

/// "Check sign-in": `claude auth status` with the profile's environment. With
/// `accept_new_identity`, a login to another account replaces the pin (the user
/// confirmed it); otherwise the profile shows `identityChanged` and cannot start sessions.
#[tauri::command]
#[specta::specta]
pub async fn profile_check_sign_in(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    accept_new_identity: bool,
) -> Result<ProfileView, CommandError> {
    check_sign_in(&rt, &profile_id, accept_new_identity).await
}

/// The user's existing login as found by detection (nothing is stored).
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DefaultLoginView {
    /// signedIn means it can be adopted.
    pub sign_in: SignInState,
    pub message: Option<String>,
    pub login_expires_at: Option<Timestamp>,
    /// The folder the existing login uses when the user's environment persists
    /// CLAUDE_CONFIG_DIR; otherwise the CLI's default folder.
    pub config_directory: Option<String>,
    pub already_adopted: bool,
}

fn default_view(found: &dardanus_adapter_claude::signin::DefaultLogin, adopted: bool) -> DefaultLoginView {
    let sign_in = match &found.check.verdict {
        SignInVerdict::SignedIn => SignInState::SignedIn,
        SignInVerdict::NotSignedIn => SignInState::SignedOut,
        SignInVerdict::Mismatch(_) => SignInState::Mismatch,
        SignInVerdict::Changed(_) => SignInState::IdentityChanged,
    };
    DefaultLoginView {
        sign_in,
        message: found.check.verdict.message(),
        login_expires_at: found.check.status.expires_at,
        config_directory: found
            .config_dir
            .clone()
            .or_else(|| found.check.status.config_directory.clone())
            .map(|p| p.display().to_string()),
        already_adopted: adopted,
    }
}

/// Detects the user's existing Claude Code login (`auth status` with CLAUDE_CONFIG_DIR
/// unset). Only the CLI's output is read; nothing is stored.
#[tauri::command]
#[specta::specta]
pub async fn profile_adopt_default_detect(rt: State<'_, Arc<Runtime>>) -> Result<DefaultLoginView, CommandError> {
    let found = rt.adapter.detect_default_login().await?;
    let adopted = rt.db()?.get_profile(&ProfileId::new(ProfileId::DEFAULT))?.is_some();
    Ok(default_view(&found, adopted))
}

/// Records the existing login as the "default" profile, on the user's confirmation. It
/// spawns with CLAUDE_CONFIG_DIR removed; Dardanus never edits its settings files.
#[tauri::command]
#[specta::specta]
pub async fn profile_adopt_default(
    rt: State<'_, Arc<Runtime>>,
    label: String,
    color: String,
) -> Result<ProfileView, CommandError> {
    let id = ProfileId::new(ProfileId::DEFAULT);
    if rt.db()?.get_profile(&id)?.is_some() && !is_removed(&rt, &id) {
        return Err(CommandError::refused("alreadyAdopted", "the existing login is already a profile"));
    }
    let found = rt.adapter.detect_default_login().await?;
    let profile = rt.adapter.default_profile(&found, &label, &color, now())?;
    let rt2 = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        rt2.db()?.upsert_profile(&profile)?;
        let st = ProfileState {
            sign_in: Some(SignInState::SignedIn),
            login_expires_at: found.check.status.expires_at,
            checked_at: Some(now()),
            ..ProfileState::default()
        };
        save_state(&rt2, &profile.id, &st)?;
        tracing::info!("default login adopted");
        view_of(&rt2, &profile.id)
    })
    .await
    .map_err(CommandError::join)?
}

/// Renames or recolours a profile.
#[tauri::command]
#[specta::specta]
pub async fn profile_update(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    label: String,
    color: String,
) -> Result<ProfileView, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        let label = label.trim().to_string();
        if label.is_empty() || label.chars().count() > 64 || label.chars().any(char::is_control) {
            return Err(CommandError::invalid("the label must be 1-64 printable characters"));
        }
        dardanus_adapter_claude::signin::check_color(&color)?;
        let mut p = get_profile(&rt, &profile_id)?;
        p.label = label;
        p.color = color;
        rt.db()?.upsert_profile(&p)?;
        view_of(&rt, &profile_id)
    })
    .await
    .map_err(CommandError::join)?
}

/// Logs the profile out with `claude auth logout` (the user's click). The CLI also
/// removes the profile's MCP logins and plugin secrets; the UI says so first.
#[tauri::command]
#[specta::specta]
pub async fn profile_logout(rt: State<'_, Arc<Runtime>>, profile_id: ProfileId) -> Result<ProfileView, CommandError> {
    let profile = get_profile(&rt, &profile_id)?;
    if profile.id.is_default() {
        return Err(CommandError::refused(
            "defaultLogin",
            "the existing login is shared with your terminal and editor; log out there with `claude auth logout`",
        ));
    }
    busy_check(&rt, &profile_id)?;
    let out = rt.adapter.logout(&profile).await?;
    let rt2 = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        let mut st = load_state(&rt2, &profile_id);
        st.checked_at = Some(now());
        if out.signed_out {
            st.sign_in = Some(SignInState::SignedOut);
            st.message = None;
            st.login_expires_at = None;
        } else {
            st.message =
                Some(format!("claude auth logout exited with {:?}; the CLI still reports a login", out.exit_code));
        }
        save_state(&rt2, &profile_id, &st)?;
        view_of(&rt2, &profile_id)
    })
    .await
    .map_err(CommandError::join)?
}

fn busy_check(rt: &Runtime, id: &ProfileId) -> Result<(), CommandError> {
    if rt.adapter.locks().running(id) > 0 {
        return Err(CommandError::refused("sessionsRunning", "stop this profile's sessions first"));
    }
    if rt.terminals.login_of(id).is_some() {
        return Err(CommandError::refused("signInRunning", "close the sign-in terminal first"));
    }
    Ok(())
}

/// Removes a profile (brief §5.4): logout first, then Dardanus's folders for it. The
/// history stays readable when the profile has sessions; the default login is only
/// forgotten (never logged out, its folder never deleted).
#[tauri::command]
#[specta::specta]
pub async fn profile_remove(rt: State<'_, Arc<Runtime>>, profile_id: ProfileId) -> Result<(), CommandError> {
    let profile = get_profile(&rt, &profile_id)?;
    busy_check(&rt, &profile_id)?;
    if !profile.id.is_default() {
        let out = rt.adapter.logout(&profile).await?;
        if !out.signed_out {
            return Err(CommandError::refused(
                "stillSignedIn",
                "the CLI still reports a login after `claude auth logout`; nothing was deleted",
            ));
        }
    }
    let rt2 = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        rt2.adapter.remove_profile_files(&profile)?;
        let db = rt2.db()?;
        let sessions = db.list_sessions(&SessionFilter {
            profile_id: Some(profile_id.clone()),
            include_archived: true,
            ..SessionFilter::default()
        })?;
        if sessions.is_empty() {
            db.delete_profile(&profile_id)?;
            let _ = rt2.store.setting_set(&state_key(&profile_id), &serde_json::Value::Null);
        } else {
            let mut p = profile;
            p.identity_pin = None;
            db.upsert_profile(&p)?;
            let mut st = load_state(&rt2, &profile_id);
            st.removed_at = Some(now());
            st.sign_in = Some(SignInState::SignedOut);
            save_state(&rt2, &profile_id, &st)?;
        }
        tracing::info!(profile = %profile_id, "profile removed");
        Ok(())
    })
    .await
    .map_err(CommandError::join)?
}
