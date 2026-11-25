//! Text decoding (ide §4.5): a byte order mark first (UTF-8, UTF-16LE, UTF-16BE), then
//! valid UTF-8, then a guess by chardetng (with the user's locale as a hint), decoded with
//! encoding_rs. The result keeps what a save needs to write the bytes back: the encoding,
//! the BOM, the majority line ending and the final newline. Text with NUL bytes and no
//! UTF-16 BOM is binary.

use encoding_rs::{Encoding, UTF_8, UTF_16BE, UTF_16LE};
use monolith_core::workspace::{EncodingSource, Eol, FsErrorCode, TextMeta};

/// How much of the start a binary check and a guess look at.
const SNIFF: usize = 64 * 1024;

/// No NUL byte in `head` (the first bytes of a file); a UTF-16 BOM counts as text.
pub fn looks_like_text(head: &[u8]) -> bool {
    if head.starts_with(&[0xFF, 0xFE]) || head.starts_with(&[0xFE, 0xFF]) {
        return true;
    }
    !head[..head.len().min(SNIFF)].contains(&0)
}

/// An encoding by its WHATWG label ("utf-8", "windows-1251", "cp866", "utf-16le", …).
pub fn encoding_for_label(label: &str) -> Option<&'static Encoding> {
    Encoding::for_label(label.trim().as_bytes())
}

/// The encoding `bytes` (a whole file) are in, how it was found, and the BOM length.
pub fn detect(bytes: &[u8], tld: Option<&[u8]>) -> Result<(&'static Encoding, EncodingSource, usize), FsErrorCode> {
    detect_impl(bytes, tld, false)
}

/// [`detect`] for the first bytes of a file: a UTF-8 sequence cut at the end still counts.
pub fn detect_head(head: &[u8], tld: Option<&[u8]>) -> Result<(&'static Encoding, EncodingSource, usize), FsErrorCode> {
    detect_impl(head, tld, true)
}

fn detect_impl(
    bytes: &[u8],
    tld: Option<&[u8]>,
    partial: bool,
) -> Result<(&'static Encoding, EncodingSource, usize), FsErrorCode> {
    if let Some((enc, bom)) = Encoding::for_bom(bytes) {
        return Ok((enc, EncodingSource::Bom, bom));
    }
    if !looks_like_text(bytes) {
        return Err(FsErrorCode::Binary);
    }
    match std::str::from_utf8(bytes) {
        Ok(_) => return Ok((UTF_8, EncodingSource::Utf8, 0)),
        Err(e) if partial && e.error_len().is_none() => return Ok((UTF_8, EncodingSource::Utf8, 0)),
        Err(_) => {}
    }
    Ok((guess(&bytes[..bytes.len().min(SNIFF * 4)], tld), EncodingSource::Guess, 0))
}

/// The guess for bytes that are not UTF-8. A sample cut inside a UTF-8 sequence still
/// guesses UTF-8 when the rest is UTF-8 (`allow_utf8`).
pub fn guess(sample: &[u8], tld: Option<&[u8]>) -> &'static Encoding {
    let mut det = chardetng::EncodingDetector::new(chardetng::Iso2022JpDetection::Deny);
    det.feed(sample, true);
    det.guess(tld, chardetng::Utf8Detection::Allow)
}

/// Decodes a whole file. `requested` forces an encoding ("Reopen with encoding"); its BOM
/// is still removed and recorded.
pub fn decode(
    bytes: &[u8],
    requested: Option<&'static Encoding>,
    tld: Option<&[u8]>,
) -> Result<(String, TextMeta), FsErrorCode> {
    let d = decode_borrowed(bytes, requested, tld)?;
    let text = d.text.into_owned();
    let (eol, final_newline) = line_endings(&text);
    let meta = TextMeta {
        encoding: d.encoding.name().to_string(),
        source: d.source,
        bom: d.bom,
        eol,
        final_newline,
        lossy: d.lossy,
    };
    Ok((text, meta))
}

/// A decoded text that borrows the bytes where it can (valid UTF-8, ASCII in a legacy
/// encoding): what find in files searches (W4-05). [`decode`] gives the same text.
pub struct Decoded<'a> {
    pub text: std::borrow::Cow<'a, str>,
    pub encoding: &'static Encoding,
    pub source: EncodingSource,
    pub bom: bool,
    pub lossy: bool,
}

pub fn decode_borrowed<'a>(
    bytes: &'a [u8],
    requested: Option<&'static Encoding>,
    tld: Option<&[u8]>,
) -> Result<Decoded<'a>, FsErrorCode> {
    let (enc, source, bom_len) = match requested {
        Some(enc) => {
            let bom = Encoding::for_bom(bytes).filter(|(b, _)| *b == enc).map_or(0, |(_, n)| n);
            (enc, EncodingSource::Requested, bom)
        }
        None => detect(bytes, tld)?,
    };
    let body = &bytes[bom_len..];
    let (text, lossy) = if enc == UTF_8 && source == EncodingSource::Utf8 {
        // Valid UTF-8 already (checked in `detect`).
        (String::from_utf8_lossy(body), false)
    } else {
        enc.decode_without_bom_handling(body)
    };
    Ok(Decoded { text, encoding: enc, source, bom: bom_len > 0, lossy })
}

/// Decodes parts of one text that arrive as bytes (the lines of a diff): the encoding is
/// found once, over a sample, so every part reads the same way.
#[derive(Clone, Copy, Debug)]
pub struct Decoder(&'static Encoding);

impl Decoder {
    /// For text `sample` is taken from: valid UTF-8 (a sequence may be cut at the end), else
    /// the guess.
    pub fn for_sample(sample: &[u8], tld: Option<&[u8]>) -> Decoder {
        match std::str::from_utf8(sample) {
            Ok(_) => Decoder(UTF_8),
            Err(e) if e.error_len().is_none() => Decoder(UTF_8),
            Err(_) => Decoder(guess(&sample[..sample.len().min(SNIFF * 4)], tld)),
        }
    }

    pub fn encoding(&self) -> &'static Encoding {
        self.0
    }

    pub fn decode(&self, bytes: &[u8]) -> String {
        self.0.decode_without_bom_handling(bytes).0.into_owned()
    }
}

/// Encodes a whole file for a save (W3-14): `encoding` (a WHATWG name or label) with its BOM
/// when `bom`, UTF-16 by hand (the Encoding Standard has no UTF-16 encoder). Line breaks are
/// written as the text carries them. A character the encoding cannot store is `Lossy`, and
/// nothing is written: encoding_rs would put an HTML character reference there instead.
pub fn encode(text: &str, encoding: &str, bom: bool) -> Result<Vec<u8>, FsErrorCode> {
    let enc = encoding_for_label(encoding).ok_or(FsErrorCode::Invalid)?;
    if enc == UTF_16LE || enc == UTF_16BE {
        let le = enc == UTF_16LE;
        let mut out = Vec::with_capacity(text.len() * 2 + 2);
        if bom {
            out.extend_from_slice(if le { &[0xFF, 0xFE] } else { &[0xFE, 0xFF] });
        }
        for unit in text.encode_utf16() {
            out.extend_from_slice(&if le { unit.to_le_bytes() } else { unit.to_be_bytes() });
        }
        return Ok(out);
    }
    if enc == UTF_8 {
        let mut out = Vec::with_capacity(text.len() + 3);
        if bom {
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
        }
        out.extend_from_slice(text.as_bytes());
        return Ok(out);
    }
    let (bytes, used, had_errors) = enc.encode(text);
    // Decode-only encodings ("replacement") encode as UTF-8: not the file's encoding.
    if used != enc {
        return Err(FsErrorCode::Invalid);
    }
    if had_errors {
        return Err(FsErrorCode::Lossy);
    }
    Ok(bytes.into_owned())
}

/// The majority line ending and whether the text ends with one.
pub fn line_endings(text: &str) -> (Eol, bool) {
    let b = text.as_bytes();
    let (mut lf, mut crlf, mut cr) = (0u64, 0u64, 0u64);
    let mut i = 0;
    while let Some(off) = memchr::memchr2(b'\n', b'\r', &b[i..]) {
        let at = i + off;
        if b[at] == b'\r' {
            if b.get(at + 1) == Some(&b'\n') {
                crlf += 1;
                i = at + 2;
                continue;
            }
            cr += 1;
        } else {
            lf += 1;
        }
        i = at + 1;
    }
    let eol = if lf == 0 && crlf == 0 && cr == 0 {
        Eol::None
    } else if crlf >= lf && crlf >= cr {
        Eol::Crlf
    } else if lf >= cr {
        Eol::Lf
    } else {
        Eol::Cr
    };
    (eol, b.last().is_some_and(|c| *c == b'\n' || *c == b'\r'))
}

/// The newline byte pattern of an encoding for line scans: one byte for ASCII-compatible
/// encodings, two for UTF-16.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Unit {
    Byte,
    Utf16Le,
    Utf16Be,
}

pub fn unit_of(enc: &'static Encoding) -> Unit {
    if enc == UTF_16LE {
        Unit::Utf16Le
    } else if enc == UTF_16BE {
        Unit::Utf16Be
    } else {
        Unit::Byte
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    const RU: &str =
        "Съешь же ещё этих мягких французских булок, да выпей чаю.\r\nПривет, мир! Это проверка кодировки.\r\n";

    #[test]
    fn utf8_and_ascii_are_utf8() {
        let (t, m) = decode("héllo\nworld\n".as_bytes(), None, None).unwrap();
        assert_eq!(t, "héllo\nworld\n");
        assert_eq!(
            (m.encoding.as_str(), m.source, m.bom, m.eol, m.final_newline),
            ("UTF-8", EncodingSource::Utf8, false, Eol::Lf, true)
        );
        let (_, m) = decode(b"abc", None, None).unwrap();
        assert_eq!((m.eol, m.final_newline), (Eol::None, false));
    }

    #[test]
    fn parts_of_one_text_decode_alike() {
        let (cp1251, _, _) = encoding_rs::WINDOWS_1251.encode(RU);
        let d = Decoder::for_sample(&cp1251, Some(b"ru"));
        assert_eq!(d.encoding().name(), "windows-1251");
        let lines: Vec<String> = cp1251.split(|b| *b == b'\n').map(|l| d.decode(l)).collect();
        assert_eq!(lines.join("\n"), RU);
        // Too short to guess from alone, and an ASCII line.
        let (word, _, _) = encoding_rs::WINDOWS_1251.encode("Мир");
        assert_eq!(d.decode(&word), "Мир");
        assert_eq!(d.decode(b"plain"), "plain");
        // UTF-8, also when the sample was cut inside a character.
        let d = Decoder::for_sample(&RU.as_bytes()[..RU.len() - 5], None);
        assert_eq!((d.encoding(), d.decode("héllo".as_bytes())), (UTF_8, "héllo".to_string()));
        let d = Decoder::for_sample(&"héé".as_bytes()[..4], None);
        assert_eq!(d.encoding(), UTF_8);
        assert_eq!(Decoder::for_sample(b"", None).decode(&[0xff]), "\u{fffd}");
    }

    #[test]
    fn boms_are_found_and_removed() {
        let mut b = vec![0xEF, 0xBB, 0xBF];
        b.extend_from_slice("x\r\ny".as_bytes());
        let (t, m) = decode(&b, None, None).unwrap();
        assert_eq!(
            (t.as_str(), m.encoding.as_str(), m.bom, m.source, m.eol),
            ("x\r\ny", "UTF-8", true, EncodingSource::Bom, Eol::Crlf)
        );
        // encoding_rs has no UTF-16 encoder (the Encoding Standard has none): built by hand.
        let mut le = vec![0xFF, 0xFE];
        le.extend(RU.encode_utf16().flat_map(u16::to_le_bytes));
        let (t, m) = decode(&le, None, None).unwrap();
        assert_eq!((t.as_str(), m.encoding.as_str(), m.bom, m.eol), (RU, "UTF-16LE", true, Eol::Crlf));
        let mut be = vec![0xFE, 0xFF];
        be.extend(RU.encode_utf16().flat_map(u16::to_be_bytes));
        let (t, m) = decode(&be, None, None).unwrap();
        assert_eq!((t.as_str(), m.encoding.as_str(), m.bom), (RU, "UTF-16BE", true));
    }

    #[test]
    fn cyrillic_code_pages_are_guessed() {
        let (cp1251, _, _) = encoding_rs::WINDOWS_1251.encode(RU);
        let (cp866, _, _) = encoding_rs::IBM866.encode(RU);
        for tld in [None, Some(&b"ru"[..])] {
            let (t, m) = decode(&cp1251, None, tld).unwrap();
            assert_eq!(
                (t.as_str(), m.encoding.as_str(), m.source, m.lossy),
                (RU, "windows-1251", EncodingSource::Guess, false),
                "{tld:?}"
            );
            let (t, m) = decode(&cp866, None, tld).unwrap();
            assert_eq!((t.as_str(), m.encoding.as_str(), m.lossy), (RU, "IBM866", false), "{tld:?}");
        }
    }

    #[test]
    fn a_requested_encoding_wins() {
        let (cp866, _, _) = encoding_rs::IBM866.encode(RU);
        let (t, m) = decode(&cp866, encoding_for_label("cp866"), None).unwrap();
        assert_eq!((t.as_str(), m.source), (RU, EncodingSource::Requested));
        assert!(encoding_for_label("no-such-encoding").is_none());
    }

    #[test]
    fn nul_bytes_without_a_bom_are_binary() {
        assert_eq!(decode(b"MZ\x90\x00\x03\x00", None, None).unwrap_err(), FsErrorCode::Binary);
        let le: Vec<u8> = "ab".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(decode(&le, None, None).unwrap_err(), FsErrorCode::Binary);
        // Asked for, UTF-16 without a BOM decodes.
        let (t, _) = decode(&le, Some(UTF_16LE), None).unwrap();
        assert_eq!(t, "ab");
    }

    #[test]
    fn encode_round_trips_what_decode_read() {
        let mixed = "a\r\nб\nc\rd";
        for (label, bom) in
            [("UTF-8", false), ("UTF-8", true), ("UTF-16LE", true), ("UTF-16BE", true), ("windows-1251", false)]
        {
            let bytes = encode(mixed, label, bom).unwrap();
            let (t, m) = decode(&bytes, encoding_for_label(label), None).unwrap();
            assert_eq!((t.as_str(), m.bom), (mixed, bom), "{label}");
        }
        let (cp866, _, _) = encoding_rs::IBM866.encode(RU);
        assert_eq!(encode(RU, "IBM866", false).unwrap(), cp866.into_owned());
        assert_eq!(encode("日本", "windows-1251", false), Err(FsErrorCode::Lossy));
        assert_eq!(encode("x", "replacement", false), Err(FsErrorCode::Invalid));
        assert_eq!(encode("x", "no-such-encoding", false), Err(FsErrorCode::Invalid));
    }

    #[test]
    fn line_ending_majority() {
        assert_eq!(line_endings("a\r\nb\r\nc\n"), (Eol::Crlf, true));
        assert_eq!(line_endings("a\nb\nc\r\n"), (Eol::Lf, true));
        assert_eq!(line_endings("a\rb\rc"), (Eol::Cr, false));
    }
}
