//! A stand-in for Git Credential Manager (README.md).

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::{Command, ExitCode, Stdio};

use serde::{Deserialize, Serialize};

/// What is kept of one sign-in.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Entry {
    namespace: String,
    protocol: String,
    host: String,
    username: String,
    password: String,
}

fn store_file() -> Option<PathBuf> {
    std::env::var_os("FAKE_GIT_TOOLS_STORE").map(PathBuf::from)
}

fn load() -> Vec<Entry> {
    let text = store_file().and_then(|f| std::fs::read_to_string(f).ok()).unwrap_or_default();
    serde_json::from_str(&text).unwrap_or_default()
}

fn save(entries: &[Entry]) {
    if let (Some(file), Ok(text)) = (store_file(), serde_json::to_string_pretty(entries)) {
        let _ = std::fs::write(file, text);
    }
}

/// `key=value` lines up to an empty one.
fn asked() -> BTreeMap<String, String> {
    let mut text = String::new();
    let _ = std::io::stdin().read_to_string(&mut text);
    let pairs = text.lines().take_while(|l| !l.is_empty()).filter_map(|l| l.split_once('='));
    pairs.map(|(k, v)| (k.to_string(), v.to_string())).collect()
}

/// A setting as git gives it for an address.
fn setting(name: &str, url: &str) -> Option<String> {
    let out = Command::new("git")
        .args(["config", "--get-urlmatch", &format!("credential.{name}"), url])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    let value = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!value.is_empty()).then_some(value)
}

fn namespace(url: &str) -> String {
    let from_env = std::env::var("GCM_NAMESPACE").ok().filter(|v| !v.is_empty());
    from_env.or_else(|| setting("namespace", url)).unwrap_or_else(|| "git".to_string())
}

fn may_ask(url: &str) -> bool {
    let off = |v: String| matches!(v.to_ascii_lowercase().as_str(), "never" | "false" | "0");
    !std::env::var("GCM_INTERACTIVE").is_ok_and(off) && !setting("interactive", url).is_some_and(off)
}

/// What the user answers where the real one opens a window.
fn answer() -> Option<(String, String)> {
    let text = std::env::var("FAKE_GCM_ANSWER").ok()?;
    let (user, password) = text.split_once(':')?;
    Some((user.to_string(), password.to_string()))
}

fn refuse(why: &str) -> ExitCode {
    eprintln!("fatal: {why}");
    ExitCode::from(1)
}

const NO_PROMPT: &str = "Cannot prompt because user interactivity has been disabled.";

fn get() -> ExitCode {
    let asked = asked();
    let field = |name: &str| asked.get(name).cloned().unwrap_or_default();
    let (protocol, host, user) = (field("protocol"), field("host"), field("username"));
    let url = format!("{protocol}://{host}");
    let namespace = namespace(&url);
    let of_it = |e: &Entry| {
        e.namespace == namespace && e.protocol == protocol && e.host == host && (user.is_empty() || e.username == user)
    };
    let found = load().into_iter().find(of_it).map(|e| (e.username, e.password));
    let given = match found {
        Some(known) => Some(known),
        None if !may_ask(&url) => return refuse(NO_PROMPT),
        None => answer(),
    };
    let Some((username, password)) = given else { return refuse("the user closed the window") };
    print!("protocol={protocol}\nhost={host}\nusername={username}\npassword={password}\n");
    let _ = std::io::stdout().flush();
    ExitCode::SUCCESS
}

fn keep(keep: bool) -> ExitCode {
    let asked = asked();
    let field = |name: &str| asked.get(name).cloned().unwrap_or_default();
    let (protocol, host, username) = (field("protocol"), field("host"), field("username"));
    let namespace = namespace(&format!("{protocol}://{host}"));
    let mut entries = load();
    entries.retain(|e| {
        !(e.namespace == namespace
            && e.protocol == protocol
            && e.host == host
            && (username.is_empty() && !keep || e.username == username))
    });
    if keep {
        entries.push(Entry { namespace, protocol, host, username, password: field("password") });
    }
    save(&entries);
    ExitCode::SUCCESS
}

fn github(args: &[String]) -> ExitCode {
    let option = |name: &str| args.iter().position(|a| a == name).and_then(|at| args.get(at + 1)).cloned();
    let url = option("--url").unwrap_or_else(|| "https://github.com".to_string());
    let host = url.trim_start_matches("https://").trim_end_matches('/').to_string();
    let namespace = namespace(&url);
    let here = |e: &Entry| e.namespace == namespace && e.protocol == "https" && e.host == host;
    let mut entries = load();
    match args.first().map(String::as_str) {
        Some("list") => {
            entries.iter().filter(|e| here(e)).for_each(|e| println!("{}", e.username));
            ExitCode::SUCCESS
        }
        Some("login") => {
            let given = match option("--pat") {
                Some(token) => option("--username").map(|user| (user, token)),
                None if !may_ask(&url) => return refuse(NO_PROMPT),
                None => answer(),
            };
            let Some((username, password)) = given else { return refuse("the user closed the window") };
            entries.retain(|e| !(here(e) && e.username == username));
            entries.push(Entry { namespace, protocol: "https".into(), host, username, password });
            save(&entries);
            ExitCode::SUCCESS
        }
        Some("logout") => {
            let Some(account) = args.get(1).filter(|a| !a.starts_with('-')) else { return refuse("no account") };
            let before = entries.len();
            entries.retain(|e| !(here(e) && e.username == *account));
            if entries.len() == before {
                return refuse("there is no such account");
            }
            save(&entries);
            ExitCode::SUCCESS
        }
        _ => refuse("unknown command"),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("--version") => {
            println!("2.6.1+fake");
            ExitCode::SUCCESS
        }
        Some("get") => get(),
        Some("store") => keep(true),
        Some("erase") => keep(false),
        Some("github") => github(&args[1..]),
        _ => refuse("unknown command"),
    }
}
