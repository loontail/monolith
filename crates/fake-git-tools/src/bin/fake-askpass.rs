//! A stand-in for the window that asks an SSH passphrase: it answers `FAKE_ASKPASS_ANSWER`, or
//! nothing (an empty passphrase), and notes the question in `FAKE_ASKPASS_LOG`.

use std::io::Write;

fn main() {
    let question = std::env::args().skip(1).collect::<Vec<_>>().join(" ");
    if let Some(log) = std::env::var_os("FAKE_ASKPASS_LOG")
        && let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(log)
    {
        let _ = writeln!(f, "{question}");
    }
    println!("{}", std::env::var("FAKE_ASKPASS_ANSWER").unwrap_or_default());
}
