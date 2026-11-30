//! What an AI account, a browser profile or a project shows on its colour, and the colours: its
//! letters (the first of its name, or one or two the user typed), a sign the user chose from plain
//! drawings (never a product's mark), or an emoji of the Fluent set the app ships. The UI draws them
//! (`GLYPH_GROUPS` and `IDENTITY_COLORS` of src/lib/identity.ts: the same names in the same order;
//! the emoji in static/emoji/, whose ids are `emoji.txt` here).

/// The signs, in the order the UI offers them, its groups one after the other; the first is the
/// letters.
pub const GLYPHS: [&str; 271] = [
    "initial",
    "briefcase",
    "building",
    "landmark",
    "library",
    "book",
    "book-open",
    "notebook-pen",
    "graduation",
    "school",
    "pen-tool",
    "pencil",
    "ruler",
    "calculator",
    "presentation",
    "chart-line",
    "chart-pie",
    "clipboard-list",
    "folder",
    "file-text",
    "archive",
    "calendar",
    "clock",
    "mail",
    "inbox",
    "send",
    "megaphone",
    "handshake",
    "users",
    "user",
    "id-card",
    "award",
    "target",
    "lightbulb",
    "flask",
    "microscope",
    "telescope",
    "atom",
    "dna",
    "scale",
    "gavel",
    "stethoscope",
    "wallet",
    "piggy-bank",
    "banknote",
    "coins",
    "store",
    "shopping-cart",
    "shopping-bag",
    "package",
    "house",
    "map",
    "map-pin",
    "compass",
    "globe",
    "earth",
    "mountain",
    "mountain-snow",
    "tent",
    "castle",
    "factory",
    "warehouse",
    "hotel",
    "hospital",
    "tree",
    "trees",
    "tree-palm",
    "waves",
    "anchor",
    "ship",
    "sailboat",
    "plane",
    "car",
    "bus",
    "train-front",
    "tram-front",
    "bike",
    "rocket",
    "fuel",
    "signpost",
    "route",
    "navigation",
    "flag",
    "fence",
    "lamp-desk",
    "sun",
    "moon",
    "leaf",
    "sprout",
    "flower",
    "flower-2",
    "clover",
    "tree-deciduous",
    "shell",
    "feather",
    "bird",
    "fish",
    "cat",
    "dog",
    "rabbit",
    "turtle",
    "snail",
    "bug",
    "rat",
    "squirrel",
    "panda",
    "paw-print",
    "egg",
    "apple",
    "cherry",
    "citrus",
    "grape",
    "banana",
    "carrot",
    "wheat",
    "nut",
    "cloud-rain",
    "cloud-snow",
    "snowflake",
    "flame",
    "droplet",
    "wind",
    "rainbow",
    "zap",
    "sunrise",
    "sunset",
    "moon-star",
    "star",
    "sparkles",
    "orbit",
    "code",
    "terminal",
    "cpu",
    "server",
    "database",
    "cloud",
    "hard-drive",
    "monitor",
    "laptop",
    "smartphone",
    "tablet",
    "keyboard",
    "mouse",
    "gamepad-2",
    "headphones",
    "radio",
    "wifi",
    "battery",
    "plug",
    "cable",
    "router",
    "satellite",
    "satellite-dish",
    "bot",
    "brain",
    "circuit-board",
    "microchip",
    "binary",
    "braces",
    "shield",
    "lock",
    "key",
    "fingerprint",
    "scan",
    "qr-code",
    "layers",
    "box",
    "boxes",
    "blocks",
    "puzzle",
    "component",
    "workflow",
    "network",
    "webhook",
    "container",
    "cog",
    "wrench",
    "hammer",
    "drill",
    "pickaxe",
    "construction",
    "coffee",
    "cup-soda",
    "beer",
    "wine",
    "pizza",
    "cake",
    "cookie",
    "ice-cream-cone",
    "candy",
    "popcorn",
    "sandwich",
    "soup",
    "croissant",
    "utensils",
    "chef-hat",
    "gift",
    "palette",
    "brush",
    "paintbrush",
    "camera",
    "film",
    "music",
    "guitar",
    "piano",
    "drum",
    "mic",
    "glasses",
    "shirt",
    "crown",
    "gem",
    "diamond",
    "umbrella",
    "bell",
    "lamp",
    "hourglass",
    "watch",
    "alarm-clock",
    "scissors",
    "paperclip",
    "pin",
    "magnet",
    "dice-5",
    "trophy",
    "medal",
    "ticket",
    "dumbbell",
    "volleyball",
    "backpack",
    "luggage",
    "sword",
    "wand-sparkles",
    "ghost",
    "skull",
    "baby",
    "heart",
    "infinity",
    "hash",
    "at-sign",
    "asterisk",
    "circle",
    "square",
    "triangle",
    "hexagon",
    "octagon",
    "pentagon",
    "shapes",
    "bookmark",
    "tag",
    "check",
    "badge-check",
    "shield-check",
    "smile",
    "laugh",
    "thumbs-up",
    "hand",
    "quote",
    "sigma",
    "pi",
    "omega",
    "percent",
    "ampersand",
    "euro",
    "dollar-sign",
    "circle-dot",
    "eye",
    "recycle",
    "radiation",
    "biohazard",
    "sparkle",
    "star-half",
];

/// The letters: what a mark shows until the user chose another sign.
pub const INITIAL: &str = GLYPHS[0];

/// One of [`GLYPHS`], or `None` for anything else.
pub fn check_glyph(text: &str) -> Option<&'static str> {
    GLYPHS.into_iter().find(|g| *g == text)
}

/// A stored sign as one there is: the letters for nothing, and for what is no sign (any more).
pub fn glyph_or_initial(stored: Option<&str>) -> &'static str {
    stored.and_then(check_glyph).unwrap_or(INITIAL)
}

/// The colours an account, a browser profile or a project can have, in the order of their hues
/// (white letters read on each at 4.5:1): the UI's `IDENTITY_COLORS`. What each kind takes when it
/// is new is a list of its own, of these.
pub const COLORS: [&str; 24] = [
    "#c7454f", // crimson
    "#b4552d", // rust
    "#a7610c", // amber
    "#8e6e0c", // ochre
    "#6b7230", // olive
    "#3f7f3a", // green
    "#178357", // emerald
    "#2f7d6b", // sea
    "#108178", // teal
    "#057e90", // cyan
    "#017aa5", // azure
    "#4a7193", // steel
    "#2f6fd0", // blue
    "#5a5fd0", // indigo
    "#8457c9", // violet
    "#9b55bc", // purple
    "#a950a8", // orchid
    "#b03f8e", // magenta
    "#aa4c7b", // plum
    "#c2476e", // rose
    "#796e63", // stone
    "#7a6a7d", // mauve
    "#6f7072", // graphite
    "#677181", // slate
];

/// One of [`COLORS`] as the list writes it, whatever its case; `None` for anything else.
pub fn check_color(text: &str) -> Option<&'static str> {
    COLORS.into_iter().find(|c| c.eq_ignore_ascii_case(text))
}

/// The emoji, one id a line, `*` after one that has skin tones (written by
/// scripts/vendor-emoji.mjs with the pictures).
const EMOJI: &str = include_str!("emoji.txt");

/// The skin tones an emoji that has them can be shown in, as the end of its id (`waving_hand-dark`).
pub const TONES: [&str; 5] = ["light", "medium_light", "medium", "medium_dark", "dark"];

/// An emoji there is a picture of, in its tone: `fox`, `waving_hand`, `waving_hand-medium_dark`.
/// `None` for anything else.
pub fn check_emoji(text: &str) -> Option<&str> {
    let (id, tone) = match text.split_once('-') {
        Some((id, tone)) => (id, Some(tone)),
        None => (text, None),
    };
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_') {
        return None;
    }
    let toned = EMOJI.lines().find_map(|line| match line.strip_suffix('*') {
        Some(name) if name == id => Some(true),
        None if line == id => Some(false),
        _ => None,
    })?;
    match tone {
        None => Some(text),
        Some(tone) if toned && TONES.contains(&tone) => Some(text),
        Some(_) => None,
    }
}

/// The most letters a mark shows.
pub const MAX_LETTERS: usize = 2;

/// Letters as a mark keeps them: one or two letters or digits, upper case; `None` for anything else.
pub fn check_letters(text: &str) -> Option<String> {
    let text = text.trim();
    let count = text.chars().count();
    (count > 0 && count <= MAX_LETTERS && text.chars().all(char::is_alphanumeric)).then(|| text.to_uppercase())
}

/// What a mark shows on its colour, as it is kept: an emoji, else a sign, else letters (those the
/// user typed, or, without them, those of its name).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Sign {
    /// One of [`GLYPHS`] but [`INITIAL`]; `None`: the emoji or the letters.
    pub glyph: Option<&'static str>,
    /// An emoji ([`check_emoji`]); it stands for the sign and the letters.
    pub emoji: Option<String>,
    /// One or two letters the user typed ([`check_letters`]), with neither a sign nor an emoji.
    pub letters: Option<String>,
}

/// Why a sign is not one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SignProblem {
    Glyph,
    Emoji,
    Letters,
}

impl Sign {
    /// A sign the UI sends: a sign of [`GLYPHS`] (`initial`: the letters), maybe an emoji, maybe
    /// letters. What one part makes moot is dropped: with an emoji, the sign and the letters; with a
    /// sign, the letters.
    pub fn check(glyph: &str, emoji: Option<&str>, letters: Option<&str>) -> Result<Sign, SignProblem> {
        let glyph = check_glyph(glyph).ok_or(SignProblem::Glyph)?;
        if let Some(emoji) = emoji {
            let emoji = check_emoji(emoji).ok_or(SignProblem::Emoji)?;
            return Ok(Sign { glyph: None, emoji: Some(emoji.to_string()), letters: None });
        }
        if glyph != INITIAL {
            return Ok(Sign { glyph: Some(glyph), emoji: None, letters: None });
        }
        let letters = letters.map(|text| check_letters(text).ok_or(SignProblem::Letters)).transpose()?;
        Ok(Sign { glyph: None, emoji: None, letters })
    }

    /// A sign as it was stored: each part that is none (any more) is left out, and what one part
    /// makes moot is dropped.
    pub fn stored(glyph: Option<&str>, emoji: Option<&str>, letters: Option<&str>) -> Sign {
        if let Some(emoji) = emoji.and_then(check_emoji) {
            return Sign { glyph: None, emoji: Some(emoji.to_string()), letters: None };
        }
        match glyph.and_then(check_glyph).filter(|g| *g != INITIAL) {
            Some(glyph) => Sign { glyph: Some(glyph), emoji: None, letters: None },
            None => Sign { glyph: None, emoji: None, letters: letters.and_then(check_letters) },
        }
    }

    /// The sign's name in [`GLYPHS`]: `initial` for the letters and for an emoji.
    pub fn glyph_name(&self) -> &'static str {
        self.glyph.unwrap_or(INITIAL)
    }

    /// Nothing but the letters of the name.
    pub fn is_plain(&self) -> bool {
        self.glyph.is_none() && self.emoji.is_none() && self.letters.is_none()
    }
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
        // The signs accounts, browser profiles and projects had before stay signs.
        for old in [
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
            "map",
            "box",
            "layers",
            "database",
            "server",
            "terminal",
            "cpu",
            "puzzle",
            "book",
            "wrench",
            "palette",
            "tree",
            "gem",
            "hammer",
            "feather",
            "flame",
            "zap",
        ] {
            assert_eq!(check_glyph(old), Some(old));
        }
    }

    #[test]
    fn colours_are_the_palette_whatever_their_case() {
        let mut seen = COLORS.to_vec();
        seen.sort_unstable();
        seen.dedup();
        assert_eq!(seen.len(), 24);
        assert_eq!(check_color("#8457C9"), Some("#8457c9"));
        for bad in ["", "#12877d", "8457c9", "#8457c9 ", "red"] {
            assert_eq!(check_color(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn an_emoji_is_one_of_the_set_in_a_tone_it_has() {
        assert!(EMOJI.lines().count() > 1500);
        for good in ["fox", "grinning_face", "waving_hand", "waving_hand-medium_dark", "keycap_hashtag"] {
            assert_eq!(check_emoji(good), Some(good), "{good:?}");
        }
        for bad in [
            "",
            "Fox",
            "fox-dark",
            "waving_hand-",
            "waving_hand-purple",
            "waving_hand-dark-dark",
            "../fox",
            "fox.webp",
            "waving",
            "-dark",
            "fox ",
        ] {
            assert_eq!(check_emoji(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn letters_are_one_or_two_letters_or_digits() {
        assert_eq!(check_letters(" ab ").as_deref(), Some("AB"));
        assert_eq!(check_letters("7").as_deref(), Some("7"));
        assert_eq!(check_letters("Жк").as_deref(), Some("ЖК"));
        for bad in ["", "  ", "abc", "a!", "a b"] {
            assert_eq!(check_letters(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn a_sign_keeps_what_shows_and_drops_what_is_moot() {
        let sign = |glyph: Option<&'static str>, emoji: Option<&str>, letters: Option<&str>| Sign {
            glyph,
            emoji: emoji.map(str::to_string),
            letters: letters.map(str::to_string),
        };
        assert_eq!(Sign::check("initial", None, None), Ok(Sign::default()));
        assert!(Sign::default().is_plain());
        assert_eq!(Sign::check("rocket", None, Some("ab")), Ok(sign(Some("rocket"), None, None)));
        assert_eq!(Sign::check("rocket", Some("fox"), Some("ab")), Ok(sign(None, Some("fox"), None)));
        assert_eq!(Sign::check("initial", None, Some(" ab ")), Ok(sign(None, None, Some("AB"))));
        assert_eq!(Sign::check("logo", None, None), Err(SignProblem::Glyph));
        assert_eq!(Sign::check("initial", Some("logo"), None), Err(SignProblem::Emoji));
        assert_eq!(Sign::check("initial", None, Some("abc")), Err(SignProblem::Letters));
        assert_eq!(Sign::check("rocket", None, None).map(|s| s.glyph_name()), Ok("rocket"));
        assert_eq!(Sign::check("initial", Some("fox"), None).map(|s| s.glyph_name()), Ok("initial"));

        // What was stored and is none any more is left out.
        assert_eq!(Sign::stored(Some("gone"), Some("gone"), Some("abc")), Sign::default());
        assert_eq!(Sign::stored(Some("moon"), Some("gone"), None), sign(Some("moon"), None, None));
        assert_eq!(Sign::stored(Some("moon"), Some("fox"), Some("ab")), sign(None, Some("fox"), None));
        assert_eq!(Sign::stored(None, None, Some("xy")), sign(None, None, Some("XY")));
    }
}
