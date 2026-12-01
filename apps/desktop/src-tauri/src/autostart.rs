//! "Open when Windows starts": a value under the current
//! user's `Run` key, the quoted path of this executable.
//!
//! - **Windows' own switch** (Task Manager, Settings › Startup apps) keeps its mark beside it, under
//!   `StartupApproved\Run`: an odd first byte means "turned off". It is read, never followed
//!   around: the switch shows off and "Turned off in Windows settings". Only the user's click on the
//!   switch here removes the mark.
//! - **Nothing else of the registry is written**, by anything in Monolith. The uninstaller deletes
//!   both values, and an installer that replaces the app keeps them (windows/installer-hooks.nsh).
//! - Debug builds use another value name, so a build under development and the installed app do not
//!   take each other's place.
//!
//! The app opens as usual when Windows starts it: no arguments, no hidden start.
//!
//! **On macOS** it is the app's own login item (SMAppService, System Settings › General › Login
//! Items), and the user's switch there is the system's mark: registered but turned off reads as
//! blocked. Nothing else is written; a development run that is no app bundle has no item.

use std::io;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::platform::{self, StartupKey};
use crate::runtime::{CommandError, CommandErrorKind};

// On macOS the login item stands in for these values (`system_read`), so the registry's logic is
// unused there; it stays compiled so its tests run on every OS.

/// The value's name under both keys. The installer's hooks know it (a test compares them).
#[cfg_attr(target_os = "macos", allow(dead_code))]
const RELEASE_VALUE: &str = "Monolith";
#[cfg_attr(target_os = "macos", allow(dead_code))]
const DEV_VALUE: &str = "Monolith (dev)";
#[cfg_attr(target_os = "macos", allow(dead_code))]
const VALUE: &str = if cfg!(debug_assertions) { DEV_VALUE } else { RELEASE_VALUE };

/// Why an entry that is there does not start the app.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum AutostartBlock {
    /// The system's own switch is off: Task Manager or Settings › Startup apps on Windows, System
    /// Settings › Login Items on macOS.
    Windows,
}

/// "Open when Windows starts" as the system has it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AutostartView {
    /// Windows starts this executable.
    pub on: bool,
    /// The entry is there, but Windows does not start it.
    pub blocked: Option<AutostartBlock>,
}

/// The view of a `Run` value and of Windows' mark on it, for the executable at `exe`.
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn view_of(run: Option<&str>, approved: Option<&[u8]>, exe: &str) -> AutostartView {
    let ours = run.is_some_and(|command| same_path(program_of(command), exe));
    let off = approved.and_then(|mark| mark.first()).is_some_and(|first| first % 2 == 1);
    AutostartView { on: ours && !off, blocked: (ours && off).then_some(AutostartBlock::Windows) }
}

/// The program of a `Run` command: what stands in quotes, else the whole text (a path written
/// without quotes may hold spaces, and Monolith writes no arguments).
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn program_of(command: &str) -> &str {
    let command = command.trim();
    match command.strip_prefix('"') {
        Some(rest) => rest.split('"').next().unwrap_or(rest),
        None => command,
    }
}

/// Windows paths, so case does not matter.
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn same_path(a: &str, b: &str) -> bool {
    !a.is_empty() && a.to_lowercase() == b.to_lowercase()
}

/// The two values (the registry; a fake in tests).
#[cfg_attr(target_os = "macos", allow(dead_code))]
trait Startup {
    fn run(&self) -> io::Result<Option<String>>;
    fn set_run(&self, command: &str) -> io::Result<()>;
    fn delete_run(&self) -> io::Result<()>;
    fn approved(&self) -> io::Result<Option<Vec<u8>>>;
    fn delete_approved(&self) -> io::Result<()>;
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
struct Registry;

impl Startup for Registry {
    fn run(&self) -> io::Result<Option<String>> {
        platform::registry_string(StartupKey::Run, VALUE)
    }

    fn set_run(&self, command: &str) -> io::Result<()> {
        platform::set_registry_string(StartupKey::Run, VALUE, command)
    }

    fn delete_run(&self) -> io::Result<()> {
        platform::delete_registry_value(StartupKey::Run, VALUE)
    }

    fn approved(&self) -> io::Result<Option<Vec<u8>>> {
        platform::registry_binary(StartupKey::Approved, VALUE)
    }

    fn delete_approved(&self) -> io::Result<()> {
        platform::delete_registry_value(StartupKey::Approved, VALUE)
    }
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
fn read(startup: &impl Startup, exe: &str) -> io::Result<AutostartView> {
    Ok(view_of(startup.run()?.as_deref(), startup.approved()?.as_deref(), exe))
}

/// Switches the entry on (Windows' "turned off" mark goes too) or off, and reads it again: the
/// answer is what the system has, not what was asked.
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn write(startup: &impl Startup, exe: &str, on: bool) -> io::Result<AutostartView> {
    if on {
        startup.set_run(&format!("\"{exe}\""))?;
        if startup.approved()?.is_some() {
            startup.delete_approved()?;
        }
    } else if startup.run()?.is_some_and(|command| same_path(program_of(&command), exe)) {
        // An entry of another copy of the app is not this one's to remove.
        startup.delete_run()?;
    }
    read(startup, exe)
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
fn this_exe() -> io::Result<String> {
    let exe = std::env::current_exe()?;
    // A path that is not Unicode would come back changed from the registry.
    Path::to_str(&exe)
        .map(str::to_owned)
        .ok_or_else(|| io::Error::other("the path of the program is not plain Unicode"))
}

fn command_error(e: io::Error) -> CommandError {
    if e.kind() == io::ErrorKind::Unsupported {
        return CommandError::new(CommandErrorKind::Unavailable, Some("unsupported"), e.to_string());
    }
    tracing::warn!(error = %e, "cannot read or write the start entry");
    CommandError::new(CommandErrorKind::Platform, None, e.to_string())
}

/// What the macOS login item reads as.
#[cfg(target_os = "macos")]
fn view_of_login_item(item: platform::LoginItem) -> AutostartView {
    match item {
        platform::LoginItem::On => AutostartView { on: true, blocked: None },
        platform::LoginItem::Off => AutostartView { on: false, blocked: None },
        platform::LoginItem::TurnedOff => AutostartView { on: false, blocked: Some(AutostartBlock::Windows) },
    }
}

#[cfg(target_os = "macos")]
fn system_read() -> io::Result<AutostartView> {
    platform::login_item().map(view_of_login_item)
}

#[cfg(not(target_os = "macos"))]
fn system_read() -> io::Result<AutostartView> {
    this_exe().and_then(|exe| read(&Registry, &exe))
}

#[cfg(target_os = "macos")]
fn system_write(on: bool) -> io::Result<AutostartView> {
    platform::set_login_item(on).map(view_of_login_item)
}

#[cfg(not(target_os = "macos"))]
fn system_write(on: bool) -> io::Result<AutostartView> {
    this_exe().and_then(|exe| write(&Registry, &exe, on))
}

/// Whether the system opens Monolith at sign-in. Error `unsupported` where it cannot.
#[tauri::command]
#[specta::specta]
pub async fn autostart_get() -> Result<AutostartView, CommandError> {
    tauri::async_runtime::spawn_blocking(system_read)
        .await
        .map_err(CommandError::join)?
        .map_err(command_error)
}

/// The user's switch: writes or removes the entry, and returns what the system has then.
#[tauri::command]
#[specta::specta]
pub async fn autostart_set(on: bool) -> Result<AutostartView, CommandError> {
    let view = tauri::async_runtime::spawn_blocking(move || system_write(on))
        .await
        .map_err(CommandError::join)?
        .map_err(command_error)?;
    tracing::info!(on = view.on, "open when Windows starts");
    Ok(view)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]

    use std::cell::RefCell;

    use super::*;

    const EXE: &str = r"C:\Users\u\AppData\Local\Programs\Monolith\monolith.exe";

    const ON: AutostartView = AutostartView { on: true, blocked: None };
    const OFF: AutostartView = AutostartView { on: false, blocked: None };
    const BLOCKED: AutostartView = AutostartView { on: false, blocked: Some(AutostartBlock::Windows) };

    fn mark(first: u8) -> Vec<u8> {
        vec![first, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8]
    }

    #[test]
    fn the_view_follows_the_value_and_windows_mark() {
        let quoted = format!("\"{EXE}\"");
        let cases: [(Option<&str>, Option<u8>, AutostartView); 12] = [
            (None, None, OFF),
            // Windows keeps marks of entries that are gone.
            (None, Some(3), OFF),
            (Some(&quoted), None, ON),
            (Some(&quoted), Some(2), ON),
            (Some(&quoted), Some(6), ON),
            (Some(&quoted), Some(3), BLOCKED),
            (Some(&quoted), Some(7), BLOCKED),
            (Some(EXE), None, ON),
            (Some(r#""c:\users\U\appdata\local\PROGRAMS\monolith\Monolith.EXE""#), None, ON),
            // Another copy of the app, and nothing at all.
            (Some(r#""D:\old\monolith.exe""#), None, OFF),
            (Some(r#""D:\old\monolith.exe""#), Some(3), OFF),
            (Some(r#""""#), None, OFF),
        ];
        for (run, approved, want) in cases {
            let approved = approved.map(mark);
            assert_eq!(view_of(run, approved.as_deref(), EXE), want, "{run:?} {approved:?}");
        }
        // An empty mark says nothing.
        assert_eq!(view_of(Some(&quoted), Some(&[]), EXE), ON);
        // Arguments someone added after the quotes do not change whose entry it is.
        assert_eq!(view_of(Some(&format!("{quoted} --flag")), None, EXE), ON);
    }

    #[derive(Default)]
    struct Fake {
        run: RefCell<Option<String>>,
        approved: RefCell<Option<Vec<u8>>>,
        refuses: bool,
    }

    impl Startup for Fake {
        fn run(&self) -> io::Result<Option<String>> {
            Ok(self.run.borrow().clone())
        }

        fn set_run(&self, command: &str) -> io::Result<()> {
            if self.refuses {
                return Err(io::Error::from(io::ErrorKind::PermissionDenied));
            }
            *self.run.borrow_mut() = Some(command.to_string());
            Ok(())
        }

        fn delete_run(&self) -> io::Result<()> {
            *self.run.borrow_mut() = None;
            Ok(())
        }

        fn approved(&self) -> io::Result<Option<Vec<u8>>> {
            Ok(self.approved.borrow().clone())
        }

        fn delete_approved(&self) -> io::Result<()> {
            *self.approved.borrow_mut() = None;
            Ok(())
        }
    }

    #[test]
    fn the_switch_writes_the_quoted_path_and_removes_it() {
        let fake = Fake::default();
        assert_eq!(read(&fake, EXE).unwrap(), OFF);
        assert_eq!(write(&fake, EXE, true).unwrap(), ON);
        assert_eq!(fake.run.borrow().as_deref(), Some(format!("\"{EXE}\"").as_str()));
        assert_eq!(write(&fake, EXE, false).unwrap(), OFF);
        assert!(fake.run.borrow().is_none());
        // Off twice is off.
        assert_eq!(write(&fake, EXE, false).unwrap(), OFF);
    }

    #[test]
    fn switching_on_lifts_windows_own_mark() {
        let fake = Fake::default();
        *fake.run.borrow_mut() = Some(format!("\"{EXE}\""));
        *fake.approved.borrow_mut() = Some(mark(3));
        assert_eq!(read(&fake, EXE).unwrap(), BLOCKED);
        assert_eq!(write(&fake, EXE, true).unwrap(), ON);
        assert!(fake.approved.borrow().is_none());
    }

    #[test]
    fn another_copy_is_replaced_by_on_and_left_alone_by_off() {
        let fake = Fake::default();
        let other = r#""D:\old\monolith.exe""#;
        *fake.run.borrow_mut() = Some(other.to_string());
        assert_eq!(write(&fake, EXE, false).unwrap(), OFF);
        assert_eq!(fake.run.borrow().as_deref(), Some(other));
        assert_eq!(write(&fake, EXE, true).unwrap(), ON);
        assert_eq!(fake.run.borrow().as_deref(), Some(format!("\"{EXE}\"").as_str()));
    }

    #[test]
    fn a_refusal_is_an_error_and_not_a_state() {
        let fake = Fake { refuses: true, ..Fake::default() };
        let e = write(&fake, EXE, true).unwrap_err();
        let shown = command_error(e);
        assert_eq!((shown.kind, shown.code), (CommandErrorKind::Platform, None));
        assert_eq!(read(&fake, EXE).unwrap(), OFF);
        // Systems without an implementation say so.
        let shown = command_error(io::Error::from(io::ErrorKind::Unsupported));
        assert_eq!((shown.kind, shown.code.as_deref()), (CommandErrorKind::Unavailable, Some("unsupported")));
    }

    #[test]
    fn a_debug_build_has_its_own_entry() {
        assert_eq!(RELEASE_VALUE, "Monolith");
        assert_eq!(DEV_VALUE, "Monolith (dev)");
        assert_eq!(VALUE, if cfg!(debug_assertions) { "Monolith (dev)" } else { "Monolith" });
    }

    /// The registry instructions of a macro or function of the installer's hooks: the instruction, its
    /// key with the file's own names resolved, and the value.
    fn registry_lines(hooks: &str, block: &str) -> Vec<(String, String, String)> {
        let defined = |name: &str| {
            let define = format!("!define {name} ");
            let line = hooks.lines().find_map(|l| l.strip_prefix(&define)).unwrap();
            line.trim().trim_matches('"').to_string()
        };
        let mut inside = false;
        let mut out = Vec::new();
        for line in hooks.lines().map(str::trim) {
            match line {
                _ if line == format!("!macro {block}") || line == format!("Function {block}") => inside = true,
                "!macroend" | "FunctionEnd" => inside = false,
                _ if inside && line.contains("Reg") && !line.starts_with(';') => {
                    let instruction = line.split_whitespace().next().unwrap().to_string();
                    let quoted: Vec<&str> = line.split('"').skip(1).step_by(2).collect();
                    let key = match quoted[0].strip_prefix("${").and_then(|k| k.strip_suffix('}')) {
                        Some(name) => defined(name),
                        None => quoted[0].to_string(),
                    };
                    out.push((instruction, key, quoted[1].to_string()));
                }
                _ => {}
            }
        }
        out
    }

    /// What the installer deletes, reads and writes is what a release build writes, and nothing else.
    #[test]
    fn the_installer_knows_the_entry_of_a_release_build() {
        const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
        const MARK: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
        let hooks = include_str!("../windows/installer-hooks.nsh").replace("\r\n", "\n");
        let line = |instruction: &str, key: &str| (instruction.into(), key.into(), RELEASE_VALUE.to_string());
        let of = |block: &str| registry_lines(&hooks, block);
        // The end of an uninstall takes both back; before it, it can still be cancelled.
        assert_eq!(of("NSIS_HOOK_POSTUNINSTALL"), [line("DeleteRegValue", RUN), line("DeleteRegValue", MARK)]);
        assert!(!hooks.contains("!macro NSIS_HOOK_PREUNINSTALL"));
        // An installer that replaces the app puts the entry back when it was there.
        assert_eq!(of("MonolithGuiInit"), [line("ReadRegStr", RUN)]);
        assert_eq!(of("NSIS_HOOK_POSTINSTALL"), [line("ReadRegStr", RUN), line("WriteRegStr", RUN)]);
        assert!(hooks.contains(r#"'"$INSTDIR\${MAINBINARYNAME}.exe"'"#), "the quoted path, no arguments");
        let instructions = hooks.lines().map(str::trim).filter(|l| !l.starts_with(';') && l.contains("Reg"));
        assert_eq!(instructions.filter(|l| l.contains("HKCU")).count(), 5, "nothing else of the registry");
        // Tauri's template deletes the Run value with the product's name in every uninstall.
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["productName"], RELEASE_VALUE);
    }
}
