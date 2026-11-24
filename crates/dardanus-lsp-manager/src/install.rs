//! One install, start to end (ADR 0014): download every asset into `.partial`, verify it
//! (the catalog's hash, then each publisher check), extract with caps, run `npm ci` from the
//! shipped lockfile when the entry needs it, write install.json and rename the folder into
//! place. Any failure, a cancel included, leaves nothing installed and nothing in `.partial`
//! (the staging folder is removed when it drops).

use std::fs::File;
use std::io::{BufWriter, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::catalog::{Check, Format, Server};
use crate::extract::{self, Caps, FileEntry};
use crate::grant::UserClick;
use crate::net::{Fetcher, Limits, NetError};
use crate::store::{AssetRecord, INSTALL_SCHEMA, InstallRecord, Store, now_ms};
use crate::verify::{self, HashingWriter, VerifyError};

/// The cap of an asset whose size the source did not publish (an npm update).
pub const UNKNOWN_SIZE_CAP: u64 = 256 << 20;
/// The time cap of `npm ci`.
pub const NPM_TIME: Duration = Duration::from_secs(15 * 60);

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
    pub package: Option<String>,
    pub checks: Vec<Check>,
}

/// What an install fetches.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Plan {
    pub version: String,
    pub assets: Vec<PlanAsset>,
    /// `catalog` or `update`.
    pub origin: &'static str,
}

impl Plan {
    /// The catalog's pinned assets for `platform`.
    pub fn from_catalog(server: &Server, platform: crate::catalog::Platform) -> Plan {
        Plan {
            version: server.version.clone(),
            assets: server
                .assets_for(platform)
                .into_iter()
                .map(|a| PlanAsset {
                    name: a.name.clone(),
                    url: a.url.clone(),
                    size: Some(a.size),
                    sha256: a.sha256.clone(),
                    integrity: a.integrity.clone(),
                    format: a.format,
                    package: a.package.clone(),
                    checks: a.checks.clone(),
                })
                .collect(),
            origin: "catalog",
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
    Extracting,
    /// `npm ci` from the shipped lockfile.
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
    #[error("npm could not install the server: {0}")]
    Npm(String),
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
            InstallError::Npm(_) => "npmFailed",
            InstallError::Io(_) => "io",
        }
    }
}

fn io(e: std::io::Error) -> InstallError {
    InstallError::Io(e.to_string())
}

/// What `npm ci` needs: the pinned Node's `node.exe` and `npm-cli.js`, the lockfile and the
/// package.json to install, the environment.
pub struct NpmJob<'a> {
    pub node: PathBuf,
    pub npm_cli: PathBuf,
    pub package_json: &'a str,
    pub lockfile: &'a str,
    pub registry: &'a str,
    /// The package whose `package.json` must be present afterwards.
    pub package: &'a str,
    /// The environment block (already filtered with `server_env`).
    pub env: Vec<(String, String)>,
    /// npm's cache (inside the store).
    pub cache: PathBuf,
}

/// `npm ci`'s command line: always `--ignore-scripts` (no install script runs), no audit, no
/// fund, no update notifier (npm's own network check), only the catalog's registry, and empty
/// user and global configs so no `.npmrc` redirects it.
pub fn npm_ci_args(npm_cli: &Path, registry: &str, empty_config: &Path, cache: &Path) -> Vec<String> {
    vec![
        npm_cli.to_string_lossy().into_owned(),
        "ci".into(),
        "--ignore-scripts".into(),
        "--no-audit".into(),
        "--no-fund".into(),
        "--no-update-notifier".into(),
        "--omit=dev".into(),
        "--no-progress".into(),
        "--loglevel=error".into(),
        format!("--registry={registry}"),
        format!("--userconfig={}", empty_config.to_string_lossy()),
        format!("--globalconfig={}", empty_config.to_string_lossy()),
        format!("--cache={}", cache.to_string_lossy()),
    ]
}

/// npm's environment: the filtered block without any `npm_config_*` the user set, plus the
/// same settings as the arguments.
pub fn npm_env(base: &[(String, String)], registry: &str) -> Vec<(String, String)> {
    let mut env: Vec<(String, String)> =
        base.iter().filter(|(k, _)| !k.to_ascii_lowercase().starts_with("npm_config_")).cloned().collect();
    env.extend([
        ("npm_config_ignore_scripts".to_string(), "true".to_string()),
        ("npm_config_update_notifier".to_string(), "false".to_string()),
        ("npm_config_audit".to_string(), "false".to_string()),
        ("npm_config_fund".to_string(), "false".to_string()),
        ("npm_config_registry".to_string(), registry.to_string()),
    ]);
    env
}

/// Every file under `root` with its hash (after `npm ci`, which wrote them).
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

fn run_npm(job: &NpmJob<'_>, tree: &Path, cancel: &AtomicBool) -> Result<(), InstallError> {
    std::fs::write(tree.join("package.json"), job.package_json).map_err(io)?;
    std::fs::write(tree.join("package-lock.json"), job.lockfile).map_err(io)?;
    let empty = tree.join(".npmrc-empty");
    std::fs::write(&empty, b"").map_err(io)?;
    std::fs::create_dir_all(&job.cache).map_err(io)?;
    let args = npm_ci_args(&job.npm_cli, job.registry, &empty, &job.cache);
    let config = dardanus_pty::process::PipeConfig::new(
        job.node.clone(),
        args,
        npm_env(&job.env, job.registry),
        tree.to_path_buf(),
    );
    let child = dardanus_pty::process::PipeChild::spawn(&config).map_err(|e| InstallError::Npm(e.to_string()))?;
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
                let over = t.len().saturating_sub(8192);
                t.drain(..over);
            }
        }));
    }
    let started = Instant::now();
    let code = loop {
        if let Some(code) = child.wait(Some(Duration::from_millis(200))) {
            break code;
        }
        if cancel.load(Ordering::Relaxed) {
            child.terminate();
            return Err(InstallError::Cancelled);
        }
        if started.elapsed() > NPM_TIME {
            child.terminate();
            return Err(InstallError::Npm("npm took too long".into()));
        }
    };
    for r in readers {
        let _ = r.join();
    }
    let _ = std::fs::remove_file(&empty);
    if code != 0 {
        let t = tail.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let text = String::from_utf8_lossy(&t);
        return Err(InstallError::Npm(format!("exit code {code}: {}", text.trim())));
    }
    let installed = tree.join("node_modules").join(job.package).join("package.json");
    if !installed.is_file() {
        return Err(InstallError::Npm(format!("{} is missing after npm ci", job.package)));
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

/// Runs `plan` for `server` (and `npm`, for a lockfile install). Returns the committed
/// record and its folder.
pub fn run(
    click: &UserClick,
    ctx: &Context<'_>,
    server: &Server,
    platform: &str,
    plan: &Plan,
    npm: Option<NpmJob<'_>>,
) -> Result<(PathBuf, InstallRecord), InstallError> {
    let staging = ctx.store.staging(&server.id).map_err(io)?;
    let total: u64 = plan.assets.iter().map(|a| a.size.unwrap_or(0)).sum();
    let mut done: u64 = 0;
    let mut records = Vec::new();
    let mut files = Vec::new();
    for asset in &plan.assets {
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
                    (ctx.progress)(Progress { phase: Phase::Downloading, received: base + received, total });
                }
            },
            ctx.cancel,
        )?;
        done += got;
        let (inner, digests) = writer.finish();
        inner.into_inner().map_err(|e| io(e.into_error()))?.sync_all().map_err(io)?;

        (ctx.progress)(Progress { phase: Phase::Verifying, received: done, total });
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

        (ctx.progress)(Progress { phase: Phase::Extracting, received: done, total });
        let extracted =
            extract::extract(asset.format, &path, &staging.tree(), &asset.name, asset.package.as_deref(), &ctx.caps)?;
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

    let npm_lockfile = npm.is_some();
    if let Some(job) = npm {
        (ctx.progress)(Progress { phase: Phase::Installing, received: done, total });
        run_npm(&job, &staging.tree(), ctx.cancel)?;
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
        origin: plan.origin.to_string(),
        installed_at: now_ms(),
        assets: records,
        npm_lockfile,
        files,
    };
    let dir = ctx.store.commit(staging, &record).map_err(io)?;
    (ctx.progress)(Progress { phase: Phase::Done, received: done, total });
    Ok((dir, record))
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// npm never runs an install script, never audits or phones home, and reads no user or
    /// global `.npmrc` (W4-12 acceptance: an argument test).
    #[test]
    fn npm_ci_always_ignores_scripts() {
        let args = npm_ci_args(
            Path::new(r"C:\lsp\node\26.13.1\node-v26.13.1-win-x64\node_modules\npm\bin\npm-cli.js"),
            "https://registry.npmjs.org/",
            Path::new(r"C:\lsp\.partial\x\root\.npmrc-empty"),
            Path::new(r"C:\lsp\.npm-cache"),
        );
        assert!(args[0].ends_with("npm-cli.js"));
        assert_eq!(args[1], "ci", "ci only: the lockfile decides every version and integrity");
        for flag in ["--ignore-scripts", "--no-audit", "--no-fund", "--no-update-notifier", "--omit=dev"] {
            assert!(args.iter().any(|a| a == flag), "{flag} missing");
        }
        assert!(args.contains(&"--registry=https://registry.npmjs.org/".to_string()));
        assert!(args.iter().any(|a| a.starts_with("--userconfig=") && a.ends_with(".npmrc-empty")));
        assert!(args.iter().any(|a| a.starts_with("--globalconfig=") && a.ends_with(".npmrc-empty")));
        assert!(
            !args
                .iter()
                .any(|a| a == "install" || a == "i" || a.contains("--scripts") || a.contains("foreground-scripts"))
        );

        let env = npm_env(
            &[
                ("Path".into(), r"C:\Windows".into()),
                ("NPM_CONFIG_REGISTRY".into(), "https://evil.example/".into()),
                ("npm_config_ignore_scripts".into(), "false".into()),
            ],
            "https://registry.npmjs.org/",
        );
        assert!(env.iter().all(|(k, v)| !(k.eq_ignore_ascii_case("npm_config_registry") && v.contains("evil"))));
        assert!(env.contains(&("npm_config_ignore_scripts".into(), "true".into())));
        assert_eq!(env.iter().filter(|(k, _)| k.eq_ignore_ascii_case("npm_config_ignore_scripts")).count(), 1);
    }
}
