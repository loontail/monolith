//! Servers and runtimes installed outside Monolith. Detection only looks at files:
//! it never starts a program and never touches the network. A found server is used only once
//! the user switched its language on.
//!
//! Where it looks for a server, per catalog entry:
//! - rustup's toolchains, for rust-analyzer, the default one first;
//! - the absolute entries of `PATH` in the user's environment block, in order (relative and
//!   UNC entries are skipped, as `monolith-git` does; Cargo's folder of rustup's stand-ins too);
//! - folders the entry names (`{ProgramFiles}\LLVM\bin`);
//! - the global npm folder (`%APPDATA%\npm\node_modules\<package>`), run with Node.
//!
//! A project-local binary (`node_modules\.bin`) is repository code (hard constraint 10): it is never found
//! here.
//!
//! A runtime ([`runtime`]) is taken when it is new enough: Node.js by the version in the program's
//! own file, Java and Go by the file that names it beside their program.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::catalog::{RuntimeNeed, Server};
use crate::launch::env_value;
use crate::version_at_least;

/// Servers published on npm run with a Node.js of this version or later, whatever they ask for.
const NODE_MIN: &str = "20.0.0";
/// Files that name a version are short.
const MAX_TEXT: u64 = 64 << 10;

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
    /// A short text file.
    fn text(&self, path: &Path) -> Option<String>;
    /// The version a program carries in its own file.
    fn version(&self, program: &Path) -> Option<String>;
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

    fn text(&self, path: &Path) -> Option<String> {
        use std::io::Read;
        let mut out = String::new();
        std::fs::File::open(path).ok()?.take(MAX_TEXT).read_to_string(&mut out).ok()?;
        Some(out)
    }

    fn version(&self, program: &Path) -> Option<String> {
        crate::pe::file_version(program)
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

fn same(a: &Path, b: &Path) -> bool {
    a.as_os_str().eq_ignore_ascii_case(b.as_os_str())
}

/// `name`'s folder, else the one of that name in the user's own folder.
fn home(env: &[(String, String)], name: &str, own: &str) -> Option<PathBuf> {
    let named = env_value(env, name).and_then(absolute_local);
    named.or_else(|| env_value(env, "USERPROFILE").and_then(absolute_local).map(|p| p.join(own)))
}

/// rustup's toolchains, the default one first.
fn toolchains(env: &[(String, String)], files: &dyn Files) -> Vec<PathBuf> {
    let Some(home) = home(env, "RUSTUP_HOME", ".rustup") else { return Vec::new() };
    let settings = files.text(&home.join("settings.toml")).and_then(|t| toml::from_str::<toml::Table>(&t).ok());
    let default = settings.as_ref().and_then(|t| t.get("default_toolchain")).and_then(|d| d.as_str());
    let mut out = files.dirs(&home.join("toolchains"));
    out.sort_by_key(|dir| dir.file_name().and_then(|n| n.to_str()) != default);
    out
}

/// The installs of `server` that `env` and `files` show, in a stable order.
pub fn detect(server: &Server, env: &[(String, String)], files: &dyn Files) -> Vec<Found> {
    let d = &server.detect;
    let mut out = Vec::new();
    // Cargo's folder has a stand-in of rustup for every program, installed or not.
    let stand_ins = if d.rustup { home(env, "CARGO_HOME", ".cargo").map(|c| c.join("bin")) } else { None };
    if d.rustup {
        for toolchain in toolchains(env, files) {
            for name in &d.path {
                let p = toolchain.join("bin").join(name);
                if files.is_file(&p) {
                    push(&mut out, &server.id, p, Via::Rustup);
                }
            }
        }
    }
    for dir in path_dirs(env) {
        if stand_ins.as_ref().is_some_and(|s| same(s, &dir)) {
            continue;
        }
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

/// Where `id`'s program is on this computer, in the order it is looked for.
fn runtime_programs(id: &str, env: &[(String, String)], files: &dyn Files) -> Vec<PathBuf> {
    let exe = match id {
        "node" => "node.exe",
        "java" => "java.exe",
        "go" => "go.exe",
        _ => return Vec::new(),
    };
    let mut dirs = path_dirs(env);
    match id {
        "node" => dirs.extend(expand_dir("{ProgramFiles}\\nodejs", env)),
        "go" => dirs.extend(expand_dir("{ProgramFiles}\\Go\\bin", env)),
        _ => {
            if let Some(java) = env_value(env, "JAVA_HOME").and_then(absolute_local) {
                dirs.insert(0, java.join("bin"));
            }
        }
    }
    let mut out: Vec<PathBuf> = Vec::new();
    for p in dirs.into_iter().map(|dir| dir.join(exe)) {
        if files.is_file(&p) && !out.iter().any(|q| same(q, &p)) {
            out.push(p);
        }
    }
    out
}

/// The version of a runtime's program: a program's own (Node.js), the `release` file of a Java, the
/// `VERSION` file of a Go.
fn runtime_version(id: &str, program: &Path, files: &dyn Files) -> Option<String> {
    let root = || program.parent().and_then(Path::parent);
    match id {
        "node" => files.version(program),
        "java" => {
            let release = files.text(&root()?.join("release"))?;
            let line = release.lines().find_map(|l| l.strip_prefix("JAVA_VERSION="))?;
            Some(line.trim().trim_matches('"').to_string())
        }
        "go" => {
            let version = files.text(&root()?.join("VERSION"))?;
            Some(version.lines().next()?.trim().strip_prefix("go")?.to_string())
        }
        _ => None,
    }
}

/// The installed runtime that runs a server: the first one that is new enough. A Java or a Go that
/// does not say what it is (a stand-in) is the last resort; a Node.js that does not is none, for
/// Monolith can bring one.
pub fn runtime(need: &RuntimeNeed, env: &[(String, String)], files: &dyn Files) -> Option<PathBuf> {
    let min = if need.id == "node" && version_at_least(NODE_MIN, &need.min) { NODE_MIN } else { &need.min };
    let mut silent = None;
    for program in runtime_programs(&need.id, env, files) {
        match runtime_version(&need.id, &program, files) {
            Some(v) if version_at_least(&v, min) => return Some(program),
            Some(_) => {}
            None if need.id != "node" => {
                silent.get_or_insert(program);
            }
            None => {}
        }
    }
    silent
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use std::collections::{BTreeMap, BTreeSet};

    use super::*;
    use crate::catalog::Catalog;

    #[derive(Default)]
    struct Fake {
        files: BTreeSet<PathBuf>,
        texts: BTreeMap<PathBuf, &'static str>,
        versions: BTreeMap<PathBuf, &'static str>,
    }

    impl Fake {
        fn of(files: &[&str]) -> Fake {
            Fake { files: files.iter().map(PathBuf::from).collect(), ..Fake::default() }
        }
    }

    impl Files for Fake {
        fn is_file(&self, path: &Path) -> bool {
            self.files.contains(path)
        }
        fn dirs(&self, dir: &Path) -> Vec<PathBuf> {
            let mut out: Vec<PathBuf> = self
                .files
                .iter()
                .filter_map(|p| p.strip_prefix(dir).ok().and_then(|r| r.components().next()).map(|c| dir.join(c)))
                .collect();
            out.sort();
            out.dedup();
            out
        }
        fn text(&self, path: &Path) -> Option<String> {
            self.texts.get(path).map(|t| (*t).to_string())
        }
        fn version(&self, program: &Path) -> Option<String> {
            self.versions.get(program).map(|v| (*v).to_string())
        }
    }

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    #[cfg(windows)]
    #[test]
    fn finds_installs_in_rustup_path_folders_and_npm() {
        let catalog = Catalog::embedded().unwrap();
        let mut files = Fake::of(&[
            r"C:\tools\rust-analyzer.exe",
            r"C:\Users\u\.cargo\bin\rust-analyzer.exe",
            r"C:\Users\u\.rustup\toolchains\1.99.1-x86_64-pc-windows-msvc\bin\rust-analyzer.exe",
            r"C:\Users\u\.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin\rust-analyzer.exe",
            r"C:\Program Files\LLVM\bin\clangd.exe",
            r"C:\Users\u\go\bin\gopls.exe",
            r"C:\Users\u\AppData\Roaming\npm\node_modules\basedpyright\langserver.index.js",
            r"\\server\share\rust-analyzer.exe",
        ]);
        files.texts.insert(
            r"C:\Users\u\.rustup\settings.toml".into(),
            "version = \"12\"\ndefault_toolchain = \"stable-x86_64-pc-windows-msvc\"\n",
        );
        let env = pairs(&[
            ("PATH", r"C:\Users\u\.cargo\bin;C:\tools;relative\bin;\\server\share;C:\Windows"),
            ("USERPROFILE", r"C:\Users\u"),
            ("APPDATA", r"C:\Users\u\AppData\Roaming"),
            ("ProgramFiles", r"C:\Program Files"),
        ]);
        // The default toolchain's own program; the stand-in in Cargo's folder is no install.
        let ra = detect(catalog.get("rust-analyzer").unwrap(), &env, &files);
        assert_eq!(ra.iter().map(|f| f.via).collect::<Vec<_>>(), [Via::Rustup, Via::Rustup, Via::Path]);
        assert!(ra[0].path.to_string_lossy().contains("stable-"), "{ra:?}");
        assert_eq!(ra[2].path, PathBuf::from(r"C:\tools\rust-analyzer.exe"));
        let clangd = detect(catalog.get("clangd").unwrap(), &env, &files);
        assert_eq!(
            clangd,
            [Found { server: "clangd".into(), path: r"C:\Program Files\LLVM\bin\clangd.exe".into(), via: Via::Folder }]
        );
        let gopls = detect(catalog.get("gopls").unwrap(), &env, &files);
        assert_eq!(gopls.iter().map(|f| f.via).collect::<Vec<_>>(), [Via::Folder]);
        let bp = detect(catalog.get("basedpyright").unwrap(), &env, &files);
        assert_eq!(bp.len(), 1);
        assert_eq!(bp[0].via, Via::NpmGlobal);
        assert!(detect(catalog.get("marksman").unwrap(), &env, &files).is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn a_runtime_is_taken_when_it_is_new_enough() {
        let need = |id: &str, min: &str| RuntimeNeed { id: id.into(), min: min.into() };
        let env = pairs(&[
            ("PATH", r"C:\old;C:\new;C:\shims"),
            ("ProgramFiles", r"C:\Program Files"),
            ("JAVA_HOME", r"C:\jdk"),
        ]);
        let mut files = Fake::of(&[
            r"C:\old\node.exe",
            r"C:\new\node.exe",
            r"C:\shims\node.exe",
            r"C:\jdk\bin\java.exe",
            r"C:\shims\java.exe",
            r"C:\Program Files\Go\bin\go.exe",
        ]);
        files.versions.insert(r"C:\old\node.exe".into(), "18.20.0");
        files.versions.insert(r"C:\new\node.exe".into(), "22.22.2");
        files.texts.insert(r"C:\jdk\release".into(), "IMPLEMENTOR=\"x\"\nJAVA_VERSION=\"17.0.9\"\n");
        files.texts.insert(r"C:\Program Files\Go\VERSION".into(), "go1.27.4\ntime 2026-11-02T20:36:20Z\n");

        // Node.js: never below 20, and never one that does not say its version.
        assert_eq!(runtime(&need("node", "14.0.0"), &env, &files), Some(r"C:\new\node.exe".into()));
        assert_eq!(runtime(&need("node", "22.22.2"), &env, &files), Some(r"C:\new\node.exe".into()));
        assert_eq!(runtime(&need("node", "24.0.0"), &env, &files), None);
        // Java: the one that is too old is passed over for one that does not say what it is.
        assert_eq!(runtime(&need("java", "17"), &env, &files), Some(r"C:\jdk\bin\java.exe".into()));
        assert_eq!(runtime(&need("java", "21"), &env, &files), Some(r"C:\shims\java.exe".into()));
        // Go: its default folder, by its VERSION file.
        assert_eq!(runtime(&need("go", "1.27.0"), &env, &files), Some(r"C:\Program Files\Go\bin\go.exe".into()));
        assert_eq!(runtime(&need("go", "1.28.0"), &env, &files), None);
        assert_eq!(runtime(&need("ruby", "1"), &env, &files), None);
    }
}
