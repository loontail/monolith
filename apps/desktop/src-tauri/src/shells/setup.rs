//! A shell that runs one command first and then stays open for the user: a new worktree's setup
//! (docs/design/redesign/git-profiles.md 6.16, ADR 0013 as amended). The command is the start's
//! argument, never bytes typed into the shell, so the input rule holds: nothing is written to the
//! shell, and it does not wait for the command to finish before the user may type.
//!
//! The shell is the user's default one, unless its language fails what a setup's line is tested
//! with (quotes, `&&`, a folder with spaces): Windows PowerShell 5.1 has no `&&` and gives way to
//! the first other shell of the default order (PowerShell 7, else Command Prompt).
//!
//! Each shell reads its command line its own way:
//! - PowerShell 7: `-NoLogo -NoExit -EncodedCommand`, the command as UTF-16LE in base64, so no
//!   quote of the command meets PowerShell's own parsing of its arguments.
//! - Command Prompt: `/d /s /k "<command>"` as it is (a raw tail): with `/s` cmd drops the first
//!   and the last quote and runs the rest as typed, quotes and `&&` included.
//! - Git Bash: a login shell that evaluates the command (`$1`), then becomes the interactive shell
//!   the panel starts otherwise. Every argument is quoted, so the MSYS runtime globs none of them.
//! - WSL: `--exec sh -lc` (its own options unquoted, as wsl.exe reads them) the same way, then the
//!   user's login shell.

use base64::Engine as _;

use super::detect::{ShellKind, ShellProgram};

/// The longest command a setup runs, in characters.
pub const MAX_COMMAND: usize = 500;

/// How a shell is started for a setup: its arguments, then what follows them as it is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SetupLine {
    pub args: Vec<String>,
    pub raw_tail: Option<String>,
}

/// Why a command cannot be a setup command: none, too long, or with a control character (a line
/// break would end it early in every shell).
pub fn command_problem(command: &str) -> Option<&'static str> {
    if command.trim().is_empty() {
        Some("the command is empty")
    } else if command.chars().count() > MAX_COMMAND {
        Some("the command is longer than 500 characters")
    } else if command.chars().any(char::is_control) {
        Some("the command has a line break or another control character")
    } else {
        None
    }
}

/// The argument as `CommandLineToArgvW` and the MSVC and MSYS runtimes read it back, always in
/// quotes.
fn quoted(arg: &str) -> String {
    let mut out = String::from("\"");
    let mut backslashes = 0;
    for ch in arg.chars() {
        match ch {
            '\\' => backslashes += 1,
            '"' => {
                out.push_str(&"\\".repeat(backslashes * 2 + 1));
                out.push('"');
                backslashes = 0;
            }
            _ => {
                out.push_str(&"\\".repeat(backslashes));
                backslashes = 0;
                out.push(ch);
            }
        }
    }
    out.push_str(&"\\".repeat(backslashes * 2));
    out.push('"');
    out
}

fn all_quoted(args: &[&str]) -> String {
    args.iter().map(|a| quoted(a)).collect::<Vec<_>>().join(" ")
}

/// The shells a setup's line runs in as written. Windows PowerShell 5.1 rejects `&&` ("not a valid
/// statement separator in this version"), so a line that works in every other shell fails there.
pub fn runs_setups(kind: ShellKind) -> bool {
    kind != ShellKind::WindowsPowerShell
}

/// The shell a setup starts in: the user's (`preferred`, else the default) where it runs a setup's
/// line as written, else the first of the default order that does.
pub fn setup_kind(found: &[ShellProgram], preferred: Option<ShellKind>) -> Option<ShellKind> {
    let has = |k: ShellKind| runs_setups(k) && found.iter().any(|s| s.kind == k);
    super::default_kind(found, preferred)
        .filter(|k| has(*k))
        .or_else(|| ShellKind::DEFAULT_ORDER.into_iter().find(|k| has(*k)))
}

/// The script a POSIX shell runs: the command, then the interactive shell.
const POSIX_GIT_BASH: &str = r#"eval "$1"; exec bash --login -i"#;
const POSIX_WSL: &str = r#"eval "$1"; exec "${SHELL:-sh}" -l"#;

/// How `kind` starts with `command` (checked by [`command_problem`] first; `kind` is one that
/// [`runs_setups`]).
pub fn setup_line(kind: ShellKind, command: &str) -> SetupLine {
    match kind {
        ShellKind::Pwsh | ShellKind::WindowsPowerShell => {
            let utf16: Vec<u8> = command.encode_utf16().flat_map(u16::to_le_bytes).collect();
            let encoded = base64::engine::general_purpose::STANDARD.encode(utf16);
            SetupLine {
                args: vec!["-NoLogo".into(), "-NoExit".into(), "-EncodedCommand".into(), encoded],
                raw_tail: None,
            }
        }
        ShellKind::Cmd => SetupLine { args: vec!["/d".into()], raw_tail: Some(format!("/s /k \"{command}\"")) },
        ShellKind::GitBash => SetupLine {
            args: Vec::new(),
            raw_tail: Some(all_quoted(&["--login", "-c", POSIX_GIT_BASH, "bash", command])),
        },
        // wsl.exe takes its own options only unquoted.
        ShellKind::Wsl => SetupLine {
            args: vec!["--exec".into(), "sh".into(), "-lc".into()],
            raw_tail: Some(all_quoted(&[POSIX_WSL, "sh", command])),
        },
    }
}

/// `WSLENV` with `names` added: WSL takes a variable from Windows only when it is listed there
/// (`/u`: from Windows into WSL). The user's own entries stay first.
pub fn wslenv_with<'a>(base: &[(String, String)], names: impl Iterator<Item = &'a str>) -> (String, String) {
    let own = base.iter().find(|(k, _)| k.eq_ignore_ascii_case("WSLENV")).map(|(_, v)| v.as_str()).unwrap_or("");
    let mut list: Vec<String> = own.split(':').filter(|e| !e.is_empty()).map(str::to_string).collect();
    for name in names {
        let listed = list.iter().any(|e| e.split('/').next().is_some_and(|n| n.eq_ignore_ascii_case(name)));
        if !listed {
            list.push(format!("{name}/u"));
        }
    }
    ("WSLENV".to_string(), list.join(":"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_is_one_line_of_at_most_500_characters() {
        assert_eq!(command_problem("pnpm install"), None);
        assert_eq!(command_problem(&"x".repeat(500)), None);
        assert!(command_problem(&"x".repeat(501)).is_some());
        assert!(command_problem("   ").is_some());
        assert!(command_problem("pnpm i\r\necho hi").is_some());
        assert!(command_problem("a\tb").is_some());
        assert!(command_problem("a\u{1b}[31m").is_some());
        // Quotes, && and the other characters of a shell's own syntax are the user's.
        assert_eq!(command_problem(r#"echo "a b" && cd "C:\My Projects" | more; $x = 1"#), None);
    }

    #[test]
    fn powershell_gets_the_command_encoded() {
        let line = setup_line(ShellKind::Pwsh, "echo 'hi'");
        assert_eq!(line.args[..3], ["-NoLogo", "-NoExit", "-EncodedCommand"]);
        let bytes = base64::engine::general_purpose::STANDARD.decode(&line.args[3]).unwrap();
        let units: Vec<u16> = bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        assert_eq!(String::from_utf16(&units).unwrap(), "echo 'hi'");
        assert_eq!(line.raw_tail, None);
    }

    #[test]
    fn windows_powershell_gives_way_to_a_shell_that_has_and_and() {
        let program = |kind| ShellProgram {
            kind,
            program: std::path::PathBuf::from(format!(r"C:\shells\{kind:?}.exe")),
            args: Vec::new(),
            raw_tail: None,
        };
        let found = |kinds: &[ShellKind]| kinds.iter().copied().map(program).collect::<Vec<_>>();
        let stock = found(&[ShellKind::WindowsPowerShell, ShellKind::Cmd, ShellKind::GitBash]);
        // A stock Windows: Windows PowerShell is the default and the user's choice, cmd runs it.
        assert_eq!(setup_kind(&stock, None), Some(ShellKind::Cmd));
        assert_eq!(setup_kind(&stock, Some(ShellKind::WindowsPowerShell)), Some(ShellKind::Cmd));
        // Another choice of the user's stays.
        assert_eq!(setup_kind(&stock, Some(ShellKind::GitBash)), Some(ShellKind::GitBash));
        assert_eq!(setup_kind(&stock, Some(ShellKind::Cmd)), Some(ShellKind::Cmd));
        // With PowerShell 7 there, it runs a setup in Windows PowerShell's place.
        let seven = found(&[ShellKind::Pwsh, ShellKind::WindowsPowerShell, ShellKind::Cmd, ShellKind::Wsl]);
        assert_eq!(setup_kind(&seven, Some(ShellKind::WindowsPowerShell)), Some(ShellKind::Pwsh));
        assert_eq!(setup_kind(&seven, None), Some(ShellKind::Pwsh));
        assert_eq!(setup_kind(&seven, Some(ShellKind::Wsl)), Some(ShellKind::Wsl));
        // A choice that is not installed is the default's.
        assert_eq!(setup_kind(&stock, Some(ShellKind::Pwsh)), Some(ShellKind::Cmd));
        assert_eq!(setup_kind(&found(&[ShellKind::WindowsPowerShell]), None), None);
        assert!(ShellKind::ALL.into_iter().filter(|k| !runs_setups(*k)).eq([ShellKind::WindowsPowerShell]));
    }

    #[test]
    fn cmd_reads_the_rest_of_its_line_as_typed() {
        let line = setup_line(ShellKind::Cmd, r#"echo "a b" && dir"#);
        assert_eq!(line.args, ["/d"]);
        assert_eq!(line.raw_tail.as_deref(), Some(r#"/s /k "echo "a b" && dir""#));
    }

    #[test]
    fn posix_shells_get_every_argument_quoted() {
        let line = setup_line(ShellKind::GitBash, r#"echo "a b" *.txt"#);
        assert!(line.args.is_empty());
        assert_eq!(
            line.raw_tail.as_deref(),
            Some(r#""--login" "-c" "eval \"$1\"; exec bash --login -i" "bash" "echo \"a b\" *.txt""#)
        );
        let line = setup_line(ShellKind::Wsl, r"cd 'C:\x\' && ls");
        assert_eq!(line.args, ["--exec", "sh", "-lc"]);
        assert_eq!(
            line.raw_tail.as_deref(),
            Some(r#""eval \"$1\"; exec \"${SHELL:-sh}\" -l" "sh" "cd 'C:\x\' && ls""#)
        );
        assert_eq!(
            wslenv_with(&[("WslEnv".into(), "USERPROFILE/p:PORT".into())], ["PORT", "MONOLITH_PORT_RANGE"].into_iter()),
            ("WSLENV".to_string(), "USERPROFILE/p:PORT:MONOLITH_PORT_RANGE/u".to_string())
        );
        assert_eq!(wslenv_with(&[], ["PORT"].into_iter()).1, "PORT/u");
        assert_eq!(quoted(r"C:\dir\"), r#""C:\dir\\""#);
        assert_eq!(quoted(r#"a\"b"#), r#""a\\\"b""#);
    }
}
