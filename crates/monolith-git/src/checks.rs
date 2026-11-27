//! What may go on git's command line: the only paths, ids and names commands take. No IO.

/// True for a 40- or 64-digit object id.
pub fn is_commit_id(id: &str) -> bool {
    (id.len() == 40 || id.len() == 64) && id.bytes().all(|b| b.is_ascii_hexdigit())
}

/// A relative path git printed: no drive, no leading slash, no `..`, no control
/// characters, and, as git's own `verify_path` has it, nothing that names the top folder itself
/// (`.`) or a git folder (`.git`, also as Windows reads `.git.`, `.git ` and `git~1`). The only
/// paths diffs and writes take. A name may start with `-`: every command takes paths after `--`,
/// as `<rev>:<path>` or on stdin, never where git reads options.
pub fn plain_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 4096
        && !path.starts_with(['/', '\\'])
        && !path.contains(':')
        && !path.chars().any(char::is_control)
        && path.split(['/', '\\']).all(plain_part)
}

fn plain_part(part: &str) -> bool {
    let git_folder =
        part.trim_end_matches(['.', ' ']).eq_ignore_ascii_case(".git") || part.eq_ignore_ascii_case("git~1");
    !part.is_empty() && part != "." && part != ".." && !git_folder
}

/// A ref or commit name that cannot be read as an option.
pub fn plain_rev(rev: &str) -> bool {
    !rev.is_empty() && rev.len() <= 255 && !rev.starts_with('-') && !rev.chars().any(char::is_control)
}

/// A branch, tag or remote name by git's own rules (`check-ref-format`), without asking git:
/// what a command refuses before anything runs.
pub fn plain_ref_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 255
        && name != "@"
        && name != "HEAD"
        && !name.starts_with(['-', '/'])
        && !name.ends_with(['/', '.'])
        && !name.contains("..")
        && !name.contains("//")
        && !name.contains("@{")
        && !name.chars().any(|c| c.is_control() || matches!(c, ' ' | '~' | '^' | ':' | '?' | '*' | '[' | '\\'))
        && name.split('/').all(|part| !part.starts_with('.') && !part.ends_with(".lock"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_paths_refuse_options_drives_and_parent_steps() {
        for ok in [
            "a.rs",
            "src/a b.rs",
            "dir/.hidden",
            "ünï/cödé.txt",
            ".gitignore",
            ".github/workflows/ci.yml",
            "sub/.gitmodules",
            "a.git",
            "..git",
            "git~2",
            "-x",
            "--all",
            "sub/-p",
        ] {
            assert!(plain_path(ok), "{ok}");
        }
        for bad in ["", "/abs", "C:/x", "a/../b", "..", "a//b", "a\nb", "\\\\server\\x"] {
            assert!(!plain_path(bad), "{bad:?}");
        }
        // The top folder itself, and git's own folders, in every spelling Windows reads.
        for bad in
            [".", "./a", "a/.", ".git", ".GIT/config", "sub/.git", "sub/.Git/hooks/x", ".git.", ".git ", "git~1/config"]
        {
            assert!(!plain_path(bad), "{bad:?}");
        }
        assert!(is_commit_id(&"a".repeat(40)) && is_commit_id(&"0".repeat(64)));
        assert!(!is_commit_id("abc") && !is_commit_id(&"g".repeat(40)));
    }

    #[test]
    fn names_follow_gits_rules() {
        for ok in ["main", "feature/x-1", "task/ünï", "v1.0", "a.b/c", "origin"] {
            assert!(plain_ref_name(ok), "{ok}");
        }
        let long = "a".repeat(256);
        for bad in [
            "", "@", "HEAD", "-x", "/x", "x/", "x.", "a..b", "a//b", "a@{b", "a b", "a~1", "a^", "a:b", "a?", "a*",
            "a[b", "a\\b", "a\nb", ".a", "a/.b", "x.lock", "x.lock/y", &long,
        ] {
            assert!(!plain_ref_name(bad), "{bad:?}");
        }
        assert!(plain_rev("origin/main~2") && !plain_rev("--output=x") && !plain_rev("") && !plain_rev("a\0b"));
    }
}
