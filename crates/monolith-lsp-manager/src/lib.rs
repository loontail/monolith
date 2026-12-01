//! The language-server manager.
//!
//! The user decided on 2026-11-24 that Monolith downloads and hosts language servers itself.
//! The rules, and where each one lives:
//!
//! - **One server per language** of a pinned [`catalog`]; its row in Settings installs it and
//!   switches it on and off.
//! - **A new server only by the user's choice**: installing, switching, cancelling and removing
//!   take a [`grant::UserClick`]. A new version of a server comes with Monolith's own catalog, and
//!   the servers already installed follow it by themselves ([`Manager::update_installed`], which
//!   the desktop runs at its start unless the user turned it off) or by the user's Update.
//! - **Official sources only:** the catalog (and its lockfiles) name every URL; the fetcher
//!   ([`net`]) allows only the entry's hosts, https only, redirects checked hop by hop, never an
//!   Anthropic or OpenAI host. Go's server is built by the user's own Go from the module proxy,
//!   checked against the checksum database ([`install::go_env`]).
//! - **Every download is verified** before anything is extracted ([`verify`]): the catalog's
//!   SHA-256 or the npm integrity, plus the publisher's own digest or signature where one exists.
//!   Extraction refuses unsafe entries and links ([`extract`]); the folder appears only by one
//!   rename ([`store`]); the executable's hash is checked again before its first start in each
//!   app run ([`Manager::resolve`]).
//! - **A server found on this PC** ([`detect`]) runs only once the user switched it on, at exactly
//!   the path that was found then ([`state`]).
//! - **Hosting** ([`host`], [`launch`]): a pipe child in its own kill-on-close job, the user's
//!   default environment without Claude or Monolith variables, Content-Length framing with
//!   caps. The desktop starts it only in a folder the user trusted.
//! - **Licences** ([`licence`]): every entry carries one; those outside the `deny.toml` allow list are flagged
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
pub mod pe;
pub mod state;
pub mod store;
pub mod verify;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, TryLockError};
use std::time::Duration;

use serde::Serialize;

use crate::catalog::{Catalog, Launch, Platform, RuntimeNeed, Server, program_file};
use crate::detect::{Files, Found, RealFiles, Via};
use crate::grant::{AUTO_UPDATE, Asker, UserClick};
use crate::install::{GoJob, InstallError, Phase, Plan, Progress};
use crate::launch::{LaunchSource, ServerLaunch};
use crate::state::{State, Switch};
use crate::store::{InstallRecord, Store};

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Errors the UI tells apart by [`ManagerError::code`].
#[derive(Debug, thiserror::Error)]
pub enum ManagerError {
    #[error("no server in the catalog serves {0}")]
    UnknownLanguage(String),
    #[error("{0} has no download for this platform")]
    NotAvailable(String),
    #[error("{0} is being installed already")]
    Busy(String),
    #[error("{0} is not installed")]
    NotInstalled(String),
    #[error("{0} is switched off")]
    Off(String),
    #[error("{0}'s files changed after they were installed; install it again")]
    Tampered(String),
    #[error("{0}")]
    RuntimeMissing(String),
    #[error("{0}")]
    Launch(String),
    #[error(transparent)]
    Install(#[from] InstallError),
    #[error("cannot use the store: {0}")]
    Io(String),
}

impl ManagerError {
    pub fn code(&self) -> &'static str {
        match self {
            ManagerError::UnknownLanguage(_) => "unknownLanguage",
            ManagerError::NotAvailable(_) => "notAvailable",
            ManagerError::Busy(_) => "busy",
            ManagerError::NotInstalled(_) => "notInstalled",
            ManagerError::Off(_) => "switchedOff",
            ManagerError::Tampered(_) => "tampered",
            ManagerError::RuntimeMissing(_) => "runtimeMissing",
            ManagerError::Launch(_) => "launch",
            ManagerError::Install(e) => e.code(),
            ManagerError::Io(_) => "io",
        }
    }
}

fn io(e: std::io::Error) -> ManagerError {
    ManagerError::Io(e.to_string())
}

/// Where a language's server is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum LanguageState {
    NotInstalled,
    /// On this PC, not by Monolith.
    Found,
    /// By Monolith.
    Installed,
}

/// A program a server cannot do without, and where its vendor says how to install it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Need {
    /// `go`, `java` or `node`.
    pub program: String,
    pub min: String,
    pub page: String,
}

/// What an install would bring, shown before it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    pub version: String,
    /// SPDX.
    pub licence: String,
    /// Licences of it that Monolith itself does not ship under.
    pub off_list: Vec<String>,
    /// Where it comes from (`the npm registry (basedpyright)`).
    pub source: String,
    /// Bytes to download, Node.js included; 0: not known.
    pub size: u64,
    /// The version of Node.js that comes with it.
    pub node: Option<String>,
    /// The command that builds it on this computer.
    pub command: Option<String>,
}

/// One language: its server, where it is and whether it runs.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LanguageView {
    pub id: String,
    /// The catalog's id of its server; languages may share one.
    pub server: String,
    pub name: String,
    pub state: LanguageState,
    pub installing: bool,
    /// Its server runs for files of it.
    pub on: bool,
    /// The installed version.
    pub version: Option<String>,
    /// The catalog's version, where another one is installed.
    pub available: Option<String>,
    pub found: Option<Found>,
    pub size_on_disk: u64,
    pub needs: Option<Need>,
    pub offer: Offer,
}

/// The languages of Settings, Editor and terminal. Reading it makes no request.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub languages: Vec<LanguageView>,
}

/// Where the vendor of a runtime says how to install it.
fn runtime_page(id: &str) -> &'static str {
    match id {
        "go" => "https://go.dev/doc/install",
        "java" => "https://adoptium.net/temurin/releases/",
        _ => "https://nodejs.org/en/download",
    }
}

fn runtime_name(id: &str) -> &str {
    match id {
        "go" => "Go",
        "java" => "Java",
        "node" => "Node.js",
        other => other,
    }
}

/// What a server needs to run where it is. A Go of any version runs gopls: the one it is built with
/// has its own lower bound.
fn to_run(server: &Server) -> Option<RuntimeNeed> {
    let mut need = server.runtime.clone()?;
    if need.id == "go" {
        need.min = "0".into();
    }
    Some(need)
}

fn missing(server: &Server, need: &RuntimeNeed) -> ManagerError {
    ManagerError::RuntimeMissing(format!("{} needs {} {} or later", server.name, runtime_name(&need.id), need.min))
}

type Jobs = Mutex<HashMap<String, Arc<AtomicBool>>>;

/// What an install is for.
#[derive(Clone, Copy)]
enum Why<'a> {
    /// The user's Install, Update or repair.
    Click(&'a UserClick),
    /// The update of a server Monolith installed, by itself.
    Update,
}

/// An install that runs; over when dropped.
struct Job<'a> {
    jobs: &'a Jobs,
    id: &'a str,
    cancel: Arc<AtomicBool>,
}

impl Drop for Job<'_> {
    fn drop(&mut self) {
        lock(self.jobs).remove(self.id);
    }
}

/// The manager: the catalog, the store, the switches and the fetcher.
pub struct Manager {
    catalog: Catalog,
    store: Store,
    fetcher: Fetcher,
    platform: Platform,
    state: Mutex<State>,
    /// `<id>/<version>` whose launch files were hash-checked in this app run.
    verified: Mutex<HashSet<String>>,
    /// Installs in flight and their cancel flags, by server.
    jobs: Jobs,
    /// Held while Node.js is installed: two servers that need it wait for one.
    node_install: Mutex<()>,
    /// What detection reads (the file system; tests see only their own folder).
    files: Arc<dyn Files + Send + Sync>,
}

pub use net::Fetcher;

impl Manager {
    /// Opens the store at `root` (`<MONOLITH_HOME>\lsp`). Local only: loads state.json and
    /// sweeps what a previous run left behind. No request is made.
    pub fn new(root: PathBuf, catalog: Catalog, fetcher: Fetcher) -> Manager {
        let store = Store::new(root);
        store.sweep();
        for server in &catalog.servers {
            store.prune(&server.id);
        }
        let state = State::load(&store.state_file());
        Manager {
            catalog,
            store,
            fetcher,
            platform: Platform::current(),
            state: Mutex::new(state),
            verified: Mutex::new(HashSet::new()),
            jobs: Mutex::new(HashMap::new()),
            node_install: Mutex::new(()),
            files: Arc::new(RealFiles),
        }
    }

    /// Tests: pretend to run on `platform`.
    #[doc(hidden)]
    pub fn with_platform(mut self, platform: Platform) -> Manager {
        self.platform = platform;
        self
    }

    /// Tests: detection reads `files` (the folders an installer uses are the machine's otherwise).
    #[doc(hidden)]
    pub fn with_files(mut self, files: Arc<dyn Files + Send + Sync>) -> Manager {
        self.files = files;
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

    fn server_of(&self, language: &str) -> Result<&Server, ManagerError> {
        self.catalog.for_language(language).ok_or_else(|| ManagerError::UnknownLanguage(language.to_string()))
    }

    fn latest(&self, id: &str) -> Option<(PathBuf, InstallRecord)> {
        self.store.installs(id).into_iter().next()
    }

    fn change(&self, with: impl FnOnce(&mut State)) -> Result<(), ManagerError> {
        let mut state = lock(&self.state);
        let mut next = state.clone();
        with(&mut next);
        next.save(&self.store.state_file()).map_err(io)?;
        *state = next;
        Ok(())
    }

    // ---- What is there ----

    /// Monolith's own Node.js, when it is new enough.
    fn managed_node(&self, min: &str) -> Option<(PathBuf, InstallRecord)> {
        self.latest("node").filter(|(_, record)| version_at_least(&record.version, min))
    }

    /// The runtime of `server` is there (a Node.js of either kind).
    fn runtime_ready(&self, need: &RuntimeNeed, env: &[(String, String)], files: &dyn Files) -> bool {
        detect::runtime(need, env, files).is_some() || (need.id == "node" && self.managed_node(&need.min).is_some())
    }

    /// The server on this PC that could run, if any: a script of npm only with a Node.js.
    fn found(&self, server: &Server, ready: bool, env: &[(String, String)], files: &dyn Files) -> Vec<Found> {
        let usable = |f: &Found| f.via != Via::NpmGlobal || ready;
        detect::detect(server, env, files).into_iter().filter(usable).collect()
    }

    fn views(&self, server: &Server, state: &State, env: &[(String, String)], files: &dyn Files) -> Vec<LanguageView> {
        let installed = self.latest(&server.id);
        let ready = server.runtime.as_ref().is_none_or(|need| self.runtime_ready(need, env, files));
        let found = if installed.is_some() { Vec::new() } else { self.found(server, ready, env, files) };
        if installed.is_none() && found.is_empty() && !server.available_on(self.platform) {
            return Vec::new();
        }
        let node = server.runtime.as_ref().filter(|need| need.id == "node" && !ready).and(self.catalog.get("node"));
        let current = installed.as_ref().is_some_and(|(_, r)| r.version == server.version);
        let own = if current { 0 } else { server.download_size(self.platform) };
        let off_list = if licence::allowed(&server.licence).unwrap_or(false) {
            let beyond = |l: &&String| !licence::allowed(l).unwrap_or(false);
            server.dependency_licences.iter().filter(beyond).cloned().collect()
        } else {
            vec![server.licence.clone()]
        };
        let offer = Offer {
            version: server.version.clone(),
            licence: server.licence.clone(),
            off_list,
            source: server.source.label.clone(),
            size: own + node.map_or(0, |n| n.download_size(self.platform)),
            node: node.map(|n| n.version.clone()),
            command: server.go.as_ref().map(|g| format!("go install {}", go_target(server, g))),
        };
        // Monolith brings a Node.js with an install; the other runtimes are the user's. An installed
        // server whose Node.js went says so.
        let there = installed.is_some() || !found.is_empty();
        let need = if there { to_run(server) } else { server.runtime.clone().filter(|need| need.id != "node") };
        let needs = need.filter(|need| !self.runtime_ready(need, env, files)).map(|need| Need {
            page: runtime_page(&need.id).into(),
            program: need.id,
            min: need.min,
        });
        let installing = lock(&self.jobs).contains_key(&server.id);
        server
            .languages
            .iter()
            .map(|id| {
                let switch = state.switch(id);
                let pinned = found.iter().find(|f| switch.found.as_ref() == Some(&f.path));
                let (state, on) = match (&installed, found.is_empty()) {
                    (Some(_), _) => (LanguageState::Installed, switch.on != Some(false)),
                    (None, false) => (LanguageState::Found, switch.on == Some(true) && pinned.is_some()),
                    (None, true) => (LanguageState::NotInstalled, false),
                };
                LanguageView {
                    id: id.clone(),
                    server: server.id.clone(),
                    name: server.name.clone(),
                    state,
                    installing,
                    on,
                    version: installed.as_ref().map(|(_, r)| r.version.clone()),
                    available: (installed.is_some() && !current && server.available_on(self.platform))
                        .then(|| server.version.clone()),
                    found: pinned.or(found.first()).cloned(),
                    size_on_disk: installed.as_ref().map_or(0, |(_, r)| r.total_size()),
                    needs: needs.clone(),
                    offer: offer.clone(),
                }
            })
            .collect()
    }

    /// The languages of Settings. `env` is the user's default environment block (for detection).
    /// Local only.
    pub fn overview(&self, env: &[(String, String)]) -> Overview {
        self.overview_with(env, &*self.files)
    }

    #[doc(hidden)]
    pub fn overview_with(&self, env: &[(String, String)], files: &dyn Files) -> Overview {
        let state = lock(&self.state).clone();
        let mut languages: Vec<LanguageView> =
            self.catalog.servers.iter().flat_map(|s| self.views(s, &state, env, files)).collect();
        languages.sort_by(|a, b| a.id.cmp(&b.id));
        Overview { languages }
    }

    // ---- What the user switches, installs and removes ----

    /// Switches `language` on or off (a click). For a server found on this PC this click is the
    /// consent to run it: it holds for the path found now.
    pub fn set_on(
        &self,
        click: &UserClick,
        language: &str,
        on: bool,
        env: &[(String, String)],
    ) -> Result<(), ManagerError> {
        self.set_on_with(click, language, on, env, &*self.files)
    }

    #[doc(hidden)]
    pub fn set_on_with(
        &self,
        click: &UserClick,
        language: &str,
        on: bool,
        env: &[(String, String)],
        files: &dyn Files,
    ) -> Result<(), ManagerError> {
        let server = self.server_of(language)?;
        let found = if on && self.latest(&server.id).is_none() {
            let ready = server.runtime.as_ref().is_none_or(|need| self.runtime_ready(need, env, files));
            let found = self.found(server, ready, env, files).into_iter().next();
            Some(found.ok_or_else(|| ManagerError::NotInstalled(server.name.clone()))?.path)
        } else {
            None
        };
        tracing::info!(command = click.command(), language, on, "language servers: switched");
        self.change(|s| {
            s.switches.insert(language.to_string(), Switch { on: Some(on), found });
        })
    }

    fn begin<'a>(&'a self, id: &'a str) -> Result<Job<'a>, ManagerError> {
        let mut jobs = lock(&self.jobs);
        if jobs.contains_key(id) {
            return Err(ManagerError::Busy(id.to_string()));
        }
        let cancel = Arc::new(AtomicBool::new(false));
        jobs.insert(id.to_string(), Arc::clone(&cancel));
        Ok(Job { jobs: &self.jobs, id, cancel })
    }

    /// The catalog's version of `server` is installed as it was.
    fn intact(&self, server: &Server) -> bool {
        self.latest(&server.id).is_some_and(|(dir, record)| {
            record.version == server.version
                && launch_files(server, &record).is_ok_and(|rel| self.check_files(&dir, &record, &rel).is_ok())
        })
    }

    fn run_install(
        &self,
        by: &dyn Asker,
        server: &Server,
        go: Option<GoJob>,
        cancel: &AtomicBool,
        progress: &(dyn Fn(Progress) + Sync),
    ) -> Result<(), ManagerError> {
        let plan = Plan::from_catalog(server, self.platform)?;
        let ctx = install::Context {
            store: &self.store,
            fetcher: &self.fetcher,
            hosts: &server.source.hosts,
            cancel,
            progress,
            caps: extract::Caps::default(),
        };
        tracing::info!(by = by.label(), server = %server.id, version = %plan.version, "language servers: install");
        let (_, record) = install::run(by, &ctx, server, self.platform.as_str(), &plan, go)?;
        lock(&self.verified).insert(format!("{}/{}", record.server, record.version));
        self.store.prune(&server.id);
        Ok(())
    }

    /// Installs (or updates, or repairs) the server of `language` with what it needs. A first install
    /// switches the language on (the click on Install is the consent to run it); an update or a
    /// repair leaves its switch as the user set it.
    pub fn install(
        &self,
        click: &UserClick,
        language: &str,
        progress: &(dyn Fn(Progress) + Sync),
        env: &[(String, String)],
    ) -> Result<(), ManagerError> {
        self.install_with(click, language, progress, env, &*self.files)
    }

    #[doc(hidden)]
    pub fn install_with(
        &self,
        click: &UserClick,
        language: &str,
        progress: &(dyn Fn(Progress) + Sync),
        env: &[(String, String)],
        files: &dyn Files,
    ) -> Result<(), ManagerError> {
        self.install_as(Why::Click(click), language, progress, env, files)
    }

    fn install_as(
        &self,
        why: Why<'_>,
        language: &str,
        progress: &(dyn Fn(Progress) + Sync),
        env: &[(String, String)],
        files: &dyn Files,
    ) -> Result<(), ManagerError> {
        let server = self.server_of(language)?;
        if !server.available_on(self.platform) {
            return Err(ManagerError::NotAvailable(server.name.clone()));
        }
        let job = self.begin(&server.id)?;
        // An update or a repair keeps what the user said of the language.
        let first = self.latest(&server.id).is_none();
        // Only the user's click puts a server on this computer that is not there.
        if first && matches!(why, Why::Update) {
            return Err(ManagerError::NotInstalled(server.name.clone()));
        }
        let by: &dyn Asker = match why {
            Why::Click(click) => click,
            Why::Update => &AUTO_UPDATE,
        };
        let need = server.runtime.as_ref();
        let bring = need.filter(|n| n.id == "node" && !self.runtime_ready(n, env, files));
        if let Some(need) = need.filter(|n| n.id != "node" && !self.runtime_ready(n, env, files)) {
            return Err(missing(server, need));
        }
        let go = match (&server.go, need) {
            (Some(g), Some(need)) => Some(GoJob {
                go: detect::runtime(need, env, files).ok_or_else(|| missing(server, need))?,
                target: go_target(server, g),
                program: match &server.launch {
                    Some(Launch::Native { program, .. }) => program_file(program),
                    _ => return Err(ManagerError::Launch(format!("{} has no program", server.id))),
                },
                env: launch::server_env(env, &[]),
            }),
            _ => None,
        };
        let node = match bring {
            Some(need) => Some(self.catalog.get("node").ok_or_else(|| missing(server, need))?),
            None => None,
        };
        let own = if self.intact(server) { 0 } else { server.download_size(self.platform) };
        let before = node.map_or(0, |n| n.download_size(self.platform));
        // One figure over both downloads; "done" is said once, after the last.
        let part = |offset: u64| {
            move |p: Progress| {
                if p.phase != Phase::Done {
                    progress(Progress {
                        phase: p.phase,
                        received: offset + p.received,
                        total: (before + own).max(p.total),
                    });
                }
            }
        };
        if let (Some(node), Some(need)) = (node, bring) {
            let _one = self.one_node(&job.cancel)?;
            if self.managed_node(&need.min).is_none() {
                self.run_install(by, node, None, &job.cancel, &part(0))?;
            }
        }
        if job.cancel.load(Ordering::Relaxed) {
            return Err(InstallError::Cancelled.into());
        }
        if !self.intact(server) {
            self.run_install(by, server, go, &job.cancel, &part(before))?;
        }
        if first {
            self.change(|s| {
                s.switches.insert(language.to_string(), Switch { on: Some(true), found: None });
            })?;
        }
        progress(Progress { phase: Phase::Done, received: before + own, total: before + own });
        Ok(())
    }

    /// Waits for the turn to install Node.js, unless the user cancels meanwhile.
    fn one_node(&self, cancel: &AtomicBool) -> Result<MutexGuard<'_, ()>, ManagerError> {
        loop {
            match self.node_install.try_lock() {
                Ok(guard) => return Ok(guard),
                Err(TryLockError::Poisoned(e)) => return Ok(e.into_inner()),
                Err(TryLockError::WouldBlock) if cancel.load(Ordering::Relaxed) => {
                    return Err(InstallError::Cancelled.into());
                }
                Err(TryLockError::WouldBlock) => std::thread::sleep(Duration::from_millis(100)),
            }
        }
    }

    /// Brings every server Monolith installed to the catalog's version, where one of its languages
    /// is on: the downloads and checks of Update, without a click. Never a first install, never a
    /// server found on this PC, never a repair, and the switches stay as they are. Returns each
    /// server it tried, by the language it went through, and how that went.
    pub fn update_installed(&self, env: &[(String, String)]) -> Vec<(String, Result<(), ManagerError>)> {
        self.update_installed_with(env, &*self.files)
    }

    #[doc(hidden)]
    pub fn update_installed_with(
        &self,
        env: &[(String, String)],
        files: &dyn Files,
    ) -> Vec<(String, Result<(), ManagerError>)> {
        self.updates_due()
            .into_iter()
            .map(|language| {
                let done = self.install_as(Why::Update, &language, &|_| {}, env, files);
                match &done {
                    Ok(()) => tracing::info!(%language, "language servers: updated to the catalog's version"),
                    Err(e) => {
                        tracing::warn!(%language, code = e.code(), "language servers: the update did not finish");
                    }
                }
                (language, done)
            })
            .collect()
    }

    /// What [`Manager::update_installed`] would update, one language per server: those Monolith
    /// installed at another version than the catalog's, with a language that is on. Local only.
    pub fn updates_due(&self) -> Vec<String> {
        let state = lock(&self.state).clone();
        self.catalog
            .servers
            .iter()
            .filter(|s| s.available_on(self.platform))
            .filter(|s| self.latest(&s.id).is_some_and(|(_, record)| record.version != s.version))
            .filter_map(|s| s.languages.iter().find(|l| state.switch(l).on != Some(false)).cloned())
            .collect()
    }

    /// Stops a running install of `language`'s server (its partial files are removed).
    pub fn cancel(&self, click: &UserClick, language: &str) -> Result<bool, ManagerError> {
        let server = self.server_of(language)?;
        let flag = lock(&self.jobs).get(&server.id).cloned();
        if let Some(f) = &flag {
            tracing::info!(command = click.command(), server = %server.id, "language servers: install cancelled");
            f.store(true, Ordering::Relaxed);
        }
        Ok(flag.is_some())
    }

    /// Removes the server of `language`, with the switches of its languages, and Monolith's Node.js
    /// when nothing needs it any more. The caller stops the servers running from it first.
    pub fn remove(&self, click: &UserClick, language: &str) -> Result<(), ManagerError> {
        let server = self.server_of(language)?;
        if lock(&self.jobs).contains_key(&server.id) {
            return Err(ManagerError::Busy(server.name.clone()));
        }
        tracing::info!(command = click.command(), server = %server.id, "language servers: remove");
        self.store.remove(&server.id).map_err(io)?;
        lock(&self.verified).retain(|k| !k.starts_with(&format!("{}/", server.id)));
        self.change(|s| s.switches.retain(|id, _| !server.languages.contains(id)))?;
        if !self.node_is_used() {
            let gone = self.store.remove("node");
            lock(&self.verified).retain(|k| !k.starts_with("node/"));
            if let Err(e) = gone {
                tracing::warn!(error = %e, "language servers: Node.js stays for now");
            }
        }
        Ok(())
    }

    /// A server runs, or is about to run, with Monolith's Node.js.
    fn node_is_used(&self) -> bool {
        let state = lock(&self.state).clone();
        let jobs: Vec<String> = lock(&self.jobs).keys().cloned().collect();
        self.catalog.servers.iter().filter(|s| s.runtime.as_ref().is_some_and(|r| r.id == "node")).any(|s| {
            jobs.contains(&s.id)
                || self.latest(&s.id).is_some()
                || s.languages.iter().any(|l| state.switch(l).found.is_some())
        })
    }

    // ---- How one starts ----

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

    /// Node.js for a server of npm: the one on this PC when it is new enough, else Monolith's.
    fn node_program(
        &self,
        server: &Server,
        env: &[(String, String)],
        files: &dyn Files,
    ) -> Result<PathBuf, ManagerError> {
        let need = need_of(server)?;
        if let Some(node) = detect::runtime(need, env, files) {
            return Ok(node);
        }
        let (dir, record) = self.managed_node(&need.min).ok_or_else(|| missing(server, need))?;
        let exe = extract::find_installed(&record.files, NODE_PROGRAM)
            .ok_or_else(|| ManagerError::Tampered("node".into()))?;
        self.check_files(&dir, &record, std::slice::from_ref(&exe))?;
        Ok(dir.join(exe))
    }

    fn data_dir(&self, server: &str, root: &Path) -> PathBuf {
        let hash =
            verify::hex(&<sha2::Sha256 as sha2::Digest>::digest(root.to_string_lossy().to_lowercase().as_bytes()));
        self.store.data().join(server).join(&hash[..16])
    }

    fn launch_installed(
        &self,
        server: &Server,
        language: &str,
        (dir, record): (&Path, &InstallRecord),
        root: &Path,
        env: &[(String, String)],
        files: &dyn Files,
    ) -> Result<(PathBuf, Vec<String>), ManagerError> {
        let launch = server.launch_for(language).ok_or_else(|| ManagerError::NotAvailable(server.id.clone()))?;
        self.check_files(dir, record, &launch_files(server, record)?)?;
        let file = |named: &str| {
            extract::find_installed(&record.files, named)
                // With the system's own separators.
                .map(|rel| dir.join(rel.components().collect::<PathBuf>()))
                .ok_or_else(|| ManagerError::Tampered(server.id.clone()))
        };
        match launch {
            Launch::Native { program, args } => Ok((file(&program_file(program))?, args.clone())),
            Launch::Node { script, args } => {
                let mut all = vec![file(script)?.to_string_lossy().into_owned()];
                all.extend(args.iter().cloned());
                Ok((self.node_program(server, env, files)?, all))
            }
            Launch::Java { args, configs } => {
                let need = need_of(server)?;
                let java = detect::runtime(need, env, files).ok_or_else(|| missing(server, need))?;
                let names: Vec<String> = record.files.iter().map(|f| f.path.clone()).collect();
                let data = self.data_dir(&server.id, root);
                let config = configs.get(&self.platform).map(String::as_str);
                let expanded = launch::expand_args(args, dir, &data, config, &names).map_err(ManagerError::Launch)?;
                Ok((java, expanded))
            }
        }
    }

    fn launch_found(
        &self,
        server: &Server,
        language: &str,
        found: &Found,
        env: &[(String, String)],
        files: &dyn Files,
    ) -> Result<(PathBuf, Vec<String>), ManagerError> {
        let launch = server.launch_for(language).ok_or_else(|| ManagerError::NotAvailable(server.id.clone()))?;
        match launch {
            Launch::Node { args, .. } if found.via == Via::NpmGlobal => {
                let mut all = vec![found.path.to_string_lossy().into_owned()];
                all.extend(args.iter().cloned());
                Ok((self.node_program(server, env, files)?, all))
            }
            // A launcher on PATH for a Node server (pip's basedpyright-langserver.exe) too.
            Launch::Native { args, .. } | Launch::Node { args, .. } => Ok((found.path.clone(), args.clone())),
            Launch::Java { .. } => Err(ManagerError::NotInstalled(server.name.clone())),
        }
    }

    /// How `language`'s server starts for the folder `root`: the one Monolith installed, else the
    /// one on this PC the user switched on. Installed files are hash-checked before their first
    /// start in this app run: a changed file refuses with `tampered`. Local only.
    pub fn resolve(&self, language: &str, root: &Path, env: &[(String, String)]) -> Result<ServerLaunch, ManagerError> {
        self.resolve_with(language, root, env, &*self.files)
    }

    #[doc(hidden)]
    pub fn resolve_with(
        &self,
        language: &str,
        root: &Path,
        env: &[(String, String)],
        files: &dyn Files,
    ) -> Result<ServerLaunch, ManagerError> {
        let server = self.server_of(language)?;
        let switch = lock(&self.state).switch(language);
        let off = || ManagerError::Off(server.name.clone());
        let installed = self.latest(&server.id);
        let (program, args, source) = match &installed {
            Some(_) if switch.on == Some(false) => return Err(off()),
            Some((dir, record)) => {
                let (program, args) = self.launch_installed(server, language, (dir, record), root, env, files)?;
                (program, args, LaunchSource::Managed)
            }
            None => {
                let found = detect::detect(server, env, files);
                if found.is_empty() {
                    return Err(ManagerError::NotInstalled(server.name.clone()));
                }
                let pinned = found.iter().find(|f| switch.found.as_ref() == Some(&f.path));
                let found = pinned.filter(|_| switch.on == Some(true)).ok_or_else(off)?;
                let (program, args) = self.launch_found(server, language, found, env, files)?;
                (program, args, LaunchSource::Found)
            }
        };
        Ok(ServerLaunch {
            server: server.id.clone(),
            name: server.name.clone(),
            program,
            args,
            env_additions: self.env_additions(server, env, files),
            version: installed.map(|(_, r)| r.version),
            source,
        })
    }

    /// What a server of Go needs beside its program: its `go` on `PATH`.
    fn env_additions(&self, server: &Server, env: &[(String, String)], files: &dyn Files) -> Vec<(String, String)> {
        let need = to_run(server).filter(|n| n.id == "go");
        let go = need.and_then(|n| detect::runtime(&n, env, files));
        let Some(dir) = go.as_deref().and_then(Path::parent) else { return Vec::new() };
        if detect::path_dirs(env).iter().any(|d| d.as_os_str().eq_ignore_ascii_case(dir.as_os_str())) {
            return Vec::new();
        }
        let path = launch::env_value(env, "PATH").unwrap_or_default();
        vec![("PATH".into(), format!("{}{}{path}", dir.display(), detect::PATH_SEPARATOR))]
    }
}

/// Node.js's program in its install: beside the top folder on Windows, in `bin` elsewhere.
const NODE_PROGRAM: &str = if cfg!(windows) { "node.exe" } else { "bin/node" };

/// The runtime the catalog gives every server that is not a program of its own.
fn need_of(server: &Server) -> Result<&RuntimeNeed, ManagerError> {
    server.runtime.as_ref().ok_or_else(|| ManagerError::Launch(format!("{} names no runtime", server.id)))
}

fn go_target(server: &Server, go: &catalog::GoInstall) -> String {
    format!("{}@v{}", go.module, server.version)
}

/// The installed files a server's launches start, relative to its folder.
fn launch_files(server: &Server, record: &InstallRecord) -> Result<Vec<PathBuf>, ManagerError> {
    server
        .launch
        .iter()
        .chain(server.launches.values())
        .filter_map(|launch| match launch {
            Launch::Native { program, .. } => Some(program_file(program)),
            Launch::Node { script, .. } => Some(script.clone()),
            Launch::Java { .. } => None,
        })
        .map(|named| {
            extract::find_installed(&record.files, &named).ok_or_else(|| ManagerError::Tampered(server.id.clone()))
        })
        .collect()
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
        assert!(version_at_least("1.27rc1", "1.0"), "a part that is no number counts as 0");
    }
}
