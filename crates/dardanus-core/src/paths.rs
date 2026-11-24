//! Dardanus's own folders (brief 6.4). Rooted at DARDANUS_HOME when set, else
//! %LOCALAPPDATA%\Dardanus (debug builds: %LOCALAPPDATA%\Dardanus-dev). Never Tauri's
//! app_data_dir(). The caller passes the environment values in (no IO here).

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::ids::{ProfileId, SessionId};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Paths {
    pub root: PathBuf,
}

impl Paths {
    /// `dardanus_home`: the DARDANUS_HOME value if set; `local_app_data`: the
    /// LocalApplicationData folder; `debug`: whether this is a debug build.
    pub fn resolve(dardanus_home: Option<&Path>, local_app_data: &Path, debug: bool) -> Paths {
        let root = match dardanus_home {
            Some(home) if !home.as_os_str().is_empty() => home.to_path_buf(),
            _ => local_app_data.join(if debug { "Dardanus-dev" } else { "Dardanus" }),
        };
        Paths { root }
    }

    pub fn profiles(&self) -> PathBuf {
        self.root.join("profiles")
    }
    pub fn archive(&self) -> PathBuf {
        self.root.join("archive")
    }
    pub fn attachments(&self) -> PathBuf {
        self.root.join("attachments")
    }
    pub fn runtime(&self) -> PathBuf {
        self.root.join("runtime")
    }
    pub fn browser(&self) -> PathBuf {
        self.root.join("browser")
    }
    pub fn db(&self) -> PathBuf {
        self.root.join("db")
    }
    pub fn shadow(&self) -> PathBuf {
        self.root.join("shadow")
    }
    pub fn bin(&self) -> PathBuf {
        self.root.join("bin")
    }
    pub fn logs(&self) -> PathBuf {
        self.root.join("logs")
    }
    /// Dardanus-created git worktrees outside their repositories (`<repo-hash>\<name>`,
    /// roadmap L6). Ordinary user folders: no protected DACL, no deny rules.
    pub fn worktrees(&self) -> PathBuf {
        self.root.join("worktrees")
    }

    /// Folders created with a protected DACL (current user + SYSTEM, inheritance off; 9.4).
    pub fn protected_dirs(&self) -> Vec<PathBuf> {
        vec![self.profiles(), self.archive(), self.attachments(), self.runtime(), self.db(), self.browser()]
    }

    /// `profiles\<id>\`: holds the vendor config folder and the profile's temp folder.
    pub fn profile_root(&self, id: &ProfileId) -> PathBuf {
        self.profiles().join(id.as_str())
    }
    /// CLAUDE_CONFIG_DIR of a non-default profile (5.1).
    pub fn profile_config_dir(&self, id: &ProfileId) -> PathBuf {
        self.profile_root(id).join("claude")
    }
    /// CLAUDE_CODE_TMPDIR of a profile (5.1, 9.4).
    pub fn profile_tmp_dir(&self, id: &ProfileId) -> PathBuf {
        self.profile_root(id).join("tmp")
    }
    pub fn profile_archive(&self, id: &ProfileId) -> PathBuf {
        self.archive().join(id.as_str())
    }
    pub fn session_attachments(&self, profile: &ProfileId, session: &SessionId) -> PathBuf {
        self.attachments().join(profile.as_str()).join(session.as_str())
    }
    /// Generated plugin and settings of one session; deleted on exit, stale ones swept (6.4).
    pub fn session_runtime(&self, session: &SessionId) -> PathBuf {
        self.runtime().join(session.as_str())
    }
    pub fn database_file(&self) -> PathBuf {
        self.db().join("dardanus.sqlite")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_home_and_defaults() {
        let lad = Path::new(r"C:\Users\u\AppData\Local");
        assert_eq!(Paths::resolve(None, lad, false).root, lad.join("Dardanus"));
        assert_eq!(Paths::resolve(None, lad, true).root, lad.join("Dardanus-dev"));
        let home = Path::new(r"D:\dh");
        assert_eq!(Paths::resolve(Some(home), lad, true).root, home);
        assert_eq!(Paths::resolve(Some(Path::new("")), lad, false).root, lad.join("Dardanus"));
        let p = Paths::resolve(Some(home), lad, false);
        let id = ProfileId::new("ab12cd34");
        assert_eq!(p.profile_config_dir(&id), home.join("profiles").join("ab12cd34").join("claude"));
        assert_eq!(p.protected_dirs().len(), 6);
    }
}
