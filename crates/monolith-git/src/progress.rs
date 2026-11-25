//! What git says about its progress on stderr: `Receiving objects:  45% (9/20)`,
//! `Rebasing (2/5)`, or the last line a hook printed. At most ten reports a second.

use std::time::{Duration, Instant};

use crate::text;

/// At least this long between two reports.
pub const EVERY: Duration = Duration::from_millis(100);
/// The longest line reported, in characters.
const MAX_LINE: usize = 200;
/// A line longer than this is reported in pieces (a program that never ends its line).
const MAX_PENDING: usize = 8 << 10;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Progress {
    Phase { phase: String, percent: u8 },
    Line(String),
}

/// One line of stderr, or `None` when it says nothing.
pub fn parse(line: &str) -> Option<Progress> {
    let line = text::clean(line);
    let line = line.trim();
    if line.is_empty() {
        return None;
    }
    let body = line.strip_prefix("remote: ").unwrap_or(line).trim();
    if let Some((done, total)) = body.strip_prefix("Rebasing (").and_then(|r| r.split_once('/')) {
        let total = total.split(')').next().unwrap_or("");
        if let (Ok(done), Ok(total)) = (done.parse::<u32>(), total.parse::<u32>())
            && total > 0
        {
            let percent = (u64::from(done) * 100 / u64::from(total)).min(100);
            return Some(Progress::Phase { phase: "Rebasing".into(), percent: percent as u8 });
        }
    }
    if let Some((phase, rest)) = body.split_once(':')
        && phase.starts_with(|c: char| c.is_ascii_uppercase())
        && phase.chars().all(|c| c.is_ascii_alphabetic() || c == ' ')
        && let Some((percent, _)) = rest.trim_start().split_once('%')
        && let Ok(percent) = percent.parse::<u8>()
        && percent <= 100
    {
        return Some(Progress::Phase { phase: phase.to_string(), percent });
    }
    Some(Progress::Line(text::redact(line).chars().take(MAX_LINE).collect()))
}

/// Splits stderr into lines and reports the newest one, not more often than [`EVERY`].
#[derive(Debug, Default)]
pub struct ProgressReader {
    partial: Vec<u8>,
    waiting: Option<Progress>,
    last: Option<Instant>,
}

impl ProgressReader {
    /// Takes bytes; what to report now, if anything.
    pub fn feed(&mut self, bytes: &[u8]) -> Option<Progress> {
        for piece in bytes.split_inclusive(|b| *b == b'\r' || *b == b'\n') {
            self.partial.extend_from_slice(piece);
            let ended = matches!(piece.last(), Some(b'\r' | b'\n'));
            if ended || self.partial.len() > MAX_PENDING {
                let line = std::mem::take(&mut self.partial);
                if let Some(p) = parse(&String::from_utf8_lossy(&line)) {
                    self.waiting = Some(p);
                }
            }
        }
        self.due()
    }

    /// The report that waited for its turn.
    pub fn due(&mut self) -> Option<Progress> {
        if self.waiting.is_none() || self.last.is_some_and(|t| t.elapsed() < EVERY) {
            return None;
        }
        self.last = Some(Instant::now());
        self.waiting.take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn phase(phase: &str, percent: u8) -> Option<Progress> {
        Some(Progress::Phase { phase: phase.into(), percent })
    }

    #[test]
    fn phases_steps_and_hook_lines() {
        assert_eq!(parse("Receiving objects:  45% (9/20), 1.2 MiB | 3 MiB/s"), phase("Receiving objects", 45));
        assert_eq!(parse("remote: Compressing objects: 100% (7/7), done."), phase("Compressing objects", 100));
        assert_eq!(parse("Rebasing (2/5)"), phase("Rebasing", 40));
        assert_eq!(parse("Updating files:   3% (1/30)"), phase("Updating files", 3));
        for (line, shown) in [
            ("husky - running lint", "husky - running lint"),
            ("\u{1b}[32mok\u{1b}[0m 3 files", "ok 3 files"),
            ("To https://u:secret@host/o/r.git", "To https://host/o/r.git"),
            ("Progress: 400%", "Progress: 400%"),
            ("Rebasing (1/0)", "Rebasing (1/0)"),
            ("src/a.rs: 12% slower", "src/a.rs: 12% slower"),
        ] {
            assert_eq!(parse(line), Some(Progress::Line(shown.into())), "{line}");
        }
        assert_eq!(parse("  \r"), None);
        assert_eq!(parse(&"x".repeat(500)), Some(Progress::Line("x".repeat(200))));
    }

    #[test]
    fn the_newest_report_waits_for_its_turn() {
        let mut r = ProgressReader::default();
        assert_eq!(r.feed(b"Counting objects:  10% (1/10)\rCounting obj"), phase("Counting objects", 10));
        assert_eq!(r.feed(b"ects:  20% (2/10)\rCounting objects:  30% (3/10)\r"), None, "too soon");
        std::thread::sleep(EVERY + Duration::from_millis(20));
        assert_eq!(r.due(), phase("Counting objects", 30), "only the newest");
        assert_eq!(r.due(), None);
        // A line that never ends is reported in pieces.
        std::thread::sleep(EVERY + Duration::from_millis(20));
        assert!(matches!(r.feed(&vec![b'a'; MAX_PENDING + 1]), Some(Progress::Line(l)) if l.len() == 200));
    }
}
