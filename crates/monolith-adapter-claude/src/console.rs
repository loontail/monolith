//! Pseudo-console spawns with the bundled ConPTY and the inbox fallback (ADR 0002).
//!
//! The bundled `conpty.dll` with its `OpenConsole.exe` is preferred: only it passes the
//! OSC 7501 capability reply to the child. When the files are missing or the bundled
//! spawn fails, the inbox ConPTY hosts the session instead, OSC 7501 answering is off
//! (the inbox host drops the reply), and the caller gets a warning to show.

use std::path::{Path, PathBuf};

use monolith_pty::{ConptySource, EventSink, PtyConfig, PtyError, PtySession};

/// Which ConPTY to try first.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ConptyPreference {
    /// `conpty.dll` at this absolute path (normally next to `monolith.exe`), falling back
    /// to the inbox ConPTY with a warning.
    Bundled(PathBuf),
    /// The inbox ConPTY only (OSC 7501 status is unavailable).
    Inbox,
}

impl ConptyPreference {
    /// The shipped layout next to the running executable (brief §7, monolith-pty README).
    pub fn beside_current_exe() -> ConptyPreference {
        match ConptySource::beside_current_exe() {
            Ok(ConptySource::Bundled(dll)) => ConptyPreference::Bundled(dll),
            _ => ConptyPreference::Inbox,
        }
    }
}

/// How a spawn was hosted.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConsoleInfo {
    pub bundled: bool,
    /// `PtySession::console_host()`.
    pub host: String,
    /// Why the bundled ConPTY was not used, when it was preferred.
    pub fallback_reason: Option<String>,
}

/// True when the bundled files are where `conpty.dll` looks for its console host.
pub fn bundled_files_present(dll: &Path) -> bool {
    let Some(dir) = dll.parent() else { return false };
    dll.is_file()
        && (dir.join("OpenConsole.exe").is_file()
            || dir.join("x64").join("OpenConsole.exe").is_file()
            || dir.join("arm64").join("OpenConsole.exe").is_file())
}

/// Spawns `config` (its `conpty` and `answer_osc7501` fields are set here) with a sink
/// from `make_sink`; a failed bundled attempt drops its sink and the inbox attempt gets a
/// fresh one.
pub fn spawn(
    mut config: PtyConfig,
    preference: &ConptyPreference,
    make_sink: &dyn Fn() -> EventSink,
) -> Result<(PtySession, ConsoleInfo), PtyError> {
    let mut fallback_reason = None;
    if let ConptyPreference::Bundled(dll) = preference {
        if bundled_files_present(dll) {
            config.conpty = ConptySource::Bundled(dll.clone());
            config.answer_osc7501 = true;
            match PtySession::spawn(config.clone(), make_sink()) {
                Ok(s) => {
                    let host = s.console_host().to_string();
                    return Ok((s, ConsoleInfo { bundled: true, host, fallback_reason: None }));
                }
                Err(e @ (PtyError::Config(_) | PtyError::Spawn(_))) => return Err(e),
                Err(e) => {
                    tracing::warn!(error = %e, "bundled ConPTY failed; using the inbox ConPTY");
                    fallback_reason = Some(format!("the bundled ConPTY failed: {e}"));
                }
            }
        } else {
            fallback_reason = Some(format!("conpty.dll or OpenConsole.exe is missing next to {}", dll.display()));
        }
    }
    config.conpty = ConptySource::Inbox;
    // The inbox host drops the reply anyway; never answer through it.
    config.answer_osc7501 = false;
    let s = PtySession::spawn(config, make_sink())?;
    let host = s.console_host().to_string();
    Ok((s, ConsoleInfo { bundled: false, host, fallback_reason }))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn bundled_files_need_the_console_host() {
        let tmp = tempfile::tempdir().unwrap();
        let dll = tmp.path().join("conpty.dll");
        assert!(!bundled_files_present(&dll));
        std::fs::write(&dll, b"x").unwrap();
        assert!(!bundled_files_present(&dll));
        std::fs::create_dir_all(tmp.path().join("x64")).unwrap();
        std::fs::write(tmp.path().join("x64").join("OpenConsole.exe"), b"x").unwrap();
        assert!(bundled_files_present(&dll));
    }
}
