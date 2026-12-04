//! How the window looks before its page runs: the theme, the text size and the code font the user
//! chose, read before the window is built, so that it opens without a flash of the other theme; and
//! what stands under its page.
//!
//! - Under the page: the system's material where there is one (Mica on Windows 11, the side bar's
//!   material on macOS; [`Under`]). The page tints it where the frame is and covers it with its
//!   opaque islands (the glass, lib/glass.ts). Until the page has drawn itself (and again while a
//!   page is loaded anew) the window's ground stands there instead, so the window never shows the
//!   bare material: over Mica the webview's own ground, on macOS (where the material's view would
//!   stand over that ground) the window's ground with no material under it yet
//!   ([`platform::material_under_page`]). Without a material the ground stays for good.
//! - The window's ground is the theme's frame: what shows before the page draws, at an edge that is
//!   being dragged, and while a page that ended is loaded again. Its theme is the user's, or the system's
//!   with System; the page's colour scheme follows it (Tauri), and so does the material. Both follow
//!   the setting and the system ([`follow`]).
//! - A script that runs before the page's first line puts the choice on the root element, where the
//!   stylesheet reads it ([`Look::script`]), and whether the material is there and the system asks
//!   for less transparency (macOS; the page reads Windows' own switch itself). It is a fixed
//!   template (look.js); only whitelisted values get into it. It gives the root element the ground,
//!   too: until the stylesheet is there, a document in a dark scheme is drawn in a grey of
//!   WebView2's own (#121212). From then on the page follows the settings itself
//!   (lib/theme.svelte.ts `applyLook`, which takes that ground away again).
//! - The script is the window's for good, but the page is loaded again after its process ended, or
//!   on a reload: then it starts in the look the page applied last, which the page keeps in the
//!   window's session storage ([`LOOK_KEY`]; gone with the window), as far as the same whitelist
//!   allows it. A choice made since the start does not flash back to the one of the start.
//! - macOS: "Reduce transparency" is asked again whenever the window becomes active (the switch is
//!   in System Settings, so the window was not), and a change is sent to the page
//!   ([`TransparencyChanged`]).

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::utils::config::Color;
use tauri::{AppHandle, Manager, Theme, WebviewWindow};
use tauri_specta::Event;

use crate::ipc::AppState;
use crate::platform;
use crate::settings::{SettingKey, TEXT_SIZES, THEMES, chosen};
use crate::store::StoreHandle;
use crate::window::MAIN_LABEL;

/// Where the page keeps the look it applied last (`LOOK_KEY` in src/lib/theme.svelte.ts).
const LOOK_KEY: &str = "monolith.look";

/// The grounds of Dusk, the dark theme, and of Fog, the light one: their frame (src/styles/tokens.css
/// `--frame`), the tone around the sheet, which the page shows at the window's edges too.
const DUSK: Color = Color(0x31, 0x2e, 0x2b, 0xff);
const FOG: Color = Color(0xe6, 0xe1, 0xdc, 0xff);

/// The family each code font means, in the order of src/lib/theme.svelte.ts.
const FAMILIES: [(&str, &str); 6] = [
    ("geistMono", "'Geist Mono Variable'"),
    ("cascadiaMono", "'Cascadia Mono'"),
    ("cascadiaCode", "'Cascadia Code'"),
    ("jetBrainsMono", "'JetBrains Mono'"),
    ("firaCode", "'Fira Code'"),
    ("consolas", "Consolas"),
];
/// Where a font is missing or lacks a glyph.
const FALLBACKS: [&str; 3] = ["geistMono", "cascadiaMono", "consolas"];

fn family(id: &str) -> Option<&'static str> {
    FAMILIES.iter().find(|(known, _)| *known == id).map(|(_, family)| *family)
}

/// The font stack of a code font (`codeFamily` in src/lib/theme.svelte.ts, letter for letter).
fn font_stack(id: &str) -> String {
    let own = family(id);
    let mut stack: Vec<&str> = own.into_iter().collect();
    stack.extend(FALLBACKS.iter().filter_map(|id| family(id)).filter(|f| Some(*f) != own));
    stack.extend(["ui-monospace", "monospace"]);
    stack.join(", ")
}

/// Nothing: where the page draws nothing, the material shows.
const CLEAR: Color = Color(0, 0, 0, 0);

fn ground(theme: Theme) -> Color {
    match theme {
        Theme::Light => FOG,
        _ => DUSK,
    }
}

/// What stands under the main window's page: the system's material, or the window's ground.
#[derive(Debug)]
pub struct Under {
    /// The system has a material for the window (it is built transparent); no longer once the
    /// material could not be put there.
    material: AtomicBool,
    /// The page has drawn itself: until then (and from the start of another load until it has
    /// again) the ground stands under it.
    drawn: AtomicBool,
    /// macOS: "Reduce transparency" as the page knows it; `None` where the page reads it itself.
    reduced: Mutex<Option<bool>>,
}

impl Under {
    /// What the window will have, asked before it is built: whether the system has a material for
    /// it, and whether it asks for less transparency.
    pub fn ask() -> Under {
        Under::new(platform::has_material(), reduced_now())
    }

    fn new(material: bool, reduced: Option<bool>) -> Under {
        Under { material: AtomicBool::new(material), drawn: AtomicBool::new(false), reduced: Mutex::new(reduced) }
    }

    /// Whether the system's material is (to be) under the window: the window is built transparent.
    pub fn material(&self) -> bool {
        self.material.load(Ordering::Acquire)
    }

    /// The window was built (`drawn` false), its page has drawn itself, or another load started:
    /// the material goes under the page or away as the system has it (`put`,
    /// [`platform::material_under_page`]). Where that fails, the ground stays for good, and the
    /// page's tinted frame stands over its own tone: the solid look.
    fn page(&self, drawn: bool, put: impl FnOnce(bool) -> std::io::Result<()>) {
        self.drawn.store(drawn, Ordering::Release);
        if !self.material() {
            return;
        }
        if let Err(e) = put(drawn) {
            tracing::warn!(error = %e, "no material under the window; its ground stays");
            self.material.store(false, Ordering::Release);
        }
    }

    /// Puts what the built window has under its page, before any of it has drawn.
    pub fn put(&self, window: &WebviewWindow) {
        self.page(false, |drawn| platform::material_under_page(window, drawn));
    }

    /// What stands under the page now, where the window's ground is `ground`.
    fn under(&self, ground: Color) -> Color {
        if self.material() && self.drawn.load(Ordering::Acquire) { CLEAR } else { ground }
    }

    /// "Reduce transparency" now, when it differs from what the page knows: the page is to be told.
    fn reduced_changed(&self, now: Option<bool>) -> Option<bool> {
        let mut known = self.reduced.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let now = now?;
        (*known != Some(now)).then(|| {
            *known = Some(now);
            now
        })
    }
}

/// The system's "Reduce transparency" (macOS); `None` where the page reads it itself (Windows:
/// `prefers-reduced-transparency`) or it cannot be read.
fn reduced_now() -> Option<bool> {
    platform::reduces_transparency().ok()
}

/// The system's "Reduce transparency" changed (macOS; event `transparency-changed`): the page's
/// tints over the material follow.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct TransparencyChanged {
    pub reduced: bool,
}

/// What the user chose, or the defaults.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Look {
    /// "dark", "light" or "system".
    theme: String,
    text_size: String,
    code_font: String,
}

/// Runs in the page before its first line: a function of one object, called by [`Look::script`].
const SCRIPT: &str = include_str!("look.js");

impl Look {
    pub fn read(store: &StoreHandle) -> Look {
        let or = |key, default: &str| chosen(store, key).unwrap_or_else(|| default.to_string());
        Look {
            theme: or(SettingKey::UiTheme, "dark"),
            text_size: or(SettingKey::UiTextSize, "normal"),
            code_font: or(SettingKey::UiCodeFont, "geistMono"),
        }
    }

    /// The start script: the template, called with JSON made of whitelisted values only, and what
    /// stands under the page.
    pub fn script(&self, under: &Under) -> String {
        let hex = |c: Color| format!("#{:02x}{:02x}{:02x}", c.0, c.1, c.2);
        let fonts: serde_json::Map<String, serde_json::Value> =
            FAMILIES.iter().map(|(id, _)| ((*id).to_string(), font_stack(id).into())).collect();
        let args = serde_json::json!({
            "chosen": {
                "theme": self.theme,
                "textSize": self.text_size,
                "codeFont": self.code_font,
            },
            "themes": THEMES,
            "textSizes": TEXT_SIZES,
            "fonts": fonts,
            "grounds": { "dark": hex(DUSK), "light": hex(FOG) },
            "key": LOOK_KEY,
            "material": under.material(),
            "reduceTransparency": *under.reduced.lock().unwrap_or_else(std::sync::PoisonError::into_inner),
        });
        format!("({})({args});", SCRIPT.trim_end())
    }

    /// The window's theme; `None`: the system's.
    pub fn theme(&self) -> Option<Theme> {
        match self.theme.as_str() {
            "light" => Some(Theme::Light),
            "system" => None,
            _ => Some(Theme::Dark),
        }
    }

    /// The ground under the system's theme.
    pub fn ground(&self, system: Theme) -> Color {
        ground(self.theme().unwrap_or(system))
    }

    /// Gives the window and its page their theme (the material's light or dark with it), and under
    /// the page the ground of that theme, or nothing over the material once the page drew itself.
    pub fn paint(&self, window: &WebviewWindow, under: &Under) {
        let system = window.set_theme(self.theme()).and_then(|()| window.theme());
        let painted = system.and_then(|system| window.set_background_color(Some(under.under(self.ground(system)))));
        if let Err(e) = painted {
            tracing::warn!(error = %e, "cannot give the window its theme");
        }
    }
}

/// The theme of the app or of the system changed: the window's theme and ground follow. From any thread.
pub fn follow(app: &AppHandle) {
    if let (Some(window), Some(state), Some(under)) =
        (app.get_webview_window(MAIN_LABEL), app.try_state::<AppState>(), app.try_state::<Under>())
    {
        Look::read(&state.store).paint(&window, &under);
    }
}

/// The main page has drawn itself (it loaded), or another load started: the material shows under it
/// from now on, or the ground stands there until it has drawn again. On the main thread (the page's
/// load events come there).
pub fn page_drawn(app: &AppHandle, drawn: bool) {
    if let (Some(window), Some(under)) = (app.get_webview_window(MAIN_LABEL), app.try_state::<Under>()) {
        under.page(drawn, |drawn| platform::material_under_page(&window, drawn));
    }
    follow(app);
}

/// The window became active: macOS's "Reduce transparency" may have changed meanwhile (its switch is
/// in System Settings), and the page is told when it did.
pub fn activated(app: &AppHandle) {
    let Some(under) = app.try_state::<Under>() else { return };
    if let Some(reduced) = under.reduced_changed(reduced_now())
        && let Err(e) = (TransparencyChanged { reduced }).emit(app)
    {
        tracing::warn!(error = %e, "cannot tell the page that the system reduces transparency");
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use std::path::Path;

    use serde_json::Value;

    use super::*;

    fn store(values: &[(&str, &str)]) -> StoreHandle {
        let store = StoreHandle::memory(false);
        for (key, value) in values {
            store.setting_set(key, &Value::from(*value)).unwrap();
        }
        store
    }

    fn ui(file: &str) -> String {
        std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../src").join(file)).unwrap()
    }

    #[test]
    fn the_script_carries_the_choice_and_nothing_else() {
        let look = Look::read(&store(&[("ui.theme", "light"), ("ui.textSize", "large"), ("ui.codeFont", "consolas")]));
        let script = look.script(&Under::new(true, Some(false)));
        // The template, called with one object of JSON.
        let call = script.strip_prefix(&format!("({})(", SCRIPT.trim_end())).unwrap();
        let args: Value = serde_json::from_str(call.strip_suffix(");").unwrap()).unwrap();
        assert_eq!(
            args["chosen"],
            serde_json::json!({ "theme": "light", "textSize": "large", "codeFont": "consolas" })
        );
        assert_eq!(args["themes"], serde_json::json!(["dark", "light", "system"]));
        assert_eq!(args["textSizes"], serde_json::json!(["small", "normal", "large"]));
        assert_eq!(
            args["fonts"]["consolas"],
            "Consolas, 'Geist Mono Variable', 'Cascadia Mono', ui-monospace, monospace"
        );
        // A ground for each theme.
        assert_eq!(args["grounds"], serde_json::json!({ "dark": "#312e2b", "light": "#e6e1dc" }));
        assert_eq!(args["key"], LOOK_KEY);
        // What stands under the page: the material, and whether the system asks for less transparency.
        assert_eq!(args["material"], true);
        assert_eq!(args["reduceTransparency"], false);
        assert_eq!(args.as_object().unwrap().len(), 8);
        let windows10 = look.script(&Under::new(false, None));
        let call = windows10.strip_prefix(&format!("({})(", SCRIPT.trim_end())).unwrap();
        let args: Value = serde_json::from_str(call.strip_suffix(");").unwrap()).unwrap();
        assert_eq!((&args["material"], &args["reduceTransparency"]), (&Value::from(false), &Value::Null));
        // Every code font the script may take from the page is one a setting may hold.
        let fonts = args["fonts"].as_object().unwrap();
        assert_eq!(fonts.len(), FAMILIES.len());
        for id in fonts.keys() {
            assert!(SettingKey::UiCodeFont.validate(&Value::from(id.as_str())).is_ok(), "{id}");
        }
        for (list, key) in [(&args["themes"], SettingKey::UiTheme), (&args["textSizes"], SettingKey::UiTextSize)] {
            for value in list.as_array().unwrap() {
                assert!(key.validate(value).is_ok(), "{value}");
            }
        }
        // Not in the viewer frames.
        assert!(SCRIPT.contains("if (window.top !== window) return;"));
    }

    /// A value that is not on the list (an edited database) never gets into the page.
    #[test]
    fn a_stored_value_nobody_chose_reads_as_the_default() {
        let default = Look::read(&store(&[]));
        assert_eq!(default, Look { theme: "dark".into(), text_size: "normal".into(), code_font: "geistMono".into() });
        let bad = "'); alert(1); ('";
        assert_eq!(Look::read(&store(&[("ui.theme", bad), ("ui.textSize", bad), ("ui.codeFont", bad)])), default);
        let number = StoreHandle::memory(false);
        number.setting_set("ui.theme", &Value::from(7)).unwrap();
        assert_eq!(Look::read(&number), default);
    }

    #[test]
    fn the_window_has_the_users_theme_and_its_ground() {
        let theme = |chosen: &str| Look::read(&store(&[("ui.theme", chosen)])).theme();
        assert_eq!(theme("dark"), Some(Theme::Dark));
        assert_eq!(theme("light"), Some(Theme::Light));
        assert_eq!(theme("system"), None);
        let ground = |chosen: &str, system| Look::read(&store(&[("ui.theme", chosen)])).ground(system);
        for system in [Theme::Dark, Theme::Light] {
            assert_eq!(ground("dark", system), DUSK);
            assert_eq!(ground("light", system), FOG);
        }
        assert_eq!((ground("system", Theme::Dark), ground("system", Theme::Light)), (DUSK, FOG));
        // A palette the dark theme was drawn in before is never read: the dark theme is Dusk.
        for palette in ["zinc", "graphite", "ember", "midnight", "contrast"] {
            let look = Look::read(&store(&[("ui.theme", "dark"), ("ui.darkPalette", palette)]));
            assert_eq!(look.ground(Theme::Light), DUSK, "{palette}");
            assert!(!look.script(&Under::new(true, None)).contains(palette), "{palette}");
        }
    }

    /// The ground stands under the page until it drew itself, and again from the start of another
    /// load; over a material nothing does after that, and without one the ground stays. The system
    /// is asked to put its material under the page or take it away at each of these steps.
    #[test]
    fn the_material_shows_once_the_page_drew_itself() {
        let asked = std::cell::RefCell::new(Vec::new());
        let put = |drawn: bool| {
            asked.borrow_mut().push(drawn);
            Ok(())
        };
        let glass = Under::new(true, None);
        glass.page(false, put);
        assert_eq!((glass.under(DUSK), glass.under(FOG)), (DUSK, FOG));
        glass.page(true, put);
        assert_eq!((glass.under(DUSK), glass.under(FOG)), (CLEAR, CLEAR));
        glass.page(false, put);
        assert_eq!(glass.under(DUSK), DUSK);
        assert_eq!(*asked.borrow(), [false, true, false]);
        // No material (Windows 10): the system is never asked, the ground stays.
        let solid = Under::new(false, None);
        solid.page(true, |_| unreachable!("no material to put"));
        assert_eq!((solid.under(DUSK), solid.under(FOG)), (DUSK, FOG));
    }

    /// A material the system could not put under the page leaves the ground there for good: the
    /// window is the solid one, and the system is not asked again.
    #[test]
    fn a_material_that_cannot_be_put_leaves_the_ground() {
        let glass = Under::new(true, None);
        glass.page(true, |_| Err(std::io::Error::other("no material")));
        assert!(!glass.material());
        assert_eq!(glass.under(DUSK), DUSK);
        glass.page(true, |_| unreachable!("asked once"));
        assert_eq!(glass.under(FOG), FOG);
    }

    /// The page hears of "Reduce transparency" when it changed from what it was told, and never
    /// where the system's answer is the page's own (Windows).
    #[test]
    fn the_page_is_told_when_the_system_reduces_transparency() {
        let mac = Under::new(true, Some(false));
        assert_eq!(mac.reduced_changed(Some(false)), None);
        assert_eq!(mac.reduced_changed(Some(true)), Some(true));
        assert_eq!(mac.reduced_changed(Some(true)), None);
        assert_eq!(mac.reduced_changed(None), None);
        assert_eq!(mac.reduced_changed(Some(false)), Some(false));
        let windows = Under::new(true, None);
        assert_eq!(windows.reduced_changed(None), None);
    }

    /// The page reads its look from what the script put on the root element, so both spell it alike.
    #[test]
    fn fonts_grounds_and_defaults_are_the_ones_of_the_ui() {
        let theme = ui("lib/theme.svelte.ts");
        let block = |from: &str| theme.split(from).nth(1).unwrap().split("};").next().unwrap().to_string();
        let families = block("const FAMILIES: Readonly<Record<CodeFont, string>> = {");
        let lines: Vec<&str> = families.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        assert_eq!(lines.len(), FAMILIES.len());
        for (line, (id, family)) in lines.iter().zip(FAMILIES) {
            let quoted = if family.contains('\'') { format!("\"{family}\"") } else { format!("'{family}'") };
            assert_eq!(*line, format!("{id}: {quoted},"));
        }
        let fallbacks: Vec<String> = FALLBACKS.iter().map(|id| format!("FAMILIES.{id}")).collect();
        assert!(theme.contains(&format!("const FALLBACKS = [{}, 'ui-monospace', 'monospace'];", fallbacks.join(", "))));
        for default in [
            "DEFAULT_THEME: ThemeSetting = 'dark'",
            "DEFAULT_TEXT_SIZE: TextSize = 'normal'",
            "DEFAULT_CODE_FONT: CodeFont = 'geistMono'",
        ] {
            assert!(theme.contains(default), "{default}");
        }

        let tokens = ui("styles/tokens.css");
        let ground = |selector: &str| {
            let rule = tokens.split(selector).nth(1).unwrap();
            let value = rule.split("--frame: #").nth(1).unwrap();
            u32::from_str_radix(&value[..6], 16).unwrap()
        };
        let hex = |c: Color| u32::from(c.0) << 16 | u32::from(c.1) << 8 | u32::from(c.2);
        assert_eq!(ground("[data-theme='dark'] {"), hex(DUSK));
        assert_eq!(ground("[data-theme='light'] {"), hex(FOG));
        // One dark theme: no other set of colours for it.
        assert!(!tokens.contains("data-palette"));
        // Nothing in the page's own source decides it, and the page takes the script's ground away.
        let html = ui("app.html");
        assert!(!html.contains("data-theme") && !html.contains("color-scheme"));
        assert!(theme.contains("root.style.removeProperty('background-color');"));
        // The page keeps what it applied where the script looks for it.
        assert!(theme.contains(&format!("export const LOOK_KEY = '{LOOK_KEY}';")));
    }
}
