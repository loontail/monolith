//! The pane: a child HWND of the Tauri main window holding own WebView2 controllers, one per
//! tab, in an environment of their own. Every COM object lives on the main (STA) thread in
//! `ST`; other threads reach it through [`on_main`] and get JSON or plain values back.
//! Completion handlers run on the main thread and answer through channels, so nothing here
//! pumps messages or blocks the UI thread.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;
use std::result::Result;
use std::sync::Mutex;
use std::sync::mpsc::Sender;
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::*;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    BLACK_BRUSH, ClientToScreen, CombineRgn, CreateRectRgn, CreateRoundRectRgn, DeleteObject, GRAY_BRUSH,
    GetStockObject, HBRUSH, RGN_DIFF, SetWindowRgn,
};
use windows::Win32::System::Com::{IStream, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::KeyboardAndMouse::GetKeyState;
use windows::Win32::UI::Shell::SHCreateMemStream;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{BOOL, HSTRING, Interface, PCWSTR, PWSTR, w};

use crate::shared;

pub struct Tab {
    pub profile: String,
    pub inprivate: bool,
    pub popup_of: Option<u32>,
    pub controller: ICoreWebView2Controller,
    pub core: ICoreWebView2,
}

#[derive(Default)]
struct State {
    main: isize,
    container: isize,
    cover: isize,
    env: Option<ICoreWebView2Environment>,
    extra_envs: BTreeMap<String, ICoreWebView2Environment>,
    tabs: BTreeMap<u32, Tab>,
    next: u32,
    bounds: (i32, i32),
    receivers: Vec<ICoreWebView2DevToolsProtocolEventReceiver>,
}

thread_local! {
    static ST: RefCell<State> = RefCell::new(State::default());
}

/// Virtual keys the AcceleratorKeyPressed handler marks as handled (Monolith would forward
/// these chords to its own UI instead of the page).
pub static HANDLED_KEYS: Mutex<Vec<u32>> = Mutex::new(Vec::new());

fn hwnd(v: isize) -> HWND {
    HWND(v as *mut _)
}

/// Runs `f` on the main thread and waits for the value it sends (from `f` itself or from a
/// completion handler it installs).
pub fn on_main<T: Send + 'static>(f: impl FnOnce(Sender<T>) + Send + 'static) -> T {
    let (tx, rx) = std::sync::mpsc::channel();
    shared().app().run_on_main_thread(move || f(tx)).expect("run_on_main_thread");
    rx.recv_timeout(Duration::from_secs(90)).expect("main-thread call timed out")
}

/// [`on_main`] with a deadline: `None` when nothing came back in time (a hidden or
/// suspended webview may never answer a CDP call).
pub fn on_main_within<T: Send + 'static>(dur: Duration, f: impl FnOnce(Sender<T>) + Send + 'static) -> Option<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    shared().app().run_on_main_thread(move || f(tx)).expect("run_on_main_thread");
    rx.recv_timeout(dur).ok()
}

pub fn on_main_sync<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    on_main(move |tx| {
        let _ = tx.send(f());
    })
}

/// Reads a COM string out-parameter.
pub fn pw(f: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut p = PWSTR::null();
    match f(&mut p) {
        Ok(()) => take_pwstr(p),
        Err(e) => format!("<error {e}>"),
    }
}

fn get_bool(f: impl FnOnce(*mut BOOL) -> windows::core::Result<()>) -> Option<bool> {
    let mut b = BOOL(0);
    f(&mut b).ok().map(|_| b.as_bool())
}

unsafe extern "system" fn host_proc(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe { DefWindowProcW(h, m, w, l) }
}

fn register_class(name: PCWSTR, brush: HBRUSH) {
    let hinst = unsafe { GetModuleHandleW(None) }.expect("module handle");
    let cls = WNDCLASSEXW {
        cbSize: size_of::<WNDCLASSEXW>() as u32,
        lpfnWndProc: Some(host_proc),
        hInstance: hinst.into(),
        lpszClassName: name,
        hbrBackground: brush,
        ..Default::default()
    };
    unsafe { RegisterClassExW(&cls) };
}

/// Creates the pane's container: a child of the main window, above the Tauri webview's own
/// container (wry's `WRY_WEBVIEW`, which has no WS_CLIPSIBLINGS).
pub fn init_container(main: isize) {
    register_class(w!("S8PaneHost"), HBRUSH(unsafe { GetStockObject(BLACK_BRUSH) }.0));
    register_class(w!("S8Cover"), HBRUSH(unsafe { GetStockObject(GRAY_BRUSH) }.0));
    let hinst = unsafe { GetModuleHandleW(None) }.expect("module handle");
    let h = unsafe {
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            w!("S8PaneHost"),
            w!(""),
            WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
            0,
            0,
            10,
            10,
            Some(hwnd(main)),
            None,
            Some(hinst.into()),
            None,
        )
    }
    .expect("pane container");
    unsafe {
        let _ = SetWindowPos(h, Some(HWND_TOP), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }
    ST.with(|s| {
        let mut s = s.borrow_mut();
        s.main = main;
        s.container = h.0 as isize;
    });
}

pub fn main_hwnd() -> isize {
    ST.with(|s| s.borrow().main)
}

pub fn container_hwnd() -> isize {
    ST.with(|s| s.borrow().container)
}

/// Places the container (physical px, client coordinates of the main window) and sizes
/// every controller to it.
pub fn layout(x: i32, y: i32, w: i32, h: i32) {
    let (container, ctrls) = ST.with(|s| {
        let mut s = s.borrow_mut();
        s.bounds = (w, h);
        (s.container, s.tabs.values().map(|t| t.controller.clone()).collect::<Vec<_>>())
    });
    unsafe {
        let _ = SetWindowPos(hwnd(container), Some(HWND_TOP), x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW);
    }
    for c in ctrls {
        unsafe {
            let _ = c.SetBounds(RECT { left: 0, top: 0, right: w, bottom: h });
        }
    }
}

pub fn show_container(show: bool) {
    let c = container_hwnd();
    unsafe {
        let _ = ShowWindow(hwnd(c), if show { SW_SHOWNA } else { SW_HIDE });
    }
}

pub fn main_show(cmd: &str) {
    let m = main_hwnd();
    let c = match cmd {
        "minimize" => SW_SHOWMINNOACTIVE,
        "restore" => SW_SHOWNOACTIVATE,
        _ => SW_SHOWNA,
    };
    unsafe {
        let _ = ShowWindow(hwnd(m), c);
    }
}

pub fn main_is_iconic() -> bool {
    let m = main_hwnd();
    unsafe { IsIconic(hwnd(m)) }.as_bool()
}

/// Moves the container without resizing it (off the client area and back).
pub fn move_container(x: i32, y: i32) {
    let c = container_hwnd();
    unsafe {
        let _ = SetWindowPos(hwnd(c), None, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    }
}

/// Turns web messages on for a tab (the control of the isolation check); applies to the
/// next navigation.
pub fn set_web_messages(id: u32, on: bool) -> Result<(), String> {
    let core = core_of(id).ok_or("no tab")?;
    unsafe { core.Settings().and_then(|s| s.SetIsWebMessageEnabled(on)) }.map_err(|e| e.to_string())
}

/// Takes rounded rectangles (container coordinates, physical px) out of the container's window;
/// none: the whole window again. `true` when the region was set.
pub fn set_holes(w: i32, h: i32, holes: &[(i32, i32, i32, i32, i32)]) -> bool {
    let c = hwnd(container_hwnd());
    unsafe {
        if holes.is_empty() {
            return SetWindowRgn(c, None, true) != 0;
        }
        let region = CreateRectRgn(0, 0, w, h);
        for &(x, y, hw, hh, r) in holes {
            let hole = CreateRoundRectRgn(x, y, x + hw + 1, y + hh + 1, 2 * r, 2 * r);
            let _ = CombineRgn(Some(region), Some(region), Some(hole), RGN_DIFF);
            let _ = DeleteObject(hole.into());
        }
        // On success the system owns the region.
        let set = SetWindowRgn(c, Some(region), true) != 0;
        if !set {
            let _ = DeleteObject(region.into());
        }
        set
    }
}

/// Whether the topmost window at a client point of the main window is the container or inside it.
pub fn pane_at(x: i32, y: i32) -> bool {
    unsafe {
        let mut p = POINT { x, y };
        let _ = ClientToScreen(hwnd(main_hwnd()), &mut p);
        let at = WindowFromPoint(p);
        let c = hwnd(container_hwnd());
        at == c || IsChild(c, at).as_bool()
    }
}

/// A topmost window of our own over the whole main window (occlusion check).
pub fn cover(on: bool) {
    let (main, old) = ST.with(|s| (s.borrow().main, s.borrow().cover));
    unsafe {
        if old != 0 {
            let _ = DestroyWindow(hwnd(old));
            ST.with(|s| s.borrow_mut().cover = 0);
        }
        if on {
            let mut r = RECT::default();
            let _ = GetWindowRect(hwnd(main), &mut r);
            let hinst = GetModuleHandleW(None).expect("module handle");
            if let Ok(h) = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                w!("S8Cover"),
                w!("cover"),
                WS_POPUP | WS_VISIBLE,
                r.left - 20,
                r.top - 20,
                r.right - r.left + 40,
                r.bottom - r.top + 40,
                None,
                None,
                Some(hinst.into()),
                None,
            ) {
                ST.with(|s| s.borrow_mut().cover = h.0 as isize);
            }
        }
    }
}

unsafe extern "system" fn collect_child(h: HWND, l: LPARAM) -> BOOL {
    let v = unsafe { &mut *(l.0 as *mut Vec<(isize, String)>) };
    let mut buf = [0u16; 128];
    let n = unsafe { GetClassNameW(h, &mut buf) };
    if unsafe { IsWindowVisible(h) }.as_bool() {
        v.push((h.0 as isize, String::from_utf16_lossy(&buf[..n.max(0) as usize])));
    }
    true.into()
}

/// The visible windows under the container (Chromium's, owned by the browser process).
pub fn child_windows() -> Vec<(isize, String)> {
    let mut v: Vec<(isize, String)> = Vec::new();
    unsafe {
        let _ = EnumChildWindows(Some(hwnd(container_hwnd())), Some(collect_child), LPARAM(&raw mut v as isize));
    }
    v
}

/// Posts a key press to the deepest visible Chromium window of the pane.
pub fn post_key(vk: u32) -> Option<String> {
    let kids = child_windows();
    let target = kids.iter().rev().find(|(_, c)| c.starts_with("Chrome_WidgetWin")).or(kids.last())?.clone();
    unsafe {
        let _ = PostMessageW(Some(hwnd(target.0)), WM_KEYDOWN, WPARAM(vk as usize), LPARAM(1));
        let _ = PostMessageW(Some(hwnd(target.0)), WM_KEYUP, WPARAM(vk as usize), LPARAM(0xC000_0001));
    }
    Some(target.1)
}

pub struct EnvSpec {
    pub udf: String,
    pub args: String,
    pub exclusive: bool,
    /// None: the pane's environment; Some: an extra one (exclusive-access and leak checks).
    pub key: Option<String>,
}

fn env_info(env: &ICoreWebView2Environment) -> Value {
    unsafe {
        let ver = pw(|p| env.BrowserVersionString(p));
        let udf = env.cast::<ICoreWebView2Environment7>().map(|e| pw(|p| e.UserDataFolder(p))).unwrap_or_default();
        let fr =
            env.cast::<ICoreWebView2Environment11>().map(|e| pw(|p| e.FailureReportFolderPath(p))).unwrap_or_default();
        json!({ "browserVersion": ver, "userDataFolder": udf, "failureReportFolder": fr })
    }
}

pub fn create_env(spec: EnvSpec, tx: Sender<Result<Value, String>>) {
    let options = CoreWebView2EnvironmentOptions::default();
    unsafe {
        options.set_additional_browser_arguments(spec.args.clone());
        options.set_language("en-US".into());
        options.set_allow_single_sign_on_using_os_primary_account(false);
        options.set_exclusive_user_data_folder_access(spec.exclusive);
        options.set_is_custom_crash_reporting_enabled(true);
        options.set_enable_tracking_prevention(true);
        options.set_are_browser_extensions_enabled(false);
    }
    let options: ICoreWebView2EnvironmentOptions = options.into();
    let t0 = Instant::now();
    let txh = tx.clone();
    let key = spec.key.clone();
    let handler = CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |hr, env| {
        let res = (|| -> Result<Value, String> {
            hr.map_err(|e| format!("environment: {e}"))?;
            let env = env.ok_or("no environment")?;
            let info = env_info(&env);
            if let Ok(env5) = env.cast::<ICoreWebView2Environment5>() {
                let k = key.clone();
                let h = BrowserProcessExitedEventHandler::create(Box::new(move |_, args| {
                    let mut kind = COREWEBVIEW2_BROWSER_PROCESS_EXIT_KIND::default();
                    let mut pid = 0u32;
                    if let Some(a) = args {
                        unsafe {
                            let _ = a.BrowserProcessExitKind(&mut kind);
                            let _ = a.BrowserProcessId(&mut pid);
                        }
                    }
                    shared().event("browserProcessExited", 0, json!({ "env": k, "kind": kind.0, "pid": pid }));
                    Ok(())
                }));
                let mut tok = 0i64;
                unsafe {
                    let _ = env5.add_BrowserProcessExited(&h, &mut tok);
                }
            }
            ST.with(|s| {
                let mut s = s.borrow_mut();
                match &key {
                    None => s.env = Some(env),
                    Some(k) => {
                        s.extra_envs.insert(k.clone(), env);
                    }
                }
            });
            Ok(json!({ "ms": t0.elapsed().as_millis() as u64, "info": info }))
        })();
        let _ = txh.send(res);
        Ok(())
    }));
    let r = unsafe {
        CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &HSTRING::from(spec.udf.as_str()), &options, &handler)
    };
    if let Err(e) = r {
        let _ = tx.send(Err(format!("CreateCoreWebView2EnvironmentWithOptions: {e}")));
    }
}

/// Drops an extra environment (the browser process exits once its webviews are closed).
pub fn drop_extra_env(key: &str) {
    ST.with(|s| s.borrow_mut().extra_envs.remove(key));
}

#[derive(Clone)]
pub struct TabSpec {
    pub profile: String,
    pub inprivate: bool,
    pub visible: bool,
    pub env_key: Option<String>,
    pub url: Option<String>,
}

type TabDone = Box<dyn FnOnce(Result<(u32, ICoreWebView2), String>)>;

fn create_tab_inner(spec: TabSpec, popup_of: Option<u32>, done: TabDone) {
    let done = Rc::new(RefCell::new(Some(done)));
    let finish = {
        let done = done.clone();
        move |r: Result<(u32, ICoreWebView2), String>| {
            if let Some(d) = done.borrow_mut().take() {
                d(r);
            }
        }
    };
    let (env, container, bounds) = ST.with(|s| {
        let s = s.borrow();
        let env = match &spec.env_key {
            None => s.env.clone(),
            Some(k) => s.extra_envs.get(k).cloned(),
        };
        (env, s.container, s.bounds)
    });
    let Some(env) = env else { return finish(Err("no environment".into())) };
    let finish2 = finish.clone();
    let r = (|| -> windows::core::Result<()> {
        let env10: ICoreWebView2Environment10 = env.cast()?;
        let opts = unsafe { env10.CreateCoreWebView2ControllerOptions() }?;
        unsafe {
            opts.SetProfileName(&HSTRING::from(spec.profile.as_str()))?;
            opts.SetIsInPrivateModeEnabled(spec.inprivate)?;
        }
        let spec2 = spec.clone();
        let handler = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(move |hr, ctrl| {
            let res = (|| -> Result<(u32, ICoreWebView2), String> {
                hr.map_err(|e| format!("controller: {e}"))?;
                let ctrl = ctrl.ok_or("no controller")?;
                let core = unsafe { ctrl.CoreWebView2() }.map_err(|e| e.to_string())?;
                configure(&core).map_err(|e| format!("settings: {e}"))?;
                unsafe {
                    let _ = ctrl.SetBounds(RECT { left: 0, top: 0, right: bounds.0, bottom: bounds.1 });
                    let _ = ctrl.SetIsVisible(spec2.visible);
                }
                let id = ST.with(|s| {
                    let mut s = s.borrow_mut();
                    s.next += 1;
                    let id = s.next;
                    s.tabs.insert(
                        id,
                        Tab {
                            profile: spec2.profile.clone(),
                            inprivate: spec2.inprivate,
                            popup_of,
                            controller: ctrl.clone(),
                            core: core.clone(),
                        },
                    );
                    id
                });
                wire(id, &ctrl, &core);
                if let Some(u) = &spec2.url {
                    unsafe {
                        let _ = core.Navigate(&HSTRING::from(u.as_str()));
                    }
                }
                Ok((id, core))
            })();
            finish2(res);
            Ok(())
        }));
        unsafe { env10.CreateCoreWebView2ControllerWithOptions(hwnd(container), &opts, &handler) }
    })();
    if let Err(e) = r {
        finish(Err(format!("CreateCoreWebView2ControllerWithOptions: {e}")));
    }
}

pub fn create_tab(spec: TabSpec, tx: Sender<Result<u32, String>>) {
    create_tab_inner(
        spec,
        None,
        Box::new(move |r| {
            let _ = tx.send(r.map(|(id, _)| id));
        }),
    );
}

/// The per-webview settings W4-08a needs (browser.md 2.2).
fn configure(core: &ICoreWebView2) -> windows::core::Result<()> {
    unsafe {
        let s = core.Settings()?;
        s.SetIsWebMessageEnabled(false)?;
        s.SetAreHostObjectsAllowed(false)?;
        s.SetAreDefaultScriptDialogsEnabled(false)?;
        s.SetIsStatusBarEnabled(false)?;
        s.SetAreDevToolsEnabled(true)?;
        if let Ok(s4) = s.cast::<ICoreWebView2Settings4>() {
            s4.SetIsPasswordAutosaveEnabled(false)?;
            s4.SetIsGeneralAutofillEnabled(false)?;
        }
        if let Ok(s6) = s.cast::<ICoreWebView2Settings6>() {
            s6.SetIsSwipeNavigationEnabled(false)?;
        }
    }
    Ok(())
}

pub fn settings_info(tab: u32) -> Value {
    let Some(core) = core_of(tab) else { return Value::Null };
    unsafe {
        let Ok(s) = core.Settings() else { return Value::Null };
        let s3 = s.cast::<ICoreWebView2Settings3>().ok();
        let s4 = s.cast::<ICoreWebView2Settings4>().ok();
        json!({
            "webMessage": get_bool(|b| s.IsWebMessageEnabled(b)),
            "hostObjects": get_bool(|b| s.AreHostObjectsAllowed(b)),
            "defaultScriptDialogs": get_bool(|b| s.AreDefaultScriptDialogsEnabled(b)),
            "statusBar": get_bool(|b| s.IsStatusBarEnabled(b)),
            "devTools": get_bool(|b| s.AreDevToolsEnabled(b)),
            "browserAcceleratorKeys": s3.and_then(|s3| get_bool(|b| s3.AreBrowserAcceleratorKeysEnabled(b))),
            "passwordAutosave": s4.as_ref().and_then(|s4| get_bool(|b| s4.IsPasswordAutosaveEnabled(b))),
            "generalAutofill": s4.as_ref().and_then(|s4| get_bool(|b| s4.IsGeneralAutofillEnabled(b))),
        })
    }
}

/// Spike safety net, not the product policy: the pane only ever loads loopback pages,
/// `about:` and `data:`. Anything else is cancelled before a request leaves, and vendor
/// sign-in hosts can never load (C2).
pub fn blocked_url(uri: &str) -> bool {
    let lower = uri.to_ascii_lowercase();
    if lower.starts_with("about:") || lower.starts_with("data:") {
        return false;
    }
    // Local-folder hosts (a folder mapping or our own handler) are answered inside
    // WebView2 and never resolve: `.test` is reserved (RFC 6761).
    if let Some(rest) = lower.strip_prefix("https://")
        && rest.split(['/', ':', '?', '#']).next().is_some_and(|h| h.ends_with(".monolith.test"))
    {
        return false;
    }
    let Some(rest) = lower.strip_prefix("http://").or_else(|| lower.strip_prefix("https://")) else {
        return true;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') {
        return true;
    }
    let host = if authority.starts_with('[') {
        authority.split(']').next().map(|h| format!("{h}]")).unwrap_or_default()
    } else {
        authority.split(':').next().unwrap_or("").to_string()
    };
    !(host == "127.0.0.1" || host == "localhost" || host.ends_with(".localhost") || host == "[::1")
}

fn wire(id: u32, ctrl: &ICoreWebView2Controller, core: &ICoreWebView2) {
    let mut tok = 0i64;
    unsafe {
        let h = NavigationStartingEventHandler::create(Box::new(move |_, args| {
            if let Some(a) = args {
                let uri = pw(|p| a.Uri(p));
                let user = get_bool(|b| a.IsUserInitiated(b));
                let mut nid = 0u64;
                let _ = a.NavigationId(&mut nid);
                let cancel = blocked_url(&uri);
                if cancel {
                    let _ = a.SetCancel(true);
                }
                shared().event(
                    "navigationStarting",
                    id,
                    json!({ "uri": uri, "user": user, "id": nid, "cancelled": cancel }),
                );
            }
            Ok(())
        }));
        let _ = core.add_NavigationStarting(&h, &mut tok);

        let h = NavigationStartingEventHandler::create(Box::new(move |_, args| {
            if let Some(a) = args {
                let uri = pw(|p| a.Uri(p));
                let cancel = blocked_url(&uri);
                if cancel {
                    let _ = a.SetCancel(true);
                }
                shared().event("frameNavigationStarting", id, json!({ "uri": uri, "cancelled": cancel }));
            }
            Ok(())
        }));
        let _ = core.add_FrameNavigationStarting(&h, &mut tok);

        let h = NavigationCompletedEventHandler::create(Box::new(move |_, args| {
            if let Some(a) = args {
                let ok = get_bool(|b| a.IsSuccess(b));
                let mut st = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                let _ = a.WebErrorStatus(&mut st);
                let mut nid = 0u64;
                let _ = a.NavigationId(&mut nid);
                shared().event("navigationCompleted", id, json!({ "ok": ok, "webErrorStatus": st.0, "id": nid }));
            }
            Ok(())
        }));
        let _ = core.add_NavigationCompleted(&h, &mut tok);

        let h = NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            let uri = pw(|p| a.Uri(p));
            let user = get_bool(|b| a.IsUserInitiated(b));
            shared().event("newWindowRequested", id, json!({ "uri": uri, "user": user }));
            if blocked_url(&uri) {
                let _ = a.SetHandled(true);
                return Ok(());
            }
            // A popup in the opener's environment and profile, so window.opener and the
            // profile's cookies carry over; shown on top of the opener.
            let Some((profile, inprivate)) =
                ST.with(|s| s.borrow().tabs.get(&id).map(|t| (t.profile.clone(), t.inprivate)))
            else {
                return Ok(());
            };
            let deferral = a.GetDeferral()?;
            let spec = TabSpec { profile, inprivate, visible: true, env_key: None, url: None };
            let t0 = Instant::now();
            create_tab_inner(
                spec,
                Some(id),
                Box::new(move |r| {
                    match r {
                        Ok((new_id, new_core)) => {
                            let set = a.SetNewWindow(&new_core);
                            let _ = a.SetHandled(true);
                            shared().event(
                                "popupCreated",
                                id,
                                json!({ "popup": new_id, "ms": t0.elapsed().as_millis() as u64, "setNewWindow": set.is_ok() }),
                            );
                        }
                        Err(e) => {
                            let _ = a.SetHandled(true);
                            shared().event("popupFailed", id, json!({ "error": e }));
                        }
                    }
                    let _ = deferral.Complete();
                }),
            );
            Ok(())
        }));
        let _ = core.add_NewWindowRequested(&h, &mut tok);

        let h = WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
            shared().event("windowCloseRequested", id, Value::Null);
            close_tab(id);
            Ok(())
        }));
        let _ = core.add_WindowCloseRequested(&h, &mut tok);

        let h = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let src = args.map(|a| pw(|p| a.Source(p))).unwrap_or_default();
            shared().event("webMessageReceived", id, json!({ "source": src }));
            Ok(())
        }));
        let _ = core.add_WebMessageReceived(&h, &mut tok);

        let h = PermissionRequestedEventHandler::create(Box::new(move |_, args| {
            if let Some(a) = args {
                let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                let _ = a.PermissionKind(&mut kind);
                let uri = pw(|p| a.Uri(p));
                let _ = a.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY);
                shared().event("permissionRequested", id, json!({ "kind": kind.0, "uri": uri, "answer": "deny" }));
            }
            Ok(())
        }));
        let _ = core.add_PermissionRequested(&h, &mut tok);

        let h = ScriptDialogOpeningEventHandler::create(Box::new(move |_, args| {
            if let Some(a) = args {
                let mut kind = COREWEBVIEW2_SCRIPT_DIALOG_KIND::default();
                let _ = a.Kind(&mut kind);
                let msg = pw(|p| a.Message(p));
                // Not accepted: the page sees a dismissed dialog.
                shared().event("scriptDialogOpening", id, json!({ "kind": kind.0, "message": msg }));
            }
            Ok(())
        }));
        let _ = core.add_ScriptDialogOpening(&h, &mut tok);

        let h = ProcessFailedEventHandler::create(Box::new(move |_, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(a) = args {
                let _ = a.ProcessFailedKind(&mut kind);
            }
            shared().event("processFailed", id, json!({ "kind": kind.0 }));
            Ok(())
        }));
        let _ = core.add_ProcessFailed(&h, &mut tok);

        let h = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            if let Some(a) = args {
                let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                let _ = a.KeyEventKind(&mut kind);
                let mut vk = 0u32;
                let _ = a.VirtualKey(&mut vk);
                let ctrl_down = GetKeyState(0x11) < 0;
                let shift_down = GetKeyState(0x10) < 0;
                let handled = HANDLED_KEYS.lock().unwrap().contains(&vk);
                if handled {
                    let _ = a.SetHandled(true);
                }
                shared().event(
                    "acceleratorKeyPressed",
                    id,
                    json!({ "kind": kind.0, "vk": vk, "ctrlKeyState": ctrl_down, "shiftKeyState": shift_down, "handled": handled }),
                );
            }
            Ok(())
        }));
        let _ = ctrl.add_AcceleratorKeyPressed(&h, &mut tok);

        let h = FocusChangedEventHandler::create(Box::new(move |_, _| {
            shared().event("gotFocus", id, Value::Null);
            Ok(())
        }));
        let _ = ctrl.add_GotFocus(&h, &mut tok);
        let h = FocusChangedEventHandler::create(Box::new(move |_, _| {
            shared().event("lostFocus", id, Value::Null);
            Ok(())
        }));
        let _ = ctrl.add_LostFocus(&h, &mut tok);

        let h = MoveFocusRequestedEventHandler::create(Box::new(move |_, args| {
            if let Some(a) = args {
                let mut reason = COREWEBVIEW2_MOVE_FOCUS_REASON::default();
                let _ = a.Reason(&mut reason);
                let _ = a.SetHandled(true);
                shared().event("moveFocusRequested", id, json!({ "reason": reason.0 }));
            }
            Ok(())
        }));
        let _ = ctrl.add_MoveFocusRequested(&h, &mut tok);
    }
}

fn tab_parts(id: u32) -> Option<(ICoreWebView2Controller, ICoreWebView2)> {
    ST.with(|s| s.borrow().tabs.get(&id).map(|t| (t.controller.clone(), t.core.clone())))
}

pub fn core_of(id: u32) -> Option<ICoreWebView2> {
    tab_parts(id).map(|(_, c)| c)
}

pub fn tabs() -> Vec<Value> {
    ST.with(|s| {
        s.borrow()
            .tabs
            .iter()
            .map(|(id, t)| json!({ "id": id, "profile": t.profile, "inPrivate": t.inprivate, "popupOf": t.popup_of }))
            .collect()
    })
}

pub fn set_visible(id: u32, visible: bool) -> bool {
    tab_parts(id).is_some_and(|(c, _)| unsafe { c.SetIsVisible(visible) }.is_ok())
}

/// Shows one tab and hides the others.
pub fn show_only(id: u32) {
    let all: Vec<(u32, ICoreWebView2Controller)> =
        ST.with(|s| s.borrow().tabs.iter().map(|(i, t)| (*i, t.controller.clone())).collect());
    for (i, c) in all {
        unsafe {
            let _ = c.SetIsVisible(i == id);
        }
    }
}

pub fn close_tab(id: u32) {
    let tab = ST.with(|s| s.borrow_mut().tabs.remove(&id));
    if let Some(t) = tab {
        unsafe {
            let _ = t.controller.Close();
        }
    }
}

pub fn close_all_tabs() {
    let ids: Vec<u32> = ST.with(|s| s.borrow().tabs.keys().copied().collect());
    for id in ids {
        close_tab(id);
    }
}

pub fn drop_env() {
    ST.with(|s| {
        let mut s = s.borrow_mut();
        s.receivers.clear();
        s.env = None;
    });
}

pub fn browser_pid(id: u32) -> u32 {
    let mut pid = 0u32;
    if let Some(c) = core_of(id) {
        unsafe {
            let _ = c.BrowserProcessId(&mut pid);
        }
    }
    pid
}

pub fn profile_info(id: u32) -> Value {
    let Some(core) = core_of(id) else { return Value::Null };
    unsafe {
        let Ok(p) = core.cast::<ICoreWebView2_13>().and_then(|c| c.Profile()) else { return Value::Null };
        json!({
            "name": pw(|x| p.ProfileName(x)),
            "inPrivate": get_bool(|b| p.IsInPrivateModeEnabled(b)),
            "path": pw(|x| p.ProfilePath(x)),
        })
    }
}

pub fn move_focus(id: u32) -> Result<(), String> {
    let (c, _) = tab_parts(id).ok_or("no tab")?;
    unsafe { c.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC) }.map_err(|e| e.to_string())
}

pub fn set_memory_target_low(id: u32, low: bool) -> Result<(), String> {
    let core = core_of(id).ok_or("no tab")?;
    let level =
        if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
    unsafe { core.cast::<ICoreWebView2_19>().and_then(|c| c.SetMemoryUsageTargetLevel(level)) }
        .map_err(|e| e.to_string())
}

pub fn try_suspend(id: u32, tx: Sender<Result<bool, String>>) {
    let Some(core) = core_of(id) else {
        let _ = tx.send(Err("no tab".into()));
        return;
    };
    let txe = tx.clone();
    let h = TrySuspendCompletedHandler::create(Box::new(move |hr, ok| {
        let _ = tx.send(hr.map(|_| ok).map_err(|e| e.to_string()));
        Ok(())
    }));
    if let Err(e) = unsafe { core.cast::<ICoreWebView2_3>().and_then(|c| c.TrySuspend(&h)) } {
        let _ = txe.send(Err(e.to_string()));
    }
}

pub fn resume(id: u32) -> Result<(), String> {
    let core = core_of(id).ok_or("no tab")?;
    unsafe { core.cast::<ICoreWebView2_3>().and_then(|c| c.Resume()) }.map_err(|e| e.to_string())
}

pub fn is_suspended(id: u32) -> Option<bool> {
    let core = core_of(id)?;
    let c3 = core.cast::<ICoreWebView2_3>().ok()?;
    get_bool(|b| unsafe { c3.IsSuspended(b) })
}

fn read_stream(s: &IStream) -> Result<Vec<u8>, String> {
    unsafe {
        let mut stat = STATSTG::default();
        s.Stat(&mut stat, STATFLAG_NONAME).map_err(|e| e.to_string())?;
        let size = stat.cbSize as usize;
        s.Seek(0, STREAM_SEEK_SET, None).map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; size];
        let mut read = 0u32;
        s.Read(buf.as_mut_ptr().cast(), size as u32, Some(&mut read)).ok().map_err(|e| e.to_string())?;
        buf.truncate(read as usize);
        Ok(buf)
    }
}

/// `CapturePreview` as PNG (the freeze-frame source).
pub fn capture_preview(id: u32, tx: Sender<Result<Vec<u8>, String>>) {
    let Some(core) = core_of(id) else {
        let _ = tx.send(Err("no tab".into()));
        return;
    };
    let Some(stream) = (unsafe { SHCreateMemStream(None) }) else {
        let _ = tx.send(Err("SHCreateMemStream".into()));
        return;
    };
    let s2 = stream.clone();
    let txe = tx.clone();
    let h = CapturePreviewCompletedHandler::create(Box::new(move |hr| {
        let _ = tx.send(hr.map_err(|e| e.to_string()).and_then(|_| read_stream(&s2)));
        Ok(())
    }));
    if let Err(e) = unsafe { core.CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG, &stream, &h) } {
        let _ = txe.send(Err(e.to_string()));
    }
}

fn cookie_manager(id: u32) -> Result<ICoreWebView2CookieManager, String> {
    let core = core_of(id).ok_or("no tab")?;
    unsafe { core.cast::<ICoreWebView2_2>().and_then(|c| c.CookieManager()) }.map_err(|e| e.to_string())
}

/// Adds a cookie through the cookie manager of the tab's profile. Values are synthetic.
pub fn add_cookie(
    id: u32,
    name: &str,
    value: &str,
    domain: &str,
    path: &str,
    expires: Option<f64>,
) -> Result<(), String> {
    let cm = cookie_manager(id)?;
    unsafe {
        let c = cm
            .CreateCookie(&HSTRING::from(name), &HSTRING::from(value), &HSTRING::from(domain), &HSTRING::from(path))
            .map_err(|e| format!("CreateCookie: {e}"))?;
        if let Some(t) = expires {
            c.SetExpires(t).map_err(|e| e.to_string())?;
        }
        cm.AddOrUpdateCookie(&c).map_err(|e| format!("AddOrUpdateCookie: {e}"))
    }
}

fn cookie_json(c: &ICoreWebView2Cookie) -> Value {
    unsafe {
        let mut expires = 0f64;
        let _ = c.Expires(&mut expires);
        let mut same = COREWEBVIEW2_COOKIE_SAME_SITE_KIND::default();
        let _ = c.SameSite(&mut same);
        json!({
            "name": pw(|p| c.Name(p)),
            "valueLen": pw(|p| c.Value(p)).len(),
            "domain": pw(|p| c.Domain(p)),
            "path": pw(|p| c.Path(p)),
            "expires": expires,
            "session": get_bool(|b| c.IsSession(b)),
            "httpOnly": get_bool(|b| c.IsHttpOnly(b)),
            "secure": get_bool(|b| c.IsSecure(b)),
            "sameSite": same.0,
        })
    }
}

/// Cookies the tab's profile would send to `uri` (empty `uri`: all of them).
pub fn get_cookies(id: u32, uri: String, tx: Sender<Result<Value, String>>) {
    let cm = match cookie_manager(id) {
        Ok(c) => c,
        Err(e) => {
            let _ = tx.send(Err(e));
            return;
        }
    };
    let txe = tx.clone();
    let h = GetCookiesCompletedHandler::create(Box::new(move |hr, list| {
        let r = (|| -> Result<Value, String> {
            hr.map_err(|e| e.to_string())?;
            let list = list.ok_or("no list")?;
            let mut n = 0u32;
            unsafe { list.Count(&mut n) }.map_err(|e| e.to_string())?;
            let mut out = Vec::new();
            for i in 0..n {
                if let Ok(c) = unsafe { list.GetValueAtIndex(i) } {
                    out.push(cookie_json(&c));
                }
            }
            Ok(Value::Array(out))
        })();
        let _ = tx.send(r);
        Ok(())
    }));
    if let Err(e) = unsafe { cm.GetCookies(&HSTRING::from(uri.as_str()), &h) } {
        let _ = txe.send(Err(e.to_string()));
    }
}

pub fn clear_cookies(id: u32, tx: Sender<Result<(), String>>) {
    let Some(core) = core_of(id) else {
        let _ = tx.send(Err("no tab".into()));
        return;
    };
    let txe = tx.clone();
    let h = ClearBrowsingDataCompletedHandler::create(Box::new(move |hr| {
        let _ = tx.send(hr.map_err(|e| e.to_string()));
        Ok(())
    }));
    let r = unsafe {
        core.cast::<ICoreWebView2_13>()
            .and_then(|c| c.Profile())
            .and_then(|p| p.cast::<ICoreWebView2Profile2>())
            .and_then(|p| p.ClearBrowsingData(COREWEBVIEW2_BROWSING_DATA_KINDS_COOKIES, &h))
    };
    if let Err(e) = r {
        let _ = txe.send(Err(e.to_string()));
    }
}

/// A DevTools Protocol call on the tab's page target, or on a flattened child session.
pub fn cdp_call(id: u32, session: Option<String>, method: String, params: String, tx: Sender<Result<String, String>>) {
    let Some(core) = core_of(id) else {
        let _ = tx.send(Err("no tab".into()));
        return;
    };
    let txe = tx.clone();
    let h = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |hr, json| {
        let _ = tx.send(match hr {
            Ok(()) => Ok(json),
            Err(e) => Err(format!("{e}: {json}")),
        });
        Ok(())
    }));
    let r = unsafe {
        match &session {
            None => {
                core.CallDevToolsProtocolMethod(&HSTRING::from(method.as_str()), &HSTRING::from(params.as_str()), &h)
            }
            Some(sid) => core.cast::<ICoreWebView2_11>().and_then(|c| {
                c.CallDevToolsProtocolMethodForSession(
                    &HSTRING::from(sid.as_str()),
                    &HSTRING::from(method.as_str()),
                    &HSTRING::from(params.as_str()),
                    &h,
                )
            }),
        }
    };
    if let Err(e) = r {
        let _ = txe.send(Err(e.to_string()));
    }
}

/// Subscribes a DevTools event receiver; events (any session) go to `Shared::cdp_events`.
pub fn cdp_subscribe(id: u32, name: String) -> Result<(), String> {
    let core = core_of(id).ok_or("no tab")?;
    let rec =
        unsafe { core.GetDevToolsProtocolEventReceiver(&HSTRING::from(name.as_str())) }.map_err(|e| e.to_string())?;
    let n = name.clone();
    let h = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
        if let Some(a) = args {
            let params = pw(|p| unsafe { a.ParameterObjectAsJson(p) });
            let session = a
                .cast::<ICoreWebView2DevToolsProtocolEventReceivedEventArgs2>()
                .ok()
                .map(|a2| pw(|p| unsafe { a2.SessionId(p) }))
                .filter(|s| !s.is_empty());
            let v: Value = serde_json::from_str(&params).unwrap_or(Value::String(params));
            let s = shared();
            s.cdp_events
                .lock()
                .unwrap()
                .push(json!({ "t": s.ms(), "tab": id, "method": n, "session": session, "params": v }));
        }
        Ok(())
    }));
    let mut tok = 0i64;
    unsafe { rec.add_DevToolsProtocolEventReceived(&h, &mut tok) }.map_err(|e| e.to_string())?;
    ST.with(|s| s.borrow_mut().receivers.push(rec));
    Ok(())
}

/// A script in every document of the tab before its own scripts (frames included).
pub fn add_start_script(id: u32, js: &str, tx: Sender<Result<(), String>>) {
    let Some(core) = core_of(id) else {
        let _ = tx.send(Err("no tab".into()));
        return;
    };
    let txe = tx.clone();
    let h = AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(move |hr, _| {
        let _ = tx.send(hr.map_err(|e| e.to_string()));
        Ok(())
    }));
    if let Err(e) = unsafe { core.AddScriptToExecuteOnDocumentCreated(&HSTRING::from(js), &h) } {
        let _ = txe.send(Err(e.to_string()));
    }
}

/// "Open in browser", option 1: WebView2's own folder mapping for a virtual host.
pub fn map_folder(id: u32, host: &str, folder: &str, kind: &str) -> Result<(), String> {
    let core = core_of(id).ok_or("no tab")?;
    let k = match kind {
        "allow" => COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW,
        "deny" => COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY,
        _ => COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS,
    };
    unsafe {
        core.cast::<ICoreWebView2_3>()
            .and_then(|c| c.SetVirtualHostNameToFolderMapping(&HSTRING::from(host), &HSTRING::from(folder), k))
    }
    .map_err(|e| e.to_string())
}

/// "Open in browser", option 2: our own handler for `https://<host>/*` per folder, and with
/// `block_others` a filter on `*` that refuses every other request of this tab.
pub fn install_file_server(
    id: u32,
    roots: Vec<(String, std::path::PathBuf)>,
    csp: Option<String>,
    block_others: bool,
) -> Result<(), String> {
    let core = core_of(id).ok_or("no tab")?;
    let env = ST.with(|s| s.borrow().env.clone()).ok_or("no environment")?;
    let c22: ICoreWebView2_22 = core.cast().map_err(|e| e.to_string())?;
    let all = COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;
    let kinds = COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL;
    unsafe {
        for (host, _) in &roots {
            c22.AddWebResourceRequestedFilterWithRequestSourceKinds(
                &HSTRING::from(format!("https://{host}/*")),
                all,
                kinds,
            )
            .map_err(|e| e.to_string())?;
        }
        if block_others {
            c22.AddWebResourceRequestedFilterWithRequestSourceKinds(&HSTRING::from("*"), all, kinds)
                .map_err(|e| e.to_string())?;
        }
    }
    let h = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let req = unsafe { args.Request() }?;
        let uri = pw(|p| unsafe { req.Uri(p) });
        let method = pw(|p| unsafe { req.Method(p) });
        let rest = uri.strip_prefix("https://").unwrap_or("");
        let (host, path) = match rest.find('/') {
            Some(i) => (&rest[..i], &rest[i..]),
            None => (rest, "/"),
        };
        let served = if let Some((_, root)) = roots.iter().find(|(h, _)| h == host) {
            let mut s = crate::localfs::serve(root, &method, path);
            s.headers.retain(|(k, _)| k != "Content-Security-Policy");
            if let Some(c) = &csp {
                s.headers.push(("Content-Security-Policy".into(), c.clone()));
            }
            shared().event(
                "fileServer",
                id,
                json!({ "host": host, "path": path, "status": s.status, "reason": s.reason }),
            );
            Some(s)
        } else if block_others {
            shared().event("blockedRequest", id, json!({ "uri": uri }));
            Some(crate::localfs::Served { status: 403, reason: "Forbidden".into(), headers: vec![], body: vec![] })
        } else {
            None
        };
        if let Some(s) = served {
            let mut hdrs = String::new();
            for (k, v) in &s.headers {
                hdrs.push_str(&format!("{k}: {v}\r\n"));
            }
            let stream = if s.body.is_empty() { None } else { unsafe { SHCreateMemStream(Some(&s.body)) } };
            let resp = unsafe {
                env.CreateWebResourceResponse(
                    stream.as_ref(),
                    i32::from(s.status),
                    &HSTRING::from(s.reason.as_str()),
                    &HSTRING::from(hdrs),
                )
            }?;
            unsafe { args.SetResponse(&resp) }?;
        }
        Ok(())
    }));
    let mut tok = 0i64;
    unsafe { core.add_WebResourceRequested(&h, &mut tok) }.map_err(|e| e.to_string())
}
