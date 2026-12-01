//! The harness: a temporary MONOLITH_HOME, the real bridge, fake-claude as the CLI and an
//! event recorder.

#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use monolith_adapter_claude::adapter::{AdapterConfig, BaseEnv, ClaudeAdapter};
use monolith_adapter_claude::console::ConptyPreference;
use monolith_adapter_claude::hub::{BridgeHub, bridge_config};
use monolith_adapter_claude::policy::{NoRegistry, PolicyConfig};
use monolith_adapter_claude::session::SessionOptions;
use monolith_adapter_claude::signin::SignInVerdict;
use monolith_adapter_claude::structured::{ChatRequest, ChatSession};
use monolith_core::{
    Event, EventKind, EventStream, Paths, Profile, ProfileId, Project, ProjectId, ProviderId, Session, SessionHandle,
    SessionStatus, StartSession, Timestamp, VendorSessionRef,
};

pub mod chat;

pub const FAKE: &str = env!("CARGO_BIN_EXE_rt-fake-claude");
/// Generous: process start-up and hook round trips on a loaded machine.
pub const TIMEOUT: Duration = Duration::from_secs(30);

pub fn system_root() -> String {
    std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into())
}

pub struct Harness {
    pub tmp: tempfile::TempDir,
    pub paths: Paths,
    pub home: PathBuf,
    pub log: PathBuf,
    pub project: Project,
    pub hub: Arc<BridgeHub>,
    pub adapter: Arc<ClaudeAdapter>,
}

pub struct Options {
    pub knobs: Vec<(String, String)>,
    pub extra_env: Vec<(String, String)>,
    pub cap: usize,
    /// The identity salt is unavailable (identity operations must refuse).
    pub no_salt: bool,
    /// How long one `auth status` may run before the adapter stops waiting.
    pub auth_timeout: Option<Duration>,
    /// Chats: the idle ceiling (off unless set).
    pub chat_idle_exit: Option<Duration>,
    /// How long the CLI has to exit after its input closed (15 s unless set).
    pub stop_grace: Option<Duration>,
    /// Chats: how long a write to stdin is waited for (the app's default unless set).
    pub chat_input_wait: Option<Duration>,
    /// Chats: how long a control request waits for its response (the app's default unless set).
    pub chat_control_timeout: Option<Duration>,
    /// Chats: register the plugin's Elicitation hook (the app's default unless set).
    pub elicitation_hook: Option<bool>,
    /// The temporary folder as the system names it rather than by its real path: on macOS behind
    /// the `/var` link to `/private/var`, while the CLI runs in the real path of its folder.
    pub temp_as_named: bool,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            knobs: Vec::new(),
            extra_env: Vec::new(),
            cap: 4,
            no_salt: false,
            auth_timeout: None,
            chat_idle_exit: None,
            stop_grace: None,
            chat_input_wait: None,
            chat_control_timeout: None,
            elicitation_hook: None,
            temp_as_named: false,
        }
    }
}

impl Options {
    pub fn knob(mut self, name: &str, value: &str) -> Options {
        self.knobs.retain(|(k, _)| k != name);
        self.knobs.push((name.to_string(), value.to_string()));
        self
    }
}

impl Harness {
    pub async fn new(options: Options) -> Harness {
        let tmp = if options.temp_as_named || cfg!(windows) {
            tempfile::tempdir().unwrap()
        } else {
            // By its real path, the one fake-claude reports its working folder in and the desktop
            // gives a project (macOS keeps temporary folders behind the `/var` link).
            tempfile::tempdir_in(std::fs::canonicalize(std::env::temp_dir()).unwrap()).unwrap()
        };
        let root = tmp.path().join("dh");
        let home = tmp.path().join("home");
        let temp = tmp.path().join("temp");
        let lad = tmp.path().join("lad");
        let project_dir = tmp.path().join("project");
        let managed = tmp.path().join("managed");
        for d in [&root, &home, &temp, &lad, &project_dir, &managed] {
            std::fs::create_dir_all(d).unwrap();
        }
        let paths = Paths { root };
        for d in paths.protected_dirs() {
            std::fs::create_dir_all(d).unwrap();
        }
        let log = tmp.path().join("fake.log");
        let hub = BridgeHub::start(bridge_config()).await.unwrap();
        let adapter = Arc::new(Self::adapter(&paths, &home, &temp, &lad, &log, &hub, &options));
        let project = Project { id: ProjectId::new("p1"), name: "project".into(), path: project_dir, repo: None };
        Harness { tmp, paths, home, log, project, hub, adapter }
    }

    pub fn base_env(home: &Path, temp: &Path, lad: &Path, log: &Path, options: &Options) -> Vec<(String, String)> {
        let mut env: Vec<(String, String)> = if cfg!(windows) {
            let root = system_root();
            vec![
                ("SystemRoot".into(), root.clone()),
                ("windir".into(), root.clone()),
                ("Path".into(), format!(r"{root}\System32;{root}")),
                ("USERPROFILE".into(), home.display().to_string()),
                ("LOCALAPPDATA".into(), lad.display().to_string()),
                ("TEMP".into(), temp.display().to_string()),
                ("TMP".into(), temp.display().to_string()),
            ]
        } else {
            vec![
                ("PATH".into(), "/usr/bin:/bin".into()),
                ("HOME".into(), home.display().to_string()),
                ("TMPDIR".into(), temp.display().to_string()),
                ("LANG".into(), "en_US.UTF-8".into()),
            ]
        };
        env.push(("FAKE_CLAUDE_LOG".into(), log.display().to_string()));
        for (k, v) in &options.knobs {
            env.retain(|(n, _)| n != k);
            env.push((k.clone(), v.clone()));
        }
        env.extend(options.extra_env.iter().cloned());
        env
    }

    fn adapter(
        paths: &Paths,
        home: &Path,
        temp: &Path,
        lad: &Path,
        log: &Path,
        hub: &Arc<BridgeHub>,
        options: &Options,
    ) -> ClaudeAdapter {
        let mut config = AdapterConfig::new(paths.clone(), "0.1.0-test", "test-salt".into());
        config.conpty = ConptyPreference::Inbox;
        config.base_env = BaseEnv::Fixed(Self::base_env(home, temp, lad, log, options));
        config.exe_override = Some(PathBuf::from(FAKE));
        config.min_exe_bytes = 0;
        config.profile_cap = options.cap;
        // The machine's managed folder is a temporary one (never C:\Program Files) and
        // there is no registry policy (structured_policy.rs).
        config.policy = PolicyConfig::new(paths.root.parent().map(|p| p.join("managed")), Arc::new(NoRegistry));
        if let Some(t) = options.auth_timeout {
            config.auth_timeout = t;
        }
        if options.no_salt {
            config.identity_salt = Err("the test store has no salt".into());
        }
        config.session = SessionOptions {
            stop_grace: options.stop_grace.unwrap_or(Duration::from_secs(15)),
            chat_idle_exit: options.chat_idle_exit,
            ..SessionOptions::default()
        };
        if let Some(t) = options.chat_input_wait {
            config.session.chat_input_wait = t;
        }
        if let Some(t) = options.chat_control_timeout {
            config.session.chat_control_timeout = t;
        }
        if let Some(hook) = options.elicitation_hook {
            config.elicitation_hook = hook;
        }
        ClaudeAdapter::new(config, Ok(Arc::clone(hub)))
    }

    /// The managed-settings folder the adapter reads (empty unless a test writes to it).
    pub fn managed_dir(&self) -> PathBuf {
        self.tmp.path().join("managed")
    }

    /// Another adapter over the same folders and bridge with other knobs (e.g. signed in).
    pub fn with_options(&self, options: Options) -> Arc<ClaudeAdapter> {
        let temp = self.tmp.path().join("temp");
        let lad = self.tmp.path().join("lad");
        Arc::new(Self::adapter(&self.paths, &self.home, &temp, &lad, &self.log, &self.hub, &options))
    }

    /// A new profile, signed in through "Check sign-in" (the fake reports claude.ai).
    pub async fn signed_in_profile(&self) -> Profile {
        let mut profile = self.adapter.new_profile("Test", "#4f9fd5", Timestamp(1)).unwrap();
        let check = self.adapter.check_sign_in(&profile).await.unwrap();
        assert_eq!(check.verdict, SignInVerdict::SignedIn, "{check:?}");
        profile.identity_pin = check.pin;
        profile
    }

    /// The login of the user's own terminal as an account: it runs with `CLAUDE_CONFIG_DIR` unset.
    pub async fn default_profile(&self) -> Profile {
        let id = ProfileId::new(ProfileId::DEFAULT);
        std::fs::create_dir_all(self.paths.profile_tmp_dir(&id)).unwrap();
        let mut profile = Profile {
            id,
            provider_id: ProviderId::new("claude"),
            label: "Terminal".into(),
            color: "#888888".into(),
            home_dir: None,
            identity_pin: None,
            created_at: Timestamp(2),
        };
        let check = self.adapter.check_sign_in(&profile).await.unwrap();
        assert_eq!(check.verdict, SignInVerdict::SignedIn, "{check:?}");
        profile.identity_pin = check.pin;
        profile
    }

    pub fn session(&self, profile: &Profile) -> Session {
        Session {
            id: monolith_adapter_claude::adapter::new_session_id().unwrap(),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id.clone(),
            project_id: self.project.id.clone(),
            worktree_id: None,
            vendor_sessions: vec![VendorSessionRef {
                vendor_session_id: monolith_adapter_claude::adapter::new_vendor_session_id(),
                transcript_path: None,
                started_at: Timestamp(1),
                profile_id: None,
            }],
            title: String::new(),
            status: SessionStatus::Starting,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            // The identity the chat starts under: the profile's pin now.
            started_identity: profile.identity_pin.as_ref().map(monolith_adapter_claude::identity::pin_fingerprint),
            fork: None,
            moves: Vec::new(),
        }
    }

    pub fn start_request(&self, profile: &Profile, session: Session) -> StartSession {
        StartSession {
            session,
            profile: profile.clone(),
            project: self.project.clone(),
            worktree: None,
            permission_mode: None,
            model: None,
            effort: None,
        }
    }

    /// The fake's debug log lines (JSON).
    pub fn log_lines(&self) -> Vec<serde_json::Value> {
        std::fs::read_to_string(&self.log)
            .unwrap_or_default()
            .lines()
            .filter_map(|l| serde_json::from_str(l).ok())
            .collect()
    }

    pub fn log_events(&self, event: &str) -> Vec<serde_json::Value> {
        self.log_lines().into_iter().filter(|l| l["event"] == event).collect()
    }

    /// Waits until the fake logged `event` at least `n` times.
    pub async fn wait_log(&self, event: &str, n: usize) -> bool {
        let deadline = Instant::now() + TIMEOUT;
        while Instant::now() < deadline {
            if self.log_events(event).len() >= n {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        false
    }
}

async fn next<T>(s: &mut std::pin::Pin<Box<dyn futures_core::Stream<Item = T> + Send>>) -> Option<T> {
    std::future::poll_fn(|cx| s.as_mut().poll_next(cx)).await
}

impl std::fmt::Debug for Recorder {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Recorder").field("seen", &self.seen.len()).finish()
    }
}

/// Records a session's events.
pub struct Recorder {
    events: EventStream,
    pub seen: Vec<Event>,
    ended: bool,
}

impl Recorder {
    pub fn of(s: &dyn SessionHandle) -> Recorder {
        Recorder { events: s.events(), seen: Vec::new(), ended: false }
    }

    /// Waits for the first event (from where the search starts) matching `pred`.
    pub async fn wait(&mut self, what: &str, pred: impl Fn(&Event) -> bool) -> Event {
        if let Some(e) = self.seen.iter().find(|e| pred(e)) {
            return e.clone();
        }
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            assert!(!left.is_zero() && !self.ended, "timed out waiting for {what}; seen: {:#?}", self.kinds());
            match tokio::time::timeout(left, next(&mut self.events)).await {
                Ok(Some(e)) => {
                    let hit = pred(&e);
                    self.seen.push(e.clone());
                    if hit {
                        return e;
                    }
                }
                Ok(None) => {
                    self.ended = true;
                }
                Err(_) => {}
            }
        }
    }

    pub async fn wait_kind(&mut self, kind: EventKind) -> Event {
        let what = format!("{kind:?}");
        self.wait(&what, move |e| e.kind == kind).await
    }

    /// Drains what is queued now (no waiting).
    pub async fn drain(&mut self) {
        while let Ok(Some(e)) = tokio::time::timeout(Duration::from_millis(200), next(&mut self.events)).await {
            self.seen.push(e);
        }
    }

    pub fn kinds(&self) -> Vec<String> {
        self.seen.iter().map(|e| format!("{:?} {}", e.kind, e.payload)).collect()
    }

    pub fn count(&self, kind: &EventKind) -> usize {
        self.seen.iter().filter(|e| &e.kind == kind).count()
    }
}

pub fn is_other(e: &Event, name: &str) -> bool {
    e.kind == EventKind::Other(name.to_string())
}

/// Every file under `dir`.
pub fn walk(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(read) = std::fs::read_dir(dir) {
        for e in read.flatten() {
            let p = e.path();
            if p.is_dir() {
                out.extend(walk(&p));
            } else {
                out.push(p);
            }
        }
    }
    out
}

/// True when `text` holds a 64-character lowercase hex run (the bridge token shape).
pub fn has_token_shape(text: &str) -> bool {
    let mut run = 0;
    for c in text.chars() {
        if c.is_ascii_digit() || ('a'..='f').contains(&c) {
            run += 1;
            if run >= 64 {
                return true;
            }
        } else {
            run = 0;
        }
    }
    false
}

/// A raw HTTP POST to the bridge; returns the status code.
pub fn post(port: u16, path: &str, token: Option<&str>, body: &str) -> u16 {
    use std::io::{Read, Write};
    let mut s = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
    let auth = token.map(|t| format!("Authorization: Bearer {t}\r\n")).unwrap_or_default();
    // One write: the bridge closes a refused request with its body unread, so a piece sent
    // after that would reset the connection and lose the answer.
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n{auth}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    s.write_all(request.as_bytes()).unwrap();
    let mut out = String::new();
    let _ = s.read_to_string(&mut out);
    out.split(' ').nth(1).and_then(|c| c.parse().ok()).unwrap_or(0)
}

// ---------------------------------------------------------------------------------------
// Chats
// ---------------------------------------------------------------------------------------

impl Harness {
    /// A stored chat session of `profile` (a Monolith-assigned conversation id).
    pub fn chat_session(&self, profile: &Profile) -> Session {
        self.session(profile)
    }

    /// The fingerprint the user would trust for the project folder now.
    pub fn trusted(&self) -> String {
        let cwd = monolith_adapter_claude::adapter::normalize_cwd(&self.project.path).unwrap();
        monolith_adapter_claude::trust::inspect(&cwd).fingerprint
    }

    /// Opens a trusted chat (no process yet) with `mode` as its permission mode.
    pub fn open_chat(
        &self,
        adapter: &Arc<ClaudeAdapter>,
        profile: &Profile,
        mode: Option<&str>,
        trusted: Option<String>,
    ) -> (ChatSession, Recorder) {
        let mut start = self.start_request(profile, self.chat_session(profile));
        start.permission_mode = mode.map(str::to_string);
        let chat = adapter
            .open_chat(ChatRequest {
                start,
                trusted_fingerprint: trusted,
                resume: false,
                ultracode: false,
                add_dirs: vec![],
                bypass_opt_in: false,
                extensions: Default::default(),
                probe: false,
            })
            .unwrap();
        let rec = Recorder::of(&chat);
        (chat, rec)
    }

    /// A trusted chat with its process started and ready.
    pub async fn started_chat(&self, profile: &Profile) -> (ChatSession, Recorder) {
        let (chat, mut rec) = self.open_chat(&self.adapter, profile, None, Some(self.trusted()));
        chat.launch().await.unwrap();
        chat_idle(&mut rec).await;
        (chat, rec)
    }

    /// The fake's `start` log lines of structured runs (`-p` first), in order.
    pub fn chat_starts(&self) -> Vec<serde_json::Value> {
        self.log_events("start").into_iter().filter(|l| l["argv"][0] == "-p").collect()
    }

    /// Waits until the newest structured process read what its launch writes by itself
    /// ([`chat::LAUNCH_REQUESTS`]). The reads after `initialize` go out as the chat turns idle,
    /// so stdin lines counted at `idle` may not hold them yet.
    pub async fn wait_launch_requests(&self) {
        let pid = self.chat_starts().last().expect("a structured process")["pid"].clone();
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let mut read: Vec<String> = self
                .log_events("stdin")
                .into_iter()
                .filter(|l| l["pid"] == pid && l["type"] == "control_request")
                .filter_map(|l| l["subtype"].as_str().map(str::to_string))
                .filter(|s| chat::LAUNCH_REQUESTS.contains(&s.as_str()))
                .collect();
            read.sort();
            read.dedup();
            if read == chat::LAUNCH_REQUESTS {
                return;
            }
            assert!(Instant::now() < deadline, "the launch's requests, so far: {read:?}");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
}

/// Waits until a chat reports `idle`.
pub async fn chat_idle(rec: &mut Recorder) {
    rec.wait("idle", |e| e.kind == EventKind::StatusChanged && e.payload["state"] == "idle").await;
}

impl Recorder {
    /// How many events were seen so far (a starting point for [`Recorder::wait_from`]).
    pub fn mark(&self) -> usize {
        self.seen.len()
    }

    /// Waits for the first event at or after index `from` matching `pred`.
    pub async fn wait_from(&mut self, from: usize, what: &str, pred: impl Fn(&Event) -> bool) -> Event {
        if let Some(e) = self.seen.iter().skip(from).find(|e| pred(e)) {
            return e.clone();
        }
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            assert!(!left.is_zero() && !self.ended, "timed out waiting for {what}; seen: {:#?}", self.kinds());
            match tokio::time::timeout(left, next(&mut self.events)).await {
                Ok(Some(e)) => {
                    let hit = pred(&e);
                    self.seen.push(e.clone());
                    if hit {
                        return e;
                    }
                }
                Ok(None) => self.ended = true,
                Err(_) => {}
            }
        }
    }

    /// Like [`Recorder::wait_from`] for a kind.
    pub async fn next_kind(&mut self, from: usize, kind: EventKind) -> Event {
        let what = format!("{kind:?}");
        self.wait_from(from, &what, move |e| e.kind == kind).await
    }
}
