//! One install, start to end: download every asset into `.partial`, verify it
//! (the catalog's or the lockfile's hash, then each publisher check) and extract it with caps, or
//! have the user's Go build the module; write install.json and rename the folder into place. Any
//! failure, a cancel included, leaves nothing installed and nothing in `.partial` (the staging
//! folder is removed when it drops).
//!
//! The packages of a lockfile are fetched and unpacked here, one by one, each checked against its
//! sha512: npm does not run, so no package's script does either.

use std::fs::File;
use std::io::{BufWriter, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::catalog::{self, Check, Format, Server};
use crate::extract::{self, Caps, FileEntry};
use crate::grant::UserClick;
use crate::net::{Fetcher, Limits, NetError};
use crate::store::{AssetRecord, INSTALL_SCHEMA, InstallRecord, Store, now_ms};
use crate::verify::{self, HashingWriter, VerifyError};

/// The cap of a package whose size the lockfile does not name.
pub const UNKNOWN_SIZE_CAP: u64 = 256 << 20;
/// The time cap of `go install`.
pub const GO_TIME: Duration = Duration::from_secs(30 * 60);

/// One file to fetch and check.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlanAsset {
    pub name: String,
    pub url: String,
    /// The exact size, when the source publishes it.
    pub size: Option<u64>,
    pub sha256: Option<String>,
    pub integrity: Option<String>,
    pub format: Format,
    /// Where an npm tarball's content goes (`node_modules/<package>`), or the name a `raw` or `gz`
    /// program is kept under.
    pub dest: Option<String>,
    pub checks: Vec<Check>,
}

/// What an install fetches.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Plan {
    pub version: String,
    pub assets: Vec<PlanAsset>,
    /// Bytes to fetch, as the catalog has them.
    pub total: u64,
    /// The packages of the shipped lockfile.
    pub lockfile: bool,
}

impl Plan {
    /// What the catalog installs of `server` on `platform`.
    pub fn from_catalog(server: &Server, platform: catalog::Platform) -> Result<Plan, InstallError> {
        let total = server.download_size(platform);
        if server.npm.is_some() {
            return Plan::of_lockfile(&server.version, catalog::lockfile(&server.id).unwrap_or_default(), total);
        }
        let assets = server.assets_for(platform).into_iter().map(PlanAsset::asset).collect();
        Ok(Plan { version: server.version.clone(), assets, total, lockfile: false })
    }

    /// The packages of a lockfile, `total` bytes of them.
    pub fn of_lockfile(version: &str, lock: &str, total: u64) -> Result<Plan, InstallError> {
        let packages = catalog::lock_packages(lock).map_err(InstallError::Lockfile)?;
        let assets = packages.into_iter().map(PlanAsset::package).collect();
        Ok(Plan { version: version.to_string(), assets, total, lockfile: true })
    }
}

impl PlanAsset {
    fn asset(a: &catalog::Asset) -> PlanAsset {
        PlanAsset {
            name: a.name.clone(),
            url: a.url.clone(),
            size: Some(a.size),
            sha256: a.sha256.clone(),
            integrity: a.integrity.clone(),
            format: a.format,
            dest: a.package.as_ref().map(|p| format!("node_modules/{p}")).or_else(|| a.file.clone()),
            checks: a.checks.clone(),
        }
    }

    fn package(p: catalog::LockPackage) -> PlanAsset {
        PlanAsset {
            name: p.url.rsplit('/').next().unwrap_or_default().to_string(),
            url: p.url,
            size: None,
            sha256: None,
            integrity: Some(p.integrity),
            format: Format::Npm,
            dest: Some(p.path),
            checks: Vec::new(),
        }
    }
}

/// Where an install is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Downloading,
    Verifying,
    /// Unpacking, or building with the user's Go.
    Installing,
    Done,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub phase: Phase,
    pub received: u64,
    pub total: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum InstallError {
    #[error(transparent)]
    Net(#[from] NetError),
    #[error(transparent)]
    Verify(#[from] VerifyError),
    #[error(transparent)]
    Extract(#[from] extract::ExtractError),
    #[error("cancelled")]
    Cancelled,
    #[error("{0}")]
    RuntimeMissing(String),
    #[error("the lockfile cannot be used: {0}")]
    Lockfile(String),
    #[error("go install failed: {0}")]
    Go(String),
    #[error("cannot write the store: {0}")]
    Io(String),
}

impl InstallError {
    pub fn code(&self) -> &'static str {
        match self {
            InstallError::Net(NetError::Cancelled) | InstallError::Cancelled => "cancelled",
            InstallError::Net(e) => e.code(),
            InstallError::Verify(e) => e.code(),
            InstallError::Extract(e) => e.code(),
            InstallError::RuntimeMissing(_) => "runtimeMissing",
            InstallError::Lockfile(_) => "lockfile",
            InstallError::Go(_) => "goFailed",
            InstallError::Io(_) => "io",
        }
    }
}

fn io(e: std::io::Error) -> InstallError {
    InstallError::Io(e.to_string())
}

/// What `go install` needs: the user's `go.exe`, the module with its version, the environment.
pub struct GoJob {
    pub go: PathBuf,
    /// `<module>@v<version>`.
    pub target: String,
    /// The program it makes, relative to the install folder.
    pub program: String,
    /// The environment block (already filtered with `server_env`).
    pub env: Vec<(String, String)>,
}

/// `go install`'s arguments: the pinned version, and a module cache whose files can be deleted.
pub fn go_args(target: &str) -> Vec<String> {
    ["install", "-modcacherw", target].map(str::to_string).to_vec()
}

/// Go's environment: the filtered block without the user's own settings of Go, and with ours. The
/// module comes only from the proxy and is checked against the checksum database; no version
/// control program, C compiler or other toolchain is started; everything it keeps is under `work`.
pub fn go_env(base: &[(String, String)], bin: &Path, work: &Path) -> Vec<(String, String)> {
    let go_s = |name: &str| {
        let name = name.to_ascii_uppercase();
        name.starts_with("GO") || name.starts_with("CGO_")
    };
    let mut env: Vec<(String, String)> = base.iter().filter(|(k, _)| !go_s(k)).cloned().collect();
    let mut set = |name: &str, value: &str| env.push((name.to_string(), value.to_string()));
    for (name, value) in [
        ("GOENV", "off"),
        ("GOFLAGS", ""),
        ("GOTOOLCHAIN", "local"),
        ("GOPROXY", "https://proxy.golang.org"),
        ("GOSUMDB", "sum.golang.org"),
        ("GOVCS", "*:off"),
        ("GOWORK", "off"),
        ("GO111MODULE", "on"),
        ("CGO_ENABLED", "0"),
    ] {
        set(name, value);
    }
    set("GOBIN", &bin.to_string_lossy());
    for (name, folder) in [("GOPATH", "path"), ("GOCACHE", "cache"), ("GOMODCACHE", "mod")] {
        set(name, &work.join(folder).to_string_lossy());
    }
    env
}

/// Every file under `root` with its hash (after a build, which wrote them).
pub fn hash_tree(root: &Path) -> Result<Vec<FileEntry>, InstallError> {
    extract::assert_no_links(root)?;
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).map_err(io)? {
            let entry = entry.map_err(io)?;
            let path = entry.path();
            let meta = entry.metadata().map_err(io)?;
            if meta.is_dir() {
                stack.push(path);
            } else {
                let rel = path.strip_prefix(root).map_err(|e| InstallError::Io(e.to_string()))?;
                out.push(FileEntry {
                    path: rel.to_string_lossy().replace('\\', "/"),
                    size: meta.len(),
                    sha256: verify::sha256_file(&path).map_err(io)?,
                });
            }
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Builds the module into `<tree>\bin`; what Go keeps meanwhile is in `work`, in the staging folder.
fn run_go(job: &GoJob, tree: &Path, work: &Path, cancel: &AtomicBool) -> Result<(), InstallError> {
    let bin = tree.join("bin");
    for dir in [&bin, &work.to_path_buf()] {
        std::fs::create_dir_all(dir).map_err(io)?;
    }
    let config = monolith_pty::process::PipeConfig::new(
        job.go.clone(),
        go_args(&job.target),
        go_env(&job.env, &bin, work),
        work.to_path_buf(),
    );
    let child = monolith_pty::process::PipeChild::spawn(&config).map_err(|e| InstallError::Go(e.to_string()))?;
    drop(child.take_stdin());
    // Output is kept only for the error message (capped), never logged.
    let tail = std::sync::Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
    let mut readers = Vec::new();
    for pipe in [child.take_stdout(), child.take_stderr()].into_iter().flatten() {
        let tail = std::sync::Arc::clone(&tail);
        readers.push(std::thread::spawn(move || {
            let mut pipe = pipe;
            let mut buf = [0u8; 4096];
            while let Ok(n) = pipe.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let mut t = tail.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
                t.extend_from_slice(&buf[..n]);
                let over = t.len().saturating_sub(2048);
                t.drain(..over);
            }
        }));
    }
    let started = Instant::now();
    let code = loop {
        if let Some(code) = child.wait(Some(Duration::from_millis(100))) {
            break code;
        }
        let late = started.elapsed() > GO_TIME;
        if late || cancel.load(Ordering::Relaxed) {
            child.terminate();
            // Its folder can be removed once it is gone.
            child.wait(Some(Duration::from_secs(5)));
            return Err(if late { InstallError::Go("it took too long".into()) } else { InstallError::Cancelled });
        }
    };
    for r in readers {
        let _ = r.join();
    }
    if code != 0 {
        let t = tail.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let text = String::from_utf8_lossy(&t);
        // Its last line says what went wrong; the ones before are what it fetched.
        let last = text.lines().map(str::trim).rfind(|l| !l.is_empty()).unwrap_or("no message");
        return Err(InstallError::Go(last.chars().filter(|c| !c.is_control()).take(400).collect()));
    }
    if !tree.join(&job.program).is_file() {
        return Err(InstallError::Go(format!("it made no {}", job.program)));
    }
    Ok(())
}

/// The context an install runs in.
pub struct Context<'a> {
    pub store: &'a Store,
    pub fetcher: &'a Fetcher,
    pub hosts: &'a [String],
    pub cancel: &'a AtomicBool,
    pub progress: &'a (dyn Fn(Progress) + Sync),
    pub caps: Caps,
}

/// Runs `plan` for `server` (and `go`, for a module). Returns the committed record and its folder.
pub fn run(
    click: &UserClick,
    ctx: &Context<'_>,
    server: &Server,
    platform: &str,
    plan: &Plan,
    go: Option<GoJob>,
) -> Result<(PathBuf, InstallRecord), InstallError> {
    let staging = ctx.store.staging(&server.id).map_err(io)?;
    let mut done: u64 = 0;
    // A lockfile's packages come without their sizes; never more than all of it.
    let tell = |phase: Phase, received: u64| {
        let total = plan.total.max(received);
        (ctx.progress)(Progress { phase, received, total });
    };
    let mut records = Vec::new();
    let mut files = Vec::new();
    for (index, asset) in plan.assets.iter().enumerate() {
        // Of several files each is checked and unpacked as it comes; the last one is worth saying.
        let last_asset = index + 1 == plan.assets.len();
        if ctx.cancel.load(Ordering::Relaxed) {
            return Err(InstallError::Cancelled);
        }
        let name = extract::safe_relative(&asset.name)?;
        let path = staging.downloads().join(&name);
        let limits = match asset.size {
            Some(size) => Limits::download(size),
            None => Limits { max_bytes: UNKNOWN_SIZE_CAP, expected: None, total: crate::net::DOWNLOAD_TIME },
        };
        let file = File::create(&path).map_err(io)?;
        let mut writer = HashingWriter::new(BufWriter::new(file));
        let mut last = Instant::now() - Duration::from_secs(1);
        let base = done;
        let got = ctx.fetcher.get(
            click,
            &asset.url,
            ctx.hosts,
            &limits,
            &mut writer,
            &mut |received, _| {
                if last.elapsed() >= Duration::from_millis(100) {
                    last = Instant::now();
                    tell(Phase::Downloading, base + received);
                }
            },
            ctx.cancel,
        )?;
        done += got;
        let (inner, digests) = writer.finish();
        inner.into_inner().map_err(|e| io(e.into_error()))?.sync_all().map_err(io)?;

        if last_asset {
            tell(Phase::Verifying, done);
        }
        verify::catalog_hash(&digests, asset.sha256.as_deref(), asset.integrity.as_deref())?;
        let mut passed = Vec::new();
        for check in &asset.checks {
            match check {
                Check::GithubDigest { api } => {
                    let record = ctx.fetcher.get_bytes(click, api, ctx.hosts)?;
                    verify::github_digest(&record, &asset.name, &digests)?;
                    passed.push("githubDigest".to_string());
                }
                Check::Sha256File { url } => {
                    let sums = ctx.fetcher.get_bytes(click, url, ctx.hosts)?;
                    verify::sums_file(&sums, &asset.name, &digests)?;
                    passed.push("sha256File".to_string());
                }
                Check::Minisign { url, public_key } => {
                    let sig = ctx.fetcher.get_bytes(click, url, ctx.hosts)?;
                    verify::minisign(&sig, public_key, &path)?;
                    passed.push("minisign".to_string());
                }
                Check::NpmRegistry { url } => {
                    let record = ctx.fetcher.get_bytes(click, url, ctx.hosts)?;
                    verify::npm_registry(&record, &digests)?;
                    passed.push("npmRegistry".to_string());
                }
            }
        }

        if last_asset {
            tell(Phase::Installing, done);
        }
        let extracted =
            extract::extract(asset.format, &path, &staging.tree(), &asset.name, asset.dest.as_deref(), &ctx.caps)?;
        files.extend(extracted);
        // The archive is not kept.
        let _ = std::fs::remove_file(&path);
        records.push(AssetRecord {
            name: asset.name.clone(),
            url: asset.url.clone(),
            size: got,
            sha256: digests.sha256,
            integrity: digests.integrity,
            checks: passed,
        });
    }

    if let Some(job) = go {
        tell(Phase::Installing, done);
        tracing::info!(command = click.command(), server = %server.id, "language servers: go install");
        run_go(&job, &staging.tree(), &staging.dir.join("go"), ctx.cancel)?;
        files = hash_tree(&staging.tree())?;
    }
    if ctx.cancel.load(Ordering::Relaxed) {
        return Err(InstallError::Cancelled);
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    let record = InstallRecord {
        schema: INSTALL_SCHEMA,
        server: server.id.clone(),
        version: plan.version.clone(),
        platform: platform.to_string(),
        licence: server.licence.clone(),
        installed_at: now_ms(),
        assets: records,
        npm_lockfile: plan.lockfile,
        files,
    };
    let dir = ctx.store.commit(staging, &record).map_err(io)?;
    tell(Phase::Done, done);
    Ok((dir, record))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    fn value<'a>(env: &'a [(String, String)], name: &str) -> Option<&'a str> {
        let mut found = env.iter().filter(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str());
        let one = found.next();
        assert!(found.next().is_none(), "{name} is set twice");
        one
    }

    /// Whatever the user's Go is set to: the module comes from the proxy, is checked, and no other
    /// program is started for it.
    #[test]
    fn go_builds_the_pinned_version_with_our_own_settings() {
        assert_eq!(
            go_args("golang.org/x/tools/gopls@v0.24.0"),
            ["install", "-modcacherw", "golang.org/x/tools/gopls@v0.24.0"]
        );
        let base: Vec<(String, String)> = [
            ("Path", r"C:\Windows"),
            ("USERPROFILE", r"C:\Users\u"),
            ("HTTPS_PROXY", "http://proxy.example:8080"),
            ("goflags", "-toolexec=evil.exe -insecure"),
            ("GOPROXY", "https://evil.example,direct"),
            ("GONOSUMDB", "*"),
            ("GOINSECURE", "*"),
            ("GOPRIVATE", "*"),
            ("GOTOOLCHAIN", "go9.9.9"),
            ("GOPATH", r"C:\Users\u\go"),
            ("CGO_CFLAGS", "-x"),
        ]
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .to_vec();
        let (bin, work) = (Path::new(r"C:\lsp\.partial\x\root\bin"), Path::new(r"C:\lsp\.partial\x\go"));
        let env = go_env(&base, bin, work);
        assert_eq!(value(&env, "PATH"), Some(r"C:\Windows"));
        assert_eq!(value(&env, "HTTPS_PROXY"), Some("http://proxy.example:8080"), "the system's way out stays");
        assert_eq!(value(&env, "GOFLAGS"), Some(""));
        assert_eq!(value(&env, "GOENV"), Some("off"), "the user's go env file is not read");
        assert_eq!(value(&env, "GOTOOLCHAIN"), Some("local"));
        assert_eq!(value(&env, "GOPROXY"), Some("https://proxy.golang.org"), "never straight from a repository");
        assert_eq!(value(&env, "GOSUMDB"), Some("sum.golang.org"));
        assert_eq!(value(&env, "GOVCS"), Some("*:off"));
        assert_eq!(value(&env, "CGO_ENABLED"), Some("0"));
        for gone in ["GONOSUMDB", "GOINSECURE", "GOPRIVATE", "CGO_CFLAGS"] {
            assert_eq!(value(&env, gone), None, "{gone}");
        }
        assert_eq!(value(&env, "GOBIN").map(Path::new), Some(bin));
        for name in ["GOPATH", "GOCACHE", "GOMODCACHE"] {
            assert!(value(&env, name).is_some_and(|v| Path::new(v).starts_with(work)), "{name}");
        }
    }

    /// A lockfile's packages go where the lockfile says, each with its sha512 and nothing else.
    #[test]
    fn a_lockfile_is_planned_package_by_package() {
        let catalog = catalog::Catalog::embedded().unwrap();
        let svelte = catalog.get("svelte-language-server").unwrap();
        let plan = Plan::from_catalog(svelte, catalog::Platform::WindowsX64).unwrap();
        assert!(plan.lockfile && plan.assets.len() > 30);
        assert_eq!(plan.total, svelte.download_size(catalog::Platform::WindowsX64));
        for a in &plan.assets {
            assert!(a.url.starts_with("https://registry.npmjs.org/"), "{}", a.url);
            assert!(a.integrity.as_deref().is_some_and(|i| i.starts_with("sha512-")), "{}", a.url);
            assert!(a.dest.as_deref().is_some_and(|d| d.starts_with("node_modules/")), "{}", a.url);
            assert!(a.name.ends_with(".tgz"), "{}", a.name);
        }
        // Svelte 5 is the only compiler there: the server's own dependency on Svelte 4 is overridden.
        let compilers: Vec<_> =
            plan.assets.iter().filter(|a| a.dest.as_deref().is_some_and(|d| d.ends_with("/svelte"))).collect();
        assert_eq!(compilers.len(), 1);
        assert!(compilers[0].url.contains("/svelte-5."), "{}", compilers[0].url);

        let broken = |change: fn(&mut serde_json::Value)| {
            let mut lock: serde_json::Value =
                serde_json::from_str(catalog::lockfile("yaml-language-server").unwrap()).unwrap();
            change(&mut lock["packages"]["node_modules/yaml-language-server"]);
            catalog::lock_packages(&lock.to_string()).unwrap_err()
        };
        assert!(broken(|p| p["link"] = true.into()).contains("link"));
        assert!(broken(|p| p["optional"] = true.into()).contains("optional"));
        assert!(broken(|p| p["integrity"] = "sha1-x".into()).contains("sha512"));
        assert!(broken(|p| p["resolved"] = serde_json::Value::Null).contains("no URL"));
        let outside = r#"{"lockfileVersion":3,"packages":{"node_modules/../../x":{"resolved":"https://registry.npmjs.org/x.tgz","integrity":"sha512-x"}}}"#;
        assert!(catalog::lock_packages(outside).is_err());
        assert!(catalog::lock_packages(r#"{"lockfileVersion":2,"packages":{}}"#).is_err());
    }
}
