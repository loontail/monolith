//! The sign-in flows of docs/design/redesign/git-profiles.md 6.10 and 6.11 against the
//! stand-ins and the hosts' fixture: every method, two profiles on one host, signing out without
//! taking another folder's sign-in along, Cancel, another account, keys and signing.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use fake_git_tools::host::HostFixture;
use monolith_core::{
    ApiAccess, GitHost, GitHostId, GitProfile, GitProfileId, HostKind, HostState, HostUser, SignInMethod, Signing,
    SigningFormat, SigningKey, SshAuth, Timestamp,
};
use monolith_git::credential::{CredentialAsk, chain};
use monolith_git::keys::namespace;
use monolith_git::signin::{
    FlowAnswer, FlowEvent, FlowIo, SignedOut, Start, Target, Verifier, VerifyAuth, check, sign_in, sign_out,
};
use monolith_git::ssh::Ssh;
use monolith_git::{ActAs, CancelToken, Config, Git, Tools, signing};
use monolith_hosts::{Auth, Client, current_user};

const GCM: &str = env!("CARGO_BIN_EXE_fake-gcm");
const ASKPASS: &str = env!("CARGO_BIN_EXE_fake-askpass");

/// A git with nothing of the user's: its own settings, home and store.
struct Bench {
    tmp: tempfile::TempDir,
    fixture: HostFixture,
}

impl Bench {
    fn new() -> Bench {
        let tmp = tempfile::tempdir().unwrap();
        for dir in ["home", "git", "work"] {
            std::fs::create_dir_all(tmp.path().join(dir)).unwrap();
        }
        let helper = format!("!'{}'", GCM.replace('\\', "/"));
        std::fs::write(tmp.path().join("gitconfig"), format!("[credential]\n\thelper = \"{helper}\"\n")).unwrap();
        Bench { tmp, fixture: HostFixture::with_fakes() }
    }

    fn home(&self) -> PathBuf {
        self.tmp.path().join("home")
    }

    fn cwd(&self) -> PathBuf {
        self.tmp.path().join("work")
    }

    fn store(&self) -> PathBuf {
        self.tmp.path().join("store.json")
    }

    /// The git of one run, with the stand-ins' knobs.
    fn git(&self, knobs: &[(&str, &str)]) -> Option<Git> {
        let ours = ["GIT_", "GCM_", "FAKE_", "GH_", "GLAB_", "SSH_", "HOME"];
        let mut env: Vec<(String, String)> =
            std::env::vars().filter(|(k, _)| !ours.iter().any(|p| k.to_ascii_uppercase().starts_with(p))).collect();
        let fixed = [
            ("GIT_CONFIG_GLOBAL", self.tmp.path().join("gitconfig").display().to_string()),
            ("GIT_CONFIG_NOSYSTEM", "1".to_string()),
            ("FAKE_GIT_TOOLS_STORE", self.store().display().to_string()),
            ("HOME", self.home().display().to_string()),
        ];
        env.extend(fixed.into_iter().map(|(k, v)| (k.to_string(), v)));
        env.extend(knobs.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())));
        Git::discover(env).ok()
    }

    fn tools(&self, git: &Git) -> Tools {
        Tools::find(git, Some(Path::new(GCM).parent().unwrap()))
    }

    fn act(&self, id: &str, machine: bool) -> ActAs {
        let id = GitProfileId::new(id);
        ActAs {
            hosts: Vec::new(),
            dir: self.tmp.path().join("git").join(id.as_str()),
            namespace: namespace(&id, true),
            profile: GitProfile {
                label: id.to_string(),
                id,
                color: String::new(),
                author_name: "Sam".into(),
                author_email: "sam@example.com".into(),
                signing: Signing::default(),
                machine,
                position: 0,
                created_at: Timestamp(0),
            },
        }
    }

    fn verifier(&self) -> Hosts {
        Hosts(Client::with_test_root("0.0.0-test", &self.fixture.ca_der, &self.fixture.origin()))
    }

    fn write_store(&self, json: &str) {
        std::fs::write(self.store(), json).unwrap();
    }
}

fn host(act: &ActAs, kind: HostKind, address: &str, method: SignInMethod) -> GitHost {
    GitHost {
        id: GitHostId::new(format!("{}-{address}", act.profile.id)),
        profile_id: act.profile.id.clone(),
        kind,
        flavour: None,
        address: address.into(),
        method,
        machine_sign_in: act.profile.machine,
        username: None,
        user_id: None,
        credential_user: None,
        commit_email: None,
        account_email: None,
        ssh: None,
        api: ApiAccess::Unknown,
        state: HostState::Connected,
        checked_at: None,
        position: 0,
    }
}

/// The hosts, through monolith-hosts.
struct Hosts(Client);

impl Verifier for Hosts {
    fn verify(&self, host: &GitHost, auth: VerifyAuth<'_>) -> Result<HostUser, String> {
        let auth = match auth {
            VerifyAuth::Bearer(s) => Auth::Bearer(s),
            VerifyAuth::Basic(u, s) => Auth::Basic(u, s),
        };
        current_user(&self.0, host.kind, &host.address, &auth).map_err(|e| e.code().to_string())
    }
}

/// The user: what was shown, and the answers given in order (`None`: Cancel).
#[derive(Default)]
struct User {
    seen: Mutex<Vec<FlowEvent>>,
    answers: Mutex<VecDeque<Option<FlowAnswer>>>,
    cancel: CancelToken,
}

impl User {
    fn answering(answers: Vec<Option<FlowAnswer>>) -> User {
        User { answers: Mutex::new(answers.into()), ..User::default() }
    }

    fn seen(&self) -> Vec<FlowEvent> {
        self.seen.lock().unwrap().clone()
    }
}

impl FlowIo for User {
    fn event(&self, event: FlowEvent) {
        self.seen.lock().unwrap().push(event);
    }

    fn answer(&self) -> Option<FlowAnswer> {
        let next = self.answers.lock().unwrap().pop_front().flatten();
        if next.is_none() {
            self.cancel.cancel();
        }
        next
    }

    fn cancel(&self) -> &CancelToken {
        &self.cancel
    }
}

/// Everything a sign-in needs, borrowed.
struct Run<'a> {
    b: &'a Bench,
    git: Git,
    tools: Tools,
    user: Config,
}

impl<'a> Run<'a> {
    fn new(b: &'a Bench, knobs: &[(&str, &str)]) -> Option<Run<'a>> {
        let git = b.git(knobs)?;
        let tools = b.tools(&git);
        let user = git.user_config(&b.cwd()).unwrap();
        Some(Run { b, git, tools, user })
    }

    fn target<'t>(&'t self, act: &'t ActAs, host: &'t GitHost, home: &'t Path, cwd: &'t Path) -> Target<'t> {
        Target {
            git: &self.git,
            tools: &self.tools,
            act,
            host,
            user: &self.user,
            cwd,
            home: Some(home),
            parent: None,
            askpass: Some(Path::new(ASKPASS)),
        }
    }

    /// Signs `host` of `act` in.
    fn sign_in(&self, act: &ActAs, host: &GitHost, start: Start, user: &User) -> Result<GitHost, String> {
        let mut act = act.clone();
        act.hosts.retain(|h| h.id != host.id);
        act.hosts.push(host.clone());
        let (home, cwd) = (self.b.home(), self.b.cwd());
        let t = self.target(&act, host, &home, &cwd);
        sign_in(&t, start, user, &self.b.verifier()).map(|d| d.host).map_err(|e| e.code)
    }

    /// The token git's helpers give `host` of `act`, asked without a question.
    fn kept(&self, act: &ActAs, host: &GitHost) -> Option<String> {
        let mut act = act.clone();
        act.hosts.retain(|h| h.id != host.id);
        act.hosts.push(host.clone());
        let identity = chain(&self.user, &act, host, &self.tools, false);
        let found = self.git.credential_fill(&self.b.cwd(), &CredentialAsk::for_host(host), &identity).unwrap();
        found.map(|c| c.password.reveal().to_string())
    }

    fn check(&self, act: &ActAs, host: &GitHost) -> HostState {
        let (home, cwd) = (self.b.home(), self.b.cwd());
        check(&self.target(act, host, &home, &cwd), &self.b.verifier()).state
    }

    fn sign_out(&self, act: &ActAs, host: &GitHost, others: &[Option<PathBuf>]) -> SignedOut {
        let (home, cwd) = (self.b.home(), self.b.cwd());
        sign_out(&self.target(act, host, &home, &cwd), others).unwrap()
    }
}

fn connect() -> Start {
    Start::Connect { token: None, user: None, account: None, device: false, key: None, check: None }
}

fn typed(token: &str, user: Option<&str>) -> Start {
    let token = Some(monolith_git::credential::Secret::from_typed(token.to_string()));
    Start::Connect { token, user: user.map(str::to_string), account: None, device: false, key: None, check: None }
}

#[test]
fn github_through_the_manager_two_profiles_apart_and_signed_out_alone() {
    let b = Bench::new();
    let (Some(sam), Some(alex)) =
        (Run::new(&b, &[("FAKE_GCM_ANSWER", "sam:*")]), Run::new(&b, &[("FAKE_GCM_ANSWER", "alex:*")]))
    else {
        return;
    };
    let (work, home) = (b.act("work", false), b.act("home", false));
    let user = User::default();
    let at_work = sam
        .sign_in(&work, &host(&work, HostKind::Github, "github.com", SignInMethod::CredentialManager), connect(), &user)
        .unwrap();
    assert_eq!(user.seen(), [FlowEvent::Browser, FlowEvent::Checking]);
    assert_eq!((at_work.username.as_deref(), at_work.credential_user.as_deref()), (Some("sam"), Some("sam")));
    assert!(!at_work.machine_sign_in && at_work.user_id.is_some() && at_work.api == ApiAccess::Full);
    let at_home = alex
        .sign_in(
            &home,
            &host(&home, HostKind::Github, "github.com", SignInMethod::CredentialManager),
            connect(),
            &User::default(),
        )
        .unwrap();
    assert_eq!(at_home.username.as_deref(), Some("alex"));
    // Each profile's runs get its own sign-in.
    let (w, h) = (sam.kept(&work, &at_work).unwrap(), sam.kept(&home, &at_home).unwrap());
    assert!(w.starts_with("fake-sam-") && h.starts_with("fake-alex-"), "{w} {h}");
    // The user's own account in git's namespace, beside them.
    let machine = b.act("machine", true);
    let mine = alex
        .sign_in(
            &machine,
            &host(&machine, HostKind::Github, "github.com", SignInMethod::CredentialManager),
            connect(),
            &User::default(),
        )
        .unwrap();
    assert!(mine.machine_sign_in);
    // Signing one out leaves the others signed in.
    assert_eq!(sam.sign_out(&work, &at_work, &[]), SignedOut::Done);
    assert_eq!(sam.kept(&work, &at_work), None);
    assert_eq!(sam.check(&work, &at_work), HostState::SignedOut);
    assert!(sam.kept(&home, &at_home).is_some() && sam.kept(&machine, &mine).is_some());
    assert_eq!(sam.check(&home, &at_home), HostState::Connected);
    assert_eq!(sam.sign_out(&machine, &mine, &[]), SignedOut::Forgotten, "the user's own sign-in is never erased");
    assert!(sam.kept(&machine, &mine).is_some());
}

#[test]
fn an_account_already_signed_in_is_used_as_it_is_and_another_one_is_named() {
    let b = Bench::new();
    let Some(sam) = Run::new(&b, &[("FAKE_GCM_ANSWER", "sam:*")]) else { return };
    let machine = b.act("machine", true);
    let own = sam
        .sign_in(
            &machine,
            &host(&machine, HostKind::Github, "github.com", SignInMethod::CredentialManager),
            connect(),
            &User::default(),
        )
        .unwrap();
    // A profile of its own takes the account the user's other tools have, without a sign-in.
    let work = b.act("work", false);
    let user = User::default();
    let start =
        Start::Connect { token: None, user: None, account: Some("sam".into()), device: false, key: None, check: None };
    let taken = sam
        .sign_in(&work, &host(&work, HostKind::Github, "github.com", SignInMethod::CredentialManager), start, &user)
        .unwrap();
    assert!(taken.machine_sign_in && taken.credential_user.as_deref() == Some("sam"));
    assert_eq!(user.seen(), [FlowEvent::Checking], "no browser");
    assert_eq!(sam.kept(&work, &taken), sam.kept(&machine, &own));
    // Signing in again as somebody else is said; Cancel keeps it as it was.
    let Some(alex) = Run::new(&b, &[("FAKE_GCM_ANSWER", "alex:*")]) else { return };
    let mut first = host(&work, HostKind::Github, "github.com", SignInMethod::CredentialManager);
    first.machine_sign_in = false;
    let first = sam.sign_in(&work, &first, connect(), &User::default()).unwrap();
    let user = User::answering(vec![None]);
    assert_eq!(
        alex.sign_in(&work, &first, Start::Again { token: None, device: false }, &user).unwrap_err(),
        "cancelled"
    );
    assert!(user.seen().contains(&FlowEvent::OtherAccount { expected: "sam".into(), actual: "alex".into() }));
    let user = User::answering(vec![Some(FlowAnswer::UseActual)]);
    let now = alex.sign_in(&work, &first, Start::Again { token: None, device: false }, &user).unwrap();
    assert_eq!(now.credential_user.as_deref(), Some("alex"));
    // Two accounts, and the sign-in brought no new one: which.
    let user = User::answering(vec![Some(FlowAnswer::Account("sam".into()))]);
    let chosen = sam.sign_in(&work, &first, connect(), &user).unwrap();
    let asked = user.seen().into_iter().find_map(|e| match e {
        FlowEvent::ChooseAccount { mut accounts } => {
            accounts.sort();
            Some(accounts)
        }
        _ => None,
    });
    assert_eq!(asked, Some(vec!["alex".to_string(), "sam".to_string()]));
    assert_eq!(chosen.credential_user.as_deref(), Some("sam"));
}

#[test]
fn other_hosts_through_the_manager() {
    let b = Bench::new();
    let Some(r) = Run::new(&b, &[("FAKE_GCM_ANSWER", "sam:*")]) else { return };
    let work = b.act("work", false);
    // GitLab keeps its browser sign-in under one name and may read repositories only.
    let user = User::default();
    let lab = r
        .sign_in(&work, &host(&work, HostKind::Gitlab, "gitlab.com", SignInMethod::CredentialManager), connect(), &user)
        .unwrap();
    assert_eq!(user.seen(), [FlowEvent::Window, FlowEvent::Checking]);
    assert_eq!((lab.credential_user.as_deref(), lab.api), (Some("oauth2"), ApiAccess::GitOnly));
    assert!(r.kept(&work, &lab).unwrap().starts_with("fakeoauth-sam-"));
    for (kind, address, api) in [
        (HostKind::Gitea, "codeberg.org", ApiAccess::Full),
        (HostKind::Bitbucket, "bitbucket.org", ApiAccess::GitOnly),
        (HostKind::AzureDevops, "dev.azure.com/acme", ApiAccess::Full),
    ] {
        let done = r
            .sign_in(&work, &host(&work, kind, address, SignInMethod::CredentialManager), connect(), &User::default())
            .unwrap();
        assert_eq!(
            (done.state, done.api, done.credential_user.as_deref()),
            (HostState::Connected, api, Some("sam")),
            "{kind:?}"
        );
        assert!(done.username.is_some(), "{kind:?}");
        assert!(r.kept(&work, &done).is_some(), "{kind:?}");
    }
    // Azure's sign-in is the organization's.
    let store = std::fs::read_to_string(b.store()).unwrap();
    assert!(store.contains(r#""path": "acme""#), "{store}");
    // Nobody signs in in the window: refused, nothing kept.
    let Some(nobody) = Run::new(&b, &[]) else { return };
    let gitea = host(&work, HostKind::Gitea, "git.example.com", SignInMethod::CredentialManager);
    assert_eq!(nobody.sign_in(&work, &gitea, connect(), &User::default()).unwrap_err(), "signInRefused");
    assert_eq!(nobody.kept(&work, &gitea), None);
}

#[test]
fn a_cancelled_sign_in_keeps_the_old_one_and_leaves_the_browser_running() {
    let b = Bench::new();
    let Some(r) = Run::new(&b, &[("FAKE_GCM_ANSWER", "sam:*")]) else { return };
    let work = b.act("work", false);
    let lab = r
        .sign_in(
            &work,
            &host(&work, HostKind::Gitlab, "gitlab.com", SignInMethod::CredentialManager),
            connect(),
            &User::default(),
        )
        .unwrap();
    let before = r.kept(&work, &lab).unwrap();
    let mark = b.tmp.path().join("browser.txt");
    let mark_text = mark.display().to_string();
    let Some(slow) =
        Run::new(&b, &[("FAKE_GCM_ANSWER", "sam:*"), ("FAKE_GCM_WAIT_MS", "20000"), ("FAKE_GCM_BROWSER", &mark_text)])
    else {
        return;
    };
    let user = User::default();
    let started = Instant::now();
    std::thread::scope(|s| {
        s.spawn(|| {
            std::thread::sleep(Duration::from_millis(700));
            user.cancel.cancel();
        });
        assert_eq!(
            slow.sign_in(&work, &lab, Start::Again { token: None, device: false }, &user).unwrap_err(),
            "cancelled"
        );
    });
    assert!(started.elapsed() < Duration::from_secs(10), "{:?}", started.elapsed());
    assert_eq!(r.kept(&work, &lab).as_deref(), Some(before.as_str()), "the sign-in before is back");
    let until = Instant::now() + Duration::from_secs(10);
    while !mark.exists() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(mark.exists(), "the browser was ended with the sign-in");
}

#[test]
fn a_token_is_checked_kept_and_read_back() {
    let b = Bench::new();
    let Some(r) = Run::new(&b, &[]) else { return };
    let work = b.act("work", false);
    let github = host(&work, HostKind::Github, "github.com", SignInMethod::Token);
    let user = User::default();
    let done = r.sign_in(&work, &github, typed("fake-typed-77", None), &user).unwrap();
    assert_eq!(user.seen(), [FlowEvent::Checking]);
    assert_eq!((done.username.as_deref(), done.credential_user.as_deref()), (Some("typed"), Some("typed")));
    assert_eq!(r.kept(&work, &done).as_deref(), Some("fake-typed-77"));
    assert_eq!(r.check(&work, &done), HostState::Connected);
    assert_eq!(
        r.sign_in(&work, &github, typed("ghp_not-one-of-ours", None), &User::default()).unwrap_err(),
        "tokenRefused"
    );
    assert_eq!(r.sign_in(&work, &github, typed("", None), &User::default()).unwrap_err(), "tokenRefused");
    // Bitbucket Cloud: the e-mail and the token, kept under its fixed user name.
    let bitbucket = host(&work, HostKind::Bitbucket, "bitbucket.org", SignInMethod::Token);
    let done = r.sign_in(&work, &bitbucket, typed("fake-sam-5", Some("sam@example.com")), &User::default()).unwrap();
    assert_eq!(done.credential_user.as_deref(), Some("x-bitbucket-api-token-auth"));
    assert_eq!(done.username.as_deref(), Some("sam"));
    // Replacing it replaces it.
    let again = r
        .sign_in(
            &work,
            &done,
            Start::Again {
                token: Some(monolith_git::credential::Secret::from_typed("fake-sam-6".into())),
                device: false,
            },
            &User::default(),
        )
        .unwrap();
    assert_eq!(r.kept(&work, &again).as_deref(), Some("fake-sam-6"));
    // Without a helper that keeps it, nothing pretends it is kept.
    let mut bare = Run::new(&b, &[]).unwrap();
    bare.tools.credential_manager = None;
    std::fs::write(b.tmp.path().join("gitconfig"), "").unwrap();
    bare.user = bare.git.user_config(&b.cwd()).unwrap();
    let gitea = host(&work, HostKind::Gitea, "codeberg.org", SignInMethod::Token);
    assert_eq!(bare.sign_in(&work, &gitea, typed("fake-sam-7", None), &User::default()).unwrap_err(), "noHelper");
}

#[test]
fn the_command_lines_keep_their_sign_ins_where_they_key_them() {
    let b = Bench::new();
    let (Some(sam), Some(alex)) = (
        Run::new(&b, &[("FAKE_GH_LOGIN", "sam"), ("FAKE_GLAB_LOGIN", "sam")]),
        Run::new(&b, &[("FAKE_GH_LOGIN", "alex")]),
    ) else {
        return;
    };
    let (work, oss, machine) = (b.act("work", false), b.act("oss", false), b.act("machine", true));
    let user = User::default();
    let at_work = sam
        .sign_in(&work, &host(&work, HostKind::Github, "github.com", SignInMethod::GithubCli), connect(), &user)
        .unwrap();
    assert_eq!(
        user.seen(),
        [FlowEvent::Code { code: "FAKE-C0DE".into(), url: "https://github.com/login/device".into() }]
    );
    assert_eq!((at_work.username.as_deref(), at_work.machine_sign_in), (Some("sam"), false));
    // The same login in a second profile, and the user's own gh signed in as sam too.
    let at_oss = sam
        .sign_in(
            &oss,
            &host(&oss, HostKind::Github, "github.com", SignInMethod::GithubCli),
            connect(),
            &User::default(),
        )
        .unwrap();
    let mine = sam
        .sign_in(
            &machine,
            &host(&machine, HostKind::Github, "github.com", SignInMethod::GithubCli),
            connect(),
            &User::default(),
        )
        .unwrap();
    assert!(mine.machine_sign_in);
    let gh_of = |act: &ActAs| Some(act.dir.join("gh"));
    // Signing out of one folder leaves the token the others share.
    assert_eq!(sam.sign_out(&work, &at_work, &[None, gh_of(&oss)]), SignedOut::FolderOnly);
    assert_eq!(sam.check(&work, &at_work), HostState::SignedOut);
    assert_eq!(sam.check(&oss, &at_oss), HostState::Connected);
    assert_eq!(sam.check(&machine, &mine), HostState::Connected);
    // Another login is another sign-in.
    let other = alex
        .sign_in(
            &work,
            &host(&work, HostKind::Github, "github.com", SignInMethod::GithubCli),
            connect(),
            &User::default(),
        )
        .unwrap();
    assert_eq!(other.username.as_deref(), Some("alex"));
    assert_eq!(sam.sign_out(&work, &other, &[None, gh_of(&oss)]), SignedOut::Done);
    assert_eq!(sam.check(&oss, &at_oss), HostState::Connected);
    // gh that could only keep it in plain text: signed out again, and said so.
    let Some(plain) = Run::new(&b, &[("FAKE_GH_LOGIN", "sam"), ("FAKE_GH_PLAIN_TEXT", "1")]) else { return };
    let gh = host(&work, HostKind::Github, "github.com", SignInMethod::GithubCli);
    assert_eq!(plain.sign_in(&work, &gh, connect(), &User::default()).unwrap_err(), "noKeyring");
    assert_eq!(sam.check(&work, &gh), HostState::SignedOut);
    // glab keeps one sign-in per host: a profile gets it only while the user's own has none.
    let user = User::default();
    let lab = sam
        .sign_in(&work, &host(&work, HostKind::Gitlab, "gitlab.com", SignInMethod::GitlabCli), connect(), &user)
        .unwrap();
    assert_eq!((user.seen()[0].clone(), lab.username.as_deref()), (FlowEvent::Browser, Some("sam")));
    sam.sign_in(
        &machine,
        &host(&machine, HostKind::Gitlab, "gitlab.example.com", SignInMethod::GitlabCli),
        connect(),
        &User::default(),
    )
    .unwrap();
    let taken = host(&oss, HostKind::Gitlab, "gitlab.example.com", SignInMethod::GitlabCli);
    assert_eq!(sam.sign_in(&oss, &taken, connect(), &User::default()).unwrap_err(), "glabTaken");
}

#[test]
fn an_ssh_key_its_host_key_and_a_test() {
    let b = Bench::new();
    let Some(r) = Run::new(&b, &[("FAKE_GCM_ANSWER", "sam:x")]) else { return };
    if r.tools.ssh_keygen.is_none() || r.tools.sh.is_none() {
        return;
    }
    let ssh = Ssh { git: &r.git, tools: &r.tools, home: &b.home(), cwd: &b.cwd() };
    let key = ssh.create("work_ed25519", "sam@example.com", Some(Path::new(ASKPASS)), None).unwrap();
    assert!(key.fingerprint.starts_with("SHA256:") && key.kind == "ED25519", "{key:?}");
    assert_eq!(ssh.create("work_ed25519", "x", Some(Path::new(ASKPASS)), None).unwrap_err().code(), "keyExists");
    let listed = ssh.keys().unwrap();
    assert_eq!(listed.iter().map(|k| k.fingerprint.as_str()).collect::<Vec<_>>(), [key.fingerprint.as_str()]);
    assert!(ssh.public_key(&key).unwrap().starts_with("ssh-ed25519 "));
    let work = b.act("work", false);
    let mut git_host = host(&work, HostKind::Ssh, "git.example.com", SignInMethod::SshKey);
    git_host.ssh = Some(SshAuth { user: "git".into(), port: None, key: None });
    let start = || Start::Connect {
        token: None,
        user: None,
        account: None,
        device: false,
        key: Some((key.path.clone().unwrap(), key.fingerprint.clone())),
        check: None,
    };
    // A host key nobody trusted: asked, refused, nothing written.
    assert_eq!(r.sign_in(&work, &git_host, start(), &User::answering(vec![None])).unwrap_err(), "cancelled");
    assert!(!b.home().join(".ssh/known_hosts").exists());
    let user = User::answering(vec![Some(FlowAnswer::TrustHostKey)]);
    let done = r.sign_in(&work, &git_host, start(), &user).unwrap();
    assert!(
        matches!(&user.seen()[0], FlowEvent::HostKey { algorithm, published: false, .. } if algorithm == "ssh-ed25519")
    );
    assert_eq!(done.username.as_deref(), Some("sam"), "the greeting names the account");
    assert_eq!(
        done.ssh.as_ref().and_then(|s| s.key.as_ref()).map(|k| k.fingerprint.clone()),
        Some(key.fingerprint.clone())
    );
    let known = std::fs::read_to_string(b.home().join(".ssh/known_hosts")).unwrap();
    assert_eq!(known.lines().count(), 1);
    assert_eq!(r.check(&work, &done), HostState::Connected);
    // A key the host refuses, and a host whose key changed.
    let Some(denied) = Run::new(&b, &[("FAKE_SSH_DENY", "1")]) else { return };
    assert_eq!(
        denied.sign_in(&work, &done, Start::Again { token: None, device: false }, &User::default()).unwrap_err(),
        "sshDenied"
    );
    std::fs::write(
        b.home().join(".ssh/known_hosts"),
        "git.example.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n",
    )
    .unwrap();
    assert_eq!(
        r.sign_in(&work, &done, Start::Again { token: None, device: false }, &User::default()).unwrap_err(),
        "hostKeyChanged"
    );
    // A host that cannot be reached.
    let mut away = git_host.clone();
    away.address = "nowhere.invalid".into();
    assert_eq!(r.sign_in(&work, &away, start(), &User::default()).unwrap_err(), "hostUnreachable");
    // The key signs, and a key nobody has does not.
    let candidates = signing::candidates(&r.git, &r.tools, &b.cwd(), &r.user, &listed);
    let ssh_key = candidates.iter().find(|c| c.key.format == SigningFormat::Ssh).unwrap();
    assert_eq!(ssh_key.emails, ["sam@example.com"]);
    assert_eq!(
        signing::obvious(&candidates, "sam@example.com", false).map(|c| c.id.clone()),
        Some(key.fingerprint.clone())
    );
    signing::probe(&r.git, &r.tools, &b.cwd(), &r.user, &ssh_key.key, Some(Path::new(ASKPASS))).unwrap();
    let missing = SigningKey {
        format: SigningFormat::Ssh,
        value: b.home().join("nope.pub").display().to_string(),
        label: "x".into(),
    };
    assert!(signing::probe(&r.git, &r.tools, &b.cwd(), &r.user, &missing, None).is_err());
    assert!(std::fs::read_dir(b.cwd()).unwrap().next().is_none(), "the throwaway text is gone");
}

#[test]
fn gpg_keys_sign_unless_they_are_locked() {
    let b = Bench::new();
    let listed = "sec:u:255:22:1111111111111111:1700000000:::u:::scESC:::+:::ed25519:::0:\nfpr:::::::::AAAA000011112222333344445555666677778888:\nuid:u::::1700000000::H::Sam <sam@example.com>::::::::::0:\nsec:u:255:22:2222222222222222:1700000000:::u:::scESC:::+:::ed25519:::0:\nfpr:::::::::BBBB000011112222333344445555666677778888:\nuid:u::::1700000000::H::Sam <sam@work.example>::::::::::0:\n";
    b.write_store(
        &serde_json::json!({ "gpg": listed, "locked": ["BBBB000011112222333344445555666677778888"] }).to_string(),
    );
    let Some(r) = Run::new(&b, &[]) else { return };
    let found = signing::candidates(&r.git, &r.tools, &b.cwd(), &r.user, &[]);
    assert_eq!(found.len(), 2, "{found:?}");
    let pick = signing::obvious(&found, "sam@example.com", false).unwrap();
    assert_eq!(pick.id, "AAAA000011112222333344445555666677778888");
    signing::probe(&r.git, &r.tools, &b.cwd(), &r.user, &pick.key, None).unwrap();
    let locked = found.iter().find(|c| c.id.starts_with("BBBB")).unwrap();
    let failed = signing::probe(&r.git, &r.tools, &b.cwd(), &r.user, &locked.key, None).unwrap_err();
    assert!(failed.message.contains("signing failed"), "{failed:?}");
}
