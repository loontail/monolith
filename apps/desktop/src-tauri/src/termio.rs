//! The raw-byte terminal channel shared by the sign-in console (terminals.rs) and the
//! user's shell terminals (shells/): output goes to the UI as `InvokeResponseBody::Raw` (an
//! `ArrayBuffer` in TypeScript; never JSON number arrays, never `emit`), and every write
//! and resize is checked against the same limits.

use tauri::ipc::{InvokeResponseBody, IpcResponse};

use crate::runtime::CommandError;

/// Largest single write (the user's typing or one part of a paste).
pub const MAX_WRITE_BYTES: usize = 64 << 10;
/// Terminal size limits for resizes (and clamps for starts).
pub const MIN_SIZE: u16 = 2;
pub const MAX_COLS: u16 = 1000;
pub const MAX_ROWS: u16 = 500;

/// Checks a size the UI asks for.
pub fn check_size(cols: u16, rows: u16) -> Result<(), CommandError> {
    if (MIN_SIZE..=MAX_COLS).contains(&cols) && (MIN_SIZE..=MAX_ROWS).contains(&rows) {
        Ok(())
    } else {
        Err(CommandError::invalid(format!(
            "the terminal size must be {MIN_SIZE}-{MAX_COLS} columns and {MIN_SIZE}-{MAX_ROWS} rows"
        )))
    }
}

/// Terminal sizes the UI may ask for (columns, rows), clamped for a start.
pub fn clamp_size(cols: u16, rows: u16) -> (u16, u16) {
    (cols.clamp(MIN_SIZE, MAX_COLS), rows.clamp(MIN_SIZE, MAX_ROWS))
}

/// Checks the length of one write.
pub fn check_write(data: &str) -> Result<(), CommandError> {
    if data.len() > MAX_WRITE_BYTES {
        return Err(CommandError::invalid(format!("at most {} KiB per write", MAX_WRITE_BYTES >> 10)));
    }
    Ok(())
}

/// Raw terminal output: an `ArrayBuffer` in TypeScript.
pub struct TerminalBytes(pub Vec<u8>);

impl specta::Type for TerminalBytes {
    fn definition(_: &mut specta::Types) -> specta::datatype::DataType {
        specta_typescript::define("ArrayBuffer").into()
    }
}

impl IpcResponse for TerminalBytes {
    fn body(self) -> tauri::Result<InvokeResponseBody> {
        Ok(InvokeResponseBody::Raw(self.0))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_and_writes_are_checked() {
        assert!(check_size(2, 2).is_ok() && check_size(1000, 500).is_ok());
        for (c, r) in [(1, 30), (120, 1), (1001, 30), (120, 501), (0, 0)] {
            assert!(check_size(c, r).is_err(), "{c}x{r}");
        }
        assert_eq!(clamp_size(0, 0), (2, 2));
        assert_eq!(clamp_size(5000, 5000), (1000, 500));
        assert_eq!(clamp_size(120, 30), (120, 30));
        assert!(check_write(&"x".repeat(MAX_WRITE_BYTES)).is_ok());
        assert!(check_write(&"x".repeat(MAX_WRITE_BYTES + 1)).is_err());
    }
}
