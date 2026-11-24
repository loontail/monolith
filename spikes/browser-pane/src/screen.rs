//! What the user actually sees: screen pixels at points of the main window's client area
//! (the composed desktop, so HWND z-order and airspace show up).

use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::Graphics::Gdi::{ClientToScreen, GetDC, GetPixel, ReleaseDC};

/// RGB of the screen pixel at a client point (physical px) of `hwnd`.
pub fn pixel(hwnd: isize, x: i32, y: i32) -> (u8, u8, u8) {
    unsafe {
        let mut p = POINT { x, y };
        let _ = ClientToScreen(HWND(hwnd as *mut _), &mut p);
        let dc = GetDC(None);
        let c = GetPixel(dc, p.x, p.y).0;
        ReleaseDC(None, dc);
        ((c & 0xff) as u8, ((c >> 8) & 0xff) as u8, ((c >> 16) & 0xff) as u8)
    }
}

pub fn hex((r, g, b): (u8, u8, u8)) -> String {
    format!("#{r:02x}{g:02x}{b:02x}")
}

/// Rough colour class for the spike's palette: pane green, overlay magenta, UI dark.
pub fn class((r, g, b): (u8, u8, u8)) -> &'static str {
    let (r, g, b) = (i32::from(r), i32::from(g), i32::from(b));
    if g > 150 && r < 80 && b < 140 {
        "pane-green"
    } else if r > 200 && b > 200 && g < 80 {
        "overlay-magenta"
    } else if r < 70 && g < 70 && b < 70 {
        "ui-dark"
    } else {
        "other"
    }
}
