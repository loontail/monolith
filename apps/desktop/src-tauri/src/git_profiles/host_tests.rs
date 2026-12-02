//! A profile's hosts, sign-ins and keys in the app: the Connect dialog's flow, a host row's
//! changes reaching the profile's repositories, looks at a sign-in, disconnecting and removing,
//! the one way to a host's interface, and signing. Git's own `store` helper keeps tokens here;
//! the hosts are the HTTPS fixture of fake-git-tools. No real Credential Manager, gh, glab,
//! `~/.ssh` or host is reached.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

// The whole file is test code (the source scans read what comes before this mark).
#[cfg(test)]
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use fake_git_tools::host::{HostFixture, Route};
use monolith_core::{
    ApiAccess, GitHost, GitHostId, GitProfile, GitProfileId, HostKind, HostState, IdentityChoice, ProfilePicture,
    SignInMethod, Signing, SigningFormat, Timestamp,
};
use monolith_hosts::Client;

use super::GitIdentities;
use super::hosts::{GitHostPatch, HostApi};
use super::signin::{AgainRequest, ConnectRequest, SignInAnswer, SignInEvent, Sink};
use crate::git::tests::{Fixture, fixture_with};
use crate::store::StoreHandle;

/// Events a sign-in sent.
#[derive(Clone, Default)]
struct Seen(Arc<Mutex<Vec<SignInEvent>>>);

impl Sink for Seen {
    fn send(&self, event: SignInEvent) {
        self.0.lock().unwrap().push(event);
    }
}

impl Seen {
    fn all(&self) -> Vec<SignInEvent> {
        self.0.lock().unwrap().clone()
    }

    /// Waits for the last event of a sign-in.
    fn end(&self) -> SignInEvent {
        let until = Instant::now() + Duration::from_secs(60);
        while Instant::now() < until {
            if let Some(last) =
                self.all().into_iter().find(|e| matches!(e, SignInEvent::Done { .. } | SignInEvent::Failed { .. }))
            {
                return last;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("the sign-in did not end: {:?}", self.all());
    }
}

/// The app with the hosts' fixture and git's `store` helper.
struct Hosted {
    f: Fixture,
    ids: Arc<GitIdentities>,
    fixture: HostFixture,
    /// What git's `store` helper keeps.
    creds: PathBuf,
    /// The database's folder.
    db: PathBuf,
    /// The stand-ins' folder (empty: no Credential Manager, gh, glab or SSH).
    stand_ins: PathBuf,
    /// Monolith's own keychain entries.
    keychain: Arc<super::keychain::MemoryKeychain>,
}

impl Hosted {
    fn new() -> Option<Hosted> {
        let tmp = tempfile::tempdir().unwrap();
        let paths = monolith_core::Paths { root: tmp.path().join("data") };
        std::fs::create_dir_all(paths.db()).unwrap();
        let store = StoreHandle::open(&paths);
        assert!(store.database().is_ok(), "a database on disk");
        let f = fixture_with(&[], store)?;
        let creds = f.tmp.path().join("creds");
        f.git(&f.repo, &["remote", "add", "origin", "https://github.com/o/r"]);
        let helper = format!("store --file '{}'", creds.display().to_string().replace('\\', "/"));
        std::fs::write(
            f.tmp.path().join("gitconfig"),
            format!("[user]\n\tname = Test\n\temail = test@example.invalid\n[credential]\n\thelper = \"{helper}\"\n"),
        )
        .unwrap();
        // Stand-ins that are not there: no Credential Manager, gh or glab; SSH's home is the
        // app's own.
        let empty = f.tmp.path().join("no-tools");
        std::fs::create_dir_all(&empty).unwrap();
        let app = f.rt.adapter.config().paths.clone();
        let keychain = Arc::new(super::keychain::MemoryKeychain::default());
        let ids = Arc::new(GitIdentities {
            stand_ins: Some(empty.clone()),
            keychain: Arc::clone(&keychain) as Arc<dyn super::keychain::Keychain>,
            ..GitIdentities::new(&app, Arc::clone(&f.rt.store), f.rt.git.held())
        });
        let fixture = HostFixture::with_fakes();
        *super::lock(&ids.client) =
            Some(Arc::new(Client::with_test_root("0.0.0-test", &fixture.ca_der, &fixture.origin())));
        let db = paths.db();
        std::mem::forget(tmp);
        Some(Hosted { f, ids, fixture, creds, db, stand_ins: empty, keychain })
    }

    /// An SSH program among the stand-ins, so that "SSH key" is offered (it is never run here).
    /// Before the first look at the programs.
    fn with_ssh(&self) {
        let name = if cfg!(windows) { "fake-ssh.exe" } else { "fake-ssh" };
        std::fs::write(self.stand_ins.join(name), "").unwrap();
    }

    fn keep(&self, line: &str) {
        let mut kept = self.kept();
        kept.push_str(line);
        kept.push('\n');
        std::fs::write(&self.creds, kept).unwrap();
    }

    fn put(&self, host: &GitHost) {
        self.f.rt.store.database().unwrap().upsert_git_host(host).unwrap();
    }

    fn git(&self) -> Arc<monolith_git::Git> {
        self.f.rt.git.git(&self.f.rt).unwrap()
    }

    fn profile(&self, id: &str, machine: bool) -> GitProfileId {
        let db = self.f.rt.store.database().unwrap();
        let profile = GitProfile {
            id: GitProfileId::new(id),
            label: id.to_uppercase(),
            color: "#8457c9".into(),
            author_name: format!("Sam {id}"),
            author_email: format!("{id}@example.com"),
            signing: Signing::default(),
            machine,
            position: u32::try_from(db.git_profiles().unwrap().len()).unwrap(),
            created_at: Timestamp(1),
            picture: ProfilePicture::Auto,
        };
        db.upsert_git_profile(&profile).unwrap();
        profile.id
    }

    fn connect(&self, profile: &GitProfileId, token: &str) -> (Result<u32, crate::runtime::CommandError>, Seen) {
        self.connect_to(profile, HostKind::Github, "https://GitHub.com/o/r", token)
    }

    /// Connects a host of `kind` with a token.
    fn connect_to(
        &self,
        profile: &GitProfileId,
        kind: HostKind,
        address: &str,
        token: &str,
    ) -> (Result<u32, crate::runtime::CommandError>, Seen) {
        let request = ConnectRequest {
            kind,
            address: address.into(),
            method: SignInMethod::Token,
            account: None,
            token: Some(token.into()),
            user: None,
            ssh_key_id: None,
            device: false,
        };
        let seen = Seen::default();
        let git = self.git();
        let started = self.ids.plan_connect(&git, profile, request).and_then(|plan| {
            let by = monolith_adapter_claude::structured::UserAction::clicked("git_host_connect");
            self.ids.start_flow(&self.f.rt, &self.f.view, plan, by, Box::new(seen.clone()))
        });
        (started, seen)
    }

    /// Signs a host in again.
    fn again(&self, host: &GitHostId, request: AgainRequest) -> (Result<u32, crate::runtime::CommandError>, Seen) {
        let seen = Seen::default();
        let git = self.git();
        let started = self.ids.plan_again(&git, host, request).and_then(|plan| {
            let by = monolith_adapter_claude::structured::UserAction::clicked("git_host_again");
            self.ids.start_flow(&self.f.rt, &self.f.view, plan, by, Box::new(seen.clone()))
        });
        (started, seen)
    }

    /// The row of a host as it is kept.
    fn row(&self, id: &GitHostId) -> GitHost {
        let all = self.f.rt.store.database().unwrap().git_hosts().unwrap();
        all.into_iter().find(|h| h.id == *id).unwrap()
    }

    fn hosts(&self, profile: &GitProfileId) -> Vec<GitHost> {
        let all = self.f.rt.store.database().unwrap().git_hosts().unwrap();
        all.into_iter().filter(|h| h.profile_id == *profile).collect()
    }

    fn kept(&self) -> String {
        std::fs::read_to_string(&self.creds).unwrap_or_default()
    }

    fn pick(&self, profile: &GitProfileId) {
        let repo = self.f.root_id();
        let changed = self.ids.set(&self.f.rt, &self.f.view, &repo, &IdentityChoice::Profile(profile.clone())).unwrap();
        assert!(changed.identity.drift.is_none());
    }

    /// The app's own identities ask the fixture, with the same programs beside git (none), for
    /// the whole test: they are kept as found an hour from now, since a loaded machine can take
    /// longer than the app keeps what it found, and a fresh look of its own (it has no stand-ins)
    /// would find this computer's real programs. `Instant::elapsed` of a later instant is zero.
    fn app_asks_the_fixture(&self) {
        let app = &self.f.rt.git_identities;
        *super::lock(&app.client) =
            Some(Arc::new(Client::with_test_root("0.0.0-test", &self.fixture.ca_der, &self.fixture.origin())));
        let found = Instant::now() + Duration::from_secs(3600);
        *super::lock(&app.tools) = Some((found, self.ids.tools(&self.git())));
    }

    fn local(&self) -> String {
        self.f.git(&self.f.repo, &["config", "--local", "--list"])
    }
}

fn host_row(profile: &GitProfileId, kind: HostKind, address: &str, method: SignInMethod, machine: bool) -> GitHost {
    GitHost {
        id: GitHostId::new(format!("{profile}-{address}")),
        profile_id: profile.clone(),
        kind,
        address: address.into(),
        method,
        machine_sign_in: machine,
        username: Some("sam".into()),
        user_id: Some("1".into()),
        credential_user: Some("sam".into()),
        commit_email: None,
        account_email: None,
        avatar: None,
        ssh: None,
        api: ApiAccess::Full,
        state: HostState::Connected,
        checked_at: None,
        position: 0,
    }
}

#[test]
fn a_host_offers_the_ways_that_are_on_this_computer() {
    let Some(h) = Hosted::new() else { return };
    let work = h.profile("work", false);
    let git = h.git();
    let options = h.ids.host_options(Some(&git), &work, HostKind::Github, "https://GitHub.com/o/r.git").unwrap();
    assert_eq!(options.address, "github.com");
    assert_eq!(options.methods, [SignInMethod::Token], "a token is kept by git's store helper");
    assert_eq!(options.default_method, Some(SignInMethod::Token));
    assert!(options.token_url.unwrap().starts_with("https://github.com/settings/tokens/new"));
    let server = h.ids.host_options(Some(&git), &work, HostKind::Bitbucket, "https://git.example.com/scm/p/r").unwrap();
    assert_eq!((server.address.as_str(), server.methods.as_slice()), ("git.example.com", &[SignInMethod::Token][..]));
    for (address, code) in
        [("http://github.com", "httpsOnly"), ("-x", "addressInvalid"), ("api.anthropic.com", "bannedHost")]
    {
        let e = h.ids.host_options(Some(&git), &work, HostKind::Github, address).unwrap_err();
        assert_eq!(e.code.as_deref(), Some(code), "{address}");
    }
    // Nothing keeps a token: nothing is offered.
    std::fs::write(h.f.tmp.path().join("gitconfig"), "[user]\n\tname = T\n\temail = t@x\n").unwrap();
    assert!(h.ids.host_options(Some(&git), &work, HostKind::Gitlab, "gitlab.example.com").unwrap().methods.is_empty());
    let e = h.connect(&work, "fake-sam-1").0.unwrap_err();
    assert_eq!(e.code.as_deref(), Some("methodUnavailable"));
}

#[test]
fn a_token_connects_its_profile_and_nothing_secret_is_left_where_it_should_not_be() {
    let Some(h) = Hosted::new() else { return };
    let work = h.profile("work", false);
    h.pick(&work);
    let (started, seen) = h.connect(&work, "fake-sam-31");
    started.unwrap();
    let SignInEvent::Done { host } = seen.end() else { panic!("{:?}", seen.all()) };
    assert_eq!(seen.all().first(), Some(&SignInEvent::Checking));
    assert_eq!((host.host.username.as_deref(), host.host.credential_user.as_deref()), (Some("sam"), Some("sam")));
    assert_eq!((host.host.state, host.host.machine_sign_in), (HostState::Connected, false));
    assert_eq!(h.hosts(&work), std::slice::from_ref(&host.host));
    // git's helper keeps it; the profile's repository now signs in in the profile's namespace.
    assert!(h.kept().contains("fake-sam-31"));
    let local = h.local();
    assert!(local.contains("credential.namespace=monolith-dev-work"), "{local}");
    // The same host again is refused; another sign-in waits for this one.
    assert_eq!(h.connect(&work, "fake-sam-32").0.unwrap_err().code.as_deref(), Some("hostExists"));
    // Not in the events, not in the database.
    let events = serde_json::to_string(&seen.all()).unwrap();
    assert!(!events.contains("fake-sam-31"), "{events}");
    let files = std::fs::read_dir(&h.db).unwrap();
    for file in files.flatten() {
        let bytes = std::fs::read(file.path()).unwrap_or_default();
        assert!(!bytes.windows(11).any(|w| w == b"fake-sam-31"), "{}", file.path().display());
    }
    let request = ConnectRequest {
        kind: HostKind::Github,
        address: "x".into(),
        method: SignInMethod::Token,
        account: None,
        token: Some("fake-sam-31".into()),
        user: None,
        ssh_key_id: None,
        device: false,
    };
    assert!(!format!("{request:?}").contains("fake-sam-31"));
    let again = AgainRequest { token: Some("fake-sam-31".into()), ..AgainRequest::default() };
    assert!(!format!("{again:?}").contains("fake-sam-31"));
    // A token nobody handed out is refused, and nothing is kept.
    let home = h.profile("home", false);
    let (started, seen) = h.connect(&home, "ghp_nobody");
    started.unwrap();
    assert_eq!(seen.end(), SignInEvent::Failed { code: "tokenRefused".into(), message: String::new() });
    assert!(h.hosts(&home).is_empty() && !h.kept().contains("ghp_nobody"));
}

#[test]
fn one_sign_in_at_a_time_and_cancel_ends_it_before_anything_is_kept() {
    let Some(h) = Hosted::new() else { return };
    h.fixture.route("/user", Route::Slow(Duration::from_secs(2)));
    let (work, home) = (h.profile("work", false), h.profile("home", false));
    let (first, seen) = h.connect(&work, "fake-slow-1");
    let first = first.unwrap();
    let second = h.connect(&home, "fake-sam-2").0.unwrap_err();
    assert_eq!(second.code.as_deref(), Some("signInRunning"));
    assert_eq!(
        h.ids.answer_flow(first + 1, SignInAnswer::UseActual).unwrap_err().kind,
        crate::runtime::CommandErrorKind::NotFound
    );
    h.ids.cancel_flow(first);
    assert!(h.connect(&home, "fake-sam-3").0.is_ok(), "the next one may start");
    std::thread::sleep(Duration::from_millis(300));
    assert!(
        !seen.all().iter().any(|e| matches!(e, SignInEvent::Done { .. } | SignInEvent::Failed { .. })),
        "{:?}",
        seen.all()
    );
    assert!(h.hosts(&work).is_empty() && !h.kept().contains("fake-slow-1"));
}

#[test]
fn a_host_row_changes_and_the_profiles_repositories_follow() {
    let Some(h) = Hosted::new() else { return };
    let work = h.profile("work", false);
    let row = host_row(&work, HostKind::Github, "github.com", SignInMethod::Token, false);
    h.f.rt.store.database().unwrap().upsert_git_host(&row).unwrap();
    h.pick(&work);
    assert!(h.local().contains("user.email=work@example.com"));
    let git = h.git();
    let patch = |p: GitHostPatch| h.ids.update_host(&git, &h.f.view, &row.id, &p);
    let saved =
        patch(GitHostPatch { commit_email: Some("1+sam@users.noreply.github.com".into()), ..Default::default() })
            .unwrap();
    assert_eq!(saved.profile.hosts[0].host.commit_email.as_deref(), Some("1+sam@users.noreply.github.com"));
    assert_eq!(saved.profile.hosts[0].commit_emails, ["1+sam@users.noreply.github.com"]);
    assert!(h.local().contains("user.email=1+sam@users.noreply.github.com"), "{}", h.local());
    patch(GitHostPatch { commit_email: Some(String::new()), ..Default::default() }).unwrap();
    assert!(h.local().contains("user.email=work@example.com"));
    let bad = patch(GitHostPatch { commit_email: Some("no".into()), ..Default::default() }).unwrap_err();
    assert_eq!(bad.code.as_deref(), Some("emailInvalid"));
    let gone = patch(GitHostPatch { method: Some(SignInMethod::CredentialManager), ..Default::default() }).unwrap_err();
    assert_eq!(gone.code.as_deref(), Some("methodUnavailable"));
    let view = serde_json::to_value(&saved.profile.hosts[0]).unwrap();
    assert!(view.get("commitEmails").is_some() && view.get("accountEmail").is_some(), "{view}");
}

/// "Default key" of an SSH host: the key it was given goes, SSH chooses again.
#[test]
fn an_ssh_host_goes_back_to_the_key_ssh_chooses() {
    let Some(h) = Hosted::new() else { return };
    let work = h.profile("work", false);
    let key = monolith_core::SshKeyRef { path: "C:/keys/id_ed25519_work".into(), fingerprint: "SHA256:k".into() };
    let row = GitHost {
        ssh: Some(monolith_core::SshAuth { user: "git".into(), port: Some(2222), key: Some(key) }),
        checked_at: Some(Timestamp(1)),
        ..host_row(&work, HostKind::Gitlab, "git.example.com", SignInMethod::SshKey, false)
    };
    h.put(&row);
    let git = h.git();
    let patch = GitHostPatch { key_id: Some(String::new()), ..Default::default() };
    let saved = h.ids.update_host(&git, &h.f.view, &row.id, &patch).unwrap();
    let ssh = saved.profile.hosts[0].host.ssh.clone().unwrap();
    assert_eq!((ssh.user.as_str(), ssh.port, ssh.key), ("git", Some(2222), None));
    // The next look is due: the sign-in is another one now.
    assert_eq!(h.row(&row.id).checked_at, None);
}

#[test]
fn a_look_at_a_sign_in_comes_at_most_every_five_minutes() {
    let Some(h) = Hosted::new() else { return };
    let work = h.profile("work", false);
    let (started, seen) = h.connect(&work, "fake-sam-41");
    started.unwrap();
    let SignInEvent::Done { host } = seen.end() else { panic!() };
    let git = h.git();
    assert_eq!(h.ids.check_host(&git, &host.host.id).unwrap().host.state, HostState::Connected);
    // Gone from the helper: not looked at again yet, then signed out.
    std::fs::write(&h.creds, "").unwrap();
    assert_eq!(h.ids.check_host(&git, &host.host.id).unwrap().host.state, HostState::Connected);
    let mut old = h.hosts(&work).remove(0);
    old.checked_at = Some(Timestamp(1));
    h.f.rt.store.database().unwrap().upsert_git_host(&old).unwrap();
    let looked = h.ids.check_host(&git, &host.host.id).unwrap();
    assert_eq!(looked.host.state, HostState::SignedOut);
    assert!(looked.host.checked_at.is_some_and(|t| t.0 > 1));
}

#[test]
fn disconnecting_and_removing_sign_out_only_what_the_profile_keeps_on_its_own() {
    let Some(h) = Hosted::new() else { return };
    let work = h.profile("work", false);
    let (started, seen) = h.connect(&work, "fake-sam-51");
    started.unwrap();
    let SignInEvent::Done { host } = seen.end() else { panic!() };
    let git = h.git();
    let saved = h.ids.disconnect(Some(&git), &h.f.view, &host.host.id).unwrap();
    assert!(saved.profile.hosts.is_empty() && !h.kept().contains("fake-sam-51"));
    // The user's own sign-in stays where it is.
    let machine = h.profile("machine", true);
    std::fs::write(&h.creds, "https://other:fake-sam-52@github.com\n").unwrap();
    let mine = host_row(&machine, HostKind::Github, "github.com", SignInMethod::Token, true);
    h.f.rt.store.database().unwrap().upsert_git_host(&mine).unwrap();
    assert!(h.ids.remove_plan(&machine).unwrap().sign_out.is_empty());
    h.ids.disconnect(Some(&git), &h.f.view, &mine.id).unwrap();
    assert!(h.kept().contains("fake-sam-52"), "Monolith forgets it, nothing else");
    // Removing a profile with "Sign out of" ends its own sign-ins.
    let (started, seen) = h.connect(&work, "fake-sam-53");
    started.unwrap();
    assert!(matches!(seen.end(), SignInEvent::Done { .. }));
    assert_eq!(h.ids.remove_plan(&work).unwrap().sign_out, ["github.com"]);
    h.ids.remove(Some(&git), &work, true).unwrap();
    assert!(!h.kept().contains("fake-sam-53") && h.kept().contains("fake-sam-52"));
}

#[test]
fn the_hosts_interface_gets_the_sign_in_for_one_call() {
    let Some(h) = Hosted::new() else { return };
    let work = h.profile("work", false);
    let (started, seen) = h.connect(&work, "fake-sam-61");
    started.unwrap();
    let SignInEvent::Done { host } = seen.end() else { panic!() };
    let git = h.git();
    let login = h
        .ids
        .api(&git, &host.host.id, |api| match api {
            HostApi::Https { client, auth } => {
                let base = monolith_hosts::api_base(host.host.kind, &host.host.address);
                client.get(&format!("{base}/user"), &auth).unwrap().json().unwrap()["login"]
                    .as_str()
                    .unwrap()
                    .to_string()
            }
            HostApi::Cli { cli, host } => panic!("a token is asked over HTTPS, not by {:?} for {host}", cli.kind),
        })
        .unwrap();
    assert_eq!(login, "sam");
    let mut only_git = h.hosts(&work).remove(0);
    only_git.api = ApiAccess::GitOnly;
    h.f.rt.store.database().unwrap().upsert_git_host(&only_git).unwrap();
    let e = h.ids.api(&git, &only_git.id, |_| ()).unwrap_err();
    assert_eq!(e.code.as_deref(), Some("hostScope"));
}

#[test]
fn pull_requests_are_asked_through_the_repositorys_sign_in_and_never_without_one() {
    use crate::git::views::{PrItemState, PrState};
    let Some(h) = Hosted::new() else { return };
    h.app_asks_the_fixture();
    let id = h.f.root_id();
    let before = h.fixture.requests();
    let list = crate::git::prs::list(&h.f.rt, &h.f.open(&id).unwrap(), true);
    assert_eq!(list.state, PrState::SignIn { host: "GitHub".into() });
    assert!(list.items.is_empty());
    assert_eq!(h.fixture.requests(), before, "no request without a sign-in");
    let work = h.profile("work", false);
    let (started, seen) = h.connect(&work, "fake-sam-81");
    started.unwrap();
    assert!(matches!(seen.end(), SignInEvent::Done { .. }));
    h.pick(&work);
    let o = h.f.open(&id).unwrap();
    let list = crate::git::prs::list(&h.f.rt, &o, true);
    assert_eq!(list.state, PrState::Ok);
    let states: Vec<(u32, PrItemState, bool)> =
        list.items.iter().map(|i| (i.number, i.state, i.same_repository)).collect();
    assert_eq!(states, [(57, PrItemState::Review, true), (55, PrItemState::Approved, true)]);
    assert!(list.items.iter().all(|i| i.remote == "origin"));
    let asked: Vec<_> = h.fixture.seen().into_iter().filter(|s| s.path == "/graphql").collect();
    assert_eq!(asked.len(), 1);
    assert_eq!(asked[0].authorization.as_deref(), Some("Bearer fake-sam-81"));
    // Kept a while: no request, unless the user asks.
    let n = h.fixture.requests();
    assert_eq!(crate::git::prs::list(&h.f.rt, &o, false), list);
    assert_eq!(h.fixture.requests(), n);
    // A sign-in that may read repositories only.
    let mut only_git = h.hosts(&work).remove(0);
    only_git.api = ApiAccess::GitOnly;
    h.f.rt.store.database().unwrap().upsert_git_host(&only_git).unwrap();
    let list = crate::git::prs::list(&h.f.rt, &o, true);
    assert_eq!(list.state, PrState::Scope { host: "GitHub".into() });
    assert_eq!(h.fixture.requests(), n, "it is not asked");
}

#[test]
fn authors_pictures_are_asked_through_the_repositorys_sign_in_kept_and_never_without_one() {
    use crate::git::views::{AvatarAsk, AvatarFace};
    let Some(h) = Hosted::new() else { return };
    h.app_asks_the_fixture();
    h.f.write("a.txt", "a\n");
    let commit = h.f.commit(&h.f.repo, "first");
    let id = h.f.root_id();
    let asks = || {
        ["sam@home.example", "kim@work.example"]
            .map(|email| AvatarAsk { email: email.into(), commit: commit.clone() })
            .to_vec()
    };
    let none = |email: &str| AvatarFace { email: email.into(), image: None };
    let before = h.fixture.requests();
    let found = crate::git::avatars::faces(&h.f.rt, &h.f.open(&id).unwrap(), asks());
    assert_eq!(found, [none("sam@home.example"), none("kim@work.example")]);
    assert_eq!(h.fixture.requests(), before, "no request without a sign-in");

    let work = h.profile("work", false);
    let (started, seen) = h.connect(&work, "fake-sam-71");
    started.unwrap();
    assert!(matches!(seen.end(), SignInEvent::Done { .. }));
    h.pick(&work);
    h.fixture.route(
        "/graphql",
        Route::json(
            r#"{"data":{"repository":{
                "c0":{"author":{"user":{"avatarUrl":"https://avatars.githubusercontent.com/u/7?v=4&s=64"}}},
                "c1":{"author":{"user":null}}}}}"#,
        ),
    );
    h.fixture.route(
        "/u/7?v=4&s=64",
        Route::Answer { status: 200, body: "GIF89a\u{1}\u{0}\u{1}\u{0}sam".into(), headers: Vec::new() },
    );
    let o = h.f.open(&id).unwrap();
    let found = crate::git::avatars::faces(&h.f.rt, &o, asks());
    let sam = AvatarFace {
        email: "sam@home.example".into(),
        image: Some("data:image/gif;base64,R0lGODlhAQABAHNhbQ==".into()),
    };
    assert_eq!(found, [sam.clone(), none("kim@work.example")]);
    let seen = h.fixture.seen();
    let question = seen.iter().find(|s| s.path == "/graphql").unwrap();
    assert_eq!(question.authorization.as_deref(), Some("Bearer fake-sam-71"));
    assert!(question.body.contains(&commit), "asked of the author's commit");
    let picture = seen.iter().find(|s| s.path.starts_with("/u/7")).unwrap();
    assert_eq!(picture.authorization, None, "the picture is read without the sign-in");
    // Kept: the next look asks nothing, and the folder names no address.
    let n = h.fixture.requests();
    assert_eq!(crate::git::avatars::faces(&h.f.rt, &o, asks()), [sam, none("kim@work.example")]);
    assert_eq!(h.fixture.requests(), n);
    let dir = crate::paths::avatars_dir(&h.f.rt.adapter.config().paths);
    let mut names: Vec<String> =
        std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    names.sort_by_key(|n| n.ends_with(".none"));
    assert_eq!(names.len(), 2);
    assert!(names[0].ends_with(".img") && names[1].ends_with(".none"), "{names:?}");
    assert!(names.iter().all(|n| !n.contains("example")));
}

#[test]
fn the_host_is_asked_about_an_authors_pushed_commit_not_one_only_here() {
    use crate::git::views::AvatarAsk;
    let Some(h) = Hosted::new() else { return };
    h.app_asks_the_fixture();
    let by = |message: &str| {
        h.f.git(&h.f.repo, &["commit", "-q", "--allow-empty", "--author=Sam <sam@home.example>", "-m", message]);
        h.f.head()
    };
    let pushed = by("pushed");
    h.f.git(&h.f.repo, &["update-ref", "refs/remotes/origin/main", &pushed]);
    let local = by("only here");
    let work = h.profile("work", false);
    let (started, seen) = h.connect(&work, "fake-sam-72");
    started.unwrap();
    assert!(matches!(seen.end(), SignInEvent::Done { .. }));
    h.pick(&work);
    h.fixture.route("/graphql", Route::json(r#"{"data":{"repository":{"c0":{"author":{"user":null}}}}}"#));
    let id = h.f.root_id();
    let o = h.f.open(&id).unwrap();
    let asks = |email: &str| vec![AvatarAsk { email: email.into(), commit: local.clone() }];
    crate::git::avatars::faces(&h.f.rt, &o, asks("Sam@Home.example"));
    let seen = h.fixture.seen();
    let question = seen.iter().rfind(|s| s.path == "/graphql").unwrap();
    assert!(question.body.contains(&pushed) && !question.body.contains(&local), "{}", question.body);
    // An author with nothing on the remote: the commit drawn.
    crate::git::avatars::faces(&h.f.rt, &o, asks("kim@work.example"));
    let seen = h.fixture.seen();
    let question = seen.iter().rfind(|s| s.path == "/graphql").unwrap();
    assert!(question.body.contains(&local), "{}", question.body);
}

/// Publish (Add a remote on "New repository" with the push ticked): the repository is made on the
/// profile's host, added, and the branch pushed there with an upstream; a name the host has is
/// refused and adds nothing.
#[test]
fn publish_makes_the_repository_on_the_profiles_host_and_pushes_there() {
    use crate::git::hosted;
    use crate::git::views::{GitOp, NewRemote, OpResult, RepoVisibility};
    let Some(h) = Hosted::new() else { return };
    h.app_asks_the_fixture();
    let work = h.profile("work", false);
    let (started, seen) = h.connect(&work, "fake-sam-91");
    started.unwrap();
    assert!(matches!(seen.end(), SignInEvent::Done { .. }));
    h.pick(&work);
    h.f.git(&h.f.repo, &["remote", "remove", "origin"]);
    let id = h.f.root_id();
    let o = h.f.open(&id).unwrap();
    let host = hosted::hosts(&h.f.rt, &o).hosts.first().cloned().unwrap();
    assert_eq!((host.name.as_str(), host.login.as_str()), ("GitHub", "sam"));
    // The new repository's address leads to a repository on disk here, never to the host.
    let bare = h.f.tmp.path().join("made.git");
    h.f.git(h.f.tmp.path(), &["init", "-q", "--bare", "-b", "main", bare.to_str().unwrap()]);
    let config = h.f.tmp.path().join("gitconfig");
    let mut own = std::fs::read_to_string(&config).unwrap();
    let url = bare.display().to_string().replace('\\', "/");
    own.push_str(&format!("[url \"{url}\"]\n\tinsteadOf = https://github.com/acme/proj.git\n"));
    std::fs::write(&config, own).unwrap();
    let made = r#"{"clone_url":"https://github.com/acme/proj.git","ssh_url":"git@github.com:acme/proj.git"}"#;
    h.fixture.route("/orgs/acme/repos", Route::Answer { status: 201, body: made.into(), headers: Vec::new() });
    h.fixture.route(
        "/user/repos",
        Route::Answer {
            status: 422,
            body: r#"{"errors":[{"message":"name already exists on this account"}]}"#.into(),
            headers: Vec::new(),
        },
    );
    let publish = |owner: &str| GitOp::RemoteCreate {
        to: NewRemote {
            host_id: host.host_id.clone(),
            owner: owner.into(),
            name: "proj".into(),
            description: String::new(),
            visibility: Some(RepoVisibility::Private),
            remote: "origin".into(),
            ssh: false,
            push: true,
        },
    };
    let taken = h.f.op(&id, publish("sam")).unwrap();
    let OpResult::Failed { failure, .. } = taken else { panic!("{taken:?}") };
    assert_eq!(failure.code, "repoExists");
    assert_eq!(h.f.git(&h.f.repo, &["remote"]), "", "nothing is added when nothing was made");
    let done = h.f.op(&id, publish("acme")).unwrap();
    assert!(matches!(done, OpResult::Done { .. }), "{done:?}");
    assert_eq!(h.f.git(&h.f.repo, &["config", "remote.origin.url"]), "https://github.com/acme/proj.git");
    assert_eq!(h.f.git(&h.f.repo, &["config", "branch.main.remote"]), "origin", "it follows what it pushed");
    assert_eq!(h.f.git(&bare, &["rev-parse", "main"]), h.f.head());
    let asked = h.fixture.seen().into_iter().find(|s| s.path == "/orgs/acme/repos").unwrap();
    assert_eq!(asked.authorization.as_deref(), Some("Bearer fake-sam-91"));
    assert!(asked.body.contains(r#""private":true"#));
}
/// Add a remote: the profile's host, the repositories its sign-in reaches (asked once in two
/// minutes), and Create and add, which pushes nothing unless asked.
#[test]
fn add_a_remote_lists_the_hosts_repositories_and_creates_one() {
    use crate::git::hosted;
    use crate::git::views::{GitOp, HostAccess, NewRemote, OpResult, RepoVisibility};
    let Some(h) = Hosted::new() else { return };
    h.app_asks_the_fixture();
    let work = h.profile("work", false);
    let (started, seen) = h.connect(&work, "fake-sam-93");
    started.unwrap();
    assert!(matches!(seen.end(), SignInEvent::Done { .. }));
    h.pick(&work);
    let id = h.f.root_id();
    let o = h.f.open(&id).unwrap();
    let hosts = hosted::hosts(&h.f.rt, &o);
    assert_eq!(hosts.profile.as_deref(), Some("WORK"));
    let host = hosts.hosts.first().cloned().unwrap();
    assert_eq!((host.name.as_str(), host.login.as_str(), host.access), ("GitHub", "sam", HostAccess::Ready));
    assert!(host.can_create);
    assert_eq!(host.visibilities, [RepoVisibility::Private, RepoVisibility::Public, RepoVisibility::Internal]);
    let list = r#"[{"name":"atlas","owner":{"login":"acme"},"private":false,"fork":true,
        "clone_url":"https://github.com/acme/atlas.git","ssh_url":"git@github.com:acme/atlas.git",
        "pushed_at":"2026-11-25T10:20:30Z","permissions":{"push":true}}]"#;
    let page = "/user/repos?affiliation=owner%2Ccollaborator%2Corganization_member&sort=pushed&per_page=100&page=1";
    h.fixture.route(page, Route::json(list));
    let found = hosted::repos(&h.f.rt, &o, &host.host_id, false).unwrap();
    assert_eq!(found.owners, ["sam", "acme"]);
    assert_eq!(found.repos.len(), 1);
    assert_eq!((found.repos[0].visibility, found.repos[0].fork), (RepoVisibility::Public, true));
    let asked = || h.fixture.seen().iter().filter(|s| s.path == page).count();
    assert_eq!(asked(), 1);
    hosted::repos(&h.f.rt, &o, &host.host_id, false).unwrap();
    assert_eq!(asked(), 1, "kept for two minutes");
    hosted::repos(&h.f.rt, &o, &host.host_id, true).unwrap();
    assert_eq!(asked(), 2, "asked again on Refresh");
    // A host of another profile is not asked.
    let other = GitHostId::new("elsewhere");
    assert_eq!(hosted::repos(&h.f.rt, &o, &other, false).unwrap_err().code.as_deref(), Some("invalid"));

    let made = r#"{"clone_url":"https://github.com/acme/proj.git","ssh_url":"git@github.com:acme/proj.git"}"#;
    h.fixture.route("/orgs/acme/repos", Route::Answer { status: 201, body: made.into(), headers: Vec::new() });
    let create = |remote: &str| GitOp::RemoteCreate {
        to: NewRemote {
            host_id: host.host_id.clone(),
            owner: "acme".into(),
            name: "proj".into(),
            description: "  Desktop cockpit ".into(),
            visibility: Some(RepoVisibility::Internal),
            remote: remote.into(),
            ssh: false,
            push: false,
        },
    };
    let taken = h.f.op(&id, create("origin"));
    assert_eq!(taken.unwrap_err().code.as_deref(), Some("remoteExists"));
    assert!(!h.fixture.seen().iter().any(|s| s.path == "/orgs/acme/repos"), "nothing is made under a taken name");
    let mut done = None;
    let started = h.f.runs.started_of(|| done = Some(h.f.op(&id, create("acme"))));
    let done = done.unwrap().unwrap();
    assert!(matches!(done, OpResult::Done { .. }), "{done:?}");
    assert_eq!(h.f.git(&h.f.repo, &["config", "remote.acme.url"]), "https://github.com/acme/proj.git");
    assert!(!started.iter().any(|(args, _)| args.iter().any(|a| a == "push")), "no push unless asked");
    let sent = h.fixture.seen().into_iter().find(|s| s.path == "/orgs/acme/repos").unwrap();
    assert!(sent.body.contains(r#""visibility":"internal""#), "{}", sent.body);
    assert!(sent.body.contains(r#""description":"Desktop cockpit""#), "{}", sent.body);
}

/// The push after Create and add signs in at the address that was just made, as the profile: its
/// sign-in is of that remote, which was not there when the operation began.
#[test]
fn publish_pushes_with_the_profiles_sign_in_at_the_new_address() {
    use crate::git::hosted;
    use crate::git::views::{GitOp, NewRemote, OpResult};
    let Some(h) = Hosted::new() else { return };
    h.app_asks_the_fixture();
    let work = h.profile("work", false);
    let (started, seen) = h.connect(&work, "fake-sam-92");
    started.unwrap();
    assert!(matches!(seen.end(), SignInEvent::Done { .. }));
    h.pick(&work);
    h.f.git(&h.f.repo, &["remote", "remove", "origin"]);
    let id = h.f.root_id();
    let host = hosted::hosts(&h.f.rt, &h.f.open(&id).unwrap()).hosts.first().cloned().unwrap();
    // Git reaches no host here: every request of it goes to a proxy that is not there.
    let gone = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let config = h.f.tmp.path().join("gitconfig");
    let own = std::fs::read_to_string(&config).unwrap() + &format!("[http]\n\tproxy = http://127.0.0.1:{gone}\n");
    std::fs::write(&config, own).unwrap();
    let made = r#"{"clone_url":"https://github.com/sam/proj.git","ssh_url":"git@github.com:sam/proj.git"}"#;
    h.fixture.route("/user/repos", Route::Answer { status: 201, body: made.into(), headers: Vec::new() });
    let to = NewRemote {
        host_id: host.host_id,
        owner: "sam".into(),
        name: "proj".into(),
        description: String::new(),
        visibility: None,
        remote: "origin".into(),
        ssh: false,
        push: true,
    };
    let mut result = None;
    let started = h.f.runs.started_of(|| result = Some(h.f.op(&id, GitOp::RemoteCreate { to })));
    let result = result.unwrap().unwrap();
    assert!(matches!(result, OpResult::Failed { .. }), "{result:?}");
    assert_eq!(h.f.git(&h.f.repo, &["config", "remote.origin.url"]), "https://github.com/sam/proj.git");
    let (_, env) = started.iter().find(|(args, _)| args.iter().any(|a| a == "push")).unwrap();
    let keys: Vec<&str> =
        env.iter().filter(|(k, _)| k.starts_with("GIT_CONFIG_KEY_")).map(|(_, v)| v.as_str()).collect();
    assert!(keys.contains(&"credential.https://github.com.helper"), "{keys:?}");
    assert!(keys.contains(&"credential.https://github.com.namespace"), "{keys:?}");
}
/// A profile has a host of a kind at an address once: another way to it is refused before any
/// program starts, and is "Sign in again" with that way, which keeps the row.
#[test]
fn a_host_is_connected_once_and_signs_in_another_way_in_place() {
    let Some(h) = Hosted::new() else { return };
    let work = h.profile("work", false);
    let key = GitHost {
        method: SignInMethod::SshKey,
        username: None,
        credential_user: None,
        api: ApiAccess::GitOnly,
        ssh: Some(monolith_core::SshAuth { user: "git".into(), port: None, key: None }),
        ..host_row(&work, HostKind::Github, "github.com", SignInMethod::SshKey, false)
    };
    h.put(&key);
    assert_eq!(h.connect(&work, "fake-sam-21").0.unwrap_err().code.as_deref(), Some("hostExists"));
    assert!(!h.kept().contains("fake-sam-21"), "nothing was kept");
    // "Sign in" for pull requests: the same row, with an access token now.
    let request = AgainRequest {
        token: Some("fake-sam-23".into()),
        method: Some(SignInMethod::Token),
        ..AgainRequest::default()
    };
    let (started, seen) = h.again(&key.id, request);
    started.unwrap();
    let SignInEvent::Done { host } = seen.end() else { panic!("{:?}", seen.all()) };
    assert_eq!(
        (host.host.id.clone(), host.host.method, host.host.state),
        (key.id.clone(), SignInMethod::Token, HostState::Connected)
    );
    assert_eq!(h.hosts(&work).len(), 1);
    assert!(h.kept().contains("fake-sam-23"));
}

/// Another way, or another account, ends the sign-in the profile had before on its own: nothing
/// else would end it later.
#[test]
fn the_sign_in_before_ends_when_another_one_takes_its_place() {
    let Some(h) = Hosted::new() else { return };
    h.with_ssh();
    let work = h.profile("work", false);
    let (started, seen) = h.connect(&work, "fake-sam-24");
    started.unwrap();
    let SignInEvent::Done { host } = seen.end() else { panic!("{:?}", seen.all()) };
    assert!(h.kept().contains("fake-sam-24"));
    // Another account's token, taken on the user's word: the one before goes.
    let request = AgainRequest { token: Some("fake-alex-25".into()), ..AgainRequest::default() };
    let (started, seen) = h.again(&host.host.id, request);
    let flow = started.unwrap();
    let until = Instant::now() + Duration::from_secs(30);
    while !seen.all().iter().any(|e| matches!(e, SignInEvent::OtherAccount { .. })) && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(seen.all().contains(&SignInEvent::OtherAccount { expected: "sam".into(), actual: "alex".into() }));
    h.ids.answer_flow(flow, SignInAnswer::UseActual).unwrap();
    let SignInEvent::Done { host } = seen.end() else { panic!("{:?}", seen.all()) };
    assert_eq!(host.host.credential_user.as_deref(), Some("alex"));
    assert!(h.kept().contains("fake-alex-25") && !h.kept().contains("fake-sam-24"), "{}", h.kept());
    // Another way: the token goes before the row waits for the new way's sign-in.
    let git = h.git();
    let patch = GitHostPatch { method: Some(SignInMethod::SshKey), ..Default::default() };
    let saved = h.ids.update_host(&git, &h.f.view, &host.host.id, &patch).unwrap();
    assert_eq!(
        (saved.profile.hosts[0].host.method, saved.profile.hosts[0].host.state),
        (SignInMethod::SshKey, HostState::SignedOut)
    );
    assert!(!h.kept().contains("fake-alex-25"), "{}", h.kept());
}

/// A look at a sign-in keeps only what it found, and only for the sign-in it looked at: a
/// change of the row made meanwhile stays.
#[test]
fn a_look_keeps_what_changed_while_it_ran() {
    let Some(h) = Hosted::new() else { return };
    let work = h.profile("work", false);
    let (started, seen) = h.connect(&work, "fake-sam-26");
    started.unwrap();
    let SignInEvent::Done { host } = seen.end() else { panic!("{:?}", seen.all()) };
    let id = host.host.id.clone();
    let mut old = h.row(&id);
    old.checked_at = Some(Timestamp(1));
    old.state = HostState::Unreachable;
    h.put(&old);
    h.fixture.route("/user", Route::Slow(Duration::from_secs(2)));
    let git = h.git();
    std::thread::scope(|s| {
        let look = s.spawn(|| h.ids.check_host(&git, &id).unwrap());
        std::thread::sleep(Duration::from_millis(500));
        let patch = GitHostPatch { commit_email: Some("work@example.org".into()), ..Default::default() };
        h.ids.update_host(&git, &h.f.view, &id, &patch).unwrap();
        let looked = look.join().unwrap();
        assert_eq!(looked.host.commit_email.as_deref(), Some("work@example.org"));
    });
    let row = h.row(&id);
    assert_eq!((row.commit_email.as_deref(), row.state), (Some("work@example.org"), HostState::Connected));
    // A sign-in that ran meanwhile wins over a look at the one before.
    let mut stale = row.clone();
    stale.checked_at = Some(Timestamp(2));
    stale.state = HostState::SignedOut;
    h.put(&stale);
    std::thread::scope(|s| {
        let look = s.spawn(|| h.ids.check_host(&git, &id).unwrap());
        std::thread::sleep(Duration::from_millis(500));
        h.f.rt.store.database().unwrap().update_git_host(&id, |r| r.checked_at = Some(Timestamp(3))).unwrap();
        look.join().unwrap();
    });
    assert_eq!(h.row(&id).state, HostState::SignedOut, "the look was of a sign-in that is gone");
}

/// The account of the user's other tools is the machine's sign-in's alone, and nothing of the
/// account before stays with it.
#[test]
fn an_account_is_picked_only_for_the_machines_sign_in() {
    let Some(h) = Hosted::new() else { return };
    let git = h.git();
    let work = h.profile("work", false);
    let own = host_row(&work, HostKind::Github, "github.com", SignInMethod::CredentialManager, false);
    h.put(&own);
    let patch = GitHostPatch { account: Some("sam".into()), ..Default::default() };
    let e = h.ids.update_host(&git, &h.f.view, &own.id, &patch).unwrap_err();
    assert_eq!(e.code.as_deref(), Some("accountUnknown"));
    // The machine's: who the account is comes from the host, its number with it; the address of
    // the account before is no commit e-mail of this one.
    let machine = h.profile("machine", true);
    let mine = GitHost {
        user_id: Some("999".into()),
        credential_user: Some("alex".into()),
        commit_email: Some("999+sam@users.noreply.github.com".into()),
        ..host_row(&machine, HostKind::Github, "github.com", SignInMethod::CredentialManager, true)
    };
    h.put(&mine);
    h.keep("https://alex:fake-alex-27@github.com");
    let patch = GitHostPatch { account: Some("alex".into()), ..Default::default() };
    let saved = h.ids.update_host(&git, &h.f.view, &mine.id, &patch).unwrap();
    let row = h.row(&mine.id);
    assert_eq!(
        (row.username.as_deref(), row.state, row.commit_email.as_deref()),
        (Some("alex"), HostState::Connected, None)
    );
    assert!(row.user_id.as_deref().is_some_and(|id| id != "999"), "{row:?}");
    let view = saved.profile.hosts.iter().find(|v| v.host.id == mine.id).unwrap();
    assert!(!view.commit_emails.iter().any(|e| e.starts_with("999+")), "{view:?}");
}

/// The Disconnect question says what disconnecting will do.
#[test]
fn disconnecting_is_said_before() {
    use super::hosts::HostSignOut;
    let Some(h) = Hosted::new() else { return };
    let git = h.git();
    let work = h.profile("work", false);
    let (started, seen) = h.connect(&work, "fake-sam-28");
    started.unwrap();
    let SignInEvent::Done { host } = seen.end() else { panic!("{:?}", seen.all()) };
    assert_eq!(h.ids.disconnect_plan(Some(&git), &host.host.id).unwrap(), HostSignOut::SignOut);
    let machine = h.profile("machine", true);
    let mine = host_row(&machine, HostKind::Github, "github.com", SignInMethod::Token, true);
    h.put(&mine);
    assert_eq!(h.ids.disconnect_plan(Some(&git), &mine.id).unwrap(), HostSignOut::Forget);
    let mut key = host_row(&machine, HostKind::Gitlab, "git.example.com", SignInMethod::SshKey, false);
    key.id = GitHostId::new("machine-key");
    h.put(&key);
    assert_eq!(h.ids.disconnect_plan(Some(&git), &key.id).unwrap(), HostSignOut::KeyStays);
    assert_eq!(
        h.ids.disconnect_plan(None, &host.host.id).unwrap(),
        HostSignOut::Forget,
        "without git nothing is signed out"
    );
}

/// A GitLab token is kept under its login, so that signing it out takes no other entry of the
/// host along: a helper without namespaces (`store`) keeps the machine's own one beside it.
#[test]
fn a_gitlab_token_signs_out_alone() {
    let Some(h) = Hosted::new() else { return };
    h.keep("https://sam:fake-sam-29@gitlab.com");
    let work = h.profile("work", false);
    let (started, seen) = h.connect_to(&work, HostKind::Gitlab, "gitlab.com", "fake-work-30");
    started.unwrap();
    let SignInEvent::Done { host } = seen.end() else { panic!("{:?}", seen.all()) };
    assert_eq!(host.host.credential_user.as_deref(), Some("work"));
    assert!(h.kept().contains("https://work:fake-work-30@gitlab.com"), "{}", h.kept());
    // The profile's runs ask for its own login.
    let git = h.git();
    let looked = h.ids.api(&git, &host.host.id, |api| match api {
        HostApi::Https { client, auth } => {
            let base = monolith_hosts::api_base(host.host.kind, &host.host.address);
            client.get(&format!("{base}/user"), &auth).unwrap().json().unwrap()["username"]
                .as_str()
                .unwrap()
                .to_string()
        }
        HostApi::Cli { .. } => panic!("a token is asked over HTTPS"),
    });
    assert_eq!(looked.unwrap(), "work");
    h.ids.disconnect(Some(&git), &h.f.view, &host.host.id).unwrap();
    assert!(h.kept().contains("https://sam:fake-sam-29@gitlab.com"), "the machine's own stays: {}", h.kept());
    assert!(!h.kept().contains("fake-work-30"));
}

/// A debug build without the stand-ins never hands a token to the real Credential Manager.
#[test]
fn a_debug_build_hands_no_token_to_the_real_manager() {
    if !cfg!(debug_assertions) {
        return;
    }
    let Some(h) = Hosted::new() else { return };
    let app = h.f.rt.adapter.config().paths.clone();
    let real = GitIdentities::new(&app, Arc::clone(&h.f.rt.store), h.f.rt.git.held());
    assert!(real.stand_ins.is_none());
    let git = h.git();
    let machine = h.profile("machine", true);
    let gitconfig = h.f.tmp.path().join("gitconfig");
    // The user's own `store` keeps it: offered.
    let options = real.host_options(Some(&git), &machine, HostKind::Github, "github.com").unwrap();
    assert!(options.methods.contains(&SignInMethod::Token), "{:?}", options.methods);
    // The user's own chain is Git Credential Manager: not in a debug build.
    std::fs::write(&gitconfig, "[user]\n\tname = T\n\temail = t@x\n[credential]\n\thelper = manager\n").unwrap();
    let options = real.host_options(Some(&git), &machine, HostKind::Github, "github.com").unwrap();
    assert!(
        !options.methods.contains(&SignInMethod::Token) && !options.methods.contains(&SignInMethod::CredentialManager)
    );
    let mine = host_row(&machine, HostKind::Github, "github.com", SignInMethod::Token, true);
    h.put(&mine);
    let before = h.row(&mine.id);
    assert_eq!(real.check_host(&git, &mine.id).unwrap().host, before, "no look through it");
    assert_eq!(
        real.sign_out_host(&git, &real.host_of(&mine.id).unwrap().0, &mine).unwrap(),
        monolith_git::signin::SignedOut::Forgotten
    );
}

/// An SSH key without a passphrase in the app's own SSH home, made by git's ssh-keygen.
fn key(h: &Hosted, name: &str) -> Option<PathBuf> {
    let git = h.git();
    let keygen = h.ids.tools(&git).ssh_keygen.clone()?;
    let dir = h.ids.ssh_home(&git).unwrap().join(".ssh");
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join(name);
    let made = std::process::Command::new(keygen)
        .args(["-q", "-t", "ed25519", "-N", "", "-C", "work@example.com", "-f"])
        .arg(&file)
        .stdin(std::process::Stdio::null())
        .status()
        .unwrap();
    made.success().then_some(file)
}

#[test]
fn a_profile_signs_with_a_key_that_signed_once() {
    let Some(h) = Hosted::new() else { return };
    let work = h.profile("work", false);
    h.pick(&work);
    let git = h.git();
    let none = h.ids.set_signing(&git, &h.f.view, &work, true, None).unwrap_err();
    assert_eq!(none.code.as_deref(), Some("keyNeeded"));
    let Some(file) = key(&h, "work_ed25519") else { return };
    let keys = h.ids.ssh_keys(&git).unwrap();
    assert_eq!(keys.len(), 1);
    assert!(h.ids.public_key(&git, &keys[0].fingerprint).unwrap().starts_with("ssh-ed25519 "));
    let listed = h.ids.signing_keys(&git, &work).unwrap();
    assert!(listed[0].obvious && !listed[0].current && listed[0].format == SigningFormat::Ssh, "{listed:?}");
    let saved = h.ids.set_signing(&git, &h.f.view, &work, true, None).unwrap();
    assert!(saved.profile.profile.signing.on);
    assert!(h.ids.signing_keys(&git, &work).unwrap()[0].current);
    let local = h.local();
    assert!(local.contains("commit.gpgsign=true") && local.contains("gpg.format=ssh"), "{local}");
    // A key whose private half is gone cannot sign: nothing changes.
    std::fs::remove_file(&file).unwrap();
    h.ids.set_signing(&git, &h.f.view, &work, false, None).unwrap();
    let failed = h.ids.set_signing(&git, &h.f.view, &work, true, Some(&keys[0].fingerprint)).unwrap_err();
    assert_eq!(failed.code.as_deref(), Some("signProbeFailed"));
    assert!(h.local().contains("commit.gpgsign=false"));
}

/// A secret is made in one place, crosses IPC once at the edge, and no log line takes one.
#[test]
fn secrets_are_made_in_one_place_and_never_logged() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let read = |p: &str| std::fs::read_to_string(root.join(p)).unwrap().replace("\r\n", "\n");
    let mut sources: Vec<(String, String)> = Vec::new();
    for dir in ["crates/monolith-git/src", "crates/monolith-hosts/src", "apps/desktop/src-tauri/src/git_profiles"] {
        for e in std::fs::read_dir(root.join(dir)).unwrap().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.ends_with(".rs") && !name.contains("tests") {
                let text = read(&format!("{dir}/{name}"));
                sources.push((
                    format!("{dir}/{name}"),
                    text.split("#[cfg(test)]\nmod tests {").next().unwrap().to_string(),
                ));
            }
        }
    }
    let with = |needle: &str| -> Vec<String> {
        let mut found: Vec<String> =
            sources.iter().filter(|(_, t)| t.contains(needle)).map(|(p, _)| p.clone()).collect();
        found.sort();
        found
    };
    assert_eq!(with("pub struct Secret"), ["crates/monolith-git/src/credential.rs"]);
    assert_eq!(with("Secret(text.into_bytes())"), ["crates/monolith-git/src/credential.rs"]);
    assert_eq!(
        with("Secret::from_typed("),
        [
            "apps/desktop/src-tauri/src/git_profiles/keychain.rs",
            "apps/desktop/src-tauri/src/git_profiles/signin.rs",
            "crates/monolith-hosts/src/client.rs",
            "crates/monolith-hosts/src/oauth.rs",
        ],
        "what the keychain holds, a token typed in the dialog, the header made of one, a token endpoint's \
         form and answer"
    );
    for (path, text) in &sources {
        for line in text.lines().filter(|l| l.contains("tracing::")) {
            for word in ["password", "token", "reveal", "secret", "credential.password"] {
                assert!(
                    !line.to_ascii_lowercase().contains(&format!("{word} =")) && !line.contains(".reveal()"),
                    "{path}: {line}"
                );
            }
        }
    }
}

/// The picture a profile stands with: a host's account's on the user's choice, a colour of the
/// rings, the generated one while the account's picture is not kept, and Auto again once that
/// host is disconnected.
#[test]
fn a_profiles_picture_is_chosen_and_falls_back_when_its_host_goes() {
    use sha2::Digest as _;
    let Some(h) = Hosted::new() else { return };
    let work = h.profile("work", false);
    let row = host_row(&work, HostKind::Github, "github.com", SignInMethod::Token, false);
    h.put(&row);
    let git = h.git();
    let patch = |picture: Option<ProfilePicture>, color: Option<&str>| super::profiles::GitProfilePatch {
        picture,
        color: color.map(str::to_string),
        ..Default::default()
    };
    let chosen = ProfilePicture::Host(row.id.clone());
    let saved = h.ids.update(Some(&git), &h.f.view, &work, &patch(Some(chosen.clone()), Some("#12877d"))).unwrap();
    assert_eq!((&saved.profile.profile.picture, saved.profile.profile.color.as_str()), (&chosen, "#12877d"));
    assert_eq!(saved.profile.photo, None, "no picture of the account is kept: the generated one stands");
    // A picture kept for the account stands for the profile.
    let key: String = sha2::Sha256::digest(b"github.com\naccount:sam").iter().map(|b| format!("{b:02x}")).collect();
    let dir = crate::paths::avatars_dir(&h.ids.paths);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(format!("{key}.img")), b"\x89PNG\r\n\x1a\nrest").unwrap();
    let listed = h.ids.saved(&work, Vec::new(), None).unwrap().profile;
    assert!(listed.hosts[0].picture.as_deref().is_some_and(|p| p.starts_with("data:image/png;base64,")));
    assert_eq!(listed.photo, listed.hosts[0].picture);
    assert_eq!(listed.hosts[0].keys_url, "https://github.com/settings/ssh/new");
    let generated = h.ids.update(Some(&git), &h.f.view, &work, &patch(Some(ProfilePicture::Generated), None)).unwrap();
    assert_eq!(generated.profile.photo, None);
    // What is no colour of the rings, or no host of the profile's, is refused.
    let refused = h.ids.update(Some(&git), &h.f.view, &work, &patch(None, Some("#ffffff"))).unwrap_err();
    assert_eq!(refused.code.as_deref(), Some("colorInvalid"));
    let other = ProfilePicture::Host(GitHostId::new("other"));
    assert!(h.ids.update(Some(&git), &h.f.view, &work, &patch(Some(other), None)).is_err());
    // The account it chose goes: Auto again.
    h.ids.update(Some(&git), &h.f.view, &work, &patch(Some(chosen), None)).unwrap();
    h.ids.disconnect(Some(&git), &h.f.view, &row.id).unwrap();
    let after = h.f.rt.store.database().unwrap().git_profiles().unwrap();
    assert_eq!(after.iter().find(|p| p.id == work).map(|p| &p.picture), Some(&ProfilePicture::Auto));
}

// ---- Monolith's own browser sign-in ----

use monolith_hosts::oauth::{App, Tokens};

impl Hosted {
    /// git's helper is a keychain's (a stand-in by that name that keeps in the test's file), and
    /// Monolith has apps for github.com and gitlab.com; the browser goes where the stand-in
    /// host's page sends it.
    fn with_browser(&self, github_secret: Option<&str>) {
        let bin = self.f.tmp.path().join("helpers");
        std::fs::create_dir_all(&bin).unwrap();
        let helper = bin.join("git-credential-osxkeychain");
        let creds = self.creds.display().to_string().replace('\\', "/");
        std::fs::write(&helper, format!("#!/bin/sh\nexec git credential-store --file '{creds}' \"$@\"\n")).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&helper, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let path = helper.display().to_string().replace('\\', "/");
        std::fs::write(
            self.f.tmp.path().join("gitconfig"),
            format!("[user]\n\tname = Test\n\temail = test@example.invalid\n[credential]\n\thelper = \"!'{path}'\"\n"),
        )
        .unwrap();
        *super::lock(&self.ids.browser.apps) = vec![
            App::with_client(HostKind::Github, "gh-id", github_secret).unwrap(),
            App::with_client(HostKind::Gitlab, "lab-id", None).unwrap(),
        ];
        self.browse_as("sam");
    }

    /// The browser authorizes the app as `login`.
    fn browse_as(&self, login: &'static str) {
        *super::lock(&self.ids.browser.opener) = Some(Box::new(move |page: &str| {
            let back = fake_git_tools::oauth::authorize_target(page).unwrap();
            let back = back.replace("code=fakecode-sam-", &format!("code=fakecode-{login}-"));
            std::thread::spawn(move || {
                use std::io::{Read, Write};
                let rest = back.strip_prefix("http://").unwrap();
                let (authority, path) = rest.split_at(rest.find('/').unwrap());
                let mut stream = std::net::TcpStream::connect(authority).unwrap();
                write!(stream, "GET {path} HTTP/1.1\r\nHost: {authority}\r\n\r\n").unwrap();
                let mut answer = String::new();
                let _ = stream.read_to_string(&mut answer);
            });
        }));
    }

    fn connect_browser(&self, profile: &GitProfileId, kind: HostKind, address: &str) -> Seen {
        let request = ConnectRequest {
            kind,
            address: address.into(),
            method: SignInMethod::Browser,
            account: None,
            token: None,
            user: None,
            ssh_key_id: None,
            device: false,
        };
        let seen = Seen::default();
        let git = self.git();
        let plan = self.ids.plan_connect(&git, profile, request).unwrap();
        let by = monolith_adapter_claude::structured::UserAction::clicked("git_host_connect");
        self.ids.start_flow(&self.f.rt, &self.f.view, plan, by, Box::new(seen.clone())).unwrap();
        seen
    }

    fn tokens(&self, host: &GitHostId) -> Option<Tokens> {
        let kept = self.ids.keychain.read(&super::keychain::entry_of(host)).unwrap()?;
        Tokens::from_secret(&kept)
    }
}

#[test]
fn the_browser_sign_in_is_offered_with_an_app_and_a_keychain_helper_only() {
    let Some(h) = Hosted::new() else { return };
    let work = h.profile("work", false);
    let git = h.git();
    let methods = |kind, address| h.ids.host_options(Some(&git), &work, kind, address).unwrap().methods;
    // This build has no app (the ids are placeholders): no browser sign-in.
    assert_eq!(methods(HostKind::Github, "github.com"), [SignInMethod::Token]);
    h.with_browser(Some("gh-secret"));
    assert_eq!(methods(HostKind::Github, "github.com"), [SignInMethod::Browser, SignInMethod::Token]);
    assert_eq!(methods(HostKind::Gitlab, "gitlab.com")[0], SignInMethod::Browser);
    // A server of one's own, or Bitbucket without an app, keeps today's ways.
    assert_eq!(methods(HostKind::Github, "code.example.com"), [SignInMethod::Token]);
    assert_eq!(methods(HostKind::Bitbucket, "bitbucket.org"), [SignInMethod::Token]);
    // The user's own sign-in goes to every helper of their chain: each keeps it in the key store.
    let me = h.profile("me", true);
    let mine = |kind, address| h.ids.host_options(Some(&git), &me, kind, address).unwrap().methods;
    assert_eq!(mine(HostKind::Github, "github.com")[0], SignInMethod::Browser);
    let config = h.f.tmp.path().join("gitconfig");
    let with_file = format!("{}\thelper = store\n", std::fs::read_to_string(&config).unwrap());
    std::fs::write(&config, with_file).unwrap();
    assert!(!mine(HostKind::Github, "github.com").contains(&SignInMethod::Browser));
    assert_eq!(methods(HostKind::Github, "github.com")[0], SignInMethod::Browser, "a profile's own pins one");
    // git's `store` keeps a file: the browser sign-in's token never goes there.
    std::fs::write(
        h.f.tmp.path().join("gitconfig"),
        format!("[credential]\n\thelper = \"store --file '{}'\"\n", h.creds.display().to_string().replace('\\', "/")),
    )
    .unwrap();
    assert_eq!(methods(HostKind::Github, "github.com"), [SignInMethod::Token]);
}

#[test]
fn a_browser_sign_in_keeps_its_tokens_in_the_keychain_and_hands_git_the_access_token() {
    let Some(h) = Hosted::new() else { return };
    h.with_browser(Some("gh-secret"));
    let work = h.profile("work", false);
    h.pick(&work);
    let seen = h.connect_browser(&work, HostKind::Github, "github.com");
    let SignInEvent::Done { host } = seen.end() else { panic!("{:?}", seen.all()) };
    assert_eq!(seen.all()[..2], [SignInEvent::Browser, SignInEvent::Checking]);
    let row = host.host.clone();
    assert_eq!((row.method, row.state, row.api), (SignInMethod::Browser, HostState::Connected, ApiAccess::Full));
    assert_eq!((row.username.as_deref(), row.credential_user.as_deref()), (Some("sam"), Some("sam")));
    // The keychain holds the tokens; git's helper the access token alone.
    let tokens = h.tokens(&row.id).unwrap();
    let access = tokens.access.reveal().to_string();
    let refresh = tokens.refresh.as_ref().unwrap().reveal().to_string();
    assert!(access.starts_with("fake-sam-") && refresh.starts_with("fakerefresh-sam-"));
    assert_eq!(h.keychain.names(), [format!("host:{}", row.id)]);
    let kept = h.kept();
    assert!(kept.contains(&access) && !kept.contains(&refresh), "{kept}");
    // The profile's repository asks that helper, by the account's name.
    let local = h.local();
    assert!(local.contains("git-credential-osxkeychain") && local.contains("username=sam"), "{local}");
    // Not in the events, the database or the app's folder.
    let events = serde_json::to_string(&seen.all()).unwrap();
    assert!(!events.contains(&access) && !events.contains(&refresh));
    for dir in [h.db.clone(), h.ids.paths.git()] {
        for file in std::fs::read_dir(&dir).unwrap().flatten().filter(|f| f.path().is_file()) {
            let bytes = std::fs::read(file.path()).unwrap_or_default();
            for secret in [&access, &refresh] {
                assert!(!bytes.windows(secret.len()).any(|w| w == secret.as_bytes()), "{}", file.path().display());
            }
        }
    }
    // The interface is asked with it.
    let git = h.git();
    let asked = h.ids.api(&git, &row.id, |api| matches!(api, HostApi::Https { .. })).unwrap();
    assert!(asked);
    // Disconnecting deletes the entry and takes git's copy back.
    h.ids.disconnect(Some(&git), &h.f.view, &row.id).unwrap();
    assert!(h.keychain.names().is_empty());
    assert!(!h.kept().contains(&access), "{}", h.kept());
}

#[test]
fn github_without_a_secret_shows_a_code() {
    let Some(h) = Hosted::new() else { return };
    h.with_browser(None);
    let work = h.profile("work", false);
    let seen = h.connect_browser(&work, HostKind::Github, "github.com");
    let SignInEvent::Done { host } = seen.end() else { panic!("{:?}", seen.all()) };
    assert_eq!(
        seen.all()[0],
        SignInEvent::Code { code: "WDJB-MJHT".into(), url: "https://github.com/login/device".into() }
    );
    assert!(h.tokens(&host.host.id).is_some());
}

#[test]
fn a_gitlab_token_is_renewed_before_use_and_a_refused_renewal_signs_the_host_out() {
    let Some(h) = Hosted::new() else { return };
    h.with_browser(None);
    let work = h.profile("work", false);
    let seen = h.connect_browser(&work, HostKind::Gitlab, "gitlab.com");
    let SignInEvent::Done { host } = seen.end() else { panic!("{:?}", seen.all()) };
    let id = host.host.id.clone();
    assert_eq!(host.host.credential_user.as_deref(), Some("oauth2"));
    let first = h.tokens(&id).unwrap();
    assert!(first.expires_at.is_some() && first.renewable());
    // It ends in a minute: the next request renews it, and git gets the new one.
    let ending = |refresh: &str| Tokens {
        access: monolith_git::credential::Secret::from_typed(first.access.reveal().to_string()),
        refresh: Some(monolith_git::credential::Secret::from_typed(refresh.to_string())),
        expires_at: Some(monolith_adapter_claude::session::now().0 / 1000 + 60),
        scopes: first.scopes.clone(),
    };
    let entry = super::keychain::entry_of(&id);
    h.ids.keychain.write(&entry, &ending("fakerefresh-sam-90").to_secret()).unwrap();
    let git = h.git();
    h.ids.api(&git, &id, |_| ()).unwrap();
    let renewed = h.tokens(&id).unwrap();
    assert_ne!(renewed.access.reveal(), first.access.reveal());
    assert_ne!(renewed.refresh.as_ref().unwrap().reveal(), "fakerefresh-sam-90", "rotated");
    assert!(h.kept().contains(renewed.access.reveal()), "{}", h.kept());
    // A token that does not end soon is not renewed.
    h.ids.api(&git, &id, |_| ()).unwrap();
    assert_eq!(h.tokens(&id).unwrap().access.reveal(), renewed.access.reveal());
    // The host refuses the renewal: the host is signed out, and "Sign in again" is what is left.
    h.fixture.route(
        "/oauth/token",
        Route::Answer { status: 400, body: r#"{"error":"invalid_grant"}"#.into(), headers: Vec::new() },
    );
    h.ids.keychain.write(&entry, &ending("fakerefresh-sam-91").to_secret()).unwrap();
    let e = h.ids.api(&git, &id, |_| ()).unwrap_err();
    assert_eq!(e.code.as_deref(), Some("authNeeded"));
    assert_eq!(h.row(&id).state, HostState::SignedOut);
}

#[test]
fn signing_in_again_as_another_account_keeps_the_new_tokens_and_ends_the_old_sign_in() {
    let Some(h) = Hosted::new() else { return };
    h.with_browser(Some("gh-secret"));
    let work = h.profile("work", false);
    let seen = h.connect_browser(&work, HostKind::Github, "github.com");
    let SignInEvent::Done { host } = seen.end() else { panic!("{:?}", seen.all()) };
    let id = host.host.id.clone();
    let old = h.tokens(&id).unwrap().access.reveal().to_string();
    // Sign in again; the browser comes back as kim, and the user takes kim.
    h.browse_as("kim");
    let (started, seen) = h.again(&id, AgainRequest::default());
    let flow = started.unwrap();
    let until = Instant::now() + Duration::from_secs(30);
    while !seen.all().iter().any(|e| matches!(e, SignInEvent::OtherAccount { .. })) {
        assert!(Instant::now() < until, "{:?}", seen.all());
        std::thread::sleep(Duration::from_millis(20));
    }
    h.ids.answer_flow(flow, SignInAnswer::UseActual).unwrap();
    let SignInEvent::Done { host } = seen.end() else { panic!("{:?}", seen.all()) };
    assert_eq!((host.host.username.as_deref(), host.host.credential_user.as_deref()), (Some("kim"), Some("kim")));
    let new = h.tokens(&id).expect("the new tokens are kept").access.reveal().to_string();
    assert!(new.starts_with("fake-kim-"), "{new}");
    let kept = h.kept();
    assert!(kept.contains(&new) && !kept.contains(&old), "sam's copy went from git's helper: {kept}");
}
