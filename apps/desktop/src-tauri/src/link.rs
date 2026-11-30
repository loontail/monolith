//! Linking an AI account.
//!
//! An account is stored only after the CLI reported a usable sign-in. Until then there is a
//! folder with a marker in it (`signin::LINK_MARKER`) and the link here, one at a time:
//!
//! - [`start`]: the name is checked, the colour the user chose (or the next one) given, the folder
//!   made, and the CLI's own sign-in runs for it, in the browser or in a console (profiles.rs runs
//!   it, as for an account). The sign the user chose waits with the link.
//! - The sign-in ends: `auth status` decides. Usable: the account is stored in one transaction, the
//!   marker goes, `linked` and `account-changed` tell the UI. Anything else, the check that failed
//!   included, is said with `linkEnded`, and nothing is stored.
//! - [`retry`]: the sign-in again, in the same folder. One that still runs is ended first.
//! - [`cancel`]: the marker says so first, then the sign-in ends, the folder is signed out where
//!   the CLI says it is signed in, and goes. Where that cannot be known, folder and marker stay for
//!   the next start (`linkCleanupLater`).
//! - [`sweep`], at the first read of the accounts after a start: what a run left behind is finished
//!   (the sign-in had worked and nobody cancelled it) or goes.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use monolith_adapter_claude::session::now;
use monolith_adapter_claude::signin::{LeftLink, SignInCheck, SignInVerdict};
use monolith_core::mark::Sign;
use monolith_core::{PolicyEffect, Profile};
use serde::Serialize;
use tauri::State;
use tauri::ipc::Channel;
use tokio::sync::watch;

use crate::accounts::{self, AccountLook, AccountMeta};
use crate::ops::ProfileOp;
use crate::profiles::{self, After, ProfileState, ProfileView, SignInState};
use crate::runtime::{CommandError, Runtime};
use crate::terminals::{LoginMode, Terminal, TerminalBytes, TerminalEvent};

/// Why a sign-in of a link ended without an account.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum LinkEnd {
    /// The CLI reports no sign-in.
    NotFinished,
    /// Signed in, but not with a subscription.
    WrongKind,
    /// Signed in with a method the organization's policy does not go with.
    Refused,
    /// The check could not run, or its result could not be stored; the message says why.
    Failed,
}

/// Where a link is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum LinkPhase {
    /// The CLI's sign-in runs in the browser.
    Browser,
    /// The CLI's sign-in runs in a console.
    Console,
    /// The sign-in ended and is being checked.
    Checking,
    /// The last sign-in ended without an account.
    Ended,
}

/// The link in progress, for a window that was loaded again.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PendingLinkView {
    pub link_id: String,
    pub label: String,
    pub phase: LinkPhase,
    /// The sign-in that runs (`terminal_attach`).
    pub terminal_id: Option<String>,
    pub end: Option<LinkEnd>,
    pub message: Option<String>,
}

/// What `profile_link_start` returns.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LinkStarted {
    pub link_id: String,
    pub terminal_id: String,
}

struct Link {
    id: String,
    /// Not stored.
    profile: Profile,
    /// The sign chosen for it, kept with the account (nothing chosen: its letter).
    sign: Sign,
    /// Which sign-in of the link; a later one's end is not an earlier one's.
    attempt: u64,
    phase: LinkPhase,
    terminal: Option<String>,
    end: Option<(LinkEnd, Option<String>)>,
    cancelled: bool,
    /// The last attempt whose process and check are over.
    over: watch::Sender<u64>,
}

#[derive(Default)]
struct Inner {
    link: Option<Link>,
    /// A link is being made.
    starting: bool,
    /// The folders a run left behind were looked at.
    swept: bool,
    made: u64,
}

/// The link in progress.
#[derive(Default)]
pub struct Links {
    inner: Mutex<Inner>,
}

fn no_link() -> CommandError {
    CommandError::refused("noLink", "this link is not in progress any more")
}

impl Links {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The account being linked (its name counts as taken).
    pub(crate) fn pending(&self) -> Option<Profile> {
        self.lock().link.as_ref().map(|l| l.profile.clone())
    }

    fn view(&self) -> Option<PendingLinkView> {
        let inner = self.lock();
        let link = inner.link.as_ref().filter(|l| !l.cancelled)?;
        let (end, message) = link.end.clone().map_or((None, None), |(end, message)| (Some(end), message));
        Some(PendingLinkView {
            link_id: link.id.clone(),
            label: link.profile.label.clone(),
            phase: link.phase,
            terminal_id: link.terminal.clone(),
            end,
            message,
        })
    }

    /// The place of a new link, or `linkRunning`.
    fn reserve(&self) -> Result<Reserved<'_>, CommandError> {
        let mut inner = self.lock();
        if inner.link.is_some() || inner.starting {
            return Err(CommandError::refused("linkRunning", "another account is being linked; finish or cancel that"));
        }
        inner.starting = true;
        Ok(Reserved(self))
    }

    /// The link's next sign-in begins.
    fn begin(&self, id: &str, mode: LoginMode) -> Result<(Profile, u64), CommandError> {
        let mut inner = self.lock();
        let link = inner.link.as_mut().filter(|l| l.id == id && !l.cancelled).ok_or_else(no_link)?;
        link.attempt += 1;
        link.phase = match mode {
            LoginMode::Browser => LinkPhase::Browser,
            LoginMode::Console => LinkPhase::Console,
        };
        link.terminal = None;
        link.end = None;
        Ok((link.profile.clone(), link.attempt))
    }

    /// The sign-in of an attempt runs. False: it is not wanted any more.
    fn runs(&self, id: &str, attempt: u64, terminal: &str) -> bool {
        let mut inner = self.lock();
        let Some(link) = inner.link.as_mut().filter(|l| l.id == id) else { return true };
        if link.cancelled || link.attempt != attempt {
            return false;
        }
        if link.phase != LinkPhase::Ended {
            link.terminal = Some(terminal.to_string());
        }
        true
    }

    /// The process of an attempt ended and is being checked.
    fn checking(&self, id: &str, attempt: u64) -> Option<Profile> {
        let mut inner = self.lock();
        let link = inner.link.as_mut().filter(|l| l.id == id)?;
        if link.attempt == attempt {
            link.phase = LinkPhase::Checking;
        }
        Some(link.profile.clone())
    }

    /// An attempt ended without an account. False: nobody waits for it any more.
    fn ended(&self, id: &str, attempt: u64, end: LinkEnd, message: Option<&str>) -> bool {
        let mut inner = self.lock();
        let Some(link) = inner.link.as_mut().filter(|l| l.id == id && l.attempt == attempt && !l.cancelled) else {
            return false;
        };
        link.phase = LinkPhase::Ended;
        link.terminal = None;
        link.end = Some((end, message.map(str::to_string)));
        true
    }

    /// Process, check and their guard of an attempt are over.
    pub(crate) fn over(&self, id: &str, attempt: u64) {
        if let Some(link) = self.lock().link.as_ref().filter(|l| l.id == id) {
            link.over.send_modify(|last| *last = (*last).max(attempt));
        }
    }

    /// Takes what runs out of the link's hands: what to close, and what to wait for.
    fn interrupt(&self, id: &str, cancel: bool) -> Result<Running, CommandError> {
        let mut inner = self.lock();
        let link = inner.link.as_mut().filter(|l| l.id == id && !l.cancelled).ok_or_else(no_link)?;
        link.cancelled = cancel;
        Ok(Running { terminal: link.terminal.clone(), attempt: link.attempt, over: link.over.subscribe() })
    }

    fn drop_link(&self, id: &str) {
        let mut inner = self.lock();
        if inner.link.as_ref().is_some_and(|l| l.id == id) {
            inner.link = None;
        }
    }

    fn profile(&self, id: &str) -> Option<Profile> {
        self.lock().link.as_ref().filter(|l| l.id == id).map(|l| l.profile.clone())
    }
}

struct Running {
    terminal: Option<String>,
    attempt: u64,
    over: watch::Receiver<u64>,
}

impl Running {
    /// Ends the sign-in and waits until its check is over, whatever it found.
    async fn end(mut self, rt: &Runtime) {
        if let Some(t) = self.terminal.as_ref().and_then(|id| rt.terminals.get(id).ok()) {
            t.close();
        }
        // The link went (it was linked): its sender went with it.
        let attempt = self.attempt;
        let _ = self.over.wait_for(|last| *last >= attempt).await;
    }
}

struct Reserved<'a>(&'a Links);

impl Reserved<'_> {
    fn take(self, profile: Profile, sign: Sign) -> String {
        let mut inner = self.0.lock();
        inner.made += 1;
        let id = format!("link-{}", inner.made);
        inner.link = Some(Link {
            id: id.clone(),
            profile,
            sign,
            attempt: 0,
            phase: LinkPhase::Browser,
            terminal: None,
            end: None,
            cancelled: false,
            over: watch::Sender::new(0),
        });
        id
    }
}

impl Drop for Reserved<'_> {
    fn drop(&mut self) {
        self.0.lock().starting = false;
    }
}

/// The channels of a sign-in.
pub(crate) struct Channels {
    pub output: Channel<TerminalBytes>,
    pub events: Channel<TerminalEvent>,
}

/// The CLI the sign-in would run: `programMissing` or `programTooOld` before anything is made.
async fn program(rt: &Runtime) -> Result<(), CommandError> {
    let Err(e) = rt.adapter.resolve_cli().await else { return Ok(()) };
    let code = match e.code() {
        "noInstallation" => "programMissing",
        "belowGate" => "programTooOld",
        _ => return Err(e.into()),
    };
    Err(CommandError::new(crate::runtime::CommandErrorKind::Unavailable, Some(code), e.to_string()))
}

/// The folder of a new link (blocking), in the look the user chose; without one, the next colour
/// and the letter. The sign comes back to wait with the link.
fn create(rt: &Runtime, label: &str, look: Option<&AccountLook>) -> Result<(Profile, Sign), CommandError> {
    let label = accounts::free_label(rt, label, None)?;
    let (color, sign) = match look {
        Some(look) => look.checked()?,
        None => {
            let live = rt.db()?.list_profiles()?.into_iter().filter(|p| !profiles::is_removed(rt, &p.id));
            (accounts::next_color(&live.map(|p| p.color).collect::<Vec<_>>()), Sign::default())
        }
    };
    Ok((rt.adapter.new_profile(&label, color, now())?, sign))
}

async fn start(
    rt: Arc<Runtime>,
    label: String,
    look: Option<AccountLook>,
    mode: LoginMode,
    size: (u16, u16),
    channels: Channels,
) -> Result<LinkStarted, CommandError> {
    rt.check_cdp()?;
    rt.check_not_ending()?;
    let reserved = rt.links.reserve()?;
    program(&rt).await?;
    let (made, sign) = {
        let rt = Arc::clone(&rt);
        tauri::async_runtime::spawn_blocking(move || create(&rt, &label, look.as_ref()))
            .await
            .map_err(CommandError::join)??
    };
    tracing::info!(profile = %made.id, "linking an account");
    let link_id = reserved.take(made.clone(), sign);
    match sign_in(&rt, &link_id, mode, size, channels).await {
        Ok(terminal_id) => Ok(LinkStarted { link_id, terminal_id }),
        Err(e) => {
            // Nothing ran, so nothing is signed in.
            rt.links.drop_link(&link_id);
            discard(&rt, made).await;
            Err(e)
        }
    }
}

/// Starts the link's next sign-in; its terminal.
async fn sign_in(
    rt: &Arc<Runtime>,
    link_id: &str,
    mode: LoginMode,
    size: (u16, u16),
    channels: Channels,
) -> Result<String, CommandError> {
    let (profile, attempt) = rt.links.begin(link_id, mode)?;
    let after = After::Link { id: link_id.to_string(), attempt };
    match profiles::run_sign_in(rt, profile, mode, size, channels, after).await {
        Ok(terminal) => {
            if !rt.links.runs(link_id, attempt, &terminal)
                && let Ok(t) = rt.terminals.get(&terminal)
            {
                t.close();
            }
            Ok(terminal)
        }
        Err(e) => {
            rt.links.ended(link_id, attempt, LinkEnd::Failed, Some(&e.message));
            rt.links.over(link_id, attempt);
            Err(e)
        }
    }
}

async fn retry(
    rt: Arc<Runtime>,
    link_id: String,
    mode: LoginMode,
    size: (u16, u16),
    channels: Channels,
) -> Result<LinkStarted, CommandError> {
    rt.check_cdp()?;
    rt.links.interrupt(&link_id, false)?.end(&rt).await;
    // The one that was ended may have worked all the same: then the account is linked.
    let terminal_id = sign_in(&rt, &link_id, mode, size, channels).await?;
    Ok(LinkStarted { link_id, terminal_id })
}

async fn cancel(rt: &Arc<Runtime>, link_id: &str) -> Result<(), CommandError> {
    let running = rt.links.interrupt(link_id, true)?;
    let Some(profile) = rt.links.profile(link_id) else { return Err(no_link()) };
    // Before anything else: should the folder outlive this run, the next start must not take it
    // for a sign-in that had worked.
    mark_cancelled(rt, &profile).await;
    running.end(rt).await;
    let gone = leave(rt, profile).await;
    rt.links.drop_link(link_id);
    gone
}

async fn mark_cancelled(rt: &Arc<Runtime>, profile: &Profile) {
    let (adapter, id) = (Arc::clone(&rt.adapter), profile.id.clone());
    let marked = tauri::async_runtime::spawn_blocking(move || adapter.mark_link_cancelled(&id)).await;
    if let Ok(Err(e)) = marked {
        tracing::warn!(profile = %profile.id, error = %e, "the cancel of a link is not in its marker");
    }
}

/// Signs a folder out where it is signed in, then deletes it. Where the CLI does not say, or does
/// not sign out, folder and marker stay: `linkCleanupLater`.
async fn leave(rt: &Arc<Runtime>, profile: Profile) -> Result<(), CommandError> {
    let later = |why: String| {
        tracing::warn!(profile = %profile.id, error = %why, "a cancelled link is cleaned up later");
        CommandError::refused("linkCleanupLater", why)
    };
    let check = rt.adapter.check_sign_in(&profile).await.map_err(|e| later(e.to_string()))?;
    if check.status.logged_in {
        let out = rt.adapter.logout(&profile).await.map_err(|e| later(e.to_string()))?;
        if !out.signed_out {
            return Err(later("the CLI still reports a sign-in after `claude auth logout`".into()));
        }
    }
    let id = profile.id.clone();
    let (adapter, p) = (Arc::clone(&rt.adapter), profile.clone());
    tauri::async_runtime::spawn_blocking(move || adapter.remove_profile_files(&p))
        .await
        .map_err(CommandError::join)?
        .map_err(|e| later(e.to_string()))?;
    tracing::info!(profile = %id, "a link left nothing behind");
    Ok(())
}

/// The folder of a link nothing ran in.
async fn discard(rt: &Arc<Runtime>, profile: Profile) {
    let adapter = Arc::clone(&rt.adapter);
    let gone = tauri::async_runtime::spawn_blocking(move || adapter.remove_profile_files(&profile)).await;
    if let Ok(Err(e)) = gone {
        tracing::warn!(error = %e, "the folder of a link that did not start is cleaned up later");
    }
}

/// What a check says about a link's sign-in.
enum Verdict {
    /// The account as it is stored.
    Usable(Box<Profile>),
    Ended(LinkEnd, Option<String>),
}

fn verdict(profile: &Profile, check: &SignInCheck, enforced: bool) -> Verdict {
    match (&check.verdict, &check.pin) {
        (SignInVerdict::SignedIn, Some(pin)) => {
            Verdict::Usable(Box::new(Profile { identity_pin: Some(pin.clone()), ..profile.clone() }))
        }
        (SignInVerdict::NotSignedIn | SignInVerdict::SignedIn, _) => Verdict::Ended(LinkEnd::NotFinished, None),
        (v @ (SignInVerdict::Mismatch(_) | SignInVerdict::Changed(_)), _) => match v.wrong_method() {
            true if enforced => Verdict::Ended(LinkEnd::Refused, None),
            true => Verdict::Ended(LinkEnd::WrongKind, None),
            // Signed in, but somewhere else than in this account's folder.
            false => Verdict::Ended(LinkEnd::Failed, v.message()),
        },
    }
}

/// Stores the account (blocking): its row, its state, its plan and its sign in one transaction;
/// then it is no link any more. What the check said of the account (its e-mail, its organization)
/// is kept in memory as a check of its own sign-in keeps it (profiles.rs), so that its page has it
/// without asking the CLI again.
fn store(rt: &Runtime, profile: &Profile, check: &SignInCheck, sign: Sign) -> Result<(), CommandError> {
    let at = now();
    let state = ProfileState {
        sign_in: Some(SignInState::SignedIn),
        login_expires_at: check.status.expires_at,
        checked_at: Some(at),
        ..ProfileState::default()
    };
    let json = |e: serde_json::Error| CommandError::invalid(e.to_string());
    let mut settings = vec![(profiles::state_key(&profile.id), serde_json::to_value(&state).map_err(json)?)];
    let plan = check.status.plan.as_deref().and_then(|word| AccountMeta::of_word(word, at));
    if let Some(meta) = accounts::first_meta(plan, sign) {
        settings.push((accounts::meta_key(&profile.id), serde_json::to_value(&meta).map_err(json)?));
    }
    rt.db()?.insert_profile(profile, &settings)?;
    rt.adapter.account_facts().record(&profile.id, check.facts.clone());
    if let Err(e) = rt.adapter.clear_link_marker(&profile.id) {
        // The next start finds an account with a marker, and takes the marker away.
        tracing::warn!(profile = %profile.id, error = %e, "the link's marker stays until the next start");
    }
    tracing::info!(profile = %profile.id, "account linked");
    Ok(())
}

/// The sign-in of a link ended (profiles.rs): the check decides, and the UI is told.
pub(crate) async fn signed_in(rt: &Arc<Runtime>, t: &Terminal, link_id: &str, attempt: u64) {
    let Some(profile) = rt.links.checking(link_id, attempt) else { return };
    match settle(rt, link_id, &profile).await {
        Ok(Settled::Linked(view)) => {
            t.send_event(TerminalEvent::Linked { profile: view });
            rt.account_events.account(&profile.id);
        }
        Ok(Settled::Cancelled) => {}
        Ok(Settled::Ended(end, message)) => said(rt, t, link_id, attempt, end, message),
        Err(e) => said(rt, t, link_id, attempt, LinkEnd::Failed, Some(e.message)),
    }
}

fn said(rt: &Runtime, t: &Terminal, link_id: &str, attempt: u64, end: LinkEnd, message: Option<String>) {
    if rt.links.ended(link_id, attempt, end, message.as_deref()) {
        tracing::info!(?end, "a link's sign-in ended without an account");
        t.send_event(TerminalEvent::LinkEnded { code: end, message });
    }
}

enum Settled {
    Linked(Box<ProfileView>),
    Ended(LinkEnd, Option<String>),
    /// The user cancelled while it was checked.
    Cancelled,
}

async fn settle(rt: &Arc<Runtime>, link_id: &str, profile: &Profile) -> Result<Settled, CommandError> {
    let check = {
        let _op = rt.profile_ops.begin(&profile.id, ProfileOp::Check)?;
        rt.adapter.check_sign_in(profile).await?
    };
    let (rt, id, profile) = (Arc::clone(rt), link_id.to_string(), profile.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let enforced = || rt.adapter.policy_view_blocking(&profile, None, None).has(PolicyEffect::SignInEnforced);
        let usable = match verdict(&profile, &check, check.verdict.wrong_method() && enforced()) {
            Verdict::Usable(usable) => usable,
            Verdict::Ended(end, message) => return Ok(Settled::Ended(end, message)),
        };
        {
            // Under the lock: after a cancel nothing is stored, and a cancel after this finds no link.
            let mut inner = rt.links.lock();
            match inner.link.as_ref().filter(|l| l.id == id) {
                Some(link) if !link.cancelled => store(&rt, &usable, &check, link.sign.clone())?,
                _ => return Ok(Settled::Cancelled),
            }
            inner.link = None;
        }
        Ok(Settled::Linked(Box::new(profiles::view_of(&rt, &profile.id)?)))
    })
    .await
    .map_err(CommandError::join)?
}

/// What a run left behind, at the first read of the accounts (off this thread).
pub(crate) fn sweep(rt: &Arc<Runtime>) {
    let left = {
        let mut inner = rt.links.lock();
        // A folder of a link that is being made now looks the same.
        if inner.swept || inner.starting || inner.link.is_some() {
            return;
        }
        inner.swept = true;
        rt.adapter.pending_links()
    };
    if left.is_empty() {
        return;
    }
    let rt = Arc::clone(rt);
    tauri::async_runtime::spawn(async move {
        for link in left {
            let id = link.profile.id.clone();
            match finish_left(&rt, link).await {
                Ok(true) => rt.account_events.account(&id),
                Ok(false) => {}
                Err(e) => tracing::warn!(profile = %id, error = %e.message, "a link of an earlier run stays"),
            }
        }
    });
}

/// One folder with a marker: an account that is stored only loses the marker; a sign-in that had
/// worked is finished (true) unless the link was cancelled; the rest goes with its folder.
async fn finish_left(rt: &Arc<Runtime>, left: LeftLink) -> Result<bool, CommandError> {
    let LeftLink { profile, cancelled } = left;
    let stored = {
        let (rt, id) = (Arc::clone(rt), profile.id.clone());
        tauri::async_runtime::spawn_blocking(move || -> Result<bool, CommandError> {
            let stored = rt.db()?.get_profile(&id)?.is_some();
            if stored {
                rt.adapter.clear_link_marker(&id)?;
            }
            Ok(stored)
        })
        .await
        .map_err(CommandError::join)??
    };
    if stored {
        return Ok(false);
    }
    let _op = rt.profile_ops.begin(&profile.id, ProfileOp::Check)?;
    if cancelled {
        // Whatever its sign-in says now: signed out and gone, or left for the next start.
        leave(rt, profile).await?;
        return Ok(false);
    }
    let check = rt.adapter.check_sign_in(&profile).await?;
    // A marker that could not be read was written by nobody who signed in.
    if profile.label.is_empty() && check.status.logged_in {
        return Err(CommandError::refused("linkCleanupLater", "a signed-in folder without a name"));
    }
    let Verdict::Usable(mut usable) = verdict(&profile, &check, false) else {
        leave(rt, profile).await?;
        return Ok(false);
    };
    let rt = Arc::clone(rt);
    tauri::async_runtime::spawn_blocking(move || {
        usable.label = accounts::numbered_label(&rt, &usable.label, &usable.id)?;
        // The sign waited with the link of that run: the account shows its letter.
        store(&rt, &usable, &check, Sign::default())?;
        Ok(true)
    })
    .await
    .map_err(CommandError::join)?
}

/// Links an AI account: the CLI's own sign-in for a new folder; the account is stored when it
/// worked, in `look` (null: the next colour and its letter). `onEvents` gets `started`, `exited`,
/// then `linked` or `linkEnded`; `onOutput` the console's bytes (`mode: console`). Refused:
/// `labelInvalid`, `labelTaken`, `lookInvalid`, `programMissing`, `programTooOld`, `linkRunning`.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn profile_link_start(
    rt: State<'_, Arc<Runtime>>,
    label: String,
    look: Option<AccountLook>,
    mode: LoginMode,
    cols: u16,
    rows: u16,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<TerminalEvent>,
) -> Result<LinkStarted, CommandError> {
    let channels = Channels { output: on_output, events: on_events };
    start(Arc::clone(&rt), label, look, mode, (cols, rows), channels).await
}

/// The sign-in of a link again, in the same folder; one that still runs ends first (`Open again`,
/// `Use a console`, `Try again`). `noLink`: the account was linked, or the link was cancelled.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn profile_link_retry(
    rt: State<'_, Arc<Runtime>>,
    link_id: String,
    mode: LoginMode,
    cols: u16,
    rows: u16,
    on_output: Channel<TerminalBytes>,
    on_events: Channel<TerminalEvent>,
) -> Result<LinkStarted, CommandError> {
    let channels = Channels { output: on_output, events: on_events };
    retry(Arc::clone(&rt), link_id, mode, (cols, rows), channels).await
}

/// Cancels a link: no account, no signed-in folder. `linkCleanupLater`: the folder could not be
/// signed out or deleted now; the next start looks at it again.
#[tauri::command]
#[specta::specta]
pub async fn profile_link_cancel(rt: State<'_, Arc<Runtime>>, link_id: String) -> Result<(), CommandError> {
    cancel(&rt, &link_id).await
}

/// The link in progress, for a window that was loaded again; null when there is none.
#[tauri::command]
#[specta::specta]
pub async fn profile_link_status(rt: State<'_, Arc<Runtime>>) -> Result<Option<PendingLinkView>, CommandError> {
    Ok(rt.links.view())
}

#[cfg(test)]
mod tests;
