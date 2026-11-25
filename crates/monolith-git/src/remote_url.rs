//! Remote addresses: their parts, what may be shown of them, the host's kind and web page, and
//! where git really goes after the `insteadOf` rules. Pure; nothing here reaches a host.

use std::collections::HashMap;

use monolith_core::{HostKind, RemoteProtocol};

use crate::config::{Config, ConfigEntry};

/// The parts of an address.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteUrl {
    pub protocol: RemoteProtocol,
    /// Plain http.
    pub insecure: bool,
    /// The user name; a password is never kept.
    pub user: Option<String>,
    /// Lower case, with a port when the address has one.
    pub host: Option<String>,
    /// Without a leading slash for a host's path, as written for a folder.
    pub path: String,
    /// `git@host:path`, without a scheme.
    scp: bool,
    scheme: String,
}

impl RemoteUrl {
    pub fn parse(url: &str) -> RemoteUrl {
        let url = url.trim();
        let folder = |path: &str| RemoteUrl {
            protocol: RemoteProtocol::Local,
            insecure: false,
            user: None,
            host: None,
            path: path.to_string(),
            scp: false,
            scheme: String::new(),
        };
        if let Some((scheme, rest)) = url.split_once("://") {
            let scheme = scheme.to_ascii_lowercase();
            if scheme == "file" {
                return folder(rest);
            }
            let protocol = match scheme.as_str() {
                "http" | "https" => RemoteProtocol::Https,
                "ssh" | "git+ssh" | "ssh+git" => RemoteProtocol::Ssh,
                _ => RemoteProtocol::Other,
            };
            let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
            let (user, host) = match authority.rsplit_once('@') {
                Some((user, host)) => (user.split(':').next().filter(|u| !u.is_empty()), host),
                None => (None, authority),
            };
            return RemoteUrl {
                protocol,
                insecure: scheme == "http",
                user: user.map(str::to_string),
                host: Some(host.to_ascii_lowercase()).filter(|h| !h.is_empty()),
                path: path.trim_start_matches('/').to_string(),
                scp: false,
                scheme,
            };
        }
        // `transport::address` runs a program of that name.
        if url.contains("::") && !url.starts_with('[') {
            return RemoteUrl { protocol: RemoteProtocol::Other, ..folder(url) };
        }
        // `[user@]host:path`, unless the colon is a drive's or comes after a slash.
        if let Some((head, path)) = url.split_once(':')
            && head.len() > 1
            && !head.contains(['/', '\\'])
        {
            let (user, host) = match head.rsplit_once('@') {
                Some((u, h)) => (Some(u.to_string()).filter(|u| !u.is_empty()), h),
                None => (None, head),
            };
            return RemoteUrl {
                protocol: RemoteProtocol::Ssh,
                insecure: false,
                user,
                host: Some(host.to_ascii_lowercase()).filter(|h| !h.is_empty()),
                path: path.trim_start_matches('/').to_string(),
                scp: true,
                scheme: "ssh".into(),
            };
        }
        folder(url)
    }

    /// The address as it may be shown: no password, and no user but SSH's usual `git`.
    pub fn shown(&self) -> String {
        let Some(host) = &self.host else { return self.path.clone() };
        let user = match &self.user {
            Some(u) if self.protocol == RemoteProtocol::Ssh && u == "git" => "git@",
            _ => "",
        };
        if self.scp {
            format!("{user}{host}:{}", self.path)
        } else {
            format!("{}://{user}{host}/{}", self.scheme, self.path)
        }
    }

    /// The host without a port, by its usual name.
    fn plain_host(&self) -> Option<&str> {
        let host = self.host.as_deref()?;
        let host = match host.rsplit_once(':') {
            Some((h, port)) if port.bytes().all(|b| b.is_ascii_digit()) && !h.ends_with(':') => h,
            _ => host,
        };
        Some(match host {
            "ssh.github.com" => "github.com",
            "altssh.gitlab.com" => "gitlab.com",
            "altssh.bitbucket.org" => "bitbucket.org",
            h => h,
        })
    }

    /// The kind of the host, as far as its name says.
    pub fn kind(&self) -> Option<HostKind> {
        kind_of_host(self.plain_host()?)
    }

    /// The repository's page, on a host whose kind its name says.
    pub fn web(&self) -> Option<String> {
        let host = self.plain_host()?;
        let path = self.path.trim_end_matches('/');
        let path = path.strip_suffix(".git").unwrap_or(path);
        let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
        let (host, path) = match kind_of_host(host)? {
            HostKind::Ssh | HostKind::Https => return None,
            HostKind::AzureDevops => match parts.as_slice() {
                ["v3", org, project, repo] => ("dev.azure.com".to_string(), format!("{org}/{project}/_git/{repo}")),
                parts if parts.contains(&"_git") => (host.to_string(), parts.join("/")),
                _ => return None,
            },
            _ if parts.len() >= 2 => {
                // The page is where the repository is cloned from, its port included.
                let shown = if self.protocol == RemoteProtocol::Https { self.host.clone()? } else { host.to_string() };
                (shown, parts.join("/"))
            }
            _ => return None,
        };
        let path: String = path.split('/').map(encoded).collect::<Vec<_>>().join("/");
        Some(format!("https://{host}/{path}"))
    }
}

/// One path segment for an address; what is encoded already stays.
fn encoded(segment: &str) -> String {
    segment
        .bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'%' | b'+' | b'@' => {
                char::from(b).to_string()
            }
            b => format!("%{b:02X}"),
        })
        .collect()
}

/// The kind of a host by its name alone; another name may be any kind.
pub fn kind_of_host(host: &str) -> Option<HostKind> {
    let host = host.to_ascii_lowercase();
    let is = |name: &str| host == name || host.ends_with(&format!(".{name}"));
    if is("github.com") {
        Some(HostKind::Github)
    } else if is("gitlab.com") || host.starts_with("gitlab.") {
        Some(HostKind::Gitlab)
    } else if is("bitbucket.org") {
        Some(HostKind::Bitbucket)
    } else if is("codeberg.org") || is("gitea.com") || host.starts_with("gitea.") || host.starts_with("forgejo.") {
        Some(HostKind::Gitea)
    } else if is("dev.azure.com") || is("visualstudio.com") {
        Some(HostKind::AzureDevops)
    } else {
        None
    }
}

/// Why an address somebody typed is not taken.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AddressProblem {
    Empty,
    /// Control characters, something git reads as an option, or far too long.
    NotAnAddress,
    /// Not https, http, ssh, a file or a folder (`ext::` runs a program).
    Protocol,
    /// It holds a password or a token, which would end up in the repository's settings.
    Secret,
}

/// The starts of the usual access tokens, which people paste as the user of an address.
const TOKENS: &[&str] = &["ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "glpat-", "gldt-", "ATBB", "ATCTT"];

/// Checks an address before git gets it.
pub fn check_address(url: &str) -> Result<RemoteUrl, AddressProblem> {
    let url = url.trim();
    if url.is_empty() {
        return Err(AddressProblem::Empty);
    }
    if url.len() > 2048 || url.starts_with('-') || url.chars().any(char::is_control) {
        return Err(AddressProblem::NotAnAddress);
    }
    let parsed = RemoteUrl::parse(url);
    if parsed.protocol == RemoteProtocol::Other {
        return Err(AddressProblem::Protocol);
    }
    if parsed.protocol == RemoteProtocol::Local {
        return Ok(parsed);
    }
    let option = |s: &str| s.starts_with('-');
    if parsed.path.is_empty()
        || option(&parsed.path)
        || parsed.host.as_deref().is_none_or(|h| option(h) || h.contains(char::is_whitespace))
        || parsed.user.as_deref().is_some_and(option)
    {
        return Err(AddressProblem::NotAnAddress);
    }
    let authority = url.split_once("://").map(|(_, rest)| rest.split('/').next().unwrap_or(rest));
    let password = authority.and_then(|a| a.rsplit_once('@')).is_some_and(|(user, _)| user.contains(':'));
    if password || parsed.user.as_deref().is_some_and(|u| TOKENS.iter().any(|t| u.starts_with(t))) {
        return Err(AddressProblem::Secret);
    }
    Ok(parsed)
}

/// Where git goes for an address.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Effective {
    pub url: String,
    /// A rule of the repository's own settings rewrote it.
    pub by_repository: bool,
}

/// A configured remote.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Remote {
    pub name: String,
    /// As written in the settings.
    pub url: String,
    pub push_url: Option<String>,
    /// After the `insteadOf` rules.
    pub fetch: Effective,
    pub push: Effective,
}

/// The longest rule of `kind` (`insteadof`, `pushinsteadof`) that `url` starts with.
fn rule<'a>(config: &'a Config, kind: &str, url: &str) -> Option<(&'a ConfigEntry, &'a str, &'a str)> {
    let mut best: Option<(&ConfigEntry, &str, &str)> = None;
    for e in config.entries() {
        let Some(value) = e.value.as_deref().filter(|v| !v.is_empty()) else { continue };
        let (Some(a), Some(b)) = (e.key.find('.'), e.key.rfind('.')) else { continue };
        if a == b || !e.key[..a].eq_ignore_ascii_case("url") || !e.key[b + 1..].eq_ignore_ascii_case(kind) {
            continue;
        }
        if url.starts_with(value) && best.is_none_or(|(_, v, _)| value.len() > v.len()) {
            best = Some((e, value, &e.key[a + 1..b]));
        }
    }
    best
}

fn rewrite(config: &Config, kind: &str, url: &str) -> Option<Effective> {
    let (entry, prefix, base) = rule(config, kind, url)?;
    Some(Effective { url: format!("{base}{}", &url[prefix.len()..]), by_repository: entry.scope.is_repository() })
}

fn effective(config: &Config, url: &str) -> Effective {
    rewrite(config, "insteadof", url).unwrap_or(Effective { url: url.to_string(), by_repository: false })
}

/// Remotes listed at most.
pub const MAX_REMOTES: usize = 200;

/// The remotes that have an address, in the order the settings name them.
pub fn remotes(config: &Config) -> Vec<Remote> {
    // The first address of each counts.
    let mut addresses: HashMap<(&str, bool), &str> = HashMap::new();
    for e in config.entries() {
        let Some((section, rest)) = e.key.split_once('.') else { continue };
        let Some((name, last)) = rest.rsplit_once('.') else { continue };
        let push = last.eq_ignore_ascii_case("pushurl");
        if section.eq_ignore_ascii_case("remote")
            && (push || last.eq_ignore_ascii_case("url"))
            && let Some(value) = e.value.as_deref()
        {
            addresses.entry((name, push)).or_insert(value);
        }
    }
    config
        .subsections("remote")
        .into_iter()
        .filter_map(|name| {
            let url = (*addresses.get(&(name.as_str(), false))?).to_string();
            let push_url = addresses.get(&(name.as_str(), true)).map(|url| (*url).to_string());
            let push = match &push_url {
                Some(p) => effective(config, p),
                None => rewrite(config, "pushinsteadof", &url).unwrap_or_else(|| effective(config, &url)),
            };
            Some(Remote { fetch: effective(config, &url), name, url, push_url, push })
        })
        .take(MAX_REMOTES)
        .collect()
}

/// The remote a branch pushes to: its own, the repository's, the one it follows, `origin`, the
/// only one, else the first by name.
pub fn push_remote(config: &Config, branch: Option<&str>) -> Option<String> {
    let names: Vec<String> = remotes(config).into_iter().map(|r| r.name).collect();
    let of_branch = |what: &str| branch.and_then(|b| config.get(&format!("branch.{b}.{what}")));
    [of_branch("pushremote"), config.get("remote.pushdefault"), of_branch("remote"), Some("origin")]
        .into_iter()
        .flatten()
        .find(|n| names.iter().any(|x| x == n))
        .map(str::to_string)
        .or_else(|| names.iter().min().cloned())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{git, git_ok, init_repo};

    #[test]
    fn addresses_are_split_and_shown_without_secrets() {
        for (url, protocol, host, path, shown) in [
            (
                "https://me:s3cret@GitHub.com/o/r.git",
                RemoteProtocol::Https,
                Some("github.com"),
                "o/r.git",
                "https://github.com/o/r.git",
            ),
            ("git@github.com:o/r.git", RemoteProtocol::Ssh, Some("github.com"), "o/r.git", "git@github.com:o/r.git"),
            ("sam@host:repos/r", RemoteProtocol::Ssh, Some("host"), "repos/r", "host:repos/r"),
            (
                "ssh://git@host.example:2222/~/r.git",
                RemoteProtocol::Ssh,
                Some("host.example:2222"),
                "~/r.git",
                "ssh://git@host.example:2222/~/r.git",
            ),
            ("http://h:8080/x", RemoteProtocol::Https, Some("h:8080"), "x", "http://h:8080/x"),
            ("git://h/x", RemoteProtocol::Other, Some("h"), "x", "git://h/x"),
            (r"C:\repos\r", RemoteProtocol::Local, None, r"C:\repos\r", r"C:\repos\r"),
            ("C:/repos/r", RemoteProtocol::Local, None, "C:/repos/r", "C:/repos/r"),
            ("../r", RemoteProtocol::Local, None, "../r", "../r"),
            ("./a:b", RemoteProtocol::Local, None, "./a:b", "./a:b"),
            ("file:///srv/r", RemoteProtocol::Local, None, "/srv/r", "/srv/r"),
            ("ext::sh -c evil", RemoteProtocol::Other, None, "ext::sh -c evil", "ext::sh -c evil"),
        ] {
            let u = RemoteUrl::parse(url);
            assert_eq!(
                (u.protocol, u.host.as_deref(), u.path.as_str(), u.shown().as_str()),
                (protocol, host, path, shown),
                "{url}"
            );
        }
        assert!(RemoteUrl::parse("http://h/x").insecure && !RemoteUrl::parse("https://h/x").insecure);
        assert_eq!(RemoteUrl::parse("https://me:s3cret@h/x").user.as_deref(), Some("me"));
    }

    #[test]
    fn typed_addresses_are_checked_before_git_gets_them() {
        for ok in [
            "https://github.com/o/r.git",
            " http://h:8080/x ",
            "https://org@dev.azure.com/org/p/_git/r",
            "git@github.com:o/r.git",
            "ssh://git@h:2222/~/r.git",
            "file:///srv/r",
            r"C:\repos\r",
            "../r",
        ] {
            assert!(check_address(ok).is_ok(), "{ok}");
        }
        for (bad, why) in [
            ("", AddressProblem::Empty),
            ("  ", AddressProblem::Empty),
            ("--upload-pack=evil", AddressProblem::NotAnAddress),
            ("https://h/x\nfetch", AddressProblem::NotAnAddress),
            ("ssh://-oProxyCommand=evil/x", AddressProblem::NotAnAddress),
            ("ssh://-oProxyCommand=evil@h/x", AddressProblem::NotAnAddress),
            ("git@h:-x", AddressProblem::NotAnAddress),
            ("https:///x", AddressProblem::NotAnAddress),
            ("https://h", AddressProblem::NotAnAddress),
            ("ext::sh -c evil", AddressProblem::Protocol),
            ("git://h/x", AddressProblem::Protocol),
            ("ftp://h/x", AddressProblem::Protocol),
            ("https://me:s3cret@h/x", AddressProblem::Secret),
            ("https://ghp_0123456789@github.com/o/r", AddressProblem::Secret),
        ] {
            assert_eq!(check_address(bad).err(), Some(why), "{bad}");
        }
        assert_eq!(check_address(&"a".repeat(3000)).err(), Some(AddressProblem::NotAnAddress));
    }

    #[test]
    fn hosts_have_a_kind_and_a_page() {
        for (url, kind, web) in [
            ("git@github.com:o/r.git", Some(HostKind::Github), Some("https://github.com/o/r")),
            ("ssh://git@ssh.github.com:443/o/r.git", Some(HostKind::Github), Some("https://github.com/o/r")),
            ("https://gitlab.com/g/sub/r.git", Some(HostKind::Gitlab), Some("https://gitlab.com/g/sub/r")),
            (
                "https://gitlab.example.com:8443/g/r.git/",
                Some(HostKind::Gitlab),
                Some("https://gitlab.example.com:8443/g/r"),
            ),
            ("git@bitbucket.org:w/r.git", Some(HostKind::Bitbucket), Some("https://bitbucket.org/w/r")),
            ("https://codeberg.org/o/r", Some(HostKind::Gitea), Some("https://codeberg.org/o/r")),
            (
                "git@ssh.dev.azure.com:v3/org/my project/r",
                Some(HostKind::AzureDevops),
                Some("https://dev.azure.com/org/my%20project/_git/r"),
            ),
            (
                "https://org@dev.azure.com/org/p/_git/r",
                Some(HostKind::AzureDevops),
                Some("https://dev.azure.com/org/p/_git/r"),
            ),
            ("https://git.example.com/o/r", None, None),
            ("https://github.com/only", Some(HostKind::Github), None),
            ("https://notgithub.com/o/r", None, None),
            (r"C:\r", None, None),
        ] {
            let u = RemoteUrl::parse(url);
            assert_eq!((u.kind(), u.web().as_deref()), (kind, web), "{url}");
        }
    }

    #[test]
    fn the_effective_addresses_are_gits_own() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        for args in [
            &["remote", "add", "origin", "gh:o/r.git"][..],
            &["remote", "add", "two", "https://h.example/x"],
            &["remote", "add", "three", "https://h.example/deep/y"],
            &["remote", "add", "four", "https://plain.example/z"],
            &["config", "url.git@github.com:.insteadOf", "gh:"],
            &["config", "url.https://mirror.example/.insteadOf", "https://h.example/"],
            &["config", "url.https://deep.example/.insteadOf", "https://h.example/deep/"],
            &["config", "url.ssh://push.example/.pushInsteadOf", "https://h.example/"],
            &["config", "remote.four.pushurl", "gh:o/four.git"],
        ] {
            git_ok(&git, &repo, args);
        }
        let config = git.checkout(&repo).unwrap().config.clone();
        let list = remotes(&config);
        assert_eq!(list.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["origin", "two", "three", "four"]);
        for r in &list {
            assert_eq!(r.fetch.url, git_ok(&git, &repo, &["remote", "get-url", &r.name]), "{}", r.name);
            assert_eq!(r.push.url, git_ok(&git, &repo, &["remote", "get-url", "--push", &r.name]), "{}", r.name);
        }
        assert!(list[0].fetch.by_repository && !list[3].fetch.by_repository && list[3].push.by_repository);
        assert_eq!(list[3].push_url.as_deref(), Some("gh:o/four.git"));
    }

    #[test]
    fn a_branch_pushes_where_git_is_told_to() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let of = |branch: Option<&str>| push_remote(&git.checkout(&repo).unwrap().config, branch);
        assert_eq!(of(Some("main")), None);
        git_ok(&git, &repo, &["remote", "add", "zeta", "a"]);
        assert_eq!(of(Some("main")).as_deref(), Some("zeta"));
        git_ok(&git, &repo, &["remote", "add", "beta", "b"]);
        assert_eq!(of(None).as_deref(), Some("beta"), "the first by name");
        git_ok(&git, &repo, &["remote", "add", "origin", "c"]);
        assert_eq!(of(Some("main")).as_deref(), Some("origin"));
        git_ok(&git, &repo, &["config", "branch.main.remote", "zeta"]);
        assert_eq!(of(Some("main")).as_deref(), Some("zeta"));
        git_ok(&git, &repo, &["config", "remote.pushDefault", "beta"]);
        assert_eq!(of(Some("main")).as_deref(), Some("beta"));
        git_ok(&git, &repo, &["config", "branch.main.pushRemote", "origin"]);
        assert_eq!(of(Some("main")).as_deref(), Some("origin"));
        git_ok(&git, &repo, &["config", "branch.main.pushRemote", "gone"]);
        assert_eq!(of(Some("main")).as_deref(), Some("beta"), "a remote that is not there is passed over");
    }
}
