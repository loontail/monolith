//! Servers and runtimes installed outside Monolith. Detection only looks at files:
//! it never starts a program and never touches the network. A found server is used only once
//! the user switched its language on.
//!
//! Where it looks for a server, per catalog entry:
//! - rustup's toolchains, for rust-analyzer, the default one first;
//! - the absolute entries of `PATH` in the user's environment block, in order (relative and
//!   UNC entries are skipped, as `monolith-git` does; Cargo's folder of rustup's stand-ins too);
//! - folders the entry names for this system (`{ProgramFiles}\LLVM\bin`, Homebrew's LLVM);
//! - the global npm folder (`%APPDATA%\npm\node_modules\<package>`, `<prefix>/lib/node_modules`
//!   elsewhere), run with Node.
//!
//! On Unix a program is a file the user may execute. On macOS `/usr/bin` holds stand-ins of the
//! developer tools (`clangd`) and of Java that ask to install them rather than run: one counts
//! only where the active developer folder has that tool, which Java's never is.
//!
//! A project-local binary (`node_modules\.bin`) is repository code (hard constraint 10): it is never found
//! here.
//!
//! A runtime ([`runtime`]) is taken when it is new enough: Node.js by the version in the program's
//! own file on Windows (`pe`) and by its `include/node/node_version.h` elsewhere (a Mach-O
//! program carries no version of its own), Java and Go by the file that names it beside their
//! program (beside the program a link leads to, too: Homebrew's).

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::catalog::{RuntimeNeed, Server, program_file};
use crate::launch::env_value;
use crate::version_at_least;

/// What separates the entries of `PATH`.
pub const PATH_SEPARATOR: char = if cfg!(windows) { ';' } else { ':' };
/// The variable that names the user's own folder.
const HOME: &str = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
/// macOS: the folder of the developer tools' stand-ins, where `xcode-select` keeps its choice, and
/// the developer folders used when there is none (module docs).
const STAND_INS: &str = "/usr/bin";
const XCODE_SELECT_LINK: &str = "/var/db/xcode_select_link";
const DEVELOPER_FOLDERS: [&str; 2] =
    ["/Applications/Xcode.app/Contents/Developer", "/Library/Developer/CommandLineTools"];
/// Where a developer folder keeps a tool.
const DEVELOPER_TOOLS: [&str; 2] = ["usr/bin", "Toolchains/XcodeDefault.xctoolchain/usr/bin"];
/// Where installers put programs on macOS that an app started from the Dock has no `PATH` to.
const MACOS_BIN: [&str; 2] = ["/opt/homebrew/bin", "/usr/local/bin"];
/// Java's own folders of installed JDKs (macOS), the user's after the machine's.
const MACOS_JVMS: [&str; 2] = ["/Library/Java/JavaVirtualMachines", "Library/Java/JavaVirtualMachines"];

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
    /// A file that can run as a program (on Unix one the user may execute).
    fn is_program(&self, path: &Path) -> bool {
        self.is_file(path)
    }
    /// The path a path's links lead to, when it is another one.
    fn real(&self, _path: &Path) -> Option<PathBuf> {
        None
    }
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

    fn is_program(&self, path: &Path) -> bool {
        let Ok(meta) = std::fs::metadata(path) else { return false };
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            meta.is_file() && meta.permissions().mode() & 0o111 != 0
        }
        #[cfg(not(unix))]
        meta.is_file()
    }

    fn real(&self, path: &Path) -> Option<PathBuf> {
        std::fs::canonicalize(path).ok().filter(|real| real != path)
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
    env_value(env, "PATH").map(|p| p.split(PATH_SEPARATOR).filter_map(absolute_local).collect()).unwrap_or_default()
}

/// A program found at `path` runs (macOS: not a stand-in of a developer tool its developer folder
/// does not have, module docs).
fn runs(path: &Path, env: &[(String, String)], files: &dyn Files) -> bool {
    if !files.is_program(path) {
        return false;
    }
    if !cfg!(target_os = "macos") || path.parent() != Some(Path::new(STAND_INS)) {
        return true;
    }
    let Some(name) = path.file_name() else { return false };
    let chosen =
        env_value(env, "DEVELOPER_DIR").and_then(absolute_local).or_else(|| files.real(Path::new(XCODE_SELECT_LINK)));
    let developer: Vec<PathBuf> = match chosen {
        // `DEVELOPER_DIR` may name Xcode itself rather than its developer folder.
        Some(dir) => vec![dir.join("Contents/Developer"), dir],
        None => DEVELOPER_FOLDERS.iter().map(PathBuf::from).collect(),
    };
    developer.iter().flat_map(|d| DEVELOPER_TOOLS.iter().map(move |t| d.join(t).join(name))).any(|p| files.is_file(&p))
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
    if !out.iter().any(|f| same(&f.path, &path)) {
        out.push(Found { server: server.to_string(), path, via });
    }
}

fn same(a: &Path, b: &Path) -> bool {
    a.as_os_str().eq_ignore_ascii_case(b.as_os_str())
}

/// `name`'s folder, else the one of that name in the user's own folder.
fn home(env: &[(String, String)], name: &str, own: &str) -> Option<PathBuf> {
    let named = env_value(env, name).and_then(absolute_local);
    named.or_else(|| env_value(env, HOME).and_then(absolute_local).map(|p| p.join(own)))
}

/// The folders global npm packages are in, in the order they are looked at.
fn npm_folders(env: &[(String, String)]) -> Vec<PathBuf> {
    if cfg!(windows) {
        return env_value(env, "APPDATA")
            .and_then(absolute_local)
            .map(|a| a.join("npm").join("node_modules"))
            .into_iter()
            .collect();
    }
    let mut prefixes: Vec<PathBuf> = env_value(env, "NPM_CONFIG_PREFIX").and_then(absolute_local).into_iter().collect();
    if cfg!(target_os = "macos") {
        prefixes.push("/opt/homebrew".into());
    }
    prefixes.push("/usr/local".into());
    prefixes.into_iter().map(|p| p.join("lib").join("node_modules")).collect()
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
    let names: Vec<String> = d.path.iter().map(|n| program_file(n)).collect();
    if d.rustup {
        for toolchain in toolchains(env, files) {
            for name in &names {
                let p = toolchain.join("bin").join(name);
                if runs(&p, env, files) {
                    push(&mut out, &server.id, p, Via::Rustup);
                }
            }
        }
    }
    for dir in path_dirs(env) {
        if stand_ins.as_ref().is_some_and(|s| same(s, &dir)) {
            continue;
        }
        for name in &names {
            let p = dir.join(name);
            if runs(&p, env, files) {
                push(&mut out, &server.id, p, Via::Path);
            }
        }
    }
    for template in d.dirs() {
        if let Some(dir) = expand_dir(template, env) {
            for name in &names {
                let p = dir.join(name);
                if runs(&p, env, files) {
                    push(&mut out, &server.id, p, Via::Folder);
                }
            }
        }
    }
    if let Some(npm) = &d.npm_global
        && let Ok(script) = crate::extract::safe_relative(&format!("{}/{}", npm.package, npm.script))
    {
        for folder in npm_folders(env) {
            let p = folder.join(&script);
            if files.is_file(&p) {
                push(&mut out, &server.id, p, Via::NpmGlobal);
            }
        }
    }
    out
}

/// Where `id`'s program is on this computer, in the order it is looked for.
fn runtime_programs(id: &str, env: &[(String, String)], files: &dyn Files) -> Vec<PathBuf> {
    if !matches!(id, "node" | "java" | "go") {
        return Vec::new();
    }
    let exe = program_file(id);
    let mut dirs = path_dirs(env);
    let macos = cfg!(target_os = "macos");
    match id {
        "node" if cfg!(windows) => dirs.extend(expand_dir("{ProgramFiles}\\nodejs", env)),
        "node" if macos => dirs.extend(MACOS_BIN.map(PathBuf::from)),
        "go" if cfg!(windows) => dirs.extend(expand_dir("{ProgramFiles}\\Go\\bin", env)),
        "go" if macos => dirs.extend(["/usr/local/go/bin", MACOS_BIN[0], MACOS_BIN[1]].map(PathBuf::from)),
        "java" => {
            if let Some(java) = env_value(env, "JAVA_HOME").and_then(absolute_local) {
                dirs.insert(0, java.join("bin"));
            }
            if macos {
                let user = env_value(env, HOME).and_then(absolute_local);
                let roots = [Some(PathBuf::from(MACOS_JVMS[0])), user.map(|h| h.join(MACOS_JVMS[1]))];
                let jdks = roots.into_iter().flatten().flat_map(|r| files.dirs(&r));
                dirs.extend(jdks.map(|jdk| jdk.join("Contents").join("Home").join("bin")));
            }
        }
        _ => {}
    }
    let mut out: Vec<PathBuf> = Vec::new();
    for p in dirs.into_iter().map(|dir| dir.join(&exe)) {
        if runs(&p, env, files) && !out.iter().any(|q| same(q, &p)) {
            out.push(p);
        }
    }
    out
}

/// The version of a runtime's program: a program's own or its header's (Node.js), the `release`
/// file of a Java, the `VERSION` file of a Go; beside the program, else beside the one its links
/// lead to.
fn runtime_version(id: &str, program: &Path, files: &dyn Files) -> Option<String> {
    if id == "node" && cfg!(windows) {
        return files.version(program);
    }
    let real = files.real(program);
    [Some(program), real.as_deref()].into_iter().flatten().find_map(|at| version_beside(id, at, files))
}

/// [`runtime_version`] from the files around `program`.
fn version_beside(id: &str, program: &Path, files: &dyn Files) -> Option<String> {
    let root = program.parent().and_then(Path::parent)?;
    match id {
        "node" => node_header_version(&files.text(&root.join("include").join("node").join("node_version.h"))?),
        "java" => {
            let release = files.text(&root.join("release"))?;
            let line = release.lines().find_map(|l| l.strip_prefix("JAVA_VERSION="))?;
            Some(line.trim().trim_matches('"').to_string())
        }
        "go" => {
            let version = files.text(&root.join("VERSION"))?;
            Some(version.lines().next()?.trim().strip_prefix("go")?.to_string())
        }
        _ => None,
    }
}

/// `major.minor.patch` of Node.js's `node_version.h`.
fn node_header_version(text: &str) -> Option<String> {
    let number = |name: &str| {
        text.lines().find_map(|l| {
            let rest = l.trim().strip_prefix("#define")?.trim_start().strip_prefix(name)?;
            rest.starts_with([' ', '\t']).then(|| rest.trim().parse::<u32>().ok())?
        })
    };
    Some(format!(
        "{}.{}.{}",
        number("NODE_MAJOR_VERSION")?,
        number("NODE_MINOR_VERSION")?,
        number("NODE_PATCH_VERSION")?
    ))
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
    // The fake file system serves the tests of Windows' and macOS's places.
    #![cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code, unused_imports))]

    use std::collections::{BTreeMap, BTreeSet};

    use super::*;
    use crate::catalog::Catalog;

    #[derive(Default)]
    struct Fake {
        files: BTreeSet<PathBuf>,
        texts: BTreeMap<PathBuf, &'static str>,
        versions: BTreeMap<PathBuf, &'static str>,
        reals: BTreeMap<PathBuf, PathBuf>,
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
        fn real(&self, path: &Path) -> Option<PathBuf> {
            self.reals.get(path).cloned()
        }
    }

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect()
    }

    #[test]
    fn node_says_its_version_in_its_header() {
        let header = "#ifndef SRC_NODE_VERSION_H_\n#define NODE_MAJOR_VERSION 26\n#define NODE_MINOR_VERSION 13\n\
                      #define NODE_PATCH_VERSION 1\n#define NODE_MAJOR_VERSION_X 9\n";
        assert_eq!(node_header_version(header).as_deref(), Some("26.13.1"));
        assert_eq!(node_header_version("#define NODE_MAJOR_VERSION 26\n"), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn finds_installs_in_rustup_path_homebrew_and_npm_on_macos() {
        let catalog = Catalog::embedded().unwrap();
        let mut files = Fake::of(&[
            "/Users/u/.cargo/bin/rust-analyzer",
            "/Users/u/.rustup/toolchains/stable-aarch64-apple-darwin/bin/rust-analyzer",
            "/opt/homebrew/opt/llvm/bin/clangd",
            "/usr/bin/clangd",
            "/Users/u/go/bin/gopls",
            "/opt/homebrew/lib/node_modules/basedpyright/langserver.index.js",
            "/opt/homebrew/bin/marksman.exe",
        ]);
        files.texts.insert(
            "/Users/u/.rustup/settings.toml".into(),
            "version = \"12\"\ndefault_toolchain = \"stable-aarch64-apple-darwin\"\n",
        );
        let env = pairs(&[
            ("PATH", "/Users/u/.cargo/bin:relative/bin:/opt/homebrew/bin:/usr/bin:/bin"),
            ("HOME", "/Users/u"),
        ]);
        let ra = detect(catalog.get("rust-analyzer").unwrap(), &env, &files);
        assert_eq!(ra.iter().map(|f| f.via).collect::<Vec<_>>(), [Via::Rustup], "{ra:?}");
        // The developer tools' stand-in counts only where its developer folder has the tool.
        let clangd = |files: &Fake, env: &[(String, String)]| -> Vec<PathBuf> {
            detect(catalog.get("clangd").unwrap(), env, files).into_iter().map(|f| f.path).collect()
        };
        assert_eq!(clangd(&files, &env), [PathBuf::from("/opt/homebrew/opt/llvm/bin/clangd")]);
        files.files.insert("/Library/Developer/CommandLineTools/usr/bin/clangd".into());
        assert_eq!(clangd(&files, &env)[0], PathBuf::from("/usr/bin/clangd"));
        let mut chosen = files;
        chosen.reals.insert(XCODE_SELECT_LINK.into(), "/Applications/Xcode-beta.app/Contents/Developer".into());
        assert_eq!(
            clangd(&chosen, &env),
            [PathBuf::from("/opt/homebrew/opt/llvm/bin/clangd")],
            "xcode-select's choice"
        );
        chosen.files.insert(
            "/Applications/Xcode-beta.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin/clangd".into(),
        );
        assert_eq!(clangd(&chosen, &env).len(), 2);
        let files = chosen;
        let gopls = detect(catalog.get("gopls").unwrap(), &env, &files);
        assert_eq!(gopls.iter().map(|f| f.via).collect::<Vec<_>>(), [Via::Folder]);
        let bp = detect(catalog.get("basedpyright").unwrap(), &env, &files);
        assert_eq!(bp.iter().map(|f| f.via).collect::<Vec<_>>(), [Via::NpmGlobal]);
        assert!(detect(catalog.get("marksman").unwrap(), &env, &files).is_empty(), "no .exe here");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_runtime_is_taken_when_it_is_new_enough_on_macos() {
        let need = |id: &str, min: &str| RuntimeNeed { id: id.into(), min: min.into() };
        let env = pairs(&[("PATH", "/usr/bin:/bin"), ("HOME", "/Users/u")]);
        let mut files = Fake::of(&[
            "/usr/bin/java",
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/bin/java",
            "/Users/u/Library/Java/JavaVirtualMachines/zulu-17.jdk/Contents/Home/bin/java",
            "/opt/homebrew/bin/go",
        ]);
        let header = |v: [u32; 3]| -> &'static str {
            String::leak(format!(
                "#define NODE_MAJOR_VERSION {}\n#define NODE_MINOR_VERSION {}\n#define NODE_PATCH_VERSION {}\n",
                v[0], v[1], v[2]
            ))
        };
        files.texts.insert("/opt/homebrew/include/node/node_version.h".into(), header([18, 20, 0]));
        files.texts.insert("/usr/local/include/node/node_version.h".into(), header([26, 13, 1]));
        files.texts.insert(
            "/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/release".into(),
            "JAVA_VERSION=\"21.0.5\"\n",
        );
        files.texts.insert(
            "/Users/u/Library/Java/JavaVirtualMachines/zulu-17.jdk/Contents/Home/release".into(),
            "JAVA_VERSION=\"17.0.9\"\n",
        );
        // Homebrew's go is a link into its cellar, where its VERSION is.
        files.reals.insert("/opt/homebrew/bin/go".into(), "/opt/homebrew/Cellar/go/1.27.4/libexec/bin/go".into());
        files.texts.insert("/opt/homebrew/Cellar/go/1.27.4/libexec/VERSION".into(), "go1.27.4\n");
        assert_eq!(runtime(&need("node", "22.0.0"), &env, &files), Some("/usr/local/bin/node".into()));
        assert_eq!(runtime(&need("node", "27.0.0"), &env, &files), None);
        // Java's stand-in in /usr/bin is never one; a JDK of its own folders is.
        let jdk21 = "/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home/bin/java";
        assert_eq!(runtime(&need("java", "21"), &env, &files), Some(jdk21.into()));
        assert_eq!(runtime(&need("java", "22"), &env, &files), None);
        let home = pairs(&[
            ("PATH", "/usr/bin"),
            ("HOME", "/Users/u"),
            ("JAVA_HOME", "/Users/u/Library/Java/JavaVirtualMachines/zulu-17.jdk/Contents/Home"),
        ]);
        assert_eq!(
            runtime(&need("java", "17"), &home, &files),
            Some("/Users/u/Library/Java/JavaVirtualMachines/zulu-17.jdk/Contents/Home/bin/java".into())
        );
        assert_eq!(runtime(&need("go", "1.27.0"), &env, &files), Some("/opt/homebrew/bin/go".into()));
        assert_eq!(runtime(&need("go", "1.28.0"), &env, &files), None);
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
