//! Key presses in a page as the host's chords. A chord names a Windows virtual-key code (what the
//! UI sends, by the key's place on a US keyboard) and the primary modifier as `ctrl`: on macOS
//! that is Command, except for Tab and the key left of 1, where it is Control (Command with
//! those belongs to the system). Control with any other key is never a chord: in a text field it
//! moves the caret. Option alone with a key that types something is no chord either: it types a
//! character, as AltGr does on Windows.

use crate::engine::Chord;

/// The modifiers held with a key.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Held {
    pub command: bool,
    pub control: bool,
    pub option: bool,
    pub shift: bool,
}

const VK_TAB: u16 = 0x09;
const VK_OEM_3: u16 = 0xC0;

/// A key's virtual-key code, and whether it types something, by its macOS key code (the place of
/// the key, as `kVK_*` names it).
pub fn virtual_key(code: u16) -> Option<(u16, bool)> {
    let letter = |c: u8| Some((u16::from(c), true));
    let key = |vk: u16| Some((vk, false));
    let types = |vk: u16| Some((vk, true));
    match code {
        0x00 => letter(b'A'),
        0x01 => letter(b'S'),
        0x02 => letter(b'D'),
        0x03 => letter(b'F'),
        0x04 => letter(b'H'),
        0x05 => letter(b'G'),
        0x06 => letter(b'Z'),
        0x07 => letter(b'X'),
        0x08 => letter(b'C'),
        0x09 => letter(b'V'),
        0x0B => letter(b'B'),
        0x0C => letter(b'Q'),
        0x0D => letter(b'W'),
        0x0E => letter(b'E'),
        0x0F => letter(b'R'),
        0x10 => letter(b'Y'),
        0x11 => letter(b'T'),
        0x12 => letter(b'1'),
        0x13 => letter(b'2'),
        0x14 => letter(b'3'),
        0x15 => letter(b'4'),
        0x16 => letter(b'6'),
        0x17 => letter(b'5'),
        0x18 => types(0xBB), // =
        0x19 => letter(b'9'),
        0x1A => letter(b'7'),
        0x1B => types(0xBD), // -
        0x1C => letter(b'8'),
        0x1D => letter(b'0'),
        0x1E => types(0xDD), // ]
        0x1F => letter(b'O'),
        0x20 => letter(b'U'),
        0x21 => types(0xDB), // [
        0x22 => letter(b'I'),
        0x23 => letter(b'P'),
        0x24 => key(0x0D), // Return
        0x25 => letter(b'L'),
        0x26 => letter(b'J'),
        0x27 => types(0xDE), // '
        0x28 => letter(b'K'),
        0x29 => types(0xBA), // ;
        0x2A => types(0xDC), // \
        0x2B => types(0xBC), // ,
        0x2C => types(0xBF), // /
        0x2D => letter(b'N'),
        0x2E => letter(b'M'),
        0x2F => types(0xBE), // .
        0x30 => key(VK_TAB),
        0x31 => types(0x20), // Space
        0x32 => types(VK_OEM_3),
        0x33 => key(0x08),                          // Delete (Backspace)
        0x35 => key(0x1B),                          // Escape
        0x41 => types(0x6E),                        // keypad .
        0x43 => types(0x6A),                        // keypad *
        0x45 => types(0x6B),                        // keypad +
        0x4B => types(0x6F),                        // keypad /
        0x4C => key(0x0D),                          // keypad Enter
        0x4E => types(0x6D),                        // keypad -
        0x52..=0x59 => types(0x60 + (code - 0x52)), // keypad 0 to 7
        0x5B => types(0x68),                        // keypad 8
        0x5C => types(0x69),                        // keypad 9
        0x7A => key(0x70),                          // F1
        0x78 => key(0x71),
        0x63 => key(0x72),
        0x76 => key(0x73),
        0x60 => key(0x74),
        0x61 => key(0x75),
        0x62 => key(0x76),
        0x64 => key(0x77),
        0x65 => key(0x78),
        0x6D => key(0x79),
        0x67 => key(0x7A),
        0x6F => key(0x7B), // F12
        0x73 => key(0x24), // Home
        0x74 => key(0x21), // Page Up
        0x75 => key(0x2E), // Forward Delete
        0x77 => key(0x23), // End
        0x79 => key(0x22), // Page Down
        0x7B => key(0x25), // Left
        0x7C => key(0x27), // Right
        0x7D => key(0x28), // Down
        0x7E => key(0x26), // Up
        _ => None,
    }
}

/// The chord of a key press, or `None` when it is none (see the module's text).
pub fn chord_of(code: u16, held: Held) -> Option<Chord> {
    let (key, types) = virtual_key(code)?;
    let ctrl = if key == VK_TAB || key == VK_OEM_3 {
        // Command with these is the system's.
        if held.command {
            return None;
        }
        held.control
    } else {
        if held.control {
            return None;
        }
        held.command
    };
    if held.option && !ctrl && types {
        return None;
    }
    Some(Chord { ctrl, shift: held.shift, alt: held.option, key })
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    const fn command() -> Held {
        Held { command: true, control: false, option: false, shift: false }
    }

    fn chord(ctrl: bool, shift: bool, alt: bool, key: u16) -> Option<Chord> {
        Some(Chord { ctrl, shift, alt, key })
    }

    #[test]
    fn command_is_the_primary_modifier() {
        // ⌘K, ⌘⇧P, ⌘⌥B, ⌘1, ⌘, and ⌘= (zoom in).
        assert_eq!(chord_of(0x28, command()), chord(true, false, false, 0x4B));
        assert_eq!(chord_of(0x23, Held { shift: true, ..command() }), chord(true, true, false, 0x50));
        assert_eq!(chord_of(0x0B, Held { option: true, ..command() }), chord(true, false, true, 0x42));
        assert_eq!(chord_of(0x12, command()), chord(true, false, false, 0x31));
        assert_eq!(chord_of(0x2B, command()), chord(true, false, false, 0xBC));
        assert_eq!(chord_of(0x18, command()), chord(true, false, false, 0xBB));
        assert_eq!(chord_of(0x45, command()), chord(true, false, false, 0x6B));
    }

    #[test]
    fn tab_and_the_key_left_of_one_take_control() {
        let control = Held { control: true, ..Held::default() };
        assert_eq!(chord_of(0x30, control), chord(true, false, false, VK_TAB));
        assert_eq!(chord_of(0x30, Held { shift: true, ..control }), chord(true, true, false, VK_TAB));
        assert_eq!(chord_of(0x32, control), chord(true, false, false, VK_OEM_3));
        // ⌘Tab and ⌘` are the system's.
        assert_eq!(chord_of(0x30, command()), None);
        assert_eq!(chord_of(0x32, Held { control: true, ..command() }), None);
        // Tab alone is still a key (the host decides what it keeps).
        assert_eq!(chord_of(0x30, Held::default()), chord(false, false, false, VK_TAB));
    }

    #[test]
    fn control_with_another_key_is_no_chord() {
        let control = Held { control: true, ..Held::default() };
        for code in [0x00, 0x0E, 0x28, 0x7B, 0x60, 0x74] {
            assert_eq!(chord_of(code, control), None, "{code:#x}");
            assert_eq!(chord_of(code, Held { control: true, ..command() }), None, "{code:#x}");
        }
    }

    #[test]
    fn option_types_unless_the_key_types_nothing() {
        let option = Held { option: true, ..Held::default() };
        // ⌥B is ∫, ⌥= is ≠, ⌥Space a non-breaking space.
        for code in [0x0B, 0x18, 0x31, 0x12] {
            assert_eq!(chord_of(code, option), None, "{code:#x}");
        }
        // ⌥← and ⌥F5 type nothing.
        assert_eq!(chord_of(0x7B, option), chord(false, false, true, 0x25));
        assert_eq!(chord_of(0x60, option), chord(false, false, true, 0x74));
    }

    #[test]
    fn function_keys_and_named_keys_have_their_codes() {
        let f: Vec<u16> = [0x7A, 0x78, 0x63, 0x76, 0x60, 0x61, 0x62, 0x64, 0x65, 0x6D, 0x67, 0x6F]
            .iter()
            .map(|c| virtual_key(*c).unwrap().0)
            .collect();
        assert_eq!(f, (0x70..=0x7B).collect::<Vec<u16>>());
        assert_eq!(chord_of(0x63, Held { shift: true, ..Held::default() }), chord(false, true, false, 0x72));
        for (code, vk) in [(0x74, 0x21), (0x79, 0x22), (0x24, 0x0D), (0x35, 0x1B), (0x33, 0x08), (0x52, 0x60)] {
            assert_eq!(virtual_key(code).unwrap().0, vk, "{code:#x}");
        }
        // Every letter once.
        let mut letters: Vec<u16> =
            (0..0x80).filter_map(virtual_key).map(|(vk, _)| vk).filter(|vk| (0x41..=0x5A).contains(vk)).collect();
        letters.sort_unstable();
        assert_eq!(letters, (0x41..=0x5A).collect::<Vec<u16>>());
        assert_eq!(virtual_key(0x0A), None, "the ISO key has no code the UI sends");
        assert_eq!(virtual_key(0x3B), None, "a modifier alone is no key");
    }
}
