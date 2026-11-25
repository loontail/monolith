//! Which of a profile's hosts a remote is on (docs/design/redesign/git-profiles.md 6.5). Pure;
//! nothing here reaches a host.

use monolith_core::{GitHost, HostKind, RemoteProtocol, SignInMethod};

use crate::config::{Config, key_parts};
use crate::remote_url::{RemoteUrl, remotes};

/// Where a remote is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteHost {
    /// HTTPS or SSH.
    pub protocol: RemoteProtocol,
    /// Lower case, by its usual name.
    pub name: String,
    /// Other than the protocol's own.
    pub port: Option<u16>,
    /// Azure DevOps: the organization.
    pub org: Option<String>,
}

/// A name a host can have: nothing unseen or that turns text around, no space, no quote, and
/// nothing an option begins with. Git refuses every command once a key holds a line break.
fn is_plain(name: &str) -> bool {
    let odd = |c: char| {
        c.is_control()
            || c.is_whitespace()
            || matches!(c,
                '"' | '\'' | '`' | '\\' | '\u{ad}' | '\u{61c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}'
                | '\u{2060}'..='\u{206f}' | '\u{feff}')
    };
    !name.is_empty() && !name.starts_with('-') && !name.chars().any(odd)
}

/// A host's name and port.
fn split_port(host: &str) -> (String, Option<u16>) {
    match host.rsplit_once(':') {
        Some((name, port)) if !name.ends_with(':') => match port.parse() {
            Ok(port) => (name.to_ascii_lowercase(), Some(port)),
            Err(_) => (host.to_ascii_lowercase(), None),
        },
        _ => (host.to_ascii_lowercase(), None),
    }
}

impl RemoteHost {
    /// `resolve`: what an SSH name without a dot stands for. `None` for a folder, for plain http
    /// and for anything else that is no host a profile can sign in to.
    pub fn of(url: &RemoteUrl, resolve: &dyn Fn(&str) -> Option<String>) -> Option<RemoteHost> {
        if url.insecure || !matches!(url.protocol, RemoteProtocol::Https | RemoteProtocol::Ssh) {
            return None;
        }
        let (mut name, mut port) = split_port(url.host.as_deref()?);
        let own_port = if url.protocol == RemoteProtocol::Https { 443 } else { 22 };
        port = port.filter(|p| *p != own_port);
        if url.protocol == RemoteProtocol::Ssh
            && !name.contains(['.', ':'])
            && let Some(host) = resolve(&name)
        {
            name = host;
        }
        // The SSH hosts that answer on the port of HTTPS.
        let usual = match name.as_str() {
            "ssh.github.com" => Some("github.com"),
            "altssh.gitlab.com" => Some("gitlab.com"),
            "altssh.bitbucket.org" => Some("bitbucket.org"),
            _ => None,
        };
        if let Some(usual) = usual {
            (name, port) = (usual.to_string(), port.filter(|p| *p != 443));
        }
        let mut parts = url.path.split('/').filter(|p| !p.is_empty());
        let org = match name.as_str() {
            "dev.azure.com" => parts.next().map(str::to_string),
            "ssh.dev.azure.com" | "vs-ssh.visualstudio.com" => {
                let mut parts = parts.skip_while(|p| *p == "v3");
                let org = parts.next().map(str::to_string);
                name = "dev.azure.com".into();
                org
            }
            n => n.strip_suffix(".visualstudio.com").map(str::to_string),
        };
        // Both become part of keys of git's settings and of what helpers are told.
        if !is_plain(&name) || org.as_deref().is_some_and(|o| !is_plain(o)) {
            return None;
        }
        Some(RemoteHost { protocol: url.protocol, name, port, org })
    }

    /// The start of the address that git's settings for one host name.
    pub fn url(&self) -> String {
        let port = self.port.map(|p| format!(":{p}")).unwrap_or_default();
        match &self.org {
            Some(org) if self.name == "dev.azure.com" => format!("https://{}{port}/{org}", self.name),
            _ => format!("https://{}{port}", self.name),
        }
    }

    /// The remote is on this host.
    pub fn is_on(&self, host: &GitHost) -> bool {
        let (address, org) = match host.address.split_once('/') {
            Some((address, org)) => (address, Some(org.trim_matches('/'))),
            None => (host.address.as_str(), None),
        };
        let (name, mut port) = split_port(address);
        if self.protocol == RemoteProtocol::Ssh {
            // An HTTPS address says nothing about the port of SSH.
            port = match &host.ssh {
                Some(ssh) => ssh.port.filter(|p| *p != 22),
                None => None,
            };
        }
        let azure = self.org.as_deref().filter(|_| host.kind == HostKind::AzureDevops);
        let same_org = match (org, azure) {
            (Some(org), Some(own)) => org.eq_ignore_ascii_case(own),
            (Some(_), None) => false,
            (None, _) => true,
        };
        let own_name = if azure.is_some() { "dev.azure.com" } else { self.name.as_str() };
        own_name == name && (azure.is_some() || self.port == port) && same_org
    }

    /// The host's sign-in is one for this way to it.
    pub fn is_signed_in_by(&self, host: &GitHost) -> bool {
        self.is_on(host) && (self.protocol == RemoteProtocol::Ssh) == (host.method == SignInMethod::SshKey)
    }

    /// The host among `hosts` whose sign-in the remote uses; else one it is on.
    pub fn find<'a>(&self, hosts: &'a [GitHost]) -> Option<&'a GitHost> {
        hosts.iter().find(|h| self.is_signed_in_by(h)).or_else(|| hosts.iter().find(|h| self.is_on(h)))
    }

    /// Like [`RemoteHost::find`], the sign-in only.
    pub fn sign_in<'a>(&self, hosts: &'a [GitHost]) -> Option<&'a GitHost> {
        hosts.iter().find(|h| self.is_signed_in_by(h))
    }
}

/// The hosts of every remote, where git goes for a fetch and for a push; each once.
pub fn remote_hosts(config: &Config, resolve: &dyn Fn(&str) -> Option<String>) -> Vec<RemoteHost> {
    let mut out: Vec<RemoteHost> = Vec::new();
    for r in remotes(config) {
        for url in [&r.fetch.url, &r.push.url] {
            if let Some(host) = RemoteHost::of(&RemoteUrl::parse(url), resolve)
                && !out.contains(&host)
            {
                out.push(host);
            }
        }
    }
    out
}

/// A pattern of a `credential.<pattern>.<name>` entry counts for an address.
fn counts_for(pattern: &str, url: &RemoteUrl) -> bool {
    let pattern = RemoteUrl::parse(pattern);
    let (Some(asked), Some(host)) = (&pattern.host, &url.host) else { return false };
    let own = |u: &RemoteUrl| if u.insecure { 80 } else { 443 };
    let ((asked, asked_port), (host, port)) = (split_port(asked), split_port(host));
    let labels: (Vec<&str>, Vec<&str>) = (asked.split('.').collect(), host.split('.').collect());
    let same_host =
        labels.0.len() == labels.1.len() && labels.0.iter().zip(&labels.1).all(|(a, b)| *a == "*" || a == b);
    let path = pattern.path.trim_end_matches('/');
    let same_path = path.is_empty() || url.path == path || url.path.starts_with(&format!("{path}/"));
    pattern.protocol == url.protocol
        && pattern.insecure == url.insecure
        && asked_port.unwrap_or(own(&pattern)) == port.unwrap_or(own(url))
        && same_host
        && same_path
        && (pattern.user.is_none() || pattern.user == url.user)
}

/// The credential helpers git asks for an address, in their order.
pub fn helper_chain<'a>(config: &'a Config, address: &str) -> Vec<&'a str> {
    let url = RemoteUrl::parse(address);
    let mut chain = Vec::new();
    for e in config.entries() {
        let Some((section, sub, name)) = key_parts(&e.key) else { continue };
        if section != "credential" || name != "helper" || !sub.is_none_or(|pattern| counts_for(pattern, &url)) {
            continue;
        }
        match e.value.as_deref() {
            Some("") => chain.clear(),
            Some(helper) => chain.push(helper),
            None => {}
        }
    }
    chain
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::config;
    use monolith_core::{ApiAccess, GitHostId, GitProfileId, HostState, SshAuth};

    fn of(url: &str) -> Option<RemoteHost> {
        RemoteHost::of(&RemoteUrl::parse(url), &|name| (name == "work").then(|| "git.example.com".to_string()))
    }

    fn host(kind: HostKind, address: &str, method: SignInMethod) -> GitHost {
        GitHost {
            id: GitHostId::new("h"),
            profile_id: GitProfileId::new("p"),
            kind,
            flavour: None,
            address: address.into(),
            method,
            machine_sign_in: false,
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

    #[test]
    fn remotes_are_on_hosts() {
        for (url, name, port, org, start) in [
            ("https://GitHub.com/o/r.git", "github.com", None, None, "https://github.com"),
            ("https://me@github.com:443/o/r", "github.com", None, None, "https://github.com"),
            ("https://git.example.com:3000/o/r", "git.example.com", Some(3000), None, "https://git.example.com:3000"),
            ("git@github.com:o/r.git", "github.com", None, None, "https://github.com"),
            ("ssh://git@ssh.github.com:443/o/r", "github.com", None, None, "https://github.com"),
            ("ssh://git@git.example.com:2222/o/r", "git.example.com", Some(2222), None, "https://git.example.com:2222"),
            ("work:o/r", "git.example.com", None, None, "https://git.example.com"),
            ("other:o/r", "other", None, None, "https://other"),
            (
                "https://acme@dev.azure.com/acme/p/_git/r",
                "dev.azure.com",
                None,
                Some("acme"),
                "https://dev.azure.com/acme",
            ),
            ("git@ssh.dev.azure.com:v3/acme/p/r", "dev.azure.com", None, Some("acme"), "https://dev.azure.com/acme"),
            (
                "https://acme.visualstudio.com/p/_git/r",
                "acme.visualstudio.com",
                None,
                Some("acme"),
                "https://acme.visualstudio.com",
            ),
        ] {
            let h = of(url).unwrap();
            assert_eq!(
                (h.name.as_str(), h.port, h.org.as_deref(), h.url().as_str()),
                (name, port, org, start),
                "{url}"
            );
        }
        for none in ["http://h/x", "C:/repos/r", "../r", "git://h/x", "ext::sh"] {
            assert_eq!(of(none), None, "{none}");
        }
        // Nothing that cannot stand in a key of git's settings or a line of a helper's.
        for odd in [
            "https://a\nb/x",
            "https://a\rb/x",
            "https://a b/x",
            "https://a\"b/x",
            "https://\u{202e}moc.buhtig/o/r",
            "ssh://git@-oProxyCommand=x/o/r",
            "https://dev.azure.com/ac\nme/p/_git/r",
            "git@ssh.dev.azure.com:v3/ac me/p/r",
        ] {
            assert_eq!(of(odd), None, "{odd:?}");
        }
    }

    #[test]
    fn a_remote_uses_the_sign_in_for_its_way() {
        let github = host(HostKind::Github, "github.com", SignInMethod::CredentialManager);
        let (https, ssh) = (of("https://github.com/o/r").unwrap(), of("git@github.com:o/r").unwrap());
        assert!(https.is_on(&github) && https.is_signed_in_by(&github));
        assert!(ssh.is_on(&github) && !ssh.is_signed_in_by(&github), "its key is nobody's sign-in");
        let mut key = host(HostKind::Ssh, "github.com", SignInMethod::SshKey);
        key.id = GitHostId::new("key");
        let both = [github.clone(), key.clone()];
        assert_eq!(ssh.sign_in(&both).unwrap().id, key.id);
        assert_eq!(https.sign_in(&both).unwrap().id, github.id);
        assert_eq!(ssh.find(&both[..1]).unwrap().id, github.id);
        // Another port is another server.
        let gitea = host(HostKind::Gitea, "git.example.com:3000", SignInMethod::Token);
        assert!(of("https://git.example.com:3000/o/r").unwrap().is_on(&gitea));
        assert!(!of("https://git.example.com/o/r").unwrap().is_on(&gitea));
        assert!(of("git@git.example.com:o/r").unwrap().is_on(&gitea), "SSH has a port of its own");
        key.address = "git.example.com".into();
        key.ssh = Some(SshAuth { user: "git".into(), port: Some(2222), key: None });
        assert!(of("ssh://git@git.example.com:2222/o/r").unwrap().is_signed_in_by(&key));
        assert!(!of("git@git.example.com:o/r").unwrap().is_signed_in_by(&key));
        // Azure: one organization is not another.
        let azure = host(HostKind::AzureDevops, "dev.azure.com/Acme", SignInMethod::CredentialManager);
        assert!(of("https://dev.azure.com/acme/p/_git/r").unwrap().is_on(&azure));
        assert!(of("https://acme.visualstudio.com/p/_git/r").unwrap().is_on(&azure));
        assert!(!of("https://dev.azure.com/other/p/_git/r").unwrap().is_on(&azure));
        assert!(!of("https://github.com/acme/r").unwrap().is_on(&azure));
    }

    #[test]
    fn the_helpers_for_an_address_are_gits_own() {
        let raw = |entries: &[(&str, &str)]| {
            let mut out = Vec::new();
            for (key, value) in entries {
                out.extend_from_slice(format!("global\0file:C:/x\0{key}\n{value}\0").as_bytes());
            }
            config::parse(&out).unwrap()
        };
        let c = raw(&[
            ("credential.helper", "manager"),
            ("credential.https://github.com.helper", ""),
            ("credential.https://github.com.helper", "!gh auth git-credential"),
            ("credential.https://*.example.com.helper", "store"),
            ("credential.https://git.example.com/deep.helper", "deep"),
            ("credential.http://github.com.helper", "plain"),
            ("credential.https://github.com:8443.helper", "port"),
            ("credential.https://github.com.username", "sam"),
        ]);
        assert_eq!(helper_chain(&c, "https://github.com"), ["!gh auth git-credential"]);
        assert_eq!(helper_chain(&c, "https://github.com:443/o/r"), ["!gh auth git-credential"]);
        assert_eq!(helper_chain(&c, "https://gitlab.com"), ["manager"]);
        assert_eq!(helper_chain(&c, "https://git.example.com"), ["manager", "store"]);
        assert_eq!(helper_chain(&c, "https://git.example.com/deep/x"), ["manager", "store", "deep"]);
        assert_eq!(helper_chain(&c, "https://git.example.com/deeper"), ["manager", "store"]);
        assert_eq!(helper_chain(&c, "https://github.com:8443"), ["manager", "port"]);
        assert!(helper_chain(&raw(&[]), "https://github.com").is_empty());
    }
}
