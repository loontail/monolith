//! Browser profiles (docs/design/redesign/browser.md 0.1): a name, a colour and a browser data
//! folder of its own. They know nothing of AI accounts and Git profiles.

use crate::ids::{BrowserProfileId, Timestamp};

/// The colours a profile can have, in the order new ones take them (`RING_COLORS` of
/// src/lib/identity.ts).
pub const COLORS: [&str; 8] = ["#8457c9", "#2f6fd0", "#12877d", "#b03f8e", "#5a5fd0", "#4a7193", "#b4552d", "#6b7230"];
/// What the first one is called.
pub const FIRST_LABEL: &str = "Default";
/// The longest label, in characters.
pub const MAX_LABEL: usize = 40;

/// Whose sign-ins a page uses.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BrowserProfile {
    pub id: BrowserProfileId,
    pub label: String,
    /// One of [`COLORS`].
    pub color: String,
    /// "Stay signed in": its data stays when Monolith closes. Off by default (D4).
    pub keep_data: bool,
    pub created_at: Timestamp,
}

impl BrowserProfile {
    /// The profile of a list that is empty.
    pub fn first(id: BrowserProfileId, created_at: Timestamp) -> BrowserProfile {
        let [color, ..] = COLORS;
        BrowserProfile { id, label: FIRST_LABEL.to_string(), color: color.to_string(), keep_data: false, created_at }
    }
}

/// A character nobody may put into a name: it is not seen, or turns the text around.
fn hidden(c: char) -> bool {
    c.is_control()
        || matches!(c,
            '\u{ad}' | '\u{61c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
}

/// A label as it is stored: 1 to [`MAX_LABEL`] characters, trimmed. `None` when it is none.
pub fn check_label(label: &str) -> Option<String> {
    let label = label.trim();
    let plain = !label.is_empty() && label.chars().count() <= MAX_LABEL && !label.chars().any(hidden);
    plain.then(|| label.to_string())
}

/// Two labels that differ in their case only are the same.
pub fn same_label(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// A colour as it is stored. `None` when it is none of [`COLORS`].
pub fn check_color(color: &str) -> Option<&'static str> {
    COLORS.into_iter().find(|c| *c == color)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_are_trimmed_and_bounded() {
        let longest = "\u{42f}".repeat(MAX_LABEL);
        for (text, label) in [("Work", "Work"), ("  Open source ", "Open source"), (longest.as_str(), &longest)] {
            assert_eq!(check_label(text).as_deref(), Some(label));
        }
        let too_long = "a".repeat(MAX_LABEL + 1);
        for bad in ["", "   ", "a\nb", "a\u{7}", "\u{202e}krow", "a\u{200b}", "\u{feff}a", too_long.as_str()] {
            assert_eq!(check_label(bad), None, "{bad:?}");
        }
        assert!(same_label("Work", "WORK") && same_label("\u{42f}", "\u{44f}") && !same_label("Work", "Works"));
    }

    #[test]
    fn colours_are_those_of_the_list() {
        for color in COLORS {
            assert_eq!(check_color(color), Some(color));
        }
        for bad in ["", "#8457C9", "#000000", "red", "url(x)"] {
            assert_eq!(check_color(bad), None, "{bad:?}");
        }
        let first = BrowserProfile::first(BrowserProfileId::new("a"), Timestamp(7));
        assert_eq!((first.label.as_str(), first.color.as_str(), first.keep_data), ("Default", COLORS[0], false));
        assert!(check_label(FIRST_LABEL).is_some());
    }
}
