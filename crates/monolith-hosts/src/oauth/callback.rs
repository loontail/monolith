//! The loopback listener the browser comes back to after the host's page: `127.0.0.1` only, one
//! sign-in's port, open until the callback came, the sign-in was cancelled or its time ran out.
//!
//! It answers the callback's path once, with a page that says what to do next, and nothing else
//! but "not found". The state the browser brings is compared in constant time with the one sent;
//! the code is a [`Secret`] at once. Nothing it reads is logged.

use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpListener, TcpStream};
use std::time::{Duration, Instant};

use monolith_git::CancelToken;
use monolith_git::credential::Secret;
use subtle::ConstantTimeEq as _;
use url::form_urlencoded;
use zeroize::Zeroize as _;

use super::{CALLBACK_PATH, OauthError};

/// The longest request head read.
const MAX_HEAD: usize = 8 << 10;
/// How long one connection may take to say its request.
const READ_TIME: Duration = Duration::from_secs(5);
/// How often the listener looks whether the sign-in goes on.
const TICK: Duration = Duration::from_millis(50);

/// What the browser shows once it came back.
const DONE: &str = "You can close this tab and return to Monolith.";
const NOT_FINISHED: &str = "The sign-in was not finished. You can close this tab and return to Monolith.";
const OTHER: &str = "This page belongs to another sign-in. You can close this tab and return to Monolith.";

/// The listener of one sign-in.
pub struct Callback {
    listener: TcpListener,
    port: u16,
}

impl std::fmt::Debug for Callback {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Callback").field("port", &self.port).finish()
    }
}

/// What one connection was.
enum Outcome {
    /// Not the callback: answered "not found", the listener waits on.
    Other,
    Done(Result<Secret, OauthError>),
}

impl Callback {
    /// Listens on `127.0.0.1:<port>`, any free port without one.
    pub fn bind(port: Option<u16>) -> Result<Callback, OauthError> {
        let at = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, port.unwrap_or(0)));
        let listener = TcpListener::bind(at).map_err(|e| match e.kind() {
            std::io::ErrorKind::AddrInUse | std::io::ErrorKind::PermissionDenied => OauthError::Port,
            _ => OauthError::Host(crate::HostError::Unreachable),
        })?;
        let port = listener.local_addr().map_err(|_| OauthError::Port)?.port();
        listener.set_nonblocking(true).map_err(|_| OauthError::Port)?;
        Ok(Callback { listener, port })
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    /// Where the host sends the browser: `http://127.0.0.1:<port>/callback`.
    pub fn redirect_uri(&self) -> String {
        format!("http://127.0.0.1:{}{CALLBACK_PATH}", self.port)
    }

    /// Waits for the browser with `state`; the code it brought. The port closes when this ends,
    /// whatever ended it.
    pub fn wait(self, state: &str, cancel: &CancelToken, until: Instant) -> Result<Secret, OauthError> {
        loop {
            if cancel.is_cancelled() {
                return Err(OauthError::Cancelled);
            }
            if Instant::now() >= until {
                return Err(OauthError::Timeout);
            }
            match self.listener.accept() {
                Ok((stream, peer)) if peer.ip().is_loopback() => match serve(stream, state) {
                    Outcome::Other => {}
                    Outcome::Done(result) => return result,
                },
                Ok(_) => {}
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(TICK),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(_) => return Err(OauthError::Port),
            }
        }
    }
}

/// Reads a request's head: up to its blank line, at most [`MAX_HEAD`].
fn read_head(stream: &mut TcpStream) -> Option<Vec<u8>> {
    let mut head = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        head.extend_from_slice(&chunk[..n]);
        if head.len() > MAX_HEAD {
            head.zeroize();
            return None;
        }
    }
    chunk.zeroize();
    Some(head)
}

/// One connection: the callback's answer, or "not found".
fn serve(mut stream: TcpStream, state: &str) -> Outcome {
    let ready = stream.set_nonblocking(false).is_ok()
        && stream.set_read_timeout(Some(READ_TIME)).is_ok()
        && stream.set_write_timeout(Some(READ_TIME)).is_ok();
    if !ready {
        return Outcome::Other;
    }
    let Some(mut head) = read_head(&mut stream) else {
        respond(&mut stream, 400, "Bad request", None);
        return Outcome::Other;
    };
    let outcome = read_callback(&head, state);
    head.zeroize();
    match &outcome {
        Outcome::Other => respond(&mut stream, 404, "Not found", None),
        Outcome::Done(Ok(_)) => respond(&mut stream, 200, "OK", Some(DONE)),
        Outcome::Done(Err(OauthError::State)) => respond(&mut stream, 400, "Bad request", Some(OTHER)),
        Outcome::Done(Err(_)) => respond(&mut stream, 200, "OK", Some(NOT_FINISHED)),
    }
    outcome
}

/// What a request's head says: the callback's code, its refusal, or another request.
fn read_callback(head: &[u8], state: &str) -> Outcome {
    let line = head.split(|b| *b == b'\n').next().unwrap_or_default();
    let line = std::str::from_utf8(line).unwrap_or_default().trim_end();
    let mut words = line.split(' ');
    let (Some("GET"), Some(target), Some(version)) = (words.next(), words.next(), words.next()) else {
        return Outcome::Other;
    };
    if !version.starts_with("HTTP/1.") {
        return Outcome::Other;
    }
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if path != CALLBACK_PATH {
        return Outcome::Other;
    }
    let (mut code, mut came, mut refused) = (None, None, false);
    for (key, value) in form_urlencoded::parse(query.as_bytes()) {
        match key.as_ref() {
            "code" if code.is_none() => code = Some(value.into_owned()),
            "state" if came.is_none() => came = Some(value.into_owned()),
            "error" => refused = true,
            _ => {}
        }
    }
    let same = came.as_deref().is_some_and(|c| bool::from(c.as_bytes().ct_eq(state.as_bytes())));
    if !same {
        if let Some(c) = code.as_mut() {
            c.zeroize();
        }
        return Outcome::Done(Err(OauthError::State));
    }
    if refused {
        return Outcome::Done(Err(OauthError::Denied));
    }
    match code.filter(|c| !c.is_empty() && c.len() <= 2048 && c.chars().all(|ch| ch.is_ascii_graphic())) {
        Some(code) => Outcome::Done(Ok(Secret::from_typed(code))),
        None => Outcome::Done(Err(OauthError::Answer)),
    }
}

/// The answer: a small English page, or a status alone.
fn respond(stream: &mut TcpStream, status: u16, reason: &str, words: Option<&str>) {
    let body = words.map(page).unwrap_or_default();
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\n\
         Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
    let _ = stream.flush();
}

fn page(words: &str) -> String {
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" \
         content=\"width=device-width\"><title>Monolith</title><style>body{{font:16px/1.5 system-ui,\
         sans-serif;margin:30vh auto 0;max-width:30rem;padding:0 1rem;text-align:center}}@media \
         (prefers-color-scheme:dark){{body{{background:#161618;color:#e8e8ea}}}}</style></head>\
         <body><p>{words}</p></body></html>"
    )
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// A browser's request to the listener; the answer it got.
    fn browse(port: u16, target: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(stream, "GET {target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").unwrap();
        let mut answer = String::new();
        stream.read_to_string(&mut answer).unwrap();
        answer
    }

    fn waiting(state: &'static str) -> (u16, std::thread::JoinHandle<Result<Secret, OauthError>>, CancelToken) {
        let callback = Callback::bind(None).unwrap();
        let port = callback.port();
        assert_eq!(callback.redirect_uri(), format!("http://127.0.0.1:{port}/callback"));
        let cancel = CancelToken::new();
        let c = cancel.clone();
        let wait = std::thread::spawn(move || callback.wait(state, &c, Instant::now() + Duration::from_secs(20)));
        (port, wait, cancel)
    }

    #[test]
    fn the_callback_brings_the_code_once_and_the_port_closes() {
        let (port, wait, _cancel) = waiting("s1");
        let other = browse(port, "/favicon.ico");
        assert!(other.starts_with("HTTP/1.1 404"), "{other}");
        let done = browse(port, "/callback?code=c%2B0de&state=s1");
        assert!(done.starts_with("HTTP/1.1 200"), "{done}");
        assert!(done.contains("You can close this tab and return to Monolith."));
        assert!(done.contains("Cache-Control: no-store") && !done.contains("c+0de"));
        assert_eq!(wait.join().unwrap().unwrap().reveal(), "c+0de");
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err(), "the port is closed");
    }

    #[test]
    fn another_state_or_a_refusal_ends_the_sign_in() {
        let (port, wait, _cancel) = waiting("s1");
        let answer = browse(port, "/callback?code=c&state=s2");
        assert!(answer.starts_with("HTTP/1.1 400") && answer.contains("another sign-in"), "{answer}");
        assert_eq!(wait.join().unwrap().unwrap_err(), OauthError::State);

        let (port, wait, _cancel) = waiting("s1");
        let answer = browse(port, "/callback?error=access_denied&state=s1");
        assert!(answer.contains("was not finished"), "{answer}");
        assert_eq!(wait.join().unwrap().unwrap_err(), OauthError::Denied);

        let (port, wait, _cancel) = waiting("s1");
        browse(port, "/callback?code=c");
        assert_eq!(wait.join().unwrap().unwrap_err(), OauthError::State, "no state is another state");
    }

    #[test]
    fn a_cancel_or_the_time_ends_the_wait() {
        let (_port, wait, cancel) = waiting("s1");
        cancel.cancel();
        assert_eq!(wait.join().unwrap().unwrap_err(), OauthError::Cancelled);
        let callback = Callback::bind(None).unwrap();
        let ended = callback.wait("s", &CancelToken::new(), Instant::now() + Duration::from_millis(60));
        assert_eq!(ended.unwrap_err(), OauthError::Timeout);
    }

    #[test]
    fn a_taken_port_is_said() {
        let taken = Callback::bind(None).unwrap();
        assert_eq!(Callback::bind(Some(taken.port())).unwrap_err(), OauthError::Port);
    }

    #[test]
    fn only_a_get_of_the_callback_counts() {
        for head in ["POST /callback?code=c&state=s HTTP/1.1\r\n\r\n", "GET /callbackx?state=s HTTP/1.1\r\n\r\n", ""] {
            assert!(matches!(read_callback(head.as_bytes(), "s"), Outcome::Other), "{head}");
        }
        let bad = read_callback(b"GET /callback?code=a%0Ab&state=s HTTP/1.1\r\n\r\n", "s");
        assert!(matches!(bad, Outcome::Done(Err(OauthError::Answer))));
    }
}
