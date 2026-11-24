//! EPUB books: the metadata, the reading order with the table of contents, and one chapter as
//! HTML for W4-01's static viewer frame. The chapter is rebuilt from its XML, so scripts,
//! frames, forms, handlers, refreshes and remote addresses are gone before the frame's own
//! three layers (its sanitizer, `sandbox=""` and its CSP) see it. Encrypted (DRM) parts are
//! refused.

use std::collections::HashMap;

use monolith_core::preview::{EpubChapter, EpubPreview, PreviewNote, PreviewNoteCode};
use monolith_core::workspace::FsErrorCode;

use crate::Result;
use crate::package::{Package, resolve};
use crate::xml::{Tok, Xml};

const CHAPTER_CAP: usize = 5000;
/// A chapter's HTML (the viewer frame takes 8 MiB).
const HTML_CAP: usize = 6 << 20;

struct Item {
    href: String,
    media: String,
    properties: String,
}

pub struct Book {
    p: Package,
    preview: EpubPreview,
}

impl Book {
    pub fn open(bytes: Vec<u8>) -> Result<Book> {
        crate::guarded(|| Book::open_inner(bytes))
    }

    fn open_inner(bytes: Vec<u8>) -> Result<Book> {
        let p = Package::open(bytes)?;
        let container = p.xml("META-INF/container.xml")?.ok_or(FsErrorCode::Damaged)?;
        let mut opf_path = None;
        let mut x = Xml::new(&container);
        while let Some(t) = x.next()? {
            if let Tok::Start(t) = t
                && t.name() == "rootfile"
                && opf_path.is_none()
            {
                opf_path = t.attr("full-path");
            }
        }
        let opf_path = resolve("", &opf_path.ok_or(FsErrorCode::Damaged)?);
        let dir = opf_path.rsplit_once('/').map_or("", |(d, _)| d).to_string();
        let opf = p.xml(&opf_path)?.ok_or(FsErrorCode::Damaged)?;
        let mut preview = EpubPreview {
            title: None,
            authors: Vec::new(),
            language: None,
            publisher: None,
            chapters: Vec::new(),
            notes: Vec::new(),
        };
        let mut items: HashMap<String, Item> = HashMap::new();
        let mut spine: Vec<String> = Vec::new();
        let mut toc_id = None;
        let mut truncated = false;
        let mut x = Xml::new(&opf);
        while let Some(t) = x.next()? {
            let Tok::Start(t) = t else { continue };
            match t.name() {
                "title" if preview.title.is_none() => preview.title = some(x.text(300)?),
                "creator" if preview.authors.len() < 20 => preview.authors.extend(some(x.text(200)?)),
                "language" if preview.language.is_none() => preview.language = some(x.text(40)?),
                "publisher" if preview.publisher.is_none() => preview.publisher = some(x.text(200)?),
                "item" => {
                    if let (Some(id), Some(href)) = (t.attr("id"), t.attr("href"))
                        && items.len() < 20_000
                    {
                        let item = Item {
                            href: resolve(&dir, &percent_decode(&href)),
                            media: t.attr("media-type").unwrap_or_default(),
                            properties: t.attr("properties").unwrap_or_default(),
                        };
                        items.insert(id, item);
                    }
                }
                "spine" => toc_id = t.attr("toc"),
                "itemref" => match t.attr("idref") {
                    Some(id) if spine.len() < CHAPTER_CAP => spine.push(id),
                    Some(_) => truncated = true,
                    None => {}
                },
                _ => {}
            }
        }
        let nav = items.values().find(|i| i.properties.split_whitespace().any(|p| p == "nav")).map(|i| i.href.clone());
        let ncx = toc_id.and_then(|id| items.get(&id)).map(|i| i.href.clone());
        let mut titles: HashMap<String, (String, u8)> = HashMap::new();
        if let Some(n) = nav {
            let _ = read_toc(&p, &n, true, &mut titles);
        }
        if titles.is_empty()
            && let Some(n) = ncx
        {
            let _ = read_toc(&p, &n, false, &mut titles);
        }
        let mut missing = 0;
        for id in spine {
            let Some(item) = items.get(&id).filter(|i| is_page(&i.media, &i.href) && p.has(&i.href)) else {
                missing += 1;
                continue;
            };
            let found = titles.get(&item.href);
            preview.chapters.push(EpubChapter {
                part: item.href.clone(),
                title: found.map(|(t, _)| t.clone()),
                depth: found.map_or(0, |(_, d)| *d),
            });
        }
        if preview.chapters.is_empty() {
            return Err(FsErrorCode::Damaged);
        }
        let scripts =
            items.values().filter(|i| i.media.contains("javascript") || i.properties.contains("scripted")).count();
        for (code, n) in [(PreviewNoteCode::Unreadable, missing), (PreviewNoteCode::ActiveBlocked, scripts)] {
            if n > 0 {
                preview.notes.push(PreviewNote::new(code, n));
            }
        }
        if truncated {
            preview.notes.push(PreviewNote::new(PreviewNoteCode::Truncated, 0));
        }
        Ok(Book { p, preview })
    }

    pub fn preview(&self) -> EpubPreview {
        self.preview.clone()
    }

    pub fn weight(&self) -> usize {
        self.p.bytes().len()
    }

    /// A chapter as HTML.
    pub fn chapter(&self, index: usize) -> Result<String> {
        crate::guarded(|| {
            let part = &self.preview.chapters.get(index).ok_or(FsErrorCode::NotFound)?.part;
            self.p.renew();
            let text = self.p.xml(part)?.ok_or(FsErrorCode::NotFound)?;
            html(&text)
        })
    }

    /// A picture, style sheet or font of the book.
    pub fn resource(&self, part: &str) -> Result<(Vec<u8>, &'static str)> {
        crate::guarded(|| {
            self.p.renew();
            self.p.resource(part)
        })
    }
}

fn some(s: String) -> Option<String> {
    let t = s.trim();
    (!t.is_empty()).then(|| t.to_string())
}

fn is_page(media: &str, href: &str) -> bool {
    let ext = href.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(media, "application/xhtml+xml" | "text/html") || matches!(ext.as_str(), "xhtml" | "html" | "htm")
}

pub(crate) fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%').then(|| s.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(v) => {
                out.push(v);
                i += 3;
            }
            None => {
                out.push(b[i]);
                i += 1;
            }
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

/// Titles by part, from a navigation document or an NCX.
fn read_toc(p: &Package, part: &str, nav: bool, out: &mut HashMap<String, (String, u8)>) -> Result<()> {
    let Some(text) = p.xml(part)? else { return Ok(()) };
    let dir = part.rsplit_once('/').map_or("", |(d, _)| d).to_string();
    let mut x = Xml::new(&text);
    let mut depth = 0i32;
    let mut in_toc = !nav;
    let mut label = String::new();
    while let Some(t) = x.next()? {
        if out.len() >= CHAPTER_CAP {
            break;
        }
        let mut add = |target: &str, title: String, depth: i32| {
            let key = resolve(&dir, &percent_decode(target));
            let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
            if !title.is_empty() {
                out.entry(key).or_insert((title, u8::try_from((depth - 1).clamp(0, 8)).unwrap_or(0)));
            }
        };
        match t {
            Tok::Start(t) => match t.name() {
                "nav" if nav => in_toc = t.attr("type").is_none_or(|v| v == "toc"),
                "ol" if in_toc && nav => depth += 1,
                "a" if in_toc && nav => {
                    let href = t.attr("href").unwrap_or_default();
                    let title = x.text(300)?;
                    add(&href, title, depth);
                }
                "navPoint" if !nav => depth += 1,
                "text" if !nav && depth > 0 => label = x.text(300)?,
                "content" if !nav && depth > 0 => {
                    let src = t.attr("src").unwrap_or_default();
                    add(&src, std::mem::take(&mut label), depth);
                }
                _ => {}
            },
            Tok::End(n) => match n.as_str() {
                "nav" if nav => in_toc = false,
                "ol" if nav => depth -= 1,
                "navPoint" if !nav => depth -= 1,
                _ => {}
            },
            Tok::Text(_) => {}
        }
    }
    Ok(())
}

/// Elements dropped with everything in them.
const DROP: &[&str] = &[
    "script",
    "noscript",
    "iframe",
    "frame",
    "frameset",
    "object",
    "embed",
    "applet",
    "base",
    "form",
    "input",
    "button",
    "select",
    "textarea",
    "template",
    "audio",
    "video",
    "source",
    "track",
    "canvas",
    "portal",
    "math-script",
    "animate",
    "animateTransform",
    "animateMotion",
    "set",
    "foreignObject",
    "dialog",
    "slot",
];
const VOID: &[&str] = &["area", "br", "col", "hr", "img", "link", "meta", "param", "wbr"];
/// Attributes kept; `style` is the book's look, addresses are checked.
const KEEP: &[&str] = &[
    "id",
    "class",
    "style",
    "lang",
    "dir",
    "title",
    "alt",
    "width",
    "height",
    "colspan",
    "rowspan",
    "align",
    "valign",
    "border",
    "cellpadding",
    "cellspacing",
    "start",
    "type",
    "value",
    "rel",
    "media",
    "charset",
    "viewBox",
    "d",
    "x",
    "y",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "x1",
    "y1",
    "x2",
    "y2",
    "points",
    "fill",
    "stroke",
    "stroke-width",
    "transform",
    "href",
    "src",
    "preserveAspectRatio",
    "bgcolor",
    "color",
    "face",
    "size",
];

/// A part of the book itself: no scheme, no host.
fn local_address(v: &str) -> bool {
    let t = v.trim();
    !t.starts_with("//") && !t.starts_with('\\') && !t.split(['/', '?', '#']).next().unwrap_or("").contains(':')
}

fn escape(s: &str, out: &mut String) {
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            c => out.push(c),
        }
    }
}

/// Rebuilds a chapter as HTML: only elements and attributes that show something, every void
/// element and empty element as HTML writes it.
fn html(text: &str) -> Result<String> {
    let mut x = Xml::new(text);
    let mut out = String::from("<!doctype html><html><head><meta charset=\"utf-8\"></head><body>");
    // `<head>` content is taken out of order by the HTML parser: links and styles go first.
    let mut open: Vec<String> = Vec::new();
    let mut broken = false;
    loop {
        let t = match x.next() {
            Ok(Some(t)) => t,
            Ok(None) => break,
            // A chapter that breaks off shows what came before.
            Err(_) => {
                broken = true;
                break;
            }
        };
        if out.len() > HTML_CAP {
            broken = true;
            break;
        }
        match t {
            Tok::Start(t) => {
                let name = t.name().to_string();
                let lower = name.to_ascii_lowercase();
                if DROP.iter().any(|d| d.eq_ignore_ascii_case(&lower)) {
                    if x.skip().is_err() {
                        broken = true;
                        break;
                    }
                    continue;
                }
                if matches!(lower.as_str(), "html" | "head" | "body" | "title" | "meta") {
                    if matches!(lower.as_str(), "title" | "meta") && x.skip().is_err() {
                        broken = true;
                        break;
                    }
                    continue;
                }
                if !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') || name.is_empty() {
                    if x.skip().is_err() {
                        broken = true;
                        break;
                    }
                    continue;
                }
                if lower == "link" && !t.attr("rel").is_some_and(|r| r.eq_ignore_ascii_case("stylesheet")) {
                    let _ = x.skip();
                    continue;
                }
                out.push('<');
                out.push_str(&name);
                for (k, v) in t.attrs() {
                    let local = k.rsplit(':').next().unwrap_or("");
                    if !KEEP.contains(&local) {
                        continue;
                    }
                    if matches!(local, "href" | "src") && !local_address(&v) {
                        continue;
                    }
                    out.push(' ');
                    out.push_str(local);
                    out.push_str("=\"");
                    escape(&v, &mut out);
                    out.push('"');
                }
                out.push('>');
                if !VOID.contains(&lower.as_str()) {
                    open.push(name);
                }
            }
            Tok::End(name) => {
                if open.last() == Some(&name) {
                    open.pop();
                    out.push_str("</");
                    out.push_str(&name);
                    out.push('>');
                }
            }
            Tok::Text(t) => {
                // A style sheet is not HTML text; `</style` in it would end it early.
                if open.last().is_some_and(|n| n.eq_ignore_ascii_case("style")) {
                    out.push_str(&t.replace("</", "<\\/"));
                } else {
                    escape(&t, &mut out);
                }
            }
        }
    }
    if broken && out.len() < 100 {
        return Err(FsErrorCode::Damaged);
    }
    while let Some(n) = open.pop() {
        out.push_str(&format!("</{n}>"));
    }
    out.push_str("</body></html>");
    Ok(out)
}

#[cfg(test)]
pub(crate) mod fixture {
    use crate::zip::fixture::{Part, build};

    pub fn epub(chapter: &str, extra: &[Part]) -> Vec<u8> {
        let mut parts = vec![
            Part::new("mimetype", "application/epub+zip"),
            Part::new(
                "META-INF/container.xml",
                r#"<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>"#,
            ),
            Part::new(
                "OPS/book.opf",
                r#"<package><metadata><dc:title>A book</dc:title><dc:creator>An author</dc:creator><dc:language>ru</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="text/ch%201.xhtml" media-type="application/xhtml+xml"/><item id="js" href="x.js" media-type="text/javascript"/><item id="gone" href="none.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="gone"/></spine></package>"#,
            ),
            Part::new(
                "OPS/nav.xhtml",
                r#"<html><nav epub:type="toc"><ol><li><a href="text/ch%201.xhtml#a">Chapter <b>one</b></a></li></ol></nav></html>"#,
            ),
            Part::new("OPS/text/ch 1.xhtml", chapter.as_bytes()),
            Part::new("OPS/img/a.png", b"\x89PNG\r\n\x1a\nrest".to_vec()),
        ];
        parts.extend_from_slice(extra);
        build(&parts)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::fixture::epub;
    use super::*;
    use crate::zip::fixture::{Part, build};

    const HOSTILE: &str = r##"<?xml version="1.0"?><!DOCTYPE html [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]>
      <html xmlns="http://www.w3.org/1999/xhtml"><head><title/><meta http-equiv="refresh" content="0;url=http://evil.example"/>
      <link rel="stylesheet" href="../css/a.css"/><link rel="stylesheet" href="http://evil.example/a.css"/><link rel="preload" href="b.js"/>
      <script src="x.js"/><script>window.__ran = 1</script><style>p { color: red } </style></head>
      <body onload="window.__ran = 1"><p onclick="x()" style="color:blue">Text &x; &nbsp;&amp;&lt;b&gt;</p><a id="t"/><p>after</p>
      <img src="../img/a.png" alt="pic" onerror="x()"/><img src="https://track.example/p.png"/><img src="data:text/html,x"/>
      <a href="javascript:x()">js</a><iframe src="http://evil.example"><p>in</p></iframe><form action="http://evil.example"><input/></form>
      <svg viewBox="0 0 1 1"><script>x()</script><image xlink:href="../img/a.png"/><foreignObject><p>f</p></foreignObject><set attributeName="onload"/></svg>
      <object data="x"/><br/></body></html>"##;

    #[test]
    fn metadata_and_reading_order() {
        let b = Book::open(epub("<html><body><p>x</p></body></html>", &[])).unwrap();
        let p = b.preview();
        assert_eq!((p.title.as_deref(), p.language.as_deref()), (Some("A book"), Some("ru")));
        assert_eq!(p.authors, ["An author"]);
        assert_eq!(
            p.chapters,
            [EpubChapter { part: "OPS/text/ch 1.xhtml".into(), title: Some("Chapter one".into()), depth: 0 }]
        );
        assert_eq!(
            p.notes,
            [PreviewNote::new(PreviewNoteCode::Unreadable, 1), PreviewNote::new(PreviewNoteCode::ActiveBlocked, 1)]
        );
        assert_eq!(b.resource("OPS/img/a.png").unwrap().1, "image/png");
        assert_eq!(b.resource("OPS/book.opf").err(), Some(FsErrorCode::Unsupported));
        assert_eq!(b.resource("../../x.png").err(), Some(FsErrorCode::NotFound));
        assert_eq!(b.chapter(5).err(), Some(FsErrorCode::NotFound));
    }

    #[test]
    fn a_hostile_chapter_loses_everything_active_and_remote() {
        let b = Book::open(epub(HOSTILE, &[])).unwrap();
        let h = b.chapter(0).unwrap();
        for bad in [
            "script",
            "__ran",
            "onload",
            "onclick",
            "onerror",
            "http://",
            "https://",
            "javascript:",
            "data:",
            "iframe",
            "<form",
            "<input",
            "refresh",
            "foreignObject",
            "<set",
            "<object",
            "fonts]",
            "preload",
        ] {
            assert!(!h.contains(bad), "{bad} in {h}");
        }
        for good in [
            r#"<link rel="stylesheet" href="../css/a.css">"#,
            r#"<p style="color:blue">Text &amp;x; "#,
            "&amp;&lt;b&gt;</p>",
            // An empty <a/> is closed, so the text after it is not a link.
            r#"<a id="t"></a><p>after</p>"#,
            r#"<img src="../img/a.png" alt="pic">"#,
            r#"<image href="../img/a.png"></image>"#,
            "<a>js</a>",
            "<style>p { color: red } </style>",
            "<br>",
        ] {
            assert!(h.contains(good), "{good} not in {h}");
        }
    }

    #[test]
    fn a_style_sheet_cannot_end_its_element() {
        let h = html("<html><style>a{}<![CDATA[</style><script>x</script>]]></style><p>t</p></html>").unwrap();
        assert!(!h.contains("</style><script"), "{h}");
        assert_eq!(h.matches("</style>").count(), 1);
    }

    #[test]
    fn broken_books() {
        assert_eq!(Book::open(b"x".to_vec()).err(), Some(FsErrorCode::Damaged));
        assert_eq!(Book::open(build(&[Part::new("a", "b")])).err(), Some(FsErrorCode::Damaged));
        let b = Book::open(epub("<html><body><p>start</p><p>half", &[])).unwrap();
        assert!(b.chapter(0).unwrap().contains("<p>start</p><p>half</p>"));
        let b = Book::open(epub(&"<div>".repeat(100_000), &[])).unwrap();
        let _ = b.chapter(0);
        let big = format!("<html><body>{}</body></html>", "<p>x</p>".repeat(2_000_000));
        let h = Book::open(epub(&big, &[])).unwrap().chapter(0).unwrap();
        assert!(h.len() < HTML_CAP + 1000);
    }

    #[test]
    fn addresses() {
        assert!(local_address("../img/a.png") && local_address("a.png#x:y") && local_address("a?b=c:d"));
        for bad in ["http://x", "//x/y", "javascript:x", " data:x", "\\\\x\\y", "file:///c:/x"] {
            assert!(!local_address(bad), "{bad}");
        }
        assert_eq!(percent_decode("a%20b%zz%D1%89"), "a b%zzщ");
    }
}
