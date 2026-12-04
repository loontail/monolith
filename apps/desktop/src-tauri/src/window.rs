//! The main window. Its config lives in tauri.conf.json with `create: false`; it is built
//! here so the webview gets Monolith's navigation, new-window and download policies and
//! its own data folder. WebView2's browser accelerator keys are off
//! (Ctrl+F find, Ctrl+P print, Ctrl+R / F5 reload, Ctrl+G, zoom, F12 ...), so these keys
//! reach the page and the terminal; devtools exist in debug builds only. Its form autofill is
//! off, so nothing typed is written to the webview's own files. Its WebView2 environment is made
//! here, so that crash reports stay on this computer (`main_environment`). The viewer frames'
//! handler goes on the same webview (viewproto.rs). While the window is hidden in the tray
//! the webview is invisible too (`set_webview_visible`, tray.rs), and every new taskbar button gets
//! its overlay again (`taskbar_button`). A page whose process ended is loaded again (`page_process`):
//! the app may be in the tray for days, and a page that is gone would say nothing any more.
//!
//! The window is built hidden, put where it was (window_state.rs), given the system's material
//! (where there is one), the user's theme and its ground, with a page that starts in that theme
//! (look.rs), and then shown: nothing of it flashes. Once its page has loaded, the material shows
//! where the page lets it (the glass); a load that starts covers it with the ground again.

use std::path::PathBuf;
use std::sync::Arc;

use anyhow::Context;
use tauri::webview::{NewWindowResponse, PageLoadEvent};
use tauri::{App, AppHandle, Manager, WebviewWindow, WebviewWindowBuilder};

use crate::ipc::AppState;
use crate::look::{Look, Under};
use crate::shells::ShellHost;
use crate::{fsproto, navigation, notifications, viewproto, window_state};

pub const MAIN_LABEL: &str = "main";
/// The main window's title (tauri.conf.json); a second instance finds the window by it.
pub const MAIN_TITLE: &str = "Monolith";

pub fn create_main(app: &App, data_dir: PathBuf, viewers: &Arc<viewproto::ViewerHost>) -> anyhow::Result<()> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_LABEL)
        .cloned()
        .context("tauri.conf.json has no window labelled \"main\"")?;
    // The Vite dev server is an allowed origin only in development builds (`tauri dev`).
    let dev_url = if cfg!(dev) { app.config().build.dev_url.clone() } else { None };
    // The viewer pages may be framed by the app origin only (and the dev server in `tauri dev`).
    let pages = Arc::new(viewproto::Pages::embedded(&fsproto::origins(app.config().build.dev_url.as_ref())));
    let viewers = Arc::clone(viewers);

    let store = Arc::clone(&app.state::<AppState>().store);
    let look = Look::read(&store);
    let mut under = Under::ask();
    let kept = window_state::load(&store, &window_state::screens(app.handle()));

    let builder = WebviewWindowBuilder::from_config(app.handle(), &config)?
        .visible(false)
        // Transparent only where the system's material will be under it: elsewhere (Windows 10) it is
        // the opaque window it always was.
        .transparent(under.material())
        .theme(look.theme())
        .initialization_script(look.script(&under));
    // macOS: the viewer origin's handler goes on the webview's configuration, which exists only
    // before the webview does.
    #[cfg(target_os = "macos")]
    let builder = {
        let mtm = objc2::MainThreadMarker::new().context("the main window is made on the main thread")?;
        builder.with_webview_configuration(viewer_frames::configuration(mtm, Arc::clone(&pages)))
    };
    #[cfg(windows)]
    let builder = builder.with_environment(main_environment::create(&data_dir)?);
    let window = builder
        .on_navigation(move |url| {
            let allowed = navigation::is_allowed(url, dev_url.as_ref()) || frame_navigation(url);
            if !allowed {
                tracing::warn!(scheme = url.scheme(), host = url.host_str().unwrap_or(""), "navigation blocked");
            }
            allowed
        })
        .on_new_window(|url, _features| {
            tracing::warn!(scheme = url.scheme(), host = url.host_str().unwrap_or(""), "new window blocked");
            NewWindowResponse::Deny
        })
        .on_download(|_webview, _event| {
            tracing::warn!("download blocked");
            false
        })
        .on_page_load(|window, load| {
            let started = load.event() == PageLoadEvent::Started;
            if started {
                page_gone(window.app_handle());
            }
            crate::look::page_drawn(window.app_handle(), !started);
        })
        .devtools(cfg!(debug_assertions))
        // WebView2 keeps what is typed into plain text fields in its own database on disk,
        // `autocomplete="off"` or not: a token in a URL or an argument must not
        // get there. Passwords are never saved (WebView2's default).
        .general_autofill_enabled(false)
        .data_directory(data_dir)
        .build()
        .context("cannot create the main window")?;
    let app = window.app_handle().clone();
    window
        .with_webview(move |webview| {
            disable_browser_keys(&webview);
            follow_page_process(&webview, app);
            // The viewer frames' origin, answered by our own handler (viewproto.rs).
            viewproto::install(&webview, pages, &viewers);
        })
        .context("cannot reach the main webview")?;
    #[cfg(windows)]
    taskbar_button::follow(&window);
    let restored = window_state::restore(&window, kept).context("cannot place the main window")?;
    under.put(&window);
    look.paint(&window, &under);
    window.app_handle().manage(under);
    window.show().context("cannot show the main window")?;
    window_state::shown(&window, restored);
    Ok(())
}

/// macOS: wry asks the same question for every frame, so a viewer frame's own pages (and the HTML
/// view's nested document) are allowed here too; Windows asks for them apart
/// (`FrameNavigationStarting`, `viewproto::frame_may_navigate`). The top document cannot be sent
/// there by a frame (the frames are sandboxed without top navigation), and a viewer page without a
/// parent does nothing.
fn frame_navigation(url: &tauri::Url) -> bool {
    cfg!(target_os = "macos") && viewproto::frame_may_navigate(url.as_str())
}

/// The page is gone (another is loaded, or its process ended), and what it held with it: the edits
/// in its editors, the views of the shells, the folder watches of its trees and files, the Git
/// watches of its Git tabs.
fn page_gone(app: &AppHandle) {
    notifications::page_gone(app);
    if let Some(shells) = app.try_state::<Arc<ShellHost>>() {
        shells.views_gone();
    }
    if let Some(ws) = app.try_state::<Arc<monolith_workspace::Workspace>>() {
        ws.unwatch_all();
    }
    if let Some(git) = app.try_state::<Arc<crate::git::registry::GitView>>() {
        crate::git::watch::page_gone(&git);
    }
}

/// How often a page whose process ended is loaded again: a page that fails again and again would
/// otherwise start over for ever. Pure, so the rule is tested.
#[derive(Debug, Default)]
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
struct Reloads {
    recent: std::collections::VecDeque<std::time::Instant>,
}

impl Reloads {
    const MOST: usize = 3;
    const WITHIN: std::time::Duration = std::time::Duration::from_secs(60);

    #[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
    fn may(&mut self, now: std::time::Instant) -> bool {
        while self.recent.front().is_some_and(|at| now.saturating_duration_since(*at) >= Reloads::WITHIN) {
            self.recent.pop_front();
        }
        let may = self.recent.len() < Reloads::MOST;
        if may {
            self.recent.push_back(now);
        }
        may
    }
}

/// What happens when a process of the main webview ends. Runs on the UI thread.
#[cfg(windows)]
fn follow_page_process(webview: &tauri::webview::PlatformWebview, app: AppHandle) {
    if let Err(e) = page_process::follow(webview, app) {
        tracing::warn!(error = %e, "cannot follow the page's process; a page that ends stays away");
    }
}

/// macOS: WebKit reports the page's process to the app's builder (`page_process_ended`).
#[cfg(target_os = "macos")]
fn follow_page_process(_webview: &tauri::webview::PlatformWebview, _app: AppHandle) {}

/// Not ported yet: a page whose process ended stays as it is, and the log says so.
#[cfg(not(any(windows, target_os = "macos")))]
fn follow_page_process(_webview: &tauri::webview::PlatformWebview, _app: AppHandle) {
    tracing::warn!("following the page's process is not ported to this platform yet");
}

/// macOS: the main webview's WebContent process ended (a crash, out of memory). The page is loaded
/// again and attaches to the chats and shells that go on without it; a page that ends again and
/// again leaves the window without a page, so the user is asked as on Windows.
#[cfg(target_os = "macos")]
pub fn page_process_ended(webview: &tauri::Webview) {
    static RELOADS: std::sync::Mutex<Reloads> =
        std::sync::Mutex::new(Reloads { recent: std::collections::VecDeque::new() });
    if webview.label() != MAIN_LABEL {
        return;
    }
    let app = webview.app_handle();
    page_gone(app);
    let may = RELOADS.lock().unwrap_or_else(std::sync::PoisonError::into_inner).may(std::time::Instant::now());
    if !may {
        tracing::error!("the page's process ends again and again; the page stays away");
        crate::quit::window_lost(app);
        return;
    }
    tracing::error!("the page's process ended; the page is loaded again");
    if let Err(e) = webview.reload() {
        tracing::error!(error = %e, "cannot load the page again");
        crate::quit::window_lost(app);
    }
}

/// WebView2 says when a process of the main webview ends. The page's own (a crash, out of memory):
/// the page is loaded again and attaches to the chats and shells that go on without it. The
/// browser's, or a page that ends again and again: the window has no page any more, so the user is
/// asked whether the app ends (quit.rs). The others (graphics, network, a viewer's frame) WebView2
/// starts again.
#[cfg(windows)]
mod page_process {
    use std::time::Instant;

    use tauri::AppHandle;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE,
    };
    use webview2_com::ProcessFailedEventHandler;

    pub fn follow(webview: &tauri::webview::PlatformWebview, app: AppHandle) -> windows::core::Result<()> {
        let mut reloads = super::Reloads::default();
        let handler = ProcessFailedEventHandler::create(Box::new(move |core, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            // SAFETY: writes the out-parameter.
            unsafe { args.ProcessFailedKind(&mut kind) }?;
            match kind {
                COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED => {
                    super::page_gone(&app);
                    let Some(core) = core.filter(|_| reloads.may(Instant::now())) else {
                        tracing::error!("the page's process ends again and again; the page stays away");
                        crate::quit::window_lost(&app);
                        return Ok(());
                    };
                    tracing::error!("the page's process ended; the page is loaded again");
                    // SAFETY: a COM call on the webview the event is about, on its thread.
                    unsafe { core.Reload() }?;
                }
                COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED => {
                    tracing::error!("the browser process of the main window ended");
                    super::page_gone(&app);
                    crate::quit::window_lost(&app);
                }
                COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE => {
                    tracing::warn!("the page does not respond");
                }
                other => tracing::warn!(kind = other.0, "a process of the main webview ended"),
            }
            Ok(())
        }));
        let mut token = 0i64;
        // SAFETY: COM calls on the WebView2 objects tauri hands us, on the thread that owns them; the
        // handler runs there too.
        unsafe { webview.controller().CoreWebView2()?.add_ProcessFailed(&handler, &mut token) }
    }
}

/// Shows or hides the page of the main window: hidden, its `visibilityState` says so, so what
/// polls for a view on screen stops, and WebView2 paints nothing. The window itself is tray.rs's.
pub fn set_webview_visible(window: &WebviewWindow, visible: bool) {
    let asked = window.with_webview(move |webview| page_visible(&webview, visible));
    if let Err(e) = asked {
        tracing::warn!(error = %e, "cannot reach the main webview");
    }
}

#[cfg(windows)]
fn page_visible(webview: &tauri::webview::PlatformWebview, visible: bool) {
    // SAFETY: a COM call on the controller tauri hands us, on the thread that owns it.
    if let Err(e) = unsafe { webview.controller().SetIsVisible(visible) } {
        tracing::warn!(error = %e, visible, "cannot show or hide the page");
    }
}

/// macOS: WebKit follows its window, so a page in a hidden window says it is hidden by itself.
#[cfg(target_os = "macos")]
fn page_visible(_webview: &tauri::webview::PlatformWebview, _visible: bool) {}

/// Not ported yet: the page goes on as if it were on screen, and the log says so.
#[cfg(not(any(windows, target_os = "macos")))]
fn page_visible(_webview: &tauri::webview::PlatformWebview, visible: bool) {
    tracing::warn!(visible, "showing and hiding the page is not ported to this platform yet");
}

/// What Explorer says to the main window. Windows drops the taskbar button's overlay with the button
/// (a hidden window has none) and says when a new one is there (`TaskbarButtonCreated`); only from
/// then on it takes an overlay. When Explorer starts (again), the tray icon comes back as it was
/// drawn last (`TaskbarCreated`), and may have changed since.
#[cfg(windows)]
mod taskbar_button {
    use std::sync::LazyLock;
    use std::time::Duration;

    use tauri::{AppHandle, Manager, WebviewWindow};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{RegisterWindowMessageW, WM_NCDESTROY};
    use windows::core::w;

    /// Any number that is ours ("MTbB").
    const SUBCLASS: usize = 0x4d54_6242;

    /// How long the tray icon takes to come back after Explorer says it is there: the icon's own
    /// window hears the same message, before or after this one.
    const ICON_IS_BACK: Duration = Duration::from_secs(1);

    /// The message Explorer sends for a new button.
    // SAFETY: registers (or finds) a message by name.
    static BUTTON: LazyLock<u32> = LazyLock::new(|| unsafe { RegisterWindowMessageW(w!("TaskbarButtonCreated")) });
    /// The message Explorer sends to every window when its taskbar is there.
    // SAFETY: as above.
    static TASKBAR: LazyLock<u32> = LazyLock::new(|| unsafe { RegisterWindowMessageW(w!("TaskbarCreated")) });

    /// Draws the overlay again whenever the window has a new taskbar button, and the tray icon
    /// whenever there is a new taskbar. On the UI thread.
    pub fn follow(window: &WebviewWindow) {
        let hwnd = HWND(crate::ipc::folders::window_handle(window) as *mut std::ffi::c_void);
        if hwnd.is_invalid() {
            tracing::warn!("the main window has no handle; its taskbar count is not drawn again");
            return;
        }
        let app = Box::into_raw(Box::new(window.app_handle().clone()));
        // SAFETY: the window belongs to this thread; the handle is freed with WM_NCDESTROY.
        if !unsafe { SetWindowSubclass(hwnd, Some(watch), SUBCLASS, app as usize) }.as_bool() {
            // SAFETY: the subclass was not installed, so the box is still ours.
            drop(unsafe { Box::from_raw(app) });
            tracing::warn!("cannot follow the taskbar button; its count is not drawn again");
        }
    }

    unsafe extern "system" fn watch(
        hwnd: HWND,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        data: usize,
    ) -> LRESULT {
        // A message that could not be registered is 0 (WM_NULL), which is nobody's.
        if message != 0 && (message == *BUTTON || message == *TASKBAR) {
            // SAFETY: `data` is the box of `follow`, freed only below.
            let app = unsafe { &*(data as *const AppHandle) }.clone();
            let button = message == *BUTTON;
            // Not from inside this message: the window may be in the middle of another call.
            drop(tauri::async_runtime::spawn(async move {
                if button {
                    crate::notifications::redraw_overlay(&app);
                } else {
                    tokio::time::sleep(ICON_IS_BACK).await;
                    crate::tray::redraw(&app);
                }
            }));
        } else if message == WM_NCDESTROY {
            // SAFETY: the last message of the window; the box is freed once, after the subclass.
            unsafe {
                let _ = RemoveWindowSubclass(hwnd, Some(watch), SUBCLASS);
                drop(Box::from_raw(data as *mut AppHandle));
            }
        }
        // SAFETY: the message goes on as it came.
        unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
    }
}

/// The main window's WebView2 environment: WebView2 sends crash data to Microsoft by itself unless
/// the environment's `IsCustomCrashReportingEnabled` is TRUE, and neither wry nor Tauri can set it.
/// So it is made here, with wry's own defaults otherwise, and handed over (`with_environment`).
/// Crash dumps stay in the data folder; nothing sends them.
#[cfg(windows)]
mod main_environment {
    use std::path::Path;
    use std::sync::mpsc;

    use anyhow::Context;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        CreateCoreWebView2EnvironmentWithOptions, ICoreWebView2Environment, ICoreWebView2Environment11,
        ICoreWebView2EnvironmentOptions,
    };
    use webview2_com::{
        CoreWebView2EnvironmentOptions, CreateCoreWebView2EnvironmentCompletedHandler, take_pwstr, wait_with_pump,
    };
    use windows::Win32::Globalization::{
        GetUserDefaultUILanguage, LCIDToLocaleName, LOCALE_ALLOW_NEUTRAL_NAMES, MAX_LOCALE_NAME,
    };
    use windows::Win32::System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx};
    use windows::core::{HSTRING, Interface, PCWSTR, PWSTR};

    use crate::webview_env;

    /// wry's defaults (`InnerWebView::create_environment`; webview_env.rs pins the version), and
    /// no crash uploads.
    pub(super) fn options() -> ICoreWebView2EnvironmentOptions {
        let options = CoreWebView2EnvironmentOptions::default();
        // SAFETY: plain setters on an object no one else has yet.
        unsafe {
            options.set_additional_browser_arguments(webview_env::main_arguments());
            options.set_are_browser_extensions_enabled(false);
            options.set_language(ui_language());
            // Crash dumps stay in the data folder; nothing is uploaded.
            options.set_is_custom_crash_reporting_enabled(true);
        }
        options.into()
    }

    /// The user's UI language, as wry asks for it.
    fn ui_language() -> String {
        let mut name = [0u16; MAX_LOCALE_NAME as usize];
        // SAFETY: the buffer outlives the call, which writes at most its length.
        unsafe { LCIDToLocaleName(u32::from(GetUserDefaultUILanguage()), Some(&mut name), LOCALE_ALLOW_NEUTRAL_NAMES) };
        let end = name.iter().position(|c| *c == 0).unwrap_or(name.len());
        String::from_utf16_lossy(&name[..end])
    }

    /// Makes the environment on `data_dir`. Runs on the UI thread and pumps its messages until it
    /// is there, like wry does.
    pub(super) fn create(data_dir: &Path) -> anyhow::Result<ICoreWebView2Environment> {
        let (tx, rx) = mpsc::channel();
        let handler = CreateCoreWebView2EnvironmentCompletedHandler::create(Box::new(move |hr, env| {
            // The receiver waits below.
            let _ = tx.send(hr.map(|()| env));
            Ok(())
        }));
        // SAFETY: the UI thread's apartment (already there when S_FALSE); the folder, the options
        // and the handler outlive the call.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            CreateCoreWebView2EnvironmentWithOptions(
                PCWSTR::null(),
                &HSTRING::from(data_dir.as_os_str()),
                &options(),
                &handler,
            )
        }
        .context("cannot create the main webview's environment")?;
        let env = wait_with_pump(rx)
            .context("the main webview's environment did not come")?
            .context("cannot create the main webview's environment")?
            .context("WebView2 gave no environment")?;
        check_reports(&env, data_dir);
        Ok(env)
    }

    /// Says when the crash dumps would not be in the data folder (an administrator's policy can
    /// move it).
    fn check_reports(env: &ICoreWebView2Environment, data_dir: &Path) {
        let folder = env.cast::<ICoreWebView2Environment11>().and_then(|env| {
            let mut path = PWSTR::null();
            // SAFETY: writes a string that `take_pwstr` frees.
            unsafe { env.FailureReportFolderPath(&mut path) }.map(|()| take_pwstr(path))
        });
        match folder {
            Ok(folder) if inside(&folder, data_dir) => {
                tracing::debug!("the main webview keeps its crash reports in the data folder");
            }
            Ok(_) => tracing::warn!("the main webview's crash reports are outside the data folder"),
            Err(e) => tracing::warn!(error = %e, "cannot tell where the main webview's crash reports are"),
        }
    }

    /// `folder` is `dir` or below it (Windows paths: case does not matter).
    pub(super) fn inside(folder: &str, dir: &Path) -> bool {
        let lower = |p: &Path| Path::new(&p.to_string_lossy().to_lowercase()).to_path_buf();
        lower(Path::new(folder)).starts_with(lower(dir))
    }
}

/// Turns WebView2's browser accelerator keys off (runs on the UI thread).
#[cfg(windows)]
fn disable_browser_keys(webview: &tauri::webview::PlatformWebview) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
    use windows::core::Interface;
    // SAFETY: COM calls on the WebView2 objects tauri hands us, on the thread that owns them.
    let result = unsafe {
        webview
            .controller()
            .CoreWebView2()
            .and_then(|core| core.Settings())
            .and_then(|settings| settings.cast::<ICoreWebView2Settings3>())
            .and_then(|settings| settings.SetAreBrowserAcceleratorKeysEnabled(false))
    };
    match result {
        Ok(()) => tracing::debug!("browser accelerator keys are off"),
        Err(e) => tracing::warn!(error = %e, "cannot turn the browser accelerator keys off"),
    }
}

#[cfg(not(windows))]
fn disable_browser_keys(_webview: &tauri::webview::PlatformWebview) {}

/// Why the viewer frames' handler could not be installed (`viewproto::install` reports
/// `noHandler` and the UI makes no frame).
#[derive(Debug, thiserror::Error)]
pub enum ViewerHandlerError {
    #[cfg(windows)]
    #[error("WebView2: {0}")]
    WebView2(String),
    /// There is no implementation on this platform yet (refused, never approximated).
    #[cfg(not(any(windows, target_os = "macos")))]
    #[error("viewer frames are not ported to this platform yet")]
    Unsupported,
}

/// Answers the viewer origin on this webview and keeps its frames on it
/// (what is served and allowed is viewproto.rs's). Runs on the UI thread.
#[cfg(windows)]
pub fn install_viewer_handler(
    webview: &tauri::webview::PlatformWebview,
    pages: Arc<viewproto::Pages>,
) -> Result<(), ViewerHandlerError> {
    viewer_frames::install(webview, pages)
}

/// macOS: the viewer origin's handler is on the webview's configuration already
/// (`viewer_frames::configuration`), so there is nothing to install on the webview.
#[cfg(target_os = "macos")]
pub fn install_viewer_handler(
    _webview: &tauri::webview::PlatformWebview,
    _pages: Arc<viewproto::Pages>,
) -> Result<(), ViewerHandlerError> {
    Ok(())
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn install_viewer_handler(
    _webview: &tauri::webview::PlatformWebview,
    _pages: Arc<viewproto::Pages>,
) -> Result<(), ViewerHandlerError> {
    Err(ViewerHandlerError::Unsupported)
}

/// macOS: the viewer origin answered by a WebKit scheme handler of our own on the main webview's
/// configuration, not by a Tauri protocol, so Tauri classifies IPC from it as remote, which the ACL
/// refuses (as on Windows, where WebView2's own handler serves it). What is served is viewproto.rs's.
#[cfg(target_os = "macos")]
mod viewer_frames {
    use std::sync::Arc;

    use objc2::rc::Retained;
    use objc2::runtime::ProtocolObject;
    use objc2::{AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
    use objc2_foundation::{NSData, NSDictionary, NSHTTPURLResponse, NSObject, NSObjectProtocol, NSString, ns_string};
    use objc2_web_kit::{WKURLSchemeHandler, WKURLSchemeTask, WKWebView, WKWebViewConfiguration};

    use crate::viewproto::{Pages, SCHEME, Served};

    pub struct Ivars {
        pages: Arc<Pages>,
    }

    define_class!(
        // SAFETY: NSObject may be subclassed; no Drop.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "MonolithViewerScheme"]
        #[ivars = Ivars]
        pub struct ViewerScheme;

        unsafe impl NSObjectProtocol for ViewerScheme {}

        unsafe impl WKURLSchemeHandler for ViewerScheme {
            #[unsafe(method(webView:startURLSchemeTask:))]
            fn start(&self, _web_view: &WKWebView, task: &ProtocolObject<dyn WKURLSchemeTask>) {
                self.serve(task);
            }

            /// Every answer is given at once (the pages are in the binary): nothing to stop.
            #[unsafe(method(webView:stopURLSchemeTask:))]
            fn stop(&self, _web_view: &WKWebView, _task: &ProtocolObject<dyn WKURLSchemeTask>) {}
        }
    );

    impl ViewerScheme {
        fn new(mtm: MainThreadMarker, pages: Arc<Pages>) -> Retained<ViewerScheme> {
            let this = ViewerScheme::alloc(mtm).set_ivars(Ivars { pages });
            // SAFETY: NSObject's initializer.
            unsafe { msg_send![super(this), init] }
        }

        fn serve(&self, task: &ProtocolObject<dyn WKURLSchemeTask>) {
            // SAFETY: plain getters on the main thread, where WebKit calls the handler.
            let (uri, method, service_worker) = unsafe {
                let request = task.request();
                let uri = request.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
                let method = request.HTTPMethod().map_or_else(|| "GET".to_owned(), |m| m.to_string());
                let worker = request
                    .valueForHTTPHeaderField(ns_string!("Service-Worker"))
                    .is_some_and(|v| v.to_string() == "script");
                (uri, method, worker)
            };
            answer(task, &self.ivars().pages.serve(&method, &uri, service_worker));
        }
    }

    fn answer(task: &ProtocolObject<dyn WKURLSchemeTask>, served: &Served) {
        // SAFETY: plain calls on the main thread, on the task WebKit just handed over.
        unsafe {
            let Some(url) = task.request().URL() else { return };
            let keys: Vec<Retained<NSString>> = served.headers.iter().map(|(k, _)| NSString::from_str(k)).collect();
            let values: Vec<Retained<NSString>> = served.headers.iter().map(|(_, v)| NSString::from_str(v)).collect();
            let keys: Vec<&NSString> = keys.iter().map(|k| &**k).collect();
            let values: Vec<&NSString> = values.iter().map(|v| &**v).collect();
            let headers = NSDictionary::from_slices(&keys, &values);
            let Some(response) = NSHTTPURLResponse::initWithURL_statusCode_HTTPVersion_headerFields(
                NSHTTPURLResponse::alloc(),
                &url,
                isize::try_from(served.status).unwrap_or(500),
                Some(ns_string!("HTTP/1.1")),
                Some(&headers),
            ) else {
                return;
            };
            task.didReceiveResponse(&response);
            if !served.body.is_empty() {
                task.didReceiveData(&NSData::with_bytes(&served.body));
            }
            task.didFinish();
        }
    }

    /// A configuration for the main webview with the viewer origin's scheme handler on it (the
    /// configuration keeps the handler).
    pub fn configuration(mtm: MainThreadMarker, pages: Arc<Pages>) -> Retained<WKWebViewConfiguration> {
        // SAFETY: WebKit's own initializer, on the main thread.
        let config = unsafe { WKWebViewConfiguration::new(mtm) };
        let handler = ViewerScheme::new(mtm, pages);
        // SAFETY: a scheme of our own (not http, https, file or one WebKit keeps), set before any
        // webview uses the configuration.
        unsafe {
            config.setURLSchemeHandler_forURLScheme(
                Some(ProtocolObject::from_ref(&*handler)),
                &NSString::from_str(SCHEME),
            )
        };
        config
    }
}

#[cfg(windows)]
mod viewer_frames {
    use std::sync::Arc;

    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL, ICoreWebView2_22,
        ICoreWebView2Environment, ICoreWebView2WebResourceRequestedEventArgs,
    };
    use webview2_com::{NavigationStartingEventHandler, WebResourceRequestedEventHandler, take_pwstr};
    use windows::Win32::UI::Shell::SHCreateMemStream;
    use windows::core::{HSTRING, Interface, PWSTR};

    use crate::viewproto::{ORIGIN, Pages, SINKS, Served, frame_may_navigate, nothing};

    pub fn install(
        webview: &tauri::webview::PlatformWebview,
        pages: Arc<Pages>,
    ) -> Result<(), super::ViewerHandlerError> {
        install_handlers(webview, pages).map_err(|e| super::ViewerHandlerError::WebView2(e.to_string()))
    }

    fn install_handlers(webview: &tauri::webview::PlatformWebview, pages: Arc<Pages>) -> windows::core::Result<()> {
        // SAFETY: COM calls on the WebView2 objects tauri hands us, on the thread that owns
        // them (with_webview runs on the UI thread); the handler runs there too.
        unsafe {
            let core = webview.controller().CoreWebView2()?;
            // Frames, dedicated, shared and service workers: only the source-kinds filter
            // covers them all; without it a request from a shared worker would go to the
            // network (127.0.0.1), so there is no fallback to the old filter.
            let core22 = core.cast::<ICoreWebView2_22>()?;
            for origin in std::iter::once(ORIGIN).chain(SINKS) {
                core22.AddWebResourceRequestedFilterWithRequestSourceKinds(
                    &HSTRING::from(format!("{origin}/*")),
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                )?;
            }
            let env = webview.environment();
            let handler = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                respond(&env, &args, &pages);
                Ok(())
            }));
            let mut token = 0i64;
            core.add_WebResourceRequested(&handler, &mut token)?;

            // Frames go nowhere but the viewer origin, whatever the page's CSP says (in
            // `tauri dev` the Vite server sends it, not Tauri).
            let guard = NavigationStartingEventHandler::create(Box::new(|_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut uri = PWSTR::null();
                args.Uri(&mut uri)?;
                let uri = take_pwstr(uri);
                if !frame_may_navigate(&uri) {
                    args.SetCancel(true)?;
                    let scheme = uri.split(':').next().unwrap_or("");
                    tracing::warn!(scheme, "viewer frames: a frame navigation was blocked");
                }
                Ok(())
            }));
            let mut token = 0i64;
            core.add_FrameNavigationStarting(&guard, &mut token)?;
        }
        Ok(())
    }

    /// Answers a request for a claimed URI; every claimed URI gets an answer (a 404 at
    /// worst), because one without an answer would go to the network.
    unsafe fn respond(
        env: &ICoreWebView2Environment,
        args: &ICoreWebView2WebResourceRequestedEventArgs,
        pages: &Pages,
    ) {
        // SAFETY: see `install`.
        unsafe {
            let Ok(request) = args.Request() else { return };
            let mut uri = PWSTR::null();
            if request.Uri(&mut uri).is_err() {
                return;
            }
            let uri = take_pwstr(uri);
            if !Pages::claims(&uri) {
                return;
            }
            let served = served_for(&request, &uri, pages);
            if set(env, args, &served).is_err() {
                // A 404 with no body, the simplest answer there is.
                let _ = set(env, args, &nothing(404));
                tracing::warn!("viewer frames: an answer failed; sent a 404");
            }
        }
    }

    unsafe fn served_for(
        request: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2WebResourceRequest,
        uri: &str,
        pages: &Pages,
    ) -> Served {
        // SAFETY: see `install`.
        unsafe {
            let mut method = PWSTR::null();
            let method = if request.Method(&mut method).is_ok() { take_pwstr(method) } else { String::new() };
            let service_worker = request
                .Headers()
                .ok()
                .and_then(|h| {
                    let mut v = PWSTR::null();
                    h.GetHeader(&HSTRING::from("Service-Worker"), &mut v).ok()?;
                    Some(take_pwstr(v))
                })
                .is_some_and(|v| !v.is_empty());
            pages.serve(&method, uri, service_worker)
        }
    }

    unsafe fn set(
        env: &ICoreWebView2Environment,
        args: &ICoreWebView2WebResourceRequestedEventArgs,
        served: &Served,
    ) -> windows::core::Result<()> {
        // SAFETY: see `install`.
        unsafe {
            let mut headers = String::new();
            for (k, v) in &served.headers {
                headers.push_str(k);
                headers.push_str(": ");
                headers.push_str(v);
                headers.push_str("\r\n");
            }
            let stream = if served.body.is_empty() { None } else { SHCreateMemStream(Some(&served.body)) };
            let response = env.CreateWebResourceResponse(
                stream.as_ref(),
                i32::from(served.status),
                &HSTRING::from(served.reason()),
                &HSTRING::from(headers),
            )?;
            args.SetResponse(&response)
        }
    }
}

#[cfg(test)]
mod reload_tests {
    use std::time::{Duration, Instant};

    use super::Reloads;

    #[test]
    fn a_page_is_loaded_again_but_not_for_ever() {
        let start = Instant::now();
        let at = |seconds: u64| start + Duration::from_secs(seconds);
        let mut reloads = Reloads::default();
        assert!(reloads.may(at(0)) && reloads.may(at(1)) && reloads.may(at(2)));
        assert!(!reloads.may(at(3)), "it ends again and again");
        assert!(!reloads.may(at(59)));
        // The first of them is a minute old: one more try.
        assert!(reloads.may(at(60)));
        assert!(!reloads.may(at(60)));
        // A crash every now and then is always answered.
        for hour in 1..10 {
            assert!(reloads.may(at(hour * 3600)));
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    #![allow(clippy::unwrap_used)]

    use std::path::Path;

    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2EnvironmentOptions3, ICoreWebView2EnvironmentOptions6,
    };
    use webview2_com::take_pwstr;
    use windows::core::{BOOL, Interface, PWSTR};

    use super::main_environment::{inside, options};

    /// What WebView2 reads from the main window's options: no crash uploads, and otherwise wry's
    /// defaults.
    #[test]
    fn the_main_environment_uploads_no_crash_reports() {
        let options = options();
        let text = |read: &dyn Fn(*mut PWSTR) -> windows::core::Result<()>| {
            let mut p = PWSTR::null();
            read(&mut p).unwrap();
            take_pwstr(p)
        };
        // SAFETY: reads properties of an object of this test.
        unsafe {
            let mut custom = BOOL(0);
            let options3 = options.cast::<ICoreWebView2EnvironmentOptions3>().unwrap();
            options3.IsCustomCrashReportingEnabled(&mut custom).unwrap();
            assert!(custom.as_bool(), "crash data would go to Microsoft");
            let mut extensions = BOOL(1);
            let options6 = options.cast::<ICoreWebView2EnvironmentOptions6>().unwrap();
            options6.AreBrowserExtensionsEnabled(&mut extensions).unwrap();
            assert!(!extensions.as_bool());
            assert_eq!(text(&|p| options.AdditionalBrowserArguments(p)), crate::webview_env::main_arguments());
            let language = text(&|p| options.Language(p));
            assert!(language.len() >= 2 && !language.contains('\0'), "{language:?}");
        }
    }

    #[test]
    fn crash_reports_are_looked_for_inside_the_data_folder() {
        let dir = Path::new(r"C:\Data\webview");
        assert!(inside(r"c:\data\WebView\EBWebView\Crashpad\reports", dir));
        assert!(inside(r"C:\Data\webview", dir));
        assert!(!inside(r"C:\Data\webview2\EBWebView\Crashpad", dir));
        assert!(!inside(r"C:\Users\x\AppData\Local\CrashDumps", dir));
        assert!(!inside("", dir));
    }
}
