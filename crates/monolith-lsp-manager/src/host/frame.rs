//! `Content-Length` framing over a byte stream, as LSP (and DAP) define it:
//!
//! ```text
//! Content-Length: <n>\r\n
//! [other headers]\r\n
//! \r\n
//! <n bytes>
//! ```
//!
//! Kept generic for debug adapters, which use the same framing. The reader enforces a header
//! cap and a body cap, so a misbehaving server cannot make Monolith allocate without bound.

use std::io::{self, BufRead, Write};

/// The header block's cap (the headers of one message together).
pub const MAX_HEADER: usize = 8 << 10;

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum FrameError {
    #[error("a message header is missing Content-Length")]
    NoLength,
    #[error("a message header is malformed")]
    BadHeader,
    #[error("a message of {0} bytes is larger than the cap")]
    TooLarge(usize),
    #[error("the stream ended inside a message")]
    Truncated,
    #[error("reading the stream failed: {0}")]
    Io(String),
}

impl FrameError {
    pub fn code(&self) -> &'static str {
        match self {
            FrameError::NoLength | FrameError::BadHeader => "badHeader",
            FrameError::TooLarge(_) => "messageTooLarge",
            FrameError::Truncated => "truncated",
            FrameError::Io(_) => "io",
        }
    }
}

/// Writes one framed message.
pub fn write_frame(w: &mut dyn Write, body: &[u8]) -> io::Result<()> {
    let header = format!("Content-Length: {}\r\n\r\n", body.len());
    w.write_all(header.as_bytes())?;
    w.write_all(body)?;
    w.flush()
}

/// Reads framed messages from `R`.
pub struct FrameReader<R> {
    inner: R,
    max_body: usize,
}

impl<R: BufRead> FrameReader<R> {
    pub fn new(inner: R, max_body: usize) -> FrameReader<R> {
        FrameReader { inner, max_body }
    }

    /// The next message body; `Ok(None)` at a clean end of the stream (between messages).
    pub fn next_message(&mut self) -> Result<Option<Vec<u8>>, FrameError> {
        let mut header_bytes = 0usize;
        let mut length: Option<usize> = None;
        let mut first = true;
        loop {
            let mut line = Vec::new();
            let n = read_line_capped(&mut self.inner, &mut line, MAX_HEADER - header_bytes.min(MAX_HEADER))?;
            if n == 0 {
                return if first { Ok(None) } else { Err(FrameError::Truncated) };
            }
            first = false;
            header_bytes += n;
            if header_bytes > MAX_HEADER {
                return Err(FrameError::BadHeader);
            }
            if !line.ends_with(b"\n") {
                return Err(FrameError::Truncated);
            }
            let text = std::str::from_utf8(&line).map_err(|_| FrameError::BadHeader)?;
            let text = text.trim_end_matches(['\r', '\n']);
            if text.is_empty() {
                break;
            }
            let (name, value) = text.split_once(':').ok_or(FrameError::BadHeader)?;
            if name.trim().eq_ignore_ascii_case("content-length") {
                let n: usize = value.trim().parse().map_err(|_| FrameError::BadHeader)?;
                length = Some(n);
            }
        }
        let length = length.ok_or(FrameError::NoLength)?;
        if length > self.max_body {
            return Err(FrameError::TooLarge(length));
        }
        let mut body = vec![0u8; length];
        self.inner.read_exact(&mut body).map_err(|e| match e.kind() {
            io::ErrorKind::UnexpectedEof => FrameError::Truncated,
            _ => FrameError::Io(e.to_string()),
        })?;
        Ok(Some(body))
    }
}

/// Reads up to and including `\n`, at most `cap` bytes (more is a malformed header).
fn read_line_capped(r: &mut dyn BufRead, out: &mut Vec<u8>, cap: usize) -> Result<usize, FrameError> {
    let mut total = 0;
    loop {
        let buf = match r.fill_buf() {
            Ok(b) => b,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(FrameError::Io(e.to_string())),
        };
        if buf.is_empty() {
            return Ok(total);
        }
        let (take, done) = match buf.iter().position(|&b| b == b'\n') {
            Some(i) => (i + 1, true),
            None => (buf.len(), false),
        };
        if total + take > cap {
            return Err(FrameError::BadHeader);
        }
        out.extend_from_slice(&buf[..take]);
        r.consume(take);
        total += take;
        if done {
            return Ok(total);
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn reader(bytes: &[u8], max: usize) -> FrameReader<&[u8]> {
        FrameReader::new(bytes, max)
    }

    #[test]
    fn frames_round_trip_in_order() {
        let mut buf = Vec::new();
        write_frame(&mut buf, br#"{"a":1}"#).unwrap();
        write_frame(&mut buf, "{\"text\":\"ü\"}".as_bytes()).unwrap();
        write_frame(&mut buf, b"").unwrap();
        let mut r = reader(&buf, 1 << 20);
        assert_eq!(r.next_message().unwrap().unwrap(), br#"{"a":1}"#);
        assert_eq!(r.next_message().unwrap().unwrap(), "{\"text\":\"ü\"}".as_bytes());
        assert_eq!(r.next_message().unwrap().unwrap(), b"");
        assert_eq!(r.next_message().unwrap(), None);
    }

    #[test]
    fn headers_are_tolerant_but_capped() {
        let msg = b"content-length:  3\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\nabc";
        assert_eq!(reader(msg, 10).next_message().unwrap().unwrap(), b"abc");
        // LF-only line ends.
        assert_eq!(reader(b"Content-Length: 2\n\nhi", 10).next_message().unwrap().unwrap(), b"hi");
        assert_eq!(reader(b"Content-Type: x\r\n\r\nabc", 10).next_message(), Err(FrameError::NoLength));
        assert_eq!(reader(b"Content-Length: x\r\n\r\n", 10).next_message(), Err(FrameError::BadHeader));
        assert_eq!(reader(b"garbage\r\n\r\n", 10).next_message(), Err(FrameError::BadHeader));
        assert_eq!(reader(b"Content-Length: 11\r\n\r\nabc", 10).next_message(), Err(FrameError::TooLarge(11)));
        assert_eq!(reader(b"Content-Length: 5\r\n\r\nabc", 10).next_message(), Err(FrameError::Truncated));
        assert_eq!(reader(b"Content-Length: 5\r\n", 10).next_message(), Err(FrameError::Truncated));
        let huge = format!("X-Pad: {}\r\nContent-Length: 1\r\n\r\na", "p".repeat(MAX_HEADER));
        assert_eq!(reader(huge.as_bytes(), 10).next_message(), Err(FrameError::BadHeader));
    }
}
