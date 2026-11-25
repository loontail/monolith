//! The stand-ins for the GitHub and GitLab command lines (README.md): what they keep is keyed
//! as the real ones key it. gh keeps a token per host and login, shared by every config folder
//! signed in with that login, and one slot per host that the last sign-in of any folder fills;
//! glab keeps one token per host on the computer.

use std::io::Read;
use std::process::ExitCode;
use std::time::Duration;

use crate::store::{self, CliState, Keyring, folder_key};

/// Which one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cli {
    Gh,
    Glab,
}

impl Cli {
    fn folder(self) -> String {
        let variable = match self {
            Cli::Gh => "GH_CONFIG_DIR",
            Cli::Glab => "GLAB_CONFIG_DIR",
        };
        std::env::var(variable).ok().filter(|v| !v.is_empty()).map_or_else(|| "default".to_string(), |v| folder_key(&v))
    }

    fn state(self, s: &mut store::Store) -> &mut CliState {
        match self {
            Cli::Gh => &mut s.gh,
            Cli::Glab => &mut s.glab,
        }
    }

    fn login_of_run(self) -> Option<String> {
        let variable = match self {
            Cli::Gh => "FAKE_GH_LOGIN",
            Cli::Glab => "FAKE_GLAB_LOGIN",
        };
        std::env::var(variable).ok().or_else(|| store::answer().map(|(user, _)| user))
    }
}

fn option(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|at| args.get(at + 1)).cloned()
}

fn fail(why: &str) -> ExitCode {
    eprintln!("{why}");
    ExitCode::from(1)
}

/// The token a folder signs in to `host` with, and its login.
fn token(cli: Cli, state: &CliState, folder: &str, host: &str) -> Option<(String, String)> {
    let login = state.folders.get(folder).and_then(|f| f.hosts.get(host)).and_then(|l| l.last().cloned());
    match (cli, login) {
        (Cli::Gh, Some(login)) => {
            state.keyring.iter().find(|k| k.host == host && k.login == login).map(|k| (login, k.token.clone()))
        }
        (Cli::Glab, Some(_)) => {
            state.keyring.iter().find(|k| k.host == host).map(|k| (k.login.clone(), k.token.clone()))
        }
        // gh answers git with the slot the last sign-in filled, whatever folder it is.
        (Cli::Gh, None) => state
            .keyring
            .iter()
            .find(|k| k.host == host && k.login.is_empty())
            .map(|k| (String::new(), k.token.clone())),
        (Cli::Glab, None) => None,
    }
}

fn login(cli: Cli, args: &[String]) -> ExitCode {
    let Some(host) = option(args, "--hostname") else {
        return fail("--hostname is required when not running interactively");
    };
    let folder = cli.folder();
    match cli {
        Cli::Gh => {
            eprintln!("! First copy your one-time code: FAKE-C0DE");
            eprintln!("Open this URL to continue in your web browser: https://{host}/login/device");
        }
        Cli::Glab if args.iter().any(|a| a == "--device") => {
            eprintln!("Your device code: FAKE-C0DE");
            eprintln!("Visit https://{host}/oauth/device to enter it.");
        }
        Cli::Glab => eprintln!("Opening the browser to sign in to {host}."),
    }
    let wait = std::env::var("FAKE_CLI_WAIT_MS").ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(300);
    std::thread::sleep(Duration::from_millis(wait));
    let Some(user) = cli.login_of_run() else { return fail("the user closed the browser") };
    store::change(|s| {
        let token = store::mint(s, &user, false);
        let state = cli.state(s);
        match cli {
            Cli::Gh => {
                state.keyring.retain(|k| !(k.host == host && (k.login == user || k.login.is_empty())));
                state.keyring.push(Keyring { host: host.clone(), login: user.clone(), token: token.clone() });
                state.keyring.push(Keyring { host: host.clone(), login: String::new(), token });
            }
            Cli::Glab => {
                state.keyring.retain(|k| k.host != host);
                state.keyring.push(Keyring { host: host.clone(), login: user.clone(), token });
            }
        }
        let logins = state.folders.entry(folder).or_default().hosts.entry(host.clone()).or_default();
        logins.retain(|l| *l != user);
        logins.push(user.clone());
    });
    if std::env::var("FAKE_GH_PLAIN_TEXT").is_ok_and(|v| v == "1") {
        eprintln!("! Authentication credentials saved in plain text");
    }
    eprintln!("✓ Logged in as {user}");
    ExitCode::SUCCESS
}

fn status(cli: Cli, args: &[String]) -> ExitCode {
    let Some(host) = option(args, "--hostname") else { return fail("--hostname is required") };
    let state = cli.state(&mut store::load()).clone();
    let logins = state.folders.get(&cli.folder()).and_then(|f| f.hosts.get(&host)).cloned().unwrap_or_default();
    if logins.is_empty() {
        return fail(&format!("You are not logged into any hosts. To log in, run: auth login (for {host})"));
    }
    println!("{host}");
    let last = logins.len() - 1;
    for (at, login) in logins.iter().enumerate() {
        let shown = match cli {
            Cli::Gh => login.clone(),
            Cli::Glab => token(cli, &state, &cli.folder(), &host).map(|t| t.0).unwrap_or_default(),
        };
        let kept = match cli {
            Cli::Gh => state.keyring.iter().any(|k| k.host == host && k.login == *login),
            Cli::Glab => !shown.is_empty(),
        };
        match (cli, kept) {
            (Cli::Gh, true) => {
                println!("  ✓ Logged in to {host} account {shown} (keyring)\n  - Active account: {}", at == last)
            }
            (Cli::Gh, false) => println!("  X Failed to log in to {host} account {login} (keyring)"),
            (Cli::Glab, true) => println!("  ✓ Logged in to {host} as {shown} (keyring)"),
            (Cli::Glab, false) => println!("  x {host}: no token found"),
        }
    }
    ExitCode::SUCCESS
}

fn logout(cli: Cli, args: &[String]) -> ExitCode {
    let Some(host) = option(args, "--hostname") else { return fail("--hostname is required") };
    let folder = cli.folder();
    let user = option(args, "--user");
    let done = store::change(|s| {
        let state = cli.state(s);
        let Some(logins) = state.folders.get_mut(&folder).and_then(|f| f.hosts.get_mut(&host)) else { return false };
        let gone = user.clone().or_else(|| logins.last().cloned()).unwrap_or_default();
        logins.retain(|l| *l != gone);
        // The token goes from the key store: whoever else had it loses it too.
        match cli {
            Cli::Gh => state.keyring.retain(|k| !(k.host == host && k.login == gone)),
            Cli::Glab => state.keyring.retain(|k| k.host != host),
        }
        true
    });
    if done { ExitCode::SUCCESS } else { fail(&format!("not logged in to {host}")) }
}

fn git_credential(cli: Cli, args: &[String]) -> ExitCode {
    if args.first().map(String::as_str) != Some("get") {
        return ExitCode::SUCCESS;
    }
    let mut text = String::new();
    let _ = std::io::stdin().read_to_string(&mut text);
    let host = text.lines().find_map(|l| l.strip_prefix("host=")).unwrap_or_default().to_string();
    let state = cli.state(&mut store::load()).clone();
    match token(cli, &state, &cli.folder(), &host) {
        Some((login, token)) => {
            let user = if login.is_empty() { "x-access-token".to_string() } else { login };
            println!("protocol=https\nhost={host}\nusername={user}\npassword={token}");
            ExitCode::SUCCESS
        }
        None => ExitCode::from(1),
    }
}

fn api(cli: Cli, args: &[String]) -> ExitCode {
    let host = option(args, "--hostname").unwrap_or_else(|| "github.com".into());
    let state = cli.state(&mut store::load()).clone();
    match token(cli, &state, &cli.folder(), &host) {
        Some((login, _)) if !login.is_empty() => {
            println!(r#"{{"login":"{login}","username":"{login}"}}"#);
            ExitCode::SUCCESS
        }
        _ => fail("HTTP 401: Bad credentials"),
    }
}

/// Runs the stand-in.
pub fn main(cli: Cli) -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let words: Vec<&str> = args.iter().map(String::as_str).collect();
    match words.as_slice() {
        ["--version", ..] | ["version", ..] => {
            match cli {
                Cli::Gh => println!("gh version 2.62.0 (fake)"),
                Cli::Glab => println!("glab 1.48.0 (fake)"),
            }
            ExitCode::SUCCESS
        }
        ["auth", "login", ..] => login(cli, &args[2..]),
        ["auth", "status", ..] => status(cli, &args[2..]),
        ["auth", "logout", ..] => logout(cli, &args[2..]),
        ["auth", "git-credential", ..] => git_credential(cli, &args[2..]),
        ["api", ..] => api(cli, &args[1..]),
        _ => fail("unknown command"),
    }
}
