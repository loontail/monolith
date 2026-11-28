//! What an AI account or a browser profile shows on its colour: its first letter, or a sign the
//! user chose for it from a few plain drawings (never a product's mark). The UI draws them
//! (`MARK_GLYPHS` of src/lib/identity.ts: the same names in the same order).

/// The signs, in the order the UI offers them; the first is the letter.
pub const GLYPHS: [&str; 16] = [
    "initial",
    "user",
    "house",
    "briefcase",
    "building",
    "graduation",
    "code",
    "flask",
    "rocket",
    "globe",
    "leaf",
    "mountain",
    "moon",
    "star",
    "heart",
    "coffee",
];

/// The letter: what an account or a profile shows until the user chose another sign.
pub const INITIAL: &str = GLYPHS[0];

/// One of [`GLYPHS`], or `None` for anything else.
pub fn check_glyph(text: &str) -> Option<&'static str> {
    GLYPHS.into_iter().find(|g| *g == text)
}

/// A stored sign as one there is: the letter for nothing, and for what is no sign (any more).
pub fn glyph_or_initial(stored: Option<&str>) -> &'static str {
    stored.and_then(check_glyph).unwrap_or(INITIAL)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_are_known_names_and_everything_else_is_the_letter() {
        assert_eq!(INITIAL, "initial");
        let mut seen = GLYPHS.to_vec();
        seen.sort_unstable();
        seen.dedup();
        assert_eq!(seen.len(), GLYPHS.len(), "all different");
        for glyph in GLYPHS {
            assert_eq!(check_glyph(glyph), Some(glyph));
            assert_eq!(glyph_or_initial(Some(glyph)), glyph);
        }
        for bad in ["", "Rocket", "rocket ", "logo", "<svg>"] {
            assert_eq!(check_glyph(bad), None, "{bad:?}");
            assert_eq!(glyph_or_initial(Some(bad)), INITIAL);
        }
        assert_eq!(glyph_or_initial(None), INITIAL);
    }
}
