//! Where the main window is and how large it is, kept between runs:
//! `window.bounds`, a setting of the core's own that the UI neither reads nor writes.
//!
//! - It is stored half a second after the last move or resize, and when the window closes. A hidden
//!   or minimized window has no place, so it stores none; nor has one in full screen (a video's): it
//!   goes back to where it was, which stays the place.
//! - While the window is maximized its place is the one it goes back to, on the screen it is on.
//! - At the next start the window is there again, unless less than [`ENOUGH`] px of it would be on a
//!   screen (a monitor is gone): then it is in the middle of its screen at its first size (1280 x 820,
//!   tauri.conf.json), as at the first start, as far as that fits ([`centred`]).

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewWindow};

use crate::ipc::AppState;
use crate::store::StoreHandle;
use crate::window::MAIN_LABEL;

const KEY: &str = "window.bounds";
/// Stored this long after the last move or resize.
const SAVE_AFTER: Duration = Duration::from_millis(500);
/// How much of the window must be on a screen, in both directions, px.
const ENOUGH: i64 = 100;
/// Larger than any desktop; a stored value beyond it is none.
const FAR: i32 = 100_000;

/// A place in the desktop's pixels: the corner of the window's frame and the size of its content.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Bounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    /// It fills its screen; the rest is where it goes back to.
    maximized: bool,
}

/// A screen of the desktop, in the same pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Screen {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

impl From<&Monitor> for Screen {
    fn from(monitor: &Monitor) -> Screen {
        let (at, size) = (monitor.position(), monitor.size());
        Screen { x: at.x, y: at.y, width: size.width, height: size.height }
    }
}

/// How far two stretches overlap.
fn overlap(a: i32, a_len: u32, b: i32, b_len: u32) -> i64 {
    let end = (i64::from(a) + i64::from(a_len)).min(i64::from(b) + i64::from(b_len));
    end - i64::from(a.max(b))
}

impl Bounds {
    /// A value that is none (an edited database) reads as nothing stored.
    fn parse(value: Value) -> Option<Bounds> {
        let bounds: Bounds = serde_json::from_value(value).ok()?;
        let near = |at: i32| (-FAR..=FAR).contains(&at);
        let sane = |size: u32| (1..=FAR.unsigned_abs()).contains(&size);
        (near(bounds.x) && near(bounds.y) && sane(bounds.width) && sane(bounds.height)).then_some(bounds)
    }

    /// Enough of it is on this screen.
    fn is_on(&self, screen: &Screen) -> bool {
        overlap(self.x, self.width, screen.x, screen.width) >= ENOUGH
            && overlap(self.y, self.height, screen.y, screen.height) >= ENOUGH
    }

    /// The same size in the middle of a screen, as far as it fits there.
    fn in_the_middle_of(self, screen: &Screen) -> Bounds {
        let (width, height) = (self.width.min(screen.width), self.height.min(screen.height));
        let middle =
            |at: i32, whole: u32, part: u32| at.saturating_add(i32::try_from((whole - part) / 2).unwrap_or_default());
        Bounds {
            x: middle(screen.x, screen.width, width),
            y: middle(screen.y, screen.height, height),
            width,
            height,
            ..self
        }
    }
}

/// Where a window of `outer` × `inner` pixels (with and without its invisible edges) stands in the
/// middle of a screen's free area, and the content size it has there when it would not fit.
fn centred(area: Screen, outer: (u32, u32), inner: (u32, u32)) -> (PhysicalPosition<i32>, Option<PhysicalSize<u32>>) {
    let edge = (outer.0.saturating_sub(inner.0), outer.1.saturating_sub(inner.1));
    let fits = (outer.0.min(area.width), outer.1.min(area.height));
    let middle =
        |at: i32, whole: u32, part: u32| at.saturating_add(i32::try_from((whole - part) / 2).unwrap_or_default());
    let at = PhysicalPosition::new(middle(area.x, area.width, fits.0), middle(area.y, area.height, fits.1));
    let smaller =
        (fits != outer).then(|| PhysicalSize::new(fits.0.saturating_sub(edge.0), fits.1.saturating_sub(edge.1)));
    (at, smaller)
}

/// The window as it is now.
#[derive(Clone, Copy, Debug)]
struct Seen {
    visible: bool,
    minimized: bool,
    /// It covers its monitor (a page's element in full screen).
    fullscreen: bool,
    /// Its place as it is drawn, whether it fills a screen, and that screen.
    bounds: Bounds,
    screen: Option<Screen>,
}

/// The place to keep: none of a window that has none or is in full screen, and of one that fills its
/// screen the place it goes back to there.
fn place(seen: Seen, last: Option<Bounds>) -> Option<Bounds> {
    if !seen.visible || seen.minimized || seen.fullscreen {
        return None;
    }
    if !seen.bounds.maximized {
        return Some(seen.bounds);
    }
    let back = Bounds { maximized: true, ..last.unwrap_or(seen.bounds) };
    Some(match seen.screen {
        Some(screen) if !back.is_on(&screen) => back.in_the_middle_of(&screen),
        _ => back,
    })
}

/// What is known of the window's place (app state).
#[derive(Debug, Default)]
pub struct Keeper {
    inner: Mutex<Inner>,
}

#[derive(Debug, Default)]
struct Inner {
    last: Option<Bounds>,
    stored: Option<Bounds>,
    /// When it is stored next, while a task waits for that.
    due: Option<Instant>,
}

impl Keeper {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Another move or resize: `true` when nobody waits to store it yet.
    fn moved(&self, now: Instant) -> bool {
        self.lock().due.replace(now + SAVE_AFTER).is_none()
    }

    /// How long to wait still; `None` when it is time, and then nobody waits any more.
    fn wait(&self, now: Instant) -> Option<Duration> {
        let mut inner = self.lock();
        let left = inner.due?.saturating_duration_since(now);
        if left.is_zero() {
            inner.due = None;
            return None;
        }
        Some(left)
    }

    /// Stores the place when it is another one than the stored.
    fn keep(&self, seen: Seen, store: &StoreHandle) {
        let mut inner = self.lock();
        let Some(next) = place(seen, inner.last) else { return };
        inner.last = Some(next);
        if inner.stored == Some(next) {
            return;
        }
        match serde_json::to_value(next).map_err(Into::into).and_then(|value| store.setting_set(KEY, &value)) {
            Ok(()) => inner.stored = Some(next),
            Err(e) => tracing::warn!(error = %e, "cannot keep the window's place"),
        }
    }
}

/// The place the window had, if enough of it is on a screen now.
pub fn load(store: &StoreHandle, screens: &[Screen]) -> Option<Bounds> {
    let stored = store.setting_get(KEY).ok().flatten().and_then(Bounds::parse)?;
    let there = screens.iter().any(|screen| stored.is_on(screen));
    if !there {
        tracing::info!("the window's place is on no screen; it is centred");
    }
    there.then_some(stored)
}

/// The screens there are.
pub fn screens(app: &AppHandle) -> Vec<Screen> {
    match app.available_monitors() {
        Ok(monitors) => monitors.iter().map(Screen::from).collect(),
        Err(e) => {
            tracing::warn!(error = %e, "cannot tell the screens");
            Vec::new()
        }
    }
}

/// A maximized window's place to go back to, given once it is shown ([`shown`]).
#[derive(Clone, Copy, Debug)]
pub struct Restored {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// Puts the window, still hidden, where it was. On the UI thread.
pub fn restore(window: &WebviewWindow, kept: Option<Bounds>) -> tauri::Result<Option<Restored>> {
    let mut restored = None;
    if let Some(to) = kept {
        let at = PhysicalPosition::new(to.x, to.y);
        window.set_position(at)?;
        // On a screen of another scale Windows gives it another size, and may move it for that.
        window.set_size(PhysicalSize::new(to.width, to.height))?;
        window.set_position(at)?;
        if to.maximized {
            let outer = window.outer_size()?;
            restored = Some(Restored { x: to.x, y: to.y, width: outer.width, height: outer.height });
            window.maximize()?;
        }
    } else if let Some(screen) = window.current_monitor()?.or(window.primary_monitor()?) {
        let work = screen.work_area();
        let area = Screen { x: work.position.x, y: work.position.y, width: work.size.width, height: work.size.height };
        let (outer, inner) = (window.outer_size()?, window.inner_size()?);
        let (at, smaller) = centred(area, (outer.width, outer.height), (inner.width, inner.height));
        if let Some(size) = smaller {
            window.set_size(size)?;
        }
        window.set_position(at)?;
    }
    let keeper = window.state::<Keeper>();
    let here = see(window)?.bounds;
    let mut inner = keeper.lock();
    inner.stored = kept;
    // What it goes back to, should it be maximized before it ever moves.
    inner.last = kept.or(Some(Bounds { maximized: false, ..here }));
    Ok(restored)
}

/// The window is on screen. One that opened maximized goes back to its own place, not to the one it
/// was made at: maximized while hidden, Windows has not seen that place.
pub fn shown(window: &WebviewWindow, restored: Option<Restored>) {
    // macOS keeps the frame a window had before it was zoomed and goes back to it by itself.
    if cfg!(target_os = "macos") {
        return;
    }
    let Some(Restored { x, y, width, height }) = restored else { return };
    let handle = crate::ipc::folders::window_handle(window);
    if let Err(e) = crate::platform::set_restored_place(handle, x, y, width, height) {
        tracing::warn!(error = %e, "cannot tell Windows where the window goes back to");
    }
}

fn see(window: &WebviewWindow) -> tauri::Result<Seen> {
    let (at, size) = (window.outer_position()?, window.inner_size()?);
    Ok(Seen {
        visible: window.is_visible()?,
        minimized: window.is_minimized()?,
        fullscreen: window.is_fullscreen()?,
        bounds: Bounds { x: at.x, y: at.y, width: size.width, height: size.height, maximized: window.is_maximized()? },
        screen: window.current_monitor()?.as_ref().map(Screen::from),
    })
}

/// The window moved or has another size: its place is stored once it rests.
pub fn changed(app: &AppHandle) {
    let Some(keeper) = app.try_state::<Keeper>() else { return };
    if !keeper.moved(Instant::now()) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(left) = app.state::<Keeper>().wait(Instant::now()) {
            tokio::time::sleep(left).await;
        }
        drop(tauri::async_runtime::spawn_blocking(move || keep(&app)));
    });
}

/// Stores the window's place now, if it has one: it rests, or goes away.
pub fn keep(app: &AppHandle) {
    let (Some(keeper), Some(state), Some(window)) =
        (app.try_state::<Keeper>(), app.try_state::<AppState>(), app.get_webview_window(MAIN_LABEL))
    else {
        return;
    };
    match see(&window) {
        Ok(seen) => keeper.keep(seen, &state.store),
        Err(e) => tracing::debug!(error = %e, "cannot see the window's place"),
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use super::*;

    const MAIN: Screen = Screen { x: 0, y: 0, width: 1920, height: 1080 };
    /// Left of the main one, and smaller.
    const LEFT: Screen = Screen { x: -1280, y: 200, width: 1280, height: 720 };

    fn at(x: i32, y: i32) -> Bounds {
        Bounds { x, y, width: 1280, height: 820, maximized: false }
    }
    fn shown(bounds: Bounds, screen: Screen) -> Seen {
        Seen { visible: true, minimized: false, fullscreen: false, bounds, screen: Some(screen) }
    }
    fn filling(screen: Screen) -> Seen {
        let Screen { x, y, width, height } = screen;
        shown(Bounds { x, y, width, height, maximized: true }, screen)
    }
    fn stored(store: &StoreHandle) -> Option<Value> {
        store.setting_get(KEY).unwrap()
    }

    #[test]
    fn a_place_survives_a_restart() {
        let store = StoreHandle::memory(false);
        let keeper = Keeper::default();
        keeper.keep(shown(at(-900, 250), LEFT), &store);
        assert_eq!(
            stored(&store),
            Some(serde_json::json!({ "x": -900, "y": 250, "width": 1280, "height": 820, "maximized": false }))
        );
        assert_eq!(load(&store, &[MAIN, LEFT]), Some(at(-900, 250)));
        // Maximized: where it goes back to is what it was before.
        keeper.keep(filling(LEFT), &store);
        assert_eq!(load(&store, &[MAIN, LEFT]), Some(Bounds { maximized: true, ..at(-900, 250) }));
        keeper.keep(shown(at(10, 10), MAIN), &store);
        assert_eq!(load(&store, &[MAIN]), Some(at(10, 10)));
    }

    #[test]
    fn a_hidden_or_minimized_window_stores_nothing() {
        let store = StoreHandle::memory(false);
        let keeper = Keeper::default();
        keeper.keep(Seen { visible: false, ..shown(at(0, 0), MAIN) }, &store);
        // Where Windows puts a minimized window.
        keeper.keep(Seen { minimized: true, ..shown(at(-32000, -32000), MAIN) }, &store);
        keeper.keep(Seen { visible: false, ..filling(MAIN) }, &store);
        assert_eq!(stored(&store), None);
        keeper.keep(shown(at(5, 6), MAIN), &store);
        keeper.keep(Seen { minimized: true, ..shown(at(-32000, -32000), MAIN) }, &store);
        assert_eq!(load(&store, &[MAIN]), Some(at(5, 6)));
    }

    /// A video in full screen: the window covers the monitor and goes back afterwards, also at the
    /// next start when the app ends meanwhile.
    #[test]
    fn a_window_in_full_screen_keeps_the_place_it_goes_back_to() {
        let store = StoreHandle::memory(false);
        let keeper = Keeper::default();
        keeper.keep(shown(at(300, 100), MAIN), &store);
        let covering = Seen { fullscreen: true, ..shown(Bounds { width: 1920, height: 1080, ..at(0, 0) }, MAIN) };
        keeper.keep(covering, &store);
        assert_eq!(load(&store, &[MAIN]), Some(at(300, 100)));
        // Maximized before: it opens maximized, over the place it had before that.
        keeper.keep(filling(MAIN), &store);
        keeper.keep(covering, &store);
        assert_eq!(load(&store, &[MAIN]), Some(Bounds { maximized: true, ..at(300, 100) }));
        keeper.keep(filling(MAIN), &store);
        assert_eq!(load(&store, &[MAIN]), Some(Bounds { maximized: true, ..at(300, 100) }));
    }

    #[test]
    fn a_window_that_would_be_on_no_screen_is_centred() {
        let store = StoreHandle::memory(false);
        Keeper::default().keep(shown(at(-900, 250), LEFT), &store);
        assert_eq!(load(&store, &[MAIN]), Some(at(-900, 250)), "380 px of it are still there");
        Keeper::default().keep(shown(at(-1200, 250), LEFT), &store);
        assert_eq!(load(&store, &[MAIN]), None, "the monitor is gone");
        assert_eq!(load(&store, &[]), None);
        // A hundred pixels, in both directions, on one screen.
        for (x, y, there) in [
            (-1180, 0, true),
            (-1181, 0, false),
            (1820, 0, true),
            (1821, 0, false),
            (0, 980, true),
            (0, 981, false),
            (0, -720, true),
            (0, -721, false),
            // Ninety on each of two screens are not enough.
            (1830, 0, false),
        ] {
            assert_eq!(at(x, y).is_on(&MAIN), there, "{x},{y}");
        }
    }

    /// Maximized on another screen than the one it was on before (Win+Shift+arrow): it opens there.
    #[test]
    fn a_maximized_window_opens_on_the_screen_it_filled() {
        let store = StoreHandle::memory(false);
        let keeper = Keeper::default();
        keeper.keep(shown(at(300, 100), MAIN), &store);
        keeper.keep(filling(LEFT), &store);
        let kept = load(&store, &[MAIN, LEFT]).unwrap();
        assert!(kept.maximized);
        assert_eq!(kept, Bounds { x: -1280, y: 200, width: 1280, height: 720, maximized: true }, "as far as it fits");
        // And stays so while nothing changes.
        keeper.keep(filling(LEFT), &store);
        assert_eq!(load(&store, &[MAIN, LEFT]), Some(kept));
    }

    #[test]
    fn without_a_place_it_stands_in_the_middle_as_far_as_it_fits() {
        let area = Screen { x: 0, y: 0, width: 2560, height: 1368 };
        // 1280 x 820 at 150 %, with its invisible edges.
        assert_eq!(centred(area, (1942, 1243), (1920, 1230)), (PhysicalPosition::new(309, 62), None));
        // On a screen left of the main one, smaller than the window.
        let small = Screen { x: -1280, y: 200, width: 1280, height: 680 };
        assert_eq!(
            centred(small, (1942, 1243), (1920, 1230)),
            (PhysicalPosition::new(-1280, 200), Some(PhysicalSize::new(1258, 667)))
        );
        // As wide as the screen, not as high.
        assert_eq!(
            centred(Screen { x: 10, y: 0, width: 1290, height: 900 }, (1302, 830), (1280, 820)),
            (PhysicalPosition::new(10, 35), Some(PhysicalSize::new(1268, 820)))
        );
    }

    #[test]
    fn a_stored_value_that_is_no_place_is_none() {
        let store = StoreHandle::memory(false);
        assert_eq!(load(&store, &[MAIN]), None);
        for bad in [
            serde_json::json!(null),
            serde_json::json!("0,0"),
            serde_json::json!({ "x": 0, "y": 0, "width": 1280, "height": 820 }),
            serde_json::json!({ "x": 0, "y": 0, "width": 0, "height": 820, "maximized": false }),
            serde_json::json!({ "x": 0, "y": 0, "width": 1280, "height": -1, "maximized": false }),
            serde_json::json!({ "x": 0.5, "y": 0, "width": 1280, "height": 820, "maximized": false }),
            serde_json::json!({ "x": i32::MIN, "y": 0, "width": u32::MAX, "height": 820, "maximized": true }),
        ] {
            store.setting_set(KEY, &bad).unwrap();
            assert_eq!(load(&store, &[MAIN]), None, "{bad}");
        }
    }

    #[test]
    fn it_is_stored_once_the_window_rests() {
        let keeper = Keeper::default();
        let start = Instant::now();
        let ms = |n: u64| start + Duration::from_millis(n);
        assert!(keeper.moved(ms(0)), "the first move starts the wait");
        assert!(!keeper.moved(ms(300)), "the next ones are part of it");
        assert_eq!(keeper.wait(ms(500)), Some(Duration::from_millis(300)));
        assert_eq!(keeper.wait(ms(800)), None);
        assert!(keeper.moved(ms(900)), "and it starts again");
        // Nobody waits without a move.
        assert_eq!(Keeper::default().wait(ms(0)), None);
    }

    #[test]
    fn the_same_place_is_not_stored_twice() {
        let store = StoreHandle::memory(false);
        let keeper = Keeper::default();
        keeper.keep(shown(at(1, 2), MAIN), &store);
        store.setting_delete(KEY).unwrap();
        keeper.keep(shown(at(1, 2), MAIN), &store);
        assert_eq!(stored(&store), None);
        keeper.keep(shown(at(1, 3), MAIN), &store);
        assert!(stored(&store).is_some());
    }

    /// The core's own: the UI can neither read nor write it.
    #[test]
    fn the_ui_has_no_such_setting() {
        assert!(serde_json::from_value::<crate::settings::SettingKey>(Value::from(KEY)).is_err());
    }
}
