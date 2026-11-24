//! Font metadata: names, licence, weight, axes and the characters a font maps, from TrueType,
//! OpenType, WOFF, WOFF2 and collections. The glyphs are drawn by the webview from the file
//! itself (Chromium sanitizes web fonts); nothing here touches glyph data. Character ranges
//! are read as ranges, never walked character by character, so a font that claims every code
//! point a thousand times costs nothing. Written here because only a few fixed-size tables are
//! read, and `ttf-parser` is unmaintained (RUSTSEC-2026-0192).

use monolith_core::preview::{FontAxis, FontFacePreview, FontPreview, FontRange, PreviewNote, PreviewNoteCode};
use monolith_core::workspace::FsErrorCode;

use crate::Result;

/// Faces of a collection.
const FACE_CAP: usize = 64;
/// Ranges sent to the UI, and read from the font.
const RANGE_CAP: usize = 512;
const SEGMENT_CAP: usize = 20_000;
/// Characters of a name (licences are long).
const NAME_CAP: usize = 8192;
/// What a packed font may unpack to, in all and per table.
const UNPACK_CAP: u64 = 64 << 20;
const TABLE_CAP: usize = 16 << 20;

fn be16(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes(b.get(at..at + 2)?.try_into().ok()?))
}

fn be32(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

pub fn read(bytes: &[u8]) -> Result<FontPreview> {
    crate::guarded(|| read_inner(bytes))
}

fn read_inner(b: &[u8]) -> Result<FontPreview> {
    if b.len() as u64 > crate::FILE_CAP {
        return Err(FsErrorCode::TooLarge);
    }
    let mut notes = Vec::new();
    let (format, faces) = match b.get(..4).ok_or(FsErrorCode::Damaged)? {
        b"wOFF" => ("WOFF", vec![unpacked(&woff(b)?)?]),
        b"wOF2" => ("WOFF2", vec![unpacked(&woff2(b)?)?]),
        b"ttcf" => {
            let n = be32(b, 8).ok_or(FsErrorCode::Damaged)? as usize;
            let mut faces = Vec::new();
            for i in 0..n.min(FACE_CAP) {
                if let Some(at) = be32(b, 12 + i * 4)
                    && let Ok(f) = face(&|tag| table_of(b, at as usize, tag))
                {
                    faces.push(f);
                }
            }
            if faces.is_empty() {
                return Err(FsErrorCode::Damaged);
            }
            notes.push(PreviewNote::new(PreviewNoteCode::FirstFaceOnly, 0));
            if n > faces.len() {
                notes.push(PreviewNote::new(PreviewNoteCode::Truncated, 0));
            }
            ("Collection", faces)
        }
        magic => {
            let format = match magic {
                b"OTTO" => "OpenType",
                b"\0\x01\0\0" | b"true" => "TrueType",
                _ => return Err(FsErrorCode::Damaged),
            };
            (format, vec![face(&|tag| table_of(b, 0, tag))?])
        }
    };
    Ok(FontPreview { format: format.to_string(), faces, notes })
}

/// A table of an sfnt whose directory is at `at`.
fn table_of<'a>(b: &'a [u8], at: usize, tag: &[u8; 4]) -> Option<&'a [u8]> {
    let n = usize::from(be16(b, at + 4)?);
    (0..n).find_map(|i| {
        let r = at + 12 + i * 16;
        if b.get(r..r + 4)? != tag {
            return None;
        }
        let (from, len) = (be32(b, r + 8)? as usize, be32(b, r + 12)? as usize);
        b.get(from..from.checked_add(len)?)
    })
}

type Tables = Vec<([u8; 4], Vec<u8>)>;

/// The tables metadata needs.
const WANTED: [&[u8; 4]; 7] = [b"head", b"maxp", b"name", b"OS/2", b"post", b"cmap", b"fvar"];

fn woff(b: &[u8]) -> Result<Tables> {
    let bad = FsErrorCode::Damaged;
    let n = usize::from(be16(b, 12).ok_or(bad)?);
    let mut out = Tables::new();
    for i in 0..n {
        let r = 44 + i * 20;
        let tag: [u8; 4] = b.get(r..r + 4).and_then(|t| t.try_into().ok()).ok_or(bad)?;
        if !WANTED.contains(&&tag) || out.iter().any(|(t, _)| *t == tag) {
            continue;
        }
        let (at, packed, size) = (
            be32(b, r + 4).ok_or(bad)? as usize,
            be32(b, r + 8).ok_or(bad)? as usize,
            be32(b, r + 12).ok_or(bad)? as usize,
        );
        let raw = b.get(at..at.checked_add(packed).ok_or(bad)?).ok_or(bad)?;
        if size > TABLE_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        let data = if packed < size {
            crate::read_capped(&mut flate2::read::ZlibDecoder::new(raw), size as u64)?
        } else {
            raw.to_vec()
        };
        out.push((tag, data));
    }
    Ok(out)
}

/// The tag numbers of a WOFF2 directory.
const WOFF2_TAGS: [&[u8; 4]; 63] = [
    b"cmap", b"head", b"hhea", b"hmtx", b"maxp", b"name", b"OS/2", b"post", b"cvt ", b"fpgm", b"glyf", b"loca",
    b"prep", b"CFF ", b"VORG", b"EBDT", b"EBLC", b"gasp", b"hdmx", b"kern", b"LTSH", b"PCLT", b"VDMX", b"vhea",
    b"vmtx", b"BASE", b"GDEF", b"GPOS", b"GSUB", b"EBSC", b"JSTF", b"MATH", b"CBDT", b"CBLC", b"COLR", b"CPAL",
    b"SVG ", b"sbix", b"acnt", b"avar", b"bdat", b"bloc", b"bsln", b"cvar", b"fdsc", b"feat", b"fmtx", b"fvar",
    b"gvar", b"hsty", b"just", b"lcar", b"mort", b"morx", b"opbd", b"prop", b"trak", b"Zapf", b"Silf", b"Glat",
    b"Gloc", b"Feat", b"Sill",
];

fn base128(b: &[u8], at: &mut usize) -> Option<u32> {
    let mut v = 0u32;
    for _ in 0..5 {
        let x = *b.get(*at)?;
        *at += 1;
        v = v.checked_mul(128)?.checked_add(u32::from(x & 0x7F))?;
        if x & 0x80 == 0 {
            return Some(v);
        }
    }
    None
}

fn woff2(b: &[u8]) -> Result<Tables> {
    let bad = FsErrorCode::Damaged;
    if b.get(4..8) == Some(b"ttcf") {
        return Err(FsErrorCode::Unsupported);
    }
    let n = usize::from(be16(b, 12).ok_or(bad)?);
    let packed = be32(b, 20).ok_or(bad)? as usize;
    let mut at = 48usize;
    let mut dir: Vec<([u8; 4], u64, bool)> = Vec::new();
    for _ in 0..n {
        let flags = *b.get(at).ok_or(bad)?;
        at += 1;
        let tag: [u8; 4] = match flags & 63 {
            63 => {
                let t = b.get(at..at + 4).and_then(|t| t.try_into().ok()).ok_or(bad)?;
                at += 4;
                t
            }
            i => **WOFF2_TAGS.get(usize::from(i)).ok_or(bad)?,
        };
        let size = base128(b, &mut at).ok_or(bad)?;
        // glyf and loca are transformed at version 0, every other table at any other version.
        let version = flags >> 6;
        let transformed = if matches!(&tag, b"glyf" | b"loca") { version != 3 } else { version != 0 };
        let stored = if transformed { base128(b, &mut at).ok_or(bad)? } else { size };
        dir.push((tag, u64::from(stored), transformed));
    }
    let raw = b.get(at..at.checked_add(packed).ok_or(bad)?).ok_or(bad)?;
    let data = crate::read_capped(&mut brotli_decompressor::Decompressor::new(raw, 4096), UNPACK_CAP)?;
    let mut out = Tables::new();
    let mut p = 0u64;
    for (tag, len, transformed) in dir {
        let end = p.checked_add(len).ok_or(bad)?;
        if WANTED.contains(&&tag) && !transformed && !out.iter().any(|(t, _)| *t == tag) {
            let (from, to) = (usize::try_from(p).map_err(|_| bad)?, usize::try_from(end).map_err(|_| bad)?);
            out.push((tag, data.get(from..to).ok_or(bad)?.to_vec()));
        }
        p = end;
    }
    Ok(out)
}

fn unpacked(t: &Tables) -> Result<FontFacePreview> {
    face(&|tag| t.iter().find(|(x, _)| x == tag).map(|(_, d)| d.as_slice()))
}

/// The facts of one face, from its tables.
fn face<'a>(table: &dyn Fn(&[u8; 4]) -> Option<&'a [u8]>) -> Result<FontFacePreview> {
    let bad = FsErrorCode::Damaged;
    let head = table(b"head").ok_or(bad)?;
    if be32(head, 12) != Some(0x5F0F_3CF5) {
        return Err(bad);
    }
    let maxp = table(b"maxp").ok_or(bad)?;
    let (os2, post) = (table(b"OS/2").unwrap_or(&[]), table(b"post").unwrap_or(&[]));
    let names = table(b"name").unwrap_or(&[]);
    let name = |id: u16| pick_name(names, id);
    let (characters, ranges) = table(b"cmap").map(coverage).unwrap_or_default();
    // Italic or oblique in OS/2, italic in head, or a slant in post.
    let italic = be16(os2, 62).is_some_and(|f| f & 0x0201 != 0)
        || be16(head, 44).is_some_and(|f| f & 2 != 0)
        || be32(post, 4).is_some_and(|a| a != 0);
    Ok(FontFacePreview {
        family: name(16).or_else(|| name(1)),
        subfamily: name(17).or_else(|| name(2)),
        full_name: name(4),
        postscript_name: name(6),
        version: name(5),
        copyright: name(0),
        trademark: name(7),
        manufacturer: name(8),
        designer: name(9),
        license: name(13),
        license_url: name(14),
        glyphs: u32::from(be16(maxp, 4).ok_or(bad)?),
        units_per_em: u32::from(be16(head, 18).ok_or(bad)?),
        weight: u32::from(be16(os2, 4).unwrap_or(400).clamp(1, 1000)),
        italic,
        monospaced: be32(post, 12).is_some_and(|f| f != 0),
        axes: table(b"fvar").map(axes).unwrap_or_default(),
        characters,
        ranges,
    })
}

/// The Windows English name, else any Unicode one, else an old Macintosh one.
fn pick_name(b: &[u8], id: u16) -> Option<String> {
    let n = usize::from(be16(b, 2)?).min(4096);
    let strings = b.get(usize::from(be16(b, 4)?)..)?;
    let mut best: Option<(u8, String)> = None;
    for i in 0..n {
        let r = 6 + i * 12;
        let field = |k: usize| be16(b, r + k * 2);
        if field(3) != Some(id) {
            continue;
        }
        let (Some(platform), Some(encoding), Some(language)) = (field(0), field(1), field(2)) else { break };
        let (rank, unicode) = match (platform, encoding, language) {
            (3, 0 | 1 | 10, 0x0409) => (3, true),
            (0, _, _) | (3, 0 | 1 | 10, _) => (2, true),
            (1, 0, 0) => (1, false),
            _ => continue,
        };
        if best.as_ref().is_some_and(|(r, _)| *r >= rank) {
            continue;
        }
        let (Some(len), Some(at)) = (field(4), field(5)) else { break };
        let Some(raw) = strings.get(usize::from(at)..usize::from(at) + usize::from(len)) else { continue };
        let mut s = if unicode {
            let units = raw.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]]));
            char::decode_utf16(units).map(|c| c.unwrap_or('\u{fffd}')).collect()
        } else {
            encoding_rs::MACINTOSH.decode_without_bom_handling(raw).0.into_owned()
        };
        if !s.trim().is_empty() {
            crate::cut(&mut s, NAME_CAP);
            best = Some((rank, s));
        }
    }
    best.map(|(_, s)| s)
}

fn axes(b: &[u8]) -> Vec<FontAxis> {
    let fixed = |at: usize| be32(b, at).map(|v| v.cast_signed() as f32 / 65_536.0);
    let (Some(at), Some(n), Some(size)) = (be16(b, 4), be16(b, 8), be16(b, 10)) else { return Vec::new() };
    (0..usize::from(n).min(32))
        .filter_map(|i| {
            let r = usize::from(at) + i * usize::from(size);
            Some(FontAxis {
                tag: String::from_utf8_lossy(b.get(r..r + 4)?).into_owned(),
                min: fixed(r + 4)?,
                default: fixed(r + 8)?,
                max: fixed(r + 12)?,
            })
        })
        .collect()
}

/// The mapped characters of the best Unicode subtable (formats 4, 6, 12 and 13).
fn coverage(b: &[u8]) -> (u32, Vec<FontRange>) {
    let n = usize::from(be16(b, 2).unwrap_or(0)).min(64);
    let mut best: Option<(u8, usize)> = None;
    for i in 0..n {
        let r = 4 + i * 8;
        let (Some(platform), Some(encoding), Some(at)) = (be16(b, r), be16(b, r + 2), be32(b, r + 4)) else { break };
        let rank = match (platform, encoding) {
            (3, 10) | (0, 4 | 6) => 3,
            (3, 1) | (0, 0..=3) => 2,
            (3, 0) => 1,
            _ => continue,
        };
        if best.is_none_or(|(r, _)| rank > r) {
            best = Some((rank, at as usize));
        }
    }
    let Some(t) = best.and_then(|(_, at)| b.get(at..)) else { return (0, Vec::new()) };
    let mut raw: Vec<(u32, u32)> = Vec::new();
    match be16(t, 0) {
        Some(4) => {
            let segs = usize::from(be16(t, 6).unwrap_or(0)) / 2;
            for i in 0..segs.min(SEGMENT_CAP) {
                let (Some(end), Some(start)) = (be16(t, 14 + i * 2), be16(t, 16 + segs * 2 + i * 2)) else { break };
                // The last segment is always 0xFFFF.
                if start <= end && start != 0xFFFF {
                    raw.push((u32::from(start), u32::from(end.min(0xFFFE))));
                }
            }
        }
        Some(6) => {
            if let (Some(first), Some(count)) = (be16(t, 6), be16(t, 8))
                && count > 0
            {
                raw.push((u32::from(first), u32::from(first) + u32::from(count) - 1));
            }
        }
        Some(12 | 13) => {
            let groups = be32(t, 12).unwrap_or(0) as usize;
            for i in 0..groups.min(SEGMENT_CAP) {
                let r = 16 + i * 12;
                let (Some(start), Some(end)) = (be32(t, r), be32(t, r + 4)) else { break };
                if start <= end && start <= 0x10_FFFF {
                    raw.push((start, end.min(0x10_FFFF)));
                }
            }
        }
        _ => {}
    }
    raw.sort_unstable();
    let mut merged: Vec<FontRange> = Vec::new();
    for (first, last) in raw {
        match merged.last_mut() {
            Some(m) if first <= m.last.saturating_add(1) => m.last = m.last.max(last),
            _ => merged.push(FontRange { first, last }),
        }
    }
    let total = merged.iter().map(|r| r.last - r.first + 1).sum();
    merged.truncate(RANGE_CAP);
    (total, merged)
}

#[cfg(test)]
pub(crate) mod fixture {
    use std::io::Write;

    pub fn tables() -> Vec<([u8; 4], Vec<u8>)> {
        let mut head = vec![0u8; 54];
        head[..4].copy_from_slice(&[0, 1, 0, 0]);
        head[12..16].copy_from_slice(&0x5F0F_3CF5u32.to_be_bytes());
        head[18..20].copy_from_slice(&1000u16.to_be_bytes());
        let maxp = [&0x0000_5000u32.to_be_bytes()[..], &42u16.to_be_bytes()].concat();
        let mut os2 = vec![0u8; 78];
        os2[4..6].copy_from_slice(&700u16.to_be_bytes());
        let names = [
            (1u16, "Proba"),
            (2, "Bold"),
            (5, "Version 1.0"),
            (13, "Лицензия OFL"),
            (14, "https://example.invalid/ofl"),
        ];
        let mut name = Vec::new();
        let mut strings = Vec::new();
        name.extend_from_slice(&0u16.to_be_bytes());
        name.extend_from_slice(&(names.len() as u16).to_be_bytes());
        name.extend_from_slice(&((6 + names.len() * 12) as u16).to_be_bytes());
        for (id, s) in names {
            let raw: Vec<u8> = s.encode_utf16().flat_map(u16::to_be_bytes).collect();
            for v in [3u16, 1, 0x409, id, raw.len() as u16, strings.len() as u16] {
                name.extend_from_slice(&v.to_be_bytes());
            }
            strings.extend_from_slice(&raw);
        }
        name.extend_from_slice(&strings);
        // cmap format 12: Latin, Cyrillic, and a lie past the end of Unicode.
        let mut cmap = [0u16, 1, 3, 10].iter().flat_map(|v| v.to_be_bytes()).collect::<Vec<u8>>();
        cmap.extend_from_slice(&12u32.to_be_bytes());
        for v in [12u16, 0] {
            cmap.extend_from_slice(&v.to_be_bytes());
        }
        for v in [52u32, 0, 3, 0x20, 0x7E, 1, 0x410, 0x44F, 96, 0x1_F600, 0xFFFF_FFFF, 200] {
            cmap.extend_from_slice(&v.to_be_bytes());
        }
        let mut post = vec![0u8; 32];
        post[..4].copy_from_slice(&[0, 3, 0, 0]);
        post[12..16].copy_from_slice(&1u32.to_be_bytes());
        let mut fvar = vec![0u8; 16];
        fvar[..4].copy_from_slice(&[0, 1, 0, 0]);
        fvar[4..6].copy_from_slice(&16u16.to_be_bytes());
        fvar[8..10].copy_from_slice(&1u16.to_be_bytes());
        fvar[10..12].copy_from_slice(&20u16.to_be_bytes());
        fvar.extend_from_slice(b"wght");
        for v in [100.0f32, 400.0, 900.0] {
            fvar.extend_from_slice(&((v * 65_536.0) as i32).to_be_bytes());
        }
        fvar.extend_from_slice(&[0; 4]);
        vec![
            (*b"OS/2", os2),
            (*b"cmap", cmap),
            (*b"fvar", fvar),
            (*b"head", head),
            (*b"maxp", maxp),
            (*b"name", name),
            (*b"post", post),
        ]
    }

    pub fn ttf() -> Vec<u8> {
        let t = tables();
        let mut out = vec![0, 1, 0, 0];
        out.extend_from_slice(&(t.len() as u16).to_be_bytes());
        out.extend_from_slice(&[0; 6]);
        let mut at = 12 + t.len() * 16;
        for (tag, d) in &t {
            out.extend_from_slice(tag);
            out.extend_from_slice(&[0; 4]);
            out.extend_from_slice(&(at as u32).to_be_bytes());
            out.extend_from_slice(&(d.len() as u32).to_be_bytes());
            at += d.len().div_ceil(4) * 4;
        }
        for (_, d) in &t {
            out.extend_from_slice(d);
            out.resize(out.len().div_ceil(4) * 4, 0);
        }
        out
    }

    pub fn woff() -> Vec<u8> {
        let t = tables();
        let mut out = b"wOFF\0\x01\0\0".to_vec();
        out.extend_from_slice(&[0; 4]);
        out.extend_from_slice(&(t.len() as u16).to_be_bytes());
        out.resize(44, 0);
        let mut body = Vec::new();
        let base = 44 + t.len() * 20;
        for (tag, d) in &t {
            let mut e = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::best());
            e.write_all(d).unwrap_or_default();
            let mut z = e.finish().unwrap_or_default();
            if z.len() >= d.len() {
                z = d.clone();
            }
            out.extend_from_slice(tag);
            out.extend_from_slice(&((base + body.len()) as u32).to_be_bytes());
            out.extend_from_slice(&(z.len() as u32).to_be_bytes());
            out.extend_from_slice(&(d.len() as u32).to_be_bytes());
            out.extend_from_slice(&[0; 4]);
            body.extend_from_slice(&z);
        }
        out.extend_from_slice(&body);
        out
    }

    /// WOFF2 with a Brotli stream of uncompressed meta-blocks.
    pub fn woff2() -> Vec<u8> {
        let t = tables();
        let mut dir = Vec::new();
        let mut data = Vec::new();
        for (tag, d) in &t {
            let i = super::WOFF2_TAGS.iter().position(|x| *x == tag).unwrap_or(0) as u8;
            dir.push(i);
            let mut n = d.len() as u32;
            let mut rev = vec![(n & 0x7F) as u8];
            n >>= 7;
            while n > 0 {
                rev.push((n & 0x7F) as u8 | 0x80);
                n >>= 7;
            }
            rev.reverse();
            dir.extend_from_slice(&rev);
            data.extend_from_slice(d);
        }
        let z = brotli_stored(&data);
        let mut out = b"wOF2\0\x01\0\0".to_vec();
        out.extend_from_slice(&[0; 4]);
        out.extend_from_slice(&(t.len() as u16).to_be_bytes());
        out.resize(20, 0);
        out.extend_from_slice(&(z.len() as u32).to_be_bytes());
        out.resize(48, 0);
        out.extend_from_slice(&dir);
        out.extend_from_slice(&z);
        out
    }

    /// One stored meta-block of at most 65536 bytes, then the empty last one.
    fn brotli_stored(data: &[u8]) -> Vec<u8> {
        let mut bits: Vec<bool> = Vec::new();
        let mut put = |v: u32, n: u32| (0..n).for_each(|i| bits.push(v >> i & 1 == 1));
        // WBITS 16, not last, four nibbles of length, uncompressed.
        put(0, 1);
        put(0, 1);
        put(0, 2);
        put(data.len() as u32 - 1, 16);
        put(1, 1);
        let mut out: Vec<u8> =
            bits.chunks(8).map(|c| c.iter().enumerate().fold(0u8, |a, (i, b)| a | u8::from(*b) << i)).collect();
        out.extend_from_slice(data);
        out.push(3);
        out
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn every_container_gives_the_same_facts() {
        for (bytes, format) in [(fixture::ttf(), "TrueType"), (fixture::woff(), "WOFF"), (fixture::woff2(), "WOFF2")] {
            let p = read(&bytes).unwrap();
            assert_eq!(p.format, format);
            let f = &p.faces[0];
            assert_eq!(f.family.as_deref(), Some("Proba"));
            assert_eq!(f.license.as_deref(), Some("Лицензия OFL"));
            assert_eq!((f.glyphs, f.units_per_em, f.weight), (42, 1000, 700));
            assert!(f.monospaced);
            assert_eq!(f.axes, [FontAxis { tag: "wght".into(), min: 100.0, default: 400.0, max: 900.0 }]);
            // The range past Unicode is cut, not walked.
            assert_eq!(
                f.ranges,
                [
                    FontRange { first: 0x20, last: 0x7E },
                    FontRange { first: 0x410, last: 0x44F },
                    FontRange { first: 0x1_F600, last: 0x10_FFFF }
                ]
            );
        }
    }

    #[test]
    fn a_collection_and_the_old_names() {
        // Two faces over one font's tables, and an offset that points nowhere.
        let t = fixture::ttf();
        let mut ttc = b"ttcf\0\x01\0\0".to_vec();
        let base = 12 + 3 * 4;
        for v in [3u32, base, base, 0xFFFF_0000] {
            ttc.extend_from_slice(&v.to_be_bytes());
        }
        let at = ttc.len();
        ttc.extend_from_slice(&t);
        // The tables' offsets count from the file's start.
        let n = usize::from(be16(&t, 4).unwrap());
        for i in 0..n {
            let r = at + 12 + i * 16 + 8;
            let moved = be32(&ttc, r).unwrap() + at as u32;
            ttc[r..r + 4].copy_from_slice(&moved.to_be_bytes());
        }
        let p = read(&ttc).unwrap();
        assert_eq!((p.format.as_str(), p.faces.len()), ("Collection", 2));
        assert_eq!(p.faces[1].family.as_deref(), Some("Proba"));
        assert_eq!(p.notes.len(), 2);
        // A Macintosh Roman name, used when there is no Unicode one.
        let mut name = vec![0, 0, 0, 1, 0, 18];
        for v in [1u16, 0, 0, 1, 4, 0] {
            name.extend_from_slice(&v.to_be_bytes());
        }
        name.extend_from_slice(b"Caf\x8E");
        assert_eq!(pick_name(&name, 1).as_deref(), Some("Café"));
        assert_eq!(pick_name(&name, 2), None);
    }

    #[test]
    fn packed_bombs_are_refused() {
        let mut z = Vec::new();
        {
            use std::io::Write;
            let mut e = flate2::write::ZlibEncoder::new(&mut z, flate2::Compression::best());
            e.write_all(&vec![0u8; 40 << 20]).unwrap();
            e.finish().unwrap();
        }
        let mut w = b"wOFF\0\x01\0\0\0\0\0\0\0\x01".to_vec();
        w.resize(44, 0);
        w.extend_from_slice(b"name");
        for v in [64u32, z.len() as u32, 1 << 20, 0] {
            w.extend_from_slice(&v.to_be_bytes());
        }
        w.extend_from_slice(&z);
        assert_eq!(read(&w).err(), Some(FsErrorCode::TooLarge));
    }

    #[test]
    fn broken_fonts_never_panic() {
        for base in [fixture::ttf(), fixture::woff(), fixture::woff2()] {
            for i in 0..base.len() {
                for v in [0u8, 0xFF, base[i] ^ 0x33] {
                    let mut bad = base.clone();
                    bad[i] = v;
                    let _ = read_inner(&bad);
                }
            }
            for n in (0..base.len()).step_by(7) {
                let _ = read_inner(&base[..n]);
            }
        }
        assert_eq!(read(b"").err(), Some(FsErrorCode::Damaged));
        assert_eq!(read(b"hello world").err(), Some(FsErrorCode::Damaged));
        let mut ttc = b"ttcf\0\x01\0\0\xFF\xFF\xFF\xFF".to_vec();
        ttc.resize(100, 0);
        assert_eq!(read(&ttc).err(), Some(FsErrorCode::Damaged));
    }
}
