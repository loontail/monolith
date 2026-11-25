//! The stand-ins for the GitHub and GitLab command lines (README.md): what they keep is kept as
//! the real ones keep it. A config folder knows its logins (`hosts.json` in the folder, as gh's
//! `hosts.yml`; the user's own folder is in the store); the tokens are in the key store. gh keys a
//! token by host and login, so every folder with that login shares it, and keeps one slot per
//! host that the last sign-in of any folder fills; glab keeps one token per host.

use std::io::Read;
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;

use crate::store::{self, CliState, Folder, Keyring, Store};

/// Which one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cli {
    Gh,
    Glab,
}

impl Cli {
    /// The folder of this run: the one its variable names, else the user's own.
    fn folder_dir(self) -> Option<PathBuf> {
        let variable = match self {
            Cli::Gh => "GH_CONFIG_DIR",
            Cli::Glab => "GLAB_CONFIG_DIR",
        };
        std::env::var_os(variable).filter(|v| !v.is_empty()).map(PathBuf::from)
    }

    fn state(self, s: &mut Store) -> &mut CliState {
        match self {
            Cli::Gh => &mut s.gh,
            Cli::Glab => &mut s.glab,
        }
    }

    /// What the folder of this run knows.
    fn folder(self, s: &mut Store) -> Folder {
        match self.folder_dir() {
            Some(dir) => {
                let text = std::fs::read_to_string(dir.join("hosts.json")).unwrap_or_default();
                serde_json::from_str(&text).unwrap_or_default()
            }
            None => self.state(s).folders.get("default").cloned().unwrap_or_default(),
        }
    }

    fn keep_folder(self, s: &mut Store, folder: Folder) {
        match self.folder_dir() {
            Some(dir) => {
                let _ = std::fs::create_dir_all(&dir);
                if let Ok(text) = serde_json::to_string_pretty(&folder) {
                    let _ = std::fs::write(dir.join("hosts.json"), text);
                }
            }
            None => {
                self.state(s).folders.insert("default".into(), folder);
            }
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

/// The token the folder of this run signs in to `host` with, and its login.
fn token(cli: Cli, s: &mut Store, host: &str) -> Option<(String, String)> {
    let login = cli.folder(s).hosts.get(host).and_then(|l| l.last().cloned());
    let state = cli.state(s);
    match (cli, login) {
        (Cli::Gh, Some(login)) => {
            state.keyring.iter().find(|k| k.host == host && k.login == login).map(|k| (login, k.token.clone()))
        }
        (Cli::Glab, Some(_)) => {
            state.keyring.iter().find(|k| k.host == host).map(|k| (k.login.clone(), k.token.clone()))
        }
        // gh answers git with the slot the last sign-in filled, whatever folder it was.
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
        let mut folder = cli.folder(s);
        let logins = folder.hosts.entry(host.clone()).or_default();
        logins.retain(|l| *l != user);
        logins.push(user.clone());
        cli.keep_folder(s, folder);
    });
    if std::env::var("FAKE_GH_PLAIN_TEXT").is_ok_and(|v| v == "1") {
        eprintln!("! Authentication credentials saved in plain text");
    }
    eprintln!("✓ Logged in as {user}");
    ExitCode::SUCCESS
}

fn status(cli: Cli, args: &[String]) -> ExitCode {
    let Some(host) = option(args, "--hostname") else { return fail("--hostname is required") };
    let mut s = store::load();
    let logins = cli.folder(&mut s).hosts.get(&host).cloned().unwrap_or_default();
    if logins.is_empty() {
        return fail(&format!("You are not logged into any hosts ({host}). To log in, run: auth login"));
    }
    println!("{host}");
    let last = logins.len() - 1;
    let shown_glab = token(cli, &mut s, &host).map(|t| t.0);
    let state = cli.state(&mut s).clone();
    for (at, login) in logins.iter().enumerate() {
        match cli {
            Cli::Gh if state.keyring.iter().any(|k| k.host == host && k.login == *login) => {
                println!("  ✓ Logged in to {host} account {login} (keyring)\n  - Active account: {}", at == last);
            }
            Cli::Gh => println!("  X Failed to log in to {host} account {login} (keyring)"),
            Cli::Glab => match &shown_glab {
                Some(shown) => println!("  ✓ Logged in to {host} as {shown} (keyring)"),
                None => println!("  x {host}: no token found"),
            },
        }
    }
    ExitCode::SUCCESS
}

fn logout(cli: Cli, args: &[String]) -> ExitCode {
    let Some(host) = option(args, "--hostname") else { return fail("--hostname is required") };
    let user = option(args, "--user");
    let done = store::change(|s| {
        let mut folder = cli.folder(s);
        let Some(logins) = folder.hosts.get_mut(&host) else { return false };
        let gone = user.clone().or_else(|| logins.last().cloned()).unwrap_or_default();
        logins.retain(|l| *l != gone);
        if logins.is_empty() {
            folder.hosts.remove(&host);
        }
        cli.keep_folder(s, folder);
        // The token leaves the key store: every folder that had it loses it.
        let state = cli.state(s);
        match cli {
            Cli::Gh => state.keyring.retain(|k| !(k.host == host && k.login == gone)),
            Cli::Glab => state.keyring.retain(|k| k.host != host),
        }
        true
    });
    if done { ExitCode::SUCCESS } else { fail(&format!("not logged in to {host}")) }
}

/// gh's `auth switch --hostname h --user u`: the folder signs in with another of its logins, and
/// the slot of the last sign-in holds that login's token.
fn switch(cli: Cli, args: &[String]) -> ExitCode {
    let (Some(host), Some(user)) = (option(args, "--hostname"), option(args, "--user")) else {
        return fail("--hostname and --user are required when not running interactively");
    };
    if cli != Cli::Gh {
        return fail("unknown command \"switch\" for \"glab auth\"");
    }
    let done = store::change(|s| {
        let mut folder = cli.folder(s);
        let Some(logins) = folder.hosts.get_mut(&host).filter(|l| l.contains(&user)) else { return false };
        logins.retain(|l| *l != user);
        logins.push(user.clone());
        cli.keep_folder(s, folder);
        let state = cli.state(s);
        if let Some(token) = state.keyring.iter().find(|k| k.host == host && k.login == user).map(|k| k.token.clone()) {
            state.keyring.retain(|k| !(k.host == host && k.login.is_empty()));
            state.keyring.push(Keyring { host: host.clone(), login: String::new(), token });
        }
        true
    });
    if done { ExitCode::SUCCESS } else { fail(&format!("not logged in to {host} account {user}")) }
}

fn git_credential(cli: Cli, args: &[String]) -> ExitCode {
    if args.first().map(String::as_str) != Some("get") {
        return ExitCode::SUCCESS;
    }
    let mut text = String::new();
    let _ = std::io::stdin().read_to_string(&mut text);
    let host = text.lines().find_map(|l| l.strip_prefix("host=")).unwrap_or_default().to_string();
    match token(cli, &mut store::load(), &host) {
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
    // The path is the first word that is no option and no option's value.
    let mut path = None;
    let mut words = args.iter();
    while let Some(w) = words.next() {
        if matches!(w.as_str(), "--hostname" | "--method" | "-X" | "--input") {
            words.next();
        } else if !w.starts_with('-') {
            path = Some(w.split('?').next().unwrap_or(w).to_string());
            break;
        }
    }
    if args.iter().any(|a| a == "--input") {
        // What a POST sent is read, as the real ones read it.
        let _ = std::io::stdin().read_to_string(&mut String::new());
    }
    match token(cli, &mut store::load(), &host) {
        Some((login, _)) if !login.is_empty() => {
            let answer = match path.as_deref() {
                Some("graphql") => crate::pulls::github(),
                Some(p) if p.starts_with("projects/") && p.ends_with("/merge_requests") => crate::pulls::gitlab(),
                Some("user/orgs") => crate::pulls::orgs(),
                Some("groups") => crate::pulls::groups(),
                _ => format!(r#"{{"login":"{login}","username":"{login}"}}"#),
            };
            println!("{answer}");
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
        ["auth", "switch", ..] => switch(cli, &args[2..]),
        ["auth", "git-credential", ..] => git_credential(cli, &args[2..]),
        ["api", ..] => api(cli, &args[1..]),
        _ => fail("unknown command"),
    }
}
