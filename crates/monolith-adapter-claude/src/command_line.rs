//! What of a command line may be shown: the program's own name, the script it runs, how many
//! arguments it has, and of its arguments only those that cannot hold a secret. The command line
//! is an MCP server's ([`crate::stream::extensions`]) or a hook's ([`crate::context_files`]).
//!
//! An argument is safe when it is a plain flag, a number of at most five digits, or what an
//! interpreter runs (a script's name, a package, a module). It is never safe when it holds `=`,
//! looks like a credential, or stands after a flag that asks for one. In doubt it is not safe.

use monolith_core::mcp_library::{secret_name, secret_shape};

use crate::stream::{clean_text, truncate};

/// Characters kept of a program's or a script's name.
const MAX_NAME: usize = 100;
/// The longest script name or package that counts as one.
const MAX_SCRIPT: usize = 80;
/// Tokens looked at in a hook's command.
const MAX_TOKENS: usize = 200;

/// What an interpreter takes before the thing it runs.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Interpreter {
    /// `node server.js`, `python -m module`.
    Script,
    /// `npx -y package@1`.
    Package,
    /// `powershell -NoProfile -File x.ps1`.
    PowerShell,
    /// `cmd /c program`.
    Cmd,
}

fn interpreter(program: &str) -> Option<Interpreter> {
    match stem(program).as_str() {
        "node" | "python" | "python3" | "py" | "bun" | "deno" | "sh" | "bash" => Some(Interpreter::Script),
        "npx" | "uvx" | "bunx" => Some(Interpreter::Package),
        "powershell" | "pwsh" => Some(Interpreter::PowerShell),
        "cmd" => Some(Interpreter::Cmd),
        _ => None,
    }
}

/// The last part of a path (`C:\tools\node.exe` → `node.exe`), cleaned.
pub fn basename(path: &str) -> String {
    let base = path.rsplit(['\\', '/']).next().unwrap_or(path);
    clean_text(truncate(base, MAX_NAME).0)
}

/// A program's name without its folder and extension, in lower case.
fn stem(program: &str) -> String {
    let base = basename(program).to_ascii_lowercase();
    let cut = [".exe", ".cmd", ".bat"].iter().find_map(|ext| base.strip_suffix(ext));
    cut.unwrap_or(&base).to_string()
}

/// `--name` or `-n`: letters, digits and dashes.
fn is_flag(arg: &str, interpreter: Option<Interpreter>) -> bool {
    let name = |rest: &str, max: usize| {
        rest.len() <= max
            && rest.starts_with(|c: char| c.is_ascii_alphabetic())
            && rest.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    };
    if interpreter == Some(Interpreter::Cmd) {
        return arg.strip_prefix('/').is_some_and(|rest| name(rest, 1));
    }
    match arg.strip_prefix("--") {
        Some(rest) => name(rest, 41),
        // `-pSECRET` is a flag with its value; PowerShell's flags are words with one dash.
        None => arg.strip_prefix('-').is_some_and(|rest| {
            let words = interpreter == Some(Interpreter::PowerShell);
            name(rest, if words { 41 } else { 1 })
        }),
    }
}

/// The value of this flag may be a secret.
fn asks_for_a_secret(flag: &str) -> bool {
    let name = flag.trim_start_matches(['-', '/']);
    secret_name(name) || ["p", "pw", "pin", "otp", "code", "u", "user"].contains(&name.to_ascii_lowercase().as_str())
}

/// PowerShell's own flags that take a value, and the values they take.
fn takes_a_word(flag: &str, interpreter: Option<Interpreter>) -> bool {
    let flag = flag.trim_start_matches('-').to_ascii_lowercase();
    interpreter == Some(Interpreter::PowerShell)
        && ["executionpolicy", "ep", "ex", "windowstyle", "w", "inputformat", "outputformat", "version"]
            .contains(&flag.as_str())
}

const WORDS: &[&str] = &[
    "bypass",
    "remotesigned",
    "unrestricted",
    "allsigned",
    "restricted",
    "default",
    "hidden",
    "normal",
    "minimized",
    "maximized",
    "text",
    "xml",
];

const SCRIPTS: &[&str] = &[
    "js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "py", "pyw", "pyz", "rb", "pl", "ps1", "sh", "bash", "bat",
    "cmd", "exe",
];

fn is_word(name: &str, extra: &[char]) -> bool {
    !name.is_empty()
        && name.len() <= MAX_SCRIPT
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.') || extra.contains(&c))
        && !secret_shape(name)
}

/// A script's own name, when the argument names one.
fn script_name(arg: &str) -> Option<String> {
    let base = basename(arg);
    let extension = base.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase())?;
    (SCRIPTS.contains(&extension.as_str()) && is_word(&base, &['+', '@', ' '])).then_some(base)
}

/// `name`, `@scope/name`, with or without `@version`.
fn package(arg: &str) -> Option<&str> {
    let spec = arg.strip_prefix('@').unwrap_or(arg);
    let start = |part: &str| part.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit());
    let (path, version) = spec.split_once('@').unwrap_or((spec, ""));
    let parts: Vec<&str> = path.split('/').collect();
    let named = parts.len() <= 2 && parts.iter().all(|p| start(p) && is_word(p, &[]));
    let versioned = version.is_empty() || is_word(version, &['^', '~']);
    (arg.len() <= MAX_SCRIPT && named && versioned).then_some(arg)
}

/// What an interpreter runs, when `arg` names it.
fn run_by(arg: &str, interpreter: Interpreter, module: bool) -> Option<String> {
    match interpreter {
        Interpreter::Package => package(arg).map(str::to_string).or_else(|| script_name(arg)),
        Interpreter::Script if module => is_word(arg, &[]).then(|| arg.to_string()),
        Interpreter::Script | Interpreter::PowerShell => script_name(arg),
        Interpreter::Cmd => {
            let base = basename(arg);
            is_word(&base, &[]).then_some(base)
        }
    }
}

/// A command line's program, what it runs, and which of its arguments are safe.
#[derive(Debug, PartialEq, Eq)]
pub struct Shown {
    pub program: String,
    /// What the interpreter runs.
    pub script: Option<String>,
    /// Where it stands among the arguments.
    script_at: Option<usize>,
    pub safe: Vec<bool>,
}

impl Shown {
    /// The arguments besides the script.
    pub fn others(&self) -> usize {
        self.safe.len() - usize::from(self.script.is_some())
    }

    /// Every argument is safe.
    pub fn all_safe(&self) -> bool {
        self.safe.iter().all(|safe| *safe)
    }
}

/// Reads a command line.
pub fn read(program: &str, args: &[&str]) -> Shown {
    let mut interp = interpreter(program);
    let mut shown = Shown { program: basename(program), script: None, script_at: None, safe: Vec::new() };
    // What an interpreter runs is still to come.
    let mut wanted = interp;
    let mut flag: Option<&str> = None;
    for (at, arg) in args.iter().enumerate() {
        let before = flag.take();
        if is_flag(arg, wanted) && !secret_shape(arg.trim_start_matches('-')) {
            flag = Some(arg);
            shown.safe.push(true);
            continue;
        }
        let secret = arg.contains('=') || secret_shape(arg) || before.is_some_and(asks_for_a_secret);
        let number = !arg.is_empty() && arg.len() <= 5 && arg.bytes().all(|b| b.is_ascii_digit());
        if secret || number {
            shown.safe.push(!secret);
            continue;
        }
        if before.is_some_and(|f| takes_a_word(f, interp)) {
            shown.safe.push(WORDS.contains(&arg.to_ascii_lowercase().as_str()));
            continue;
        }
        let Some(of) = wanted else {
            shown.safe.push(false);
            continue;
        };
        // `bun run x.ts`, `deno run x.ts`.
        if of == Interpreter::Script && matches!(*arg, "run" | "x") && at == 0 {
            shown.safe.push(true);
            continue;
        }
        match run_by(arg, of, before == Some("-m")) {
            Some(name) => {
                shown.safe.push(true);
                // `cmd /c npx -y package`: the program it runs may be an interpreter itself.
                let next = interpreter(&name).filter(|_| of == Interpreter::Cmd);
                (interp, wanted) = (next.or(interp), next);
                (shown.script, shown.script_at) = (Some(name), Some(at));
            }
            // Inline code, or anything else: what follows belongs to it.
            None => {
                shown.safe.push(false);
                wanted = None;
            }
        }
    }
    shown
}

/// A hook's command as it is called: its script's or program's own name, and how many arguments
/// that takes. Assignments before the command (`TOKEN=x run`) are dropped.
pub fn script_label(command: &str, args: &[&str]) -> Option<(String, usize)> {
    let tokens = tokens(command);
    let words: Vec<&str> = tokens.iter().map(String::as_str).skip_while(|t| *t == "&" || is_assignment(t)).collect();
    let (program, rest) = words.split_first()?;
    let rest: Vec<&str> = rest.iter().copied().chain(args.iter().copied()).collect();
    let shown = read(program, &rest);
    let (name, count) = match (&shown.script, shown.script_at) {
        (Some(script), Some(at)) if script_name(script).is_some() => (script.clone(), rest.len() - at - 1),
        (Some(package), Some(at)) => (package_name(package), rest.len() - at - 1),
        _ => (shown.program, rest.len()),
    };
    (!name.is_empty()).then_some((name, count))
}

/// A package without its scope and version.
fn package_name(package: &str) -> String {
    let scoped = package.strip_prefix('@').unwrap_or(package);
    let name = scoped.split('@').next().unwrap_or(scoped);
    name.rsplit('/').next().unwrap_or(name).to_string()
}

fn is_assignment(token: &str) -> bool {
    token.split_once('=').is_some_and(|(name, _)| {
        name.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
            && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    })
}

/// The words of a shell command up to its first operator. Quotes join; a backslash is a path's.
fn tokens(command: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut word = String::new();
    let mut started = false;
    let mut quote: Option<char> = None;
    for c in command.trim().chars() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), c) => word.push(c),
            (None, '"' | '\'') => (quote, started) = (Some(c), true),
            (None, ';' | '|' | '<' | '>' | '\n') => break,
            (None, '&') if !out.is_empty() || started => break,
            (None, c) if c.is_whitespace() => {
                if started {
                    out.push(std::mem::take(&mut word));
                    started = false;
                    if out.len() >= MAX_TOKENS {
                        return out;
                    }
                }
            }
            (None, c) => {
                word.push(c);
                started = true;
            }
        }
    }
    if started {
        out.push(word);
    }
    out
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// The arguments that may be shown, the others as `?`, after the program and what it runs.
    fn shown(program: &str, args: &[&str]) -> (String, Option<String>, Vec<String>) {
        let s = read(program, args);
        assert_eq!(s.safe.len(), args.len());
        let words = args.iter().zip(&s.safe).map(|(a, safe)| if *safe { (*a).to_string() } else { "?".into() });
        (s.program.clone(), s.script.clone(), words.collect())
    }

    /// A program, its arguments, what it runs, and the arguments as they are shown.
    type Case<'a> = (&'a str, &'a [&'a str], Option<&'a str>, &'a [&'a str]);

    #[test]
    fn flags_numbers_and_what_an_interpreter_runs_are_safe() {
        let cases: &[Case<'_>] = &[
            (r"C:\bin\bridge.exe", &["--port", "4110"], None, &["--port", "4110"]),
            (
                "node",
                &["server.js", "--port", "4110", "--verbose"],
                Some("server.js"),
                &["server.js", "--port", "4110", "--verbose"],
            ),
            (r"C:\tools\node.exe", &[r"C:\srv\dist\index.mjs"], Some("index.mjs"), &[r"C:\srv\dist\index.mjs"]),
            ("node", &["--inspect", "9229", "server.js"], Some("server.js"), &["--inspect", "9229", "server.js"]),
            ("npx", &["-y", "tracker-mcp@2.0.1"], Some("tracker-mcp@2.0.1"), &["-y", "tracker-mcp@2.0.1"]),
            ("npx.cmd", &["-y", "@scope/pkg"], Some("@scope/pkg"), &["-y", "@scope/pkg"]),
            (
                "uvx",
                &["mcp-server-git", "--repository", "x"],
                Some("mcp-server-git"),
                &["mcp-server-git", "--repository", "?"],
            ),
            ("python", &["-m", "my.module"], Some("my.module"), &["-m", "my.module"]),
            ("bun", &["run", "server.ts"], Some("server.ts"), &["run", "server.ts"]),
            ("cmd", &["/c", "npx", "-y", "pkg"], Some("pkg"), &["/c", "npx", "-y", "pkg"]),
            ("cmd.exe", &["/C", "start.bat"], Some("start.bat"), &["/C", "start.bat"]),
            (
                "powershell.exe",
                &["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", r"C:\x\run.ps1"],
                Some("run.ps1"),
                &["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", r"C:\x\run.ps1"],
            ),
        ];
        for (program, args, script, want) in cases {
            let (_, got, words) = shown(program, args);
            assert_eq!(got.as_deref(), *script, "{program} {args:?}");
            assert_eq!(words, *want, "{program} {args:?}");
        }
    }

    /// Nothing that can be a secret is safe.
    #[test]
    fn values_are_not_safe() {
        let secret = "ghp_0123456789abcdefghijklmnopqrstuvwxyz";
        let cases: &[(&str, &[&str], &[&str])] = &[
            ("node", &["server.js", "--token", "hunter2"], &["server.js", "--token", "?"]),
            ("node", &["server.js", "--token", "1234"], &["server.js", "--token", "?"]),
            ("node", &["server.js", "--api-key=abc"], &["server.js", "?"]),
            ("node", &["server.js", secret], &["server.js", "?"]),
            ("npx", &["--token", "some-package"], &["--token", "?"]),
            ("npx", &[secret], &["?"]),
            ("node", &["-e", "console.log(1)"], &["-e", "?"]),
            ("bash", &["-c", "run hunter2"], &["-c", "?"]),
            // A program that is no interpreter takes no script: its first word may be anything.
            ("server.exe", &["hunter2"], &["?"]),
            ("server.exe", &["stdio", "--verbose"], &["?", "--verbose"]),
            ("mysql", &["-phunter", "-u", "root"], &["?", "-u", "?"]),
            ("server.exe", &["--pin", "1234", "--port", "80"], &["--pin", "?", "--port", "80"]),
            ("server.exe", &["123456"], &["?"]),
            ("server.exe", &["C:\\Users\\someone\\x.json"], &["?"]),
            // Only the first is what it runs.
            ("node", &["server.js", "other.js"], &["server.js", "?"]),
            ("npx", &["-y", "pkg", "hunter2"], &["-y", "pkg", "?"]),
            ("npx", &["-y", "Pkg With Spaces"], &["-y", "?"]),
            ("cmd", &["/c", "npx", "-y", "pkg", "hunter2"], &["/c", "npx", "-y", "pkg", "?"]),
            ("cmd", &["/c", "echo hunter2"], &["/c", "?"]),
            ("powershell", &["-Command", "Get-Secret x"], &["-Command", "?"]),
            (
                "powershell",
                &["-ExecutionPolicy", "hunter2", "-File", "a.ps1"],
                &["-ExecutionPolicy", "?", "-File", "a.ps1"],
            ),
            ("node", &["--", "server.js"], &["?", "?"]),
        ];
        for (program, args, want) in cases {
            assert_eq!(shown(program, args).2, *want, "{program} {args:?}");
        }
        assert!(!read("node", &["server.js", "--token", "x"]).all_safe());
        assert!(read("bridge.exe", &["--port", "4110"]).all_safe());
        assert_eq!(read("node", &["server.js", "--a", "b", "c"]).others(), 3, "the script does not count");
        assert_eq!(read("bridge.exe", &["--port", "4110"]).others(), 2);
    }

    #[test]
    fn a_hook_is_called_by_its_script() {
        let cases: &[(&str, &[&str], &str, usize)] = &[
            (
                r#"powershell -NoProfile -ExecutionPolicy Bypass -File "C:\hooks dir\check-path.ps1" -Strict"#,
                &[],
                "check-path.ps1",
                1,
            ),
            (r#""$CLAUDE_PROJECT_DIR"/.claude/hooks/format.sh"#, &[], "format.sh", 0),
            ("bash ${CLAUDE_PLUGIN_ROOT}/scripts/format.sh a b", &[], "format.sh", 2),
            ("node .claude/hooks/lint.mjs --fix", &[], "lint.mjs", 1),
            ("python3 -m my_hooks.check one", &[], "my_hooks.check", 1),
            ("npx -y @scope/prettier@3.1.0 --write x", &[], "prettier", 2),
            (r#"cmd /c "C:\x\run.bat" y"#, &[], "run.bat", 1),
            ("jq -r '.tool_input.file_path' | xargs prettier --write", &[], "jq", 2),
            ("TOKEN=fake-inline-secret run", &[], "run", 0),
            ("A=1 B=2 node x.js", &[], "x.js", 0),
            (r"& C:\tools\notify.exe --key x", &[], "notify.exe", 2),
            ("node -e \"require('x').run('secret')\"", &[], "node", 2),
            ("node", &["x.js", "one"], "x.js", 1),
            (r#""C:\Program Files\App\tool.exe""#, &[], "tool.exe", 0),
            ("echo done && rm -rf /", &[], "echo", 1),
            ("./hook.sh; echo secret", &[], "hook.sh", 0),
        ];
        for (command, args, label, count) in cases {
            let got = script_label(command, args);
            assert_eq!(got, Some(((*label).to_string(), *count)), "{command}");
        }
        for none in ["", "   ", "TOKEN=x", "; ls"] {
            assert_eq!(script_label(none, &[]), None, "{none:?}");
        }
        for (command, secret) in [
            ("run --token fake-secret-value", "fake-secret-value"),
            ("TOKEN=fake-secret-value run", "fake-secret-value"),
            ("bash -c 'curl -H fake-secret-value'", "fake-secret-value"),
        ] {
            assert!(!script_label(command, &[]).unwrap().0.contains(secret), "{command}");
        }
    }
}
