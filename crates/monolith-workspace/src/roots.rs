//! Roots: folders, or one picked file, that Monolith may serve and watch. They
//! are built only here, from paths the shell takes from its store or from a native dialog;
//! the webview never names a path. Each root has a `RootId` for IPC and a random 128-bit
//! token for protocol URLs, both new every app run.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use monolith_core::RootId;
use monolith_core::workspace::{FsErrorCode, RootInfo, RootKind, RootRefusal};

use crate::deny::DenyRules;
use crate::paths;

/// The protocol's origin as the main webview sees it: Tauri serves a custom scheme as
/// `http://<scheme>.localhost` on Windows (WebView2) and as `<scheme>://localhost` on macOS
/// and Linux (WebKit). A protocol name, not a path.
pub const FS_ORIGIN: &str = if cfg!(windows) { "http://monolith-fs.localhost" } else { "monolith-fs://localhost" };

/// What the shell asks for.
#[derive(Clone, Debug)]
pub struct RootSpec {
    pub kind: RootKind,
    /// An absolute path: a folder, or the file for [`RootKind::Pick`].
    pub path: PathBuf,
    /// The roots of one scope (a chat, a project) may reach each other through links, and
    /// a chat's attachments root is exempt from the data-root rule only within it.
    pub scope: String,
    /// Attachments and picked files are read-only whatever this says.
    pub read_only: bool,
}

/// A registered root.
#[derive(Debug)]
pub struct Root {
    pub id: RootId,
    pub kind: RootKind,
    pub scope: String,
    pub read_only: bool,
    pub is_file: bool,
    /// URL token (32 hex digits).
    pub token: String,
    /// The final path, verbatim (`\\?\C:\…`; on Unix `/…`).
    pub verbatim: String,
    /// [`paths::comps`] of `verbatim`.
    pub comps: Vec<String>,
    pub name: String,
}

impl Root {
    pub fn info(&self) -> RootInfo {
        RootInfo {
            id: self.id.clone(),
            kind: self.kind,
            name: self.name.clone(),
            path: paths::display(&self.verbatim),
            read_only: self.read_only,
            is_file: self.is_file,
            file_base: format!("{FS_ORIGIN}/r/{}/", self.token),
            thumb_base: format!("{FS_ORIGIN}/t/{}/", self.token),
        }
    }

    /// `path` (comps) lies in this root.
    pub fn contains(&self, comps: &[String]) -> bool {
        if self.is_file { comps == self.comps.as_slice() } else { paths::within(comps, &self.comps) }
    }
}

/// `bytes` random bytes as lowercase hex.
pub fn random_hex(bytes: usize) -> Result<String, FsErrorCode> {
    let mut raw = vec![0u8; bytes];
    getrandom::fill(&mut raw).map_err(|_| FsErrorCode::Unavailable)?;
    Ok(raw.iter().map(|b| format!("{b:02x}")).collect())
}

/// A token as minted: 32 lowercase hex digits.
pub fn is_token(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Checks and canonicalizes a root: it exists, is a folder (a file for `Pick`), is on a
/// drive or a share (an absolute path on Unix), and is not denied. Returns its final path.
pub fn check_root(rules: &DenyRules, spec: &RootSpec) -> Result<(String, bool), FsErrorCode> {
    use crate::os;
    let v = paths::verbatim(&spec.path).ok_or(FsErrorCode::Invalid)?;
    let h = os::open_meta(&v, false).map_err(|e| crate::guard::io_code(&e))?;
    let final_path = os::final_path(&h).map_err(|e| crate::guard::io_code(&e))?;
    let comps = paths::comps(&final_path);
    if !paths::is_drive(&comps) && paths::share(&comps).is_none() {
        return Err(FsErrorCode::Denied);
    }
    let info = os::info(&h).map_err(|e| crate::guard::io_code(&e))?;
    let is_file = !info.is_dir();
    if is_file != (spec.kind == RootKind::Pick) {
        return Err(FsErrorCode::Invalid);
    }
    let own: Vec<&[String]> = if spec.kind == RootKind::Attachments { vec![comps.as_slice()] } else { vec![] };
    if rules.is_denied(&comps, &own) {
        return Err(FsErrorCode::Denied);
    }
    if spec.kind != RootKind::Attachments && rules.in_data_root(&comps) {
        return Err(FsErrorCode::Denied);
    }
    if is_file && info.links > 1 {
        let names = os::link_names(&final_path).map_err(|_| FsErrorCode::Denied)?;
        if names.iter().any(|n| rules.is_denied(&paths::comps(n), &[])) {
            return Err(FsErrorCode::Denied);
        }
    }
    Ok((final_path, is_file))
}

/// Why [`check_root`] refuses `spec`, or `None` when it does not. The data folder is told
/// apart by the folder's final path, so a link into it counts as it does in the check.
pub fn refusal(rules: &DenyRules, spec: &RootSpec) -> Option<RootRefusal> {
    match check_root(rules, spec) {
        Ok(_) => None,
        Err(FsErrorCode::Denied) if ends_in_data_root(rules, spec) => Some(RootRefusal::DataRoot),
        Err(FsErrorCode::Denied) => Some(RootRefusal::Denied),
        Err(_) => Some(RootRefusal::Unavailable),
    }
}

fn ends_in_data_root(rules: &DenyRules, spec: &RootSpec) -> bool {
    paths::verbatim(&spec.path).and_then(|v| final_form(&v)).is_some_and(|f| rules.in_data_root(&paths::comps(&f)))
}

/// The final path of an existing `verbatim` path, links followed.
fn final_form(verbatim: &str) -> Option<String> {
    let h = crate::os::open_meta(verbatim, false).ok()?;
    crate::os::final_path(&h).ok()
}

/// The deny rules below a folder that is not a root itself: the work tree of a repository
/// (the Git view).
pub struct Below {
    rules: Arc<DenyRules>,
    /// The folder's final path, or its given one.
    top: String,
    comps: Vec<String>,
}

impl Below {
    pub fn new(rules: Arc<DenyRules>, top: &Path) -> Below {
        let given = paths::verbatim(top).unwrap_or_default();
        let top = final_form(&given).unwrap_or(given);
        Below { rules, comps: paths::comps(&top), top }
    }

    fn path_of(&self, rel: &str) -> Vec<String> {
        let mut path = self.comps.clone();
        path.extend(rel.split(['/', '\\']).filter(|c| !c.is_empty()).map(paths::fold));
        path
    }

    /// The path `rel` is denied, by its name or its place. No IO.
    pub fn denies(&self, rel: &str) -> bool {
        self.rules.is_denied(&self.path_of(rel), &[])
    }

    /// The path `rel` is denied, leads to a denied place through a link, or is a folder that
    /// holds one.
    pub fn touches_denied(&self, rel: &str) -> bool {
        let path = self.path_of(rel);
        let parts: Vec<&str> = rel.split(['/', '\\']).filter(|c| !c.is_empty()).collect();
        self.rules.is_denied(&path, &[])
            || self.rules.holds_protected_place(&path)
            || final_form(&paths::join(&self.top, &parts)).is_some_and(|f| {
                let real = paths::comps(&f);
                real != path && (self.rules.is_denied(&real, &[]) || self.rules.holds_protected_place(&real))
            })
    }
}

/// The display name of a root: its last component (the drive for a drive root).
pub fn root_name(verbatim: &str) -> String {
    let parts = paths::original_parts(verbatim);
    match parts.as_slice() {
        ["UNC", server, share] => format!(r"\\{server}\{share}"),
        [.., last] => (*last).to_string(),
        [] => String::new(),
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn tokens_are_32_hex_digits_and_differ() {
        let a = random_hex(16).unwrap();
        let b = random_hex(16).unwrap();
        assert!(is_token(&a) && is_token(&b));
        assert_ne!(a, b);
        assert!(!is_token(&a.to_uppercase().replace(|c: char| c.is_ascii_digit(), "A")));
        assert!(!is_token("abc"));
    }

    #[cfg(windows)]
    #[test]
    fn names() {
        assert_eq!(root_name(r"\\?\C:\Users\U\Proj"), "Proj");
        assert_eq!(root_name(r"\\?\C:\"), "C:");
        assert_eq!(root_name(r"\\?\UNC\srv\share"), r"\\srv\share");
    }

    #[cfg(unix)]
    #[test]
    fn names() {
        assert_eq!(root_name("/Users/u/Proj"), "Proj");
        assert_eq!(root_name("/"), "/");
    }
}
