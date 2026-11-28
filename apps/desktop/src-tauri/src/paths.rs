//! Resolving and preparing Monolith's folders. `monolith_core::Paths`
//! knows the layout; this module does the IO.

use std::io;
use std::path::{Path, PathBuf};

use anyhow::Context;
use monolith_core::Paths;

use crate::platform;

/// Resolves the data root: MONOLITH_HOME when set, else the LocalAppData known folder
/// (`Monolith-dev` in debug builds). Never Tauri's app_data_dir().
pub fn resolve() -> anyhow::Result<Paths> {
    let home = match std::env::var_os("MONOLITH_HOME").filter(|v| !v.is_empty()) {
        Some(home) => Some(std::path::absolute(PathBuf::from(home)).context("MONOLITH_HOME is not a usable path")?),
        None => None,
    };
    let local_app_data = platform::local_app_data()
        .or_else(|| std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()).map(PathBuf::from))
        .context("the LocalAppData folder could not be determined")?;
    Ok(Paths::resolve(home.as_deref(), &local_app_data, cfg!(debug_assertions)))
}

/// The UI webview's WebView2 user-data folder. Kept under the data root because crash
/// dumps and caches there are sensitive. Proposed for `monolith_core::Paths`.
pub fn ui_webview_dir(paths: &Paths) -> PathBuf {
    paths.root.join("webview")
}

/// The language-server store: downloaded servers, their install records
/// and the user's choices. Proposed for `monolith_core::Paths`.
pub fn lsp_dir(paths: &Paths) -> PathBuf {
    paths.root.join("lsp")
}

/// The pictures of commits' authors that connected Git hosts gave, by a hash of the host and the
/// address (`git/avatars.rs`). Proposed for `monolith_core::Paths`.
pub fn avatars_dir(paths: &Paths) -> PathBuf {
    paths.root.join("avatars")
}

/// Every folder the app uses.
pub fn all_dirs(paths: &Paths) -> Vec<PathBuf> {
    let mut dirs = vec![paths.root.clone()];
    dirs.extend(paths.protected_dirs());
    dirs.extend([paths.shadow(), paths.bin(), paths.logs(), ui_webview_dir(paths), lsp_dir(paths), avatars_dir(paths)]);
    dirs
}

/// Folders that get the protected DACL: the core crate's list plus the UI webview data and
/// the logs, which are sensitive too, `bin\`, the place of Monolith's own programs that
/// SSH starts, `lsp\`, which holds the language servers Monolith starts, and `avatars\`,
/// which tells whose commits were looked at.
/// (Proposed for `Paths::protected_dirs`.)
pub fn protected_dirs(paths: &Paths) -> Vec<PathBuf> {
    let mut dirs = paths.protected_dirs();
    dirs.extend([ui_webview_dir(paths), paths.logs(), paths.bin(), lsp_dir(paths), avatars_dir(paths)]);
    dirs
}

pub fn create_all(paths: &Paths) -> anyhow::Result<()> {
    for dir in all_dirs(paths) {
        std::fs::create_dir_all(&dir).with_context(|| format!("cannot create {}", dir.display()))?;
    }
    Ok(())
}

/// Applies the protected DACL where it is missing. Returns the folders that failed.
pub fn protect(paths: &Paths) -> Vec<PathBuf> {
    let mut failed = Vec::new();
    for dir in protected_dirs(paths) {
        let result = match platform::is_protected(&dir) {
            Ok(true) => Ok(()),
            Ok(false) | Err(_) => platform::protect_dir(&dir),
        };
        if let Err(e) = result {
            tracing::error!(dir = %dir.display(), error = %e, "cannot apply the protected DACL");
            failed.push(dir);
        }
    }
    failed
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct SweepReport {
    pub removed: usize,
    pub failed: usize,
}

/// Deletes stale `runtime\<session>` folders left by a previous run. Links
/// and junctions are removed as links, never followed; loose files are left alone.
pub fn sweep_runtime(runtime: &Path) -> io::Result<SweepReport> {
    let mut report = SweepReport::default();
    for entry in std::fs::read_dir(runtime)? {
        let entry = entry?;
        let path = entry.path();
        let file_type = entry.file_type()?;
        let result = if file_type.is_symlink() {
            std::fs::remove_dir(&path).or_else(|_| std::fs::remove_file(&path))
        } else if file_type.is_dir() {
            std::fs::remove_dir_all(&path)
        } else {
            continue;
        };
        match result {
            Ok(()) => report.removed += 1,
            Err(e) => {
                tracing::warn!(dir = %path.display(), error = %e, "cannot remove a stale runtime folder");
                report.failed += 1;
            }
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_dirs_cover_the_layout() {
        let paths = Paths { root: PathBuf::from(r"D:\dh") };
        let dirs = all_dirs(&paths);
        for dir in
            [paths.root.clone(), paths.profiles(), paths.runtime(), paths.logs(), paths.db(), ui_webview_dir(&paths)]
        {
            assert!(dirs.contains(&dir), "{} missing", dir.display());
        }
        assert_eq!(protected_dirs(&paths).len(), paths.protected_dirs().len() + 5);
        assert!(protected_dirs(&paths).contains(&avatars_dir(&paths)), "the authors' pictures");
        assert!(protected_dirs(&paths).contains(&paths.logs()));
        assert!(protected_dirs(&paths).contains(&lsp_dir(&paths)), "the language-server store");
        assert!(dirs.contains(&lsp_dir(&paths)));
        assert!(protected_dirs(&paths).contains(&ui_webview_dir(&paths)), "the webview data folder");
        assert!(protected_dirs(&paths).contains(&paths.bin()), "the SSH prompt's folder");
        assert!(dirs.contains(&paths.bin()));
    }

    #[test]
    fn creates_and_sweeps() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        create_all(&paths).unwrap();
        for dir in all_dirs(&paths) {
            assert!(dir.is_dir(), "{} not created", dir.display());
        }
        let stale = paths.runtime().join("s-old");
        std::fs::create_dir_all(stale.join("plugin")).unwrap();
        std::fs::write(stale.join("plugin").join("settings.json"), b"{}").unwrap();
        std::fs::write(paths.runtime().join("note.txt"), b"keep").unwrap();
        let report = sweep_runtime(&paths.runtime()).unwrap();
        assert_eq!(report, SweepReport { removed: 1, failed: 0 });
        assert!(!stale.exists());
        assert!(paths.runtime().join("note.txt").exists());
    }

    #[cfg(windows)]
    #[test]
    fn sweep_removes_a_junction_without_following_it() {
        let tmp = tempfile::tempdir().unwrap();
        let runtime = tmp.path().join("runtime");
        let outside = tmp.path().join("outside");
        std::fs::create_dir_all(&runtime).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("precious.txt"), b"keep").unwrap();
        let link = runtime.join("s-link");
        // A directory symlink needs a privilege; a junction does not (mklink /J).
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&outside)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        let report = sweep_runtime(&runtime).unwrap();
        assert_eq!(report.removed, 1);
        assert!(!link.exists());
        assert!(outside.join("precious.txt").exists());
    }

    #[test]
    fn protect_applies_the_dacl() {
        let tmp = tempfile::tempdir().unwrap();
        let paths = Paths { root: tmp.path().join("home") };
        create_all(&paths).unwrap();
        assert!(protect(&paths).is_empty());
        for dir in protected_dirs(&paths) {
            assert!(platform::is_protected(&dir).unwrap(), "{} not protected", dir.display());
        }
        // Idempotent: a second pass finds everything protected.
        assert!(protect(&paths).is_empty());
    }
}
