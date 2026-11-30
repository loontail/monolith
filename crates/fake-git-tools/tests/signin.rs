//! The Git profiles' sign-in flows and their verification against the
//! stand-ins and the hosts' fixture: every method, two profiles on one host, signing out without
//! taking another folder's sign-in along, Cancel, another account on every way, keys and signing.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use fake_git_tools::host::{HostFixture, Route};
use monolith_core::{
    ApiAccess, GitHost, GitHostId, GitProfile, GitProfileId, HostKind, HostState, HostUser, SignInMethod, Signing,
    SigningFormat, SigningKey, SshAuth, Timestamp,
};
use monolith_git::credential::{CredentialAsk, Secret, chain};
use monolith_git::keys::namespace;
use monolith_git::signin::{
    FlowAnswer, FlowEvent, FlowIo, SignedOut, Start, Target, Verifier, VerifyAuth, check, sign_in, sign_out,
    sign_out_plan,
};
use monolith_git::ssh::Ssh;
use monolith_git::{ActAs, CancelToken, Config, Git, Tools, signing};
use monolith_hosts::{Auth, Client, current_user};

const GCM: &str = env!("CARGO_BIN_EXE_fake-gcm");
const ASKPASS: &str = env!("CARGO_BIN_EXE_fake-askpass");
const SSH: &str = env!("CARGO_BIN_EXE_fake-ssh");

/// A git with nothing of the user's: its own settings, home and store.
struct Bench {
    tmp: tempfile::TempDir,
    fixture: HostFixture,
    /// The profiles made so far, by their folders.
    folders: Mutex<Vec<PathBuf>>,
}

impl Bench {
    fn new() -> Bench {
        let tmp = tempfile::tempdir().unwrap();
        for dir in ["home", "git", "work"] {
            std::fs::create_dir_all(tmp.path().join(dir)).unwrap();
        }
        let fixture = HostFixture::with_fakes();
        let ca = tmp.path().join("ca.pem");
        std::fs::write(&ca, fixture.ca_pem()).unwrap();
        let helper = format!("!'{}'", GCM.replace('\\', "/"));
        let backend = if cfg!(windows) { "\tsslBackend = openssl\n" } else { "" };
        let http = format!("[http]\n{backend}\tsslCAInfo = {}\n", ca.display().to_string().replace('\\', "/"));
        std::fs::write(tmp.path().join("gitconfig"), format!("[credential]\n\thelper = \"{helper}\"\n{http}")).unwrap();
        Bench { tmp, fixture, folders: Mutex::default() }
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
            // git reads the hosts' fixture on this computer, past any proxy.
            ("no_proxy", "127.0.0.1,localhost".to_string()),
        ];
        env.retain(|(k, _)| !k.eq_ignore_ascii_case("no_proxy"));
        env.extend(fixed.into_iter().map(|(k, v)| (k.to_string(), v)));
        env.extend(knobs.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())));
        Git::discover(env).ok()
    }

    fn tools(&self, git: &Git) -> Tools {
        Tools::find(git, Some(Path::new(GCM).parent().unwrap()))
    }

    fn act(&self, id: &str, machine: bool) -> ActAs {
        let id = GitProfileId::new(id);
        let dir = self.tmp.path().join("git").join(id.as_str());
        self.folders.lock().unwrap().push(dir.clone());
        ActAs {
            hosts: Vec::new(),
            dir,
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

    /// The other profiles' folders.
    fn others(&self, act: &ActAs) -> Vec<PathBuf> {
        self.folders.lock().unwrap().iter().filter(|d| **d != act.dir).cloned().collect()
    }

    fn verifier(&self) -> Hosts {
        Hosts(Client::with_test_root("0.0.0-test", &self.fixture.ca_der, &self.fixture.origin()))
    }

    fn write_store(&self, json: &str) {
        std::fs::write(self.store(), json).unwrap();
    }

    /// A repository of the hosts' fixture, as git reads it.
    fn probe(&self) -> String {
        format!("{}/o/r.git", self.fixture.origin())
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
        avatar: None,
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

    fn was_asked_other(&self) -> bool {
        self.seen().iter().any(|e| matches!(e, FlowEvent::OtherAccount { .. }))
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

/// What a Bitbucket host's manager sign-in asked to forget, by `namespace address`.
static FORGOTTEN: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn forget(namespace: &str, address: &str) {
    FORGOTTEN.lock().unwrap().push(format!("{namespace} {address}"));
}

/// Everything a sign-in needs, borrowed.
struct Run<'a> {
    b: &'a Bench,
    git: Git,
    tools: Tools,
    user: Config,
    probe: Option<String>,
}

impl<'a> Run<'a> {
    fn new(b: &'a Bench, knobs: &[(&str, &str)]) -> Option<Run<'a>> {
        let git = b.git(knobs)?;
        let tools = b.tools(&git);
        let user = git.user_config(&b.cwd()).unwrap();
        Some(Run { b, git, tools, user, probe: None })
    }

    /// With a repository of the host to read (a host of unknown kind).
    fn reading(mut self, probe: &str) -> Run<'a> {
        self.probe = Some(probe.to_string());
        self
    }

    /// `f` with the target of `host` of `act` (which has it among its hosts).
    fn with<T>(&self, act: &ActAs, host: &GitHost, f: impl FnOnce(&Target<'_>) -> T) -> T {
        let mut act = act.clone();
        act.hosts.retain(|h| h.id != host.id);
        act.hosts.push(host.clone());
        let (home, cwd, others) = (self.b.home(), self.b.cwd(), self.b.others(&act));
        let t = Target {
            git: &self.git,
            tools: &self.tools,
            act: &act,
            host,
            user: &self.user,
            cwd: &cwd,
            home: Some(&home),
            parent: None,
            askpass: Some(Path::new(ASKPASS)),
            others: &others,
            probe: self.probe.as_deref(),
            forget: Some(forget),
        };
        f(&t)
    }

    /// Signs `host` of `act` in.
    fn sign_in(&self, act: &ActAs, host: &GitHost, start: Start, user: &User) -> Result<GitHost, String> {
        self.with(act, host, |t| sign_in(t, start, user, &self.b.verifier())).map(|d| d.host).map_err(|e| e.code)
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
        self.looked(act, host).state
    }

    fn looked(&self, act: &ActAs, host: &GitHost) -> GitHost {
        self.with(act, host, |t| check(t, &self.b.verifier())).host
    }

    /// Signs a host out; what it does was said before.
    fn sign_out(&self, act: &ActAs, host: &GitHost) -> SignedOut {
        let said = self.with(act, host, sign_out_plan);
        let done = self.with(act, host, sign_out).unwrap();
        assert_eq!(said, done, "said before");
        done
    }

    /// The logins a profile's gh or glab folder has for a host, the active one last.
    fn logins(
        &self,
        act: &ActAs,
        folder: &str,
        kind: monolith_git::clis::CliKind,
        host: &str,
    ) -> (Vec<String>, Option<String>) {
        let exe = match kind {
            monolith_git::clis::CliKind::Github => self.tools.gh.clone().unwrap(),
            monolith_git::clis::CliKind::Gitlab => self.tools.glab.clone().unwrap(),
        };
        let dir = act.dir.join(folder);
        let cli = monolith_git::clis::Cli {
            git: &self.git,
            kind,
            exe: &exe,
            cwd: &self.b.cwd(),
            folder: Some(&dir),
            cancel: None,
        };
        let l = cli.logins(host).unwrap();
        (l.all, l.active)
    }
}

fn connect() -> Start {
    Start::Connect { token: None, user: None, account: None, device: false, key: None }
}

fn again() -> Start {
    Start::Again { token: None, user: None, device: false }
}

fn typed(token: &str, user: Option<&str>) -> Start {
    let token = Some(Secret::from_typed(token.to_string()));
    Start::Connect { token, user: user.map(str::to_string), account: None, device: false, key: None }
}

fn replaced(token: &str, user: Option<&str>) -> Start {
    Start::Again { token: Some(Secret::from_typed(token.to_string())), user: user.map(str::to_string), device: false }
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
    assert_eq!(sam.sign_out(&work, &at_work), SignedOut::Done);
    assert_eq!(sam.kept(&work, &at_work), None);
    assert_eq!(sam.check(&work, &at_work), HostState::SignedOut);
    assert!(sam.kept(&home, &at_home).is_some() && sam.kept(&machine, &mine).is_some());
    assert_eq!(sam.check(&home, &at_home), HostState::Connected);
    assert_eq!(sam.sign_out(&machine, &mine), SignedOut::Forgotten, "the user's own sign-in is never erased");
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
    let start = Start::Connect { token: None, user: None, account: Some("sam".into()), device: false, key: None };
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
    assert_eq!(alex.sign_in(&work, &first, again(), &user).unwrap_err(), "cancelled");
    assert!(user.seen().contains(&FlowEvent::OtherAccount { expected: "sam".into(), actual: "alex".into() }));
    let user = User::answering(vec![Some(FlowAnswer::UseActual)]);
    let now = alex.sign_in(&work, &first, again(), &user).unwrap();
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
        // A look keeps what a sign-in found.
        assert_eq!(r.looked(&work, &done).api, api, "{kind:?}");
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
    let opened = b.tmp.path().join("browser.txt.started");
    std::thread::scope(|s| {
        s.spawn(|| {
            // Cancelled while the browser is open.
            let until = Instant::now() + Duration::from_secs(15);
            while !opened.exists() && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(20));
            }
            user.cancel.cancel();
        });
        assert_eq!(slow.sign_in(&work, &lab, again(), &user).unwrap_err(), "cancelled");
    });
    assert!(opened.exists(), "cancelled while the browser was open");
    assert!(started.elapsed() < Duration::from_secs(15), "{:?}", started.elapsed());
    assert_eq!(r.kept(&work, &lab).as_deref(), Some(before.as_str()), "the sign-in before is back");
    let until = Instant::now() + Duration::from_secs(10);
    while !mark.exists() && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(mark.exists(), "the browser was ended with the sign-in");
}

/// A first sign-in that does not end signed in leaves nothing: GitLab's browser sign-in, which
/// the manager keeps itself while it asks, goes again (and the next Connect asks anew).
#[test]
fn a_new_host_that_was_not_signed_in_leaves_nothing_behind() {
    let b = Bench::new();
    let Some(r) = Run::new(&b, &[("FAKE_GCM_ANSWER", "sam:*")]) else { return };
    let work = b.act("work", false);
    let lab = host(&work, HostKind::Gitlab, "gitlab.com", SignInMethod::CredentialManager);
    b.fixture.route("/api/v4/user", Route::Slow(Duration::from_secs(3)));
    let user = User::default();
    std::thread::scope(|s| {
        s.spawn(|| {
            let until = Instant::now() + Duration::from_secs(20);
            while !user.seen().contains(&FlowEvent::Checking) && Instant::now() < until {
                std::thread::sleep(Duration::from_millis(20));
            }
            user.cancel.cancel();
        });
        assert_eq!(r.sign_in(&work, &lab, connect(), &user).unwrap_err(), "cancelled");
    });
    let mut kept_as = lab.clone();
    kept_as.credential_user = Some("oauth2".into());
    assert_eq!(r.kept(&work, &kept_as), None, "the browser sign-in the manager kept went again");
    let store = std::fs::read_to_string(b.store()).unwrap_or_default();
    assert!(!store.contains("gitlab.com"), "{store}");
}

/// "Sign in again" whose look at what is kept fails takes nothing away.
#[test]
fn a_failed_look_takes_no_sign_in_away() {
    let b = Bench::new();
    let Some(r) = Run::new(&b, &[("FAKE_GCM_ANSWER", "sam:*")]) else { return };
    let work = b.act("work", false);
    let gitea = r
        .sign_in(
            &work,
            &host(&work, HostKind::Gitea, "codeberg.org", SignInMethod::CredentialManager),
            connect(),
            &User::default(),
        )
        .unwrap();
    let before = r.kept(&work, &gitea).unwrap();
    let Some(offline) = Run::new(&b, &[("FAKE_GCM_ANSWER", "alex:*"), ("FAKE_GCM_QUIET_FAIL", "1")]) else { return };
    let user = User::default();
    assert_eq!(offline.sign_in(&work, &gitea, again(), &user).unwrap_err(), "signInRefused");
    assert!(!user.seen().contains(&FlowEvent::Window), "nothing was asked");
    assert_eq!(r.kept(&work, &gitea), Some(before));
}

/// "Sign in again" as somebody else is named on every way, and only taken on the user's word.
#[test]
fn signing_in_again_as_another_account_is_asked_on_every_way() {
    let b = Bench::new();
    let Some(sam) = Run::new(&b, &[("FAKE_GCM_ANSWER", "sam:*")]) else { return };
    let Some(alex) = Run::new(&b, &[("FAKE_GCM_ANSWER", "alex:*")]) else { return };
    let work = b.act("work", false);
    // Through the manager: Cancel puts the old one back, a refusal too.
    let gitea = sam
        .sign_in(
            &work,
            &host(&work, HostKind::Gitea, "codeberg.org", SignInMethod::CredentialManager),
            connect(),
            &User::default(),
        )
        .unwrap();
    let before = sam.kept(&work, &gitea).unwrap();
    for answer in [None, Some(FlowAnswer::TrustHostKey)] {
        let user = User::answering(vec![answer.clone()]);
        let refused = alex.sign_in(&work, &gitea, again(), &user).unwrap_err();
        assert_eq!(refused, if answer.is_some() { "otherAccount" } else { "cancelled" });
        assert!(user.seen().contains(&FlowEvent::OtherAccount { expected: "sam".into(), actual: "alex".into() }));
        assert_eq!(sam.kept(&work, &gitea).as_deref(), Some(before.as_str()), "{answer:?}");
    }
    let now = alex.sign_in(&work, &gitea, again(), &User::answering(vec![Some(FlowAnswer::UseActual)])).unwrap();
    assert_eq!((now.username.as_deref(), now.credential_user.as_deref()), (Some("alex"), Some("alex")));
    assert!(sam.kept(&work, &now).unwrap().starts_with("fake-alex-"));
    // The same account again is not asked about.
    let user = User::default();
    alex.sign_in(&work, &now, again(), &user).unwrap();
    assert!(!user.was_asked_other());
    // "Replace token" with another account's token: nothing is kept unless taken.
    let github = sam
        .sign_in(
            &work,
            &host(&work, HostKind::Github, "github.com", SignInMethod::Token),
            typed("fake-sam-11", None),
            &User::default(),
        )
        .unwrap();
    let user = User::answering(vec![None]);
    assert_eq!(sam.sign_in(&work, &github, replaced("fake-alex-12", None), &user).unwrap_err(), "cancelled");
    assert!(user.was_asked_other());
    assert_eq!(sam.kept(&work, &github).as_deref(), Some("fake-sam-11"));
    let user = User::answering(vec![Some(FlowAnswer::UseActual)]);
    let taken = sam.sign_in(&work, &github, replaced("fake-alex-12", None), &user).unwrap();
    assert_eq!(taken.credential_user.as_deref(), Some("alex"));
    assert_eq!(sam.kept(&work, &taken).as_deref(), Some("fake-alex-12"));
}

/// A command line signed in again as another account that the user does not take: the folder is
/// as it was (gh's other login goes, the one before is used again; glab's one sign-in per host
/// goes), and a token another folder shares stays.
#[test]
fn a_command_lines_other_account_is_undone_unless_taken() {
    use monolith_git::clis::CliKind;
    let b = Bench::new();
    let (Some(sam), Some(alex)) = (
        Run::new(&b, &[("FAKE_GH_LOGIN", "sam"), ("FAKE_GLAB_LOGIN", "sam")]),
        Run::new(&b, &[("FAKE_GH_LOGIN", "alex"), ("FAKE_GLAB_LOGIN", "alex")]),
    ) else {
        return;
    };
    let (work, oss) = (b.act("work", false), b.act("oss", false));
    let gh = sam
        .sign_in(
            &work,
            &host(&work, HostKind::Github, "github.com", SignInMethod::GithubCli),
            connect(),
            &User::default(),
        )
        .unwrap();
    for answer in [None, Some(FlowAnswer::TrustHostKey)] {
        let user = User::answering(vec![answer]);
        assert!(alex.sign_in(&work, &gh, again(), &user).is_err());
        assert!(user.seen().contains(&FlowEvent::OtherAccount { expected: "sam".into(), actual: "alex".into() }));
        assert_eq!(
            sam.logins(&work, "gh", CliKind::Github, "github.com"),
            (vec!["sam".to_string()], Some("sam".to_string()))
        );
        assert_eq!(sam.check(&work, &gh), HostState::Connected);
    }
    // Another profile has alex: its token stays, this folder only goes back to sam.
    let at_oss = alex
        .sign_in(
            &oss,
            &host(&oss, HostKind::Github, "github.com", SignInMethod::GithubCli),
            connect(),
            &User::default(),
        )
        .unwrap();
    assert!(alex.sign_in(&work, &gh, again(), &User::answering(vec![None])).is_err());
    assert_eq!(sam.logins(&work, "gh", CliKind::Github, "github.com").1.as_deref(), Some("sam"));
    assert_eq!(sam.check(&oss, &at_oss), HostState::Connected, "the shared token stays");
    // Taken: the folder signs in as alex.
    let taken = alex.sign_in(&work, &gh, again(), &User::answering(vec![Some(FlowAnswer::UseActual)])).unwrap();
    assert_eq!(taken.credential_user.as_deref(), Some("alex"));
    assert_eq!(sam.logins(&work, "gh", CliKind::Github, "github.com").1.as_deref(), Some("alex"));
    // glab keeps one sign-in per host: the one it replaced cannot come back, the refused one goes.
    let lab = sam
        .sign_in(
            &work,
            &host(&work, HostKind::Gitlab, "gitlab.com", SignInMethod::GitlabCli),
            connect(),
            &User::default(),
        )
        .unwrap();
    assert!(alex.sign_in(&work, &lab, again(), &User::answering(vec![None])).is_err());
    assert_eq!(sam.logins(&work, "glab", CliKind::Gitlab, "gitlab.com").1, None);
    assert_eq!(sam.check(&work, &lab), HostState::SignedOut);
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
    // Replacing it replaces it.
    let again = r.sign_in(&work, &done, replaced("fake-typed-78", None), &User::default()).unwrap();
    assert_eq!(r.kept(&work, &again).as_deref(), Some("fake-typed-78"));
    // GitLab's token is kept under its login, so that no other entry of the host answers.
    let lab = r
        .sign_in(
            &work,
            &host(&work, HostKind::Gitlab, "gitlab.com", SignInMethod::Token),
            typed("fake-sam-79", None),
            &User::default(),
        )
        .unwrap();
    assert_eq!(lab.credential_user.as_deref(), Some("sam"));
    assert_eq!(CredentialAsk::for_host(&lab).username.as_deref(), Some("sam"));
    assert_eq!(r.kept(&work, &lab).as_deref(), Some("fake-sam-79"));
    // Without a helper that keeps it, nothing pretends it is kept.
    let mut bare = Run::new(&b, &[]).unwrap();
    bare.tools.credential_manager = None;
    std::fs::write(b.tmp.path().join("gitconfig"), "").unwrap();
    bare.user = bare.git.user_config(&b.cwd()).unwrap();
    let gitea = host(&work, HostKind::Gitea, "codeberg.org", SignInMethod::Token);
    assert_eq!(bare.sign_in(&work, &gitea, typed("fake-sam-7", None), &User::default()).unwrap_err(), "noHelper");
}

/// Bitbucket Cloud: an API token goes with the account's e-mail, which is kept for its
/// interface (git takes the token under a fixed name); an access token is a bearer.
#[test]
fn a_bitbucket_api_token_keeps_its_email() {
    let b = Bench::new();
    let Some(r) = Run::new(&b, &[]) else { return };
    let work = b.act("work", false);
    let bitbucket = host(&work, HostKind::Bitbucket, "bitbucket.org", SignInMethod::Token);
    let done = r.sign_in(&work, &bitbucket, typed("fakeapi-sam-5", Some("sam@example.com")), &User::default()).unwrap();
    assert_eq!(done.credential_user.as_deref(), Some("x-bitbucket-api-token-auth"));
    assert_eq!((done.username.as_deref(), done.account_email.as_deref()), (Some("sam"), Some("sam@example.com")));
    // A look later shows it with the e-mail, as the host wants it.
    assert_eq!(r.check(&work, &done), HostState::Connected);
    assert_eq!(r.looked(&work, &done).account_email.as_deref(), Some("sam@example.com"));
    // "Replace token" takes the e-mail kept.
    let again = r.sign_in(&work, &done, replaced("fakeapi-sam-6", None), &User::default()).unwrap();
    assert_eq!(
        (again.account_email.as_deref(), r.kept(&work, &again).as_deref()),
        (Some("sam@example.com"), Some("fakeapi-sam-6"))
    );
    // Without the e-mail the host refuses an API token.
    assert_eq!(
        r.sign_in(&work, &bitbucket, typed("fakeapi-sam-7", None), &User::default()).unwrap_err(),
        "tokenRefused"
    );
    let mut lost = again.clone();
    lost.account_email = None;
    assert_eq!(r.check(&work, &lost), HostState::SignedOut);
    // An access token of a repository or a workspace is a bearer, under its own name.
    let access = r.sign_in(&work, &bitbucket, typed("fake-sam-8", None), &User::default()).unwrap();
    assert_eq!((access.credential_user.as_deref(), access.account_email.as_deref()), (Some("x-token-auth"), None));
    assert_eq!(r.check(&work, &access), HostState::Connected);
}

/// A host of unknown kind is signed in only when a repository of it reads with the sign-in;
/// one that does not leaves the helpers as they were.
#[test]
fn a_host_of_unknown_kind_is_checked_by_reading_its_repository() {
    let b = Bench::new();
    let address = b.fixture.origin().trim_start_matches("https://").to_string();
    let work = b.act("work", false);
    let https = host(&work, HostKind::Https, &address, SignInMethod::CredentialManager);
    // Through the manager's own window: a wrong password is no sign-in.
    let Some(wrong) = Run::new(&b, &[("FAKE_GCM_ANSWER", "sam:not-a-token")]) else { return };
    let wrong = wrong.reading(&b.probe());
    assert_eq!(wrong.sign_in(&work, &https, connect(), &User::default()).unwrap_err(), "signInRefused");
    let mut as_sam = https.clone();
    as_sam.credential_user = Some("sam".into());
    assert_eq!(wrong.kept(&work, &as_sam), None, "nothing was kept");
    let right = Run::new(&b, &[("FAKE_GCM_ANSWER", "sam:fake-sam-9")]).unwrap().reading(&b.probe());
    let done = right.sign_in(&work, &https, connect(), &User::default()).unwrap();
    assert_eq!((done.username.as_deref(), done.api), (Some("sam"), ApiAccess::None));
    assert_eq!(right.check(&work, &done), HostState::Connected);
    // Without a repository to read there is nothing to sign in with, and a look tells nothing.
    let blind = Run::new(&b, &[("FAKE_GCM_ANSWER", "sam:fake-sam-9")]).unwrap();
    assert_eq!(blind.sign_in(&work, &https, connect(), &User::default()).unwrap_err(), "repoUnknown");
    let mut unreachable = done.clone();
    unreachable.state = HostState::Unreachable;
    assert_eq!(blind.check(&work, &unreachable), HostState::Unreachable);
    // A token on the user's own sign-in: one that does not read puts back what was kept.
    let machine = b.act("machine", true);
    let mine = host(&machine, HostKind::Https, &address, SignInMethod::Token);
    let r = Run::new(&b, &[]).unwrap().reading(&b.probe());
    r.sign_in(&machine, &mine, typed("fake-sam-20", Some("sam")), &User::default()).unwrap();
    let mut kept = mine.clone();
    kept.credential_user = Some("sam".into());
    assert_eq!(r.kept(&machine, &kept).as_deref(), Some("fake-sam-20"));
    assert_eq!(
        r.sign_in(&machine, &mine, typed("ghp_nobody", Some("sam")), &User::default()).unwrap_err(),
        "tokenRefused"
    );
    assert_eq!(r.kept(&machine, &kept).as_deref(), Some("fake-sam-20"), "the sign-in before is back");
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
    // Signing out of one folder leaves the token the others share.
    assert_eq!(sam.sign_out(&work, &at_work), SignedOut::FolderOnly);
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
    assert_eq!(sam.sign_out(&work, &other), SignedOut::Done);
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

/// Signing a host out takes exactly its own sign-in: GitLab's browser sign-in, which the manager
/// keeps under one name, leaves a token of the same host alone; Bitbucket's renewal goes too.
#[test]
fn a_sign_out_takes_only_its_own_entry() {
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
    let mut token = host(&work, HostKind::Gitlab, "gitlab.com", SignInMethod::Token);
    token.id = GitHostId::new("work-gitlab-token");
    let token = r.sign_in(&work, &token, typed("fake-sam-30", None), &User::default()).unwrap();
    let mut both = work.clone();
    both.hosts = vec![lab.clone(), token.clone()];
    assert_eq!(r.sign_out(&both, &lab), SignedOut::Done);
    let store = std::fs::read_to_string(b.store()).unwrap();
    assert!(!store.contains("fakeoauth-sam-") && !store.contains("oauth2"), "{store}");
    assert_eq!(r.kept(&both, &token).as_deref(), Some("fake-sam-30"));
    // Bitbucket through the manager: its renewal is asked to go on a sign-out, on "Sign in
    // again" (so the manager asks anew) and when a first sign-in does not end signed in.
    let bucket = b.act("bucket", false);
    let ns = bucket.namespace.clone();
    let forgotten = |ns: &str| FORGOTTEN.lock().unwrap().iter().filter(|f| f.split(' ').next() == Some(ns)).count();
    let bitbucket = r
        .sign_in(
            &bucket,
            &host(&bucket, HostKind::Bitbucket, "bitbucket.org", SignInMethod::CredentialManager),
            connect(),
            &User::default(),
        )
        .unwrap();
    assert_eq!(forgotten(&ns), 0);
    r.sign_in(&bucket, &bitbucket, again(), &User::default()).unwrap();
    assert_eq!(forgotten(&ns), 1);
    assert_eq!(r.sign_out(&bucket, &bitbucket), SignedOut::Done);
    assert_eq!(forgotten(&ns), 2);
    assert!(FORGOTTEN.lock().unwrap().contains(&format!("{ns} https://bitbucket.org")));
    let Some(nobody) = Run::new(&b, &[]) else { return };
    let mut other = host(&bucket, HostKind::Bitbucket, "bitbucket.org", SignInMethod::CredentialManager);
    other.id = GitHostId::new("bucket-bitbucket-2");
    assert!(nobody.sign_in(&bucket, &other, connect(), &User::default()).is_err());
    assert_eq!(forgotten(&ns), 3);
    // The user's own sign-in is never touched.
    let machine = b.act("cellar", true);
    let mine = r
        .sign_in(
            &machine,
            &host(&machine, HostKind::Bitbucket, "bitbucket.org", SignInMethod::CredentialManager),
            connect(),
            &User::default(),
        )
        .unwrap();
    r.sign_in(&machine, &mine, again(), &User::default()).unwrap();
    assert_eq!(forgotten(&machine.namespace), 0);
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
    assert_eq!(ssh.create("config", "x", Some(Path::new(ASKPASS)), None).unwrap_err().code(), "keyNameInvalid");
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
    assert_eq!(denied.sign_in(&work, &done, again(), &User::default()).unwrap_err(), "sshDenied");
    // A key with a passphrase: asked in the window when the user checks, never by a look, which
    // still sees that the host knows the key.
    let log = b.tmp.path().join("askpass.log");
    let log_text = log.display().to_string();
    let locked = [("FAKE_SSH_PASSPHRASE", "open sesame"), ("FAKE_ASKPASS_LOG", log_text.as_str())];
    let Some(typed_right) = Run::new(&b, &[&locked[..], &[("FAKE_ASKPASS_ANSWER", "open sesame")]].concat()) else {
        return;
    };
    typed_right.sign_in(&work, &done, again(), &User::default()).unwrap();
    assert!(std::fs::read_to_string(&log).unwrap().contains("Enter passphrase for key"));
    let asked = std::fs::read_to_string(&log).unwrap().lines().count();
    assert_eq!(typed_right.check(&work, &done), HostState::Connected);
    assert_eq!(std::fs::read_to_string(&log).unwrap().lines().count(), asked, "a look asks nobody");
    let Some(typed_wrong) = Run::new(&b, &[&locked[..], &[("FAKE_ASKPASS_ANSWER", "nope")]].concat()) else { return };
    assert_eq!(typed_wrong.sign_in(&work, &done, again(), &User::default()).unwrap_err(), "sshDenied");
    // The user's SSH program is not OpenSSH's: not checked, and said so; a look keeps the state.
    let Some(plink) = Run::new(&b, &[("GIT_SSH_COMMAND", "plink -batch")]) else { return };
    let refused = plink.with(&work, &done, |t| sign_in(t, again(), &User::default(), &b.verifier())).unwrap_err();
    assert_eq!((refused.code.as_str(), refused.message.as_str()), ("sshUnchecked", "plink"));
    let mut away = done.clone();
    away.state = HostState::Unreachable;
    assert_eq!(plink.check(&work, &away), HostState::Unreachable);
    let Some(by_variable) = Run::new(&b, &[("GIT_SSH", "C:/Program Files/PuTTY/plink.exe")]) else { return };
    assert_eq!(by_variable.sign_in(&work, &done, again(), &User::default()).unwrap_err(), "sshUnchecked");
    // A program named otherwise that says it speaks OpenSSH's options is used.
    let ssh_as = SSH.replace('\\', "/");
    let Some(variant) = Run::new(&b, &[("GIT_SSH", ssh_as.as_str()), ("GIT_SSH_VARIANT", "ssh")]) else { return };
    variant.sign_in(&work, &done, again(), &User::default()).unwrap();
    // A program that is not there did not sign anybody in.
    let gone = format!("'{}/nowhere/ssh'", b.tmp.path().display().to_string().replace('\\', "/"));
    let Some(missing) = Run::new(&b, &[("GIT_SSH_COMMAND", gone.as_str())]) else { return };
    assert_eq!(missing.sign_in(&work, &done, again(), &User::default()).unwrap_err(), "sshFailed");
    assert_eq!(missing.check(&work, &done), HostState::Connected, "nothing was learnt");
    std::fs::write(
        b.home().join(".ssh/known_hosts"),
        "git.example.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n",
    )
    .unwrap();
    assert_eq!(r.sign_in(&work, &done, again(), &User::default()).unwrap_err(), "hostKeyChanged");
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
