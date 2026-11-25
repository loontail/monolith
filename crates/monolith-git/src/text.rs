//! What git, a hook or a remote printed, as it may be shown, kept or logged: terminal sequences
//! and control characters removed, secrets in addresses removed.

/// `text` without terminal sequences and control characters; lines end with `\n` (a lone
/// carriage return, as progress uses it, ends a line too).
pub fn clean(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\u{1b}' => skip_sequence(&mut chars),
            '\r' => {
                if chars.peek() != Some(&'\n') {
                    out.push('\n');
                }
            }
            '\n' | '\t' => out.push(c),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

/// Skips one terminal sequence after its escape character.
fn skip_sequence(chars: &mut std::iter::Peekable<std::str::Chars<'_>>) {
    match chars.next() {
        // CSI: up to its final byte.
        Some('[') => {
            for c in chars.by_ref() {
                if ('\u{40}'..='\u{7e}').contains(&c) {
                    break;
                }
            }
        }
        // OSC, DCS, SOS, PM, APC: up to BEL or ST.
        Some(']' | 'P' | 'X' | '^' | '_') => {
            while let Some(c) = chars.next() {
                if c == '\u{7}' {
                    break;
                }
                if c == '\u{1b}' {
                    if chars.peek() == Some(&'\\') {
                        chars.next();
                    }
                    break;
                }
            }
        }
        // A character set or line size: one more byte.
        Some('(' | ')' | '*' | '+' | '#' | '%' | ' ') => {
            chars.next();
        }
        _ => {}
    }
}

/// `text` with the user and password of every address in it removed
/// (`https://user:secret@host/` becomes `https://host/`) and with the app's log rules applied.
pub fn redact(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("://") {
        let (head, tail) = rest.split_at(at + 3);
        out.push_str(head);
        // The authority ends at the first character that cannot be in it.
        let end = tail
            .find(|c: char| c.is_whitespace() || matches!(c, '/' | '?' | '#' | '\'' | '"' | '<' | '>'))
            .unwrap_or(tail.len());
        match tail[..end].rfind('@') {
            Some(user) => out.push_str(&tail[user + 1..end]),
            None => out.push_str(&tail[..end]),
        }
        rest = &tail[end..];
    }
    out.push_str(rest);
    monolith_core::redact::redact(&out).into_owned()
}

/// The first line that says something (`fatal:` and `error:` lines first), without its
/// prefix, cleaned and redacted; at most 400 characters.
pub fn first_line(text: &str) -> String {
    let text = redact(&clean(text));
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let pick = lines
        .iter()
        .find(|l| l.starts_with("fatal: ") || l.starts_with("error: "))
        .or_else(|| lines.iter().find(|l| !l.starts_with("hint: ") && !l.starts_with("warning: ")))
        .or(lines.first())
        .copied()
        .unwrap_or("");
    let pick = pick.strip_prefix("fatal: ").or_else(|| pick.strip_prefix("error: ")).unwrap_or(pick);
    pick.chars().take(400).collect()
}

/// What is kept of an operation's output: cleaned, redacted, its last `max` bytes.
pub fn kept(text: &str, max: usize) -> String {
    let text = redact(&clean(text));
    let text = text.trim_end();
    if text.len() <= max {
        return text.to_string();
    }
    let mut cut = text.len() - max;
    while !text.is_char_boundary(cut) {
        cut += 1;
    }
    text[cut..].to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_sequences_and_control_characters_go() {
        assert_eq!(clean("\u{1b}[31mred\u{1b}[0m plain"), "red plain");
        assert_eq!(clean("a\u{1b}]0;title\u{7}b\u{1b}]8;;http://x\u{1b}\\c"), "abc");
        assert_eq!(clean("10%\r20%\rdone\r\nnext\u{8}\u{0}"), "10%\n20%\ndone\nnext");
        assert_eq!(clean("\u{1b}(Bx\u{1b}7y\u{9b}z"), "xyz");
        assert_eq!(clean("unfinished \u{1b}[38;5"), "unfinished ");
        assert_eq!(clean("tab\tü"), "tab\tü");
    }

    #[test]
    fn addresses_lose_their_user_and_secret() {
        assert_eq!(
            redact("fatal: 'https://me:s3cret@host.example/o/r.git/'"),
            "fatal: 'https://host.example/o/r.git/'"
        );
        assert_eq!(redact("ssh://git@host:22/x and http://tok@h"), "ssh://host:22/x and http://h");
        assert_eq!(redact("https://host/path@v1"), "https://host/path@v1", "an @ after the host is a path");
        assert_eq!(redact("https://a@b@host/x"), "https://host/x");
        assert_eq!(redact("no address"), "no address");
        assert_eq!(redact("https://host/x?token=abc"), "https://host/x?[redacted]");
    }

    #[test]
    fn the_first_line_that_says_something() {
        assert_eq!(first_line("hint: x\nwarning: y\n\nfatal: bad object HEAD\n"), "bad object HEAD");
        assert_eq!(first_line("On branch main\nnothing to commit"), "On branch main");
        assert_eq!(first_line("hint: only\n"), "hint: only");
        assert_eq!(first_line(""), "");
        assert_eq!(first_line("error: https://u:p@h/x"), "https://h/x");
        assert_eq!(first_line(&"x".repeat(900)).len(), 400);
    }

    #[test]
    fn the_kept_output_is_the_end_of_it() {
        assert_eq!(kept("abc\n\n", 10), "abc");
        assert_eq!(kept("aaaa\nbbbb", 4), "bbbb");
        assert_eq!(kept("üü", 3), "ü");
    }
}
