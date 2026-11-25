//! A stand-in for OpenSSH's `ssh` (README.md): `-G <name>` prints the name as its host; a
//! connection (`-T … -- user@host`) checks the host's key in `$HOME/.ssh/known_hosts` against the
//! one the store gives the host, refuses a key with `FAKE_SSH_DENY=1`, and greets as GitHub does.

use std::process::ExitCode;

use fake_git_tools::ssh_keys::{key_line, known_keys};
use fake_git_tools::store;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(at) = args.iter().position(|a| a == "-G") {
        println!("hostname {}", args.get(at + 1).map(String::as_str).unwrap_or_default().to_ascii_lowercase());
        return ExitCode::SUCCESS;
    }
    let Some(target) = args.iter().position(|a| a == "--").and_then(|at| args.get(at + 1)) else {
        eprintln!("usage: ssh [options] -- destination");
        return ExitCode::from(255);
    };
    let (user, host) = target.split_once('@').unwrap_or(("git", target));
    let port = args.iter().position(|a| a == "-p").and_then(|at| args.get(at + 1)).cloned();
    let name = match &port {
        Some(port) if port != "22" => format!("[{host}]:{port}"),
        _ => host.to_string(),
    };
    let expected =
        store::load().host_keys.get(host).and_then(|k| k.first().cloned()).unwrap_or_else(|| key_line(&name, host));
    let expected = expected.split_whitespace().skip(1).collect::<Vec<_>>().join(" ");
    let known = known_keys(&name);
    if known.is_empty() {
        eprintln!("No ED25519 host key is known for {name} and you have requested strict checking.");
        eprintln!("Host key verification failed.");
        return ExitCode::from(255);
    }
    if !known.contains(&expected) {
        eprintln!("@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@");
        eprintln!("@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @");
        eprintln!("Host key verification failed.");
        return ExitCode::from(255);
    }
    if std::env::var("FAKE_SSH_DENY").is_ok_and(|v| v == "1") {
        eprintln!("{user}@{host}: Permission denied (publickey).");
        return ExitCode::from(255);
    }
    let login = store::answer().map(|(u, _)| u).unwrap_or_else(|| "ssh-user".to_string());
    eprintln!("Hi {login}! You've successfully authenticated, but GitHub does not provide shell access.");
    ExitCode::from(1)
}
