//! What may go on git's command line: the only paths, ids and names commands take. No IO.

use crate::HOLDS_COLON;

/// True for a 40- or 64-digit object id.
pub fn is_commit_id(id: &str) -> bool {
    (id.len() == 40 || id.len() == 64) && id.bytes().all(|b| b.is_ascii_hexdigit())
}

/// A relative path git printed: no drive, no leading slash, no `..`, no control
/// characters, and, as git's own `verify_path` has it, nothing that names the top folder itself
/// (`.`) or a git folder (`.git`, also as Windows reads `.git.`, `.git ` and `git~1`); on Windows
/// no `:` either ([`HOLDS_COLON`]). The only paths writes and the work tree's diffs take (a
/// commit's: [`tree_path`]). A name may start with `-`, and elsewhere have a `:` anywhere: every
/// command takes paths after `--` (as literal pathspecs), as `<rev>:<path>` (split at its first
/// `:`), as `:0:<path>` or on stdin, never where git reads options or a pathspec's magic.
pub fn plain_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 4096
        && !path.starts_with(['/', '\\'])
        && (HOLDS_COLON || !path.contains(':'))
        && !path.chars().any(char::is_control)
        && path.split(['/', '\\']).all(plain_part)
}

/// A path git's objects hold (a commit's, a stash's): what [`plain_path`] takes, and also a `:`,
/// which a name made on another system may have and a Windows folder cannot (as it cannot hold
/// `*`, `?`, `"`, `<`, `>`, `|`, a last `.` or space, or `CON`, which [`plain_path`] lets by
/// already). Such a path is only read from git (as `<rev>:<path>` or a literal pathspec of two
/// trees), never joined to a folder: where the work tree is read, [`plain_path`] decides. Where a
/// folder holds a `:` the two are one.
pub fn tree_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 4096
        && !path.starts_with(['/', '\\'])
        && !path.chars().any(char::is_control)
        && path.split(['/', '\\']).all(plain_part)
}

/// Why git is not given `path`, where only its objects are read (`objects`) or where the work tree
/// may be too; `None` where it is. A name with `:` is refused from the work tree on Windows only.
pub fn path_refusal(path: &str, objects: bool) -> Option<&'static str> {
    match (objects, plain_path(path), tree_path(path)) {
        (_, true, _) | (true, _, true) => None,
        (false, false, true) => Some("a name with ':' is read from commits only, not from the work tree"),
        (_, false, false) => Some("not a file of the repository"),
    }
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
        for bad in ["", "/abs", "a/../b", "..", "a//b", "a\nb", "\\\\server\\x"] {
            assert!(!plain_path(bad), "{bad:?}");
        }
        // A drive on Windows; elsewhere a folder named `C:`.
        assert_eq!(plain_path("C:/x"), HOLDS_COLON);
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
    fn paths_of_gits_objects_take_names_no_windows_folder_holds() {
        for ok in [
            "docs/EDD: Practice Booking.md",
            "a:b",
            ":x",
            "C:/x",
            "q?.md",
            "star*.md",
            "\"quoted\".md",
            "a<b>c|d.md",
            "dots.../trailing. ",
            "CON",
            "sub/nul.txt",
            "a.rs",
        ] {
            assert!(tree_path(ok), "{ok:?}");
        }
        for bad in [
            "",
            "/abs",
            "\\\\server\\x",
            "a/../b",
            "..",
            "a//b",
            "a\nb",
            ".",
            "./a",
            ".git",
            "sub/.Git/x",
            ".git.",
            "git~1/x",
        ] {
            assert!(!tree_path(bad), "{bad:?}");
        }
        // On Windows the work tree's paths stay without a `:`, and say why; where a folder holds
        // the name (macOS), the work tree's file is as any other.
        let named = "docs/EDD: Practice Booking.md";
        assert_eq!(path_refusal(named, true), None);
        for path in [named, "1:x.md", ":x", "a:b"] {
            assert_eq!(plain_path(path), HOLDS_COLON, "{path}");
            let why = path_refusal(path, false);
            assert_eq!(why.is_none(), HOLDS_COLON, "{path}");
            assert!(why.is_none_or(|why| why.contains("commits only")), "{path}: {why:?}");
        }
        assert_eq!(path_refusal("a/../b", true), Some("not a file of the repository"));
        assert_eq!(path_refusal("a/../b", false), Some("not a file of the repository"));
        assert_eq!(path_refusal("a.rs", false), None);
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
