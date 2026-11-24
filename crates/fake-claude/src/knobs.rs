//! The registry of the environment knobs fake-claude reads (`FAKE_CLAUDE_*`, and the
//! hook sink's `FAKE_HOOK_SINK_*`); `--help` lists it. A knob is one line in a table near
//! the code that reads it: `KNOBS` here for the process-wide knobs and the non-chat
//! commands, `chat::KNOBS` for the structured mode, and a scenario's own `KNOBS` in its
//! file under `chat/scenarios/` (chained in `chat::scenarios::knobs`). A unit test fails
//! when the sources name a knob that no table lists.

/// One environment knob.
pub struct Knob {
    pub name: &'static str,
    /// The accepted values.
    pub values: &'static str,
    /// What applies when the variable is unset.
    pub default: &'static str,
    /// One line on what it does.
    pub meaning: &'static str,
}

/// A table row: name, accepted values, default, meaning.
pub const fn knob(name: &'static str, values: &'static str, default: &'static str, meaning: &'static str) -> Knob {
    Knob { name, values, default, meaning }
}

#[rustfmt::skip]
const KNOBS: &[Knob] = &[
    // Process-wide (log.rs, rng.rs, session.rs).
    knob("FAKE_CLAUDE_LOG", "<file>", "no log", "debug log (JSON Lines) appended to this file; names only, never secret values"),
    knob("FAKE_CLAUDE_SEED", "<number|string>", "random", "seed for session, message and tool ids and for reply and flood text"),
    knob("FAKE_CLAUDE_VERSION", "<x.y.z>", "2.1.331", "version for --version, init, initialize and the statusline"),
    knob("FAKE_CLAUDE_AUTH", "claude.ai|none|api_key|<authMethod>", "claude.ai", "signed-in state (never read from credential files)"),
    knob("FAKE_CLAUDE_MODEL", "<model>", "fake-model", "model when --model is absent"),
    knob("FAKE_CLAUDE_BYPASS_DISABLED", "1", "off", "bypass is turned off as by a policy the host cannot read (server-managed, --restricted): starting in bypassPermissions exits 1, set_permission_mode bypassPermissions is refused"),
    knob("FAKE_CLAUDE_FORK_KEEPS_ID", "1", "off", "--resume <id> --fork-session ignores --fork-session: the conversation keeps the resumed id (a CLI that did not fork)"),
    knob("FAKE_CLAUDE_FORK_IGNORES_SESSION_ID", "1", "off", "--fork-session takes an id of its own instead of --session-id"),
    knob("FAKE_CLAUDE_FORK_TRANSCRIPT", "start|first-message", "start", "when a fork's transcript (a copy of the resumed one) is written: at start, or with its first message"),
    // One-shot commands (commands.rs).
    knob("FAKE_CLAUDE_AUTH_DELAY_MS", "<ms> (at most 120000)", "no delay", "`auth status` sleeps this long before it answers"),
    knob("FAKE_CLAUDE_AGENTS", "<file>", "prints []", "file that `agents --json` echoes verbatim"),
    knob("FAKE_CLAUDE_LOGIN", "tty", "off", "`auth login` exits 1 when stdin is not a console"),
    knob("FAKE_CLAUDE_LOGIN_MS", "<ms> (at most 120000)", "200", "`auth login` waits this long before it succeeds"),
    knob("FAKE_CLAUDE_LOGIN_EXIT", "<exit code>", "0", "exit code of `auth login`"),
    knob("FAKE_CLAUDE_PLUGIN_LIST", "refuse|garbage", "answers", "`plugin list` exits 1 with an error on stderr (refuse) or prints text that is not JSON (garbage)"),
    // Interactive TUI (tui.rs).
    knob("FAKE_CLAUDE_STEP_MS", "<ms>", "30", "delay between TUI turn steps (tests use 0)"),
    knob("FAKE_CLAUDE_PROBE_MS", "<ms>", "300", "TUI wait for the OSC 7501 probe reply"),
    knob("FAKE_CLAUDE_NOTIFY_DELAY_MS", "<ms>", "6000", "TUI idle time before the permission_prompt notification"),
    knob("FAKE_CLAUDE_TRUST", "ask", "off", "TUI shows the trust dialog before SessionStart"),
    // --flood (flood.rs).
    knob("FAKE_CLAUDE_FLOOD_SECONDS", "<seconds>", "until killed", "--flood stops after this long"),
    // --fake-hook-sink (sink.rs).
    knob("FAKE_HOOK_SINK_STDOUT", "<text>", "prints nothing", "what --fake-hook-sink prints"),
    knob("FAKE_HOOK_SINK_EXIT", "<exit code>", "0", "exit code of --fake-hook-sink"),
];

/// Every registered knob, in `--help` order.
pub fn all() -> impl Iterator<Item = &'static Knob> {
    KNOBS.iter().chain(crate::library::KNOBS).chain(crate::mcp_servers::KNOBS).chain(crate::chat::knobs())
}

/// The `--help` section: a header, then one line per knob.
pub fn help() -> String {
    let rows: Vec<(String, &Knob)> = all().map(|k| (format!("{}={}", k.name, k.values), k)).collect();
    let width = rows.iter().map(|(lhs, _)| lhs.chars().count()).max().unwrap_or(0);
    let mut out = String::from("Fake-claude knobs (environment):\n");
    for (lhs, k) in rows {
        out.push_str(&format!("  {lhs:<width$}  {} (default: {})\n", k.meaning, k.default));
    }
    out
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use std::collections::BTreeSet;
    use std::path::{Path, PathBuf};

    use super::{all, help};

    /// `FAKE_CLAUDE_*` names in the sources that are not knobs (values the fake sends).
    const NOT_KNOBS: &[&str] = &["FAKE_CLAUDE_SECRET"];

    fn name_re() -> regex::Regex {
        regex::Regex::new(r"\bFAKE_(?:CLAUDE|HOOK_SINK)_[A-Z0-9_]*[A-Z0-9]\b").unwrap()
    }

    fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                rust_files(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                out.push(path);
            }
        }
    }

    #[test]
    fn every_knob_the_sources_name_is_registered() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut files = Vec::new();
        rust_files(&root.join("src"), &mut files);
        rust_files(&root.join("tests"), &mut files);
        assert!(files.iter().any(|f| f.ends_with("chat/mod.rs")), "{files:?}");
        let registered: BTreeSet<&str> = all().map(|k| k.name).collect();
        let re = name_re();
        let mut missing = BTreeSet::new();
        for file in &files {
            let text = std::fs::read_to_string(file).unwrap();
            for m in re.find_iter(&text) {
                if !registered.contains(m.as_str()) && !NOT_KNOBS.contains(&m.as_str()) {
                    missing.insert(format!("{} in {}", m.as_str(), file.strip_prefix(root).unwrap_or(file).display()));
                }
            }
        }
        assert!(missing.is_empty(), "add these to the knob registry (src/knobs.rs): {missing:#?}");
    }

    #[test]
    fn knobs_are_unique_and_described() {
        let re = name_re();
        let mut seen = BTreeSet::new();
        for k in all() {
            assert!(re.find(k.name).is_some_and(|m| m.as_str() == k.name), "bad name {}", k.name);
            assert!(seen.insert(k.name), "{} is registered twice", k.name);
            assert!(!k.values.is_empty() && !k.default.is_empty() && !k.meaning.is_empty(), "{} is incomplete", k.name);
            assert!(!NOT_KNOBS.contains(&k.name), "{}", k.name);
        }
    }

    #[test]
    fn help_lists_every_knob_on_its_own_line() {
        let text = help();
        let mut lines = text.lines();
        assert_eq!(lines.next(), Some("Fake-claude knobs (environment):"));
        let rest: Vec<&str> = lines.collect();
        assert_eq!(rest.len(), all().count());
        for (line, k) in rest.iter().zip(all()) {
            assert!(line.starts_with(&format!("  {}={}", k.name, k.values)), "{line}");
            assert!(line.ends_with(&format!("(default: {})", k.default)), "{line}");
        }
    }
}
