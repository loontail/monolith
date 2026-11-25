//! One tab: its settings, its event handlers (where every policy decision is made) and its
//! request filter. Everything here is armed before anything loads; an interface that is missing
//! (a runtime too old for one of the guards) fails the tab, never just that guard.

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::rc::Rc;
use std::result::Result;
use std::sync::{Arc, Weak};

use url::Url;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::*;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_MENU, VK_RMENU, VK_SHIFT};
use windows::core::Interface;

use super::com::{self, flag, text, wide};
use super::{
    Shared, TabRequest, ask, close_tab, create_tab, find, load, menu, scope_of, tab_ready, ui, update_tab, zoom,
};
use crate::engine::{Chord, CloseReason, EngineError, EngineEvent, EngineResult, LoadError, Refused, TabId};
use crate::guard::{self, FilterScope, REFUSED_STATUS};
use crate::local::{LocalAnswer, LocalSite, MAX_REPORT, not_found, reported_host};
use crate::policy::{BlockReason, MAX_ADDRESS, RequestKind, SiteClass, TabScope};

/// A guard that cannot be armed.
pub fn too_old(e: &windows::core::Error) -> EngineError {
    tracing::error!(error = %e, "browser: a guard cannot be armed; the engine's runtime may be too old");
    EngineError::Os(format!("a guard cannot be armed (0x{:08X})", e.code().0))
}

/// The settings every tab gets before anything loads (browser.md §2.2, spike-s8 1.5).
pub fn configure(
    controller: &ICoreWebView2Controller,
    core: &ICoreWebView2,
    smart_screen: bool,
) -> windows::core::Result<()> {
    // SAFETY: COM calls on the UI thread.
    unsafe {
        let s = core.Settings()?;
        // Nothing of the app is reachable from a page.
        s.SetIsWebMessageEnabled(false)?;
        s.SetAreHostObjectsAllowed(false)?;
        // Dialogs, errors and status belong to the pane's own UI.
        s.SetAreDefaultScriptDialogsEnabled(false)?;
        // Until what it shows is decided (`menu`).
        s.SetAreDefaultContextMenusEnabled(false)?;
        s.SetIsStatusBarEnabled(false)?;
        s.SetIsBuiltInErrorPageEnabled(false)?;
        // The user's own browser; opened by their click. Not the privileged UI's.
        s.SetAreDevToolsEnabled(true)?;
        // Keys come to the page or to the host (AcceleratorKeyPressed), never to the engine.
        s.cast::<ICoreWebView2Settings3>()?.SetAreBrowserAcceleratorKeysEnabled(false)?;
        let s4: ICoreWebView2Settings4 = s.cast()?;
        s4.SetIsPasswordAutosaveEnabled(false)?;
        s4.SetIsGeneralAutofillEnabled(false)?;
        s.cast::<ICoreWebView2Settings6>()?.SetIsSwipeNavigationEnabled(false)?;
        // A page must not be able to move the app's window.
        s.cast::<ICoreWebView2Settings9>()?.SetIsNonClientRegionSupportEnabled(false)?;
        // A file dropped on the pane is not opened by it.
        controller.cast::<ICoreWebView2Controller4>()?.SetAllowExternalDrop(false)?;
    }
    set_smart_screen(core, smart_screen)
}

/// SmartScreen for a tab, from its next navigation on.
pub fn set_smart_screen(core: &ICoreWebView2, on: bool) -> windows::core::Result<()> {
    // SAFETY: COM calls on the UI thread.
    unsafe { core.Settings()?.cast::<ICoreWebView2Settings8>()?.SetIsReputationCheckingRequired(on) }
}

/// A document-start script, then `done` on the UI thread.
pub fn add_start_script(core: &ICoreWebView2, script: &str, done: Box<dyn FnOnce(EngineResult<()>)>) {
    let done = Rc::new(RefCell::new(Some(done)));
    let finish = {
        let done = Rc::clone(&done);
        move |r: EngineResult<()>| {
            let f = done.borrow_mut().take();
            if let Some(f) = f {
                f(r);
            }
        }
    };
    let handler = {
        let finish = finish.clone();
        AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(move |hr, _| {
            finish(hr.map_err(|e| com::os(&e)));
            Ok(())
        }))
    };
    // SAFETY: the handler outlives the call.
    if let Err(e) = unsafe { core.AddScriptToExecuteOnDocumentCreated(&wide(script), &handler) } {
        finish(Err(com::os(&e)));
    }
}

/// The kinds of refusals a tab has logged.
type Logged = BTreeSet<(Refused, Option<BlockReason>)>;

/// What a handler needs: the tab and the engine, which may be gone.
#[derive(Clone)]
pub struct Ctx {
    pub id: TabId,
    pub shared: Weak<Shared>,
    pub local: Option<LocalSite>,
    /// Refusals already in the log: each kind once per tab, so a page cannot fill it.
    logged: Rc<RefCell<Logged>>,
}

impl Ctx {
    pub fn refused(&self, what: Refused, reason: Option<BlockReason>, uri: &str) {
        let Some(shared) = self.shared.upgrade() else { return };
        let host = Url::parse(uri).ok().and_then(|u| u.host_str().map(|h| h.chars().take(253).collect()));
        if self.logged.borrow_mut().insert((what, reason)) {
            tracing::info!(
                tab = self.id.0,
                what = ?what,
                reason = reason.map_or("", BlockReason::as_str),
                "browser: refused (later ones of this kind are not logged)"
            );
        }
        shared.emit(EngineEvent::Refused { tab: self.id, what, reason, host });
    }

    /// The policy's answer for this tab; refused when the engine is gone.
    pub fn check(&self, uri: &str, kind: RequestKind) -> Result<SiteClass, BlockReason> {
        let Some(shared) = self.shared.upgrade() else { return Err(BlockReason::Invalid) };
        shared.config.policy.get().check(uri, kind, scope_of(self.local.as_ref()))
    }

    /// The user followed a link out of a local page: the host asks before it goes anywhere.
    fn left_local_page(&self, uri: &str) {
        let Some(shared) = self.shared.upgrade() else { return };
        let web = shared.config.policy.get().check(uri, RequestKind::Page, TabScope::Web);
        let a_site = matches!(web, Ok(SiteClass::Loopback | SiteClass::Private | SiteClass::External));
        if self.local.is_some() && a_site && uri.len() <= MAX_ADDRESS && uri.starts_with("http") {
            shared.emit(EngineEvent::Link { tab: self.id, url: uri.to_string() });
        }
    }

    fn update(&self, change: impl FnOnce(&mut crate::engine::TabInfo)) {
        if let Some(shared) = self.shared.upgrade() {
            update_tab(&shared, self.id, change);
        }
    }
}

fn load_error(status: COREWEBVIEW2_WEB_ERROR_STATUS) -> LoadError {
    match status {
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_COMMON_NAME_IS_INCORRECT
        | COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_EXPIRED
        | COREWEBVIEW2_WEB_ERROR_STATUS_CLIENT_CERTIFICATE_CONTAINS_ERRORS
        | COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_REVOKED
        | COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_IS_INVALID => LoadError::Certificate,
        COREWEBVIEW2_WEB_ERROR_STATUS_HOST_NAME_NOT_RESOLVED => LoadError::NotFound,
        COREWEBVIEW2_WEB_ERROR_STATUS_SERVER_UNREACHABLE
        | COREWEBVIEW2_WEB_ERROR_STATUS_CANNOT_CONNECT
        | COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_RESET
        | COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED => LoadError::Refused,
        COREWEBVIEW2_WEB_ERROR_STATUS_TIMEOUT => LoadError::Timeout,
        COREWEBVIEW2_WEB_ERROR_STATUS_DISCONNECTED => LoadError::Disconnected,
        _ => LoadError::Other,
    }
}

/// Every handler and the request filter of a tab.
pub fn arm(
    shared: &Arc<Shared>,
    id: TabId,
    env: &ICoreWebView2Environment,
    controller: &ICoreWebView2Controller,
    core: &ICoreWebView2,
    local: Option<&LocalSite>,
) -> windows::core::Result<()> {
    let ctx = Ctx { id, shared: Arc::downgrade(shared), local: local.cloned(), logged: Rc::default() };
    navigation(&ctx, core)?;
    documents(&ctx, controller, core)?;
    windows_and_files(&ctx, core)?;
    prompts(&ctx, core)?;
    processes_and_input(&ctx, controller, core)?;
    menu::arm(&ctx, env, core)?;
    requests(shared, &ctx, env, core)
}

/// Navigations, in pages and frames, and the tab's shown state.
fn navigation(ctx: &Ctx, core: &ICoreWebView2) -> windows::core::Result<()> {
    let mut token = 0i64;
    // SAFETY: registers handlers on the UI thread; each reads and answers its own event's
    // arguments.
    unsafe {
        let c = ctx.clone();
        let h = NavigationStartingEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            let uri = text(|p| a.Uri(p));
            ui(|u| {
                if let Some(t) = u.tabs.get_mut(&c.id) {
                    (t.stopped, t.replaced) = (false, false);
                }
            });
            match c.check(&uri, RequestKind::Page) {
                Ok(_) => {
                    // The page is left: what it asked is refused, and it may ask anew.
                    if let Some(shared) = c.shared.upgrade() {
                        ask::refuse_all(&shared, c.id, false);
                    }
                    ui(|u| {
                        if let Some(t) = u.tabs.get_mut(&c.id) {
                            t.navigating.clone_from(&uri);
                            t.bad_certificate = false;
                            t.downloaded = false;
                            t.muted = false;
                        }
                    });
                    c.update(|t| {
                        t.loading = true;
                        t.error = None;
                    });
                }
                Err(reason) => {
                    a.SetCancel(true)?;
                    c.refused(Refused::Navigation, Some(reason), &uri);
                    if reason == BlockReason::Offline && ask::by_user(&a) {
                        c.left_local_page(&uri);
                    }
                }
            }
            Ok(())
        }));
        core.add_NavigationStarting(&h, &mut token)?;

        let c = ctx.clone();
        let h = NavigationStartingEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            let uri = text(|p| a.Uri(p));
            if let Err(reason) = c.check(&uri, RequestKind::Frame) {
                a.SetCancel(true)?;
                c.refused(Refused::Frame, Some(reason), &uri);
            }
            Ok(())
        }));
        core.add_FrameNavigationStarting(&h, &mut token)?;

        let c = ctx.clone();
        let h = NavigationCompletedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            let ok = flag(|b| a.IsSuccess(b));
            let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
            let _ = a.WebErrorStatus(&mut status);
            let cancelled = status == COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED;
            // A refused certificate ends as an aborted connection.
            let (certificate, quiet, replaced) = ui(|u| {
                u.tabs
                    .get(&c.id)
                    .map_or((false, false, false), |t| (t.bad_certificate, t.downloaded || t.stopped, t.replaced))
            });
            if replaced && !ok {
                // The tab still loads: what was entered last starts now.
                return Ok(());
            }
            c.update(|t| {
                t.loading = false;
                if certificate && !ok {
                    t.error = Some(LoadError::Certificate);
                } else if !cancelled && !quiet {
                    t.error = (!ok).then(|| load_error(status));
                }
                t.crashed &= !ok;
            });
            if let Some(shared) = c.shared.upgrade() {
                tab_ready(&shared, c.id);
            }
            Ok(())
        }));
        core.add_NavigationCompleted(&h, &mut token)?;

        let c = ctx.clone();
        let h = SourceChangedEventHandler::create(Box::new(move |_, _| {
            c.update(|_| {});
            Ok(())
        }));
        core.add_SourceChanged(&h, &mut token)?;
        let c = ctx.clone();
        let h = HistoryChangedEventHandler::create(Box::new(move |_, _| {
            c.update(|_| {});
            Ok(())
        }));
        core.add_HistoryChanged(&h, &mut token)?;
        let c = ctx.clone();
        let h = DocumentTitleChangedEventHandler::create(Box::new(move |_, _| {
            c.update(|_| {});
            Ok(())
        }));
        core.add_DocumentTitleChanged(&h, &mut token)
    }
}

/// What each document of the tab begins with: the search of the last one ends, and its window shows,
/// at its site's zoom.
fn documents(ctx: &Ctx, controller: &ICoreWebView2Controller, core: &ICoreWebView2) -> windows::core::Result<()> {
    let mut token = 0i64;
    // SAFETY: as in `navigation`.
    unsafe {
        let c = ctx.clone();
        let h = ContentLoadingEventHandler::create(Box::new(move |_, _| {
            if let Some(shared) = c.shared.upgrade() {
                find::stop(&shared, c.id);
                c.update(|t| t.document = t.document.wrapping_add(1));
                zoom::document(&shared, c.id);
                tab_ready(&shared, c.id);
            }
            Ok(())
        }));
        core.add_ContentLoading(&h, &mut token)?;

        let c = ctx.clone();
        let h = ZoomFactorChangedEventHandler::create(Box::new(move |_, _| {
            if let Some(shared) = c.shared.upgrade() {
                zoom::by_hand(&shared, c.id);
            }
            Ok(())
        }));
        controller.add_ZoomFactorChanged(&h, &mut token)
    }
}

/// The navigation under way turned into a download: the page stays, and nothing failed.
pub fn navigation_became_download(c: &Ctx, uri: &str) {
    let own = ui(|u| {
        u.tabs.get_mut(&c.id).is_some_and(|t| {
            t.downloaded |= t.navigating == uri;
            t.downloaded
        })
    });
    if own {
        c.update(|t| {
            t.loading = false;
            t.error = None;
        });
    }
}

/// New windows (tabs of the same identity, when the user opened them), closing, downloads and
/// saving.
fn windows_and_files(ctx: &Ctx, core: &ICoreWebView2) -> windows::core::Result<()> {
    let mut token = 0i64;
    // SAFETY: as in `navigation`.
    unsafe {
        let c = ctx.clone();
        let h = NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            new_window(&c, &a)
        }));
        core.add_NewWindowRequested(&h, &mut token)?;

        let c = ctx.clone();
        let h = WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
            if let Some(shared) = c.shared.upgrade() {
                close_tab(&shared, c.id, CloseReason::Page);
            }
            Ok(())
        }));
        core.add_WindowCloseRequested(&h, &mut token)?;

        // None is saved before the user's answer.
        let c = ctx.clone();
        let h = DownloadStartingEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            let held = ask::download(&c, &a);
            if held.is_err() {
                a.SetCancel(true)?;
            }
            held
        }));
        core.cast::<ICoreWebView2_4>()?.add_DownloadStarting(&h, &mut token)?;

        let c = ctx.clone();
        let h = SaveAsUIShowingEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            a.SetCancel(true)?;
            a.SetSuppressDefaultDialog(true)?;
            c.refused(Refused::SaveAs, None, "");
            Ok(())
        }));
        core.cast::<ICoreWebView2_25>()?.add_SaveAsUIShowing(&h, &mut token)?;

        let c = ctx.clone();
        let h = SaveFileSecurityCheckStartingEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            // A download the user accepted (told what kind of file it is), at the place Monolith
            // gave it; nothing else. SmartScreen is not this check.
            let path = text(|p| a.FilePath(p));
            if ask::is_accepted_path(&path) {
                return a.SetSuppressDefaultPolicy(true);
            }
            a.SetCancelSave(true)?;
            // Without a path it is the end of a download the user did not want.
            if path.is_empty() {
                return Ok(());
            }
            c.refused(Refused::SaveAs, None, "");
            Ok(())
        }));
        core.cast::<ICoreWebView2_26>()?.add_SaveFileSecurityCheckStarting(&h, &mut token)
    }
}

/// A new window becomes a tab of the opener's identity, so `window.opener` and the cookies
/// carry over (an OAuth popup on a dev server). Only one the user opened, and only from a web
/// tab.
fn new_window(c: &Ctx, a: &ICoreWebView2NewWindowRequestedEventArgs) -> windows::core::Result<()> {
    // SAFETY: reads and answers the event's arguments on the UI thread.
    unsafe {
        let uri = text(|p| a.Uri(p));
        let by_user = flag(|b| a.IsUserInitiated(b));
        let asked = if uri.is_empty() { "about:blank" } else { uri.as_str() };
        let blank = asked.starts_with("about:blank");
        let verdict = c.check(asked, RequestKind::NewWindow).and_then(|_| {
            let allowed = by_user && c.local.is_none();
            if allowed { Ok(()) } else { Err(BlockReason::NewWindow) }
        });
        a.SetHandled(true)?;
        if let Err(reason) = verdict {
            if c.local.is_some() && by_user && local_window(c, &uri) {
                return Ok(());
            }
            c.refused(Refused::NewWindow, Some(reason), &uri);
            return Ok(());
        }
        let Some(shared) = c.shared.upgrade() else { return Ok(()) };
        // A popup keeps its opener's identity and choices.
        let opener = ui(|u| u.tabs.get(&c.id).map(|t| (t.info.identity.clone(), t.choices)));
        let Some((identity, choices)) = opener else { return Ok(()) };
        let deferral = a.GetDeferral()?;
        let (args, ctx) = (a.clone(), c.clone());
        let request = TabRequest { identity, content: None, opener: Some(c.id), choices };
        create_tab(
            &shared,
            None,
            request,
            Box::new(move |result| {
                match result {
                    Ok((info, core)) => {
                        if args.SetNewWindow(&core).is_err() {
                            ctx.refused(Refused::NewWindow, None, &uri);
                        }
                        // A blank window loads nothing: its opener writes on it.
                        if let Some(shared) = ctx.shared.upgrade().filter(|_| blank) {
                            tab_ready(&shared, info.id);
                        }
                    }
                    Err(e) => {
                        tracing::info!(tab = ctx.id.0, code = e.code(), "browser: a new window could not open");
                        ctx.refused(Refused::NewWindow, None, &uri);
                    }
                }
                let _ = deferral.Complete();
            }),
        );
    }
    Ok(())
}

/// A local page opens no window: the user's click on a link of its own folder loads in the same
/// tab, and one to a site is handed to the host. `false` when neither fits.
fn local_window(c: &Ctx, uri: &str) -> bool {
    if c.check(uri, RequestKind::Page) == Ok(SiteClass::LocalPage) {
        let (Some(shared), Ok(core), Ok(url)) = (c.shared.upgrade(), super::core_of(c.id), Url::parse(uri)) else {
            return false;
        };
        return load(&shared, &core, &url, c.local.as_ref()).is_ok();
    }
    c.left_local_page(uri);
    false
}

/// Everything a page may ask the user for. What the user may allow is held for their answer in
/// the pane's own UI ([`super::ask`]); the rest is refused, quietly.
fn prompts(ctx: &Ctx, core: &ICoreWebView2) -> windows::core::Result<()> {
    let mut token = 0i64;
    // SAFETY: as in `navigation`.
    unsafe {
        let c = ctx.clone();
        let h = PermissionRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            ask::permission(&c, &a)
        }));
        core.add_PermissionRequested(&h, &mut token)?;

        let c = ctx.clone();
        let h = ScriptDialogOpeningEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            ask::dialog(&c, &a)
        }));
        core.add_ScriptDialogOpening(&h, &mut token)?;

        let c = ctx.clone();
        let h = ServerCertificateErrorDetectedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            a.SetAction(COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL)?;
            let uri = text(|p| a.RequestUri(p));
            ui(|u| {
                if let Some(t) = u.tabs.get_mut(&c.id) {
                    t.bad_certificate |= t.navigating == uri;
                }
            });
            c.refused(Refused::Certificate, None, &uri);
            Ok(())
        }));
        core.cast::<ICoreWebView2_14>()?.add_ServerCertificateErrorDetected(&h, &mut token)?;

        let c = ctx.clone();
        let h = ClientCertificateRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            a.SetCancel(true)?;
            a.SetHandled(true)?;
            c.refused(Refused::ClientCertificate, None, "");
            Ok(())
        }));
        core.cast::<ICoreWebView2_5>()?.add_ClientCertificateRequested(&h, &mut token)?;

        let c = ctx.clone();
        let h = BasicAuthenticationRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            a.SetCancel(true)?;
            let uri = text(|p| a.Uri(p));
            c.refused(Refused::SignInPrompt, None, &uri);
            Ok(())
        }));
        core.cast::<ICoreWebView2_10>()?.add_BasicAuthenticationRequested(&h, &mut token)?;

        let c = ctx.clone();
        let h = LaunchingExternalUriSchemeEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            a.SetCancel(true)?;
            c.refused(Refused::ExternalScheme, Some(BlockReason::Scheme), "");
            Ok(())
        }));
        core.cast::<ICoreWebView2_18>()?.add_LaunchingExternalUriScheme(&h, &mut token)?;

        let c = ctx.clone();
        let h = NotificationReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            a.SetHandled(true)?;
            c.refused(Refused::Notification, None, "");
            Ok(())
        }));
        core.cast::<ICoreWebView2_24>()?.add_NotificationReceived(&h, &mut token)?;

        let c = ctx.clone();
        let h = ScreenCaptureStartingEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            a.SetCancel(true)?;
            a.SetHandled(true)?;
            c.refused(Refused::ScreenCapture, None, "");
            Ok(())
        }));
        core.cast::<ICoreWebView2_27>()?.add_ScreenCaptureStarting(&h, &mut token)
    }
}

fn pressed(key: u16) -> bool {
    // SAFETY: reads the key state of this thread's input queue.
    unsafe { GetKeyState(i32::from(key)) < 0 }
}

/// The chord of a key press in a page, from the keys held down. None while AltGr is: it types a
/// character, and Windows reports it as the right Alt with Ctrl.
fn chord_of(key: u32, held: impl Fn(u16) -> bool) -> Option<Chord> {
    let (ctrl, alt) = (held(VK_CONTROL.0), held(VK_MENU.0));
    if ctrl && held(VK_RMENU.0) {
        return None;
    }
    Some(Chord { ctrl, shift: held(VK_SHIFT.0), alt, key: u16::try_from(key).ok()? })
}

/// Crashes, the host's chords, and focus.
fn processes_and_input(
    ctx: &Ctx,
    controller: &ICoreWebView2Controller,
    core: &ICoreWebView2,
) -> windows::core::Result<()> {
    let mut token = 0i64;
    // SAFETY: as in `navigation`.
    unsafe {
        let c = ctx.clone();
        let h = ProcessFailedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            a.ProcessFailedKind(&mut kind)?;
            tracing::warn!(tab = c.id.0, kind = kind.0, "browser: a process failed");
            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                c.update(|t| {
                    t.crashed = true;
                    t.loading = false;
                });
            }
            // A failed browser process arrives as BrowserProcessExited too, which closes the
            // identity's tabs.
            Ok(())
        }));
        core.add_ProcessFailed(&h, &mut token)?;

        let c = ctx.clone();
        let h = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
            a.KeyEventKind(&mut kind)?;
            if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN {
                return Ok(());
            }
            let mut key = 0u32;
            a.VirtualKey(&mut key)?;
            if let Some(chord) = chord_of(key, pressed)
                && let Some(shared) = c.shared.upgrade()
                && shared.config.chords.contains(&chord)
            {
                a.SetHandled(true)?;
                shared.emit(EngineEvent::Accelerator { tab: c.id, chord });
            }
            Ok(())
        }));
        controller.add_AcceleratorKeyPressed(&h, &mut token)?;

        let c = ctx.clone();
        let h = FocusChangedEventHandler::create(Box::new(move |_, _| {
            if let Some(shared) = c.shared.upgrade() {
                shared.emit(EngineEvent::Focused { tab: c.id });
            }
            Ok(())
        }));
        controller.add_GotFocus(&h, &mut token)?;

        let c = ctx.clone();
        let h = FocusChangedEventHandler::create(Box::new(move |_, _| {
            if let Some(shared) = c.shared.upgrade() {
                shared.emit(EngineEvent::Blurred { tab: c.id });
            }
            Ok(())
        }));
        controller.add_LostFocus(&h, &mut token)?;

        let c = ctx.clone();
        let h = MoveFocusRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            let mut reason = COREWEBVIEW2_MOVE_FOCUS_REASON::default();
            a.Reason(&mut reason)?;
            a.SetHandled(true)?;
            if let Some(shared) = c.shared.upgrade() {
                let forward = reason != COREWEBVIEW2_MOVE_FOCUS_REASON_PREVIOUS;
                shared.emit(EngineEvent::FocusLeaves { tab: c.id, forward });
            }
            Ok(())
        }));
        controller.add_MoveFocusRequested(&h, &mut token)
    }
}

// ---- The request guard -------------------------------------------------------------------

/// A local page's request whose file is being read.
pub struct LocalRequest {
    args: ICoreWebView2WebResourceRequestedEventArgs,
    deferral: ICoreWebView2Deferral,
    env: ICoreWebView2Environment,
}

fn requests(
    shared: &Arc<Shared>,
    ctx: &Ctx,
    env: &ICoreWebView2Environment,
    core: &ICoreWebView2,
) -> windows::core::Result<()> {
    let scope = if ctx.local.is_some() { FilterScope::Local } else { FilterScope::Web };
    let patterns = guard::filter_patterns(&shared.config.policy.get(), scope);
    let core22: ICoreWebView2_22 = core.cast()?;
    let mut token = 0i64;
    let (c, env) = (ctx.clone(), env.clone());
    // SAFETY: as in `navigation`.
    unsafe {
        for pattern in patterns {
            core22.AddWebResourceRequestedFilterWithRequestSourceKinds(
                &wide(&pattern),
                COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
            )?;
        }
        let h = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(a) = args else { return Ok(()) };
            request(&c, &env, &a)
        }));
        core.add_WebResourceRequested(&h, &mut token)
    }
}

/// Judges one request the filter picked.
fn request(
    c: &Ctx,
    env: &ICoreWebView2Environment,
    a: &ICoreWebView2WebResourceRequestedEventArgs,
) -> windows::core::Result<()> {
    // SAFETY: reads and answers the event's arguments on the UI thread.
    unsafe {
        let request = a.Request()?;
        let uri = text(|p| request.Uri(p));
        match (c.check(&uri, RequestKind::Resource), &c.local) {
            (Err(reason), _) => {
                c.refused(Refused::Request, Some(reason), &uri);
                let response = env.CreateWebResourceResponse(
                    None,
                    i32::from(REFUSED_STATUS),
                    &wide("Forbidden"),
                    &wide("Cache-Control: no-store\r\n"),
                )?;
                a.SetResponse(&response)
            }
            (Ok(SiteClass::LocalPage), Some(site)) => {
                let method = text(|p| request.Method(p));
                if Url::parse(&uri).is_ok_and(|url| site.is_report(&method, &url)) {
                    blocked_load(c, &request);
                }
                serve_local(c, env, a, site.clone(), method, uri)
            }
            // An ordinary page's request the filter over-matched, or one a local page may make.
            (Ok(_), _) => Ok(()),
        }
    }
}

/// A local page's policy stopped a load: the host it asked for is reported like one the filter
/// stopped.
fn blocked_load(c: &Ctx, request: &ICoreWebView2WebResourceRequest) {
    // SAFETY: reads the request's body on the UI thread.
    let body = unsafe { request.Content() }.ok().and_then(|s| com::read_up_to(&s, MAX_REPORT).ok());
    if let Some(host) = body.as_deref().and_then(reported_host) {
        c.refused(Refused::Request, Some(BlockReason::Offline), &format!("https://{host}/"));
    }
}

/// Reads the file off the UI thread, then answers.
fn serve_local(
    c: &Ctx,
    env: &ICoreWebView2Environment,
    a: &ICoreWebView2WebResourceRequestedEventArgs,
    site: LocalSite,
    method: String,
    uri: String,
) -> windows::core::Result<()> {
    let Some(shared) = c.shared.upgrade() else { return Ok(()) };
    // SAFETY: a deferral of this event, completed once in `answer_local`.
    let deferral = unsafe { a.GetDeferral() }?;
    let key = ui(|u| {
        u.next_local += 1;
        let key = u.next_local;
        u.local_requests.insert(key, LocalRequest { args: a.clone(), deferral, env: env.clone() });
        key
    });
    let back = c.shared.clone();
    let queued = shared.read(Box::new(move || {
        let answer = match Url::parse(&uri) {
            Ok(url) => site.answer(&method, &url),
            Err(_) => not_found(),
        };
        if let Some(shared) = back.upgrade() {
            shared.post(move |_| answer_local(key, answer));
        }
    }));
    if !queued {
        answer_local(key, not_found());
    }
    Ok(())
}

fn answer_local(key: u64, answer: LocalAnswer) {
    let Some(request) = ui(|u| u.local_requests.remove(&key)) else { return };
    // SAFETY: COM calls on the UI thread; the event's arguments stay valid until the deferral
    // completes.
    unsafe {
        let body = if answer.body.is_empty() { None } else { com::stream(&answer.body) };
        let response = request.env.CreateWebResourceResponse(
            body.as_ref(),
            i32::from(answer.status),
            &wide(answer.reason),
            &wide(&answer.header_block()),
        );
        if let Ok(response) = response
            && let Err(e) = request.args.SetResponse(&response)
        {
            tracing::debug!(error = %e, "browser: a local page's request was gone");
        }
        let _ = request.deferral.Complete();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_chord_is_the_keys_held_down_and_never_altgr() {
        let held = |down: &'static [u16]| move |key: u16| down.contains(&key);
        let chord = |ctrl, shift, alt, key| Some(Chord { ctrl, shift, alt, key });
        assert_eq!(chord_of(0x4B, held(&[VK_CONTROL.0])), chord(true, false, false, 0x4B));
        assert_eq!(chord_of(0x42, held(&[VK_CONTROL.0, VK_MENU.0])), chord(true, false, true, 0x42));
        assert_eq!(chord_of(0x47, held(&[VK_CONTROL.0, VK_SHIFT.0])), chord(true, true, false, 0x47));
        // The right Alt alone is an Alt (Alt+Left goes back).
        assert_eq!(chord_of(0x25, held(&[VK_MENU.0, VK_RMENU.0])), chord(false, false, true, 0x25));
        // AltGr: Windows holds Ctrl with it. It types.
        assert_eq!(chord_of(0x42, held(&[VK_CONTROL.0, VK_MENU.0, VK_RMENU.0])), None);
        assert_eq!(chord_of(0x1_0041, held(&[VK_CONTROL.0])), None);
    }
}
