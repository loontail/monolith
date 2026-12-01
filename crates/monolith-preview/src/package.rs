//! A zip package held in memory (office files, EPUB): parts by name, with one budget for
//! everything they unpack to, relationships (OOXML `_rels`), and pictures by their first bytes.

use std::collections::HashMap;
use std::io::Cursor;
use std::sync::atomic::{AtomicU64, Ordering};

use monolith_core::workspace::FsErrorCode;

use crate::xml::{self, Tok, Xml};
use crate::zip::{self, ZipDir};
use crate::{FILE_CAP, Result, UNPACK_CAP};

/// Parts a package may have.
const PART_COUNT: usize = 20_000;
/// The largest single part.
pub const PART_CAP: u64 = 64 << 20;
/// The largest picture, style sheet or font of a package sent to the UI.
pub const RESOURCE_CAP: u64 = 16 << 20;

pub struct Package {
    bytes: Vec<u8>,
    dir: ZipDir,
    by_name: HashMap<String, usize>,
    left: AtomicU64,
}

impl Package {
    /// Opens a package of at most [`FILE_CAP`] bytes.
    pub fn open(bytes: Vec<u8>) -> Result<Package> {
        if bytes.len() as u64 > FILE_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        // A password-protected office file is a compound file, not a zip.
        if bytes.starts_with(&crate::cfb::MAGIC) {
            return Err(FsErrorCode::Encrypted);
        }
        let dir = zip::read_dir(&mut Cursor::new(&bytes[..]), PART_COUNT)?;
        if dir.truncated {
            return Err(FsErrorCode::TooLarge);
        }
        if dir.entries.iter().any(zip::ZipEntry::encrypted) {
            return Err(FsErrorCode::Encrypted);
        }
        let mut by_name = HashMap::new();
        for (i, e) in dir.entries.iter().enumerate() {
            by_name.entry(key(&e.name)).or_insert(i);
        }
        Ok(Package { bytes, dir, by_name, left: AtomicU64::new(UNPACK_CAP) })
    }

    /// A whole budget again: each request over a package kept open unpacks under its own.
    pub fn renew(&self) {
        self.left.store(UNPACK_CAP, Ordering::Relaxed);
    }

    pub fn has(&self, name: &str) -> bool {
        self.by_name.contains_key(&key(name))
    }

    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.dir.entries.iter().map(|e| e.name.as_str())
    }

    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }

    /// A part's bytes, at most `cap`, out of the package's budget. `None` when it is missing.
    pub fn part(&self, name: &str, cap: u64) -> Result<Option<Vec<u8>>> {
        let Some(&i) = self.by_name.get(&key(name)) else { return Ok(None) };
        let limit = cap.min(self.left.load(Ordering::Relaxed));
        let (body, more) =
            zip::read_entry(&mut Cursor::new(&self.bytes[..]), &self.dir, &self.dir.entries[i], limit, None)?;
        if more {
            return Err(FsErrorCode::TooLarge);
        }
        let used = body.len() as u64;
        let mut left = self.left.load(Ordering::Relaxed);
        while let Err(now) =
            self.left.compare_exchange_weak(left, left.saturating_sub(used), Ordering::Relaxed, Ordering::Relaxed)
        {
            left = now;
        }
        Ok(Some(body))
    }

    /// An XML part as text. `None` when it is missing.
    pub fn xml(&self, name: &str) -> Result<Option<String>> {
        Ok(self.part(name, PART_CAP)?.map(|b| xml::decode(&b).into_owned()))
    }

    /// Unpacks every part without keeping it: `TooLarge` when the sum passes [`UNPACK_CAP`],
    /// or a part named by `limits` passes its own. Run before a library that reads parts
    /// without caps gets the same bytes.
    pub fn check_sizes(&self, limits: &[(&str, u64)]) -> Result<()> {
        let mut left = UNPACK_CAP;
        for e in &self.dir.entries {
            if e.is_dir() {
                continue;
            }
            let name = key(&e.name);
            let own = limits.iter().find(|(suffix, _)| name.ends_with(suffix)).map_or(UNPACK_CAP, |(_, n)| *n);
            let n = match zip::measure(&mut Cursor::new(&self.bytes[..]), &self.dir, e, own.min(left)) {
                Ok(n) => n,
                // A part the library cannot read either.
                Err(FsErrorCode::Unsupported) => 0,
                Err(e) => return Err(e),
            };
            left -= n;
        }
        Ok(())
    }

    /// The relationships of a part: id to target.
    pub fn rels(&self, part: &str) -> Result<HashMap<String, Rel>> {
        let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
        let name = if dir.is_empty() { format!("_rels/{file}.rels") } else { format!("{dir}/_rels/{file}.rels") };
        let Some(text) = self.xml(&name)? else { return Ok(HashMap::new()) };
        let mut out = HashMap::new();
        let mut x = Xml::new(&text);
        while let Some(t) = x.next()? {
            if let Tok::Start(t) = t
                && t.name() == "Relationship"
                && let (Some(id), Some(target)) = (t.attr("Id"), t.attr("Target"))
                && out.len() < 50_000
            {
                let external = t.attr("TargetMode").is_some_and(|m| m.eq_ignore_ascii_case("external"));
                let kind = t.attr("Type").unwrap_or_default();
                let target = if external { target } else { resolve(dir, &target) };
                out.insert(id, Rel { kind: kind.rsplit('/').next().unwrap_or("").to_string(), target, external });
            }
        }
        Ok(out)
    }

    /// A picture, style sheet or font for the UI: the type comes from the first bytes (and for
    /// SVG and CSS, which have none, from the name); anything else is refused.
    pub fn resource(&self, name: &str) -> Result<(Vec<u8>, &'static str)> {
        let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
        let body = self.part(name, RESOURCE_CAP)?.ok_or(FsErrorCode::NotFound)?;
        let mime = match picture_mime(&body) {
            Some(m) => m,
            None if ext == "svg" && looks_like_svg(&body) => "image/svg+xml",
            None if ext == "css" => "text/css",
            None => font_mime(&body).ok_or(FsErrorCode::Unsupported)?,
        };
        Ok((body, mime))
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rel {
    /// The last segment of the type ("image", "hyperlink", "slide").
    pub kind: String,
    /// A part name, or the address of an external target.
    pub target: String,
    pub external: bool,
}

fn key(name: &str) -> String {
    name.replace('\\', "/").trim_start_matches('/').to_ascii_lowercase()
}

/// A target relative to a folder of the package, without leaving it.
pub fn resolve(dir: &str, target: &str) -> String {
    let target = target.split(['#', '?']).next().unwrap_or("");
    let mut parts: Vec<&str> =
        if target.starts_with('/') { Vec::new() } else { dir.split('/').filter(|s| !s.is_empty()).collect() };
    for seg in target.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

/// Pictures the webview draws itself, by their first bytes.
pub fn picture_mime(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if b.starts_with(b"\xFF\xD8\xFF") {
        Some("image/jpeg")
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if b.len() > 12 && b.starts_with(b"RIFF") && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else if b.len() > 12 && &b[4..8] == b"ftyp" && (&b[8..12] == b"avif" || &b[8..12] == b"avis") {
        Some("image/avif")
    } else if b.starts_with(b"BM") && b.len() > 26 {
        Some("image/bmp")
    } else {
        None
    }
}

fn font_mime(b: &[u8]) -> Option<&'static str> {
    match b.get(..4)? {
        b"wOF2" => Some("font/woff2"),
        b"wOFF" => Some("font/woff"),
        b"OTTO" => Some("font/otf"),
        b"\0\x01\0\0" | b"true" => Some("font/ttf"),
        _ => None,
    }
}

pub fn looks_like_svg(b: &[u8]) -> bool {
    let head = xml::decode(&b[..b.len().min(1024)]);
    head.contains("<svg")
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::zip::fixture::{Part, build, package};

    #[test]
    fn parts_and_relationships() {
        let p = Package::open(package(&[
            ("word/document.xml", "<a/>"),
            (
                "word/_rels/document.xml.rels",
                r#"<Relationships><Relationship Id="r1" Type="http://x/image" Target="media/a.png"/><Relationship Id="r2" Type="x/image" Target="http://evil.example/x.png" TargetMode="External"/><Relationship Id="r3" Target="../../../up.xml"/></Relationships>"#,
            ),
        ]))
        .unwrap();
        assert_eq!(p.xml("Word/Document.xml").unwrap().as_deref(), Some("<a/>"));
        assert_eq!(p.xml("nope").unwrap(), None);
        let r = p.rels("word/document.xml").unwrap();
        assert_eq!(r["r1"], Rel { kind: "image".into(), target: "word/media/a.png".into(), external: false });
        assert!(r["r2"].external);
        assert_eq!(r["r3"].target, "up.xml");
    }

    #[test]
    fn the_budget_covers_the_whole_package() {
        // 100 entries over the same 8 MB of data: overlapping entries, 800 MB in all.
        let mut parts = vec![Part::new("p0.xml", vec![b' '; 8 << 20])];
        for i in 1..100 {
            let mut p = Part::new(&format!("p{i}.xml"), Vec::new());
            p.claim = Some(8 << 20);
            p.same_as = Some(0);
            parts.push(p);
        }
        let p = Package::open(build(&parts)).unwrap();
        assert_eq!(p.check_sizes(&[]), Err(FsErrorCode::TooLarge));
        let mut read = 0;
        let mut last = Ok(None);
        for i in 0..100 {
            last = p.part(&format!("p{i}.xml"), PART_CAP);
            if last.is_err() {
                break;
            }
            read += 1;
        }
        assert_eq!(last, Err(FsErrorCode::TooLarge));
        assert_eq!(read, 32);
    }

    #[test]
    fn resources_are_pictures_styles_and_fonts_only() {
        let p = Package::open(build(&[
            Part::new("a.png", b"\x89PNG\r\n\x1a\nrest".to_vec()),
            Part::new("evil.png", b"<html><script>1</script>".to_vec()),
            Part::new("s.svg", b"<svg/>".to_vec()),
            Part::new("x.css", b"p{}".to_vec()),
            Part::new("x.js", b"alert(1)".to_vec()),
        ]))
        .unwrap();
        assert_eq!(p.resource("a.png").unwrap().1, "image/png");
        assert_eq!(p.resource("evil.png"), Err(FsErrorCode::Unsupported));
        assert_eq!(p.resource("s.svg").unwrap().1, "image/svg+xml");
        assert_eq!(p.resource("x.css").unwrap().1, "text/css");
        assert_eq!(p.resource("x.js"), Err(FsErrorCode::Unsupported));
        assert_eq!(p.resource("none.png"), Err(FsErrorCode::NotFound));
    }

    #[test]
    fn encrypted_and_oversized_packages_are_refused() {
        let mut p = Part::new("a", "x");
        p.flags |= 1;
        assert_eq!(Package::open(build(&[p])).err(), Some(FsErrorCode::Encrypted));
        let mut ole = crate::cfb::MAGIC.to_vec();
        ole.resize(4096, 0);
        assert_eq!(Package::open(ole).err(), Some(FsErrorCode::Encrypted));
        assert_eq!(Package::open(b"hello".to_vec()).err(), Some(FsErrorCode::Damaged));
    }
}
