//! The language-server manager (W4-12; ADR 0014; docs/design/lsp.md).
//!
//! The user decided on 2026-11-24 that Monolith downloads and hosts language servers itself
//! (ide-program U2). The rules, and where each one lives:
//!
//! - **A download only on the user's click** (or the per-language prompt's "Download and
//!   use", also a click): every network path takes a [`grant::UserClick`] or the opt-in
//!   [`grant::ScheduledCheck`], which allows update checks only ([`grant`]).
//! - **Official sources only:** the pinned [`catalog`] names every URL; the fetcher ([`net`])
//!   allows only the entry's hosts, https only, redirects checked hop by hop, never an
//!   Anthropic or OpenAI host (C12).
//! - **Every download is verified** before anything is extracted ([`verify`]): the catalog's
//!   SHA-256 or npm integrity, plus the publisher's own digest or signature where one exists.
//!   Extraction refuses unsafe entries and links ([`extract`]); the folder appears only by one
//!   rename ([`store`]); the executable's hash is checked again before its first start in each
//!   app run ([`Manager::resolve`]).
//! - **No automatic update checks:** "Check for updates" is a click; the opt-in daily check is
//!   off by default ([`updates`]).
//! - **Installed servers are used only when the user picks them** ([`detect`], [`state`]).
//! - **Hosting** ([`host`], [`launch`]): a pipe child in its own kill-on-close job, the user's
//!   default environment without Claude or Monolith variables, Content-Length framing with
//!   caps. The desktop starts it only in a folder the user trusted, after the first-start
//!   confirmation (L16).
//! - **Licences** ([`licence`]): every entry carries one; those outside brief §12.4 are flagged
//!   and never bundled.

pub mod catalog;
pub mod detect;
pub mod extract;
pub mod grant;
pub mod host;
pub mod install;
pub mod launch;
pub mod licence;
pub mod net;
pub mod state;
pub mod store;
pub mod updates;
pub mod verify;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard};

use serde::Serialize;

use crate::catalog::{Catalog, Launch, Platform, Server, ServerKind};
use crate::detect::{Files, Found, RealFiles};
use crate::grant::{CheckGrant, ScheduledCheck, UserClick};
use crate::install::{InstallError, NpmJob, Plan, Progress};
use crate::launch::{LaunchSource, ServerLaunch};
use crate::state::{Choice, PromptAnswer, RuntimeChoice, State};
use crate::store::{InstallRecord, Store};
use crate::updates::{Offer, UpdateStatus};

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Errors the UI tells apart by [`ManagerError::code`].
#[derive(Debug, thiserror::Error)]
pub enum ManagerError {
    #[error("no server {0} in the catalog")]
    UnknownServer(String),
    #[error("no server in the catalog serves {0}")]
    UnknownLanguage(String),
    #[error("{0} has no download for this platform")]
    NotAvailable(String),
    #[error("{0} is being installed already")]
    Busy(String),
    #[error("{0} is not installed")]
    NotInstalled(String),
    #[error("{0}'s files changed after they were installed; reinstall it")]
    Tampered(String),
    #[error("{0}")]
    RuntimeMissing(String),
    #[error("no language server is chosen for {0}")]
    NotConfigured(String),
    #[error("{0}")]
    InvalidChoice(String),
    #[error("check for updates first")]
    NoOffer,
    #[error(transparent)]
    Install(#[from] InstallError),
    #[error("cannot use the store: {0}")]
    Io(String),
}

impl ManagerError {
    pub fn code(&self) -> &'static str {
        match self {
            ManagerError::UnknownServer(_) => "unknownServer",
            ManagerError::UnknownLanguage(_) => "unknownLanguage",
            ManagerError::NotAvailable(_) => "notAvailable",
            ManagerError::Busy(_) => "busy",
            ManagerError::NotInstalled(_) => "notInstalled",
            ManagerError::Tampered(_) => "tampered",
            ManagerError::RuntimeMissing(_) => "runtimeMissing",
            ManagerError::NotConfigured(_) => "notConfigured",
            ManagerError::InvalidChoice(_) => "invalidChoice",
            ManagerError::NoOffer => "noOffer",
            ManagerError::Install(e) => e.code(),
            ManagerError::Io(_) => "io",
        }
    }
}

fn io(e: std::io::Error) -> ManagerError {
    ManagerError::Io(e.to_string())
}

/// An installed version, as the UI shows it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct InstalledView {
    pub version: String,
    /// `catalog` or `update`.
    pub origin: String,
    pub installed_at: u64,
    pub disk_size: u64,
    pub path: String,
    /// The publisher checks that passed at install time.
    pub checks: Vec<String>,
}

/// The runtime an entry needs, and whether it is ready.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RuntimeView {
    pub id: String,
    pub min: String,
    /// Monolith can download it (Node.js); Java comes only from the user's install.
    pub downloadable: bool,
    /// What runs it now: `managed`, `installed` or none.
    pub ready: Option<String>,
}

/// One catalog entry with its state.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ServerView {
    pub id: String,
    pub name: String,
    /// `server` or `runtime`.
    pub kind: String,
    pub languages: Vec<String>,
    pub version: String,
    pub released: Option<String>,
    pub licence: String,
    pub licence_url: String,
    pub licence_note: Option<String>,
    /// The licence is on brief §12.4's list; when false the UI shows the notice.
    pub licence_on_list: bool,
    /// Off-list licences of the packages an npm lockfile install brings.
    pub dependency_licences: Vec<String>,
    pub homepage: String,
    /// `github`, `npm`, `nodejs` or `eclipse`.
    pub source_kind: String,
    pub source_label: String,
    pub source_page: String,
    pub hosts: Vec<String>,
    pub note: Option<String>,
    /// Something to download for this platform.
    pub available: bool,
    pub download_size: u64,
    /// The publisher checks the catalog lists (`githubDigest`, `sha256File`, `minisign`,
    /// `npmRegistry`, `npmLockfile`).
    pub verification: Vec<String>,
    pub runtime: Option<RuntimeView>,
    pub installed: Option<InstalledView>,
    pub installing: bool,
    pub found: Vec<Found>,
    pub update: Option<UpdateStatus>,
}

/// One language and its choice.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LanguageView {
    pub id: String,
    /// The catalog servers for it, the default first.
    pub servers: Vec<String>,
    pub choice: Option<Choice>,
    pub prompt: Option<PromptAnswer>,
}

/// Everything Settings › Editor and terminal shows. Reading it makes no request.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub platform: String,
    pub catalog_reviewed: String,
    pub servers: Vec<ServerView>,
    pub languages: Vec<LanguageView>,
    pub check_on_start: bool,
    pub last_check: Option<u64>,
    /// Bytes the store uses.
    pub disk_use: u64,
}

/// The first-open prompt for one language.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PromptView {
    pub language: String,
    /// Show the prompt now: no answer yet and no choice made.
    pub ask: bool,
    /// The server the prompt offers (the language's default), with its facts.
    pub server: Option<ServerView>,
    /// Installs of the language's servers that detection found ("Use installed …").
    pub found: Vec<Found>,
    pub answer: Option<PromptAnswer>,
}

/// The manager: the catalog, the store, the choices and the fetcher.
pub struct Manager {
    catalog: Catalog,
    store: Store,
    fetcher: Fetcher,
    platform: Platform,
    state: Mutex<State>,
    /// `<id>/<version>` whose launch files were hash-checked in this app run.
    verified: Mutex<HashSet<String>>,
    /// Installs in flight and their cancel flags.
    jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// Verifiable updates the last check found.
    offers: Mutex<HashMap<String, Offer>>,
    /// The last check's answer per server.
    statuses: Mutex<HashMap<String, UpdateStatus>>,
}

pub use net::Fetcher;

impl Manager {
    /// Opens the store at `root` (`<MONOLITH_HOME>\lsp`). Local only: loads state.json and
    /// sweeps what a previous run left in `.partial`. No request is made.
    pub fn new(root: PathBuf, catalog: Catalog, fetcher: Fetcher) -> Manager {
        let store = Store::new(root);
        store.sweep();
        let state = State::load(&store.state_file());
        Manager {
            catalog,
            store,
            fetcher,
            platform: Platform::current(),
            state: Mutex::new(state),
            verified: Mutex::new(HashSet::new()),
            jobs: Mutex::new(HashMap::new()),
            offers: Mutex::new(HashMap::new()),
            statuses: Mutex::new(HashMap::new()),
        }
    }

    /// Tests: pretend to run on `platform`.
    #[doc(hidden)]
    pub fn with_platform(mut self, platform: Platform) -> Manager {
        self.platform = platform;
        self
    }

    pub fn catalog(&self) -> &Catalog {
        &self.catalog
    }

    pub fn store(&self) -> &Store {
        &self.store
    }

    pub fn fetcher(&self) -> &Fetcher {
        &self.fetcher
    }

    fn server(&self, id: &str) -> Result<&Server, ManagerError> {
        self.catalog.get(id).ok_or_else(|| ManagerError::UnknownServer(id.to_string()))
    }

    fn save(&self, state: &State) -> Result<(), ManagerError> {
        state.save(&self.store.state_file()).map_err(io)
    }

    fn latest(&self, id: &str) -> Option<(PathBuf, InstallRecord)> {
        self.store.installs(id).into_iter().next()
    }

    fn runtime_ready(&self, id: &str, state: &State) -> Option<String> {
        match state.runtimes.get(id) {
            Some(RuntimeChoice::Installed { path, .. }) if Path::new(path).is_file() => Some("installed".into()),
            _ if id == "node" && self.latest("node").is_some() => Some("managed".into()),
            _ => None,
        }
    }

    fn view(&self, server: &Server, state: &State, env: &[(String, String)], files: &dyn Files) -> ServerView {
        let installed = self.latest(&server.id).map(|(dir, r)| InstalledView {
            version: r.version.clone(),
            origin: r.origin.clone(),
            installed_at: r.installed_at,
            disk_size: r.total_size(),
            path: dir.to_string_lossy().into_owned(),
            checks: r.assets.iter().flat_map(|a| a.checks.iter().cloned()).collect(),
        });
        let mut verification: Vec<String> = Vec::new();
        for a in server.assets_for(self.platform) {
            for c in &a.checks {
                let k = match c {
                    catalog::Check::GithubDigest { .. } => "githubDigest",
                    catalog::Check::Sha256File { .. } => "sha256File",
                    catalog::Check::Minisign { .. } => "minisign",
                    catalog::Check::NpmRegistry { .. } => "npmRegistry",
                };
                if !verification.iter().any(|v| v == k) {
                    verification.push(k.to_string());
                }
            }
        }
        if server.npm.is_some() {
            verification.push("npmLockfile".into());
        }
        ServerView {
            id: server.id.clone(),
            name: server.name.clone(),
            kind: match server.kind {
                ServerKind::Server => "server".into(),
                ServerKind::Runtime => "runtime".into(),
            },
            languages: server.languages.clone(),
            version: server.version.clone(),
            released: server.released.clone(),
            licence: server.licence.clone(),
            licence_url: server.licence_url.clone(),
            licence_note: server.licence_note.clone(),
            licence_on_list: server.licence_on_list(),
            dependency_licences: server.dependency_licences.clone(),
            homepage: server.homepage.clone(),
            source_kind: format!("{:?}", server.source.kind).to_ascii_lowercase(),
            source_label: server.source.label.clone(),
            source_page: server.source.page.clone(),
            hosts: server.source.hosts.clone(),
            note: server.note.clone(),
            available: server.available_on(self.platform),
            download_size: server.download_size(self.platform),
            verification,
            runtime: server.runtime.as_ref().map(|r| RuntimeView {
                id: r.id.clone(),
                min: r.min.clone(),
                downloadable: r.id == "node",
                ready: if r.id == "java" {
                    (!detect::detect_runtime("java", env, files).is_empty()).then(|| "installed".into())
                } else {
                    self.runtime_ready(&r.id, state)
                },
            }),
            installed,
            installing: lock(&self.jobs).contains_key(&server.id),
            found: detect::detect(server, env, files),
            update: lock(&self.statuses).get(&server.id).cloned(),
        }
    }

    /// Settings › Editor and terminal. `env` is the user's default environment block (for
    /// detection). Local only.
    pub fn overview(&self, env: &[(String, String)]) -> Overview {
        self.overview_with(env, &RealFiles)
    }

    #[doc(hidden)]
    pub fn overview_with(&self, env: &[(String, String)], files: &dyn Files) -> Overview {
        let state = lock(&self.state).clone();
        let servers: Vec<ServerView> = self.catalog.servers.iter().map(|s| self.view(s, &state, env, files)).collect();
        let disk_use =
            self.catalog.servers.iter().flat_map(|s| self.store.installs(&s.id)).map(|(_, r)| r.total_size()).sum();
        let languages = self
            .catalog
            .languages()
            .into_iter()
            .map(|id| {
                let ls = state.language(&id);
                LanguageView {
                    servers: self.catalog.for_language(&id).map(|s| s.id.clone()).collect(),
                    choice: ls.choice,
                    prompt: ls.prompt,
                    id,
                }
            })
            .collect();
        Overview {
            platform: self.platform.as_str().to_string(),
            catalog_reviewed: self.catalog.reviewed.clone(),
            servers,
            languages,
            check_on_start: state.updates.check_on_start,
            last_check: state.updates.last_check,
            disk_use,
        }
    }

    /// The language's default server on this platform.
    fn default_server(&self, language: &str) -> Option<&Server> {
        self.catalog.for_language(language).find(|s| s.available_on(self.platform))
    }

    /// The first-open prompt for `language` (W3-14 asks when a file of it opens). Local only.
    pub fn prompt(&self, language: &str, env: &[(String, String)]) -> Result<PromptView, ManagerError> {
        self.prompt_with(language, env, &RealFiles)
    }

    #[doc(hidden)]
    pub fn prompt_with(
        &self,
        language: &str,
        env: &[(String, String)],
        files: &dyn Files,
    ) -> Result<PromptView, ManagerError> {
        if self.catalog.for_language(language).next().is_none() {
            return Err(ManagerError::UnknownLanguage(language.to_string()));
        }
        let state = lock(&self.state).clone();
        let ls = state.language(language);
        let server = self.default_server(language);
        let found: Vec<Found> =
            self.catalog.for_language(language).flat_map(|s| detect::detect(s, env, files)).collect();
        let installed = server.is_some_and(|s| self.latest(&s.id).is_some());
        Ok(PromptView {
            language: language.to_string(),
            ask: ls.prompt.is_none() && ls.choice.is_none() && server.is_some() && !installed,
            server: server.map(|s| self.view(s, &state, env, files)),
            found,
            answer: ls.prompt,
        })
    }

    /// The user's answer to the prompt. "Download and use" chooses the managed server (the
    /// download is the UI's next call, from the same click); "Use installed" needs a path
    /// detection found; "Not now" and "Never" only record the answer.
    pub fn answer_prompt(
        &self,
        _click: &UserClick,
        language: &str,
        answer: PromptAnswer,
        installed: Option<&str>,
        env: &[(String, String)],
    ) -> Result<(), ManagerError> {
        self.answer_prompt_with(_click, language, answer, installed, env, &RealFiles)
    }

    #[doc(hidden)]
    pub fn answer_prompt_with(
        &self,
        click: &UserClick,
        language: &str,
        answer: PromptAnswer,
        installed: Option<&str>,
        env: &[(String, String)],
        files: &dyn Files,
    ) -> Result<(), ManagerError> {
        let server = self.default_server(language).ok_or_else(|| ManagerError::UnknownLanguage(language.into()))?;
        let choice = match answer {
            PromptAnswer::Download => Some(Choice::Managed { server: server.id.clone() }),
            PromptAnswer::UseInstalled => {
                let found: Vec<Found> =
                    self.catalog.for_language(language).flat_map(|s| detect::detect(s, env, files)).collect();
                let pick = match installed {
                    Some(p) => found.into_iter().find(|f| f.path.as_os_str().eq_ignore_ascii_case(p)),
                    None => found.into_iter().next(),
                };
                let pick = pick.ok_or_else(|| ManagerError::InvalidChoice("that install was not found".into()))?;
                Some(Choice::Installed { server: pick.server, path: pick.path.to_string_lossy().into_owned() })
            }
            PromptAnswer::NotNow | PromptAnswer::Never => None,
        };
        let mut state = lock(&self.state);
        let ls = state.language_mut(language);
        ls.prompt = Some(answer);
        if let Some(c) = choice {
            ls.choice = Some(c);
        }
        let snapshot = state.clone();
        drop(state);
        tracing::info!(command = click.command(), language, "language servers: prompt answered");
        self.save(&snapshot)
    }

    /// Picks which server runs for `language`. Installed paths must be ones detection finds;
    /// a custom program must be an absolute path to an existing `.exe`.
    pub fn set_choice(
        &self,
        click: &UserClick,
        language: &str,
        choice: Option<Choice>,
        env: &[(String, String)],
    ) -> Result<(), ManagerError> {
        self.set_choice_with(click, language, choice, env, &RealFiles)
    }

    #[doc(hidden)]
    pub fn set_choice_with(
        &self,
        click: &UserClick,
        language: &str,
        choice: Option<Choice>,
        env: &[(String, String)],
        files: &dyn Files,
    ) -> Result<(), ManagerError> {
        if self.catalog.for_language(language).next().is_none() {
            return Err(ManagerError::UnknownLanguage(language.to_string()));
        }
        match &choice {
            Some(Choice::Managed { server }) | Some(Choice::Installed { server, .. }) => {
                let s = self.server(server)?;
                if !s.languages.iter().any(|l| l == language) {
                    return Err(ManagerError::InvalidChoice(format!("{server} does not serve {language}")));
                }
                if let Some(Choice::Installed { path, .. }) = &choice
                    && !detect::detect(s, env, files).iter().any(|f| f.path.as_os_str().eq_ignore_ascii_case(path))
                {
                    return Err(ManagerError::InvalidChoice("that install was not found".into()));
                }
            }
            Some(Choice::Custom { program, args }) => {
                let p = Path::new(program);
                let exe = p.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe"));
                if detect::absolute_local(program).is_none() || !exe || !files.is_file(p) {
                    return Err(ManagerError::InvalidChoice(
                        "enter the absolute path of the server's .exe (not a .cmd or .bat shim)".into(),
                    ));
                }
                if args.len() > 64 || args.iter().any(|a| a.len() > 4096 || a.contains('\0')) {
                    return Err(ManagerError::InvalidChoice("too many or too long arguments".into()));
                }
            }
            None => {}
        }
        let mut state = lock(&self.state);
        state.language_mut(language).choice = choice;
        let snapshot = state.clone();
        drop(state);
        tracing::info!(command = click.command(), language, "language servers: choice changed");
        self.save(&snapshot)
    }

    /// Which Node.js runs npm servers: Monolith's download, or an installed `node.exe` the user
    /// picked (`version` is what that program reported to the probe on the same click).
    pub fn set_runtime(&self, click: &UserClick, id: &str, choice: Option<RuntimeChoice>) -> Result<(), ManagerError> {
        if id != "node" {
            return Err(ManagerError::InvalidChoice(format!("{id} cannot be chosen here")));
        }
        if let Some(RuntimeChoice::Installed { path, version }) = &choice
            && (detect::absolute_local(path).is_none()
                || !Path::new(path).is_file()
                || !catalog::valid_version(version))
        {
            return Err(ManagerError::InvalidChoice("that node.exe was not found".into()));
        }
        let mut state = lock(&self.state);
        match choice {
            Some(c) => state.runtimes.insert(id.to_string(), c),
            None => state.runtimes.remove(id),
        };
        let snapshot = state.clone();
        drop(state);
        tracing::info!(command = click.command(), runtime = id, "language servers: runtime changed");
        self.save(&snapshot)
    }

    /// "Check for language-server updates when Monolith starts".
    pub fn set_check_on_start(&self, click: &UserClick, on: bool) -> Result<(), ManagerError> {
        let mut state = lock(&self.state);
        state.updates.check_on_start = on;
        let snapshot = state.clone();
        drop(state);
        tracing::info!(command = click.command(), on, "language servers: startup update check changed");
        self.save(&snapshot)
    }

    /// At app start: the opt-in check's grant when it is due (off by default). Local only.
    pub fn startup(&self, now_ms: u64) -> Option<ScheduledCheck> {
        updates::due(&lock(&self.state).updates, now_ms)
    }

    fn install_plan(
        &self,
        click: &UserClick,
        server: &Server,
        plan: &Plan,
        progress: &(dyn Fn(Progress) + Sync),
        env: &[(String, String)],
    ) -> Result<InstalledView, ManagerError> {
        let cancel = {
            let mut jobs = lock(&self.jobs);
            if jobs.contains_key(&server.id) {
                return Err(ManagerError::Busy(server.id.clone()));
            }
            let flag = Arc::new(AtomicBool::new(false));
            jobs.insert(server.id.clone(), Arc::clone(&flag));
            flag
        };
        struct Done<'a>(&'a Mutex<HashMap<String, Arc<AtomicBool>>>, &'a str);
        impl Drop for Done<'_> {
            fn drop(&mut self) {
                lock(self.0).remove(self.1);
            }
        }
        let _done = Done(&self.jobs, &server.id);

        let lockfile = catalog::NPM_LOCKFILES.iter().find(|(id, _, _)| *id == server.id);
        let npm = match (&server.npm, lockfile) {
            (Some(n), Some((_, package_json, lock_text))) => {
                let (node_dir, node) = self.latest("node").ok_or_else(|| {
                    ManagerError::RuntimeMissing(
                        "download Node.js first: npm runs only with Monolith's pinned Node.js".into(),
                    )
                })?;
                let node_exe = extract::find_installed(&node.files, "node.exe")
                    .ok_or_else(|| ManagerError::Tampered("node".into()))?;
                let npm_cli = node
                    .files
                    .iter()
                    .find(|f| f.path.ends_with("node_modules/npm/bin/npm-cli.js"))
                    .map(|f| PathBuf::from(&f.path))
                    .ok_or_else(|| ManagerError::Tampered("node".into()))?;
                self.check_files(&node_dir, &node, &[node_exe.clone(), npm_cli.clone()])?;
                Some(NpmJob {
                    node: node_dir.join(node_exe),
                    npm_cli: node_dir.join(npm_cli),
                    package_json,
                    lockfile: lock_text,
                    registry: &n.registry,
                    package: &n.package,
                    env: launch::server_env(env, &[]),
                    cache: self.store.root().join(".npm-cache"),
                })
            }
            (Some(_), None) => return Err(ManagerError::NotAvailable(server.id.clone())),
            (None, _) => None,
        };
        let ctx = install::Context {
            store: &self.store,
            fetcher: &self.fetcher,
            hosts: &server.source.hosts,
            cancel: &cancel,
            progress,
            caps: extract::Caps::default(),
        };
        tracing::info!(command = click.command(), server = %server.id, version = %plan.version, "language servers: install");
        let (dir, record) = install::run(click, &ctx, server, self.platform.as_str(), plan, npm)?;
        lock(&self.verified).insert(format!("{}/{}", record.server, record.version));
        if record.origin == "update" {
            lock(&self.offers).remove(&server.id);
            lock(&self.statuses).insert(server.id.clone(), UpdateStatus::UpToDate { version: record.version.clone() });
        }
        Ok(InstalledView {
            version: record.version.clone(),
            origin: record.origin.clone(),
            installed_at: record.installed_at,
            disk_size: record.total_size(),
            path: dir.to_string_lossy().into_owned(),
            checks: record.assets.iter().flat_map(|a| a.checks.iter().cloned()).collect(),
        })
    }

    /// Downloads, verifies and installs the catalog's version of `id` (also Reinstall).
    pub fn install(
        &self,
        click: &UserClick,
        id: &str,
        progress: &(dyn Fn(Progress) + Sync),
        env: &[(String, String)],
    ) -> Result<InstalledView, ManagerError> {
        let server = self.server(id)?;
        if !server.available_on(self.platform) {
            return Err(ManagerError::NotAvailable(id.to_string()));
        }
        let plan = Plan::from_catalog(server, self.platform);
        self.install_plan(click, server, &plan, progress, env)
    }

    /// Installs the newer version the last check offered for `id`.
    pub fn install_update(
        &self,
        click: &UserClick,
        id: &str,
        progress: &(dyn Fn(Progress) + Sync),
        env: &[(String, String)],
    ) -> Result<InstalledView, ManagerError> {
        let server = self.server(id)?;
        let offer = lock(&self.offers).get(id).cloned().ok_or(ManagerError::NoOffer)?;
        self.install_plan(click, server, &offer.plan, progress, env)
    }

    /// Stops a running install of `id` (its partial files are removed).
    pub fn cancel(&self, click: &UserClick, id: &str) -> bool {
        let flag = lock(&self.jobs).get(id).cloned();
        if let Some(f) = &flag {
            tracing::info!(command = click.command(), server = id, "language servers: install cancelled");
            f.store(true, std::sync::atomic::Ordering::Relaxed);
        }
        flag.is_some()
    }

    /// Removes every installed version of `id`. Returns the bytes freed. The caller stops the
    /// servers running from it first.
    pub fn remove(&self, click: &UserClick, id: &str) -> Result<u64, ManagerError> {
        self.server(id)?;
        if lock(&self.jobs).contains_key(id) {
            return Err(ManagerError::Busy(id.to_string()));
        }
        tracing::info!(command = click.command(), server = id, "language servers: remove");
        let freed = self.store.remove(id).map_err(io)?;
        lock(&self.verified).retain(|k| !k.starts_with(&format!("{id}/")));
        if id == "node" {
            let mut state = lock(&self.state);
            if matches!(state.runtimes.get("node"), Some(RuntimeChoice::Managed)) {
                state.runtimes.remove("node");
                let snapshot = state.clone();
                drop(state);
                self.save(&snapshot)?;
            }
        }
        Ok(freed)
    }

    /// "Check for updates" (a click, or the opt-in schedule): asks the update sources of
    /// `ids` (all entries when `None`). Records the time of the check.
    pub fn check_updates(&self, grant: &CheckGrant<'_>, ids: Option<&[String]>) -> Vec<(String, UpdateStatus)> {
        let mut out = Vec::new();
        for server in &self.catalog.servers {
            if ids.is_some_and(|ids| !ids.contains(&server.id)) || server.updates.is_none() {
                continue;
            }
            if !server.available_on(self.platform) {
                continue;
            }
            let (status, offer) = updates::check(&self.fetcher, grant, server, self.platform);
            lock(&self.statuses).insert(server.id.clone(), status.clone());
            let mut offers = lock(&self.offers);
            match offer {
                Some(o) => offers.insert(server.id.clone(), o),
                None => offers.remove(&server.id),
            };
            out.push((server.id.clone(), status));
        }
        let mut state = lock(&self.state);
        state.updates.last_check = Some(store::now_ms());
        let snapshot = state.clone();
        drop(state);
        if let Err(e) = self.save(&snapshot) {
            tracing::warn!(error = %e, "language servers: cannot record the update check");
        }
        tracing::info!(grant = grant.label(), servers = out.len(), "language servers: checked for updates");
        out
    }

    /// The launch files of an install must still have their install-time hashes (checked
    /// once per app run).
    fn check_files(&self, dir: &Path, record: &InstallRecord, rel: &[PathBuf]) -> Result<(), ManagerError> {
        let key = format!("{}/{}", record.server, record.version);
        if lock(&self.verified).contains(&key) {
            return Ok(());
        }
        for r in rel {
            let entry = record.file(r).ok_or_else(|| ManagerError::Tampered(record.server.clone()))?;
            let actual =
                verify::sha256_file(&dir.join(r)).map_err(|_| ManagerError::Tampered(record.server.clone()))?;
            if actual != entry.sha256 {
                tracing::warn!(server = %record.server, "language servers: an installed file changed; refusing to start it");
                return Err(ManagerError::Tampered(record.server.clone()));
            }
        }
        lock(&self.verified).insert(key);
        Ok(())
    }

    /// Node.js for an npm-based server: the user's pick, else Monolith's download.
    fn node_program(&self, min: &str) -> Result<PathBuf, ManagerError> {
        let choice = lock(&self.state).runtimes.get("node").cloned();
        if let Some(RuntimeChoice::Installed { path, version }) = choice {
            if !version_at_least(&version, min) {
                return Err(ManagerError::RuntimeMissing(format!(
                    "this server needs Node.js {min} or later; the installed one is {version}"
                )));
            }
            if !Path::new(&path).is_file() {
                return Err(ManagerError::RuntimeMissing("the installed node.exe is gone".into()));
            }
            return Ok(PathBuf::from(path));
        }
        let (dir, record) = self
            .latest("node")
            .ok_or_else(|| ManagerError::RuntimeMissing(format!("this server needs Node.js {min} or later")))?;
        if !version_at_least(&record.version, min) {
            return Err(ManagerError::RuntimeMissing(format!("this server needs Node.js {min} or later")));
        }
        let exe =
            extract::find_installed(&record.files, "node.exe").ok_or_else(|| ManagerError::Tampered("node".into()))?;
        self.check_files(&dir, &record, std::slice::from_ref(&exe))?;
        Ok(dir.join(exe))
    }

    fn data_dir(&self, server: &str, root: &Path) -> PathBuf {
        let hash =
            verify::hex(&<sha2::Sha256 as sha2::Digest>::digest(root.to_string_lossy().to_lowercase().as_bytes()));
        self.store.data().join(server).join(&hash[..16])
    }

    #[allow(clippy::too_many_arguments)]
    fn launch_for(
        &self,
        server: &Server,
        language: &str,
        dir: Option<&Path>,
        record: Option<&InstallRecord>,
        found: Option<&Found>,
        root: &Path,
        env: &[(String, String)],
    ) -> Result<ServerLaunch, ManagerError> {
        let launch = server.launch_for(language).ok_or_else(|| ManagerError::NotAvailable(server.id.clone()))?;
        let source = if found.is_some() { LaunchSource::Installed } else { LaunchSource::Managed };
        let version = record.map(|r| r.version.clone());
        let (program, args) = match (launch, found) {
            (Launch::Native { args, .. }, Some(f)) => (f.path.clone(), args.clone()),
            (Launch::Node { args, .. }, Some(f)) if f.via == detect::Via::NpmGlobal => {
                let min = server.runtime.as_ref().map_or("0", |r| r.min.as_str());
                let node = self.node_program(min)?;
                let mut a = vec![f.path.to_string_lossy().into_owned()];
                a.extend(args.iter().cloned());
                (node, a)
            }
            // A launcher on PATH for a Node server (pip's basedpyright-langserver.exe).
            (Launch::Node { args, .. }, Some(f)) => (f.path.clone(), args.clone()),
            (Launch::Java { .. }, Some(_)) => {
                return Err(ManagerError::InvalidChoice("Java servers run only from Monolith's download".into()));
            }
            (Launch::Native { program, args }, None) => {
                let (dir, record) = dir.zip(record).ok_or_else(|| ManagerError::NotInstalled(server.id.clone()))?;
                let rel = extract::find_installed(&record.files, program)
                    .ok_or_else(|| ManagerError::Tampered(server.id.clone()))?;
                self.check_files(dir, record, std::slice::from_ref(&rel))?;
                (dir.join(rel), args.clone())
            }
            (Launch::Node { script, args }, None) => {
                let (dir, record) = dir.zip(record).ok_or_else(|| ManagerError::NotInstalled(server.id.clone()))?;
                let rel = extract::find_installed(&record.files, script)
                    .ok_or_else(|| ManagerError::Tampered(server.id.clone()))?;
                self.check_files(dir, record, std::slice::from_ref(&rel))?;
                let min = server.runtime.as_ref().map_or("0", |r| r.min.as_str());
                let node = self.node_program(min)?;
                let mut a = vec![dir.join(rel).to_string_lossy().into_owned()];
                a.extend(args.iter().cloned());
                (node, a)
            }
            (Launch::Java { args }, None) => {
                let (dir, record) = dir.zip(record).ok_or_else(|| ManagerError::NotInstalled(server.id.clone()))?;
                let java = detect::detect_runtime("java", env, &RealFiles)
                    .into_iter()
                    .next()
                    .ok_or_else(|| ManagerError::RuntimeMissing(format!("{} needs an installed Java", server.name)))?;
                let files: Vec<String> = record.files.iter().map(|f| f.path.clone()).collect();
                let data = self.data_dir(&server.id, root);
                let expanded = launch::expand_args(args, dir, &data, &files).map_err(ManagerError::InvalidChoice)?;
                (java, expanded)
            }
        };
        Ok(ServerLaunch {
            server: server.id.clone(),
            name: server.name.clone(),
            program,
            args,
            env_additions: Vec::new(),
            version,
            source,
        })
    }

    /// How `language`'s server starts for the folder `root` (W4-10's resolver). Managed
    /// installs are hash-checked before their first start in this app run: a changed file
    /// refuses with `tampered` (the UI offers Reinstall). Local only.
    pub fn resolve(&self, language: &str, root: &Path, env: &[(String, String)]) -> Result<ServerLaunch, ManagerError> {
        self.resolve_with(language, root, env, &RealFiles)
    }

    #[doc(hidden)]
    pub fn resolve_with(
        &self,
        language: &str,
        root: &Path,
        env: &[(String, String)],
        files: &dyn Files,
    ) -> Result<ServerLaunch, ManagerError> {
        if self.catalog.for_language(language).next().is_none() {
            return Err(ManagerError::UnknownLanguage(language.to_string()));
        }
        let choice = lock(&self.state).language(language).choice;
        match choice {
            Some(Choice::Custom { program, args }) => Ok(ServerLaunch {
                server: "custom".into(),
                name: format!("Custom {language} server"),
                program: PathBuf::from(program),
                args,
                env_additions: Vec::new(),
                version: None,
                source: LaunchSource::Custom,
            }),
            Some(Choice::Installed { server, path }) => {
                let s = self.server(&server)?;
                let found = detect::detect(s, env, files)
                    .into_iter()
                    .find(|f| f.path.as_os_str().eq_ignore_ascii_case(&path))
                    .ok_or_else(|| ManagerError::InvalidChoice(format!("{path} is no longer there")))?;
                self.launch_for(s, language, None, None, Some(&found), root, env)
            }
            Some(Choice::Managed { server }) => {
                let s = self.server(&server)?;
                let (dir, record) = self.latest(&s.id).ok_or_else(|| ManagerError::NotInstalled(s.id.clone()))?;
                self.launch_for(s, language, Some(&dir), Some(&record), None, root, env)
            }
            None => {
                // No choice yet: a managed install of one of the language's servers, in
                // catalog order.
                for s in self.catalog.for_language(language) {
                    if let Some((dir, record)) = self.latest(&s.id) {
                        return self.launch_for(s, language, Some(&dir), Some(&record), None, root, env);
                    }
                }
                Err(ManagerError::NotConfigured(language.to_string()))
            }
        }
    }
}

/// `a >= b` for dotted numeric versions (`v` prefixes and suffixes after `-` ignored).
pub fn version_at_least(a: &str, b: &str) -> bool {
    let parse = |v: &str| -> Vec<u64> {
        v.trim_start_matches('v')
            .split(['-', '+'])
            .next()
            .unwrap_or("")
            .split('.')
            .map(|p| p.parse().unwrap_or(0))
            .collect()
    };
    let (a, b) = (parse(a), parse(b));
    for i in 0..a.len().max(b.len()) {
        let (x, y) = (a.get(i).copied().unwrap_or(0), b.get(i).copied().unwrap_or(0));
        if x != y {
            return x > y;
        }
    }
    true
}

/// Runs `node.exe --version` (on the user's "Use installed Node.js" click) and returns the
/// version it prints. Five seconds at most; the environment is the server environment.
pub fn probe_node(path: &Path, env: &[(String, String)]) -> Result<String, ManagerError> {
    use std::io::Read;
    let cwd = path.parent().map(Path::to_path_buf).unwrap_or_default();
    let config = monolith_pty::process::PipeConfig::new(
        path.to_path_buf(),
        vec!["--version".into()],
        launch::server_env(env, &[]),
        cwd,
    );
    let child = monolith_pty::process::PipeChild::spawn(&config)
        .map_err(|e| ManagerError::RuntimeMissing(format!("node.exe did not start: {e}")))?;
    drop(child.take_stdin());
    let mut out = child.take_stdout().ok_or_else(|| ManagerError::RuntimeMissing("node.exe has no output".into()))?;
    drop(child.take_stderr());
    let reader = std::thread::spawn(move || {
        let mut s = Vec::new();
        let _ = (&mut out).take(256).read_to_end(&mut s);
        s
    });
    if child.wait(Some(std::time::Duration::from_secs(5))).is_none() {
        child.terminate();
        return Err(ManagerError::RuntimeMissing("node.exe did not answer --version".into()));
    }
    let text = reader.join().unwrap_or_default();
    let version = String::from_utf8_lossy(&text).trim().trim_start_matches('v').to_string();
    if catalog::valid_version(&version) && version.chars().next().is_some_and(|c| c.is_ascii_digit()) {
        Ok(version)
    } else {
        Err(ManagerError::RuntimeMissing("node.exe printed no version".into()))
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn versions_compare_numerically() {
        assert!(version_at_least("26.13.1", "22.22.2"));
        assert!(version_at_least("v22.22.2", "22.22.2"));
        assert!(!version_at_least("22.13.0", "22.22.2"));
        assert!(!version_at_least("20", "22.13.0"));
        assert!(version_at_least("21.0.2", "21"));
        assert!(version_at_least("1.2.3-beta", "1.2.3"));
    }
}
