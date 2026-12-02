//! A page's developer tools with the real runtime: the runtime's own window, of the page's browser,
//! owned by the main window and beside it on its right; it follows the main window and closes with
//! its page.

use windows::Win32::Foundation::RECT;
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GW_OWNER, GetWindow, GetWindowRect, GetWindowThreadProcessId, SWP_NOACTIVATE, SWP_NOSIZE,
    SWP_NOZORDER, SetWindowPos,
};

use super::*;

unsafe extern "system" fn each(h: HWND, l: LPARAM) -> BOOL {
    // SAFETY: the list `windows_of` passes, for the length of the call.
    let list = unsafe { &mut *(l.0 as *mut Vec<HWND>) };
    list.push(h);
    BOOL(1)
}

/// The top-level windows of a process that show.
fn windows_of(pid: u32) -> Vec<HWND> {
    let mut all: Vec<HWND> = Vec::new();
    // SAFETY: the list outlives the call.
    unsafe { EnumWindows(Some(each), LPARAM(&raw mut all as isize)) }.unwrap();
    all.into_iter()
        .filter(|h| {
            let mut p = 0u32;
            // SAFETY: reads of a window.
            unsafe { GetWindowThreadProcessId(*h, Some(&mut p)) };
            // SAFETY: as above.
            p == pid && unsafe { IsWindowVisible(*h) }.as_bool()
        })
        .collect()
}

fn rect_of(h: HWND) -> RECT {
    let mut r = RECT::default();
    // SAFETY: an out-parameter.
    unsafe { GetWindowRect(h, &mut r) }.unwrap();
    r
}

/// The developer tools open as the runtime's window, which the main window owns and which stands on
/// its right; they follow it, and close with their page. (A window of their own takes the focus:
/// started by hand.)
#[test]
#[ignore = "opens a window of the developer tools, which takes the focus"]
fn the_tools_stand_beside_the_main_window() {
    need_runtime!();
    let _turn = turn();
    let tmp = tempfile::tempdir().unwrap();
    let server = Server::start(probe_pages());
    let live = Live::start(tmp.path(), UrlPolicy::default());
    let anim = server.url("localhost", "anim.html");
    let tab = live.open(profile("ab12cd34"), &anim).id;
    live.wait_loaded(tab, &anim);
    let pid = live.pid(tab);
    let main = HWND(live.ui.hwnd as *mut _);
    assert!(windows_of(pid).is_empty(), "nothing of the page's browser shows by itself");

    live.engine.open_dev_tools(tab).unwrap();
    let tools = live.wait("the tools beside the main window", || {
        let tools = *windows_of(pid).first()?;
        // SAFETY: reads of a window.
        let owner = unsafe { GetWindow(tools, GW_OWNER) }.ok()?;
        (owner == main && (rect_of(tools).left - rect_of(main).right).abs() <= 20).then_some(tools)
    });
    let height = |r: RECT| r.bottom - r.top;
    assert!(height(rect_of(tools)) >= crate::windows::devtools::MIN_WIDTH / 2, "{:?}", rect_of(tools));

    // The main window moves: they go with it.
    let before = rect_of(main);
    // SAFETY: moves the test's own window.
    unsafe {
        SetWindowPos(main, None, before.left - 300, before.top, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)
    }
    .unwrap();
    live.engine.window_moved();
    live.wait("the tools follow", || {
        let (main, tools) = (rect_of(main), rect_of(tools));
        ((tools.left - main.right).abs() <= 20).then_some(())
    });

    // Away with the main window, back with it.
    live.engine.window_minimized(true);
    live.wait("hidden", || windows_of(pid).is_empty().then_some(()));
    live.engine.window_minimized(false);
    live.wait("shown", || (!windows_of(pid).is_empty()).then_some(()));

    // Once more: the same window, no second one.
    live.engine.open_dev_tools(tab).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(windows_of(pid), [tools]);

    live.engine.close_tab(tab).unwrap();
    live.wait("closed with the page", || windows_of(pid).is_empty().then_some(()));
    live.stop();
}
