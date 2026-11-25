//! Keeping a file of this user alone out of Git's lists: `info/exclude` of the repository, which is
//! never committed. Claude Code does the same for the `settings.local.json` it makes itself; the
//! settings writer does it for the one Monolith makes (docs/adr/0032).

use std::io::Write;
use std::path::Path;

use crate::run::{Git, GitError};

/// A path as a pattern of an ignore file that matches it alone.
fn pattern(path: &str) -> String {
    let mut out = String::from("/");
    for c in path.chars() {
        if matches!(c, '\\' | '*' | '?' | '[') {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

impl Git {
    /// Excludes `rel` (a file below `folder`, with `/`) in the repository `folder` is in, when Git
    /// lists it as new. `false`: there is no repository, or Git tracks or ignores it already.
    pub fn exclude_new_file(&self, folder: &Path, rel: &str) -> Result<bool, GitError> {
        if self.repo_roots(folder)?.is_none() {
            return Ok(false);
        }
        let listed =
            self.read(folder, &["--literal-pathspecs", "ls-files", "-z", "--others", "--exclude-standard", "--", rel])?;
        if listed.is_empty() {
            return Ok(false);
        }
        let prefix = self.read(folder, &["rev-parse", "--show-prefix"])?;
        let prefix = String::from_utf8_lossy(&prefix).trim_end_matches(['\r', '\n']).to_string();
        let file = self.git_path(folder, "info/exclude")?;
        if let Some(parent) = file.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let ends = std::fs::read(&file).map_or(true, |b| b.is_empty() || b.ends_with(b"\n"));
        let mut out = std::fs::OpenOptions::new().append(true).create(true).open(&file)?;
        let line = format!("{}{}\n", if ends { "" } else { "\n" }, pattern(&format!("{prefix}{rel}")));
        out.write_all(line.as_bytes())?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    const REL: &str = ".claude/settings.local.json";

    /// A repository that does not see the ignore file of whoever runs the tests.
    fn repo(git: &Git, tmp: &Path) -> std::path::PathBuf {
        let repo = crate::testing::init_repo(git, &tmp.join("repo"));
        crate::testing::git_ok(git, &repo, &["config", "core.excludesFile", "no-such-file"]);
        repo
    }

    fn make(folder: &Path) {
        std::fs::create_dir_all(folder.join(".claude")).unwrap();
        std::fs::write(folder.join(".claude").join("settings.local.json"), "{}").unwrap();
    }

    #[test]
    fn a_new_file_is_excluded_once_and_by_its_whole_path() {
        let Some(git) = crate::testing::git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = repo(&git, tmp.path());
        let exclude = repo.join(".git").join("info").join("exclude");
        std::fs::create_dir_all(exclude.parent().unwrap()).unwrap();
        std::fs::write(&exclude, "*.tmp").unwrap();
        make(&repo);
        assert!(git.exclude_new_file(&repo, REL).unwrap());
        assert_eq!(std::fs::read_to_string(&exclude).unwrap(), "*.tmp\n/.claude/settings.local.json\n");
        assert!(!git.exclude_new_file(&repo, REL).unwrap(), "ignored now");
        assert!(git.status(&repo).unwrap().untracked.is_empty());

        // A project below the top of its repository, in a folder with signs a pattern uses.
        let below = repo.join("apps [x]");
        make(&below);
        assert!(git.exclude_new_file(&below, REL).unwrap());
        assert!(std::fs::read_to_string(&exclude).unwrap().ends_with("\n/apps \\[x]/.claude/settings.local.json\n"));
        assert!(git.status(&repo).unwrap().untracked.is_empty());
    }

    #[test]
    fn tracked_ignored_and_foreign_files_are_left_alone() {
        let Some(git) = crate::testing::git() else { return };
        let tmp = tempfile::tempdir().unwrap();
        let repo = repo(&git, tmp.path());
        let exclude = repo.join(".git").join("info").join("exclude");
        let before = std::fs::read(&exclude).ok();
        std::fs::write(repo.join(".gitignore"), "settings.local.json\n").unwrap();
        make(&repo);
        assert!(!git.exclude_new_file(&repo, REL).unwrap(), "ignored");
        std::fs::remove_file(repo.join(".gitignore")).unwrap();
        crate::testing::commit_all(&git, &repo, "shared");
        assert!(!git.exclude_new_file(&repo, REL).unwrap(), "tracked");
        assert_eq!(std::fs::read(&exclude).ok(), before);

        let plain = tmp.path().join("plain");
        make(&plain);
        assert!(!git.exclude_new_file(&plain, REL).unwrap(), "no repository");
    }
}
