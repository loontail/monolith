//! Pictures the webview does not draw itself, as PNG: TIFF, TGA, DDS, QOI, PNM, HDR and
//! OpenEXR through the `image` crate under its limits, and the composite image of a PSD.
//! HEIC, camera RAW and JPEG XR have no decoder here (the open ones are LGPL): they open with
//! their own app.

use std::io::Cursor;

use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits};
use monolith_core::workspace::FsErrorCode;

use crate::{FILE_CAP, Result};

/// Decoded images may not be wider or taller than this, nor allocate more.
pub const MAX_SIDE: u32 = 16_384;
pub const MAX_ALLOC: u64 = 512 << 20;
/// Decoded HDR and OpenEXR pictures.
const MAX_FLOAT: u64 = 160 << 20;
/// Pixels of a PSD.
const PSD_PIXELS: u64 = 48_000_000;
/// The shown picture's longest side.
pub const SHOWN_SIDE: u32 = 4096;

/// Whether this module shows a file of this name.
pub fn handles(name: &str) -> bool {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    matches!(
        ext.as_str(),
        "tif" | "tiff" | "tga" | "dds" | "qoi" | "pbm" | "pgm" | "ppm" | "pnm" | "pam" | "hdr" | "exr" | "psd"
    )
}

/// The picture as a PNG, no side longer than `max_side`.
pub fn to_png(name: &str, bytes: &[u8], max_side: u32) -> Result<Vec<u8>> {
    crate::guarded(|| {
        if bytes.len() as u64 > FILE_CAP {
            return Err(FsErrorCode::TooLarge);
        }
        let img = if bytes.starts_with(b"8BPS") { psd(bytes)? } else { decode(name, bytes)? };
        let max = max_side.clamp(16, SHOWN_SIDE);
        let img = if img.width() > max || img.height() > max { img.thumbnail(max, max) } else { img };
        let mut out = Vec::new();
        img.write_to(&mut Cursor::new(&mut out), ImageFormat::Png).map_err(|_| FsErrorCode::Unavailable)?;
        Ok(out)
    })
}

fn decode(name: &str, bytes: &[u8]) -> Result<DynamicImage> {
    let mut r = ImageReader::new(Cursor::new(bytes)).with_guessed_format().map_err(|_| FsErrorCode::Damaged)?;
    // TGA has no magic bytes.
    if r.format().is_none() && name.to_ascii_lowercase().ends_with(".tga") {
        r.set_format(ImageFormat::Tga);
    }
    let format = r.format().ok_or(FsErrorCode::Damaged)?;
    let allowed = matches!(
        format,
        ImageFormat::Tiff
            | ImageFormat::Tga
            | ImageFormat::Dds
            | ImageFormat::Qoi
            | ImageFormat::Pnm
            | ImageFormat::Hdr
            | ImageFormat::OpenExr
    );
    if !allowed {
        return Err(FsErrorCode::Unsupported);
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(MAX_ALLOC);
    r.limits(limits);
    let fail = |e: image::ImageError| match e {
        image::ImageError::Limits(_) => FsErrorCode::TooLarge,
        image::ImageError::Unsupported(_) => FsErrorCode::Unsupported,
        _ => FsErrorCode::Damaged,
    };
    let mut decoder = r.into_decoder().map_err(fail)?;
    // Not every decoder checks its limits itself.
    let (w, h) = decoder.dimensions();
    // Floats grow again on their way to eight bits.
    let cap = if matches!(format, ImageFormat::Hdr | ImageFormat::OpenExr) { MAX_FLOAT } else { MAX_ALLOC };
    if w > MAX_SIDE || h > MAX_SIDE || decoder.total_bytes() > cap {
        return Err(FsErrorCode::TooLarge);
    }
    let orientation = decoder.orientation().ok();
    let mut img = DynamicImage::from_decoder(decoder).map_err(fail)?;
    if let Some(o) = orientation {
        img.apply_orientation(o);
    }
    // Linear light (HDR, EXR) to what a screen expects; the rest is clipped.
    if matches!(format, ImageFormat::Hdr | ImageFormat::OpenExr) {
        let mut f = img.into_rgba32f();
        for p in f.pixels_mut() {
            for c in &mut p.0[..3] {
                *c = srgb(*c);
            }
            p.0[3] = if p.0[3].is_finite() { p.0[3].clamp(0.0, 1.0) } else { 1.0 };
        }
        img = DynamicImage::ImageRgba32F(f);
    }
    Ok(match img {
        DynamicImage::ImageRgb32F(_) | DynamicImage::ImageRgba32F(_) => DynamicImage::ImageRgba8(img.into_rgba8()),
        other => other,
    })
}

fn srgb(v: f32) -> f32 {
    if !v.is_finite() || v <= 0.0 {
        return 0.0;
    }
    if v >= 1.0 {
        return 1.0;
    }
    if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 }
}

struct Be<'a> {
    b: &'a [u8],
    at: usize,
}

impl<'a> Be<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        let end = self.at.checked_add(n).ok_or(FsErrorCode::Damaged)?;
        let v = self.b.get(self.at..end).ok_or(FsErrorCode::Damaged)?;
        self.at = end;
        Ok(v)
    }
    fn u16(&mut self) -> Result<u16> {
        let v = self.take(2)?;
        Ok(u16::from_be_bytes([v[0], v[1]]))
    }
    fn u32(&mut self) -> Result<u32> {
        let v = self.take(4)?;
        Ok(u32::from_be_bytes([v[0], v[1], v[2], v[3]]))
    }
    fn block(&mut self) -> Result<&'a [u8]> {
        let n = self.u32()? as usize;
        self.take(n)
    }
}

/// The composite image Photoshop keeps at the end of the file ("Maximize compatibility").
fn psd(b: &[u8]) -> Result<DynamicImage> {
    let mut r = Be { b, at: 4 };
    // Version 2 (PSB) has other sizes.
    if r.u16()? != 1 {
        return Err(FsErrorCode::Unsupported);
    }
    r.take(6)?;
    let channels = usize::from(r.u16()?);
    let (h, w) = (r.u32()?, r.u32()?);
    let (depth, mode) = (r.u16()?, r.u16()?);
    if w == 0 || h == 0 || channels == 0 || channels > 56 {
        return Err(FsErrorCode::Damaged);
    }
    if w > MAX_SIDE || h > MAX_SIDE || u64::from(w) * u64::from(h) > PSD_PIXELS {
        return Err(FsErrorCode::TooLarge);
    }
    if !matches!(depth, 8 | 16) {
        return Err(FsErrorCode::Unsupported);
    }
    let palette = r.block()?;
    r.block()?;
    let layers = r.block()?;
    // A negative layer count says the first extra channel is the composite's transparency.
    let transparent = layers.len() >= 6 && i16::from_be_bytes([layers[4], layers[5]]) < 0;
    let colors = match mode {
        1 | 2 | 8 => 1,
        3 => 3,
        4 => 4,
        _ => return Err(FsErrorCode::Unsupported),
    };
    if channels < colors || (mode == 2 && palette.len() < 768) {
        return Err(FsErrorCode::Damaged);
    }
    let alpha = transparent && channels > colors;
    let planes = colors + usize::from(alpha);
    let (w, h) = (w as usize, h as usize);
    let bytes = if depth == 16 { 2 } else { 1 };
    let row_bytes = w * bytes;
    let packed = match r.u16()? {
        0 => false,
        1 => true,
        _ => return Err(FsErrorCode::Unsupported),
    };
    let counts: Vec<usize> = if packed {
        // Every row's packed length comes first, for all channels.
        let raw = r.take(channels * h * 2)?;
        raw.as_chunks::<2>().0.iter().map(|c| usize::from(u16::from_be_bytes(*c))).collect()
    } else {
        Vec::new()
    };
    // The data must be there before the canvas is.
    let left = b.len() - r.at;
    if !packed && left < channels * h * row_bytes {
        return Err(FsErrorCode::Damaged);
    }
    // Four bytes a pixel: the planes land in their own place and are mixed in place.
    let mut rgba = vec![255u8; w * h * 4];
    let mut row = Vec::with_capacity(row_bytes);
    for plane in 0..channels {
        if plane >= planes {
            break;
        }
        for y in 0..h {
            let src: &[u8] = if packed {
                row.clear();
                unpack_bits(r.take(counts[plane * h + y])?, row_bytes, &mut row)?;
                &row
            } else {
                r.take(row_bytes)?
            };
            let out = &mut rgba[y * w * 4..(y + 1) * w * 4];
            for x in 0..w {
                out[x * 4 + plane] = src[x * bytes];
            }
        }
    }
    for px in rgba.as_chunks_mut::<4>().0 {
        match mode {
            1 | 8 => {
                let a = if alpha { px[1] } else { 255 };
                (px[1], px[2], px[3]) = (px[0], px[0], a);
            }
            2 => {
                let a = if alpha { px[1] } else { 255 };
                let i = usize::from(px[0]);
                (px[0], px[1], px[2], px[3]) = (palette[i], palette[256 + i], palette[512 + i], a);
            }
            3 => {
                if !alpha {
                    px[3] = 255;
                }
            }
            // CMYK is stored inverted (255 is no ink). A fifth (alpha) plane is not kept.
            _ => {
                let k = u16::from(px[3]);
                for c in &mut px[..3] {
                    *c = (u16::from(*c) * k / 255) as u8;
                }
                px[3] = 255;
            }
        }
    }
    let img = image::RgbaImage::from_raw(w as u32, h as u32, rgba).ok_or(FsErrorCode::Damaged)?;
    Ok(DynamicImage::ImageRgba8(img))
}

/// PackBits, to exactly `size` bytes.
fn unpack_bits(src: &[u8], size: usize, out: &mut Vec<u8>) -> Result<()> {
    let mut p = 0;
    while out.len() < size {
        let n = src.get(p).ok_or(FsErrorCode::Damaged)?.cast_signed();
        p += 1;
        match n {
            0.. => {
                let k = n as usize + 1;
                out.extend_from_slice(src.get(p..p + k).ok_or(FsErrorCode::Damaged)?);
                p += k;
            }
            -128 => {}
            _ => {
                let v = *src.get(p).ok_or(FsErrorCode::Damaged)?;
                p += 1;
                out.resize(out.len() + usize::from(n.unsigned_abs()) + 1, v);
            }
        }
    }
    out.truncate(size);
    Ok(())
}

#[cfg(test)]
pub(crate) mod fixture {
    /// A PSD of `planes` raw or PackBits 8-bit planes.
    pub fn psd(w: u32, h: u32, mode: u16, planes: &[Vec<u8>], packed: bool, negative_layers: bool) -> Vec<u8> {
        let mut out = b"8BPS\0\x01\0\0\0\0\0\0".to_vec();
        out.extend_from_slice(&(planes.len() as u16).to_be_bytes());
        out.extend_from_slice(&h.to_be_bytes());
        out.extend_from_slice(&w.to_be_bytes());
        out.extend_from_slice(&8u16.to_be_bytes());
        out.extend_from_slice(&mode.to_be_bytes());
        out.extend_from_slice(&[0; 8]);
        if negative_layers {
            out.extend_from_slice(&[0, 0, 0, 6, 0, 0, 0, 2, 0xFF, 0xFF]);
        } else {
            out.extend_from_slice(&[0; 4]);
        }
        out.extend_from_slice(&u16::from(packed).to_be_bytes());
        if packed {
            let mut data = Vec::new();
            for p in planes {
                for row in p.chunks(w as usize) {
                    let mut z = vec![(row.len() - 1) as u8];
                    z.extend_from_slice(row);
                    out.extend_from_slice(&(z.len() as u16).to_be_bytes());
                    data.extend_from_slice(&z);
                }
            }
            out.extend_from_slice(&data);
        } else {
            for p in planes {
                out.extend_from_slice(p);
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn encode(f: ImageFormat) -> Vec<u8> {
        let mut out = Vec::new();
        let c = &mut Cursor::new(&mut out);
        let rgb = image::RgbImage::from_fn(
            8,
            4,
            |x, _| if x < 4 { image::Rgb([200, 10, 10]) } else { image::Rgb([0, 0, 0]) },
        );
        match f {
            ImageFormat::Hdr | ImageFormat::OpenExr => {
                let f32 = DynamicImage::ImageRgb8(rgb).into_rgb32f();
                DynamicImage::ImageRgb32F(f32).write_to(c, f).unwrap();
            }
            _ => DynamicImage::ImageRgb8(rgb).write_to(c, f).unwrap(),
        }
        out
    }

    fn shown(name: &str, b: &[u8]) -> Result<image::RgbaImage> {
        to_png(name, b, 4096).map(|p| image::load_from_memory(&p).unwrap().to_rgba8())
    }

    #[test]
    fn one_picture_per_format() {
        for (name, f) in [
            ("a.tiff", ImageFormat::Tiff),
            ("a.tga", ImageFormat::Tga),
            ("a.qoi", ImageFormat::Qoi),
            ("a.ppm", ImageFormat::Pnm),
            ("a.hdr", ImageFormat::Hdr),
            ("a.exr", ImageFormat::OpenExr),
        ] {
            let img = shown(name, &encode(f)).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!(img.dimensions(), (8, 4), "{name}");
            assert!(img.get_pixel(0, 0).0[0] > 190, "{name}: {:?}", img.get_pixel(0, 0));
            assert_eq!(img.get_pixel(7, 3).0[0], 0, "{name}");
        }
        // An uncompressed block of DXT1: 4 x 4 of one colour (565 red).
        let mut dds = b"DDS ".to_vec();
        let mut h = [0u8; 124];
        h[0..4].copy_from_slice(&124u32.to_le_bytes());
        h[4..8].copy_from_slice(&0x0008_1007u32.to_le_bytes());
        h[8..12].copy_from_slice(&4u32.to_le_bytes());
        h[12..16].copy_from_slice(&4u32.to_le_bytes());
        h[16..20].copy_from_slice(&8u32.to_le_bytes());
        h[72..76].copy_from_slice(&32u32.to_le_bytes());
        h[76..80].copy_from_slice(&4u32.to_le_bytes());
        h[80..84].copy_from_slice(b"DXT1");
        h[104..108].copy_from_slice(&0x1000u32.to_le_bytes());
        dds.extend_from_slice(&h);
        dds.extend_from_slice(&[0x00, 0xF8, 0x00, 0xF8, 0, 0, 0, 0]);
        let img = shown("a.dds", &dds).unwrap();
        assert_eq!((img.dimensions(), img.get_pixel(1, 1).0[0]), ((4, 4), 255));
    }

    #[test]
    fn psd_composites() {
        let planes = vec![vec![255u8; 6], vec![0u8; 6], vec![10u8; 6]];
        for packed in [false, true] {
            let img = shown("a.psd", &fixture::psd(3, 2, 3, &planes, packed, false)).unwrap();
            assert_eq!(img.get_pixel(2, 1).0, [255, 0, 10, 255]);
        }
        let mut with_alpha = planes.clone();
        with_alpha.push(vec![128; 6]);
        assert_eq!(shown("a.psd", &fixture::psd(3, 2, 3, &with_alpha, false, true)).unwrap().get_pixel(0, 0).0[3], 128);
        // An extra channel that is not transparency.
        assert_eq!(
            shown("a.psd", &fixture::psd(3, 2, 3, &with_alpha, false, false)).unwrap().get_pixel(0, 0).0[3],
            255
        );
        let gray = shown("a.psd", &fixture::psd(3, 2, 1, &[vec![77; 6]], false, false)).unwrap();
        assert_eq!(gray.get_pixel(0, 0).0, [77, 77, 77, 255]);
        let cmyk =
            shown("a.psd", &fixture::psd(1, 1, 4, &[vec![255], vec![0], vec![0], vec![255]], false, false)).unwrap();
        assert_eq!(cmyk.get_pixel(0, 0).0, [255, 0, 0, 255]);
        // Lab is not read here; PSB neither.
        assert_eq!(shown("a.psd", &fixture::psd(1, 1, 9, &planes, false, false)).err(), Some(FsErrorCode::Unsupported));
    }

    #[test]
    fn huge_claims_are_refused_before_anything_is_allocated() {
        // A PSD of 30000 x 30000 with no data.
        assert_eq!(
            shown("a.psd", &fixture::psd(30_000, 30_000, 3, &[], false, false)).err(),
            Some(FsErrorCode::Damaged)
        );
        let mut p = fixture::psd(16_000, 2_900, 3, &[vec![], vec![], vec![]], false, false);
        assert_eq!(shown("a.psd", &p).err(), Some(FsErrorCode::Damaged));
        p[14..18].copy_from_slice(&30_000u32.to_be_bytes());
        assert_eq!(shown("a.psd", &p).err(), Some(FsErrorCode::TooLarge));
        // QOI, PNM and HDR headers that claim 30000 x 30000.
        let mut qoi = b"qoif".to_vec();
        qoi.extend_from_slice(&30_000u32.to_be_bytes());
        qoi.extend_from_slice(&30_000u32.to_be_bytes());
        qoi.extend_from_slice(&[4, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
        for (name, b) in [
            ("a.qoi", qoi),
            ("a.ppm", b"P6\n30000 30000\n255\n".to_vec()),
            ("a.hdr", b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 30000 +X 30000\n".to_vec()),
        ] {
            let e = shown(name, &b).err();
            assert!(matches!(e, Some(FsErrorCode::TooLarge | FsErrorCode::Damaged)), "{name}: {e:?}");
        }
        // A TIFF of 30000 x 30000 (the sizes patched into a real one).
        let mut tiff = encode(ImageFormat::Tiff);
        for tag in [256u16, 257] {
            let at = tiff.windows(4).position(|w| w[..2] == tag.to_le_bytes() && (w[2] == 4 || w[2] == 3)).unwrap();
            tiff[at + 8..at + 10].copy_from_slice(&30_000u16.to_le_bytes());
        }
        assert_eq!(shown("a.tiff", &tiff).err(), Some(FsErrorCode::TooLarge));
    }

    #[test]
    fn a_malformed_picture_fails_cleanly() {
        for (name, b) in [
            ("a.tiff", &b"II*\0\xFF\xFF\xFF\xFF"[..]),
            ("a.tiff", b"II*\0\x08\0\0\0\xFF\xFF"),
            ("a.tga", b"not a tga"),
            ("a.exr", b"\x76\x2f\x31\x01junk"),
            ("a.dds", b"DDS junk"),
            ("a.psd", b"8BPS"),
            ("a.hdr", b"#?RADIANCE\n"),
            ("a.tiff", b""),
        ] {
            assert!(shown(name, b).is_err(), "{name}");
        }
        // A PNG named .tiff is not this module's.
        let mut png = Vec::new();
        DynamicImage::new_rgb8(1, 1).write_to(&mut Cursor::new(&mut png), ImageFormat::Png).unwrap();
        assert_eq!(shown("a.tiff", &png).err(), Some(FsErrorCode::Unsupported));
        for f in [ImageFormat::Tiff, ImageFormat::Qoi, ImageFormat::OpenExr, ImageFormat::Hdr, ImageFormat::Tga] {
            let base = encode(f);
            for i in 0..base.len().min(600) {
                for v in [0u8, 0xFF, base[i] ^ 0x44] {
                    let mut bad = base.clone();
                    bad[i] = v;
                    let _ = to_png("a.tga", &bad, 64);
                }
            }
        }
    }
}
