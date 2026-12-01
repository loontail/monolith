//! "Keep working in the tray": the tray icon, and the main
//! window hidden and shown again.
//!
//! - **The icon** is there only while the setting is on: the app icon, with an amber dot while a
//!   chat needs the user, and a tooltip that says the same. A left click shows the window; the menu
//!   has Open Monolith, Inbox and Quit Monolith. Nothing here answers a card, writes to a CLI or
//!   changes a setting.
//! - **Closing the window** hides it while the icon is really there ([`keeps`]): chats, shells and
//!   downloads go on. Without the icon (the setting is off, Windows has no notification area now)
//!   closing is quitting, so the app can never be left running out of reach. An icon that Windows
//!   did not take, or lost, is added again before that is decided.
//! - **Hidden** means hidden for the pages too: the main webview is set invisible, so the page's
//!   `visibilityState` follows and its polling stops, and the browser pane's pages are off
//!   ([`hide_main`], [`show_main`]). Both run on the UI thread, in the window's own process: tao
//!   keeps its own flag, so nobody else may show the window (instance.rs).
//! - **While the app ends** (quit.rs) the icon is gone and nothing shows the window again, neither a
//!   notification's click nor a second start: it would be there for a moment, and what the user
//!   began in it would be cut off.

use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::image::Image;
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_specta::Event as _;

use crate::browser::BrowserState;
use crate::ipc::folders::window_handle;
use crate::notifications::{self, ATTENTION_FILL, Attention, AttentionFacts};
use crate::runtime::Runtime;
use crate::settings::{self, SettingKey, flag};
use crate::window::MAIN_LABEL;
use crate::{platform, quit, window};

const TRAY_ID: &str = "main";
const MENU_OPEN: &str = "open";
const MENU_INBOX: &str = "inbox";
const MENU_QUIT: &str = "quit";
/// How often an icon that Windows did not take is added again, and how long apart: the shell can be
/// too busy for it while the user signs in, which is when the app may start.
const ADD_AGAIN: u32 = 6;
const ADD_AGAIN_EVERY: Duration = Duration::from_secs(10);

/// Emitted (event name `open-inbox`) when the user picked Inbox in the tray menu.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
pub struct OpenInbox;

/// What the tray icon shows.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Face {
    dot: bool,
    tip: String,
}

fn face_of(facts: AttentionFacts) -> Face {
    let tip = match facts {
        AttentionFacts { needs_you: 1, .. } => "Monolith, 1 chat needs you".to_string(),
        AttentionFacts { needs_you: n, .. } if n > 1 => format!("Monolith, {n} chats need you"),
        AttentionFacts { working: true, .. } => "Monolith, working".to_string(),
        _ => "Monolith".to_string(),
    };
    Face { dot: facts.needs_you > 0, tip }
}

/// The app icon and the face that is shown now (app state).
#[derive(Default)]
pub struct TrayState {
    base: OnceLock<Image<'static>>,
    face: Mutex<Option<Face>>,
}

impl TrayState {
    fn face(&self) -> MutexGuard<'_, Option<Face>> {
        self.face.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The app icon at the size of the notification area's icons.
    fn base(&self, app: &AppHandle) -> Option<&Image<'static>> {
        if self.base.get().is_none() {
            let image = small_app_icon().or_else(|| app.default_window_icon().map(|i| i.clone().to_owned()))?;
            let _ = self.base.set(image);
        }
        self.base.get()
    }

    fn icon(&self, app: &AppHandle, dot: bool) -> Option<Image<'static>> {
        let base = self.base(app)?;
        let pixels = if dot { with_dot(base.rgba(), base.width(), base.height()) } else { base.rgba().to_vec() };
        Some(Image::new_owned(pixels, base.width(), base.height()))
    }
}

#[cfg(windows)]
fn small_app_icon() -> Option<Image<'static>> {
    let size = platform::small_icon_size().ok()?;
    Image::from_app_icon_resource(size).ok()
}

#[cfg(not(windows))]
fn small_app_icon() -> Option<Image<'static>> {
    None
}

/// `rgba` with an amber dot top right, two fifths of the icon wide and cut out of what is under it by
/// a thin clear ring, so it reads on any picture and on any taskbar.
fn with_dot(rgba: &[u8], width: u32, height: u32) -> Vec<u8> {
    let mut out = rgba.to_vec();
    let side = width.min(height) as f32;
    let radius = side * 0.2;
    let ring = radius + side / 12.0;
    let (cx, cy) = (width as f32 - radius, radius);
    let coverage = |r: f32, d: f32| (r - d + 0.5).clamp(0.0, 1.0);
    for y in 0..height {
        for x in 0..width {
            let i = (y as usize * width as usize + x as usize) * 4;
            let Some(px) = out.get_mut(i..i + 4) else { continue };
            let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
            // What is under the ring goes, then the dot is painted over it (straight alpha).
            let under = f32::from(px[3]) / 255.0 * (1.0 - coverage(ring, d));
            let dot = coverage(radius, d);
            let alpha = dot + under * (1.0 - dot);
            if alpha > 0.0 {
                for (c, fill) in px[..3].iter_mut().zip(ATTENTION_FILL) {
                    let mixed = (f32::from(fill) * dot + f32::from(*c) * under * (1.0 - dot)) / alpha;
                    *c = mixed.round() as u8;
                }
            }
            px[3] = (alpha * 255.0).round() as u8;
        }
    }
    out
}

/// Adds or removes the icon (at start, and when the setting changes). On the UI thread.
pub fn apply(app: &AppHandle, on: bool) {
    let there = app.tray_by_id(TRAY_ID).is_some();
    if on == there {
        return;
    }
    if on {
        match build(app) {
            Ok(()) if icon_is_there(app) => tracing::debug!("tray icon added"),
            Ok(()) => {
                tracing::info!("Windows did not take the tray icon yet");
                add_later(app);
            }
            // Closing the window then quits, as with the setting off.
            Err(e) => tracing::warn!(error = %e, "cannot add the tray icon"),
        }
    } else {
        drop(app.remove_tray_by_id(TRAY_ID));
        if let Some(state) = app.try_state::<TrayState>() {
            *state.face() = None;
        }
        tracing::debug!("tray icon removed");
    }
}

/// Adds or removes the icon as the setting says.
pub fn follow_setting(app: &AppHandle, rt: &Runtime) {
    let on = flag(&rt.store, SettingKey::WindowKeepInTray);
    let handle = app.clone();
    if let Err(e) = app.run_on_main_thread(move || apply(&handle, on)) {
        tracing::warn!(error = %e, "cannot change the tray icon");
    }
}

fn build(app: &AppHandle) -> anyhow::Result<()> {
    use anyhow::Context;
    let state = app.state::<TrayState>();
    let face = face_of(app.state::<Arc<Attention>>().facts());
    let icon = state.icon(app, face.dot).context("the app has no icon")?;
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, MENU_OPEN, "Open Monolith", true, None::<&str>)?,
            &MenuItem::with_id(app, MENU_INBOX, "Inbox", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, MENU_QUIT, "Quit Monolith", true, None::<&str>)?,
        ],
    )?;
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip(&face.tip)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    *state.face() = Some(face);
    Ok(())
}

/// Adds the icon again: Windows has none. `true` when it has one now. On the UI thread.
fn add_again(app: &AppHandle) -> bool {
    drop(app.remove_tray_by_id(TRAY_ID));
    match build(app) {
        Ok(()) => icon_is_there(app),
        Err(e) => {
            tracing::warn!(error = %e, "cannot add the tray icon");
            false
        }
    }
}

/// Looks at the icon a few more times; [`refresh`] adds it when it is not there.
fn add_later(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        for _ in 0..ADD_AGAIN {
            tokio::time::sleep(ADD_AGAIN_EVERY).await;
            redraw(&app);
        }
    });
}

/// The tray menu (registered once, on the app: a tray icon's own listener would stay after it).
pub fn on_menu(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        MENU_OPEN => show_main(app),
        MENU_INBOX => {
            show_main(app);
            if let Err(e) = OpenInbox.emit(app) {
                tracing::warn!(error = %e, "cannot open the Inbox");
            }
        }
        MENU_QUIT => quit::request(app),
        #[cfg(target_os = "macos")]
        crate::app_menu::MENU_QUIT => quit::request(app),
        _ => {}
    }
}

/// Draws the icon and the tooltip again when they changed. From any thread: the tray's objects
/// belong to the UI thread (Tauri's handle counts its copies without a lock).
pub fn refresh(app: &AppHandle) {
    let handle = app.clone();
    if let Err(e) = app.run_on_main_thread(move || refresh_now(&handle)) {
        tracing::warn!(error = %e, "cannot draw the tray icon");
    }
}

/// Draws both whatever was drawn before: the notification area is new (Explorer started again).
pub fn redraw(app: &AppHandle) {
    if let Some(state) = app.try_state::<TrayState>() {
        *state.face() = None;
    }
    refresh(app);
}

fn refresh_now(app: &AppHandle) {
    let (Some(state), Some(attention)) = (app.try_state::<TrayState>(), app.try_state::<Arc<Attention>>()) else {
        return;
    };
    let Some(tray) = app.tray_by_id(TRAY_ID) else { return };
    let face = face_of(attention.facts());
    let before = state.face().replace(face.clone());
    if before.as_ref() == Some(&face) {
        return;
    }
    let drawn = tray.set_tooltip(Some(&face.tip)).and_then(|()| {
        if before.is_some_and(|b| b.dot == face.dot) { Ok(()) } else { tray.set_icon(state.icon(app, face.dot)) }
    });
    drop(tray);
    if let Err(e) = drawn {
        let there = add_again(app);
        tracing::debug!(error = %e, there, "the tray icon was not there; added it again");
        if !there {
            // No notification area for a moment: with the next change, or when there is a new one
            // ([`redraw`]).
            *state.face() = None;
        }
    }
}

/// Closing the window keeps the app in the tray: the setting is on, its icon is really there and
/// the app is not ending. On the UI thread.
pub fn keeps(app: &AppHandle, rt: &Runtime) -> bool {
    keeps_with(flag(&rt.store, SettingKey::WindowKeepInTray), || icon_is_there(app) || add_again(app), rt.is_ending())
}

fn keeps_with(on: bool, icon: impl FnOnce() -> bool, ending: bool) -> bool {
    on && !ending && icon()
}

/// Windows itself has the icon: changing it fails while there is no notification area.
fn icon_is_there(app: &AppHandle) -> bool {
    let tip = app.try_state::<Arc<Attention>>().map(|a| face_of(a.facts()).tip);
    app.tray_by_id(TRAY_ID).is_some_and(|tray| tray.set_tooltip(tip).is_ok())
}

/// Removes the icon: the app ends, and a click on it would do nothing. What Windows keeps of a
/// process that is gone would stay in the notification area until the pointer passes over it. From
/// any thread.
pub fn leave(app: &AppHandle) {
    let handle = app.clone();
    if let Err(e) = app.run_on_main_thread(move || drop(handle.remove_tray_by_id(TRAY_ID))) {
        tracing::warn!(error = %e, "cannot remove the tray icon");
    }
}

/// Hides the main window: the app goes on in the tray. The first time ever a notification says so.
/// On the UI thread.
pub fn hide_main(app: &AppHandle, rt: &Arc<Runtime>) {
    let Some(window) = app.get_webview_window(MAIN_LABEL) else { return };
    // "Close window" of a minimized window's taskbar button. tao may not know that it is minimized
    // (Show desktop does not tell it); hiding would then write the styles of a normal window over
    // it, and it would come back off the screen. This only brings tao's own flag up to date.
    if window.is_minimized().unwrap_or(false) {
        let _ = window.minimize();
    }
    if let Err(e) = window.hide() {
        tracing::warn!(error = %e, "cannot hide the window");
        return;
    }
    window::set_webview_visible(&window, false);
    if let Some(browser) = app.try_state::<Arc<BrowserState>>() {
        browser.window_hidden(true);
    }
    tracing::info!("the window is in the tray");
    let (app, rt) = (app.clone(), Arc::clone(rt));
    drop(tauri::async_runtime::spawn_blocking(move || {
        if !settings::tray_noticed(&rt.store) && notifications::tray_note(&app) {
            settings::note_tray(&rt.store);
        }
    }));
}

/// The app is ending: whatever asks for the window comes too late.
fn ending(app: &AppHandle) -> bool {
    app.try_state::<Arc<Runtime>>().is_some_and(|rt| rt.is_ending())
}

/// Shows the main window, wherever it was: hidden, minimized or behind another. Not while the app
/// ends. On the UI thread.
fn show(app: &AppHandle, focus: fn(&WebviewWindow) -> anyhow::Result<()>) {
    if ending(app) {
        tracing::debug!("the app is ending; its window stays away");
        return;
    }
    let Some(window) = app.get_webview_window(MAIN_LABEL) else { return };
    // The page first: a window that shows gets the focus, and the webview takes it only visible.
    window::set_webview_visible(&window, true);
    let shown = window.show().and_then(|()| window.unminimize()).map_err(Into::into).and_then(|()| focus(&window));
    if let Err(e) = shown {
        tracing::warn!(error = %e, "cannot show the window");
    }
    if let Some(browser) = app.try_state::<Arc<BrowserState>>() {
        browser.window_hidden(false);
    }
}

/// Shows the main window and gives it the focus: the user clicked in Monolith (the tray, a
/// notification) or a quit asks. On the UI thread; from elsewhere [`bring_forward`].
pub fn show_main(app: &AppHandle) {
    show(app, |window| Ok(window.set_focus()?));
}

fn on_ui_thread(app: &AppHandle, show: fn(&AppHandle)) {
    let handle = app.clone();
    if let Err(e) = app.run_on_main_thread(move || show(&handle)) {
        tracing::warn!(error = %e, "cannot show the window");
    }
}

/// [`show_main`] from any thread.
pub fn bring_forward(app: &AppHandle) {
    on_ui_thread(app, show_main);
}

/// A second start asks for the window (instance.rs), from any thread. It comes to the front with the
/// right the user's click gave the second process. tao's `set_focus` would take the focus anyway,
/// and any process of the user can signal the event: what the user is typing elsewhere must not land
/// on a card here.
pub fn show_on_request(app: &AppHandle) {
    on_ui_thread(app, |app| {
        show(app, |window| {
            let front = platform::to_front(window_handle(window))?;
            tracing::debug!(front, "a second start asked for the window");
            Ok(())
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn facts(needs_you: u32, working: bool) -> AttentionFacts {
        AttentionFacts { needs_you, working, unsaved: 3 }
    }

    #[test]
    fn the_tooltip_says_what_the_dot_means() {
        for (facts, tip, dot) in [
            (facts(0, false), "Monolith", false),
            (facts(0, true), "Monolith, working", false),
            (facts(1, true), "Monolith, 1 chat needs you", true),
            (facts(2, false), "Monolith, 2 chats need you", true),
        ] {
            assert_eq!(face_of(facts), Face { dot, tip: tip.into() });
        }
    }

    /// Closing hides only while there is a way back.
    #[test]
    fn without_its_icon_the_tray_keeps_nothing() {
        assert!(keeps_with(true, || true, false));
        assert!(!keeps_with(true, || false, false), "no icon");
        assert!(!keeps_with(false, || true, false), "the setting is off");
        assert!(!keeps_with(true, || true, true), "the app is ending");
        // The icon is asked for only when it matters.
        assert!(!keeps_with(false, || unreachable!(), false));
    }

    fn pixel(rgba: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * width + x) * 4) as usize;
        [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]]
    }

    #[test]
    fn the_dot_is_amber_top_right_and_leaves_the_rest_alone() {
        const TILE: [u8; 4] = [10, 20, 30, 255];
        for size in [16u32, 20, 24, 32] {
            let base: Vec<u8> = TILE.repeat((size * size) as usize);
            let out = with_dot(&base, size, size);
            assert_eq!(out.len(), base.len());
            let [r, g, b] = ATTENTION_FILL;
            let dot = size / 5;
            assert_eq!(pixel(&out, size, size - 1 - dot, dot), [r, g, b, 255], "{size}: the middle of the dot");
            // Left half and bottom half are the picture.
            for (x, y) in [(0, 0), (0, size - 1), (size - 1, size - 1), (size / 4, size / 2), (size - 1, size / 2 + 3)]
            {
                assert_eq!(pixel(&out, size, x, y), TILE, "{size}: {x},{y}");
            }
            // Between the two there is nothing.
            let clear = (0..size).any(|x| pixel(&out, size, x, dot)[3] < 128);
            assert!(clear, "{size}: the ring");
            let amber = out.as_chunks::<4>().0.iter().filter(|p| p[..3] == ATTENTION_FILL && p[3] == 255).count();
            assert!(amber >= (size * size / 14) as usize, "{size}: {amber} pixels of the dot");
        }
        // On a clear picture only the dot is there.
        let out = with_dot(&[0u8; 16 * 16 * 4], 16, 16);
        assert_eq!(pixel(&out, 16, 0, 15), [0, 0, 0, 0]);
        assert_eq!(pixel(&out, 16, 12, 3)[3], 255);
    }

    #[test]
    fn the_event_has_the_documented_name() {
        assert_eq!(OpenInbox::NAME, "open-inbox");
        assert_eq!(serde_json::to_value(OpenInbox).unwrap(), serde_json::Value::Null);
    }

    /// Hard constraints 4 and 11: the icon and its menu reach no answer, CLI write or setting.
    #[test]
    fn nothing_in_the_tray_answers_anything() {
        let source = include_str!("tray.rs");
        let code: String = source
            .split("#[cfg(test)]")
            .next()
            .unwrap_or_default()
            .lines()
            .filter(|l| !l.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");
        for forbidden in [
            "interaction_answer",
            ".answer(",
            "session_send",
            ".send(",
            "stdin",
            "write_all",
            "setting_set",
            "adapter.",
        ] {
            assert!(!code.contains(forbidden), "tray.rs must not use {forbidden}");
        }
        assert_eq!(code.matches("MenuItem::with_id(").count(), 3, "Open Monolith, Inbox, Quit Monolith");
    }
}
