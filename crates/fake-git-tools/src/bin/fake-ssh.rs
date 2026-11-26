//! A stand-in for OpenSSH's `ssh` (README.md): `-G <name>` prints the name as its host; a
//! connection (`-T … -- user@host`) checks the host's key in `$HOME/.ssh/known_hosts` against the
//! one the store gives the host, refuses a key with `FAKE_SSH_DENY=1`, wants the passphrase
//! `FAKE_SSH_PASSPHRASE` for the key of `-i` (asked through `SSH_ASKPASS`, never in batch mode,
//! where `-v` says the host accepts the key), and greets as GitHub does.

use std::process::{Command, ExitCode, Stdio};

use fake_git_tools::ssh_keys::{key_line, known_keys};
use fake_git_tools::store;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let option = |name: &str| args.iter().position(|a| a == name).and_then(|at| args.get(at + 1)).cloned();
    if let Some(name) = option("-G") {
        println!("hostname {}", name.to_ascii_lowercase());
        return ExitCode::SUCCESS;
    }
    let Some(target) = args.iter().position(|a| a == "--").and_then(|at| args.get(at + 1)) else {
        eprintln!("usage: ssh [options] -- destination");
        return ExitCode::from(255);
    };
    let (user, host) = target.split_once('@').unwrap_or(("git", target));
    let port = option("-p");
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
    let denied = || {
        eprintln!("{user}@{host}: Permission denied (publickey).");
        ExitCode::from(255)
    };
    if std::env::var("FAKE_SSH_DENY").is_ok_and(|v| v == "1") {
        return denied();
    }
    if let (Ok(phrase), Some(key)) = (std::env::var("FAKE_SSH_PASSPHRASE"), option("-i")) {
        if args.iter().any(|a| a == "-v") {
            eprintln!("debug1: Offering public key: {key} ED25519 SHA256:fake explicit");
            eprintln!("debug1: Server accepts key: {key} ED25519 SHA256:fake explicit");
        }
        let batch = args.iter().any(|a| a.eq_ignore_ascii_case("BatchMode=yes"));
        let forced = std::env::var("SSH_ASKPASS_REQUIRE").is_ok_and(|v| v == "force");
        let window = std::env::var_os("SSH_ASKPASS").filter(|w| !w.is_empty());
        let (Some(window), false, true) = (window, batch, forced) else { return denied() };
        let asked = Command::new(window)
            .arg(format!("Enter passphrase for key '{key}': "))
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output();
        let typed = asked.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
        if typed != phrase {
            return denied();
        }
    }
    let login = store::answer().map(|(u, _)| u).unwrap_or_else(|| "ssh-user".to_string());
    eprintln!("Hi {login}! You've successfully authenticated, but GitHub does not provide shell access.");
    ExitCode::from(1)
}
