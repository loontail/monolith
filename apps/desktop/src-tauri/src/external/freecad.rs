//! The user's own FreeCAD for STEP, IGES and BREP (W5-04; roadmap L12, U5). Dardanus has no
//! CAD kernel (OCCT is LGPL), bundles none and converts nothing: it looks for an installed
//! FreeCAD, read-only, and on the user's click starts it with the file.
//!
//! Where it looks: the installer's folders, `%ProgramFiles%` and `%ProgramW6432%`
//! (`FreeCAD 1.0`, `FreeCAD`, ...) and `%LOCALAPPDATA%\Programs` for a per-user install, each
//! with `bin\FreeCAD.exe`. Never `PATH`, the current folder, the registry or a project. The
//! newest version wins. A folder or program that is a link, or a program without the `MZ`
//! header, is skipped.

use std::path::{Path, PathBuf};

use super::ExternalError;

/// The files FreeCAD is offered for (lowercase extensions): CAD exchange formats, which hold
/// geometry only. Its own documents and macros are not among them.
pub const CAD_EXTENSIONS: &[&str] = &["step", "stp", "iges", "igs", "brep", "brp"];

/// An installed FreeCAD.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FreeCad {
    /// Absolute.
    pub program: PathBuf,
    /// From the folder's name (`1.0`), when it has one.
    pub version: Option<String>,
}

/// Whether FreeCAD is offered for this name.
pub fn is_cad(name: &str) -> bool {
    name.rsplit_once('.').is_some_and(|(stem, ext)| {
        !stem.is_empty() && CAD_EXTENSIONS.contains(&ext.trim_end_matches(['.', ' ']).to_ascii_lowercase().as_str())
    })
}

fn value<'a>(env: &'a [(String, String)], name: &str) -> Option<&'a str> {
    env.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str()).filter(|v| !v.trim().is_empty())
}

/// The version in an install folder's name: `Some("1.0.2")` for `FreeCAD 1.0.2`, `Some("")`
/// for `FreeCAD`, `None` for another program's folder.
fn folder_version(name: &str) -> Option<String> {
    let rest = name.get(..7).filter(|p| p.eq_ignore_ascii_case("freecad")).and(name.get(7..))?;
    let rest = rest.trim_start_matches([' ', '_', '-', 'v']);
    let version: String = rest.chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
    if rest.is_empty() || !version.is_empty() { Some(version.trim_end_matches('.').to_owned()) } else { None }
}

fn numbers(version: &str) -> Vec<u32> {
    version.split('.').map(|n| n.parse().unwrap_or(0)).collect()
}

/// A folder of the file system that is no link.
fn plain_dir(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink())
}

/// A program: a file that is no link and starts with `MZ`.
fn plain_program(path: &Path) -> bool {
    use std::io::Read as _;
    let mut magic = [0u8; 2];
    std::fs::symlink_metadata(path).is_ok_and(|m| m.is_file())
        && std::fs::File::open(path).and_then(|mut f| f.read_exact(&mut magic)).is_ok()
        && &magic == b"MZ"
}

/// The newest FreeCAD under the standard folders of `env` (the user's default environment).
pub fn detect_in(env: &[(String, String)]) -> Option<FreeCad> {
    let bases = [("ProgramFiles", ""), ("ProgramW6432", ""), ("LOCALAPPDATA", "Programs")];
    let mut best: Option<(Vec<u32>, FreeCad)> = None;
    for (var, sub) in bases {
        let Some(base) = value(env, var).map(PathBuf::from).filter(|p| p.is_absolute()) else { continue };
        let base = if sub.is_empty() { base } else { base.join(sub) };
        let Ok(entries) = std::fs::read_dir(&base) else { continue };
        for entry in entries.flatten() {
            let Some(version) = entry.file_name().to_str().and_then(folder_version) else { continue };
            let program = entry.path().join("bin").join("FreeCAD.exe");
            if !plain_dir(&entry.path()) || !plain_dir(&entry.path().join("bin")) || !plain_program(&program) {
                continue;
            }
            let rank = numbers(&version);
            if best.as_ref().is_none_or(|(r, _)| rank > *r) {
                let version = Some(version).filter(|v| !v.is_empty());
                best = Some((rank, FreeCad { program, version }));
            }
        }
    }
    best.map(|(_, f)| f)
}

/// The user's FreeCAD, or none. Blocking (folder listings): call it off the UI thread.
#[cfg(windows)]
pub fn detect() -> Result<Option<FreeCad>, ExternalError> {
    let env =
        dardanus_adapter_claude::env::user_default_environment().map_err(|e| ExternalError::System(e.to_string()))?;
    Ok(detect_in(&env))
}

/// Not ported: the install folders above are Windows'.
#[cfg(not(windows))]
pub fn detect() -> Result<Option<FreeCad>, ExternalError> {
    Err(ExternalError::Unsupported)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn install(base: &Path, folder: &str, magic: &[u8]) -> PathBuf {
        let bin = base.join(folder).join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let exe = bin.join("FreeCAD.exe");
        std::fs::write(&exe, magic).unwrap();
        exe
    }

    fn env(list: &[(&str, &Path)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| ((*k).to_owned(), v.to_string_lossy().into_owned())).collect()
    }

    #[test]
    fn folder_names() {
        assert_eq!(folder_version("FreeCAD 1.0").as_deref(), Some("1.0"));
        assert_eq!(folder_version("FreeCAD").as_deref(), Some(""));
        assert_eq!(folder_version("freecad_0.21.2").as_deref(), Some("0.21.2"));
        assert_eq!(folder_version("FreeCAD 1.1 Weekly").as_deref(), Some("1.1"));
        for other in ["FreeCAD Helper", "FreeCADx", "Free", "OpenSCAD", "", "Фрикад 1.0"] {
            assert_eq!(folder_version(other), None, "{other}");
        }
    }

    #[test]
    fn the_newest_install_in_the_standard_folders() {
        let t = tempfile::tempdir().unwrap();
        let (pf, local) = (t.path().join("pf"), t.path().join("local"));
        let programs = local.join("Programs");
        assert_eq!(detect_in(&env(&[("ProgramFiles", &pf)])), None);
        install(&pf, "FreeCAD 0.21", b"MZ..");
        let found = install(&pf, "FreeCAD 1.0", b"MZ..");
        install(&pf, "FreeCAD", b"MZ..");
        install(&pf, "FreeCAD 9.0", b"#!"); // not a program
        std::fs::create_dir_all(pf.join("FreeCAD 8.0")).unwrap(); // no program
        let e = env(&[("ProgramFiles", &pf), ("LOCALAPPDATA", &local)]);
        assert_eq!(detect_in(&e), Some(FreeCad { program: found, version: Some("1.0".into()) }));
        let newer = install(&programs, "FreeCAD 1.10", b"MZ..");
        assert_eq!(detect_in(&e).unwrap().program, newer, "1.10 is newer than 1.0");
        // Only absolute folders of the environment; nothing else is searched.
        assert_eq!(detect_in(&[("ProgramFiles".into(), "pf".into()), ("PATH".into(), pf.display().to_string())]), None);
    }

    #[cfg(windows)]
    #[test]
    fn links_are_not_followed() {
        let t = tempfile::tempdir().unwrap();
        let (pf, elsewhere) = (t.path().join("pf"), t.path().join("elsewhere"));
        install(&elsewhere, "real", b"MZ..");
        std::fs::create_dir_all(&pf).unwrap();
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(pf.join("FreeCAD 1.0"))
            .arg(elsewhere.join("real"))
            .output()
            .unwrap();
        assert!(made.status.success());
        assert_eq!(detect_in(&env(&[("ProgramFiles", &pf)])), None);
    }

    #[test]
    fn cad_files_only() {
        for name in ["a.step", "A.STP", "b.iges", "b.igs", "c.brep", "c.brp"] {
            assert!(is_cad(name), "{name}");
        }
        for name in ["a.py", "a.FCMacro", "a.FCStd", "a.step.py", "step", ".step", "a.stl", "a.exe"] {
            assert!(!is_cad(name), "{name}");
        }
    }
}
