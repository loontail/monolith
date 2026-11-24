//! Thumbnails for the `/t/` route (ide §5.3, §6): raster images through the `image` crate
//! (PNG, JPEG, GIF, WebP; nothing else, whatever `dardanus-preview` builds the crate with)
//! under decoder limits, SVG through resvg without text, raster images, external files or
//! fonts. The result is a PNG no wider or taller than the asked size. Pictures the webview
//! does not draw itself (TIFF, TGA, DDS, QOI, PNM, HDR, EXR, PSD; W5-05) come as PNG up to
//! their own larger size.

use std::io::{Cursor, Read};

use dardanus_core::workspace::FsErrorCode;
use dardanus_preview::picture;
use image::{ImageDecoder, ImageFormat, ImageReader, Limits};

/// Inputs larger than this are not thumbnailed.
pub const INPUT_CAP: u64 = 64 << 20;
/// Decoded images may not be wider or taller than this, nor allocate more.
pub const MAX_SIDE: u32 = 16_384;
pub const MAX_ALLOC: u64 = 512 << 20;
pub const MIN_WIDTH: u32 = 16;
pub const MAX_WIDTH: u32 = 1024;
pub const DEFAULT_WIDTH: u32 = 256;
/// The widest picture of a format the webview does not draw itself.
pub const PICTURE_WIDTH: u32 = picture::SHOWN_SIDE;

/// The thumbnail of `name`'s bytes from `r` as a PNG, at most `size` pixels on each side.
pub fn render(name: &str, r: &mut impl Read, len: u64, size: u32) -> Result<Vec<u8>, FsErrorCode> {
    if len > INPUT_CAP {
        return Err(FsErrorCode::TooLarge);
    }
    let (asked, size) = (size, size.clamp(MIN_WIDTH, MAX_WIDTH));
    let mut bytes = Vec::with_capacity(usize::try_from(len).unwrap_or(0));
    r.take(INPUT_CAP + 1).read_to_end(&mut bytes).map_err(|e| crate::guard::io_code(&e))?;
    if bytes.len() as u64 > INPUT_CAP {
        return Err(FsErrorCode::TooLarge);
    }
    if picture::handles(name) {
        return picture::to_png(name, &bytes, asked);
    }
    if crate::kinds::extension(name).as_deref() == Some("svg") {
        return svg(&bytes, size);
    }
    raster(&bytes, size)
}

fn raster(bytes: &[u8], size: u32) -> Result<Vec<u8>, FsErrorCode> {
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format().map_err(|_| FsErrorCode::Invalid)?;
    if !matches!(reader.format(), Some(ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::Gif | ImageFormat::WebP)) {
        return Err(FsErrorCode::Invalid);
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    limits.max_alloc = Some(MAX_ALLOC);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|_| FsErrorCode::Invalid)?;
    let orientation = decoder.orientation().ok();
    let mut img = image::DynamicImage::from_decoder(decoder).map_err(|e| match e {
        image::ImageError::Limits(_) => FsErrorCode::TooLarge,
        _ => FsErrorCode::Invalid,
    })?;
    if let Some(o) = orientation {
        img.apply_orientation(o);
    }
    let thumb = if img.width() > size || img.height() > size { img.thumbnail(size, size) } else { img };
    let mut out = Vec::new();
    thumb.write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png).map_err(|_| FsErrorCode::Unavailable)?;
    Ok(out)
}

fn svg(bytes: &[u8], size: u32) -> Result<Vec<u8>, FsErrorCode> {
    use resvg::{tiny_skia, usvg};
    // usvg's default resolver reads any path an `<image href>` names, a share included:
    // only data URLs are resolved (a nested SVG among them parses with these options too).
    let opts = usvg::Options {
        resources_dir: None,
        image_href_resolver: usvg::ImageHrefResolver {
            resolve_data: usvg::ImageHrefResolver::default_data_resolver(),
            resolve_string: Box::new(|_, _| None),
        },
        ..usvg::Options::default()
    };
    let tree = usvg::Tree::from_data(bytes, &opts).map_err(|_| FsErrorCode::Invalid)?;
    let s = tree.size();
    let (w, h) = (s.width(), s.height());
    if !(w.is_finite() && h.is_finite()) || w <= 0.0 || h <= 0.0 {
        return Err(FsErrorCode::Invalid);
    }
    let scale = (size as f32 / w).min(size as f32 / h);
    let pw = ((w * scale).round() as u32).clamp(1, size);
    let ph = ((h * scale).round() as u32).clamp(1, size);
    let mut pixmap = tiny_skia::Pixmap::new(pw, ph).ok_or(FsErrorCode::Invalid)?;
    resvg::render(&tree, tiny_skia::Transform::from_scale(scale, scale), &mut pixmap.as_mut());
    pixmap.encode_png().map_err(|_| FsErrorCode::Unavailable)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn png(w: u32, h: u32) -> Vec<u8> {
        let img = image::RgbaImage::from_pixel(w, h, image::Rgba([200, 30, 30, 255]));
        let mut out = Vec::new();
        image::DynamicImage::ImageRgba8(img).write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png).unwrap();
        out
    }

    fn dims(png: &[u8]) -> (u32, u32) {
        let img = image::load_from_memory(png).unwrap();
        (img.width(), img.height())
    }

    #[test]
    fn raster_thumbnails_keep_the_aspect() {
        let src = png(800, 400);
        let t = render("a.png", &mut src.as_slice(), src.len() as u64, 200).unwrap();
        assert_eq!(dims(&t), (200, 100));
        let small = png(20, 10);
        let t = render("a.png", &mut small.as_slice(), small.len() as u64, 200).unwrap();
        assert_eq!(dims(&t), (20, 10));
    }

    #[test]
    fn svg_thumbnails_render_without_scripts_or_external_files() {
        let svg = br#"<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><script>alert(1)</script><image href="file:///C:/Windows/win.ini" width="10" height="10"/><rect width="100" height="50" fill="red"/></svg>"#;
        let t = render("x.svg", &mut svg.as_slice(), svg.len() as u64, 64).unwrap();
        assert_eq!(dims(&t), (64, 32));
        let img = image::load_from_memory(&t).unwrap().to_rgba8();
        assert_eq!(img.get_pixel(10, 10).0, [255, 0, 0, 255]);
    }

    #[test]
    fn svg_thumbnails_never_read_other_files() {
        let dir = tempfile::tempdir().unwrap();
        let other = dir.path().join("other.svg");
        std::fs::write(&other, r#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="lime"/></svg>"#).unwrap();
        for href in
            [other.to_string_lossy().into_owned(), "other.svg".into(), r"\\127.0.0.1\dardanus-no-share\x.svg".into()]
        {
            let svg = format!(
                r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="10"><image href="{href}" xlink:href="{href}" width="10" height="10"/></svg>"#
            );
            let t = render("x.svg", &mut svg.as_bytes(), svg.len() as u64, 16).unwrap();
            let img = image::load_from_memory(&t).unwrap().to_rgba8();
            assert_eq!(img.get_pixel(5, 5).0[3], 0, "{href} was drawn");
        }
        // A data URL is in the file itself and may be drawn.
        let inner = "PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMCIgaGVpZ2h0PSIxMCI+PHJlY3Qgd2lkdGg9IjEwIiBoZWlnaHQ9IjEwIiBmaWxsPSJsaW1lIi8+PC9zdmc+";
        let svg = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><image href="data:image/svg+xml;base64,{inner}" width="10" height="10"/></svg>"#
        );
        let t = render("x.svg", &mut svg.as_bytes(), svg.len() as u64, 16).unwrap();
        assert_eq!(image::load_from_memory(&t).unwrap().to_rgba8().get_pixel(5, 5).0[3], 255);
    }

    #[test]
    fn huge_and_broken_images_are_refused() {
        // A PNG header claiming 30000 x 30000 pixels.
        let mut fake = png(1, 1);
        fake[16..20].copy_from_slice(&30_000u32.to_be_bytes());
        fake[20..24].copy_from_slice(&30_000u32.to_be_bytes());
        let r = render("big.png", &mut fake.as_slice(), fake.len() as u64, 256);
        assert!(matches!(r, Err(FsErrorCode::TooLarge | FsErrorCode::Invalid)), "{r:?}");
        let junk = b"not an image at all";
        assert_eq!(render("j.png", &mut junk.as_slice(), junk.len() as u64, 256), Err(FsErrorCode::Invalid));
        assert_eq!(render("j.svg", &mut junk.as_slice(), junk.len() as u64, 256), Err(FsErrorCode::Invalid));
        assert_eq!(render("j.png", &mut junk.as_slice(), INPUT_CAP + 1, 256), Err(FsErrorCode::TooLarge));
    }

    #[test]
    fn other_formats_are_drawn_only_under_their_own_name() {
        let img = image::RgbImage::from_pixel(2000, 10, image::Rgb([1, 2, 3]));
        let mut tiff = Vec::new();
        image::DynamicImage::ImageRgb8(img).write_to(&mut Cursor::new(&mut tiff), ImageFormat::Tiff).unwrap();
        // A thumbnail, and the whole picture (past the thumbnails' own maximum).
        let t = render("a.tif", &mut tiff.as_slice(), tiff.len() as u64, 100).unwrap();
        assert_eq!(dims(&t), (100, 1));
        let t = render("a.tif", &mut tiff.as_slice(), tiff.len() as u64, 4096).unwrap();
        assert_eq!(dims(&t), (2000, 10));
        // TIFF bytes under a PNG name do not reach the TIFF decoder.
        let r = render("a.png", &mut tiff.as_slice(), tiff.len() as u64, 100);
        assert_eq!(r, Err(FsErrorCode::Invalid));
    }
}
