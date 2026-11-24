//! Small helpers around WebView2's COM calls, and the child windows the tabs live in.

use std::sync::Once;

use webview2_com::take_pwstr;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{GetStockObject, HBRUSH, WHITE_BRUSH};
use windows::Win32::System::Com::{IStream, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Shell::SHCreateMemStream;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, HWND_TOP, RegisterClassExW, SW_HIDE, SW_SHOWNA, SWP_NOACTIVATE,
    SetWindowPos, ShowWindow, WINDOW_EX_STYLE, WNDCLASSEXW, WS_CHILD, WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
};
use windows::core::{BOOL, HSTRING, PCWSTR, PWSTR, w};

use crate::engine::{EngineError, PixelRect};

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

/// A failed environment or controller creation.
pub fn creation_error(e: &windows::core::Error) -> EngineError {
    match e.code().0 {
        E_UNEXPECTED | E_INVALID_STATE => EngineError::FolderInUse,
        E_FILE_NOT_FOUND => EngineError::RuntimeMissing,
        code => EngineError::Os(format!("0x{code:08X}")),
    }
}

pub fn os(e: &windows::core::Error) -> EngineError {
    EngineError::Os(format!("0x{:08X}", e.code().0))
}

const CLASS: PCWSTR = w!("MonolithBrowserTab");

unsafe extern "system" fn host_proc(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // SAFETY: forwards the arguments Windows gave us.
    unsafe { DefWindowProcW(h, m, w, l) }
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
                hbrBackground: HBRUSH(GetStockObject(WHITE_BRUSH).0),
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
        assert_eq!(of(0x8007_0002), EngineError::RuntimeMissing);
        assert_eq!(of(0x8007_0005), EngineError::Os("0x80070005".into()));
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
