//! Streaming filter for the terminal output (ported from spikes/pty-probe/src/scan.rs).
//!
//! It forwards every byte unchanged, in order, except the OSC 7501 capability probe, which
//! it removes. On the way it reports OSC 0/1/2 titles, BEL outside strings, OSC 7501
//! reports and the probe. It works across arbitrary chunk boundaries and never buffers
//! more than one OSC of at most [`MAX_OSC_PAYLOAD`] bytes:
//!
//! - an OSC (`ESC ]`) is held until its terminator (BEL or `ESC \`), because a probe must
//!   not reach the emulator; it is then dropped (probe) or forwarded verbatim;
//! - an OSC whose payload grows past the cap is forwarded as it arrives and not parsed;
//! - an OSC ended by CAN, SUB or another escape is forwarded and not parsed;
//! - DCS, SOS, PM and APC strings are forwarded as they arrive; a BEL inside them is not
//!   a bell;
//! - 8-bit C1 controls are not interpreted: the stream is UTF-8, where 0x9B or 0x9D are
//!   continuation bytes (ConPTY emits 7-bit sequences).

use crate::StatusReport;
use crate::osc7501::{self, Osc7501};

/// The largest OSC payload (the bytes between `ESC ]` and the terminator) that is parsed.
/// Larger ones are passed through untouched. The OSC 7501 spec caps a report at 4096 bytes.
pub(crate) const MAX_OSC_PAYLOAD: usize = 4096;

const BEL: u8 = 0x07;
const ESC: u8 = 0x1b;
const CAN: u8 = 0x18;
const SUB: u8 = 0x1a;

/// Something the filter found in the output.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Found {
    Title(String),
    Bell,
    Status(StatusReport),
    /// The OSC 7501 capability probe (removed from the output).
    Probe,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum State {
    Ground,
    /// `held` = `ESC`.
    Esc,
    /// `held` = `ESC ]` + payload.
    Osc,
    /// `held` = `ESC ]` + payload + `ESC`.
    OscEsc,
    /// Forwarding an oversized OSC; `held` is empty.
    OscOverflow,
    /// `held` = `ESC` inside an oversized OSC.
    OscOverflowEsc,
    /// Forwarding a DCS, SOS, PM or APC string; `held` is empty.
    Str,
    /// `held` = `ESC` inside such a string.
    StrEsc,
}

pub(crate) struct Filter {
    state: State,
    held: Vec<u8>,
}

impl Default for Filter {
    fn default() -> Self {
        Filter::new()
    }
}

impl Filter {
    pub(crate) fn new() -> Filter {
        Filter { state: State::Ground, held: Vec::new() }
    }

    /// Filters one chunk: appends the bytes to forward to `out` and what was found to `found`.
    pub(crate) fn feed(&mut self, input: &[u8], out: &mut Vec<u8>, found: &mut Vec<Found>) {
        let mut i = 0;
        while i < input.len() {
            if self.state == State::Ground {
                // Fast path: copy plain text up to the next ESC or BEL.
                let rest = &input[i..];
                let n = rest.iter().position(|&b| b == ESC || b == BEL).unwrap_or(rest.len());
                out.extend_from_slice(&rest[..n]);
                i += n;
                if i == input.len() {
                    break;
                }
            }
            let b = input[i];
            i += 1;
            self.step(b, out, found);
        }
    }

    /// End of the stream: forwards whatever is still held (an unterminated sequence).
    pub(crate) fn finish(&mut self, out: &mut Vec<u8>) {
        self.flush_held(out);
        self.state = State::Ground;
    }

    fn step(&mut self, b: u8, out: &mut Vec<u8>, found: &mut Vec<Found>) {
        match self.state {
            State::Ground => match b {
                ESC => {
                    self.held.push(ESC);
                    self.state = State::Esc;
                }
                BEL => {
                    out.push(BEL);
                    found.push(Found::Bell);
                }
                _ => out.push(b),
            },
            State::Esc => self.after_esc(b, out, found),
            State::Osc => match b {
                BEL => {
                    self.held.push(b);
                    self.finish_osc(1, out, found);
                }
                ESC => {
                    self.held.push(ESC);
                    self.state = State::OscEsc;
                }
                CAN | SUB => {
                    self.held.push(b);
                    self.flush_held(out);
                    self.state = State::Ground;
                }
                _ => {
                    self.held.push(b);
                    if self.held.len() - 2 > MAX_OSC_PAYLOAD {
                        self.flush_held(out);
                        self.state = State::OscOverflow;
                    }
                }
            },
            State::OscEsc => {
                if b == b'\\' {
                    self.held.push(b);
                    self.finish_osc(2, out, found);
                } else {
                    // Another escape ends the OSC unterminated: forward it unparsed, keep the
                    // new ESC and continue with this byte.
                    self.held.pop();
                    self.flush_held(out);
                    self.held.push(ESC);
                    self.after_esc(b, out, found);
                }
            }
            State::OscOverflow => match b {
                BEL | CAN | SUB => {
                    out.push(b);
                    self.state = State::Ground;
                }
                ESC => {
                    self.held.push(ESC);
                    self.state = State::OscOverflowEsc;
                }
                _ => out.push(b),
            },
            State::Str => match b {
                CAN | SUB => {
                    out.push(b);
                    self.state = State::Ground;
                }
                ESC => {
                    self.held.push(ESC);
                    self.state = State::StrEsc;
                }
                _ => out.push(b),
            },
            State::OscOverflowEsc | State::StrEsc => {
                if b == b'\\' {
                    self.held.push(b);
                    self.flush_held(out);
                    self.state = State::Ground;
                } else {
                    self.after_esc(b, out, found);
                }
            }
        }
    }

    /// The byte after an `ESC` (held).
    fn after_esc(&mut self, b: u8, out: &mut Vec<u8>, found: &mut Vec<Found>) {
        match b {
            b']' => {
                self.held.push(b);
                self.state = State::Osc;
            }
            b'P' | b'X' | b'^' | b'_' => {
                self.held.push(b);
                self.flush_held(out);
                self.state = State::Str;
            }
            ESC => {
                // The first ESC was cancelled by the second; forward it, hold the new one.
                out.push(ESC);
                self.state = State::Esc;
            }
            _ => {
                self.held.push(b);
                self.flush_held(out);
                self.state = State::Ground;
                if b == BEL {
                    found.push(Found::Bell);
                }
            }
        }
    }

    /// A complete OSC is held (`ESC ]` + payload + terminator of `term_len` bytes).
    fn finish_osc(&mut self, term_len: usize, out: &mut Vec<u8>, found: &mut Vec<Found>) {
        self.state = State::Ground;
        let end = self.held.len() - term_len;
        let payload = &self.held[2..end];
        let (number, body) = match payload.iter().position(|&b| b == b';') {
            Some(p) => (&payload[..p], Some(&payload[p + 1..])),
            None => (payload, None),
        };
        match (number, body) {
            (osc7501::OSC_NUMBER, Some(body)) => match osc7501::classify(body) {
                Osc7501::Probe => {
                    self.held.clear();
                    found.push(Found::Probe);
                    return;
                }
                Osc7501::Report(report) => found.push(Found::Status(report)),
                Osc7501::Invalid => {}
            },
            (b"0" | b"1" | b"2", Some(body)) => found.push(Found::Title(sanitize_title(body))),
            _ => {}
        }
        self.flush_held(out);
    }

    fn flush_held(&mut self, out: &mut Vec<u8>) {
        out.extend_from_slice(&self.held);
        self.held.clear();
    }
}

/// Title text is untrusted plain text: lossy UTF-8 without control characters (C0, DEL, C1).
pub(crate) fn sanitize_title(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).chars().filter(|c| !c.is_control()).collect()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn run(chunks: &[&[u8]]) -> (Vec<u8>, Vec<Found>) {
        let mut f = Filter::new();
        let (mut out, mut found) = (Vec::new(), Vec::new());
        for c in chunks {
            f.feed(c, &mut out, &mut found);
        }
        f.finish(&mut out);
        (out, found)
    }

    /// Feeds `input` split at every position (two chunks) and byte by byte, and checks that
    /// every split gives the same result as one chunk.
    fn all_splits(input: &[u8]) -> (Vec<u8>, Vec<Found>) {
        let whole = run(&[input]);
        for cut in 0..=input.len() {
            assert_eq!(run(&[&input[..cut], &input[cut..]]), whole, "split at {cut}");
        }
        let bytes: Vec<&[u8]> = input.chunks(1).collect();
        assert_eq!(run(&bytes), whole, "byte by byte");
        whole
    }

    fn report(pairs: &[(&str, &str)]) -> Found {
        Found::Status(StatusReport { pairs: pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect() })
    }

    #[test]
    fn plain_text_passes_through() {
        let input = "hello \u{2714} world\r\n\x1b[31mred\x1b[0m".as_bytes();
        assert_eq!(all_splits(input), (input.to_vec(), vec![]));
    }

    #[test]
    fn probe_is_removed_with_either_terminator() {
        assert_eq!(all_splits(b"a\x1b]7501;?\x1b\\b"), (b"ab".to_vec(), vec![Found::Probe]));
        assert_eq!(all_splits(b"a\x1b]7501;?\x07b"), (b"ab".to_vec(), vec![Found::Probe]));
        // The probe followed by DA1 in the same chunk: DA1 stays for the emulator.
        assert_eq!(all_splits(b"\x1b]7501;?\x1b\\\x1b[c"), (b"\x1b[c".to_vec(), vec![Found::Probe]));
    }

    #[test]
    fn other_osc_7501_forms_are_forwarded() {
        for input in [&b"\x1b]7501;?x\x1b\\"[..], b"\x1b]7501\x07", b"\x1b]75010;?\x07", b"\x1b]7501;\x07"] {
            assert_eq!(all_splits(input), (input.to_vec(), vec![]), "{input:?}");
        }
    }

    #[test]
    fn reports_are_parsed_and_forwarded() {
        let input = b"\x1b]7501;state=blocked:kind=permission\x1b\\";
        assert_eq!(all_splits(input), (input.to_vec(), vec![report(&[("state", "blocked"), ("kind", "permission")])]));
        let invalid = b"\x1b]7501;STATE=working\x07";
        assert_eq!(all_splits(invalid), (invalid.to_vec(), vec![]));
    }

    #[test]
    fn titles_are_reported_without_control_characters() {
        let input = "\x1b]0;one\x07\x1b]1;two\x1b\\\x1b]2;thr\u{85}ee \u{2714}\x07".as_bytes();
        let (out, found) = all_splits(input);
        assert_eq!(out, input);
        assert_eq!(
            found,
            vec![Found::Title("one".into()), Found::Title("two".into()), Found::Title("three \u{2714}".into())]
        );
        // OSC 0 without a text, other OSC numbers.
        assert_eq!(all_splits(b"\x1b]0\x07\x1b]8;;x\x07\x1b]52;c;YQ==\x07").1, vec![]);
        assert_eq!(all_splits(b"\x1b]2;\x07").1, vec![Found::Title(String::new())]);
    }

    #[test]
    fn bell_only_outside_strings() {
        assert_eq!(all_splits(b"a\x07b").1, vec![Found::Bell]);
        // BEL terminates the OSC; it is not a bell.
        assert_eq!(all_splits(b"\x1b]8;;\x07").1, vec![]);
        // BEL inside DCS / APC / PM / SOS is not a bell.
        for input in [&b"\x1bPq\x07x\x1b\\"[..], b"\x1b_G\x07\x1b\\", b"\x1b^\x07\x1b\\", b"\x1bX\x07\x1b\\"] {
            assert_eq!(all_splits(input), (input.to_vec(), vec![]), "{input:?}");
        }
        // After the string ends, BEL is a bell again.
        assert_eq!(all_splits(b"\x1bPq\x1b\\\x07").1, vec![Found::Bell]);
        // ESC BEL rings too.
        assert_eq!(all_splits(b"\x1b\x07").1, vec![Found::Bell]);
    }

    #[test]
    fn oversized_osc_passes_through_unparsed() {
        let mut input = b"\x1b]0;".to_vec();
        input.extend(std::iter::repeat_n(b'x', MAX_OSC_PAYLOAD + 10));
        input.extend_from_slice(b"\x07\x07\x1b]7501;?\x1b\\");
        let (out, found) = run(&[&input]);
        // The title is not reported; the BEL after it rings; the following probe still works.
        assert_eq!(found, vec![Found::Bell, Found::Probe]);
        assert_eq!(out, input[..input.len() - b"\x1b]7501;?\x1b\\".len()]);
        // Same in small chunks.
        let chunks: Vec<&[u8]> = input.chunks(7).collect();
        assert_eq!(run(&chunks), (out, found));
    }

    #[test]
    fn the_largest_parsed_osc_is_exactly_the_cap() {
        let mut input = b"\x1b]".to_vec();
        input.extend_from_slice(b"0;");
        input.extend(std::iter::repeat_n(b'x', MAX_OSC_PAYLOAD - 2));
        input.push(BEL);
        let (out, found) = run(&[&input]);
        assert_eq!(out, input);
        assert_eq!(found, vec![Found::Title("x".repeat(MAX_OSC_PAYLOAD - 2))]);
        let mut over = input.clone();
        over.insert(4, b'x');
        assert_eq!(run(&[&over]), (over.clone(), vec![]));
    }

    #[test]
    fn oversized_probe_lookalike_is_not_a_probe() {
        let mut input = b"\x1b]7501;".to_vec();
        input.extend(std::iter::repeat_n(b'?', MAX_OSC_PAYLOAD));
        input.extend_from_slice(b"\x1b\\");
        assert_eq!(run(&[&input]), (input.clone(), vec![]));
    }

    #[test]
    fn interrupted_osc_is_forwarded_unparsed() {
        // CAN aborts.
        assert_eq!(all_splits(b"\x1b]7501;?\x18x"), (b"\x1b]7501;?\x18x".to_vec(), vec![]));
        // Another escape ends the OSC; the new sequence is handled normally.
        assert_eq!(all_splits(b"\x1b]0;t\x1b[1m\x1b]7501;?\x07"), (b"\x1b]0;t\x1b[1m".to_vec(), vec![Found::Probe]));
        // ESC ESC ] starts an OSC after a cancelled escape.
        assert_eq!(all_splits(b"\x1b\x1b]7501;?\x07z"), (b"\x1bz".to_vec(), vec![Found::Probe]));
    }

    #[test]
    fn unterminated_sequences_are_flushed_at_the_end() {
        assert_eq!(run(&[b"abc\x1b]7501;?"]), (b"abc\x1b]7501;?".to_vec(), vec![]));
        assert_eq!(run(&[b"abc\x1b"]), (b"abc\x1b".to_vec(), vec![]));
    }

    #[test]
    fn csi_and_other_escapes_pass_through() {
        let input = b"\x1b[?2004h\x1b[6n\x1b[c\x1b(B\x1b7\x1b8\x1b]10;?\x1b\\";
        assert_eq!(all_splits(input), (input.to_vec(), vec![]));
    }

    #[test]
    fn mixed_stream() {
        let input = b"x\x1b]0;claude\x07\x1b]7501;?\x1b\\\x1b[c\x07\x1b]7501;state=working\x1b\\y";
        let (out, found) = all_splits(input);
        assert_eq!(out, b"x\x1b]0;claude\x07\x1b[c\x07\x1b]7501;state=working\x1b\\y");
        assert_eq!(
            found,
            vec![Found::Title("claude".into()), Found::Probe, Found::Bell, report(&[("state", "working")])]
        );
    }

    #[test]
    fn held_bytes_never_exceed_the_cap() {
        let mut f = Filter::new();
        let (mut out, mut found) = (Vec::new(), Vec::new());
        f.feed(b"\x1b]0;", &mut out, &mut found);
        for _ in 0..100 {
            f.feed(&[b'x'; 1000], &mut out, &mut found);
            assert!(f.held.len() <= MAX_OSC_PAYLOAD + 3);
        }
    }
}
