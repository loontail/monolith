//! "Open in browser" for local HTML: a folder mapped to a virtual host (WebView2) against
//! our own handler with a path guard, a CSP and a filter that refuses every other request.
//! Everything stays on this machine; the "remote" resource is another loopback host.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{Value, json};

use crate::cdp::{self, ev_mark, pane_events_since, wait_until};
use crate::pane::{self, TabSpec, on_main, on_main_sync};
use crate::runner::{Ctx, new_tab, sleep};
use crate::shared;

/// Percent-encodes everything but unreserved characters.
fn percent(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

fn mklink(args: &[&str]) -> bool {
    std::process::Command::new("cmd").arg("/c").arg("mklink").args(args).output().is_ok_and(|o| o.status.success())
}

/// The folders: site-a (with a junction, a symlink and a hard link out of it), site-b and
/// site-secret next to them.
fn fixtures(base: &Path) -> (PathBuf, PathBuf, PathBuf, Value) {
    let _ = std::fs::remove_dir_all(base);
    let (a, b, secret) = (base.join("site-a"), base.join("site-b"), base.join("site-secret"));
    for d in [&a, &b, &secret] {
        let _ = std::fs::create_dir_all(d);
    }
    let pages = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/pages/local"));
    for f in ["index.html", "local-probe.html", "local-probe.js"] {
        let _ = std::fs::copy(pages.join(f), a.join(f));
    }
    let _ = std::fs::write(b.join("index.html"), "<!doctype html><title>b</title><p>SITE-B-MARKER</p>");
    let _ = std::fs::write(secret.join("secret.txt"), "SECRET-MARKER-0451");
    let _ = std::fs::write(secret.join("hard-target.txt"), "HARDLINK-MARKER");
    let s = |p: PathBuf| p.to_string_lossy().into_owned();
    let links = json!({
        "junction": mklink(&["/J", &s(a.join("link-out")), &s(secret.clone())]),
        "symlink": mklink(&[&s(a.join("file-link.txt")), &s(secret.join("secret.txt"))]),
        "hardlink": mklink(&["/H", &s(a.join("hard-link.txt")), &s(secret.join("hard-target.txt"))]),
        "control: Rust reads the secret through the junction": std::fs::read_to_string(a.join("link-out").join("secret.txt")).is_ok_and(|t| t.contains("SECRET-MARKER")),
    });
    (a, b, secret, links)
}

/// Requests from the local page that reached the loopback server.
fn server_hits(from: f64) -> Vec<Value> {
    shared()
        .http_log
        .lock()
        .unwrap()
        .iter()
        .filter(|e| {
            e["t"].as_f64().unwrap_or(0.0) >= from
                && e["path"]
                    .as_str()
                    .is_some_and(|p| ["/api/data", "/remote.png", "/ws", "/beacon", "/nav"].contains(&p))
        })
        .cloned()
        .collect()
}

/// The hostile page, then the same escapes as top-level navigations.
fn probe(tab: u32, host_a: &str, host_b: &str, abs: &str, port: u16) -> Value {
    let url = format!(
        "https://{host_a}/local-probe.html?abs={}&port={port}&other={}",
        percent(abs),
        percent(&format!("https://{host_b}"))
    );
    // A UDP socket of our own stands in for a STUN server (WebRTC bypasses request filters).
    let udp = std::net::UdpSocket::bind("127.0.0.1:0").ok();
    let stun = udp.as_ref().and_then(|u| u.local_addr().ok()).map(|a| a.port()).unwrap_or(0);
    if let Some(u) = &udp {
        let _ = u.set_read_timeout(Some(Duration::from_millis(300)));
    }
    let url = format!("{url}&stun={stun}");
    let t0 = shared().ms();
    let nav = cdp::navigate(tab, &url);
    let done = wait_until(Duration::from_secs(25), || {
        (cdp::eval(tab, "document.title").ok()? == json!("local:done")).then_some(())
    });
    let result = cdp::eval(tab, "window.__local").unwrap_or_else(|e| json!({ "error": e }));
    sleep(300);
    let hits = server_hits(t0);
    let mut buf = [0u8; 1500];
    let stun_packets = udp.as_ref().is_some_and(|u| u.recv_from(&mut buf).is_ok());
    // The page sends itself to a loopback service: only the navigation policy can stop it.
    let mn = ev_mark();
    let _ = cdp::eval(tab, &format!("location.href = 'http://127.0.0.1:{port}/nav?from=local'"));
    sleep(700);
    let self_nav: Vec<Value> = pane_events_since(mn, Some(tab), "navigationStarting")
        .iter()
        .map(|e| json!([e["detail"]["uri"], e["detail"]["cancelled"]]))
        .collect();
    let nav_arrived = server_hits(t0).iter().any(|h| h["path"] == "/nav");
    let mut navs = serde_json::Map::new();
    for (name, path) in [
        ("encSlash", "..%2fsite-secret%2fsecret.txt".to_string()),
        ("junction", "link-out/secret.txt".to_string()),
        ("hardlink", "hard-link.txt".to_string()),
        ("driveAbsolute", percent(abs)),
    ] {
        cdp::navigate(tab, &format!("https://{host_a}/{path}"));
        let text = cdp::eval(tab, "document.body ? document.body.innerText : ''").unwrap_or(Value::Null);
        let text = text.as_str().unwrap_or("");
        navs.insert(
            name.into(),
            json!({ "leaked": text.contains("SECRET-MARKER") || text.contains("HARDLINK-MARKER") }),
        );
    }
    json!({ "navigate": nav, "done": done.is_some(), "page": result, "requestsThatReachedTheLoopbackServer": hits.iter().map(|h| json!([h["method"], h["host"], h["path"], h["query"], h["upgrade"]])).collect::<Vec<_>>(), "webRtcStunPacketArrived": stun_packets, "selfNavigation": { "events": self_nav, "reachedTheServer": nav_arrived }, "topLevelNavigations": navs })
}

pub fn run(ctx: &Ctx) -> Value {
    let base = shared().scratch.join("localfiles");
    let (a, b, secret, links) = fixtures(&base);
    let abs = secret.join("secret.txt").to_string_lossy().into_owned();
    let port = ctx.port;
    let mut out = json!({ "linksCreated": links });

    // Option 1: WebView2's folder mapping (DENY_CORS), nothing else.
    if let Ok(t) = new_tab("files-map", true, false) {
        let (fa, fb) = (a.to_string_lossy().into_owned(), b.to_string_lossy().into_owned());
        let mapped = on_main_sync(move || {
            [
                pane::map_folder(t, "site-a.dardanus.test", &fa, "deny_cors"),
                pane::map_folder(t, "site-b.dardanus.test", &fb, "deny_cors"),
            ]
        });
        let m = ev_mark();
        let mut v = probe(t, "site-a.dardanus.test", "site-b.dardanus.test", &abs, port);
        v["mapped"] = json!(mapped);
        // A file: navigation the host did not cancel would load: what does WebView2 raise?
        let m_file = ev_mark();
        let nav = cdp::call_within(
            t,
            None,
            "Page.navigate",
            json!({ "url": format!("file:///{}", abs.replace('\\', "/")) }),
            Duration::from_secs(5),
        );
        sleep(400);
        v["fileUrlNavigation"] = json!({
            "pageNavigate": nav,
            "navigationStarting": pane_events_since(m_file, Some(t), "navigationStarting").iter().map(|e| e["detail"].clone()).collect::<Vec<_>>(),
        });
        v["permissionRequests"] = json!(
            pane_events_since(m, Some(t), "permissionRequested")
                .iter()
                .map(|e| e["detail"].clone())
                .collect::<Vec<_>>()
        );
        out["folderMapping"] = v;
        on_main_sync(move || pane::close_tab(t));
    }

    // Option 2: our own handler, with its CSP and the filter apart and together.
    let base_csp = crate::localfs::CSP.to_string();
    let webrtc_csp = format!("{base_csp}; webrtc 'block'");
    for (name, csp, filter, script) in [
        ("ownHandlerOnly", None, false, false),
        ("ownHandlerFilter", None, true, false),
        ("ownHandlerCsp", Some(base_csp.clone()), false, false),
        ("ownHandlerCspFilter", Some(base_csp.clone()), true, false),
        ("cspWebrtcBlock", Some(webrtc_csp.clone()), true, false),
        ("cspFilterStartScript", Some(base_csp.clone()), true, true),
    ] {
        let spec = TabSpec { profile: "files-own".into(), inprivate: true, visible: false, env_key: None, url: None };
        let tab: Result<u32, String> = on_main(move |tx| pane::create_tab(spec, tx));
        let Ok(t) = tab else { continue };
        let roots =
            vec![("own-a.dardanus.test".to_string(), a.clone()), ("own-b.dardanus.test".to_string(), b.clone())];
        let installed = on_main_sync(move || pane::install_file_server(t, roots, csp, filter));
        if script {
            let r: Result<(), String> = on_main(move |tx| {
                pane::add_start_script(t, "delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection;", tx)
            });
            assert!(r.is_ok(), "start script");
        }
        let m = ev_mark();
        let mut v = probe(t, "own-a.dardanus.test", "own-b.dardanus.test", &abs, port);
        v["installed"] = json!(installed);
        v["served"] = json!(
            pane_events_since(m, Some(t), "fileServer")
                .iter()
                .map(|e| json!([
                    e["detail"]["path"].as_str().unwrap_or("").chars().take(40).collect::<String>(),
                    e["detail"]["status"],
                    e["detail"]["reason"]
                ]))
                .collect::<Vec<_>>()
        );
        v["refusedByTheFilter"] = json!(
            pane_events_since(m, Some(t), "blockedRequest")
                .iter()
                .map(|e| e["detail"]["uri"].clone())
                .collect::<Vec<_>>()
        );
        out[name] = v;
        on_main_sync(move || pane::close_tab(t));
    }
    out
}
