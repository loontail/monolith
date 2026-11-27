//! Small helpers around WebView2's COM calls, and the child windows the tabs live in.

use std::sync::Once;

use webview2_com::take_pwstr;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    CombineRgn, CreateRectRgn, CreateRoundRectRgn, DeleteObject, GetStockObject, HBRUSH, HRGN, NULL_BRUSH, RGN_DIFF,
    RGN_ERROR, SetWindowRgn,
};
use windows::Win32::System::Com::{IStream, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Shell::SHCreateMemStream;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, HWND_TOP, RegisterClassExW, SW_HIDE, SW_SHOWNA, SWP_NOACTIVATE,
    SetWindowPos, ShowWindow, WINDOW_EX_STYLE, WM_ERASEBKGND, WNDCLASSEXW, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
};
use windows::core::{BOOL, HSTRING, PCWSTR, PWSTR, w};

use crate::engine::{EngineError, PixelHole, PixelRect};

/// A COM string out-parameter; empty when the call failed.
pub fn text(f: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut p = PWSTR::null();
    match f(&mut p) {
        Ok(()) => take_pwstr(p),
        Err(_) => String::new(),
    }
}

/// A COM boolean out-parameter; false when the call failed.
pub fn flag(f: impl FnOnce(*mut BOOL) -> windows::core::Result<()>) -> bool {
    let mut b = BOOL(0);
    f(&mut b).is_ok() && b.as_bool()
}

pub fn wide(s: &str) -> HSTRING {
    HSTRING::from(s)
}

/// E_UNEXPECTED: a controller on a folder another process holds exclusively (spike-s8 2.5).
const E_UNEXPECTED: i32 = 0x8000_FFFF_u32 as i32;
/// HRESULT_FROM_WIN32(ERROR_INVALID_STATE): the same, opened with other options.
const E_INVALID_STATE: i32 = 0x8007_139F_u32 as i32;
/// HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND): no runtime.
const E_FILE_NOT_FOUND: i32 = 0x8007_0002_u32 as i32;
/// HRESULT_FROM_WIN32(ERROR_BUSY): the browser of the folder that was just stopped still holds it
/// (an open right after a stop, under load). Trying again shortly opens it.
const E_BUSY: i32 = 0x8007_00AA_u32 as i32;

/// A failed environment or controller creation.
pub fn creation_error(e: &windows::core::Error) -> EngineError {
    match e.code().0 {
        E_UNEXPECTED | E_INVALID_STATE | E_BUSY => EngineError::FolderInUse,
        E_FILE_NOT_FOUND => EngineError::RuntimeMissing,
        code => EngineError::Os(format!("0x{code:08X}")),
    }
}

pub fn os(e: &windows::core::Error) -> EngineError {
    EngineError::Os(format!("0x{:08X}", e.code().0))
}

const CLASS: PCWSTR = w!("MonolithBrowserTab");

unsafe extern "system" fn host_proc(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match m {
        // Nothing of the window itself is ever drawn: what is in it is the engine's.
        WM_ERASEBKGND => LRESULT(1),
        // SAFETY: forwards the arguments Windows gave us.
        _ => unsafe { DefWindowProcW(h, m, w, l) },
    }
}

fn register_class() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        // SAFETY: a static class name and procedure; the module handle is this process's.
        unsafe {
            let Ok(module) = GetModuleHandleW(None) else { return };
            let class = WNDCLASSEXW {
                cbSize: size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(host_proc),
                hInstance: module.into(),
                lpszClassName: CLASS,
                hbrBackground: HBRUSH(GetStockObject(NULL_BRUSH).0),
                ..Default::default()
            };
            RegisterClassExW(&class);
        }
    });
}

/// A tab's own child window of the main window, hidden. Its controller fills it.
pub struct HostWindow(HWND);

impl HostWindow {
    pub fn new(parent: isize, size: (i32, i32)) -> windows::core::Result<HostWindow> {
        register_class();
        // SAFETY: the class is registered; the parent is the window the host gave us; a plain
        // child window without user data.
        let hwnd = unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE(0),
                CLASS,
                w!(""),
                WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
                0,
                0,
                size.0,
                size.1,
                Some(HWND(parent as *mut _)),
                None,
                Some(GetModuleHandleW(None)?.into()),
                None,
            )
        }?;
        Ok(HostWindow(hwnd))
    }

    pub fn hwnd(&self) -> HWND {
        self.0
    }
}

/// Moves, sizes and raises a tab's window above the main webview's own.
pub fn place_window(hwnd: HWND, r: PixelRect) {
    // SAFETY: one of our own windows (a dead one is refused).
    unsafe {
        let _ = SetWindowPos(hwnd, Some(HWND_TOP), r.x, r.y, r.width, r.height, SWP_NOACTIVATE);
    }
}

/// What a tab's window leaves out: holes in its own coordinates, made for its size. Without holes
/// it is whole.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Shape {
    size: (i32, i32),
    holes: Vec<PixelHole>,
}

impl Shape {
    /// The shape of a window at `at` in the main window, without `holes` of the main window.
    pub fn of(at: PixelRect, holes: &[PixelHole]) -> Shape {
        if holes.is_empty() {
            return Shape::default();
        }
        let own = |hole: &PixelHole| PixelHole {
            rect: PixelRect { x: hole.rect.x - at.x, y: hole.rect.y - at.y, ..hole.rect },
            ..*hole
        };
        Shape { size: (at.width, at.height), holes: holes.iter().map(own).collect() }
    }
}

/// A region of ours, deleted unless the system took it.
struct Region(HRGN);

impl Region {
    fn rect(x: i32, y: i32, width: i32, height: i32) -> Option<Region> {
        // SAFETY: plain numbers; the region is ours.
        let region = unsafe { CreateRectRgn(x, y, x + width, y + height) };
        (!region.is_invalid()).then_some(Region(region))
    }

    fn hole(hole: &PixelHole) -> Option<Region> {
        let (PixelRect { x, y, width, height }, r) = (hole.rect, hole.radius);
        if r <= 0 {
            return Region::rect(x, y, width, height);
        }
        // A rounded region ends one pixel before its right and bottom coordinates.
        // SAFETY: as above.
        let region = unsafe { CreateRoundRectRgn(x, y, x + width + 1, y + height + 1, 2 * r, 2 * r) };
        (!region.is_invalid()).then_some(Region(region))
    }

    fn without(&self, other: &Region) -> bool {
        // SAFETY: three regions of ours.
        unsafe { CombineRgn(Some(self.0), Some(self.0), Some(other.0), RGN_DIFF) != RGN_ERROR }
    }

    /// The system takes the region when it sets it.
    fn give(self, hwnd: HWND) -> bool {
        // SAFETY: one of our own windows (a dead one is refused).
        let set = unsafe { SetWindowRgn(hwnd, Some(self.0), true) } != 0;
        if set {
            std::mem::forget(self);
        }
        set
    }
}

impl Drop for Region {
    fn drop(&mut self) {
        // SAFETY: a region the system has not taken, deleted once.
        unsafe {
            let _ = DeleteObject(self.0.into());
        }
    }
}

/// Gives a tab's window its shape: in a hole the window below it is seen and gets the mouse, also
/// through what the engine draws (spike-s8 5.14). `false`: it keeps the one it had.
pub fn shape_window(hwnd: HWND, shape: &Shape) -> bool {
    if shape.holes.is_empty() {
        // SAFETY: as in `Region::give`; no region: the whole window.
        return unsafe { SetWindowRgn(hwnd, None, true) } != 0;
    }
    let Some(region) = Region::rect(0, 0, shape.size.0, shape.size.1) else { return false };
    let cut = shape.holes.iter().all(|hole| Region::hole(hole).is_some_and(|hole| region.without(&hole)));
    cut && region.give(hwnd)
}

/// Shows or hides a tab's window; never activates it.
pub fn show_window(hwnd: HWND, show: bool) {
    // SAFETY: as above.
    unsafe {
        let _ = ShowWindow(hwnd, if show { SW_SHOWNA } else { SW_HIDE });
    }
}

impl Drop for HostWindow {
    fn drop(&mut self) {
        // SAFETY: our own window, destroyed once on the thread that made it.
        unsafe {
            let _ = DestroyWindow(self.0);
        }
    }
}

/// A memory stream over `bytes`.
pub fn stream(bytes: &[u8]) -> Option<IStream> {
    // SAFETY: copies the bytes.
    unsafe { SHCreateMemStream(Some(bytes)) }
}

pub fn empty_stream() -> Option<IStream> {
    // SAFETY: an empty growing stream.
    unsafe { SHCreateMemStream(None) }
}

/// At most `max` bytes of a stream, from where it is.
pub fn read_up_to(s: &IStream, max: usize) -> windows::core::Result<Vec<u8>> {
    let mut buf = vec![0u8; max];
    let mut at = 0;
    while at < buf.len() {
        let mut read = 0u32;
        // SAFETY: the buffer is as long as the size passed.
        unsafe {
            let rest = u32::try_from(buf.len() - at).unwrap_or(0);
            s.Read(buf[at..].as_mut_ptr().cast(), rest, Some(&mut read)).ok()?;
        }
        if read == 0 {
            break;
        }
        at += read as usize;
    }
    buf.truncate(at);
    Ok(buf)
}

/// Everything in a memory stream.
pub fn read_stream(s: &IStream) -> windows::core::Result<Vec<u8>> {
    // SAFETY: the buffer is as long as the size passed.
    unsafe {
        let mut stat = STATSTG::default();
        s.Stat(&mut stat, STATFLAG_NONAME)?;
        s.Seek(0, STREAM_SEEK_SET, None)?;
        let mut buf = vec![0u8; usize::try_from(stat.cbSize).unwrap_or(0)];
        let mut read = 0u32;
        s.Read(buf.as_mut_ptr().cast(), u32::try_from(buf.len()).unwrap_or(0), Some(&mut read)).ok()?;
        buf.truncate(read as usize);
        Ok(buf)
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use windows::core::{Error, HRESULT};

    use super::*;

    #[test]
    fn creation_errors_have_their_meaning() {
        let of = |code: u32| creation_error(&Error::from_hresult(HRESULT(code as i32)));
        assert_eq!(of(0x8000_FFFF), EngineError::FolderInUse);
        assert_eq!(of(0x8007_139F), EngineError::FolderInUse);
        assert_eq!(of(0x8007_00AA), EngineError::FolderInUse);
        assert_eq!(of(0x8007_0002), EngineError::RuntimeMissing);
        assert_eq!(of(0x8007_0005), EngineError::Os("0x80070005".into()));
    }

    #[test]
    fn holes_are_in_the_windows_own_coordinates() {
        let hole = |x, y, radius| PixelHole { rect: PixelRect { x, y, width: 30, height: 20 }, radius };
        let at = PixelRect { x: 100, y: 50, width: 400, height: 300 };
        assert_eq!(
            Shape::of(at, &[hole(110, 60, 4), hole(90, 40, 0)]),
            Shape { size: (400, 300), holes: vec![hole(10, 10, 4), hole(-10, -10, 0)] }
        );
        // Moved with its holes it keeps its shape; another size is another shape.
        let moved = PixelRect { x: 110, y: 60, ..at };
        assert_eq!(Shape::of(moved, &[hole(120, 70, 4)]), Shape::of(at, &[hole(110, 60, 4)]));
        assert_ne!(Shape::of(PixelRect { width: 401, ..at }, &[hole(110, 60, 4)]), Shape::of(at, &[hole(110, 60, 4)]));
        assert_eq!(Shape::of(at, &[]), Shape::of(moved, &[]), "whole in every place");
    }

    #[test]
    fn regions_leave_out_their_holes() {
        use windows::Win32::Graphics::Gdi::PtInRegion;
        let region = Region::rect(0, 0, 100, 80).unwrap();
        let hole = |x, y, width, height, radius| {
            Region::hole(&PixelHole { rect: PixelRect { x, y, width, height }, radius }).unwrap()
        };
        assert!(region.without(&hole(10, 10, 20, 10, 0)));
        assert!(region.without(&hole(50, 40, 30, 30, 8)));
        // Past the edges: cut there, straight.
        assert!(region.without(&hole(90, -20, 40, 40, 10)));
        // SAFETY: a region of ours.
        let has = |x, y| unsafe { PtInRegion(region.0, x, y) }.as_bool();
        for (x, y) in [(10, 10), (29, 19), (50, 55), (79, 55), (65, 40), (65, 69), (65, 55), (99, 0), (90, 5)] {
            assert!(!has(x, y), "{x} {y} is in a hole");
        }
        for (x, y) in [(9, 10), (30, 10), (10, 20), (49, 55), (80, 55), (65, 39), (65, 70), (89, 5), (0, 79), (99, 79)]
        {
            assert!(has(x, y), "{x} {y} is the window's");
        }
        // The rounded one's corners are the window's, the plain one's are not.
        for (x, y) in [(50, 40), (79, 40), (50, 69), (79, 69)] {
            assert!(has(x, y), "{x} {y} is outside the curve");
        }
        assert!(!has(100, 10) && !has(-1, 10));
    }

    #[test]
    fn streams_read_back() {
        let s = stream(b"abc").unwrap();
        assert_eq!(read_stream(&s).unwrap(), b"abc");
        assert_eq!(read_stream(&empty_stream().unwrap()).unwrap(), b"");
        let s = stream(b"abcdef").unwrap();
        assert_eq!(read_up_to(&s, 4).unwrap(), b"abcd");
        assert_eq!(read_up_to(&s, 4).unwrap(), b"ef");
    }
}
