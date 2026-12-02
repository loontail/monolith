//! Monolith's own sign-in to github.com, gitlab.com and bitbucket.org in the system browser
//! ([`SignInMethod::Browser`], `monolith_hosts::oauth`): the Connect dialog's flow, the token
//! before each use, a look at the sign-in, and its end.
//!
//! - The flow starts only from the dialog's click (`git_host_connect`, `git_host_again`); nothing
//!   from a bridge endpoint or an agent reaches it. The page opens in the system browser, never a
//!   Monolith webview; the browser comes back to a loopback port of this sign-in alone, with the
//!   state checked and (GitHub, GitLab) the proof key's verifier kept here.
//! - The tokens (access, refresh, when the access token ends) are kept in Monolith's own keychain
//!   entry of the host ([`super::keychain`]) and nowhere else: no file, setting, database row,
//!   log line, event or IPC answer holds one. The current access token alone is handed to git's
//!   helpers ([`signin::hand_token`]), in the profile's own namespace of Git Credential Manager or
//!   a keychain helper of the user's own setup, so that git pushes and pulls with it, in chats
//!   and terminals of the profile too.
//! - An access token that ends soon is renewed before it is used: before a request to the host's
//!   interface, before a git run that reaches a host, and (with more time to spare) when a chat
//!   or a terminal of the profile starts. The new access token is handed to git at once (the host
//!   takes the old one back). A renewal the host refuses signs the host out: the row says
//!   "Signed out", and "Sign in again" starts the flow anew.
//! - Disconnecting, and removing the profile, delete the keychain entry; git's copy goes as a
//!   typed token's does.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use monolith_adapter_claude::session::now;
use monolith_core::{GitHost, GitHostId, HostKind, HostState, SignInMethod};
use monolith_git::credential::{Credential, SIGN_IN_LIMIT, Secret};
use monolith_git::signin::{self, FlowError, FlowEvent, FlowIo, SignedIn, Start, Target};
use monolith_git::{ActAs, Git};
use monolith_hosts::oauth::callback::Callback;
use monolith_hosts::oauth::{self, App, OauthError, Pkce, Tokens};
use monolith_hosts::{Auth, Client, current_user};

use super::keychain::entry_of;
use super::{GitIdentities, Touched, lock};
use crate::runtime::CommandError;

/// How long before its end a chat or a terminal that starts renews a browser sign-in's token:
/// its git may push a while later.
pub(crate) const RENEW_FOR_TOOLS: Duration = Duration::from_secs(30 * 60);

/// Tests: what the browser does with the host's page.
#[cfg(test)]
pub(super) type Opener = Box<dyn Fn(&str) + Send + Sync>;

/// What the browser sign-ins of this run share.
#[derive(Default)]
pub(super) struct Browser {
    /// One renewal at a time: the hosts rotate refresh tokens, and a second renewal with the same
    /// one would sign the host out.
    renewing: Mutex<()>,
    /// When each host's access token ends, as far as it was read (seconds since 1970; `None`:
    /// never): the keychain is read again only when the end is near.
    ends: Mutex<HashMap<GitHostId, Option<i64>>>,
    /// The identities themselves, for a renewal in the background.
    me: Mutex<Option<Weak<GitIdentities>>>,
    /// Tests: the apps in place of this build's, and the browser.
    #[cfg(test)]
    pub apps: Mutex<Vec<App>>,
    #[cfg(test)]
    pub opener: Mutex<Option<Opener>>,
}

/// Seconds since 1970.
fn now_secs() -> i64 {
    now().0 / 1000
}

/// A code of an authorization as the dialog words it.
fn flow_error(e: &OauthError) -> FlowError {
    match e {
        OauthError::Host(host) => FlowError::new(signin::flow_code(host.code()), ""),
        OauthError::InvalidGrant => FlowError::new("signInRefused", ""),
        other => FlowError::new(other.code(), ""),
    }
}

fn refused(code: &str, words: &str) -> CommandError {
    CommandError::refused(code, words)
}

impl GitIdentities {
    /// Remembers the identities themselves, for renewals in the background.
    pub(crate) fn hold_self(self: &Arc<Self>) {
        *lock(&self.browser.me) = Some(Arc::downgrade(self));
    }

    /// Monolith's OAuth app for `kind` at `address` in this build; `None`: the browser sign-in is
    /// not offered there.
    pub(super) fn browser_app(&self, kind: HostKind, address: &str) -> Option<App> {
        #[cfg(test)]
        {
            let apps = lock(&self.browser.apps);
            if !apps.is_empty() {
                return apps.iter().find(|a| a.kind == kind && a.address().eq_ignore_ascii_case(address)).cloned();
            }
        }
        App::of(kind, address)
    }

    /// Opens the host's page in the system browser.
    fn open_page(&self, page: &str) -> std::io::Result<()> {
        #[cfg(test)]
        if let Some(open) = lock(&self.browser.opener).as_ref() {
            open(page);
            return Ok(());
        }
        crate::platform::open_url(page)
    }

    /// The sign-in: the host's page in the browser (or GitHub's code), the code's exchange, who
    /// the account is, then the tokens kept and the access token handed to git. On "Sign in
    /// again" another account than before is named before anything is kept. Nothing is kept
    /// when it does not end signed in, and what the keychain held before comes back.
    pub(super) fn browser_sign_in(
        &self,
        t: &Target<'_>,
        start: Start,
        io: &dyn FlowIo,
        client: &Client,
    ) -> Result<SignedIn, FlowError> {
        let host = t.host;
        let app = self.browser_app(host.kind, &host.address).ok_or_else(|| FlowError::new("methodUnavailable", ""))?;
        let (device, again) = match start {
            Start::Connect { device, .. } => (device, false),
            Start::Again { device, .. } => (device, true),
        };
        let tokens = if app.uses_device(device) {
            let code = oauth::device_start(client, &app).map_err(|e| flow_error(&e))?;
            io.event(FlowEvent::Code { code: code.user_code.clone(), url: code.verification_uri.clone() });
            oauth::device_wait(client, &app, &code, io.cancel(), &now_secs).map_err(|e| flow_error(&e))?
        } else {
            let callback = Callback::bind(app.port()).map_err(|e| flow_error(&e))?;
            let redirect = callback.redirect_uri();
            let pkce = Pkce::new().map_err(|e| flow_error(&e))?;
            let state = oauth::new_state().map_err(|e| flow_error(&e))?;
            let page = app.authorize_url(&redirect, &state, Some(&pkce.challenge));
            io.event(FlowEvent::Browser);
            self.open_page(&page).map_err(|e| FlowError::new("browserFailed", e.to_string()))?;
            let until = Instant::now() + SIGN_IN_LIMIT;
            let code = callback.wait(&state, io.cancel(), until).map_err(|e| flow_error(&e))?;
            io.event(FlowEvent::Checking);
            oauth::exchange(client, &app, &code, Some(&pkce.verifier), &redirect, now_secs())
                .map_err(|e| flow_error(&e))?
        };
        signin::go_on(io)?;
        io.event(FlowEvent::Checking);
        let found = current_user(client, host.kind, &host.address, &Auth::Bearer(&tokens.access))
            .map_err(|e| FlowError::new(signin::flow_code(e.code()), ""))?;
        if again && let Some((expected, actual)) = signin::other_account(host, &found) {
            signin::take_other(io, expected, actual)?;
        }
        signin::go_on(io)?;
        let user = oauth::git_user(host.kind, &found.login);
        let mut done = signin::signed_in(t, &found, Some(user.clone()));
        done.host.machine_sign_in = host.machine_sign_in;
        done.host.api = oauth::api_access(host.kind, tokens.scopes.as_deref());
        // The keychain first: what it held comes back when git does not take the token.
        let entry = entry_of(&done.host.id);
        let before = self.keychain.read(&entry).ok().flatten();
        self.keychain.write(&entry, &tokens.to_secret()).map_err(|_| FlowError::new("noKeychain", ""))?;
        let credential = Credential { username: user, password: tokens.access.duplicate() };
        if let Err(e) = signin::hand_token(t, &done.host, &credential, Some(io)) {
            self.restore_entry(&entry, before);
            return Err(e);
        }
        lock(&self.browser.ends).insert(done.host.id.clone(), tokens.expires_at);
        Ok(done)
    }

    /// Puts back what a host's entry held before a sign-in that did not end signed in.
    fn restore_entry(&self, entry: &str, before: Option<Secret>) {
        let put = match &before {
            Some(was) => self.keychain.write(entry, was),
            None => self.keychain.delete(entry).map(|_| ()),
        };
        if let Err(e) = put {
            tracing::warn!(error = %e, "a keychain entry could not be put back");
        }
    }

    /// The access token of a browser sign-in, renewed first when it ends within `within` (the
    /// new one is handed to git too). A renewal the host refuses, or no tokens at all, signs the
    /// host out.
    pub(crate) fn browser_token(
        &self,
        git: &Git,
        act: &ActAs,
        host: &GitHost,
        within: Duration,
    ) -> Result<Secret, CommandError> {
        let _one = lock(&self.browser.renewing);
        let entry = entry_of(&host.id);
        let read = self.keychain.read(&entry).map_err(|e| refused("noKeychain", &e.to_string()))?;
        let Some(tokens) = read.as_ref().and_then(Tokens::from_secret) else {
            self.signed_out(host);
            return Err(refused("authNeeded", "sign in to the host"));
        };
        let now = now_secs();
        let soon = tokens.expires_at.is_some_and(|at| at - now <= within.as_secs() as i64);
        lock(&self.browser.ends).insert(host.id.clone(), tokens.expires_at);
        if !soon {
            return Ok(tokens.access);
        }
        let ended = tokens.expires_at.is_some_and(|at| at <= now);
        let Some(refresh) = tokens.refresh.as_ref() else {
            if ended {
                self.signed_out(host);
                return Err(refused("authNeeded", "sign in to the host"));
            }
            return Ok(tokens.access);
        };
        let app = self
            .browser_app(host.kind, &host.address)
            .ok_or_else(|| refused("methodUnavailable", "this build has no app for the host"))?;
        let client = self.client(git)?;
        let renewed = match oauth::refresh(&client, &app, refresh, now) {
            Ok(renewed) => renewed,
            Err(OauthError::InvalidGrant) => {
                tracing::info!(host = %host.id, "a browser sign-in's renewal was refused");
                self.signed_out(host);
                return Err(refused("authNeeded", "sign in to the host"));
            }
            // Not now: the token as it is, while it lasts.
            Err(e) if !ended => {
                tracing::warn!(host = %host.id, code = e.code(), "a browser sign-in could not be renewed yet");
                return Ok(tokens.access);
            }
            Err(e) => return Err(refused(signin::flow_code(e.code()), "the host could not be reached")),
        };
        // A host that keeps the refresh token as it was, and the scopes it did not name again.
        let Tokens { access, refresh: new_refresh, expires_at, scopes } = renewed;
        let renewed = Tokens {
            access,
            refresh: new_refresh.or_else(|| tokens.refresh.as_ref().map(Secret::duplicate)),
            expires_at,
            scopes: scopes.or(tokens.scopes),
        };
        self.keychain.write(&entry, &renewed.to_secret()).map_err(|e| refused("noKeychain", &e.to_string()))?;
        lock(&self.browser.ends).insert(host.id.clone(), renewed.expires_at);
        tracing::info!(host = %host.id, "a browser sign-in's token was renewed");
        self.hand_renewed(git, act, host, &renewed.access);
        Ok(renewed.access)
    }

    /// Gives git the renewed access token, in place of the one the host took back. A helper that
    /// does not take it costs git its sign-in, not the interface's.
    fn hand_renewed(&self, git: &Git, act: &ActAs, host: &GitHost, access: &Secret) {
        let (Some(user), Ok(config)) = (host.credential_user.clone(), self.user_config(git)) else { return };
        let tools = self.tools(git);
        if self.reaches_real_manager(&config, act, host, &tools) {
            return;
        }
        let places = self.places(git, act);
        let t = self.target(git, &tools, &config, act, host, &places);
        let credential = Credential { username: user, password: access.duplicate() };
        if let Err(e) = signin::hand_token(&t, host, &credential, None) {
            tracing::warn!(host = %host.id, code = e.code.as_str(), "git did not take a renewed token");
        }
    }

    /// The host's sign-in is over: its row says so.
    fn signed_out(&self, host: &GitHost) {
        if host.state != HostState::SignedOut {
            self.set_host_state(Some(host.id.clone()), HostState::SignedOut);
            self.changed(true, Touched::none());
        }
    }

    /// Renews the tokens of `act`'s browser sign-ins that end within `within`: before a git run
    /// that reaches a host, and when a chat or a terminal starts. The keychain is read only for a
    /// host whose end is near or not known yet.
    pub(crate) fn renew_browser(&self, git: &Git, act: &ActAs, within: Duration) {
        let now = now_secs();
        for host in act.hosts.iter().filter(|h| h.method == SignInMethod::Browser && h.state != HostState::SignedOut) {
            let known = lock(&self.browser.ends).get(&host.id).copied();
            let due = match known {
                Some(None) => false,
                Some(Some(at)) => at - now <= within.as_secs() as i64,
                None => true,
            };
            if due && let Err(e) = self.browser_token(git, act, host, within) {
                tracing::info!(host = %host.id, code = e.code.as_deref().unwrap_or(""), "a browser sign-in was not renewed");
            }
        }
    }

    /// [`GitIdentities::renew_browser`] in the background, for the programs of a chat or a
    /// terminal that starts: only when one of the profile's browser sign-ins ends within
    /// [`RENEW_FOR_TOOLS`] or was not read yet.
    pub(crate) fn renew_for_tools(&self, act: &ActAs) {
        let now = now_secs();
        let due =
            act.hosts.iter().filter(|h| h.method == SignInMethod::Browser && h.state != HostState::SignedOut).any(
                |h| match lock(&self.browser.ends).get(&h.id).copied() {
                    Some(None) => false,
                    Some(Some(at)) => at - now <= RENEW_FOR_TOOLS.as_secs() as i64,
                    None => true,
                },
            );
        let me = lock(&self.browser.me).as_ref().and_then(Weak::upgrade);
        let git = lock(&self.git).clone();
        let (true, Some(me), Some(git)) = (due, me, git) else { return };
        let act = act.clone();
        let spawned = std::thread::Builder::new().name("git-renew".into()).spawn(move || {
            me.renew_browser(&git, &act, RENEW_FOR_TOOLS);
        });
        if let Err(e) = spawned {
            tracing::warn!(error = %e, "a browser sign-in's renewal could not start");
        }
    }

    /// A look at a browser sign-in: its token (renewed when it ends soon), then who the host says
    /// it is. What it may do stays what its scopes said.
    pub(super) fn browser_check(&self, git: &Git, act: &ActAs, host: &GitHost) -> GitHost {
        let mut looked = host.clone();
        let token = match self.browser_token(git, act, host, oauth::RENEW_BEFORE) {
            Ok(token) => token,
            Err(e) => {
                looked.state = match e.code.as_deref() {
                    Some("authNeeded") => HostState::SignedOut,
                    _ => HostState::Unreachable,
                };
                return looked;
            }
        };
        let Ok(client) = self.client(git) else {
            looked.state = HostState::Unreachable;
            return looked;
        };
        looked.state = match current_user(&client, host.kind, &host.address, &Auth::Bearer(&token)) {
            Ok(found) => {
                signin::apply_found(&mut looked, &found);
                looked.api = host.api;
                HostState::Connected
            }
            Err(e) if matches!(e.code(), "unauthorized" | "forbidden") => HostState::SignedOut,
            Err(e) if e.code() == "hostScope" => HostState::Connected,
            Err(_) => HostState::Unreachable,
        };
        looked
    }

    /// Deletes a host's keychain entry: its sign-in is no more of Monolith's.
    pub(super) fn forget_browser(&self, host: &GitHost) {
        if host.method != SignInMethod::Browser {
            return;
        }
        lock(&self.browser.ends).remove(&host.id);
        match self.keychain.delete(&entry_of(&host.id)) {
            Ok(gone) => tracing::info!(host = %host.id, gone, "a browser sign-in's keychain entry was deleted"),
            Err(e) => {
                tracing::warn!(host = %host.id, error = %e, "a browser sign-in's keychain entry could not be deleted")
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_dialog_words_each_failure_of_an_authorization() {
        assert_eq!(flow_error(&OauthError::Cancelled).code, "cancelled");
        assert_eq!(flow_error(&OauthError::Timeout).code, "signInTimeout");
        assert_eq!(flow_error(&OauthError::InvalidGrant).code, "signInRefused");
        assert_eq!(flow_error(&OauthError::Denied).code, "authorizationDenied");
        assert_eq!(flow_error(&OauthError::Port).code, "callbackPortTaken");
        assert_eq!(flow_error(&OauthError::Host(monolith_hosts::HostError::Timeout)).code, "hostUnreachable");
        assert_eq!(flow_error(&OauthError::Host(monolith_hosts::HostError::Unauthorized)).code, "signInRefused");
    }
}
