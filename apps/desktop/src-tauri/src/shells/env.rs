//! The environment of a shell (W3-15, hard constraint 3): the user's default environment
//! block (`CreateEnvironmentBlock` with `bInherit = FALSE`: what a fresh Explorer-started
//! program gets, never Dardanus's own environment) plus `TERM_PROGRAM=Dardanus`. Nothing
//! else is added: no `DARDANUS_*`, profile, bridge or telemetry variable, no `TERM`.
//!
//! Only Dardanus's own names are dropped from the block, in case a user stored one
//! globally, and the per-drive `=C:` entries (never part of a default block). Everything
//! else is the user's, so a `claude` they type in the shell runs under their own default
//! sign-in and is not a Dardanus chat.

/// The one variable a shell gets on top of the user's block.
pub const TERM_PROGRAM: (&str, &str) = ("TERM_PROGRAM", "Dardanus");

fn is_dardanus(name: &str) -> bool {
    name.get(..9).is_some_and(|p| p.eq_ignore_ascii_case("DARDANUS_"))
}

/// The shell's complete environment from `base` (the user's default block).
pub fn shell_env(base: &[(String, String)]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::with_capacity(base.len() + 1);
    for (name, value) in base {
        let well_formed = !name.is_empty() && !name.contains(['=', '\0']) && !value.contains('\0');
        let taken = out.iter().any(|(k, _)| k.eq_ignore_ascii_case(name));
        if well_formed && !taken && !is_dardanus(name) && !name.eq_ignore_ascii_case(TERM_PROGRAM.0) {
            out.push((name.clone(), value.clone()));
        }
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
        expected.push(("TERM_PROGRAM".into(), "Dardanus".into()));
        assert_eq!(shell_env(&base), expected);
    }

    #[test]
    fn dardanus_names_and_malformed_entries_never_pass() {
        let base = pairs(&[
            ("=C:", r"C:\work"),
            ("DARDANUS_HOME", r"D:\dh"),
            ("dardanus_bridge_token", "secret"),
            ("TERM_PROGRAM", "vscode"),
            ("A", "1"),
            ("a", "2"),
            ("NUL", "x\0y"),
            ("", "x"),
        ]);
        assert_eq!(shell_env(&base), pairs(&[("A", "1"), ("TERM_PROGRAM", "Dardanus")]));
    }
}
