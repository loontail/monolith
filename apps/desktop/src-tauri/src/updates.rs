//! The app's own updates.
//!
//! **Which builds ask.** A release build whose updater key is set ([`enabled`]): the minisign
//! public key in `plugins.updater` of tauri.conf.json. A debug build never asks, nor one with the
//! key's placeholder. The feed is that config's endpoint, the `latest.json` of the newest release:
//! the version, and each platform's package with its signature.
//!
//! **When.** On its own [`FIRST_CHECK`] after the start, then whenever [`EVERY`] has passed since
//! the feed was last asked (a wall clock, so a night asleep counts), while `updates.automatic` is
//! on (the default; Settings › About). "Check for updates" there asks on the user's click whatever
//! the switch says ([`app_update_check`]). A check only learns the version: the UI is told
//! ([`UpdateChanged`]) and nothing is downloaded.
//!
//! **Restart to update** ([`app_update_install`], the user's click on the notice) downloads the
//! package from the feed's own host, checks its signature with the key built into the app and that
//! it was signed for the version the feed announced, then
//! - on macOS swaps the app bundle in place (a folder the user may not write gets the system's
//!   administrator question; a disk image or a translocated copy is refused before anything is
//!   downloaded, saying what to do);
//! - on Windows keeps the installer in memory.
//!
//! Then it quits as every quit does (quit.rs, with the update's version): busy chats and unsaved
//! files get the same question, and Cancel leaves the update ready for the notice's next click.
//! Once the app has ended (lib.rs, after the run loop) [`finish`] starts the new version: on
//! Windows the NSIS installer in passive mode, which replaces the files in their folder and starts
//! the app again; on macOS the swapped bundle, through LaunchServices.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime};

use monolith_adapter_claude::structured::UserAction;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tauri_specta::Event as _;

use crate::runtime::{CommandError, CommandErrorKind};
use crate::settings::SettingKey;

/// The first automatic check after the start: the app has settled by then.
const FIRST_CHECK: Duration = Duration::from_secs(20);
/// How often the app looks whether an automatic check is due.
const TICK: Duration = Duration::from_secs(10 * 60);
/// The time between automatic checks. Releases come from merges into the release branch, a few a
/// week at most: four requests a day per running app are nothing to the release host, and a
/// release reaches an app that runs all day within a working day.
pub const EVERY: Duration = Duration::from_secs(6 * 60 * 60);
/// The feed's answer, all of it.
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
/// The package: a connection, then each read of it (a slow line may take minutes in all).
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const READ_TIMEOUT: Duration = Duration::from_secs(60);
/// The download's progress reaches the UI at most this often.
const PROGRESS_EVERY: Duration = Duration::from_millis(250);

/// Where the app's update is. The UI words a failure by `code`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum UpdateState {
    /// No newer version is known.
    None,
    /// A newer version is there; nothing of it was downloaded.
    Available { version: String },
    /// The user's click: its package comes. `total`: its size, when the server says it.
    Downloading { version: String, received: u64, total: Option<u64> },
    /// Downloaded and checked (on macOS also in place): a restart starts it.
    Ready { version: String },
    /// The quit was confirmed: the app ends and starts the new version.
    Restarting { version: String },
    /// The download or the install failed; nothing changed. Codes: `offline`, `badFeed`,
    /// `badSignature`, `readOnly` and `translocated` (macOS: where the app runs from),
    /// `notAllowed` (the system's administrator question was declined), `previousKept` (the old
    /// app could not be put back: `message` says where it is), `failed`.
    Failed { version: String, code: String, message: String },
}

/// Emitted (event name `update-changed`) whenever [`UpdateState`] changes, the download's progress
/// at most every [`PROGRESS_EVERY`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct UpdateChanged {
    pub state: UpdateState,
}

/// What a confirmed restart starts once the app has ended.
pub struct Restart {
    version: String,
    /// Windows: the plugin's update and its checked installer.
    update: Update,
    package: Vec<u8>,
    /// macOS: the bundle that was swapped in place.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    bundle: Option<PathBuf>,
}

/// The update of this run (app state). Creating it asks nothing.
#[derive(Default)]
pub struct Updates {
    state: Mutex<Option<UpdateState>>,
    /// What the last check found: the plugin's update, its package's address and signature.
    found: Mutex<Option<Update>>,
    /// Downloaded and checked, waiting for the restart.
    ready: Mutex<Option<Restart>>,
    /// One check or download at a time.
    work: tokio::sync::Mutex<()>,
    /// When the feed was last asked, on its own or by a click.
    asked: Mutex<Option<SystemTime>>,
    /// The quit for the update was confirmed: [`finish`] starts the new version.
    restart: AtomicBool,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Updates {
    pub fn state(&self) -> UpdateState {
        lock(&self.state).clone().unwrap_or(UpdateState::None)
    }

    /// Keeps `state` and tells the UI.
    fn set(&self, app: &AppHandle, state: UpdateState) {
        *lock(&self.state) = Some(state.clone());
        if let Err(e) = (UpdateChanged { state }).emit(app) {
            tracing::warn!(error = %e, "cannot tell the UI about the update");
        }
    }

    /// An automatic check is due at `now`: never asked, [`EVERY`] has passed, or the clock went
    /// back.
    fn due(&self, now: SystemTime) -> bool {
        lock(&self.asked).is_none_or(|asked| now.duration_since(asked).is_ok_and(|d| d >= EVERY) || asked > now)
    }

    /// The restart was confirmed (quit.rs): what [`finish`] starts, once the app has ended.
    pub fn take_restart(&self) -> Option<Restart> {
        if !self.restart.load(Ordering::Acquire) {
            return None;
        }
        lock(&self.ready).take()
    }
}

/// The updater's public key in the config, when it is one: base64 of the two lines `tauri signer
/// generate` writes to its `.key.pub`, an untrusted comment and an Ed25519 key (`Ed`, its id, 32
/// bytes). The placeholder that stands there until the key is made is none.
pub fn is_key(text: &str) -> bool {
    use base64::Engine as _;
    let b64 = base64::engine::general_purpose::STANDARD;
    let Ok(decoded) = b64.decode(text.trim()) else { return false };
    let Ok(decoded) = String::from_utf8(decoded) else { return false };
    let mut lines = decoded.lines();
    let (Some(comment), Some(key)) = (lines.next(), lines.next()) else { return false };
    let key = b64.decode(key.trim()).unwrap_or_default();
    comment.starts_with("untrusted comment:") && key.len() == 42 && key.starts_with(b"Ed")
}

/// The updater's own config: its key and its feed.
fn updater_config(config: &tauri::Config) -> Option<&serde_json::Value> {
    config.plugins.0.get("updater")
}

/// The feed's address.
fn feed(config: &tauri::Config) -> Option<tauri::Url> {
    let first = updater_config(config)?.get("endpoints")?.get(0)?.as_str()?;
    tauri::Url::parse(first).ok().filter(|url| url.scheme() == "https")
}

/// This build asks for updates: a release build with the updater's key and a feed over https.
pub fn enabled(config: &tauri::Config) -> bool {
    let key = updater_config(config).and_then(|c| c.get("pubkey")).and_then(|k| k.as_str());
    !cfg!(debug_assertions) && key.is_some_and(is_key) && feed(config).is_some()
}

/// A package is fetched only from the feed's own host, over https.
fn from_feed_host(feed: &tauri::Url, package: &tauri::Url) -> bool {
    package.scheme() == "https" && package.host_str().is_some() && package.host_str() == feed.host_str()
}

fn failed(code: &str, message: impl Into<String>) -> CommandError {
    CommandError::new(CommandErrorKind::Unavailable, Some(code), message)
}

/// The code the UI words a failure of the updater by.
fn code_of(e: &tauri_plugin_updater::Error) -> &'static str {
    use tauri_plugin_updater::Error as E;
    match e {
        E::Reqwest(_) | E::Network(_) => "offline",
        E::Minisign(_)
        | E::Base64(_)
        | E::SignatureUtf8(_)
        | E::SignedVersionMismatch { .. }
        | E::MissingSignedVersion => "badSignature",
        E::Serialization(_)
        | E::ReleaseNotFound
        | E::TargetNotFound(_)
        | E::TargetsNotFound(_)
        | E::Semver(_)
        | E::UrlParse(_)
        | E::InvalidUpdaterFormat => "badFeed",
        E::AuthenticationFailed => "notAllowed",
        E::Io(io) if io.kind() == std::io::ErrorKind::PermissionDenied => "notAllowed",
        E::PreviousAppNotRestored(_) => "previousKept",
        _ => "failed",
    }
}

fn updater_failure(e: &tauri_plugin_updater::Error) -> CommandError {
    failed(code_of(e), e.to_string())
}

/// Asks the feed once. A newer version becomes `available`; none, `none`. Nothing changes while a
/// download runs or an update waits for its restart, nor when the feed does not answer.
async fn check(app: &AppHandle, updates: &Updates) -> Result<UpdateState, CommandError> {
    let Ok(_work) = updates.work.try_lock() else { return Ok(updates.state()) };
    if matches!(
        updates.state(),
        UpdateState::Downloading { .. } | UpdateState::Ready { .. } | UpdateState::Restarting { .. }
    ) {
        return Ok(updates.state());
    }
    let updater = app
        .updater_builder()
        .timeout(CHECK_TIMEOUT)
        .configure_client(|client| client.connect_timeout(CONNECT_TIMEOUT).read_timeout(READ_TIMEOUT))
        // The installer starts after the app has ended (finish): nothing is left to clean up.
        .on_before_exit(|| {})
        .build()
        .map_err(|e| updater_failure(&e))?;
    *lock(&updates.asked) = Some(SystemTime::now());
    let found = updater.check().await.map_err(|e| {
        tracing::info!(code = code_of(&e), "the update feed did not answer");
        updater_failure(&e)
    })?;
    let state = match found {
        Some(update) => {
            tracing::info!(version = %update.version, "a newer version is available");
            let state = UpdateState::Available { version: update.version.clone() };
            *lock(&updates.found) = Some(update);
            state
        }
        None => {
            *lock(&updates.found) = None;
            UpdateState::None
        }
    };
    updates.set(app, state.clone());
    Ok(state)
}

/// The automatic check, when it is due and the user did not turn it off.
async fn check_when_due(app: &AppHandle) {
    let (Some(updates), Some(state), Some(rt)) = (
        app.try_state::<Arc<Updates>>(),
        app.try_state::<crate::ipc::AppState>(),
        app.try_state::<Arc<crate::runtime::Runtime>>(),
    ) else {
        return;
    };
    if rt.is_ending() || !crate::settings::flag(&state.store, SettingKey::UpdatesAutomatic) {
        return;
    }
    if updates.due(SystemTime::now()) {
        // A failure is in the log only: an automatic check that found nothing says nothing.
        let _ = check(app, &updates).await;
    }
}

/// Starts the automatic checks, in a build that asks ([`enabled`]).
pub fn start(app: &AppHandle) {
    if !enabled(app.config()) {
        tracing::debug!("this build does not check for updates");
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK).await;
        loop {
            check_when_due(&app).await;
            tokio::time::sleep(TICK).await;
        }
    });
}

/// The app bundle the running executable is in (`<name>.app/Contents/MacOS/<exe>`).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn bundle_of(exe: &Path) -> Option<PathBuf> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let bundle = contents.parent()?;
    let named = |dir: &Path, name: &str| dir.file_name().is_some_and(|n| n == name);
    (named(macos, "MacOS") && named(contents, "Contents")).then(|| bundle.to_path_buf())
}

/// Why the bundle at `bundle` cannot be replaced where it is, asked before anything is
/// downloaded: `translocated` (macOS runs a quarantined download from a read-only copy until it is
/// moved with Finder), `readOnly` (its volume cannot be written, as a disk image's). A folder the
/// user may not write is no reason: the system asks for an administrator then.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn place_problem(bundle: &Path) -> Option<&'static str> {
    if bundle.components().any(|c| c.as_os_str() == "AppTranslocation") {
        return Some("translocated");
    }
    let probe = bundle.parent()?.join(format!(".monolith-update-{}", std::process::id()));
    match std::fs::OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(file) => {
            drop(file);
            let _ = std::fs::remove_file(&probe);
            None
        }
        Err(e) if e.kind() == std::io::ErrorKind::ReadOnlyFilesystem => Some("readOnly"),
        Err(_) => None,
    }
}

/// The package of `update`, checked against its signature. Only on the user's click.
async fn download(
    app: &AppHandle,
    updates: &Updates,
    update: &Update,
    _by: &UserAction,
) -> Result<Vec<u8>, CommandError> {
    let version = update.version.clone();
    let mut received = 0u64;
    let mut told = Instant::now();
    let progress = |chunk: usize, total: Option<u64>| {
        received += chunk as u64;
        if told.elapsed() >= PROGRESS_EVERY {
            told = Instant::now();
            updates.set(app, UpdateState::Downloading { version: version.clone(), received, total });
        }
    };
    // The app's own update: its package only on the user's click.
    update.download(progress, || {}).await.map_err(|e| updater_failure(&e))
}

/// Downloads, checks and (on macOS) puts the update in place: what the restart starts.
async fn prepare(app: &AppHandle, updates: &Updates, update: Update, by: &UserAction) -> Result<Restart, CommandError> {
    let feed = feed(app.config()).ok_or_else(|| failed("badFeed", "this build has no feed"))?;
    if !from_feed_host(&feed, &update.download_url) {
        return Err(failed("badFeed", "the feed names a package on another host"));
    }
    #[cfg(target_os = "macos")]
    let bundle = {
        let exe = tauri::utils::platform::current_exe().map_err(|e| failed("failed", e.to_string()))?;
        let bundle = bundle_of(&exe).ok_or_else(|| failed("failed", "Monolith does not run from an app bundle"))?;
        if let Some(code) = place_problem(&bundle) {
            return Err(failed(code, "the app cannot be replaced where it runs from"));
        }
        Some(bundle)
    };
    #[cfg(not(target_os = "macos"))]
    let bundle = None;
    let version = update.version.clone();
    updates.set(app, UpdateState::Downloading { version: version.clone(), received: 0, total: None });
    let package = download(app, updates, &update, by).await?;
    tracing::info!(version = %version, bytes = package.len(), "the update was downloaded and its signature checked");
    if cfg!(target_os = "macos") {
        // The bundle is swapped in place now (the old one goes with its temporary folder); the
        // restart only starts it. The system's administrator question waits on this thread.
        let installed = update.clone();
        tauri::async_runtime::spawn_blocking(move || installed.install(package))
            .await
            .map_err(CommandError::join)?
            .map_err(|e| updater_failure(&e))?;
        tracing::info!(version = %version, "the update is in place");
        return Ok(Restart { version, update, package: Vec::new(), bundle });
    }
    if cfg!(windows) {
        return Ok(Restart { version, update, package, bundle });
    }
    Err(failed("failed", "updates are not ported to this platform yet"))
}

/// "Restart to update": the package of the update the last check found, downloaded and checked,
/// then the quit that starts it. An update that is ready already goes straight to the quit.
async fn install(app: &AppHandle, updates: &Updates, by: &UserAction) -> Result<(), CommandError> {
    let state = updates.state();
    let version = match state {
        UpdateState::Ready { version } => {
            crate::quit::request_update(app, version);
            return Ok(());
        }
        UpdateState::Downloading { .. } | UpdateState::Restarting { .. } => return Ok(()),
        UpdateState::None => return Err(CommandError::refused("nothingToInstall", "no newer version is known")),
        UpdateState::Available { version } | UpdateState::Failed { version, .. } => version,
    };
    let Ok(_work) = updates.work.try_lock() else { return Ok(()) };
    let Some(update) = lock(&updates.found).clone() else {
        return Err(CommandError::refused("nothingToInstall", "no newer version is known"));
    };
    match prepare(app, updates, update, by).await {
        Ok(restart) => {
            *lock(&updates.ready) = Some(restart);
            updates.set(app, UpdateState::Ready { version: version.clone() });
            crate::quit::request_update(app, version);
            Ok(())
        }
        Err(e) => {
            tracing::warn!(code = e.code.as_deref().unwrap_or(""), "the update was not installed");
            let code = e.code.clone().unwrap_or_else(|| "failed".into());
            updates.set(app, UpdateState::Failed { version, code, message: e.message.clone() });
            Err(e)
        }
    }
}

/// The user confirmed the quit of `version`'s restart (quit.rs): once the app has ended,
/// [`finish`] starts it.
pub fn confirm_restart(app: &AppHandle, version: &str) {
    let Some(updates) = app.try_state::<Arc<Updates>>() else { return };
    let ready = lock(&updates.ready).as_ref().is_some_and(|r| r.version == version);
    if ready {
        updates.restart.store(true, Ordering::Release);
        updates.set(app, UpdateState::Restarting { version: version.to_string() });
    }
}

/// Starts the new version after the app has ended (lib.rs, the instance lock released). Windows:
/// the installer, in passive mode (a progress bar), restarts the app and this process ends here;
/// should it not start, the system asks whether to start Monolith again as it was. macOS: the
/// bundle swapped before the quit, through LaunchServices.
pub fn finish(restart: Restart, log: crate::logging::LogGuard) {
    tracing::info!(version = %restart.version, "starting the new version");
    if cfg!(windows) {
        // The log is complete before the installer starts: on success this process ends inside.
        drop(log);
        if let Err(e) = restart.update.install(&restart.package) {
            let question =
                format!("The update to Monolith {} could not start: {e}\n\nStart Monolith again?", restart.version);
            if crate::platform::ask_yes_no(0, "Monolith", &question).unwrap_or(false)
                && let Ok(exe) = std::env::current_exe()
            {
                let _ = std::process::Command::new(exe).spawn();
            }
        }
        return;
    }
    #[cfg(target_os = "macos")]
    if let Some(bundle) = &restart.bundle
        && let Err(e) = crate::platform::relaunch(bundle)
    {
        tracing::error!(error = %e, "the new version did not start; it starts with the next start");
    }
    drop(log);
}

/// What is known of the app's update now.
#[tauri::command]
#[specta::specta]
pub async fn app_update_state(updates: State<'_, Arc<Updates>>) -> Result<UpdateState, CommandError> {
    Ok(updates.state())
}

/// "Check for updates" (Settings › About), on the user's click whatever `updates.automatic` says:
/// one request to the feed. Refused: `noUpdates` (a build that does not ask: a debug build, or no
/// key). Failed: `offline`, `badFeed`.
#[tauri::command]
#[specta::specta]
pub async fn app_update_check(app: AppHandle, updates: State<'_, Arc<Updates>>) -> Result<UpdateState, CommandError> {
    if !enabled(app.config()) {
        return Err(CommandError::refused("noUpdates", "this build does not check for updates"));
    }
    check(&app, &updates).await
}

/// "Restart to update", the user's click on the notice: downloads and checks the update the last
/// check found (on macOS also puts it in place), then quits as every quit does, asking about busy
/// chats and unsaved files; the app starts again in the new version. Its progress and failure come
/// as `update-changed`. Refused: `nothingToInstall`.
#[tauri::command]
#[specta::specta]
pub async fn app_update_install(app: AppHandle, updates: State<'_, Arc<Updates>>) -> Result<(), CommandError> {
    let by = UserAction::clicked("app_update_install");
    if !enabled(app.config()) {
        return Err(CommandError::refused("noUpdates", "this build does not check for updates"));
    }
    install(&app, &updates, &by).await
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    /// A public key as `tauri signer generate` writes it (a made-up key id and key).
    fn key_file(key_bytes: &[u8]) -> String {
        use base64::Engine as _;
        let b64 = base64::engine::general_purpose::STANDARD;
        let line = b64.encode(key_bytes);
        b64.encode(format!("untrusted comment: minisign public key: 0123456789ABCDEF\n{line}\n"))
    }

    fn ed_key() -> Vec<u8> {
        let mut key = b"Ed".to_vec();
        key.extend([7u8; 40]);
        key
    }

    #[test]
    fn only_a_minisign_public_key_is_a_key() {
        assert!(is_key(&key_file(&ed_key())));
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let shipped = config["plugins"]["updater"]["pubkey"].as_str().unwrap();
        if !is_key(shipped) {
            // The placeholder until the release key is made: a build with it never asks.
            assert!(shipped.contains("NOT SET"), "{shipped}");
        }
        for not in ["", "NOT SET", "dW50cnVzdGVk", &key_file(b"Ed"), &key_file(&[7u8; 42])] {
            assert!(!is_key(not), "{not}");
        }
    }

    /// One version: what About shows and the CLI's terminal is told is the one the updater compares.
    #[test]
    fn version_is_the_one_tauri_has() {
        let context = crate::context::<tauri::test::MockRuntime>();
        assert_eq!(context.package_info().version.to_string(), crate::VERSION);
    }

    #[test]
    fn the_feed_is_the_release_feed_over_https() {
        let config = crate::context::<tauri::test::MockRuntime>().config().clone();
        assert_eq!(
            feed(&config).unwrap().as_str(),
            "https://github.com/loontail/monolith/releases/latest/download/latest.json"
        );
        let updater = updater_config(&config).unwrap();
        // The package must be signed for the version the feed announces.
        assert_eq!(updater["requireSignedVersion"], true);
        assert_eq!(updater["windows"]["installMode"], "passive");
        // A test build is a debug build: it never asks, whatever the key.
        assert!(!enabled(&config));
    }

    #[test]
    fn a_package_comes_from_the_feeds_host_only() {
        let url = |s: &str| tauri::Url::parse(s).unwrap();
        let feed = url("https://github.com/loontail/monolith/releases/latest/download/latest.json");
        assert!(from_feed_host(&feed, &url("https://github.com/loontail/monolith/releases/download/v0.1.7/M.exe")));
        for other in [
            "http://github.com/loontail/monolith/releases/download/v0.1.7/M.exe",
            "https://example.org/M.exe",
            "https://github.com.example.org/M.exe",
            "file:///C:/M.exe",
        ] {
            assert!(!from_feed_host(&feed, &url(other)), "{other}");
        }
    }

    #[test]
    fn a_check_is_due_every_few_hours_by_the_wall_clock() {
        let updates = Updates::default();
        let now = SystemTime::now();
        assert!(updates.due(now), "never asked");
        *lock(&updates.asked) = Some(now);
        assert!(!updates.due(now));
        assert!(!updates.due(now + EVERY - Duration::from_secs(1)));
        assert!(updates.due(now + EVERY));
        assert!(updates.due(now - Duration::from_secs(60)), "the clock went back");
    }

    #[test]
    fn the_state_and_its_event_have_the_documented_shape() {
        assert_eq!(UpdateChanged::NAME, "update-changed");
        let json = |state: UpdateState| serde_json::to_value(UpdateChanged { state }).unwrap();
        assert_eq!(json(UpdateState::None), serde_json::json!({ "state": { "kind": "none" } }));
        assert_eq!(
            json(UpdateState::Downloading { version: "0.1.7".into(), received: 10, total: Some(20) }),
            serde_json::json!({ "state": { "kind": "downloading", "version": "0.1.7", "received": 10, "total": 20 } })
        );
        assert_eq!(
            json(UpdateState::Failed { version: "0.1.7".into(), code: "offline".into(), message: "m".into() })["state"]
                ["code"],
            "offline"
        );
        // Nothing is known, nothing waits for a restart.
        let updates = Updates::default();
        assert_eq!(updates.state(), UpdateState::None);
        assert!(updates.take_restart().is_none());
    }

    #[test]
    fn the_bundle_is_the_app_around_the_executable() {
        let exe = Path::new("/Applications/Monolith.app/Contents/MacOS/monolith");
        assert_eq!(bundle_of(exe).unwrap(), Path::new("/Applications/Monolith.app"));
        assert!(bundle_of(Path::new("/usr/local/bin/monolith")).is_none());
        assert!(bundle_of(Path::new("monolith")).is_none());
    }

    #[test]
    fn a_translocated_or_read_only_app_is_refused_before_the_download() {
        let tmp = tempfile::tempdir().unwrap();
        let bundle = tmp.path().join("Monolith.app");
        std::fs::create_dir(&bundle).unwrap();
        assert_eq!(place_problem(&bundle), None, "a folder that is written");
        assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), 1, "the probe is gone");
        let moved = tmp.path().join("AppTranslocation").join("X").join("d").join("Monolith.app");
        assert_eq!(place_problem(&moved), Some("translocated"));
    }

    #[test]
    fn failures_have_the_codes_the_ui_words() {
        use tauri_plugin_updater::Error as E;
        assert_eq!(code_of(&E::Network("down".into())), "offline");
        assert_eq!(code_of(&E::MissingSignedVersion), "badSignature");
        assert_eq!(code_of(&E::ReleaseNotFound), "badFeed");
        assert_eq!(code_of(&E::TargetsNotFound(vec!["darwin-aarch64".into()])), "badFeed");
        assert_eq!(code_of(&E::AuthenticationFailed), "notAllowed");
        let denied = std::io::Error::new(std::io::ErrorKind::PermissionDenied, "no");
        assert_eq!(code_of(&E::Io(denied)), "notAllowed");
        assert_eq!(code_of(&E::PreviousAppNotRestored(PathBuf::from("/x"))), "previousKept");
        assert_eq!(code_of(&E::TempDirNotOnSameMountPoint), "failed");
    }
}
