//! A shell that runs one command first and then stays open for the user: a new worktree's setup.
//! The command is the start's
//! argument, never bytes typed into the shell, so the input rule holds: nothing is written to the
//! shell, and it does not wait for the command to finish before the user may type.
//!
//! On Windows the shell is the user's default one, unless its language fails what a setup's line is
//! tested with (quotes, `&&`, a folder with spaces): Windows PowerShell 5.1 has no `&&` and gives
//! way to the first other shell of the default order (PowerShell 7, else Command Prompt).
//!
//! Each Windows shell reads its command line its own way:
//! - PowerShell 7: `-NoLogo -NoExit -EncodedCommand`, the command as UTF-16LE in base64, so no
//!   quote of the command meets PowerShell's own parsing of its arguments.
//! - Command Prompt: `/d /s /k "<command>"` as it is (a raw tail): with `/s` cmd drops the first
//!   and the last quote and runs the rest as typed, quotes and `&&` included.
//! - Git Bash: a login shell that evaluates the command (`$1`), then becomes the interactive shell
//!   the panel starts otherwise. Every argument is quoted, so the MSYS runtime globs none of them.
//! - WSL: `--exec sh -lc` (its own options unquoted, as wsl.exe reads them) the same way, then the
//!   user's login shell.
//!
//! On macOS a POSIX shell runs the line: the user's own when it is zsh or bash, else zsh (bash
//! where there is none). It starts as a login shell (`-l -c`, so the user's profile sets `PATH`),
//! evaluates the command (`$1`: a plain argument, as Unix has no command line to quote and no raw
//! tail), then becomes the user's shell as the panel starts it (`exec`, every word of it in single
//! quotes). A fish or PowerShell user gets fish or PowerShell once the command ran.

#[cfg(any(test, windows))]
use base64::Engine as _;

use super::detect::{ShellKind, ShellProgram};

/// The longest command a setup runs, in characters.
pub const MAX_COMMAND: usize = 500;

/// How a Windows shell is started for a setup: its arguments, then what follows them as it is.
#[cfg(any(test, windows))]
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

/// How a setup starts among the `found` shells for a user who prefers `preferred`: the program, its
/// arguments and the kind the panel names it by (`command` checked by [`command_problem`] first).
/// `None`: no shell here runs a setup.
pub fn setup_program(found: &[ShellProgram], preferred: Option<ShellKind>, command: &str) -> Option<ShellProgram> {
    #[cfg(windows)]
    let program = windows_setup(found, preferred, command);
    #[cfg(unix)]
    let program = posix_setup(found, preferred, command);
    program
}

/// A Windows setup: the shell of [`setup_kind`] with its own [`setup_line`].
#[cfg(any(test, windows))]
fn windows_setup(found: &[ShellProgram], preferred: Option<ShellKind>, command: &str) -> Option<ShellProgram> {
    let kind = setup_kind(found, preferred)?;
    let shell = found.iter().find(|s| s.kind == kind)?;
    let line = setup_line(kind, command)?;
    Some(ShellProgram { args: line.args, raw_tail: line.raw_tail, ..shell.clone() })
}

/// A setup on macOS: a POSIX shell evaluates the command, then becomes the user's shell (module
/// docs).
#[cfg(any(test, unix))]
fn posix_setup(found: &[ShellProgram], preferred: Option<ShellKind>, command: &str) -> Option<ShellProgram> {
    let user = super::default_kind(found, preferred).and_then(|kind| found.iter().find(|s| s.kind == kind))?;
    let posix =
        || ShellKind::UNIX.into_iter().filter(|k| k.is_posix()).find_map(|k| found.iter().find(|s| s.kind == k));
    let runner = Some(user).filter(|s| s.kind.is_posix()).or_else(posix)?;
    let name = runner.kind.unix_name()?;
    let then: Vec<String> = std::iter::once(user.program.to_str()?)
        .chain(user.args.iter().map(String::as_str))
        .map(single_quoted)
        .collect();
    let script = format!(r#"eval "$1"; exec {}"#, then.join(" "));
    Some(ShellProgram {
        kind: user.kind,
        program: runner.program.clone(),
        args: vec!["-l".into(), "-c".into(), script, name.into(), command.into()],
        raw_tail: None,
        login: user.login,
    })
}

/// A word in POSIX single quotes: nothing in it is expanded; a `'` ends the quotes, comes escaped
/// and opens them again.
#[cfg(any(test, unix))]
fn single_quoted(word: &str) -> String {
    format!("'{}'", word.replace('\'', r"'\''"))
}

/// The argument as `CommandLineToArgvW` and the MSVC and MSYS runtimes read it back, always in
/// quotes.
#[cfg(any(test, windows))]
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

#[cfg(any(test, windows))]
fn all_quoted(args: &[&str]) -> String {
    args.iter().map(|a| quoted(a)).collect::<Vec<_>>().join(" ")
}

/// The Windows shells a setup's line runs in as written. Windows PowerShell 5.1 rejects `&&` ("not
/// a valid statement separator in this version"), so a line that works in every other shell fails
/// there.
#[cfg(any(test, windows))]
pub fn runs_setups(kind: ShellKind) -> bool {
    ShellKind::WINDOWS.contains(&kind) && kind != ShellKind::WindowsPowerShell
}

/// The shell a Windows setup starts in: the user's (`preferred`, else the default) where it runs a
/// setup's line as written, else the first of the default order that does.
#[cfg(any(test, windows))]
pub fn setup_kind(found: &[ShellProgram], preferred: Option<ShellKind>) -> Option<ShellKind> {
    let has = |k: ShellKind| runs_setups(k) && found.iter().any(|s| s.kind == k);
    super::default_kind(found, preferred)
        .filter(|k| has(*k))
        .or_else(|| ShellKind::DEFAULT_ORDER.into_iter().find(|k| has(*k)))
}

/// The script a POSIX shell runs: the command, then the interactive shell.
#[cfg(any(test, windows))]
const POSIX_GIT_BASH: &str = r#"eval "$1"; exec bash --login -i"#;
#[cfg(any(test, windows))]
const POSIX_WSL: &str = r#"eval "$1"; exec "${SHELL:-sh}" -l"#;

/// How a Windows `kind` starts with `command` (checked by [`command_problem`] first; `kind` is one
/// that [`runs_setups`]). `None` for the shells of macOS.
#[cfg(any(test, windows))]
pub fn setup_line(kind: ShellKind, command: &str) -> Option<SetupLine> {
    Some(match kind {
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
        ShellKind::Zsh | ShellKind::Bash | ShellKind::Fish => return None,
    })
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
        let line = setup_line(ShellKind::Pwsh, "echo 'hi'").unwrap();
        assert_eq!(line.args[..3], ["-NoLogo", "-NoExit", "-EncodedCommand"]);
        let bytes = base64::engine::general_purpose::STANDARD.decode(&line.args[3]).unwrap();
        let units: Vec<u16> = bytes.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect();
        assert_eq!(String::from_utf16(&units).unwrap(), "echo 'hi'");
        assert_eq!(line.raw_tail, None);
    }

    fn windows_program(kind: ShellKind) -> ShellProgram {
        ShellProgram {
            kind,
            program: std::path::PathBuf::from(format!(r"C:\shells\{kind:?}.exe")),
            args: Vec::new(),
            raw_tail: None,
            login: false,
        }
    }

    #[test]
    fn windows_powershell_gives_way_to_a_shell_that_has_and_and() {
        let found = |kinds: &[ShellKind]| kinds.iter().copied().map(windows_program).collect::<Vec<_>>();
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
        assert!(ShellKind::WINDOWS.into_iter().filter(|k| !runs_setups(*k)).eq([ShellKind::WindowsPowerShell]));
        // The program of a setup is the shell's own, with its line.
        let program = windows_setup(&stock, None, "pnpm install").unwrap();
        assert_eq!((program.kind, program.program.clone()), (ShellKind::Cmd, windows_program(ShellKind::Cmd).program));
        assert_eq!(program.raw_tail.as_deref(), Some(r#"/s /k "pnpm install""#));
        // The shells of a Mac never run a Windows setup.
        assert!(ShellKind::UNIX.iter().all(|k| *k == ShellKind::Pwsh || setup_line(*k, "x").is_none()));
        assert_eq!(windows_setup(&found(&[ShellKind::WindowsPowerShell]), None, "x"), None);
    }

    #[test]
    fn cmd_reads_the_rest_of_its_line_as_typed() {
        let line = setup_line(ShellKind::Cmd, r#"echo "a b" && dir"#).unwrap();
        assert_eq!(line.args, ["/d"]);
        assert_eq!(line.raw_tail.as_deref(), Some(r#"/s /k "echo "a b" && dir""#));
    }

    #[test]
    fn posix_shells_get_every_argument_quoted() {
        let line = setup_line(ShellKind::GitBash, r#"echo "a b" *.txt"#).unwrap();
        assert!(line.args.is_empty());
        assert_eq!(
            line.raw_tail.as_deref(),
            Some(r#""--login" "-c" "eval \"$1\"; exec bash --login -i" "bash" "echo \"a b\" *.txt""#)
        );
        let line = setup_line(ShellKind::Wsl, r"cd 'C:\x\' && ls").unwrap();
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

    // ---- macOS ----

    fn mac_program(kind: ShellKind, program: &str, login: bool) -> ShellProgram {
        ShellProgram { kind, program: program.into(), args: kind.unix_args(), raw_tail: None, login }
    }

    /// A Mac with zsh (the login shell), Homebrew's bash and fish, and PowerShell.
    fn mac() -> Vec<ShellProgram> {
        vec![
            mac_program(ShellKind::Zsh, "/bin/zsh", true),
            mac_program(ShellKind::Bash, "/opt/homebrew/bin/bash", false),
            mac_program(ShellKind::Fish, "/opt/homebrew/bin/fish", false),
            mac_program(ShellKind::Pwsh, "/usr/local/microsoft/powershell/7/pwsh", false),
        ]
    }

    #[test]
    fn a_posix_shell_runs_a_mac_setup_then_the_users_shell_takes_over() {
        let command = r#"mkdir "made dir" && cd "made dir" && echo "$PORT 'q'" > "out file.txt""#;
        // The login shell runs it and stays.
        let setup = posix_setup(&mac(), None, command).unwrap();
        assert_eq!((setup.kind, setup.program.to_str().unwrap()), (ShellKind::Zsh, "/bin/zsh"));
        assert_eq!(setup.args, ["-l", "-c", r#"eval "$1"; exec '/bin/zsh' '-l'"#, "zsh", command]);
        assert_eq!(setup.raw_tail, None, "no command line to write on Unix");
        assert!(setup.login);
        // A bash user's bash runs it.
        let setup = posix_setup(&mac(), Some(ShellKind::Bash), command).unwrap();
        assert_eq!(setup.program.to_str().unwrap(), "/opt/homebrew/bin/bash");
        assert_eq!(setup.args[2..4], [r#"eval "$1"; exec '/opt/homebrew/bin/bash' '-l'"#, "bash"]);
        // fish and PowerShell do not run a POSIX line: zsh runs it, then the user's shell starts.
        let setup = posix_setup(&mac(), Some(ShellKind::Fish), command).unwrap();
        assert_eq!((setup.kind, setup.program.to_str().unwrap()), (ShellKind::Fish, "/bin/zsh"));
        assert_eq!(setup.args[2], r#"eval "$1"; exec '/opt/homebrew/bin/fish' '-l'"#);
        assert!(!setup.login);
        let setup = posix_setup(&mac(), Some(ShellKind::Pwsh), command).unwrap();
        assert_eq!(setup.kind, ShellKind::Pwsh);
        assert_eq!(setup.args[2], r#"eval "$1"; exec '/usr/local/microsoft/powershell/7/pwsh' '-Login' '-NoLogo'"#);
        // Without zsh, bash runs it.
        let no_zsh: Vec<ShellProgram> = mac().into_iter().filter(|s| s.kind != ShellKind::Zsh).collect();
        let setup = posix_setup(&no_zsh, Some(ShellKind::Fish), command).unwrap();
        assert_eq!((setup.program.to_str().unwrap(), setup.args[3].as_str()), ("/opt/homebrew/bin/bash", "bash"));
        // A choice saved on Windows is not here: the login shell's setup.
        assert_eq!(posix_setup(&mac(), Some(ShellKind::Cmd), command).unwrap().kind, ShellKind::Zsh);
        // Only fish: no POSIX shell to run the line.
        let fish_only = vec![mac_program(ShellKind::Fish, "/opt/homebrew/bin/fish", true)];
        assert_eq!(posix_setup(&fish_only, None, command), None);
        assert_eq!(posix_setup(&[], None, command), None);
    }

    /// A Mac setup's line as this computer's zsh and bash run it: quotes, `&&`, a folder with spaces
    /// and the worktree's port, then the user's shell (here without a terminal: it reads its empty
    /// input and ends). A temporary home, so no profile of the user's runs.
    #[cfg(unix)]
    #[test]
    fn a_posix_setup_runs_its_line_as_written() {
        let command = r#"mkdir "made dir" && cd "made dir" && echo "$PORT 'q'" > "out file.txt""#;
        // The user's own zsh and bash; and a fish user's, whose shell /bin/sh stands in for here.
        let users = [
            vec![mac_program(ShellKind::Zsh, "/bin/zsh", true)],
            vec![mac_program(ShellKind::Bash, "/bin/bash", true)],
            vec![mac_program(ShellKind::Zsh, "/bin/zsh", false), mac_program(ShellKind::Fish, "/bin/sh", true)],
        ];
        for found in users {
            if !found.iter().all(|s| s.program.is_file()) {
                continue;
            }
            let home = tempfile::tempdir().unwrap();
            let dir = home.path().join("it's a folder");
            std::fs::create_dir_all(&dir).unwrap();
            let setup = posix_setup(&found, None, command).unwrap();
            let home = home.path().to_str().unwrap();
            let out = std::process::Command::new(&setup.program)
                .args(&setup.args)
                .current_dir(&dir)
                .env_clear()
                .envs([("HOME", home), ("ZDOTDIR", home), ("PATH", "/usr/bin:/bin"), ("PORT", "4127")])
                .stdin(std::process::Stdio::null())
                .output()
                .unwrap();
            let said = String::from_utf8_lossy(&out.stderr);
            assert!(out.status.success(), "{:?}: {said}", setup.kind);
            let text = std::fs::read_to_string(dir.join("made dir").join("out file.txt")).unwrap();
            assert_eq!(text.trim(), "4127 'q'", "{:?}", setup.kind);
        }
    }

    #[test]
    fn a_path_with_quotes_and_spaces_stays_one_word() {
        assert_eq!(single_quoted("/bin/zsh"), "'/bin/zsh'");
        assert_eq!(single_quoted("/Users/u/my tools/fish"), "'/Users/u/my tools/fish'");
        assert_eq!(single_quoted("/Users/o'neil/$HOME/`x`/fish"), r"'/Users/o'\''neil/$HOME/`x`/fish'");
        let odd = vec![mac_program(ShellKind::Zsh, "/Users/o'neil/bin/zsh", true)];
        let setup = posix_setup(&odd, None, "true").unwrap();
        assert_eq!(setup.args[2], r#"eval "$1"; exec '/Users/o'\''neil/bin/zsh' '-l'"#);
    }
}
