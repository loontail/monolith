//! Terminal queries removed from replayed output (review finding: a re-attached view
//! answered the queries in up to 2 MiB of replayed scrollback into the live CLI).
//!
//! When a view re-attaches, the host replays its scrollback to the emulator. That output
//! still holds the queries the program sent long ago (device attributes, cursor and status
//! reports, colour queries, mode and keyboard-protocol queries, XTVERSION, DECRQSS ...).
//! The emulator would answer them again, and the answers would reach the running program
//! as input nobody caused. [`QueryFilter`] passes every rendering sequence and drops the
//! queries; live output is never filtered (the emulator must answer live queries, ADR 0003
//! T7).
//!
//! The filter is a small streaming VT scanner (7-bit `ESC [`, `ESC ]`, `ESC P` and their
//! C1 forms U+009B, U+009D, U+0090 in UTF-8). Long strings that are not queries pass
//! unchanged once they are known not to be one; an unfinished sequence at the end of a
//! replay stays held until [`QueryFilter::feed_until_ground`] sees its end in the live
//! output, so a query split across the replay boundary is dropped too.

/// Longest CSI sequence held before it is passed unparsed (queries are short).
const MAX_CSI: usize = 64;
/// Longest OSC body held while deciding; longer strings are not queries.
const MAX_OSC: usize = 4096;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum State {
    Ground,
    /// After ESC.
    Esc,
    /// After 0xC2 in the ground state (a C1 control may follow).
    C2,
    /// Inside a CSI sequence (held).
    Csi,
    /// Inside an OSC string (held while deciding).
    Osc,
    /// Inside an OSC or DCS string that is dropped (a query).
    DropString,
    /// Inside an OSC or DCS string that passes (not a query).
    PassString,
    /// Inside a DCS string, deciding on its first bytes (held).
    Dcs,
}

/// Where a string state stands with its terminator (BEL, ESC \, or C1 ST in UTF-8).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
enum Term {
    #[default]
    None,
    /// Saw ESC inside the string.
    Esc,
    /// Saw 0xC2 inside the string (0x9C would be ST).
    C2,
}

/// A streaming query filter for replayed terminal output.
#[derive(Clone, Debug)]
pub struct QueryFilter {
    state: State,
    term: Term,
    /// Bytes of the sequence being decided, introducer included.
    held: Vec<u8>,
    /// Length of the introducer at the start of `held` (2 for `ESC [`, `C2 9B`, ...).
    intro: usize,
}

impl Default for QueryFilter {
    fn default() -> Self {
        QueryFilter::new()
    }
}

impl QueryFilter {
    pub fn new() -> QueryFilter {
        QueryFilter { state: State::Ground, term: Term::None, held: Vec::new(), intro: 0 }
    }

    /// True between sequences (nothing held, no string open).
    pub fn is_ground(&self) -> bool {
        self.state == State::Ground
    }

    /// Filters `input` into `out`.
    pub fn feed(&mut self, input: &[u8], out: &mut Vec<u8>) {
        for &b in input {
            self.step(b, out);
        }
    }

    /// Filters `input` until the filter is back between sequences; returns how many bytes
    /// it consumed. The caller passes the rest unfiltered (live output).
    pub fn feed_until_ground(&mut self, input: &[u8], out: &mut Vec<u8>) -> usize {
        for (i, &b) in input.iter().enumerate() {
            if self.is_ground() {
                return i;
            }
            self.step(b, out);
        }
        input.len()
    }

    fn start(&mut self, state: State, intro: &[u8]) {
        self.state = state;
        self.term = Term::None;
        self.held.clear();
        self.held.extend_from_slice(intro);
        self.intro = intro.len();
    }

    fn ground(&mut self) {
        self.state = State::Ground;
        self.term = Term::None;
        self.held.clear();
        self.intro = 0;
    }

    fn flush(&mut self, out: &mut Vec<u8>) {
        out.append(&mut self.held);
    }

    fn step(&mut self, b: u8, out: &mut Vec<u8>) {
        match self.state {
            State::Ground => match b {
                0x1b => self.start(State::Esc, &[0x1b]),
                0xc2 => self.start(State::C2, &[0xc2]),
                _ => out.push(b),
            },
            State::C2 => match b {
                0x9b => self.start(State::Csi, &[0xc2, 0x9b]),
                0x9d => self.start(State::Osc, &[0xc2, 0x9d]),
                0x90 => self.start(State::Dcs, &[0xc2, 0x90]),
                _ => {
                    out.push(0xc2);
                    self.ground();
                    self.step(b, out);
                }
            },
            State::Esc => match b {
                b'[' => self.start(State::Csi, b"\x1b["),
                b']' => self.start(State::Osc, b"\x1b]"),
                b'P' => self.start(State::Dcs, b"\x1bP"),
                // DECID: the old form of DA1.
                b'Z' => self.ground(),
                0x1b => {
                    out.push(0x1b);
                    self.start(State::Esc, &[0x1b]);
                }
                _ => {
                    out.extend_from_slice(&[0x1b, b]);
                    self.ground();
                }
            },
            State::Csi => {
                self.held.push(b);
                match b {
                    0x40..=0x7e => {
                        if !is_csi_query(&self.held[self.intro..]) {
                            self.flush(out);
                        }
                        self.ground();
                    }
                    0x20..=0x3f if self.held.len() <= MAX_CSI => {}
                    _ => {
                        // Not a well-formed short CSI (or a control inside): pass it.
                        self.flush(out);
                        self.ground();
                    }
                }
            }
            State::Osc => {
                if let Some(end) = self.string_end(b) {
                    self.held.push(b);
                    let body_end = self.held.len() - end;
                    if !is_osc_query(&self.held[self.intro..body_end]) {
                        self.flush(out);
                    }
                    self.ground();
                    return;
                }
                self.held.push(b);
                if self.held.len() > MAX_OSC {
                    self.flush(out);
                    self.state = State::PassString;
                }
            }
            State::Dcs => {
                if self.string_end(b).is_some() {
                    self.held.push(b);
                    if !is_dcs_query(&self.held[self.intro..]) {
                        self.flush(out);
                    }
                    self.ground();
                    return;
                }
                self.held.push(b);
                let body = &self.held[self.intro..];
                if body.len() >= 2 {
                    if is_dcs_query(body) {
                        self.held.clear();
                        self.state = State::DropString;
                    } else {
                        self.flush(out);
                        self.state = State::PassString;
                    }
                }
            }
            State::DropString => {
                if self.string_end(b).is_some() {
                    self.ground();
                }
            }
            State::PassString => {
                out.push(b);
                if self.string_end(b).is_some() {
                    self.ground();
                }
            }
        }
    }

    /// Tracks the string terminator; returns the terminator's length when `b` ends the
    /// string (BEL, ESC \, C2 9C). An ESC followed by anything else also ends it (the
    /// emulator aborts the string there); that byte is then not part of the string.
    fn string_end(&mut self, b: u8) -> Option<usize> {
        match (self.term, b) {
            (_, 0x07) => Some(1),
            (Term::Esc, b'\\') => Some(2),
            (Term::C2, 0x9c) => Some(2),
            (_, 0x1b) => {
                self.term = Term::Esc;
                None
            }
            (_, 0xc2) => {
                self.term = Term::C2;
                None
            }
            _ => {
                self.term = Term::None;
                None
            }
        }
    }
}

/// Filters a complete replay; an unfinished trailing sequence is held in the returned
/// filter (continue it with [`QueryFilter::feed_until_ground`] on the live output), or
/// the filter is `None` when the replay ended between sequences.
pub fn strip_queries(replay: &[u8]) -> (Vec<u8>, Option<QueryFilter>) {
    let mut filter = QueryFilter::new();
    let mut out = Vec::with_capacity(replay.len());
    filter.feed(replay, &mut out);
    let pending = (!filter.is_ground()).then_some(filter);
    (out, pending)
}

/// `body` = parameter, intermediate and final bytes of a CSI sequence.
fn is_csi_query(body: &[u8]) -> bool {
    let Some((&fin, rest)) = body.split_last() else { return false };
    let prefix = rest.first().copied().filter(|c| matches!(c, b'<' | b'=' | b'>' | b'?'));
    let params_start = usize::from(prefix.is_some());
    let inter_at = rest.iter().position(|c| (0x20..=0x2f).contains(c)).unwrap_or(rest.len());
    let params = &rest[params_start.min(inter_at)..inter_at];
    let inter = &rest[inter_at..];
    let first_param = params.split(|c| *c == b';').next().unwrap_or(&[]);
    match (prefix, inter, fin) {
        // DA1, DA2, DA3.
        (_, [], b'c') => true,
        // DSR, CPR, DECXCPR and the private status reports.
        (_, [], b'n') => true,
        // DECRQM (ANSI and private), DECRQPSR, DECRQTSR.
        (_, b"$", b'p' | b'w') => true,
        (None, b"$", b'u') => true,
        // Kitty keyboard flags query.
        (Some(b'?'), [], b'u') => true,
        // XTVERSION.
        (Some(b'>'), [], b'q') => true,
        // XTQMODKEYS, XTSMGRAPHICS.
        (Some(b'?'), [], b'm' | b'S') => true,
        // Window reports (size, position, title).
        (None, [], b't') => {
            matches!(first_param, b"11" | b"13" | b"14" | b"15" | b"16" | b"18" | b"19" | b"20" | b"21")
        }
        // DECREQTPARM.
        (None, [], b'x') => true,
        _ => false,
    }
}

/// `body` = the OSC string without introducer and terminator: a query has a `?`
/// parameter (`10;?`, `4;1;?`, `52;c;?`, `7501;?`).
fn is_osc_query(body: &[u8]) -> bool {
    body.split(|c| *c == b';').skip(1).any(|seg| seg == b"?")
}

/// `body` = the DCS string after its introducer: DECRQSS (`$q`) and XTGETTCAP (`+q`).
fn is_dcs_query(body: &[u8]) -> bool {
    body.starts_with(b"$q") || body.starts_with(b"+q")
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn strip(b: &[u8]) -> Vec<u8> {
        let (out, pending) = strip_queries(b);
        assert!(pending.is_none(), "{b:?} left a sequence open");
        out
    }

    #[test]
    fn queries_are_dropped() {
        for q in [
            &b"\x1b[c"[..],
            b"\x1b[0c",
            b"\x1b[>c",
            b"\x1b[>0c",
            b"\x1b[=c",
            b"\x1b[5n",
            b"\x1b[6n",
            b"\x1b[?6n",
            b"\x1b[?996n",
            b"\x1b[?2026$p",
            b"\x1b[4$p",
            b"\x1b[?u",
            b"\x1b[>q",
            b"\x1b[>0q",
            b"\x1b[14t",
            b"\x1b[18t",
            b"\x1b[21t",
            b"\x1b[?4m",
            b"\x1b[?1;1S",
            b"\x1b[1$u",
            b"\x1b[2$w",
            b"\x1b[0x",
            b"\x1b]10;?\x07",
            b"\x1b]11;?\x1b\\",
            b"\x1b]4;1;?\x07",
            b"\x1b]52;c;?\x07",
            b"\x1b]7501;?\x07",
            b"\x1bP$qm\x1b\\",
            b"\x1bP+q544e\x1b\\",
            b"\x1bZ",
            "\u{9b}6n".as_bytes(),
            "\u{9d}11;?\u{9c}".as_bytes(),
            "\u{90}$qm\u{9c}".as_bytes(),
        ] {
            assert_eq!(strip(q), b"", "{q:?} is a query");
            let mut framed = b"a".to_vec();
            framed.extend_from_slice(q);
            framed.extend_from_slice(b"b");
            assert_eq!(strip(&framed), b"ab", "{q:?} inside text");
        }
    }

    #[test]
    fn rendering_passes_unchanged() {
        for r in [
            &b"plain text\r\n"[..],
            b"\x1b[31mred\x1b[0m",
            b"\x1b[2J\x1b[H",
            b"\x1b[?25l\x1b[?2004h\x1b[?1049h",
            b"\x1b[>1u",
            b"\x1b[=1;1u",
            b"\x1b[<u",
            b"\x1b[u",
            b"\x1b[s",
            b"\x1b[2 q",
            b"\x1b[8;30;120t",
            b"\x1b[22;0t",
            b"\x1b]0;title\x07",
            b"\x1b]2;title\x1b\\",
            b"\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\",
            b"\x1b]11;rgb:0000/0000/0000\x07",
            b"\x1b]52;c;aGVsbG8=\x07",
            b"\x1bPq#0;2;0;0;0#0~~\x1b\\",
            b"\x1b7\x1b8\x1b(B\x1b=",
            "caf\u{e9} \u{2500}\u{2500} \u{a9}".as_bytes(),
        ] {
            assert_eq!(strip(r), r, "{r:?} renders");
        }
    }

    #[test]
    fn long_strings_pass_and_malformed_csi_is_kept() {
        let mut osc = b"\x1b]1337;File=".to_vec();
        osc.extend(std::iter::repeat_n(b'A', MAX_OSC * 2));
        osc.push(0x07);
        assert_eq!(strip(&osc), osc);
        let mut sixel = b"\x1bPq".to_vec();
        sixel.extend(std::iter::repeat_n(b'~', 100_000));
        sixel.extend_from_slice(b"\x1b\\");
        assert_eq!(strip(&sixel), sixel);
        let long_csi = [b"\x1b[".to_vec(), vec![b'1'; MAX_CSI + 10], b"m".to_vec()].concat();
        assert_eq!(strip(&long_csi), long_csi);
        assert_eq!(strip(b"\x1b[1\x07x"), b"\x1b[1\x07x");
    }

    #[test]
    fn a_query_split_at_the_replay_end_is_finished_on_live_output() {
        let (out, pending) = strip_queries(b"hello\x1b[6");
        assert_eq!(out, b"hello");
        let mut f = pending.expect("held");
        let mut live = Vec::new();
        let used = f.feed_until_ground(b"nworld\x1b[6n", &mut live);
        assert_eq!(used, 1);
        assert!(f.is_ground());
        assert!(live.is_empty(), "the query's end is dropped");
        // A rendering sequence split the same way is emitted whole.
        let (out, pending) = strip_queries(b"x\x1b[3");
        assert_eq!(out, b"x");
        let mut f = pending.unwrap();
        let mut live = Vec::new();
        let used = f.feed_until_ground(b"1mred", &mut live);
        assert_eq!((used, live.as_slice()), (2, &b"\x1b[31m"[..]));
        // Every cut of a mixed stream: tokens before the cut are filtered, a token cut in
        // its middle is filtered whole, everything after is live (unfiltered).
        let tokens: [(&[u8], bool); 9] = [
            (b"a", false),
            (b"]11;?", true),
            (b"b", false),
            (b"[31m", false),
            (b"c", false),
            (b"[6n", true),
            (b"d", false),
            (b"P$qm\\", true),
            (b"e", false),
        ];
        let stream: Vec<u8> = tokens.iter().flat_map(|(t, _)| t.iter().copied()).collect();
        for cut in 0..=stream.len() {
            let (mut out, pending) = strip_queries(&stream[..cut]);
            let rest = &stream[cut..];
            let used = pending.map_or(0, |mut f| f.feed_until_ground(rest, &mut out));
            out.extend_from_slice(&rest[used..]);
            let mut expect = Vec::new();
            let mut at = 0;
            for (token, query) in tokens {
                let live = at >= cut;
                if live || !query {
                    expect.extend_from_slice(token);
                }
                at += token.len();
            }
            assert_eq!(out, expect, "cut {cut}");
        }
    }
}
