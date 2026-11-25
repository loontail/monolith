//! A stand-in for `ssh-keyscan` (README.md): prints the host's key from the store, else one made
//! from the host's name; `nowhere.invalid` cannot be reached.

use std::process::ExitCode;

use fake_git_tools::ssh_keys::key_line;
use fake_git_tools::store;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(host) = args.iter().position(|a| a == "--").and_then(|at| args.get(at + 1)).or(args.last()).cloned()
    else {
        return ExitCode::from(1);
    };
    if host.ends_with(".invalid") {
        eprintln!("getaddrinfo {host}: No such host is known.");
        return ExitCode::SUCCESS;
    }
    let port = args.iter().position(|a| a == "-p").and_then(|at| args.get(at + 1)).cloned();
    let name = match &port {
        Some(port) if port != "22" => format!("[{host}]:{port}"),
        _ => host.clone(),
    };
    eprintln!("# {host}:{} SSH-2.0-OpenSSH_fake", port.as_deref().unwrap_or("22"));
    let lines = store::load().host_keys.get(&host).cloned().unwrap_or_else(|| vec![key_line(&name, &host)]);
    for line in lines {
        let rest = line.split_whitespace().skip(1).collect::<Vec<_>>().join(" ");
        println!("{name} {rest}");
    }
    ExitCode::SUCCESS
}
