//! How the window looks before its page runs (docs/design/redesign/shell.md 2.17, 6.3): the theme, the
//! text size and the code font the user chose, read before the window is built, so that it opens
//! without a flash of the other theme.
//!
//! - The window's ground is the theme's: what shows before the page draws, at an edge that is being
//!   dragged, and while a page that ended is loaded again. Its theme is the user's, or the system's
//!   with System; the page's colour scheme follows it (Tauri). Both follow the setting and the system
//!   ([`follow`]).
//! - A script that runs before the page's first line puts the choice on the root element, where the
//!   stylesheet reads it ([`Look::script`]). It is a fixed template; only whitelisted values get into
//!   it. It gives the root element the ground, too: until the stylesheet is there, a document in a
//!   dark scheme is drawn in a grey of WebView2's own (#121212). From then on the page follows the
//!   settings itself (lib/theme.svelte.ts `applyLook`, which takes that ground away again).

use tauri::utils::config::Color;
use tauri::{AppHandle, Manager, Theme, WebviewWindow};

use crate::ipc::AppState;
use crate::settings::{SettingKey, chosen};
use crate::store::StoreHandle;
use crate::window::MAIN_LABEL;

/// The grounds of Black and Fog (src/styles/tokens.css `--ground`).
const BLACK: Color = Color(0x00, 0x00, 0x00, 0xff);
const FOG: Color = Color(0xee, 0xf0, 0xf2, 0xff);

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

fn ground(theme: Theme) -> Color {
    match theme {
        Theme::Light => FOG,
        _ => BLACK,
    }
}

/// What the user chose, or the defaults.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Look {
    /// "dark", "light" or "system".
    theme: String,
    text_size: String,
    code_font: String,
}

/// Runs in the page before its first line. The root element may not be there yet: then as soon as it
/// is, before anything is drawn. A viewer's frame has a look of its own.
const SCRIPT: &str = r#"(() => {
  if (window.top !== window) return;
  const chosen = __CHOSEN__;
  const put = () => {
    const root = document.documentElement;
    if (!root) return false;
    const dark = chosen.theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : chosen.theme === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    root.style.backgroundColor = dark ? __BLACK__ : __FOG__;
    root.dataset.textSize = chosen.textSize;
    root.style.setProperty('--code-font', chosen.codeFont);
    return true;
  };
  if (!put()) new MutationObserver((_, seen) => put() && seen.disconnect()).observe(document, { childList: true });
})();"#;

impl Look {
    pub fn read(store: &StoreHandle) -> Look {
        let or = |key, default: &str| chosen(store, key).unwrap_or_else(|| default.to_string());
        Look {
            theme: or(SettingKey::UiTheme, "dark"),
            text_size: or(SettingKey::UiTextSize, "normal"),
            code_font: or(SettingKey::UiCodeFont, "geistMono"),
        }
    }

    pub fn script(&self) -> String {
        let chosen = serde_json::json!({
            "theme": self.theme,
            "textSize": self.text_size,
            "codeFont": font_stack(&self.code_font),
        });
        let hex = |c: Color| format!("'#{:02x}{:02x}{:02x}'", c.0, c.1, c.2);
        SCRIPT
            .replace("__CHOSEN__", &chosen.to_string())
            .replace("__BLACK__", &hex(BLACK))
            .replace("__FOG__", &hex(FOG))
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
        let look = Look::read(&store(&[("ui.theme", "light"), ("ui.textSize", "large"), ("ui.codeFont", "consolas")]));
        let script = look.script();
        assert!(script.contains(
            r#"const chosen = {"codeFont":"Consolas, 'Geist Mono Variable', 'Cascadia Mono', ui-monospace, monospace","textSize":"large","theme":"light"};"#
        ));
        assert!(!script.contains("__"), "{script}");
        assert!(script.contains("root.style.backgroundColor = dark ? '#000000' : '#eef0f2';"), "{script}");
        // Not in the viewer frames.
        assert!(script.contains("if (window.top !== window) return;"));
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
            assert_eq!(ground("dark", system), BLACK);
            assert_eq!(ground("light", system), FOG);
        }
        assert_eq!((ground("system", Theme::Dark), ground("system", Theme::Light)), (BLACK, FOG));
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
            let value = rule.split("--ground: #").nth(1).unwrap();
            u32::from_str_radix(&value[..6], 16).unwrap()
        };
        let hex = |c: Color| u32::from(c.0) << 16 | u32::from(c.1) << 8 | u32::from(c.2);
        assert_eq!(ground("[data-theme='dark'] {"), hex(BLACK));
        assert_eq!(ground("[data-theme='light'] {"), hex(FOG));
        // Nothing in the page's own source decides it, and the page takes the script's ground away.
        let html = ui("app.html");
        assert!(!html.contains("data-theme") && !html.contains("color-scheme"));
        assert!(theme.contains("root.style.removeProperty('background-color');"));
    }
}
