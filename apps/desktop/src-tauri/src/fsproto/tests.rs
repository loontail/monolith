//! The protocol handler with synthetic requests (ide §9 "protocol handler tests"), and the
//! webview-label check on the app built with its real config on Tauri's mock runtime
//! (the W3-00 style of `ipc/acl.rs`).
//!
//! The mock runtime does not route custom-protocol requests, so the label test builds the
//! app with `register` and asks `handle` with the labels its webviews carry; the closure
//! in `register` only reads `webview_label()` and calls `handle` (and the live check over
//! CDP covers the wiring).

#![allow(clippy::unwrap_used, clippy::expect_used)]

use monolith_core::workspace::RootKind;
use monolith_workspace::{DenyRulesSpec, RootSpec};
use tauri::test::mock_builder;
use tauri::{WebviewUrl, WebviewWindowBuilder};

use super::*;

const APP: &str = "http://tauri.localhost";
/// A 1x1 PNG.
const PNG: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00, 0x0D, 0x49,
    0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0xF8, 0xCF, 0xC0, 0xF0, 0x1F, 0x00, 0x05, 0x00, 0x01, 0xFF, 0x89, 0x99, 0x3D,
    0x1D, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
];
const MP4_LEN: usize = 3 << 20;

struct Fx {
    _tmp: tempfile::TempDir,
    ws: Arc<Workspace>,
    token: String,
    root: monolith_core::RootId,
}

fn fx() -> Fx {
    let tmp = tempfile::tempdir().unwrap();
    let proj = tmp.path().join("proj");
    std::fs::create_dir_all(proj.join("dir name")).unwrap();
    std::fs::write(proj.join("ok.txt"), "hello\n").unwrap();
    std::fs::write(proj.join("dir name").join("ф.txt"), "unicode\n").unwrap();
    std::fs::write(proj.join("a.svg"), r#"<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><script>alert(1)</script><rect width="8" height="8"/></svg>"#).unwrap();
    std::fs::write(proj.join("page.html"), "<script>alert(1)</script>").unwrap();
    std::fs::write(proj.join("app.js"), "alert(1)").unwrap();
    std::fs::write(proj.join("img.png"), PNG).unwrap();
    std::fs::write(proj.join(".credentials.json"), "secret").unwrap();
    let clip: Vec<u8> = (0..MP4_LEN).map(|i| (i % 251) as u8).collect();
    std::fs::write(proj.join("clip.mp4"), &clip).unwrap();
    let big = std::fs::File::create(proj.join("big.bin")).unwrap();
    big.set_len(WHOLE_MAX + 1).unwrap();
    let spec = DenyRulesSpec {
        data_root: tmp.path().join("home"),
        data_root_allowed: vec![],
        denied_trees: vec![],
        config_dirs: vec![],
        user_home: None,
        names_anywhere: monolith_adapter_claude::profiles::CREDENTIAL_NAMES.iter().map(|n| (*n).to_string()).collect(),
        config_entry_protected: Arc::new(monolith_adapter_claude::profiles::is_protected_entry),
        view_only_trees: vec![],
    };
    let ws = Arc::new(Workspace::new(&spec));
    let info =
        ws.add_root(RootSpec { kind: RootKind::Project, path: proj, scope: "s".into(), read_only: false }).unwrap();
    let token = info.file_base.trim_end_matches('/').rsplit('/').next().unwrap().to_string();
    Fx { _tmp: tmp, ws, token, root: info.id }
}

fn request(method: &str, uri: &str, headers: &[(&str, &str)]) -> Request<Vec<u8>> {
    let mut b = Request::builder().method(method).uri(format!("http://monolith-fs.localhost{uri}"));
    for (k, v) in headers {
        b = b.header(*k, *v);
    }
    b.body(Vec::new()).unwrap()
}

fn ask(f: &Fx, label: &str, method: &str, uri: &str, headers: &[(&str, &str)]) -> Resp {
    let origins = origins(None);
    handle(&f.ws, &Context { label, origins: &origins }, &request(method, uri, headers))
}

fn main(f: &Fx, method: &str, uri: &str, headers: &[(&str, &str)]) -> Resp {
    ask(f, "main", method, uri, headers)
}

fn h<'a>(r: &'a Resp, name: &str) -> Option<&'a str> {
    r.headers().get(name).and_then(|v| v.to_str().ok())
}

#[test]
fn only_the_main_webview_is_answered() {
    let f = fx();
    let app = register(mock_builder(), Arc::clone(&f.ws)).build(crate::context()).unwrap();
    let main_view = WebviewWindowBuilder::new(&app, "main", WebviewUrl::default()).build().unwrap();
    let browser = WebviewWindowBuilder::new(&app, "browser", WebviewUrl::default()).build().unwrap();
    let cap = f.ws.capability(&f.root, "ok.txt").unwrap();
    let t = &f.token;
    let cases = [
        ("GET", format!("/r/{t}/ok.txt"), StatusCode::OK),
        ("HEAD", format!("/r/{t}/ok.txt"), StatusCode::OK),
        ("OPTIONS", format!("/r/{t}/ok.txt"), StatusCode::NO_CONTENT),
        ("GET", format!("/r/{t}/clip.mp4"), StatusCode::OK),
        ("GET", format!("/t/{t}/img.png?w=32"), StatusCode::OK),
        ("GET", format!("/c/{cap}"), StatusCode::OK),
    ];
    for (method, uri, want) in &cases {
        let r = ask(&f, main_view.label(), method, uri, &[("origin", APP), ("range", "bytes=0-")]);
        let ok = r.status() == *want || r.status() == StatusCode::PARTIAL_CONTENT;
        assert!(ok, "{method} {uri} from main: {}", r.status());
        for label in [browser.label(), "Main", "main ", ""] {
            let r = ask(&f, label, method, uri, &[("origin", APP)]);
            assert_eq!(r.status(), StatusCode::NOT_FOUND, "{method} {uri} from {label:?}");
            assert!(r.body().is_empty());
            assert!(h(&r, "access-control-allow-origin").is_none());
        }
    }
}

#[test]
fn every_response_carries_the_safety_headers() {
    let f = fx();
    let t = &f.token;
    for uri in [format!("/r/{t}/ok.txt"), format!("/r/{t}/nope.txt"), format!("/t/{t}/img.png"), "/x".to_string()] {
        let r = main(&f, "GET", &uri, &[("origin", APP)]);
        assert_eq!(h(&r, "x-content-type-options"), Some("nosniff"), "{uri}");
        assert_eq!(h(&r, "cross-origin-resource-policy"), Some("same-site"), "{uri}");
        assert_eq!(h(&r, "content-security-policy"), Some(SANDBOX_CSP), "{uri}");
        assert_eq!(h(&r, "vary"), Some("Origin"), "{uri}");
        assert_eq!(h(&r, "cache-control"), Some("no-cache"), "{uri}");
    }
    let r = main(&f, "GET", &format!("/r/{t}/ok.txt"), &[("origin", APP)]);
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(r.body(), b"hello\n");
    assert_eq!(h(&r, "content-type"), Some("text/plain; charset=utf-8"));
    assert_eq!(h(&r, "access-control-allow-origin"), Some(APP));
    assert_eq!(h(&r, "accept-ranges"), Some("bytes"));
    let etag = h(&r, "etag").unwrap().to_string();
    assert!(etag.starts_with('"') && etag.ends_with('"'));
    let r = main(&f, "GET", &format!("/r/{t}/ok.txt"), &[("if-none-match", &etag)]);
    assert_eq!(r.status(), StatusCode::NOT_MODIFIED);
    // CORS only for the app origin; the viewer origin only on capability URLs.
    for o in ["http://evil.example", "null", VIEW_ORIGIN, "http://monolith-fs.localhost"] {
        let r = main(&f, "GET", &format!("/r/{t}/ok.txt"), &[("origin", o)]);
        assert!(h(&r, "access-control-allow-origin").is_none(), "{o}");
    }
    let cap = f.ws.capability(&f.root, "ok.txt").unwrap();
    let r = main(&f, "GET", &format!("/c/{cap}"), &[("origin", VIEW_ORIGIN)]);
    assert_eq!(h(&r, "access-control-allow-origin"), Some(VIEW_ORIGIN));
    // Scripts and styles are never served as such.
    let r = main(&f, "GET", &format!("/r/{t}/app.js"), &[]);
    assert_eq!(h(&r, "content-type"), Some("text/plain; charset=utf-8"));
}

#[test]
fn svg_and_html_carry_the_sandbox_csp() {
    let f = fx();
    let t = &f.token;
    let r = main(&f, "GET", &format!("/r/{t}/a.svg"), &[]);
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(h(&r, "content-type"), Some("image/svg+xml"));
    let csp = h(&r, "content-security-policy").unwrap();
    assert!(csp.contains("sandbox") && csp.contains("default-src 'none'") && !csp.contains("allow-scripts"), "{csp}");
    let r = main(&f, "GET", &format!("/r/{t}/page.html"), &[]);
    assert_eq!(h(&r, "content-type"), Some("text/html; charset=utf-8"));
    assert_eq!(h(&r, "content-security-policy"), Some(SANDBOX_CSP));
}

#[test]
fn a_video_seeks_through_range_parts_of_at_most_one_mebibyte() {
    let f = fx();
    let uri = format!("/r/{}/clip.mp4", f.token);
    let byte = |i: usize| (i % 251) as u8;
    let len = MP4_LEN as u64;
    // What a <video> sends first, then a seek near the end, then a suffix range.
    let r = main(&f, "GET", &uri, &[("range", "bytes=0-")]);
    assert_eq!(r.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(h(&r, "content-type"), Some("video/mp4"));
    assert_eq!(h(&r, "content-range"), Some(format!("bytes 0-1048575/{len}").as_str()));
    assert_eq!(h(&r, "content-length"), Some("1048576"));
    assert_eq!(r.body().len(), 1 << 20);
    let r = main(&f, "GET", &uri, &[("range", "bytes=2500000-")]);
    assert_eq!(r.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(h(&r, "content-range"), Some(format!("bytes 2500000-{}/{len}", len - 1).as_str()));
    assert_eq!(r.body()[0], byte(2_500_000));
    assert_eq!(*r.body().last().unwrap(), byte(MP4_LEN - 1));
    let r = main(&f, "GET", &uri, &[("range", "bytes=-100")]);
    assert_eq!(r.body().len(), 100);
    assert_eq!(h(&r, "content-range"), Some(format!("bytes {}-{}/{len}", len - 100, len - 1).as_str()));
    let r = main(&f, "GET", &uri, &[("range", "bytes=10-19")]);
    assert_eq!(r.body(), &(10..20).map(byte).collect::<Vec<u8>>()[..]);
    // Multi-part: the first part only.
    let r = main(&f, "GET", &uri, &[("range", "bytes=0-1,5-6")]);
    assert_eq!((r.status(), r.body().len()), (StatusCode::PARTIAL_CONTENT, 2));
    // Past the end.
    let r = main(&f, "GET", &uri, &[("range", format!("bytes={len}-").as_str())]);
    assert_eq!(r.status(), StatusCode::RANGE_NOT_SATISFIABLE);
    assert_eq!(h(&r, "content-range"), Some(format!("bytes */{len}").as_str()));
    for bad in ["bytes=abc", "items=0-1", "bytes=5-2", "bytes=-0"] {
        assert_eq!(main(&f, "GET", &uri, &[("range", bad)]).status(), StatusCode::RANGE_NOT_SATISFIABLE, "{bad}");
    }
    // A stale If-Range gets the whole file.
    let r = main(&f, "GET", &uri, &[("range", "bytes=0-9"), ("if-range", "\"stale\"")]);
    assert_eq!((r.status(), r.body().len()), (StatusCode::OK, MP4_LEN));
    let r = main(&f, "HEAD", &uri, &[]);
    assert_eq!((r.status(), h(&r, "content-length")), (StatusCode::OK, Some(len.to_string().as_str())));
    assert!(r.body().is_empty());
    // The preflight a suffix or multi-part range needs.
    let r = main(&f, "OPTIONS", &uri, &[("origin", APP), ("access-control-request-headers", "range")]);
    assert_eq!(r.status(), StatusCode::NO_CONTENT);
    assert_eq!(h(&r, "access-control-allow-headers"), Some("Range"));
    assert_eq!(h(&r, "access-control-allow-origin"), Some(APP));
}

#[test]
fn whole_bodies_are_capped_and_ranges_still_work() {
    let f = fx();
    let uri = format!("/r/{}/big.bin", f.token);
    assert_eq!(main(&f, "GET", &uri, &[]).status(), StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(main(&f, "HEAD", &uri, &[]).status(), StatusCode::OK);
    let r = main(&f, "GET", &uri, &[("range", "bytes=0-")]);
    assert_eq!((r.status(), r.body().len()), (StatusCode::PARTIAL_CONTENT, 1 << 20));
}

#[test]
fn refused_requests_get_404_without_a_reason() {
    let f = fx();
    let t = &f.token;
    for uri in [
        format!("/r/{t}/.credentials.json"),
        format!("/r/{t}/.CREDENTIALS.JSON"),
        format!("/r/{t}/..%2F..%2Fx"),
        format!("/r/{t}/%2e%2e/x"),
        format!("/r/{t}/ok.txt%3Astream"),
        format!("/r/{t}/CON.txt"),
        format!("/r/{t}/%ZZ"),
        format!("/r/{t}/%FF"),
        format!("/r/{t}/"),
        format!("/r/{t}"),
        format!("/r/{}/ok.txt", "0".repeat(32)),
        format!("/r/{}/ok.txt", t.to_uppercase()),
        "/r/short/ok.txt".to_string(),
        format!("/c/{}", "0".repeat(32)),
        format!("/c/{t}/ok.txt"),
        format!("/x/{t}/ok.txt"),
        "/".to_string(),
    ] {
        let r = main(&f, "GET", &uri, &[("origin", APP)]);
        assert_eq!(r.status(), StatusCode::NOT_FOUND, "{uri}");
        assert!(r.body().is_empty(), "{uri}");
        assert!(h(&r, "access-control-allow-origin").is_none(), "{uri}");
    }
    for method in ["POST", "PUT", "DELETE", "PATCH"] {
        assert_eq!(main(&f, method, &format!("/r/{t}/ok.txt"), &[]).status(), StatusCode::METHOD_NOT_ALLOWED);
    }
    let cap = f.ws.capability(&f.root, "ok.txt").unwrap();
    f.ws.revoke_capability(&cap);
    assert_eq!(main(&f, "GET", &format!("/c/{cap}"), &[]).status(), StatusCode::NOT_FOUND);
    // Percent-encoded paths decode.
    let r = main(&f, "GET", &format!("/r/{t}/dir%20name/%D1%84.txt"), &[]);
    assert_eq!((r.status(), r.body().as_slice()), (StatusCode::OK, &b"unicode\n"[..]));
}

#[test]
fn thumbnails_are_pngs_and_other_types_are_unsupported() {
    let f = fx();
    let t = &f.token;
    let r = main(&f, "GET", &format!("/t/{t}/img.png?w=64"), &[]);
    assert_eq!((r.status(), h(&r, "content-type")), (StatusCode::OK, Some("image/png")));
    assert!(r.body().starts_with(b"\x89PNG"));
    let etag = h(&r, "etag").unwrap().to_string();
    assert!(etag.ends_with("-t64\""));
    assert_eq!(
        main(&f, "GET", &format!("/t/{t}/img.png?w=64"), &[("if-none-match", &etag)]).status(),
        StatusCode::NOT_MODIFIED
    );
    let r = main(&f, "GET", &format!("/t/{t}/a.svg?w=16"), &[]);
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(main(&f, "GET", &format!("/t/{t}/ok.txt"), &[]).status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);
    assert_eq!(main(&f, "GET", &format!("/t/{t}/.credentials.json"), &[]).status(), StatusCode::NOT_FOUND);
}

#[test]
fn the_dev_origin_is_allowed_only_in_dev_builds() {
    let dev = tauri::Url::parse("http://localhost:1487").unwrap();
    let list = origins(Some(&dev));
    assert!(list.contains(&APP.to_string()));
    assert_eq!(list.contains(&"http://localhost:1487".to_string()), cfg!(dev));
}
