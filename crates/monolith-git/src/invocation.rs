//! The one place that builds git's arguments and environment
//! (docs/design/redesign/git.md 6.2, 6.3).
//!
//! The environment is the user's default block without [`SCRUBBED_VARIABLES`], then what the
//! [`ProcessIdentity`] takes away and adds, then the fixed part: no prompt, no editor, no pager,
//! English messages. Nothing goes through a shell; every argument is one argv entry.
//!
//! A read never refreshes the index (`GIT_OPTIONAL_LOCKS=0`, `diff.autoRefreshIndex=false`),
//! never asks a remote (no lazy fetch, no protocol allowed), never runs a program the
//! repository's own settings name and opens no file they name on another computer: filter
//! drivers and files are replaced by the user's own, or blanked ([`crate::Config::pins`]). Where
//! git would open something else on another computer, it is not started ([`crate::reach`]).

use std::collections::HashSet;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use crate::identity::ProcessIdentity;
use crate::run::Git;

/// What a run may do.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Kind {
    /// Reads: nothing in the repository changes; stopped after its limit.
    Read,
    /// A write the user started (may run hooks); no limit, can be cancelled.
    Write,
    /// A write that reaches a remote.
    Net,
    /// `git maintenance` after an operation, at below-normal priority.
    Upkeep,
}

/// A run, ready to start.
#[derive(Clone)]
pub struct Invocation {
    pub exe: PathBuf,
    pub args: Vec<OsString>,
    pub env: Vec<(String, String)>,
    pub cwd: PathBuf,
    /// The subcommand (`status`), for logs and error texts.
    pub command: String,
    /// Why it must not start.
    pub(crate) refused: Option<String>,
}

impl std::fmt::Debug for Invocation {
    /// The subcommand only: arguments may hold addresses and messages.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Invocation").field("command", &self.command).field("args", &self.args.len()).finish()
    }
}

/// Variables of the user's block that never reach git: they point it at another repository,
/// change what paths mean, write traces (which hold headers) into its output, or are set here.
pub const SCRUBBED_VARIABLES: &[&str] = &[
    // Another repository, index or object store.
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_NAMESPACE",
    "GIT_CEILING_DIRECTORIES",
    "GIT_DISCOVERY_ACROSS_FILESYSTEM",
    "GIT_PREFIX",
    "GIT_INTERNAL_SUPER_PREFIX",
    "GIT_SHALLOW_FILE",
    "GIT_GRAFT_FILE",
    "GIT_REPLACE_REF_BASE",
    "GIT_NO_REPLACE_OBJECTS",
    "GIT_QUARANTINE_PATH",
    "GIT_ATTR_SOURCE",
    "GIT_CONFIG",
    // Programs that would ask, or stand between git and a host.
    "GIT_ASKPASS",
    "GIT_PROXY_COMMAND",
    // What paths, diffs and reflog lines look like.
    "GIT_LITERAL_PATHSPECS",
    "GIT_GLOB_PATHSPECS",
    "GIT_NOGLOB_PATHSPECS",
    "GIT_ICASE_PATHSPECS",
    "GIT_EXTERNAL_DIFF",
    "GIT_DIFF_OPTS",
    "GIT_REFLOG_ACTION",
    "GIT_MERGE_VERBOSITY",
    "GIT_NOTES_REF",
    // Set here.
    "GIT_OPTIONAL_LOCKS",
    "GIT_NO_LAZY_FETCH",
    "GIT_TERMINAL_PROMPT",
    "GIT_EDITOR",
    "GIT_SEQUENCE_EDITOR",
    "GIT_PAGER",
    "GIT_MERGE_AUTOEDIT",
    "GIT_ADVICE",
    "GIT_PROGRESS_DELAY",
    "LC_ALL",
    "LANGUAGE",
    // Verbose curl output holds headers.
    "GIT_CURL_VERBOSE",
];

/// The same for every name that starts with one of these.
pub const SCRUBBED_PREFIXES: &[&str] = &["GIT_TRACE", "GCM_TRACE"];

/// Set for every run.
const FIXED_ENV: &[(&str, &str)] = &[
    ("GIT_TERMINAL_PROMPT", "0"),
    ("GIT_EDITOR", ":"),
    ("GIT_SEQUENCE_EDITOR", ":"),
    ("GIT_PAGER", "cat"),
    ("GIT_MERGE_AUTOEDIT", "no"),
    ("GIT_ADVICE", "0"),
    ("GIT_PROGRESS_DELAY", "0"),
    ("LC_ALL", "C.UTF-8"),
    ("LANGUAGE", "en"),
];

/// Set for what nobody started to reach a remote (git before 2.44 does not know
/// `GIT_NO_LAZY_FETCH`, so no protocol is allowed either).
const LOCAL_ENV: &[(&str, &str)] = &[("GIT_NO_LAZY_FETCH", "1"), ("GIT_ALLOW_PROTOCOL", "none")];

/// Set for reads (no index refresh), and for writes: git looks at submodules on its own for some,
/// and would refresh their index, which runs a hook.
const NO_REFRESH: &[(&str, &str)] = &[("GIT_OPTIONAL_LOCKS", "0")];

/// Before the subcommand, for every run.
const FIXED_CONFIG: &[&str] = &[
    "core.fsmonitor=false",
    "core.quotePath=false",
    "color.ui=false",
    "i18n.logOutputEncoding=UTF-8",
    // Runs gpg for every commit it prints.
    "log.showSignature=false",
    "protocol.ext.allow=never",
];

/// No gc in the foreground of a commit; [`Kind::Upkeep`] does it afterwards.
const NO_GC: &[&str] = &["gc.auto=0", "maintenance.auto=false"];

const READ_CONFIG: &[&str] = &["diff.autoRefreshIndex=false"];

/// A write moves no submodule: it would run what the settings there name, which nobody looked at.
/// Submodules go along on a click of their own.
const WRITE_CONFIG: &[&str] = &["submodule.recurse=false"];

fn scrubbed(name: &str) -> bool {
    SCRUBBED_VARIABLES.iter().any(|s| s.eq_ignore_ascii_case(name))
        || SCRUBBED_PREFIXES.iter().any(|p| name.get(..p.len()).is_some_and(|n| n.eq_ignore_ascii_case(p)))
}

/// What finds out what git works in ([`Git::probe`]), and what has nothing to do with a
/// repository: it opens no file the settings name.
fn asks_only(command: &str) -> bool {
    matches!(command, "rev-parse" | "config" | "var" | "version" | "--version" | "--exec-path" | "check-ref-format")
}

/// The configuration pairs of the user's block (`GIT_CONFIG_COUNT`), then `more`.
fn push_pairs(env: &mut Vec<(String, String)>, more: &[(String, String)]) {
    if more.is_empty() {
        return;
    }
    let count = env
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("GIT_CONFIG_COUNT"))
        .and_then(|(_, v)| v.trim().parse::<usize>().ok())
        .unwrap_or(0);
    let mut pairs: Vec<(String, String)> = vec![("GIT_CONFIG_COUNT".into(), (count + more.len()).to_string())];
    for (i, (key, value)) in more.iter().enumerate() {
        pairs.push((format!("GIT_CONFIG_KEY_{}", count + i), key.clone()));
        pairs.push((format!("GIT_CONFIG_VALUE_{}", count + i), value.clone()));
    }
    let names: HashSet<&str> = pairs.iter().map(|(name, _)| name.as_str()).collect();
    env.retain(|(name, _)| !names.contains(name.to_ascii_uppercase().as_str()));
    env.extend(pairs);
}

/// The subcommand: the first argument that is neither an option nor the value of `-c` or `-C`.
fn subcommand<S: AsRef<OsStr>>(args: &[S]) -> String {
    let mut args = args.iter().map(|a| a.as_ref().to_string_lossy());
    while let Some(a) = args.next() {
        if a == "-c" || a == "-C" {
            args.next();
        } else if a == "--version" || a == "--exec-path" || !a.starts_with('-') {
            return a.into_owned();
        }
    }
    String::new()
}

fn set(env: &mut Vec<(String, String)>, name: &str, value: &str) {
    env.retain(|(k, _)| !k.eq_ignore_ascii_case(name));
    env.push((name.to_string(), value.to_string()));
}

impl Git {
    /// The user's block for a program that is not git: without what redirects or traces it.
    pub(crate) fn tool_env(&self) -> Vec<(String, String)> {
        self.base_env().iter().filter(|(k, _)| !scrubbed(k)).cloned().collect()
    }

    /// `git <args>` in `dir`, as `identity`. The only place that builds argv and environment.
    pub fn invocation<S: AsRef<OsStr>>(
        &self,
        dir: &Path,
        args: &[S],
        kind: Kind,
        identity: &ProcessIdentity,
    ) -> Invocation {
        let command = subcommand(args);

        let mut env: Vec<(String, String)> = self.base_env().iter().filter(|(k, _)| !scrubbed(k)).cloned().collect();
        env.retain(|(k, _)| !identity.unset.iter().any(|u| u.eq_ignore_ascii_case(k)));
        for (k, v) in &identity.env {
            set(&mut env, k, v);
        }
        for (k, v) in FIXED_ENV {
            set(&mut env, k, v);
        }
        let mut pairs = identity.config.clone();
        let mut refused = None;
        if matches!(kind, Kind::Read | Kind::Upkeep) {
            LOCAL_ENV.iter().for_each(|(k, v)| set(&mut env, k, v));
        }
        if matches!(kind, Kind::Read | Kind::Write) {
            NO_REFRESH.iter().for_each(|(k, v)| set(&mut env, k, v));
        }
        if kind == Kind::Read && !asks_only(&command) {
            match self.pins(dir) {
                Ok(pins) => pairs.extend(pins),
                Err(detail) => refused = Some(detail),
            }
        }
        if matches!(kind, Kind::Write | Kind::Net) && !asks_only(&command) {
            pairs.extend(self.path_pins(dir));
        }
        push_pairs(&mut env, &pairs);

        let mut out: Vec<OsString> = Vec::new();
        let mut config = |entry: &str| {
            out.push("-c".into());
            out.push(entry.into());
        };
        FIXED_CONFIG.iter().for_each(|c| config(c));
        if kind != Kind::Upkeep {
            NO_GC.iter().for_each(|c| config(c));
        }
        match kind {
            Kind::Read => READ_CONFIG.iter().for_each(|c| config(c)),
            Kind::Write => WRITE_CONFIG.iter().for_each(|c| config(c)),
            Kind::Net | Kind::Upkeep => {}
        }
        for value in self.safe_values(dir) {
            config(&format!("safe.directory={value}"));
        }
        // Without long paths, Git for Windows' file system cache (`core.fscache`, on in its own
        // settings) takes a tracked path over 260 characters for a deleted one: `status` shows it
        // deleted and `add -A` takes it out of the index. A read makes no file, so it sees every
        // path as it is; a write without the user's "Allow long paths" leaves the cache off, and
        // git says the path is too long ([`crate::FailureCode::LongPath`]).
        if self.long_paths(dir) || kind == Kind::Read {
            config("core.longpaths=true");
        } else {
            config("core.fscache=false");
        }
        out.extend(args.iter().map(|a| a.as_ref().to_os_string()));
        Invocation { exe: self.exe().to_path_buf(), args: out, env, cwd: dir.to_path_buf(), command, refused }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;
    use crate::run::FolderRules;
    use crate::testing::with_env;

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    fn get<'a>(inv: &'a Invocation, name: &str) -> Option<&'a str> {
        let mut found = inv.env.iter().filter(|(k, _)| k.eq_ignore_ascii_case(name));
        let first = found.next().map(|(_, v)| v.as_str());
        assert!(found.next().is_none(), "{name} twice");
        first
    }

    fn args(inv: &Invocation) -> Vec<String> {
        inv.args.iter().map(|a| a.to_string_lossy().into_owned()).collect()
    }

    #[test]
    fn the_environment_is_the_users_without_what_redirects_git() {
        let Some(git) = with_env(&[
            ("git_dir", "C:\\elsewhere"),
            ("GIT_TRACE_CURL", "1"),
            ("GCM_TRACE_SECRETS", "1"),
            ("GIT_LITERAL_PATHSPECS", "1"),
            ("LC_ALL", "de_DE.UTF-8"),
            ("GIT_EDITOR", "notepad"),
            ("GIT_ASKPASS", "ask.exe"),
            ("GIT_PROXY_COMMAND", "proxy.exe"),
            ("KEEP_ME", "yes"),
            ("GIT_SSH_COMMAND", "ssh -i key"),
        ]) else {
            return;
        };
        let inv = git.invocation(Path::new("C:\\x"), &["status"], Kind::Read, &ProcessIdentity::none());
        for gone in [
            "GIT_DIR",
            "GIT_TRACE_CURL",
            "GCM_TRACE_SECRETS",
            "GIT_LITERAL_PATHSPECS",
            "GIT_ASKPASS",
            "GIT_PROXY_COMMAND",
        ] {
            assert_eq!(get(&inv, gone), None, "{gone}");
        }
        for (name, value) in [
            ("LC_ALL", "C.UTF-8"),
            ("LANGUAGE", "en"),
            ("GIT_EDITOR", ":"),
            ("GIT_TERMINAL_PROMPT", "0"),
            ("GIT_OPTIONAL_LOCKS", "0"),
            ("GIT_NO_LAZY_FETCH", "1"),
            ("GIT_ALLOW_PROTOCOL", "none"),
            ("KEEP_ME", "yes"),
            // Git's own answer stays what it is (the identity decides for network runs).
            ("GIT_SSH_COMMAND", "ssh -i key"),
        ] {
            assert_eq!(get(&inv, name), Some(value), "{name}");
        }
        assert_eq!(inv.command, "status");
        assert!(args(&inv).ends_with(&["status".to_string()]));
        assert!(args(&inv).windows(2).any(|w| w == ["-c", "core.fsmonitor=false"]));
        assert!(args(&inv).windows(2).any(|w| w == ["-c", "diff.autoRefreshIndex=false"]));
        assert!(!format!("{inv:?}").contains("KEEP_ME"));
    }

    #[test]
    fn writes_may_lock_and_upkeep_may_gc() {
        let Some(git) = with_env(&[]) else { return };
        let dir = Path::new("C:\\x");
        let write = git.invocation(dir, &["commit", "-q"], Kind::Write, &ProcessIdentity::none());
        // Its own locks are none of the optional ones.
        assert_eq!(get(&write, "GIT_OPTIONAL_LOCKS"), Some("0"));
        assert_eq!(get(&write, "GIT_ALLOW_PROTOCOL"), None);
        assert!(args(&write).contains(&"submodule.recurse=false".to_string()));
        assert!(args(&write).contains(&"gc.auto=0".to_string()));
        assert!(!args(&write).contains(&"diff.autoRefreshIndex=false".to_string()));
        let upkeep = git.invocation(dir, &["maintenance", "run", "--auto"], Kind::Upkeep, &ProcessIdentity::none());
        assert!(!args(&upkeep).iter().any(|a| a.starts_with("gc.auto") || a.starts_with("maintenance.auto")));
        assert_eq!((get(&upkeep, "GIT_ALLOW_PROTOCOL"), get(&upkeep, "GIT_NO_LAZY_FETCH")), (Some("none"), Some("1")));
        assert_eq!(get(&upkeep, "GIT_OPTIONAL_LOCKS"), None);
        assert_eq!(upkeep.command, "maintenance");
        // The subcommand is named, not an option before it.
        let add = git.invocation(dir, &["--literal-pathspecs", "add"], Kind::Write, &ProcessIdentity::none());
        assert_eq!(add.command, "add");
        let commit = git.invocation(dir, &["-c", "a.b=c", "commit"], Kind::Write, &ProcessIdentity::none());
        assert_eq!(commit.command, "commit");
    }

    #[test]
    fn an_identity_takes_away_adds_and_appends_to_the_users_pairs() {
        let Some(git) = with_env(&[
            ("GIT_CONFIG_COUNT", "1"),
            ("GIT_CONFIG_KEY_0", "user.name"),
            ("GIT_CONFIG_VALUE_0", "From the block"),
            ("GIT_AUTHOR_EMAIL", "old@example.invalid"),
        ]) else {
            return;
        };
        let identity = ProcessIdentity {
            env: pairs(&[("GIT_AUTHOR_NAME", "Sam"), ("GIT_EDITOR", "evil")]),
            unset: vec!["git_author_email".into()],
            config: pairs(&[("credential.helper", ""), ("core.askPass", "")]),
            profile: None,
        };
        let inv = git.invocation(Path::new("C:\\x"), &["push"], Kind::Net, &identity);
        assert_eq!(get(&inv, "GIT_AUTHOR_NAME"), Some("Sam"));
        assert_eq!(get(&inv, "GIT_AUTHOR_EMAIL"), None);
        assert_eq!(get(&inv, "GIT_EDITOR"), Some(":"), "the fixed part cannot be replaced");
        assert_eq!(get(&inv, "GIT_CONFIG_COUNT"), Some("3"));
        assert_eq!(get(&inv, "GIT_CONFIG_KEY_0"), Some("user.name"));
        assert_eq!(get(&inv, "GIT_CONFIG_KEY_1"), Some("credential.helper"));
        assert_eq!(get(&inv, "GIT_CONFIG_VALUE_1"), Some(""));
        assert_eq!(get(&inv, "GIT_CONFIG_KEY_2"), Some("core.askPass"));
    }

    #[test]
    fn no_variable_is_there_twice_whatever_the_block_holds() {
        // Pairs past the user's count are stray; a process refuses a name given twice.
        let Some(git) = with_env(&[
            ("GIT_CONFIG_COUNT", "1"),
            ("GIT_CONFIG_KEY_0", "user.name"),
            ("GIT_CONFIG_VALUE_0", "From the block"),
            ("Git_Config_Key_1", "core.editor"),
            ("GIT_CONFIG_VALUE_1", "stray"),
            ("lc_all", "xx"),
        ]) else {
            return;
        };
        let identity = ProcessIdentity { config: pairs(&[("core.askPass", "x")]), ..ProcessIdentity::none() };
        let inv = git.invocation(Path::new("C:\\x"), &["push"], Kind::Net, &identity);
        let mut names: Vec<String> = inv.env.iter().map(|(k, _)| k.to_ascii_uppercase()).collect();
        let all = names.len();
        names.sort();
        names.dedup();
        assert_eq!(names.len(), all);
        assert_eq!(get(&inv, "GIT_CONFIG_KEY_1"), Some("core.askPass"));
        assert_eq!(get(&inv, "GIT_CONFIG_VALUE_1"), Some("x"));
        assert_eq!(get(&inv, "LC_ALL"), Some("C.UTF-8"));
        // The block itself is asked by any spelling, and an empty value is none.
        assert_eq!(git.variable("git_config_value_1"), Some("stray"));
        assert_eq!(git.variable("NO_SUCH_NAME"), None);
        assert!(git.home().is_some());
    }

    #[test]
    fn a_trusted_foreign_folder_is_passed_for_itself_and_its_neighbourhood_only() {
        let Some(git) = with_env(&[]) else { return };
        git.set_folder_rules(FolderRules {
            safe: vec![
                (PathBuf::from(r"C:\src\atlas"), "C:/src/atlas".into()),
                (PathBuf::from(r"C:\src\atlas\vendor\lib"), "C:/src/atlas/vendor/lib".into()),
                (PathBuf::from(r"D:\other"), "D:/other".into()),
            ],
            ..FolderRules::default()
        });
        let safe = |dir: &str| -> Vec<String> {
            args(&git.invocation(Path::new(dir), &["status"], Kind::Read, &ProcessIdentity::none()))
                .into_iter()
                .filter_map(|a| a.strip_prefix("safe.directory=").map(str::to_string))
                .collect()
        };
        assert_eq!(safe(r"C:\src\atlas"), ["C:/src/atlas", "C:/src/atlas/vendor/lib"]);
        assert_eq!(safe(r"C:\src\atlas\src"), ["C:/src/atlas"]);
        assert_eq!(safe(r"D:\other"), ["D:/other"]);
        assert!(safe(r"C:\src\web").is_empty());
    }
}
