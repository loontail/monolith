//! What may reach a shell's input, and the write counter (W3-15, hard constraint 4).
//!
//! Every `shell_write` names the user event that caused it: a key (typing, IME), a paste,
//! or a pointer event (a click, drag or wheel the program asked to receive). The one
//! exception is a terminal reply: the emulator's fixed answer to a query the program
//! itself printed (device attributes, cursor and status reports, mode and keyboard-flag
//! reports, focus reports, colour and window reports, DECRQSS/XTVERSION strings; ADR 0003
//! T7). A write that claims to be a reply must parse as one ([`is_protocol_reply`]) and is
//! refused otherwise, so nothing the app chose can arrive under that name. The counter
//! records each cause, the refusals and the resizes, per shell.

use serde::{Deserialize, Serialize};

/// The user event behind a write.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum InputCause {
    /// A key the user pressed in the focused terminal (or IME text).
    Key,
    /// The user's paste (Ctrl+V, Shift+Insert, right-click).
    Paste,
    /// The user's click, drag or wheel, reported because the program enabled mouse
    /// reporting (or the wheel in a full-screen program).
    Pointer,
    /// The emulator's fixed answer to a query in the program's own output.
    Reply,
}

/// The write counter of one shell.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct InputCounts {
    pub key: u64,
    pub paste: u64,
    pub pointer: u64,
    pub reply: u64,
    /// Writes refused (a "reply" that is not one).
    pub refused: u64,
    pub resize: u64,
}

impl InputCounts {
    pub fn count(&mut self, cause: InputCause) {
        let slot = match cause {
            InputCause::Key => &mut self.key,
            InputCause::Paste => &mut self.paste,
            InputCause::Pointer => &mut self.pointer,
            InputCause::Reply => &mut self.reply,
        };
        *slot += 1;
    }
}

const ESC: u8 = 0x1b;
const BEL: u8 = 0x07;
/// Longest string payload of a reply (OSC colour, DECRQSS, XTVERSION).
const MAX_STRING: usize = 256;
/// Longest write accepted as replies.
const MAX_REPLIES: usize = 1024;

/// `data` is one or more terminal replies and nothing else (module docs).
pub fn is_protocol_reply(data: &[u8]) -> bool {
    if data.is_empty() || data.len() > MAX_REPLIES {
        return false;
    }
    let mut rest = data;
    while !rest.is_empty() {
        match reply_len(rest) {
            Some(n) => rest = &rest[n..],
            None => return false,
        }
    }
    true
}

/// The length of the reply at the start of `s`, if one is there.
fn reply_len(s: &[u8]) -> Option<usize> {
    match s {
        [ESC, b'[', body @ ..] => csi_reply(body).map(|n| n + 2),
        [ESC, b']', body @ ..] => osc_reply(body).map(|n| n + 2),
        [ESC, b'P', body @ ..] => dcs_reply(body).map(|n| n + 2),
        _ => None,
    }
}

fn digits_and(s: &[u8], extra: &[u8]) -> usize {
    s.iter().take_while(|c| c.is_ascii_digit() || extra.contains(c)).count()
}

/// CSI replies: `?r;cR`/`r;cR` (cursor), `?…c`/`>…c` (device attributes), `…n`
/// (status), `…t` (window reports), `?…$y`/`…$y` (mode reports), `?…u` (keyboard
/// flags), `I`/`O` (focus).
fn csi_reply(body: &[u8]) -> Option<usize> {
    let prefix = usize::from(matches!(body.first(), Some(b'?' | b'>' | b'=')));
    let params = digits_and(&body[prefix..], b";:");
    let at = prefix + params;
    let lead = body.first().copied();
    let ok = |n: usize| Some(at + n);
    match (lead, body.get(at), body.get(at + 1)) {
        (_, Some(b'$'), Some(b'y')) if params > 0 => ok(2),
        (Some(b'?' | b'>' | b'='), Some(b'c'), _) => ok(1),
        (Some(b'?'), Some(b'u'), _) if params > 0 => ok(1),
        (_, Some(b'R'), _) if params > 0 => ok(1),
        (_, Some(b'n' | b't'), _) if prefix == 0 && params > 0 => ok(1),
        (_, Some(b'I' | b'O'), _) if at == 0 => ok(1),
        _ => None,
    }
}

/// OSC colour replies: `4;<n>;rgb:…`, `10;rgb:…`, `11;rgb:…`, `12;rgb:…`, ended by
/// `ESC \` or BEL.
fn osc_reply(body: &[u8]) -> Option<usize> {
    let (payload, end) = string_until_st(body)?;
    let mut parts = payload.split(|c| *c == b';');
    let ident = parts.next()?;
    let rgb = match ident {
        b"4" => {
            let index = parts.next()?;
            if index.is_empty() || !index.iter().all(u8::is_ascii_digit) {
                return None;
            }
            parts.next()?
        }
        b"10" | b"11" | b"12" => parts.next()?,
        _ => return None,
    };
    let spec = rgb.strip_prefix(b"rgb:")?;
    let valid = !spec.is_empty() && spec.iter().all(|c| c.is_ascii_hexdigit() || *c == b'/');
    (valid && parts.next().is_none()).then_some(end)
}

/// DCS replies (DECRQSS `1$r…`/`0$r`, XTVERSION `>|…`, XTGETTCAP `1+r…`, DA3 `!|…`):
/// printable ASCII ended by `ESC \`.
fn dcs_reply(body: &[u8]) -> Option<usize> {
    let (payload, end) = string_until_st(body)?;
    let known = [&b"1$r"[..], b"0$r", b">|", b"1+r", b"0+r", b"!|"].iter().any(|p| payload.starts_with(p));
    (known && payload.iter().all(|c| (0x20..=0x7e).contains(c))).then_some(end)
}

/// The payload of a string up to its terminator (`ESC \` or BEL) and the length consumed.
fn string_until_st(body: &[u8]) -> Option<(&[u8], usize)> {
    let limit = body.len().min(MAX_STRING + 2);
    for i in 0..limit {
        match body[i] {
            BEL => return Some((&body[..i], i + 1)),
            ESC => return (body.get(i + 1) == Some(&b'\\')).then_some((&body[..i], i + 2)),
            _ => {}
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What xterm.js 6.0.0 answers (src/common/InputHandler.ts, CoreBrowserTerminal.ts).
    const XTERM_REPLIES: &[&str] = &[
        "\x1b[?1;2c",
        "\x1b[?6c",
        "\x1b[>0;276;0c",
        "\x1b[0n",
        "\x1b[12;40R",
        "\x1b[?12;40R",
        "\x1b[?2026;2$y",
        "\x1b[4;1$y",
        "\x1b[?0u",
        "\x1b[8;30;120t",
        "\x1b[4;540;960t",
        "\x1b[6;18;8t",
        "\x1b[I",
        "\x1b[O",
        "\x1b]11;rgb:0000/0000/0000\x1b\\",
        "\x1b]10;rgb:d4d4/d4d4/d4d4\x07",
        "\x1b]4;1;rgb:f0/60/5a\x1b\\",
        "\x1bP1$r0m\x1b\\",
        "\x1bP0$r\x1b\\",
        "\x1bP>|xterm.js(6.0.0)\x1b\\",
    ];

    #[test]
    fn the_emulators_replies_pass() {
        for r in XTERM_REPLIES {
            assert!(is_protocol_reply(r.as_bytes()), "{r:?}");
        }
        assert!(is_protocol_reply(b"\x1b[?1;2c\x1b[0n"), "several replies in one write");
    }

    #[test]
    fn typed_text_and_keys_are_not_replies() {
        for not in [
            "",
            "ls\r",
            "x",
            "\r",
            "\x03",
            // Keys: arrows, F-keys, kitty CSI-u keys (Ctrl+A), bracketed paste.
            "\x1b[A",
            "\x1b[15~",
            "\x1b[97;5u",
            "\x1b[200~rm -rf /\x1b[201~",
            // A reply followed by text, or text inside a string.
            "\x1b[0nrm -rf .\r",
            "\x1b]11;rgb:0/0/0;rm\x1b\\",
            "\x1b]52;c;cm0gLXJmIC8K\x1b\\",
            "\x1bPq#0;2;0;0;0\x1b\\",
            "\x1bP1$r\r\x1b\\",
            // Unterminated, or a request rather than a reply.
            "\x1b]11;rgb:0000/0000/0000",
            "\x1b[c",
            "\x1b[5I",
        ] {
            assert!(!is_protocol_reply(not.as_bytes()), "{not:?}");
        }
        assert!(!is_protocol_reply(&b"\x1b[0n".repeat(300)), "a flood of replies is refused");
    }

    #[test]
    fn the_counter_counts_each_cause() {
        let mut c = InputCounts::default();
        for cause in [InputCause::Key, InputCause::Key, InputCause::Paste, InputCause::Pointer, InputCause::Reply] {
            c.count(cause);
        }
        assert_eq!(c, InputCounts { key: 2, paste: 1, pointer: 1, reply: 1, refused: 0, resize: 0 });
        let v = serde_json::to_value(InputCause::Pointer).unwrap();
        assert_eq!(v, serde_json::json!("pointer"));
        assert!(serde_json::from_value::<InputCause>(serde_json::json!("timer")).is_err());
    }
}
