//! The remotes a repository's settings name (docs/design/redesign/git.md 6.4): added, renamed,
//! removed, another address. On the user's click; none of it reaches one.

use std::path::Path;

use crate::checks::plain_ref_name;
use crate::remote_url::check_address;
use crate::run::{Git, GitError, WriteRun};

fn checked(name: &str) -> Result<(), GitError> {
    if plain_ref_name(name) { Ok(()) } else { Err(GitError::Invalid("not a valid name of a remote".into())) }
}

fn checked_address(address: &str) -> Result<(), GitError> {
    check_address(address).map(drop).map_err(|_| GitError::Invalid("not an address of a repository".into()))
}

impl Git {
    pub fn remote_add(&self, dir: &Path, name: &str, address: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        checked(name)?;
        checked_address(address)?;
        self.write(dir, &["remote", "add", "--", name, address], None, run).map(drop)
    }

    /// Another address to fetch from (and to push to, unless the remote has its own for that).
    pub fn remote_address(&self, dir: &Path, name: &str, address: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        checked(name)?;
        checked_address(address)?;
        self.write(dir, &["remote", "set-url", "--", name, address], None, run).map(drop)
    }

    pub fn remote_rename(&self, dir: &Path, from: &str, to: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        checked(from)?;
        checked(to)?;
        self.write(dir, &["remote", "rename", "--", from, to], None, run).map(drop)
    }

    /// The remote and its branches go from the repository; nothing is deleted there.
    pub fn remote_remove(&self, dir: &Path, name: &str, run: &WriteRun<'_>) -> Result<(), GitError> {
        checked(name)?;
        self.write(dir, &["remote", "remove", "--", name], None, run).map(drop)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use crate::testing::{git, git_ok, go, init_repo};

    #[test]
    fn remotes_are_added_changed_renamed_and_removed() {
        let Some(git) = git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = init_repo(&git, &tmp.path().join("repo"));
        let url = |name: &str| git_ok(&git, &repo, &["config", &format!("remote.{name}.url")]);
        git.remote_add(&repo, "origin", "https://host.invalid/o/r.git", &go().run()).unwrap();
        assert_eq!(url("origin"), "https://host.invalid/o/r.git");
        git.remote_address(&repo, "origin", "git@host.invalid:o/r.git", &go().run()).unwrap();
        assert_eq!(url("origin"), "git@host.invalid:o/r.git");
        git_ok(&git, &repo, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
        git.remote_rename(&repo, "origin", "upstream", &go().run()).unwrap();
        assert_eq!(url("upstream"), "git@host.invalid:o/r.git");
        assert!(git.ref_oid(&repo, "refs/remotes/upstream/main").unwrap().is_some());
        git.remote_remove(&repo, "upstream", &go().run()).unwrap();
        assert!(git_ok(&git, &repo, &["remote"]).is_empty());
        assert_eq!(git.ref_oid(&repo, "refs/remotes/upstream/main").unwrap(), None);

        assert!(git.remote_remove(&repo, "upstream", &go().run()).is_err(), "there is none");
        for (name, address) in [("-x", "https://h/x"), ("a b", "https://h/x"), ("x", "ext::sh -c evil"), ("x", "--up")]
        {
            assert_eq!(git.remote_add(&repo, name, address, &go().run()).unwrap_err().code(), "invalid");
            assert_eq!(git.remote_address(&repo, name, address, &go().run()).unwrap_err().code(), "invalid");
        }
        assert_eq!(git.remote_rename(&repo, "x", "-y", &go().run()).unwrap_err().code(), "invalid");
        git.remote_add(&repo, "origin", "https://host.invalid/o/r.git", &go().run()).unwrap();
        assert!(git.remote_add(&repo, "origin", "https://host.invalid/o/x.git", &go().run()).is_err(), "taken");
    }
}
