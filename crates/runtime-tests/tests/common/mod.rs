//! The harness: a temporary DARDANUS_HOME, the real bridge, fake-claude as the CLI and an
//! event recorder.

#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use dardanus_adapter_claude::adapter::{AdapterConfig, AdapterError, BaseEnv, ClaudeAdapter, LaunchRequest};
use dardanus_adapter_claude::console::ConptyPreference;
use dardanus_adapter_claude::hub::{BridgeHub, bridge_config};
use dardanus_adapter_claude::policy::{NoRegistry, PolicyConfig};
use dardanus_adapter_claude::session::{ClaudeSession, SessionOptions};
use dardanus_adapter_claude::signin::SignInVerdict;
use dardanus_adapter_claude::structured::{ChatRequest, ChatSession};
use dardanus_core::{
    Event, EventKind, EventStream, OutputStream, Paths, Profile, Project, ProjectId, ProviderId, Session,
    SessionHandle, SessionId, SessionStatus, StartSession, Timestamp, TransportKind, VendorSessionRef,
};

pub mod chat;

pub const FAKE: &str = env!("CARGO_BIN_EXE_rt-fake-claude");
pub const RELAY: &str = env!("CARGO_BIN_EXE_rt-relay");
/// Generous: ConPTY start-up and hook round trips on a loaded machine.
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
    pub conpty: ConptyPreference,
    pub queue_while_working: bool,
    /// The identity salt is unavailable (identity operations must refuse).
    pub no_salt: bool,
    /// How long one `auth status` may run before the adapter stops waiting.
    pub auth_timeout: Option<Duration>,
    /// Chats: how long a card stays open before the call is denied.
    pub chat_decision_timeout: Option<Duration>,
    /// Chats: the idle ceiling (off unless set).
    pub chat_idle_exit: Option<Duration>,
    /// How long the CLI has to exit after its input closed (15 s unless set).
    pub stop_grace: Option<Duration>,
    /// Chats: register the plugin's Elicitation hook (the app's default unless set; W3-07).
    pub chat_elicitation_hook: Option<bool>,
}

impl Default for Options {
    fn default() -> Self {
        Options {
            knobs: Vec::new(),
            extra_env: Vec::new(),
            cap: 4,
            conpty: ConptyPreference::Inbox,
            queue_while_working: false,
            no_salt: false,
            auth_timeout: None,
            chat_decision_timeout: None,
            chat_idle_exit: None,
            stop_grace: None,
            chat_elicitation_hook: None,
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
        let tmp = tempfile::tempdir().unwrap();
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
        let root = system_root();
        let mut env: Vec<(String, String)> = vec![
            ("SystemRoot".into(), root.clone()),
            ("windir".into(), root.clone()),
            ("Path".into(), format!(r"{root}\System32;{root}")),
            ("USERPROFILE".into(), home.display().to_string()),
            ("LOCALAPPDATA".into(), lad.display().to_string()),
            ("TEMP".into(), temp.display().to_string()),
            ("TMP".into(), temp.display().to_string()),
            ("FAKE_CLAUDE_LOG".into(), log.display().to_string()),
            ("FAKE_CLAUDE_STEP_MS".into(), "0".into()),
            ("FAKE_CLAUDE_NOTIFY_DELAY_MS".into(), "60000".into()),
        ];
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
        let mut config = AdapterConfig::new(paths.clone(), "0.1.0-test", PathBuf::from(RELAY), "test-salt".into());
        config.conpty = options.conpty.clone();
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
            queue_while_working: options.queue_while_working,
            chat_idle_exit: options.chat_idle_exit,
            ..SessionOptions::default()
        };
        if let Some(t) = options.chat_decision_timeout {
            config.session.chat_decision_timeout = t;
        }
        if let Some(hook) = options.chat_elicitation_hook {
            config.session.chat_elicitation_hook = hook;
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

    pub fn session(&self, profile: &Profile) -> Session {
        Session {
            id: dardanus_adapter_claude::adapter::new_session_id().unwrap(),
            provider_id: ProviderId::new("claude"),
            profile_id: profile.id.clone(),
            project_id: self.project.id.clone(),
            worktree_id: None,
            transport: TransportKind::Pty,
            vendor_sessions: vec![VendorSessionRef {
                vendor_session_id: dardanus_adapter_claude::adapter::new_vendor_session_id(),
                transcript_path: None,
                started_at: Timestamp(1),
            }],
            title: String::new(),
            status: SessionStatus::Starting,
            parent_session_id: None,
            created_at: Timestamp(1),
            archived: false,
            // The identity the chat starts under (T10): the profile's pin now.
            started_identity: profile.identity_pin.as_ref().map(dardanus_adapter_claude::identity::pin_fingerprint),
            fork: None,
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
            cols: 100,
            rows: 30,
        }
    }

    pub async fn launch(&self, profile: &Profile) -> Result<(ClaudeSession, Recorder), AdapterError> {
        let session = self.session(profile);
        self.launch_with(&self.adapter, profile, session, None).await
    }

    pub async fn launch_with(
        &self,
        adapter: &Arc<ClaudeAdapter>,
        profile: &Profile,
        session: Session,
        resume: Option<String>,
    ) -> Result<(ClaudeSession, Recorder), AdapterError> {
        let req = LaunchRequest { start: self.start_request(profile, session), resume, fork: None };
        let s = adapter.launch(req).await?;
        let rec = Recorder::new(&s);
        Ok((s, rec))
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

/// Records a session's events and terminal output.
pub struct Recorder {
    events: EventStream,
    pub seen: Vec<Event>,
    pub output: Arc<Mutex<Vec<u8>>>,
    ended: bool,
}

impl Recorder {
    pub fn new(s: &ClaudeSession) -> Recorder {
        Recorder::of(s)
    }

    /// For any session handle (PTY sessions and chats).
    pub fn of(s: &dyn SessionHandle) -> Recorder {
        let output = Arc::new(Mutex::new(Vec::new()));
        if let Some(mut stream) = s.take_output() {
            let sink = Arc::clone(&output);
            tokio::spawn(async move {
                let stream: &mut OutputStream = &mut stream;
                while let Some(chunk) = next(stream).await {
                    sink.lock().unwrap().extend_from_slice(&chunk);
                }
            });
        }
        Recorder { events: s.events(), seen: Vec::new(), output, ended: false }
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

    pub async fn wait_output(&self, needle: &str) -> bool {
        let deadline = Instant::now() + TIMEOUT;
        while Instant::now() < deadline {
            if String::from_utf8_lossy(&self.output.lock().unwrap()).contains(needle) {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        false
    }
}

/// Waits until the main SessionStart arrived and the gate opened.
pub async fn ready(rec: &mut Recorder) {
    rec.wait("SessionStart", |e| e.kind == EventKind::VendorSessionStarted && e.payload["main"] == true).await;
    rec.wait("Idle", |e| e.kind == EventKind::StatusChanged && e.payload["status"]["state"] == "idle").await;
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
    write!(
        s,
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n{auth}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .unwrap();
    let mut out = String::new();
    let _ = s.read_to_string(&mut out);
    out.split(' ').nth(1).and_then(|c| c.parse().ok()).unwrap_or(0)
}

pub fn session_id(s: &ClaudeSession) -> SessionId {
    s.session_id().clone()
}

// ---------------------------------------------------------------------------------------
// Chats (the structured transport)
// ---------------------------------------------------------------------------------------

impl Harness {
    /// A stored chat session of `profile` (stream-json transport, a Dardanus-assigned id).
    pub fn chat_session(&self, profile: &Profile) -> Session {
        let mut s = self.session(profile);
        s.transport = TransportKind::StreamJson;
        s
    }

    /// The fingerprint the user would trust for the project folder now.
    pub fn trusted(&self) -> String {
        let cwd = dardanus_adapter_claude::adapter::normalize_cwd(&self.project.path).unwrap();
        dardanus_adapter_claude::trust::inspect(&cwd).fingerprint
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
