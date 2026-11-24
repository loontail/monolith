//! `.gitignore` awareness for listings (ide §4.3): the `.gitignore` of every folder from the
//! root down to the listed one, plus the root's `.git/info/exclude`, each read through the
//! guard and matched with the `ignore` crate. The deepest file that decides wins. Global
//! excludes (`core.excludesFile`) are not read: they live in the user's git config.

use std::path::PathBuf;

use ignore::gitignore::{Gitignore, GitignoreBuilder};

/// A `.gitignore` larger than this is skipped.
pub const FILE_CAP: u64 = 256 * 1024;

/// The matchers for one folder, deepest last.
#[derive(Default)]
pub struct Chain {
    matchers: Vec<Gitignore>,
}

/// A virtual absolute path for `parts` (matching is lexical; real paths never enter it).
fn virtual_path(parts: &[&str]) -> PathBuf {
    let mut p = PathBuf::from("/");
    for part in parts {
        p.push(part);
    }
    p
}

impl Chain {
    /// Builds the chain for the folder `dir` (components from the root) from the files
    /// `read` returns: `read(rel)` gives a `.gitignore`'s text, or `None`.
    pub fn load(dir: &[&str], read: impl Fn(&str) -> Option<String>) -> Chain {
        let mut matchers = Vec::new();
        for depth in 0..=dir.len() {
            let base = &dir[..depth];
            let mut sources = Vec::new();
            let prefix = base.join("/");
            let at = |name: &str| if prefix.is_empty() { name.to_string() } else { format!("{prefix}/{name}") };
            if depth == 0 {
                sources.extend(read(".git/info/exclude"));
            }
            sources.extend(read(&at(".gitignore")));
            if sources.is_empty() {
                continue;
            }
            let mut b = GitignoreBuilder::new(virtual_path(base));
            for text in &sources {
                for line in text.lines() {
                    // A bad pattern is skipped, as git does.
                    let _ = b.add_line(None, line);
                }
            }
            if let Ok(g) = b.build() {
                matchers.push(g);
            }
        }
        Chain { matchers }
    }

    /// Whether `rel` (components from the root) is ignored.
    pub fn is_ignored(&self, rel: &[&str], is_dir: bool) -> bool {
        let path = virtual_path(rel);
        for m in self.matchers.iter().rev() {
            if !path.starts_with(m.path()) || path == m.path() {
                continue;
            }
            let hit = m.matched_path_or_any_parents(&path, is_dir);
            if hit.is_ignore() {
                return true;
            }
            if hit.is_whitelist() {
                return false;
            }
        }
        false
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn nested_files_and_negation() {
        let files = |rel: &str| match rel {
            ".gitignore" => Some("target/\n*.log\n!keep.log\n".to_string()),
            ".git/info/exclude" => Some("secret-notes.md\n".to_string()),
            "web/.gitignore" => Some("dist\n/local.txt\n".to_string()),
            _ => None,
        };
        let root = Chain::load(&[], files);
        assert!(root.is_ignored(&["target"], true));
        assert!(root.is_ignored(&["a.log"], false));
        assert!(!root.is_ignored(&["keep.log"], false));
        assert!(root.is_ignored(&["secret-notes.md"], false));
        assert!(!root.is_ignored(&["src"], true));
        let web = Chain::load(&["web"], files);
        assert!(web.is_ignored(&["web", "dist"], true));
        assert!(web.is_ignored(&["web", "local.txt"], false));
        assert!(web.is_ignored(&["web", "x.log"], false));
        assert!(!web.is_ignored(&["web", "src"], true));
        let deep = Chain::load(&["target", "debug"], files);
        assert!(deep.is_ignored(&["target", "debug", "x"], false), "a parent folder is ignored");
    }
}
