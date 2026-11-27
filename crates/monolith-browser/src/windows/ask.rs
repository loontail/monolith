//! What a page asks the user (features, dialogs, downloads), held open until the host answers
//! with the user's click, and the downloads that were accepted. Nothing is ever granted here by
//! itself: a question nobody answers is refused when its page goes.

use std::path::PathBuf;
use std::sync::Arc;

use url::Url;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::*;
use windows::core::Interface;

use super::com::{self, flag, text, wide};
use super::tab::Ctx;
use super::{Shared, lock, ui};
use crate::approvals::SiteOrigin;
use crate::engine::{EngineError, EngineEvent, EngineResult, Refused, TabId, shown_text};
use crate::grant::BrowserClick;
use crate::identity::Identity;
use crate::policy::{RequestKind, SiteClass};
use crate::prompts::{
    Answer, Ask, DialogKind, DownloadInfo, DownloadState, MAX_MESSAGE, MAX_WAITING, Prompt, PromptId, free_name, runs,
    safe_file_name,
};
use crate::sites::{SiteFeature, SiteRule};

/// A question of a page, with what answers it.
pub struct Waiting {
    prompt: Prompt,
    held: Held,
}

enum Held {
    Feature {
        args: ICoreWebView2PermissionRequestedEventArgs,
        deferral: ICoreWebView2Deferral,
        identity: Identity,
        rule: (SiteOrigin, SiteFeature),
    },
    Dialog {
        args: ICoreWebView2ScriptDialogOpeningEventArgs,
        deferral: ICoreWebView2Deferral,
    },
    Download {
        args: ICoreWebView2DownloadStartingEventArgs,
        deferral: ICoreWebView2Deferral,
        name: String,
    },
}

/// A download the user accepted.
pub struct Download {
    op: ICoreWebView2DownloadOperation,
    identity: Identity,
    path: PathBuf,
}

/// Holds `held` open and reports it. Refused when the tab has asked enough already.
fn hold(c: &Ctx, shared: &Arc<Shared>, ask: Ask, held: Held) -> windows::core::Result<()> {
    let id = shared.next_prompt();
    let prompt = Prompt { id, tab: c.id, ask };
    let waiting = Waiting { prompt: prompt.clone(), held };
    let full = ui(|u| {
        let asked = u.prompts.values().filter(|w| w.prompt.tab == c.id).count();
        if asked >= MAX_WAITING || !u.tabs.contains_key(&c.id) {
            return Some(waiting);
        }
        u.prompts.insert(id, waiting);
        None
    });
    match full {
        Some(waiting) => refuse(waiting.held),
        None => {
            shared.emit(EngineEvent::Prompt { prompt });
            Ok(())
        }
    }
}

fn refuse(held: Held) -> windows::core::Result<()> {
    // SAFETY: answers the event's arguments on the UI thread and completes its deferral once.
    unsafe {
        match held {
            Held::Feature { args, deferral, .. } => {
                let _ = args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY);
                deferral.Complete()
            }
            // Not accepted: alert closes, confirm is false, prompt is null, the page stays.
            Held::Dialog { deferral, .. } => deferral.Complete(),
            Held::Download { args, deferral, .. } => {
                let _ = args.SetCancel(true);
                deferral.Complete()
            }
        }
    }
}

/// Refuses what a tab still asks: its page was left (`downloads` stay) or the tab closes.
pub fn refuse_all(shared: &Arc<Shared>, tab: TabId, downloads: bool) {
    let gone: Vec<Waiting> = ui(|u| {
        let ids: Vec<PromptId> = u
            .prompts
            .iter()
            .filter(|(_, w)| w.prompt.tab == tab && (downloads || !matches!(w.held, Held::Download { .. })))
            .map(|(id, _)| *id)
            .collect();
        ids.iter().filter_map(|id| u.prompts.remove(id)).collect()
    });
    for waiting in gone {
        let prompt = waiting.prompt.id;
        let _ = refuse(waiting.held);
        shared.emit(EngineEvent::PromptGone { tab, prompt });
    }
}

/// The questions that wait, oldest first.
pub fn waiting() -> Vec<Prompt> {
    ui(|u| u.prompts.values().map(|w| w.prompt.clone()).collect())
}

/// The user's answer.
pub fn answer(
    shared: &Arc<Shared>,
    click: &BrowserClick,
    tab: TabId,
    id: PromptId,
    answer: Answer,
) -> EngineResult<()> {
    let waiting = ui(|u| match u.prompts.get(&id) {
        Some(w) if w.prompt.tab == tab => u.prompts.remove(&id),
        Some(_) | None => None,
    });
    let Some(waiting) = waiting else { return Err(EngineError::NoPrompt) };
    shared.emit(EngineEvent::PromptGone { tab, prompt: id });
    let result = match waiting.held {
        Held::Feature { args, deferral, identity, rule } => {
            let allow = matches!(answer, Answer::Accept { .. } | Answer::Remember { allow: true });
            if let Answer::Remember { allow } = answer {
                let (origin, feature) = rule;
                shared.config.sites.remember(click, &identity, SiteRule { origin, feature, allow });
            }
            let state = if allow { COREWEBVIEW2_PERMISSION_STATE_ALLOW } else { COREWEBVIEW2_PERMISSION_STATE_DENY };
            // SAFETY: as in `refuse`.
            unsafe { args.SetState(state).and_then(|()| deferral.Complete()) }
        }
        Held::Dialog { args, deferral } => {
            if answer == Answer::RefuseAll {
                ui(|u| {
                    if let Some(t) = u.tabs.get_mut(&tab) {
                        t.muted = true;
                    }
                });
            }
            // SAFETY: as in `refuse`.
            unsafe {
                if let Answer::Accept { text } = answer {
                    if let Some(text) = text {
                        let text: String = text.chars().take(MAX_MESSAGE).collect();
                        let _ = args.SetResultText(&wide(&text));
                    }
                    let _ = args.Accept();
                }
                deferral.Complete()
            }
        }
        Held::Download { args, deferral, name } => {
            if !matches!(answer, Answer::Accept { .. }) {
                return refuse(Held::Download { args, deferral, name }).map_err(|e| com::os(&e));
            }
            return accept_download(shared, tab, id, args, deferral, name);
        }
    };
    result.map_err(|e| com::os(&e))
}

// ---- Features ----------------------------------------------------------------------------

/// The features the user may allow; everything else is refused without a question.
fn feature_of(kind: COREWEBVIEW2_PERMISSION_KIND) -> Option<SiteFeature> {
    match kind {
        COREWEBVIEW2_PERMISSION_KIND_CAMERA => Some(SiteFeature::Camera),
        COREWEBVIEW2_PERMISSION_KIND_MICROPHONE => Some(SiteFeature::Microphone),
        COREWEBVIEW2_PERMISSION_KIND_GEOLOCATION => Some(SiteFeature::Location),
        COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ => Some(SiteFeature::ClipboardRead),
        _ => None,
    }
}

/// What a refused permission is called.
fn refused_of(kind: COREWEBVIEW2_PERMISSION_KIND) -> Refused {
    match kind {
        COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS => Refused::Notification,
        COREWEBVIEW2_PERMISSION_KIND_OTHER_SENSORS => Refused::Sensors,
        COREWEBVIEW2_PERMISSION_KIND_FILE_READ_WRITE => Refused::FileAccess,
        COREWEBVIEW2_PERMISSION_KIND_LOCAL_FONTS => Refused::LocalFonts,
        COREWEBVIEW2_PERMISSION_KIND_MIDI_SYSTEM_EXCLUSIVE_MESSAGES => Refused::Midi,
        COREWEBVIEW2_PERMISSION_KIND_WINDOW_MANAGEMENT => Refused::WindowPlacement,
        COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY => Refused::Autoplay,
        _ => Refused::Permission,
    }
}

pub fn permission(c: &Ctx, a: &ICoreWebView2PermissionRequestedEventArgs) -> windows::core::Result<()> {
    // SAFETY: reads and answers the event's arguments on the UI thread.
    unsafe {
        a.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
        // Not remembered by the engine: the answers are Monolith's own, per identity.
        a.cast::<ICoreWebView2PermissionRequestedEventArgs3>()?.SetSavesInProfile(false)?;
        let uri = text(|p| a.Uri(p));
        let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
        a.PermissionKind(&mut kind)?;
        // One question, not one per frame.
        a.cast::<ICoreWebView2PermissionRequestedEventArgs2>()?.SetHandled(true)?;
        let origin = Url::parse(&uri).ok().as_ref().and_then(SiteOrigin::of);
        let identity = ui(|u| u.tabs.get(&c.id).map(|t| t.info.identity.clone()));
        // A page may offer several files: each one waits for the user anyway.
        if kind == COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS && c.local.is_none() {
            return a.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW);
        }
        let site = matches!(
            c.check(&uri, RequestKind::Frame),
            Ok(SiteClass::Loopback | SiteClass::Private | SiteClass::External)
        );
        let (Some(feature), Some(origin), Some(identity), true, Some(shared)) =
            (feature_of(kind), origin, identity, site && c.local.is_none(), c.shared.upgrade())
        else {
            c.refused(refused_of(kind), None, &uri);
            return Ok(());
        };
        match shared.config.sites.decide(&identity, &origin, feature) {
            Some(true) => a.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW),
            Some(false) => {
                c.refused(Refused::Permission, None, &uri);
                Ok(())
            }
            None => {
                let held = Held::Feature {
                    args: a.clone(),
                    deferral: a.GetDeferral()?,
                    identity,
                    rule: (origin.clone(), feature),
                };
                hold(c, &shared, Ask::Feature { feature, origin }, held)
            }
        }
    }
}

// ---- Dialogs -----------------------------------------------------------------------------

pub fn dialog(c: &Ctx, a: &ICoreWebView2ScriptDialogOpeningEventArgs) -> windows::core::Result<()> {
    // SAFETY: as in `permission`.
    unsafe {
        let mut kind = COREWEBVIEW2_SCRIPT_DIALOG_KIND::default();
        a.Kind(&mut kind)?;
        let uri = text(|p| a.Uri(p));
        let muted = ui(|u| u.tabs.get(&c.id).is_none_or(|t| t.muted));
        let dialog = match kind {
            // A page that was told to be quiet cannot hold the tab either.
            COREWEBVIEW2_SCRIPT_DIALOG_KIND_BEFOREUNLOAD if muted => return a.Accept(),
            COREWEBVIEW2_SCRIPT_DIALOG_KIND_BEFOREUNLOAD => DialogKind::BeforeUnload,
            COREWEBVIEW2_SCRIPT_DIALOG_KIND_ALERT => DialogKind::Alert,
            COREWEBVIEW2_SCRIPT_DIALOG_KIND_CONFIRM => DialogKind::Confirm,
            COREWEBVIEW2_SCRIPT_DIALOG_KIND_PROMPT => DialogKind::Prompt,
            _ => return Ok(()),
        };
        let (false, Some(shared)) = (muted, c.shared.upgrade()) else {
            c.refused(Refused::Dialog, None, &uri);
            return Ok(());
        };
        // The text of "leave this page?" is the engine's own everywhere; a page's is not shown.
        let message = if dialog == DialogKind::BeforeUnload { String::new() } else { text(|p| a.Message(p)) };
        let default_text = if dialog == DialogKind::Prompt { text(|p| a.DefaultText(p)) } else { String::new() };
        let host = if c.local.is_some() { None } else { Url::parse(&uri).ok().and_then(|u| host_of(&u)) };
        let ask = Ask::Dialog {
            dialog,
            message: shown_text(&message, MAX_MESSAGE),
            default_text: shown_text(&default_text, MAX_MESSAGE),
            host,
        };
        let held = Held::Dialog { args: a.clone(), deferral: a.GetDeferral()? };
        hold(c, &shared, ask, held)
    }
}

/// The site as the strips name it: its host, with the port where it is not the scheme's own (two
/// servers on this computer differ only by it).
fn host_of(url: &Url) -> Option<String> {
    let host: String = url.host_str().filter(|h| !h.is_empty())?.chars().take(253).collect();
    Some(match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host,
    })
}

// ---- Downloads ---------------------------------------------------------------------------

pub fn download(c: &Ctx, a: &ICoreWebView2DownloadStartingEventArgs) -> windows::core::Result<()> {
    // SAFETY: as in `permission`.
    unsafe {
        // The engine's own window never shows.
        a.SetHandled(true)?;
        let op = a.DownloadOperation()?;
        let uri = text(|p| op.Uri(p));
        super::tab::navigation_became_download(c, &uri);
        let verdict = c.check(&uri, RequestKind::Resource);
        let shared = c.shared.upgrade().filter(|s| c.local.is_none() && s.config.downloads.is_some());
        let (Ok(_), Some(shared)) = (verdict, shared) else {
            a.SetCancel(true)?;
            c.refused(Refused::Download, verdict.err(), &uri);
            return Ok(());
        };
        let name = safe_file_name(&text(|p| a.ResultFilePath(p)));
        let mut total = 0i64;
        let _ = op.TotalBytesToReceive(&mut total);
        let url = Url::parse(&uri).ok();
        let host = url.as_ref().and_then(|u| match u.scheme() {
            "blob" => Url::parse(u.path()).ok().and_then(|inner| host_of(&inner)),
            _ => host_of(u),
        });
        let ask = Ask::Download { file_name: name.clone(), host, size: bytes(total), runs: runs(&name) };
        let held = Held::Download { args: a.clone(), deferral: a.GetDeferral()?, name };
        hold(c, &shared, ask, held)
    }
}

/// A byte count of the engine (negative: unknown).
fn bytes(n: i64) -> Option<f64> {
    (n >= 0).then_some(n as f64)
}

fn accept_download(
    shared: &Arc<Shared>,
    tab: TabId,
    id: PromptId,
    args: ICoreWebView2DownloadStartingEventArgs,
    deferral: ICoreWebView2Deferral,
    name: String,
) -> EngineResult<()> {
    let target = || -> EngineResult<PathBuf> {
        let dir =
            shared.config.downloads.as_ref().filter(|d| d.is_absolute()).ok_or(EngineError::Download("folder"))?;
        std::fs::create_dir_all(dir).map_err(|_| EngineError::Download("folder"))?;
        let free = free_name(&name, |n| dir.join(n).symlink_metadata().is_ok()).ok_or(EngineError::Download("name"))?;
        Ok(dir.join(free))
    };
    let identity = ui(|u| u.tabs.get(&tab).map(|t| t.info.identity.clone()));
    let (path, identity) = match (target(), identity) {
        (Ok(path), Some(identity)) => (path, identity),
        (Err(e), _) => {
            let _ = refuse(Held::Download { args, deferral, name });
            return Err(e);
        }
        (_, None) => {
            let _ = refuse(Held::Download { args, deferral, name });
            return Err(EngineError::NoTab);
        }
    };
    // SAFETY: COM calls on the UI thread; the deferral is completed once.
    unsafe {
        let started = args
            .SetResultFilePath(&wide(&path.to_string_lossy()))
            .and_then(|()| args.DownloadOperation())
            .and_then(|op| watch(shared, id, &op).map(|()| op));
        let op = match started {
            Ok(op) => op,
            Err(e) => {
                let _ = refuse(Held::Download { args, deferral, name });
                return Err(com::os(&e));
            }
        };
        let file_name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or(name);
        let info = DownloadInfo { id, tab, file_name, received: 0.0, total: None, state: DownloadState::Running };
        lock(&shared.downloads).insert(id, info);
        ui(|u| u.downloads.insert(id, Download { op, identity, path }));
        deferral.Complete().map_err(|e| com::os(&e))?;
    }
    report_download(shared, id, None);
    Ok(())
}

fn watch(shared: &Arc<Shared>, id: PromptId, op: &ICoreWebView2DownloadOperation) -> windows::core::Result<()> {
    let mut token = 0i64;
    let (progress, state) = (Arc::downgrade(shared), Arc::downgrade(shared));
    // SAFETY: registers handlers on the UI thread; they live as long as the operation.
    unsafe {
        let h = BytesReceivedChangedEventHandler::create(Box::new(move |_, _| {
            if let Some(shared) = progress.upgrade() {
                report_download(&shared, id, None);
            }
            Ok(())
        }));
        op.add_BytesReceivedChanged(&h, &mut token)?;
        let h = StateChangedEventHandler::create(Box::new(move |_, _| {
            if let Some(shared) = state.upgrade() {
                report_download(&shared, id, None);
            }
            Ok(())
        }));
        op.add_StateChanged(&h, &mut token)
    }
}

/// Reads a download's state from the engine and reports it. `ended`: its browser is gone.
fn report_download(shared: &Arc<Shared>, id: PromptId, ended: Option<DownloadState>) {
    let Some(op) = ui(|u| u.downloads.get(&id).map(|d| d.op.clone())) else { return };
    let (mut received, mut total, mut state) = (0i64, 0i64, COREWEBVIEW2_DOWNLOAD_STATE::default());
    // SAFETY: reads out-parameters on the UI thread.
    unsafe {
        let _ = op.BytesReceived(&mut received);
        let _ = op.TotalBytesToReceive(&mut total);
        let _ = op.State(&mut state);
    }
    let now = ended.unwrap_or(match state {
        COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED => DownloadState::Done,
        COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED => DownloadState::Failed,
        _ => DownloadState::Running,
    });
    let changed = {
        let mut all = lock(&shared.downloads);
        let Some(info) = all.get_mut(&id).filter(|i| i.state == DownloadState::Running) else { return };
        let before = info.clone();
        info.received = bytes(received).unwrap_or(info.received);
        info.total = bytes(total).or(info.total);
        info.state = now;
        (*info != before || now == DownloadState::Running).then(|| info.clone())
    };
    if let Some(download) = changed {
        shared.emit(EngineEvent::Download { download });
    }
}

/// The identity's browser ended: its downloads that still ran have failed.
pub fn downloads_ended(shared: &Arc<Shared>, identity: &Identity) {
    let ids: Vec<PromptId> =
        ui(|u| u.downloads.iter().filter(|(_, d)| &d.identity == identity).map(|(id, _)| *id).collect());
    for id in ids {
        report_download(shared, id, Some(DownloadState::Failed));
    }
}

pub fn cancel_download(shared: &Arc<Shared>, id: PromptId) -> EngineResult<()> {
    let op = ui(|u| u.downloads.get(&id).map(|d| d.op.clone())).ok_or(EngineError::NoDownload)?;
    // SAFETY: COM call on the UI thread.
    unsafe { op.Cancel() }.map_err(|e| com::os(&e))?;
    report_download(shared, id, None);
    Ok(())
}

/// Whether `path` is where an accepted download goes.
pub fn is_accepted_path(path: &str) -> bool {
    !path.is_empty() && ui(|u| u.downloads.values().any(|d| d.path.as_os_str() == path))
}

pub fn download_path(id: PromptId) -> EngineResult<PathBuf> {
    ui(|u| u.downloads.get(&id).map(|d| d.path.clone())).ok_or(EngineError::NoDownload)
}

/// Whether the event came from the user's own input, as far as the engine can tell.
pub fn by_user(a: &ICoreWebView2NavigationStartingEventArgs) -> bool {
    // SAFETY: reads an out-parameter on the UI thread.
    unsafe { flag(|b| a.IsUserInitiated(b)) }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]
    use super::*;

    #[test]
    fn only_four_features_are_asked_about() {
        let asked: Vec<i32> = (-1..64).filter(|k| feature_of(COREWEBVIEW2_PERMISSION_KIND(*k)).is_some()).collect();
        assert_eq!(
            asked,
            [
                COREWEBVIEW2_PERMISSION_KIND_MICROPHONE.0,
                COREWEBVIEW2_PERMISSION_KIND_CAMERA.0,
                COREWEBVIEW2_PERMISSION_KIND_GEOLOCATION.0,
                COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ.0
            ]
        );
    }

    #[test]
    fn a_site_is_named_with_its_port() {
        let of = |u: &str| host_of(&Url::parse(u).unwrap());
        assert_eq!(of("http://localhost:5173/x"), Some("localhost:5173".into()));
        assert_eq!(of("http://[::1]:8080/"), Some("[::1]:8080".into()));
        assert_eq!(of("https://tracker.example.org:443/issues"), Some("tracker.example.org".into()));
        assert_eq!(of("http://example.org/"), Some("example.org".into()));
        assert_eq!(of("data:text/plain,x"), None);
        let long = format!("http://{}.example:9000/", "a".repeat(300));
        assert_eq!(of(&long).map(|h| h.len()), Some(253 + ":9000".len()));
    }

    #[test]
    fn a_refused_permission_has_its_name() {
        let named: Vec<Refused> = (-1..64)
            .map(|k| refused_of(COREWEBVIEW2_PERMISSION_KIND(k)))
            .filter(|r| *r != Refused::Permission)
            .collect();
        assert_eq!(
            named,
            [
                Refused::Notification,
                Refused::Sensors,
                Refused::FileAccess,
                Refused::Autoplay,
                Refused::LocalFonts,
                Refused::Midi,
                Refused::WindowPlacement,
            ]
        );
        for asked in (-1..64).map(COREWEBVIEW2_PERMISSION_KIND).filter(|k| feature_of(*k).is_some()) {
            assert_eq!(refused_of(asked), Refused::Permission, "the user's own answer");
        }
    }
}
