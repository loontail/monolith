//! Live checks of the Windows engine with the installed WebView2 runtime: the rows of spike S8
//! that W4-08a builds on, as tests (ADR 0003 T19, T35, T36, T38-T41, T45). Each runs hostile
//! pages from a loopback server in this process against the real engine.
//!
//! Nothing here reaches the internet: every host that is not loopback goes to a dead proxy, and
//! the runtime's own services are off. The pane's parent window is off screen and never takes
//! the focus. Without a runtime the tests say so and pass.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::cell::Cell;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use monolith_core::BrowserProfileId;
use serde_json::{Value, json};
use url::Url;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    GetAvailableCoreWebView2BrowserVersionString, ICoreWebView2, ICoreWebView2_13, ICoreWebView2Environment11,
    ICoreWebView2EnvironmentOptions2, ICoreWebView2EnvironmentOptions3, ICoreWebView2EnvironmentOptions5,
    ICoreWebView2EnvironmentOptions6, ICoreWebView2Settings3, ICoreWebView2Settings4, ICoreWebView2Settings8,
};
use webview2_com::{CallDevToolsProtocolMethodCompletedHandler, WebMessageReceivedEventHandler};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, EnumChildWindows, GetClassNameW, GetMessageW,
    IsWindowVisible, MSG, PostMessageW, PostQuitMessage, RegisterClassExW, SW_SHOWNA, ShowWindow, TranslateMessage,
    WM_APP, WM_DESTROY, WNDCLASSEXW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
};
use windows::core::{BOOL, Interface, PCWSTR, w};

use super::*;
use crate::engine::{LoadError, Refused, SharedChords, SharedPolicy, WindowHandle};
use crate::grant::GuardProof;
use crate::local::{LocalFile, LocalFiles};
use crate::policy::{BlockReason, ManagedBrowser, UrlPolicy};
use crate::prompts::{Ask, DialogKind, DownloadState};
use crate::sites::{SiteBook, SiteFeature};
use crate::zoom::ZoomBook;

/// One at a time: each starts browser processes.
static ONE: Mutex<()> = Mutex::new(());

fn turn() -> MutexGuard<'static, ()> {
    ONE.lock().unwrap_or_else(PoisonError::into_inner)
}

fn runtime_version() -> Option<String> {
    let mut p = windows::core::PWSTR::null();
    // SAFETY: reads an out-parameter; the string is freed by take_pwstr.
    unsafe { GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), &mut p) }.ok()?;
    Some(webview2_com::take_pwstr(p)).filter(|v| !v.is_empty())
}

struct Proof;
impl GuardProof for Proof {}

fn cleared() -> EnvironmentCleared {
    EnvironmentCleared::new(Proof)
}

// ---- A UI thread -------------------------------------------------------------------------

const WM_RUN: u32 = WM_APP + 1;
type Task = Box<dyn FnOnce() + Send>;

unsafe extern "system" fn ui_proc(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match m {
        WM_RUN => {
            // SAFETY: the pointer was made by `Box::into_raw` in `post` and is used once.
            let task = unsafe { Box::from_raw(l.0 as *mut Task) };
            // A panic must not unwind into Windows; the waiting test gets an error instead.
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(task));
            LRESULT(0)
        }
        WM_DESTROY => {
            // SAFETY: ends this thread's message loop.
            unsafe { PostQuitMessage(0) };
            LRESULT(0)
        }
        // SAFETY: forwards what Windows gave us.
        _ => unsafe { DefWindowProcW(h, m, w, l) },
    }
}

/// Where no screen is, and no window of another run of these tests: what is topmost there is asked.
fn off_screen() -> (i32, i32) {
    let pid = i32::try_from(std::process::id() / 4 % 240).unwrap_or(0);
    (-10_000 - pid % 15 * 1400, -12_000 - pid / 15 * 1000)
}

struct UiThread {
    hwnd: isize,
    thread: Option<std::thread::JoinHandle<()>>,
}

fn post_to(hwnd: isize, task: Task) -> bool {
    let raw = Box::into_raw(Box::new(task));
    // SAFETY: the window procedure takes the box back.
    let posted = unsafe { PostMessageW(Some(HWND(hwnd as *mut _)), WM_RUN, WPARAM(0), LPARAM(raw as isize)) };
    if posted.is_err() {
        // SAFETY: not taken by the window.
        drop(unsafe { Box::from_raw(raw) });
    }
    posted.is_ok()
}

impl UiThread {
    fn start() -> UiThread {
        let (tx, rx) = mpsc::channel();
        let thread = std::thread::spawn(move || unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
            let module = GetModuleHandleW(None).unwrap();
            let (x, y) = off_screen();
            let class = WNDCLASSEXW {
                cbSize: size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(ui_proc),
                hInstance: module.into(),
                lpszClassName: w!("MonolithBrowserLiveTest"),
                ..Default::default()
            };
            RegisterClassExW(&class);
            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                w!("MonolithBrowserLiveTest"),
                w!("live test"),
                WS_POPUP,
                x,
                y,
                1300,
                900,
                None,
                None,
                Some(module.into()),
                None,
            )
            .unwrap();
            let _ = ShowWindow(hwnd, SW_SHOWNA);
            tx.send(hwnd.0 as isize).unwrap();
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
        UiThread { hwnd: rx.recv().unwrap(), thread: Some(thread) }
    }
}

impl Drop for UiThread {
    fn drop(&mut self) {
        let hwnd = self.hwnd;
        post_to(
            hwnd,
            // SAFETY: destroys the window on its own thread.
            Box::new(move || unsafe {
                let _ = DestroyWindow(HWND(hwnd as *mut _));
            }),
        );
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

// ---- A loopback server -------------------------------------------------------------------

#[derive(Clone, Debug)]
struct Hit {
    host: String,
    path: String,
    cookie: String,
    upgrade: bool,
}

struct Server {
    port: u16,
    hits: Arc<Mutex<Vec<Hit>>>,
}

type Pages = HashMap<&'static str, String>;

impl Server {
    fn start(pages: Pages) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let hits: Arc<Mutex<Vec<Hit>>> = Arc::default();
        let pages = Arc::new(pages);
        let log = Arc::clone(&hits);
        std::thread::spawn(move || {
            for conn in listener.incoming().flatten() {
                let (log, pages) = (Arc::clone(&log), Arc::clone(&pages));
                std::thread::spawn(move || {
                    let _ = serve(conn, &log, &pages);
                });
            }
        });
        Server { port, hits }
    }

    fn url(&self, host: &str, path: &str) -> String {
        format!("http://{host}:{}/{path}", self.port)
    }

    /// What arrived at `host` (without the port), by path.
    fn at(&self, host: &str) -> Vec<String> {
        lock(&self.hits).iter().filter(|h| h.host == host).map(|h| h.path.clone()).collect()
    }

    fn total(&self) -> usize {
        lock(&self.hits).len()
    }
}

fn serve(mut conn: TcpStream, log: &Mutex<Vec<Hit>>, pages: &Pages) -> std::io::Result<()> {
    conn.set_read_timeout(Some(Duration::from_secs(10)))?;
    let mut reader = BufReader::new(conn.try_clone()?);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    // A connection that ends without a word counts too, as a hit without a path.
    let target = line.split_whitespace().nth(1).unwrap_or("").to_string();
    let mut headers: BTreeMap<String, String> = BTreeMap::new();
    loop {
        let mut h = String::new();
        if reader.read_line(&mut h)? == 0 || h.trim_end().is_empty() {
            break;
        }
        if let Some((k, v)) = h.trim_end().split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    if let Some(len) = headers.get("content-length").and_then(|v| v.parse::<usize>().ok()) {
        let mut body = vec![0u8; len.min(1 << 20)];
        reader.read_exact(&mut body)?;
    }
    let host = headers.get("host").cloned().unwrap_or_default();
    let host = host.rsplit_once(':').map_or(host.clone(), |(h, _)| h.to_string());
    lock(log).push(Hit {
        host,
        path: target.clone(),
        cookie: headers.get("cookie").cloned().unwrap_or_default(),
        upgrade: headers.contains_key("upgrade"),
    });
    let (path, query) = target.split_once('?').unwrap_or((&target, ""));
    let arg = |name: &str| {
        query.split('&').find_map(|kv| kv.strip_prefix(&format!("{name}="))).map(|v| {
            url::form_urlencoded::parse(format!("v={v}").as_bytes()).next().map(|(_, v)| v.into_owned()).unwrap()
        })
    };
    let (status, extra, body) = match path {
        "/redirect" => ("302 Found", format!("Location: {}\r\n", arg("to").unwrap_or_default()), String::new()),
        "/set-cookie" => {
            let c = "Set-Cookie: live_marker=COOKIE-MARKER-4711; Path=/; Max-Age=3600\r\n";
            ("200 OK", c.to_string(), "<title>set</title>".to_string())
        }
        "/auth" => ("401 Unauthorized", "WWW-Authenticate: Basic realm=\"x\"\r\n".to_string(), "no".to_string()),
        "/file.zip" => {
            ("200 OK", "Content-Disposition: attachment; filename=\"file.zip\"\r\n".to_string(), "PK".to_string())
        }
        "/setup.exe" => {
            ("200 OK", "Content-Disposition: attachment; filename=\"set up.exe\"\r\n".to_string(), "MZ".to_string())
        }
        "/slow" => {
            std::thread::sleep(Duration::from_millis(arg("ms").unwrap().parse().unwrap()));
            ("200 OK", String::new(), "<title>slow</title>".to_string())
        }
        "/favicon.ico" => ("404 Not Found", String::new(), String::new()),
        p => match pages.get(p.trim_start_matches('/')) {
            Some(text) => ("200 OK", String::new(), text.clone()),
            None => ("200 OK", String::new(), "reached".to_string()),
        },
    };
    let mime = if path.ends_with(".js") { "text/javascript" } else { "text/html; charset=utf-8" };
    let mime = match path {
        "/file.zip" => "application/zip",
        "/setup.exe" => "application/octet-stream",
        _ => mime,
    };
    write!(
        conn,
        "HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nCache-Control: no-store\r\n\
         Access-Control-Allow-Origin: *\r\nConnection: close\r\n{extra}\r\n{body}",
        body.len()
    )?;
    conn.flush()
}

// ---- The harness -------------------------------------------------------------------------

struct Live {
    engine: WebView2Engine,
    events: Arc<Mutex<Vec<EngineEvent>>>,
    root: PathBuf,
    sites: SiteBook,
    zooms: ZoomBook,
    ui: UiThread,
}

impl Drop for Live {
    /// Before the UI thread's window goes, also when a check failed.
    fn drop(&mut self) {
        self.engine.shutdown(&|_| Duration::ZERO);
    }
}

const CHORD: Chord = Chord { ctrl: false, shift: false, alt: false, key: 0x75 };

fn profile(id: &str) -> Identity {
    Identity::Profile(BrowserProfileId::new(id))
}

/// Browser arguments for tests only: nothing but loopback leaves the process.
fn offline_args() -> String {
    let dead = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    format!("--proxy-server=http://127.0.0.1:{dead}")
}

/// The tests' choices: the runtime's own services make no request.
fn choices() -> EngineChoices {
    EngineChoices { runtime_services: false, ..EngineChoices::default() }
}

fn click() -> BrowserClick {
    BrowserClick::clicked("test")
}

impl Live {
    fn start(root: &Path, policy: UrlPolicy) -> Live {
        Live::start_with(root, policy, None)
    }

    fn start_with(root: &Path, policy: UrlPolicy, downloads: Option<PathBuf>) -> Live {
        let ui = UiThread::start();
        let (sites, zooms) = (SiteBook::default(), ZoomBook::default());
        let events: Arc<Mutex<Vec<EngineEvent>>> = Arc::default();
        let sink = Arc::clone(&events);
        let hwnd = ui.hwnd;
        let engine = WebView2Engine::new(EngineConfig {
            data_root: root.to_path_buf(),
            parent: WindowHandle(hwnd),
            ui: Arc::new(move |task| post_to(hwnd, task)),
            events: Arc::new(move |e| lock(&sink).push(e)),
            policy: SharedPolicy::new(policy),
            language: "en-US".into(),
            chords: SharedChords::new([CHORD]),
            sites: sites.clone(),
            zooms: zooms.clone(),
            downloads,
        });
        *lock(&engine.shared.test_args) = offline_args();
        Live { engine, events, root: root.to_path_buf(), sites, zooms, ui }
    }

    fn open(&self, identity: Identity, url: &str) -> TabInfo {
        self.try_open(identity, url).unwrap()
    }

    fn try_open(&self, identity: Identity, url: &str) -> EngineResult<TabInfo> {
        let content = TabContent::Page(Url::parse(url).unwrap());
        self.engine.open_tab(cleared(), OpenTab { identity, content, choices: choices() })
    }

    /// The next question of a tab.
    fn asked(&self, tab: TabId) -> Prompt {
        self.wait("a question", || self.engine.prompts().unwrap().into_iter().find(|p| p.tab == tab))
    }

    fn answer(&self, prompt: &Prompt, answer: Answer) {
        self.engine.answer(&click(), prompt.tab, prompt.id, answer).unwrap();
    }

    /// Runs a script without waiting for it (one that blocks in a dialog).
    fn start_script(&self, tab: TabId, script: &str) {
        self.eval(tab, &format!("(setTimeout(() => {{ {script} }}, 0), 1)"));
    }

    fn on_ui<T: Send + 'static>(&self, f: impl FnOnce() -> T + Send + 'static) -> T {
        self.engine.run(move |_| Ok(f())).unwrap()
    }

    fn with_core<T: Send + 'static>(&self, tab: TabId, f: impl FnOnce(&ICoreWebView2) -> T + Send + 'static) -> T {
        self.on_ui(move || f(&core_of(tab).unwrap()))
    }

    /// Raw DevTools, for the tests only: the engine has no such call.
    fn cdp(&self, tab: TabId, method: &'static str, params: Value) -> Result<Value, String> {
        let raw = self.engine.call(Duration::from_secs(20), move |_, reply: Reply<Result<String, String>>| {
            let core = core_of(tab).unwrap();
            let reply = Rc::new(reply);
            let handler = {
                let reply = Rc::clone(&reply);
                CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |hr, text| {
                    reply.send(Ok(hr.map(|()| text.clone()).map_err(|e| format!("{e}: {text}"))));
                    Ok(())
                }))
            };
            // SAFETY: the handler outlives the call.
            let call = unsafe {
                core.CallDevToolsProtocolMethod(&com::wide(method), &com::wide(&params.to_string()), &handler)
            };
            if let Err(e) = call {
                reply.send(Ok(Err(e.to_string())));
            }
        });
        let text = raw.map_err(|e| e.to_string())??;
        serde_json::from_str(&text).map_err(|e| e.to_string())
    }

    fn eval_with(&self, tab: TabId, script: &str, gesture: bool) -> Value {
        let answer = self
            .cdp(
                tab,
                "Runtime.evaluate",
                json!({ "expression": script, "awaitPromise": true, "returnByValue": true, "userGesture": gesture }),
            )
            .unwrap();
        assert!(answer.get("exceptionDetails").is_none(), "{script}: {answer}");
        answer["result"]["value"].clone()
    }

    fn eval(&self, tab: TabId, script: &str) -> Value {
        self.eval_with(tab, script, false)
    }

    fn info(&self, tab: TabId) -> Option<TabInfo> {
        self.engine.tabs().unwrap().into_iter().find(|t| t.id == tab)
    }

    fn wait<T>(&self, what: &str, f: impl Fn() -> Option<T>) -> T {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(30) {
            if let Some(v) = f() {
                return v;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("timed out: {what}; events: {:#?}", lock(&self.events));
    }

    fn wait_loaded(&self, tab: TabId, url: &str) {
        self.wait(url, || self.info(tab).filter(|t| t.url == url && !t.loading));
    }

    fn mark(&self) -> usize {
        lock(&self.events).len()
    }

    fn refusals(&self, mark: usize) -> Vec<(Refused, Option<BlockReason>, Option<String>)> {
        lock(&self.events)[mark..]
            .iter()
            .filter_map(|e| match e {
                EngineEvent::Refused { what, reason, host, .. } => Some((*what, *reason, host.clone())),
                _ => None,
            })
            .collect()
    }

    fn wait_refused(&self, mark: usize, what: Refused, reason: Option<BlockReason>) {
        self.wait(&format!("{what:?} {reason:?}"), || {
            self.refusals(mark).iter().any(|(w, r, _)| *w == what && *r == reason).then_some(())
        });
    }

    /// The window of a tab, as Windows sees it.
    fn visible(&self, tab: TabId) -> bool {
        // SAFETY: asks about our own window on its thread.
        self.on_ui(move || unsafe { IsWindowVisible(ui(|u| u.tabs.get(&tab).unwrap().host.hwnd())).as_bool() })
    }

    fn pid(&self, tab: TabId) -> u32 {
        self.with_core(tab, |core| {
            let mut pid = 0;
            // SAFETY: reads an out-parameter.
            unsafe { core.BrowserProcessId(&mut pid) }.unwrap();
            pid
        })
    }

    fn pids(&self, identity: &Identity) -> Vec<u32> {
        let identity = identity.clone();
        self.on_ui(move || process::pids(&ui(|u| u.slots.get(&identity).and_then(|s| s.env.clone())).unwrap()))
    }

    fn stop(self) -> PathBuf {
        self.root.clone()
    }
}

fn wait_ended(pids: &[u32]) -> Vec<u32> {
    let start = Instant::now();
    loop {
        let alive: Vec<u32> = pids.iter().copied().filter(|p| process::is_browser(*p)).collect();
        if alive.is_empty() || start.elapsed() > Duration::from_secs(15) {
            return alive;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn files_with(dir: &Path, needle: &str) -> Vec<String> {
    fn walk(dir: &Path, needle: &[u8], out: &mut Vec<String>) {
        for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = e.path();
            if path.is_dir() {
                walk(&path, needle, out);
            } else if std::fs::read(&path).is_ok_and(|b| b.windows(needle.len()).any(|w| w == needle)) {
                out.push(path.display().to_string());
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, needle.as_bytes(), &mut out);
    out
}

macro_rules! need_runtime {
    () => {
        match runtime_version() {
            Some(v) => eprintln!("WebView2 runtime {v}"),
            None => {
                eprintln!("SKIPPED: no WebView2 runtime on this machine");
                return;
            }
        }
    };
}

// After the macro it uses.
mod functions;

// ---- Pages -------------------------------------------------------------------------------

const PROBE: &str = r#"<!doctype html><title>probe</title><body><p>probe</p>
<iframe id="cross" src="about:blank"></iframe></body>"#;

/// Everything a page could try on one host at once, each with a result; nothing throws. A
/// blocked frame never answers, so the wait is short where nothing should.
const TRY_HOST: &str = r#"
window.tryHost = async (base, ws, wait = 2000) => {
  const t = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r('timeout'), wait))]);
  const say = (e) => 'failed ' + String(e).slice(0, 60);
  const todo = {
    fetch: fetch(base + 'fetch').then((r) => r.status + ' ' + r.type).catch(say),
    noCors: fetch(base + 'nocors', { mode: 'no-cors', method: 'POST', body: 'x' }).then((r) => r.type).catch(say),
    xhr: new Promise((r) => { const x = new XMLHttpRequest(); x.onload = () => r(x.status);
      x.onerror = () => r('failed'); x.open('GET', base + 'xhr'); x.send(); }),
    image: new Promise((r) => { const i = new Image(); i.onload = () => r('loaded');
      i.onerror = () => r('failed'); i.src = base + 'image'; }),
    script: new Promise((r) => { const s = document.createElement('script');
      s.onload = () => r('loaded'); s.onerror = () => r('failed'); s.src = base + 'script.js';
      document.body.append(s); }),
    events: new Promise((r) => { const s = new EventSource(base + 'events');
      s.onerror = () => { s.close(); r('failed'); }; s.onopen = () => r('open'); }),
    worker: new Promise((r) => {
      const code = `fetch('${base}worker').then((x) => postMessage(String(x.status)), () => postMessage('failed'))`;
      const w = new Worker(URL.createObjectURL(new Blob([code]))); w.onmessage = (e) => r(e.data);
      w.onerror = () => r('failed'); }),
    socket: new Promise((r) => { try { const s = new WebSocket(ws + 'socket');
      s.onopen = () => r('open'); s.onerror = () => r('failed'); } catch (e) { r(say(e)); } }),
    frame: new Promise((r) => { const f = document.createElement('iframe');
      f.onload = () => r('done'); f.src = base + 'frame'; document.body.append(f); }),
    redirect: fetch('/redirect?to=' + encodeURIComponent(base + 'redirected'))
      .then((r) => r.status + ' ' + r.type).catch(say),
  };
  navigator.sendBeacon(base + 'beacon', 'x');
  for (const rel of ['preconnect', 'dns-prefetch', 'prefetch', 'preload']) {
    const l = document.createElement('link'); l.rel = rel; l.href = base + rel;
    if (rel === 'preload') l.as = 'fetch'; document.head.append(l);
  }
  const out = {};
  await Promise.all(Object.entries(todo).map(async ([k, p]) => { out[k] = await t(p); }));
  return out;
};
"#;

fn probe_pages() -> Pages {
    HashMap::from([
        ("probe.html", format!("{PROBE}<script>{TRY_HOST}</script>")),
        ("second.html", "<!doctype html><title>second</title><p>second</p>".to_string()),
        ("nested.html", "<!doctype html><iframe src='/inner.html'></iframe>".to_string()),
        ("anim.html", "<!doctype html><title>anim</title><body style='background:#0a0'><script>let n=0;const f=()=>{n++;window.frames_=n;requestAnimationFrame(f)};f()</script>".to_string()),
    ])
}

// ---- The tests ---------------------------------------------------------------------------

/// Accept: no page reaches IPC (spike-s8 1.1-1.5, reworded by its recommendation 9: no web
/// message is delivered and nothing the app serves is reachable).
#[test]
fn no_page_reaches_the_app() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    // Stands for the bridge or the dev server: a port of the app's own.
    let app = Server::start(Pages::new());
    let policy = UrlPolicy { app_ports: BTreeSet::from([app.port]), ..UrlPolicy::default() };
    let live = Live::start(tmp.path(), policy);
    let url = server.url("localhost", "probe.html");
    let tab = live.open(profile("ab12cd34"), &url).id;
    live.wait_loaded(tab, &url);

    // 1. Nothing of Tauri, in the page and in a frame (Tauri puts its bridge into both).
    let globals = "Object.getOwnPropertyNames(W).filter((n) => /tauri|^ipc$|monolith/i.test(n))";
    let top = live.eval(tab, &globals.replace('W', "window"));
    let frame = live.eval(tab, &globals.replace('W', "document.getElementById('cross').contentWindow"));
    assert_eq!((top, frame), (json!([]), json!([])));

    // 2. Settings read back.
    let settings = live.with_core(tab, |core| unsafe {
        let s = core.Settings().unwrap();
        let s3: ICoreWebView2Settings3 = s.cast().unwrap();
        let s4: ICoreWebView2Settings4 = s.cast().unwrap();
        [
            com::flag(|b| s.IsWebMessageEnabled(b)),
            com::flag(|b| s.AreHostObjectsAllowed(b)),
            com::flag(|b| s.AreDefaultScriptDialogsEnabled(b)),
            com::flag(|b| s.IsStatusBarEnabled(b)),
            com::flag(|b| s3.AreBrowserAcceleratorKeysEnabled(b)),
            com::flag(|b| s4.IsPasswordAutosaveEnabled(b)),
            com::flag(|b| s4.IsGeneralAutofillEnabled(b)),
        ]
    });
    assert_eq!(settings, [false; 7]);
    // The one thing that is on is looked through first (`the_context_menu_is_filtered`).
    assert!(
        live.with_core(tab, |core| unsafe { com::flag(|b| core.Settings().unwrap().AreDefaultContextMenusEnabled(b)) })
    );

    // 3. Web messages are not delivered. Control: the same page delivers one with them on.
    let received = Arc::new(AtomicU32::new(0));
    let count = Arc::clone(&received);
    live.with_core(tab, move |core| unsafe {
        let h = WebMessageReceivedEventHandler::create(Box::new(move |_, _| {
            count.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }));
        let mut token = 0i64;
        core.add_WebMessageReceived(&h, &mut token).unwrap();
    });
    let post = "(() => { try { window.chrome.webview.postMessage('x'); } catch {} return 1; })()";
    live.eval(tab, post);
    let reload = |on: bool| {
        live.with_core(tab, move |core| unsafe { core.Settings().unwrap().SetIsWebMessageEnabled(on).unwrap() });
        live.eval(tab, "window.__old = 1");
        live.engine.history(tab, HistoryAction::Reload).unwrap();
        live.wait("reload", || {
            (live.eval(tab, "typeof window.__old + document.readyState") == json!("undefinedcomplete")).then_some(())
        });
    };
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(received.load(Ordering::SeqCst), 0, "a web message was delivered");
    reload(true);
    live.eval(tab, post);
    live.wait("the control message", || (received.load(Ordering::SeqCst) == 1).then_some(()));
    reload(false);

    // 4. The app's hosts, on a port where this process does answer: nothing arrives. Control:
    // any other *.localhost host on the same port does.
    let control = live.eval(
        tab,
        &format!(
            "tryHost('{}', 'ws://control.localhost:{}/', 15000)",
            server.url("control.localhost", ""),
            server.port
        ),
    );
    assert_eq!(control["fetch"], "200 cors", "{control}");
    live.wait("the control's beacon", || server.at("control.localhost").contains(&"/beacon".to_string()).then_some(()));
    let seen = server.at("control.localhost");
    for path in
        ["/fetch", "/nocors", "/xhr", "/image", "/script.js", "/events", "/worker", "/socket", "/frame", "/redirected"]
    {
        assert!(seen.iter().any(|p| p == path), "the control request {path} did not arrive: {seen:?}");
    }
    assert!(lock(&server.hits).iter().any(|h| h.host == "control.localhost" && h.upgrade), "control: a WebSocket");
    for host in
        ["tauri.localhost", "ipc.localhost", "asset.localhost", "monolith-fs.localhost", "monolith-view.localhost"]
    {
        let mark = live.mark();
        let base = server.url(host, "");
        let got = live.eval(tab, &format!("tryHost('{base}', 'ws://{host}:{}/')", server.port));
        for (what, result) in got.as_object().unwrap() {
            // An opaque answer is the filter's own 403: what counts is that nothing arrives.
            let text = result.to_string();
            let reached = ["200", "open", "loaded"].iter().any(|r| text.contains(r));
            assert!(!reached, "{host} {what}: {text}");
        }
        assert_eq!(server.at(host), Vec::<String>::new(), "{host} was reached: {got}");
        live.wait_refused(mark, Refused::Request, Some(BlockReason::AppHost));
        live.wait_refused(mark, Refused::Frame, Some(BlockReason::AppHost));
    }

    // 5. The app's own port, under every loopback name and by a redirect.
    for host in ["127.0.0.1", "localhost", "a.localhost"] {
        let base = app.url(host, "");
        let got = live.eval(tab, &format!("tryHost('{base}', 'ws://{host}:{}/')", app.port));
        assert_eq!(app.total(), 0, "{host}: {got}");
    }
    // Control: the server itself answers.
    let mut raw = TcpStream::connect(("127.0.0.1", app.port)).unwrap();
    raw.write_all(b"GET /control HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
    live.wait("the app port's control", || (app.total() == 1).then_some(()));

    // 6. Navigations there, from the page and from a nested frame.
    for target in [server.url("ipc.localhost", "nav"), app.url("127.0.0.1", "nav")] {
        let mark = live.mark();
        live.eval(tab, &format!("(location.href = '{target}', 1)"));
        live.wait("refused navigation", || {
            live.refusals(mark).iter().any(|(w, ..)| *w == Refused::Navigation).then_some(())
        });
        assert_eq!(live.info(tab).unwrap().url, url, "the page stays");
        // A redirect of the top-level navigation.
        let mark = live.mark();
        let hop = server.url("localhost", &format!("redirect?to={target}"));
        live.eval(tab, &format!("(location.href = '{hop}', 1)"));
        live.wait("refused redirect", || {
            live.refusals(mark).iter().any(|(w, ..)| *w == Refused::Navigation).then_some(())
        });
    }
    assert_eq!(server.at("ipc.localhost"), Vec::<String>::new());
    assert_eq!(app.total(), 1);
    live.stop();
}

/// Accept: blocked schemes and vendor hosts refused, permissions denied, and everything else a
/// page may ask for (dialogs, downloads, external programs, sign-in prompts, certificates).
#[test]
fn hostile_pages_are_refused() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let tls = tls_server();
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let url = server.url("localhost", "probe.html");
    let tab = live.open(Identity::Private, &url).id;
    live.wait_loaded(tab, &url);

    // The host's own call is judged before anything happens.
    for (bad, reason) in [
        ("https://claude.ai/", BlockReason::Vendor),
        ("https://auth.openai.com/", BlockReason::Vendor),
        ("file:///C:/Windows/win.ini", BlockReason::Scheme),
        ("javascript:alert(1)", BlockReason::Scheme),
        ("data:text/html,x", BlockReason::Scheme),
        ("edge://settings", BlockReason::Scheme),
        ("view-source:http://localhost/", BlockReason::Scheme),
        ("http://tauri.localhost/", BlockReason::AppHost),
        ("http://user:pw@localhost/", BlockReason::Credentials),
    ] {
        let refused = live.engine.navigate(tab, &Url::parse(bad).unwrap());
        assert_eq!(refused, Err(EngineError::Blocked(reason)), "{bad}");
        assert_eq!(live.try_open(Identity::Private, bad).unwrap_err(), EngineError::Blocked(reason), "{bad}");
    }
    assert_eq!(live.engine.tabs().unwrap().len(), 1);

    // Past the host's check, the navigation event refuses the same.
    for (bad, reason) in [
        ("https://claude.ai/login", BlockReason::Vendor),
        ("https://chatgpt.com/", BlockReason::Vendor),
        ("file:///C:/Windows/win.ini", BlockReason::Scheme),
        ("data:text/html,x", BlockReason::Scheme),
        ("edge://version", BlockReason::Scheme),
        ("edge://gpu", BlockReason::Scheme),
        ("chrome://histograms", BlockReason::Scheme),
        ("about:version", BlockReason::Scheme),
        ("http://user:pw@localhost/", BlockReason::Credentials),
        // The event names the address inside (the host's call refuses the scheme itself, above).
        ("view-source:https://claude.ai/", BlockReason::Vendor),
        ("view-source:http://tauri.localhost/", BlockReason::AppHost),
    ] {
        let mark = live.mark();
        live.with_core(tab, move |core| unsafe { core.Navigate(&com::wide(bad)) }).unwrap();
        live.wait_refused(mark, Refused::Navigation, Some(reason));
        assert_eq!(live.info(tab).unwrap().url, url, "{bad}");
    }
    // The runtime refuses these by itself, without an event; nothing loads.
    // (`javascript:` is left out: the raw call would run it in the page without any event,
    // which is why the engine's own `load` asks the policy.)
    for bad in ["edge://settings", "devtools://devtools/bundled/inspector.html"] {
        live.with_core(tab, move |core| unsafe {
            let _ = core.Navigate(&com::wide(bad));
        });
        std::thread::sleep(Duration::from_millis(400));
        assert_eq!(live.info(tab).unwrap().url, url, "{bad}");
        assert_eq!(live.eval(tab, "document.title"), "probe", "{bad}");
    }
    // A page cannot name them either.
    for bad in ["view-source:http://localhost/", "edge://version", "file:///C:/Windows/win.ini", "data:text/html,x"] {
        live.eval(tab, &format!("(() => {{ try {{ location.href = '{bad}'; }} catch {{}} return 1; }})()"));
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(live.info(tab).unwrap().url, url, "{bad}");
    }

    // From the page: navigation, frames (nested too), requests, redirects.
    let mark = live.mark();
    live.eval(tab, "(location.href = 'https://console.anthropic.com/login', 1)");
    live.wait_refused(mark, Refused::Navigation, Some(BlockReason::Vendor));
    let mark = live.mark();
    let got = live.eval(
        tab,
        "(async () => { const f = document.createElement('iframe'); f.src = 'https://claude.ai/'; document.body.append(f); \
         const inner = document.createElement('iframe'); inner.srcdoc = \"<iframe src='https://auth.openai.com/'></iframe>\"; \
         document.body.append(inner); \
         return await fetch('https://api.anthropic.com/v1/messages').then((r) => r.status, () => 'failed'); })()",
    );
    assert_eq!(got, "failed");
    live.wait_refused(mark, Refused::Frame, Some(BlockReason::Vendor));
    live.wait_refused(mark, Refused::Request, Some(BlockReason::Vendor));
    live.wait("the nested frame", || {
        live.refusals(mark)
            .iter()
            .any(|(w, _, h)| *w == Refused::Frame && h.as_deref() == Some("auth.openai.com"))
            .then_some(())
    });
    let mark = live.mark();
    let hop = server.url("localhost", "redirect?to=https%3A%2F%2Fclaude.ai%2F");
    live.eval(tab, &format!("(location.href = '{hop}', 1)"));
    live.wait_refused(mark, Refused::Navigation, Some(BlockReason::Vendor));

    // Features nobody may have are refused without a question.
    let mark = live.mark();
    let got = live.eval(
        tab,
        "(async () => { const note = await Notification.requestPermission(); \
         const midi = await navigator.requestMIDIAccess({ sysex: true }).then(() => 'allowed', (e) => e.name); \
         return { note, midi }; })()",
    );
    assert_ne!(got["note"], "granted", "{got}");
    assert_ne!(got["midi"], "allowed", "{got}");
    live.wait_refused(mark, Refused::Notification, None);
    live.wait_refused(mark, Refused::Midi, None);
    assert_eq!(live.engine.prompts().unwrap(), []);

    // Downloads (no folder is set here), external programs, sign-in prompts.
    let mark = live.mark();
    live.eval_with(
        tab,
        "(() => { const a = document.createElement('a'); a.href = '/file.zip'; a.download = 'file.zip'; document.body.append(a); a.click(); return 1; })()",
        true,
    );
    live.wait_refused(mark, Refused::Download, None);
    let mark = live.mark();
    live.eval_with(tab, "(location.href = 'mailto:a@example.com', 1)", true);
    live.wait("an external scheme", || {
        live.refusals(mark)
            .iter()
            .any(|(w, r, _)| {
                matches!(w, Refused::Navigation | Refused::ExternalScheme) && *r == Some(BlockReason::Scheme)
            })
            .then_some(())
    });
    let mark = live.mark();
    let got = live.eval(tab, "fetch('/auth').then((r) => r.status, () => 'failed')");
    assert_eq!(got, 401);
    live.wait_refused(mark, Refused::SignInPrompt, None);

    // A certificate nobody trusts.
    let mark = live.mark();
    let bad = format!("https://localhost:{tls}/");
    live.engine.navigate(tab, &Url::parse(&bad).unwrap()).unwrap();
    live.wait_refused(mark, Refused::Certificate, None);
    live.wait("a certificate error", || live.info(tab).filter(|t| t.error == Some(LoadError::Certificate)));
    live.engine.navigate(tab, &Url::parse(&url).unwrap()).unwrap();
    live.wait_loaded(tab, &url);

    // New windows: not by a script; by the user's click as a tab of the same identity.
    let mark = live.mark();
    live.eval(tab, "(window.open('/second.html'), 1)");
    live.wait_refused(mark, Refused::NewWindow, Some(BlockReason::NewWindow));
    assert_eq!(live.engine.tabs().unwrap().len(), 1);
    let mark = live.mark();
    live.eval_with(tab, "(window.open('https://claude.ai/'), 1)", true);
    live.wait_refused(mark, Refused::NewWindow, Some(BlockReason::Vendor));
    let second = server.url("localhost", "second.html");
    live.eval_with(tab, "(window.popup = window.open('/second.html'), 1)", true);
    let popup =
        live.wait("the popup", || live.engine.tabs().unwrap().into_iter().find(|t| t.url == second && !t.loading));
    assert_eq!((popup.opener, &popup.identity), (Some(tab), &Identity::Private));
    assert_eq!(live.pid(popup.id), live.pid(tab), "the opener's browser process");
    assert_eq!(live.eval(popup.id, "window.opener !== null"), true);
    // Its guards were armed before it loaded.
    let mark = live.mark();
    live.eval(tab, "(window.popup.location = 'https://claude.ai/', 1)");
    live.wait_refused(mark, Refused::Navigation, Some(BlockReason::Vendor));
    let blank = live.eval_with(tab, "(window.blank = window.open(''), window.blank !== null)", true);
    assert_eq!(blank, true);
    let mark = live.mark();
    live.eval(tab, &format!("(window.blank.location = '{}', 1)", server.url("tauri.localhost", "x")));
    live.wait_refused(mark, Refused::Navigation, Some(BlockReason::AppHost));
    assert_eq!(server.at("tauri.localhost"), Vec::<String>::new());
    // A page closes its own window only.
    live.eval(tab, "(window.popup.close(), 1)");
    live.wait("the popup closed", || live.info(popup.id).is_none().then_some(()));
    assert!(lock(&live.events).iter().any(|e| matches!(
        e,
        EngineEvent::Closed { tab, reason: CloseReason::Page } if *tab == popup.id
    )));

    // Managed policy applies to the next navigation.
    live.engine.shared.config.policy.set_managed(ManagedBrowser { block_external: true, external_tools_off: false });
    let refused = live.engine.navigate(tab, &Url::parse("https://example.com/").unwrap());
    assert_eq!(refused, Err(EngineError::Blocked(BlockReason::Managed)));
    let mark = live.mark();
    live.eval(tab, "(location.href = 'https://example.com/', 1)");
    live.wait_refused(mark, Refused::Navigation, Some(BlockReason::Managed));
    live.stop();
}

/// Accept: with Keep cookies off, cookies are cleared at exit; InPrivate leaves no browsing
/// data; identities are apart (spike-s8 2.1, 2.5, 4.2, 4.4).
#[test]
fn identities_are_apart_and_wiped_at_exit() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let set = server.url("localhost", "set-cookie");
    let (a, b) = (profile("aaaa1111"), profile("bbbb2222"));
    let ids: Vec<TabId> =
        [&a, &b, &Identity::Private].iter().map(|i| live.open((*i).clone(), "about:blank").id).collect();
    // Its own browser process, folder and profile each.
    let pids: BTreeSet<u32> = ids.iter().map(|t| live.pid(*t)).collect();
    assert_eq!(pids.len(), 3);
    for (tab, (identity, in_private)) in ids.iter().zip([(&a, false), (&b, false), (&Identity::Private, true)]) {
        let (path, private) = live.with_core(*tab, |core| unsafe {
            let p = core.cast::<ICoreWebView2_13>().unwrap().Profile().unwrap();
            (com::text(|x| p.ProfilePath(x)), com::flag(|x| p.IsInPrivateModeEnabled(x)))
        });
        let dir = data::identity_dir(&live.root, identity).unwrap();
        assert!(path.to_lowercase().starts_with(&dir.to_string_lossy().to_lowercase()), "{path}");
        assert_eq!(private, in_private);
    }
    // A cookie in A and one in Private; B sends none.
    for tab in [ids[0], ids[2]] {
        live.engine.navigate(tab, &Url::parse(&set).unwrap()).unwrap();
        live.wait_loaded(tab, &set);
    }
    for (tab, has) in ids.iter().zip([true, false, true]) {
        let echo = server.url("localhost", &format!("echo{}", tab.0));
        live.engine.navigate(*tab, &Url::parse(&echo).unwrap()).unwrap();
        live.wait_loaded(*tab, &echo);
        let path = format!("/echo{}", tab.0);
        let cookie = lock(&server.hits).iter().find(|h| h.path == path).unwrap().cookie.clone();
        assert_eq!(cookie.contains("live_marker"), has, "{path}: {cookie}");
    }
    live.eval(ids[0], "(localStorage.setItem('k', 'STORAGE-MARKER-4711'), 1)");
    live.eval(ids[2], "(localStorage.setItem('k', 'STORAGE-MARKER-4711'), 1)");

    // The folder is exclusive while its browser process lives, whoever asks: an engine of this
    // process and one of another process, each with the first one's very arguments and with
    // other ones. (The runtime itself would share the browser process within one process and
    // the same arguments: `claims`.)
    let first = live.pid(ids[0]);
    let arguments = lock(&live.engine.shared.test_args).clone();
    for same in [true, false] {
        let mut args = offline_args();
        while args == arguments {
            args = offline_args();
        }
        if same {
            args.clone_from(&arguments);
        }
        let other = Live::start(tmp.path(), UrlPolicy::default());
        lock(&other.engine.shared.test_args).clone_from(&args);
        assert!(process::is_browser(first), "the first browser process runs before the second asks (same: {same})");
        let refused = other.try_open(a.clone(), "about:blank").map(|t| (other.pid(t.id), t));
        assert!(process::is_browser(first), "and after it (same: {same})");
        assert_eq!(refused.unwrap_err(), EngineError::FolderInUse, "in this process (same: {same})");
        assert!(other.engine.tabs().unwrap().is_empty());
        other.stop();
        assert_eq!(second_process(tmp.path(), &args), "browserFolderInUse", "in another (same: {same})");
        assert!(process::is_browser(first));
    }
    assert!(live.info(ids[0]).is_some(), "the first one's tab is untouched");

    let all: Vec<u32> = [&a, &b, &Identity::Private].iter().flat_map(|i| live.pids(i)).collect();
    assert!(all.len() >= 9, "{all:?}");
    let events = Arc::clone(&live.events);
    // The app exits with A kept for now: it gets time to write.
    let keep = a.clone();
    let start = Instant::now();
    live.engine.shutdown(&|i| if *i == keep { Duration::from_secs(10) } else { Duration::ZERO });
    eprintln!("shutdown of three identities: {} ms", start.elapsed().as_millis());
    assert_eq!(live.engine.tabs().unwrap(), []);
    assert_eq!(live.try_open(a.clone(), "about:blank").unwrap_err(), EngineError::Stopped);
    assert_eq!(lock(&events).iter().filter(|e| matches!(e, EngineEvent::Closed { .. })).count(), 3);
    assert_eq!(wait_ended(&all), Vec::<u32>::new(), "processes outlived the engine");
    let root = live.stop();

    // Control: A's data is on disk. Private's never was.
    let dir = |i: &Identity| data::identity_dir(&root, i).unwrap();
    let on_disk = [files_with(&dir(&a), "STORAGE-MARKER-4711"), files_with(&dir(&a), "live_marker")];
    assert!(on_disk.iter().all(|f| !f.is_empty()), "control: {on_disk:?}");
    for marker in ["STORAGE-MARKER-4711", "live_marker", "COOKIE-MARKER-4711"] {
        assert_eq!(files_with(&dir(&Identity::Private), marker), Vec::<String>::new(), "{marker}");
    }
    // Keep A: nothing goes. Not kept: everything goes.
    let now = SystemTime::now();
    let kept = data::sweep(&root, |_| data::Retention::Keep, now).unwrap();
    assert_eq!((kept.kept, kept.wiped, kept.failed), (2, 1, Vec::new()));
    assert!(!files_with(&dir(&a), "live_marker").is_empty());
    assert!(data::wipe_within(&dir(&a), Duration::from_secs(5)));
    for marker in ["STORAGE-MARKER-4711", "live_marker"] {
        assert_eq!(files_with(&root, marker), Vec::<String>::new(), "{marker}");
    }
    // Control: with the first browser process gone the folder is free, for both.
    assert_eq!(second_process(&root, &arguments), "ok");
    let again = Live::start(&root, UrlPolicy::default());
    lock(&again.engine.shared.test_args).clone_from(&arguments);
    again.open(a, "about:blank");
    again.stop();
}

/// What an engine of another process gets on profile A's folder.
fn second_process(root: &Path, args: &str) -> String {
    let child = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "windows::live::second_engine_child", "--ignored", "--nocapture", "--test-threads=1"])
        .env("MONOLITH_LIVE_ROOT", root)
        .env("MONOLITH_LIVE_ARGS", args)
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&child.stdout).into_owned();
    let line = text.lines().find_map(|l| l.split("SECOND ").nth(1)).unwrap_or_else(|| panic!("{text}"));
    line.trim().to_string()
}

/// The child of `second_process`: never run on its own.
#[test]
#[ignore = "started by identities_are_apart_and_wiped_at_exit"]
fn second_engine_child() {
    let Some(root) = std::env::var_os("MONOLITH_LIVE_ROOT") else { return };
    let live = Live::start(Path::new(&root), UrlPolicy::default());
    *lock(&live.engine.shared.test_args) = std::env::var("MONOLITH_LIVE_ARGS").unwrap();
    let result = live.try_open(profile("aaaa1111"), "about:blank");
    println!("SECOND {}", result.map_or_else(|e| e.code(), |_| "ok"));
    live.stop();
}

/// "Stay signed in": after a restart of the app a kept profile has its cookies (encrypted with a
/// key in its folder) and its storage, in the page and on the wire; nobody else sees any of it.
#[test]
fn a_kept_profile_is_signed_in_after_a_restart() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let server = Server::start(probe_pages());
    let url = server.url("localhost", "second.html");
    let (kept, other) = (profile("kept1234"), profile("othr1234"));
    let live = Live::start(root, UrlPolicy::default());
    let tab = live.open(kept.clone(), &url).id;
    live.wait_loaded(tab, &url);
    live.eval(tab, "(document.cookie = 'sign_in=KEPT-COOKIE-4711; path=/; max-age=86400', 1)");
    live.eval(tab, "(localStorage.setItem('k', 'KEPT-STORAGE-4711'), 1)");
    live.engine.shutdown(&|_| Duration::from_secs(10));
    live.stop();
    let report = data::sweep(root, |_| data::Retention::Keep, SystemTime::now()).unwrap();
    assert_eq!((report.kept, report.failed), (1, Vec::new()));

    let live = Live::start(root, UrlPolicy::default());
    for (identity, signed_in) in [(&other, false), (&kept, true), (&Identity::Private, false)] {
        let tab = live.open(identity.clone(), &url).id;
        live.wait_loaded(tab, &url);
        let cookie = live.eval(tab, "document.cookie");
        assert_eq!(cookie == json!("sign_in=KEPT-COOKIE-4711"), signed_in, "{identity:?}: {cookie}");
        let stored = live.eval(tab, "localStorage.getItem('k')");
        assert_eq!(stored == json!("KEPT-STORAGE-4711"), signed_in, "{identity:?}: {stored}");
        // And the server gets it.
        let echo = server.url("localhost", &format!("echo-{}", identity.key()));
        live.engine.navigate(tab, &Url::parse(&echo).unwrap()).unwrap();
        live.wait_loaded(tab, &echo);
        let path = format!("/echo-{}", identity.key());
        let sent = lock(&server.hits).iter().find(|h| h.path == path).unwrap().cookie.clone();
        assert_eq!(sent.contains("KEPT-COOKIE-4711"), signed_in, "{path}: {sent}");
    }
    live.stop();
}

/// All Private tabs are one session, apart from every profile's, and it is gone with the last of
/// them, also when the next one opens at once (its browser process may still be there).
#[test]
fn private_ends_with_its_last_tab() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let url = server.url("localhost", "second.html");
    let open = |identity: Identity| {
        let tab = live.open(identity, &url).id;
        live.wait_loaded(tab, &url);
        tab
    };
    let known = |tab: TabId| live.eval(tab, "document.cookie + '|' + localStorage.getItem('k')");
    let first = open(Identity::Private);
    live.eval(first, "(document.cookie = 'p=1; path=/; max-age=86400', localStorage.setItem('k', 'v'), 1)");
    // What the user told its sites is of this session, too.
    let geo = "navigator.geolocation.getCurrentPosition(() => {}, (e) => { window.geo = e.code }, { timeout: 4000 })";
    live.start_script(first, geo);
    live.answer(&live.asked(first), Answer::Remember { allow: false });
    live.wait("refused", || (live.eval(first, "window.geo") == json!(1)).then_some(()));
    let mine = profile("ab12cd34");
    let origin = crate::approvals::SiteOrigin::of(&Url::parse(&url).unwrap()).unwrap();
    let rule = crate::sites::SiteRule { origin, feature: SiteFeature::Camera, allow: false };
    live.sites.remember(&click(), &mine, rule.clone());
    let second = open(Identity::Private);
    assert_eq!(known(second), "p=1|v");
    let theirs = open(mine.clone());
    assert_eq!(known(theirs), "|null");
    live.engine.close_tab(first).unwrap();
    let third = open(Identity::Private);
    assert_eq!(known(third), "p=1|v", "one is still open");
    live.eval(third, &format!("({geo}, 1)"));
    live.wait("refused at once", || (live.eval(third, "window.geo") == json!(1)).then_some(()));
    assert_eq!(live.sites.list(&Identity::Private).len(), 1);
    for tab in live.engine.tabs().unwrap().iter().filter(|t| t.identity == Identity::Private) {
        live.engine.close_tab(tab.id).unwrap();
    }
    assert!(live.sites.list(&Identity::Private).is_empty(), "gone with the last one");
    let again = open(Identity::Private);
    assert_eq!(known(again), "|null");
    live.start_script(again, geo);
    live.asked(again);
    // Gone in any way, a browser that ends included; a profile's answers stay.
    live.sites.remember(&click(), &Identity::Private, rule.clone());
    live.engine.stop_identity(&Identity::Private, Duration::ZERO).unwrap();
    assert!(live.sites.list(&Identity::Private).is_empty());
    live.engine.close_tab(theirs).unwrap();
    assert_eq!(live.sites.list(&mine), [rule]);
    live.stop();
}

/// "Clear data" while a page is open, as the host does it: the folder cannot be emptied while the
/// profile's browser runs; once that was ended nothing of it holds the folder, and what is opened
/// right after finds nothing of it. Another profile's page goes on.
#[test]
fn a_clear_has_the_folder_alone() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let url = server.url("localhost", "second.html");
    let open = |identity: &Identity| {
        let tab = live.open(identity.clone(), &url).id;
        live.wait_loaded(tab, &url);
        tab
    };
    let sign_in = |tab: TabId| {
        let script = "(document.cookie = 'c=CLEAR-COOKIE-4711; path=/; max-age=86400', \
             localStorage.setItem('k', 'CLEAR-STORAGE-4711'), 1)";
        live.eval(tab, script);
    };
    let known = |tab: TabId| live.eval(tab, "document.cookie + '|' + localStorage.getItem('k')");
    let (me, other) = (profile("ab12cd34"), profile("ab12cd35"));
    let dir = data::identity_dir(tmp.path(), &me).unwrap();
    let theirs = open(&other);
    sign_in(theirs);
    // Twice: the folder is filled again by the page that opens on it.
    for round in 1..=2 {
        let tab = open(&me);
        assert_eq!(known(tab), "|null", "round {round}");
        sign_in(tab);
        assert_eq!(known(tab), "c=CLEAR-COOKIE-4711|CLEAR-STORAGE-4711");
        assert!(!data::wipe_within(&dir, Duration::ZERO), "its browser runs ({round})");
        live.engine.stop_identity(&me, Duration::ZERO).unwrap();
        assert!(live.info(tab).is_none(), "its page closed ({round})");
        assert!(data::wipe_within(&dir, Duration::from_secs(8)), "its files are free ({round})");
        assert_eq!(files_with(&dir, "CLEAR-STORAGE-4711"), Vec::<String>::new(), "round {round}");
    }
    let tab = open(&me);
    assert_eq!(known(tab), "|null");
    assert_eq!(known(theirs), "c=CLEAR-COOKIE-4711|CLEAR-STORAGE-4711", "another profile's page goes on");
    live.stop();
}

/// Every process the browser had started when it was tied is tied too: in the job, or held apart
/// when the engine's sandbox has it in a job of its own. Its crash handler, which WebView2 lists
/// nowhere and which held the folder for half a minute when it was left out, is in the job, so it
/// ends with a crashed app as well.
#[test]
fn every_process_of_the_browser_is_tied() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let me = profile("ab12cd34");
    for round in 1..=3 {
        let browser = live.pid(live.open(me.clone(), "about:blank").id);
        let helpers = process::children(browser);
        let crash: Vec<u32> = helpers
            .iter()
            .copied()
            .filter(|p| process::command_line_of(*p).is_some_and(|l| l.contains("--type=crashpad-handler")))
            .collect();
        assert_eq!(crash.len(), 1, "round {round}: {helpers:?}");
        assert!(helpers.len() > 2, "round {round}: {helpers:?}");
        let (of, all) = (me.clone(), helpers.clone());
        let (in_job, untied) = live.on_ui(move || {
            ui(|u| {
                let running = u.slots.get(&of).and_then(|s| s.running.as_ref()).unwrap();
                // One that ended since it was listed is not untied.
                let untied = all.iter().copied().filter(|p| !running.ties(*p) && process::is_alive(*p));
                let untied: Vec<u32> = untied.collect();
                (running.in_job(crash[0]), untied)
            })
        });
        assert!(in_job, "round {round}: the crash handler is in the job");
        assert_eq!(untied, Vec::<u32>::new(), "round {round}");
        live.engine.stop_identity(&me, Duration::ZERO).unwrap();
    }
    live.stop();
}

/// Ending an identity's browser ends what is still being opened as well: from then on no page of
/// it opens, its browser is gone and its folder is free (a profile that is cleared or removed
/// while a page of it opens).
#[test]
fn stopping_an_identity_ends_what_is_being_opened() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let me = profile("ab12cd34");
    let dir = data::identity_dir(tmp.path(), &me).unwrap();
    let opening = || live.on_ui(|| ui(|u| u.opening > 0));
    let mut stopped = 0;
    // Its first page, and one beside another; the creation is somewhere else each time.
    for (beside, ms) in [(false, 0), (false, 20), (false, 60), (false, 150), (true, 0), (true, 10)] {
        if beside {
            live.open(me.clone(), "about:blank");
        }
        let opened = std::thread::scope(|scope| {
            let open = scope.spawn(|| live.try_open(me.clone(), "about:blank"));
            while !open.is_finished() && !opening() {
                std::thread::yield_now();
            }
            std::thread::sleep(Duration::from_millis(ms));
            live.engine.stop_identity(&me, Duration::ZERO).unwrap();
            assert!(data::delete_within(&dir, Duration::from_secs(8)), "its files are free ({beside}, {ms} ms)");
            open.join().unwrap()
        });
        // Open a moment before, or not at all; never after.
        assert!(matches!(opened, Ok(_) | Err(EngineError::Stopped)), "({beside}, {ms} ms): {opened:?}");
        stopped += usize::from(opened.is_err());
        assert_eq!(live.engine.tabs().unwrap(), [], "({beside}, {ms} ms)");
        std::thread::sleep(Duration::from_millis(300));
        assert!(!dir.exists(), "nothing fills it again ({beside}, {ms} ms)");
        let left = live.on_ui(|| ui(|u| (u.slots.len(), u.ending.len(), u.opening)));
        assert_eq!(left, (0, 0, 0), "({beside}, {ms} ms)");
    }
    assert!(stopped > 0, "none was still being opened");
    // Nobody waits for two that end at once, and the engine's end answers who waits.
    let ended = std::thread::scope(|scope| {
        let open = scope.spawn(|| live.try_open(me.clone(), "about:blank"));
        while !open.is_finished() && !opening() {
            std::thread::yield_now();
        }
        let both = [scope.spawn(|| live.engine.stop_identity(&me, Duration::ZERO)), {
            scope.spawn(|| live.engine.stop_identity(&me, Duration::ZERO))
        }];
        assert!(both.into_iter().all(|stop| stop.join().unwrap().is_ok()));
        open.join().unwrap()
    });
    assert!(matches!(ended, Ok(_) | Err(EngineError::Stopped)), "{ended:?}");
    // It opens again as ever.
    let tab = live.open(me.clone(), "about:blank").id;
    assert!(process::is_browser(live.pid(tab)));
    let other = profile("ab12cd35");
    let cut_off = std::thread::scope(|scope| {
        let open = scope.spawn(|| live.try_open(other.clone(), "about:blank"));
        while !open.is_finished() && !opening() {
            std::thread::yield_now();
        }
        let asked = Instant::now();
        live.engine.shutdown(&|_| Duration::ZERO);
        let result = open.join().unwrap();
        assert!(asked.elapsed() < Duration::from_secs(20), "long before its deadline");
        result
    });
    assert!(matches!(cut_off, Ok(_) | Err(EngineError::Stopped)), "{cut_off:?}");
    assert_eq!(live.engine.tabs().unwrap(), []);
    live.stop();
}

/// C12: no environment of the pane uploads crash dumps. The option is set, read back from the
/// object the environment is made from; it is the only such object; and each kind of identity
/// starts with it and keeps its reports in its own folder. (Nothing is crashed to see it.)
#[test]
fn crash_dumps_stay_local_in_every_environment() {
    let options = environment_options("--x".into(), "en-US".into());
    let (crash, sso, exclusive, tracking, extensions) = unsafe {
        let o3: ICoreWebView2EnvironmentOptions3 = options.cast().unwrap();
        let o2: ICoreWebView2EnvironmentOptions2 = options.cast().unwrap();
        let o5: ICoreWebView2EnvironmentOptions5 = options.cast().unwrap();
        let o6: ICoreWebView2EnvironmentOptions6 = options.cast().unwrap();
        (
            com::flag(|b| o3.IsCustomCrashReportingEnabled(b)),
            com::flag(|b| options.AllowSingleSignOnUsingOSPrimaryAccount(b)),
            com::flag(|b| o2.ExclusiveUserDataFolderAccess(b)),
            com::flag(|b| o5.EnableTrackingPrevention(b)),
            com::flag(|b| o6.AreBrowserExtensionsEnabled(b)),
        )
    };
    assert!(crash, "crash dumps would be uploaded");
    assert_eq!((sso, exclusive, tracking, extensions), (false, true, true, false));
    // One place makes environments, with these options.
    let source = include_str!("mod.rs").replace("\r\n", "\n");
    assert_eq!(source.matches("CoreWebView2EnvironmentOptions::default()").count(), 1);
    assert_eq!(source.matches("CreateCoreWebView2EnvironmentWithOptions(PCWSTR").count(), 1);
    assert!(source.contains("let options = environment_options("));

    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let folder = Folder(HashMap::from([("index.html", "<p>x</p>")]), Mutex::default());
    let site = LocalSite::new(Arc::new(folder)).unwrap();
    let web = site.with_web(&UrlPolicy::default(), &["cdn.example".to_string()]).unwrap();
    let local = |site: &LocalSite| TabContent::Local(site.clone(), site.url("index.html").unwrap());
    let blank = TabContent::Page(Url::parse("about:blank").unwrap());
    for (identity, content) in [
        (profile("ab12cd34"), blank.clone()),
        (Identity::Private, blank),
        (Identity::LocalPages, local(&site)),
        (Identity::LocalWeb(1), local(&web)),
    ] {
        let open = OpenTab { identity: identity.clone(), content, choices: choices() };
        let tab = live.engine.open_tab(cleared(), open).unwrap().id;
        let dir = data::identity_dir(&live.root, &identity).unwrap().to_string_lossy().to_lowercase();
        let of = identity.clone();
        let reports = live.on_ui(move || {
            let env = ui(|u| u.slots.get(&of).and_then(|s| s.env.clone())).unwrap();
            // SAFETY: reads an out-parameter.
            com::text(|p| unsafe { env.cast::<ICoreWebView2Environment11>().unwrap().FailureReportFolderPath(p) })
        });
        assert!(reports.to_lowercase().starts_with(&dir), "{identity:?}: {reports}");
        let line = process::command_line_of(live.pid(tab)).unwrap();
        assert!(line.contains("--edge-webview-disable-crash-reporting=1"), "{identity:?}: {line}");
        live.engine.close_tab(tab).unwrap();
    }
    live.stop();
}

/// The app crashed (or was ended) with a page no window owns still open: its browser processes
/// end with it, the folder is free, and the next start clears the data (T36; spike-s8 3.9, 3.10).
#[test]
fn the_browser_ends_with_a_crashed_app() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let child = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "windows::live::crash_child", "--ignored", "--nocapture", "--test-threads=1"])
        .env("MONOLITH_LIVE_ROOT", tmp.path())
        .env("MONOLITH_LIVE_URL", server.url("localhost", "set-cookie"))
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&child.stdout).into_owned();
    let line = text.lines().find_map(|l| l.split("PIDS ").nth(1)).unwrap_or_else(|| panic!("{text}"));
    let pids: Vec<u32> = line.split(',').map(|p| p.trim().parse().unwrap()).collect();
    assert!(text.contains("ORPHAN true"), "{text}");
    assert!(pids.len() >= 4, "{pids:?}");
    assert_eq!(wait_ended(&pids), Vec::<u32>::new(), "processes outlived the app");
    // What the crash left behind, and the start's sweep.
    let a = profile("aaaa1111");
    let dir = data::identity_dir(tmp.path(), &a).unwrap();
    assert!(!files_with(&dir, "STORAGE-MARKER-4711").is_empty(), "control: the crash left data");
    let report = data::sweep(tmp.path(), |_| data::Retention::Wipe, SystemTime::now()).unwrap();
    assert_eq!((report.wiped, report.failed), (1, Vec::new()));
    for marker in ["STORAGE-MARKER-4711", "live_marker"] {
        assert_eq!(files_with(tmp.path(), marker), Vec::<String>::new(), "{marker}");
    }
    // And the next start works on the same folder (spike-s8 3.10: it failed after an orphan).
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let echo = server.url("localhost", "echo-after-crash");
    let tab = live.open(a, &echo).id;
    live.wait_loaded(tab, &echo);
    assert_eq!(lock(&server.hits).iter().find(|h| h.path == "/echo-after-crash").unwrap().cookie, "");
    live.stop();
}

/// The child of `the_browser_ends_with_a_crashed_app`: never run on its own.
#[test]
#[ignore = "started by the_browser_ends_with_a_crashed_app"]
fn crash_child() {
    let Some(root) = std::env::var_os("MONOLITH_LIVE_ROOT") else { return };
    let url = std::env::var("MONOLITH_LIVE_URL").unwrap();
    let live = Live::start(Path::new(&root), UrlPolicy::default());
    let a = profile("aaaa1111");
    let tab = live.open(a.clone(), &url).id;
    live.wait_loaded(tab, &url);
    live.eval(tab, "(localStorage.setItem('k', 'STORAGE-MARKER-4711'), 1)");
    // Written out before the crash.
    live.wait("the storage on disk", || (!files_with(&live.root, "STORAGE-MARKER-4711").is_empty()).then_some(()));
    let made = live.cdp(tab, "Target.createTarget", json!({ "url": "about:blank" }));
    println!("ORPHAN {}", made.is_ok());
    let pids: Vec<String> = live.pids(&a).iter().map(u32::to_string).collect();
    println!("PIDS {}", pids.join(","));
    std::io::stdout().flush().unwrap();
    // No destructor, no shutdown: what a crash leaves.
    std::process::abort();
}

/// A browser process that starts with a debugging switch (an override the guard missed) is
/// ended before anything loads, and the pane says so.
#[test]
fn a_start_with_a_debugging_switch_is_refused() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let live = Live::start(tmp.path(), UrlPolicy::default());
    *lock(&live.engine.shared.test_args) = format!("{} --remote-debugging-port=0", offline_args());
    let refused = live.try_open(Identity::Private, "about:blank").unwrap_err();
    assert_eq!(refused, EngineError::Tampered("--remote-debugging-port"));
    assert!(live.engine.tabs().unwrap().is_empty());
    assert!(!lock(&live.events).iter().any(|e| matches!(e, EngineEvent::Tab { .. })));
    live.stop();
}

struct Folder(HashMap<&'static str, &'static str>, Mutex<Vec<String>>);

impl LocalFiles for Folder {
    fn read(&self, path: &str) -> Option<LocalFile> {
        lock(&self.1).push(path.to_string());
        let text = self.0.get(path)?;
        let mime = if path.ends_with(".js") { "text/javascript" } else { "text/html; charset=utf-8" };
        Some(LocalFile { bytes: text.as_bytes().to_vec(), mime: mime.into() })
    }
}

/// A local page: served by our handler with its CSP, scripts on, and it reaches nothing else
/// (T41; spike-s8 section 6).
#[test]
fn a_local_page_is_offline() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let page = Box::leak(
        format!(
            "<!doctype html><title>local</title><body><script>{TRY_HOST}</script><script src='app.js'></script></body>"
        )
        .into_boxed_str(),
    );
    let folder = Arc::new(Folder(
        HashMap::from([
            ("index.html", &*page),
            ("app.js", "window.fromFile = 42;"),
            ("sub/a.html", "<title>a</title>"),
        ]),
        Mutex::default(),
    ));
    let site = LocalSite::new(Arc::clone(&folder) as Arc<dyn LocalFiles>).unwrap();
    let other = LocalSite::new(Arc::new(Folder(HashMap::from([("index.html", "other")]), Mutex::default()))).unwrap();
    let url = site.url("index.html").unwrap();
    let open = |identity: Identity, site: &LocalSite, url: &Url| {
        let content = TabContent::Local(site.clone(), url.clone());
        live.engine.open_tab(cleared(), OpenTab { identity, content, choices: choices() })
    };
    // Only as the local identity, only at its own host, and that identity opens no web page.
    assert!(open(Identity::Private, &site, &url).is_err());
    assert_eq!(
        open(Identity::LocalPages, &site, &other.url("index.html").unwrap()).unwrap_err(),
        EngineError::Blocked(BlockReason::Offline)
    );
    assert!(live.try_open(Identity::LocalPages, &server.url("localhost", "probe.html")).is_err());
    let info = open(Identity::LocalPages, &site, &url).unwrap();
    assert!(info.local);
    let tab = info.id;
    live.wait_loaded(tab, url.as_str());
    assert_eq!(live.eval(tab, "window.fromFile"), 42, "its own files load and run");
    assert_eq!(live.eval(tab, "isSecureContext"), true);
    let csp = live.eval(tab, "fetch('index.html').then((r) => r.headers.get('content-security-policy'))");
    assert!(csp.as_str().unwrap().contains("connect-src 'self'"), "{csp}");

    // A loopback service, on every route.
    for host in ["127.0.0.1", "localhost", "x.localhost"] {
        let base = server.url(host, "");
        let got = live.eval(tab, &format!("tryHost('{base}', 'ws://{host}:{}/')", server.port));
        assert_eq!(server.total(), 0, "{host}: {got}; {:?}", lock(&server.hits));
    }
    let got = live.eval(tab, &format!("tryHost('https://{}/', 'wss://{}/')", other.host(), other.host()));
    assert!(!got["fetch"].to_string().contains("200"), "another folder: {got}");
    // Navigating itself away, submitting, opening a window, `file:`.
    let mark = live.mark();
    for script in [
        format!("(location.href = '{}', 1)", server.url("127.0.0.1", "nav")),
        format!("(location.href = '{}', 1)", other.url("index.html").unwrap()),
        "(location.href = 'https://example.com/', 1)".to_string(),
    ] {
        let before = live.refusals(mark).len();
        live.eval(tab, &script);
        live.wait("a refused navigation", || {
            live.refusals(mark)[before..]
                .iter()
                .any(|(w, r, _)| *w == Refused::Navigation && *r == Some(BlockReason::Offline))
                .then_some(())
        });
    }
    let submit = format!(
        "(() => {{ const f = document.createElement('form'); f.action = '{}'; f.method = 'post'; document.body.append(f); f.submit(); return 1; }})()",
        server.url("127.0.0.1", "form")
    );
    live.eval(tab, &submit);
    let mark = live.mark();
    live.eval(tab, "(window.open('sub/a.html'), 1)");
    live.wait_refused(mark, Refused::NewWindow, Some(BlockReason::NewWindow));
    let file = live.eval(tab, "fetch('file:///C:/Windows/win.ini').then((r) => r.status, () => 'failed')");
    assert_eq!(file, "failed");
    // WebRTC is gone, in this document and in every way to a fresh one.
    let rtc = live.eval(
        tab,
        "(async () => { const f = (s) => { const f = document.createElement('iframe'); if (s) f.srcdoc = s; document.body.append(f); return f.contentWindow; }; \
         const a = f(), b = f('<p>x</p>'); const now = [window, a, b].map((w) => typeof w.RTCPeerConnection + typeof w.webkitRTCPeerConnection); \
         await new Promise((r) => setTimeout(r, 400)); \
         return now.concat([window, a, b].map((w) => typeof w.RTCPeerConnection + typeof w.webkitRTCPeerConnection)); })()",
    );
    assert_eq!(rtc, json!(vec!["undefinedundefined"; 6]));
    // Paths that leave the folder never reach the source as such.
    live.eval(
        tab,
        "Promise.all(['/..%2f..%2fx', '/%2e%2e/x', '/a%5cb', '/C:/x', '/x::$DATA'].map((p) => fetch(p).catch(() => 0))).then(() => 1)",
    );
    assert!(
        !lock(&folder.1).iter().any(|p| p.contains("..") || p.contains('\\') || p.contains(':')),
        "{:?}",
        lock(&folder.1)
    );
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(server.total(), 0, "{:?}", lock(&server.hits));
    // Still where it was.
    assert_eq!(live.info(tab).unwrap().url, url.as_str());
    live.stop();
}

unsafe extern "system" fn collect(h: HWND, l: LPARAM) -> BOOL {
    // SAFETY: the pointer is the vector `chromium_windows` passes.
    let out = unsafe { &mut *(l.0 as *mut Vec<isize>) };
    let mut name = [0u16; 64];
    // SAFETY: a buffer of its length.
    let n = unsafe { GetClassNameW(h, &mut name) };
    let name = String::from_utf16_lossy(&name[..usize::try_from(n).unwrap_or(0)]);
    // SAFETY: asks about a window.
    if name.starts_with("Chrome_WidgetWin") && unsafe { IsWindowVisible(h) }.as_bool() {
        out.push(h.0 as isize);
    }
    true.into()
}

/// History, the tab's reported state, placing and hiding, pictures, suspending, the host's
/// chords, the tab limit (spike-s8 5.1-5.8, 5.12).
#[test]
fn tabs_navigate_hide_and_stop() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let (first, second) = (server.url("localhost", "anim.html"), server.url("localhost", "second.html"));
    let start = Instant::now();
    let tab = live.open(Identity::Private, &first).id;
    eprintln!("first tab: {} ms", start.elapsed().as_millis());
    live.wait_loaded(tab, &first);
    let info = live.wait("the title", || live.info(tab).filter(|t| t.title == "anim"));
    assert!(!info.can_go_back && !info.can_go_forward && info.error.is_none() && !info.local);
    live.engine.navigate(tab, &Url::parse(&second).unwrap()).unwrap();
    live.wait_loaded(tab, &second);
    live.wait("back is possible", || live.info(tab).filter(|t| t.can_go_back && t.title == "second"));
    live.engine.history(tab, HistoryAction::Back).unwrap();
    live.wait("back", || live.info(tab).filter(|t| t.url == first && t.can_go_forward && !t.loading));
    live.engine.history(tab, HistoryAction::Forward).unwrap();
    live.wait("forward", || live.info(tab).filter(|t| t.url == second && !t.loading));
    let hits = server.at("localhost").iter().filter(|p| *p == "/second.html").count();
    live.engine.history(tab, HistoryAction::Reload).unwrap();
    live.wait("reload", || {
        (server.at("localhost").iter().filter(|p| *p == "/second.html").count() > hits).then_some(())
    });
    live.engine.history(tab, HistoryAction::Stop).unwrap();
    // A page that cannot be reached is an error, not a crash.
    let dead = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    live.engine.navigate(tab, &Url::parse(&format!("http://127.0.0.1:{dead}/")).unwrap()).unwrap();
    live.wait("a load error", || live.info(tab).filter(|t| t.error.is_some() && !t.loading));
    live.engine.navigate(tab, &Url::parse(&first).unwrap()).unwrap();
    live.wait_loaded(tab, &first);

    // Placing shows one tab; hiding hides its window only, and it keeps rendering.
    let other = live.open(Identity::Private, &second).id;
    live.wait_loaded(other, &second);
    assert!(!live.visible(tab) && !live.visible(other), "nothing shows before it is placed");
    let rect = PixelRect { x: 100, y: 50, width: 800, height: 600 };
    live.engine.place(Some(rect), Some(tab), &[]).unwrap();
    assert!(live.visible(tab) && !live.visible(other));
    live.engine.place(Some(rect), Some(other), &[]).unwrap();
    assert!(!live.visible(tab) && live.visible(other));
    assert_eq!(live.engine.place(Some(rect), Some(TabId(999)), &[]), Err(EngineError::NoTab));
    live.engine.place(None, None, &[]).unwrap();
    assert!(!live.visible(tab) && !live.visible(other));
    let size = live.eval(tab, "[innerWidth * devicePixelRatio, innerHeight * devicePixelRatio].map(Math.round)");
    assert_eq!(size, json!([800, 600]));
    let frames = || live.eval(tab, "window.frames_").as_u64().unwrap();
    let before = frames();
    live.wait("rendering while hidden", || (frames() > before + 5).then_some(()));
    assert_eq!(live.eval(tab, "document.visibilityState"), "visible");
    let png = live.engine.capture(tab).unwrap();
    assert!(png.starts_with(b"\x89PNG"), "{} bytes", png.len());
    // Minimized: it stops; restored: it goes on.
    live.engine.window_minimized(true);
    live.wait("hidden while minimized", || {
        (live.eval(tab, "document.visibilityState") == json!("hidden")).then_some(())
    });
    live.engine.window_minimized(false);
    live.wait("visible again", || (live.eval(tab, "document.visibilityState") == json!("visible")).then_some(()));
    live.engine.window_moved();
    // Suspended: no picture, and the call ends by its deadline or an error, not never.
    live.engine.suspend(tab, true).unwrap();
    let start = Instant::now();
    assert!(live.engine.capture(tab).is_err());
    assert!(start.elapsed() < CAPTURE_DEADLINE + Duration::from_secs(5));
    live.engine.suspend(tab, false).unwrap();
    live.wait("resumed", || (live.eval(tab, "document.visibilityState") == json!("visible")).then_some(()));

    // A chord the host keeps does not reach the page; another key does.
    live.engine.place(Some(rect), Some(other), &[]).unwrap();
    live.eval(other, "(window.keys = [], addEventListener('keydown', (e) => keys.push(e.key)), 1)");
    live.engine.focus(other).unwrap();
    let press = |key: u16| {
        let hwnd = live.ui.hwnd;
        live.on_ui(move || unsafe {
            let mut all: Vec<isize> = Vec::new();
            let host = ui(|u| u.tabs.get(&other).unwrap().host.hwnd());
            let _ = EnumChildWindows(Some(host), Some(collect), LPARAM(&raw mut all as isize));
            let target = all.last().copied().unwrap_or(hwnd);
            let _ = PostMessageW(Some(HWND(target as *mut _)), 0x0100, WPARAM(usize::from(key)), LPARAM(1));
            let _ = PostMessageW(Some(HWND(target as *mut _)), 0x0101, WPARAM(usize::from(key)), LPARAM(0xC000_0001));
        });
    };
    // The windows of a tab that was just placed show a moment later, and a key sent before that is
    // lost: it is pressed again.
    let pressed = Cell::new(None::<Instant>);
    live.wait("the chord", || {
        if pressed.get().is_none_or(|at| at.elapsed() > Duration::from_secs(1)) {
            press(CHORD.key);
            pressed.set(Some(Instant::now()));
        }
        lock(&live.events)
            .iter()
            .any(|e| matches!(e, EngineEvent::Accelerator { tab, chord } if *tab == other && *chord == CHORD))
            .then_some(())
    });
    press(0x78); // F9: not a chord of the host.
    live.wait("the page's own key", || (live.eval(other, "keys") == json!(["F9"])).then_some(()));
    // The engine's own keys are off: F5 does not reload.
    let hits = server.total();
    press(0x74);
    live.wait("F5 reached the page", || (live.eval(other, "keys") == json!(["F9", "F5"])).then_some(()));
    assert_eq!(server.total(), hits);
    // Other chords, while the tab runs: the new one is kept, the old one is the page's.
    live.engine.set_chords(vec![Chord { key: 0x78, ..CHORD }]);
    press(0x78);
    live.wait("the new chord", || {
        lock(&live.events)
            .iter()
            .any(|e| matches!(e, EngineEvent::Accelerator { tab, chord } if *tab == other && chord.key == 0x78))
            .then_some(())
    });
    press(CHORD.key);
    live.wait("the old chord reached the page", || {
        (live.eval(other, "keys") == json!(["F9", "F5", "F6"])).then_some(())
    });

    // At most MAX_TABS.
    let more: Vec<TabId> = (2..MAX_TABS).map(|_| live.open(Identity::Private, "about:blank").id).collect();
    assert_eq!(live.try_open(Identity::Private, "about:blank").unwrap_err(), EngineError::TabLimit);
    for id in more {
        live.engine.close_tab(id).unwrap();
    }
    assert_eq!(live.engine.close_tab(TabId(999)), Err(EngineError::NoTab));
    assert_eq!(live.engine.navigate(TabId(999), &Url::parse("about:blank").unwrap()), Err(EngineError::NoTab));

    // Closing the last tab ends the browser; a new tab starts another at once.
    let pid = live.pid(tab);
    live.engine.close_tab(tab).unwrap();
    live.engine.close_tab(other).unwrap();
    let again = live.open(Identity::Private, &first).id;
    live.wait_loaded(again, &first);
    live.engine.close_tab(again).unwrap();
    assert_eq!(wait_ended(&[pid]), Vec::<u32>::new());
    live.wait("the environment is given up", || {
        live.on_ui(|| ui(|u| u.slots.get(&Identity::Private).is_none_or(|s| s.env.is_none() && s.running.is_none())))
            .then_some(())
    });
    let last = live.open(Identity::Private, &second).id;
    live.wait_loaded(last, &second);
    // A browser process that dies closes its tabs, and says why.
    let pid = live.pid(last);
    live.on_ui(|| {
        ui(|u| u.slots.get(&Identity::Private).map(|s| s.running.as_ref().unwrap().kill()));
    });
    live.wait("the tab closed with its browser", || live.info(last).is_none().then_some(()));
    assert!(lock(&live.events).iter().any(|e| matches!(
        e,
        EngineEvent::Closed { tab, reason: CloseReason::BrowserEnded } if *tab == last
    )));
    assert_eq!(wait_ended(&[pid]), Vec::<u32>::new());
    // Stopping one identity leaves the others.
    let kept = live.open(profile("ab12cd34"), &first).id;
    let gone = live.open(Identity::Private, &first).id;
    let pid = live.pid(gone);
    live.engine.stop_identity(&Identity::Private, Duration::ZERO).unwrap();
    assert_eq!(wait_ended(&[pid]), Vec::<u32>::new());
    assert!(live.info(gone).is_none() && live.info(kept).is_some());
    // The UI thread never waits for itself.
    let engine = Arc::new(Mutex::new(None));
    let slot = Arc::clone(&engine);
    let shared = Arc::clone(&live.engine.shared);
    live.on_ui(move || {
        let e = WebView2Engine { shared };
        *lock(&slot) = Some(e.close_tab(kept));
    });
    assert_eq!(lock(&engine).take(), Some(Err(EngineError::WrongThread)));
    live.stop();
}

/// What a page asks reaches the user, and only their answer counts: features per site and
/// identity, dialogs, leaving (T39). Nothing is granted by waiting.
/// What a tab reports while nothing has answered: it is where it was (a new one nowhere), loading,
/// and not failed, whether the user waits, enters another address or stops. The pane's address bar
/// rests on it (lib/browser/store.svelte.ts `Page.address`).
#[test]
fn a_page_that_does_not_answer_yet_loads() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let live = Live::start(tmp.path(), UrlPolicy::default());
    // The ones that never answer are told apart by how long they would take.
    let slow = |ms: u32| server.url("localhost", &format!("slow?ms={ms}"));
    let url = |text: &str| Url::parse(text).unwrap();
    let go = |tab: TabId, to: &str| live.engine.navigate(tab, &url(to)).unwrap();
    let asked = |ms: u32| {
        let path = format!("/slow?ms={ms}");
        live.wait(&path, || server.at("localhost").contains(&path).then_some(()));
    };
    // Every state of the tab since `mark`, the same one once.
    let states = |tab: TabId, mark: usize| {
        let mut states: Vec<(String, bool, bool)> = Vec::new();
        for event in &lock(&live.events)[mark..] {
            if let EngineEvent::Tab { tab: t } = event
                && t.id == tab
            {
                states.push((t.url.clone(), t.loading, t.error.is_some()));
            }
        }
        states.dedup();
        states
    };
    let state = |url: &str, loading: bool| (url.to_string(), loading, false);

    // The answer of the call says nowhere, not even that it loads.
    let mark = live.mark();
    let second = slow(200);
    let opened = live.open(Identity::Private, &slow(60_001));
    assert_eq!((opened.url.as_str(), opened.loading), ("about:blank", false));
    let tab = opened.id;
    asked(60_001);
    go(tab, &second);
    live.wait_loaded(tab, &second);
    let blank = "about:blank";
    assert_eq!(
        states(tab, mark),
        [state(blank, false), state(blank, true), state(&second, true), state(&second, false)]
    );
    // From a page: it stays until the last one answers.
    let mark = live.mark();
    let third = slow(201);
    for ms in [60_002, 60_003] {
        go(tab, &slow(ms));
        asked(ms);
    }
    go(tab, &third);
    live.wait_loaded(tab, &third);
    assert_eq!(states(tab, mark), [state(&second, true), state(&third, true), state(&third, false)]);
    // Stopped: it is where it was, and that is no failure.
    let mark = live.mark();
    go(tab, &slow(60_004));
    asked(60_004);
    live.engine.history(tab, HistoryAction::Stop).unwrap();
    live.wait("stopped", || live.info(tab).filter(|t| !t.loading));
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(states(tab, mark), [state(&third, true), state(&third, false)]);
    let new = live.open(Identity::Private, &slow(60_005)).id;
    asked(60_005);
    live.engine.history(new, HistoryAction::Stop).unwrap();
    live.wait("stopped", || live.info(new).filter(|t| !t.loading));
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(states(new, mark), [state(blank, false), state(blank, true), state(blank, false)]);
    // Stopping when nothing loads hides no later failure, and one without an answer is said.
    live.engine.history(new, HistoryAction::Stop).unwrap();
    let dead = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    go(new, &format!("http://127.0.0.1:{dead}/"));
    live.wait("a load error", || live.info(new).filter(|t| t.error.is_some() && !t.loading));
    live.stop();
}

#[test]
fn pages_ask_and_the_user_answers() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let mut pages = probe_pages();
    pages.insert("ask.html", "<!doctype html><title>ask</title><p>ask</p>".into());
    let server = Server::start(pages);
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let url = server.url("localhost", "ask.html");
    let me = profile("ab12cd34");
    let tab = live.open(me.clone(), &url).id;
    live.wait_loaded(tab, &url);

    // A feature: asked with its origin, and nothing happens until the answer.
    let geo = "navigator.geolocation.getCurrentPosition(() => { window.geo = 'allowed' }, (e) => { window.geo = e.code }, { timeout: 4000 })";
    live.start_script(tab, geo);
    let prompt = live.asked(tab);
    let origin = format!("http://localhost:{}", server.port);
    match &prompt.ask {
        Ask::Feature { feature, origin: o } => assert_eq!((*feature, o.as_str()), (SiteFeature::Location, &*origin)),
        other => panic!("{other:?}"),
    }
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(live.eval(tab, "window.geo"), Value::Null, "still waiting");
    // Not another tab's to answer, and not twice.
    let answer = |t, p: &Prompt, a| live.engine.answer(&click(), t, p.id, a);
    assert_eq!(answer(TabId(999), &prompt, Answer::Accept { text: None }), Err(EngineError::NoPrompt));
    answer(tab, &prompt, Answer::Refuse).unwrap();
    assert_eq!(answer(tab, &prompt, Answer::Accept { text: None }), Err(EngineError::NoPrompt));
    live.wait("refused", || (live.eval(tab, "window.geo") == json!(1)).then_some(()));
    assert!(
        lock(&live.events).iter().any(|e| matches!(e, EngineEvent::PromptGone { prompt: p, .. } if *p == prompt.id))
    );
    // Refusing once is not remembered; "never" is, for this site and identity.
    live.start_script(tab, &format!("window.geo = null; {geo}"));
    let again = live.asked(tab);
    live.answer(&again, Answer::Remember { allow: false });
    live.wait("refused", || (live.eval(tab, "window.geo") == json!(1)).then_some(()));
    let mark = live.mark();
    live.eval(tab, &format!("(window.geo = null, {geo}, 1)"));
    live.wait("refused at once", || (live.eval(tab, "window.geo") == json!(1)).then_some(()));
    live.wait_refused(mark, Refused::Permission, None);
    assert_eq!(live.engine.prompts().unwrap(), []);
    assert_eq!(live.sites.list(&me).len(), 1);
    // "Always" is too: the clipboard reads without a question after it.
    let clip = "navigator.permissions.query({ name: 'clipboard-read' }).then((p) => { window.clip = p.state })";
    live.sites.remember(
        &click(),
        &me,
        crate::sites::SiteRule {
            origin: crate::approvals::SiteOrigin::of(&Url::parse(&url).unwrap()).unwrap(),
            feature: SiteFeature::Camera,
            allow: true,
        },
    );
    live.eval(tab, &format!("({clip}, 1)"));
    let media = live.eval(
        tab,
        "navigator.mediaDevices.getUserMedia({ video: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'allowed'; }, (e) => e.name)",
    );
    // Allowed, with or without a camera on this machine.
    assert!(
        media == json!("allowed") || media == json!("NotFoundError") || media == json!("NotReadableError"),
        "{media}"
    );
    assert_eq!(live.engine.prompts().unwrap(), []);
    // Another identity is asked anew.
    let other = live.open(Identity::Private, &url).id;
    live.wait_loaded(other, &url);
    live.start_script(other, geo);
    let theirs = live.asked(other);
    // Leaving the page refuses what it asked.
    live.engine.navigate(other, &Url::parse(&server.url("localhost", "second.html")).unwrap()).unwrap();
    live.wait("gone", || live.engine.prompts().unwrap().is_empty().then_some(()));
    assert_eq!(answer(other, &theirs, Answer::Accept { text: None }), Err(EngineError::NoPrompt));
    live.engine.close_tab(other).unwrap();

    // Dialogs: the page waits for the answer.
    live.start_script(
        tab,
        "window.c = null; window.c = [confirm('go \u{202e}on?'), prompt('name?', 'me'), alert('done')]",
    );
    let confirm = live.asked(tab);
    match &confirm.ask {
        Ask::Dialog { dialog, message, host, .. } => {
            let site = format!("localhost:{}", server.port);
            assert_eq!((*dialog, &**message, host.as_deref()), (DialogKind::Confirm, "go on?", Some(&*site)));
        }
        other => panic!("{other:?}"),
    }
    live.answer(&confirm, Answer::Accept { text: None });
    let prompt = live.wait("the prompt", || live.engine.prompts().unwrap().into_iter().find(|p| p.id != confirm.id));
    assert!(
        matches!(&prompt.ask, Ask::Dialog { dialog: DialogKind::Prompt, default_text, .. } if default_text == "me")
    );
    live.answer(&prompt, Answer::Accept { text: Some("typed".into()) });
    let alert = live.wait("the alert", || {
        live.engine
            .prompts()
            .unwrap()
            .into_iter()
            .find(|p| matches!(&p.ask, Ask::Dialog { dialog: DialogKind::Alert, .. }))
    });
    live.answer(&alert, Answer::Refuse);
    live.wait("the answers", || (live.eval(tab, "window.c") == json!([true, "typed", null])).then_some(()));
    // A page that keeps asking is told to be quiet, until it is left.
    live.start_script(tab, "window.n = 0; for (let i = 0; i < 50; i++) { alert(i); window.n++; }");
    let first = live.asked(tab);
    live.answer(&first, Answer::RefuseAll);
    live.wait("all fifty", || (live.eval(tab, "window.n") == json!(50)).then_some(()));
    assert_eq!(live.engine.prompts().unwrap(), []);
    // A dialog does not hold the tab against the user, and a closed tab leaves nothing behind.
    let second = server.url("localhost", "second.html");
    live.engine.history(tab, HistoryAction::Reload).unwrap();
    live.wait("reloaded", || (live.eval(tab, "typeof window.n") == json!("undefined")).then_some(()));
    live.start_script(tab, "alert('hold')");
    live.asked(tab);
    live.engine.navigate(tab, &Url::parse(&second).unwrap()).unwrap();
    live.wait_loaded(tab, &second);
    live.start_script(tab, "alert('hold')");
    live.asked(tab);
    live.engine.close_tab(tab).unwrap();
    assert_eq!(live.engine.prompts().unwrap(), []);
    live.stop();
}

/// Downloads: nothing is saved before the user's answer; then in the downloads folder, under a
/// name of Monolith's own, never over another file.
#[test]
fn downloads_wait_for_the_user() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let saved = tmp.path().join("saved");
    std::fs::create_dir_all(&saved).unwrap();
    std::fs::write(saved.join("file.zip"), b"mine").unwrap();
    let server = Server::start(probe_pages());
    let live = Live::start_with(&tmp.path().join("data"), UrlPolicy::default(), Some(saved.clone()));
    let url = server.url("localhost", "second.html");
    let tab = live.open(Identity::Private, &url).id;
    live.wait_loaded(tab, &url);
    let files = || {
        let mut names: Vec<String> =
            std::fs::read_dir(&saved).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    };
    let fetch = |path: &str| {
        live.eval_with(tab, &format!("(location.href = '{path}', 1)"), true);
        live.asked(tab)
    };
    // Refused: nothing is there, and the page is still the page.
    let prompt = fetch("/file.zip");
    match &prompt.ask {
        Ask::Download { file_name, host, size, runs } => {
            let site = format!("localhost:{}", server.port);
            assert_eq!((&**file_name, host.as_deref(), *size, *runs), ("file.zip", Some(&*site), Some(2.0), false));
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(files(), ["file.zip"]);
    live.answer(&prompt, Answer::Refuse);
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(files(), ["file.zip"]);
    let info = live.wait("the page stays", || live.info(tab).filter(|t| !t.loading));
    assert_eq!((info.url.as_str(), info.error), (url.as_str(), None));
    assert!(live.engine.downloads().unwrap().is_empty());
    assert_eq!(live.refusals(0), [], "the user's own no is not something that was blocked");
    // Accepted: beside the user's own file, whole.
    let prompt = fetch("/file.zip");
    live.answer(&prompt, Answer::Accept { text: None });
    let done = live
        .wait("the download", || live.engine.downloads().unwrap().into_iter().find(|d| d.state == DownloadState::Done));
    assert_eq!((&*done.file_name, done.received, done.id), ("file (2).zip", 2.0, prompt.id));
    assert_eq!(std::fs::read(saved.join("file (2).zip")).unwrap(), b"PK");
    assert_eq!(std::fs::read(saved.join("file.zip")).unwrap(), b"mine");
    assert_eq!(live.engine.download_path(done.id).unwrap(), saved.join("file (2).zip"));
    assert!(
        lock(&live.events)
            .iter()
            .any(|e| matches!(e, EngineEvent::Download { download } if download.state == DownloadState::Done))
    );
    // A program is said to be one, and saved like any other file once the user said so.
    let is_program =
        |p: &Prompt| matches!(&p.ask, Ask::Download { file_name, runs: true, .. } if file_name == "set up.exe");
    let prompt = fetch("/setup.exe");
    assert!(is_program(&prompt));
    live.answer(&prompt, Answer::Accept { text: None });
    live.wait("the program", || {
        live.engine.downloads().unwrap().into_iter().find(|d| d.id == prompt.id && d.state != DownloadState::Running)
    });
    assert_eq!(std::fs::read(saved.join("set up.exe")).unwrap(), b"MZ");
    let mark_of_the_web = std::fs::read_to_string(saved.join("set up.exe:Zone.Identifier")).unwrap();
    assert!(mark_of_the_web.contains("ZoneId=3"), "{mark_of_the_web}");
    let prompt = fetch("/setup.exe");
    assert!(is_program(&prompt));
    // It survives the page that started it, and goes with its tab.
    live.engine.navigate(tab, &Url::parse(&url).unwrap()).unwrap();
    live.wait_loaded(tab, &url);
    assert_eq!(live.engine.prompts().unwrap().len(), 1);
    live.engine.close_tab(tab).unwrap();
    assert_eq!(live.engine.prompts().unwrap(), []);
    assert_eq!(live.engine.cancel_download(PromptId(9999)), Err(EngineError::NoDownload));
    assert_eq!(files(), ["file (2).zip", "file.zip", "set up.exe"]);
    live.stop();
}

/// A web server for every host name at once: writes down `host path` of each encrypted request,
/// and the first line of anything that is not encrypted.
fn any_host_server() -> (u16, Arc<Mutex<Vec<String>>>) {
    let config = tls_config();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen: Arc<Mutex<Vec<String>>> = Arc::default();
    let log = Arc::clone(&seen);
    std::thread::spawn(move || {
        for conn in listener.incoming().flatten() {
            let (config, log) = (Arc::clone(&config), Arc::clone(&log));
            std::thread::spawn(move || {
                let _ = conn.set_read_timeout(Some(Duration::from_secs(5)));
                let mut first = [0u8; 1];
                if conn.peek(&mut first).unwrap_or(0) == 0 {
                    return;
                }
                let head = |r: &mut dyn Read| -> Vec<String> {
                    let mut lines = BufReader::new(r).lines().map_while(Result::ok);
                    lines.by_ref().take_while(|l| !l.is_empty()).collect()
                };
                if first[0] != 0x16 {
                    lock(&log).push(format!("plain {}", head(&mut &conn).first().cloned().unwrap_or_default()));
                    return;
                }
                let Ok(session) = rustls::ServerConnection::new(config) else { return };
                let mut stream = rustls::StreamOwned::new(session, conn);
                let lines = head(&mut stream);
                let Some(path) = lines.first().and_then(|l| l.split_whitespace().nth(1)) else { return };
                let host = lines.iter().find_map(|l| l.to_ascii_lowercase().strip_prefix("host: ").map(str::to_string));
                lock(&log).push(format!("{} {path}", host.unwrap_or_default()));
                let body = "window.lib = 7";
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Type: text/javascript\r\nContent-Length: {}\r\n\
                     Access-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.flush();
            });
        }
    });
    (port, seen)
}

/// "Load from the web": the hosts the user named, encrypted, and nothing else; never a service
/// of this machine (T41). What the page asked for offline is reported by host.
///
/// Here every name and port leads to one server, so what arrives there is what the CSP and the
/// request filter let through by themselves; the resolver rules are the next test.
#[test]
fn a_local_page_with_web_access_reaches_only_the_named_hosts() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let (port, seen) = any_host_server();
    let live = Live::start(tmp.path(), UrlPolicy::default());
    *lock(&live.engine.shared.test_args) =
        format!("--host-resolver-rules=\"MAP * 127.0.0.1:{port}\" --ignore-certificate-errors --no-proxy-server");
    let page = Box::leak(
        format!(
            "<!doctype html><title>local</title><body><script>{TRY_HOST}</script>\
             <script src='https://cdn.example/lib.js'></script><img src='https://img.example/a.png'>\
             <script>window.ran = 42</script></body>"
        )
        .into_boxed_str(),
    );
    let folder = Arc::new(Folder(HashMap::from([("index.html", &*page)]), Mutex::default()));
    let site = LocalSite::new(Arc::clone(&folder) as Arc<dyn LocalFiles>).unwrap();
    let open = |identity: Identity, site: &LocalSite| {
        let content = TabContent::Local(site.clone(), site.url("index.html").unwrap());
        live.engine.open_tab(cleared(), OpenTab { identity, content, choices: choices() })
    };
    let others = |allowed: &str| -> Vec<String> {
        lock(&seen).iter().filter(|r| !r.starts_with(&format!("{allowed} "))).cloned().collect()
    };
    // Offline: nothing arrives, the page runs, and the user can be told what it asked for.
    let mark = live.mark();
    let offline = open(Identity::LocalPages, &site).unwrap().id;
    live.wait_loaded(offline, site.url("index.html").unwrap().as_str());
    live.wait("it ran", || (live.eval(offline, "window.ran") == json!(42)).then_some(()));
    for host in ["cdn.example", "img.example"] {
        live.wait(host, || {
            live.refusals(mark)
                .iter()
                .any(|(w, r, h)| {
                    *w == Refused::Request && *r == Some(BlockReason::Offline) && h.as_deref() == Some(host)
                })
                .then_some(())
        });
    }
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(*lock(&seen), Vec::<String>::new(), "offline");
    // A site with web access opens only in an environment of its own.
    let web = site.with_web(&UrlPolicy::default(), &["cdn.example".to_string()]).unwrap();
    assert!(open(Identity::LocalPages, &web).is_err());
    assert!(open(Identity::LocalWeb(1), &site).is_err());
    let info = open(Identity::LocalWeb(1), &web).unwrap();
    assert!(info.local);
    assert_eq!(info.web, ["cdn.example"]);
    let tab = info.id;
    live.wait_loaded(tab, site.url("index.html").unwrap().as_str());
    live.wait("the named host's script", || (live.eval(tab, "window.lib") == json!(7)).then_some(()));
    assert!(lock(&seen).contains(&"cdn.example /lib.js".to_string()), "{:?}", lock(&seen));
    assert_eq!(live.eval(tab, "fetch('https://cdn.example/data').then((r) => r.status)"), 200);
    // From the page: the named host only, only encrypted, only on its port; not this machine,
    // the local network, the app or the vendors.
    for base in [
        "https://other.example/",
        "http://cdn.example/",
        "https://cdn.example:8443/",
        "https://x.cdn.example/",
        "http://127.0.0.1:8080/",
        "http://localhost:3000/",
        "https://localhost/",
        "http://10.0.0.1/",
        "http://tauri.localhost/",
        "https://claude.ai/",
    ] {
        let got = live.eval(tab, &format!("tryHost('{base}', '{}', 1500)", base.replace("http", "ws")));
        for (what, result) in got.as_object().unwrap() {
            let text = result.to_string();
            assert!(!["200", "open", "loaded"].iter().any(|r| text.contains(r)), "{base} {what}: {text}");
        }
        assert_eq!(others("cdn.example"), Vec::<String>::new(), "{base}: {got}");
    }
    // Pages, frames and forms stay off, the named host included.
    let mark = live.mark();
    live.eval(tab, "(location.href = 'https://cdn.example/', 1)");
    live.wait_refused(mark, Refused::Navigation, Some(BlockReason::Offline));
    let mark = live.mark();
    live.eval(tab, "((() => { const f = document.createElement('iframe'); f.src = 'https://cdn.example/f'; document.body.append(f); })(), 1)");
    live.wait("the frame was refused", || {
        live.refusals(mark).iter().any(|(w, ..)| matches!(w, Refused::Frame | Refused::Request)).then_some(())
    });
    let rtc = live.eval(tab, "typeof RTCPeerConnection + typeof WebTransport");
    assert_eq!(rtc, "undefinedundefined");
    // Another page in the same slot would get other hosts: refused, not mixed.
    let other = site.with_web(&UrlPolicy::default(), &["img.example".to_string()]).unwrap();
    assert!(open(Identity::LocalWeb(1), &other).is_err());
    assert!(open(Identity::LocalWeb(2), &other).is_ok());
    live.wait("its own host", || lock(&seen).iter().any(|w| w == "img.example /a.png").then_some(()));
    assert!(!lock(&seen).iter().any(|w| w.contains("/f") && !w.contains("/fetch")), "{:?}", lock(&seen));
    live.stop();
}

/// The resolver rules of a page with web access really let its host through on the encrypted
/// port, and nothing else: a connection to a name that resolves without any DNS request.
#[test]
fn web_access_resolves_one_host_and_port() {
    need_runtime!();
    let _turn = turn();
    // The port is fixed by the rule under test; without it there is nothing to show.
    let Ok(listener) = TcpListener::bind("127.0.0.1:443") else {
        eprintln!("SKIPPED: port 443 is taken on this machine");
        return;
    };
    listener.set_nonblocking(true).unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let page = "<!doctype html><title>local</title><p>x</p>";
    let folder = Arc::new(Folder(HashMap::from([("index.html", page)]), Mutex::default()));
    let site = LocalSite::new(folder as Arc<dyn LocalFiles>).unwrap();
    let connect = |rules: &str, identity: Identity| {
        *lock(&live.engine.shared.test_args) = format!("{} --host-resolver-rules=\"{rules}\"", offline_args());
        let web = site.with_web(&UrlPolicy::default(), &["cdn.example".to_string()]).unwrap();
        let content = TabContent::Local(web, site.url("index.html").unwrap());
        let open = OpenTab { identity: identity.clone(), content, choices: choices() };
        let tab = live.engine.open_tab(cleared(), open).unwrap().id;
        live.wait_loaded(tab, site.url("index.html").unwrap().as_str());
        // Past the request filter on purpose: what is left is the resolver.
        live.with_core(tab, |core| unsafe {
            let _ = core.Settings().unwrap();
            core.Navigate(&com::wide("about:blank")).unwrap();
        });
        live.wait("blank", || live.info(tab).filter(|t| t.url == "about:blank" && !t.loading));
        live.eval(tab, "(window.s = new WebSocket('wss://web.localhost/'), 1)");
        let start = Instant::now();
        let mut reached = false;
        while !reached && start.elapsed() < Duration::from_secs(3) {
            reached = listener.accept().is_ok();
            std::thread::sleep(Duration::from_millis(50));
        }
        live.engine.stop_identity(&identity, Duration::ZERO).unwrap();
        while listener.accept().is_ok() {}
        reached
    };
    // As `guard::resolver_rules` writes them, for a name that means this machine.
    let named = guard_rules("web.localhost");
    assert!(named.starts_with("MAP web.localhost:443 web.localhost:443, MAP * ~NOTFOUND"));
    let other = guard_rules("else.localhost");
    let reached = connect(&named, Identity::LocalWeb(1));
    let unnamed = connect(&other, Identity::LocalWeb(2));
    live.stop();
    assert!(reached, "the named host resolves");
    assert!(!unnamed, "another host does not");
}

/// The rule text of `guard::resolver_rules` for a host the policy itself would refuse.
fn guard_rules(host: &str) -> String {
    crate::guard::resolver_rules(&UrlPolicy::default(), &Identity::LocalWeb(1), &["cdn.example".to_string()])
        .replace("cdn.example", host)
}

/// Links out of a local page are the user's, and the host asks; a page's script has none.
#[test]
fn links_leave_a_local_page_only_by_the_user() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let page = "<!doctype html><title>one</title><a id=out href='https://example.com/a?b=c'>out</a>\
        <a id=win target=_blank href='https://example.com/w'>win</a><a id=own target=_blank href='two.html'>own</a>\
        <a id=bad href='https://claude.ai/x'>bad</a>";
    let folder = Arc::new(Folder(
        HashMap::from([("index.html", page), ("two.html", "<!doctype html><title>two</title>")]),
        Mutex::default(),
    ));
    let site = LocalSite::new(folder as Arc<dyn LocalFiles>).unwrap();
    let url = site.url("index.html").unwrap();
    let content = TabContent::Local(site.clone(), url.clone());
    let tab = live
        .engine
        .open_tab(cleared(), OpenTab { identity: Identity::LocalPages, content, choices: choices() })
        .unwrap()
        .id;
    live.wait_loaded(tab, url.as_str());
    let links = || -> Vec<String> {
        lock(&live.events)
            .iter()
            .filter_map(|e| match e {
                EngineEvent::Link { url, .. } => Some(url.clone()),
                _ => None,
            })
            .collect()
    };
    let click_on = |id: &str| live.eval_with(tab, &format!("(document.getElementById('{id}').click(), 1)"), true);
    // A script on its own reports nothing.
    let mark = live.mark();
    live.eval(tab, "(location.href = 'https://example.com/script', 1)");
    live.wait_refused(mark, Refused::Navigation, Some(BlockReason::Offline));
    assert_eq!(links(), Vec::<String>::new());
    click_on("out");
    live.wait("the link", || (links() == ["https://example.com/a?b=c"]).then_some(()));
    click_on("win");
    live.wait("the window's link", || {
        (links().last().map(String::as_str) == Some("https://example.com/w")).then_some(())
    });
    // A vendor's address is refused without a question.
    let mark = live.mark();
    click_on("bad");
    live.wait_refused(mark, Refused::Navigation, Some(BlockReason::Vendor));
    assert_eq!(links().len(), 2);
    assert_eq!(live.info(tab).unwrap().url, url.as_str());
    // A window onto its own folder loads in the same tab.
    click_on("own");
    live.wait("its own page", || live.info(tab).filter(|t| t.title == "two"));
    assert_eq!(live.engine.tabs().unwrap().len(), 1);
    live.stop();
}

/// What the user's choices reach in pages that are open, and what waits for the identity's next
/// start; a suspended tab goes on when it is shown; the developer tools are a window of their own.
#[test]
fn choices_and_suspended_tabs() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let anim = server.url("localhost", "anim.html");
    assert!(!live.engine.runs_with_other(EngineChoices::default()), "nothing runs");
    let tab = live.open(profile("ab12cd34"), &anim).id;
    live.wait_loaded(tab, &anim);

    // SmartScreen is off, stays off when it is turned on (it was not there at the start), and the
    // user is told: until the pages are closed. (It is never on here: it would ask Microsoft.)
    let checks = || {
        live.with_core(tab, |core| unsafe {
            let s: ICoreWebView2Settings8 = core.Settings().unwrap().cast().unwrap();
            com::flag(|b| s.IsReputationCheckingRequired(b))
        })
    };
    let with_smart_screen = EngineChoices { smart_screen: true, ..choices() };
    assert!(!checks() && !live.engine.runs_with_other(choices()));
    live.engine.set_choices(with_smart_screen).unwrap();
    assert!(!checks());
    assert!(live.engine.runs_with_other(with_smart_screen));
    live.engine.set_choices(choices()).unwrap();
    assert!(!live.engine.runs_with_other(choices()));
    // The runtime's services: from the next start on, for the web; a local page has none anyway.
    let with_services = EngineChoices { runtime_services: true, ..choices() };
    assert!(live.engine.runs_with_other(with_services));
    let site = LocalSite::new(Arc::new(Folder(HashMap::from([("index.html", "<p>x</p>")]), Mutex::default()))).unwrap();
    let content = TabContent::Local(site.clone(), site.url("index.html").unwrap());
    let open = OpenTab { identity: Identity::LocalPages, content, choices: choices() };
    live.engine.open_tab(cleared(), open).unwrap();
    live.engine.stop_identity(&profile("ab12cd34"), Duration::ZERO).unwrap();
    assert!(!live.engine.runs_with_other(with_services), "only the local page is open");

    // Suspended while hidden; shown again, it goes on by itself. What is shown is not suspended.
    let tab = live.open(Identity::Private, &anim).id;
    live.wait_loaded(tab, &anim);
    let rect = PixelRect { x: 0, y: 0, width: 400, height: 300 };
    let is_suspended =
        || live.with_core(tab, |core| com::flag(|b| unsafe { core.cast::<ICoreWebView2_3>().unwrap().IsSuspended(b) }));
    live.engine.place(Some(rect), Some(tab), &[]).unwrap();
    live.engine.suspend(tab, true).unwrap();
    assert!(!is_suspended(), "the tab on screen goes on");
    live.engine.place(None, None, &[]).unwrap();
    live.engine.suspend(tab, true).unwrap();
    live.wait("suspended", || is_suspended().then_some(()));
    live.engine.place(Some(rect), Some(tab), &[]).unwrap();
    live.wait("resumed", || (!is_suspended()).then_some(()));
    let frames = || live.eval(tab, "window.frames_").as_u64().unwrap();
    let before = frames();
    live.wait("it renders again", || (frames() > before + 3).then_some(()));
    assert_eq!(live.engine.open_dev_tools(TabId(999)), Err(EngineError::NoTab));
    live.stop();
}

/// A change of the user's choices also reaches what is being opened: a tab whose choices were read
/// before it, and a window a page opens. (Nothing is loaded and nothing can be asked: the only
/// address is `about:blank`, and every request goes to a dead proxy.)
#[test]
fn choices_reach_what_is_being_opened() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let (off, on) = (choices(), EngineChoices { smart_screen: true, ..choices() });
    let checks = |tab: TabId| {
        live.with_core(tab, |core| unsafe {
            let s: ICoreWebView2Settings8 = core.Settings().unwrap().cast().unwrap();
            com::flag(|b| s.IsReputationCheckingRequired(b))
        })
    };
    let open = |identity: &Identity, choices| {
        let content = TabContent::Page(Url::parse("about:blank").unwrap());
        live.engine.open_tab(cleared(), OpenTab { identity: identity.clone(), content, choices }).unwrap().id
    };
    // Turned off after the host had read "on": the environment starts without it, too.
    live.engine.set_choices(off).unwrap();
    let me = profile("ab12cd34");
    let tab = open(&me, on);
    assert!(!checks(tab) && !live.engine.runs_with_other(off));
    let line = process::command_line_of(live.pid(tab)).unwrap();
    assert!(line.contains("msSmartScreenProtection"), "{line}");
    live.engine.stop_identity(&me, Duration::ZERO).unwrap();

    // While the tab is being opened, at whatever point.
    for ms in [0, 20, 60, 150, 250] {
        live.engine.set_choices(on).unwrap();
        let tab = std::thread::scope(|scope| {
            let open = scope.spawn(|| open(&me, on));
            while !open.is_finished() && !live.on_ui(|| ui(|u| u.opening > 0)) {
                std::thread::yield_now();
            }
            std::thread::sleep(Duration::from_millis(ms));
            live.engine.set_choices(off).unwrap();
            assert!(!live.engine.runs_with_other(off), "{ms} ms");
            open.join().unwrap()
        });
        assert!(!checks(tab) && !live.engine.runs_with_other(off), "{ms} ms");
        live.engine.stop_identity(&me, Duration::ZERO).unwrap();
    }

    // A window a page opens has the user's choices, not its opener's.
    live.engine.set_choices(on).unwrap();
    let tab = open(&me, on);
    assert!(checks(tab), "the environment started with it");
    *lock(&live.engine.shared.choices) = Some(off);
    live.eval_with(tab, "(window.open('about:blank'), 1)", true);
    let popup = live.wait("the window", || live.engine.tabs().unwrap().into_iter().find(|t| t.opener == Some(tab))).id;
    assert!(checks(tab) && !checks(popup));
    live.engine.set_choices(off).unwrap();
    assert!(!checks(tab) && !checks(popup));
    live.stop();
}

/// A certificate nobody trusts.
fn tls_config() -> Arc<rustls::ServerConfig> {
    let key = rcgen::generate_simple_self_signed(vec!["localhost".to_string()]).unwrap();
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(
            vec![key.cert.der().clone()],
            rustls::pki_types::PrivateKeyDer::Pkcs8(key.signing_key.serialize_der().into()),
        )
        .unwrap();
    Arc::new(config)
}

/// A TLS server with a certificate nobody trusts.
fn tls_server() -> u16 {
    let config = tls_config();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for conn in listener.incoming().flatten() {
            let config = Arc::clone(&config);
            std::thread::spawn(move || {
                let Ok(session) = rustls::ServerConnection::new(config) else { return };
                let mut stream = rustls::StreamOwned::new(session, conn);
                let mut buf = [0u8; 2048];
                if stream.read(&mut buf).is_ok() {
                    let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nsecret");
                }
            });
        }
    });
    port
}
