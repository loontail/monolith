//! monolith-relay: Monolith's prompt for SSH (docs/design/redesign/plan.md R7a, git.md 6.11).
//!
//! SSH asks an SSH key's passphrase and whether to trust a host it does not know through the
//! program named by `SSH_ASKPASS`, with the question as its one argument; what that program
//! prints is the answer. For an operation the user started, Monolith's git names this program,
//! and gives it in [`ENV`] the loopback port of the window's prompt service and a token that is
//! good for that one operation. The program hands the question over, waits for the user's answer
//! in Monolith's Prompt dialog and prints it. Nothing else.
//!
//! The wire format is this library, so both sides read and write the same thing:
//!
//! ```text
//! MONOLITH-PROMPT 1\n
//! <token: 64 lowercase hex digits>\n
//! <hint: "-" or "confirm">\n
//! <length of the question in bytes>\n
//! <the question, UTF-8>
//! ```
//!
//! answered by `yes <length>\n<answer bytes>` or `no\n`. A question or an answer that is larger
//! than this library takes, or anything else, ends the exchange without an answer.

#![forbid(unsafe_code)]

use std::io::{self, BufRead, Read, Write};

/// `<port>:<token>`: where the prompt service listens, and the operation's token.
pub const ENV: &str = "MONOLITH_PROMPT";
/// What SSH says the question is for (OpenSSH: `confirm` for a yes or no, `none` for a notice
/// that waits for nothing).
pub const HINT_ENV: &str = "SSH_ASKPASS_PROMPT";
/// The first line of a request.
pub const MAGIC: &str = "MONOLITH-PROMPT 1";
/// The longest question taken.
pub const MAX_PROMPT: usize = 8 << 10;
/// The longest answer taken.
pub const MAX_ANSWER: usize = 4 << 10;
/// Hex digits of a token.
pub const TOKEN_LEN: usize = 64;

/// What SSH said the question is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hint {
    /// Text to type: a passphrase, a host key's yes or no.
    Plain,
    /// A yes or no.
    Confirm,
}

impl Hint {
    /// From `SSH_ASKPASS_PROMPT`; `None` for a notice nobody answers.
    pub fn of(value: Option<&str>) -> Option<Hint> {
        match value.map(str::trim) {
            Some(v) if v.eq_ignore_ascii_case("none") => None,
            Some(v) if v.eq_ignore_ascii_case("confirm") => Some(Hint::Confirm),
            _ => Some(Hint::Plain),
        }
    }

    fn word(self) -> &'static str {
        match self {
            Hint::Plain => "-",
            Hint::Confirm => "confirm",
        }
    }
}

/// A question, as the prompt service gets it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Request {
    pub token: String,
    pub hint: Hint,
    pub prompt: String,
}

/// 64 lowercase hex digits.
pub fn is_token(text: &str) -> bool {
    text.len() == TOKEN_LEN && text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The port and the token of [`ENV`]; `None` for anything of another shape.
pub fn parse_env(value: &str) -> Option<(u16, String)> {
    let (port, token) = value.split_once(':')?;
    if port.is_empty() || port.len() > 5 || !port.bytes().all(|b| b.is_ascii_digit()) || !is_token(token) {
        return None;
    }
    let port: u16 = port.parse().ok().filter(|p| *p != 0)?;
    Some((port, token.to_string()))
}

/// The value of [`ENV`].
pub fn env_value(port: u16, token: &str) -> String {
    format!("{port}:{token}")
}

fn bad(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what.to_string())
}

/// One line without its end, at most `max` bytes.
fn line(r: &mut impl BufRead, max: usize) -> io::Result<String> {
    let mut buf = Vec::new();
    r.take(max as u64 + 1).read_until(b'\n', &mut buf)?;
    if buf.last() != Some(&b'\n') || buf.len() > max {
        return Err(bad("not a line"));
    }
    buf.pop();
    String::from_utf8(buf).map_err(|_| bad("not text"))
}

/// Exactly `len` bytes.
fn bytes(r: &mut impl Read, len: usize) -> io::Result<Vec<u8>> {
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf)?;
    Ok(buf)
}

fn length(text: &str, max: usize) -> io::Result<usize> {
    if text.is_empty() || text.len() > 6 || !text.bytes().all(|b| b.is_ascii_digit()) {
        return Err(bad("not a length"));
    }
    let n: usize = text.parse().map_err(|_| bad("not a length"))?;
    if n > max { Err(bad("too long")) } else { Ok(n) }
}

/// Sends a question.
pub fn write_request(w: &mut impl Write, token: &str, hint: Hint, prompt: &str) -> io::Result<()> {
    if !is_token(token) || prompt.len() > MAX_PROMPT {
        return Err(bad("not a request"));
    }
    let head = format!("{MAGIC}\n{token}\n{}\n{}\n", hint.word(), prompt.len());
    w.write_all(head.as_bytes())?;
    w.write_all(prompt.as_bytes())?;
    w.flush()
}

/// Reads a question; anything of another shape is an error.
pub fn read_request(r: &mut impl BufRead) -> io::Result<Request> {
    if line(r, MAGIC.len() + 1)? != MAGIC {
        return Err(bad("not a request"));
    }
    let token = line(r, TOKEN_LEN + 1)?;
    if !is_token(&token) {
        return Err(bad("not a token"));
    }
    let hint = match line(r, 16)?.as_str() {
        "-" => Hint::Plain,
        "confirm" => Hint::Confirm,
        _ => return Err(bad("not a hint")),
    };
    let len = length(&line(r, 8)?, MAX_PROMPT)?;
    let prompt = String::from_utf8(bytes(r, len)?).map_err(|_| bad("not text"))?;
    Ok(Request { token, hint, prompt })
}

/// Sends the user's answer, or that there is none.
pub fn write_answer(w: &mut impl Write, answer: Option<&[u8]>) -> io::Result<()> {
    match answer {
        Some(bytes) if bytes.len() <= MAX_ANSWER && !bytes.contains(&b'\n') => {
            w.write_all(format!("yes {}\n", bytes.len()).as_bytes())?;
            w.write_all(bytes)?;
        }
        Some(_) => return Err(bad("not an answer")),
        None => w.write_all(b"no\n")?,
    }
    w.flush()
}

/// Reads the answer; `None` when there is none.
pub fn read_answer(r: &mut impl BufRead) -> io::Result<Option<Vec<u8>>> {
    let head = line(r, 16)?;
    if head == "no" {
        return Ok(None);
    }
    let len = length(head.strip_prefix("yes ").ok_or_else(|| bad("not an answer"))?, MAX_ANSWER)?;
    let answer = bytes(r, len)?;
    if answer.contains(&b'\n') {
        return Err(bad("not an answer"));
    }
    Ok(Some(answer))
}

/// Overwrites bytes that held a passphrase.
pub fn zero(bytes: &mut [u8]) {
    bytes.fill(0);
    std::hint::black_box(&*bytes);
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    fn token() -> String {
        "ab".repeat(32)
    }

    #[test]
    fn the_environment_names_a_port_and_a_token_or_nothing() {
        assert_eq!(parse_env(&env_value(4321, &token())), Some((4321, token())));
        for bad in [
            String::new(),
            format!("0:{}", token()),
            format!("70000:{}", token()),
            format!("-1:{}", token()),
            format!("12:{}", "AB".repeat(32)),
            format!("12:{}", "ab".repeat(31)),
            format!("12 :{}", token()),
            "12".to_string(),
        ] {
            assert_eq!(parse_env(&bad), None, "{bad}");
        }
    }

    #[test]
    fn a_question_and_its_answer_go_through_as_they_are() {
        let mut wire = Vec::new();
        let prompt = "Enter passphrase for key '/c/Users/<user>/.ssh/id_ed25519': ";
        write_request(&mut wire, &token(), Hint::Plain, prompt).unwrap();
        let got = read_request(&mut wire.as_slice()).unwrap();
        assert_eq!(got, Request { token: token(), hint: Hint::Plain, prompt: prompt.into() });
        let mut wire = Vec::new();
        write_request(&mut wire, &token(), Hint::Confirm, "Allow? ").unwrap();
        assert_eq!(read_request(&mut wire.as_slice()).unwrap().hint, Hint::Confirm);

        let mut answer = Vec::new();
        write_answer(&mut answer, Some(b"s3cret phrase")).unwrap();
        assert_eq!(read_answer(&mut answer.as_slice()).unwrap().as_deref(), Some(&b"s3cret phrase"[..]));
        let mut none = Vec::new();
        write_answer(&mut none, None).unwrap();
        assert_eq!(read_answer(&mut none.as_slice()).unwrap(), None);
        let mut empty = Vec::new();
        write_answer(&mut empty, Some(b"")).unwrap();
        assert_eq!(read_answer(&mut empty.as_slice()).unwrap().as_deref(), Some(&b""[..]));
    }

    #[test]
    fn anything_of_another_shape_is_refused() {
        let ok = format!("{MAGIC}\n{}\n-\n3\nabc", token());
        assert!(read_request(&mut ok.as_bytes()).is_ok());
        for bad in [
            format!("MONOLITH-PROMPT 2\n{}\n-\n3\nabc", token()),
            format!("{MAGIC}\n{}\n-\n3\nabc", "x".repeat(64)),
            format!("{MAGIC}\n{}\nmaybe\n3\nabc", token()),
            format!("{MAGIC}\n{}\n-\n9999999\nabc", token()),
            format!("{MAGIC}\n{}\n-\n{}\n", token(), MAX_PROMPT + 1),
            format!("{MAGIC}\n{}\n-\n5\nabc", token()),
            format!("{MAGIC}\n{}\n-\n-3\nabc", token()),
            format!("{MAGIC}\r\n{}\n-\n3\nabc", token()),
        ] {
            assert!(read_request(&mut bad.as_bytes()).is_err(), "{bad:?}");
        }
        assert!(write_request(&mut Vec::new(), "nope", Hint::Plain, "x").is_err());
        assert!(write_request(&mut Vec::new(), &token(), Hint::Plain, &"x".repeat(MAX_PROMPT + 1)).is_err());
        assert!(write_answer(&mut Vec::new(), Some(b"two\nlines")).is_err());
        assert!(write_answer(&mut Vec::new(), Some(&vec![b'x'; MAX_ANSWER + 1])).is_err());
        for bad in ["maybe\n", "yes 3\nab\n", "yes 3\nab", "yes x\n", "yes 99999\n"] {
            assert!(read_answer(&mut bad.as_bytes()).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn what_ssh_says_of_the_question() {
        assert_eq!(Hint::of(None), Some(Hint::Plain));
        assert_eq!(Hint::of(Some("confirm")), Some(Hint::Confirm));
        assert_eq!(Hint::of(Some("none")), None);
        assert_eq!(Hint::of(Some("other")), Some(Hint::Plain));
    }
}
