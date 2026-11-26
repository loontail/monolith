//! A stand-in for GnuPG (README.md): lists the store's secret keys, and signs with any of them
//! but those the store calls locked.

use std::io::Read;
use std::process::ExitCode;

use fake_git_tools::store;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let has = |a: &str| args.iter().any(|x| x == a);
    if has("--version") {
        println!("gpg (GnuPG) 2.4.7-fake");
        return ExitCode::SUCCESS;
    }
    if has("--list-secret-keys") {
        print!("{}", store::load().gpg);
        return ExitCode::SUCCESS;
    }
    if let Some(at) = args.iter().position(|a| a == "-bsau") {
        let key = args.get(at + 1).cloned().unwrap_or_default();
        let mut text = Vec::new();
        let _ = std::io::stdin().read_to_end(&mut text);
        let kept = store::load();
        let known = kept.gpg.lines().any(|l| l.starts_with("fpr:") && l.contains(&key));
        if !known || kept.locked.contains(&key) {
            eprintln!("gpg: signing failed: No secret key");
            eprintln!("[GNUPG:] FAILURE sign 17");
            return ExitCode::from(2);
        }
        eprintln!("[GNUPG:] SIG_CREATED D 22 8 00 1700000000 {key}");
        println!("-----BEGIN PGP SIGNATURE-----\n\nZmFrZQ==\n-----END PGP SIGNATURE-----");
        return ExitCode::SUCCESS;
    }
    eprintln!("gpg: unknown command");
    ExitCode::from(2)
}
