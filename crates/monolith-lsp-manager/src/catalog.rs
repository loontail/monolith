//! The pinned catalog (`catalog/servers.toml`, embedded in the binary; ADR 0014).
//!
//! Every entry names its official source, the pinned version, one or more assets per platform
//! with the expected SHA-256 (or npm `integrity`), the publisher's own checks, its licence, the
//! languages it serves, the runtime it needs and how it starts. Every URL is written out in the
//! catalog (nothing is derived from a host name in code), so a reviewer reads exactly what a
//! click fetches, and tests point a whole entry at the local fixture server.
//!
//! The catalog changes only through a reviewed commit (`scripts/update-lsp-catalog.mjs`
//! proposes the changes). [`Catalog::validate`] is the load-time check; the tests over the real
//! catalog add the host table ([`official_hosts`]) and the C12 host ban.

use std::collections::BTreeSet;

use serde::Deserialize;

use crate::licence;

/// The catalog that ships in the binary.
pub const EMBEDDED: &str = include_str!("../catalog/servers.toml");
/// The schema the code understands.
pub const SCHEMA: u32 = 1;

/// One npm lockfile install that ships with the catalog: `(entry id, package.json,
/// package-lock.json)`. Kept next to the catalog under `catalog/npm/<id>/`.
pub const NPM_LOCKFILES: &[(&str, &str, &str)] = &[
    (
        "vscode-langservers-extracted",
        include_str!("../catalog/npm/vscode-langservers-extracted/package.json"),
        include_str!("../catalog/npm/vscode-langservers-extracted/package-lock.json"),
    ),
    (
        "yaml-language-server",
        include_str!("../catalog/npm/yaml-language-server/package.json"),
        include_str!("../catalog/npm/yaml-language-server/package-lock.json"),
    ),
    (
        "bash-language-server",
        include_str!("../catalog/npm/bash-language-server/package.json"),
        include_str!("../catalog/npm/bash-language-server/package-lock.json"),
    ),
];

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Catalog {
    pub schema: u32,
    /// When the catalog was last reviewed (`YYYY-MM-DD`).
    pub reviewed: String,
    #[serde(rename = "server", default)]
    pub servers: Vec<Server>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ServerKind {
    /// A language server.
    Server,
    /// A runtime other entries need (Node.js).
    Runtime,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Server {
    /// `[a-z0-9-]+`; also the store folder name.
    pub id: String,
    pub name: String,
    pub kind: ServerKind,
    /// Language ids the server serves (lower case: `rust`, `python`, `typescript`).
    #[serde(default)]
    pub languages: Vec<String>,
    /// File extensions, without the dot.
    #[serde(default)]
    pub file_kinds: Vec<String>,
    /// The pinned version (`[A-Za-z0-9._-]+`; also the store folder name).
    pub version: String,
    /// The publisher's release date (`YYYY-MM-DD`), when known.
    pub released: Option<String>,
    /// SPDX licence expression.
    pub licence: String,
    /// A link to the licence text at the pinned version.
    pub licence_url: String,
    /// A note shown with the licence (Node.js bundles third-party code under other licences).
    pub licence_note: Option<String>,
    /// Licences of the packages an npm lockfile install brings that are not on brief §12.4's
    /// list (the dev script reads them from the lockfile; a test checks them).
    #[serde(default)]
    pub dependency_licences: Vec<String>,
    pub homepage: String,
    pub source: Source,
    /// What must be installed for it to run.
    pub runtime: Option<RuntimeNeed>,
    /// How it starts (none for a runtime).
    pub launch: Option<Launch>,
    /// Another program of the same install for some of its languages (the CSS and JSON
    /// servers of `vscode-langservers-extracted`).
    #[serde(default)]
    pub launches: std::collections::BTreeMap<String, Launch>,
    #[serde(default)]
    pub detect: Detect,
    /// Where "Check for updates" asks (none: only Monolith's catalog brings new versions).
    pub updates: Option<UpdateSource>,
    /// Shown under the entry (what it needs, what it lacks).
    pub note: Option<String>,
    /// Files fetched and checked by Monolith itself.
    #[serde(rename = "asset", default)]
    pub assets: Vec<Asset>,
    /// An install through npm from the lockfile shipped with the catalog.
    pub npm: Option<NpmInstall>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SourceKind {
    /// GitHub releases of the publisher's repository.
    Github,
    /// The npm registry.
    Npm,
    /// nodejs.org/dist.
    Nodejs,
    /// download.eclipse.org.
    Eclipse,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Source {
    pub kind: SourceKind,
    /// What the UI names (`GitHub releases of rust-lang/rust-analyzer`).
    pub label: String,
    /// The release page at the pinned version.
    pub page: String,
    /// The hosts this entry's requests may reach, redirects included (`host` means port 443;
    /// `host:port` only in test catalogs).
    pub hosts: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Platform {
    WindowsX64,
    WindowsArm64,
    /// Platform-independent (npm packages, Java).
    Any,
}

impl Platform {
    /// The platform this build runs on.
    pub fn current() -> Platform {
        if cfg!(target_arch = "aarch64") { Platform::WindowsArm64 } else { Platform::WindowsX64 }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Platform::WindowsX64 => "windows-x64",
            Platform::WindowsArm64 => "windows-arm64",
            Platform::Any => "any",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Format {
    /// A zip archive, extracted as is.
    Zip,
    /// A gzip-compressed tar archive, extracted as is.
    Tgz,
    /// An npm tarball: its single top folder (`package/`) becomes `node_modules/<package>/`.
    Npm,
    /// The file itself (an `.exe`).
    Raw,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Asset {
    pub platform: Platform,
    /// The file name at the source (also the name of a `raw` asset in the store).
    pub name: String,
    pub url: String,
    /// The exact size in bytes; the download may not exceed it.
    pub size: u64,
    /// Lower-case hex SHA-256 of the file.
    pub sha256: Option<String>,
    /// npm `integrity` (`sha512-<base64>`).
    pub integrity: Option<String>,
    pub format: Format,
    /// The npm package name (format `npm`).
    pub package: Option<String>,
    /// The publisher's own checks, verified before anything is extracted.
    #[serde(default)]
    pub checks: Vec<Check>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Check {
    /// The release's API record lists the asset with this `digest` (`sha256:<hex>`).
    GithubDigest { api: String },
    /// A checksum file (`<hex>  <name>` lines, or a bare hash) lists the asset's SHA-256.
    Sha256File { url: String },
    /// A minisign signature by the publisher's key (pinned here).
    Minisign {
        url: String,
        #[serde(rename = "publicKey")]
        public_key: String,
    },
    /// The registry's version record carries the same `dist.integrity`.
    NpmRegistry { url: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RuntimeNeed {
    /// `node` (Monolith can download it) or `java` (installed only).
    pub id: String,
    /// The lowest version (`engines.node` for npm packages).
    pub min: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Launch {
    /// A program in the install folder: an exact relative path, or a file name found once in
    /// the installed files (archives differ in their top folders).
    Native {
        program: String,
        #[serde(default)]
        args: Vec<String>,
    },
    /// A script run by Node.js, relative to the install folder.
    Node {
        script: String,
        #[serde(default)]
        args: Vec<String>,
    },
    /// Java arguments; `${install}`, `${data}` (a per-folder data directory) and
    /// `${glob:<relative pattern with one *>}` are replaced.
    Java { args: Vec<String> },
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Detect {
    /// Executable names looked up in the absolute `PATH` entries.
    #[serde(default)]
    pub path: Vec<String>,
    /// Folders to look in, with `{VAR}` taken from the environment block.
    #[serde(default)]
    pub dirs: Vec<String>,
    /// rustup's toolchains (`<RUSTUP_HOME or %USERPROFILE%\.rustup>\toolchains\*\bin`).
    #[serde(default)]
    pub rustup: bool,
    /// A global npm install: `%APPDATA%\npm\node_modules\<package>\<script>`, run by Node.
    pub npm_global: Option<NpmGlobal>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NpmGlobal {
    pub package: String,
    pub script: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum UpdateSource {
    /// `releases/latest` of the GitHub repository.
    GithubLatest {
        url: String,
        /// How a tag maps to a version: `{version}` or `v{version}`.
        tag: String,
    },
    /// The registry's `latest` record of the package.
    NpmLatest { url: String },
    /// nodejs.org's `index.json`: the newest LTS.
    NodeIndex { url: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NpmInstall {
    /// The package the lockfile installs (and the launch script lives in).
    pub package: String,
    /// The registry `npm ci` may use.
    pub registry: String,
    /// The approximate download size (all tarballs), for the UI.
    pub size: u64,
}

/// What is wrong with a catalog.
#[derive(Debug, thiserror::Error)]
pub enum CatalogError {
    #[error("the catalog does not parse: {0}")]
    Parse(String),
    #[error("catalog entry {id}: {problem}")]
    Entry { id: String, problem: String },
    #[error("the catalog has schema {0}; this build understands {SCHEMA}")]
    Schema(u32),
}

fn entry(id: &str, problem: impl Into<String>) -> CatalogError {
    CatalogError::Entry { id: id.to_string(), problem: problem.into() }
}

/// `[a-z0-9-]+`, at most 64 characters.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// `[A-Za-z0-9._-]+`, at most 64 characters, not `.` or `..`.
pub fn valid_version(v: &str) -> bool {
    !v.is_empty()
        && v.len() <= 64
        && v != "."
        && v != ".."
        && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-')
}

fn hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The host (and port, when not 443) of an `https://` URL; `None` for anything else.
pub fn https_host(url: &str) -> Option<String> {
    authority_host(url.strip_prefix("https://")?, "443")
}

/// The host (with a port other than `default_port`) of a URL's text after its scheme.
pub fn authority_host(rest: &str, default_port: &str) -> Option<String> {
    let authority = rest.split(['/', '?', '#']).next()?;
    if authority.is_empty() || authority.contains('@') {
        return None;
    }
    let lower = authority.to_ascii_lowercase();
    Some(lower.strip_suffix(&format!(":{default_port}")).map(str::to_string).unwrap_or(lower))
}

/// The hosts each source kind may use (reviewed; the tests over the real catalog check every
/// entry's `hosts` against it). GitHub's release downloads redirect to its asset hosts.
pub fn official_hosts(kind: SourceKind) -> &'static [&'static str] {
    match kind {
        SourceKind::Github => {
            &["github.com", "api.github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"]
        }
        SourceKind::Npm => &["registry.npmjs.org"],
        SourceKind::Nodejs => &["nodejs.org"],
        SourceKind::Eclipse => &["download.eclipse.org"],
    }
}

/// Hosts no request of Monolith ever reaches (C12), whatever a catalog says.
pub fn banned_host(host: &str) -> bool {
    let host = host.split(':').next().unwrap_or(host).trim_end_matches('.').to_ascii_lowercase();
    const BANNED: &[&str] = &[
        "anthropic.com",
        "claude.ai",
        "claude.com",
        "claudeusercontent.com",
        "openai.com",
        "chatgpt.com",
        "oaistatic.com",
        "oaiusercontent.com",
    ];
    BANNED.iter().any(|b| host == *b || host.ends_with(&format!(".{b}")))
}

impl Catalog {
    /// Parses and validates a catalog.
    pub fn parse(text: &str) -> Result<Catalog, CatalogError> {
        let catalog: Catalog = toml::from_str(text).map_err(|e| CatalogError::Parse(e.to_string()))?;
        catalog.validate()?;
        Ok(catalog)
    }

    /// The catalog that ships in the binary.
    pub fn embedded() -> Result<Catalog, CatalogError> {
        Catalog::parse(EMBEDDED)
    }

    pub fn get(&self, id: &str) -> Option<&Server> {
        self.servers.iter().find(|s| s.id == id)
    }

    /// The servers of `language`, in catalog order (the first is the default).
    pub fn for_language<'a>(&'a self, language: &str) -> impl Iterator<Item = &'a Server> + 'a {
        let language = language.to_string();
        self.servers.iter().filter(move |s| s.kind == ServerKind::Server && s.languages.contains(&language))
    }

    /// Every language some server serves, sorted.
    pub fn languages(&self) -> Vec<String> {
        let set: BTreeSet<&str> = self.servers.iter().flat_map(|s| s.languages.iter().map(String::as_str)).collect();
        set.into_iter().map(str::to_string).collect()
    }

    /// The load-time checks: ids, versions, hashes, URLs against the entry's hosts, launch and
    /// licence. Host provenance and the C12 ban are checked here too.
    pub fn validate(&self) -> Result<(), CatalogError> {
        if self.schema != SCHEMA {
            return Err(CatalogError::Schema(self.schema));
        }
        let mut ids = BTreeSet::new();
        for s in &self.servers {
            let id = s.id.as_str();
            if !valid_id(id) {
                return Err(entry(id, "the id must be [a-z0-9-]+"));
            }
            if !ids.insert(id) {
                return Err(entry(id, "the id is used twice"));
            }
            if !valid_version(&s.version) {
                return Err(entry(id, "the version must be [A-Za-z0-9._-]+"));
            }
            licence::parse(&s.licence).map_err(|e| entry(id, format!("licence: {e}")))?;
            for l in &s.dependency_licences {
                licence::parse(l).map_err(|e| entry(id, format!("dependency licence: {e}")))?;
            }
            if s.source.hosts.is_empty() {
                return Err(entry(id, "no hosts"));
            }
            for host in &s.source.hosts {
                if banned_host(host) {
                    return Err(entry(id, format!("{host} is a banned host (C12)")));
                }
            }
            let mut urls: Vec<&str> = vec![&s.source.page, &s.licence_url, &s.homepage];
            for a in &s.assets {
                urls.push(&a.url);
                for c in &a.checks {
                    urls.push(match c {
                        Check::GithubDigest { api } => api,
                        Check::Sha256File { url } | Check::Minisign { url, .. } | Check::NpmRegistry { url } => url,
                    });
                }
            }
            if let Some(u) = &s.updates {
                urls.push(match u {
                    UpdateSource::GithubLatest { url, .. }
                    | UpdateSource::NpmLatest { url }
                    | UpdateSource::NodeIndex { url } => url,
                });
            }
            if let Some(n) = &s.npm {
                urls.push(&n.registry);
            }
            for url in urls {
                let Some(host) = https_host(url) else {
                    return Err(entry(id, format!("{url} is not an https URL")));
                };
                if banned_host(&host) {
                    return Err(entry(id, format!("{url} names a banned host (C12)")));
                }
            }
            // Only what the click fetches must stay on the entry's hosts (pages and licence
            // links open in the system browser).
            for a in &s.assets {
                let mut fetched = vec![a.url.as_str()];
                for c in &a.checks {
                    fetched.push(match c {
                        Check::GithubDigest { api } => api,
                        Check::Sha256File { url } | Check::Minisign { url, .. } | Check::NpmRegistry { url } => url,
                    });
                }
                for url in fetched {
                    let host = https_host(url).unwrap_or_default();
                    if !s.source.hosts.contains(&host) {
                        return Err(entry(id, format!("{url} is not on the entry's hosts")));
                    }
                }
                if a.size == 0 {
                    return Err(entry(id, format!("asset {} has no size", a.name)));
                }
                match (&a.sha256, &a.integrity) {
                    (Some(h), _) if !hex64(h) => {
                        return Err(entry(id, format!("asset {}: sha256 must be 64 lower-case hex digits", a.name)));
                    }
                    (_, Some(i)) if !i.starts_with("sha512-") => {
                        return Err(entry(id, format!("asset {}: integrity must be sha512", a.name)));
                    }
                    (None, None) => return Err(entry(id, format!("asset {} has no hash", a.name))),
                    _ => {}
                }
                if a.format == Format::Npm && a.package.is_none() {
                    return Err(entry(id, format!("asset {} has no npm package name", a.name)));
                }
                if crate::extract::safe_relative(&a.name).is_err() || a.name.contains('/') {
                    return Err(entry(id, format!("asset name {} is not a plain file name", a.name)));
                }
            }
            if let Some(u) = &s.updates {
                let url = match u {
                    UpdateSource::GithubLatest { url, .. }
                    | UpdateSource::NpmLatest { url }
                    | UpdateSource::NodeIndex { url } => url,
                };
                if !s.source.hosts.contains(&https_host(url).unwrap_or_default()) {
                    return Err(entry(id, format!("{url} is not on the entry's hosts")));
                }
            }
            if let Some(n) = &s.npm {
                if !s.source.hosts.contains(&https_host(&n.registry).unwrap_or_default()) {
                    return Err(entry(id, "the npm registry is not on the entry's hosts"));
                }
                if !NPM_LOCKFILES.iter().any(|(e, _, _)| *e == id) {
                    return Err(entry(id, "no lockfile ships for this npm install"));
                }
            }
            match s.kind {
                ServerKind::Server => {
                    if s.languages.is_empty() {
                        return Err(entry(id, "a server needs at least one language"));
                    }
                    let Some(launch) = &s.launch else { return Err(entry(id, "a server needs a launch")) };
                    for (language, extra) in &s.launches {
                        if !s.languages.contains(language) {
                            return Err(entry(id, format!("a launch for {language}, which it does not serve")));
                        }
                        if std::mem::discriminant(extra) != std::mem::discriminant(launch) {
                            return Err(entry(id, "every launch of an entry uses the same runtime"));
                        }
                    }
                    for l in std::iter::once(launch).chain(s.launches.values()) {
                        let rel = match l {
                            Launch::Native { program, .. } => Some(program),
                            Launch::Node { script, .. } => Some(script),
                            Launch::Java { .. } => None,
                        };
                        if let Some(rel) = rel
                            && crate::extract::safe_relative(rel).is_err()
                        {
                            return Err(entry(id, format!("launch path {rel} is not a safe relative path")));
                        }
                    }
                    let needs = match launch {
                        Launch::Node { .. } => Some("node"),
                        Launch::Java { .. } => Some("java"),
                        Launch::Native { .. } => None,
                    };
                    if needs != s.runtime.as_ref().map(|r| r.id.as_str()) {
                        return Err(entry(id, "the launch and the runtime disagree"));
                    }
                }
                ServerKind::Runtime => {
                    if s.launch.is_some() || !s.languages.is_empty() {
                        return Err(entry(id, "a runtime has no launch and no languages"));
                    }
                }
            }
            if s.assets.is_empty() && s.npm.is_none() {
                return Err(entry(id, "nothing to install"));
            }
            if let Some(r) = &s.runtime
                && r.id == "node"
                && self.servers.iter().all(|x| x.id != "node")
            {
                return Err(entry(id, "needs node, which the catalog does not list"));
            }
        }
        Ok(())
    }
}

impl Server {
    /// The assets this platform downloads (platform-specific ones, plus `any`).
    pub fn assets_for(&self, platform: Platform) -> Vec<&Asset> {
        self.assets.iter().filter(|a| a.platform == platform || a.platform == Platform::Any).collect()
    }

    /// The entry has something to install on `platform`.
    pub fn available_on(&self, platform: Platform) -> bool {
        self.npm.is_some() || !self.assets_for(platform).is_empty()
    }

    /// The download size on `platform` (npm installs: the catalog's estimate).
    pub fn download_size(&self, platform: Platform) -> u64 {
        self.assets_for(platform).iter().map(|a| a.size).sum::<u64>() + self.npm.as_ref().map_or(0, |n| n.size)
    }

    /// The licence (and every dependency licence an npm install brings) is one Monolith itself
    /// ships under (brief §12.4).
    pub fn licence_on_list(&self) -> bool {
        licence::allowed(&self.licence).unwrap_or(false)
            && self.dependency_licences.iter().all(|l| licence::allowed(l).unwrap_or(false))
    }

    /// How the server starts for `language` (its own launch, or the entry's).
    pub fn launch_for(&self, language: &str) -> Option<&Launch> {
        self.launches.get(language).or(self.launch.as_ref())
    }
}
