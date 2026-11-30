//! How the window looks before its page runs: the theme, the dark palette, the
//! text size and the code font the user chose, read before the window is built, so that it opens
//! without a flash of the other theme.
//!
//! - The window's ground is the theme's (in the dark one, its palette's): what shows before the
//!   page draws, at an edge that is being
//!   dragged, and while a page that ended is loaded again. Its theme is the user's, or the system's
//!   with System; the page's colour scheme follows it (Tauri). Both follow the setting and the system
//!   ([`follow`]).
//! - A script that runs before the page's first line puts the choice on the root element, where the
//!   stylesheet reads it ([`Look::script`]). It is a fixed template (look.js); only whitelisted values
//!   get into it. It gives the root element the ground, too: until the stylesheet is there, a document
//!   in a dark scheme is drawn in a grey of WebView2's own (#121212). From then on the page follows
//!   the settings itself (lib/theme.svelte.ts `applyLook`, which takes that ground away again).
//! - The script is the window's for good, but the page is loaded again after its process ended, or
//!   on a reload: then it starts in the look the page applied last, which the page keeps in the
//!   window's session storage ([`LOOK_KEY`]; gone with the window), as far as the same whitelist
//!   allows it. A choice made since the start does not flash back to the one of the start.

use tauri::utils::config::Color;
use tauri::{AppHandle, Manager, Theme, WebviewWindow};

use crate::ipc::AppState;
use crate::settings::{DARK_PALETTES, SettingKey, TEXT_SIZES, THEMES, chosen};
use crate::store::StoreHandle;
use crate::window::MAIN_LABEL;

/// Where the page keeps the look it applied last (`LOOK_KEY` in src/lib/theme.svelte.ts).
const LOOK_KEY: &str = "monolith.look";

/// The grounds of Fog and of Black in each of its palettes, Zinc first (src/styles/tokens.css
/// `--ground`).
const FOG: Color = Color(0xf5, 0xf7, 0xf9, 0xff);
const BLACK: [(&str, Color); 7] = [
    ("zinc", Color(0x1b, 0x1b, 0x1b, 0xff)),
    ("ember", Color(0x1d, 0x1b, 0x19, 0xff)),
    ("midnight", Color(0x0f, 0x15, 0x24, 0xff)),
    ("dusk", Color(0x26, 0x2a, 0x30, 0xff)),
    ("pine", Color(0x12, 0x1a, 0x19, 0xff)),
    ("indigo", Color(0x17, 0x15, 0x1f, 0xff)),
    ("contrast", Color(0x0b, 0x0b, 0x0c, 0xff)),
];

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

fn ground(theme: Theme, palette: &str) -> Color {
    match theme {
        Theme::Light => FOG,
        _ => BLACK.iter().find(|(known, _)| *known == palette).unwrap_or(&BLACK[0]).1,
    }
}

/// What the user chose, or the defaults.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Look {
    /// "dark", "light" or "system".
    theme: String,
    dark_palette: String,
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
            dark_palette: or(SettingKey::UiDarkPalette, "zinc"),
            text_size: or(SettingKey::UiTextSize, "normal"),
            code_font: or(SettingKey::UiCodeFont, "geistMono"),
        }
    }

    /// The start script: the template, called with JSON made of whitelisted values only.
    pub fn script(&self) -> String {
        let hex = |c: Color| format!("#{:02x}{:02x}{:02x}", c.0, c.1, c.2);
        let fonts: serde_json::Map<String, serde_json::Value> =
            FAMILIES.iter().map(|(id, _)| ((*id).to_string(), font_stack(id).into())).collect();
        let mut grounds: serde_json::Map<String, serde_json::Value> =
            BLACK.iter().map(|(palette, c)| ((*palette).to_string(), hex(*c).into())).collect();
        grounds.insert("fog".into(), hex(FOG).into());
        let args = serde_json::json!({
            "chosen": {
                "theme": self.theme,
                "darkPalette": self.dark_palette,
                "textSize": self.text_size,
                "codeFont": self.code_font,
            },
            "themes": THEMES,
            "darkPalettes": DARK_PALETTES,
            "textSizes": TEXT_SIZES,
            "fonts": fonts,
            "grounds": grounds,
            "key": LOOK_KEY,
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
        ground(self.theme().unwrap_or(system), &self.dark_palette)
    }

    /// Gives the window and its page their theme, and both the ground of that theme.
    pub fn paint(&self, window: &WebviewWindow) {
        let system = window.set_theme(self.theme()).and_then(|()| window.theme());
        let painted = system.and_then(|system| window.set_background_color(Some(self.ground(system))));
        if let Err(e) = painted {
            tracing::warn!(error = %e, "cannot give the window its theme");
        }
    }
}

/// The theme of the app or of the system changed: the window's theme and ground follow. From any thread.
pub fn follow(app: &AppHandle) {
    if let (Some(window), Some(state)) = (app.get_webview_window(MAIN_LABEL), app.try_state::<AppState>()) {
        Look::read(&state.store).paint(&window);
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
        let look = Look::read(&store(&[
            ("ui.theme", "light"),
            ("ui.darkPalette", "pine"),
            ("ui.textSize", "large"),
            ("ui.codeFont", "consolas"),
        ]));
        let script = look.script();
        // The template, called with one object of JSON.
        let call = script.strip_prefix(&format!("({})(", SCRIPT.trim_end())).unwrap();
        let args: Value = serde_json::from_str(call.strip_suffix(");").unwrap()).unwrap();
        assert_eq!(
            args["chosen"],
            serde_json::json!({ "theme": "light", "darkPalette": "pine", "textSize": "large", "codeFont": "consolas" })
        );
        assert_eq!(args["themes"], serde_json::json!(["dark", "light", "system"]));
        assert_eq!(
            args["darkPalettes"],
            serde_json::json!(["zinc", "ember", "midnight", "dusk", "pine", "indigo", "contrast"])
        );
        assert_eq!(args["textSizes"], serde_json::json!(["small", "normal", "large"]));
        assert_eq!(
            args["fonts"]["consolas"],
            "Consolas, 'Geist Mono Variable', 'Cascadia Mono', ui-monospace, monospace"
        );
        assert_eq!(args["grounds"]["zinc"], "#1b1b1b");
        assert_eq!(args["grounds"]["pine"], "#121a19");
        assert_eq!(args["grounds"]["fog"], "#f5f7f9");
        assert_eq!(args["key"], LOOK_KEY);
        assert_eq!(args.as_object().unwrap().len(), 7);
        // Every code font the script may take from the page is one a setting may hold.
        let fonts = args["fonts"].as_object().unwrap();
        assert_eq!(fonts.len(), FAMILIES.len());
        for id in fonts.keys() {
            assert!(SettingKey::UiCodeFont.validate(&Value::from(id.as_str())).is_ok(), "{id}");
        }
        for (list, key) in [
            (&args["themes"], SettingKey::UiTheme),
            (&args["darkPalettes"], SettingKey::UiDarkPalette),
            (&args["textSizes"], SettingKey::UiTextSize),
        ] {
            for value in list.as_array().unwrap() {
                assert!(key.validate(value).is_ok(), "{value}");
            }
        }
        // A ground for every palette the script may take, and for Fog.
        let grounds = args["grounds"].as_object().unwrap();
        assert_eq!(grounds.len(), DARK_PALETTES.len() + 1);
        for palette in DARK_PALETTES {
            assert!(grounds.contains_key(palette), "{palette}");
        }
        // Not in the viewer frames.
        assert!(SCRIPT.contains("if (window.top !== window) return;"));
    }

    /// A value that is not on the list (an edited database) never gets into the page.
    #[test]
    fn a_stored_value_nobody_chose_reads_as_the_default() {
        let default = Look::read(&store(&[]));
        assert_eq!(
            default,
            Look {
                theme: "dark".into(),
                dark_palette: "zinc".into(),
                text_size: "normal".into(),
                code_font: "geistMono".into()
            }
        );
        let bad = "'); alert(1); ('";
        assert_eq!(
            Look::read(&store(&[
                ("ui.theme", bad),
                ("ui.darkPalette", bad),
                ("ui.textSize", bad),
                ("ui.codeFont", bad)
            ])),
            default
        );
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
        let zinc = BLACK[0].1;
        for system in [Theme::Dark, Theme::Light] {
            assert_eq!(ground("dark", system), zinc);
            assert_eq!(ground("light", system), FOG);
        }
        assert_eq!((ground("system", Theme::Dark), ground("system", Theme::Light)), (zinc, FOG));
        // The dark ground is the palette's; Fog has one.
        let midnight = |theme: &str| {
            Look::read(&store(&[("ui.theme", theme), ("ui.darkPalette", "midnight")])).ground(Theme::Dark)
        };
        assert_eq!(midnight("dark"), Color(0x0f, 0x15, 0x24, 0xff));
        assert_eq!(midnight("light"), FOG);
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
            "DEFAULT_DARK_PALETTE: DarkPalette = 'zinc'",
            "DEFAULT_TEXT_SIZE: TextSize = 'normal'",
            "DEFAULT_CODE_FONT: CodeFont = 'geistMono'",
        ] {
            assert!(theme.contains(default), "{default}");
        }

        let tokens = ui("styles/tokens.css");
        let ground = |selector: &str| {
            let rule = tokens.split(selector).nth(1).unwrap();
            let value = rule.split("--ground: #").nth(1).unwrap();
            u32::from_str_radix(&value[..6], 16).unwrap()
        };
        let hex = |c: Color| u32::from(c.0) << 16 | u32::from(c.1) << 8 | u32::from(c.2);
        assert_eq!(ground("[data-theme='dark'] {"), hex(BLACK[0].1));
        for (palette, color) in &BLACK[1..] {
            assert_eq!(ground(&format!("[data-theme='dark'][data-palette='{palette}'] {{")), hex(*color), "{palette}");
        }
        assert_eq!(BLACK.map(|(palette, _)| palette), DARK_PALETTES);
        assert_eq!(ground("[data-theme='light'] {"), hex(FOG));
        // Nothing in the page's own source decides it, and the page takes the script's ground away.
        let html = ui("app.html");
        assert!(!html.contains("data-theme") && !html.contains("color-scheme"));
        assert!(theme.contains("root.style.removeProperty('background-color');"));
        // The page keeps what it applied where the script looks for it.
        assert!(theme.contains(&format!("export const LOOK_KEY = '{LOOK_KEY}';")));
    }
}
