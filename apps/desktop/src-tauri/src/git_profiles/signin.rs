//! The Connect dialog's sign-ins (docs/design/redesign/git-profiles.md 2.2, 6.10, 6.17): one at
//! a time, ten minutes at most, started by the user's click and answered by the user's clicks.
//! What the dialog shows arrives as [`SignInEvent`]s on its channel; a token typed in the dialog
//! crosses IPC once, inside the request, and becomes a [`Secret`] at once. Nothing here is
//! reachable from a bridge endpoint or an agent, and nothing it keeps is a secret.

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use monolith_adapter_claude::session::now;
use monolith_adapter_claude::structured::UserAction;
use std::path::PathBuf;

use monolith_core::git_profile::{MAX_GIT_HOSTS, host_address};
use monolith_core::{GitHost, GitHostId, GitProfileId, HostKind, SignInMethod, SshAuth, SshKeyRef};
use monolith_git::credential::{SIGN_IN_LIMIT, Secret};
use monolith_git::remote_url::RemoteUrl;
use monolith_git::signin::{self, FlowAnswer, FlowEvent, FlowIo, SignedIn, Start};
use monolith_git::ssh::Ssh;
use monolith_git::{ActAs, CancelToken};
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::Channel;

use super::hosts::{Hosts, address_error, draft_host, drop_account_emails, on_host, switched};
use super::import::random;
use super::profiles::GitHostView;
use super::{GitIdentities, lock};
use crate::git::views::RepoId;
use crate::git::{GitView, blocking, git_error};
use crate::runtime::{CommandError, Runtime};

/// How long a finished sign-in's Cancel waits for its programs to end.
const CANCEL_WAIT: Duration = Duration::from_secs(5);

/// What the Connect dialog shows.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "kind")]
pub enum SignInEvent {
    /// "Finish the sign-in in your browser".
    Browser,
    /// "Finish the sign-in in the window that opened".
    Window,
    Code {
        code: String,
        url: String,
    },
    ChooseAccount {
        accounts: Vec<String>,
    },
    HostKey {
        algorithm: String,
        fingerprint: String,
        published: bool,
    },
    Checking,
    OtherAccount {
        expected: String,
        actual: String,
    },
    Done {
        host: Box<GitHostView>,
    },
    /// Nothing is sent for a sign-in the user cancelled.
    Failed {
        code: String,
        message: String,
    },
}

/// The user's answer to a question of the dialog.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "kind")]
pub enum SignInAnswer {
    Account { account: String },
    TrustHostKey,
    UseActual,
}

/// What the dialog asks to connect. `token` is the only secret, and is never shown, copied or
/// kept (no `Clone`).
#[derive(Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConnectRequest {
    pub kind: HostKind,
    pub address: String,
    pub method: SignInMethod,
    /// GitHub: an account of the user's other tools (one of `HostOptions.accounts`).
    pub account: Option<String>,
    pub token: Option<String>,
    /// A host of unknown kind: the user name of the token; Bitbucket: the token's e-mail.
    pub user: Option<String>,
    /// An SSH key, by its fingerprint.
    pub ssh_key_id: Option<String>,
    /// With a one-time code instead of the browser.
    #[serde(default)]
    pub device: bool,
    /// The repository whose "Sign in" opened the dialog: a host of unknown kind is checked by
    /// reading it.
    pub repo: Option<RepoId>,
}

impl std::fmt::Debug for ConnectRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ConnectRequest")
            .field("kind", &self.kind)
            .field("address", &self.address)
            .field("method", &self.method)
            .field("token", &self.token.as_ref().map(|t| t.len()))
            .finish_non_exhaustive()
    }
}

/// "Sign in again" (with a new token: "Replace token"; another way: the host signs in with it,
/// and only then stops using the way before).
#[derive(Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AgainRequest {
    pub token: Option<String>,
    /// A host of unknown kind: the user name of the token; Bitbucket: the token's e-mail. Left
    /// out: the one the host has.
    pub user: Option<String>,
    /// Another way to sign in than the host's (opened because a sign-in cannot list pull
    /// requests: Access token).
    pub method: Option<SignInMethod>,
    /// That way is an SSH key: which, by its fingerprint.
    pub ssh_key_id: Option<String>,
    #[serde(default)]
    pub device: bool,
}

impl std::fmt::Debug for AgainRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AgainRequest")
            .field("token", &self.token.as_ref().map(|t| t.len()))
            .field("method", &self.method)
            .field("device", &self.device)
            .finish_non_exhaustive()
    }
}

/// The sign-in that runs.
pub(super) struct Running {
    id: u32,
    cancel: CancelToken,
    answer: Arc<(Mutex<Option<FlowAnswer>>, Condvar)>,
}

/// The sign-ins of this run.
#[derive(Default)]
pub(super) struct Flows {
    next: AtomicU32,
    running: Mutex<Option<Running>>,
    ended: Condvar,
}

/// Where a sign-in's events go.
pub(super) trait Sink: Send + Sync {
    fn send(&self, event: SignInEvent);
}

impl Sink for Channel<SignInEvent> {
    fn send(&self, event: SignInEvent) {
        if let Err(e) = Channel::send(self, event) {
            tracing::debug!(error = %e, "a sign-in's event did not reach the window");
        }
    }
}

/// The dialog, as the flow sees it.
struct Dialog<'a> {
    sink: &'a dyn Sink,
    cancel: CancelToken,
    answer: Arc<(Mutex<Option<FlowAnswer>>, Condvar)>,
}

impl FlowIo for Dialog<'_> {
    fn event(&self, event: FlowEvent) {
        self.sink.send(match event {
            FlowEvent::Browser => SignInEvent::Browser,
            FlowEvent::Window => SignInEvent::Window,
            FlowEvent::Code { code, url } => SignInEvent::Code { code, url },
            FlowEvent::ChooseAccount { accounts } => SignInEvent::ChooseAccount { accounts },
            FlowEvent::HostKey { algorithm, fingerprint, published } => {
                SignInEvent::HostKey { algorithm, fingerprint, published }
            }
            FlowEvent::Checking => SignInEvent::Checking,
            FlowEvent::OtherAccount { expected, actual } => SignInEvent::OtherAccount { expected, actual },
        });
    }

    fn answer(&self) -> Option<FlowAnswer> {
        let (slot, ready) = &*self.answer;
        let mut given = lock(slot);
        loop {
            if self.cancel.is_cancelled() {
                return None;
            }
            if let Some(answer) = given.take() {
                return Some(answer);
            }
            given = ready
                .wait_timeout(given, Duration::from_millis(100))
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .0;
        }
    }

    fn cancel(&self) -> &CancelToken {
        &self.cancel
    }
}

/// What a sign-in starts with, checked.
pub(super) struct Plan {
    pub profile: GitProfileId,
    pub host: GitHost,
    pub start: Start,
    /// "Sign in again": the host as it is kept until this one signs in.
    pub before: Option<GitHost>,
    /// A repository of a host of unknown kind, read to check the sign-in.
    pub probe: Option<String>,
}

fn refused(code: &str, words: &str) -> CommandError {
    CommandError::refused(code, words)
}

/// What a sign-in found, on a host row as it is now: the row's own choices (its commit e-mail,
/// its place) stay, but an address of another account than the one signed in now.
fn take_sign_in(row: &mut GitHost, signed: &GitHost) {
    let before = row.clone();
    *row = GitHost { commit_email: row.commit_email.clone(), position: row.position, ..signed.clone() };
    drop_account_emails(row, &before);
}

/// A token as it came: a secret from now on, never empty. It is trimmed in its own buffer,
/// which the secret takes over: no copy of it is left.
fn secret(token: Option<String>) -> Option<Secret> {
    let mut text = token?;
    text.truncate(text.trim_end().len());
    let start = text.len() - text.trim_start().len();
    text.drain(..start);
    Some(Secret::from_typed(text)).filter(|s| !s.is_empty())
}

impl GitIdentities {
    /// Checks what the dialog asked for and makes the host it would be.
    pub(super) fn plan_connect(
        &self,
        rt: &Runtime,
        view: &GitView,
        git: &monolith_git::Git,
        profile: &GitProfileId,
        request: ConnectRequest,
    ) -> Result<Plan, CommandError> {
        let act = self.acts()?.into_iter().find(|a| a.profile.id == *profile);
        let act = act.ok_or_else(|| CommandError::not_found(format!("no Git profile {profile}")))?;
        if act.hosts.len() >= MAX_GIT_HOSTS {
            return Err(refused("tooManyHosts", "no more hosts fit"));
        }
        let checked = host_address(request.kind, &request.address).map_err(address_error)?;
        // A profile has a host of a kind at an address once (the table's own key): another way
        // to sign in to it is "Sign in again" with that way, before any program starts.
        let same = |h: &&GitHost| h.kind == request.kind && h.address.eq_ignore_ascii_case(&checked.address);
        if act.hosts.iter().any(|h| same(&h)) {
            return Err(refused("hostExists", &format!("{} is already connected", checked.address)));
        }
        let options = self.host_options(Some(git), profile, request.kind, &checked.address)?;
        if !options.methods.contains(&request.method) {
            return Err(self.method_refused(git, &act, request.method, &checked.address));
        }
        let key = match (&request.ssh_key_id, request.method) {
            (Some(id), SignInMethod::SshKey) => Some(self.key_file(git, id)?),
            _ => None,
        };
        if let Some(account) = &request.account
            && !options.accounts.contains(account)
        {
            return Err(refused("accountUnknown", "no such account is signed in"));
        }
        let usual = act.profile.machine || request.account.is_some();
        let host = GitHost {
            id: GitHostId::from_random(random()),
            machine_sign_in: usual,
            ssh: (request.method == SignInMethod::SshKey).then(|| SshAuth {
                user: checked.ssh_user.unwrap_or_else(|| "git".into()),
                port: checked.ssh_port,
                key: None,
            }),
            ..draft_host(&act, request.kind, &checked.address, request.method)
        };
        // A host of unknown kind is checked by reading the repository whose "Sign in" opened
        // the dialog: its push address, which must be on that host.
        let probe = match (&request.repo, request.kind) {
            (Some(repo), HostKind::Https) => {
                let o = view.open(rt, repo)?;
                let branch = monolith_git::identity::branch_of(&o.checkout.roots);
                let address = self.push_plan(&o.git, &o.checkout, branch.as_deref()).map(|p| p.address);
                address.filter(|a| on_host(&RemoteUrl::parse(a), &host))
            }
            _ => None,
        };
        if request.kind == HostKind::Https && probe.is_none() {
            return Err(refused("repoUnknown", "no repository of this host to check the sign-in with"));
        }
        let start = Start::Connect {
            token: secret(request.token),
            user: request.user.map(|u| u.trim().to_string()).filter(|u| !u.is_empty()),
            account: request.account,
            device: request.device,
            key,
        };
        Ok(Plan { profile: act.profile.id, host, start, before: None, probe })
    }

    /// Why a way to sign in is not offered.
    fn method_refused(
        &self,
        git: &monolith_git::Git,
        act: &ActAs,
        method: SignInMethod,
        address: &str,
    ) -> CommandError {
        let code = match method {
            SignInMethod::CredentialManager => "noCredentialManager",
            SignInMethod::GitlabCli if self.glab_taken(git, act, address) => "glabTaken",
            _ => "methodUnavailable",
        };
        refused(code, "this way to sign in is not on this computer")
    }

    /// An SSH key of this computer by its fingerprint: its private half's file.
    fn key_file(&self, git: &monolith_git::Git, id: &str) -> Result<(PathBuf, String), CommandError> {
        let home = self.ssh_home(git).ok_or_else(|| refused("sshFailed", "no home folder"))?;
        let tools = self.tools(git);
        let ssh = Ssh { git, tools: &tools, home: &home, cwd: &self.paths.git() };
        let found = ssh.keys().map_err(git_error)?.into_iter().find(|k| k.fingerprint == id);
        let found = found.ok_or_else(|| CommandError::not_found("no such SSH key"))?;
        let path = found.path.ok_or_else(|| refused("keyInAgent", "the agent alone holds this key"))?;
        Ok((path, found.fingerprint))
    }

    /// "Sign in again", "Check", "Replace token", or signing in another way.
    pub(super) fn plan_again(
        &self,
        git: &monolith_git::Git,
        id: &GitHostId,
        request: AgainRequest,
    ) -> Result<Plan, CommandError> {
        let (act, before) = self.host_of(id)?;
        let mut host = before.clone();
        if let Some(method) = request.method.filter(|m| *m != before.method) {
            let options = self.host_options(Some(git), &act.profile.id, before.kind, &before.address)?;
            if !options.methods.contains(&method) {
                return Err(self.method_refused(git, &act, method, &before.address));
            }
            host = switched(&act, &before, method);
        }
        if let Some(id) = request.ssh_key_id.as_deref().filter(|_| host.method == SignInMethod::SshKey) {
            let (path, fingerprint) = self.key_file(git, id)?;
            let mut auth = host.ssh.clone().unwrap_or(SshAuth { user: "git".into(), port: None, key: None });
            auth.key = Some(SshKeyRef { path: path.to_string_lossy().into_owned(), fingerprint });
            host.ssh = Some(auth);
        }
        let tools = self.tools(git);
        let user = self.user_config(git)?;
        if self.reaches_real_manager(&user, &act, &host, &tools) {
            return Err(refused("noCredentialManager", "a debug build never asks the real Credential Manager"));
        }
        let probe = self.probe_of(git, &act, &host);
        if host.kind == HostKind::Https && probe.is_none() {
            return Err(refused("repoUnknown", "no repository of this host to check the sign-in with"));
        }
        let start = Start::Again {
            token: secret(request.token),
            user: request.user.map(|u| u.trim().to_string()).filter(|u| !u.is_empty()),
            device: request.device,
        };
        Ok(Plan { profile: act.profile.id, host, start, before: Some(before), probe })
    }

    /// Starts a sign-in; its events go to `sink`. Refused while another one runs.
    pub(super) fn start_flow(
        self: &Arc<Self>,
        rt: &Arc<Runtime>,
        view: &Arc<GitView>,
        plan: Plan,
        by: UserAction,
        sink: Box<dyn Sink>,
    ) -> Result<u32, CommandError> {
        let mut running = lock(&self.flows.running);
        if running.is_some() {
            return Err(refused("signInRunning", "another sign-in runs"));
        }
        let id = self.flows.next.fetch_add(1, Ordering::SeqCst) + 1;
        let cancel = CancelToken::new();
        let answer = Arc::new((Mutex::new(None), Condvar::new()));
        let timed_out = Arc::new(AtomicBool::new(false));
        *running = Some(Running { id, cancel: cancel.clone(), answer: Arc::clone(&answer) });
        drop(running);
        let (me, rt, view) = (Arc::clone(self), Arc::clone(rt), Arc::clone(view));
        let spawned = std::thread::Builder::new().name("git-sign-in".into()).spawn(move || {
            let dialog = Dialog { sink: sink.as_ref(), cancel: cancel.clone(), answer };
            // Ten minutes at most, whatever waits.
            let watch = {
                let (cancel, timed_out) = (cancel.clone(), Arc::clone(&timed_out));
                std::thread::spawn(move || {
                    let until = Instant::now() + SIGN_IN_LIMIT;
                    while Instant::now() < until && !cancel.is_cancelled() {
                        std::thread::sleep(Duration::from_millis(200));
                    }
                    if !cancel.is_cancelled() {
                        timed_out.store(true, Ordering::SeqCst);
                        cancel.cancel();
                    }
                })
            };
            let ended = me.run_flow(&rt, &view, plan, by, &dialog);
            cancel.cancel();
            let _ = watch.join();
            // The next sign-in may start once the dialog hears how this one ended.
            *lock(&me.flows.running) = None;
            me.flows.ended.notify_all();
            match ended {
                Ok(host) => sink.send(SignInEvent::Done { host: Box::new(host) }),
                Err(_) if timed_out.load(Ordering::SeqCst) => {
                    sink.send(SignInEvent::Failed { code: "signInTimeout".into(), message: String::new() });
                }
                Err(e) if e.code == "cancelled" => {}
                Err(e) => sink.send(SignInEvent::Failed { code: e.code, message: e.message }),
            }
        });
        if let Err(e) = spawned {
            *lock(&self.flows.running) = None;
            return Err(CommandError::new(
                crate::runtime::CommandErrorKind::Platform,
                None,
                format!("the sign-in could not start: {e}"),
            ));
        }
        Ok(id)
    }

    /// The sign-in, then what it changes: the host row (only its sign-in, so that a change of
    /// the row made meanwhile stays), the profile's repositories, and the sign-in before when
    /// this one is kept elsewhere (another account, another way).
    fn run_flow(
        &self,
        rt: &Arc<Runtime>,
        view: &Arc<GitView>,
        plan: Plan,
        by: UserAction,
        dialog: &Dialog<'_>,
    ) -> Result<GitHostView, signin::FlowError> {
        let fail = |e: CommandError| signin::FlowError::new(e.code.as_deref().unwrap_or("failed"), e.message);
        let git = rt.git.find(rt).map_err(|e| signin::FlowError::new("gitMissing", e.line()))?;
        let act = self.acts().map_err(|e| fail(e.into()))?.into_iter().find(|a| a.profile.id == plan.profile);
        let before = act.ok_or_else(|| signin::FlowError::new("profileGone", ""))?;
        let mut act = before.clone();
        act.hosts.retain(|h| h.id != plan.host.id);
        act.hosts.push(plan.host.clone());
        let tools = self.tools(&git);
        let user = self.user_config(&git).map_err(fail)?;
        let places = self.places(&git, &act);
        let client = self.client(&git).map_err(fail)?;
        let mut t = self.target(&git, &tools, &user, &act, &plan.host, &places, plan.probe.as_deref());
        t.parent = self.parent_window();
        let again = plan.before.is_some();
        tracing::info!(profile = %plan.profile, kind = ?plan.host.kind, method = ?plan.host.method, again, "a Git host signs in");
        let db = self.store.database().map_err(|e| fail(e.into()))?;
        let signed = match signin::sign_in(&t, plan.start, dialog, &Hosts(client)) {
            Ok(SignedIn { host }) => host,
            Err(e) => {
                // What was kept may have changed on the way: the next look at the row is due.
                if let Some(old) = &plan.before
                    && let Err(e) = db.update_git_host(&old.id, |row| row.checked_at = None)
                {
                    tracing::warn!(error = %e, "a Git host's look could not be made due");
                }
                return Err(e);
            }
        };
        let signed = GitHost { checked_at: Some(now()), ..signed };
        let kept = match &plan.before {
            None => db.upsert_git_host(&signed).map(|()| Some(signed.clone())),
            Some(old) => db.update_git_host(&old.id, |row| take_sign_in(row, &signed)),
        };
        let kept = kept.map_err(|e| fail(e.into()))?;
        let Some(kept) = kept else {
            // Disconnected meanwhile: what signed in goes again.
            if signed.own_sign_in()
                && let Err(e) = self.sign_out_host(&git, &act, &signed)
            {
                tracing::warn!(code = e.code.as_str(), "a sign-in of a host that went could not be ended");
            }
            return Err(signin::FlowError::new("cancelled", ""));
        };
        // The sign-in before, kept elsewhere, ends: nothing would end it later.
        if let Some(old) = plan.before.as_ref().filter(|old| old.own_sign_in() && !signin::same_place(old, &kept)) {
            match self.sign_out_host(&git, &before, old) {
                Ok(how) => tracing::info!(host = %old.id, ?how, "the sign-in a Git host had before ended"),
                Err(e) => tracing::warn!(code = e.code.as_str(), "the sign-in a Git host had before could not end"),
            }
        }
        self.make_folders(&plan.profile);
        if let Err(e) = self.hosts_changed(&git, view, &before, &plan.profile) {
            tracing::warn!(error = %e, "a profile's repositories could not follow its new host");
        }
        tracing::info!(profile = %plan.profile, host = %kept.id, "a Git host signed in");
        super::follow_chats(rt, by);
        Ok(GitHostView::of(&kept))
    }

    /// Gives the user's answer to the sign-in that asked.
    pub(super) fn answer_flow(&self, id: u32, answer: SignInAnswer) -> Result<(), CommandError> {
        let running = lock(&self.flows.running);
        let Some(run) = running.as_ref().filter(|r| r.id == id) else {
            return Err(CommandError::not_found("no such sign-in"));
        };
        let (slot, ready) = &*run.answer;
        *lock(slot) = Some(match answer {
            SignInAnswer::Account { account } => FlowAnswer::Account(account),
            SignInAnswer::TrustHostKey => FlowAnswer::TrustHostKey,
            SignInAnswer::UseActual => FlowAnswer::UseActual,
        });
        ready.notify_all();
        Ok(())
    }

    /// Ends a sign-in: its programs end (the browser it opened stays); a moment is waited for.
    pub(super) fn cancel_flow(&self, id: u32) {
        let mut running = lock(&self.flows.running);
        match running.as_ref().filter(|r| r.id == id) {
            Some(run) => run.cancel.cancel(),
            None => return,
        }
        let until = Instant::now() + CANCEL_WAIT;
        while running.as_ref().is_some_and(|r| r.id == id) {
            let left = until.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            running = self.flows.ended.wait_timeout(running, left).unwrap_or_else(std::sync::PoisonError::into_inner).0;
        }
    }

    /// The main window, for Git Credential Manager's windows.
    fn parent_window(&self) -> Option<String> {
        lock(&self.window).map(|w| w.to_string())
    }
}

/// Connects a host to a profile, on the user's click: the sign-in runs, its events arrive on
/// `on_event`, the answer is its id.
#[tauri::command]
#[specta::specta]
pub async fn git_host_connect(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    profile_id: GitProfileId,
    request: ConnectRequest,
    on_event: Channel<SignInEvent>,
) -> Result<u32, CommandError> {
    let by = UserAction::clicked("git_host_connect");
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let git = rt.git.find(&rt).map_err(git_error)?;
        let plan = rt.git_identities.plan_connect(&rt, &view, &git, &profile_id, request)?;
        rt.git_identities.start_flow(&rt, &view, plan, by, Box::new(on_event))
    })
    .await
}

/// Signs a host in again ("Sign in again", "Check", "Replace token"), on the user's click.
#[tauri::command]
#[specta::specta]
pub async fn git_host_again(
    rt: State<'_, Arc<Runtime>>,
    view: State<'_, Arc<GitView>>,
    host_id: GitHostId,
    request: AgainRequest,
    on_event: Channel<SignInEvent>,
) -> Result<u32, CommandError> {
    let by = UserAction::clicked("git_host_again");
    let (rt, view) = (Arc::clone(&rt), Arc::clone(&view));
    blocking(move || {
        let git = rt.git.find(&rt).map_err(git_error)?;
        let plan = rt.git_identities.plan_again(&git, &host_id, request)?;
        rt.git_identities.start_flow(&rt, &view, plan, by, Box::new(on_event))
    })
    .await
}

/// The user's answer to a question of a sign-in (which account, trust a host key, use another
/// account).
#[tauri::command]
#[specta::specta]
pub async fn git_host_flow_answer(
    rt: State<'_, Arc<Runtime>>,
    flow_id: u32,
    answer: SignInAnswer,
) -> Result<(), CommandError> {
    rt.git_identities.answer_flow(flow_id, answer)
}

/// Cancel of the Connect dialog: the sign-in ends.
#[tauri::command]
#[specta::specta]
pub async fn git_host_flow_cancel(rt: State<'_, Arc<Runtime>>, flow_id: u32) -> Result<(), CommandError> {
    let rt = Arc::clone(&rt);
    blocking(move || {
        rt.git_identities.cancel_flow(flow_id);
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_typed_token_is_trimmed_in_its_own_buffer() {
        let kept = super::secret(Some("  ghp_example-1 \n".into()));
        assert_eq!(kept.as_ref().map(|s| s.reveal()), Some("ghp_example-1"));
        assert!(super::secret(Some(" \t ".into())).is_none() && super::secret(None).is_none());
    }
}
