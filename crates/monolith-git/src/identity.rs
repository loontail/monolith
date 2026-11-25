//! Who git acts as, for the processes the app itself starts (docs/design/redesign/git.md 6.3,
//! git-profiles.md 6.7). [`Git::invocation`](crate::Git::invocation) takes a
//! [`ProcessIdentity`]; reads take [`ProcessIdentity::none`], writes and network runs ask a
//! [`ProcessIdentities`].
//!
//! A run acts as its profile whatever the repository's settings say by then: author and
//! committer come from the environment, the rest from the command scope, which both win over
//! every file. And no program a repository's own settings name answers for a sign-in, opens the
//! way to a host or signs, unless the user accepted exactly that ([`crate::risky`]): the helpers,
//! SSH and GPG are those of the user's own setup. After a push git hands the sign-in to every
//! helper there is, so this is what keeps a token from a helper somebody planted.

use std::collections::BTreeMap;
use std::path::Path;

use monolith_core::{GitProfileId, RemoteProtocol, Written};

use crate::config::{Config, ConfigScope, key_parts, same_key};
use crate::hosts::{RemoteHost, remote_hosts};
use crate::keys::{ActAs, is_open_ssh, signing_keys};
use crate::remote_url::{self, RemoteUrl};
use crate::risky::{RiskUse, RiskyKey};
use crate::tools::{Tools, quoted, slashed};
use crate::{Git, RepoRoots};

/// What one git run gets on top of the user's default environment block.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ProcessIdentity {
    /// Set, after `unset`.
    pub env: Vec<(String, String)>,
    /// Names taken out of the user's block.
    pub unset: Vec<String>,
    /// Configuration in the command scope, after the user's own `GIT_CONFIG_COUNT` pairs.
    pub config: Vec<(String, String)>,
    /// The profile the run acts as.
    pub profile: Option<GitProfileId>,
}

impl ProcessIdentity {
    /// Git's own answer: nothing added, nothing taken away.
    pub fn none() -> ProcessIdentity {
        ProcessIdentity::default()
    }
}

/// What the identity is asked for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ProcessUse {
    /// A write that needs nobody's name (stage, switch).
    Write,
    /// A write that makes commits or tags.
    Commit,
    /// A network run the user started.
    Network,
    /// A network run nobody started: it never asks for anything.
    Background,
    /// A sign-in the user started.
    SignIn,
}

impl ProcessUse {
    /// A run that may ask for a sign-in.
    fn asks(self) -> bool {
        self == ProcessUse::SignIn
    }

    fn reaches_a_host(self) -> bool {
        matches!(self, ProcessUse::Network | ProcessUse::Background)
    }
}

/// Why a run must not start.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum IdentityRefusal {
    /// Git has nobody to commit as.
    #[error("no Git identity")]
    NoIdentity,
    /// The profile is not signed in to the host.
    #[error("{host} is not connected")]
    HostNotConnected { host: String },
    /// Git cannot say what it would work in.
    #[error("{detail}")]
    Unreadable { detail: String },
}

impl IdentityRefusal {
    /// A stable code for the UI.
    pub fn code(&self) -> &'static str {
        match self {
            IdentityRefusal::NoIdentity => "noIdentity",
            IdentityRefusal::HostNotConnected { .. } => "hostNotConnected",
            IdentityRefusal::Unreadable { .. } => "gitFailed",
        }
    }
}

/// The identity of a repository's runs.
pub trait ProcessIdentities: Send + Sync {
    fn process(&self, git: &Git, repo: &RepoRoots, use_: ProcessUse) -> Result<ProcessIdentity, IdentityRefusal>;
}

/// Git's own identity everywhere.
#[derive(Clone, Copy, Debug, Default)]
pub struct NoIdentities;

impl ProcessIdentities for NoIdentities {
    fn process(&self, _git: &Git, _repo: &RepoRoots, _use: ProcessUse) -> Result<ProcessIdentity, IdentityRefusal> {
        Ok(ProcessIdentity::none())
    }
}

/// A repository whose git is about to run.
pub struct Run<'a> {
    pub git: &'a Git,
    pub roots: &'a RepoRoots,
    /// As git reads it there.
    pub config: &'a Config,
    /// What of it is Monolith's.
    pub written: &'a Written,
    /// What HEAD names.
    pub branch: Option<&'a str>,
    pub tools: &'a Tools,
    /// The repository's programs the user accepted: name -> SHA-256.
    pub programs: &'a BTreeMap<String, String>,
    /// What an SSH name without a dot stands for.
    pub resolve: &'a dyn Fn(&str) -> Option<String>,
}

/// Variables of the user's block that would win over the profile.
const PROFILE_UNSET: &[&str] = &[
    "GIT_CONFIG_COUNT",
    "GIT_CONFIG_PARAMETERS",
    "GIT_AUTHOR_NAME",
    "GIT_AUTHOR_EMAIL",
    "GIT_AUTHOR_DATE",
    "GIT_COMMITTER_NAME",
    "GIT_COMMITTER_EMAIL",
    "GIT_COMMITTER_DATE",
    "GIT_SSH",
    "GIT_SSH_COMMAND",
    "GIT_SSH_VARIANT",
    "GCM_NAMESPACE",
];
/// The same for every name that starts with one of these.
const PROFILE_UNSET_PREFIXES: &[&str] = &["GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_"];

/// The program that signs, by the format it is for, with git's own default.
const SIGNING_PROGRAMS: &[(&[&str], &str)] = &[
    (&["gpg.program", "gpg.openpgp.program"], "gpg"),
    (&["gpg.x509.program"], "gpgsm"),
    (&["gpg.ssh.program"], "ssh-keygen"),
];

/// The variables and settings of a run, as they are put together.
#[derive(Default)]
struct Building {
    out: ProcessIdentity,
}

impl Building {
    fn env(&mut self, name: &str, value: impl Into<String>) {
        self.out.env.push((name.to_string(), value.into()));
    }

    fn config(&mut self, key: &str, value: impl Into<String>) {
        self.out.config.push((key.to_string(), value.into()));
    }
}

impl Run<'_> {
    /// The identity of a run: as `act`, or (`None`) as the user's own settings and environment
    /// say.
    pub fn identity(&self, act: Option<&ActAs>, use_: ProcessUse) -> ProcessIdentity {
        let remotes = remote_hosts(self.config, self.resolve);
        let mut b = Building::default();
        if let Some(act) = act {
            self.act_as(&mut b, act);
        }
        let risks: Vec<RiskyKey> = [RiskUse::Network, RiskUse::Commit]
            .into_iter()
            .flat_map(|u| self.config.risky(self.roots, u, self.written))
            .collect();
        let accepted = |key: &str| risks.iter().any(|r| same_key(&r.key, key) && r.accepted(self.programs));
        self.credentials(&mut b, act, &remotes, use_, &accepted);
        self.ssh(&mut b, act, &remotes, use_, &accepted);
        self.signing(&mut b, act, &risks, &accepted);
        if use_.reaches_a_host() {
            b.env("GCM_INTERACTIVE", "never");
        }
        b.out
    }

    /// Author and committer, and where the profile's tools keep what they know.
    fn act_as(&self, b: &mut Building, act: &ActAs) {
        let gone = |name: &str| {
            PROFILE_UNSET.iter().any(|n| n.eq_ignore_ascii_case(name))
                || PROFILE_UNSET_PREFIXES
                    .iter()
                    .any(|p| name.get(..p.len()).is_some_and(|start| start.eq_ignore_ascii_case(p)))
        };
        b.out.unset = self.git.base_env().iter().map(|(k, _)| k.clone()).filter(|k| gone(k)).collect();
        b.out.profile = Some(act.profile.id.clone());
        let push = push_host(self.config, self.branch, self.resolve);
        let (name, email) = (&act.profile.author_name, act.email(push.as_ref()));
        for (variable, value) in [
            ("GIT_AUTHOR_NAME", name),
            ("GIT_AUTHOR_EMAIL", &email),
            ("GIT_COMMITTER_NAME", name),
            ("GIT_COMMITTER_EMAIL", &email),
        ] {
            b.env(variable, value.clone());
        }
        for (variable, folder) in act.tool_folders() {
            b.env(variable, folder.to_string_lossy());
        }
    }

    /// The helpers that answer and are told of a sign-in, and that nothing asks for one.
    fn credentials(
        &self,
        b: &mut Building,
        act: Option<&ActAs>,
        remotes: &[RemoteHost],
        use_: ProcessUse,
        accepted: &dyn Fn(&str) -> bool,
    ) {
        // Drops every helper before it, those of one address too.
        b.config("credential.helper", "");
        let base = self.config.without(self.roots, self.written);
        match act.filter(|a| a.own_mode()) {
            Some(act) => {
                let mut seen: Vec<String> = Vec::new();
                for remote in remotes.iter().filter(|r| r.protocol == RemoteProtocol::Https) {
                    let url = remote.url();
                    if seen.contains(&url) {
                        continue;
                    }
                    b.config(&format!("credential.{url}.namespace"), act.namespace_of(remote));
                    for (key, value) in act.account_keys(remote) {
                        b.config(&key, value);
                    }
                    if let Some(helper) = act.helper(remote, &base, self.tools) {
                        b.config(&format!("credential.{url}.helper"), helper);
                    }
                    seen.push(url);
                }
                b.config("credential.namespace", act.namespace.clone());
            }
            // The user's own, in their order.
            None => {
                let own = |scope: ConfigScope| scope.is_protected() || act.is_none() && scope == ConfigScope::Command;
                for e in self.config.entries().iter().filter(|e| own(e.scope) && is_helper(&e.key)) {
                    if let Some(value) = &e.value {
                        b.config(&e.key, value.clone());
                    }
                }
                let accounts = act.into_iter().flat_map(|a| remotes.iter().flat_map(|r| a.account_keys(r)));
                for (key, value) in accounts {
                    b.config(&key, value);
                }
            }
        }
        for e in base.entries().iter().filter(|e| e.scope.is_repository() && is_helper(&e.key) && accepted(&e.key)) {
            if let Some(value) = &e.value {
                b.config(&e.key, value.clone());
            }
        }
        if !use_.asks() {
            b.config("credential.interactive", "false");
        }
        // HTTPS never asks: a missing sign-in is a failure with one action.
        b.config("core.askPass", "");
    }

    /// The SSH program of the user's own setup with the profile's keys, and what it may ask.
    fn ssh(
        &self,
        b: &mut Building,
        act: Option<&ActAs>,
        remotes: &[RemoteHost],
        use_: ProcessUse,
        accepted: &dyn Fn(&str) -> bool,
    ) {
        let variable = self.git.variable("GIT_SSH_COMMAND").map(str::to_string);
        let configured = || self.config.protected("core.sshCommand").map(str::to_string);
        let program = || self.git.variable("GIT_SSH").and_then(|p| quoted(&slashed(Path::new(p))));
        let base = variable.clone().or_else(configured).or_else(program).unwrap_or_else(|| "ssh".to_string());
        let command = act.and_then(|a| a.ssh_command(&base, remotes, self.git.home().as_deref())).unwrap_or(base);
        // A host nobody knows is asked about in Monolith's own prompt, else it is an answer:
        // never a question in a window of somebody else.
        let command = match use_ {
            ProcessUse::Network if is_open_ssh(&command) && self.tools.prompt.is_none() => {
                format!("{command} -o StrictHostKeyChecking=yes")
            }
            ProcessUse::Background if is_open_ssh(&command) => {
                format!("{command} -o StrictHostKeyChecking=yes -o BatchMode=yes")
            }
            _ => command,
        };
        if act.is_none() && variable.is_some() {
            // It wins over the settings, so it is where the options have to be.
            b.env("GIT_SSH_COMMAND", command);
        } else if !accepted("core.sshCommand") {
            b.config("core.sshCommand", command);
        }
        // Taken out of the block with the program, the way that program talks goes along: like
        // the variable, the command scope wins over every file.
        if act.is_some()
            && let Some(variant) = self.git.variable("GIT_SSH_VARIANT")
        {
            b.config("ssh.variant", variant);
        }
        match use_ {
            ProcessUse::Network => {
                if let Some(window) = self.tools.prompt.clone().or_else(|| self.tools.askpass()) {
                    b.env("SSH_ASKPASS", window.to_string_lossy());
                    b.env("SSH_ASKPASS_REQUIRE", "force");
                }
            }
            ProcessUse::Background => {
                b.out.unset.push("SSH_ASKPASS".to_string());
                b.env("SSH_ASKPASS_REQUIRE", "never");
            }
            ProcessUse::Write | ProcessUse::Commit | ProcessUse::SignIn => {}
        }
    }

    /// Whether and with what commits are signed, and the programs that do it.
    fn signing(&self, b: &mut Building, act: Option<&ActAs>, risks: &[RiskyKey], accepted: &dyn Fn(&str) -> bool) {
        for (keys, default) in SIGNING_PROGRAMS {
            if keys.iter().any(|k| accepted(k)) {
                continue;
            }
            let own = self
                .config
                .entries()
                .iter()
                .rev()
                .find(|e| e.scope.is_protected() && e.value.is_some() && keys.iter().any(|k| same_key(&e.key, k)));
            let program = own.and_then(|e| e.value.as_deref()).unwrap_or(default);
            keys.iter().for_each(|k| b.config(k, program));
        }
        let key_command = "gpg.ssh.defaultKeyCommand";
        let named = risks.iter().any(|r| same_key(&r.key, key_command));
        match self.config.protected(key_command) {
            Some(own) if !accepted(key_command) => b.config(key_command, own),
            None if named && !accepted(key_command) => b.config(key_command, ""),
            _ => {}
        }
        if let Some(act) = act {
            for (key, value) in signing_keys(&act.profile, self.git.home().as_deref(), true) {
                b.config(&key, value);
            }
        }
    }
}

fn is_helper(key: &str) -> bool {
    key_parts(key).is_some_and(|(section, _, name)| section == "credential" && name == "helper")
}

/// Where a push of `branch` goes.
pub fn push_host(
    config: &Config,
    branch: Option<&str>,
    resolve: &dyn Fn(&str) -> Option<String>,
) -> Option<RemoteHost> {
    let name = remote_url::push_remote(config, branch)?;
    let remote = remote_url::remotes(config).into_iter().find(|r| r.name == name)?;
    RemoteHost::of(&RemoteUrl::parse(&remote.push.url), resolve)
}

/// The branch a checkout is on, as its `HEAD` says. No process; `None` for a detached one, and
/// for a repository that keeps it elsewhere.
pub fn branch_of(roots: &RepoRoots) -> Option<String> {
    let head = std::fs::read_to_string(roots.git_dir.join("HEAD")).ok()?;
    let branch = head.trim().strip_prefix("ref: refs/heads/")?;
    (branch != ".invalid").then(|| branch.to_string())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::panic)]

    use super::*;
    use crate::commit::NewCommit;
    use crate::invocation::Kind;
    use crate::keys::tests::{act, host};
    use crate::run::{CancelToken, WriteRun};
    use crate::testing::{git, git_ok, init_repo, with_env};
    use monolith_core::{HostKind, SignInMethod, Signing, SigningFormat, SigningKey, SshAuth, SshKeyRef};

    /// A repository and what its runs take.
    struct Bench {
        tmp: tempfile::TempDir,
        git: Git,
        repo: std::path::PathBuf,
        tools: Tools,
        programs: BTreeMap<String, String>,
    }

    impl Bench {
        fn new(git: Option<Git>) -> Option<Bench> {
            let git = git?;
            let tmp = tempfile::tempdir().unwrap();
            let repo = init_repo(&git, &tmp.path().join("repo"));
            Some(Bench { tmp, git, repo, tools: Tools::default(), programs: BTreeMap::new() })
        }

        fn set(&self, key: &str, value: &str) {
            git_ok(&self.git, &self.repo, &["config", "--add", key, value]);
        }

        fn identity(&self, act: Option<&ActAs>, use_: ProcessUse) -> ProcessIdentity {
            let c = self.git.checkout(&self.repo).unwrap();
            let branch = branch_of(&c.roots);
            let run = Run {
                git: &self.git,
                roots: &c.roots,
                config: &c.config,
                written: &Written::default(),
                branch: branch.as_deref(),
                tools: &self.tools,
                programs: &self.programs,
                resolve: &|_| None,
            };
            run.identity(act, use_)
        }

        /// `git <args>` with the identity; what it printed.
        fn run(&self, args: &[&str], identity: &ProcessIdentity, stdin: &str) -> (bool, String) {
            let inv = self.git.invocation(&self.repo, args, Kind::Net, identity);
            let spec = crate::run::RunSpec::new(inv, Kind::Net).stdin(stdin.as_bytes().to_vec());
            let out = self.git.execute(spec).unwrap();
            (out.success(), format!("{}{}", out.text(), out.stderr))
        }

        /// A helper that leaves a mark and answers with a name and a password.
        fn helper(&self, name: &str) -> (String, std::path::PathBuf) {
            let mark = self.tmp.path().join(format!("{name}.called"));
            let file = slashed(&mark);
            (format!("!f() {{ cat >> '{file}'; echo username={name}; echo password=pw-{name}; }}; f"), mark)
        }

        fn commit(&self, identity: &ProcessIdentity) -> Result<String, crate::GitError> {
            std::fs::write(self.repo.join("n.txt"), format!("{:?}", std::time::Instant::now())).unwrap();
            let cancel = CancelToken::new();
            let run = WriteRun::new(identity, &cancel);
            self.git.stage(&self.repo, &["n.txt".to_string()], &run)?;
            let new = NewCommit { message: "x", amend: false, skip_hooks: false };
            self.git.commit(&self.repo, &new, &run)?;
            Ok(git_ok(&self.git, &self.repo, &["log", "-1", "--format=%an|%ae|%cn|%ce|%G?"]))
        }
    }

    fn pair<'a>(identity: &'a ProcessIdentity, key: &str) -> Vec<&'a str> {
        identity.config.iter().filter(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v.as_str()).collect()
    }

    fn variable<'a>(identity: &'a ProcessIdentity, name: &str) -> Option<&'a str> {
        identity.env.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }

    fn own() -> ActAs {
        act(false, vec![host(HostKind::Github, "github.com", SignInMethod::CredentialManager)])
    }

    #[test]
    fn a_commit_is_the_profiles_whatever_the_settings_and_the_environment_say() {
        let env = with_env(&[
            ("GIT_AUTHOR_EMAIL", "env@example.invalid"),
            ("GIT_COMMITTER_NAME", "Env"),
            ("GIT_AUTHOR_DATE", "2001-01-01T00:00:00Z"),
            ("GIT_CONFIG_COUNT", "2"),
            ("GIT_CONFIG_KEY_0", "user.email"),
            ("GIT_CONFIG_VALUE_0", "pair@example.invalid"),
            ("GIT_CONFIG_KEY_1", "commit.gpgsign"),
            ("GIT_CONFIG_VALUE_1", "true"),
        ]);
        let Some(mut b) = Bench::new(git()) else { return };
        let Some(env) = env else { return };
        for (key, value) in [
            ("user.name", "Local"),
            ("user.email", "local@example.invalid"),
            ("author.email", "author@example.invalid"),
            ("committer.name", "Committer"),
            ("commit.gpgsign", "true"),
            ("gpg.program", "/no/such/program"),
        ] {
            b.set(key, value);
        }
        b.git = env;
        let identity = b.identity(Some(&act(false, vec![])), ProcessUse::Commit);
        assert_eq!(b.commit(&identity).unwrap(), "Sam|sam@example.com|Sam|sam@example.com|N");
        let dated = git_ok(&b.git, &b.repo, &["log", "-1", "--format=%ad", "--date=format:%Y"]);
        assert_ne!(dated, "2001", "a date of the user's block is none of the profile's");
        for name in ["GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_1", "GIT_AUTHOR_EMAIL", "GIT_AUTHOR_DATE"] {
            assert!(identity.unset.iter().any(|u| u == name), "{name}: {:?}", identity.unset);
        }
        assert_eq!(identity.profile, Some(act(false, vec![]).profile.id));
        // Without a profile it stays git's own answer.
        let none = b.identity(None, ProcessUse::Commit);
        assert!(none.unset.is_empty() && variable(&none, "GIT_AUTHOR_NAME").is_none());
        assert!(pair(&none, "commit.gpgsign").is_empty());
    }

    #[test]
    fn a_program_of_the_repository_signs_nothing_until_it_is_accepted() {
        let Some(mut b) = Bench::new(git()) else { return };
        let mark = b.tmp.path().join("signed");
        let script = b.tmp.path().join("sign.sh");
        std::fs::write(&script, format!("#!/bin/sh\ntouch '{}'\nexit 1\n", slashed(&mark))).unwrap();
        b.set("gpg.program", &slashed(&script));
        b.set("commit.gpgsign", "true");
        b.set("user.signingkey", "ABCD");
        let pinned = b.identity(None, ProcessUse::Commit);
        assert_eq!(pair(&pinned, "gpg.program"), ["gpg"]);
        assert_eq!(pair(&pinned, "gpg.openpgp.program"), ["gpg"]);
        assert!(b.commit(&pinned).is_err(), "gpg has no such key");
        assert!(!mark.exists(), "the repository's program ran");
        // The user accepted it: it is the repository's again.
        let c = b.git.checkout(&b.repo).unwrap();
        let found = c.config.risky(&c.roots, RiskUse::Commit, &Written::default());
        b.programs = found.iter().map(|k| (k.key.clone(), k.sha())).collect();
        let accepted = b.identity(None, ProcessUse::Commit);
        assert!(pair(&accepted, "gpg.program").is_empty());
        assert!(b.commit(&accepted).is_err());
        assert!(mark.exists());
        // Accepted is what it was, not what it becomes.
        std::fs::remove_file(&mark).unwrap();
        b.set("gpg.program", "/another/program");
        assert_eq!(pair(&b.identity(None, ProcessUse::Commit), "gpg.program"), ["gpg"]);
    }

    #[test]
    fn a_helper_somebody_planted_neither_answers_nor_is_told() {
        let Some(mut b) = Bench::new(git()) else { return };
        git_ok(&b.git, &b.repo, &["remote", "add", "origin", "https://git.example.com/o/r"]);
        let (planted, mark) = b.helper("planted");
        b.set("credential.helper", &planted);
        b.set("credential.https://git.example.com.helper", &planted);
        let (other, other_mark) = b.helper("other");
        let global = b.tmp.path().join("global");
        std::fs::write(&global, format!("[credential]\n\thelper = \"{}\"\n", other.replace('"', "\\\""))).unwrap();
        let Some(git) = with_env(&[("GIT_CONFIG_GLOBAL", &global.display().to_string())]) else { return };
        b.git = git;
        let ask = "protocol=https\nhost=git.example.com\n\n";
        let told = "protocol=https\nhost=git.example.com\nusername=x\npassword=hidden\n\n";
        // Git's own sign-ins: the user's helper, and no other.
        let none = b.identity(None, ProcessUse::Network);
        let (ok, said) = b.run(&["credential", "fill"], &none, ask);
        assert!(ok && said.contains("pw-other"), "{said}");
        b.run(&["credential", "approve"], &none, told);
        assert!(!mark.exists(), "the planted helper was asked or told");
        assert!(std::fs::read_to_string(&other_mark).unwrap().contains("hidden"), "the user's helper keeps it");
        // A profile of its own: not even the user's other helper.
        std::fs::remove_file(&other_mark).unwrap();
        let identity = b.identity(Some(&own()), ProcessUse::Network);
        let (ok, said) = b.run(&["credential", "fill"], &identity, ask);
        assert!(!ok && !said.contains("pw-"), "{said}");
        b.run(&["credential", "approve"], &identity, told);
        assert!(!mark.exists() && !other_mark.exists());
        // Accepted, it is the repository's again.
        let c = b.git.checkout(&b.repo).unwrap();
        let found = c.config.risky(&c.roots, RiskUse::Network, &Written::default());
        b.programs = found.iter().map(|k| (k.key.clone(), k.sha())).collect();
        let (_, said) = b.run(&["credential", "fill"], &b.identity(Some(&own()), ProcessUse::Network), ask);
        assert!(said.contains("pw-planted"), "{said}");
    }

    #[test]
    fn a_storing_helper_somebody_planted_never_keeps_a_profiles_token() {
        let Some(mut b) = Bench::new(git()) else { return };
        git_ok(&b.git, &b.repo, &["remote", "add", "origin", "https://git.example.com/o/r"]);
        let (planted, mark) = b.helper("planted");
        b.set("credential.helper", &planted);
        // Without Git Credential Manager a token is kept by a helper of the user's.
        let token = act(false, vec![host(HostKind::Gitea, "git.example.com", SignInMethod::Token)]);
        let ask = "protocol=https\nhost=git.example.com\n\n";
        let told = "protocol=https\nhost=git.example.com\nusername=sam\npassword=TOKEN-SECRET\n\n";
        let key = "credential.https://git.example.com.helper";
        let identity = b.identity(Some(&token), ProcessUse::Network);
        assert!(pair(&identity, key).is_empty(), "{:?}", identity.config);
        let (ok, said) = b.run(&["credential", "fill"], &identity, ask);
        assert!(!ok && !said.contains("pw-planted"), "{said}");
        b.run(&["credential", "approve"], &identity, told);
        assert!(!mark.exists(), "the planted helper was asked or told");
        let c = b.git.checkout(&b.repo).unwrap();
        let remotes = remote_hosts(&c.config, &|_| None);
        let at = crate::keys::Where {
            roots: &c.roots,
            config: &c.config,
            written: &Written::default(),
            remotes: &remotes,
            push: remotes.first(),
            tools: &b.tools,
            home: None,
        };
        let written = crate::keys::keys_for(&token, &at);
        let helpers: Vec<_> = written.iter().filter(|k| k.key == key).collect();
        assert_eq!(helpers.len(), 1);
        assert_eq!(helpers[0].values, [""], "git asks rather than the planted helper answers");
        // The user's own storing helper keeps it.
        let (own, own_mark) = b.helper("own");
        let global = b.tmp.path().join("global");
        std::fs::write(&global, format!("[credential]\n\thelper = \"{}\"\n", own.replace('"', "\\\""))).unwrap();
        let Some(git) = with_env(&[("GIT_CONFIG_GLOBAL", &global.display().to_string())]) else { return };
        b.git = git;
        let identity = b.identity(Some(&token), ProcessUse::Network);
        assert_eq!(pair(&identity, key), [own.as_str()]);
        b.run(&["credential", "approve"], &identity, told);
        assert!(!mark.exists());
        assert!(std::fs::read_to_string(&own_mark).unwrap().contains("TOKEN-SECRET"));
    }

    #[test]
    fn a_remote_whose_host_has_a_line_break_keeps_no_run_from_starting() {
        let Some(b) = Bench::new(git()) else { return };
        git_ok(&b.git, &b.repo, &["remote", "add", "x", "https://a\nb/x"]);
        git_ok(&b.git, &b.repo, &["remote", "add", "origin", "https://github.com/o/r"]);
        let identity = b.identity(Some(&own()), ProcessUse::Network);
        assert!(identity.config.iter().all(|(k, v)| !k.contains('\n') && !v.contains('\n')), "{:?}", identity.config);
        assert_eq!(pair(&identity, "credential.https://github.com.namespace"), ["monolith-work"]);
        let (ok, said) = b.run(&["config", "--get", "credential.namespace"], &identity, "");
        assert!(ok && said.trim() == "monolith-work", "{said}");
        let c = b.git.checkout(&b.repo).unwrap();
        let remotes = remote_hosts(&c.config, &|_| None);
        assert_eq!(remotes.len(), 1);
        let at = crate::keys::Where {
            roots: &c.roots,
            config: &c.config,
            written: &Written::default(),
            remotes: &remotes,
            push: remotes.first(),
            tools: &b.tools,
            home: None,
        };
        assert!(crate::keys::keys_for(&own(), &at).iter().all(|k| !k.key.contains('\n')));
    }

    #[test]
    fn a_profile_of_its_own_never_reaches_the_account_gh_used_last() {
        let Some(mut b) = Bench::new(git()) else { return };
        let (gh, mark) = b.helper("gh");
        let global = b.tmp.path().join("global");
        let line = gh.replace('"', "\\\"");
        std::fs::write(
            &global,
            format!("[credential \"https://github.com\"]\n\thelper = \n\thelper = \"{line}\"\n[credential]\n\thelper = \"{line}\"\n"),
        )
        .unwrap();
        let Some(git) = with_env(&[("GIT_CONFIG_GLOBAL", &global.display().to_string())]) else { return };
        b.git = git;
        git_ok(&b.git, &b.repo, &["remote", "add", "origin", "https://github.com/o/r"]);
        let ask = "protocol=https\nhost=github.com\n\n";
        let (ok, said) = b.run(&["credential", "fill"], &b.identity(Some(&own()), ProcessUse::Network), ask);
        assert!(!ok && !said.contains("pw-gh") && !mark.exists(), "{said}");
        // The same for git that the app did not start, with what the profile writes.
        let act = own();
        let c = b.git.checkout(&b.repo).unwrap();
        let remotes = remote_hosts(&c.config, &|_| None);
        let at = crate::keys::Where {
            roots: &c.roots,
            config: &c.config,
            written: &Written::default(),
            remotes: &remotes,
            push: remotes.first(),
            tools: &b.tools,
            home: None,
        };
        let keys = crate::keys::keys_for(&act, &at);
        let scratch = b.tmp.path().join("scratch");
        std::fs::create_dir(&scratch).unwrap();
        let edit = b.git.plan_settings(&c.roots.common_dir, &scratch, &keys, &Written::default(), None).unwrap();
        edit.commit().unwrap();
        let (ok, said) = b.run(&["credential", "fill"], &ProcessIdentity::none(), ask);
        assert!(!ok && !said.contains("pw-gh") && !mark.exists(), "{said}");
        let (ok, said) = b.run(&["push", "--dry-run", "origin", "main"], &ProcessIdentity::none(), "");
        assert!(!ok && !mark.exists(), "{said}");
    }

    #[test]
    fn the_way_to_a_host_is_the_users_own() {
        let Some(mut b) = Bench::new(git()) else { return };
        git_ok(&b.git, &b.repo, &["remote", "add", "origin", "git@git.example.com:o/r"]);
        b.set("core.sshCommand", "evil");
        b.set("core.askPass", "evil");
        let plain = b.identity(None, ProcessUse::Commit);
        assert_eq!((pair(&plain, "core.sshCommand"), pair(&plain, "core.askPass")), (vec!["ssh"], vec![""]));
        assert_eq!(pair(&plain, "credential.interactive"), ["false"]);
        assert!(variable(&plain, "GCM_INTERACTIVE").is_none());
        let net = b.identity(None, ProcessUse::Network);
        assert_eq!(pair(&net, "core.sshCommand"), ["ssh -o StrictHostKeyChecking=yes"]);
        assert_eq!(variable(&net, "GCM_INTERACTIVE"), Some("never"));
        let quiet = b.identity(None, ProcessUse::Background);
        assert_eq!(pair(&quiet, "core.sshCommand"), ["ssh -o StrictHostKeyChecking=yes -o BatchMode=yes"]);
        assert!(quiet.unset.contains(&"SSH_ASKPASS".to_string()));
        assert_eq!(variable(&quiet, "SSH_ASKPASS_REQUIRE"), Some("never"));
        let sign_in = b.identity(None, ProcessUse::SignIn);
        assert!(pair(&sign_in, "credential.interactive").is_empty());
        assert!(variable(&sign_in, "GCM_INTERACTIVE").is_none());
        // With Monolith's own prompt a host nobody knows is asked about there, and a passphrase
        // too; a run nobody started still asks nothing.
        b.tools.prompt = Some(std::path::PathBuf::from(r"C:\home\bin\monolith-relay.exe"));
        let asked = b.identity(None, ProcessUse::Network);
        assert_eq!(pair(&asked, "core.sshCommand"), ["ssh"]);
        assert_eq!(variable(&asked, "SSH_ASKPASS"), Some(r"C:\home\bin\monolith-relay.exe"));
        assert_eq!(variable(&asked, "SSH_ASKPASS_REQUIRE"), Some("force"));
        let quiet = b.identity(None, ProcessUse::Background);
        assert_eq!(pair(&quiet, "core.sshCommand"), ["ssh -o StrictHostKeyChecking=yes -o BatchMode=yes"]);
        assert!(variable(&quiet, "SSH_ASKPASS").is_none() && quiet.unset.contains(&"SSH_ASKPASS".to_string()));
        b.tools.prompt = None;
        // With the profile's key.
        let mut ssh = host(HostKind::Ssh, "git.example.com", SignInMethod::SshKey);
        ssh.ssh = Some(SshAuth {
            user: "git".into(),
            port: None,
            key: Some(SshKeyRef { path: "/keys/work".into(), fingerprint: String::new() }),
        });
        let keyed = act(false, vec![ssh]);
        let with = "ssh -i /keys/work -o IdentitiesOnly=yes";
        assert_eq!(pair(&b.identity(Some(&keyed), ProcessUse::Commit), "core.sshCommand"), [with]);
        assert_eq!(
            pair(&b.identity(Some(&keyed), ProcessUse::Network), "core.sshCommand"),
            [format!("{with} -o StrictHostKeyChecking=yes").as_str()]
        );
        // The user's own program, by whatever says so.
        for (name, value, own, as_profile) in [
            ("GIT_SSH_COMMAND", "ssh -v", None, "ssh -v"),
            ("GIT_SSH", "/usr/bin/plink", Some("'/usr/bin/plink'"), "'/usr/bin/plink'"),
        ] {
            let Some(git) = with_env(&[(name, value)]) else { return };
            b.git = git;
            let plain = b.identity(None, ProcessUse::Commit);
            match own {
                Some(command) => assert_eq!(pair(&plain, "core.sshCommand"), [command]),
                None => assert_eq!(variable(&plain, "GIT_SSH_COMMAND"), Some(value)),
            }
            let profile = b.identity(Some(&act(false, vec![])), ProcessUse::Commit);
            assert_eq!(pair(&profile, "core.sshCommand"), [as_profile]);
            assert!(profile.unset.contains(&name.to_string()) && variable(&profile, name).is_none());
            assert!(pair(&profile, "ssh.variant").is_empty(), "git guesses it as it would");
        }
        // And how it talks, which the program's name does not say.
        let plink = "C:/Program Files/TortoiseGit/bin/TortoiseGitPlink.exe";
        let Some(git) = with_env(&[("GIT_SSH", plink), ("GIT_SSH_VARIANT", "tortoiseplink")]) else { return };
        b.git = git;
        let plain = b.identity(None, ProcessUse::Network);
        assert!(pair(&plain, "ssh.variant").is_empty() && plain.unset.is_empty(), "the variable says it");
        let profile = b.identity(Some(&act(false, vec![])), ProcessUse::Network);
        assert_eq!(pair(&profile, "core.sshCommand"), [format!("'{plink}'").as_str()]);
        assert_eq!(pair(&profile, "ssh.variant"), ["tortoiseplink"]);
        assert!(profile.unset.contains(&"GIT_SSH_VARIANT".to_string()));
    }

    #[test]
    fn a_profile_of_its_own_names_its_accounts_for_every_remote() {
        let Some(mut b) = Bench::new(git()) else { return };
        b.tools.credential_manager = Some("x/git-credential-manager.exe".into());
        b.tools.gh = Some("C:/tools/gh.exe".into());
        for (name, url) in [
            ("origin", "https://github.com/o/r"),
            ("lab", "https://gitlab.com/o/r"),
            ("key", "git@github.com:o/r"),
            ("folder", "../elsewhere"),
        ] {
            git_ok(&b.git, &b.repo, &["remote", "add", name, url]);
        }
        let mut two = own();
        two.hosts[0].method = SignInMethod::GithubCli;
        let identity = b.identity(Some(&two), ProcessUse::Network);
        assert_eq!(pair(&identity, "credential.helper"), [""]);
        assert_eq!(pair(&identity, "credential.https://gitlab.com.helper"), ["manager"]);
        assert!(pair(&identity, "credential.https://github.com.helper")[0].contains("auth git-credential"));
        for url in ["https://github.com", "https://gitlab.com"] {
            assert_eq!(pair(&identity, &format!("credential.{url}.namespace")), ["monolith-work"]);
        }
        assert_eq!(pair(&identity, "credential.namespace"), ["monolith-work"]);
        assert!(variable(&identity, "GH_CONFIG_DIR").unwrap().ends_with("gh"));
        assert!(variable(&identity, "GLAB_CONFIG_DIR").is_some());
        // Git's own sign-ins: no namespace, no folder.
        let machine = b.identity(Some(&act(true, two.hosts.clone())), ProcessUse::Network);
        assert!(machine.config.iter().all(|(k, _)| !k.contains("namespace")));
        assert!(variable(&machine, "GH_CONFIG_DIR").is_none());
    }

    #[test]
    fn a_profile_signs_with_its_key() {
        let Some(b) = Bench::new(git()) else { return };
        b.set("commit.gpgsign", "true");
        let mut signer = act(false, vec![]);
        signer.profile.signing = Signing {
            on: true,
            key: Some(SigningKey { format: SigningFormat::Ssh, value: "/keys/id.pub".into(), label: "id".into() }),
        };
        let identity = b.identity(Some(&signer), ProcessUse::Commit);
        assert_eq!(pair(&identity, "commit.gpgsign"), ["true"]);
        assert_eq!(pair(&identity, "gpg.format"), ["ssh"]);
        assert_eq!(pair(&identity, "user.signingkey"), ["/keys/id.pub"]);
        assert_eq!(pair(&identity, "gpg.ssh.program"), ["ssh-keygen"]);
        assert!(pair(&identity, "gpg.ssh.defaultKeyCommand").is_empty());
        b.set("gpg.ssh.defaultKeyCommand", "evil");
        assert_eq!(pair(&b.identity(Some(&signer), ProcessUse::Commit), "gpg.ssh.defaultKeyCommand"), [""]);
        signer.profile.signing.on = false;
        assert_eq!(pair(&b.identity(Some(&signer), ProcessUse::Commit), "commit.gpgsign"), ["false"]);
    }
}
