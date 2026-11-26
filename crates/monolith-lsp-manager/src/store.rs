//! The store under `<MONOLITH_HOME>\lsp\` (ADR 0014), which has the protected DACL of the
//! data root (the desktop applies it):
//!
//! ```text
//! lsp\
//!   .partial\<id>-<random>\   a download and its extraction (or a build) while it runs;
//!                             removed on any failure, and swept at startup
//!   .trash\                   a replaced install before it is deleted
//!   .data\<id>\<folder>\      per-folder data some servers need (Eclipse JDT LS's -data)
//!   <id>\<version>\           an installed server or runtime, with install.json
//!   state.json                the languages' switches (state.rs)
//! ```
//!
//! A version folder appears only through one rename of a fully verified, fully extracted
//! staging folder, so a half-written install never looks installed.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::extract::FileEntry;

/// install.json's schema.
pub const INSTALL_SCHEMA: u32 = 1;
pub const INSTALL_FILE: &str = "install.json";

/// What one download brought (install.json).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetRecord {
    pub name: String,
    pub url: String,
    pub size: u64,
    pub sha256: String,
    pub integrity: String,
    /// The publisher's checks that passed (`githubDigest`, `sha256File`, `minisign`,
    /// `npmRegistry`).
    pub checks: Vec<String>,
}

/// `install.json` in a version folder.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallRecord {
    pub schema: u32,
    pub server: String,
    pub version: String,
    pub platform: String,
    pub licence: String,
    /// Milliseconds since 1970.
    pub installed_at: u64,
    pub assets: Vec<AssetRecord>,
    /// The assets are the packages of the catalog's lockfile.
    #[serde(default)]
    pub npm_lockfile: bool,
    pub files: Vec<FileEntry>,
}

impl InstallRecord {
    pub fn total_size(&self) -> u64 {
        self.files.iter().map(|f| f.size).sum()
    }

    pub fn file(&self, rel: &Path) -> Option<&FileEntry> {
        let rel = rel.to_string_lossy().replace('\\', "/");
        self.files.iter().find(|f| f.path.eq_ignore_ascii_case(&rel))
    }
}

/// The store's folders.
#[derive(Clone, Debug)]
pub struct Store {
    root: PathBuf,
}

/// A staging folder in `.partial`; removed when dropped (a commit moves its tree out first).
pub struct Staging {
    pub dir: PathBuf,
}

impl Staging {
    /// Where the downloads go.
    pub fn downloads(&self) -> PathBuf {
        self.dir.join("dl")
    }

    /// The tree that becomes the version folder.
    pub fn tree(&self) -> PathBuf {
        self.dir.join("root")
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        // What a build that was ended had open is let go a moment later.
        for attempt in 0.. {
            match std::fs::remove_dir_all(&self.dir) {
                Ok(()) => return,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
                Err(_) if attempt < 10 => std::thread::sleep(std::time::Duration::from_millis(100)),
                Err(e) => {
                    tracing::warn!(error = %e, "language servers: cannot remove a staging folder");
                    return;
                }
            }
        }
    }
}

fn random_suffix() -> String {
    let mut b = [0u8; 8];
    if getrandom::fill(&mut b).is_err() {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
        b.copy_from_slice(&(nanos as u64).to_le_bytes());
    }
    crate::verify::hex(&b)
}

impl Store {
    pub fn new(root: PathBuf) -> Store {
        Store { root }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn partial(&self) -> PathBuf {
        self.root.join(".partial")
    }

    pub fn trash(&self) -> PathBuf {
        self.root.join(".trash")
    }

    pub fn data(&self) -> PathBuf {
        self.root.join(".data")
    }

    pub fn state_file(&self) -> PathBuf {
        self.root.join("state.json")
    }

    /// `<id>\` (ids are checked by the catalog).
    pub fn server_dir(&self, id: &str) -> PathBuf {
        self.root.join(id)
    }

    pub fn version_dir(&self, id: &str, version: &str) -> PathBuf {
        self.server_dir(id).join(version)
    }

    /// Removes what a previous run left in `.partial` and `.trash` (local only).
    pub fn sweep(&self) {
        for dir in [self.partial(), self.trash()] {
            let Ok(entries) = std::fs::read_dir(&dir) else { continue };
            for entry in entries.flatten() {
                let path = entry.path();
                let result = match entry.file_type() {
                    Ok(t) if t.is_dir() && !t.is_symlink() => std::fs::remove_dir_all(&path),
                    _ => std::fs::remove_file(&path).or_else(|_| std::fs::remove_dir(&path)),
                };
                if let Err(e) = result {
                    tracing::warn!(error = %e, "language servers: cannot sweep a leftover folder");
                }
            }
        }
    }

    /// A fresh staging folder for `id`.
    pub fn staging(&self, id: &str) -> std::io::Result<Staging> {
        std::fs::create_dir_all(self.partial())?;
        let dir = self.partial().join(format!("{id}-{}", random_suffix()));
        std::fs::create_dir(&dir)?;
        std::fs::create_dir(dir.join("dl"))?;
        std::fs::create_dir(dir.join("root"))?;
        Ok(Staging { dir })
    }

    /// Writes install.json into the staging tree and renames it to `<id>\<version>\`. An
    /// existing install of that version moves to `.trash` first and is deleted after.
    pub fn commit(&self, staging: Staging, record: &InstallRecord) -> std::io::Result<PathBuf> {
        let tree = staging.tree();
        let json = serde_json::to_vec_pretty(record).map_err(std::io::Error::other)?;
        std::fs::write(tree.join(INSTALL_FILE), json)?;
        let target = self.version_dir(&record.server, &record.version);
        std::fs::create_dir_all(self.server_dir(&record.server))?;
        let mut old = None;
        if target.exists() {
            std::fs::create_dir_all(self.trash())?;
            let aside = self.trash().join(format!("{}-{}-{}", record.server, record.version, random_suffix()));
            std::fs::rename(&target, &aside)?;
            old = Some(aside);
        }
        std::fs::rename(&tree, &target)?;
        // The staging folder now holds only the downloads.
        drop(staging);
        if let Some(aside) = old {
            let _ = std::fs::remove_dir_all(aside);
        }
        Ok(target)
    }

    /// The installs of `id`, newest first by install time. Unreadable records are skipped.
    pub fn installs(&self, id: &str) -> Vec<(PathBuf, InstallRecord)> {
        let Ok(entries) = std::fs::read_dir(self.server_dir(id)) else { return Vec::new() };
        let mut out: Vec<(PathBuf, InstallRecord)> = entries
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir() && !t.is_symlink()))
            .filter_map(|e| {
                let dir = e.path();
                let text = std::fs::read(dir.join(INSTALL_FILE)).ok()?;
                let record: InstallRecord = serde_json::from_slice(&text).ok()?;
                (record.schema == INSTALL_SCHEMA && record.server == id).then_some((dir, record))
            })
            .collect();
        out.sort_by_key(|(_, r)| std::cmp::Reverse(r.installed_at));
        out
    }

    /// Removes every install of `id` but the newest. One that cannot go now (a server runs from it)
    /// goes the next time.
    pub fn prune(&self, id: &str) {
        for (dir, _) in self.installs(id).into_iter().skip(1) {
            let aside = self.trash().join(format!("{id}-{}", random_suffix()));
            let gone = std::fs::create_dir_all(self.trash())
                .and_then(|()| std::fs::rename(&dir, &aside))
                .and_then(|()| std::fs::remove_dir_all(&aside));
            if let Err(e) = gone {
                tracing::info!(error = %e, server = id, "language servers: an earlier version stays for now");
            }
        }
    }

    /// Removes every install of `id` (and its per-folder data). Returns the bytes freed.
    pub fn remove(&self, id: &str) -> std::io::Result<u64> {
        let freed = self.installs(id).iter().map(|(_, r)| r.total_size()).sum();
        let dir = self.server_dir(id);
        if dir.exists() {
            std::fs::create_dir_all(self.trash())?;
            let aside = self.trash().join(format!("{id}-{}", random_suffix()));
            std::fs::rename(&dir, &aside)?;
            std::fs::remove_dir_all(&aside)?;
        }
        let data = self.data().join(id);
        if data.exists() {
            std::fs::remove_dir_all(data)?;
        }
        Ok(freed)
    }

    /// Nothing is left in `.partial` (tests).
    pub fn partial_is_empty(&self) -> bool {
        std::fs::read_dir(self.partial()).map_or(true, |mut d| d.next().is_none())
    }
}

/// Milliseconds since 1970.
pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}
