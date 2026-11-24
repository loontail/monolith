//! Servers and runtimes installed outside Dardanus (ADR 0012). Detection only looks at files:
//! it never starts a program and never touches the network. A found server is used only when
//! the user picks it ("Use installed").
//!
//! Where it looks, per catalog entry:
//! - the absolute entries of `PATH` in the user's environment block, in order (relative and
//!   UNC entries are skipped, as `dardanus-git` does);
//! - folders the entry names (`{ProgramFiles}\LLVM\bin`);
//! - rustup's toolchains, for rust-analyzer;
//! - the global npm folder (`%APPDATA%\npm\node_modules\<package>`), run with Node.
//!
//! A project-local binary (`node_modules\.bin`) is repository code (C10): it is never found
//! here, and using one needs its own confirmation (W4-10).

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::catalog::Server;
use crate::launch::env_value;

/// How an install was found.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Via {
    Path,
    Folder,
    Rustup,
    NpmGlobal,
}

/// One install found.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub server: String,
    /// The program (or, for `npmGlobal`, the script Node runs).
    #[cfg_attr(feature = "specta", specta(type = String))]
    pub path: PathBuf,
    pub via: Via,
}

/// The file system detection reads (tests pass a fake).
pub trait Files {
    fn is_file(&self, path: &Path) -> bool;
    /// The sub-folders of `dir` (empty when it is missing).
    fn dirs(&self, dir: &Path) -> Vec<PathBuf>;
}

/// The real file system.
pub struct RealFiles;

impl Files for RealFiles {
    fn is_file(&self, path: &Path) -> bool {
        std::fs::metadata(path).is_ok_and(|m| m.is_file())
    }

    fn dirs(&self, dir: &Path) -> Vec<PathBuf> {
        let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
        let mut out: Vec<PathBuf> =
            entries.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path()).collect();
        out.sort();
        out
    }
}

/// An absolute local path (`X:\...`), not a UNC or device path.
pub fn absolute_local(dir: &str) -> Option<PathBuf> {
    let d = dir.trim().trim_matches('"');
    let b = d.as_bytes();
    let ok = if cfg!(windows) {
        b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')
    } else {
        d.starts_with('/')
    };
    ok.then(|| PathBuf::from(d))
}

/// The absolute `PATH` entries of an environment block, in order.
pub fn path_dirs(env: &[(String, String)]) -> Vec<PathBuf> {
    let sep = if cfg!(windows) { ';' } else { ':' };
    env_value(env, "PATH").map(|p| p.split(sep).filter_map(absolute_local).collect()).unwrap_or_default()
}

/// `{VAR}` from the environment block; `None` when a variable is missing or not absolute.
fn expand_dir(template: &str, env: &[(String, String)]) -> Option<PathBuf> {
    let mut out = String::new();
    let mut rest = template;
    while let Some(start) = rest.find('{') {
        out.push_str(&rest[..start]);
        let end = rest[start..].find('}')? + start;
        out.push_str(env_value(env, &rest[start + 1..end])?);
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    absolute_local(&out)
}

fn push(out: &mut Vec<Found>, server: &str, path: PathBuf, via: Via) {
    if !out.iter().any(|f| f.path.as_os_str().eq_ignore_ascii_case(path.as_os_str())) {
        out.push(Found { server: server.to_string(), path, via });
    }
}

/// The installs of `server` that `env` and `files` show, in a stable order.
pub fn detect(server: &Server, env: &[(String, String)], files: &dyn Files) -> Vec<Found> {
    let d = &server.detect;
    let mut out = Vec::new();
    for dir in path_dirs(env) {
        for name in &d.path {
            let p = dir.join(name);
            if files.is_file(&p) {
                push(&mut out, &server.id, p, Via::Path);
            }
        }
    }
    for template in &d.dirs {
        if let Some(dir) = expand_dir(template, env) {
            for name in &d.path {
                let p = dir.join(name);
                if files.is_file(&p) {
                    push(&mut out, &server.id, p, Via::Folder);
                }
            }
        }
    }
    if d.rustup {
        let home = env_value(env, "RUSTUP_HOME")
            .and_then(absolute_local)
            .or_else(|| env_value(env, "USERPROFILE").and_then(absolute_local).map(|p| p.join(".rustup")));
        if let Some(home) = home {
            for toolchain in files.dirs(&home.join("toolchains")) {
                for name in &d.path {
                    let p = toolchain.join("bin").join(name);
                    if files.is_file(&p) {
                        push(&mut out, &server.id, p, Via::Rustup);
                    }
                }
            }
        }
    }
    if let Some(npm) = &d.npm_global
        && let Some(appdata) = env_value(env, "APPDATA").and_then(absolute_local)
        && let Ok(script) = crate::extract::safe_relative(&format!("{}/{}", npm.package, npm.script))
    {
        let p = appdata.join("npm").join("node_modules").join(script);
        if files.is_file(&p) {
            push(&mut out, &server.id, p, Via::NpmGlobal);
        }
    }
    out
}

/// Installed runtimes: `node.exe` (PATH, `%ProgramFiles%\nodejs`) or `java.exe`
/// (`%JAVA_HOME%\bin`, PATH).
pub fn detect_runtime(id: &str, env: &[(String, String)], files: &dyn Files) -> Vec<PathBuf> {
    let (exe, extra): (&str, Vec<Option<PathBuf>>) = match id {
        "node" => ("node.exe", vec![expand_dir("{ProgramFiles}\\nodejs", env)]),
        "java" => ("java.exe", vec![env_value(env, "JAVA_HOME").and_then(absolute_local).map(|j| j.join("bin"))]),
        _ => return Vec::new(),
    };
    let mut out: Vec<PathBuf> = Vec::new();
    let mut dirs: Vec<PathBuf> = Vec::new();
    if id == "java" {
        dirs.extend(extra.iter().flatten().cloned());
        dirs.extend(path_dirs(env));
    } else {
        dirs.extend(path_dirs(env));
        dirs.extend(extra.iter().flatten().cloned());
    }
    for dir in dirs {
        let p = dir.join(exe);
        if files.is_file(&p) && !out.iter().any(|q| q.as_os_str().eq_ignore_ascii_case(p.as_os_str())) {
            out.push(p);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::collections::BTreeSet;

    use super::*;
    use crate::catalog::Catalog;

    struct Fake(BTreeSet<PathBuf>);

    impl Files for Fake {
        fn is_file(&self, path: &Path) -> bool {
            self.0.contains(path)
        }
        fn dirs(&self, dir: &Path) -> Vec<PathBuf> {
            let mut out: Vec<PathBuf> = self
                .0
                .iter()
                .filter_map(|p| p.strip_prefix(dir).ok().and_then(|r| r.components().next()).map(|c| dir.join(c)))
                .collect();
            out.sort();
            out.dedup();
            out
        }
    }

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    #[cfg(windows)]
    #[test]
    fn finds_installs_in_path_rustup_folders_and_npm() {
        let catalog = Catalog::embedded().unwrap();
        let files = Fake(
            [
                r"C:\tools\rust-analyzer.exe",
                r"C:\Users\u\.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin\rust-analyzer.exe",
                r"C:\Program Files\LLVM\bin\clangd.exe",
                r"C:\Users\u\AppData\Roaming\npm\node_modules\basedpyright\langserver.index.js",
                r"C:\Program Files\nodejs\node.exe",
                r"\\server\share\rust-analyzer.exe",
            ]
            .iter()
            .map(PathBuf::from)
            .collect(),
        );
        let env = pairs(&[
            ("PATH", r"C:\tools;relative\bin;\\server\share;C:\Windows"),
            ("USERPROFILE", r"C:\Users\u"),
            ("APPDATA", r"C:\Users\u\AppData\Roaming"),
            ("ProgramFiles", r"C:\Program Files"),
        ]);
        let ra = detect(catalog.get("rust-analyzer").unwrap(), &env, &files);
        assert_eq!(ra.iter().map(|f| f.via).collect::<Vec<_>>(), [Via::Path, Via::Rustup]);
        let clangd = detect(catalog.get("clangd").unwrap(), &env, &files);
        assert_eq!(
            clangd,
            [Found { server: "clangd".into(), path: r"C:\Program Files\LLVM\bin\clangd.exe".into(), via: Via::Folder }]
        );
        let bp = detect(catalog.get("basedpyright").unwrap(), &env, &files);
        assert_eq!(bp.len(), 1);
        assert_eq!(bp[0].via, Via::NpmGlobal);
        assert_eq!(detect_runtime("node", &env, &files), [PathBuf::from(r"C:\Program Files\nodejs\node.exe")]);
        assert!(detect(catalog.get("marksman").unwrap(), &env, &files).is_empty());
    }
}
