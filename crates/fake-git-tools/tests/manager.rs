//! The stand-in for Git Credential Manager, and what a profile's runs make of it: sign-ins of two
//! profiles on one host stay apart, in the app's own runs and for git that the app did not start.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use monolith_core::{
    ApiAccess, GitHost, GitHostId, GitProfile, GitProfileId, HostKind, HostState, SignInMethod, Signing, Timestamp,
    Written,
};
use monolith_git::identity::{Run, branch_of};
use monolith_git::keys::{Where, keys_for, namespace};
use monolith_git::{ActAs, Git, Kind, ProcessIdentity, ProcessUse, RunSpec, Tools, hosts};

const MANAGER: &str = env!("CARGO_BIN_EXE_fake-gcm");

struct Bench {
    tmp: tempfile::TempDir,
    git: Git,
    repo: PathBuf,
    tools: Tools,
}

impl Bench {
    /// Git with no settings but a global helper that runs the stand-in; `None` without a git.
    fn new() -> Option<Bench> {
        let tmp = tempfile::tempdir().unwrap();
        let global = tmp.path().join("gitconfig");
        let helper = format!("!'{}'", MANAGER.replace('\\', "/"));
        std::fs::write(&global, format!("[credential]\n\thelper = \"{helper}\"\n[user]\n\tname = T\n\temail = t@x\n"))
            .unwrap();
        let mut env: Vec<(String, String)> = std::env::vars()
            .filter(|(k, _)| !["GIT_", "GCM_", "FAKE_"].iter().any(|p| k.to_ascii_uppercase().starts_with(p)))
            .collect();
        for (name, value) in [
            ("GIT_CONFIG_GLOBAL", global.display().to_string()),
            ("GIT_CONFIG_NOSYSTEM", "1".to_string()),
            ("FAKE_GIT_TOOLS_STORE", tmp.path().join("store.json").display().to_string()),
        ] {
            env.push((name.to_string(), value));
        }
        let git = Git::discover(env).ok()?;
        let front = Path::new(MANAGER).parent().unwrap();
        let tools = Tools::find(&git, Some(front));
        assert_eq!(tools.credential_manager.as_deref(), Some(Path::new(MANAGER)));
        let repo = tmp.path().join("repo");
        std::fs::create_dir(&repo).unwrap();
        let bench = Bench { tmp, git, repo, tools };
        bench.run(&["init", "-q"], &ProcessIdentity::none(), "");
        bench.run(&["remote", "add", "origin", "https://github.com/o/r"], &ProcessIdentity::none(), "");
        Some(bench)
    }

    fn run(&self, args: &[&str], identity: &ProcessIdentity, stdin: &str) -> (bool, String) {
        let invocation = self.git.invocation(&self.repo, args, Kind::Net, identity);
        let out = self.git.execute(RunSpec::new(invocation, Kind::Net).stdin(stdin.as_bytes().to_vec())).unwrap();
        (out.success(), format!("{}\n{}", out.text(), out.stderr))
    }

    fn act(&self, id: &str, user: &str) -> ActAs {
        let id = GitProfileId::new(id);
        let github = GitHost {
            id: GitHostId::new("h"),
            profile_id: id.clone(),
            kind: HostKind::Github,
            address: "github.com".into(),
            method: SignInMethod::CredentialManager,
            machine_sign_in: false,
            username: Some(user.into()),
            user_id: None,
            credential_user: Some(user.into()),
            commit_email: None,
            account_email: None,
            avatar: None,
            ssh: None,
            api: ApiAccess::Unknown,
            state: HostState::Connected,
            checked_at: None,
            position: 0,
        };
        ActAs {
            hosts: vec![github],
            dir: self.tmp.path().join("git").join(id.as_str()),
            namespace: namespace(&id, true),
            profile: GitProfile {
                label: id.to_string(),
                id,
                color: String::new(),
                author_name: "Sam".into(),
                author_email: "sam@example.com".into(),
                signing: Signing::default(),
                machine: false,
                position: 0,
                created_at: Timestamp(0),
                picture: monolith_core::ProfilePicture::Auto,
            },
        }
    }

    fn identity(&self, act: Option<&ActAs>, use_: ProcessUse) -> ProcessIdentity {
        let c = self.git.checkout(&self.repo).unwrap();
        let (branch, written) = (branch_of(&c.roots), Written::default());
        let run = Run {
            git: &self.git,
            roots: &c.roots,
            config: &c.config,
            written: &written,
            branch: branch.as_deref(),
            tools: &self.tools,
            programs: &BTreeMap::new(),
            resolve: &|_| None,
        };
        run.identity(act, use_)
    }

    /// Writes what the profile has in the repository.
    fn assign(&self, act: &ActAs) {
        let c = self.git.checkout(&self.repo).unwrap();
        let remotes = hosts::remote_hosts(&c.config, &|_| None);
        let written = Written::default();
        let at = Where {
            roots: &c.roots,
            config: &c.config,
            written: &written,
            remotes: &remotes,
            push: remotes.first(),
            tools: &self.tools,
            home: None,
        };
        let keys = keys_for(act, &at);
        self.git.plan_settings(&c.roots.common_dir, self.tmp.path(), &keys, &written, None).unwrap().commit().unwrap();
    }
}

const ASK: &str = "protocol=https\nhost=github.com\n\n";

fn told(user: &str, password: &str) -> String {
    format!("protocol=https\nhost=github.com\nusername={user}\npassword={password}\n\n")
}

#[test]
fn two_profiles_keep_separate_sign_ins_for_one_host() {
    let Some(b) = Bench::new() else { return };
    let (work, home) = (b.act("work", "sam-work"), b.act("home", "sam-home"));
    let none = b.identity(None, ProcessUse::Network);
    let fill = |identity: &ProcessIdentity| b.run(&["credential", "fill"], identity, ASK);
    for identity in [&none, &b.identity(Some(&work), ProcessUse::Network)] {
        let (ok, said) = fill(identity);
        assert!(!ok && said.contains("interactivity has been disabled"), "{said}");
    }
    for (act, user) in [(Some(&work), "sam-work"), (Some(&home), "sam-home"), (None, "machine")] {
        let identity = b.identity(act, ProcessUse::Network);
        b.run(&["credential", "approve"], &identity, &told(user, &format!("pw-{user}")));
    }
    let of = |act: Option<&ActAs>| fill(&b.identity(act, ProcessUse::Network)).1;
    assert!(of(Some(&work)).contains("password=pw-sam-work"));
    assert!(of(Some(&home)).contains("password=pw-sam-home"));
    assert!(of(None).contains("password=pw-machine"));
    // One ends, the others stay.
    let (ok, _) = b.run(
        &["credential", "reject"],
        &b.identity(Some(&work), ProcessUse::Network),
        &told("sam-work", "pw-sam-work"),
    );
    assert!(ok && !of(Some(&work)).contains("pw-"));
    assert!(of(Some(&home)).contains("pw-sam-home") && of(None).contains("pw-machine"));
    // Git that the app did not start, in a repository of the profile.
    b.assign(&home);
    let (ok, said) = b.run(&["credential", "fill"], &ProcessIdentity::none(), ASK);
    assert!(ok && said.contains("password=pw-sam-home"), "{said}");
    // A profile without a sign-in there asks in its own namespace, never with another account.
    let third = b.act("third", "sam-third");
    let (ok, said) = fill(&b.identity(Some(&third), ProcessUse::Network));
    assert!(!ok && !said.contains("pw-"), "{said}");
}

#[test]
fn a_sign_in_may_ask_and_nothing_else_may() {
    let Some(b) = Bench::new() else { return };
    let act = b.act("work", "sam-work");
    let get = |identity: &ProcessIdentity| {
        let mut identity = identity.clone();
        identity.env.push(("FAKE_GCM_ANSWER".into(), "sam-work:typed".into()));
        b.run(&["credential", "fill"], &identity, ASK)
    };
    let (ok, said) = get(&b.identity(Some(&act), ProcessUse::SignIn));
    assert!(ok && said.contains("password=typed"), "{said}");
    for use_ in [ProcessUse::Network, ProcessUse::Background, ProcessUse::Commit, ProcessUse::Write] {
        let (ok, said) = get(&b.identity(Some(&act), use_));
        assert!(!ok && !said.contains("typed"), "{use_:?}: {said}");
    }
}

#[test]
fn the_github_accounts_of_a_namespace_are_listed_by_name() {
    let Some(b) = Bench::new() else { return };
    let login = |namespace: &str, user: &str| {
        let done = Command::new(MANAGER)
            .args(["github", "login", "--username", user, "--pat", "secret-pat"])
            .env("FAKE_GIT_TOOLS_STORE", b.tmp.path().join("store.json"))
            .env("GCM_NAMESPACE", namespace)
            .stdin(Stdio::null())
            .status()
            .unwrap();
        assert!(done.success());
    };
    let list = |namespace: &str, host: Option<&str>| {
        b.git.github_accounts(Path::new(MANAGER), b.tmp.path(), namespace, host).unwrap()
    };
    assert!(list("git", None).is_empty());
    login("git", "sam");
    login("git", "other");
    login("monolith-work", "sam-work");
    assert_eq!(list("git", None), ["sam", "other"]);
    assert_eq!(list("monolith-work", None), ["sam-work"]);
    assert!(list("git", Some("github.example.com")).is_empty());
    assert_eq!(b.git.tool_version(Path::new(MANAGER), b.tmp.path()).as_deref(), Some("2.6.1+fake"));
}
