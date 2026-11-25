//! Live checks of what the pane does with a page: find, zoom, holes, the context menu, the moment it
//! shows, its colours and its focus; and of the list of listeners.

use webview2_com::ContextMenuRequestedEventHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_11, ICoreWebView2ContextMenuRequestedEventArgs};
use windows::Win32::Foundation::POINT;
use windows::Win32::Graphics::Gdi::{
    COMPLEXREGION, ClientToScreen, CreateRectRgn, DeleteObject, GetWindowRgn, PtInRegion, RGN_ERROR,
};
use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumThreadWindows, GetWindowThreadProcessId, IsChild, WM_MOUSEWHEEL, WindowFromPoint,
};

use super::*;
use crate::approvals::SiteOrigin;
use crate::listen::Listener;

const RECT: PixelRect = PixelRect { x: 100, y: 50, width: 800, height: 600 };

impl Live {
    /// What was said of a tab's searches after `mark`: the text, and what was found.
    fn finds(&self, mark: usize, tab: TabId) -> Vec<(String, (u32, u32))> {
        let events = lock(&self.events)[mark..].to_vec();
        events
            .into_iter()
            .filter_map(|e| match e {
                EngineEvent::Find { tab: of, text, active, count } if of == tab => Some((text, (active, count))),
                _ => None,
            })
            .collect()
    }

    /// The last thing that was said of a search after `mark`.
    fn found(&self, mark: usize, tab: TabId) -> Option<(String, (u32, u32))> {
        self.finds(mark, tab).pop()
    }

    fn wait_found(&self, mark: usize, tab: TabId, text: &str, found: (u32, u32)) {
        let wanted = Some((text.to_string(), found));
        self.wait(&format!("{found:?} found for {text:?}"), || (self.found(mark, tab) == wanted).then_some(()));
    }

    fn look_for(&self, tab: TabId, text: &str) -> usize {
        let mark = self.mark();
        self.engine.find(tab, FindRequest::Start { text: text.into() }).unwrap();
        mark
    }

    fn go(&self, tab: TabId, url: &str) {
        self.engine.navigate(tab, &Url::parse(url).unwrap()).unwrap();
        self.wait_loaded(tab, url);
    }

    /// Device pixels per 1000 CSS pixels.
    fn ratio(&self, tab: TabId) -> u64 {
        self.eval(tab, "Math.round(devicePixelRatio * 1000)").as_u64().unwrap()
    }

    /// The tab says that it is shown at `percent`, and its page is. `plain`: the ratio at 100 %.
    fn wait_zoom(&self, tab: TabId, percent: u16, plain: u64) {
        self.wait(&format!("{percent} %"), || {
            let said = self.info(tab).is_some_and(|t| t.zoom == percent);
            (said && (self.ratio(tab) * 100 / plain).abs_diff(u64::from(percent)) <= 1).then_some(())
        });
    }

    fn host(&self, tab: TabId) -> isize {
        self.on_ui(move || ui(|u| u.tabs.get(&tab).unwrap().host.hwnd().0 as isize))
    }

    /// Whether the tab's window has a region, and whether a point of the main window is in it.
    fn region(&self, tab: TabId, points: &[(i32, i32)]) -> Option<Vec<bool>> {
        let (host, points) = (self.host(tab), points.to_vec());
        self.on_ui(move || unsafe {
            let region = CreateRectRgn(0, 0, 0, 0);
            let kind = GetWindowRgn(HWND(host as *mut _), region);
            let has = |(x, y): &(i32, i32)| PtInRegion(region, x - RECT.x, y - RECT.y).as_bool();
            let out = (kind != RGN_ERROR).then(|| {
                assert_eq!(kind, COMPLEXREGION);
                points.iter().map(has).collect()
            });
            let _ = DeleteObject(region.into());
            out
        })
    }

    /// Whether the topmost window at a point of the main window is the tab's, or in it.
    fn is_at(&self, tab: TabId, (x, y): (i32, i32)) -> bool {
        let (host, main) = (self.host(tab), self.ui.hwnd);
        self.on_ui(move || unsafe {
            let mut p = POINT { x, y };
            let _ = ClientToScreen(HWND(main as *mut _), &mut p);
            let (at, host) = (WindowFromPoint(p), HWND(host as *mut _));
            at == host || IsChild(host, at).as_bool()
        })
    }
}

unsafe extern "system" fn count_window(h: HWND, l: LPARAM) -> BOOL {
    // SAFETY: the pointer is the number `top_windows` passes.
    let n = unsafe { &mut *(l.0 as *mut u32) };
    // SAFETY: asks about a window.
    *n += u32::from(unsafe { IsWindowVisible(h) }.as_bool());
    true.into()
}

/// The visible windows of the UI thread, whatever they are.
fn top_windows(live: &Live) -> u32 {
    let hwnd = live.ui.hwnd;
    live.on_ui(move || {
        let mut n = 0u32;
        // SAFETY: the callback gets a pointer to `n`, which outlives the call.
        unsafe {
            let thread = GetWindowThreadProcessId(HWND(hwnd as *mut _), None);
            let _ = EnumThreadWindows(thread, Some(count_window), LPARAM(&raw mut n as isize));
        }
        n
    })
}

/// The host of the pane's windows, and what the engine put in it.
fn windows_in(live: &Live, tab: TabId) -> usize {
    let host = live.host(tab);
    live.on_ui(move || {
        let mut all: Vec<isize> = Vec::new();
        // SAFETY: as in `press` of `tabs_navigate_hide_and_stop`.
        unsafe {
            let _ = EnumChildWindows(Some(HWND(host as *mut _)), Some(collect), LPARAM(&raw mut all as isize));
        }
        all.len()
    })
}

#[test]
fn find_counts_and_moves() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let words = "<p>needle</p>".repeat(9);
    let page =
        format!("<!doctype html><title>find</title>{words}<p>NEEDLE and a needlework, Needle.</p><p>one zebra</p>");
    let server = Server::start(HashMap::from([
        ("find.html", page),
        ("second.html", "<!doctype html><title>second</title><p>needle</p>".to_string()),
    ]));
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let (url, second) = (server.url("localhost", "find.html"), server.url("localhost", "second.html"));
    let tab = live.open(Identity::Private, &url).id;
    live.wait_loaded(tab, &url);
    live.engine.place(Some(RECT), Some(tab), &[]).unwrap();
    let before = (top_windows(&live), windows_in(&live, tab));
    // Nothing is looked for yet: there is no next one.
    live.engine.find(tab, FindRequest::Next).unwrap();

    // Without regard to case, inside words too; the first match is marked.
    let mark = live.look_for(tab, "needle");
    live.wait_found(mark, tab, "needle", (1, 12));
    for (step, found) in [
        (FindRequest::Next, (2, 12)),
        (FindRequest::Next, (3, 12)),
        (FindRequest::Previous, (2, 12)),
        (FindRequest::Previous, (1, 12)),
        // Round and round.
        (FindRequest::Previous, (12, 12)),
        (FindRequest::Next, (1, 12)),
    ] {
        let mark = live.mark();
        live.engine.find(tab, step).unwrap();
        live.wait_found(mark, tab, "needle", found);
    }
    // The same again goes on where it is, and is said again, as it was asked for.
    live.engine.find(tab, FindRequest::Next).unwrap();
    let mark = live.look_for(tab, "need\tle");
    live.wait("where it is", || {
        live.found(mark, tab).filter(|(text, (a, n))| text == "need\tle" && *n == 12 && *a <= 2)
    });
    // Another text, one after the other as it is typed: what is said of each is of that one.
    let typed = live.mark();
    for text in ["z", "ze", "zeb"] {
        live.look_for(tab, text);
    }
    let mark = live.look_for(tab, "zebra");
    live.wait_found(mark, tab, "zebra", (1, 1));
    let words = HashMap::from([("z", 1), ("ze", 1), ("zeb", 1), ("zebra", 1)]);
    for (text, (active, count)) in live.finds(typed, tab) {
        assert!(words[text.as_str()] == count && active <= count, "{text}: {active} of {count}");
    }
    let mark = live.look_for(tab, "no such word");
    live.wait_found(mark, tab, "no such word", (0, 0));
    let mark = live.look_for(tab, "needle");
    live.wait_found(mark, tab, "needle", (1, 12));
    // No window of the engine's shows, above or in the pane.
    assert_eq!((top_windows(&live), windows_in(&live, tab)), before);

    // An empty text ends it.
    let mark = live.look_for(tab, "");
    live.wait_found(mark, tab, "", (0, 0));
    let mark = live.mark();
    live.engine.find(tab, FindRequest::Next).unwrap();
    live.engine.find(tab, FindRequest::Stop).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(live.found(mark, tab), None, "nothing is looked for");

    // A search ends with its document, and the next one is of the new document.
    let mark = live.look_for(tab, "needle");
    live.wait_found(mark, tab, "needle", (1, 12));
    let mark = live.mark();
    live.go(tab, &second);
    live.wait_found(mark, tab, "", (0, 0));
    let mark = live.look_for(tab, "needle");
    live.wait_found(mark, tab, "needle", (1, 1));
    // Within a document nothing ends.
    live.eval(tab, "(location.hash = 'x', 1)");
    live.wait("the hash", || live.info(tab).filter(|t| t.url.ends_with("#x")));
    let mark = live.look_for(tab, "needle");
    live.wait_found(mark, tab, "needle", (1, 1));

    for request in [FindRequest::Start { text: "x".into() }, FindRequest::Next, FindRequest::Stop] {
        assert_eq!(live.engine.find(TabId(999), request), Err(EngineError::NoTab));
    }
    live.stop();
}

#[test]
fn zoom_is_per_site_and_survives_navigation() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let tall = "<!doctype html><title>tall</title><body style='height:4000px'>tall";
    let server = Server::start(HashMap::from([("a.html", tall.to_string()), ("b.html", tall.to_string())]));
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let (a, b, other) =
        (server.url("localhost", "a.html"), server.url("localhost", "b.html"), server.url("127.0.0.1", "a.html"));
    let work = profile("work1234");
    let tab = live.open(work.clone(), &a).id;
    live.wait_loaded(tab, &a);
    live.engine.place(Some(RECT), Some(tab), &[]).unwrap();
    let plain = live.ratio(tab);
    live.wait_zoom(tab, 100, plain);

    assert_eq!(live.engine.zoom(tab, 150), Ok(150));
    live.wait_zoom(tab, 150, plain);
    // The next page of the site, and a reload.
    live.go(tab, &b);
    live.wait_zoom(tab, 150, plain);
    live.engine.history(tab, HistoryAction::Reload).unwrap();
    live.wait_zoom(tab, 150, plain);
    // Another site is as it was, and back again.
    live.go(tab, &other);
    live.wait_zoom(tab, 100, plain);
    live.engine.history(tab, HistoryAction::Back).unwrap();
    live.wait_loaded(tab, &b);
    live.wait_zoom(tab, 150, plain);

    // Another tab of the same identity, and both follow the one that is changed.
    let twin = live.open(work.clone(), &a).id;
    live.wait_loaded(twin, &a);
    live.wait_zoom(twin, 150, plain);
    assert_eq!(live.engine.zoom(twin, 90), Ok(90));
    live.wait_zoom(twin, 90, plain);
    live.wait_zoom(tab, 90, plain);
    // Another identity has its own.
    let private = live.open(Identity::Private, &a).id;
    live.wait_loaded(private, &a);
    live.wait_zoom(private, 100, plain);
    assert_eq!(live.engine.zoom(private, 200), Ok(200));
    live.wait_zoom(private, 200, plain);
    live.wait_zoom(tab, 90, plain);

    // Within what a page may have.
    assert_eq!(live.engine.zoom(tab, 3), Ok(25));
    live.wait_zoom(tab, 25, plain);
    assert_eq!(live.engine.zoom(tab, u16::MAX), Ok(500));
    live.wait_zoom(tab, 500, plain);
    assert_eq!(live.engine.zoom(tab, 100), Ok(100));
    live.wait_zoom(tab, 100, plain);
    live.wait_zoom(twin, 100, plain);

    // What the user does with the wheel is kept in the same way.
    live.engine.place(Some(RECT), Some(tab), &[]).unwrap();
    let wheel = |up: bool| {
        let host = live.host(tab);
        live.on_ui(move || unsafe {
            let mut all: Vec<isize> = Vec::new();
            let _ = EnumChildWindows(Some(HWND(host as *mut _)), Some(collect), LPARAM(&raw mut all as isize));
            let target = HWND(*all.last().unwrap() as *mut _);
            let mut p = POINT { x: 200, y: 200 };
            let _ = ClientToScreen(target, &mut p);
            // Ctrl is held: MK_CONTROL.
            let delta: i16 = if up { 120 } else { -120 };
            let wparam = (usize::from(delta as u16) << 16) | 0x0008;
            let lparam = ((p.y as u32 & 0xffff) << 16) | (p.x as u32 & 0xffff);
            let _ = PostMessageW(Some(target), WM_MOUSEWHEEL, WPARAM(wparam), LPARAM(lparam as isize));
        });
    };
    wheel(true);
    let larger = live.wait("the wheel", || live.info(tab).map(|t| t.zoom).filter(|z| *z > 100));
    live.wait_zoom(tab, larger, plain);
    live.wait_zoom(twin, larger, plain);
    live.go(tab, &a);
    live.wait_zoom(tab, larger, plain);
    wheel(false);
    live.wait("the wheel back", || live.info(tab).filter(|t| t.zoom < larger));

    // A blank page has no site: what it is shown at is not kept.
    let blank = live.open(Identity::Private, "about:blank").id;
    live.wait("the blank page", || live.info(blank).filter(|t| t.ready));
    assert_eq!(live.engine.zoom(blank, 120), Ok(120));
    live.go(blank, &other);
    live.wait_zoom(blank, 100, plain);

    assert_eq!(live.engine.zoom(TabId(999), 110), Err(EngineError::NoTab));
    // What is kept of a profile can be stored; Private's sizes end with its last page.
    let site = SiteOrigin::of(&Url::parse(&a).unwrap()).unwrap();
    assert_eq!(live.engine.zoom(tab, 175), Ok(175));
    assert!(live.zooms.to_json(&work).unwrap().contains("175"));
    assert_eq!(live.zooms.of(&Identity::Private, &site), 200);
    for id in [blank, private] {
        live.engine.close_tab(id).unwrap();
    }
    assert_eq!(live.zooms.of(&Identity::Private, &site), 100);
    live.stop();
}

/// In a hole the window below is the one that is seen and gets the mouse.
#[test]
fn holes_clip_the_pane() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let url = server.url("localhost", "anim.html");
    let tab = live.open(Identity::Private, &url).id;
    live.wait_loaded(tab, &url);
    let hole = |x, y, width, height, radius| PixelHole { rect: PixelRect { x, y, width, height }, radius };
    // A popover's, and one that goes past the pane's top edge.
    let holes = [hole(400, 100, 330, 185, 18), hole(200, 20, 100, 100, 18)];
    live.engine.place(Some(RECT), Some(tab), &[]).unwrap();
    assert_eq!(live.region(tab, &[]), None, "whole");
    let (inside, outside, edge) = ((565, 190), (300, 400), (250, 60));
    assert!(live.is_at(tab, inside) && live.is_at(tab, outside) && live.is_at(tab, edge));

    live.engine.place(Some(RECT), Some(tab), &holes).unwrap();
    let points = [inside, edge, (401, 190), (729, 190), outside, (399, 190), (730, 190), (401, 101)];
    assert_eq!(
        live.region(tab, &points),
        Some(vec![false, false, false, false, true, true, true, true]),
        "the last point is outside the rounded corner"
    );
    assert!(!live.is_at(tab, inside) && !live.is_at(tab, edge) && live.is_at(tab, outside));
    // The page goes on, at its size.
    let frames = || live.eval(tab, "window.frames_").as_u64().unwrap();
    let before = frames();
    live.wait("rendering with holes", || (frames() > before + 5).then_some(()));
    let size = live.eval(tab, "[innerWidth * devicePixelRatio, innerHeight * devicePixelRatio].map(Math.round)");
    assert_eq!(size, json!([800, 600]));

    // It follows the rectangle: the holes are the main window's.
    let moved = PixelRect { x: 140, y: 60, width: 700, height: 500 };
    live.engine.place(Some(moved), Some(tab), &holes).unwrap();
    assert!(!live.is_at(tab, inside) && live.is_at(tab, outside));
    assert!(!live.is_at(tab, (401, 190)) && live.is_at(tab, (398, 190)));
    // At most eight; the rest of the pane stays.
    let many: Vec<PixelHole> = (0..10).map(|i| hole(150 + i * 50, 500, 20, 20, 0)).collect();
    live.engine.place(Some(moved), Some(tab), &many).unwrap();
    assert!(!live.is_at(tab, (160 + 7 * 50, 510)) && live.is_at(tab, (160 + 8 * 50, 510)));

    // Another tab on screen gets them, and the first one is whole when it comes back.
    let other = live.open(Identity::Private, &url).id;
    live.wait_loaded(other, &url);
    live.engine.place(Some(RECT), Some(other), &holes).unwrap();
    assert!(!live.is_at(other, inside) && live.is_at(other, outside));
    live.engine.place(Some(RECT), Some(tab), &[]).unwrap();
    assert_eq!(live.region(tab, &[]), None);
    assert!(live.is_at(tab, inside) && live.is_at(tab, (160, 510)));
    // Twenty times open and closed.
    for _ in 0..20 {
        live.engine.place(Some(RECT), Some(tab), &holes).unwrap();
        assert!(!live.is_at(tab, inside));
        live.engine.place(Some(RECT), Some(tab), &[]).unwrap();
        assert!(live.is_at(tab, inside));
    }
    live.stop();
}

/// A tab's window shows when something of its page has arrived, not before: nothing but the engine's
/// own ground would be seen.
#[test]
fn the_window_shows_when_the_page_paints() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let opener = "<!doctype html><title>opener</title><script>\
        window.blank = () => { window.w = window.open(''); w.document.body.textContent = 'written'; return 1 };\
        </script>";
    let server = Server::start(HashMap::from([("opener.html", opener.to_string())]));
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let slow = server.url("localhost", "slow?ms=1500");
    let tab = live.open(Identity::Private, &slow).id;
    live.engine.place(Some(RECT), Some(tab), &[]).unwrap();
    assert!(!live.info(tab).unwrap().ready && !live.visible(tab), "nothing has arrived");
    live.wait("the page", || live.info(tab).filter(|t| t.ready));
    assert!(live.visible(tab));
    live.wait_loaded(tab, &slow);
    // From then on it stays, also while another page is waited for.
    live.engine.navigate(tab, &Url::parse(&server.url("localhost", "slow?ms=800")).unwrap()).unwrap();
    assert!(live.visible(tab) && live.info(tab).unwrap().ready);
    // Gone and back.
    live.engine.place(None, None, &[]).unwrap();
    assert!(!live.visible(tab));
    live.engine.place(Some(RECT), Some(tab), &[]).unwrap();
    assert!(live.visible(tab));

    // A blank page, and one that does not load: there is nothing more to come.
    let blank = live.open(Identity::Private, "about:blank").id;
    live.wait("the blank page", || live.info(blank).filter(|t| t.ready));
    let dead = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let failed = live.open(Identity::Private, &format!("http://127.0.0.1:{dead}/")).id;
    live.wait("the failed page", || live.info(failed).filter(|t| t.ready && t.error.is_some()));

    // A blank window its opener writes on.
    let url = server.url("localhost", "opener.html");
    live.go(tab, &url);
    let known: Vec<TabId> = live.engine.tabs().unwrap().iter().map(|t| t.id).collect();
    live.eval_with(tab, "blank()", true);
    let popup =
        live.wait("the popup", || live.engine.tabs().unwrap().into_iter().find(|t| !known.contains(&t.id) && t.ready));
    assert_eq!(popup.opener, Some(tab));
    live.engine.place(Some(RECT), Some(popup.id), &[]).unwrap();
    assert!(live.visible(popup.id));
    assert_eq!(live.eval(popup.id, "document.body.textContent"), "written");
    live.stop();
}

/// A menu as the engine shows it: of each item its name, what is written on it, and its command (a
/// separator has none).
type Shown = Vec<(String, String, i32)>;
const SEPARATOR: i32 = -1;

/// A page's context menu is the engine's own with what a page may offer, and nothing else; a link
/// opens in a tab of the same identity, but not one of a local page.
#[test]
fn the_context_menu_is_filtered() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let page = "<!doctype html><title>menu</title><body style='margin:0'>\
        <p id='words' style='position:absolute;left:0;top:0;margin:0;width:300px'>Some words to select</p>\
        <a id='link' href='/second.html' style='position:absolute;left:0;top:60px'>a link to follow</a>\
        <a id='vendor' href='https://claude.ai/' style='position:absolute;left:0;top:120px'>a vendor</a>\
        <a id='mail' href='mailto:a@x.example' style='position:absolute;left:0;top:180px'>mail</a>\
        <input id='field' value='typed' style='position:absolute;left:0;top:240px'>\
        <svg id='svg' style='position:absolute;left:0;top:300px' width='40' height='40'></svg>\
        <img id='image' style='position:absolute;left:0;top:360px' width='40' height='40' \
          src='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'>\
        <div id='own' oncontextmenu='event.preventDefault()' style='position:absolute;left:0;top:420px'>own</div>";
    let server = Server::start(HashMap::from([
        ("menu.html", page.to_string()),
        ("second.html", "<!doctype html><title>second</title>".to_string()),
    ]));
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let url = server.url("localhost", "menu.html");
    let work = profile("menu1234");
    let tab = live.open(work.clone(), &url).id;
    live.wait_loaded(tab, &url);
    live.engine.place(Some(RECT), Some(tab), &[]).unwrap();

    // After the engine's own handler: what it left, and then no menu at all. `pick`: what is chosen.
    let shown: Arc<Mutex<Vec<Shown>>> = Arc::default();
    let pick: Arc<Mutex<Option<String>>> = Arc::default();
    let watch = |tab: TabId| {
        let (seen, picked) = (Arc::clone(&shown), Arc::clone(&pick));
        live.with_core(tab, move |core| {
            let h = ContextMenuRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(a) = args else { return Ok(()) };
                let items = shown_items(&a)?;
                if let Some(wanted) = lock(&picked).take() {
                    let (_, _, command) = items.iter().find(|(_, label, _)| *label == wanted).unwrap().clone();
                    // SAFETY: answers the event on the UI thread.
                    unsafe { a.SetSelectedCommandId(command)? };
                }
                lock(&seen).push(items);
                // SAFETY: as above.
                unsafe { a.SetHandled(true) }
            }));
            let mut token = 0i64;
            // SAFETY: registers a handler on the UI thread.
            unsafe { core.cast::<ICoreWebView2_11>().unwrap().add_ContextMenuRequested(&h, &mut token) }.unwrap();
        });
    };
    watch(tab);
    let right_click = |tab: TabId, id: &str| -> Shown {
        let before = lock(&shown).len();
        let at = live.eval(
            tab,
            &format!("(() => {{ const r = document.getElementById('{id}').getBoundingClientRect(); return [r.x + 5, r.y + 5] }})()"),
        );
        for kind in ["mouseMoved", "mousePressed", "mouseReleased"] {
            let event = json!({ "type": kind, "x": at[0], "y": at[1], "button": "right", "clickCount": 1 });
            live.cdp(tab, "Input.dispatchMouseEvent", event).unwrap();
        }
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(3) {
            if let Some(items) = lock(&shown).get(before) {
                return items.clone();
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        Vec::new()
    };
    let names = |items: &Shown| -> Vec<String> { items.iter().map(|(name, _, _)| name.clone()).collect() };
    let never = |items: &Shown| {
        for (name, label, command) in items {
            assert!(
                *command == SEPARATOR || label == "Open link in new tab" || menu::KEPT.contains(&name.as_str()),
                "{name} ({label})"
            );
        }
    };

    // The windows of a page that was just placed show a moment later, and a click before that is
    // lost: the first one is made again.
    let first_click =
        |tab: TabId, id: &str| (0..5).map(|_| right_click(tab, id)).find(|items| !items.is_empty()).unwrap_or_default();
    let no_new_tab = |items: &Shown| items.iter().all(|(_, label, _)| label != "Open link in new tab");
    let plain = first_click(tab, "svg");
    never(&plain);
    assert!(names(&plain).contains(&"reload".to_string()) && names(&plain).contains(&"inspectElement".to_string()));
    let link = right_click(tab, "link");
    never(&link);
    assert_eq!(link[0].1, "Open link in new tab");
    assert!(names(&link).contains(&"copyLinkLocation".to_string()));
    for closed in ["vendor", "mail"] {
        let items = right_click(tab, closed);
        never(&items);
        assert!(no_new_tab(&items), "{closed}: {items:?}");
    }
    let field = right_click(tab, "field");
    never(&field);
    for wanted in ["paste", "selectAll"] {
        assert!(names(&field).contains(&wanted.to_string()), "{wanted}: {field:?}");
    }
    let image = right_click(tab, "image");
    never(&image);
    assert!(names(&image).contains(&"copyImage".to_string()));
    live.eval(tab, "(getSelection().selectAllChildren(document.getElementById('words')), 1)");
    let words = right_click(tab, "words");
    never(&words);
    assert!(names(&words).contains(&"copy".to_string()));
    for items in [&plain, &link, &field, &image, &words] {
        let separators: Vec<bool> = items.iter().map(|(_, _, command)| *command == SEPARATOR).collect();
        assert!(separators.first() == Some(&false) && separators.last() == Some(&false), "{items:?}");
        assert!(separators.windows(2).all(|w| w != [true, true]), "{items:?}");
    }
    // A page that has its own menu keeps it.
    assert!(right_click(tab, "own").is_empty());

    // The user's choice: a tab of the same identity, as a window they open from the page.
    let known: Vec<TabId> = live.engine.tabs().unwrap().iter().map(|t| t.id).collect();
    *lock(&pick) = Some("Open link in new tab".into());
    right_click(tab, "link");
    let second = server.url("localhost", "second.html");
    let opened = live.wait("the link's tab", || {
        live.engine.tabs().unwrap().into_iter().find(|t| !known.contains(&t.id) && t.url == second)
    });
    assert_eq!((opened.identity, opened.opener), (work, Some(tab)));
    assert!(live.info(tab).is_some_and(|t| t.url == url), "the page stays");

    // A local page's links stay in it, or are handed to the host when they are followed: none
    // opens in a new tab.
    let index = "<!doctype html><title>local</title><body style='margin:0'>\
        <a id='near' href='two.html' style='position:absolute;left:0;top:0'>near</a>\
        <a id='far' href='https://example.com/' style='position:absolute;left:0;top:60px'>far</a>";
    let files = HashMap::from([("index.html", index), ("two.html", "<!doctype html><title>two</title>")]);
    let site = LocalSite::new(Arc::new(Folder(files, Mutex::default())) as Arc<dyn LocalFiles>).unwrap();
    let index = site.url("index.html").unwrap();
    let content = TabContent::Local(site.clone(), index.clone());
    let open = OpenTab { identity: Identity::LocalPages, content, choices: choices() };
    let local = live.engine.open_tab(cleared(), open).unwrap().id;
    live.wait_loaded(local, index.as_str());
    live.engine.place(Some(RECT), Some(local), &[]).unwrap();
    watch(local);
    let near = first_click(local, "near");
    never(&near);
    assert!(names(&near).contains(&"copyLinkLocation".to_string()), "{near:?}");
    let far = right_click(local, "far");
    never(&far);
    assert!(!far.is_empty() && no_new_tab(&near) && no_new_tab(&far), "{near:?} {far:?}");
    live.stop();
}

fn shown_items(a: &ICoreWebView2ContextMenuRequestedEventArgs) -> windows::core::Result<Shown> {
    // SAFETY: reads the event's arguments on the UI thread.
    unsafe {
        let menu = a.MenuItems()?;
        let mut count = 0u32;
        menu.Count(&mut count)?;
        let mut out = Vec::new();
        for i in 0..count {
            let item = menu.GetValueAtIndex(i)?;
            let mut command = 0i32;
            let _ = item.CommandId(&mut command);
            out.push((com::text(|p| item.Name(p)), com::text(|p| item.Label(p)), command));
        }
        Ok(out)
    }
}

/// Pages are asked for the app's colours, those that are open and those that come.
#[test]
fn pages_have_the_apps_colours() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let url = server.url("localhost", "second.html");
    let dark = |tab: TabId| live.eval(tab, "matchMedia('(prefers-color-scheme: dark)').matches") == json!(true);
    // Before anything runs.
    live.engine.set_color_scheme(ColorScheme::Dark);
    let (tab, other) = (live.open(Identity::Private, &url).id, live.open(profile("dark1234"), &url).id);
    for id in [tab, other] {
        live.wait_loaded(id, &url);
        live.wait("dark", || dark(id).then_some(()));
    }
    live.engine.set_color_scheme(ColorScheme::Light);
    for id in [tab, other] {
        live.wait("light", || (!dark(id)).then_some(()));
    }
    let late = live.open(profile("late1234"), &url).id;
    live.wait_loaded(late, &url);
    assert!(!dark(late));
    live.engine.set_color_scheme(ColorScheme::Dark);
    live.wait("dark again", || (dark(late) && dark(tab)).then_some(()));
    live.stop();
}

/// The keyboard focus that comes to a page, and leaves it, is said.
#[test]
fn a_page_says_when_it_has_the_focus() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let url = server.url("localhost", "second.html");
    let tab = live.open(Identity::Private, &url).id;
    live.wait_loaded(tab, &url);
    live.engine.place(Some(RECT), Some(tab), &[]).unwrap();
    let said = |mark: usize, event: EngineEvent| lock(&live.events)[mark..].contains(&event);
    let mark = live.mark();
    live.engine.focus(tab).unwrap();
    live.wait("the focus", || said(mark, EngineEvent::Focused { tab }).then_some(()));
    let (mark, hwnd) = (live.mark(), live.ui.hwnd);
    // SAFETY: our own window, on its thread.
    live.on_ui(move || unsafe {
        let _ = SetFocus(Some(HWND(hwnd as *mut _)));
    });
    live.wait("no focus", || said(mark, EngineEvent::Blurred { tab }).then_some(()));
    live.stop();
}

/// A server a page could be opened at, in a process of its own: it is listed as long as it listens,
/// and nothing is sent to it. Whose it is (a job of a terminal's or a chat's) the desktop finds
/// out: `a_server_of_a_shell_is_its_projects` there.
#[test]
fn listeners_are_found() {
    let mut child = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "windows::live::functions::listening_child", "--ignored", "--nocapture", "--test-threads=1"])
        .env("MONOLITH_LIVE_LISTEN", "1")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap());
    let port: u16 = loop {
        let mut line = String::new();
        assert!(lines.read_line(&mut line).unwrap() > 0, "the child ended");
        if let Some(port) = line.trim().split("LISTENS ").nth(1) {
            break port.parse().unwrap();
        }
    };
    let listens = || crate::listeners().unwrap().contains(&Listener { port, pid: child.id() });
    assert!(listens());
    let facts = crate::process_facts(child.id()).unwrap().unwrap();
    assert!(facts.command_line.contains("listening_child"));
    assert_eq!(crate::process_started(child.id()), Ok(Some(facts.started)));
    let (start, mut gone) = (Instant::now(), false);
    drop(child.stdin.take());
    child.wait().unwrap();
    while !gone && start.elapsed() < Duration::from_secs(5) {
        gone = !crate::listeners().unwrap().iter().any(|l| l.port == port);
    }
    assert!(gone);
    let mut rest = String::new();
    lines.read_to_string(&mut rest).unwrap();
    assert!(rest.contains("CONNECTIONS 0"), "{rest}");
}

/// The child of `listeners_are_found`: never run on its own.
#[test]
#[ignore = "started by listeners_are_found"]
fn listening_child() {
    if std::env::var_os("MONOLITH_LIVE_LISTEN").is_none() {
        return;
    }
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    println!("LISTENS {}", listener.local_addr().unwrap().port());
    let mut end = String::new();
    let _ = std::io::stdin().read_line(&mut end);
    listener.set_nonblocking(true).unwrap();
    println!("CONNECTIONS {}", usize::from(listener.accept().is_ok()));
}
