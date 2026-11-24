//! File kinds and the content types the protocol serves (ide §5.3, §6, §9).
//!
//! The kind decides the viewer; it comes from the name, and only for names this table does
//! not know from the first bytes. The served content type is stricter than the kind: code,
//! scripts, styles, XML and every text type go out as `text/plain`, so nothing from a
//! project can run as a script or a style sheet even where a page would load one;
//! `nosniff` keeps the browser from guessing otherwise.

use dardanus_core::workspace::FileKind;

/// The lowercase extension of a file name (after the last dot; none for `.gitignore`).
pub fn extension(name: &str) -> Option<String> {
    let (stem, ext) = name.rsplit_once('.')?;
    (!stem.is_empty() && !ext.is_empty()).then(|| ext.to_ascii_lowercase())
}

const CODE: &[&str] = &[
    "rs",
    "ts",
    "tsx",
    "mts",
    "cts",
    "js",
    "jsx",
    "mjs",
    "cjs",
    "svelte",
    "vue",
    "py",
    "pyw",
    "pyi",
    "rb",
    "go",
    "java",
    "kt",
    "kts",
    "scala",
    "swift",
    "c",
    "h",
    "cc",
    "cpp",
    "cxx",
    "hpp",
    "hh",
    "hxx",
    "m",
    "mm",
    "cs",
    "fs",
    "fsx",
    "vb",
    "php",
    "pl",
    "pm",
    "lua",
    "r",
    "jl",
    "dart",
    "zig",
    "nim",
    "ex",
    "exs",
    "erl",
    "hrl",
    "hs",
    "elm",
    "clj",
    "cljs",
    "ml",
    "mli",
    "sql",
    "sh",
    "bash",
    "zsh",
    "fish",
    "ps1",
    "psm1",
    "psd1",
    "bat",
    "cmd",
    "html",
    "htm",
    "xhtml",
    "css",
    "scss",
    "sass",
    "less",
    "xml",
    "xsl",
    "xslt",
    "xsd",
    "json",
    "jsonc",
    "json5",
    "jsonl",
    "ndjson",
    "yaml",
    "yml",
    "toml",
    "ini",
    "cfg",
    "conf",
    "properties",
    "env",
    "gradle",
    "cmake",
    "mk",
    "make",
    "dockerfile",
    "tf",
    "hcl",
    "proto",
    "graphql",
    "gql",
    "wgsl",
    "glsl",
    "hlsl",
    "vert",
    "frag",
    "sol",
    "asm",
    "s",
    "v",
    "sv",
    "vhd",
    "tex",
    "bib",
    "rst",
    "adoc",
    "diff",
    "patch",
    "lock",
    "csproj",
    "fsproj",
    "vbproj",
    "sln",
    "props",
    "targets",
    "nix",
    "astro",
    "prisma",
    "editorconfig",
    "gitattributes",
    "gitignore",
    "gitmodules",
    "npmrc",
    "wat",
    "d",
    "f90",
    "pas",
];
const TEXT: &[&str] = &["txt", "log", "text", "out", "err", "nfo", "srt", "vtt", "me"];
const MARKDOWN: &[&str] = &["md", "markdown", "mdx", "mdown", "mkd"];
const IMAGE: &[&str] = &[
    "png", "apng", "jpg", "jpeg", "jfif", "pjpeg", "gif", "webp", "avif", "bmp", "ico", "cur", "svg", "jxl", "tif",
    "tiff", "tga", "dds", "qoi", "pbm", "pgm", "ppm", "pnm", "pam", "hdr", "exr", "heic", "heif", "psd",
];
const VIDEO: &[&str] = &["mp4", "m4v", "webm", "mov", "ogv", "mkv", "avi", "wmv", "mpeg", "mpg"];
const AUDIO: &[&str] = &["mp3", "m4a", "aac", "wav", "flac", "ogg", "oga", "opus", "wma", "aif", "aiff", "mid", "midi"];
const TABLE: &[&str] = &[
    "csv", "tsv", "tab", "xlsx", "xlsm", "xltx", "xltm", "xlsb", "xls", "ods", "ots", "parquet", "arrow", "feather",
    "sqlite", "sqlite3", "db3", "s3db", "gpkg",
];
const ARCHIVE: &[&str] = &[
    "zip", "jar", "war", "whl", "nupkg", "vsix", "apk", "tar", "tgz", "gz", "bz2", "xz", "txz", "zst", "tzst", "7z",
    "rar", "cab", "crate", "iso",
];
const FONT: &[&str] = &["ttf", "otf", "woff", "woff2", "ttc", "eot"];
const MODEL3D: &[&str] = &[
    "gltf", "glb", "obj", "mtl", "fbx", "stl", "ply", "3mf", "dae", "usdz", "usd", "usda", "usdc", "3ds", "step",
    "stp", "iges", "igs", "brep", "brp", "vrm", "vox", "ifc",
];
const DOCUMENT: &[&str] = &[
    "docx", "docm", "dotx", "dotm", "doc", "dot", "odt", "ott", "rtf", "pptx", "pptm", "ppsx", "ppsm", "potx", "potm",
    "ppt", "pps", "pot", "odp", "otp", "pages", "key", "epub",
];

/// Names without an extension that are text.
const TEXT_NAMES: &[&str] = &[
    "dockerfile",
    "makefile",
    "gnumakefile",
    "justfile",
    "procfile",
    "gemfile",
    "rakefile",
    "vagrantfile",
    "jenkinsfile",
    "license",
    "licence",
    "copying",
    "notice",
    "readme",
    "authors",
    "contributors",
    "changelog",
    "codeowners",
    "owners",
];

/// The kind from the name alone; `None` when the name says nothing.
pub fn kind_from_name(name: &str) -> Option<FileKind> {
    let lower = name.to_ascii_lowercase();
    if lower == "readme" || lower == "changelog" {
        return Some(FileKind::Text);
    }
    let Some(ext) = extension(name) else {
        if TEXT_NAMES.contains(&lower.as_str()) {
            return Some(if lower.ends_with("file") { FileKind::Code } else { FileKind::Text });
        }
        // Dotfiles such as `.gitignore`, `.env`, `.npmrc`: configuration text.
        return lower.starts_with('.').then_some(FileKind::Code);
    };
    let e = ext.as_str();
    let kind = if e == "pdf" {
        FileKind::Pdf
    } else if e == "ipynb" {
        FileKind::Notebook
    } else if MARKDOWN.contains(&e) {
        FileKind::Markdown
    } else if IMAGE.contains(&e) {
        FileKind::Image
    } else if VIDEO.contains(&e) {
        FileKind::Video
    } else if AUDIO.contains(&e) {
        FileKind::Audio
    } else if TABLE.contains(&e) {
        FileKind::Table
    } else if ARCHIVE.contains(&e) {
        FileKind::Archive
    } else if FONT.contains(&e) {
        FileKind::Font
    } else if MODEL3D.contains(&e) {
        FileKind::Model3d
    } else if DOCUMENT.contains(&e) {
        FileKind::Document
    } else if TEXT.contains(&e) {
        FileKind::Text
    } else if CODE.contains(&e) {
        FileKind::Code
    } else if matches!(
        e,
        "exe"
            | "dll"
            | "sys"
            | "so"
            | "dylib"
            | "a"
            | "lib"
            | "o"
            | "obj"
            | "pdb"
            | "bin"
            | "dat"
            | "class"
            | "pyc"
            | "wasm"
    ) {
        FileKind::Binary
    } else {
        return None;
    };
    Some(kind)
}

/// The kind from the first bytes, for names the table does not know.
pub fn kind_from_bytes(head: &[u8]) -> FileKind {
    if head.starts_with(b"SQLite format 3\0") || head.starts_with(b"PAR1") {
        return FileKind::Table;
    }
    if let Some(t) = infer::get(head) {
        let m = t.mime_type();
        if m.starts_with("image/") {
            return FileKind::Image;
        }
        if m.starts_with("video/") {
            return FileKind::Video;
        }
        if m.starts_with("audio/") {
            return FileKind::Audio;
        }
        if m.starts_with("font/") || m.starts_with("application/font") {
            return FileKind::Font;
        }
        if m == "application/pdf" {
            return FileKind::Pdf;
        }
        return match t.matcher_type() {
            infer::MatcherType::Archive => FileKind::Archive,
            infer::MatcherType::Doc => FileKind::Document,
            infer::MatcherType::Text => FileKind::Text,
            _ => FileKind::Binary,
        };
    }
    if crate::text::looks_like_text(head) { FileKind::Text } else { FileKind::Binary }
}

/// The content type the protocol serves a file with. `head` (the first bytes) is consulted
/// only for names the table does not know, and only image, media, font and PDF types are
/// taken from it.
pub fn serve_mime(name: &str, head: Option<&[u8]>) -> &'static str {
    let ext = extension(name);
    let m = match ext.as_deref() {
        Some("png") => "image/png",
        Some("apng") => "image/apng",
        Some("jpg" | "jpeg" | "jfif" | "pjpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("avif") => "image/avif",
        Some("bmp") => "image/bmp",
        Some("ico" | "cur") => "image/x-icon",
        Some("svg") => "image/svg+xml",
        Some("jxl") => "image/jxl",
        Some("mp4" | "m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mov") => "video/quicktime",
        Some("ogv") => "video/ogg",
        Some("mp3") => "audio/mpeg",
        Some("m4a") => "audio/mp4",
        Some("aac") => "audio/aac",
        Some("wav") => "audio/wav",
        Some("flac") => "audio/flac",
        Some("ogg" | "oga" | "opus") => "audio/ogg",
        Some("pdf") => "application/pdf",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        Some("ttc") => "font/collection",
        Some("json" | "ipynb" | "gltf") => "application/json",
        Some("glb") => "model/gltf-binary",
        Some("wasm") => "application/octet-stream",
        Some("html" | "htm" | "xhtml") => "text/html; charset=utf-8",
        _ => "",
    };
    if !m.is_empty() {
        return m;
    }
    match kind_from_name(name) {
        Some(FileKind::Code | FileKind::Text | FileKind::Markdown) => "text/plain; charset=utf-8",
        Some(FileKind::Table) if matches!(ext.as_deref(), Some("csv" | "tsv" | "tab")) => "text/plain; charset=utf-8",
        Some(_) => "application/octet-stream",
        None => sniffed(head),
    }
}

fn sniffed(head: Option<&[u8]>) -> &'static str {
    let Some(t) = head.and_then(infer::get) else { return "application/octet-stream" };
    match t.mime_type() {
        "image/png" => "image/png",
        "image/jpeg" => "image/jpeg",
        "image/gif" => "image/gif",
        "image/webp" => "image/webp",
        "image/avif" => "image/avif",
        "image/bmp" => "image/bmp",
        "video/mp4" => "video/mp4",
        "video/webm" => "video/webm",
        "audio/mpeg" => "audio/mpeg",
        "audio/ogg" => "audio/ogg",
        "audio/x-wav" | "audio/wav" => "audio/wav",
        "audio/x-flac" | "audio/flac" => "audio/flac",
        "application/pdf" => "application/pdf",
        "font/woff2" | "application/font-woff2" => "font/woff2",
        "font/woff" | "application/font-woff" => "font/woff",
        _ => "application/octet-stream",
    }
}

/// Content types a document could be rendered from: these get the sandbox CSP at least.
/// (The protocol sends it on every response anyway.)
pub fn is_active_type(mime: &str) -> bool {
    mime.starts_with("text/html") || mime == "image/svg+xml" || mime == "application/pdf" || mime.contains("xml")
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn kinds_from_names() {
        assert_eq!(kind_from_name("main.rs"), Some(FileKind::Code));
        assert_eq!(kind_from_name("README.md"), Some(FileKind::Markdown));
        assert_eq!(kind_from_name("a.PNG"), Some(FileKind::Image));
        assert_eq!(kind_from_name("clip.mp4"), Some(FileKind::Video));
        assert_eq!(kind_from_name("data.csv"), Some(FileKind::Table));
        assert_eq!(kind_from_name("n.ipynb"), Some(FileKind::Notebook));
        assert_eq!(kind_from_name("m.glb"), Some(FileKind::Model3d));
        assert_eq!(kind_from_name("part.STEP"), Some(FileKind::Model3d));
        assert_eq!(kind_from_name("part.brep"), Some(FileKind::Model3d));
        assert_eq!(kind_from_name("app.log"), Some(FileKind::Text));
        assert_eq!(kind_from_name("Dockerfile"), Some(FileKind::Code));
        assert_eq!(kind_from_name("LICENSE"), Some(FileKind::Text));
        assert_eq!(kind_from_name(".gitignore"), Some(FileKind::Code));
        assert_eq!(kind_from_name("tool.exe"), Some(FileKind::Binary));
        assert_eq!(kind_from_name("thing.qqq"), None);
        assert_eq!(kind_from_name("noext"), None);
    }

    #[test]
    fn served_types_never_make_code_runnable() {
        for name in ["a.js", "a.mjs", "a.css", "a.ts", "a.xml", "a.xsl", "a.ps1", "a.txt", "a.md", "a.csv", "x.svelte"]
        {
            assert_eq!(serve_mime(name, None), "text/plain; charset=utf-8", "{name}");
        }
        assert_eq!(serve_mime("a.svg", None), "image/svg+xml");
        assert_eq!(serve_mime("a.html", None), "text/html; charset=utf-8");
        assert_eq!(serve_mime("v.MP4", None), "video/mp4");
        assert_eq!(serve_mime("f.woff2", None), "font/woff2");
        assert_eq!(serve_mime("x.exe", None), "application/octet-stream");
        // An unknown name: only image, media, font and PDF types are sniffed.
        assert_eq!(serve_mime("blob", Some(b"\x89PNG\r\n\x1a\n0000")), "image/png");
        assert_eq!(serve_mime("blob", Some(b"<html><script>")), "application/octet-stream");
        assert_eq!(serve_mime("blob", Some(b"%PDF-1.7")), "application/pdf");
        assert!(is_active_type("image/svg+xml") && is_active_type("text/html; charset=utf-8"));
    }

    #[test]
    fn kinds_from_bytes() {
        assert_eq!(kind_from_bytes(b"\x89PNG\r\n\x1a\n0000"), FileKind::Image);
        assert_eq!(kind_from_bytes(b"plain words here\n"), FileKind::Text);
        assert_eq!(kind_from_bytes(b"\x00\x01\x02\x03\x00"), FileKind::Binary);
        assert_eq!(kind_from_bytes(b"PK\x03\x04\x14\x00\x00\x00"), FileKind::Archive);
        // A database named anything.
        assert_eq!(kind_from_bytes(b"SQLite format 3\0\x10\x00"), FileKind::Table);
    }
}
