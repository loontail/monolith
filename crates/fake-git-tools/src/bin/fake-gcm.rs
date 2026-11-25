//! A stand-in for Git Credential Manager 2.6.1 (README.md).

use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::process::{Command, ExitCode, Stdio};
use std::time::Duration;

use fake_git_tools::store::{self, Entry};

const NO_PROMPT: &str = "Cannot prompt because user interactivity has been disabled.";

/// `key=value` lines up to an empty one; `wwwauth[]` may come several times.
fn asked() -> BTreeMap<String, String> {
    let mut text = String::new();
    let _ = std::io::stdin().read_to_string(&mut text);
    let pairs = text.lines().take_while(|l| !l.is_empty()).filter_map(|l| l.split_once('='));
    let mut out = BTreeMap::new();
    for (k, v) in pairs {
        out.entry(k.to_string())
            .and_modify(|old: &mut String| *old = format!("{old}\n{v}"))
            .or_insert_with(|| v.to_string());
    }
    out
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

/// The environment beats every setting, a setting of the address beats a plain one.
fn namespace(url: &str) -> String {
    let from_env = std::env::var("GCM_NAMESPACE").ok().filter(|v| !v.is_empty());
    from_env.or_else(|| setting("namespace", url)).unwrap_or_else(|| "git".to_string())
}

fn may_ask(url: &str) -> bool {
    let off = |v: String| matches!(v.to_ascii_lowercase().as_str(), "never" | "false" | "0");
    !std::env::var("GCM_INTERACTIVE").is_ok_and(off) && !setting("interactive", url).is_some_and(off)
}

/// GitLab's browser sign-in keeps every account under this one name.
fn is_gitlab(host: &str) -> bool {
    std::env::var("GCM_PROVIDER").is_ok_and(|p| p.eq_ignore_ascii_case("gitlab")) || host.contains("gitlab")
}

/// The user signs in, in a window or the browser. `FAKE_GCM_BROWSER=<file>` leaves a browser
/// running that writes the file a moment later; `FAKE_GCM_WAIT_MS` is how long the user takes.
fn sign_in(oauth: bool) -> Option<(String, String)> {
    if let Some(mark) = std::env::var_os("FAKE_GCM_BROWSER") {
        let me = std::env::current_exe().ok()?;
        let _ = Command::new(me)
            .arg("--browser")
            .arg(mark)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
    }
    let wait = std::env::var("FAKE_GCM_WAIT_MS").ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
    std::thread::sleep(Duration::from_millis(wait));
    let (user, password) = store::answer()?;
    if password != "*" {
        return Some((user, password));
    }
    let token = store::change(|s| store::mint(s, &user, oauth));
    Some((user, token))
}

fn refuse(why: &str) -> ExitCode {
    eprintln!("fatal: {why}");
    ExitCode::from(1)
}

fn print(protocol: &str, host: &str, username: &str, password: &str) -> ExitCode {
    print!("protocol={protocol}\nhost={host}\nusername={username}\npassword={password}\n");
    let _ = std::io::stdout().flush();
    ExitCode::SUCCESS
}

fn get() -> ExitCode {
    let asked = asked();
    let field = |name: &str| asked.get(name).cloned().unwrap_or_default();
    let (protocol, host, path, user) = (field("protocol"), field("host"), field("path"), field("username"));
    let url = format!("{protocol}://{host}");
    let ns = namespace(&url);
    // A look that cannot renew what it keeps (`FAKE_GCM_QUIET_FAIL=1`).
    if !may_ask(&url) && std::env::var("FAKE_GCM_QUIET_FAIL").is_ok_and(|v| v == "1") {
        return refuse("Failed to renew the sign-in: the network went away");
    }
    let of_it = |e: &Entry| {
        e.namespace == ns
            && e.protocol == protocol
            && e.host == host
            && (path.is_empty() || e.path == path)
            && (user.is_empty() || e.username == user)
    };
    if let Some(e) = store::load().credentials.into_iter().find(of_it) {
        return print(&protocol, &host, &e.username, &e.password);
    }
    if !may_ask(&url) {
        return refuse(NO_PROMPT);
    }
    let gitlab = is_gitlab(&host);
    let Some((username, password)) = sign_in(gitlab) else { return refuse("the user closed the window") };
    // GitLab's browser sign-in is kept before git hears of it, under its one name.
    let username = if gitlab { "oauth2".to_string() } else { username };
    if gitlab {
        store::change(|s| {
            s.credentials.retain(|e| !(e.namespace == ns && e.host == host && e.username == username));
            s.credentials.push(Entry {
                namespace: ns.clone(),
                protocol: protocol.clone(),
                host: host.clone(),
                path: path.clone(),
                username: username.clone(),
                password: password.clone(),
            });
        });
    }
    print(&protocol, &host, &username, &password)
}

fn keep(keep: bool) -> ExitCode {
    let asked = asked();
    let field = |name: &str| asked.get(name).cloned().unwrap_or_default();
    let (protocol, host, path, username) = (field("protocol"), field("host"), field("path"), field("username"));
    let ns = namespace(&format!("{protocol}://{host}"));
    store::change(|s| {
        s.credentials.retain(|e| {
            !(e.namespace == ns
                && e.protocol == protocol
                && e.host == host
                && (path.is_empty() || e.path == path)
                && (username.is_empty() && !keep || e.username == username))
        });
        if keep {
            s.credentials.push(Entry { namespace: ns, protocol, host, path, username, password: field("password") });
        }
    });
    ExitCode::SUCCESS
}

fn github(args: &[String]) -> ExitCode {
    let option = |name: &str| args.iter().position(|a| a == name).and_then(|at| args.get(at + 1)).cloned();
    let url = option("--url").unwrap_or_else(|| "https://github.com".to_string());
    let host = url.trim_start_matches("https://").trim_end_matches('/').to_string();
    let ns = namespace(&url);
    let here = |e: &Entry| e.namespace == ns && e.protocol == "https" && e.host == host;
    match args.first().map(String::as_str) {
        Some("list") => {
            store::load().credentials.iter().filter(|e| here(e)).for_each(|e| println!("{}", e.username));
            ExitCode::SUCCESS
        }
        Some("login") => {
            let given = match option("--pat") {
                Some(token) => option("--username").map(|user| (user, token)),
                None if !may_ask(&url) => return refuse(NO_PROMPT),
                None => sign_in(false),
            };
            let Some((username, password)) = given else { return refuse("the user closed the window") };
            store::change(|s| {
                s.credentials.retain(|e| !(here(e) && e.username == username));
                s.credentials.push(Entry {
                    namespace: ns.clone(),
                    protocol: "https".into(),
                    host: host.clone(),
                    path: String::new(),
                    username,
                    password,
                });
            });
            ExitCode::SUCCESS
        }
        Some("logout") => {
            let Some(account) = args.get(1).filter(|a| !a.starts_with('-')) else { return refuse("no account") };
            let gone = store::change(|s| {
                let before = s.credentials.len();
                s.credentials.retain(|e| !(here(e) && e.username == *account));
                s.credentials.len() != before
            });
            if gone { ExitCode::SUCCESS } else { refuse("there is no such account") }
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
        Some("--browser") => {
            // The browser a sign-in opened: it says it is there (`<file>.started`), and outlives
            // the sign-in.
            if let Some(mark) = args.get(1) {
                let _ = std::fs::write(format!("{mark}.started"), "the browser is there");
            }
            std::thread::sleep(Duration::from_millis(1500));
            if let Some(mark) = args.get(1) {
                let _ = std::fs::write(mark, "the browser ran on");
            }
            ExitCode::SUCCESS
        }
        Some("get") => get(),
        Some("store") => keep(true),
        Some("erase") => keep(false),
        Some("github") => github(&args[1..]),
        _ => refuse("unknown command"),
    }
}
