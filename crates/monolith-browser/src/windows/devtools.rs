//! A page's developer tools. WebView2 has them only as a window of its own: no call puts them
//! inside the pane, and hosting their front end in a panel would need a remote-debugging port, which
//! any local program could use to drive the pages (the engine refuses one, `args.rs`). So the window
//! the runtime opens for a page (from its menu's Inspect, F12, Ctrl+Shift+I or More) is put beside
//! the main window, on its right and as tall as it, and kept there while the main window moves or
//! changes its size. The main window owns it: it stays above it, goes away with it when it is
//! minimized or in the tray, and has no taskbar button of its own. The runtime closes it with its
//! page.
//!
//! Which window that is: a browser process of the pane shows a top-level `Chrome_WidgetWin_1` window
//! with a caption and a sizing border, named "DevTools" (runtime 158; the name comes a moment after
//! it shows). Its pages' menus, lists and pickers are pop-ups without either. A window event hook per
//! browser process ([`Watch`]) sees it show; the hook runs on the UI thread, out of context.

use std::cell::{Cell, RefCell};

use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Dwm::{DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, HMONITOR, MONITOR_DEFAULTTONEAREST, MONITOR_DEFAULTTONULL, MONITORINFO, MonitorFromPoint,
    MonitorFromWindow,
};
use windows::Win32::UI::Accessibility::{HWINEVENTHOOK, SetWinEventHook, UnhookWinEvent};
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_PER_MONITOR_AWARE, GetAwarenessFromDpiAwarenessContext, GetThreadDpiAwarenessContext,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CHILDID_SELF, EVENT_OBJECT_SHOW, GA_ROOT, GWL_STYLE, GWLP_HWNDPARENT, GetAncestor, GetClassNameW, GetWindowLongW,
    GetWindowRect, GetWindowThreadProcessId, InternalGetWindowText, IsIconic, IsWindow, IsZoomed, OBJID_WINDOW,
    SW_HIDE, SW_SHOWNOACTIVATE, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOZORDER, SetWindowLongPtrW, SetWindowPos,
    ShowWindowAsync, WINEVENT_OUTOFCONTEXT, WS_CAPTION, WS_CHILD, WS_THICKFRAME,
};

/// The narrowest the tools are put, in physical pixels (never wider than the screen).
pub const MIN_WIDTH: i32 = 480;

/// The runtime's name of the tools' window (it comes after the window shows).
const TITLE: &str = "DevTools";

/// A rectangle of the virtual screen, in physical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bounds {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Bounds {
    fn width(self) -> i32 {
        self.right - self.left
    }

    fn of(r: RECT) -> Bounds {
        Bounds { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }
}

/// Whether a window a browser process of the pane shows is a page's developer tools: a top-level
/// window of the runtime's class with a caption and a sizing border, unnamed yet or named so.
pub fn is_tools(class: &str, style: u32, top_level: bool, title: &str) -> bool {
    let framed = style & (WS_CAPTION.0 | WS_THICKFRAME.0) == WS_CAPTION.0 | WS_THICKFRAME.0;
    top_level
        && style & WS_CHILD.0 == 0
        && framed
        && class == "Chrome_WidgetWin_1"
        && (title.is_empty() || title.starts_with(TITLE))
}

/// Where the tools go, as their visible frame: right of the main window's visible frame `main`, as
/// tall as it is on its screen (`work`, that screen's work area), `width` wide (at least
/// [`MIN_WIDTH`]). Where that screen has less room than [`MIN_WIDTH`] on the right, the screen to
/// the right of it takes them (`next`, its work area, when there is one); where there is none, they
/// stand at the right edge of the main window's screen, over the main window.
pub fn beside(main: Bounds, work: Bounds, next: Option<Bounds>, width: i32) -> Bounds {
    let room = work.right - main.right;
    let wanted = width.max(MIN_WIDTH);
    let (area, left, width) = match next {
        _ if room >= MIN_WIDTH => (work, main.right, wanted.min(room)),
        Some(next) => (next, next.left, wanted.min(next.width())),
        None => {
            let width = wanted.min(work.width());
            (work, work.right - width, width)
        }
    };
    let width = width.max(1);
    let (top, bottom) = (main.top.max(area.top), main.bottom.min(area.bottom));
    let (top, bottom) = if bottom - top < MIN_WIDTH / 2 { (area.top, area.bottom) } else { (top, bottom) };
    Bounds { left, top, right: left + width, bottom }
}

/// The window rectangle that shows `frame` as the window's visible frame, from the window's own
/// rectangle and frame now (the invisible sizing borders around it).
pub fn with_borders(frame: Bounds, rect: Bounds, visible: Bounds) -> Bounds {
    Bounds {
        left: frame.left - (visible.left - rect.left),
        top: frame.top - (visible.top - rect.top),
        right: frame.right + (rect.right - visible.right),
        bottom: frame.bottom + (rect.bottom - visible.bottom),
    }
}

/// A tools window beside the main window.
struct Shown {
    hwnd: HWND,
    pid: u32,
    /// The width the user wants (the runtime's at first, then theirs when they change it).
    width: i32,
    /// The frame it was given last.
    placed: Option<Bounds>,
}

#[derive(Default)]
struct Tools {
    shown: Vec<Shown>,
}

thread_local! {
    static TOOLS: RefCell<Tools> = RefCell::default();
    /// The main window (the pane's parent's top-level window).
    static MAIN: Cell<isize> = const { Cell::new(0) };
    /// The main window is minimized or in the tray.
    static AWAY: Cell<bool> = const { Cell::new(false) };
}

fn tools<T>(f: impl FnOnce(&mut Tools) -> T) -> T {
    TOOLS.with(|t| f(&mut t.borrow_mut()))
}

/// The hook of one browser process, removed when dropped. Made and dropped on the UI thread.
pub struct Watch(HWINEVENTHOOK);

impl Drop for Watch {
    fn drop(&mut self) {
        // SAFETY: our own hook, removed once, on the thread that set it.
        unsafe {
            let _ = UnhookWinEvent(self.0);
        }
    }
}

/// Watches the browser process `pid` for the tools of its pages; `parent` is the pane's parent.
/// `None` when the hook cannot be set: the tools then open where the runtime puts them.
pub fn watch(parent: isize, pid: u32) -> Option<Watch> {
    // SAFETY: plain calls on the UI thread, which pumps messages: an out-of-context hook's calls
    // come to it there.
    let (main, hook) = unsafe {
        let main = GetAncestor(HWND(parent as *mut _), GA_ROOT);
        let hook =
            SetWinEventHook(EVENT_OBJECT_SHOW, EVENT_OBJECT_SHOW, None, Some(shown), pid, 0, WINEVENT_OUTOFCONTEXT);
        (main, hook)
    };
    if hook.is_invalid() {
        tracing::warn!("browser: the developer tools cannot be followed; they open where the engine puts them");
        return None;
    }
    MAIN.set(if main.is_invalid() { parent } else { main.0 as isize });
    Some(Watch(hook))
}

/// A window of a watched browser process showed.
unsafe extern "system" fn shown(_: HWINEVENTHOOK, _: u32, hwnd: HWND, object: i32, child: i32, _: u32, _: u32) {
    if object != OBJID_WINDOW.0 || child != CHILDID_SELF as i32 || hwnd.is_invalid() {
        return;
    }
    let Some(pid) = tools_pid(hwnd) else { return };
    let main = HWND(MAIN.get() as *mut _);
    // The runtime's width, until the user gives it one.
    let width = frame(hwnd).map_or(MIN_WIDTH, Bounds::width);
    tools(|t| {
        if !t.shown.iter().any(|s| s.hwnd == hwnd) {
            t.shown.push(Shown { hwnd, pid, width, placed: None });
        }
    });
    // SAFETY: a window of the pane's own browser: the main window becomes its owner.
    unsafe {
        let _ = SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, main.0 as isize);
    }
    if AWAY.get() {
        // SAFETY: as above; nothing waits for the other process.
        unsafe {
            let _ = ShowWindowAsync(hwnd, SW_HIDE);
        }
        return;
    }
    follow();
}

/// The browser process of `hwnd` when it is a page's tools.
fn tools_pid(hwnd: HWND) -> Option<u32> {
    let mut class = [0u16; 64];
    let mut title = [0u16; 64];
    let mut pid = 0u32;
    // SAFETY: reads of a window's class, style, name and process; none of them sends it a message.
    let (class, style, top_level, title) = unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        let class_len = usize::try_from(GetClassNameW(hwnd, &mut class)).unwrap_or(0);
        let title_len = usize::try_from(InternalGetWindowText(hwnd, &mut title)).unwrap_or(0);
        (
            String::from_utf16_lossy(&class[..class_len.min(class.len())]),
            GetWindowLongW(hwnd, GWL_STYLE) as u32,
            GetAncestor(hwnd, GA_ROOT) == hwnd,
            String::from_utf16_lossy(&title[..title_len.min(title.len())]),
        )
    };
    is_tools(&class, style, top_level, &title).then_some(pid)
}

/// The visible frame of a window (without the invisible sizing borders). The desktop window manager
/// says it in physical pixels, which are the thread's own only where it is aware of each screen's
/// scale (the app is; a test is not): elsewhere the window's rectangle.
fn frame(hwnd: HWND) -> Option<Bounds> {
    // SAFETY: plain reads.
    let physical = unsafe {
        GetAwarenessFromDpiAwarenessContext(GetThreadDpiAwarenessContext()) == DPI_AWARENESS_PER_MONITOR_AWARE
    };
    let mut r = RECT::default();
    // SAFETY: an out-parameter of the size the attribute has.
    let dwm = physical
        && unsafe {
            DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, (&raw mut r).cast(), size_of::<RECT>() as u32)
        }
        .is_ok();
    if dwm { Some(Bounds::of(r)) } else { rect(hwnd) }
}

fn rect(hwnd: HWND) -> Option<Bounds> {
    let mut r = RECT::default();
    // SAFETY: an out-parameter.
    unsafe { GetWindowRect(hwnd, &mut r) }.ok().map(|()| Bounds::of(r))
}

/// A screen's work area and its whole rectangle.
fn screen(monitor: HMONITOR) -> Option<(Bounds, Bounds)> {
    if monitor.is_invalid() {
        return None;
    }
    let mut info = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    // SAFETY: an out-parameter whose size is set.
    unsafe { GetMonitorInfoW(monitor, &mut info) }
        .as_bool()
        .then(|| (Bounds::of(info.rcWork), Bounds::of(info.rcMonitor)))
}

/// `hwnd` is still the tools window of `pid`: a handle another window took since is not ours.
fn still_tools(hwnd: HWND, pid: u32) -> bool {
    // SAFETY: reads of the window.
    unsafe { IsWindow(Some(hwnd)) }.as_bool() && tools_pid(hwnd) == Some(pid)
}

/// The windows left after a pass over `seen`: those it kept, then those that showed meanwhile. One
/// it found gone is forgotten.
fn after_pass(seen: &[HWND], kept: Vec<Shown>, now: Vec<Shown>) -> Vec<Shown> {
    let new = now.into_iter().filter(|s| !seen.contains(&s.hwnd));
    kept.into_iter().chain(new).collect()
}

/// Puts every tools window beside the main window again (it moved, or changed its size); those
/// that are gone are forgotten.
pub fn follow() {
    let main = HWND(MAIN.get() as *mut _);
    if AWAY.get() || main.is_invalid() {
        return;
    }
    // SAFETY: reads of the main window and its screens.
    let screens = unsafe {
        let here = MonitorFromWindow(main, MONITOR_DEFAULTTONEAREST);
        frame(main).zip(screen(here)).map(|(main_frame, (work, whole))| {
            // The next screen starts where this one ends, past a taskbar on its right.
            let right = POINT { x: whole.right, y: (main_frame.top + main_frame.bottom) / 2 };
            let next = MonitorFromPoint(right, MONITOR_DEFAULTTONULL);
            (main_frame, work, if next == here { None } else { screen(next).map(|(work, _)| work) })
        })
    };
    let Some((main_frame, work, next)) = screens else { return };
    let windows: Vec<(HWND, u32, i32, Option<Bounds>)> =
        tools(|t| t.shown.iter().map(|s| (s.hwnd, s.pid, s.width, s.placed)).collect());
    let seen: Vec<HWND> = windows.iter().map(|w| w.0).collect();
    let mut kept = Vec::new();
    for (hwnd, pid, width, placed) in windows {
        if !still_tools(hwnd, pid) {
            continue;
        }
        let (now, outer) = (frame(hwnd), rect(hwnd));
        // A width the user gave it is theirs from now on.
        let width = match (now, placed) {
            (Some(now), Some(placed)) if now.width() != placed.width() => now.width(),
            _ => width,
        };
        // SAFETY: reads of the window.
        let left_alone = unsafe { IsZoomed(hwnd).as_bool() || IsIconic(hwnd).as_bool() };
        let mut placed = placed;
        if let (false, Some(now), Some(outer)) = (left_alone, now, outer) {
            let to = beside(main_frame, work, next, width);
            let r = with_borders(to, outer, now);
            // SAFETY: moves a window of the pane's own browser; nothing waits for its process.
            let moved = unsafe {
                SetWindowPos(
                    hwnd,
                    None,
                    r.left,
                    r.top,
                    r.width(),
                    r.bottom - r.top,
                    SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
                )
            };
            if moved.is_ok() {
                placed = Some(to);
            }
        }
        kept.push(Shown { hwnd, pid, width, placed });
    }
    tools(|t| {
        let now = std::mem::take(&mut t.shown);
        t.shown = after_pass(&seen, kept, now);
    });
}

/// The main window went away (minimized, in the tray) or came back: so do the tools.
pub fn away(away: bool) {
    if AWAY.replace(away) == away {
        return;
    }
    let windows: Vec<(HWND, u32)> = tools(|t| t.shown.iter().map(|s| (s.hwnd, s.pid)).collect());
    for (hwnd, pid) in windows {
        if !still_tools(hwnd, pid) {
            continue;
        }
        // SAFETY: a window of the pane's own browser; nothing waits for its process.
        unsafe {
            let _ = ShowWindowAsync(hwnd, if away { SW_HIDE } else { SW_SHOWNOACTIVATE });
        }
    }
    if !away {
        follow();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn b(left: i32, top: i32, right: i32, bottom: i32) -> Bounds {
        Bounds { left, top, right, bottom }
    }

    #[test]
    fn only_the_tools_window_is_taken() {
        let framed = (WS_CAPTION.0 | WS_THICKFRAME.0) | 0x1000_0000;
        assert!(is_tools("Chrome_WidgetWin_1", framed, true, ""));
        assert!(is_tools("Chrome_WidgetWin_1", framed, true, "DevTools"));
        assert!(is_tools("Chrome_WidgetWin_1", framed, true, "DevTools - localhost:5173/"));
        // A page's menu or list, a picker with a name of its own, a child, a message window.
        assert!(!is_tools("Chrome_WidgetWin_1", 0x8400_0000, true, ""));
        assert!(!is_tools("Chrome_WidgetWin_1", framed, true, "Choose what to share"));
        assert!(!is_tools("Chrome_WidgetWin_1", framed | WS_CHILD.0, true, ""));
        assert!(!is_tools("Chrome_WidgetWin_1", framed, false, ""));
        assert!(!is_tools("Chrome_WidgetWin_0", framed, true, ""));
        assert!(!is_tools("Chrome_WidgetWin_1", WS_CAPTION.0, true, ""));
    }

    #[test]
    fn the_tools_stand_on_the_right_of_the_window_as_tall_as_it() {
        let work = b(0, 0, 2560, 1400);
        // Room on its right: there, as wide as the user wants.
        assert_eq!(beside(b(100, 50, 1700, 1250), work, None, 700), b(1700, 50, 2400, 1250));
        // Narrower than the least: the least.
        assert_eq!(beside(b(100, 50, 1700, 1250), work, None, 200), b(1700, 50, 1700 + MIN_WIDTH, 1250));
        // Less room than they want: what there is.
        assert_eq!(beside(b(100, 50, 2000, 1250), work, None, 700), b(2000, 50, 2560, 1250));
        // Taller than the screen: the screen's height.
        assert_eq!(beside(b(100, -40, 1700, 1600), work, None, 700), b(1700, 0, 2400, 1400));
    }

    #[test]
    fn without_room_they_take_the_next_screen_or_stand_over_the_window() {
        let work = b(0, 0, 1920, 1040);
        let full = b(0, 0, 1920, 1040);
        // A screen on the right: on its left edge.
        let next = b(1920, 0, 4480, 1400);
        assert_eq!(beside(full, work, Some(next), 700), b(1920, 0, 2620, 1040));
        // None: at the right edge, over the window.
        assert_eq!(beside(full, work, None, 700), b(1220, 0, 1920, 1040));
        assert_eq!(beside(b(0, 0, 1600, 1040), work, None, 700), b(1220, 0, 1920, 1040));
        // Never wider than the screen.
        assert_eq!(beside(full, b(0, 0, 400, 300), None, 700), b(0, 0, 400, 300));
    }

    #[test]
    fn a_window_found_gone_is_forgotten_one_shown_meanwhile_stays() {
        let at = |n: usize| Shown { hwnd: HWND(n as *mut _), pid: 1, width: MIN_WIDTH, placed: None };
        let handles = |list: &[Shown]| list.iter().map(|s| s.hwnd.0 as usize).collect::<Vec<_>>();
        // The pass saw 1 and 2 and kept 1 (2 was gone); 3 showed meanwhile.
        let left = after_pass(&[at(1).hwnd, at(2).hwnd], vec![at(1)], vec![at(1), at(2), at(3)]);
        assert_eq!(handles(&left), [1, 3]);
        // Nothing was gone: all stay, once each.
        let left = after_pass(&[at(1).hwnd], vec![at(1)], vec![at(1)]);
        assert_eq!(handles(&left), [1]);
    }

    #[test]
    fn the_invisible_borders_stay_around_the_frame() {
        // A window whose frame is 7 px inside its rectangle on the left, right and bottom.
        let rect = b(93, 100, 747, 747);
        let visible = b(100, 100, 740, 740);
        assert_eq!(with_borders(b(1700, 50, 2400, 1250), rect, visible), b(1693, 50, 2407, 1257));
    }
}
