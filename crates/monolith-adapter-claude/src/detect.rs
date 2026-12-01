//! Finding the user's installed CLI by absolute path (the dev scripts find it the same way:
//! scripts/lib/dev-claude.mjs).
//!
//! Windows, in this order: `claude.exe` in each PATH entry of the user's default
//! environment; for a PATH entry with an npm `claude.cmd` shim, the package's real
//! `node_modules\@anthropic-ai\claude-code\bin\claude.exe`; `%USERPROFILE%\.local\bin\claude.exe`
//! (native installer); WinGet packages; the legacy local npm install. Launchers are never
//! started: `.cmd`/`.ps1`, links and app execution aliases (WindowsApps), files under
//! 20 MB, scoop and bun shims, and files that are not PE images (the npm placeholder).
//!
//! macOS and Linux, in this order: `claude` in each PATH entry of the user's default
//! environment (their login shell's); for a PATH entry `<prefix>/bin` of an npm prefix, the
//! package's `<prefix>/lib/node_modules/@anthropic-ai/claude-code/bin/claude`; `~/.local/bin/claude`
//! (the native installer's link into `~/.local/share/claude/versions/<version>`); Homebrew's
//! `/opt/homebrew/bin/claude` and `/usr/local/bin/claude` (macOS); the legacy local npm install
//! under `~/.claude/local/`. A symbolic link is started by its own absolute path (see
//! [`check_launchable_with`] for why) once what it leads to passes every check: a regular file of
//! at least 20 MB that its owner may execute and that is a native image (Mach-O on macOS, ELF on
//! Linux; a `#!` script such as the npm `cli.js` is refused).
//!
//! The version comes from `<exe> --version` run with an explicit clean environment and
//! must print `<x.y.z> (Claude Code)`; results are cached by path, mtime and size (of what a
//! link leads to, with its path).

use std::collections::HashMap;
use std::fmt;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, UNIX_EPOCH};

use monolith_core::{InstallCandidate, Installation};

use crate::env::ChildEnv;
use crate::runner::{CommandRunner, RunRequest};

/// Hard version gate.
pub const GATE: &str = "2.1.330";
/// A real CLI is a large native binary; launchers and shims are small.
pub const MIN_EXE_BYTES: u64 = 20 * 1024 * 1024;
/// The CLI's file name in a PATH entry and the installers' folders.
pub const EXE_NAME: &str = if cfg!(windows) { "claude.exe" } else { "claude" };
/// What separates the entries of PATH.
const PATH_LIST_SEPARATOR: char = if cfg!(windows) { ';' } else { ':' };
/// Homebrew's `bin` folders: Apple silicon first, then Intel.
#[cfg(target_os = "macos")]
pub const SYSTEM_BIN_DIRS: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin"];
/// No fixed folders beyond PATH and the user's own.
#[cfg(not(target_os = "macos"))]
pub const SYSTEM_BIN_DIRS: &[&str] = &[];
/// `--version` has no side effect and exits at once.
pub const VERSION_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Version {
    pub major: u32,
    pub minor: u32,
    pub patch: u32,
}

impl Version {
    pub const fn new(major: u32, minor: u32, patch: u32) -> Version {
        Version { major, minor, patch }
    }

    pub const fn gate() -> Version {
        Version::new(2, 1, 330)
    }

    /// Parses `x.y.z` (digits only).
    pub fn parse(text: &str) -> Option<Version> {
        let mut parts = text.trim().split('.');
        let mut next = || -> Option<u32> {
            let p = parts.next()?;
            if p.is_empty() || p.len() > 9 || !p.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            p.parse().ok()
        };
        let v = Version::new(next()?, next()?, next()?);
        if parts.next().is_some() {
            return None;
        }
        Some(v)
    }

    pub fn meets_gate(self) -> bool {
        self >= Version::gate()
    }
}

impl fmt::Display for Version {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}.{}.{}", self.major, self.minor, self.patch)
    }
}

/// Parses `claude --version` output: a line `<x.y.z> (Claude Code)`.
pub fn parse_version_output(stdout: &str) -> Option<Version> {
    stdout.lines().find_map(|line| Version::parse(line.trim().strip_suffix("(Claude Code)")?))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum CandidateSource {
    /// [`EXE_NAME`] in a PATH entry.
    Path,
    /// The package executable of an npm prefix (behind a `claude.cmd` shim on Windows, below
    /// `<prefix>/lib/node_modules` elsewhere).
    Npm,
    /// The native installer's `~/.local/bin` (`%USERPROFILE%\.local\bin` on Windows).
    Native,
    /// A WinGet package folder (does not auto-update).
    WinGet,
    /// Homebrew's `bin` folder (macOS).
    Homebrew,
    /// The legacy local npm install under `~/.claude/local/`.
    LegacyLocal,
    /// A path the user chose.
    Explicit,
}

impl CandidateSource {
    pub fn as_str(self) -> &'static str {
        match self {
            CandidateSource::Path => "path",
            CandidateSource::Npm => "npm",
            CandidateSource::Native => "native",
            CandidateSource::WinGet => "winget",
            CandidateSource::Homebrew => "homebrew",
            CandidateSource::LegacyLocal => "legacy-local",
            CandidateSource::Explicit => "explicit",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Candidate {
    pub path: PathBuf,
    pub source: CandidateSource,
}

/// Where to look, taken from the user's default environment (never Monolith's own).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SearchRoots {
    pub path_var: Option<String>,
    /// The user's home folder: `USERPROFILE` on Windows, `HOME` elsewhere.
    pub user_profile: Option<PathBuf>,
    pub local_app_data: Option<PathBuf>,
    /// Fixed folders after the user's own ([`SYSTEM_BIN_DIRS`]; tests pass their own).
    pub system_bins: Vec<PathBuf>,
}

impl SearchRoots {
    pub fn from_env(env: &ChildEnv) -> SearchRoots {
        let home = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
        SearchRoots {
            path_var: env.get("PATH").map(str::to_string),
            user_profile: env.get(home).filter(|v| !v.is_empty()).map(PathBuf::from),
            local_app_data: env.get("LOCALAPPDATA").filter(|v| !v.is_empty() && cfg!(windows)).map(PathBuf::from),
            system_bins: SYSTEM_BIN_DIRS.iter().map(PathBuf::from).collect(),
        }
    }

    fn windows_apps(&self) -> Option<PathBuf> {
        self.local_app_data.as_ref().map(|l| l.join("Microsoft").join("WindowsApps"))
    }
}

/// Lists existing candidate files in A.12 order, deduplicated case-insensitively.
pub fn candidates(roots: &SearchRoots) -> Vec<Candidate> {
    let mut out: Vec<Candidate> = Vec::new();
    let mut push = |path: PathBuf, source: CandidateSource| {
        // A link counts by what it leads to (checked again before any start).
        if !path.is_file() {
            return;
        }
        let key = path.to_string_lossy().to_lowercase();
        if out.iter().any(|c| c.path.to_string_lossy().to_lowercase() == key) {
            return;
        }
        out.push(Candidate { path, source });
    };
    for dir in roots.path_var.as_deref().unwrap_or("").split(PATH_LIST_SEPARATOR) {
        let dir = dir.trim().trim_matches('"');
        if dir.is_empty() {
            continue;
        }
        let dir = Path::new(dir);
        if !dir.is_absolute() {
            continue;
        }
        push(dir.join(EXE_NAME), CandidateSource::Path);
        if let Some(package) = npm_package_of_path_dir(dir) {
            push(package, CandidateSource::Npm);
        }
    }
    if let Some(home) = &roots.user_profile {
        push(home.join(".local").join("bin").join(EXE_NAME), CandidateSource::Native);
    }
    for dir in &roots.system_bins {
        push(dir.join(EXE_NAME), CandidateSource::Homebrew);
    }
    if let Some(lad) = &roots.local_app_data {
        let packages = lad.join("Microsoft").join("WinGet").join("Packages");
        if let Ok(read) = std::fs::read_dir(&packages) {
            let mut dirs: Vec<PathBuf> = read
                .filter_map(Result::ok)
                .filter(|e| e.file_name().to_string_lossy().to_ascii_lowercase().starts_with("anthropic.claudecode"))
                .map(|e| e.path())
                .collect();
            dirs.sort();
            for d in dirs {
                push(d.join("claude.exe"), CandidateSource::WinGet);
            }
        }
    }
    if let Some(home) = &roots.user_profile {
        push(npm_package_exe(&home.join(".claude").join("local")), CandidateSource::LegacyLocal);
    }
    out
}

/// The CLI package's executable below a `node_modules` folder.
fn npm_package_exe(prefix: &Path) -> PathBuf {
    prefix.join("node_modules").join("@anthropic-ai").join("claude-code").join("bin").join(EXE_NAME)
}

/// The npm package behind a PATH entry: on Windows the prefix itself holds the `claude.cmd`
/// shim and `node_modules`; elsewhere the entry is `<prefix>/bin` and the packages are in
/// `<prefix>/lib/node_modules`.
fn npm_package_of_path_dir(dir: &Path) -> Option<PathBuf> {
    if cfg!(windows) {
        return dir.join("claude.cmd").is_file().then(|| npm_package_exe(dir));
    }
    let prefix = dir.parent().filter(|_| dir.file_name().is_some_and(|n| n == "bin"))?;
    Some(npm_package_exe(&prefix.join("lib")))
}

/// Why a file is not launched.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Rejection {
    Missing,
    /// Not an `.exe` on Windows; elsewhere a file its owner may not execute.
    NotExe,
    /// A symbolic link, junction or app execution alias (Windows; elsewhere a link is followed
    /// and what it leads to is checked).
    Link,
    /// Under `%LOCALAPPDATA%\Microsoft\WindowsApps`.
    AppExecutionAlias,
    TooSmall(u64),
    /// A scoop (`claude.shim`) or bun (`claude.bunx`) shim folder.
    Shim(&'static str),
    /// Not a native image of this OS: not PE on Windows, not Mach-O on macOS, not ELF on Linux
    /// (e.g. the npm placeholder or `cli.js` script).
    NotPe,
    Unreadable(String),
}

impl fmt::Display for Rejection {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Rejection::Missing => f.write_str("file not found"),
            Rejection::NotExe if cfg!(windows) => f.write_str("not an .exe (start the real claude.exe, not a shim)"),
            Rejection::NotExe => f.write_str("not executable"),
            Rejection::Link => f.write_str("a link or app execution alias"),
            Rejection::AppExecutionAlias => f.write_str("a WindowsApps app execution alias"),
            Rejection::TooSmall(n) => write!(f, "{n} bytes: a launcher or placeholder, not the real {EXE_NAME}"),
            Rejection::Shim(kind) => write!(f, "a {kind} shim"),
            Rejection::NotPe => write!(f, "not a {NATIVE_IMAGE} executable (broken npm install?)"),
            Rejection::Unreadable(e) => write!(f, "unreadable: {e}"),
        }
    }
}

/// The native image kind [`is_native_image`] accepts.
const NATIVE_IMAGE: &str = if cfg!(windows) {
    "Windows"
} else if cfg!(target_os = "macos") {
    "Mach-O"
} else {
    "ELF"
};

/// The first bytes of a native executable of this OS: `MZ` (PE) on Windows; a thin 32- or 64-bit
/// Mach-O or a universal (fat) image on macOS; ELF elsewhere.
fn is_native_image(magic: &[u8; 4]) -> bool {
    if cfg!(windows) {
        magic.starts_with(b"MZ")
    } else if cfg!(target_os = "macos") {
        matches!(
            magic,
            [0xcf, 0xfa, 0xed, 0xfe] | [0xce, 0xfa, 0xed, 0xfe] | [0xca, 0xfe, 0xba, 0xbe] | [0xca, 0xfe, 0xba, 0xbf]
        )
    } else {
        magic == b"\x7fELF"
    }
}

/// Identity of a file for the version cache: re-check when any of these change.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct FileStamp {
    pub path_key: String,
    /// What a symbolic link at the path leads to (its canonical path); `None` for a file.
    pub resolved: Option<String>,
    pub modified_ns: Option<u128>,
    pub len: u64,
}

/// The file checks (no process is started).
pub fn check_launchable(path: &Path, roots: &SearchRoots) -> Result<FileStamp, Rejection> {
    check_launchable_with(path, roots, MIN_EXE_BYTES)
}

/// [`check_launchable`] with another size floor. Only test configurations lower it (the
/// workspace's fake-claude is a small executable); every other rule still applies.
///
/// A symbolic link (macOS, Linux) is how every installer there puts the CLI on PATH: the native
/// installer's `~/.local/bin/claude` leads to `~/.local/share/claude/versions/<version>`,
/// Homebrew's to its Caskroom, npm's into the package. The checks apply to what it leads to,
/// and the path that is started stays the link's own absolute path, as a terminal starts it:
/// the CLI's own updater moves the link to a new version and later deletes old version files,
/// so a resolved path would stop working after an update, while the link keeps naming the
/// version the user has. The stamp holds the resolved path, so a moved link is probed again
/// before the next start (re-checked on each spawn); between that check and the start only the
/// same user can move it (hard constraint 11's boundary), and nothing is patched or copied
/// either way (hard constraint 1).
pub fn check_launchable_with(path: &Path, roots: &SearchRoots, min_exe_bytes: u64) -> Result<FileStamp, Rejection> {
    let named = std::fs::symlink_metadata(path).map_err(|_| Rejection::Missing)?;
    if cfg!(windows) && !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")) {
        return Err(Rejection::NotExe);
    }
    if let Some(apps) = roots.windows_apps()
        && path_inside(path, &apps)
    {
        return Err(Rejection::AppExecutionAlias);
    }
    if is_reparse_point(&named) || (cfg!(windows) && named.file_type().is_symlink()) {
        return Err(Rejection::Link);
    }
    let (meta, resolved) = if named.file_type().is_symlink() {
        let target = std::fs::canonicalize(path).map_err(|_| Rejection::Missing)?;
        let meta = std::fs::metadata(&target).map_err(|_| Rejection::Missing)?;
        (meta, Some(target))
    } else {
        (named, None)
    };
    let file = resolved.as_deref().unwrap_or(path);
    if !meta.is_file() {
        return Err(Rejection::Missing);
    }
    if !owner_may_execute(&meta) {
        return Err(Rejection::NotExe);
    }
    if meta.len() < min_exe_bytes {
        return Err(Rejection::TooSmall(meta.len()));
    }
    if let Some(dir) = path.parent() {
        if dir.join("claude.shim").exists() {
            return Err(Rejection::Shim("scoop"));
        }
        if dir.join("claude.bunx").exists() {
            return Err(Rejection::Shim("bun"));
        }
    }
    let mut magic = Vec::with_capacity(4);
    std::fs::File::open(file)
        .and_then(|f| f.take(4).read_to_end(&mut magic))
        .map_err(|e| Rejection::Unreadable(e.to_string()))?;
    magic.resize(4, 0);
    if !is_native_image(&[magic[0], magic[1], magic[2], magic[3]]) {
        return Err(Rejection::NotPe);
    }
    let modified_ns = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_nanos());
    Ok(FileStamp {
        path_key: path.to_string_lossy().to_lowercase(),
        resolved: resolved.map(|r| r.to_string_lossy().into_owned()),
        modified_ns,
        len: meta.len(),
    })
}

/// Windows has no execute bit (the `.exe` check stands for it).
#[cfg(windows)]
fn owner_may_execute(_: &std::fs::Metadata) -> bool {
    true
}

/// The owner's execute bit.
#[cfg(unix)]
fn owner_may_execute(meta: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode() & 0o100 != 0
}

#[cfg(not(any(windows, unix)))]
fn owner_may_execute(_: &std::fs::Metadata) -> bool {
    false
}

/// A reparse point of any kind (symbolic link, junction, mount point, cloud placeholder); the
/// one place of the adapter's link checks outside `structured/tasks.rs`.
#[cfg(windows)]
pub(crate) fn is_reparse_point(meta: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

/// Elsewhere a link is a symbolic link, which callers check with the file type.
#[cfg(not(windows))]
pub(crate) fn is_reparse_point(_: &std::fs::Metadata) -> bool {
    false
}

/// Case-insensitive, separator-tolerant "is `child` inside `parent`".
pub fn path_inside(child: &Path, parent: &Path) -> bool {
    let norm = |p: &Path| {
        let mut s = p.to_string_lossy().replace('/', "\\").to_lowercase();
        while s.ends_with('\\') {
            s.pop();
        }
        s.push('\\');
        s
    };
    norm(child).starts_with(&norm(parent))
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum DetectError {
    #[error("{path} is not launched: {reason}")]
    Rejected { path: PathBuf, reason: Rejection },
    #[error("could not read the version of {path}: {message}")]
    Version { path: PathBuf, message: String },
    #[error("{path} is Claude Code {version}; Monolith needs {gate} or later")]
    BelowGate { path: PathBuf, version: Version, gate: Version },
}

/// Versions by file stamp (path, mtime, size), so a CLI auto-update is noticed (A.12).
#[derive(Debug, Default)]
pub struct VersionCache {
    entries: Mutex<HashMap<FileStamp, Version>>,
}

impl VersionCache {
    pub fn get(&self, stamp: &FileStamp) -> Option<Version> {
        self.entries.lock().ok()?.get(stamp).copied()
    }

    pub fn insert(&self, stamp: FileStamp, version: Version) {
        if let Ok(mut e) = self.entries.lock() {
            e.retain(|k, _| k.path_key != stamp.path_key);
            e.insert(stamp, version);
        }
    }

    pub fn len(&self) -> usize {
        self.entries.lock().map(|e| e.len()).unwrap_or(0)
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// Install detection with an injectable runner.
pub struct Detector<R> {
    runner: R,
    cache: VersionCache,
    min_exe_bytes: u64,
    system_bins: Vec<PathBuf>,
}

impl<R: CommandRunner> Detector<R> {
    pub fn new(runner: R) -> Detector<R> {
        Detector {
            runner,
            cache: VersionCache::default(),
            min_exe_bytes: MIN_EXE_BYTES,
            system_bins: SYSTEM_BIN_DIRS.iter().map(PathBuf::from).collect(),
        }
    }

    /// Lowers the launcher size floor ([`MIN_EXE_BYTES`]); test configurations only.
    pub fn with_min_exe_bytes(mut self, min_exe_bytes: u64) -> Detector<R> {
        self.min_exe_bytes = min_exe_bytes;
        self
    }

    /// Other fixed folders than [`SYSTEM_BIN_DIRS`]; test configurations only (so a test never
    /// looks at the machine's own Homebrew).
    pub fn with_system_bins(mut self, system_bins: Vec<PathBuf>) -> Detector<R> {
        self.system_bins = system_bins;
        self
    }

    fn roots(&self, env: &ChildEnv) -> SearchRoots {
        SearchRoots { system_bins: self.system_bins.clone(), ..SearchRoots::from_env(env) }
    }

    pub fn runner(&self) -> &R {
        &self.runner
    }

    pub fn cache(&self) -> &VersionCache {
        &self.cache
    }

    /// Lists every install and selects the first one at or above the gate (A.12).
    /// `env` is the clean utility environment (also the source of PATH and the user
    /// folders); `cwd` a neutral folder.
    pub fn detect(&self, env: &ChildEnv, cwd: &Path) -> Installation {
        let roots = self.roots(env);
        let mut list = Vec::new();
        for c in candidates(&roots) {
            list.push(self.describe(&c, &roots, env, cwd));
        }
        let selected = list.iter().find(|c| c.meets_gate).map(|c| c.path.clone());
        Installation { candidates: list, selected, gate: GATE.to_string() }
    }

    fn describe(&self, c: &Candidate, roots: &SearchRoots, env: &ChildEnv, cwd: &Path) -> InstallCandidate {
        let source = c.source.as_str();
        match check_launchable_with(&c.path, roots, self.min_exe_bytes) {
            Err(reason) => {
                tracing::debug!(path = %c.path.display(), %reason, "claude install candidate skipped");
                InstallCandidate {
                    path: c.path.clone(),
                    version: None,
                    source: format!("{source}; skipped: {reason}"),
                    meets_gate: false,
                }
            }
            Ok(stamp) => match self.version_for(&c.path, stamp, env, cwd) {
                Ok(v) => InstallCandidate {
                    path: c.path.clone(),
                    version: Some(v.to_string()),
                    source: source.to_string(),
                    meets_gate: v.meets_gate(),
                },
                Err(e) => InstallCandidate {
                    path: c.path.clone(),
                    version: None,
                    source: format!("{source}; unreadable: {e}"),
                    meets_gate: false,
                },
            },
        }
    }

    /// Re-checks one install right before a spawn: launcher rules, version (cached by
    /// path, mtime and size) and the gate (A.12: re-check on each spawn).
    pub fn check_install(&self, exe: &Path, env: &ChildEnv, cwd: &Path) -> Result<Version, DetectError> {
        let v = self.version(exe, env, cwd)?;
        if !v.meets_gate() {
            return Err(DetectError::BelowGate { path: exe.to_path_buf(), version: v, gate: Version::gate() });
        }
        Ok(v)
    }

    /// The version of `exe` (launcher rules applied, cached).
    pub fn version(&self, exe: &Path, env: &ChildEnv, cwd: &Path) -> Result<Version, DetectError> {
        let roots = self.roots(env);
        let stamp = check_launchable_with(exe, &roots, self.min_exe_bytes)
            .map_err(|reason| DetectError::Rejected { path: exe.to_path_buf(), reason })?;
        self.version_for(exe, stamp, env, cwd)
            .map_err(|message| DetectError::Version { path: exe.to_path_buf(), message })
    }

    fn version_for(&self, exe: &Path, stamp: FileStamp, env: &ChildEnv, cwd: &Path) -> Result<Version, String> {
        if let Some(v) = self.cache.get(&stamp) {
            return Ok(v);
        }
        let request = RunRequest {
            program: exe.to_path_buf(),
            args: vec!["--version".into()],
            env: env.pairs().to_vec(),
            cwd: cwd.to_path_buf(),
            timeout: VERSION_TIMEOUT,
            kill_on_timeout: true,
            hold: None,
            stdin: None,
        };
        let out = self.runner.run(&request).map_err(|e| e.to_string())?;
        if out.exit_code != Some(0) {
            return Err(format!("--version exited with {:?}", out.exit_code));
        }
        let v = parse_version_output(&out.stdout)
            .ok_or_else(|| "--version did not print `<x.y.z> (Claude Code)`".to_string())?;
        self.cache.insert(stamp, v);
        Ok(v)
    }
}

/// `detect` on a blocking thread (the runner waits for child processes).
pub async fn detect_async<R>(detector: std::sync::Arc<Detector<R>>, env: ChildEnv, cwd: PathBuf) -> Installation
where
    R: CommandRunner + 'static,
{
    let fallback = Installation { candidates: Vec::new(), selected: None, gate: GATE.to_string() };
    tokio::task::spawn_blocking(move || detector.detect(&env, &cwd)).await.unwrap_or(fallback)
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;
    use crate::env::{ChildEnvSpec, ProfileEnv, build};
    #[cfg(windows)]
    use crate::runner::RunError;
    use crate::runner::ScriptedRunner;

    #[test]
    fn versions_parse_and_compare() {
        assert_eq!(parse_version_output("2.1.330 (Claude Code)\n"), Some(Version::new(2, 1, 330)));
        assert_eq!(parse_version_output("warning: x\r\n  2.1.331 (Claude Code)  \r\n"), Some(Version::new(2, 1, 331)));
        assert_eq!(parse_version_output("2.1.330"), None);
        assert_eq!(parse_version_output("v2.1.330 (Claude Code)"), None);
        assert_eq!(Version::parse("2.1"), None);
        assert_eq!(Version::parse("2.1.3.4"), None);
        assert!(Version::new(2, 1, 330).meets_gate());
        assert!(!Version::new(2, 1, 329).meets_gate());
        assert!(Version::new(2, 2, 0).meets_gate());
        assert!(Version::new(3, 0, 0) > Version::new(2, 99, 999));
        assert_eq!(Version::gate().to_string(), GATE);
    }

    struct Fake {
        _tmp: tempfile::TempDir,
        root: PathBuf,
    }

    fn fake_exe(path: &Path, len: u64, magic: &[u8]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut f = std::fs::File::create(path).unwrap();
        std::io::Write::write_all(&mut f, magic).unwrap();
        f.set_len(len).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
    }

    #[cfg(windows)]
    fn fake_machine() -> Fake {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().to_path_buf();
        // PATH entry 1: a small launcher (skipped), PATH entry 2: an npm prefix with a shim.
        fake_exe(&root.join("launcher").join("claude.exe"), 1024, b"MZ");
        fake_exe(&npm_package_exe(&root.join("npm")), MIN_EXE_BYTES, b"MZ");
        std::fs::write(root.join("npm").join("claude.cmd"), "@echo off").unwrap();
        // A placeholder script named claude.exe in a scoop shim folder.
        fake_exe(&root.join("scoop").join("claude.exe"), MIN_EXE_BYTES, b"MZ");
        std::fs::write(root.join("scoop").join("claude.shim"), "path = x").unwrap();
        // Native install.
        fake_exe(&root.join("home").join(".local").join("bin").join("claude.exe"), MIN_EXE_BYTES + 1, b"MZ");
        // WindowsApps alias on PATH.
        fake_exe(&root.join("lad").join("Microsoft").join("WindowsApps").join("claude.exe"), MIN_EXE_BYTES, b"MZ");
        Fake { _tmp: tmp, root }
    }

    #[cfg(windows)]
    fn env_for(root: &Path) -> ChildEnv {
        let path = [
            root.join("launcher"),
            root.join("lad").join("Microsoft").join("WindowsApps"),
            root.join("scoop"),
            root.join("npm"),
            PathBuf::from("relative\\dir"),
        ]
        .iter()
        .map(|p| p.display().to_string())
        .collect::<Vec<_>>()
        .join(";");
        let base = vec![
            ("Path".to_string(), format!("{path};;\"{}\"", root.join("launcher").display())),
            ("USERPROFILE".to_string(), root.join("home").display().to_string()),
            ("LOCALAPPDATA".to_string(), root.join("lad").display().to_string()),
        ];
        build(&base, &ChildEnvSpec::utility(ProfileEnv::Default { tmp_dir: None }, "1")).unwrap()
    }

    #[cfg(windows)]
    #[test]
    fn candidates_follow_the_a12_order_and_launchers_are_skipped() {
        let fake = fake_machine();
        let env = env_for(&fake.root);
        let roots = SearchRoots::from_env(&env);
        let list = candidates(&roots);
        let sources: Vec<_> = list.iter().map(|c| c.source).collect();
        assert_eq!(
            sources,
            vec![
                CandidateSource::Path,
                CandidateSource::Path,
                CandidateSource::Path,
                CandidateSource::Npm,
                CandidateSource::Native
            ]
        );
        assert_eq!(check_launchable(&list[0].path, &roots), Err(Rejection::TooSmall(1024)));
        assert_eq!(check_launchable(&list[1].path, &roots), Err(Rejection::AppExecutionAlias));
        assert_eq!(check_launchable(&list[2].path, &roots), Err(Rejection::Shim("scoop")));
        assert!(check_launchable(&list[3].path, &roots).is_ok());
        assert_eq!(check_launchable(&fake.root.join("npm").join("claude.cmd"), &roots), Err(Rejection::NotExe));

        let runner = ScriptedRunner::new(vec![
            ScriptedRunner::ok("2.1.329 (Claude Code)\n", 0),
            ScriptedRunner::ok("2.1.330 (Claude Code)\n", 0),
        ]);
        let detector = Detector::new(runner);
        let cwd = fake.root.clone();
        let inst = detector.detect(&env, &cwd);
        assert_eq!(inst.gate, "2.1.330");
        assert_eq!(inst.candidates.len(), 5);
        assert!(inst.candidates[0].source.starts_with("path; skipped:"));
        assert_eq!(inst.candidates[3].version.as_deref(), Some("2.1.329"));
        assert!(!inst.candidates[3].meets_gate);
        assert_eq!(inst.candidates[4].source, "native");
        assert!(inst.candidates[4].meets_gate);
        assert_eq!(inst.selected.as_deref(), Some(list[4].path.as_path()));

        // The version probe ran with exactly the clean environment, stdin null, a deadline.
        let seen = detector.runner().requests();
        assert_eq!(seen.len(), 2);
        assert_eq!(seen[0].args, vec!["--version".to_string()]);
        assert_eq!(seen[0].env, env.pairs().to_vec());
        assert!(seen[0].kill_on_timeout);
        assert_eq!(seen[0].timeout, VERSION_TIMEOUT);

        // Cached by (path, mtime, size): no new run.
        assert_eq!(detector.check_install(&list[4].path, &env, &cwd), Ok(Version::new(2, 1, 330)));
        assert_eq!(detector.runner().requests().len(), 2);
        assert!(matches!(detector.check_install(&list[3].path, &env, &cwd), Err(DetectError::BelowGate { .. })));
    }

    #[cfg(windows)]
    #[test]
    fn a_changed_file_is_probed_again() {
        let fake = fake_machine();
        let env = env_for(&fake.root);
        let exe = fake.root.join("home").join(".local").join("bin").join("claude.exe");
        let runner = ScriptedRunner::new(vec![
            ScriptedRunner::ok("2.1.330 (Claude Code)", 0),
            ScriptedRunner::ok("2.1.331 (Claude Code)", 0),
            Err(RunError::Timeout(VERSION_TIMEOUT)),
        ]);
        let d = Detector::new(runner);
        assert_eq!(d.version(&exe, &env, &fake.root), Ok(Version::new(2, 1, 330)));
        fake_exe(&exe, MIN_EXE_BYTES + 100, b"MZ");
        assert_eq!(d.version(&exe, &env, &fake.root), Ok(Version::new(2, 1, 331)));
        assert_eq!(d.cache().len(), 1);
        fake_exe(&exe, MIN_EXE_BYTES + 200, b"MZ");
        assert!(matches!(d.version(&exe, &env, &fake.root), Err(DetectError::Version { .. })));
    }

    #[cfg(windows)]
    #[test]
    fn placeholders_and_bad_output_are_refused() {
        let fake = fake_machine();
        let env = env_for(&fake.root);
        let roots = SearchRoots::from_env(&env);
        let script = fake.root.join("ph").join("claude.exe");
        fake_exe(&script, MIN_EXE_BYTES, b"#!");
        assert_eq!(check_launchable(&script, &roots), Err(Rejection::NotPe));
        let exe = fake.root.join("home").join(".local").join("bin").join("claude.exe");
        let d = Detector::new(ScriptedRunner::new(vec![ScriptedRunner::ok("hello", 0), ScriptedRunner::ok("", 1)]));
        assert!(d.version(&exe, &env, &fake.root).is_err());
        assert!(d.version(&exe, &env, &fake.root).is_err());
        assert!(d.cache().is_empty());
    }

    #[test]
    fn path_inside_is_case_and_separator_insensitive() {
        assert!(path_inside(
            Path::new(r"C:\Users\U\AppData\Local\Microsoft\WindowsApps\claude.exe"),
            Path::new(r"c:/users/u/appdata/local/microsoft/windowsapps/")
        ));
        assert!(!path_inside(Path::new(r"C:\WindowsAppsX\claude.exe"), Path::new(r"C:\WindowsApps")));
    }

    #[tokio::test]
    async fn detect_runs_on_a_blocking_thread() {
        #[cfg(windows)]
        let (fake, env) = {
            let fake = fake_machine();
            let env = env_for(&fake.root);
            (fake, env)
        };
        #[cfg(unix)]
        let (fake, env) = {
            let fake = unix::machine();
            let env = unix::env_for(&fake.root);
            (fake, env)
        };
        let d = std::sync::Arc::new(
            Detector::new(ScriptedRunner::new(vec![
                ScriptedRunner::ok("2.1.330 (Claude Code)", 0),
                ScriptedRunner::ok("2.1.330 (Claude Code)", 0),
            ]))
            .with_system_bins(Vec::new()),
        );
        let inst = detect_async(d, env, fake.root.clone()).await;
        assert!(inst.selected.is_some());
    }

    #[cfg(unix)]
    mod unix {
        use std::os::unix::fs::{PermissionsExt, symlink};

        use super::*;

        /// The first bytes of a native image of this OS.
        const NATIVE: &[u8] = if cfg!(target_os = "macos") { &[0xcf, 0xfa, 0xed, 0xfe] } else { b"\x7fELF" };

        fn versions(root: &Path) -> PathBuf {
            root.join("home").join(".local").join("share").join("claude").join("versions")
        }

        fn native_link(root: &Path) -> PathBuf {
            root.join("home").join(".local").join("bin").join("claude")
        }

        /// PATH: a small launcher, an npm `cli.js` script, a file nobody may execute, then an npm
        /// prefix's `bin`; the native installer's link into its versions folder; a Homebrew bin.
        pub(super) fn machine() -> Fake {
            let tmp = tempfile::tempdir().unwrap();
            let root = tmp.path().to_path_buf();
            fake_exe(&root.join("launcher").join("claude"), 1024, NATIVE);
            fake_exe(&root.join("scripts").join("claude"), MIN_EXE_BYTES, b"#!/usr/bin/env node\n");
            let noexec = root.join("noexec").join("claude");
            fake_exe(&noexec, MIN_EXE_BYTES, NATIVE);
            std::fs::set_permissions(&noexec, std::fs::Permissions::from_mode(0o644)).unwrap();
            std::fs::create_dir_all(root.join("npm").join("bin")).unwrap();
            fake_exe(&npm_package_exe(&root.join("npm").join("lib")), MIN_EXE_BYTES, NATIVE);
            fake_exe(&versions(&root).join("2.1.330"), MIN_EXE_BYTES + 1, NATIVE);
            fake_exe(&versions(&root).join("2.1.331"), MIN_EXE_BYTES + 2, NATIVE);
            std::fs::create_dir_all(native_link(&root).parent().unwrap()).unwrap();
            symlink(versions(&root).join("2.1.330"), native_link(&root)).unwrap();
            fake_exe(&root.join("brew").join("bin").join("claude"), MIN_EXE_BYTES, NATIVE);
            Fake { _tmp: tmp, root }
        }

        pub(super) fn env_for(root: &Path) -> ChildEnv {
            let path = ["launcher", "scripts", "noexec", "npm/bin"]
                .iter()
                .map(|d| root.join(d).display().to_string())
                .chain(["relative/dir".to_string(), String::new()])
                .collect::<Vec<_>>()
                .join(":");
            let base = vec![
                ("PATH".to_string(), format!("{path}:{}", root.join("launcher").display())),
                ("HOME".to_string(), root.join("home").display().to_string()),
            ];
            build(&base, &ChildEnvSpec::utility(ProfileEnv::Default { tmp_dir: None }, "1")).unwrap()
        }

        fn roots_for(fake: &Fake, env: &ChildEnv) -> SearchRoots {
            SearchRoots { system_bins: vec![fake.root.join("brew").join("bin")], ..SearchRoots::from_env(env) }
        }

        #[test]
        fn candidates_come_from_path_npm_the_native_link_and_homebrew() {
            let fake = machine();
            let env = env_for(&fake.root);
            let roots = roots_for(&fake, &env);
            assert_eq!(roots.user_profile.as_deref(), Some(fake.root.join("home").as_path()));
            assert_eq!(
                SearchRoots::from_env(&env).system_bins,
                SYSTEM_BIN_DIRS.iter().map(PathBuf::from).collect::<Vec<_>>()
            );
            let list = candidates(&roots);
            let sources: Vec<_> = list.iter().map(|c| c.source).collect();
            use CandidateSource::{Homebrew, Native, Npm, Path as OnPath};
            assert_eq!(sources, vec![OnPath, OnPath, OnPath, Npm, Native, Homebrew]);
            assert_eq!(check_launchable(&list[0].path, &roots), Err(Rejection::TooSmall(1024)));
            assert_eq!(check_launchable(&list[1].path, &roots), Err(Rejection::NotPe), "a #! script");
            assert_eq!(check_launchable(&list[2].path, &roots), Err(Rejection::NotExe));
            assert!(check_launchable(&list[3].path, &roots).is_ok());
            // The native installer's link is started by its own path; its stamp names the target.
            assert_eq!(list[4].path, native_link(&fake.root));
            let stamp = check_launchable(&list[4].path, &roots).unwrap();
            let target = std::fs::canonicalize(versions(&fake.root).join("2.1.330")).unwrap();
            assert_eq!(stamp.resolved.as_deref(), Some(target.to_string_lossy().as_ref()));
            assert_eq!(stamp.len, MIN_EXE_BYTES + 1);
            assert!(check_launchable(&list[5].path, &roots).unwrap().resolved.is_none());
            assert_eq!(check_launchable(&fake.root.join("gone"), &roots), Err(Rejection::Missing));
            // A link that leads nowhere, or to a folder, is no install.
            let dangling = fake.root.join("dangling");
            symlink(fake.root.join("nothing"), &dangling).unwrap();
            assert_eq!(check_launchable(&dangling, &roots), Err(Rejection::Missing));
            let to_dir = fake.root.join("to-dir");
            symlink(fake.root.join("brew"), &to_dir).unwrap();
            assert_eq!(check_launchable(&to_dir, &roots), Err(Rejection::Missing));

            let runner = ScriptedRunner::new(vec![
                ScriptedRunner::ok("2.1.329 (Claude Code)\n", 0),
                ScriptedRunner::ok("2.1.330 (Claude Code)\n", 0),
                ScriptedRunner::ok("2.1.331 (Claude Code)\n", 0),
            ]);
            let detector = Detector::new(runner).with_system_bins(vec![fake.root.join("brew").join("bin")]);
            let inst = detector.detect(&env, &fake.root);
            assert_eq!(inst.candidates.len(), 6);
            assert_eq!(inst.candidates[5].source, "homebrew");
            assert!(inst.candidates[1].source.starts_with("path; skipped: not a "), "{}", inst.candidates[1].source);
            assert_eq!(inst.candidates[3].version.as_deref(), Some("2.1.329"));
            assert_eq!(inst.candidates[4].source, "native");
            assert!(inst.candidates[4].meets_gate);
            assert_eq!(inst.selected.as_deref(), Some(native_link(&fake.root).as_path()));
            let seen = detector.runner().requests();
            assert_eq!(seen[1].program, native_link(&fake.root), "the link's own path is run");
            assert_eq!(seen[1].env, env.pairs().to_vec());
        }

        /// The updater moves the link to a new version: the next check probes it again.
        #[test]
        fn a_moved_link_is_probed_again() {
            let fake = machine();
            let env = env_for(&fake.root);
            let link = native_link(&fake.root);
            let d = Detector::new(ScriptedRunner::new(vec![
                ScriptedRunner::ok("2.1.330 (Claude Code)", 0),
                ScriptedRunner::ok("2.1.331 (Claude Code)", 0),
            ]))
            .with_system_bins(Vec::new());
            assert_eq!(d.check_install(&link, &env, &fake.root), Ok(Version::new(2, 1, 330)));
            assert_eq!(d.check_install(&link, &env, &fake.root), Ok(Version::new(2, 1, 330)), "cached");
            std::fs::remove_file(&link).unwrap();
            symlink(versions(&fake.root).join("2.1.331"), &link).unwrap();
            assert_eq!(d.check_install(&link, &env, &fake.root), Ok(Version::new(2, 1, 331)));
            assert_eq!(d.runner().requests().len(), 2);
            assert_eq!(d.cache().len(), 1, "one entry per path");
            // The old version file is gone after an update: the link still works.
            std::fs::remove_file(versions(&fake.root).join("2.1.330")).unwrap();
            assert_eq!(d.check_install(&link, &env, &fake.root), Ok(Version::new(2, 1, 331)));
        }
    }
}
