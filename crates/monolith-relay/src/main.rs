//! `monolith-relay <question>`: SSH's `SSH_ASKPASS` for an operation the user started in
//! Monolith (docs/design/redesign/plan.md R7a). It hands the question to the prompt service named
//! by `MONOLITH_PROMPT`, prints the user's answer and exits 0; without an answer it prints
//! nothing and exits 1, which SSH takes as "no".
//!
//! It reads only `MONOLITH_PROMPT` and `SSH_ASKPASS_PROMPT`, talks only to 127.0.0.1, starts
//! nothing, writes no file and never prints anything but the answer: no log, no stderr. A notice
//! SSH shows while it waits for a security key (`SSH_ASKPASS_PROMPT=none`) has nothing to answer
//! and ends at once.

#![forbid(unsafe_code)]

use std::io::{BufReader, Write};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpStream};
use std::time::Duration;

use monolith_relay::{ENV, HINT_ENV, Hint, parse_env, read_answer, write_request, zero};

/// How long the prompt service may take to take the call.
const CONNECT: Duration = Duration::from_secs(2);
/// How long the user may take to answer.
const ANSWER: Duration = Duration::from_secs(15 * 60);

fn main() {
    // A panic message would reach git's output.
    std::panic::set_hook(Box::new(|_| {}));
    let code = std::panic::catch_unwind(run).unwrap_or(1);
    std::process::exit(code);
}

fn run() -> i32 {
    let mut args = std::env::args_os().skip(1);
    let (Some(question), None) = (args.next(), args.next()) else { return 1 };
    let question = question.to_string_lossy().into_owned();
    let hint = std::env::var(HINT_ENV).ok();
    let Some(hint) = Hint::of(hint.as_deref()) else { return 0 };
    let Some((port, token)) = std::env::var(ENV).ok().as_deref().and_then(parse_env) else { return 1 };
    match ask(port, &token, hint, &question) {
        Some(mut answer) => {
            let mut out = std::io::stdout().lock();
            let printed = out.write_all(&answer).and_then(|()| out.write_all(b"\n")).and_then(|()| out.flush());
            zero(&mut answer);
            if printed.is_ok() { 0 } else { 1 }
        }
        None => 1,
    }
}

fn ask(port: u16, token: &str, hint: Hint, question: &str) -> Option<Vec<u8>> {
    let addr = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port));
    let mut stream = TcpStream::connect_timeout(&addr, CONNECT).ok()?;
    stream.set_nodelay(true).ok()?;
    stream.set_write_timeout(Some(CONNECT)).ok()?;
    stream.set_read_timeout(Some(ANSWER)).ok()?;
    write_request(&mut stream, token, hint, question).ok()?;
    read_answer(&mut BufReader::new(stream)).ok().flatten()
}
