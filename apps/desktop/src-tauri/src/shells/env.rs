//! The environment of a shell (W3-15, hard constraint 3): the user's default environment
//! block (`CreateEnvironmentBlock` with `bInherit = FALSE`: what a fresh Explorer-started
//! program gets, never Monolith's own environment) plus `TERM_PROGRAM=Monolith`, and where the
//! command lines of Git hosts keep what they know for the folder (`GH_CONFIG_DIR`,
//! `GLAB_CONFIG_DIR`; docs/design/redesign/git-profiles.md 6.14). Nothing else is added: no
//! `MONOLITH_*`, account, bridge or telemetry variable, no `TERM`; and nothing of the user's
//! block is taken away.
//!
//! Only Monolith's own names are dropped from the block, in case a user stored one
//! globally, and the per-drive `=C:` entries (never part of a default block). Everything
//! else is the user's, so a `claude` they type in the shell runs under their own default
//! sign-in and is not a Monolith chat.

/// The one variable a shell gets on top of the user's block.
pub const TERM_PROGRAM: (&str, &str) = ("TERM_PROGRAM", "Monolith");

fn is_monolith(name: &str) -> bool {
    name.get(..9).is_some_and(|p| p.eq_ignore_ascii_case("MONOLITH_"))
}

/// The shell's complete environment from `base` (the user's default block) and `tools`, what the
/// folder it starts in adds.
pub fn shell_env(base: &[(String, String)], tools: &[(String, String)]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::with_capacity(base.len() + 1);
    for (name, value) in base {
        let well_formed = !name.is_empty() && !name.contains(['=', '\0']) && !value.contains('\0');
        let taken = out.iter().any(|(k, _)| k.eq_ignore_ascii_case(name));
        if well_formed && !taken && !is_monolith(name) && !name.eq_ignore_ascii_case(TERM_PROGRAM.0) {
            out.push((name.clone(), value.clone()));
        }
    }
    for (name, value) in tools {
        out.retain(|(k, _)| !k.eq_ignore_ascii_case(name));
        out.push((name.clone(), value.clone()));
    }
    out.push((TERM_PROGRAM.0.to_string(), TERM_PROGRAM.1.to_string()));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    #[test]
    fn the_block_passes_unchanged_plus_term_program() {
        let base = pairs(&[
            ("Path", r"C:\Windows\system32;C:\Users\u\.local\bin"),
            ("SystemRoot", r"C:\Windows"),
            ("USERPROFILE", r"C:\Users\u"),
            ("HTTPS_PROXY", "http://proxy.example:8080"),
            // The user's own global settings stay theirs.
            ("CLAUDE_CONFIG_DIR", r"C:\Users\u\.claude-work"),
            ("EMPTY", ""),
        ]);
        let mut expected = base.clone();
        expected.push(("TERM_PROGRAM".into(), "Monolith".into()));
        assert_eq!(shell_env(&base, &[]), expected);
    }

    #[test]
    fn a_folder_says_where_the_tools_of_git_hosts_keep_what_they_know() {
        let base = pairs(&[("GH_CONFIG_DIR", "mine"), ("GIT_AUTHOR_NAME", "Env"), ("GH_TOKEN", "the users own")]);
        let tools = pairs(&[("GH_CONFIG_DIR", r"D:\mono\git\ab12\gh"), ("GLAB_CONFIG_DIR", r"D:\mono\git\ab12\glab")]);
        assert_eq!(
            shell_env(&base, &tools),
            pairs(&[
                ("GIT_AUTHOR_NAME", "Env"),
                ("GH_TOKEN", "the users own"),
                ("GH_CONFIG_DIR", r"D:\mono\git\ab12\gh"),
                ("GLAB_CONFIG_DIR", r"D:\mono\git\ab12\glab"),
                ("TERM_PROGRAM", "Monolith"),
            ])
        );
    }

    #[test]
    fn monolith_names_and_malformed_entries_never_pass() {
        let base = pairs(&[
            ("=C:", r"C:\work"),
            ("MONOLITH_HOME", r"D:\dh"),
            ("monolith_bridge_token", "secret"),
            ("TERM_PROGRAM", "vscode"),
            ("A", "1"),
            ("a", "2"),
            ("NUL", "x\0y"),
            ("", "x"),
        ]);
        assert_eq!(shell_env(&base, &[]), pairs(&[("A", "1"), ("TERM_PROGRAM", "Monolith")]));
    }
}
