//! The macOS menu bar's menus. macOS gives every app one, and without an Edit menu the webview
//! gets no Cut, Copy, Paste or Undo from the keyboard. Tauri's default menu would also bind ⌘W to
//! closing the window (⌘W closes a tab in the UI) and ⌘Q to ending the app at once, past the quit
//! flow's questions; this one has no Close item, and its Quit is the tray's (`quit::request`).
//!
//! Settings and the app's other chords stay the page's own (keys/actions.ts): a menu item with a
//! key would take it from the page.

use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Runtime};

/// The Quit item's id.
pub const MENU_QUIT: &str = "app.quit";

/// The notice of Settings › About, also in the system's About panel.
const NOTICE: &str = "Not affiliated with the AI providers it works with";

/// The menus: the app's own, Edit and Window.
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let about = AboutMetadata {
        name: Some("Monolith".into()),
        version: Some(app.package_info().version.to_string()),
        credits: Some(NOTICE.into()),
        ..AboutMetadata::default()
    };
    let monolith = Submenu::with_items(
        app,
        "Monolith",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("About Monolith"), Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some("Hide Monolith"))?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, MENU_QUIT, "Quit Monolith", true, Some("CmdOrCtrl+Q"))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, Some("Zoom"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&monolith, &edit, &window])
}
