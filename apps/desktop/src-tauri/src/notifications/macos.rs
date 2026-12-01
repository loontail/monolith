//! macOS notifications through the User Notifications framework (`UNUserNotificationCenter`).
//!
//! - **Only an app bundle.** The framework raises an Objective-C exception in a process that is no
//!   app bundle, such as a development run (`cargo run`, `tauri dev`: Tauri gives it a bundle
//!   identifier, but its folder is the build's, no `.app`). Nothing here touches the framework
//!   before [`is_app`] said yes; such a build answers `Unsupported` and shows nothing.
//! - **The system's question.** macOS asks the user once whether an app may notify. Monolith asks
//!   (`requestAuthorizationWithOptions`) at the first notification the user's settings call for,
//!   never at start, and that notification shows once the user allows it. While the question waits
//!   for an answer, the notifications that come meanwhile are not shown.
//! - **What Settings says** ([`state`]): allowed (also quietly, provisional) is `On`, denied is
//!   `OffInWindows` (the UI names System Settings for it); not asked yet is `On` too, as nothing
//!   holds them back before the question.
//! - **A click** reaches the delegate (`didReceiveNotificationResponse`), which finds what the
//!   notification opens by its identifier and calls [`super::activated`]: the window comes forward
//!   and the UI opens the chat. Nothing else. While Monolith is the active app the system asks the
//!   delegate whether to show one at all (`willPresentNotification`); Monolith notifies only while its
//!   window is not in front, so it is shown as any other: a banner, in the list, with its sound.
//! - The framework answers on a queue of its own: no call here needs the main thread, and a read
//!   waits at most [`WAIT`] for its answer.

use std::path::Path;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock, PoisonError};
use std::time::Duration;

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{AnyThread, DefinedClass, define_class, msg_send};
use objc2_foundation::{NSBundle, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
    UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse, UNNotificationSettings,
    UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use tauri::AppHandle;

use super::{Attention, NotShown, NotificationsState, ToastText};

/// The longest wait for the framework's answer to a read.
const WAIT: Duration = Duration::from_secs(2);

/// What the user told macOS about Monolith's notifications.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Permission {
    NotAsked,
    Allowed,
    Denied,
}

impl Permission {
    fn of(status: UNAuthorizationStatus) -> Permission {
        match status {
            UNAuthorizationStatus::NotDetermined => Permission::NotAsked,
            UNAuthorizationStatus::Denied => Permission::Denied,
            // Authorized, provisional (quietly, to the list), ephemeral; a newer status is tried, and
            // the framework says when it refuses.
            _ => Permission::Allowed,
        }
    }

    fn state(self) -> NotificationsState {
        match self {
            Permission::Denied => NotificationsState::OffInWindows,
            Permission::NotAsked | Permission::Allowed => NotificationsState::On,
        }
    }
}

/// The one answer a block of the framework gives on the framework's queue, waited for here.
struct Answer<T> {
    value: Mutex<Option<T>>,
    came: Condvar,
}

impl<T> Answer<T> {
    fn new() -> Arc<Answer<T>> {
        Arc::new(Answer { value: Mutex::new(None), came: Condvar::new() })
    }

    fn give(&self, value: T) {
        *self.value.lock().unwrap_or_else(PoisonError::into_inner) = Some(value);
        self.came.notify_all();
    }

    /// The answer, or `None` when none came within `wait`.
    fn wait(&self, wait: Duration) -> Option<T> {
        let value = self.value.lock().unwrap_or_else(PoisonError::into_inner);
        let (mut value, _) =
            self.came.wait_timeout_while(value, wait, |v| v.is_none()).unwrap_or_else(PoisonError::into_inner);
        value.take()
    }
}

/// A bundle the notification center knows: it has an identifier and is an `.app` folder.
fn is_app_bundle(identifier: Option<&str>, path: &str) -> bool {
    identifier.is_some_and(|id| !id.trim().is_empty())
        && Path::new(path).extension().is_some_and(|e| e.eq_ignore_ascii_case("app"))
}

/// This process runs as an app bundle, so the notification center may be asked.
pub(super) fn is_app() -> bool {
    static IS_APP: OnceLock<bool> = OnceLock::new();
    *IS_APP.get_or_init(|| {
        let bundle = NSBundle::mainBundle();
        let identifier = bundle.bundleIdentifier().map(|id| id.to_string());
        let app = is_app_bundle(identifier.as_deref(), &bundle.bundlePath().to_string());
        if !app {
            tracing::info!("not an app bundle: no notifications");
        }
        app
    })
}

/// What the delegate needs to open a clicked notification's chat.
struct Ivars {
    app: AppHandle,
    attention: Arc<Attention>,
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements, and `Delegate` implements no `Drop`.
    #[unsafe(super(NSObject))]
    #[name = "MonolithNotificationDelegate"]
    #[ivars = Ivars]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        // Monolith is the active app: it notifies only while its window is not in front, so the
        // notification shows as it would otherwise.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _center: &UNUserNotificationCenter,
            _notification: &UNNotification,
            completion_handler: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            completion_handler.call((UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::List
                | UNNotificationPresentationOptions::Sound,));
        }

        // The user clicked a notification: what it opens, and nothing else.
        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            completion_handler: &DynBlock<dyn Fn()>,
        ) {
            let identifier = response.notification().request().identifier().to_string();
            let Ivars { app, attention } = self.ivars();
            match attention.click_of(&identifier) {
                Some(id) => super::activated(app, attention, id),
                None => tracing::debug!("a notification from earlier was clicked; it opens nothing"),
            }
            completion_handler.call(());
        }
    }
);

impl Delegate {
    fn new(app: AppHandle, attention: Arc<Attention>) -> Retained<Delegate> {
        let this = Delegate::alloc().set_ivars(Ivars { app, attention });
        // SAFETY: NSObject's `init` on an object just allocated, its ivars set.
        unsafe { msg_send![super(this), init] }
    }
}

/// The notification center with Monolith's delegate (set once; the center holds it weakly, the
/// static keeps it). `None` for a build that is no app bundle.
fn center(app: &AppHandle, attention: &Arc<Attention>) -> Option<Retained<UNUserNotificationCenter>> {
    static DELEGATE: OnceLock<Retained<Delegate>> = OnceLock::new();
    if !is_app() {
        return None;
    }
    let center = UNUserNotificationCenter::currentNotificationCenter();
    DELEGATE.get_or_init(|| {
        let delegate = Delegate::new(app.clone(), Arc::clone(attention));
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        delegate
    });
    Some(center)
}

/// What an error the framework passed says; `None`: there was none.
fn error_text(error: *mut NSError) -> Option<String> {
    // SAFETY: the framework passes null or an NSError that lives through the block's call.
    unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string())
}

/// What the user told macOS, read from the center's settings.
fn permission(center: &UNUserNotificationCenter) -> Result<Permission, String> {
    let answer = Answer::new();
    let give = Arc::clone(&answer);
    let read = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
        // SAFETY: the framework passes settings that live through the block's call.
        give.give(unsafe { settings.as_ref() }.authorizationStatus());
    });
    center.getNotificationSettingsWithCompletionHandler(&read);
    answer.wait(WAIT).map(Permission::of).ok_or_else(|| "the notification center did not answer".to_string())
}

/// The notification: the two lines, in the thread of its kind, with the default sound.
fn request(text: &ToastText, identifier: &str, group: &str) -> Retained<UNNotificationRequest> {
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(&text.title));
    content.setBody(&NSString::from_str(&text.body));
    content.setThreadIdentifier(&NSString::from_str(group));
    content.setSound(Some(&UNNotificationSound::defaultSound()));
    UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(identifier), &content, None)
}

/// Hands the notification to the center and waits for its word.
fn post(center: &UNUserNotificationCenter, request: &UNNotificationRequest) -> Result<(), String> {
    let answer = Answer::new();
    let give = Arc::clone(&answer);
    let done = RcBlock::new(move |error: *mut NSError| give.give(error_text(error)));
    center.addNotificationRequest_withCompletionHandler(request, Some(&*done));
    match answer.wait(WAIT) {
        Some(None) => Ok(()),
        Some(Some(error)) => Err(error),
        None => Err("the notification center did not answer".to_string()),
    }
}

/// Asks the system's question, once at a time; `request` shows when the user allows.
fn ask(
    center: &Retained<UNUserNotificationCenter>,
    request: Retained<UNNotificationRequest>,
    group: &str,
) -> Result<(), NotShown> {
    static ASKING: AtomicBool = AtomicBool::new(false);
    if ASKING.swap(true, Ordering::SeqCst) {
        tracing::debug!(kind = group, "the system's question about notifications waits for the user");
        return Err(NotShown::Failed);
    }
    let (poster, kind) = (Retained::clone(center), group.to_string());
    let then = RcBlock::new(move |allowed: Bool, error: *mut NSError| {
        ASKING.store(false, Ordering::SeqCst);
        if allowed.as_bool() {
            tracing::info!(kind = %kind, "notifications allowed");
            poster.addNotificationRequest_withCompletionHandler(&request, None);
        } else {
            tracing::info!(kind = %kind, error = ?error_text(error), "notifications not allowed");
        }
    });
    let options = UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound;
    center.requestAuthorizationWithOptions_completionHandler(options, &then);
    tracing::info!(kind = group, "asked whether Monolith may notify");
    Ok(())
}

/// Shows `text` as the notification `identifier` (a later one of the same identifier takes its
/// place), in the thread `group`; its click opens what `attention` noted for the identifier.
pub(super) fn show(
    app: &AppHandle,
    attention: &Arc<Attention>,
    text: &ToastText,
    identifier: &str,
    group: &str,
) -> Result<(), NotShown> {
    let Some(center) = center(app, attention) else { return Err(NotShown::Unsupported) };
    let request = request(text, identifier, group);
    match permission(&center) {
        Ok(Permission::Allowed) => match post(&center, &request) {
            Ok(()) => {
                tracing::info!(kind = group, "notification shown");
                Ok(())
            }
            Err(e) => {
                tracing::warn!(error = %e, kind = group, "macOS did not show the notification");
                Err(NotShown::Failed)
            }
        },
        Ok(Permission::Denied) => {
            tracing::info!(kind = group, "notifications are off for Monolith in System Settings");
            Err(NotShown::Failed)
        }
        Ok(Permission::NotAsked) => ask(&center, request, group),
        Err(e) => {
            tracing::warn!(error = %e, kind = group, "macOS did not say whether Monolith may notify");
            Err(NotShown::Failed)
        }
    }
}

/// Whether macOS shows Monolith's notifications (module docs).
pub(super) fn state() -> Result<NotificationsState, String> {
    if !is_app() {
        return Ok(NotificationsState::Unsupported);
    }
    permission(&UNUserNotificationCenter::currentNotificationCenter()).map(Permission::state)
}

/// Removes Monolith's notifications from Notification Center (at exit: a click on one then would
/// open nothing).
pub(super) fn clear() {
    if !is_app() {
        return;
    }
    let center = UNUserNotificationCenter::currentNotificationCenter();
    center.removeAllDeliveredNotifications();
    center.removeAllPendingNotificationRequests();
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used)]

    use super::*;

    #[test]
    fn only_an_app_bundle_with_an_identifier_is_asked() {
        assert!(is_app_bundle(Some("dev.monolith.app"), "/Applications/Monolith.app"));
        assert!(is_app_bundle(Some("dev.monolith.app"), "/Users/u/Downloads/Monolith.APP"));
        // A development run: Tauri embeds an identifier, the folder is the build's.
        assert!(!is_app_bundle(Some("dev.monolith.app"), "/Users/u/src/monolith/target/debug"));
        assert!(!is_app_bundle(None, "/Applications/Monolith.app"));
        assert!(!is_app_bundle(Some(" "), "/Applications/Monolith.app"));
        // A test run is no app either: the center is never touched, nothing raises.
        assert!(!is_app());
        assert_eq!(state(), Ok(NotificationsState::Unsupported));
        clear();
    }

    #[test]
    fn what_the_user_told_macos_is_what_settings_says() {
        for (status, permission, state) in [
            (UNAuthorizationStatus::Authorized, Permission::Allowed, NotificationsState::On),
            (UNAuthorizationStatus::Provisional, Permission::Allowed, NotificationsState::On),
            (UNAuthorizationStatus::Ephemeral, Permission::Allowed, NotificationsState::On),
            (UNAuthorizationStatus::Denied, Permission::Denied, NotificationsState::OffInWindows),
            // Asked at the first notification; nothing holds them back before.
            (UNAuthorizationStatus::NotDetermined, Permission::NotAsked, NotificationsState::On),
        ] {
            assert_eq!(Permission::of(status), permission, "{status:?}");
            assert_eq!(permission.state(), state, "{status:?}");
        }
    }

    #[test]
    fn an_answer_is_waited_for_and_taken_once() {
        let answer: Arc<Answer<u32>> = Answer::new();
        let give = Arc::clone(&answer);
        let giver = std::thread::spawn(move || give.give(7));
        assert_eq!(answer.wait(Duration::from_secs(5)), Some(7));
        giver.join().unwrap();
        assert_eq!(answer.wait(Duration::from_millis(20)), None, "no second answer");
    }
}
