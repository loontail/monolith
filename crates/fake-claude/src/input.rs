//! Turns terminal input bytes into keys: UTF-8 text, Enter (`\r`), Ctrl+J (`\n`),
//! Backspace, Esc, Ctrl+C, bracketed pastes, CSI sequences (DA1 replies among them) and
//! OSC strings (the OSC 7501 capability reply). A lone ESC becomes the Esc key once no
//! further byte arrives within 40 ms.

use std::time::{Duration, Instant};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Token {
    Char(char),
    Enter,
    CtrlJ,
    Backspace,
    Tab,
    Esc,
    CtrlC,
    CtrlD,
    Paste(String),
    /// OSC payload between `ESC ]` and the terminator.
    Osc(String),
    /// `CSI ? ... c`.
    Da1Reply(String),
    /// Any other CSI (or SS3) sequence, without the `ESC [` prefix.
    Csi(String),
    Ctrl(u8),
}

const ESC_WAIT: Duration = Duration::from_millis(40);
const SEQ_WAIT: Duration = Duration::from_millis(500);
const PASTE_WAIT: Duration = Duration::from_secs(2);
const PASTE_END: &[u8] = b"\x1b[201~";

#[derive(Debug, Default)]
pub struct Tokenizer {
    buf: Vec<u8>,
    pending_since: Option<Instant>,
    in_paste: bool,
    after_cr: bool,
}

impl Tokenizer {
    pub fn feed(&mut self, bytes: &[u8], now: Instant) -> Vec<Token> {
        self.buf.extend_from_slice(bytes);
        let out = self.parse(false);
        self.pending_since =
            if self.buf.is_empty() && !self.in_paste { None } else { self.pending_since.or(Some(now)) };
        out
    }

    /// When the bytes held back (a lone ESC, a partial sequence, an open paste) expire.
    pub fn deadline(&self) -> Option<Instant> {
        let since = self.pending_since?;
        Some(
            since
                + if self.in_paste {
                    PASTE_WAIT
                } else if self.buf == [0x1b] {
                    ESC_WAIT
                } else {
                    SEQ_WAIT
                },
        )
    }

    /// Releases held-back bytes once their deadline passed (or at once with `force`).
    pub fn expire(&mut self, now: Instant, force: bool) -> Vec<Token> {
        if self.pending_since.is_none() || (!force && self.deadline().is_none_or(|d| now < d)) {
            return Vec::new();
        }
        let mut out = Vec::new();
        if !self.in_paste && self.buf.first() == Some(&0x1b) {
            out.push(Token::Esc);
            self.buf.remove(0);
        }
        out.extend(self.parse(true));
        self.buf.clear();
        self.pending_since = None;
        out
    }

    fn parse(&mut self, force: bool) -> Vec<Token> {
        let mut out = Vec::new();
        let mut i = 0;
        let len = self.buf.len();
        loop {
            if self.in_paste {
                if let Some(pos) = find(&self.buf[i..], PASTE_END) {
                    out.push(Token::Paste(normalize(&self.buf[i..i + pos])));
                    i += pos + PASTE_END.len();
                    self.in_paste = false;
                    continue;
                }
                if force {
                    out.push(Token::Paste(normalize(&self.buf[i..])));
                    i = len;
                    self.in_paste = false;
                }
                break;
            }
            if i >= len {
                break;
            }
            let c = self.buf[i];
            if self.after_cr {
                self.after_cr = false;
                if c == b'\n' {
                    i += 1;
                    continue;
                }
            }
            match c {
                0x1b => {
                    let Some(&n) = self.buf.get(i + 1) else {
                        if force {
                            out.push(Token::Esc);
                            i += 1;
                            continue;
                        }
                        break;
                    };
                    match n {
                        b'[' => {
                            let end = (i + 2..len).take(64).find(|&j| (0x40..=0x7e).contains(&self.buf[j]));
                            match end {
                                Some(j) => {
                                    let seq = String::from_utf8_lossy(&self.buf[i + 2..=j]).into_owned();
                                    i = j + 1;
                                    if seq == "200~" {
                                        self.in_paste = true;
                                    } else if seq.starts_with('?') && seq.ends_with('c') {
                                        out.push(Token::Da1Reply(seq));
                                    } else {
                                        out.push(Token::Csi(seq));
                                    }
                                }
                                None if !force && len - i < 66 => break,
                                None => {
                                    out.push(Token::Esc);
                                    i += 1;
                                }
                            }
                        }
                        b']' => {
                            let mut end = None;
                            let mut j = i + 2;
                            while j < len {
                                if self.buf[j] == 0x07 {
                                    end = Some((j, j + 1));
                                    break;
                                }
                                if self.buf[j] == 0x1b && self.buf.get(j + 1) == Some(&b'\\') {
                                    end = Some((j, j + 2));
                                    break;
                                }
                                j += 1;
                            }
                            match end {
                                Some((stop, next)) => {
                                    out.push(Token::Osc(String::from_utf8_lossy(&self.buf[i + 2..stop]).into_owned()));
                                    i = next;
                                }
                                None if !force && len - i < 8192 => break,
                                None => {
                                    out.push(Token::Esc);
                                    i += 1;
                                }
                            }
                        }
                        b'O' => match self.buf.get(i + 2) {
                            Some(&x) => {
                                out.push(Token::Csi(format!("O{}", x as char)));
                                i += 3;
                            }
                            None if !force => break,
                            None => {
                                out.push(Token::Esc);
                                i += 1;
                            }
                        },
                        _ => {
                            out.push(Token::Esc);
                            i += 1;
                        }
                    }
                }
                b'\r' => {
                    out.push(Token::Enter);
                    i += 1;
                    self.after_cr = true;
                }
                b'\n' => {
                    out.push(Token::CtrlJ);
                    i += 1;
                }
                0x7f | 0x08 => {
                    out.push(Token::Backspace);
                    i += 1;
                }
                b'\t' => {
                    out.push(Token::Tab);
                    i += 1;
                }
                0x03 => {
                    out.push(Token::CtrlC);
                    i += 1;
                }
                0x04 => {
                    out.push(Token::CtrlD);
                    i += 1;
                }
                x if x < 0x20 => {
                    out.push(Token::Ctrl(x));
                    i += 1;
                }
                _ => {
                    let w = match c {
                        0xC0..=0xDF => 2,
                        0xE0..=0xEF => 3,
                        0xF0..=0xF7 => 4,
                        _ => 1,
                    };
                    if i + w > len {
                        if !force {
                            break;
                        }
                        out.push(Token::Char('\u{fffd}'));
                        i = len;
                        continue;
                    }
                    match std::str::from_utf8(&self.buf[i..i + w]).ok().and_then(|s| s.chars().next()) {
                        Some(ch) => {
                            out.push(Token::Char(ch));
                            i += w;
                        }
                        None => {
                            out.push(Token::Char('\u{fffd}'));
                            i += 1;
                        }
                    }
                }
            }
        }
        self.buf.drain(..i.min(self.buf.len()));
        out
    }
}

fn normalize(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).replace("\r\n", "\n").replace('\r', "\n")
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn toks(chunks: &[&[u8]]) -> Vec<Token> {
        let mut t = Tokenizer::default();
        let now = Instant::now();
        let mut out = Vec::new();
        for c in chunks {
            out.extend(t.feed(c, now));
        }
        out.extend(t.expire(now, true));
        out
    }

    #[test]
    fn keys_and_sequences() {
        assert_eq!(
            toks(&[b"h\xc3", b"\xa9\r\n\x7f\x03"]),
            vec![Token::Char('h'), Token::Char('\u{e9}'), Token::Enter, Token::Backspace, Token::CtrlC]
        );
        assert_eq!(toks(&[b"a\nb"]), vec![Token::Char('a'), Token::CtrlJ, Token::Char('b')]);
        assert_eq!(
            toks(&[b"\x1b]7501;?:states=idle\x1b", b"\\\x1b[?62;22c"]),
            vec![Token::Osc("7501;?:states=idle".into()), Token::Da1Reply("?62;22c".into())]
        );
        assert_eq!(toks(&[b"\x1b[A\x1b"]), vec![Token::Csi("A".into()), Token::Esc]);
        assert_eq!(toks(&[b"\x1b[200~x\r\ny\x1b[201~z"]), vec![Token::Paste("x\ny".into()), Token::Char('z')]);
    }

    #[test]
    fn lone_escape_waits_for_its_deadline() {
        let mut t = Tokenizer::default();
        let now = Instant::now();
        assert!(t.feed(b"\x1b", now).is_empty());
        assert!(t.expire(now, false).is_empty());
        assert_eq!(t.expire(now + Duration::from_millis(50), false), vec![Token::Esc]);
        assert!(t.deadline().is_none());
    }
}
