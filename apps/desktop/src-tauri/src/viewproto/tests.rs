//! The viewer origin's answers: the frame CSP on every response, workers included;
//! only bundled files; the main CSP's `frame-src`; the embedded build; and the record of the
//! live frame probe, which must match the Tauri stack in Cargo.lock (it reruns on every Tauri
//! upgrade).

#![allow(clippy::unwrap_used, clippy::expect_used)]

use super::*;
use monolith_workspace::FS_ORIGIN;

const APP: &str = "http://tauri.localhost";

static FILES: &[(&str, &[u8])] = &[
    ("html/assets/main.js", b"export {};"),
    ("html/index.html", b"<!doctype html><title>html</title>"),
    ("model/assets/worker.js", b"self.onmessage = () => {};"),
    ("model/index.html", b"<!doctype html><title>model</title>"),
    ("pdf/assets/main.js", b"export {};"),
    ("pdf/index.html", b"<!doctype html><title>pdf</title>"),
    ("pdf/pdfjs/cmaps/78-H.bcmap", b"\x01\x02"),
    ("pdf/pdfjs/pdf.worker.min.mjs", b"self.onmessage = () => {};"),
    ("pdf/pdfjs/wasm/openjpeg.wasm", b"\0asm\x01\0\0\0"),
];

fn pages() -> Pages {
    Pages::new(FILES, &[APP.to_owned(), "tauri://localhost".to_owned()])
}

fn get(path: &str) -> Served {
    pages().serve("GET", &format!("{ORIGIN}{path}"), false)
}

/// The directives of a policy, by name.
fn directives(csp: &str) -> std::collections::BTreeMap<String, Vec<String>> {
    csp.split(';')
        .filter_map(|d| {
            let mut words = d.split_whitespace();
            let name = words.next()?.to_owned();
            Some((name, words.map(str::to_owned).collect()))
        })
        .collect()
}

#[test]
fn the_bundle_list_is_sorted() {
    assert!(FILES.windows(2).all(|w| w[0].0 < w[1].0));
    assert!(pages().is_built());
    assert!(!Pages::new(&FILES[..4], &[]).is_built(), "the PDF page is missing");
}

#[test]
fn each_page_has_its_own_policy() {
    let ancestors = format!("{APP} tauri://localhost");
    let pdf = directives(&Page::Pdf.csp(&ancestors));
    let html = directives(&Page::Html.csp(&ancestors));
    let model = directives(&Page::Model.csp(&ancestors));
    let own = |p: &str| format!("{ORIGIN}/{p}/");

    for (name, d) in [("pdf", &pdf), ("html", &html), ("model", &model)] {
        assert_eq!(d["default-src"], ["'none'"], "{name}");
        assert_eq!(d["frame-ancestors"], [APP, "tauri://localhost"], "{name}");
        assert_eq!(d["object-src"], ["'none'"], "{name}");
        assert_eq!(d["base-uri"], ["'none'"], "{name}");
        assert_eq!(d["form-action"], ["'none'"], "{name}");
        for (directive, sources) in d.iter() {
            for s in sources {
                assert!(!s.contains("ipc"), "{name} {directive} lists {s}: the IPC transport stays out of frames");
                assert_ne!(s, "'self'", "{name} {directive}: 'self' also allows ws:, wss: and https: on the host");
                assert_ne!(s, "'unsafe-eval'", "{name} {directive}");
                assert_ne!(s, "*", "{name} {directive}");
                assert!(!s.starts_with("http:") && !s.starts_with("https:") || s.contains("localhost"), "{s}");
            }
        }
    }
    // pdf.js: its own folder for scripts, its worker, wasm, cmaps and fonts; capability URLs.
    assert_eq!(pdf["script-src"], [own("pdf"), "'wasm-unsafe-eval'".to_owned()]);
    assert_eq!(pdf["worker-src"], [own("pdf")]);
    assert_eq!(pdf["connect-src"], [own("pdf"), format!("{FS_ORIGIN}/c/")]);
    assert_eq!(pdf["frame-src"], ["'none'"]);
    // The HTML view: no wasm, no connection, no worker; images only from what the page made.
    assert_eq!(html["script-src"], [own("html")]);
    assert_eq!(html["connect-src"], ["'none'"]);
    assert_eq!(html["worker-src"], ["'none'"]);
    assert_eq!(html["img-src"], ["blob:", "data:"]);
    assert!(!html.contains_key("frame-src"), "the nested static document is a srcdoc frame (default-src applies)");
    // The 3D view: wasm decoders and its worker from its folder, capability URLs; no
    // image, font or media address at all (textures are decoded from bytes).
    assert_eq!(model["script-src"], [own("model"), "'wasm-unsafe-eval'".to_owned()]);
    assert_eq!(model["worker-src"], [own("model")], "no blob: workers");
    assert_eq!(model["connect-src"], [own("model"), format!("{FS_ORIGIN}/c/")]);
    for none in ["img-src", "font-src", "media-src", "frame-src"] {
        assert_eq!(model[none], ["'none'"], "{none}");
    }
    assert!(
        !Page::Html.csp(&ancestors).contains("wasm-unsafe-eval"),
        "'wasm-unsafe-eval' only where a viewer loads wasm (L10)"
    );
}

#[test]
fn every_answer_carries_its_page_policy_workers_and_errors_included() {
    let p = pages();
    for (path, _) in FILES {
        let page = Page::ALL.into_iter().find(|p| path.starts_with(p.folder())).unwrap();
        let s = p.serve("GET", &format!("{ORIGIN}/{path}"), false);
        assert_eq!(s.status, 200, "{path}");
        assert_eq!(s.header("Content-Security-Policy"), Some(page.csp(&p.ancestors).as_str()), "{path}");
        assert_eq!(s.header("X-Content-Type-Options"), Some("nosniff"), "{path}");
        assert_eq!(s.header("Cross-Origin-Resource-Policy"), Some("same-origin"), "{path}");
        assert_eq!(s.header("Referrer-Policy"), Some("no-referrer"), "{path}");
        assert!(s.header("Permissions-Policy").is_some_and(|v| v.contains("camera=()")), "{path}");
        assert!(s.header("Access-Control-Allow-Origin").is_none(), "{path}: nothing outside the origin reads these");
    }
    // The pdf.js worker takes its policy from this very response.
    let worker = get("/pdf/pdfjs/pdf.worker.min.mjs");
    assert_eq!(worker.header("Content-Type"), Some("text/javascript; charset=utf-8"));
    assert!(worker.header("Content-Security-Policy").unwrap().contains(&format!("connect-src {ORIGIN}/pdf/")));
    let worker = get("/model/assets/worker.js");
    assert!(
        worker.header("Content-Security-Policy").unwrap().contains(&format!("connect-src {ORIGIN}/model/")),
        "the model's worker takes its policy from its own response"
    );
    assert_eq!(get("/pdf/pdfjs/wasm/openjpeg.wasm").header("Content-Type"), Some("application/wasm"));
    // Errors carry a policy too.
    for path in ["/pdf/missing.js", "/html/nope", "/", "/other/x", "/pdf/../html/index.html"] {
        let s = get(path);
        assert_eq!(s.status, 404, "{path}");
        assert!(s.header("Content-Security-Policy").is_some_and(|v| v.contains("default-src 'none'")), "{path}");
        assert!(s.body.is_empty(), "{path}");
    }
}

#[test]
fn only_bundled_files_are_served() {
    assert_eq!(&*get("/pdf/").body, b"<!doctype html><title>pdf</title>");
    assert_eq!(&*get("/pdf/index.html?doc=1#x").body, b"<!doctype html><title>pdf</title>");
    assert_eq!(get("/html/").header("Content-Type"), Some("text/html; charset=utf-8"));
    for path in [
        "/pdf",
        "/pdf//index.html",
        "/pdf/./index.html",
        "/pdf/../pdf/index.html",
        "/pdf/%2e%2e/html/index.html",
        "/pdf/index%2ehtml",
        "/pdf\\index.html",
        "/pdf/.hidden",
        "/pdf/assets/",
        "/pdf/C:/Windows/win.ini",
        "/PDF/index.html",
        "/pdf/index.html/",
    ] {
        assert_eq!(get(path).status, 404, "{path}");
    }
}

#[test]
fn methods_service_workers_and_head() {
    let p = pages();
    let url = format!("{ORIGIN}/pdf/index.html");
    for method in ["POST", "PUT", "DELETE", "OPTIONS", "PATCH"] {
        let s = p.serve(method, &url, false);
        assert_eq!(s.status, 405, "{method}");
        assert_eq!(s.header("Allow"), Some("GET, HEAD"));
        assert!(s.header("Content-Security-Policy").is_some());
    }
    let head = p.serve("HEAD", &url, false);
    assert_eq!(head.status, 200);
    assert!(head.body.is_empty());
    assert_eq!(head.header("Content-Type"), Some("text/html; charset=utf-8"));
    // A registration asks for its script with `Service-Worker: script`: refused, so no
    // page can install a worker that outlives it.
    assert_eq!(p.serve("GET", &format!("{ORIGIN}/pdf/pdfjs/pdf.worker.min.mjs"), true).status, 404);
}

/// WebView2's handler sees every request of the webview and claims its own (Windows); WebKit hands
/// a scheme handler its scheme's requests only.
#[cfg(windows)]
#[test]
fn the_handler_claims_its_origin_and_the_sinks_only() {
    for uri in [
        "http://monolith-view.localhost/pdf/",
        "http://monolith-view.localhost",
        "http://monolith-view.localhost?x",
        "https://monolith-view.localhost/pdf/",
        "https://monolith-fs.localhost/c/abc",
    ] {
        assert!(Pages::claims(uri), "{uri}");
    }
    for uri in [
        "http://monolith-view.localhost.evil.example/",
        "http://monolith-view.localhostx/",
        "http://monolith-view.localhost:8080/pdf/",
        "http://monolith-fs.localhost/c/abc",
        "http://tauri.localhost/",
        "http://ipc.localhost/app_info",
    ] {
        assert!(!Pages::claims(uri), "{uri}");
    }
    // The sinks answer nothing at all.
    let p = pages();
    for uri in ["https://monolith-view.localhost/pdf/index.html", "https://monolith-fs.localhost/c/abc"] {
        let s = p.serve("GET", uri, false);
        assert_eq!(s.status, 404, "{uri}");
        assert!(s.body.is_empty());
        assert!(s.header("Content-Security-Policy").is_some_and(|v| v.contains("sandbox")));
    }
}

#[test]
fn frames_navigate_to_the_viewer_origin_only() {
    for uri in [format!("{ORIGIN}/pdf/"), format!("{ORIGIN}/html/index.html?x"), format!("{ORIGIN}/model/")] {
        assert!(frame_may_navigate(&uri), "{uri}");
    }
    for uri in ["about:blank", "about:srcdoc"] {
        assert!(frame_may_navigate(uri), "{uri}");
    }
    for uri in [
        "http://tauri.localhost/",
        "tauri://localhost/",
        "http://localhost:1519/",
        "http://monolith-fs.localhost/r/x/y",
        "monolith-fs://localhost/r/x/y",
        "http://ipc.localhost/app_info",
        "ipc://localhost/app_info",
        "http://127.0.0.1:9/",
        "https://example.com/",
        "https://monolith-view.localhost/pdf/",
        "data:text/html,x",
        "javascript:alert(1)",
        "about:blank#x",
        "file:///C:/Windows/win.ini",
        "file:///etc/hosts",
    ] {
        assert!(!frame_may_navigate(uri), "{uri}");
    }
    for uri in [
        format!("{ORIGIN}.evil.example/"),
        format!("{ORIGIN}:8080/pdf/"),
        ORIGIN.to_owned(),
        format!("blob:{ORIGIN}/0000"),
    ] {
        assert!(!frame_may_navigate(&uri), "{uri}");
    }
}

#[test]
fn frame_ancestors_are_the_app_origins() {
    let p = Pages::new(FILES, &[APP.to_owned(), "http://localhost:1519".to_owned()]);
    let s = p.serve("GET", &format!("{ORIGIN}/pdf/"), false);
    let csp = s.header("Content-Security-Policy").unwrap();
    assert!(csp.contains("frame-ancestors http://tauri.localhost http://localhost:1519"), "{csp}");
    let none = Pages::new(FILES, &[]).serve("GET", &format!("{ORIGIN}/pdf/"), false);
    assert!(none.header("Content-Security-Policy").unwrap().contains("frame-ancestors 'none'"));
}

#[test]
fn the_status_is_unavailable_until_installed() {
    let host = ViewerHost::default();
    assert_eq!(host.status().reason, Some(ViewerUnavailable::NoHandler));
    host.set(Err(ViewerUnavailable::NotBuilt));
    assert!(!host.status().available);
    assert_eq!(host.status().reason, Some(ViewerUnavailable::NotBuilt));
    let ok = ViewerHost::default();
    ok.set(Ok(()));
    assert!(ok.status().available);
    assert_eq!(ok.status().origin, ORIGIN);
    assert_eq!(ORIGIN, if cfg!(windows) { "http://monolith-view.localhost" } else { "monolith-view://localhost" });
}

/// The build embedded by build.rs, when one was made (`pnpm -C apps/desktop/src-viewers
/// build`; the gate's svelte-check step builds and checks it too): only the pages' folders, no
/// Liberation fonts (GPL with a font exception), nothing of pdf.js's scripting (QuickJS),
/// no source maps; the 3D page's licences and its two reviewed wasm files.
#[test]
fn the_embedded_build_holds_only_reviewed_files() {
    let p = Pages::embedded(&[APP.to_owned()]);
    let files: Vec<&str> = p.files().collect();
    if files.is_empty() {
        eprintln!("no viewer build embedded; the svelte-check step checks dist/");
        return;
    }
    assert!(p.is_built(), "every page's index.html");
    for f in &files {
        assert!(Page::of(f).is_some(), "{f}");
        if f.starts_with("model/") && f.ends_with(".wasm") {
            assert!(f.contains("/draco_decoder-") || f.contains("/basis_transcoder-"), "{f}");
        }
        let lower = f.to_ascii_lowercase();
        assert!(!lower.contains("liberation"), "{f}: Liberation fonts are GPL (L12)");
        assert!(!lower.contains("quickjs") && !lower.contains("sandbox"), "{f}: no PDF scripting");
        assert!(!lower.ends_with(".map"), "{f}");
    }
    for needed in [
        "pdf/pdfjs/pdf.worker.min.mjs",
        "pdf/pdfjs/LICENSE",
        "pdf/pdfjs/standard_fonts/LICENSE_FOXIT",
        "model/licences/LICENSE-three.txt",
        "model/licences/LICENSE-fflate.txt",
        "model/licences/LICENSE-meshoptimizer.txt",
        "model/licences/LICENSE-Apache-2.0.txt",
    ] {
        assert!(files.contains(&needed), "{needed}");
    }
}

/// The main CSP (tauri.conf.json, and tauri.macos.conf.json, which Tauri merges over it on macOS):
/// exactly one view origin in `frame-src` (a frame can navigate itself to any origin listed there),
/// that system's, and no wasm in the UI. Both files are checked on every system.
#[test]
fn the_main_csp_frames_the_view_origin_only() {
    let windows: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let mac: serde_json::Value = serde_json::from_str(include_str!("../../tauri.macos.conf.json")).unwrap();
    for (conf, view) in [(&windows, "http://monolith-view.localhost"), (&mac, "monolith-view://localhost")] {
        let d = directives(conf["app"]["security"]["csp"].as_str().unwrap());
        assert_eq!(d["frame-src"], [view]);
        assert!(!d["script-src"].iter().any(|s| s.contains("wasm")), "'wasm-unsafe-eval' only in viewer pages");
        assert!(!d["connect-src"].iter().any(|s| s.contains("monolith-view")), "bytes go over IPC");
        assert!(!d.get("child-src").is_some_and(|v| v.iter().any(|s| s != "'none'")));
        // The dev page has the same policy: Vite sends it (scripts/lib/dev-csp.mjs). Tauri would
        // not send a `devCsp` on desktop.
        assert!(conf["app"]["security"]["devCsp"].is_null(), "one policy, in `csp`");
    }
    let this = if cfg!(target_os = "macos") { &mac } else { &windows };
    assert_eq!(directives(this["app"]["security"]["csp"].as_str().unwrap())["frame-src"], [ORIGIN]);
}

/// The live frame probe (`node scripts/frame-probe.mjs`) ran against this Tauri stack and
/// every check passed. A Tauri, wry or WebView2 crate upgrade fails this test until the probe
/// runs again and its record is committed.
#[test]
fn the_frame_probe_ran_on_this_tauri_stack() {
    let record: serde_json::Value = serde_json::from_str(include_str!("frame-probe.json")).unwrap();
    let lock = include_str!("../../../../../Cargo.lock");
    for name in ["tauri", "tauri-runtime-wry", "wry", "webview2-com"] {
        let locked = locked_version(lock, name).unwrap_or_else(|| panic!("{name} is not in Cargo.lock"));
        assert_eq!(
            record["stack"][name].as_str(),
            Some(locked.as_str()),
            "{name} is {locked} in Cargo.lock: rerun `node scripts/frame-probe.mjs` against the dev app and \
             commit apps/desktop/src-tauri/src/viewproto/frame-probe.json"
        );
    }
    assert_eq!(
        record["app"], "embedded assets, the shipped CSP",
        "run the probe on a debug build with embedded assets (`tauri build --debug --no-bundle`): `tauri dev` loads \n         the Vite server's page, not the embedded one"
    );
    let checks = record["checks"].as_array().unwrap();
    for check in checks {
        assert_eq!(check["pass"], serde_json::Value::Bool(true), "frame probe: {check}");
    }
    for id in [
        "ipc-fetch-blocked",
        "ipc-refused-with-captured-key",
        "worker-ipc-blocked",
        "navigation-limited",
        "hostile-pdf-runs-no-code",
        "transfer-100mb",
        "html-runs-no-scripts",
        "html-layers-hold-without-the-sanitizer",
        "fs-root-addresses-blocked",
        "loopback-escapes-closed",
        "eval-blocked",
        "capability-url-streams",
        "model-ipc-blocked",
        "model-worker-policy",
        "model-no-network",
        "model-hostile-stays-responsive",
    ] {
        assert!(checks.iter().any(|c| c["id"] == id), "the probe record has no {id}");
    }
}

/// The version of a package in Cargo.lock (the first entry with that name).
fn locked_version(lock: &str, name: &str) -> Option<String> {
    let needle = format!("name = \"{name}\"\n");
    let at = lock.replace("\r\n", "\n");
    let rest = &at[at.find(&needle)? + needle.len()..];
    let line = rest.lines().next()?;
    Some(line.strip_prefix("version = \"")?.strip_suffix('"')?.to_owned())
}
