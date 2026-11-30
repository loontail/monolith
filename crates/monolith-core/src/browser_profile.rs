//! Browser profiles: a name, a colour, a sign (letters, a drawing or an emoji) and a browser data
//! folder of its own. They know nothing of AI accounts and Git profiles.

use crate::ids::{BrowserProfileId, Timestamp};
use crate::mark::Sign;

/// The colours new profiles take, in this order (`RING_COLORS` of src/lib/identity.ts). A profile can
/// have any of the palette (`crate::mark::COLORS`) besides.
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
    /// One of [`COLORS`] or of the palette.
    pub color: String,
    /// What it shows on its colour; nothing chosen: its letter.
    pub sign: Sign,
    /// "Stay signed in": its data stays when Monolith closes. Off by default.
    pub keep_data: bool,
    pub created_at: Timestamp,
}

impl BrowserProfile {
    /// The profile of a list that is empty.
    pub fn first(id: BrowserProfileId, created_at: Timestamp) -> BrowserProfile {
        let [color, ..] = COLORS;
        BrowserProfile {
            id,
            label: FIRST_LABEL.to_string(),
            color: color.to_string(),
            sign: Sign::default(),
            keep_data: false,
            created_at,
        }
    }
}

/// Why a label is not one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LabelProblem {
    /// Nothing, or more than [`MAX_LABEL`] characters.
    Length,
    /// A control, a line break or a character that turns the text around; or nothing of it is seen.
    Hidden,
}

/// A character that is not seen and takes no room: Unicode's Default_Ignorable_Code_Point
/// (DerivedCoreProperties 16.0). Emoji need some of them (U+200D between two, U+FE0F after one, the
/// tags of a flag), so a name may hold them; they are not what is seen of it, nor what tells two
/// names apart.
fn ignorable(c: char) -> bool {
    matches!(c,
        '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}'..='\u{1160}' | '\u{17b4}'..='\u{17b5}'
        | '\u{180b}'..='\u{180f}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}'
        | '\u{3164}' | '\u{fe00}'..='\u{fe0f}' | '\u{feff}' | '\u{ffa0}' | '\u{fff0}'..='\u{fff8}'
        | '\u{1bca0}'..='\u{1bca3}' | '\u{1d173}'..='\u{1d17a}' | '\u{e0000}'..='\u{e0fff}')
}

/// A character no name holds: a control, a line break, or one that turns the text around it (the
/// bidirectional controls), so that a name would show other than it is.
fn forbidden(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{61c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

/// A blank: a space of any width, or the braille cell without dots.
fn blank(c: char) -> bool {
    c.is_whitespace() || c == '\u{2800}'
}

/// A combining mark of no script: it shows only on the letter before it.
fn mark(c: char) -> bool {
    matches!(c,
        '\u{300}'..='\u{36f}' | '\u{1ab0}'..='\u{1aff}' | '\u{1dc0}'..='\u{1dff}' | '\u{20d0}'..='\u{20ff}'
        | '\u{fe20}'..='\u{fe2f}')
}

/// A label as it is stored: 1 to [`MAX_LABEL`] characters, trimmed, of which one at least is seen
/// on its own. It is stored as it is written (the window gives it in Unicode's NFC form).
pub fn check_label(label: &str) -> Result<String, LabelProblem> {
    let label = label.trim();
    let count = label.chars().count();
    if count == 0 || count > MAX_LABEL {
        return Err(LabelProblem::Length);
    }
    let seen = |c: char| !blank(c) && !ignorable(c) && !mark(c);
    if label.chars().any(forbidden) || !label.chars().any(seen) {
        return Err(LabelProblem::Hidden);
    }
    Ok(label.to_string())
}

/// What is seen of a label, as two are compared: without the characters that are not seen, each
/// run of blanks one space, in one case (upper, then lower: "ß" is "SS").
fn seen_of(label: &str) -> String {
    let mut out = String::with_capacity(label.len());
    let mut space = false;
    for c in label.chars().filter(|c| !ignorable(*c)) {
        if blank(c) {
            space = !out.is_empty();
            continue;
        }
        if space {
            out.push(' ');
            space = false;
        }
        out.extend(c.to_uppercase().flat_map(char::to_lowercase));
    }
    out
}

/// Two labels that look the same are the same: they differ in their case, in characters that are
/// not seen, or in the width of their blanks only.
pub fn same_label(a: &str, b: &str) -> bool {
    seen_of(a) == seen_of(b)
}

/// A colour as it is stored: one of the palette, whatever its case, or of [`COLORS`]. `None` for
/// anything else.
pub fn check_color(color: &str) -> Option<&'static str> {
    crate::mark::check_color(color).or_else(|| COLORS.into_iter().find(|c| *c == color))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_are_trimmed_and_bounded() {
        let longest = "\u{42f}".repeat(MAX_LABEL);
        // Emoji keep what joins and shapes them: a ZWJ sequence, a flag with its selector, one of tags.
        let emoji = [
            "\u{1f469}\u{200d}\u{1f4bb} Work",
            "\u{1f3f3}\u{fe0f}\u{200d}\u{1f308}",
            "\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}",
            "\u{2764}\u{fe0f}",
        ];
        let good = [("Work", "Work"), ("  Open source ", "Open source"), ("Caf\u{e9}", "Caf\u{e9}")];
        for (text, label) in good.into_iter().chain(emoji.map(|e| (e, e))).chain([(longest.as_str(), &*longest)]) {
            assert_eq!(check_label(text).as_deref(), Ok(label), "{text:?}");
        }
        let too_long = "a".repeat(MAX_LABEL + 1);
        for bad in ["", "   ", "\u{3000}", too_long.as_str()] {
            assert_eq!(check_label(bad), Err(LabelProblem::Length), "{bad:?}");
        }
        // Controls, line breaks and what turns the text around; and names of which nothing is seen.
        for bad in [
            "a\nb",
            "a\tb",
            "a\u{7}",
            "a\u{85}b",
            "a\u{2028}b",
            "\u{202e}krow",
            "a\u{2066}b\u{2069}",
            "a\u{200f}",
            "\u{200b}",
            "\u{200d}",
            "\u{feff}",
            "\u{3164}",
            "\u{115f}\u{1160}",
            "\u{ffa0}",
            "\u{180e}",
            "\u{34f}",
            "\u{fe0f}",
            "\u{e0041}",
            "\u{2800}",
            "\u{301}",
            "\u{20dd}\u{200b}",
        ] {
            assert_eq!(check_label(bad), Err(LabelProblem::Hidden), "{bad:?}");
        }
    }

    #[test]
    fn labels_that_look_the_same_are_the_same() {
        for (a, b) in [
            ("Work", "WORK"),
            ("\u{42f}", "\u{44f}"),
            ("Stra\u{df}e", "STRASSE"),
            ("Work", "Work\u{e0041}"),
            ("Work", "Wo\u{200b}rk"),
            ("Work", "\u{feff}Work\u{3164}"),
            ("Open source", "Open\u{a0}\u{a0}source"),
            ("Open source", "  open  source "),
        ] {
            assert!(same_label(a, b), "{a:?} {b:?}");
        }
        for (a, b) in [("Work", "Works"), ("Work", "W ork"), ("\u{1f3f3}\u{fe0f}", "\u{1f3f4}"), ("Cafe", "Caf\u{e9}")]
        {
            assert!(!same_label(a, b), "{a:?} {b:?}");
        }
    }

    #[test]
    fn colours_are_those_of_the_list() {
        for color in COLORS {
            assert_eq!(check_color(color), Some(color));
        }
        assert_eq!(check_color("#8457C9"), Some("#8457c9"), "the palette's, whatever its case");
        assert_eq!(check_color("#c7454f"), Some("#c7454f"));
        for bad in ["", "#12877D", "#000000", "red", "url(x)"] {
            assert_eq!(check_color(bad), None, "{bad:?}");
        }
        let first = BrowserProfile::first(BrowserProfileId::new("a"), Timestamp(7));
        assert_eq!((first.label.as_str(), first.color.as_str(), first.keep_data), ("Default", COLORS[0], false));
        assert!(first.sign.is_plain());
        assert!(check_label(FIRST_LABEL).is_ok());
    }
}
