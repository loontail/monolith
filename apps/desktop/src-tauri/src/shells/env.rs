//! The environment of a shell (hard constraint 3): the user's default environment
//! block (`CreateEnvironmentBlock` with `bInherit = FALSE`: what a fresh Explorer-started
//! program gets, never Monolith's own environment) plus `TERM_PROGRAM=Monolith`, and where the
//! command lines of Git hosts keep what they know for the folder (`GH_CONFIG_DIR`,
//! `GLAB_CONFIG_DIR`). Nothing else is added: no
//! `MONOLITH_*`, account, bridge or telemetry variable; and nothing of the user's
//! block is taken away.
//!
//! The terminal's type is said only where no console host stands between the emulator and the
//! program: on macOS and Linux a pseudo terminal hands xterm.js's bytes over as they are, so a shell
//! gets `TERM=xterm-256color` and `COLORTERM=truecolor` there, as a terminal app sets them (and as
//! a chat gets them). On Windows the console host answers for the terminal: no `TERM`.
//!
//! Only Monolith's own names are dropped from the block, in case a user stored one
//! globally, and the per-drive `=C:` entries (never part of a default block). Everything
//! else is the user's, so a `claude` they type in the shell runs under their own default
//! sign-in and is not a Monolith chat.

/// The variable that names the terminal.
pub const TERM_PROGRAM: (&str, &str) = ("TERM_PROGRAM", "Monolith");

/// What a shell gets on top of the user's block, in this order.
#[cfg(windows)]
pub const TERMINAL: &[(&str, &str)] = &[TERM_PROGRAM];
/// What a shell gets on top of the user's block, in this order.
#[cfg(not(windows))]
pub const TERMINAL: &[(&str, &str)] = &[("TERM", "xterm-256color"), ("COLORTERM", "truecolor"), TERM_PROGRAM];

fn is_monolith(name: &str) -> bool {
    name.get(..9).is_some_and(|p| p.eq_ignore_ascii_case("MONOLITH_"))
}

/// The shell's complete environment from `base` (the user's default block) and `tools`, what the
/// folder it starts in adds.
pub fn shell_env(base: &[(String, String)], tools: &[(String, String)]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::with_capacity(base.len() + TERMINAL.len());
    let ours = |name: &str| TERMINAL.iter().any(|(k, _)| name.eq_ignore_ascii_case(k));
    for (name, value) in base {
        let well_formed = !name.is_empty() && !name.contains(['=', '\0']) && !value.contains('\0');
        let taken = out.iter().any(|(k, _)| k.eq_ignore_ascii_case(name));
        if well_formed && !taken && !is_monolith(name) && !ours(name) {
            out.push((name.clone(), value.clone()));
        }
    }
    for (name, value) in tools {
        out.retain(|(k, _)| !k.eq_ignore_ascii_case(name));
        out.push((name.clone(), value.clone()));
    }
    out.extend(TERMINAL.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    /// `list`, then what every shell gets on top.
    fn with_terminal(list: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs(&[list, TERMINAL].concat())
    }

    #[test]
    fn the_terminal_names_itself_and_says_its_type_only_without_a_console_host() {
        let names: Vec<&str> = TERMINAL.iter().map(|(k, _)| *k).collect();
        if cfg!(windows) {
            assert_eq!(names, ["TERM_PROGRAM"]);
        } else {
            assert_eq!(
                TERMINAL,
                [("TERM", "xterm-256color"), ("COLORTERM", "truecolor"), ("TERM_PROGRAM", "Monolith")]
            );
        }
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
        expected.extend(pairs(TERMINAL));
        assert_eq!(shell_env(&base, &[]), expected);
    }

    #[test]
    fn a_folder_says_where_the_tools_of_git_hosts_keep_what_they_know() {
        let base = pairs(&[("GH_CONFIG_DIR", "mine"), ("GIT_AUTHOR_NAME", "Env"), ("GH_TOKEN", "the users own")]);
        let tools = pairs(&[("GH_CONFIG_DIR", r"D:\mono\git\ab12\gh"), ("GLAB_CONFIG_DIR", r"D:\mono\git\ab12\glab")]);
        assert_eq!(
            shell_env(&base, &tools),
            with_terminal(&[
                ("GIT_AUTHOR_NAME", "Env"),
                ("GH_TOKEN", "the users own"),
                ("GH_CONFIG_DIR", r"D:\mono\git\ab12\gh"),
                ("GLAB_CONFIG_DIR", r"D:\mono\git\ab12\glab"),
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
        assert_eq!(shell_env(&base, &[]), with_terminal(&[("A", "1")]));
        // A terminal type the block carries (a parent terminal's) is not this terminal's.
        let base = pairs(&[("TERM", "screen"), ("COLORTERM", "24bit"), ("HOME", "/Users/u")]);
        let got = shell_env(&base, &[]);
        assert_eq!(got.iter().filter(|(k, _)| k == "TERM_PROGRAM").count(), 1);
        if cfg!(not(windows)) {
            assert_eq!(got, with_terminal(&[("HOME", "/Users/u")]));
        }
    }
}
