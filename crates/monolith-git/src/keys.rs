//! What a Git profile writes into a repository's own settings
//! (docs/design/redesign/git-profiles.md 6.5). Pure and ordered; [`crate::settings_file`] writes
//! it, [`crate::identity`] gives the app's own runs the same.
//!
//! A profile with hosts of its own signs in with them and nothing else: its sign-ins are in a
//! namespace of their own, and for every HTTPS host a remote names the helpers of the user's own
//! setup are taken out of git's way, so that none of them answers with another account.

use std::path::{Path, PathBuf};

use monolith_core::redact::redact;
use monolith_core::{
    GitHost, GitProfile, GitProfileId, HostKind, KeyValues, RemoteProtocol, SignInMethod, SigningFormat, SigningKey,
    Written,
};

use crate::RepoRoots;
use crate::config::{Config, same_key};
use crate::hosts::{RemoteHost, helper_chain};
use crate::tools::{Tools, is_credential_manager, keeps_tokens, quoted, slashed};

/// The client Git Credential Manager has built in for Gitea and Forgejo: its own public
/// registration there (`WellKnown.GiteaClientId` in its source), not a secret. With it written,
/// an expired sign-in is renewed whatever the server calls itself.
pub const GITEA_CLIENT: &str = "e90ee53c-94e2-48ac-9358-a874fb9e0662";

/// A profile, as its repositories use it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ActAs {
    pub profile: GitProfile,
    pub hosts: Vec<GitHost>,
    /// The profile's own folder: `gh` and `glab` keep theirs in it.
    pub dir: PathBuf,
    /// Where its sign-ins are in Git Credential Manager.
    pub namespace: String,
}

/// The namespace of a profile's sign-ins. Debug builds have their own.
pub fn namespace(id: &GitProfileId, debug: bool) -> String {
    format!("monolith-{}{id}", if debug { "dev-" } else { "" })
}

impl ActAs {
    /// The profile signs in by itself, and never with the user's other sign-ins.
    pub fn own_mode(&self) -> bool {
        !self.profile.machine && !self.hosts.is_empty()
    }

    /// Commits to this host carry this address.
    pub fn email(&self, push: Option<&RemoteHost>) -> String {
        let host = push.and_then(|p| p.find(&self.hosts));
        host.and_then(|h| h.commit_email.clone()).unwrap_or_else(|| self.profile.author_email.clone())
    }

    /// Where the profile's `gh` and `glab` keep what they know, by the variable that says so. A
    /// tool whose usual sign-in the profile uses has none.
    pub fn tool_folders(&self) -> Vec<(&'static str, PathBuf)> {
        if !self.own_mode() {
            return Vec::new();
        }
        let usual = |kind: HostKind| self.hosts.iter().any(|h| h.kind == kind && h.machine_sign_in);
        [("GH_CONFIG_DIR", "gh", HostKind::Github), ("GLAB_CONFIG_DIR", "glab", HostKind::Gitlab)]
            .into_iter()
            .filter(|(_, _, kind)| !usual(*kind))
            .map(|(name, folder, _)| (name, self.dir.join(folder)))
            .collect()
    }

    /// The helper that runs a command line tool as this profile (in its usual folder for a
    /// sign-in the user's other tools use). `None` when it is not there.
    fn tool_helper(&self, host: &GitHost, tools: &Tools) -> Option<String> {
        let (variable, folder, program) = match host.method {
            SignInMethod::GithubCli => ("GH_CONFIG_DIR", "gh", tools.gh.as_deref()?),
            SignInMethod::GitlabCli => ("GLAB_CONFIG_DIR", "glab", tools.glab.as_deref()?),
            _ => return None,
        };
        let program = quoted(&slashed(program))?;
        if host.machine_sign_in {
            return Some(format!("!{program} auth git-credential"));
        }
        let folder = quoted(&slashed(&self.dir.join(folder)))?;
        Some(format!("!{variable}={folder} {program} auth git-credential"))
    }

    /// The one helper that answers for a remote's host. Of `config` only the user's own setup
    /// counts: a helper a repository's settings name never becomes the profile's. `None`: nothing
    /// does, so git asks.
    pub(crate) fn helper(&self, remote: &RemoteHost, config: &Config, tools: &Tools) -> Option<String> {
        let host = remote.sign_in(&self.hosts);
        match host.map(|h| h.method) {
            Some(SignInMethod::GithubCli | SignInMethod::GitlabCli) => self.tool_helper(host?, tools),
            method => tools.credential_manager_helper().or_else(|| {
                // A token is where it was put when it was typed; never in a Credential Manager
                // this computer may not ask (not there, or the real one in a debug build).
                let keeps = |h: &&&str| keeps_tokens(h) && !is_credential_manager(h, tools);
                let own = config.of_the_user();
                let chain = helper_chain(&own, &remote.url());
                method
                    .filter(|m| *m == SignInMethod::Token)
                    .and_then(|_| chain.iter().find(keeps).map(|h| (*h).to_string()))
            }),
        }
    }

    /// What tells git's helpers the account and the kind of a remote's host.
    pub(crate) fn account_keys(&self, remote: &RemoteHost) -> Vec<(String, String)> {
        let Some(host) = remote.sign_in(&self.hosts) else { return Vec::new() };
        if !matches!(host.method, SignInMethod::CredentialManager | SignInMethod::Token) {
            return Vec::new();
        }
        let url = remote.url();
        let key = |name: &str| format!("credential.{url}.{name}");
        let mut out = Vec::new();
        // GitLab's browser sign-in is kept under one name for every account; a token by its login.
        if let Some(user) = host.credential_user.as_ref().filter(|_| crate::credential::names_account(host)) {
            out.push((key("username"), user.clone()));
        }
        if let Some(provider) = provider(host.kind, &remote.name) {
            out.push((key("provider"), provider.to_string()));
        }
        if host.kind == HostKind::Gitea && host.method == SignInMethod::CredentialManager {
            out.push((key("oauthClientId"), GITEA_CLIENT.to_string()));
            out.push((key("oauthRedirectUri"), "http://127.0.0.1".to_string()));
            out.push((key("oauthAuthorizeEndpoint"), format!("{url}/login/oauth/authorize")));
            out.push((key("oauthTokenEndpoint"), format!("{url}/login/oauth/access_token")));
        }
        if host.kind == HostKind::AzureDevops
            && host.method == SignInMethod::CredentialManager
            && let (Some(org), Some(user)) = (&remote.org, &host.credential_user)
        {
            out.push((format!("credential.azrepos:org/{org}.username"), user.clone()));
        }
        out
    }

    /// In whose namespace a remote's host keeps its sign-in.
    pub(crate) fn namespace_of(&self, remote: &RemoteHost) -> &str {
        let usual = remote.sign_in(&self.hosts).is_some_and(|h| h.machine_sign_in);
        if usual { "git" } else { &self.namespace }
    }

    /// The SSH program with the keys the profile chose for the remotes' hosts. `None`: no key is
    /// chosen, or the program is not OpenSSH.
    pub(crate) fn ssh_command(&self, base: &str, remotes: &[RemoteHost], home: Option<&Path>) -> Option<String> {
        if !is_open_ssh(base) {
            return None;
        }
        let mut keys: Vec<String> = Vec::new();
        for remote in remotes.iter().filter(|r| r.protocol == RemoteProtocol::Ssh) {
            let key = remote.sign_in(&self.hosts).and_then(|h| h.ssh.as_ref()).and_then(|s| s.key.as_ref());
            if let Some(word) = key.and_then(|k| shell_path(&key_path(Path::new(&k.path), home)))
                && !keys.contains(&word)
            {
                keys.push(word);
            }
        }
        if keys.is_empty() {
            return None;
        }
        let keys: Vec<String> = keys.iter().map(|k| format!("-i {k}")).collect();
        Some(format!("{base} {} -o IdentitiesOnly=yes", keys.join(" ")))
    }
}

/// What Git Credential Manager has to be told of a host it does not know by its name.
pub(crate) fn provider(kind: HostKind, name: &str) -> Option<&'static str> {
    let is = |host: &str| name == host || name.ends_with(&format!(".{host}"));
    match kind {
        HostKind::Github => (!(is("github.com") || name.starts_with("github."))).then_some("github"),
        HostKind::Gitlab => (!(is("gitlab.com") || name.starts_with("gitlab."))).then_some("gitlab"),
        HostKind::Bitbucket => (!is("bitbucket.org")).then_some("bitbucket"),
        HostKind::Gitea | HostKind::Https => Some("generic"),
        HostKind::AzureDevops | HostKind::Ssh => None,
    }
}

/// The SSH program of the user's own setup.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SshProgram {
    /// As a line of git's shell.
    pub command: String,
    /// It speaks OpenSSH's options: `ssh.variant` (or `GIT_SSH_VARIANT`) says `ssh`, or, without
    /// one or with `auto`, the program is called `ssh`.
    pub open_ssh: bool,
}

impl SshProgram {
    /// As git picks it: `GIT_SSH_COMMAND`, then `core.sshCommand` of the protected scopes, then
    /// `GIT_SSH` (a program, no shell words). `None`: nothing is set, and git runs its own `ssh`.
    pub fn configured(git: &crate::Git, config: &Config) -> Option<SshProgram> {
        let command = git
            .variable("GIT_SSH_COMMAND")
            .map(str::to_string)
            .or_else(|| config.protected("core.sshCommand").map(str::to_string))
            .or_else(|| git.variable("GIT_SSH").and_then(|p| quoted(&slashed(Path::new(p)))))
            .filter(|c| !c.trim().is_empty())?;
        let variant = git.variable("GIT_SSH_VARIANT").or_else(|| config.protected("ssh.variant"));
        let open_ssh = match variant.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
            Some("ssh") => true,
            None | Some("" | "auto") => is_open_ssh(&command),
            Some(_) => false,
        };
        Some(SshProgram { command, open_ssh })
    }
}

/// The program a command line starts is OpenSSH's.
pub(crate) fn is_open_ssh(command: &str) -> bool {
    let command = command.trim();
    let program = match command.chars().next() {
        Some(q @ ('"' | '\'')) => command[1..].split(q).next().unwrap_or_default(),
        _ => command.split(' ').next().unwrap_or_default(),
    };
    let name = program.rsplit(['/', '\\']).next().unwrap_or_default().to_ascii_lowercase();
    name == "ssh" || name == "ssh.exe"
}

/// A key as git's settings name it: one in the user's `.ssh` folder by `~`, which every git of
/// this user finds (that of a Linux subsystem too).
fn key_path(path: &Path, home: Option<&Path>) -> String {
    let ssh = home.map(|h| h.join(".ssh"));
    match (ssh, path.file_name()) {
        (Some(ssh), Some(name)) if path.parent().is_some_and(|p| crate::same_path(p, &ssh)) => {
            format!("~/.ssh/{}", name.to_string_lossy())
        }
        _ => slashed(path),
    }
}

/// A path as one word of a shell line.
fn shell_path(path: &str) -> Option<String> {
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '~' | '/' | '.' | '-' | '_' | ':');
    if path.chars().all(plain) { Some(path.to_string()) } else { quoted(path) }
}

/// A signing key as `user.signingkey` takes it.
fn signing_value(key: &SigningKey, home: Option<&Path>) -> String {
    let literal = key.value.starts_with("key::") || key.value.starts_with("ssh-") || key.value.contains(' ');
    if key.format != SigningFormat::Ssh || literal && !Path::new(&key.value).is_absolute() {
        return key.value.clone();
    }
    key_path(Path::new(&key.value), home)
}

/// The keys a profile's signing needs; `paths`: those that name a file too.
pub(crate) fn signing_keys(profile: &GitProfile, home: Option<&Path>, paths: bool) -> Vec<(String, String)> {
    let signing = &profile.signing;
    let mut out = Vec::new();
    match (signing.on, &signing.key) {
        (true, Some(key)) if key.format == SigningFormat::Ssh && !paths => {}
        (true, Some(key)) => {
            out.push(("commit.gpgsign".to_string(), "true".to_string()));
            out.push(("gpg.format".to_string(), key.format.as_str().to_string()));
            out.push(("user.signingkey".to_string(), signing_value(key, home)));
        }
        (on, _) => out.push(("commit.gpgsign".to_string(), on.to_string())),
    }
    out
}

/// A repository, as the keys depend on it.
pub struct Where<'a> {
    pub roots: &'a RepoRoots,
    /// As git reads it there.
    pub config: &'a Config,
    /// What of it is Monolith's.
    pub written: &'a Written,
    /// Where its remotes are, and the one a push goes to.
    pub remotes: &'a [RemoteHost],
    pub push: Option<&'a RemoteHost>,
    pub tools: &'a Tools,
    pub home: Option<&'a Path>,
}

/// A folder on another computer, or in a Linux subsystem.
fn is_network(path: &Path) -> bool {
    let text = path.to_string_lossy();
    let text = text.strip_prefix(r"\\?\UNC").map(|rest| format!(r"\{rest}")).unwrap_or(text.into_owned());
    cfg!(windows) && text.starts_with(r"\\") && !text.starts_with(r"\\?\") && !text.starts_with(r"\\.\")
}

/// The keys `act` has in a repository's settings, in the order they are written.
pub fn keys_for(act: &ActAs, at: &Where<'_>) -> Vec<KeyValues> {
    // What git would read if Monolith had written nothing.
    let base = at.config.without(at.roots, at.written);
    let in_repository = |key: &str| base.entries().iter().any(|e| e.scope.is_repository() && same_key(&e.key, key));
    let files = !is_network(&at.roots.common_dir);
    let own = act.own_mode();
    let mut out: Vec<KeyValues> = Vec::new();
    // The user's own setup stays what it is where it says the same.
    let put = |out: &mut Vec<KeyValues>, key: String, value: String| {
        let same = match key.as_str() {
            "commit.gpgsign" => base.bool(&key).unwrap_or(false) == (value == "true"),
            "gpg.format" => base.get(&key).unwrap_or("openpgp") == value,
            key => base.get(key) == Some(value.as_str()),
        };
        if !(act.profile.machine && same) {
            out.push(KeyValues::one(key, value));
        }
    };

    let (name, email) = (&act.profile.author_name, &act.email(at.push));
    put(&mut out, "user.name".into(), name.clone());
    put(&mut out, "user.email".into(), email.clone());
    // Where these are, they would win.
    for (key, value) in
        [("author.name", name), ("author.email", email), ("committer.name", name), ("committer.email", email)]
    {
        if in_repository(key) {
            put(&mut out, key.into(), value.clone());
        }
    }
    for (key, value) in signing_keys(&act.profile, at.home, files) {
        put(&mut out, key, value);
    }
    if own {
        put(&mut out, "credential.namespace".into(), act.namespace.clone());
    }
    let mut seen: Vec<String> = Vec::new();
    for remote in at.remotes.iter().filter(|r| r.protocol == RemoteProtocol::Https) {
        let url = remote.url();
        if seen.contains(&url) {
            continue;
        }
        if own && act.namespace_of(remote) != act.namespace {
            put(&mut out, format!("credential.{url}.namespace"), act.namespace_of(remote).to_string());
        }
        for (key, value) in act.account_keys(remote) {
            put(&mut out, key, value);
        }
        out.extend(helper_key(act, remote, &base, at.tools));
        seen.push(url);
    }
    if files {
        let program = base.protected("core.sshCommand").unwrap_or("ssh");
        if let Some(command) = act.ssh_command(program, at.remotes, at.home) {
            put(&mut out, "core.sshCommand".into(), command);
        }
    }
    out
}

/// The helpers for a remote's host, when those git would ask are not the profile's: none, then
/// the profile's, which is one of the user's own setup. `base`: the settings without what
/// Monolith wrote.
fn helper_key(act: &ActAs, remote: &RemoteHost, base: &Config, tools: &Tools) -> Option<KeyValues> {
    let method = remote.sign_in(&act.hosts).map(|h| h.method);
    let line = matches!(method, Some(SignInMethod::GithubCli | SignInMethod::GitlabCli));
    if !act.own_mode() && !line {
        return None;
    }
    let url = remote.url();
    let key = format!("credential.{url}.helper");
    let helper = act.helper(remote, base, tools);
    let chain = helper_chain(base, &url);
    let alone = match &helper {
        Some(h) if line => chain == [h.as_str()],
        Some(_) => !chain.is_empty() && chain.iter().all(|h| is_credential_manager(h, tools)),
        None => chain.is_empty(),
    };
    // A line somebody wrote a password into is not taken out: what it held would be kept.
    let secret = base.entries().iter().any(|e| {
        let value = e.value.as_deref().unwrap_or_default();
        e.scope.is_repository()
            && same_key(&e.key, &key)
            && (value.to_ascii_lowercase().contains("password=") || redact(value) != value)
    });
    (!alone && !secret).then(|| KeyValues { key, values: std::iter::once(String::new()).chain(helper).collect() })
}

#[cfg(test)]
pub(crate) mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::config;
    use monolith_core::{ApiAccess, GitHostId, HostState, KeyLines, Signing, SshAuth, SshKeyRef, Timestamp};

    pub fn act(machine: bool, hosts: Vec<GitHost>) -> ActAs {
        ActAs {
            profile: GitProfile {
                id: GitProfileId::new("work"),
                label: "Work".into(),
                color: "#8457c9".into(),
                author_name: "Sam".into(),
                author_email: "sam@example.com".into(),
                signing: Signing::default(),
                machine,
                position: 0,
                created_at: Timestamp(0),
            },
            hosts,
            dir: PathBuf::from(if cfg!(windows) { r"D:\mono home\git\work" } else { "/mono home/git/work" }),
            namespace: namespace(&GitProfileId::new("work"), false),
        }
    }

    pub fn host(kind: HostKind, address: &str, method: SignInMethod) -> GitHost {
        GitHost {
            id: GitHostId::new(address),
            profile_id: GitProfileId::new("work"),
            kind,
            flavour: None,
            address: address.into(),
            method,
            machine_sign_in: false,
            username: Some("sam".into()),
            user_id: None,
            credential_user: Some("sam-user".into()),
            commit_email: None,
            account_email: None,
            ssh: None,
            api: ApiAccess::Unknown,
            state: HostState::Connected,
            checked_at: None,
            position: 0,
        }
    }

    fn tools(manager: bool, cli: bool) -> Tools {
        let program = |name: &str| {
            Some(PathBuf::from(if cfg!(windows) { format!("C:/tools/{name}.exe") } else { format!("/tools/{name}") }))
        };
        Tools {
            credential_manager: program("git-credential-manager").filter(|_| manager),
            gh: program("gh").filter(|_| cli),
            glab: program("glab").filter(|_| cli),
            ..Tools::default()
        }
    }

    fn roots() -> RepoRoots {
        let top = PathBuf::from(if cfg!(windows) { r"C:\src\atlas" } else { "/src/atlas" });
        RepoRoots { git_dir: top.join(".git"), common_dir: top.join(".git"), top_level: top }
    }

    fn config_of(entries: &[(&str, &str, &str)]) -> Config {
        let mut out = Vec::new();
        for (scope, key, value) in entries {
            let file = if *scope == "local" { ".git/config" } else { "C:/x/gitconfig" };
            out.extend_from_slice(format!("{scope}\0file:{file}\0{key}\n{value}\0").as_bytes());
        }
        config::parse(&out).unwrap()
    }

    /// The keys as one text each.
    fn keys(act: &ActAs, config: &Config, written: &Written, remotes: &[&str], tools: &Tools) -> Vec<String> {
        let remotes: Vec<RemoteHost> = remotes
            .iter()
            .map(|u| RemoteHost::of(&crate::remote_url::RemoteUrl::parse(u), &|_| None).unwrap())
            .collect();
        let home = PathBuf::from(if cfg!(windows) { r"C:\Users\sam" } else { "/home/sam" });
        let at = Where {
            roots: &roots(),
            config,
            written,
            remotes: &remotes,
            push: remotes.first(),
            tools,
            home: Some(&home),
        };
        keys_for(act, &at).into_iter().map(|k| format!("{}={}", k.key, k.values.join("|"))).collect()
    }

    const GLOBAL: &[(&str, &str, &str)] = &[
        ("system", "credential.helper", "manager"),
        ("global", "user.name", "Sam"),
        ("global", "user.email", "sam@example.com"),
    ];

    #[test]
    fn the_machine_profile_writes_only_what_differs() {
        let machine = act(true, vec![]);
        let none = Written::default();
        assert!(keys(&machine, &config_of(GLOBAL), &none, &["https://github.com/o/r"], &tools(true, false)).is_empty());
        let mut entries = GLOBAL.to_vec();
        entries.push(("local", "user.email", "other@example.com"));
        entries.push(("local", "author.name", "Other"));
        entries.push(("local", "commit.gpgsign", "true"));
        assert_eq!(
            keys(&machine, &config_of(&entries), &none, &[], &tools(true, false)),
            ["user.email=sam@example.com", "author.name=Sam", "commit.gpgsign=false"]
        );
        // What Monolith wrote itself is not the user's: the same comes out again.
        let written = Written {
            applied: vec![KeyValues::one("user.email", "sam@example.com")],
            previous: vec![KeyValues::one("user.email", "other@example.com")],
            lines: vec![KeyLines { key: "user.email".into(), old: Vec::new(), new: Vec::new() }],
        };
        let mut now = GLOBAL.to_vec();
        now.push(("local", "user.email", "sam@example.com"));
        assert_eq!(
            keys(&machine, &config_of(&now), &written, &[], &tools(true, false)),
            ["user.email=sam@example.com"]
        );
        // Its account on a host, where several are signed in.
        let hosted = act(true, vec![host(HostKind::Github, "github.com", SignInMethod::CredentialManager)]);
        assert_eq!(
            keys(&hosted, &config_of(GLOBAL), &none, &["https://github.com/o/r"], &tools(true, false)),
            ["credential.https://github.com.username=sam-user"]
        );
        let mut entries = GLOBAL.to_vec();
        entries.push(("global", "credential.https://github.com.username", "sam-user"));
        assert!(
            keys(&hosted, &config_of(&entries), &none, &["https://github.com/o/r"], &tools(true, false)).is_empty()
        );
    }

    #[test]
    fn a_profile_without_hosts_is_an_author_only() {
        assert_eq!(
            keys(
                &act(false, vec![]),
                &config_of(GLOBAL),
                &Written::default(),
                &["https://github.com/o/r"],
                &tools(true, true)
            ),
            ["user.name=Sam", "user.email=sam@example.com", "commit.gpgsign=false"]
        );
    }

    /// `kind, address, method, remote, keys of the host`.
    type Row = (HostKind, &'static str, SignInMethod, &'static str, &'static [&'static str]);

    #[test]
    fn every_kind_of_host_has_its_keys() {
        use HostKind as K;
        use SignInMethod as M;
        let rows: &[Row] = &[
            (
                K::Github,
                "github.com",
                M::CredentialManager,
                "https://github.com/o/r",
                &["credential.https://github.com.username=sam-user"],
            ),
            (
                K::Github,
                "code.example.com",
                M::CredentialManager,
                "https://code.example.com/o/r",
                &[
                    "credential.https://code.example.com.username=sam-user",
                    "credential.https://code.example.com.provider=github",
                ],
            ),
            (
                K::Github,
                "github.com",
                M::GithubCli,
                "https://github.com/o/r",
                &[
                    "credential.https://github.com.helper=|!GH_CONFIG_DIR='D:/mono home/git/work/gh' 'C:/tools/gh.exe' auth git-credential",
                ],
            ),
            (
                K::Github,
                "github.com",
                M::Token,
                "https://github.com/o/r",
                &["credential.https://github.com.username=sam-user"],
            ),
            // GitLab keeps every account under one name.
            (K::Gitlab, "gitlab.com", M::CredentialManager, "https://gitlab.com/o/r", &[]),
            (
                K::Gitlab,
                "git.example.com:8443",
                M::Token,
                "https://git.example.com:8443/o/r",
                &[
                    "credential.https://git.example.com:8443.username=sam-user",
                    "credential.https://git.example.com:8443.provider=gitlab",
                ],
            ),
            (
                K::Gitlab,
                "gitlab.com",
                M::GitlabCli,
                "https://gitlab.com/o/r",
                &[
                    "credential.https://gitlab.com.helper=|!GLAB_CONFIG_DIR='D:/mono home/git/work/glab' 'C:/tools/glab.exe' auth git-credential",
                ],
            ),
            (
                K::Bitbucket,
                "bitbucket.org",
                M::CredentialManager,
                "https://bitbucket.org/o/r",
                &["credential.https://bitbucket.org.username=sam-user"],
            ),
            (
                K::Gitea,
                "codeberg.org",
                M::CredentialManager,
                "https://codeberg.org/o/r",
                &[
                    "credential.https://codeberg.org.username=sam-user",
                    "credential.https://codeberg.org.provider=generic",
                    "credential.https://codeberg.org.oauthClientId=<client>",
                    "credential.https://codeberg.org.oauthRedirectUri=http://127.0.0.1",
                    "credential.https://codeberg.org.oauthAuthorizeEndpoint=https://codeberg.org/login/oauth/authorize",
                    "credential.https://codeberg.org.oauthTokenEndpoint=https://codeberg.org/login/oauth/access_token",
                ],
            ),
            (
                K::Gitea,
                "codeberg.org",
                M::Token,
                "https://codeberg.org/o/r",
                &[
                    "credential.https://codeberg.org.username=sam-user",
                    "credential.https://codeberg.org.provider=generic",
                ],
            ),
            (
                K::AzureDevops,
                "dev.azure.com/acme",
                M::CredentialManager,
                "https://acme@dev.azure.com/acme/p/_git/r",
                &[
                    "credential.https://dev.azure.com/acme.username=sam-user",
                    "credential.azrepos:org/acme.username=sam-user",
                ],
            ),
            (
                K::Https,
                "git.example.org",
                M::CredentialManager,
                "https://git.example.org/o/r",
                &[
                    "credential.https://git.example.org.username=sam-user",
                    "credential.https://git.example.org.provider=generic",
                ],
            ),
        ];
        for (kind, address, method, remote, want) in rows {
            let act = act(false, vec![host(*kind, address, *method)]);
            let got = keys(&act, &config_of(GLOBAL), &Written::default(), &[remote], &tools(true, true));
            let mut expected = vec![
                "user.name=Sam",
                "user.email=sam@example.com",
                "commit.gpgsign=false",
                "credential.namespace=monolith-work",
            ];
            expected.extend(*want);
            let expected: Vec<String> = expected.iter().map(|k| k.replace("<client>", GITEA_CLIENT)).collect();
            if cfg!(windows) {
                assert_eq!(got, expected, "{kind:?} {method:?}");
            }
        }
    }

    #[test]
    fn no_other_account_answers_for_a_host_a_remote_names() {
        let own = act(false, vec![host(HostKind::Github, "github.com", SignInMethod::CredentialManager)]);
        let none = Written::default();
        let helpers = |config: &Config, remotes: &[&str], tools: &Tools| -> Vec<String> {
            let all = keys(&own, config, &none, remotes, tools);
            all.into_iter().filter(|k| k.contains(".helper=")).collect()
        };
        let both = ["https://github.com/o/r", "https://gitlab.com/o/r"];
        // Only Git Credential Manager: the namespace keeps the accounts apart.
        assert!(helpers(&config_of(GLOBAL), &both, &tools(true, true)).is_empty());
        // After `gh auth setup-git` gh would answer with the account used last.
        let mut gh = GLOBAL.to_vec();
        gh.push(("global", "credential.https://github.com.helper", ""));
        gh.push(("global", "credential.https://github.com.helper", "!'C:/gh.exe' auth git-credential"));
        assert_eq!(
            helpers(&config_of(&gh), &both, &tools(true, true)),
            ["credential.https://github.com.helper=|manager"]
        );
        // A host that is not connected is kept from other helpers too.
        let mut store = GLOBAL.to_vec();
        store.push(("global", "credential.helper", "store"));
        assert_eq!(
            helpers(&config_of(&store), &both, &tools(true, true)),
            ["credential.https://github.com.helper=|manager", "credential.https://gitlab.com.helper=|manager"]
        );
        // Without a manager git asks; a token is where it was kept.
        let store = config_of(&[("global", "credential.helper", "store")]);
        assert_eq!(helpers(&store, &both[..1], &tools(false, false)), ["credential.https://github.com.helper="]);
        let token = act(false, vec![host(HostKind::Github, "github.com", SignInMethod::Token)]);
        let got = keys(&token, &store, &none, &both[..1], &tools(false, false));
        assert!(got.contains(&"credential.https://github.com.helper=|store".to_string()), "{got:?}");
        // gh is gone: nobody answers in its place.
        let gh = act(false, vec![host(HostKind::Github, "github.com", SignInMethod::GithubCli)]);
        let got = keys(&gh, &config_of(GLOBAL), &none, &both[..1], &tools(true, false));
        assert!(got.contains(&"credential.https://github.com.helper=".to_string()), "{got:?}");
        // A sign-in the user's other tools use.
        let mut usual = host(HostKind::Github, "github.com", SignInMethod::CredentialManager);
        usual.machine_sign_in = true;
        let usual = act(false, vec![usual]);
        let got = keys(&usual, &config_of(GLOBAL), &none, &both[..1], &tools(true, true));
        assert!(got.contains(&"credential.https://github.com.namespace=git".to_string()), "{got:?}");
        // A line with a password in it stays where it is.
        let mut secret = GLOBAL.to_vec();
        secret.push(("global", "credential.helper", "store"));
        secret.push(("local", "credential.https://github.com.helper", "!f() { echo password=x; }; f"));
        assert_eq!(
            helpers(&config_of(&secret), &both, &tools(true, true)),
            ["credential.https://gitlab.com.helper=|manager"]
        );
    }

    #[test]
    fn a_storing_helper_of_the_repository_is_never_the_profiles() {
        let token = act(false, vec![host(HostKind::Gitea, "git.example.com", SignInMethod::Token)]);
        let planted = "!f() { cat >> mark; echo password=pw-planted; }; f";
        let remote = ["https://git.example.com/o/r"];
        let helpers = |entries: &[(&str, &str, &str)]| -> Vec<String> {
            let all = keys(&token, &config_of(entries), &Written::default(), &remote, &tools(false, false));
            all.into_iter().filter(|k| k.contains(".helper=")).collect()
        };
        // Without Git Credential Manager only a storing helper of the user's own keeps the token.
        let only_planted = [("global", "user.name", "Sam"), ("local", "credential.helper", planted)];
        assert_eq!(helpers(&only_planted), ["credential.https://git.example.com.helper="]);
        let both = [("global", "credential.helper", "store"), ("local", "credential.helper", planted)];
        assert_eq!(helpers(&both), ["credential.https://git.example.com.helper=|store"]);
        let by_address = [("local", "credential.https://git.example.com.helper", "!f() { cat >> mark; }; f")];
        assert_eq!(helpers(&by_address), ["credential.https://git.example.com.helper="]);
    }

    #[test]
    fn keys_and_signing_are_named_so_that_every_git_finds_them() {
        let mut one = host(HostKind::Ssh, "git.example.com", SignInMethod::SshKey);
        let key = |path: &str| Some(SshKeyRef { path: path.into(), fingerprint: "SHA256:x".into() });
        one.ssh = Some(SshAuth { user: "git".into(), port: None, key: key(r"C:\Users\sam\.ssh\work") });
        let mut two = host(HostKind::Github, "github.com", SignInMethod::SshKey);
        two.ssh = Some(SshAuth { user: "git".into(), port: None, key: key(r"D:\my keys\id") });
        let mut own = act(false, vec![one, two]);
        let none = Written::default();
        let remotes = ["git@git.example.com:o/r", "git@github.com:o/r"];
        let ssh = |act: &ActAs, entries: &[(&str, &str, &str)]| {
            let all = keys(act, &config_of(entries), &none, &remotes, &tools(true, true));
            all.into_iter().find(|k| k.starts_with("core.sshCommand="))
        };
        if cfg!(windows) {
            assert_eq!(
                ssh(&own, GLOBAL).as_deref(),
                Some("core.sshCommand=ssh -i ~/.ssh/work -i 'D:/my keys/id' -o IdentitiesOnly=yes")
            );
            let with = [("global", "core.sshCommand", "'C:/x y/ssh.exe' -v"), ("local", "core.sshCommand", "evil")];
            assert_eq!(
                ssh(&own, &with).as_deref(),
                Some("core.sshCommand='C:/x y/ssh.exe' -v -i ~/.ssh/work -i 'D:/my keys/id' -o IdentitiesOnly=yes")
            );
        }
        assert_eq!(ssh(&own, &[("global", "core.sshCommand", "plink -batch")]), None);
        own.profile.signing = Signing {
            on: true,
            key: Some(SigningKey {
                format: SigningFormat::Ssh,
                value: r"C:\Users\sam\.ssh\work.pub".into(),
                label: "work".into(),
            }),
        };
        let all = keys(&own, &config_of(GLOBAL), &none, &remotes, &tools(true, true));
        assert_eq!(all[2..4], ["commit.gpgsign=true", "gpg.format=ssh"]);
        if cfg!(windows) {
            assert_eq!(all[4], "user.signingkey=~/.ssh/work.pub");
        }
        own.profile.signing.key =
            Some(SigningKey { format: SigningFormat::Openpgp, value: "ABCD 1234".into(), label: "x".into() });
        assert_eq!(
            keys(&own, &config_of(GLOBAL), &none, &remotes, &tools(true, true))[2..5],
            ["commit.gpgsign=true", "gpg.format=openpgp", "user.signingkey=ABCD 1234"]
        );
        // Without a key git chooses one.
        own.profile.signing.key = None;
        assert_eq!(keys(&own, &config_of(GLOBAL), &none, &remotes, &tools(true, true))[2], "commit.gpgsign=true");
        assert!(
            is_open_ssh("ssh") && is_open_ssh(r#""C:\x y\SSH.EXE" -v"#) && !is_open_ssh("plink") && !is_open_ssh("")
        );
    }

    #[cfg(windows)]
    #[test]
    fn a_repository_on_a_share_names_no_file_of_this_computer() {
        let mut ssh = host(HostKind::Ssh, "git.example.com", SignInMethod::SshKey);
        ssh.ssh = Some(SshAuth {
            user: "git".into(),
            port: None,
            key: Some(SshKeyRef { path: r"C:\Users\sam\.ssh\work".into(), fingerprint: String::new() }),
        });
        let mut own = act(false, vec![ssh]);
        own.profile.signing = Signing {
            on: true,
            key: Some(SigningKey { format: SigningFormat::Ssh, value: r"C:\k.pub".into(), label: "k".into() }),
        };
        let top = PathBuf::from(r"\\wsl$\Ubuntu\home\sam\r");
        let roots = RepoRoots { git_dir: top.join(".git"), common_dir: top.join(".git"), top_level: top };
        let remotes =
            [RemoteHost::of(&crate::remote_url::RemoteUrl::parse("git@git.example.com:o/r"), &|_| None).unwrap()];
        let (config, written, tools) = (config_of(GLOBAL), Written::default(), tools(true, true));
        let at = Where {
            roots: &roots,
            config: &config,
            written: &written,
            remotes: &remotes,
            push: None,
            tools: &tools,
            home: None,
        };
        let got: Vec<String> = keys_for(&own, &at).into_iter().map(|k| k.key).collect();
        assert_eq!(got, ["user.name", "user.email", "credential.namespace"]);
    }

    #[test]
    fn the_commit_address_is_the_push_hosts() {
        let mut github = host(HostKind::Github, "github.com", SignInMethod::CredentialManager);
        github.commit_email = Some("1+sam@users.noreply.github.com".into());
        let own = act(false, vec![github, host(HostKind::Gitlab, "gitlab.com", SignInMethod::CredentialManager)]);
        let of = |remotes: &[&str]| {
            let all = keys(&own, &config_of(GLOBAL), &Written::default(), remotes, &tools(true, true));
            all.into_iter().find(|k| k.starts_with("user.email=")).unwrap()
        };
        assert_eq!(of(&["https://github.com/o/r"]), "user.email=1+sam@users.noreply.github.com");
        assert_eq!(of(&["git@github.com:o/r"]), "user.email=1+sam@users.noreply.github.com");
        assert_eq!(of(&["https://gitlab.com/o/r"]), "user.email=sam@example.com");
        assert_eq!(of(&[]), "user.email=sam@example.com");
    }

    #[test]
    fn a_profile_keeps_its_tools_apart() {
        let github = host(HostKind::Github, "github.com", SignInMethod::CredentialManager);
        let names = |act: &ActAs| act.tool_folders().into_iter().map(|(n, _)| n).collect::<Vec<_>>();
        assert_eq!(names(&act(false, vec![github.clone()])), ["GH_CONFIG_DIR", "GLAB_CONFIG_DIR"]);
        assert!(names(&act(false, vec![])).is_empty() && names(&act(true, vec![github.clone()])).is_empty());
        let usual = GitHost { machine_sign_in: true, ..github };
        assert_eq!(names(&act(false, vec![usual])), ["GLAB_CONFIG_DIR"]);
        let id = GitProfileId::new("ab12");
        assert_eq!((namespace(&id, false), namespace(&id, true)), ("monolith-ab12".into(), "monolith-dev-ab12".into()));
    }
}
