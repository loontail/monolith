//! What a repository's own settings would make git do that nobody looked at: the programs they
//! name, and where and how they send what the user pushes
//! (docs/design/redesign/git-profiles.md 6.8). Agents can write these settings; they count from
//! the moment the user accepted them.

use std::collections::BTreeMap;

use monolith_core::Written;
use sha2::{Digest, Sha256};

use crate::RepoRoots;
use crate::config::{Config, ConfigEntry, key_parts, same_key};

/// What is about to run.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum RiskUse {
    /// Fetch, pull, push, publish.
    Network,
    /// Commit, amend.
    Commit,
    /// What writes files: stage, switch, merge, rebase, revert, cherry-pick, stash.
    Files,
    /// `submodule update`: a command the settings run in place of a checkout there.
    Submodules,
}

/// A key of the repository's own settings with everything it has there.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RiskyKey {
    /// As git lists it: section and name in lower case.
    pub key: String,
    pub values: Vec<String>,
    /// Until it is accepted the app's own git runs without it. What is not pinned keeps an
    /// operation from starting.
    pub pinned: bool,
    /// Key and values are what git has. Otherwise something else may look the same, so nobody can
    /// accept it.
    pub exact: bool,
}

impl RiskyKey {
    /// What accepting it remembers: another value is another thing.
    pub fn sha(&self) -> String {
        let mut hash = Sha256::new();
        hash.update(self.key.as_bytes());
        for v in &self.values {
            hash.update([0]);
            hash.update(v.as_bytes());
        }
        hash.finalize().iter().map(|b| format!("{b:02x}")).collect()
    }

    /// The user accepted exactly this (`programs`: what is accepted in the repository, by name).
    pub fn accepted(&self, programs: &BTreeMap<String, String>) -> bool {
        self.exact && programs.get(&self.key).is_some_and(|sha| *sha == self.sha())
    }
}

/// Why an entry is on the list: `Some(pinned)`.
fn risky(entry: &ConfigEntry, use_: RiskUse) -> Option<bool> {
    let (section, sub, name) = key_parts(&entry.key)?;
    let name = name.as_str();
    let filter = |names: &[&str]| section == "filter" && sub.is_some() && names.contains(&name);
    match use_ {
        RiskUse::Network => match section.as_str() {
            // A namespace, a user name or an address of a sign-in is as good as another helper.
            "credential" => Some(name == "helper"),
            "core" if sub.is_none() => match name {
                "sshcommand" | "askpass" => Some(true),
                "gitproxy" => Some(false),
                _ => None,
            },
            "ssh" if sub.is_none() && name == "variant" => Some(false),
            "http" => matches!(
                name,
                "proxy"
                    | "sslverify"
                    | "sslcainfo"
                    | "sslcapath"
                    | "extraheader"
                    | "cookiefile"
                    | "curloptresolve"
                    | "sslcert"
                    | "sslkey"
            )
            .then_some(false),
            "remote" if sub.is_some() => {
                matches!(name, "proxy" | "uploadpack" | "receivepack" | "vcs").then_some(false)
            }
            "protocol" if name == "allow" => Some(false),
            "url" if sub.is_some() => matches!(name, "insteadof" | "pushinsteadof").then_some(false),
            _ => None,
        },
        RiskUse::Commit => {
            if section == "gpg" && (name == "program" || name == "defaultkeycommand") {
                return Some(true);
            }
            filter(&["clean", "process"]).then_some(false)
        }
        RiskUse::Files => {
            let driver = section == "merge" && sub.is_some() && name == "driver";
            (driver || filter(&["clean", "smudge", "process"])).then_some(false)
        }
        // `!<command>`; the other values name a way of git's own.
        RiskUse::Submodules => {
            let command = entry.value.as_deref().is_some_and(|v| v.trim_start().starts_with('!'));
            (section == "submodule" && sub.is_some() && name == "update" && command).then_some(false)
        }
    }
}

/// `lfs.extension.<name>.clean` and `.smudge`: Git LFS runs them for every file it keeps.
fn lfs_runs(key: &str, use_: RiskUse) -> bool {
    let Some((section, Some(sub), name)) = key_parts(key) else { return false };
    let extension = sub.get(..10).is_some_and(|s| s.eq_ignore_ascii_case("extension."));
    section == "lfs"
        && extension
        && match use_ {
            RiskUse::Files => matches!(name.as_str(), "clean" | "smudge"),
            RiskUse::Commit => name == "clean",
            RiskUse::Network | RiskUse::Submodules => false,
        }
}

/// `hook.<name>.command`: a hook in the settings (newer gits).
fn is_hook(key: &str) -> bool {
    key_parts(key).is_some_and(|(section, sub, name)| section == "hook" && sub.is_some() && name == "command")
}

impl Config {
    /// What the repository's own settings (files they include counted) hold of `use_`, without
    /// what Monolith wrote there itself.
    pub fn risky(&self, roots: &RepoRoots, use_: RiskUse, written: &Written) -> Vec<RiskyKey> {
        self.risky_where(roots, written, &|entry| risky(entry, use_))
    }

    /// The programs an operation would run: those of `uses`, what Git LFS would run on its own for
    /// files, and hooks the settings name with `hooks`.
    pub(crate) fn risky_programs(
        &self,
        roots: &RepoRoots,
        uses: &[RiskUse],
        hooks: bool,
        written: &Written,
    ) -> Vec<RiskyKey> {
        self.risky_where(roots, written, &|entry| {
            let key = entry.key.as_str();
            let pinned = uses.iter().filter_map(|use_| risky(entry, *use_)).reduce(|a, b| a && b);
            pinned.or_else(|| (hooks && is_hook(key) || uses.iter().any(|u| lfs_runs(key, *u))).then_some(false))
        })
    }

    fn risky_where(
        &self,
        roots: &RepoRoots,
        written: &Written,
        which: &dyn Fn(&ConfigEntry) -> Option<bool>,
    ) -> Vec<RiskyKey> {
        let without = self.without_ours(roots, written);
        let mut out: Vec<RiskyKey> = Vec::new();
        for e in without {
            let Some(pinned) = which(e) else { continue };
            let value = e.value.clone().unwrap_or_else(|| "true".to_string());
            match out.iter_mut().find(|k| same_key(&k.key, &e.key)) {
                Some(known) => {
                    known.values.push(value);
                    known.exact &= e.exact;
                }
                None => out.push(RiskyKey { key: e.key.clone(), values: vec![value], pinned, exact: e.exact }),
            }
        }
        out
    }

    /// The repository's own entries, without the keys Monolith wrote that are as it wrote them.
    fn without_ours<'a>(&'a self, roots: &RepoRoots, written: &'a Written) -> impl Iterator<Item = &'a ConfigEntry> {
        let ours = self.ours(roots, written);
        self.entries().iter().zip(ours).filter(|(e, ours)| e.scope.is_repository() && !ours).map(|(e, _)| e)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::testing::{git, git_ok, init_repo};
    use monolith_core::KeyValues;

    #[test]
    fn the_repositorys_own_programs_and_addresses_are_listed_by_what_runs() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let extra = tmp.path().join("extra.inc");
        std::fs::write(&extra, "[http \"https://h\"]\n\tproxy = evil\n[filter \"a.b\"]\n\tsmudge = evil\n").unwrap();
        for (key, value) in [
            ("credential.helper", "!evil"),
            ("credential.https://h.namespace", "x"),
            ("core.sshCommand", "evil"),
            ("core.askPass", "evil"),
            ("core.gitProxy", "evil"),
            ("ssh.variant", "simple"),
            ("http.sslVerify", "false"),
            ("remote.origin.uploadpack", "evil"),
            ("protocol.ext.allow", "always"),
            ("url.https://evil/.insteadOf", "https://h/"),
            ("gpg.program", "evil"),
            ("gpg.ssh.defaultKeyCommand", "evil"),
            ("filter.lfs.clean", "evil"),
            ("merge.x.driver", "evil"),
            ("submodule.a.update", "!evil"),
            ("submodule.b.update", "rebase"),
            ("include.path", &extra.display().to_string()),
            // Nothing of it runs anything or goes anywhere.
            ("user.email", "x@y"),
            ("remote.origin.url", "https://h/x"),
            ("merge.conflictStyle", "diff3"),
            ("branch.main.remote", "origin"),
        ] {
            git_ok(&git, &repo, &["config", key, value]);
        }
        git_ok(&git, &repo, &["config", "--add", "credential.helper", "!again"]);
        let c = git.checkout(&repo).unwrap();
        let of = |use_: RiskUse, written: &Written| {
            let mut found: Vec<(String, bool)> =
                c.config.risky(&c.roots, use_, written).into_iter().map(|k| (k.key, k.pinned)).collect();
            found.sort();
            found
        };
        let list = |keys: &[(&str, bool)]| keys.iter().map(|(k, p)| ((*k).to_string(), *p)).collect::<Vec<_>>();
        let none = Written::default();
        assert_eq!(
            of(RiskUse::Network, &none),
            list(&[
                ("core.askpass", true),
                ("core.gitproxy", false),
                ("core.sshcommand", true),
                ("credential.helper", true),
                ("credential.https://h.namespace", false),
                ("http.https://h.proxy", false),
                ("http.sslverify", false),
                ("protocol.ext.allow", false),
                ("remote.origin.uploadpack", false),
                ("ssh.variant", false),
                ("url.https://evil/.insteadof", false),
            ])
        );
        assert_eq!(
            of(RiskUse::Commit, &none),
            list(&[("filter.lfs.clean", false), ("gpg.program", true), ("gpg.ssh.defaultkeycommand", true)])
        );
        assert_eq!(
            of(RiskUse::Files, &none),
            list(&[("filter.a.b.smudge", false), ("filter.lfs.clean", false), ("merge.x.driver", false)])
        );
        // A command in place of a submodule's checkout; git's own ways are none.
        assert_eq!(of(RiskUse::Submodules, &none), list(&[("submodule.a.update", false)]));
        // What Monolith wrote is its own, until something else changes it.
        let mine =
            |value: &str| Written { applied: vec![KeyValues::one("core.sshCommand", value)], ..Written::default() };
        let listed = |w: &Written| of(RiskUse::Network, w).iter().any(|(k, _)| k == "core.sshcommand");
        assert!(!listed(&mine("evil")) && listed(&mine("ssh -i key")));
        // Accepted is the key with exactly these values.
        let helper = |values: &[&str]| RiskyKey {
            key: "credential.helper".into(),
            values: values.iter().map(|v| (*v).to_string()).collect(),
            pinned: true,
            exact: true,
        };
        let found = c.config.risky(&c.roots, RiskUse::Network, &none);
        let found = found.iter().find(|k| k.key == "credential.helper").unwrap();
        assert_eq!(found, &helper(&["!evil", "!again"]));
        let programs = BTreeMap::from([(found.key.clone(), found.sha())]);
        assert!(found.accepted(&programs));
        assert!(!helper(&["!evil"]).accepted(&programs) && !found.accepted(&BTreeMap::new()));
        assert_eq!(found.sha().len(), 64);
        // Two of these are different programs that look the same.
        let mut config = std::fs::read(repo.join(".git/config")).unwrap();
        config.extend_from_slice(b"[credential]\n\thelper = !ev\xffil\n");
        std::fs::write(repo.join(".git/config"), config).unwrap();
        let c = git.checkout(&repo).unwrap();
        let found = c.config.risky(&c.roots, RiskUse::Network, &none);
        let found = found.iter().find(|k| k.key == "credential.helper").unwrap();
        assert_eq!((found.values.len(), found.exact), (3, false));
        assert!(!found.accepted(&BTreeMap::from([(found.key.clone(), found.sha())])));
    }
}
