//! Dev-only: the macOS engine in a window of its own, without the desktop app. It opens a page of
//! a local server (which tries the app's port, a vendor host, a redirect to the app's port and a
//! WebSocket, and asks a confirm), a local page, a profile's page and a public page; places the
//! pane with a hole; runs find and zoom; answers the confirm and a download as a click would;
//! writes pictures to `target/macos-harness-*.png`; then ends by itself, removing the data stores
//! it made. Everything it writes besides the pictures is in a temporary folder.
//!
//!     cargo run -p monolith-browser --example macos_harness
//!
//! Exit code 0: every check passed (they are printed as they run).

#[cfg(target_os = "macos")]
fn main() {
    harness::main();
}

#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("macos_harness runs on macOS only");
}

#[cfg(target_os = "macos")]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod harness {
    use std::collections::{BTreeSet, HashMap};
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::mpsc::{self, Receiver};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    use dispatch2::DispatchQueue;
    use monolith_browser::engine::UiDispatch;
    use monolith_browser::{
        Answer, Ask, BrowserClick, BrowserEngine, Chord, EngineChoices, EngineConfig, EngineEvent, EnvironmentCleared,
        FindRequest, GuardProof, Identity, LocalFile, LocalFiles, LocalSite, OpenTab, PixelHole, PixelRect,
        SharedChords, SharedPolicy, SiteBook, TabContent, TabId, TabInfo, UrlPolicy, ZoomBook,
    };
    use monolith_core::BrowserProfileId;
    use objc2::rc::Retained;
    use objc2::{MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{
        NSApplication, NSApplicationActivationPolicy, NSBackingStoreType, NSColor, NSEvent, NSEventModifierFlags,
        NSEventType, NSView, NSWindow, NSWindowStyleMask,
    };
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString, ns_string};
    use url::Url;

    struct Proof;
    impl GuardProof for Proof {}

    fn cleared() -> EnvironmentCleared {
        EnvironmentCleared::new(Proof)
    }

    /// Files of a local page, in memory.
    struct Files(HashMap<&'static str, &'static str>);

    impl LocalFiles for Files {
        fn read(&self, path: &str) -> Option<LocalFile> {
            let text = self.0.get(path)?;
            Some(LocalFile { bytes: text.as_bytes().to_vec(), mime: "text/html; charset=utf-8".into() })
        }
    }

    const LOCAL_PAGE: &str = r#"<!doctype html><meta charset=utf-8><title>local</title>
<body style="font: 24px -apple-system, sans-serif; background: #e8f4ff; margin: 24px">
<h1>A local page</h1><p id=web>web: waiting</p><p id=rtc>rtc: waiting</p>
<script>
const show = (id, t) => document.getElementById(id).textContent = id + ': ' + t;
fetch('https://example.com/', { mode: 'no-cors' }).then(() => show('web', 'REACHED'), () => show('web', 'blocked'));
show('rtc', typeof RTCPeerConnection === 'undefined' ? 'removed' : 'PRESENT');
</script>"#;

    fn page(app_port: u16, own_port: u16) -> String {
        format!(
            r#"<!doctype html><meta charset=utf-8><title>harness</title>
<body style="font: 22px -apple-system, sans-serif; background: #fff; margin: 24px">
<h1>Monolith harness</h1>
<p id=app>app: waiting</p><p id=vendor>vendor: waiting</p><p id=redirect>redirect: waiting</p>
<p id=ws>ws: waiting</p><p id=confirm>confirm: waiting</p>
<p>Find me twice: needle and needle.</p>
<img src="http://127.0.0.1:{app_port}/img.png" width=1 height=1>
<script>
const show = (id, t) => document.getElementById(id).textContent = id + ': ' + t;
const tryFetch = (id, url) => fetch(url, {{ mode: 'no-cors' }}).then(() => show(id, 'REACHED'), () => show(id, 'blocked'));
tryFetch('app', 'http://127.0.0.1:{app_port}/x');
tryFetch('vendor', 'https://claude.ai/');
tryFetch('redirect', 'http://127.0.0.1:{own_port}/redirect');
try {{ const w = new WebSocket('ws://127.0.0.1:{app_port}/s'); w.onopen = () => show('ws', 'REACHED'); w.onerror = () => show('ws', 'blocked'); }}
catch (e) {{ show('ws', 'blocked'); }}
setTimeout(() => show('confirm', confirm('harness confirm') ? 'yes' : 'no'), 300);
</script>"#
        )
    }

    /// A server of the harness's own on loopback; `hits` counts the requests it was sent.
    fn serve(listener: TcpListener, hits: Arc<AtomicUsize>, answer: impl Fn(&str) -> Vec<u8> + Send + 'static) {
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                if n == 0 {
                    continue;
                }
                hits.fetch_add(1, Ordering::SeqCst);
                let head = String::from_utf8_lossy(&buf[..n]).into_owned();
                let path = head.split_whitespace().nth(1).unwrap_or("/").to_string();
                let _ = stream.write_all(&answer(&path));
            }
        });
    }

    fn http(status: &str, headers: &str, body: &[u8]) -> Vec<u8> {
        let mut out =
            format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n{headers}\r\n", body.len())
                .into_bytes();
        out.extend_from_slice(body);
        out
    }

    struct Checks(Mutex<Vec<(String, bool)>>);

    impl Checks {
        fn check(&self, what: &str, ok: bool) {
            println!("{} {what}", if ok { "PASS" } else { "FAIL" });
            self.0.lock().unwrap().push((what.to_string(), ok));
        }

        fn all_passed(&self) -> bool {
            self.0.lock().unwrap().iter().all(|(_, ok)| *ok)
        }
    }

    fn wait_for(
        events: &Receiver<EngineEvent>,
        within: Duration,
        mut wanted: impl FnMut(&EngineEvent) -> bool,
    ) -> Option<EngineEvent> {
        let until = Instant::now() + within;
        while let Some(left) = until.checked_duration_since(Instant::now()) {
            match events.recv_timeout(left) {
                Ok(e) if wanted(&e) => return Some(e),
                Ok(_) => {}
                Err(_) => return None,
            }
        }
        None
    }

    fn loaded(engine: &dyn BrowserEngine, tab: TabId, within: Duration) -> Option<TabInfo> {
        let until = Instant::now() + within;
        while Instant::now() < until {
            if let Some(t) = engine.tabs().unwrap().into_iter().find(|t| t.id == tab)
                && t.ready
                && !t.loading
            {
                return Some(t);
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        None
    }

    /// A key press sent to the harness's window on the main thread: as a key equivalent (what
    /// AppKit does first with ⌘ and ⌃) or as a key down.
    fn key(window_number: isize, flags: NSEventModifierFlags, code: u16, chars: &'static str, equivalent: bool) {
        DispatchQueue::main().exec_sync(move || {
            let mtm = MainThreadMarker::new().unwrap();
            let window = NSApplication::sharedApplication(mtm).windowWithWindowNumber(window_number).unwrap();
            let text = NSString::from_str(chars);
            let event = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
                NSEventType::KeyDown,
                NSPoint::ZERO,
                flags,
                0.0,
                window_number,
                None,
                &text,
                &text,
                false,
                code,
            )
            .unwrap();
            if equivalent {
                window.performKeyEquivalent(&event);
            } else {
                window.sendEvent(&event);
            }
        });
    }

    /// A click of the left button at a point of the harness's window.
    fn click(window_number: isize, x: f64, y: f64) {
        DispatchQueue::main().exec_sync(move || {
            let mtm = MainThreadMarker::new().unwrap();
            let window = NSApplication::sharedApplication(mtm).windowWithWindowNumber(window_number).unwrap();
            for kind in [NSEventType::LeftMouseDown, NSEventType::LeftMouseUp] {
                let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
                    kind,
                    NSPoint::new(x, y),
                    NSEventModifierFlags::empty(),
                    0.0,
                    window_number,
                    None,
                    0,
                    1,
                    1.0,
                )
                .unwrap();
                window.sendEvent(&event);
            }
        });
    }

    fn target_dir() -> PathBuf {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target");
        std::fs::create_dir_all(&dir).unwrap();
        dir.canonicalize().unwrap()
    }

    fn run(
        engine: Arc<dyn BrowserEngine>,
        events: Receiver<EngineEvent>,
        policy: SharedPolicy,
        window_number: isize,
    ) -> bool {
        let checks = Checks(Mutex::new(Vec::new()));
        let check = |what: &str, ok: bool| checks.check(what, ok);
        let out = target_dir();

        // The app's port, which nothing may reach, and the page's own server.
        let app = TcpListener::bind("127.0.0.1:0").unwrap();
        let app_port = app.local_addr().unwrap().port();
        let app_hits = Arc::new(AtomicUsize::new(0));
        serve(app, Arc::clone(&app_hits), |_| http("200 OK", "", b"app"));
        let own = TcpListener::bind("127.0.0.1:0").unwrap();
        let own_port = own.local_addr().unwrap().port();
        let html = page(app_port, own_port);
        serve(own, Arc::new(AtomicUsize::new(0)), move |path| match path {
            "/redirect" => http("302 Found", &format!("Location: http://127.0.0.1:{app_port}/r\r\n"), b""),
            "/opener" => http(
                "200 OK",
                "Content-Type: text/html; charset=utf-8\r\n",
                b"<!doctype html><title>opener</title><a href=\"/\" target=\"_blank\" \
                  style=\"position: fixed; inset: 0; background: #ffd\">open</a>",
            ),
            "/file.bin" => http(
                "200 OK",
                "Content-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=\"harness.bin\"\r\n",
                b"0123456789",
            ),
            _ => http("200 OK", "Content-Type: text/html; charset=utf-8\r\n", html.as_bytes()),
        });
        policy.set_app_ports(BTreeSet::from([app_port]));

        let listeners = monolith_browser::listeners().unwrap();
        check(
            "listeners name the page's server with this process",
            listeners.iter().any(|l| l.port == own_port && l.pid == std::process::id()),
        );

        // A page of a local server, as Private.
        let page_url = Url::parse(&format!("http://127.0.0.1:{own_port}/")).unwrap();
        let open = |identity: Identity, content: TabContent| {
            engine.open_tab(cleared(), OpenTab { identity, content, choices: EngineChoices::default() })
        };
        let web = open(Identity::Private, TabContent::Page(page_url.clone())).unwrap();
        let rect = PixelRect { x: 40, y: 40, width: 1520, height: 1040 };
        let hole = PixelHole { rect: PixelRect { x: 1200, y: 80, width: 300, height: 200 }, radius: 24 };
        engine.place(Some(rect), Some(web.id), &[hole]).unwrap();
        let prompt = wait_for(&events, Duration::from_secs(20), |e| matches!(e, EngineEvent::Prompt { .. }));
        let Some(EngineEvent::Prompt { prompt }) = prompt else {
            check("the page's confirm reaches the host", false);
            return false;
        };
        check("the page's confirm reaches the host", matches!(prompt.ask, Ask::Dialog { .. }));
        engine.answer(&BrowserClick::clicked("harness"), web.id, prompt.id, Answer::Accept { text: None }).unwrap();
        check("the page loads", loaded(&*engine, web.id, Duration::from_secs(20)).is_some());
        std::thread::sleep(Duration::from_millis(1500));
        check(
            "nothing reached the app's port (fetch, image, redirect, WebSocket)",
            app_hits.load(Ordering::SeqCst) == 0,
        );
        check(
            "a vendor address is refused",
            engine.navigate(web.id, &Url::parse("https://claude.ai/").unwrap()).is_err(),
        );

        engine.find(web.id, FindRequest::Start { text: "needle".into() }).unwrap();
        let found =
            wait_for(&events, Duration::from_secs(5), |e| matches!(e, EngineEvent::Find { count, .. } if *count > 0));
        check("find counts both matches", matches!(found, Some(EngineEvent::Find { active: 1, count: 2, .. })));
        engine.find(web.id, FindRequest::Next).unwrap();
        let next = wait_for(&events, Duration::from_secs(5), |e| matches!(e, EngineEvent::Find { .. }));
        check("find goes to the second", matches!(next, Some(EngineEvent::Find { active: 2, count: 2, .. })));
        check("zoom is set", engine.zoom(web.id, 125).unwrap() == 125);
        std::thread::sleep(Duration::from_millis(500));
        let picture = engine.capture(web.id).unwrap();
        std::fs::write(out.join("macos-harness-web.png"), &picture).unwrap();
        check("a picture of the page is a PNG", picture.starts_with(b"\x89PNG"));
        let window_png = out.join("macos-harness-window.png");
        let shot = std::process::Command::new("/usr/sbin/screencapture")
            .args(["-x", "-o", &format!("-l{window_number}")])
            .arg(&window_png)
            .status();
        println!("window picture: {shot:?} -> {}", window_png.display());
        engine.zoom(web.id, 100).unwrap();
        engine.find(web.id, FindRequest::Stop).unwrap();

        // The host's chords: ⌘K as a key equivalent, F5 as a key, never ⌃K.
        let cmd_k = Chord { ctrl: true, shift: false, alt: false, key: 0x4B };
        let f5 = Chord { ctrl: false, shift: false, alt: false, key: 0x74 };
        engine.set_chords(vec![cmd_k, f5]);
        engine.focus(web.id).unwrap();
        let focused =
            wait_for(&events, Duration::from_secs(5), |e| matches!(e, EngineEvent::Focused { tab } if *tab == web.id));
        check("the page takes the focus", focused.is_some());
        key(window_number, NSEventModifierFlags::Command, 0x28, "k", true);
        let got = wait_for(&events, Duration::from_secs(5), |e| matches!(e, EngineEvent::Accelerator { .. }));
        check(
            "⌘K in the page is the host's Ctrl+K",
            matches!(got, Some(EngineEvent::Accelerator { chord, .. }) if chord == cmd_k),
        );
        key(window_number, NSEventModifierFlags::empty(), 0x60, "\u{F708}", false);
        let got = wait_for(&events, Duration::from_secs(5), |e| matches!(e, EngineEvent::Accelerator { .. }));
        check(
            "F5 in the page is the host's",
            matches!(got, Some(EngineEvent::Accelerator { chord, .. }) if chord == f5),
        );
        key(window_number, NSEventModifierFlags::Control, 0x28, "\u{b}", true);
        key(window_number, NSEventModifierFlags::Control, 0x28, "\u{b}", false);
        let got = wait_for(&events, Duration::from_millis(800), |e| matches!(e, EngineEvent::Accelerator { .. }));
        check("⌃K stays in the page", got.is_none());

        // A download, accepted as a click would.
        let file = open(Identity::Private, TabContent::Page(page_url.join("/").unwrap())).unwrap();
        let _ = loaded(&*engine, file.id, Duration::from_secs(10));
        engine.navigate(file.id, &page_url.join("/file.bin").unwrap()).unwrap();
        let asked = wait_for(
            &events,
            Duration::from_secs(10),
            |e| matches!(e, EngineEvent::Prompt { prompt } if matches!(prompt.ask, Ask::Download { .. })),
        );
        if let Some(EngineEvent::Prompt { prompt }) = asked {
            engine
                .answer(&BrowserClick::clicked("harness"), file.id, prompt.id, Answer::Accept { text: None })
                .unwrap();
            let done = wait_for(
                &events,
                Duration::from_secs(10),
                |e| matches!(e, EngineEvent::Download { download } if download.state != monolith_browser::DownloadState::Running),
            );
            let path = engine.download_path(prompt.id).ok();
            let written = path.as_ref().and_then(|p| std::fs::read(p).ok());
            check(
                "an accepted download is written where the host said",
                matches!(done, Some(EngineEvent::Download { download }) if download.state == monolith_browser::DownloadState::Done)
                    && written.as_deref() == Some(b"0123456789".as_slice()),
            );
        } else {
            check("a download asks the user", false);
        }
        engine.close_tab(file.id).unwrap();

        // A window the user opens with a click becomes a tab of the same identity.
        let opener = open(Identity::Private, TabContent::Page(page_url.join("/opener").unwrap())).unwrap();
        engine.place(Some(rect), Some(opener.id), &[]).unwrap();
        let _ = loaded(&*engine, opener.id, Duration::from_secs(10));
        // The middle of the pane, in the window's points from its bottom left.
        click(window_number, 20.0 + 380.0, 560.0 - 20.0 - 260.0);
        let popup = wait_for(
            &events,
            Duration::from_secs(10),
            |e| matches!(e, EngineEvent::Tab { tab } if tab.opener == Some(opener.id)),
        );
        check("a click on a link with a target opens a tab of the opener", popup.is_some());
        if let Some(EngineEvent::Tab { tab }) = popup {
            check("the new tab has the opener's identity", tab.identity == Identity::Private);
            let _ = loaded(&*engine, tab.id, Duration::from_secs(10));
            engine.close_tab(tab.id).unwrap();
        }
        engine.close_tab(opener.id).unwrap();

        // A local page: its own host only, no WebRTC.
        let site = LocalSite::new(Arc::new(Files(HashMap::from([("index.html", LOCAL_PAGE)])))).unwrap();
        let local_url = site.url("index.html").unwrap();
        let local = open(Identity::LocalPages, TabContent::Local(site, local_url.clone())).unwrap();
        engine.place(Some(rect), Some(local.id), &[]).unwrap();
        let info = loaded(&*engine, local.id, Duration::from_secs(10));
        check("a local page loads at its https address", info.as_ref().is_some_and(|t| t.url == local_url.as_str()));
        check("a local page's title is read", info.as_ref().is_some_and(|t| t.title == "local"));
        std::thread::sleep(Duration::from_millis(1500));
        let picture = engine.capture(local.id).unwrap();
        std::fs::write(out.join("macos-harness-local.png"), &picture).unwrap();

        // A profile's page (a persistent store) and a public page.
        let profile = Identity::Profile(BrowserProfileId::new("harness1"));
        let public = open(profile.clone(), TabContent::Page(Url::parse("https://example.com/").unwrap())).unwrap();
        engine.place(Some(rect), Some(public.id), &[]).unwrap();
        let info = loaded(&*engine, public.id, Duration::from_secs(20));
        check(
            "a public page loads in a profile",
            info.as_ref().is_some_and(|t| t.error.is_none() && !t.title.is_empty()),
        );
        let picture = engine.capture(public.id).unwrap();
        std::fs::write(out.join("macos-harness-public.png"), &picture).unwrap();
        engine.stop_identity(&profile, Duration::ZERO).unwrap();
        check("stopping an identity closes its tabs", !engine.tabs().unwrap().iter().any(|t| t.identity == profile));

        println!("pictures in {}", out.display());
        checks.all_passed()
    }

    pub fn main() {
        let mtm = MainThreadMarker::new().unwrap();
        let app = NSApplication::sharedApplication(mtm);
        app.setActivationPolicy(NSApplicationActivationPolicy::Regular);
        // SAFETY: the window is kept until the process ends.
        let window = unsafe {
            NSWindow::initWithContentRect_styleMask_backing_defer(
                NSWindow::alloc(mtm),
                NSRect::new(NSPoint::new(100.0, 100.0), NSSize::new(800.0, 560.0)),
                NSWindowStyleMask::Titled | NSWindowStyleMask::Closable | NSWindowStyleMask::Resizable,
                NSBackingStoreType::Buffered,
                false,
            )
        };
        // SAFETY: the window is never released by closing.
        unsafe { window.setReleasedWhenClosed(false) };
        window.setTitle(ns_string!("monolith-browser harness"));
        // What shows through the pane's hole.
        window.setBackgroundColor(Some(&NSColor::magentaColor()));
        let content = NSView::new(mtm);
        window.setContentView(Some(&content));
        window.makeKeyAndOrderFront(None);
        #[allow(deprecated)]
        app.activateIgnoringOtherApps(true);
        let window_number = window.windowNumber();

        let data = tempfile::tempdir().unwrap();
        let downloads = data.path().join("downloads");
        let (tx, events) = mpsc::channel::<EngineEvent>();
        let tx = Mutex::new(tx);
        let ui: UiDispatch = Arc::new(|task| {
            DispatchQueue::main().exec_async(task);
            true
        });
        let policy = SharedPolicy::new(UrlPolicy::default());
        let config = EngineConfig {
            data_root: data.path().join("browser"),
            // The window, as the app gives it; the engine works in its content view.
            parent: monolith_browser::WindowHandle(Retained::as_ptr(&window) as isize),
            ui,
            events: Arc::new(move |e| {
                let _ = tx.lock().unwrap().send(e);
            }),
            policy: policy.clone(),
            language: "en-US".into(),
            chords: SharedChords::default(),
            sites: SiteBook::default(),
            zooms: ZoomBook::default(),
            downloads: Some(downloads),
        };
        let engine = monolith_browser::create_engine(config);
        std::thread::spawn(move || {
            let passed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                run(Arc::clone(&engine), events, policy, window_number)
            }))
            .unwrap_or(false);
            // On the main thread, as the app does at its exit; the stores it made go with it.
            let ending = Arc::clone(&engine);
            DispatchQueue::main().exec_sync(move || ending.shutdown(&|_| Duration::ZERO));
            drop(data);
            // WebKit keeps an unbundled program's stores under its name.
            let stores =
                std::env::var_os("HOME").map(|h| Path::new(&h).join("Library/WebKit/macos_harness/WebsiteDataStore"));
            let left: Vec<String> = stores
                .and_then(|d| std::fs::read_dir(d).ok())
                .into_iter()
                .flatten()
                .filter_map(|e| e.ok()?.file_name().into_string().ok())
                .filter(|n| n.to_ascii_uppercase().starts_with("4D4F4E4F-"))
                .collect();
            let removed = left.is_empty();
            println!("{} the data stores it made are removed {left:?}", if removed { "PASS" } else { "FAIL" });
            let passed = passed && removed;
            println!("{}", if passed { "harness: all checks passed" } else { "harness: FAILED" });
            std::process::exit(if passed { 0 } else { 1 });
        });
        app.run();
    }
}
