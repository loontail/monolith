//! AI accounts and their sign-in (linking a new one: link.rs).
//!
//! - Sign in: a login terminal runs the CLI's own sign-in with the account's environment;
//!   the user completes every screen there. When it ends (or on "Check sign-in"),
//!   `claude auth status` decides: claude.ai in the account's folder records the identity
//!   pin (method, organization, salted e-mail hash; never the e-mail), the plan's word and the
//!   expiry. The e-mail and the organization's name it reports are shown on the account's page
//!   from memory only (`facts`): a check or a launch that saw the account's own sign-in keeps
//!   them until the next one, a sign-out or another account forgets them.
//! - Sign out and remove: on the user's click. With `stopChats` the account's chats end on that
//!   click, under the operation's guard and only once nothing else refuses it (no chat is stopped
//!   for a sign-out that cannot happen). Removing an account signs it out, then deletes the
//!   folders Monolith created and
//!   what is kept of it. An account with chats keeps its store row (read-only history)
//!   and is marked removed; one without is deleted. Nothing makes the profile `default` (the
//!   login of the user's own terminal) any more; the guards stay: it is never signed out, and
//!   its folder is never deleted.
//!
//! The sign-in state lives next to the profile in the settings table (`profile.state.<id>`); the
//! store has no column for it yet.
//!
//! Login expiry: `loginExpiresAt` of each `auth status` check replaces
//! the stored value (null clears it), so a re-login re-reads it; a chat's result that
//! carries `credential_expires_at` updates it too ([`note_credential_expiry`]). Only these
//! output fields are read, never a credential file (hard constraint 2). The UI shows the range from the
//! value minus 3 days to the value, and warns from 10 days before it.

use std::fmt;
use std::sync::Arc;

use monolith_adapter_claude::identity::{pin_fingerprint, same_account};
use monolith_adapter_claude::session::now;
use monolith_adapter_claude::signin::{SignInCheck, SignInVerdict};
use monolith_adapter_claude::structured::{UserAction, stop_all};
use monolith_core::{AccountPlan, Profile, ProfileId, SessionHandle as _, Timestamp};
use monolith_store::SessionFilter;
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::Channel;

use crate::link::{self, Channels, LinkEnd};
use crate::ops::{OpGuard, ProfileOp};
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
#[serde(rename_all = "camelCase", default)]
pub(crate) struct ProfileState {
    pub(crate) sign_in: Option<SignInState>,
    pub(crate) message: Option<String>,
    /// The mismatch is the method: an API key, not a subscription.
    pub(crate) wrong_kind: bool,
    pub(crate) login_expires_at: Option<Timestamp>,
    pub(crate) checked_at: Option<Timestamp>,
    pub(crate) removed_at: Option<Timestamp>,
    /// The fingerprint of the account a check saw instead of the pinned one.
    pub(crate) pending_identity: Option<String>,
}

pub(crate) fn state_key(id: &ProfileId) -> String {
    format!("profile.state.{id}")
}

/// One profile as the UI shows it.
#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProfileView {
    pub profile: Profile,
    pub sign_in: SignInState,
    /// Why the sign-in is not usable, or what changed.
    pub message: Option<String>,
    /// With `signIn: mismatch`: signed in with an API key, not a subscription.
    pub wrong_kind: bool,
    /// The latest known end of the login: a check's `loginExpiresAt` or a chat's
    /// `credential_expires_at`, kept while later checks name none (the login can end up to ~3
    /// days earlier).
    pub login_expires_at: Option<Timestamp>,
    pub checked_at: Option<Timestamp>,
    /// Other profiles signed in to the same account (shown as a warning).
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
    /// The plan the CLI last named (accounts.rs).
    pub plan: Option<AccountPlan>,
    /// The sign the account shows on its colour (`monolith_core::mark::GLYPHS`; `initial`: its
    /// letters, or its emoji).
    pub glyph: String,
    /// The emoji it shows instead (`monolith_core::mark::check_emoji`).
    pub emoji: Option<String>,
    /// One or two letters of its own; none: the first of its name.
    pub letters: Option<String>,
    /// An organization's account: the accounts its chats may continue in (the user's switches);
    /// empty for any other account, whose chats continue anywhere.
    pub continue_to: Vec<ProfileId>,
    /// The account's e-mail as the CLI named it in this run (a chat's `initialize`, or
    /// `auth status`), while it is signed in; never stored. None while no output named it.
    pub email: Option<String>,
    /// Its organization's name, likewise.
    pub organization: Option<String>,
}

// Its `Debug` leaves out the e-mail and the organization: a log never has them.
impl fmt::Debug for ProfileView {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redacted = |text: &Option<String>| text.as_ref().map(|_| "[redacted]");
        f.debug_struct("ProfileView")
            .field("profile", &self.profile)
            .field("sign_in", &self.sign_in)
            .field("message", &self.message)
            .field("wrong_kind", &self.wrong_kind)
            .field("login_expires_at", &self.login_expires_at)
            .field("checked_at", &self.checked_at)
            .field("same_account_as", &self.same_account_as)
            .field("removed", &self.removed)
            .field("running_sessions", &self.running_sessions)
            .field("login_terminal", &self.login_terminal)
            .field("pending_identity", &self.pending_identity)
            .field("plan", &self.plan)
            .field("glyph", &self.glyph)
            .field("emoji", &self.emoji)
            .field("letters", &self.letters)
            .field("continue_to", &self.continue_to)
            .field("email", &redacted(&self.email))
            .field("organization", &redacted(&self.organization))
            .finish()
    }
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
    let meta = crate::accounts::load_meta(rt, &profile.id);
    let sign = meta.sign();
    let sign_in = st.sign_in.unwrap_or(if profile.identity_pin.is_some() {
        SignInState::SignedIn
    } else {
        SignInState::NeedsSignIn
    });
    let facts = (sign_in == SignInState::SignedIn && st.removed_at.is_none())
        .then(|| rt.adapter.account_facts().get(&profile.id))
        .flatten()
        .unwrap_or_default();
    ProfileView {
        sign_in,
        message: st.message,
        wrong_kind: sign_in == SignInState::Mismatch && st.wrong_kind,
        login_expires_at: st.login_expires_at,
        checked_at: st.checked_at,
        same_account_as,
        removed: st.removed_at.is_some(),
        running_sessions: u32::try_from(rt.adapter.locks().running(&profile.id)).unwrap_or(u32::MAX),
        login_terminal: rt.terminals.login_of(&profile.id).map(|t| t.id.clone()),
        pending_identity: if sign_in == SignInState::IdentityChanged { st.pending_identity.clone() } else { None },
        glyph: sign.glyph_name().to_string(),
        emoji: sign.emoji,
        letters: sign.letters,
        plan: meta.plan,
        continue_to: crate::sessions::continue_in::continue_to(rt, &profile.id),
        email: facts.email,
        organization: facts.organization,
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
    stored_state(&rt.store, id).removed_at.is_some()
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
    // `loginExpiresAt` is null whenever the CLI knows no end of the login: a check without it
    // says nothing new, and the date it or a chat's result gave before stays.
    if check.status.expires_at.is_some() {
        st.login_expires_at = check.status.expires_at;
    }
    st.message = check.verdict.message();
    st.wrong_kind = check.verdict.wrong_method();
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
    if st.sign_in != Some(SignInState::SignedIn) {
        // Not the account's own sign-in any more: no end of it is known.
        st.login_expires_at = None;
    }
    db.upsert_profile(&profile)?;
    save_state(rt, &profile.id, &st)?;
    // What it said of the account is shown only where that is the account's own sign-in.
    if st.sign_in == Some(SignInState::SignedIn) {
        rt.adapter.account_facts().record(&profile.id, check.facts.clone());
    } else {
        rt.adapter.account_facts().forget(&profile.id);
    }
    if st.sign_in == Some(SignInState::SignedIn)
        && let Some(plan) = &check.status.plan
    {
        crate::accounts::note_plan(rt, &profile.id, plan, now());
    }
    tracing::info!(profile = %profile.id, verdict = check.verdict.code(), "sign-in checked");
    rt.account_events.account(&profile.id);
    Ok(accepted)
}

/// A chat's result reported the login's latest expected end (`credential_expires_at`):
/// the stored expiry follows it while the profile is signed in. Nothing else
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
            rt.account_events.account(id);
            true
        }
        Err(e) => {
            tracing::warn!(profile = %id, error = %e.message, "cannot keep the login expiry");
            false
        }
    }
}

/// Every account with its sign-in state (removed ones included, marked). The first read of a run
/// also looks at the links an earlier one did not end (link.rs).
#[tauri::command]
#[specta::specta]
pub async fn profiles_list(rt: State<'_, Arc<Runtime>>) -> Result<Vec<ProfileView>, CommandError> {
    let rt = Arc::clone(&rt);
    tauri::async_runtime::spawn_blocking(move || {
        link::sweep(&rt);
        let all = rt.db()?.list_profiles()?;
        Ok(all.iter().cloned().map(|p| view(&rt, p, &all)).collect())
    })
    .await
    .map_err(CommandError::join)?
}

/// Starts the CLI's own sign-in for `profile_id` on the user's click,
/// with the account's environment in a Monolith-owned
/// folder; no bridge, no plugin. Returns the sign-in's terminal id (`terminal_close`
/// cancels it, `terminal_attach` re-attaches after a UI reload). With `stopChats` the account's
/// running chats end first, once nothing else refuses the sign-in; without it they refuse it
/// (`sessionsRunning`).
///
/// - `mode: browser` (the default flow): `claude auth login` without a console; the CLI
///   opens the browser. `onEvents` gets `started`, then `exited`; `onOutput` stays silent
///   (the output is dropped, never parsed).
/// - `mode: console` (the fallback when the CLI needs an interactive console): the
///   embedded sign-in terminal of `cols` x `rows`, as before (plain `claude` for a first
///   sign-in, `claude auth login` for a re-login).
///
/// After the process ends, "Check sign-in" runs and its result arrives as
/// `TerminalEvent::SignIn`, or as `linkEnded` with the reason it could not run. Nothing of the
/// sign-in is recorded or parsed.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn profile_login_start(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    mode: LoginMode,
    stop_chats: bool,
    cols: u16,
    rows: u16,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<TerminalEvent>,
) -> Result<String, CommandError> {
    let rt = Arc::clone(&rt);
    rt.check_cdp()?;
    let (profile, op) = begin_sign_in(&rt, &profile_id)?;
    if stop_chats {
        let by = UserAction::clicked("profile_login_start");
        stop_for_account(&rt, &by, &profile_id).await?;
    }
    chats_running(&rt, &profile_id)?;
    let channels = Channels { output: on_output, events: on_events };
    sign_in_under(&rt, op, profile, mode, (cols, rows), channels, After::Check).await
}

/// The sign-in's guard, once nothing but running chats would refuse it.
fn begin_sign_in(rt: &Runtime, id: &ProfileId) -> Result<(Profile, OpGuard), CommandError> {
    let profile = get_profile(rt, id)?;
    if is_removed(rt, id) {
        return Err(CommandError::refused("profileRemoved", "the profile was removed"));
    }
    let op = rt.profile_ops.begin(id, ProfileOp::SignIn)?;
    sign_ins_running(rt, id)?;
    Ok((profile, op))
}

/// Ends every running chat of an account, on the user's "yes" in a dialog that named them. The
/// caller holds the operation's guard (no chat of the account starts meanwhile) and has checked
/// everything else that would refuse the operation.
async fn stop_for_account(rt: &Runtime, by: &UserAction, id: &ProfileId) -> Result<(), CommandError> {
    let chats: Vec<_> = rt
        .sessions
        .all()
        .into_iter()
        .map(|s| Arc::clone(&s.chat))
        .filter(|c| c.profile_id() == id && c.is_running())
        .collect();
    stop_all(&chats, by, rt.adapter.config().session.close_wait()).await;
    if chats.iter().any(|c| c.is_running()) {
        return Err(CommandError::refused("sessionsRunning", "a chat of this account did not stop"));
    }
    Ok(())
}

/// What happens once a sign-in's process ended.
#[derive(Clone, Debug)]
pub(crate) enum After {
    /// "Check sign-in" of an account.
    Check,
    /// A link's check (link.rs).
    Link { id: String, attempt: u64 },
}

/// Runs the CLI's sign-in for a profile, stored or not; its terminal. The sign-in operation is
/// held until the check after the process is applied (ops.rs).
pub(crate) async fn run_sign_in(
    rt: &Arc<Runtime>,
    profile: Profile,
    mode: LoginMode,
    size: (u16, u16),
    channels: Channels,
    after: After,
) -> Result<String, CommandError> {
    let op = rt.profile_ops.begin(&profile.id, ProfileOp::SignIn)?;
    sign_in_under(rt, op, profile, mode, size, channels, after).await
}

/// The sign-in, under the sign-in operation the caller took.
async fn sign_in_under(
    rt: &Arc<Runtime>,
    op: OpGuard,
    profile: Profile,
    mode: LoginMode,
    (cols, rows): (u16, u16),
    channels: Channels,
    after: After,
) -> Result<String, CommandError> {
    let end = End { op: Arc::new(std::sync::Mutex::new(Some(op))), after };
    match mode {
        LoginMode::Browser => login_browser(Arc::clone(rt), profile, end, channels).await,
        LoginMode::Console => login_console(Arc::clone(rt), profile, end, cols, rows, channels).await,
    }
}

/// The end of a sign-in: the operation that ends with it, and what comes after.
#[derive(Clone)]
struct End {
    op: HeldOp,
    after: After,
}

type HeldOp = Arc<std::sync::Mutex<Option<OpGuard>>>;

/// An account's sign-ins never overlap, and a sign-out or a
/// removal waits for them: not while another sign-in of the account runs, whether its own
/// (`signInRunning`) or an MCP server's `claude mcp login` (`mcpSignInRunning`; that one runs
/// after its chat stopped too, so the running-chats check alone misses it; a logout would also
/// delete its MCP sign-ins). `session_mcp_sign_in` checks the other direction.
fn sign_ins_running(rt: &Runtime, id: &ProfileId) -> Result<(), CommandError> {
    if rt.terminals.login_of(id).is_some() {
        return Err(CommandError::refused("signInRunning", "a sign-in is already running for this account"));
    }
    if rt.terminals.mcp_sign_in_of(id).is_some() {
        return Err(CommandError::refused(
            "mcpSignInRunning",
            "an MCP server's sign-in of this account is running; finish or cancel it first",
        ));
    }
    Ok(())
}

/// The account's chats that still run refuse its sign-in, sign-out and removal
/// (`sessionsRunning`).
fn chats_running(rt: &Runtime, id: &ProfileId) -> Result<(), CommandError> {
    if rt.adapter.locks().running(id) > 0 {
        return Err(CommandError::refused("sessionsRunning", "stop this account's chats first"));
    }
    Ok(())
}

/// After a sign-in process ended: the generated folder goes, the check runs and its result, or
/// why there is none, is sent; the terminal entry goes, then the sign-in operation ends.
async fn after_sign_in(rt: Arc<Runtime>, t: Arc<crate::terminals::Terminal>, profile: ProfileId, end: End) {
    let adapter = Arc::clone(&rt.adapter);
    let id = profile.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || adapter.remove_login_runtime(&id)).await;
    match &end.after {
        After::Check => match check_sign_in(&rt, &profile, None).await {
            Ok(v) => t.send_event(TerminalEvent::SignIn { profile: Box::new(v) }),
            Err(e) => {
                tracing::warn!(error = %e, "sign-in check after the sign-in failed");
                t.send_event(TerminalEvent::LinkEnded { code: LinkEnd::Failed, message: Some(e.message) });
            }
        },
        After::Link { id, attempt } => link::signed_in(&rt, &t, id, *attempt).await,
    }
    rt.terminals.remove(&t.id);
    // The sign-in operation ends only now: a removal waits for the check.
    drop(end.op.lock().unwrap_or_else(std::sync::PoisonError::into_inner).take());
    if let After::Link { id, attempt } = &end.after {
        rt.links.over(id, *attempt);
    }
}

async fn login_browser(
    rt: Arc<Runtime>,
    profile: Profile,
    end: End,
    channels: Channels,
) -> Result<String, CommandError> {
    let profile_id = profile.id.clone();
    let terminal = rt.terminals.add_login(&profile_id, LoginMode::Browser);
    terminal.attach(channels.output, Some(channels.events));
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
        after_sign_in(rt2, t, profile_id, end).await;
    });
    Ok(terminal.id.clone())
}

async fn login_console(
    rt: Arc<Runtime>,
    profile: Profile,
    end: End,
    cols: u16,
    rows: u16,
    channels: Channels,
) -> Result<String, CommandError> {
    let profile_id = profile.id.clone();
    let relogin = profile.identity_pin.is_some();
    let adapter = Arc::clone(&rt.adapter);
    let p = profile.clone();
    let spec = tauri::async_runtime::spawn_blocking(move || adapter.login_command(&p, relogin))
        .await
        .map_err(CommandError::join)??;

    let terminal = rt.terminals.add_login(&profile_id, LoginMode::Console);
    terminal.attach(channels.output, Some(channels.events));
    let sink_terminal = Arc::clone(&terminal);
    let sink_rt = Arc::clone(&rt);
    let sink_profile = profile_id.clone();
    let sink_end = end.clone();
    let make_sink = move || -> monolith_pty::EventSink {
        let t = Arc::clone(&sink_terminal);
        let rt = Arc::clone(&sink_rt);
        let profile = sink_profile.clone();
        let end = sink_end.clone();
        // The sign-in terminal's output is not parsed (no title, bell or status events):
        // the bytes go to the view only (hard constraint 2).
        Box::new(move |event| match event {
            monolith_pty::PtyEvent::Output(bytes) => t.push_output(&bytes),
            monolith_pty::PtyEvent::Exited(code) => {
                t.mark_ended(code);
                t.send_event(TerminalEvent::Exited { exit_code: code });
                let (t, rt, profile, end) = (Arc::clone(&t), Arc::clone(&rt), profile.clone(), end.clone());
                tauri::async_runtime::spawn(after_sign_in(rt, t, profile, end));
            }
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

/// Signs the account out with `claude auth logout` (the user's click). The CLI also removes its
/// MCP logins and plugin secrets; the UI says so first. With `stopChats` the account's chats end
/// first, once nothing else refuses the sign-out; without it they refuse it (`sessionsRunning`).
/// `stillSignedIn`: the CLI still reports a sign-in afterwards.
#[tauri::command]
#[specta::specta]
pub async fn profile_logout(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    stop_chats: bool,
) -> Result<ProfileView, CommandError> {
    let (profile, op) = begin_logout(&rt, &profile_id)?;
    if stop_chats {
        let by = UserAction::clicked("profile_logout");
        stop_for_account(&rt, &by, &profile_id).await?;
    }
    logout_profile(&rt, profile, op).await
}

/// The sign-out's guard, once nothing but running chats would refuse it.
fn begin_logout(rt: &Runtime, id: &ProfileId) -> Result<(Profile, OpGuard), CommandError> {
    let profile = get_profile(rt, id)?;
    if profile.id.is_default() {
        return Err(CommandError::refused(
            "sharedLogin",
            "the existing login is shared with your terminal and editor; log out there with `claude auth logout`",
        ));
    }
    let op = rt.profile_ops.begin(id, ProfileOp::Logout)?;
    sign_ins_running(rt, id)?;
    Ok((profile, op))
}

async fn logout_profile(rt: &Arc<Runtime>, profile: Profile, _op: OpGuard) -> Result<ProfileView, CommandError> {
    let profile_id = profile.id.clone();
    chats_running(rt, &profile_id)?;
    let out = rt.adapter.logout(&profile).await?;
    let rt2 = Arc::clone(rt);
    tauri::async_runtime::spawn_blocking(move || {
        let mut st = load_state(&rt2, &profile_id);
        st.checked_at = Some(now());
        if out.signed_out {
            st.sign_in = Some(SignInState::SignedOut);
            st.message = None;
            st.login_expires_at = None;
            rt2.adapter.account_facts().forget(&profile_id);
        }
        save_state(&rt2, &profile_id, &st)?;
        rt2.account_events.account(&profile_id);
        if !out.signed_out {
            return Err(still_signed_in());
        }
        view_of(&rt2, &profile_id)
    })
    .await
    .map_err(CommandError::join)?
}

fn still_signed_in() -> CommandError {
    CommandError::refused("stillSignedIn", "Claude Code still reports a sign-in after signing out")
}

/// Removes an account: signed out first, then Monolith's folders for it and what is
/// kept of it. The history stays readable when it has chats; the login of the user's own terminal
/// is only forgotten (never signed out, its folder never deleted). `stopChats` as for a sign-out.
#[tauri::command]
#[specta::specta]
pub async fn profile_remove(
    rt: State<'_, Arc<Runtime>>,
    profile_id: ProfileId,
    stop_chats: bool,
) -> Result<(), CommandError> {
    let by = UserAction::clicked("profile_remove");
    let (profile, op) = begin_remove(&rt, &profile_id)?;
    if stop_chats {
        stop_for_account(&rt, &by, &profile_id).await?;
    }
    remove_profile(&rt, by, profile, op).await
}

/// The removal's guard, once nothing but running chats would refuse it.
fn begin_remove(rt: &Runtime, id: &ProfileId) -> Result<(Profile, OpGuard), CommandError> {
    let op = rt.profile_ops.begin(id, ProfileOp::Remove)?;
    let profile = get_profile(rt, id)?;
    sign_ins_running(rt, id)?;
    Ok((profile, op))
}

async fn remove_profile(rt: &Arc<Runtime>, by: UserAction, profile: Profile, op: OpGuard) -> Result<(), CommandError> {
    let profile_id = profile.id.clone();
    chats_running(rt, &profile_id)?;
    if profile.id.is_default() {
        // Its folder stays the user's own: the hooks Monolith keeps out of its file go back first.
        let (rt, profile) = (Arc::clone(rt), profile.clone());
        tauri::async_runtime::spawn_blocking(move || crate::tools::put_back_account(&rt, &by, &profile))
            .await
            .map_err(CommandError::join)??;
    } else {
        let out = rt.adapter.logout(&profile).await?;
        if !out.signed_out {
            return Err(still_signed_in());
        }
    }
    let rt2 = Arc::clone(rt);
    tauri::async_runtime::spawn_blocking(move || {
        rt2.adapter.remove_profile_files(&profile)?;
        let db = rt2.db()?;
        // What was kept of its own file is gone with the file (or went back into it above).
        for kept in db.account_parked_hooks(&profile_id)? {
            db.unpark_hook(&kept.id)?;
        }
        let sessions = db.list_sessions(&SessionFilter {
            profile_id: Some(profile_id.clone()),
            include_archived: true,
            ..SessionFilter::default()
        })?;
        crate::accounts::forget_account(&rt2, &profile_id, !sessions.is_empty())?;
        rt2.adapter.account_facts().forget(&profile_id);
        if sessions.is_empty() {
            db.delete_profile(&profile_id)?;
            crate::attachments::remove_profile(&rt2.adapter.config().paths, &profile_id);
            rt2.store.setting_delete(&state_key(&profile_id))?;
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
        rt2.account_events.account(&profile_id);
        Ok(())
    })
    .await
    .map_err(CommandError::join)?
}

#[cfg(test)]
mod tests {
    use monolith_adapter_claude::facts::AccountFacts;
    use monolith_adapter_claude::identity::PinMismatch;
    use monolith_core::{AuthStatus, IdentityPin, ProviderId};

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
            identity_pin: pinned,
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
                plan: None,
            },
            verdict: SignInVerdict::Changed(PinMismatch::Account { reported: true }),
            pin: Some(to),
            facts: AccountFacts { email: Some("other@example.invalid".into()), organization: None },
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
                plan: Some("max".into()),
            },
            verdict: SignInVerdict::SignedIn,
            pin: Some(pin("o1", "h1")),
            facts: AccountFacts { email: Some("a@example.invalid".into()), organization: Some("Example".into()) },
        }
    }

    /// Each check re-reads `loginExpiresAt` (a re-login replaces it; a null, which the CLI prints
    /// whenever it knows no end, keeps the date known before), and a chat's
    /// `credential_expires_at` updates it only while signed in.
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
        // A check without the field (opening the account's page runs one): the date stays.
        apply_check(&rt, &id, &signed_in(None), None).unwrap();
        assert_eq!(view_of(&rt, &id).unwrap().login_expires_at, Some(Timestamp(8_000)));
        assert!(view_of(&rt, &id).unwrap().checked_at.is_some());

        // Signed out: the date is gone, and a late result does not bring it back.
        let mut out = signed_in(Some(Timestamp(9_500)));
        out.verdict = SignInVerdict::NotSignedIn;
        apply_check(&rt, &id, &out, None).unwrap();
        assert!(!note_credential_expiry(&rt, &id, Timestamp(7_000)));
        assert_eq!(view_of(&rt, &id).unwrap().login_expires_at, None);
        // Signed in again without a date: none from before the sign-out comes back.
        apply_check(&rt, &id, &signed_in(None), None).unwrap();
        assert_eq!(view_of(&rt, &id).unwrap().login_expires_at, None);
    }

    /// The e-mail and the organization a check saw are shown while the account is signed in as
    /// itself, from memory: never stored, gone once another account or none answers.
    #[test]
    fn the_account_facts_are_shown_only_for_its_own_sign_in() {
        let (_tmp, rt) = runtime();
        let id = ProfileId::new("ab12cd34");
        rt.db().unwrap().upsert_profile(&profile("ab12cd34", Some(pin("o1", "h1")))).unwrap();
        let facts = |rt: &Runtime| {
            let v = view_of(rt, &id).unwrap();
            (v.email, v.organization)
        };
        assert_eq!(facts(&rt), (None, None), "nothing asked yet");
        apply_check(&rt, &id, &signed_in(None), None).unwrap();
        assert_eq!(facts(&rt), (Some("a@example.invalid".into()), Some("Example".into())));
        let stored = serde_json::to_string(&rt.store.setting_get(&state_key(&id)).unwrap()).unwrap();
        assert!(!stored.contains("example.invalid") && !stored.contains("Example"), "{stored}");

        // Another account answers: its e-mail is not this one's.
        apply_check(&rt, &id, &changed(pin("o1", "h2")), None).unwrap();
        assert_eq!(facts(&rt), (None, None));
        apply_check(&rt, &id, &signed_in(None), None).unwrap();
        let mut out = signed_in(None);
        out.verdict = SignInVerdict::NotSignedIn;
        apply_check(&rt, &id, &out, None).unwrap();
        assert_eq!(facts(&rt), (None, None), "signed out");
    }

    /// A view with an e-mail and an organization prints neither: a log never has them.
    #[test]
    fn a_view_prints_no_email_and_no_organization() {
        let (_tmp, rt) = runtime();
        let id = ProfileId::new("ab12cd34");
        rt.db().unwrap().upsert_profile(&profile("ab12cd34", Some(pin("o1", "h1")))).unwrap();
        apply_check(&rt, &id, &signed_in(None), None).unwrap();
        let v = view_of(&rt, &id).unwrap();
        assert_eq!(v.email.as_deref(), Some("a@example.invalid"));
        let printed = format!("{v:?} {v:#?}");
        assert!(!printed.contains("example.invalid") && !printed.contains("Example"), "{printed}");
        assert!(printed.contains("ab12cd34") && printed.contains("[redacted]"), "{printed}");
    }

    /// Accepting a changed identity needs the fingerprint of the account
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

    /// A check that finishes after the profile was removed does not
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

    /// The guards stay although nothing makes a `default` profile
    /// any more: it is never logged out (only forgotten), and a removal waits for running
    /// operations.
    #[test]
    fn the_default_login_is_forgotten_never_logged_out() {
        let (_tmp, rt) = runtime();
        let default = ProfileId::new(ProfileId::DEFAULT);
        let mut p = profile(ProfileId::DEFAULT, Some(pin("o1", "h1")));
        p.label = "Existing login".into();
        rt.db().unwrap().upsert_profile(&p).unwrap();
        std::fs::create_dir_all(rt.adapter.config().paths.profile_tmp_dir(&default)).unwrap();

        assert_eq!(begin_logout(&rt, &default).unwrap_err().code.as_deref(), Some("sharedLogin"));
        // A running check blocks the removal.
        let check = rt.profile_ops.begin(&default, ProfileOp::Check).unwrap();
        assert_eq!(begin_remove(&rt, &default).unwrap_err().code.as_deref(), Some("profileOperationRunning"));
        drop(check);
        // Forgetting runs no CLI (there is none here) and deletes only profiles\default.
        let (p, op) = begin_remove(&rt, &default).unwrap();
        tauri::async_runtime::block_on(remove_profile(&rt, UserAction::clicked("test"), p, op)).unwrap();
        assert!(rt.db().unwrap().get_profile(&default).unwrap().is_none());
        assert!(!rt.adapter.config().paths.profile_root(&default).exists());
    }

    /// An account's sign-ins never overlap. The
    /// account sign-in is refused while an MCP server's sign-in of the same account runs,
    /// also when no chat of it runs; another account's MCP sign-in does not block it, and an
    /// ended one does not either. Logout and removal wait for it too.
    #[test]
    fn the_account_sign_in_waits_for_a_running_mcp_sign_in() {
        let (_tmp, rt) = runtime();
        let a = ProfileId::new("ab12cd34");
        let b = ProfileId::new("cd34ef56");
        for id in [&a, &b] {
            rt.db().unwrap().upsert_profile(&profile(id.as_str(), None)).unwrap();
        }
        assert!(sign_ins_running(&rt, &a).is_ok());
        let mcp = rt.terminals.add_mcp_sign_in(&SessionId::new("s1"), &a, "docs", LoginMode::Browser);
        assert_eq!(rt.adapter.locks().running(&a), 0, "the chat stopped; only the MCP sign-in runs");
        let err = begin_sign_in(&rt, &a).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("mcpSignInRunning"));
        assert_eq!(err.kind, crate::runtime::CommandErrorKind::Refused);
        assert_eq!(code_of(begin_logout(&rt, &a)).as_deref(), Some("mcpSignInRunning"));
        assert_eq!(code_of(begin_remove(&rt, &a)).as_deref(), Some("mcpSignInRunning"));
        assert!(begin_sign_in(&rt, &b).is_ok(), "another account's MCP sign-in does not block");
        // It ended: the account sign-in may start.
        mcp.mark_ended(Some(0));
        assert!(sign_ins_running(&rt, &a).is_ok());
        rt.terminals.remove(&mcp.id);
        // Its own sign-in still blocks a second one.
        let login = rt.terminals.add_login(&a, LoginMode::Browser);
        assert_eq!(code_of(sign_ins_running(&rt, &a)).as_deref(), Some("signInRunning"));
        rt.terminals.remove(&login.id);
        assert!(sign_ins_running(&rt, &a).is_ok());
    }

    /// The user's "yes" ends the account's chats only for a sign-out, removal or sign-in
    /// that can then happen: whatever else refuses it is said first, with the chats still
    /// running. The guard is taken before they stop, so no chat of the account starts between
    /// the stop and the operation, and a chat that still runs then refuses it.
    #[test]
    fn running_chats_stop_only_for_what_can_happen_then() {
        let (_tmp, rt) = runtime();
        let work = ProfileId::new("ab12cd34");
        rt.db().unwrap().upsert_profile(&profile(work.as_str(), None)).unwrap();
        let chat = rt.adapter.locks().acquire(&work, &["c1".to_string()]).unwrap();
        type Begin = fn(&Runtime, &ProfileId) -> Result<(Profile, OpGuard), CommandError>;
        let all: [Begin; 3] = [begin_logout, begin_remove, begin_sign_in];

        // An MCP server's sign-in of the account: refused before any chat is touched.
        let mcp = rt.terminals.add_mcp_sign_in(&SessionId::new("s1"), &work, "docs", LoginMode::Browser);
        for begin in all {
            assert_eq!(code_of(begin(&rt, &work)).as_deref(), Some("mcpSignInRunning"));
        }
        rt.terminals.remove(&mcp.id);
        // A chat of the account that is being started, a library command or a limits probe.
        for op in [ProfileOp::Launch, ProfileOp::Library, ProfileOp::Check] {
            let held = rt.profile_ops.begin(&work, op).unwrap();
            for begin in [all[0], all[1]] {
                assert_eq!(code_of(begin(&rt, &work)).as_deref(), Some("profileOperationRunning"), "{op:?}");
            }
            drop(held);
        }
        assert_eq!(rt.adapter.locks().running(&work), 1, "nothing stopped the chat");

        // Nothing else refuses: the guard is held, and no chat of the account starts under it.
        let (p, op) = begin_logout(&rt, &work).unwrap();
        assert_eq!(code_of(rt.profile_ops.begin(&work, ProfileOp::Launch)).as_deref(), Some("profileOperationRunning"));
        // A chat that did not stop refuses the sign-out itself.
        let err = tauri::async_runtime::block_on(logout_profile(&rt, p, op)).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("sessionsRunning"));
        let (p, op) = begin_remove(&rt, &work).unwrap();
        let err = tauri::async_runtime::block_on(remove_profile(&rt, UserAction::clicked("test"), p, op)).unwrap_err();
        assert_eq!(err.code.as_deref(), Some("sessionsRunning"));
        let (_, sign_in) = begin_sign_in(&rt, &work).unwrap();
        assert_eq!(code_of(rt.profile_ops.begin(&work, ProfileOp::Launch)).as_deref(), Some("signInRunning"));
        assert_eq!(code_of(chats_running(&rt, &work)).as_deref(), Some("sessionsRunning"));
        drop((sign_in, chat));
        assert!(chats_running(&rt, &work).is_ok());
    }

    fn code_of<T>(r: Result<T, CommandError>) -> Option<String> {
        r.err().and_then(|e| e.code)
    }
}
