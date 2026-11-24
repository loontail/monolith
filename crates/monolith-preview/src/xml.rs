//! XML for previews: quick-xml's tokenizer (no DTD, no external entity, no network by
//! construction) behind a wrapper that decodes the part, drops namespaces from names, caps
//! depth and events, and resolves character references and a fixed table of entities only. A
//! `DOCTYPE` is skipped; an entity a DTD would declare stays as its name, so neither XXE nor an
//! entity bomb has anything to work with.

use std::borrow::Cow;

use monolith_core::workspace::FsErrorCode;
use quick_xml::Reader;
use quick_xml::events::{BytesStart, Event};

use crate::Result;

/// Open elements.
const DEPTH_CAP: usize = 256;
/// Tokens of one part.
const EVENT_CAP: u64 = 20_000_000;

/// Decodes a part: a byte order mark, then the declaration's encoding, then UTF-8.
pub fn decode(bytes: &[u8]) -> Cow<'_, str> {
    if let Some((enc, n)) = encoding_rs::Encoding::for_bom(bytes) {
        return enc.decode_without_bom_handling(&bytes[n..]).0;
    }
    let head = &bytes[..bytes.len().min(200)];
    let declared = head
        .windows(9)
        .position(|w| w == b"encoding=")
        .and_then(|i| {
            let rest = &head[i + 9..];
            let q = *rest.first()?;
            let end = rest[1..].iter().position(|b| *b == q)?;
            encoding_rs::Encoding::for_label(&rest[1..1 + end])
        })
        .filter(|e| *e != encoding_rs::UTF_16LE && *e != encoding_rs::UTF_16BE);
    match declared {
        Some(enc) => enc.decode_without_bom_handling(bytes).0,
        None => String::from_utf8_lossy(bytes),
    }
}

/// One token. Names are without their prefix.
pub enum Tok<'a> {
    Start(Tag<'a>),
    End(String),
    Text(String),
}

pub struct Tag<'a> {
    e: BytesStart<'a>,
}

impl Tag<'_> {
    pub fn name(&self) -> &str {
        local(self.e.name().0)
    }

    /// The first attribute with this local name.
    pub fn attr(&self, name: &str) -> Option<String> {
        self.find(|k| local(k) == name)
    }

    /// The first attribute with this local name and a prefix (`r:id` beside `id`).
    pub fn attr_ns(&self, name: &str) -> Option<String> {
        self.find(|k| k.contains(':') && local(k) == name)
    }

    pub fn attrs(&self) -> Vec<(String, String)> {
        self.e
            .html_attributes()
            .with_checks(false)
            .flatten()
            .take(256)
            .map(|a| (a.key.0.to_string(), unescape(&a.value).into_owned()))
            .collect()
    }

    fn find(&self, f: impl Fn(&str) -> bool) -> Option<String> {
        self.e
            .html_attributes()
            .with_checks(false)
            .flatten()
            .take(256)
            .find(|a| f(a.key.0))
            .map(|a| unescape(&a.value).into_owned())
    }
}

fn local(name: &str) -> &str {
    name.rsplit_once(':').map_or(name, |(_, l)| l)
}

/// Entities an office part or a book chapter uses without a DTD.
fn entity(name: &str) -> Option<&'static str> {
    Some(match name {
        "lt" => "<",
        "gt" => ">",
        "amp" => "&",
        "apos" => "'",
        "quot" => "\"",
        "nbsp" => "\u{a0}",
        "mdash" => "—",
        "ndash" => "–",
        "hellip" => "…",
        "laquo" => "«",
        "raquo" => "»",
        "ldquo" => "“",
        "rdquo" => "”",
        "lsquo" => "‘",
        "rsquo" => "’",
        "copy" => "©",
        "reg" => "®",
        "trade" => "™",
        "deg" => "°",
        "middot" => "·",
        "bull" => "•",
        "times" => "×",
        "shy" => "\u{ad}",
        "euro" => "€",
        "sect" => "§",
        _ => return None,
    })
}

fn char_ref(body: &str) -> Option<char> {
    let n = match body.strip_prefix(['x', 'X']) {
        Some(h) => u32::from_str_radix(h, 16).ok()?,
        None => body.parse().ok()?,
    };
    char::from_u32(n).filter(|c| *c != '\0')
}

fn reference(name: &str) -> String {
    if let Some(body) = name.strip_prefix('#') {
        return char_ref(body).map_or_else(|| "\u{fffd}".to_string(), String::from);
    }
    entity(name).map_or_else(|| format!("&{name};"), str::to_string)
}

/// Replaces references in an attribute value; unknown entities stay.
fn unescape(raw: &str) -> Cow<'_, str> {
    if !raw.contains('&') {
        return Cow::Borrowed(raw);
    }
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let tail = &rest[i + 1..];
        match tail.find(';').filter(|e| *e <= 32) {
            Some(e) => {
                out.push_str(&reference(&tail[..e]));
                rest = &tail[e + 1..];
            }
            None => {
                out.push('&');
                rest = tail;
            }
        }
    }
    out.push_str(rest);
    Cow::Owned(out)
}

pub struct Xml<'a> {
    r: Reader<&'a [u8]>,
    depth: usize,
    events: u64,
    /// An empty element's end, not given out yet.
    pending: Option<String>,
}

impl<'a> Xml<'a> {
    pub fn new(text: &'a str) -> Xml<'a> {
        let mut r = Reader::from_str(text);
        let c = r.config_mut();
        c.allow_dangling_amp = true;
        c.check_comments = false;
        Xml { r, depth: 0, events: 0, pending: None }
    }

    /// The next token; `None` at the end. An error is a broken part, or one past the caps.
    #[allow(clippy::should_implement_trait)]
    pub fn next(&mut self) -> Result<Option<Tok<'a>>> {
        if let Some(name) = self.pending.take() {
            return Ok(Some(Tok::End(name)));
        }
        loop {
            self.events += 1;
            if self.events > EVENT_CAP {
                return Err(FsErrorCode::TooLarge);
            }
            match self.r.read_event().map_err(|_| FsErrorCode::Damaged)? {
                Event::Start(e) => {
                    self.depth += 1;
                    if self.depth > DEPTH_CAP {
                        return Err(FsErrorCode::TooLarge);
                    }
                    return Ok(Some(Tok::Start(Tag { e })));
                }
                Event::Empty(e) => {
                    let tag = Tag { e };
                    self.pending = Some(tag.name().to_string());
                    return Ok(Some(Tok::Start(tag)));
                }
                Event::End(e) => {
                    self.depth = self.depth.saturating_sub(1);
                    return Ok(Some(Tok::End(local(e.name().0).to_string())));
                }
                Event::Text(t) => return Ok(Some(Tok::Text(t.into_inner().into_owned()))),
                Event::CData(t) => return Ok(Some(Tok::Text(t.into_inner().into_owned()))),
                Event::GeneralRef(t) => return Ok(Some(Tok::Text(reference(&t.into_inner())))),
                Event::Eof => return Ok(None),
                Event::Comment(_) | Event::Decl(_) | Event::PI(_) | Event::DocType(_) => {}
            }
        }
    }

    /// Skips to the end of the element just started.
    pub fn skip(&mut self) -> Result<()> {
        let mut depth = 1usize;
        while depth > 0 {
            match self.next()? {
                Some(Tok::Start(_)) => depth += 1,
                Some(Tok::End(_)) => depth -= 1,
                Some(Tok::Text(_)) => {}
                None => return Ok(()),
            }
        }
        Ok(())
    }

    /// The text inside the element just started, up to `max` characters.
    pub fn text(&mut self, max: usize) -> Result<String> {
        let mut out = String::new();
        let mut depth = 1usize;
        while depth > 0 {
            match self.next()? {
                Some(Tok::Start(_)) => depth += 1,
                Some(Tok::End(_)) => depth -= 1,
                Some(Tok::Text(t)) if out.len() < max * 4 => out.push_str(&t),
                Some(Tok::Text(_)) => {}
                None => break,
            }
        }
        crate::cut(&mut out, max);
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn flat(s: &str) -> Result<String> {
        let mut x = Xml::new(s);
        let mut out = String::new();
        while let Some(t) = x.next()? {
            match t {
                Tok::Start(t) => out.push_str(&format!("<{}>", t.name())),
                Tok::End(n) => out.push_str(&format!("</{n}>")),
                Tok::Text(t) => out.push_str(&t),
            }
        }
        Ok(out)
    }

    #[test]
    fn tokens_without_prefixes() {
        assert_eq!(flat("<a:b><c/>x&amp;y&#x41;<![CDATA[<z>]]></a:b>").unwrap(), "<b><c></c>x&yA<z></b>");
        let mut x = Xml::new(r#"<s id="1" r:id="rId2" t="&lt;&nbsp;&#65;&bogus;"/>"#);
        let Some(Tok::Start(t)) = x.next().unwrap() else { panic!() };
        assert_eq!(t.attr("id").as_deref(), Some("1"));
        assert_eq!(t.attr_ns("id").as_deref(), Some("rId2"));
        assert_eq!(t.attr("t").as_deref(), Some("<\u{a0}A&bogus;"));
    }

    #[test]
    fn no_entity_is_ever_expanded() {
        // XXE: the external entity is not read, its name stays.
        let xxe = r#"<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]><r>&x;</r>"#;
        assert_eq!(flat(xxe).unwrap(), "<r>&x;</r>");
        // Billion laughs: nothing grows.
        let mut lol = String::from(r#"<!DOCTYPE r [<!ENTITY a0 "lollollollol">"#);
        for i in 1..20 {
            lol.push_str(&format!(r#"<!ENTITY a{i} "{}">"#, format!("&a{};", i - 1).repeat(10)));
        }
        lol.push_str("]><r>&a19;</r>");
        assert_eq!(flat(&lol).unwrap(), "<r>&a19;</r>");
        // A parameter entity and an external DTD.
        let ext = r#"<!DOCTYPE r SYSTEM "http://127.0.0.1:1/x.dtd" [<!ENTITY % p SYSTEM "http://127.0.0.1:1/p">%p;]><r>ok</r>"#;
        assert_eq!(flat(ext).unwrap(), "<r>ok</r>");
    }

    #[test]
    fn depth_and_damage_are_errors() {
        let deep = "<a>".repeat(100_000);
        assert_eq!(flat(&deep), Err(FsErrorCode::TooLarge));
        assert_eq!(flat("<a></b>"), Err(FsErrorCode::Damaged));
        assert!(flat("<a b=").is_err());
        assert_eq!(flat("").unwrap(), "");
    }

    #[test]
    fn encodings() {
        let utf16: Vec<u8> =
            [0xFF, 0xFE].into_iter().chain("<a>щ</a>".encode_utf16().flat_map(u16::to_le_bytes)).collect();
        assert_eq!(decode(&utf16), "<a>щ</a>");
        let cp = b"<?xml version=\"1.0\" encoding=\"windows-1251\"?><a>\xF9</a>";
        assert!(decode(cp).ends_with("<a>щ</a>"));
        assert_eq!(decode("<a>щ</a>".as_bytes()), "<a>щ</a>");
        assert_eq!(decode(b"\xFF\xFE\xFF"), "\u{fffd}");
    }

    #[test]
    fn skip_and_text() {
        let mut x = Xml::new("<r><a><b>1</b>2</a><c>x<d>y</d></c></r>");
        x.next().unwrap();
        x.next().unwrap();
        x.skip().unwrap();
        let Some(Tok::Start(t)) = x.next().unwrap() else { panic!() };
        assert_eq!(t.name(), "c");
        assert_eq!(x.text(10).unwrap(), "xy");
    }
}
