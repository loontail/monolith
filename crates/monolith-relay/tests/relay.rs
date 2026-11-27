//! The program as SSH starts it: one question as its argument, the prompt service's port and the
//! operation's token in its environment.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::io::BufReader;
use std::net::TcpListener;
use std::process::{Command, Output, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use monolith_relay::{ENV, HINT_ENV, Hint, Request, env_value, read_request, write_answer};

const RELAY: &str = env!("CARGO_BIN_EXE_monolith-relay");

fn token() -> String {
    "c0".repeat(32)
}

/// A prompt service that takes one question and answers it with `answer`.
fn service(answer: Option<&'static str>) -> (u16, mpsc::Receiver<Request>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        let request = read_request(&mut BufReader::new(&stream)).unwrap();
        tx.send(request).unwrap();
        write_answer(&mut &stream, answer.map(str::as_bytes)).unwrap();
    });
    (port, rx)
}

fn relay(args: &[&str], env: &[(&str, String)]) -> Output {
    let mut cmd = Command::new(RELAY);
    cmd.args(args).env_remove(ENV).env_remove(HINT_ENV).stdin(Stdio::null());
    for (k, v) in env {
        cmd.env(k, v);
    }
    cmd.output().unwrap()
}

#[test]
fn the_question_reaches_the_service_and_the_answer_is_printed() {
    let (port, asked) = service(Some("correct horse"));
    let question = "Enter passphrase for key '/c/Users/<user>/.ssh/id_ed25519': ";
    let out = relay(&[question], &[(ENV, env_value(port, &token()))]);
    assert!(out.status.success());
    assert_eq!(out.stdout, b"correct horse\n");
    assert!(out.stderr.is_empty(), "it prints nothing else");
    let got = asked.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(got, Request { token: token(), hint: Hint::Plain, prompt: question.into() });
}

#[test]
fn no_answer_is_no() {
    let (port, asked) = service(None);
    let out = relay(
        &["Are you sure you want to continue connecting (yes/no/[fingerprint])? "],
        &[(ENV, env_value(port, &token())), (HINT_ENV, "confirm".into())],
    );
    assert_eq!(out.status.code(), Some(1));
    assert!(out.stdout.is_empty() && out.stderr.is_empty());
    assert_eq!(asked.recv_timeout(Duration::from_secs(5)).unwrap().hint, Hint::Confirm);
}

#[test]
fn without_a_service_or_its_token_nothing_is_asked() {
    // Nobody listens there.
    let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let out = relay(&["Enter passphrase: "], &[(ENV, env_value(free, &token()))]);
    assert_eq!(out.status.code(), Some(1));
    for env in [String::new(), "12".into(), format!("12:{}", "zz".repeat(32))] {
        let out = relay(&["Enter passphrase: "], &[(ENV, env)]);
        assert_eq!(out.status.code(), Some(1));
        assert!(out.stdout.is_empty());
    }
    assert_eq!(relay(&["Enter passphrase: "], &[]).status.code(), Some(1));
    // One question, or none at all.
    let (port, _) = service(Some("x"));
    assert_eq!(relay(&["a", "b"], &[(ENV, env_value(port, &token()))]).status.code(), Some(1));
    assert_eq!(relay(&[], &[(ENV, env_value(port, &token()))]).status.code(), Some(1));
}

#[test]
fn a_notice_waits_for_nothing() {
    let out = relay(
        &["Confirm user presence for key ED25519-SK SHA256:x"],
        &[(ENV, env_value(1, &token())), (HINT_ENV, "none".into())],
    );
    assert!(out.status.success());
    assert!(out.stdout.is_empty());
}

#[test]
fn a_service_that_goes_away_is_no_answer() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        let _ = read_request(&mut BufReader::new(&stream));
        drop(stream);
    });
    let out = relay(&["Enter passphrase: "], &[(ENV, env_value(port, &token()))]);
    assert_eq!(out.status.code(), Some(1));
    assert!(out.stdout.is_empty());
}
