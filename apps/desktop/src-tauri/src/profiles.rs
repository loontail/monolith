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
//!   deletes the folders Monolith created. A profile with sessions keeps its store rows
//!   (read-only history, brief §5.4) and is marked removed; one without is deleted.
//!   The default login is only forgotten: it is never logged out or deleted, because the
//!   user's terminal and editor use it too.
//!
//! The sign-in state lives next to the profile in the settings table
//! (`profile.state.<id>`); the store has no column for it yet.
//!
//! Login expiry (W3-11; B2 CLN-13): `loginExpiresAt` of each `auth status` check replaces
//! the stored value (null clears it), so a re-login re-reads it; a chat's result that
//! carries `credential_expires_at` updates it too ([`note_credential_expiry`]). Only these
//! output fields are read, never a credential file (C2). The UI shows the range from the
//! value minus 3 days to the value, and warns from 10 days before it.
//!
//! Feature switches per profile (`profile.features.<id>`): only the user turns one on, in
//! Settings › Accounts. "Show Claude's checklist" (W3-01c; decision D7 (3), L17) starts the
//! profile's chats with Claude's task tools: `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in each
//! chat's generated `--settings` env, from its next start. Off by default.

use std::sync::Arc;

use monolith_adapter_claude::identity::{pin_fingerprint, same_account};
use monolith_adapter_claude::session::now;
use monolith_adapter_claude::signin::{SignInCheck, SignInVerdict};
use monolith_core::{Profile, ProfileId, Timestamp};
use monolith_store::SessionFilter;
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::Channel;

use crate::ops::ProfileOp;
use crate::runtime::{CommandError, Runtime};
use crate::terminals::{LoginMode, TerminalBytes, TerminalEvent};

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

/// What Monolith last learned about a profile's sign-in (not secret).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfileState {
    sign_in: Option<SignInState>,
    message: Option<String>,
    login_expires_at: Option<Timestamp>,
    checked_at: Option<Timestamp>,
    removed_at: Option<Timestamp>,
    /// The fingerprint of the account a check saw instead of the pinned one.
    #[serde(default)]
    pending_identity: Option<String>,
}

fn state_key(id: &ProfileId) -> String {
    format!("profile.state.{id}")
}

fn features_key(id: &ProfileId) -> String {
    format!("profile.features.{id}")
}

/// The feature switches of one profile. Each is off until the user turns it on; Monolith
/// never turns one on by itself.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct ProfileFeatures {
    /// "Show Claude's checklist" (D7 (3), L17): the profile's chats start with Claude's task
    /// tools (TaskCreate, TaskUpdate, TaskList, TaskGet), whose list the Activity tab shows.
    /// It costs some context on every turn; a change applies from each chat's next start.
    pub checklist: bool,
}

/// A feature switch the user can set per profile ([`profile_set_feature`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ProfileFeature {
    Checklist,
}

pub(crate) fn load_features(store: &crate::store::StoreHandle, id: &ProfileId) -> ProfileFeatures {
    store.setting_get(&features_key(id)).ok().flatten().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

/// Hands every profile's stored switches to the adapter (at start; the launches read them).
pub(crate) fn seed_features(
    store: &crate::store::StoreHandle,
    adapter: &monolith_adapter_claude::adapter::ClaudeAdapter,
) {
    match store.list_profiles() {
        Ok(profiles) => {
            for p in profiles {
                adapter.set_checklist(&p.id, load_features(store, &p.id).checklist);
            }
        }
        Err(e) => tracing::warn!(error = %e, "cannot read the profiles' feature switches; all stay off"),
    }
}

/// Saves one switch of a profile the user set, then tells the adapter (its next launches).
fn set_feature(rt: &Runtime, id: &ProfileId, feature: ProfileFeature, on: bool) -> Result<(), CommandError> {
    get_profile(rt, id)?;
    if is_removed(rt, id) {
        return Err(CommandError::refused("profileRemoved", "the profile was removed"));
    }
    let mut features = load_features(&rt.store, id);
    match feature {
        ProfileFeature::Checklist => features.checklist = on,
    }
    let v = serde_json::to_value(&features).map_err(|e| CommandError::invalid(e.to_string()))?;
    rt.store.setting_set(&features_key(id), &v)?;
    match feature {
        ProfileFeature::Checklist => rt.adapter.set_checklist(id, on),
    }
    tracing::info!(profile = %id, ?feature, on, "profile feature set");
    Ok(())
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
    /// With `signIn: identityChanged`: the fingerprint of the account the CLI is signed in
    /// to now (a hash of organization and e-mail hash, never the e-mail). Pass it to
    /// `profile_check_sign_in` as `acceptFingerprint` to accept exactly that account.
    pub pending_identity: Option<String>,
    /// Signing in again replaces the login the user's own terminal and editor use (the
    /// adopted default login): the UI asks before it opens the sign-in terminal.
    pub relogin_replaces_system_login: bool,
    /// The plan the CLI reported and the kind the user confirmed (W3-04, accounts.rs).
    pub account: crate::accounts::AccountMeta,
    /// The switches the user turned on for this profile (W3-01c).
    pub features: ProfileFeatures,
}

fn load_state(rt: &Runtime, id: &ProfileId) -> ProfileState {
    stored_state(&rt.store, id)
}

fn stored_state(store: &crate::store::StoreHandle, id: &ProfileId) -> ProfileState {
    store.setting_get(&state_key(id)).ok().flatten().and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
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
        pending_identity: if sign_in == SignInState::IdentityChanged { st.pending_identity.clone() } else { None },
        relogin_replaces_system_login: profile.id.is_default(),
        account: crate::accounts::load_meta(rt, &profile.id),
        features: load_features(&rt.store, &profile.id),
        profile,
    }
}

pub(crate) fn view_of(rt: &Runtime, id: &ProfileId) -> Result<ProfileView, CommandError> {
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
    removed_in(&rt.store, id)
}

/// [`is_removed`] without the runtime (what the browser kept for an account earlier).
pub(crate) fn removed_in(store: &crate::store::StoreHandle, id: &ProfileId) -> bool {
    stored_state(store, id).removed_at.is_some()
}

/// Applies a sign-in check to the stored profile. A changed identity replaces the pin
/// only when `accept` is the fingerprint of the account this check saw (the user confirmed
/// exactly that account; review finding: check-then-act). The profile is read again here:
/// a profile removed meanwhile is never stored again. Returns false when `accept` was
/// given but did not match (the view then carries the new fingerprint).
fn apply_check(rt: &Runtime, id: &ProfileId, check: &SignInCheck, accept: Option<&str>) -> Result<bool, CommandError> {
    let db = rt.db()?;
    let mut profile = db.get_profile(id)?.ok_or_else(|| CommandError::not_found(format!("no profile {id}")))?;
    let mut st = load_state(rt, &profile.id);
    if st.removed_at.is_some() {
        return Err(CommandError::refused("profileRemoved", "the profile was removed"));
    }
    st.checked_at = Some(now());
    st.login_expires_at = check.status.expires_at;
    st.message = check.verdict.message();
    st.pending_identity = None;
    let mut accepted = true;
    match &check.verdict {
        SignInVerdict::SignedIn => {
            if profile.identity_pin.is_none() {
                profile.identity_pin = check.pin.clone();
            }
            st.sign_in = Some(SignInState::SignedIn);
        }
        SignInVerdict::Changed(_) => {
            let seen = check.pin.as_ref().map(pin_fingerprint);
            match (accept, &seen) {
                (Some(a), Some(f)) if a == f => {
                    profile.identity_pin = check.pin.clone();
                    st.sign_in = Some(SignInState::SignedIn);
                    st.message = None;
                }
                _ => {
                    accepted = accept.is_none();
                    st.sign_in = Some(SignInState::IdentityChanged);
                    st.pending_identity = seen;
                }
            }
        }
        SignInVerdict::Mismatch(_) => st.sign_in = Some(SignInState::Mismatch),
        SignInVerdict::NotSignedIn => {
            st.sign_in =
                Some(if profile.identity_pin.is_some() { SignInState::SignedOut } else { SignInState::NeedsSignIn });
        }
    }
    db.upsert_profile(&profile)?;
    save_state(rt, &profile.id, &st)?;
    tracing::info!(profile = %profile.id, verdict = check.verdict.code(), "sign-in checked");
    Ok(accepted)
}

/// A chat's result reported the login's latest expected end (`credential_expires_at`,
/// B2 CLN-13): the stored expiry follows it while the profile is signed in. Nothing else
/// of the profile changes. Returns whether the stored value changed.
pub(crate) fn note_credential_expiry(rt: &Runtime, id: &ProfileId, at: Timestamp) -> bool {
    let mut st = load_state(rt, id);
    if st.removed_at.is_some() || st.sign_in != Some(SignInState::SignedIn) || st.login_expires_at == Some(at) {
        return false;
    }
    st.login_expires_at = Some(at);
    match save_state(rt, id, &st) {
        Ok(()) => {
            tracing::info!(profile = %id, "login expiry from a chat's result");
            true
        }
        Err(e) => {
            tracing::warn!(profile = %id, error = %e.message, "cannot keep the login expiry");
            false
        }
    }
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

/// Starts the CLI's own sign-in for `profile_id` on the user's click (ADR 0008;
/// docs/design/chat-structured.md §6), with the profile's environment in a Monolith-owned
/// folder; no bridge, no plugin. Returns the sign-in's terminal id (`terminal_close`
/// cancels it, `terminal_attach` re-attaches after a UI reload).
///
/// - `mode: browser` (the default flow): `claude auth login` without a console; the CLI
///   opens the browser. `onEvents` gets `started`, then `exited`; `onOutput` stays silent
///   (the output is dropped, never parsed).
/// - `mode: console` (the fallback when the CLI needs an interactive console): the
///   embedded sign-in terminal of `cols` x `rows`, as before (plain `claude` for a first
///   sign-in, `claude auth login` for a re-login).
///
/// After the process ends, "Check sign-in" runs and its result arrives as
/// `TerminalEvent::SignIn`. Nothing of the sign-in is recorded or parsed.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn profile_login_start(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    mode: LoginMode,
    cols: u16,
    rows: u16,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<TerminalEvent>,
) -> Result<String, CommandError> {
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    let profile = get_profile(&rt, &profile_id)?;
    if is_removed(&rt, &profile_id) {
        return Err(CommandError::refused("profileRemoved", "the profile was removed"));
    }
    sign_in_may_start(&rt, &profile_id)?;
    // Held until the sign-in check after the process is applied (ops.rs).
    let op = Arc::new(std::sync::Mutex::new(Some(rt.profile_ops.begin(&profile_id, ProfileOp::SignIn)?)));
    match mode {
        LoginMode::Browser => login_browser(rt, profile, op, on_output, on_events).await,
        LoginMode::Console => login_console(rt, profile, op, cols, rows, on_output, on_events).await,
    }
}

type HeldOp = Arc<std::sync::Mutex<Option<crate::ops::OpGuard>>>;

/// Whether an account sign-in may start now. An account's sign-ins never overlap (the lead's
/// decision on W3-02a): not while another sign-in of the account runs, whether its own
/// (`signInRunning`) or an MCP server's `claude mcp login` (`mcpSignInRunning`; that one runs
/// after its chat stopped too, so the running-chats check alone misses it), and not while
/// the account's chats run (`sessionsRunning`). `session_mcp_sign_in` checks the other
/// direction.
fn sign_in_may_start(rt: &Runtime, id: &ProfileId) -> Result<(), CommandError> {
    if rt.terminals.login_of(id).is_some() {
        return Err(CommandError::refused("signInRunning", "a sign-in is already running for this profile"));
    }
    if rt.terminals.mcp_sign_in_of(id).is_some() {
        return Err(CommandError::refused(
            "mcpSignInRunning",
            "an MCP server's sign-in of this account is running; finish or cancel it first",
        ));
    }
    if rt.adapter.locks().running(id) > 0 {
        return Err(CommandError::refused("sessionsRunning", "stop this profile's chats before signing in again"));
    }
    Ok(())
}

/// After a sign-in process ended: the generated folder goes, "Check sign-in" runs, the
/// terminal entry goes, then the sign-in operation ends.
async fn after_sign_in(rt: Arc<Runtime>, t: Arc<crate::terminals::Terminal>, profile: ProfileId, op: HeldOp) {
    let adapter = Arc::clone(&rt.adapter);
    let id = profile.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || adapter.remove_login_runtime(&id)).await;
    match check_sign_in(&rt, &profile, None).await {
        Ok(v) => t.send_event(TerminalEvent::SignIn { profile: Box::new(v) }),
        Err(e) => tracing::warn!(error = %e, "sign-in check after the sign-in failed"),
    }
    rt.terminals.remove(&t.id);
    // The sign-in operation ends only now: a removal waits for the check.
    drop(op.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take());
}

async fn login_browser(
    rt: Arc<Runtime>,
    profile: Profile,
    op: HeldOp,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<TerminalEvent>,
) -> Result<String, CommandError> {
    let profile_id = profile.id.clone();
    let terminal = rt.terminals.add_login(&profile_id, LoginMode::Browser);
    terminal.attach(on_output, Some(on_events));
    let adapter = Arc::clone(&rt.adapter);
    let p = profile.clone();
    let spawned =
        tauri::async_runtime::spawn_blocking(move || adapter.login_process(&p)).await.map_err(CommandError::join)?;
    let login = match spawned {
        Ok(l) => Arc::new(l),
        Err(e) => {
            rt.terminals.remove(&terminal.id);
            return Err(e.into());
        }
    };
    rt.terminals.set_login_process(&terminal, Arc::clone(&login));
    terminal.send_event(TerminalEvent::Started { mode: LoginMode::Browser });
    tracing::info!(profile = %profile_id, "no-console sign-in started");
    let (t, rt2) = (Arc::clone(&terminal), Arc::clone(&rt));
    tauri::async_runtime::spawn(async move {
        let waiter = Arc::clone(&login);
        let code = tauri::async_runtime::spawn_blocking(move || waiter.wait(None)).await.unwrap_or(None);
        tracing::info!(profile = %profile_id, exit_code = ?code, "no-console sign-in ended");
        t.mark_ended(code);
        t.send_event(TerminalEvent::Exited { exit_code: code });
        after_sign_in(rt2, t, profile_id, op).await;
    });
    Ok(terminal.id.clone())
}

#[allow(clippy::too_many_arguments)]
async fn login_console(
    rt: Arc<Runtime>,
    profile: Profile,
    op: HeldOp,
    cols: u16,
    rows: u16,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<TerminalEvent>,
) -> Result<String, CommandError> {
    let profile_id = profile.id.clone();
    let relogin = profile.identity_pin.is_some();
    let adapter = Arc::clone(&rt.adapter);
    let p = profile.clone();
    let spec = tauri::async_runtime::spawn_blocking(move || adapter.login_command(&p, relogin))
        .await
        .map_err(CommandError::join)??;

    let terminal = rt.terminals.add_login(&profile_id, LoginMode::Console);
    terminal.attach(on_output, Some(on_events));
    let sink_terminal = Arc::clone(&terminal);
    let sink_rt = Arc::clone(&rt);
    let sink_profile = profile_id.clone();
    let sink_op = Arc::clone(&op);
    let make_sink = move || -> monolith_pty::EventSink {
        let t = Arc::clone(&sink_terminal);
        let rt = Arc::clone(&sink_rt);
        let profile = sink_profile.clone();
        let op = Arc::clone(&sink_op);
        // The sign-in terminal's output is not parsed (no title, bell or status events):
        // the bytes go to the view only (brief §3.2).
        Box::new(move |event| match event {
            monolith_pty::PtyEvent::Output(bytes) => t.push_output(&bytes),
            monolith_pty::PtyEvent::Exited(code) => {
                t.mark_ended(code);
                t.send_event(TerminalEvent::Exited { exit_code: code });
                let (t, rt, profile, op) = (Arc::clone(&t), Arc::clone(&rt), profile.clone(), Arc::clone(&op));
                tauri::async_runtime::spawn(after_sign_in(rt, t, profile, op));
            }
            monolith_pty::PtyEvent::Title(_)
            | monolith_pty::PtyEvent::Bell
            | monolith_pty::PtyEvent::Status(_)
            | monolith_pty::PtyEvent::StatusProbe => {}
        })
    };
    let adapter = Arc::clone(&rt.adapter);
    let (cols, rows) = crate::terminals::clamp_size(cols, rows);
    let spawned = tauri::async_runtime::spawn_blocking(move || adapter.spawn_terminal(&spec, cols, rows, &make_sink))
        .await
        .map_err(CommandError::join)?;
    match spawned {
        Ok(process) => {
            rt.terminals.set_login_pty(&terminal, Arc::new(process.pty));
            terminal.send_event(TerminalEvent::Started { mode: LoginMode::Console });
            tracing::info!(profile = %profile_id, relogin, bundled = process.console.bundled, "login terminal started");
            Ok(terminal.id.clone())
        }
        Err(e) => {
            rt.terminals.remove(&terminal.id);
            let adapter = Arc::clone(&rt.adapter);
            let id = profile_id.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || adapter.remove_login_runtime(&id)).await;
            Err(e.into())
        }
    }
}

async fn check_sign_in(rt: &Arc<Runtime>, id: &ProfileId, accept: Option<String>) -> Result<ProfileView, CommandError> {
    let _op = rt.profile_ops.begin(id, ProfileOp::Check)?;
    let profile = get_profile(rt, id)?;
    if is_removed(rt, id) {
        return Err(CommandError::refused("profileRemoved", "the profile was removed"));
    }
    let check = rt.adapter.check_sign_in(&profile).await?;
    let rt2 = Arc::clone(rt);
    let id = id.clone();
    let (accepted, view) = tauri::async_runtime::spawn_blocking(move || {
        let accepted = apply_check(&rt2, &id, &check, accept.as_deref())?;
        Ok::<_, CommandError>((accepted, view_of(&rt2, &id)?))
    })
    .await
    .map_err(CommandError::join)??;
    if !accepted {
        return Err(CommandError::refused(
            "identityFingerprintMismatch",
            "the CLI is now signed in to yet another account; review it before accepting",
        ));
    }
    Ok(view)
}

/// "Check sign-in": `claude auth status` with the profile's environment. A login to
/// another account than the pin shows `identityChanged` with its `pendingIdentity`
/// fingerprint, and the profile cannot start sessions. To accept that account, pass its
/// fingerprint as `accept_fingerprint`: the pin is replaced only when this check sees the
/// same account again (`identityFingerprintMismatch` otherwise; the view is updated).
#[tauri::command]
#[specta::specta]
pub async fn profile_check_sign_in(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    accept_fingerprint: Option<String>,
) -> Result<ProfileView, CommandError> {
    check_sign_in(&rt, &profile_id, accept_fingerprint).await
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

fn default_view(found: &monolith_adapter_claude::signin::DefaultLogin, adopted: bool) -> DefaultLoginView {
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
/// spawns with CLAUDE_CONFIG_DIR removed; Monolith never edits its settings files.
#[tauri::command]
#[specta::specta]
pub async fn profile_adopt_default(
    rt: State<'_, Arc<Runtime>>,
    label: String,
    color: String,
) -> Result<ProfileView, CommandError> {
    let id = ProfileId::new(ProfileId::DEFAULT);
    let _op = rt.profile_ops.begin(&id, ProfileOp::Check)?;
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
        monolith_adapter_claude::signin::check_color(&color)?;
        let mut p = get_profile(&rt, &profile_id)?;
        p.label = label;
        p.color = color;
        rt.db()?.upsert_profile(&p)?;
        view_of(&rt, &profile_id)
    })
    .await
    .map_err(CommandError::join)?
}

/// Turns one of the profile's feature switches on or off (the user's click in Settings ›
/// Accounts). "Show Claude's checklist" applies from each chat's next start; running chats
/// keep what they started with. Refused with `profileRemoved` for a removed profile.
#[tauri::command]
#[specta::specta]
pub async fn profile_set_feature(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    feature: ProfileFeature,
    on: bool,
) -> Result<ProfileView, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        set_feature(&rt, &profile_id, feature, on)?;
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
    logout_profile(&rt, profile_id).await
}

async fn logout_profile(rt: &Arc<Runtime>, profile_id: ProfileId) -> Result<ProfileView, CommandError> {
    let profile = get_profile(rt, &profile_id)?;
    if profile.id.is_default() {
        return Err(CommandError::refused(
            "defaultLogin",
            "the existing login is shared with your terminal and editor; log out there with `claude auth logout`",
        ));
    }
    let _op = rt.profile_ops.begin(&profile_id, ProfileOp::Logout)?;
    busy_check(rt, &profile_id)?;
    let out = rt.adapter.logout(&profile).await?;
    let rt2 = Arc::clone(rt);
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
    // A logout also deletes the account's MCP sign-ins (amendments 5.4): not while one runs.
    if rt.terminals.mcp_sign_in_of(id).is_some() {
        return Err(CommandError::refused("mcpSignInRunning", "finish or cancel the MCP server's sign-in first"));
    }
    Ok(())
}

/// Removes a profile (brief §5.4): logout first, then Monolith's folders for it. The
/// history stays readable when the profile has sessions; the default login is only
/// forgotten (never logged out, its folder never deleted).
#[tauri::command]
#[specta::specta]
pub async fn profile_remove(rt: State<'_, Arc<Runtime>>, profile_id: ProfileId) -> Result<(), CommandError> {
    remove_profile(&rt, profile_id).await
}

async fn remove_profile(rt: &Arc<Runtime>, profile_id: ProfileId) -> Result<(), CommandError> {
    let op = rt.profile_ops.begin(&profile_id, ProfileOp::Remove)?;
    let profile = get_profile(rt, &profile_id)?;
    busy_check(rt, &profile_id)?;
    if !profile.id.is_default() {
        let out = rt.adapter.logout(&profile).await?;
        if !out.signed_out {
            return Err(CommandError::refused(
                "stillSignedIn",
                "the CLI still reports a login after `claude auth logout`; nothing was deleted",
            ));
        }
    }
    let rt2 = Arc::clone(rt);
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
            crate::attachments::remove_profile(&rt2.adapter.config().paths, &profile_id);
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
        drop(op);
        Ok(())
    })
    .await
    .map_err(CommandError::join)?
}

#[cfg(test)]
mod tests {
    use monolith_adapter_claude::identity::PinMismatch;
    use monolith_core::{AuthStatus, IdentityPin, PolicyFlags, ProviderId};

    use super::*;
    use crate::store::StoreHandle;
    use crate::terminals::LoginMode;
    use monolith_core::SessionId;

    fn runtime() -> (tempfile::TempDir, Arc<Runtime>) {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("home") };
        for d in paths.protected_dirs() {
            std::fs::create_dir_all(d).unwrap();
        }
        let rt = Runtime::for_tests(&paths, Arc::new(StoreHandle::sqlite_in_memory().unwrap()));
        (tmp, rt)
    }

    fn pin(org: &str, hash: &str) -> IdentityPin {
        IdentityPin {
            auth_method: "claude.ai".into(),
            config_directory: r"C:\p".into(),
            organization_id: Some(org.into()),
            email_hash: Some(hash.into()),
            pinned_at: Timestamp(1),
        }
    }

    fn profile(id: &str, pinned: Option<IdentityPin>) -> Profile {
        Profile {
            id: ProfileId::new(id),
            provider_id: ProviderId::new("claude"),
            label: "P".into(),
            color: "#abc".into(),
            home_dir: None,
            env_allowlist: vec![],
            identity_pin: pinned,
            policy_flags: PolicyFlags::default(),
            created_at: Timestamp(1),
        }
    }

    fn changed(to: IdentityPin) -> SignInCheck {
        SignInCheck {
            status: AuthStatus {
                logged_in: true,
                method: Some("claude.ai".into()),
                config_directory: None,
                expires_at: None,
                organization: to.organization_id.clone(),
            },
            verdict: SignInVerdict::Changed(PinMismatch::Account { reported: true }),
            pin: Some(to),
        }
    }

    fn signed_in(expires: Option<Timestamp>) -> SignInCheck {
        SignInCheck {
            status: AuthStatus {
                logged_in: true,
                method: Some("claude.ai".into()),
                config_directory: None,
                expires_at: expires,
                organization: Some("o1".into()),
            },
            verdict: SignInVerdict::SignedIn,
            pin: Some(pin("o1", "h1")),
        }
    }

    /// W3-11 (B2 CLN-13): each check re-reads `loginExpiresAt` (a re-login replaces it, a
    /// null clears it), and a chat's `credential_expires_at` updates it only while signed in.
    #[test]
    fn the_login_expiry_is_re_read_and_follows_results() {
        let (_tmp, rt) = runtime();
        let id = ProfileId::new("ab12cd34");
        rt.db().unwrap().upsert_profile(&profile("ab12cd34", None)).unwrap();
        assert!(!note_credential_expiry(&rt, &id, Timestamp(5)), "never signed in: nothing kept");
        assert_eq!(view_of(&rt, &id).unwrap().login_expires_at, None);

        apply_check(&rt, &id, &signed_in(Some(Timestamp(1_000))), None).unwrap();
        assert_eq!(view_of(&rt, &id).unwrap().login_expires_at, Some(Timestamp(1_000)));
        // A re-login: the new value replaces the old one.
        apply_check(&rt, &id, &signed_in(Some(Timestamp(9_000))), None).unwrap();
        assert_eq!(view_of(&rt, &id).unwrap().login_expires_at, Some(Timestamp(9_000)));
        // A chat's result says more: kept; the same value again changes nothing.
        assert!(note_credential_expiry(&rt, &id, Timestamp(8_000)));
        assert!(!note_credential_expiry(&rt, &id, Timestamp(8_000)));
        assert_eq!(view_of(&rt, &id).unwrap().login_expires_at, Some(Timestamp(8_000)));
        // A check without the field: unknown again.
        apply_check(&rt, &id, &signed_in(None), None).unwrap();
        assert_eq!(view_of(&rt, &id).unwrap().login_expires_at, None);

        // Signed out: a late result does not bring an expiry back.
        let mut out = signed_in(None);
        out.verdict = SignInVerdict::NotSignedIn;
        apply_check(&rt, &id, &out, None).unwrap();
        assert!(!note_credential_expiry(&rt, &id, Timestamp(7_000)));
        assert_eq!(view_of(&rt, &id).unwrap().login_expires_at, None);
    }

    /// Review finding 9: accepting a changed identity needs the fingerprint of the account
    /// the fresh check saw; a different account in between is not accepted.
    #[test]
    fn a_new_identity_is_accepted_only_with_its_fingerprint() {
        let (_tmp, rt) = runtime();
        let id = ProfileId::new("ab12cd34");
        rt.db().unwrap().upsert_profile(&profile("ab12cd34", Some(pin("o1", "h1")))).unwrap();
        let b = pin("o1", "h2");
        assert!(apply_check(&rt, &id, &changed(b.clone()), None).unwrap());
        let v = view_of(&rt, &id).unwrap();
        assert_eq!(v.sign_in, SignInState::IdentityChanged);
        let fp = v.pending_identity.clone().expect("a fingerprint");
        assert_eq!(fp, pin_fingerprint(&b));
        assert!(!fp.contains("h2") && !fp.contains("o1"));

        // Meanwhile the CLI was signed in to a third account: refused, pin kept.
        let c = pin("o1", "h3");
        assert!(!apply_check(&rt, &id, &changed(c.clone()), Some(&fp)).unwrap());
        let v = view_of(&rt, &id).unwrap();
        assert_eq!(v.profile.identity_pin.as_ref().and_then(|p| p.email_hash.as_deref()), Some("h1"));
        assert_eq!(v.pending_identity, Some(pin_fingerprint(&c)), "the view shows what is there now");

        // The fingerprint of what the check sees replaces the pin.
        assert!(apply_check(&rt, &id, &changed(c), v.pending_identity.as_deref()).unwrap());
        let v = view_of(&rt, &id).unwrap();
        assert_eq!(v.sign_in, SignInState::SignedIn);
        assert_eq!(v.profile.identity_pin.as_ref().and_then(|p| p.email_hash.as_deref()), Some("h3"));
        assert!(v.pending_identity.is_none());
    }

    /// Review finding 14: a check that finishes after the profile was removed does not
    /// store it again.
    #[test]
    fn a_late_check_never_resurrects_a_removed_profile() {
        let (_tmp, rt) = runtime();
        let id = ProfileId::new("ab12cd34");
        let check = changed(pin("o1", "h1"));
        assert_eq!(apply_check(&rt, &id, &check, None).unwrap_err().kind, crate::runtime::CommandErrorKind::NotFound);
        assert!(rt.db().unwrap().get_profile(&id).unwrap().is_none());
        rt.db().unwrap().upsert_profile(&profile("ab12cd34", None)).unwrap();
        save_state(&rt, &id, &ProfileState { removed_at: Some(Timestamp(5)), ..ProfileState::default() }).unwrap();
        assert_eq!(apply_check(&rt, &id, &check, None).unwrap_err().code.as_deref(), Some("profileRemoved"));
        assert!(rt.db().unwrap().get_profile(&id).unwrap().unwrap().identity_pin.is_none());
    }

    /// Review findings 14 and 15: the default login is never logged out (only forgotten),
    /// shows the re-login warning flag, and a removal waits for running operations.
    #[test]
    fn the_default_login_is_forgotten_never_logged_out() {
        let (_tmp, rt) = runtime();
        let default = ProfileId::new(ProfileId::DEFAULT);
        let mut p = profile(ProfileId::DEFAULT, Some(pin("o1", "h1")));
        p.label = "Existing login".into();
        rt.db().unwrap().upsert_profile(&p).unwrap();
        std::fs::create_dir_all(rt.adapter.config().paths.profile_tmp_dir(&default)).unwrap();
        let v = view_of(&rt, &default).unwrap();
        assert!(v.is_default && v.relogin_replaces_system_login);
        let other = profile("ab12cd34", None);
        rt.db().unwrap().upsert_profile(&other).unwrap();
        assert!(!view_of(&rt, &other.id).unwrap().relogin_replaces_system_login);

        tauri::async_runtime::block_on(async {
            let err = logout_profile(&rt, default.clone()).await.unwrap_err();
            assert_eq!(err.code.as_deref(), Some("defaultLogin"));
            // A running check blocks the removal.
            let check = rt.profile_ops.begin(&default, ProfileOp::Check).unwrap();
            let err = remove_profile(&rt, default.clone()).await.unwrap_err();
            assert_eq!(err.code.as_deref(), Some("profileOperationRunning"));
            drop(check);
            // Forgetting runs no CLI (there is none here) and deletes only profiles\default.
            remove_profile(&rt, default.clone()).await.unwrap();
        });
        assert!(rt.db().unwrap().get_profile(&default).unwrap().is_none());
        assert!(!rt.adapter.config().paths.profile_root(&default).exists());
    }

    /// W3-02b (the open follow-up of W3-02a): an account's sign-ins never overlap. The
    /// account sign-in is refused while an MCP server's sign-in of the same account runs,
    /// also when no chat of it runs; another account's MCP sign-in does not block it, and an
    /// ended one does not either. Logout and removal wait for it too.
    #[test]
    fn the_account_sign_in_waits_for_a_running_mcp_sign_in() {
        let (_tmp, rt) = runtime();
        let a = ProfileId::new("ab12cd34");
        let b = ProfileId::new("cd34ef56");
        assert!(sign_in_may_start(&rt, &a).is_ok());
        let mcp = rt.terminals.add_mcp_sign_in(&SessionId::new("s1"), &a, "docs", LoginMode::Browser);
        assert_eq!(rt.adapter.locks().running(&a), 0, "the chat stopped; only the MCP sign-in runs");
        let err = sign_in_may_start(&rt, &a).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("mcpSignInRunning"));
        assert_eq!(err.kind, crate::runtime::CommandErrorKind::Refused);
        assert_eq!(busy_check(&rt, &a).unwrap_err().code.as_deref(), Some("mcpSignInRunning"));
        assert!(sign_in_may_start(&rt, &b).is_ok(), "another account's MCP sign-in does not block");
        // It ended: the account sign-in may start.
        mcp.mark_ended(Some(0));
        assert!(sign_in_may_start(&rt, &a).is_ok());
        rt.terminals.remove(&mcp.id);
        // Its own sign-in still blocks a second one.
        let login = rt.terminals.add_login(&a, LoginMode::Browser);
        assert_eq!(sign_in_may_start(&rt, &a).unwrap_err().code.as_deref(), Some("signInRunning"));
        rt.terminals.remove(&login.id);
        assert!(sign_in_may_start(&rt, &a).is_ok());
    }

    /// W3-01c, D7 (3): "Show Claude's checklist" is off by default, kept per profile, handed
    /// to the adapter for the next launches, read back at start, and refused for a removed
    /// profile.
    #[test]
    fn the_checklist_switch_is_per_profile_and_off_by_default() {
        let (_tmp, rt) = runtime();
        let a = profile("ab12cd34", Some(pin("o1", "h1")));
        let b = profile("cd34ef56", Some(pin("o2", "h2")));
        rt.db().unwrap().upsert_profile(&a).unwrap();
        rt.db().unwrap().upsert_profile(&b).unwrap();
        assert!(!view_of(&rt, &a.id).unwrap().features.checklist);
        assert!(!rt.adapter.checklist(&a.id));

        set_feature(&rt, &a.id, ProfileFeature::Checklist, true).unwrap();
        assert!(view_of(&rt, &a.id).unwrap().features.checklist);
        assert!(rt.adapter.checklist(&a.id));
        assert!(!rt.adapter.checklist(&b.id), "the other account keeps its own switch");
        assert_eq!(serde_json::to_value(ProfileFeature::Checklist).unwrap(), "checklist");

        // A new start reads the stored switches.
        let fresh = Runtime::for_tests(&rt.adapter.config().paths, Arc::clone(&rt.store));
        assert!(!fresh.adapter.checklist(&a.id));
        seed_features(&fresh.store, &fresh.adapter);
        assert!(fresh.adapter.checklist(&a.id) && !fresh.adapter.checklist(&b.id));

        set_feature(&rt, &a.id, ProfileFeature::Checklist, false).unwrap();
        assert!(!rt.adapter.checklist(&a.id));
        assert!(!load_features(&rt.store, &a.id).checklist);

        let err = set_feature(&rt, &ProfileId::new("ffff0000"), ProfileFeature::Checklist, true).unwrap_err();
        assert_eq!(err.kind, crate::runtime::CommandErrorKind::NotFound);
        let mut st = load_state(&rt, &b.id);
        st.removed_at = Some(Timestamp(2));
        save_state(&rt, &b.id, &st).unwrap();
        let err = set_feature(&rt, &b.id, ProfileFeature::Checklist, true).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("profileRemoved"));
        assert!(!rt.adapter.checklist(&b.id));
    }
}
